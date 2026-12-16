import { Thrust } from '@src/force/Thrust';
import { ClassicalElements, EpochUTC, J2000, Kilometers, MetersPerSecond, Radians, Seconds } from '../../main';
import { Earth } from '../../body/Earth';
import { KeplerPropagator } from '../KeplerPropagator';

const t0 = EpochUTC.fromDateTime(new Date('2024-01-01T00:00:00.000Z'));
const makeElements = (): ClassicalElements =>
  new ClassicalElements({
    epoch: t0,
    semimajorAxis: 7000 as Kilometers,
    eccentricity: 0.001,
    inclination: 0.9 as Radians,
    rightAscension: 0.1 as Radians,
    argPerigee: 0.2 as Radians,
    trueAnomaly: 0.3 as Radians,
  });
const dv = (center: EpochUTC, rate = 0): Thrust =>
  new Thrust(center, 10 as MetersPerSecond, 0 as MetersPerSecond, 0 as MetersPerSecond, rate as never);
const offsets = (p: KeplerPropagator, s: EpochUTC, f: EpochUTC, m: Thrust[], i = 60): number[] =>
  p.ephemerisManeuver(s, f, m, i).ephemeris.map((e) => Math.round(e.epoch.posix - t0.posix));
const energy = (s: J2000): number => 0.5 * s.velocity.magnitude() ** 2 - Earth.mu / s.position.magnitude();

describe('KeplerPropagator mutation kills', () => {
  it('conserves two-body energy and returns to the start after one period', () => {
    const el = makeElements();
    const p = new KeplerPropagator(el);
    const e0 = energy(p.state);
    const period = 2 * Math.PI * Math.sqrt(7000 ** 3 / Earth.mu);
    const s = p.propagate(t0.roll(period as Seconds));

    expect(energy(s) / e0).toBeCloseTo(1, 7);
    expect(energy(s) / (-Earth.mu / (2 * 7000))).toBeCloseTo(1, 7);
    expect(p.state).toBe(s);
    expect(s.epoch.posix).toBeCloseTo(t0.posix + period, 3);
    // one full orbital period: same position (a few meters, J2-free two-body)
    expect(s.position.subtract(J2000.fromClassicalElements(el).position).magnitude()).toBeLessThan(0.05);
    // half a period away is on the other side of the orbit
    const half = p.propagate(t0.roll((period / 2) as Seconds));

    expect(half.position.dot(J2000.fromClassicalElements(el).position)).toBeLessThan(0);
  });

  it('backward propagation inverts forward propagation', () => {
    const p = new KeplerPropagator(makeElements());
    const fwd = p.propagate(t0.roll(1200 as Seconds));
    const back = p.propagate(t0);
    const start = J2000.fromClassicalElements(makeElements());

    expect(fwd.position.subtract(start.position).magnitude()).toBeGreaterThan(100);
    expect(back.position.subtract(start.position).magnitude()).toBeLessThan(1e-6);
    const neg = p.propagate(t0.roll(-600 as Seconds));

    expect(neg.epoch.posix).toBeCloseTo(t0.posix - 600, 6);
    expect(energy(neg) / energy(start)).toBeCloseTo(1, 7);
  });

  it('reset restores initial elements after a maneuver and a later propagate', () => {
    const p = new KeplerPropagator(makeElements());
    const fresh = new KeplerPropagator(makeElements()).propagate(t0.roll(600 as Seconds));

    p.maneuver(dv(t0.roll(100 as Seconds)));
    p.propagate(t0.roll(900 as Seconds));
    p.reset();
    expect(p.state.epoch.posix).toBe(t0.posix);
    expect(p.state.position.subtract(J2000.fromClassicalElements(makeElements()).position).magnitude()).toBeLessThan(1e-9);
    const again = p.propagate(t0.roll(600 as Seconds));

    expect(again.position.subtract(fresh.position).magnitude()).toBeLessThan(1e-9);
  });

  it('maneuver returns the single post-burn state and changes the orbit', () => {
    const p = new KeplerPropagator(makeElements());
    const center = t0.roll(100 as Seconds);
    const before = new KeplerPropagator(makeElements()).propagate(center);
    const out = p.maneuver(dv(center));

    expect(out).toHaveLength(1);
    expect(out[0]).toBe(p.state);
    expect(out[0].position.subtract(before.position).magnitude()).toBeLessThan(1e-9);
    // 10 m/s radial burn: velocity changes by exactly 0.01 km/s
    expect(out[0].velocity.subtract(before.velocity).magnitude()).toBeCloseTo(0.01, 9);
    const later = p.propagate(t0.roll(1000 as Seconds));
    const noBurn = new KeplerPropagator(makeElements()).propagate(t0.roll(1000 as Seconds));

    expect(later.position.subtract(noBurn.position).magnitude()).toBeGreaterThan(0.1);
  });

  it('checkpoint indices, clearCheckpoints and restore', () => {
    const p = new KeplerPropagator(makeElements());
    const s0 = p.state;

    expect(p.checkpoint()).toBe(0);
    p.propagate(t0.roll(300 as Seconds));
    const s1 = p.state;

    expect(p.checkpoint()).toBe(1);
    p.propagate(t0.roll(900 as Seconds));
    p.restore(1);
    expect(p.state).toBe(s1);
    p.restore(0);
    expect(p.state).toBe(s0);
    // elements follow the restored state: propagating gives the same as from scratch
    const viaRestore = p.propagate(t0.roll(500 as Seconds));
    const scratch = new KeplerPropagator(makeElements()).propagate(t0.roll(500 as Seconds));

    expect(viaRestore.position.subtract(scratch.position).magnitude()).toBeLessThan(1e-6);
    p.clearCheckpoints();
    expect(p.checkpoint()).toBe(0);
    p.restore(0);
    expect(p.state.epoch.posix).toBeCloseTo(viaRestore.epoch.posix, 6);
  });

  describe('ephemerisManeuver epoch grid', () => {
    it('no maneuvers: start state then fixed interval steps to finish', () => {
      const p = new KeplerPropagator(makeElements());

      expect(offsets(p, t0, t0.roll(300 as Seconds), [])).toEqual([0, 60, 120, 180, 240, 300]);
    });

    it('last step is clipped to finish', () => {
      const p = new KeplerPropagator(makeElements());

      expect(offsets(p, t0, t0.roll(250 as Seconds), [])).toEqual([0, 60, 120, 180, 240, 250]);
    });

    it('maneuver mid-span: stops exactly at its center and pushes the post-burn state once', () => {
      const p = new KeplerPropagator(makeElements());
      const eph = p.ephemerisManeuver(t0, t0.roll(300 as Seconds), [dv(t0.roll(150 as Seconds))], 60).ephemeris;

      expect(eph.map((e) => Math.round(e.epoch.posix - t0.posix))).toEqual([0, 60, 120, 150, 210, 270, 300]);
      const plain = new KeplerPropagator(makeElements()).propagate(t0.roll(150 as Seconds));

      expect(eph[3].velocity.subtract(plain.velocity).magnitude()).toBeCloseTo(0.01, 9);
      // pre-burn states are unperturbed
      expect(eph[2].velocity.subtract(new KeplerPropagator(makeElements()).propagate(t0.roll(120 as Seconds)).velocity).magnitude()).toBeLessThan(1e-9);
    });

    it('maneuver at the span start is applied and no separate start state is pushed', () => {
      const p = new KeplerPropagator(makeElements());
      const eph = p.ephemerisManeuver(t0, t0.roll(180 as Seconds), [dv(t0)], 60).ephemeris;

      expect(eph.map((e) => Math.round(e.epoch.posix - t0.posix))).toEqual([0, 60, 120, 180]);
      const plain = new KeplerPropagator(makeElements()).propagate(t0);

      expect(eph[0].velocity.subtract(plain.velocity).magnitude()).toBeCloseTo(0.01, 9);
    });

    it('maneuver exactly at finish is included and applied', () => {
      const p = new KeplerPropagator(makeElements());
      const eph = p.ephemerisManeuver(t0, t0.roll(180 as Seconds), [dv(t0.roll(180 as Seconds))], 60).ephemeris;

      expect(eph.map((e) => Math.round(e.epoch.posix - t0.posix))).toEqual([0, 60, 120, 180]);
      const plain = new KeplerPropagator(makeElements()).propagate(t0.roll(180 as Seconds));

      expect(eph[3].velocity.subtract(plain.velocity).magnitude()).toBeCloseTo(0.01, 9);
    });

    it('maneuvers outside [start, finish] are ignored', () => {
      const p = new KeplerPropagator(makeElements());
      const s = t0.roll(100 as Seconds);
      const eph = p.ephemerisManeuver(s, t0.roll(280 as Seconds), [dv(t0.roll(50 as Seconds)), dv(t0.roll(400 as Seconds))], 60).ephemeris;

      expect(eph.map((e) => Math.round(e.epoch.posix - t0.posix))).toEqual([100, 160, 220, 280]);
      const plain = new KeplerPropagator(makeElements()).propagate(t0.roll(280 as Seconds));

      expect(eph[3].velocity.subtract(plain.velocity).magnitude()).toBeLessThan(1e-9);
    });

    it('finite burn whose start precedes span start gets no extra start state', () => {
      // 10 m/s at 4 s per m/s -> 40 s duration, start = center - 20 s
      const p = new KeplerPropagator(makeElements());
      const eph = p.ephemerisManeuver(t0, t0.roll(120 as Seconds), [dv(t0.roll(10 as Seconds), 4)], 60).ephemeris;

      expect(eph.map((e) => Math.round(e.epoch.posix - t0.posix))).toEqual([10, 70, 120]);
    });

    it('finite burn whose start equals span start gets no extra start state', () => {
      const p = new KeplerPropagator(makeElements());
      const eph = p.ephemerisManeuver(t0, t0.roll(120 as Seconds), [dv(t0.roll(20 as Seconds), 4)], 60).ephemeris;

      expect(eph.map((e) => Math.round(e.epoch.posix - t0.posix))).toEqual([20, 80, 120]);
    });

    it('finite burn starting after span start pushes the start state first', () => {
      const p = new KeplerPropagator(makeElements());
      const eph = p.ephemerisManeuver(t0, t0.roll(120 as Seconds), [dv(t0.roll(30 as Seconds), 4)], 60).ephemeris;

      expect(eph.map((e) => Math.round(e.epoch.posix - t0.posix))).toEqual([0, 30, 90, 120]);
    });

    it('does not mutate the caller maneuver list', () => {
      const p = new KeplerPropagator(makeElements());
      const list = [dv(t0.roll(400 as Seconds)), dv(t0.roll(100 as Seconds))];

      offsets(p, t0, t0.roll(200 as Seconds), list);
      expect(list).toHaveLength(2);
    });
  });
});
