import {
  Earth, EpochUTC, ForceModel, J2000, Kilometers, KilometersPerSecond, RungeKutta89Propagator,
  Seconds, ValidationError, Vector3D,
} from '../../main';

const epoch = EpochUTC.fromDateTimeString('2024-04-09T12:00:00.000Z');
const initial = new J2000(
  epoch,
  new Vector3D(7000, 0, 0) as Vector3D<Kilometers>,
  new Vector3D(0, Math.sqrt(Earth.mu / 7000), 0) as Vector3D<KilometersPerSecond>,
);

describe('RK8/9 advancement', () => {
  it('uses ninth order for point gravity with the original controller', () => {
    const automatic = new RungeKutta89Propagator(initial);
    const eighth = new RungeKutta89Propagator(initial, undefined, 1e-9, { advancementOrder: 8 });
    const ninth = new RungeKutta89Propagator(initial, undefined, undefined, { advancementOrder: 9 });

    expect(automatic.advancementOrder).toBe(9);
    expect(ninth.advancementOrder).toBe(9);
    expect(ninth.order).toBe(9);
    expect(automatic.order).toBe(ninth.order);
    expect(ninth.ch).toEqual(automatic.ch);
    expect(ninth.c).toEqual(automatic.c);
    for (const t of [4321.125, -3600, 86400]) {
      const target = epoch.roll(t as Seconds);
      const expected = automatic.propagate(target);

      expect(ninth.propagate(target)).toEqual(expected);
      expect(eighth.propagate(target).position).not.toEqual(expected.position);
    }
  });

  it('follows the current forces unless an order is pinned', () => {
    const model = new ForceModel().setGravity();
    const solver = new RungeKutta89Propagator(initial, model);
    const pinned = new RungeKutta89Propagator(initial, model, undefined, { advancementOrder: 9 });

    expect(solver.advancementOrder).toBe(9);
    model.setEarthGravity(2, 0);
    expect(solver.advancementOrder).toBe(9);
    model.setThirdBodyGravity({ moon: true });
    expect(solver.advancementOrder).toBe(9);
    model.setSolarRadiationPressure(500, 10);
    expect(solver.advancementOrder).toBe(9);
    model.setAtmosphericDrag(500, 10, 2.2);
    expect(solver.advancementOrder).toBe(8);
    expect(pinned.advancementOrder).toBe(9);
    solver.setForceModel(new ForceModel().setGravity());
    expect(solver.advancementOrder).toBe(9);
  });

  it('uses the same stages and a different accepted state for a single step', () => {
    const step = (advancementOrder: 8 | 9) => {
      const force = new ForceModel().setGravity(Earth.mu);
      const derivative = vi.spyOn(force, 'derivative');
      const solver = new RungeKutta89Propagator(initial, force, 1e-6, { advancementOrder });
      const state = solver.propagate(epoch.roll(60 as Seconds));

      return { state, stages: derivative.mock.calls };
    };
    const eighth = step(8);
    const ninth = step(9);

    expect(eighth.stages).toHaveLength(16);
    expect(ninth.stages).toEqual(eighth.stages);
    expect(ninth.state).not.toEqual(eighth.state);
  });

  it('reduces seven-day specific energy drift on a circular orbit at default tolerance', () => {
    const energy = (state: J2000) => state.velocity.magnitude() ** 2 / 2 - Earth.mu / state.position.magnitude();
    const drift = (solver: RungeKutta89Propagator) => {
      const end = solver.propagate(epoch.roll(604800 as Seconds));

      return Math.abs((energy(end) - energy(initial)) / energy(initial));
    };
    const legacy = new RungeKutta89Propagator(initial, undefined, undefined, { advancementOrder: 8 });
    const ninth = new RungeKutta89Propagator(initial, undefined, undefined, { advancementOrder: 9 });
    const relativeDrift = drift(ninth);

    expect(relativeDrift).toBeLessThan(1e-11);
    expect(relativeDrift).toBeLessThan(drift(legacy) / 20);
  });

  it('preserves ninth-order advancement through restore and reset with perturbations', () => {
    const force = new ForceModel().setEarthGravity(8, 8).setSolarRadiationPressure(500, 10, 1.2);
    const solver = new RungeKutta89Propagator(initial, force, undefined, { advancementOrder: 9 });
    const target = epoch.roll(5400 as Seconds);
    const middle = epoch.roll(1800 as Seconds);

    solver.propagate(middle);
    const checkpoint = solver.checkpoint();
    const expected = solver.propagate(target);

    solver.restore(checkpoint);
    expect(solver.propagate(target)).toEqual(expected);
    solver.reset();
    solver.propagate(middle);
    expect(solver.propagate(target)).toEqual(expected);
  });

  it('rejects unsupported orders from JavaScript callers', () => {
    expect(() => new RungeKutta89Propagator(initial, undefined, undefined, { advancementOrder: 7 as 8 }))
      .toThrow(ValidationError);
  });
});
