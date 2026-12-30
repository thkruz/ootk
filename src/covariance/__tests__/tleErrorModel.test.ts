import { describe, expect, it } from 'vitest';
import { estimateTleError, type TleErrorEstimate, type TleErrorInput } from '../tleErrorModel';

const estimate = (input: TleErrorInput): TleErrorEstimate => {
  const e = estimateTleError(input);

  if (!e) {
    throw new Error('no estimate');
  }

  return e;
};

const ORBITS: Record<string, Omit<TleErrorInput, 'ageDays'>> = {
  'station height payload': { perigee: 415, apogee: 422, bstar: 1.5e-4, isPayload: true },
  'debris at 750 km': { perigee: 720, apogee: 780, bstar: 2e-4 },
  'debris at 1,500 km': { perigee: 1450, apogee: 1550, bstar: 1e-4 },
  'transfer orbit rocket body': { perigee: 250, apogee: 35700, bstar: 3e-4 },
  'navigation payload': { perigee: 20180, apogee: 20190, isPayload: true },
  'geostationary payload': { perigee: 35780, apogee: 35795, isPayload: true },
  'geostationary debris': { perigee: 35600, apogee: 35900 },
  'Molniya orbit': { perigee: 2500, apogee: 38000 },
};

describe('estimateTleError', () => {
  // Table 1 of Flohrer et al. (2009): averaged sigma U, V, W in km.
  it.each([
    ['LEO', 700, 800, 0.102, 0.471, 0.126],
    ['MEO', 20000, 20200, 0.073, 0.131, 0.054],
    ['GTO', 300, 35700, 1.96, 3.897, 1.808],
    ['HEO', 500, 10000, 0.824, 1.367, 1.059],
    ['GEO', 35780, 35795, 0.359, 0.432, 0.086],
  ])('gives the published error at the epoch for %s', (_, perigee, apogee, radial, inTrack, crossTrack) => {
    const e = estimate({ ageDays: 0, perigee, apogee });

    expect(e).toMatchObject({ radial, inTrack, crossTrack });
    expect(e.rss).toBeCloseTo(Math.hypot(radial, inTrack, crossTrack), 12);
  });

  it.each(Object.entries(ORBITS))('grows with age in every direction: %s', (_, orbit) => {
    let last = estimate({ ...orbit, ageDays: 0 });

    for (const ageDays of [0.1, 0.5, 1, 2, 5, 10, 30, 90, 365]) {
      const next = estimate({ ...orbit, ageDays });

      expect(next.radial).toBeGreaterThan(last.radial);
      expect(next.inTrack).toBeGreaterThan(last.inTrack);
      expect(next.crossTrack).toBeGreaterThan(last.crossTrack);
      expect(next.rss).toBeGreaterThan(last.rss);
      last = next;
    }
  });

  /*
   * In-track difference (km, 68.3 percent point) between an old and a new element set of the same
   * object, measured from orbit history in December 2026. The estimate has to stay within a factor of two.
   */
  it.each([
    ['debris, 600 to 800 km, 7 days', { ageDays: 7, perigee: 720, apogee: 780, bstar: 2.5e-4 }, 9.4],
    ['debris, 600 to 800 km, 30 days', { ageDays: 30, perigee: 720, apogee: 780, bstar: 2.5e-4 }, 295],
    ['debris, 1,400 to 2,000 km, 30 days', { ageDays: 30, perigee: 1500, apogee: 1600, bstar: 3e-4 }, 20.6],
    ['payload, 400 to 500 km, 3 days', { ageDays: 3, perigee: 450, apogee: 460, bstar: 2.4e-4, isPayload: true }, 80],
    ['navigation payload, 30 days', { ageDays: 30, perigee: 20180, apogee: 20190, isPayload: true }, 9.2],
    ['geostationary payload, 7 days', { ageDays: 7, perigee: 35780, apogee: 35795, isPayload: true }, 9.0],
  ] as [string, TleErrorInput, number][])('matches the measured history: %s', (_, input, measured) => {
    const { inTrack } = estimate(input);

    expect(inTrack / measured).toBeGreaterThan(0.5);
    expect(inTrack / measured).toBeLessThan(2);
  });

  it('gives a dragging object a larger error, whichever sign B* has', () => {
    const at = (bstar: number): number => estimate({ ageDays: 7, perigee: 600, apogee: 620, bstar }).inTrack;

    expect(at(1e-3)).toBeGreaterThan(at(1e-4) * 3);
    expect(at(-1e-3)).toBe(at(1e-3));
    expect(at(Number.NaN)).toBe(at(0));
    expect(at(1)).toBe(at(1e-2));
  });

  it('gives a higher orbit a smaller error than a lower one', () => {
    const at = (h: number): number => estimate({ ageDays: 7, perigee: h, apogee: h + 20, bstar: 2e-4 }).inTrack;
    const heights = [250, 300, 400, 500, 650, 800, 1000, 1500];

    heights.slice(1).forEach((h, i) => expect(at(h)).toBeLessThan(at(heights[i])));
  });

  it('never puts the satellite further away than its own orbit', () => {
    const e = estimate({ ageDays: 3650, perigee: 300, apogee: 310, bstar: 1e-2 });
    const semimajorAxis = 305 + 6378.1363;

    expect(e.inTrack).toBeLessThan(semimajorAxis);
    expect(e.inTrack).toBeGreaterThan(semimajorAxis * 0.87);
  });

  it('treats a time before the epoch like a time after it', () => {
    const orbit = ORBITS['debris at 750 km'];

    expect(estimate({ ...orbit, ageDays: -5 })).toEqual(estimate({ ...orbit, ageDays: 5 }));
  });

  it('returns null for an orbit or age that cannot be used', () => {
    expect(estimateTleError({ ageDays: Number.NaN, perigee: 500, apogee: 500 })).toBeNull();
    expect(estimateTleError({ ageDays: 1, perigee: Number.POSITIVE_INFINITY, apogee: 500 })).toBeNull();
    expect(estimateTleError({ ageDays: 1, perigee: 600, apogee: 500 })).toBeNull();
    expect(estimateTleError({ ageDays: 1, perigee: -7000, apogee: -7000 })).toBeNull();
  });
});
