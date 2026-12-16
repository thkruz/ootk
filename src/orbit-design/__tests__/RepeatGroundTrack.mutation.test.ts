import { Earth } from '../../body/Earth';
import { Degrees } from '../../types/types';
import { DEG2RAD, secondsPerDay, secondsPerSiderealDay, TAU } from '../../utils/constants';
import { RepeatGroundTrack } from '../RepeatGroundTrack';

const EPOCH = new Date('2024-01-01T00:00:00Z');
const SS_RATE = (0.9856 * DEG2RAD) / secondsPerDay;

/**
 * Independent re-derivation of Vallado Algorithm 71 (4th ed., Sec. 11.4.2): the track repeats when
 * R / (n + Mdot + omegadot) = D / (omegaE - Omegadot). Fixed-point iteration on the semimajor axis.
 */
const referenceSolve = (
  revs: number, days: number, e: number, iters: number, tol: number, incFor: (a: number) => number,
): { a: number; inc: number } => {
  const n0 = (revs / days) * TAU / secondsPerSiderealDay;
  let a = (Earth.mu / (n0 * n0)) ** (1 / 3);
  let inc = incFor(a);

  for (let it = 0; it < iters; it++) {
    const prev = a;

    inc = incFor(a);
    const p = a * (1 - e * e);
    const c2 = Math.cos(inc) ** 2;
    const k = Earth.j2 * (Earth.radiusEquator / p) ** 2;
    const nK = Math.sqrt(Earth.mu / a ** 3);
    const nodal = -1.5 * nK * k * Math.cos(inc);
    const factor = 1 + 0.75 * k * (Math.sqrt(1 - e * e) * (3 * c2 - 1) + (5 * c2 - 1));
    const nReq = ((revs / days) * (TAU / secondsPerSiderealDay - nodal)) / factor;

    a = (Earth.mu / (nReq * nReq)) ** (1 / 3);
    if (Math.abs(a - prev) < tol) {
      break;
    }
  }

  return { a, inc };
};

const ssInc = (e: number) => (a: number): number => {
  const n = Math.sqrt(Earth.mu / a ** 3);
  const p = a * (1 - e * e);

  return Math.acos(SS_RATE / (-1.5 * Earth.j2 * (Earth.radiusEquator / p) ** 2 * n));
};

describe('RepeatGroundTrack.calculate against an independent Vallado solve', () => {
  it('matches the reference for a non-sun-synchronous orbit with e = 0.3 (semi-latus rectum and sqrt(1-e^2))', () => {
    const inc = 63.4 as Degrees;
    const ref = referenceSolve(29, 2, 0.3, 50, 1e-9, () => inc * DEG2RAD);
    const el = RepeatGroundTrack.calculate(29, 2, inc, { eccentricity: 0.3, epoch: EPOCH, tolerance: 1e-9 as never });

    expect(el.semimajorAxis).toBeCloseTo(ref.a, 5);
    expect(el.inclination).toBeCloseTo(inc * DEG2RAD, 12);
  });

  it('runs exactly maxIterations iterations when tolerance is zero (1 and 2)', () => {
    const inc = 53 as Degrees;

    for (const iters of [1, 2, 3]) {
      const ref = referenceSolve(15, 1, 0.2, iters, 0, () => inc * DEG2RAD);
      const el = RepeatGroundTrack.calculate(15, 1, inc, { eccentricity: 0.2, epoch: EPOCH, maxIterations: iters, tolerance: 0 as never });

      expect(el.semimajorAxis).toBeCloseTo(ref.a, 6);
    }
  });

  it('stops as soon as the change is below the tolerance', () => {
    const inc = 53 as Degrees;
    const ref = referenceSolve(15, 1, 0.2, 50, 5, () => inc * DEG2RAD);
    const full = referenceSolve(15, 1, 0.2, 50, 0, () => inc * DEG2RAD);
    const el = RepeatGroundTrack.calculate(15, 1, inc, { eccentricity: 0.2, epoch: EPOCH, tolerance: 5 as never });

    expect(Math.abs(ref.a - full.a)).toBeGreaterThan(1e-5); // the early stop is observable
    expect(el.semimajorAxis).toBeCloseTo(ref.a, 6);
  });

  it('sun-synchronous: inclination is solved from the semimajor axis at every iteration and at the end', () => {
    const e = 0.05;

    for (const iters of [1, 2, 3, 50]) {
      const ref = referenceSolve(233, 16, e, iters, 0, ssInc(e));
      const el = RepeatGroundTrack.calculate(233, 16, undefined, { sunSynchronous: true, eccentricity: e, epoch: EPOCH, maxIterations: iters, tolerance: 0 as never });

      expect(el.semimajorAxis).toBeCloseTo(ref.a, 6);
      // the final inclination belongs to the final semimajor axis (not the previous iterate)
      expect(el.inclination).toBeCloseTo(ssInc(e)(el.semimajorAxis), 12);
    }
  });

  it('sun-synchronous Landsat-like case gives an inclination near 98.2 deg', () => {
    const el = RepeatGroundTrack.calculate(233, 16, undefined, { sunSynchronous: true, epoch: EPOCH });

    expect(el.inclination / DEG2RAD).toBeGreaterThan(98.0);
    expect(el.inclination / DEG2RAD).toBeLessThan(98.5);
  });
});

const catchError = (fn: () => unknown): { message: string; field?: string; value?: unknown } => {
  try {
    fn();
  } catch (e) {
    return e as { message: string; field?: string; value?: unknown };
  }
  throw new Error('expected the call to throw');
};

describe('RepeatGroundTrack validation messages, fields and values', () => {
  it('rejects non-positive or fractional revolutions', () => {
    for (const revs of [0, -3, 2.5]) {
      const e = catchError(() => RepeatGroundTrack.calculate(revs, 1, 53 as Degrees));

      expect(e.message).toBe('Revolutions must be a positive integer');
      expect(e.field).toBe('revolutions');
      expect(e.value).toBe(revs);
    }
  });

  it('treats revolutions = 1 as a valid integer that fails the revs > days rule', () => {
    const e = catchError(() => RepeatGroundTrack.calculate(1, 1, 53 as Degrees));

    expect(e.message).toBe('Revolutions (1) must be greater than days (1) for a valid LEO/MEO orbit');
    expect(e.field).toBe('revolutions');
    expect(e.value).toBe(1);
  });

  it('rejects non-positive or fractional days', () => {
    for (const days of [0, -1, 1.5]) {
      const e = catchError(() => RepeatGroundTrack.calculate(15, days, 53 as Degrees));

      expect(e.message).toBe('Days must be a positive integer');
      expect(e.field).toBe('days');
      expect(e.value).toBe(days);
    }
  });

  it('requires an inclination unless sun-synchronous', () => {
    const e = catchError(() => RepeatGroundTrack.calculate(15, 1));

    expect(e.message).toBe('Inclination must be provided unless sunSynchronous=true');
    expect(e.field).toBe('inclination');
    expect(e.value).toBeUndefined();
  });

  it('rejects inclinations outside 0 to 180 and accepts the end points', () => {
    for (const inc of [-0.5, 180.5]) {
      const e = catchError(() => RepeatGroundTrack.calculate(15, 1, inc as Degrees));

      expect(e.message).toBe('Inclination must be between 0 and 180 degrees');
      expect(e.field).toBe('inclination');
      expect(e.value).toBe(inc);
    }

    expect(() => RepeatGroundTrack.calculate(15, 1, 0 as Degrees)).not.toThrow();
    expect(() => RepeatGroundTrack.calculate(15, 1, 180 as Degrees)).not.toThrow();
  });
});

describe('RepeatGroundTrack.sunSynchronousInclination', () => {
  it('rejects zero and negative altitude with the positive-altitude message', () => {
    for (const alt of [0, -10]) {
      const e = catchError(() => RepeatGroundTrack.sunSynchronousInclination(alt as never));

      expect(e.message).toBe('Altitude must be positive');
      expect(e.field).toBe('altitude');
      expect(e.value).toBe(alt);
    }
  });

  it('rejects altitudes below 160 km and accepts 160 km', () => {
    const e = catchError(() => RepeatGroundTrack.sunSynchronousInclination(159.9 as never));

    expect(e.message).toBe('Altitude must be at least 160 km (above dense atmosphere)');
    expect(e.field).toBe('altitude');
    expect(e.value).toBe(159.9);
    expect(() => RepeatGroundTrack.sunSynchronousInclination(160 as never)).not.toThrow();
  });

  it('matches cos i = rate / (-3/2 J2 (Re/p)^2 n) including the (1-e^2) in p', () => {
    const e = 0.2;
    const a = 7000 + 0; // sma in km = altitude + 6378.137
    const alt = a - 6378.137;
    const p = a * (1 - e * e);
    const n = Math.sqrt(Earth.mu / a ** 3);
    const cosI = SS_RATE / (-1.5 * Earth.j2 * (Earth.radiusEquator / p) ** 2 * n);
    const incDeg = RepeatGroundTrack.sunSynchronousInclination(alt as never, e);

    expect(incDeg).toBeCloseTo((Math.acos(cosI) * 180) / Math.PI, 9);
  });

  it('throws when no sun-synchronous solution exists (high altitude)', () => {
    const e = catchError(() => RepeatGroundTrack.sunSynchronousInclination(6000 as never));

    expect(e.message).toBe('No sun-synchronous orbit exists at altitude 6000 km');
    expect(e.field).toBe('altitude');
    expect(e.value as number).toBeCloseTo(6000, 9);
  });

  it('calculate() with sunSynchronous at a high repeat orbit surfaces the same error', () => {
    // 2 rev/day (about 20 000 km altitude) has no sun-synchronous inclination
    const e = catchError(() => RepeatGroundTrack.calculate(2, 1, undefined, { sunSynchronous: true, epoch: EPOCH }));

    expect(e.message).toMatch(/^No sun-synchronous orbit exists at altitude \d+ km$/u);
    expect(e.field).toBe('altitude');
  });
});

describe('RepeatGroundTrack.findNearest', () => {
  const opts = { inclination: 53 as Degrees, epoch: EPOCH };

  it('validates its arguments with specific messages', () => {
    let e = catchError(() => RepeatGroundTrack.findNearest(0 as never, 10 as never, opts));

    expect(e.message).toBe('Target altitude must be positive');
    expect(e.field).toBe('targetAltitude');
    expect(e.value).toBe(0);
    e = catchError(() => RepeatGroundTrack.findNearest(500 as never, 0 as never, opts));
    expect(e.message).toBe('Max deviation must be positive');
    expect(e.field).toBe('maxDeviation');
    expect(e.value).toBe(0);
    e = catchError(() => RepeatGroundTrack.findNearest(500 as never, 10 as never, { epoch: EPOCH }));
    expect(e.message).toBe('Inclination must be provided unless sunSynchronous=true');
    expect(e.field).toBe('inclination');
  });

  it('only returns reduced fractions, all inside the altitude window, sorted by proximity', () => {
    const gcd = (x: number, y: number): number => (y === 0 ? x : gcd(y, x % y));
    const target = 600;
    const dev = 40;
    const res = RepeatGroundTrack.findNearest(target as never, dev as never, { ...opts, maxResults: 100 });

    expect(res.length).toBeGreaterThan(3);
    for (const r of res) {
      expect(gcd(r.revolutions, r.days)).toBe(1);
      expect(Math.abs(r.altitude - target)).toBeLessThanOrEqual(dev);
    }

    const keys = res.map((r) => `${r.revolutions}/${r.days}`);

    expect(new Set(keys).size).toBe(keys.length);
    for (let i = 1; i < res.length; i++) {
      expect(Math.abs(res[i].altitude - target)).toBeGreaterThanOrEqual(Math.abs(res[i - 1].altitude - target));
    }
  });

  it('honours maxDays inclusively', () => {
    const a1 = RepeatGroundTrack.calculate(15, 1, 53 as Degrees, { epoch: EPOCH }).semimajorAxis - 6378.137;
    const one = RepeatGroundTrack.findNearest(a1 as never, 3 as never, { ...opts, maxDays: 1, maxResults: 100 });

    expect(one.length).toBeGreaterThan(0);
    expect(one.every((r) => r.days === 1)).toBe(true);
    expect(one.some((r) => r.revolutions === 15)).toBe(true);

    const a2 = RepeatGroundTrack.calculate(29, 2, 53 as Degrees, { epoch: EPOCH }).semimajorAxis - 6378.137;
    const two = RepeatGroundTrack.findNearest(a2 as never, 1 as never, { ...opts, maxDays: 2, maxResults: 100 });

    expect(two.some((r) => r.revolutions === 29 && r.days === 2)).toBe(true);
    expect(two.every((r) => r.days <= 2)).toBe(true);
  });

  it('includes a result exactly on either edge of the altitude window', () => {
    const calc = RepeatGroundTrack.calculate(15, 1, 53 as Degrees, { epoch: EPOCH, eccentricity: 0.0001 });
    const alt = calc.semimajorAxis - 6378.137;

    expect(alt).toBeGreaterThan(256);
    expect(alt).toBeLessThan(500); // [256, 512): adding and subtracting 8 is exact
    const lowEdge = RepeatGroundTrack.findNearest((alt + 8) as never, 8 as never, { ...opts, maxResults: 100 });
    const highEdge = RepeatGroundTrack.findNearest((alt - 8) as never, 8 as never, { ...opts, maxResults: 100 });

    expect(lowEdge.some((r) => r.revolutions === 15 && r.days === 1)).toBe(true);
    expect(highEdge.some((r) => r.revolutions === 15 && r.days === 1)).toBe(true);
  });
});
