import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EpochUTC, Seconds, Tle } from '../../src/main';
import { rv2tle, RvVector } from '../../src/orbit-determination/Rv2Tle';

type Triple = [number, number, number];
const { inversion }: { inversion: [[number, number], Triple, Triple][] } =
  JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url), 'utf8'));

const xyz = ([x, y, z]: Triple) => ({ x, y, z });
const error = (a: RvVector, [x, y, z]: Triple) => Math.hypot(a.x - x, a.y - y, a.z - z);

describe('Quantized TLE selection against Orekit', () => {
  it.each([
    [1712664000000, 480, 5],
    [1712664000614, 710, 7],
    [1754973540898, 970, 4],
    // The sparse score hides excursions at 21 hours and 40 minutes respectively.
    [1712664000219, 0, 0],
    [1754973540640, 0, 0],
  ])('checks epoch state and day-ahead drift for %i', (ms, previousMin, newMax) => {
    const rows = inversion.filter(([[time]]) => time === ms);
    const [, p, v] = rows[0];
    const time = new Date(ms);
    const ids = { scc: '90123', intl: '26001A' };
    const previous = rv2tle(time, xyz(p), xyz(v), { ...ids, quantizationAware: false })!;
    const selected = rv2tle(time, xyz(p), xyz(v), ids)!;
    const before = new Tle(previous.tle1, previous.tle2);
    const after = new Tle(selected.tle1, selected.tle2);

    expect(selected.tle1).toBe(previous.tle1);
    expect(selected.tle2.slice(2, 7)).toBe(ids.scc);
    expect(rows).toHaveLength(8);
    if (!newMax) {
      expect(selected).toEqual(previous);
    }
    for (const [[, seconds], position, velocity] of rows) {
      const epoch = EpochUTC.fromDateTime(time).roll(seconds as Seconds);
      const oldState = before.propagate(epoch);
      const newState = after.propagate(epoch);
      const oldError = error(oldState.position, position);
      const newError = error(newState.position, position);

      if (seconds === 0) {
        expect(selected.positionErrorKm).toBeCloseTo(newError, 10);
        if (newMax) {
          expect(newError).toBeLessThan(oldError);
          expect(error(newState.velocity, velocity)).toBeLessThan(error(oldState.velocity, velocity));
        }
      }
      if (seconds % 3600 === 0 && seconds !== 75600) {
        expect(newError).toBeLessThanOrEqual(oldError + 1e-9);
      }
      if (seconds === 86400 && newMax) {
        expect(oldError * 1000).toBeGreaterThan(previousMin);
        expect(newError * 1000).toBeLessThan(newMax);
      }
    }
  });
});
