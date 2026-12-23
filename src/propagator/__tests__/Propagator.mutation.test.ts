import { Thrust } from '../../force/Thrust';
import { EpochUTC, J2000, Kilometers, KilometersPerSecond, MetersPerSecond, Seconds, SecondsPerMeterPerSecond, Vector3D } from '../../main';
import { KeplerPropagator } from '../KeplerPropagator';
import { Propagator } from '../Propagator';

const t0 = EpochUTC.fromDateTime(new Date('2024-01-01T00:00:00.000Z'));

class Recorder extends Propagator {
  calls: number[] = [];
  private s_ = new J2000(t0, new Vector3D(7000, 0, 0) as Vector3D<Kilometers>, new Vector3D(0, 7.5, 0) as Vector3D<KilometersPerSecond>);

  propagate(epoch: EpochUTC): J2000 {
    this.calls.push(Math.round((epoch.posix - t0.posix) * 1e6) / 1e6);
    this.s_ = new J2000(epoch, this.s_.position, this.s_.velocity);

    return this.s_;
  }
  reset(): void { /* unused */ }
  checkpoint(): number {
    return 0;
  }
  restore(): void { /* unused */ }
  clearCheckpoints(): void { /* unused */ }
  get state(): J2000 {
    return this.s_;
  }
}

describe('Propagator base sampling', () => {
  it('only adds automatic Kepler boundary samples for uniform default-order Lagrange fits', () => {
    const prop = new KeplerPropagator(new Recorder().state.toClassicalElements());
    const uniform = prop.ephemeris(t0, t0.roll(720 as Seconds));
    const shortened = prop.ephemeris(t0, t0.roll(721 as Seconds));
    const explicit = prop.ephemeris(t0, t0.roll(720 as Seconds), undefined, { paddingSamples: 2 });

    // Lagrange stores time and three position components as float64 per node.
    expect(uniform.toLagrange().sizeBytes).toBe(23 * 32);
    expect(uniform.toLagrange(6).sizeBytes).toBe(13 * 32);
    expect(shortened.toLagrange().sizeBytes).toBe(14 * 32);
    expect(explicit.toLagrange().sizeBytes).toBe(17 * 32);
    expect(explicit.toLagrange().window()).toEqual(explicit.window());
  });

  it('pads both sides while preserving the original grid and shortened final interval', () => {
    const p = new Recorder();
    const eph = p.ephemeris(t0, t0.roll(150 as Seconds), 60 as Seconds, { paddingSamples: 2 });

    expect(p.calls).toEqual([-120, -60, 0, 60, 120, 150, 210, 270]);
    expect(eph.ephemeris).toHaveLength(8);
    expect(p.state.epoch.posix).toBe(t0.posix + 270);
  });

  it('can center a single requested epoch and rejects invalid padding before propagation', () => {
    const p = new Recorder();

    for (const paddingSamples of [-1, 0.5, NaN, Infinity]) {
      expect(() => p.ephemeris(t0, t0, undefined, { paddingSamples })).toThrow(/paddingSamples/u);
    }
    expect(() => p.ephemeris(t0, t0, 0 as Seconds, { paddingSamples: 1 })).toThrow(/interval/u);
    expect(p.calls).toEqual([]);
    p.ephemeris(t0, t0, undefined, { paddingSamples: 1 });
    expect(p.calls).toEqual([-60, 0, 60]);
  });

  it('ephemeris samples start, every interval, and stop exactly', () => {
    const p = new Recorder();
    const eph = p.ephemeris(t0, t0.roll(150 as Seconds), 60 as Seconds).ephemeris;

    expect(p.calls).toEqual([0, 60, 120, 150]);
    expect(eph.map((s) => Math.round(s.epoch.posix - t0.posix))).toEqual([0, 60, 120, 150]);
  });

  it('a span that is an exact multiple of the interval has no duplicate final sample', () => {
    const p = new Recorder();

    p.ephemeris(t0, t0.roll(120 as Seconds), 60 as Seconds);
    expect(p.calls).toEqual([0, 60, 120]);
  });

  it('non-positive interval or empty span gives only the start', () => {
    const a = new Recorder();

    a.ephemeris(t0, t0.roll(100 as Seconds), 0 as Seconds);
    expect(a.calls).toEqual([0]);
    const b = new Recorder();

    b.ephemeris(t0, t0.roll(100 as Seconds), -30 as Seconds);
    expect(b.calls).toEqual([0]);
    const c = new Recorder();

    c.ephemeris(t0.roll(100 as Seconds), t0, 30 as Seconds);
    expect(c.calls).toEqual([100]);
  });

  it('default interval is 60 s', () => {
    const p = new Recorder();

    p.ephemeris(t0, t0.roll(130 as Seconds));
    expect(p.calls).toEqual([0, 60, 120, 130]);
  });

  it('base maneuver samples the burn window start to stop', () => {
    const p = new Recorder();
    // 10 m/s * 4 s per m/s = 40 s burn centred at 100 s: 80..120
    const m = new Thrust(t0.roll(100 as Seconds), 0 as MetersPerSecond, 10 as MetersPerSecond, 0 as MetersPerSecond, 4 as SecondsPerMeterPerSecond);
    const out = p.maneuver(m, 15 as Seconds);

    expect(p.calls).toEqual([80, 95, 110, 120]);
    expect(out.map((s) => Math.round(s.epoch.posix - t0.posix))).toEqual([80, 95, 110, 120]);
  });

  it('base ephemerisManeuver ignores maneuvers and samples plainly', () => {
    const p = new Recorder();
    const m = new Thrust(t0.roll(100 as Seconds), 0 as MetersPerSecond, 10 as MetersPerSecond, 0 as MetersPerSecond);

    p.ephemerisManeuver(t0, t0.roll(100 as Seconds), [m], 50 as Seconds);
    expect(p.calls).toEqual([0, 50, 100]);
  });
});
