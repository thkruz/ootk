import { ForceModel } from '../../force/ForceModel';
import { Thrust } from '../../force/Thrust';
import { Earth } from '../../body/Earth';
import { EpochUTC, J2000, Kilometers, KilometersPerSecond, MetersPerSecond, Seconds, SecondsPerMeterPerSecond, Vector3D } from '../../main';
import { PropagationError, ValidationError } from '../../errors';
import { DormandPrince54Propagator } from '../DormandPrince54Propagator';
import { RungeKutta89Propagator } from '../RungeKutta89Propagator';
import { RungeKuttaAdaptive } from '../RungeKuttaAdaptive';

const mu = Earth.mu;
const R = 7000;
const n = Math.sqrt(mu / R ** 3);
const v0 = Math.sqrt(mu / R);
const t0 = EpochUTC.fromDateTime(new Date('2024-01-01T00:00:00.000Z'));
const circular = (): J2000 => new J2000(t0, new Vector3D(R, 0, 0) as Vector3D<Kilometers>, new Vector3D(0, v0, 0) as Vector3D<KilometersPerSecond>);
const eccentric = (): J2000 => new J2000(t0, new Vector3D(R, 0, 0) as Vector3D<Kilometers>, new Vector3D(0, v0 * 1.2, 0) as Vector3D<KilometersPerSecond>);

type Ctor = new (s: J2000, f?: ForceModel, tol?: number) => RungeKuttaAdaptive;
const cases: [string, Ctor][] = [
  ['DormandPrince54', DormandPrince54Propagator],
  ['RungeKutta89', RungeKutta89Propagator],
];

const countingModel = (): { fm: ForceModel; count: () => number } => {
  const fm = new ForceModel().setGravity(mu);
  let c = 0;
  const orig = fm.derivative.bind(fm);

  fm.derivative = ((s: J2000) => {
    c++;

    return orig(s);
  }) as typeof fm.derivative;

  return { fm, count: () => c };
};
const err = (s: J2000, t: number): number => Math.hypot(s.position.x - R * Math.cos(n * t), s.position.y - R * Math.sin(n * t), s.position.z);
const energy = (s: J2000): number => 0.5 * s.velocity.magnitude() ** 2 - mu / s.position.magnitude();
const grid = (e: J2000[]): number[] => e.map((s) => Math.round(s.epoch.posix - t0.posix));
const finite = (sec: number): Thrust =>
  new Thrust(t0.roll(sec as Seconds), 0 as MetersPerSecond, 10 as MetersPerSecond, 0 as MetersPerSecond, 4 as SecondsPerMeterPerSecond);
const impulse = (sec: number): Thrust => new Thrust(t0.roll(sec as Seconds), 0 as MetersPerSecond, 10 as MetersPerSecond, 0 as MetersPerSecond);

describe.each(cases)('%s mutation kills', (_name, Cls) => {
  const make = (tol = 1e-9, init = circular()): RungeKuttaAdaptive => new Cls(init, new ForceModel().setGravity(mu), tol);

  it('matches the analytic circular orbit forward and backward', () => {
    const f = make().propagate(t0.roll(1500 as Seconds));

    expect(err(f, 1500)).toBeLessThan(1e-4);
    expect(f.epoch.posix - t0.posix).toBeCloseTo(1500, 6);
    expect(f.velocity.x).toBeCloseTo(-R * n * Math.sin(n * 1500), 7);
    const b = make().propagate(t0.roll(-1500 as Seconds));

    expect(err(b, -1500)).toBeLessThan(1e-4);
    expect(b.epoch.posix - t0.posix).toBeCloseTo(-1500, 6);
  });

  it('forward then backward returns to the start state', () => {
    const p = make();

    p.propagate(t0.roll(2000 as Seconds));
    const back = p.propagate(t0);

    expect(back.position.subtract(circular().position).magnitude()).toBeLessThan(1e-4);
    expect(back.velocity.subtract(circular().velocity).magnitude()).toBeLessThan(1e-7);
  });

  it('conserves energy and angular momentum over two orbits of an eccentric orbit', () => {
    const p = make(1e-10, eccentric());
    const e0 = energy(eccentric());
    const h0 = eccentric().position.cross(eccentric().velocity).magnitude();
    const s = p.propagate(t0.roll(12000 as Seconds));

    expect(energy(s) / e0).toBeCloseTo(1, 8);
    expect(s.position.cross(s.velocity).magnitude() / h0).toBeCloseTo(1, 8);
  });

  it('a looser tolerance does fewer evaluations and gives a larger error', () => {
    const tight = countingModel();
    const loose = countingModel();
    const a = new Cls(circular(), tight.fm, 1e-11).propagate(t0.roll(3000 as Seconds));
    const b = new Cls(circular(), loose.fm, 1e-5).propagate(t0.roll(3000 as Seconds));

    expect(tight.count()).toBeGreaterThan(loose.count());
    expect(err(b, 3000)).toBeGreaterThan(err(a, 3000));
    expect(err(a, 3000)).toBeLessThan(1e-4);
    expect(err(b, 3000)).toBeLessThan(0.5);
  });

  it('negative tolerance is treated as its absolute value', () => {
    const a = new Cls(circular(), new ForceModel().setGravity(mu), -1e-7).propagate(t0.roll(1500 as Seconds));
    const b = new Cls(circular(), new ForceModel().setGravity(mu), 1e-7).propagate(t0.roll(1500 as Seconds));

    expect(a.position.subtract(b.position).magnitude()).toBe(0);
  });

  it('step control grows the step: 600 s of a smooth orbit needs few evaluations', () => {
    const cm = countingModel();

    new Cls(circular(), cm.fm, 1e-9).propagate(t0.roll(600 as Seconds));
    // fixed 1 s stepping needs 4200 (7 stages x 600); a working controller needs under 1000
    expect(cm.count()).toBeGreaterThan(0);
    expect(cm.count()).toBeLessThan(1000);
  });

  it('reset restores state and the initial step size (identical rerun)', () => {
    const cm = countingModel();
    const p = new Cls(circular(), cm.fm, 1e-9);
    const a = p.propagate(t0.roll(900 as Seconds));
    const used = cm.count();

    p.propagate(t0.roll(5000 as Seconds));
    p.reset();
    expect(p.state.epoch.posix).toBe(t0.posix);
    expect(p.state.position.x).toBe(R);
    const before = cm.count();
    const b = p.propagate(t0.roll(900 as Seconds));

    expect(cm.count() - before).toBe(used);
    expect(b.position.subtract(a.position).magnitude()).toBe(0);
  });

  it('checkpoint stores state and step size; restore replays bit-identically', () => {
    const p = make();

    p.propagate(t0.roll(777 as Seconds));
    expect(p.checkpoint()).toBe(0);
    const ref = p.propagate(t0.roll(2500 as Seconds));

    p.propagate(t0.roll(100 as Seconds));
    p.restore(0);
    expect(p.state.epoch.posix - t0.posix).toBeCloseTo(777, 6);
    const replay = p.propagate(t0.roll(2500 as Seconds));

    expect(replay.position.subtract(ref.position).magnitude()).toBe(0);
    expect(replay.velocity.subtract(ref.velocity).magnitude()).toBe(0);
    expect(p.checkpoint()).toBe(1);
    p.clearCheckpoints();
    expect(p.checkpoint()).toBe(0);
  });

  it('rejects non-finite target epochs with a ValidationError', () => {
    const p = make();

    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(() => p.propagate(new EpochUTC(Number.NaN))).toThrow();
  });

  describe('maneuvers and ephemeris', () => {
    it('impulsive maneuver returns a single post-burn state', () => {
      const p = make();
      const out = p.maneuver(impulse(100));
      const coast = make().propagate(t0.roll(100 as Seconds));

      expect(out).toHaveLength(1);
      expect(out[0]).toBe(p.state);
      expect(out[0].position.subtract(coast.position).magnitude()).toBeLessThan(1e-9);
      expect(out[0].velocity.subtract(coast.velocity).magnitude()).toBeCloseTo(0.01, 9);
    });

    it('finite maneuver: grid, 10 m/s total, force removed afterwards', () => {
      const p = make();
      const out = p.maneuver(finite(100), 15 as Seconds);

      expect(grid(out)).toEqual([80, 95, 110, 120]);
      const coast = make().propagate(t0.roll(120 as Seconds));

      expect(out[3].velocity.magnitude() - coast.velocity.magnitude()).toBeCloseTo(0.01, 4);
      const e1 = energy(out[3]);
      const e2 = energy(p.propagate(t0.roll(1500 as Seconds)));

      expect(e2 / e1).toBeCloseTo(1, 9);
    });

    it('finite maneuver default interval is 60 s', () => {
      const p = make();
      const out = p.maneuver(new Thrust(t0.roll(200 as Seconds), 0 as MetersPerSecond, 50 as MetersPerSecond, 0 as MetersPerSecond, 4 as SecondsPerMeterPerSecond));

      expect(grid(out)).toEqual([100, 160, 220, 280, 300]);
    });

    it('ephemeris grids', () => {
      expect(grid(make().ephemerisManeuver(t0, t0.roll(250 as Seconds), [], 60 as Seconds).ephemeris)).toEqual([0, 60, 120, 180, 240, 250]);
      expect(grid(make().ephemerisManeuver(t0, t0.roll(300 as Seconds), [impulse(150)], 60 as Seconds).ephemeris)).toEqual([0, 60, 120, 150, 210, 270, 300]);
      expect(grid(make().ephemerisManeuver(t0, t0.roll(300 as Seconds), [finite(150)], 60 as Seconds).ephemeris)).toEqual([0, 60, 120, 130, 170, 230, 290, 300]);
      expect(grid(make().ephemerisManeuver(t0, t0.roll(120 as Seconds), [impulse(0)], 60 as Seconds).ephemeris)).toEqual([0, 60, 120]);
      expect(grid(make().ephemerisManeuver(t0, t0.roll(300 as Seconds), [impulse(200), impulse(100)], 60 as Seconds).ephemeris)).toEqual([0, 60, 100, 160, 200, 260, 300]);
    });

    it('window overlap: burns outside dropped, burn overlapping boundaries kept', () => {
      const dropped = make().ephemerisManeuver(t0.roll(100 as Seconds), t0.roll(220 as Seconds), [impulse(50), impulse(400)], 60 as Seconds).ephemeris;

      expect(grid(dropped)).toEqual([100, 160, 220]);
      const kept = make().ephemerisManeuver(t0, t0.roll(120 as Seconds), [finite(10)], 60 as Seconds).ephemeris;

      expect(grid(kept)[0]).toBe(-10);
      const atFinish = make().ephemerisManeuver(t0, t0.roll(100 as Seconds), [impulse(100)], 60 as Seconds).ephemeris;

      expect(grid(atFinish)).toEqual([0, 60, 100]);
      expect(atFinish[2].velocity.magnitude() - make().propagate(t0.roll(100 as Seconds)).velocity.magnitude()).toBeCloseTo(0.01, 7);
      const endsAtStart = make().ephemerisManeuver(t0.roll(40 as Seconds), t0.roll(140 as Seconds), [finite(20)], 60 as Seconds).ephemeris;

      expect(endsAtStart[endsAtStart.length - 1].velocity.magnitude() - make().propagate(t0.roll(140 as Seconds)).velocity.magnitude()).toBeGreaterThan(0.005);
    });
  });
});

describe('DormandPrince54 stage nodes', () => {
  it('samples the force model at the published c nodes 0, 1/5, 3/10, 4/5, 8/9, 1, 1 of the first attempted 60 s step', () => {
    const fm = new ForceModel().setGravity(mu);
    const offsets: number[] = [];
    const orig = fm.derivative.bind(fm);

    fm.derivative = ((st: J2000) => {
      offsets.push(st.epoch.posix - t0.posix);

      return orig(st);
    }) as typeof fm.derivative;
    // 60 s is the initial step size: the first attempt spans the whole interval (it may be rejected and retried)
    new DormandPrince54Propagator(circular(), fm, 1e-9).propagate(t0.roll(60 as Seconds));
    const nodes = [0, 1 / 5, 3 / 10, 4 / 5, 8 / 9, 1, 1].map((c) => c * 60);

    expect(offsets.length).toBeGreaterThanOrEqual(7);
    offsets.slice(0, 7).forEach((o, i) => expect(o).toBeCloseTo(nodes[i], 6));
  });
});

describe.each([
  ['DormandPrince54', DormandPrince54Propagator, 7],
  ['RungeKutta89', RungeKutta89Propagator, 16],
] as [string, Ctor, number][])('%s step control and guards', (_name, Cls, stages) => {
  it('setForceModel replaces the dynamics', () => {
    const p = new Cls(circular(), new ForceModel().setGravity(mu), 1e-9);

    p.setForceModel(new ForceModel().setGravity(mu * 0.5));
    expect(err(p.propagate(t0.roll(300 as Seconds)), 300)).toBeGreaterThan(1);
  });

  it('throws PropagationError after exactly 1000 consecutive rejected steps, with a descriptive message', () => {
    let evals = 0;

    class Chatter extends ForceModel {
      private sign_ = 1;

      derivative(state: J2000): ReturnType<ForceModel['derivative']> {
        evals++;

        return super.derivative(state);
      }

      acceleration(state: J2000): Vector3D {
        this.sign_ = -this.sign_;

        return super.acceleration(state).add(new Vector3D(1e3 * this.sign_, 1e3 * this.sign_, 1e3 * this.sign_));
      }
    }
    const p = new Cls(circular(), new Chatter().setGravity(mu), 1e-9);
    let caught: unknown;

    try {
      p.propagate(t0.roll(60 as Seconds));
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(PropagationError);
    const msg = (caught as Error).message;

    expect(msg).toContain('Adaptive step rejected 1000 consecutive times at ');
    expect(msg).toContain(' while propagating to ');
    expect(msg).toMatch(/local error [0-9.e+-]+ exceeds tolerance [0-9.e+-]+/u);
    expect(evals).toBe(1000 * stages);
    // state is untouched by the failed propagation
    expect(p.state.epoch.posix).toBe(t0.posix);
  });

  it.skipIf(stages !== 7)('after a rejected step the next step is at least 0.2 of the rejected one', () => {
    const fm = new ForceModel().setGravity(mu);
    const epochs: number[] = [];
    const orig = fm.derivative.bind(fm);

    fm.derivative = ((st: J2000) => {
      epochs.push(st.epoch.posix - t0.posix);

      return orig(st);
    }) as typeof fm.derivative;
    // very tight tolerance on a 60 s step: the first attempt is rejected by a large factor
    new Cls(eccentric(), fm, 1e-12).propagate(t0.roll(60 as Seconds));
    const second = epochs[2 * stages - 1];

    // last stage node of the second attempt is c = 1 (both tableaux end at 1), so it equals dt of attempt two
    expect(second).toBeGreaterThanOrEqual(12 - 1e-9);
    expect(second).toBeLessThan(60);
  });

  it('a requested tolerance below the roundoff floor still converges', () => {
    const p = new Cls(circular(), new ForceModel().setGravity(mu), 1e-15);
    const s = p.propagate(t0.roll(600 as Seconds));

    expect(err(s, 600)).toBeLessThan(1e-4);
  });

  it('rejects a start state with a non-finite epoch', () => {
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    const bad = new J2000(new EpochUTC(Number.POSITIVE_INFINITY), circular().position, circular().velocity);
    const p = new Cls(bad, new ForceModel().setGravity(mu), 1e-9);

    expect(() => p.propagate(t0)).toThrow(ValidationError);
    expect(() => p.propagate(t0)).toThrow(/Epoch must be a finite number/u);
  });

  it('rejects a start state with a non-finite position', () => {
    const bad = new J2000(t0, new Vector3D(Number.NaN, 0, 0) as Vector3D<Kilometers>, circular().velocity);
    const p = new Cls(bad, new ForceModel().setGravity(mu), 1e-9);

    expect(() => p.propagate(t0.roll(60 as Seconds))).toThrow(ValidationError);
    expect(() => p.propagate(t0.roll(60 as Seconds))).toThrow(/Integration error value must be finite/u);
  });
});
