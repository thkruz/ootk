import { AccessCalculator, Degrees, ecef2rae, GroundStation, HorizonProfile, Kilometers, rae2ecef, SpaceObject, Sun, Vector3D } from '../../main';

/**
 * Synthetic-geometry tests for AccessCalculator. The target is a stub whose elevation and range
 * are chosen as functions of time and converted to ECEF with rae2ecef (the inverse of the
 * ecef2rae the calculator uses), so every expected edge is derived by hand, not by running the
 * implementation.
 */
describe('AccessCalculator synthetic geometry', () => {
  const site = new GroundStation({ id: 9101, name: 'Equator', lat: 0 as Degrees, lon: 0 as Degrees, alt: 0 as Kilometers });
  const siteLla = { lat: 0 as Degrees, lon: 0 as Degrees, alt: 0 as Kilometers };
  const T0 = Date.UTC(2022, 2, 20, 0, 0, 0);

  type Fn = (tMs: number) => { rng: number; az: number; el: number } | null;

  const makeTarget = (fn: Fn, id = 1, toJ2000?: (d: Date) => { position: Vector3D<Kilometers> }): SpaceObject => ({
    id,
    ecef: (d?: Date) => {
      const r = fn((d ?? new Date()).getTime());

      return r ? rae2ecef({ rng: r.rng as Kilometers, az: r.az as Degrees, el: r.el as Degrees }, siteLla) : null;
    },
    toJ2000: toJ2000 ?? (() => ({ position: new Vector3D<Kilometers>(7000 as Kilometers, 0 as Kilometers, 0 as Kilometers) })),
  } as unknown as SpaceObject);

  const constant = (rng: number, el: number): Fn => () => ({ rng, az: 90, el });

  describe('default peak refinement', () => {
    const peak = T0 + 15_247;
    const target = makeTarget((t) => ({ rng: 500 + (t - peak) / 1000, az: 90, el: Math.max(-20, 40 - ((t - peak) / 1000) ** 2) }));
    const start = new Date(T0);
    const end = new Date(T0 + 30_000);

    it('recovers a grazing pass between samples and bisects both edges', () => {
      const minElevation = 39.75 as Degrees;

      expect(AccessCalculator.calculateAccess(site, target, start, end, { minElevation, refinePeaks: false })).toHaveLength(0);
      const windows = AccessCalculator.calculateAccess(site, target, start, end, { minElevation });

      expect(windows).toHaveLength(1);
      expect(Math.abs(+windows[0].start - (peak - 500))).toBeLessThanOrEqual(1);
      expect(Math.abs(+windows[0].end - (peak + 500))).toBeLessThanOrEqual(1);
      expect(+windows[0].maxElevationTime).toBe(peak);
      expect(windows[0].maxElevation).toBeCloseTo(40, 8);
      expect(windows[0].rangeAtMaxEl).toBeCloseTo(500, 8);
    });

    it('refines an ordinary pass and a search shorter than one step', () => {
      for (const left of [start, new Date(peak - 300)]) {
        const [window] = AccessCalculator.calculateAccess(site, target, left, new Date(peak + 1234), { refinePeaks: true });

        expect(+window.maxElevationTime).toBe(peak);
        expect(+window.end).toBe(peak + 1234);
      }
    });

    it('checks the range constraint at the inserted peak', () => {
      const constraints = { minElevation: 39.75 as Degrees, maxRange: 490 as Kilometers, refinePeaks: true };

      expect(AccessCalculator.calculateAccess(site, target, start, end, constraints)).toHaveLength(0);
    });
  });

  describe('edge bisection', () => {
    // Triangle: el = 5 - 1e-4 deg/ms * |t - peak|; zero crossings 50 s either side of the peak.
    const peak = T0 + 60000.3;
    const tri: Fn = (t) => ({ rng: 1000 + (t - T0) * 0.001, az: 90, el: 5 - 1e-4 * Math.abs(t - peak) });
    const target = makeTarget(tri);

    it('locates rise and set to the millisecond and reports the best coarse sample', () => {
      const w = AccessCalculator.calculateAccess(site, target, new Date(T0), new Date(T0 + 200000));

      expect(w).toHaveLength(1);
      // Rise at peak - 50000 = T0 + 10000.3 -> first accessible ms T0 + 10001
      expect(w[0].start.getTime()).toBe(T0 + 10001);
      // Set at peak + 50000 = T0 + 110000.3 -> first inaccessible ms T0 + 110001
      expect(w[0].end.getTime()).toBe(T0 + 110001);
      expect(w[0].duration).toBe(100000);
      // Highest coarse sample is T0 + 60000 (0.3 ms before the true peak)
      expect(w[0].maxElevationTime.getTime()).toBe(T0 + 60000);
      expect(w[0].maxElevation).toBeCloseTo(5 - 1e-4 * 0.3, 6);
      expect(w[0].rangeAtMaxEl).toBeCloseTo(1060, 5);
      expect(w[0].observer).toBe(site);
      expect(w[0].target).toBe(target);
    });

    it('honours a custom coarse step with refinement disabled', () => {
      // Step 7000: samples at multiples of 7000; peak sample is 63000 (el 5-0.27) vs 56000 (5-0.43)
      const w = AccessCalculator.calculateAccess(site, target, new Date(T0), new Date(T0 + 200000), { refinePeaks: false }, 7000);

      expect(w).toHaveLength(1);
      expect(w[0].start.getTime()).toBe(T0 + 10001);
      expect(w[0].end.getTime()).toBe(T0 + 110001);
      expect(w[0].maxElevationTime.getTime()).toBe(T0 + 63000);
      expect(w[0].rangeAtMaxEl).toBeCloseTo(1063, 5);
    });

    it('does not move maxElevationTime backwards onto an equal or lower later sample', () => {
      // Peak at sample T0+40000 exactly -> later samples are lower
      const t2 = makeTarget((t) => ({ rng: 1000 + (t - T0) * 0.001, az: 90, el: 5 - 1e-4 * Math.abs(t - (T0 + 40000)) }));
      const w = AccessCalculator.calculateAccess(site, t2, new Date(T0), new Date(T0 + 150000));

      expect(w).toHaveLength(1);
      expect(w[0].maxElevationTime.getTime()).toBe(T0 + 40000);
      expect(w[0].maxElevation).toBeCloseTo(5, 6);
      expect(w[0].rangeAtMaxEl).toBeCloseTo(1040, 5);
    });

    it('reports the rise instant as maximum when a range limit opens the window on a falling elevation', () => {
      // el falls from 40 deg at 1e-4 deg/ms; rng falls 0.01 km/ms from 3000 km; maxRange 2499.995
      // opens the window when rng <= 2499.995, i.e. t_rel >= 50000.5 -> first ms 50001.
      const falling = makeTarget((t) => ({ rng: 3000 - (t - T0) * 0.01, az: 90, el: 40 - 1e-4 * (t - T0) }));
      const w = AccessCalculator.calculateAccess(site, falling, new Date(T0), new Date(T0 + 100000), { maxRange: 2499.995 as Kilometers });

      expect(w).toHaveLength(1);
      expect(w[0].start.getTime()).toBe(T0 + 50001);
      // At the rise ms el = 40 - 5.0001 = 34.9999, higher than at the 60 s sample (34)
      expect(w[0].maxElevation).toBeCloseTo(34.9999, 6);
      expect(w[0].maxElevationTime.getTime()).toBe(T0 + 50001);
      expect(w[0].rangeAtMaxEl).toBeCloseTo(3000 - 500.01, 4);
      expect(w[0].end.getTime()).toBe(T0 + 100000);
    });

    it('keeps the triggering sample as maximum when elevation rises after a range-limited rise', () => {
      // rng falls (opens at 50001) and el rises: the window must keep the later, higher peak.
      const rising = makeTarget((t) => ({ rng: 3000 - (t - T0) * 0.01, az: 90, el: 10 + 1e-4 * (t - T0) }));
      const w = AccessCalculator.calculateAccess(site, rising, new Date(T0), new Date(T0 + 100000), { maxRange: 2499.995 as Kilometers });

      expect(w).toHaveLength(1);
      expect(w[0].start.getTime()).toBe(T0 + 50001);
      // Samples 60..100 s; highest is the final one at 100 s -> el 20
      expect(w[0].maxElevation).toBeCloseTo(20, 6);
      expect(w[0].maxElevationTime.getTime()).toBe(T0 + 100000);
      expect(w[0].rangeAtMaxEl).toBeCloseTo(2000, 4);
    });

    it('keeps the first sample as maximum when the pass peaks just after the rise', () => {
      // el = 1 - 1e-4 |t - (T0+20000.3)|: rises through 0 at T0+10000.3, peak sample at T0+20000
      const near = makeTarget((t) => ({ rng: 1000 + (t - T0) * 0.001, az: 90, el: 1 - 1e-4 * Math.abs(t - (T0 + 20000.3)) }));
      const w = AccessCalculator.calculateAccess(site, near, new Date(T0), new Date(T0 + 60000));

      expect(w).toHaveLength(1);
      expect(w[0].start.getTime()).toBe(T0 + 10001);
      expect(w[0].maxElevationTime.getTime()).toBe(T0 + 20000);
      expect(w[0].maxElevation).toBeCloseTo(1 - 1e-4 * 0.3, 6);
      expect(w[0].rangeAtMaxEl).toBeCloseTo(1020, 5);
    });

    it('opens a first-sample window at the interval start with that sample as maximum', () => {
      const w = AccessCalculator.calculateAccess(site, makeTarget(constant(2000, 30)), new Date(T0), new Date(T0 + 30000));

      expect(w).toHaveLength(1);
      expect(w[0].start.getTime()).toBe(T0);
      expect(w[0].end.getTime()).toBe(T0 + 30000);
      expect(w[0].duration).toBe(30000);
      expect(w[0].maxElevation).toBeCloseTo(30, 8);
      expect(w[0].maxElevationTime.getTime()).toBe(T0);
      expect(w[0].rangeAtMaxEl).toBeCloseTo(2000, 8);
    });

    it('returns two windows and resets the per-window maximum between them', () => {
      // el = 10 sin(2 pi (t - t0)/P): accessible in the first half of each 600 s period
      const P = 600000;
      const wave = makeTarget((t) => ({ rng: 1500, az: 90, el: 10 * Math.sin((2 * Math.PI * (t - T0 - 0.5)) / P) }));
      const w = AccessCalculator.calculateAccess(site, wave, new Date(T0 - 100000), new Date(T0 + 2 * P - 100000));

      // Starts inaccessible (negative half), then windows at T0+1 and T0+P+1 (clip at end)
      expect(w.length).toBeGreaterThanOrEqual(2);
      expect(w[0].start.getTime()).toBe(T0 + 1);
      expect(w[0].end.getTime()).toBe(T0 + P / 2 + 1);
      expect(w[0].maxElevation).toBeCloseTo(10, 3);
      expect(w[0].maxElevationTime.getTime()).toBe(T0 + P / 4);
      expect(w[1].start.getTime()).toBe(T0 + P + 1);
      // The second window's maximum must be its own sample (not carried over): its time is in window 2
      expect(w[1].maxElevationTime.getTime()).toBeGreaterThanOrEqual(w[1].start.getTime());
      expect(w[1].maxElevationTime.getTime()).toBeLessThanOrEqual(w[1].end.getTime());
    });
  });

  describe('interval validation', () => {
    const vis = makeTarget(constant(2000, 30));

    it('returns nothing for a non-positive, NaN or missing step', () => {
      for (const step of [0, -1000, Number.NaN]) {
        expect(AccessCalculator.calculateAccess(site, vis, new Date(T0), new Date(T0 + 30000), {}, step)).toEqual([]);
      }
    });

    it('returns nothing when end precedes start', () => {
      expect(AccessCalculator.calculateAccess(site, vis, new Date(T0 + 1), new Date(T0))).toEqual([]);
    });

    it('evaluates a zero-length interval once', () => {
      const w = AccessCalculator.calculateAccess(site, vis, new Date(T0), new Date(T0));

      expect(w).toHaveLength(1);
      expect(w[0].duration).toBe(0);
      expect(w[0].start.getTime()).toBe(T0);
      expect(AccessCalculator.calculateAccess(site, makeTarget(constant(2000, -10)), new Date(T0), new Date(T0))).toEqual([]);
    });

    it('samples a final partial step at the end of the interval', () => {
      // Step 10 s, interval 25 s: a target visible only at t >= 22 s must still be found at the end sample
      const late = makeTarget((t) => ({ rng: 2000, az: 90, el: t >= T0 + 22000 ? 10 : -10 }));
      const w = AccessCalculator.calculateAccess(site, late, new Date(T0), new Date(T0 + 25000));

      expect(w).toHaveLength(1);
      expect(w[0].start.getTime()).toBe(T0 + 22000);
      expect(w[0].end.getTime()).toBe(T0 + 25000);
    });
  });

  describe('unavailable positions', () => {
    it('treats a null target position as inaccessible and bisects the edge to the first null ms', () => {
      const cut = makeTarget((t) => (t >= T0 + 25001 ? null : { rng: 2000, az: 90, el: 20 }));
      const w = AccessCalculator.calculateAccess(site, cut, new Date(T0), new Date(T0 + 60000));

      expect(w).toHaveLength(1);
      expect(w[0].start.getTime()).toBe(T0);
      expect(w[0].end.getTime()).toBe(T0 + 25001);
    });

    it('treats a null target position at the start sample as inaccessible', () => {
      const late = makeTarget((t) => (t < T0 + 15001 ? null : { rng: 2000, az: 90, el: 20 }));
      const w = AccessCalculator.calculateAccess(site, late, new Date(T0), new Date(T0 + 60000));

      expect(w).toHaveLength(1);
      expect(w[0].start.getTime()).toBe(T0 + 15001);
    });

    it('does not call ecef2rae with a missing position when only the observer position is missing', () => {
      const obs = Object.create(site) as GroundStation;

      obs.llaAt = () => null;
      expect(AccessCalculator.calculateAccess(obs, makeTarget(constant(2000, 30)), new Date(T0), new Date(T0 + 30000))).toEqual([]);
    });

    it('does not throw when only the target position is missing', () => {
      expect(AccessCalculator.calculateAccess(site, makeTarget(() => null), new Date(T0), new Date(T0 + 30000))).toEqual([]);
    });

    it('evaluates a moving observer where it is at each instant', () => {
      const obs = Object.create(site) as GroundStation;

      // Observer is only defined (at the equator) for t >= T0 + 12001
      obs.llaAt = (d: Date) => (d.getTime() >= T0 + 12001 ? siteLla : null);
      const w = AccessCalculator.calculateAccess(obs, makeTarget(constant(2000, 30)), new Date(T0), new Date(T0 + 30000));

      expect(w).toHaveLength(1);
      expect(w[0].start.getTime()).toBe(T0 + 12001);
    });
  });

  describe('range and elevation limits are inclusive at the boundary', () => {
    const target = makeTarget(constant(2000, 30));
    const rae = ecef2rae(siteLla, rae2ecef({ rng: 2000 as Kilometers, az: 90 as Degrees, el: 30 as Degrees }, siteLla));
    const run = (c: Parameters<typeof AccessCalculator.calculateAccess>[4]) =>
      AccessCalculator.calculateAccess(site, target, new Date(T0), new Date(T0 + 20000), c);

    it('maxRange', () => {
      expect(run({ maxRange: (rae.rng - 1) as Kilometers })).toEqual([]);
      expect(run({ maxRange: rae.rng })).toHaveLength(1);
      expect(run({ maxRange: (rae.rng + 1) as Kilometers })).toHaveLength(1);
    });

    it('minRange', () => {
      expect(run({ minRange: (rae.rng + 1) as Kilometers })).toEqual([]);
      expect(run({ minRange: rae.rng })).toHaveLength(1);
      expect(run({ minRange: (rae.rng - 1) as Kilometers })).toHaveLength(1);
    });

    it('a zero range limit is a real limit, not "unset"', () => {
      expect(run({ maxRange: 0 as Kilometers })).toEqual([]);
      expect(run({ minRange: 1e9 as Kilometers })).toEqual([]);
    });

    it('minElevation', () => {
      expect(run({ minElevation: (rae.el + 0.5) as Degrees })).toEqual([]);
      expect(run({ minElevation: rae.el })).toHaveLength(1);
      expect(run({ minElevation: (rae.el - 0.5) as Degrees })).toHaveLength(1);
    });

    it('a zero minimum elevation excludes a target below the horizon but includes one on it', () => {
      expect(AccessCalculator.calculateAccess(site, makeTarget(constant(2000, -0.5)), new Date(T0), new Date(T0 + 20000))).toEqual([]);
      expect(AccessCalculator.calculateAccess(site, makeTarget(constant(2000, 0.5)), new Date(T0), new Date(T0 + 20000))).toHaveLength(1);
    });

    it('a negative minimum elevation admits targets below the horizon', () => {
      const below = makeTarget(constant(2000, -3));

      expect(AccessCalculator.calculateAccess(site, below, new Date(T0), new Date(T0 + 20000), { minElevation: -5 as Degrees })).toHaveLength(1);
      expect(AccessCalculator.calculateAccess(site, below, new Date(T0), new Date(T0 + 20000), { minElevation: -2 as Degrees })).toEqual([]);
    });

    it('applies the horizon mask where it exceeds minElevation, and minElevation where it does not', () => {
      const flat = HorizonProfile.fromPoints([{ az: 0, el: 20 }, { az: 180, el: 20 }]);
      const low = HorizonProfile.fromPoints([{ az: 0, el: 3 }, { az: 180, el: 3 }]);
      const at = (el: number) => makeTarget(constant(2000, el));
      const go = (el: number, c: Parameters<typeof AccessCalculator.calculateAccess>[4]) =>
        AccessCalculator.calculateAccess(site, at(el), new Date(T0), new Date(T0 + 20000), c);

      expect(go(15, { horizon: flat })).toEqual([]);
      expect(go(25, { horizon: flat })).toHaveLength(1);
      // minElevation 10 above a 3 deg mask: a 7 deg target is still rejected
      expect(go(7, { horizon: low, minElevation: 10 as Degrees })).toEqual([]);
      expect(go(12, { horizon: low, minElevation: 10 as Degrees })).toHaveLength(1);
      // mask above minElevation 10: a 15 deg target below the 20 deg mask is rejected
      expect(go(15, { horizon: flat, minElevation: 10 as Degrees })).toEqual([]);
    });
  });

  describe('lighting constraints', () => {
    it('requireSunlit excludes a target in the Earth shadow and keeps a sunlit one', () => {
      const date0 = new Date(T0);
      const sun = Sun.eci(date0);
      const s = sun.magnitude();
      const lit = new Vector3D<Kilometers>((sun.x / s * 7000) as Kilometers, (sun.y / s * 7000) as Kilometers, (sun.z / s * 7000) as Kilometers);
      const dark = new Vector3D<Kilometers>((-sun.x / s * 7000) as Kilometers, (-sun.y / s * 7000) as Kilometers, (-sun.z / s * 7000) as Kilometers);
      const run = (pos: Vector3D<Kilometers>) =>
        AccessCalculator.calculateAccess(site, makeTarget(constant(2000, 30), 1, () => ({ position: pos })), date0, new Date(T0 + 20000), { requireSunlit: true });

      expect(run(lit)).toHaveLength(1);
      expect(run(dark)).toEqual([]);
    });

    it('requireSunlit treats a failed J2000 conversion as not sunlit', () => {
      const bad = makeTarget(constant(2000, 30), 1, () => {
        throw new Error('no propagation');
      });

      expect(AccessCalculator.calculateAccess(site, bad, new Date(T0), new Date(T0 + 20000), { requireSunlit: true })).toEqual([]);
      // Same target without the constraint is accessible: the exclusion is due to the constraint only
      expect(AccessCalculator.calculateAccess(site, bad, new Date(T0), new Date(T0 + 20000))).toHaveLength(1);
    });

    it('requireObserverDark follows the Sun elevation at the site (-6 deg civil twilight)', () => {
      // Equator, lon 0, equinox: Sun near zenith at ~12 UTC, deep below the horizon at ~00 UTC
      const noon = new Date(Date.UTC(2022, 2, 20, 12, 0, 0));
      const midnight = new Date(Date.UTC(2022, 2, 20, 0, 0, 0));
      const t = makeTarget(constant(2000, 30));

      expect(Sun.getAzEl(site, noon, false).el).toBeGreaterThan(60);
      expect(Sun.getAzEl(site, midnight, false).el).toBeLessThan(-60);
      expect(AccessCalculator.calculateAccess(site, t, noon, new Date(noon.getTime() + 20000), { requireObserverDark: true })).toEqual([]);
      expect(AccessCalculator.calculateAccess(site, t, midnight, new Date(midnight.getTime() + 20000), { requireObserverDark: true })).toHaveLength(1);
      // Without the constraint the same noon sample is accessible
      expect(AccessCalculator.calculateAccess(site, t, noon, new Date(noon.getTime() + 20000))).toHaveLength(1);
      // Sun between 0 and -6 deg (civil twilight) is not dark: find the instant with el about -3
      let lo = Date.UTC(2022, 2, 20, 17, 30, 0);
      const hi = Date.UTC(2022, 2, 20, 19, 0, 0);

      while (lo < hi && Sun.getAzEl(site, new Date(lo), false).el > -3) {
        lo += 60000;
      }
      const twilight = new Date(lo);

      expect(Sun.getAzEl(site, twilight, false).el).toBeLessThan(0);
      expect(Sun.getAzEl(site, twilight, false).el).toBeGreaterThan(-6);
      expect(AccessCalculator.calculateAccess(site, t, twilight, new Date(twilight.getTime() + 1000), { requireObserverDark: true })).toEqual([]);
    });
  });

  describe('getNextAccess', () => {
    // Passes: el = 8 sin(2 pi (t - X - 0.5)/P), accessible from X+1 for P/2, repeating every P.
    const X = T0 + 3600000;
    const P = 600000;
    const wave = makeTarget((t) => ({ rng: 1500, az: 90, el: 8 * Math.sin((2 * Math.PI * (t - X - 0.5)) / P) }));

    it('returns a pass that starts after the search time', () => {
      const w = AccessCalculator.getNextAccess(site, wave, new Date(X - 5000), {}, 1);

      expect(w?.start.getTime()).toBe(X + 1);
    });

    it('returns a pass that rises exactly at the search time', () => {
      const w = AccessCalculator.getNextAccess(site, wave, new Date(X + 1), {}, 1);

      expect(w?.start.getTime()).toBe(X + 1);
    });

    it('skips a pass already in progress at the search time (1 ms after the rise)', () => {
      const w = AccessCalculator.getNextAccess(site, wave, new Date(X + 2), {}, 1);

      expect(w?.start.getTime()).toBe(X + 1 + P);
    });

    it('skips a pass in progress at a much later search time', () => {
      const w = AccessCalculator.getNextAccess(site, wave, new Date(X + 100000), {}, 1);

      expect(w?.start.getTime()).toBe(X + 1 + P);
    });

    it('returns null when no pass begins inside the search span', () => {
      expect(AccessCalculator.getNextAccess(site, wave, new Date(X + 100000), {}, 0.001)).toBeNull();
    });

    it('searches maxSearchDays days (default seven)', () => {
      // One pass only at 3 days 10 s: found with default and 4 days, not with 2 days
      const day = 86400000;
      const later = makeTarget((t) => ({ rng: 1500, az: 90, el: t >= T0 + 3 * day + 10001 && t < T0 + 3 * day + 70000 ? 10 : -10 }));

      expect(AccessCalculator.getNextAccess(site, later, new Date(T0), {}, 2)).toBeNull();
      expect(AccessCalculator.getNextAccess(site, later, new Date(T0), {}, 4)?.start.getTime()).toBe(T0 + 3 * day + 10001);
    }, 120000);
  });

  describe('calculateMultiTargetAccess', () => {
    it('keys results by target id and applies the constraints', () => {
      const a = makeTarget(constant(2000, 30), 11);
      const b = makeTarget(constant(2000, -30), 22);
      const res = AccessCalculator.calculateMultiTargetAccess(site, [a, b], new Date(T0), new Date(T0 + 20000));

      expect([...res.keys()]).toEqual([11, 22]);
      expect(res.get(11)).toHaveLength(1);
      expect(res.get(22)).toEqual([]);
      expect(AccessCalculator.calculateMultiTargetAccess(site, [a], new Date(T0), new Date(T0 + 20000), { minElevation: 40 as Degrees }).get(11)).toEqual([]);
    });
  });
});
