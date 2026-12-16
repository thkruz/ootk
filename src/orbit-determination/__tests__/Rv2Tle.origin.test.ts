import { expect, it } from 'vitest';
import { Sgp4 } from '../../main';
import { rv2tle, RvVector } from '../Rv2Tle';

it('rv2tle returns null (not a NaN TLE) for a zero position vector', () => {
  const l1 = '1 25544U 98067A   25019.50000000  .00016717  00000-0  10270-3 0  9005';
  const l2 = '2 25544  51.6400 208.9163 0006317  69.9862 290.2553 15.54225995 12345';
  const sv = Sgp4.propagate(Sgp4.createSatrec(l1, l2), 5);
  const r = rv2tle(new Date('2026-12-14T00:00:00Z'), { x: 0, y: 0, z: 0 } as RvVector, sv.velocity as RvVector);

  expect(r === null || (!r.tle2.includes('NaN') && Number.isFinite(r.positionErrorKm))).toBe(true);
});
