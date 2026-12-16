import { ForceModel } from '../../force/ForceModel';
import { Thrust } from '../../force/Thrust';
import { Earth } from '../../body/Earth';
import { EpochUTC, J2000, Kilometers, KilometersPerSecond, MetersPerSecond, Seconds, SecondsPerMeterPerSecond, Vector3D } from '../../main';
import { RungeKutta4Propagator } from '../RungeKutta4Propagator';

const mu = Earth.mu;
const R = 7000;
const n = Math.sqrt(mu / R ** 3);
const v0 = Math.sqrt(mu / R);
const t0 = EpochUTC.fromDateTime(new Date('2024-01-01T00:00:00.000Z'));
const circular = (): J2000 => new J2000(t0, new Vector3D(R, 0, 0) as Vector3D<Kilometers>, new Vector3D(0, v0, 0) as Vector3D<KilometersPerSecond>);
const make = (h = 15): RungeKutta4Propagator => new RungeKutta4Propagator(circular(), new ForceModel().setGravity(mu), h);
const exact = (t: number): [number, number] => [R * Math.cos(n * t), R * Math.sin(n * t)];
const err = (s: J2000, t: number): number => {
  const [x, y] = exact(t);

  return Math.hypot(s.position.x - x, s.position.y - y, s.position.z);
};
const impulse = (sec: number): Thrust => new Thrust(t0.roll(sec as Seconds), 0 as MetersPerSecond, 10 as MetersPerSecond, 0 as MetersPerSecond);
const finite = (sec: number): Thrust =>
  new Thrust(t0.roll(sec as Seconds), 0 as MetersPerSecond, 10 as MetersPerSecond, 0 as MetersPerSecond, 4 as SecondsPerMeterPerSecond);
const grid = (e: J2000[]): number[] => e.map((s) => Math.round(s.epoch.posix - t0.posix));

describe('RungeKutta4Propagator mutation kills', () => {
  it('matches the analytic circular two-body orbit forward and backward', () => {
    const p = make(15);
    const fwd = p.propagate(t0.roll(1000 as Seconds));

    expect(err(fwd, 1000)).toBeLessThan(1e-3);
    expect(fwd.epoch.posix - t0.posix).toBeCloseTo(1000, 6);
    // velocity direction: v = r*n*(-sin, cos)
    expect(fwd.velocity.x).toBeCloseTo(-R * n * Math.sin(n * 1000), 5);
    expect(fwd.velocity.y).toBeCloseTo(R * n * Math.cos(n * 1000), 5);
    const q = make(15);
    const back = q.propagate(t0.roll(-1000 as Seconds));

    expect(err(back, -1000)).toBeLessThan(1e-3);
    expect(back.epoch.posix - t0.posix).toBeCloseTo(-1000, 6);
    expect(back.velocity.x).toBeCloseTo(R * n * Math.sin(n * 1000), 5);
  });

  it('forward then backward returns to the start', () => {
    const p = make(20);

    p.propagate(t0.roll(900 as Seconds));
    const back = p.propagate(t0);

    expect(back.position.subtract(circular().position).magnitude()).toBeLessThan(1e-3);
    expect(p.state).toBe(back);
  });

  it('is fourth order in the step size', () => {
    const e60 = err(make(60).propagate(t0.roll(1200 as Seconds)), 1200);
    const e30 = err(make(30).propagate(t0.roll(1200 as Seconds)), 1200);
    const ratio = e60 / e30;

    expect(e30).toBeGreaterThan(0);
    expect(ratio).toBeGreaterThan(12);
    expect(ratio).toBeLessThan(20);
  });

  it('uses the absolute value of a negative step size in constructor and setStepSize', () => {
    const a = new RungeKutta4Propagator(circular(), new ForceModel().setGravity(mu), -45).propagate(t0.roll(500 as Seconds));
    const b = make(45).propagate(t0.roll(500 as Seconds));
    const c = make(15);

    c.setStepSize(-45);
    const d = c.propagate(t0.roll(500 as Seconds));

    expect(a.position.subtract(b.position).magnitude()).toBe(0);
    expect(d.position.subtract(b.position).magnitude()).toBe(0);
  });

  it('final partial step reaches the exact epoch', () => {
    const p = make(30);
    const s = p.propagate(t0.roll(100 as Seconds));

    expect(s.epoch.posix - t0.posix).toBeCloseTo(100, 6);
    expect(err(s, 100)).toBeLessThan(1e-4);
  });

  it('conserves two-body energy and angular momentum over an orbit', () => {
    const p = make(15);
    const period = 2 * Math.PI / n;
    const s = p.propagate(t0.roll(period as Seconds));
    const e = (x: J2000): number => 0.5 * x.velocity.magnitude() ** 2 - mu / x.position.magnitude();
    const h = (x: J2000): number => x.position.cross(x.velocity).magnitude();

    expect(e(s) / e(circular())).toBeCloseTo(1, 8);
    expect(h(s) / h(circular())).toBeCloseTo(1, 8);
  });

  it('setForceModel switches the dynamics', () => {
    const p = make(30);

    p.setForceModel(new ForceModel().setGravity(mu * 0.5));
    const s = p.propagate(t0.roll(300 as Seconds));

    expect(err(s, 300)).toBeGreaterThan(1);
  });

  it('reset, checkpoint, clearCheckpoints and restore', () => {
    const p = make(30);

    expect(p.checkpoint()).toBe(0);
    p.propagate(t0.roll(300 as Seconds));
    const mid = p.state;

    expect(p.checkpoint()).toBe(1);
    p.propagate(t0.roll(600 as Seconds));
    p.restore(1);
    expect(p.state).toBe(mid);
    p.restore(0);
    expect(p.state.epoch.posix).toBe(t0.posix);
    p.propagate(t0.roll(600 as Seconds));
    p.reset();
    expect(p.state.epoch.posix).toBe(t0.posix);
    expect(p.state.position.x).toBe(R);
    p.clearCheckpoints();
    expect(p.checkpoint()).toBe(0);
  });

  describe('maneuver', () => {
    it('impulsive burn returns one state: coast position, velocity plus 10 m/s along track', () => {
      const p = make(30);
      const out = p.maneuver(impulse(120));
      const coast = make(30).propagate(t0.roll(120 as Seconds));

      expect(out).toHaveLength(1);
      expect(out[0]).toBe(p.state);
      expect(out[0].position.subtract(coast.position).magnitude()).toBeLessThan(1e-9);
      expect(out[0].velocity.subtract(coast.velocity).magnitude()).toBeCloseTo(0.01, 9);
      expect(out[0].velocity.magnitude() - coast.velocity.magnitude()).toBeCloseTo(0.01, 7);
    });

    it('finite burn: states from burn start to stop, 10 m/s total, force cleared afterwards', () => {
      const p = make(10);
      const out = p.maneuver(finite(100), 15);

      // duration 40 s centred on 100 s: 80..120 at 15 s intervals
      expect(grid(out)).toEqual([80, 95, 110, 120]);
      const coast = make(10).propagate(t0.roll(120 as Seconds));
      const dv = out[out.length - 1].velocity.magnitude() - coast.velocity.magnitude();

      expect(dv).toBeCloseTo(0.01, 4);
      // after the burn the thrust must be gone: coasting on from 120 conserves orbital energy
      const e1 = 0.5 * out[3].velocity.magnitude() ** 2 - mu / out[3].position.magnitude();
      const after = p.propagate(t0.roll(600 as Seconds));
      const e2 = 0.5 * after.velocity.magnitude() ** 2 - mu / after.position.magnitude();

      expect(e2 / e1).toBeCloseTo(1, 8);
    });

    it('finite burn default interval is 60 s', () => {
      const p = make(10);
      const out = p.maneuver(new Thrust(t0.roll(200 as Seconds), 0 as MetersPerSecond, 50 as MetersPerSecond, 0 as MetersPerSecond, 4 as SecondsPerMeterPerSecond));

      // duration 200 s, 100..300
      expect(grid(out)).toEqual([100, 160, 220, 280, 300]);
    });
  });

  describe('ephemerisManeuver', () => {
    it('no maneuvers: start state then interval steps clipped at finish', () => {
      const p = make(30);

      expect(grid(p.ephemerisManeuver(t0, t0.roll(250 as Seconds), [], 60 as Seconds).ephemeris)).toEqual([0, 60, 120, 180, 240, 250]);
    });

    it('impulsive burn: stops at the burn and pushes the post-burn state once', () => {
      const p = make(30);
      const eph = p.ephemerisManeuver(t0, t0.roll(300 as Seconds), [impulse(150)], 60 as Seconds).ephemeris;

      expect(grid(eph)).toEqual([0, 60, 120, 150, 210, 270, 300]);
      const coast = make(30).propagate(t0.roll(150 as Seconds));

      expect(eph[3].velocity.subtract(coast.velocity).magnitude()).toBeCloseTo(0.01, 9);
    });

    it('finite burn: states inside the burn window are included', () => {
      const p = make(10);
      const eph = p.ephemerisManeuver(t0, t0.roll(300 as Seconds), [finite(150)], 60 as Seconds).ephemeris;

      // burn 130..170
      expect(grid(eph)).toEqual([0, 60, 120, 130, 170, 230, 290, 300]);
    });

    it('burn starting at span start: no extra start state', () => {
      const p = make(30);
      const eph = p.ephemerisManeuver(t0, t0.roll(120 as Seconds), [impulse(0)], 60 as Seconds).ephemeris;

      expect(grid(eph)).toEqual([0, 60, 120]);
      expect(eph[0].velocity.magnitude() - v0).toBeCloseTo(0.01, 7);
    });

    it('burn overlapping the span start via its stop time is kept; burns fully outside are dropped', () => {
      const p = make(10);
      // finite burn centred at 10 s spans -10..30 s, overlaps start=0
      const kept = p.ephemerisManeuver(t0, t0.roll(120 as Seconds), [finite(10)], 60 as Seconds).ephemeris;

      expect(grid(kept)[0]).toBe(-10);
      const q = make(10);
      const dropped = q.ephemerisManeuver(t0.roll(100 as Seconds), t0.roll(220 as Seconds), [impulse(50), impulse(400)], 60 as Seconds).ephemeris;

      expect(grid(dropped)).toEqual([100, 160, 220]);
      expect(dropped[2].velocity.magnitude() - make(10).propagate(t0.roll(220 as Seconds)).velocity.magnitude()).toBeCloseTo(0, 9);
    });

    it('burn whose stop equals span start is kept, whose start equals finish is kept', () => {
      const a = make(10).ephemerisManeuver(t0.roll(40 as Seconds), t0.roll(140 as Seconds), [finite(20)], 60 as Seconds).ephemeris;
      // burn 0..40 ends exactly at span start (40): included, burn applied before span start
      const coast = make(10).propagate(t0.roll(140 as Seconds));

      expect(a[a.length - 1].velocity.magnitude() - coast.velocity.magnitude()).toBeGreaterThan(0.005);
      const b = make(10).ephemerisManeuver(t0, t0.roll(100 as Seconds), [impulse(100)], 60 as Seconds).ephemeris;

      expect(grid(b)).toEqual([0, 60, 100]);
      expect(b[2].velocity.magnitude() - make(10).propagate(t0.roll(100 as Seconds)).velocity.magnitude()).toBeCloseTo(0.01, 7);
    });

    it('unsorted burns are processed in time order', () => {
      const p = make(30);
      const eph = p.ephemerisManeuver(t0, t0.roll(300 as Seconds), [impulse(200), impulse(100)], 60 as Seconds).ephemeris;

      expect(grid(eph)).toEqual([0, 60, 100, 160, 200, 260, 300]);
    });

    it('does not reorder the caller list', () => {
      const list = [impulse(200), impulse(100)];

      make(30).ephemerisManeuver(t0, t0.roll(300 as Seconds), list, 60 as Seconds);
      expect(list[0].center.posix).toBeGreaterThan(list[1].center.posix);
    });
  });
});
