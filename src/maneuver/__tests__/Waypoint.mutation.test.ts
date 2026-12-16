import { StateInterpolator } from '@src/interpolator/StateInterpolator';
import {
  ClassicalElements, DEG2RAD, EpochUTC, ForceModel, J2000, Kilometers, MetersPerSecond, Radians, RIC, Seconds, SecondsPerMeterPerSecond, Thrust,
} from '@src/main';
import { RungeKutta89Propagator } from '@src/propagator/RungeKutta89Propagator';
import { KeplerPropagator } from '@src/propagator/KeplerPropagator';
import { Waypoint } from '../Waypoint';
import { Vector3D } from '@src/operations/Vector3D';

const epoch0 = EpochUTC.fromDateTimeString('2024-01-01T00:00:00.000Z');

const circ = (nuDeg: number): J2000 => J2000.fromClassicalElements(new ClassicalElements({
  epoch: epoch0,
  semimajorAxis: 7000 as Kilometers,
  eccentricity: 0,
  inclination: (30 * DEG2RAD) as Radians,
  rightAscension: 0 as Radians,
  argPerigee: 0 as Radians,
  trueAnomaly: (nuDeg * DEG2RAD) as Radians,
}));

const targetState = circ(10);
const targetProp = new KeplerPropagator(targetState.toClassicalElements());
const target = { interpolate: (e: EpochUTC) => targetProp.propagate(e) } as unknown as StateInterpolator;

describe('Waypoint.toManeuvers (two-body Lambert, independent propagation)', () => {
  const interceptor = circ(0);
  const wpEpoch = epoch0.roll(1500 as Seconds);
  const wp = new Waypoint(wpEpoch, new Vector3D(0 as Kilometers, 0 as Kilometers, 0 as Kilometers));

  it('the Lambert burn carries the interceptor onto the waypoint at the waypoint epoch', () => {
    const out = Waypoint.toManeuvers(interceptor, epoch0, [wp], target, null, null);

    expect(out).toHaveLength(1);
    expect(out[0].center.difference(epoch0)).toBeCloseTo(0, 6);
    const prop = new RungeKutta89Propagator(interceptor);

    prop.maneuver(out[0]);
    const arrive = prop.propagate(wpEpoch);
    const tgt = target.interpolate(wpEpoch) as J2000;

    expect(arrive.position.distance(tgt.position)).toBeLessThan(0.5);
  });

  it('pre-maneuvers are applied to the state before the pivot and come first in the output, post-maneuvers last', () => {
    const pre = new Thrust(epoch0, 0 as MetersPerSecond, 10 as MetersPerSecond, 0 as MetersPerSecond, 0 as SecondsPerMeterPerSecond);
    const post = new Thrust(epoch0.roll(2000 as Seconds), 1 as MetersPerSecond, 0 as MetersPerSecond, 0 as MetersPerSecond, 0 as SecondsPerMeterPerSecond);
    const pivot = epoch0.roll(300 as Seconds);
    const out = Waypoint.toManeuvers(interceptor, pivot, [wp], target, [pre], [post]);

    expect(out).toHaveLength(3);
    expect(out[0]).toBe(pre);
    expect(out[2]).toBe(post);
    // The waypoint burn is computed from the post-pre-maneuver state at the pivot epoch.
    expect(out[1].center.difference(pivot)).toBeCloseTo(0, 6);
    const prop = new RungeKutta89Propagator(interceptor);

    prop.maneuver(pre);
    prop.maneuver(out[1]);
    const arrive = prop.propagate(wpEpoch);
    const tgt = target.interpolate(wpEpoch) as J2000;

    expect(arrive.position.distance(tgt.position)).toBeLessThan(0.5);
  });

  it('durationRate is stamped on each waypoint burn', () => {
    const out = Waypoint.toManeuvers(interceptor, epoch0, [wp], target, null, null, { durationRate: 0.25 });

    expect(out[0].durationRate).toBe(0.25);
  });

  it('chained waypoints: each burn starts from the state reached at the previous waypoint', () => {
    const wp2 = new Waypoint(epoch0.roll(3000 as Seconds), new Vector3D(5 as Kilometers, 0 as Kilometers, 0 as Kilometers));
    const out = Waypoint.toManeuvers(interceptor, epoch0, [wp, wp2], target, null, null);

    expect(out).toHaveLength(2);
    expect(out[1].center.difference(wpEpoch)).toBeCloseTo(0, 6);
    const prop = new RungeKutta89Propagator(interceptor);

    prop.maneuver(out[0]);
    prop.maneuver(out[1]);
    const arrive = prop.propagate(wp2.epoch);
    const tgtState = target.interpolate(wp2.epoch) as J2000;
    const expected = new RIC(wp2.relativePosition, Vector3D.origin as never).toJ2000(tgtState);

    expect(arrive.position.distance(expected.position)).toBeLessThan(0.5);
  });

  it('refine=true returns a burn per waypoint whose miss distance is no worse than the unrefined burn', () => {
    const plain = Waypoint.toManeuvers(interceptor, epoch0, [wp], target, null, null);
    const refined = Waypoint.toManeuvers(interceptor, epoch0, [wp], target, null, null, { refine: true, maxIter: 60 });

    expect(refined).toHaveLength(1);
    const miss = (m: Thrust): number => {
      const p = new RungeKutta89Propagator(interceptor);

      p.maneuver(m);

      return p.propagate(wpEpoch).position.distance((target.interpolate(wpEpoch) as J2000).position);
    };

    expect(miss(refined[0])).toBeLessThanOrEqual(miss(plain[0]) + 1e-6);
    expect(refined[0].center.difference(plain[0].center)).toBeCloseTo(0, 6);
  });
});

describe('Waypoint multi-revolution and refine scoring', () => {
  const interceptor = circ(0);

  it('a waypoint more than one period away is solved with the whole revolutions counted', () => {
    const wpFar = new Waypoint(epoch0.roll(7000 as Seconds), new Vector3D(0 as Kilometers, 0 as Kilometers, 0 as Kilometers));
    const out = Waypoint.toManeuvers(interceptor, epoch0, [wpFar], target, null, null);
    const prop = new RungeKutta89Propagator(interceptor);

    prop.maneuver(out[0]);
    const arrive = prop.propagate(wpFar.epoch);

    expect(arrive.position.distance((target.interpolate(wpFar.epoch) as J2000).position)).toBeLessThan(0.5);
  });

  it('the refine score function equals the miss distance of _error and is zero-free for a wrong burn', () => {
    const wp = new Waypoint(epoch0.roll(1500 as Seconds), new Vector3D(0 as Kilometers, 0 as Kilometers, 0 as Kilometers));
    const m = new Thrust(epoch0, 0 as MetersPerSecond, 0 as MetersPerSecond, 0 as MetersPerSecond, 0 as SecondsPerMeterPerSecond);
    const fm = new ForceModel().setGravity();
    const score = Waypoint._refineManeuverScore(wp, m, interceptor, fm, target);
    const comps = new Float64Array([0, 0, 0]);

    expect(score(comps)).toBe(Waypoint._error(wp, m, interceptor, fm, target, comps));
    expect(score(comps)).toBeGreaterThan(100); // coasting leaves the 10 deg phase gap (about 1200 km)
  });

  it('refining two waypoints chains the post-burn state of the first into the second', () => {
    const wp1 = new Waypoint(epoch0.roll(1500 as Seconds), new Vector3D(0 as Kilometers, 0 as Kilometers, 0 as Kilometers));
    const wp2 = new Waypoint(epoch0.roll(3000 as Seconds), new Vector3D(0 as Kilometers, 0 as Kilometers, 0 as Kilometers));
    const guess = Waypoint.toManeuvers(interceptor, epoch0, [wp1, wp2], target, null, null);
    const out = Waypoint._refineManeuvers([wp1, wp2], guess, interceptor, new ForceModel().setGravity(), target, { maxIter: 60 });

    expect(out).toHaveLength(2);
    expect(out[1].center.difference(guess[1].center)).toBeCloseTo(0, 6);
    const prop = new RungeKutta89Propagator(interceptor, new ForceModel().setGravity());

    prop.maneuver(out[0]);
    prop.maneuver(out[1]);
    expect(prop.propagate(wp2.epoch).position.distance((target.interpolate(wp2.epoch) as J2000).position)).toBeLessThan(5);
  });
});

describe('Waypoint._refineManeuvers', () => {
  it('chains the states and keeps each maneuver center and duration rate', () => {
    const interceptor = circ(0);
    const wp = new Waypoint(epoch0.roll(1500 as Seconds), new Vector3D(0 as Kilometers, 0 as Kilometers, 0 as Kilometers));
    const guess = Waypoint.toManeuvers(interceptor, epoch0, [wp], target, null, null, { durationRate: 0.5 });
    const out = Waypoint._refineManeuvers([wp], guess, interceptor, new ForceModel().setGravity(), target, { maxIter: 40 });

    expect(out).toHaveLength(1);
    expect(out[0].center).toBe(guess[0].center);
    expect(out[0].durationRate).toBe(0.5);
  });

  it('returns an empty list for no maneuvers', () => {
    expect(Waypoint._refineManeuvers([], [], circ(0), new ForceModel().setGravity(), target)).toEqual([]);
  });
});
