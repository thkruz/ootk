/**
 * @file Long-way (transfer angle above 180 deg) and degenerate-geometry tests for GoodingIOD.
 * Truth comes from the Kepler propagator that generated the synthetic observations; the ranges
 * handed to the solver are the exact slant ranges, so only the transfer geometry is under test.
 */
import { ClassicalElements, DEG2RAD, Degrees, Kilometers, Radians, Seconds, Vector3D } from '@src/main';
import { GroundStation } from '../../objects/GroundStation';
import { RadecTopocentric } from '@src/observation';
import { ObservationOptical } from '@src/observation/ObservationOptical';
import { GoodingIOD } from '@src/orbit-determination';
import { OrbitDeterminationError } from '@src/errors';
import { KeplerPropagator } from '@src/propagator/KeplerPropagator';
import { EpochUTC } from '@src/time';

function arc(sma: number, incDeg: number, offsetsSec: number[]) {
  const t0 = EpochUTC.fromDateTimeString('2025-11-22T02:00:00.000Z');
  const prop = new KeplerPropagator(new ClassicalElements({
    epoch: t0,
    semimajorAxis: sma as Kilometers,
    eccentricity: 0.001,
    inclination: incDeg * DEG2RAD as Radians,
    argPerigee: 0 as Radians,
    rightAscension: 43 * DEG2RAD as Radians,
    trueAnomaly: 0 as Radians,
  }));
  const sensor = new GroundStation({ lat: 41.75 as Degrees, lon: -70.54 as Degrees, alt: 0.1 as Kilometers });
  const ts = offsetsSec.map((o) => t0.roll(o as Seconds));
  const truth = ts.map((t) => prop.propagate(t));
  const sites = ts.map((t) => sensor.toJ2000(t.toDateTime()));
  const obs = ts.map((t, i) => new ObservationOptical(sites[i], RadecTopocentric.fromStateVector(truth[i], sites[i])));
  const range = (i: number) => truth[i].position.subtract(sites[i].position).magnitude() as Kilometers;
  const sweepDeg = (Math.acos(truth[0].position.normalize().dot(truth[2].position.normalize())) / DEG2RAD);
  // true angle swept along the orbit: elapsed time times mean motion
  const meanMotion = Math.sqrt(398_600.4418 / (sma ** 3));
  const traveledDeg = ((offsetsSec[offsetsSec.length - 1] - offsetsSec[0]) * meanMotion) / DEG2RAD;

  return { obs, truth, range, sweepDeg, traveledDeg };
}

describe('GoodingIOD long-way transfers', () => {
  // 7000 km orbit, period about 5829 s: 0 -> 4000 s is a 247 deg sweep, the chord angle seen from Earth is 113 deg
  const long = arc(7_000, 30, [0, 2_000, 4_000]);
  // 0 -> 1600 s is a 99 deg sweep
  const short = arc(7_000, 30, [0, 800, 1_600]);

  it('the test arc really sweeps more than 180 deg while the position angle is below 180 deg', () => {
    expect(long.traveledDeg).toBeGreaterThan(180);
    expect(short.traveledDeg).toBeLessThan(180);
    expect(long.sweepDeg).toBeGreaterThan(100);
    expect(long.sweepDeg).toBeLessThan(120);
    expect(short.sweepDeg).toBeGreaterThan(95);
    expect(short.sweepDeg).toBeLessThan(105);
  });

  it('recovers a 247 deg arc with shortWay = false', () => {
    const iod = new GoodingIOD();
    const state = iod.solve(long.obs[0], long.obs[1], long.obs[2], long.range(0), long.range(2), 0, false);

    expect(state.position.distance(long.truth[1].position)).toBeLessThan(1);
    expect(state.velocity.distance(long.truth[1].velocity)).toBeLessThan(1e-3);
    expect(Math.abs(iod.getRange2() - long.range(1))).toBeLessThan(1);
  });

  it('recovers a 99 deg arc with shortWay = true', () => {
    const state = new GoodingIOD().solve(short.obs[0], short.obs[1], short.obs[2], short.range(0), short.range(2), 0, true);

    expect(state.position.distance(short.truth[1].position)).toBeLessThan(1);
    expect(state.velocity.distance(short.truth[1].velocity)).toBeLessThan(1e-3);
  });

  it('the wrong direction on the 247 deg arc is rejected with an OrbitDeterminationError', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let err: unknown = null;

    try {
      new GoodingIOD().solve(long.obs[0], long.obs[1], long.obs[2], long.range(0), long.range(2), 0, true);
    } catch (e) {
      err = e;
    }
    vi.restoreAllMocks();
    expect(err).toBeInstanceOf(OrbitDeterminationError);
  });

  it('the long way on a 99 deg arc fails with an OrbitDeterminationError, not an integrator error', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let err: unknown = null;

    try {
      new GoodingIOD().solve(short.obs[0], short.obs[1], short.obs[2], short.range(0), short.range(2), 0, false);
    } catch (e) {
      err = e;
    }
    vi.restoreAllMocks();
    expect(err).toBeInstanceOf(OrbitDeterminationError);
    expect((err as OrbitDeterminationError).algorithm).toBeTruthy();
    expect((err as Error).message).toMatch(/could not propagate the transfer orbit/u);
  });
});

describe('GoodingIOD degenerate geometry', () => {
  const geo = arc(42_164, 4.5, [0, 300, 600]);

  it('three identical observations throw a degenerate-geometry error without convergence diagnostics', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let err: unknown = null;

    try {
      new GoodingIOD().solve(geo.obs[0], geo.obs[0], geo.obs[0], 38_000 as Kilometers, 38_000 as Kilometers);
    } catch (e) {
      err = e;
    }
    const warned = warn.mock.calls.length;

    vi.restoreAllMocks();
    expect(err).toBeInstanceOf(OrbitDeterminationError);
    expect((err as OrbitDeterminationError).algorithm).toBe('Gooding');
    expect((err as Error).message).toMatch(/^Degenerate geometry/u);
    expect(warned).toBe(0);
  });

  it('a predicted middle point exactly on line of sight 2 counts as converged, without diagnostics', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const r = 38_000;
    const los2 = geo.obs[1].observation.lineOfSight();
    let exactCross = -1;
    let predicted: Vector3D | null = null;

    // Built from the solver's own observer position: pick a range whose difference vector is exactly parallel to los2 (cross product exactly zero)
    vi.spyOn(GoodingIOD.prototype as unknown as { getPositionOnLoS2_: () => Vector3D }, 'getPositionOnLoS2_').mockImplementation(function (this: { vObserverPosition2_: Vector3D }) {
      if (predicted) {
        return predicted;
      }
      for (let k = 0.5; k < 1.5; k += 1 / 1024) {
        const p2 = this.vObserverPosition2_.add(los2.scale(k));

        if (los2.cross(p2.subtract(this.vObserverPosition2_)).magnitude() === 0) {
          predicted = p2;
          exactCross = 0;

          return p2;
        }
      }
      predicted = this.vObserverPosition2_.add(los2.scale(0.9));
      exactCross = los2.cross(predicted.subtract(this.vObserverPosition2_)).magnitude();

      return predicted;
    });

    const state = new GoodingIOD().solve(geo.obs[0], geo.obs[1], geo.obs[2], r as Kilometers, r as Kilometers);
    const warned = warn.mock.calls.length;

    vi.restoreAllMocks();
    expect(exactCross).toBe(0);
    expect(state.position.magnitude()).toBeGreaterThan(0);
    expect(warned).toBe(0);
  });
});
