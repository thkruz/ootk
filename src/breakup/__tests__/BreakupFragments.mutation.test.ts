import { Earth } from '../../body/Earth';
import { ClassicalElements } from '../../coordinate/ClassicalElements';
import { EpochUTC } from '../../time/EpochUTC';
import type { Kilometers, Radians } from '../../types/types';
import { circularMeanStd, fragmentDispersionStats, normalizeFragment } from '../BreakupFragments';

const D = Math.PI / 180;
const WGS72_MU = 398600.8;

const checksum = (s: string): string => {
  let sum = 0;

  for (const ch of s.slice(0, 68)) {
    if (ch >= '0' && ch <= '9') {
      sum += Number(ch);
    } else if (ch === '-') {
      sum += 1;
    }
  }

  return `${s.slice(0, 68)}${sum % 10}`;
};

const L1 = '1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927';
const L2 = '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537';

const withYearDay = (yy: string, day: string): string => checksum(`${L1.slice(0, 18)}${yy}${day}${L1.slice(32)}`);

const plain = (o: Partial<Parameters<typeof normalizeFragment>[0]> & Record<string, unknown> = {}) => ({
  epoch: EpochUTC.fromDateTimeString('2024-03-01T00:00:00.000Z'),
  semimajorAxis: 7000,
  eccentricity: 0.01,
  inclination: 50 * D,
  rightAscension: 10 * D,
  argPerigee: 20 * D,
  ...o,
}) as never;

describe('normalizeFragment', () => {
  it('reads every field of a TLE (Vallado ISS example) with WGS-72 mu', () => {
    const f = normalizeFragment({ line1: L1, line2: L2 });

    expect(f).not.toBeNull();
    const n = 15.72125391 * 2 * Math.PI / 86400;

    expect(f?.epochPosix).toBeCloseTo(Date.UTC(2008, 8, 20) / 1000 + 0.51782528 * 86400, 3);
    expect(f?.semimajorAxis).toBeCloseTo((WGS72_MU / (n * n)) ** (1 / 3), 6);
    expect(f?.eccentricity).toBeCloseTo(0.0006703, 12);
    expect(f?.inclination).toBeCloseTo(51.6416 * D, 12);
    expect(f?.rightAscension).toBeCloseTo(247.4627 * D, 12);
    expect(f?.argPerigee).toBeCloseTo(130.536 * D, 12);
    expect(f?.meanAnomaly).toBeCloseTo(325.0288 * D, 12);
    expect(f?.meanMotionDot).toBeCloseTo(2 * -0.00002182, 12);
    expect(f?.mu).toBe(WGS72_MU);
    expect(f?.revsPerDay).toBeCloseTo(15.72125391, 8);
    expect(f?.meanMotion).toBeCloseTo(n, 12);
  });

  it('J2 rates of the ISS TLE match Vallado: node regresses about 5 deg/day, perigee advances about 3.7 deg/day', () => {
    const f = normalizeFragment({ line1: L1, line2: L2 });

    expect((f?.raanDot ?? 0) * 86400 / D).toBeGreaterThan(-5.3);
    expect((f?.raanDot ?? 0) * 86400 / D).toBeLessThan(-4.8);
    expect((f?.argPerigeeDot ?? 0) * 86400 / D).toBeGreaterThan(3.5);
    expect((f?.argPerigeeDot ?? 0) * 86400 / D).toBeLessThan(4.0);
  });

  it('TLE epoch two-digit year pivots at 57: 57 is 1957, 56 is 2056, day 1.0 is 1 Jan 00:00', () => {
    expect(normalizeFragment({ line1: withYearDay('57', '001.00000000'), line2: L2 })?.epochPosix).toBe(Date.UTC(1957, 0, 1) / 1000);
    expect(normalizeFragment({ line1: withYearDay('56', '001.00000000'), line2: L2 })?.epochPosix).toBe(Date.UTC(2056, 0, 1) / 1000);
    expect(normalizeFragment({ line1: withYearDay('99', '032.50000000'), line2: L2 })?.epochPosix).toBe(Date.UTC(1999, 1, 1, 12) / 1000);
    expect(normalizeFragment({ line1: withYearDay('00', '001.25000000'), line2: L2 })?.epochPosix).toBe(Date.UTC(2000, 0, 1, 6) / 1000);
  });

  it('returns null for a garbage TLE', () => {
    expect(normalizeFragment({ line1: 'x', line2: 'y' })).toBeNull();
  });

  it('plain elements with a semimajor axis use Earth mu and keep their own values', () => {
    const f = normalizeFragment(plain({ meanAnomaly: 1.25, meanMotionDot: 3e-4 }));

    expect(f?.mu).toBe(Earth.mu);
    expect(f?.semimajorAxis).toBe(7000);
    expect(f?.meanAnomaly).toBe(1.25);
    expect(f?.meanMotionDot).toBe(3e-4);
    expect(f?.epochPosix).toBe(Date.UTC(2024, 2, 1) / 1000);
    expect(f?.revsPerDay).toBeCloseTo(Math.sqrt(Earth.mu / 7000 ** 3) * 86400 / (2 * Math.PI), 9);
  });

  it('missing meanAnomaly and meanMotionDot are NaN, not zero', () => {
    const f = normalizeFragment(plain());

    expect(Number.isNaN(f?.meanAnomaly)).toBe(true);
    expect(Number.isNaN(f?.meanMotionDot)).toBe(true);
  });

  it('plain elements given only a mean motion use the WGS-72 mu', () => {
    const f = normalizeFragment(plain({ semimajorAxis: undefined, meanMotion: 15 }));
    const n = 15 * 2 * Math.PI / 86400;

    expect(f?.mu).toBe(WGS72_MU);
    expect(f?.semimajorAxis).toBeCloseTo((WGS72_MU / (n * n)) ** (1 / 3), 6);
  });

  it('semimajorAxis wins over meanMotion when both are given', () => {
    const f = normalizeFragment(plain({ semimajorAxis: 8000, meanMotion: 15 }));

    expect(f?.semimajorAxis).toBe(8000);
    expect(f?.mu).toBe(Earth.mu);
  });

  it('returns null with neither semimajorAxis nor meanMotion', () => {
    expect(normalizeFragment(plain({ semimajorAxis: undefined }))).toBeNull();
  });

  it.each([
    ['hyperbolic', { eccentricity: 1.2 }],
    ['parabolic', { eccentricity: 1 }],
    ['negative semimajor axis', { semimajorAxis: -7000 }],
    ['NaN RAAN', { rightAscension: Number.NaN }],
    ['infinite RAAN', { rightAscension: Number.POSITIVE_INFINITY }],
    ['NaN inclination', { inclination: Number.NaN }],
  ])('returns null for %s', (_n, o) => {
    expect(normalizeFragment(plain(o))).toBeNull();
  });

  it('returns null when the epoch is not finite', () => {
    expect(normalizeFragment(plain({ epoch: { posix: Number.NaN } }))).toBeNull();
  });

  it('ClassicalElements input: mean anomaly from true anomaly, own mu', () => {
    const ce = new ClassicalElements({
      epoch: EpochUTC.fromDateTimeString('2024-03-01T00:00:00.000Z'),
      semimajorAxis: 9000 as Kilometers,
      eccentricity: 0.3,
      inclination: (40 * D) as Radians,
      rightAscension: (100 * D) as Radians,
      argPerigee: (30 * D) as Radians,
      trueAnomaly: Math.PI as Radians,
      mu: 123456,
    });
    const f = normalizeFragment(ce);

    expect(f?.meanAnomaly).toBeCloseTo(Math.PI, 9); // apoapsis: M = pi
    expect(f?.mu).toBe(123456);
    expect(f?.semimajorAxis).toBe(9000);
    expect(f?.eccentricity).toBe(0.3);
    expect(Number.isNaN(f?.meanMotionDot)).toBe(true);
    expect(f?.meanMotion).toBeCloseTo(Math.sqrt(123456 / 9000 ** 3), 12);
  });
});

describe('circularMeanStd', () => {
  it('identical angles have zero spread and never a NaN from rounding above 1', () => {
    const [m, s] = circularMeanStd([0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3]);

    expect(m).toBeCloseTo(0.3, 12);
    expect(s).toBeGreaterThanOrEqual(0);
    expect(s).toBeLessThan(1e-6);
  });

  it('two angles +-0.1 rad: mean 0, std sqrt(-2 ln cos 0.1)', () => {
    const [m, s] = circularMeanStd([0.1, -0.1]);

    expect(m).toBeCloseTo(0, 12);
    expect(s).toBeCloseTo(Math.sqrt(-2 * Math.log(Math.cos(0.1))), 12);
  });

  it('wraps across 0/360: 350 and 10 degrees average to 0', () => {
    const [m] = circularMeanStd([350 * D, 10 * D]);

    expect(Math.abs(m)).toBeLessThan(1e-12);
  });

  it('opposite angles on 170/190 degrees average to 180', () => {
    const [m] = circularMeanStd([170 * D, 190 * D]);

    expect(Math.cos(m)).toBeCloseTo(-1, 12);
  });

  it('an empty list is zero mean with infinite spread', () => {
    expect(circularMeanStd([])).toEqual([0, Number.POSITIVE_INFINITY]);
  });

  it('exactly cancelling angles give infinite spread', () => {
    const [, s] = circularMeanStd([0, Math.PI / 2, Math.PI, 3 * Math.PI / 2].map((x) => x));

    expect(s === Number.POSITIVE_INFINITY || s > 8).toBe(true);
  });

  it('the mean divides by the count (R = 1/2 for two orthogonal angles... R = cos 45 deg)', () => {
    const [m, s] = circularMeanStd([0, Math.PI / 2]);

    expect(m).toBeCloseTo(Math.PI / 4, 12);
    expect(s).toBeCloseTo(Math.sqrt(-2 * Math.log(Math.SQRT1_2)), 12);
  });
});

describe('fragmentDispersionStats', () => {
  const e0 = EpochUTC.fromDateTimeString('2024-03-01T00:00:00.000Z');
  const re = Earth.radiusEquator;
  const A = plain({ semimajorAxis: 7000, eccentricity: 0, inclination: 50 * D, rightAscension: 10 * D });
  const B = plain({ semimajorAxis: 7100, eccentricity: 0.02, inclination: 52 * D, rightAscension: 14 * D });

  const raanDotDeg = (a: number, e: number, i: number): number => {
    const n = Math.sqrt(Earth.mu / a ** 3);
    const p = a * (1 - e * e);
    const k = Earth.j2 * (re / p) ** 2;

    return -1.5 * n * k * Math.cos(i) * 86400 / D;
  };

  it('returns null for an empty list and for only unusable fragments', () => {
    expect(fragmentDispersionStats([])).toBeNull();
    expect(fragmentDispersionStats([{ line1: 'x', line2: 'y' }])).toBeNull();
  });

  it('hand-computed statistics at the shared epoch', () => {
    const s = fragmentDispersionStats([A, B], e0);

    expect(s?.count).toBe(2);
    expect(s?.epoch).toBe(e0);
    expect(s?.inclinationMeanDeg).toBeCloseTo(51, 9);
    expect(s?.inclinationStdDeg).toBeCloseTo(Math.SQRT2, 9); // sample std of {50, 52}
    expect(s?.semimajorAxisMeanKm).toBeCloseTo(7050, 9);
    expect(s?.semimajorAxisStdKm).toBeCloseTo(100 / Math.SQRT2, 9);
    expect(s?.eccentricityMean).toBeCloseTo(0.01, 12);
    expect(s?.eccentricityStd).toBeCloseTo(0.02 / Math.SQRT2, 12);
    expect(s?.perigeeMinKm).toBeCloseTo(Math.min(7000, 7100 * 0.98) - 6378.137, 9);
    expect(s?.apogeeMaxKm).toBeCloseTo(7100 * 1.02 - 6378.137, 9);
    expect(s?.raanMeanDeg).toBeCloseTo(12, 9);
    expect(s?.raanSpreadDeg).toBeCloseTo(Math.sqrt(-2 * Math.log(Math.cos(2 * D))) / D, 8);
    const ra = raanDotDeg(7000, 0, 50 * D);
    const rb = raanDotDeg(7100, 0.02, 52 * D);

    expect(s?.raanDotMeanDegPerDay).toBeCloseTo((ra + rb) / 2, 9);
    expect(s?.raanDotStdDegPerDay).toBeCloseTo(Math.abs(ra - rb) / Math.SQRT2, 9);
  });

  it('a single fragment has zero standard deviations', () => {
    const s = fragmentDispersionStats([A], e0);

    expect(s?.count).toBe(1);
    expect(s?.inclinationStdDeg).toBe(0);
    expect(s?.semimajorAxisStdKm).toBe(0);
    expect(s?.eccentricityStd).toBe(0);
    expect(s?.raanDotStdDegPerDay).toBe(0);
    expect(s?.raanSpreadDeg).toBeLessThan(1e-5); // sqrt(-2 ln R) amplifies the 1e-16 rounding of R
  });

  it('the default epoch is the latest fragment epoch and earlier fragments are carried forward with their J2 rate', () => {
    const later = EpochUTC.fromDateTimeString('2024-03-11T00:00:00.000Z');
    const early = plain({ rightAscension: 10 * D });
    const late = plain({ epoch: later, rightAscension: 10 * D });
    const s = fragmentDispersionStats([early, late]);

    expect(s?.epoch.posix).toBe(later.posix);
    const shift = 10 * raanDotDeg(7000, 0.01, 50 * D); // 10 days later
    const expectedMean = 10 + shift / 2;

    expect(s?.raanMeanDeg).toBeCloseTo((expectedMean + 360) % 360, 7);
    expect(s?.raanSpreadDeg).toBeCloseTo(Math.sqrt(-2 * Math.log(Math.cos(shift / 2 * D))) / D, 5);
  });

  it('skips unusable fragments but counts the usable ones', () => {
    const s = fragmentDispersionStats([A, { line1: 'x', line2: 'y' }, B], e0);

    expect(s?.count).toBe(2);
  });

  it('RAAN mean is reported in [0, 360)', () => {
    const s = fragmentDispersionStats([plain({ rightAscension: 359 * D }), plain({ rightAscension: 1 * D })], e0);
    const m = s?.raanMeanDeg ?? -1;

    expect(m >= 0 && m < 360).toBe(true);
    expect(Math.min(m, 360 - m)).toBeLessThan(1e-9);
  });
});

describe('fragmentDispersionStats sample statistics with three fragments', () => {
  it('uses the n - 1 (sample) divisor', () => {
    const e0 = EpochUTC.fromDateTimeString('2024-03-01T00:00:00.000Z');
    const mk = (a: number) => ({ epoch: e0, semimajorAxis: a, eccentricity: 0, inclination: 0.9, rightAscension: 1, argPerigee: 0 }) as never;
    const s = fragmentDispersionStats([mk(7000), mk(7010), mk(7050)], e0);

    // mean 7020, squared deviations 400 + 100 + 900 = 1400, sample variance 700
    expect(s?.semimajorAxisMeanKm).toBeCloseTo(7020, 9);
    expect(s?.semimajorAxisStdKm).toBeCloseTo(Math.sqrt(700), 9);
  });

  it('an object with line1 but no line2 is treated as plain elements, not a TLE', () => {
    const e0 = EpochUTC.fromDateTimeString('2024-03-01T00:00:00.000Z');
    const f = normalizeFragment({ epoch: e0, semimajorAxis: 7000, eccentricity: 0, inclination: 1, rightAscension: 1, argPerigee: 0, line1: 'x' } as never);

    expect(f?.semimajorAxis).toBe(7000);
    const g = normalizeFragment({ epoch: e0, semimajorAxis: 7000, eccentricity: 0, inclination: 1, rightAscension: 1, argPerigee: 0, line2: 'x' } as never);

    expect(g?.semimajorAxis).toBe(7000);
  });
});
