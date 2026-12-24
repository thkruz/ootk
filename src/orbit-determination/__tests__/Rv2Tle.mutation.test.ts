import { Tle } from '../../coordinate/Tle';
import { Sgp4 } from '../../main';
import { EpochUTC } from '../../time';
import { rv2tle, RvVector } from '../Rv2Tle';

const l1 = '1 25544U 98067A   25019.50000000  .00016717  00000-0  10270-3 0  9005';
const l2 = '2 25544  51.6400 208.9163 0006317  69.9862 290.2553 15.54225995 12345';
const dist = (a: RvVector, b: RvVector): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const stateAt = (min: number): { time: Date; position: RvVector; velocity: RvVector } => {
  const sv = Sgp4.propagate(Sgp4.createSatrec(l1, l2), min);

  return { time: new Date(new Tle(l1, l2).epoch.toDateTime().getTime() + min * 60_000), position: sv.position as RvVector, velocity: sv.velocity as RvVector };
};
const refit = (r: { tle1: string; tle2: string }, time: Date): RvVector => {
  const t = new Tle(r.tle1 as never, r.tle2 as never);

  return Sgp4.propagate(Sgp4.createSatrec(r.tle1, r.tle2), EpochUTC.fromDateTime(time).difference(t.epoch) / 60).position as RvVector;
};

describe('rv2tle mutation targets', () => {
  it('reported positionErrorKm equals the independently measured distance of the fitted TLE', () => {
    const s = stateAt(10);
    // Perturb the state so the fit is not trivially exact, and stop early so the error is not ~0.
    const r = rv2tle(s.time, s.position, { x: s.velocity.x + 0.01, y: s.velocity.y, z: s.velocity.z } as RvVector, { maxIterations: 1 });

    expect(r).not.toBeNull();
    expect(r!.iterations).toBe(1);
    expect(r!.positionErrorKm).toBeGreaterThan(1e-3);
    expect(r!.positionErrorKm).toBeCloseTo(dist(refit(r!, s.time), s.position), 6);
  });

  it('with the default tolerance, a state that converges reports an error under 1e-4 km before the iteration cap', () => {
    const s = stateAt(0);
    const r = rv2tle(s.time, s.position, s.velocity);

    expect(r!.positionErrorKm).toBeLessThan(1e-4);
    expect(r!.iterations).toBeLessThan(15);
    expect(r!.iterations).toBeGreaterThanOrEqual(1);
  });

  it('a loose tolerance stops at the first iteration; a tight one needs more iterations and a smaller error', () => {
    const s = stateAt(0);
    const loose = rv2tle(s.time, s.position, s.velocity, { toleranceKm: 1e6 });
    const tight = rv2tle(s.time, s.position, s.velocity, { toleranceKm: 1e-6 });

    expect(loose!.iterations).toBe(1);
    expect(tight!.iterations).toBeGreaterThan(1);
    expect(tight!.positionErrorKm).toBeLessThan(loose!.positionErrorKm);
  });

  it('maxIterations bounds the loop and the best result never gets worse with more iterations', () => {
    const s = stateAt(40);
    const a = rv2tle(s.time, s.position, s.velocity, { maxIterations: 1, toleranceKm: 1e-12 });
    const b = rv2tle(s.time, s.position, s.velocity, { maxIterations: 3, toleranceKm: 1e-12 });

    expect(a!.iterations).toBe(1);
    expect(b!.iterations).toBeLessThanOrEqual(3);
    expect(b!.positionErrorKm).toBeLessThanOrEqual(a!.positionErrorKm);
  });

  it('maxIterations 0 yields null (no fit attempted)', () => {
    const s = stateAt(5);

    expect(rv2tle(s.time, s.position, s.velocity, { maxIterations: 0 })).toBeNull();
  });

  it('fits states all around the orbit (exercises argument-of-latitude wrap near 0 and 2 pi)', () => {
    for (let m = 0; m < 93; m += 3) {
      const s = stateAt(m);
      const r = rv2tle(s.time, s.position, s.velocity);

      expect(r).not.toBeNull();
      expect(dist(refit(r!, s.time), s.position)).toBeLessThan(1e-2);
    }
  });

});
