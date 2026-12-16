import { describe, expect, it, vi } from 'vitest';
import { EpochUTC, Seconds } from '../../main';

const DEG = 180 / Math.PI;

/** IAU-1982 GMST in seconds of time (Aoki et al.; Vallado eq. 3-47) for UT1 centuries T since J2000. */
function gmstSeconds(t: number): number {
  return 67310.54841 + (876600 * 3600 + 8640184.812866) * t + 0.093104 * t * t - 6.2e-6 * t * t * t;
}

function gmstDegrees(t: number): number {
  const d = (gmstSeconds(t) / 240) % 360;

  return d < 0 ? d + 360 : d;
}

describe('EpochUTC GMST mutation hardening', () => {
  it('equals 18h41m50.54841s at the J2000 epoch (Vallado/IAU constant)', () => {
    const j2000 = new EpochUTC(946728000 as Seconds);

    expect(j2000.toJulianCenturies()).toBe(0);
    expect(j2000.gmstAngleDegrees()).toBeCloseTo(280.46061837, 7);
  });

  it('matches Vallado example 3-5 (1992-08-20 12:14 UT1, GMST 152.578787810 deg)', () => {
    // JD 2448855.009722 (published to 1e-6 day = 0.086 s = 3.6e-4 deg) is the UT1 instant; the epoch holds it as a plain posix instant.
    const posix = (2448855.009722 - 2440587.5) * 86400;
    const e = new EpochUTC(posix as Seconds);

    expect(e.gmstAngleDegrees()).toBeCloseTo(152.57878781, 3);
  });

  it('follows every polynomial term, including the cubic, far from J2000', () => {
    for (const years of [-300, -60, 5, 150, 400]) {
      const posix = 946728000 + years * 365.25 * 86400;
      const e = new EpochUTC(posix as Seconds);
      const t = e.toJulianCenturies();

      expect(e.gmstAngleDegrees()).toBeCloseTo(gmstDegrees(t), 6);
      expect(e.gmstAngle()).toBeCloseTo(gmstDegrees(t) / DEG, 8);
    }
  });

  it('keeps the angle in [0, 2pi)', () => {
    for (let i = -50; i < 50; i++) {
      const a = new EpochUTC((946728000 + i * 12345.678 * 86400) as Seconds).gmstAngle();

      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(2 * Math.PI);
    }
  });

  it('returns exactly zero (not a full turn) when the sidereal seconds are exactly zero', () => {
    // t found by bisection over doubles so that the stored polynomial evaluates to exactly 0 s.
    const e = new EpochUTC(946728000 as Seconds);

    vi.spyOn(e, 'toJulianCenturies').mockReturnValue(-0.000021271187106184736);
    expect(e.gmstAngle()).toBe(0);
    expect(e.gmstAngleDegrees()).toBe(0);
  });
});

describe('EpochUTC.fromDateTimeString zone handling', () => {
  it('honours Z, numeric offsets with and without colon, and defaults to UTC', () => {
    const base = Date.UTC(2020, 5, 15, 10, 0, 0) / 1000;

    expect(EpochUTC.fromDateTimeString('2020-06-15T10:00:00').posix).toBe(base);
    expect(EpochUTC.fromDateTimeString('2020-06-15T10:00:00Z').posix).toBe(base);
    expect(EpochUTC.fromDateTimeString('2020-06-15T10:00:00z').posix).toBe(base);
    expect(EpochUTC.fromDateTimeString('2020-06-15T10:00:00-05:00').posix).toBe(base + 5 * 3600);
    expect(EpochUTC.fromDateTimeString('2020-06-15T10:00:00-0500').posix).toBe(base + 5 * 3600);
    expect(EpochUTC.fromDateTimeString('2020-06-15T10:00:00+05:30').posix).toBe(base - 5.5 * 3600);
    expect(EpochUTC.fromDateTimeString('  2020-06-15T10:00:00+0100 ').posix).toBe(base - 3600);
  });

  it('does not mistake the day of a date-only string for a zone offset', () => {
    expect(EpochUTC.fromDateTimeString('2020-06-15').posix).toBe(Date.UTC(2020, 5, 15) / 1000);
    expect(EpochUTC.fromDateTimeString('2020-06-15').posix).not.toBe(Date.UTC(2020, 5, 15) / 1000 + 15 * 3600);
  });
});

describe('EpochUTC.fromDateTimeString range checks', () => {
  it.each([
    '2024-02-30T00:00:00Z', '2023-02-29T00:00:00', '2024-13-01T00:00:00', '2024-00-10T00:00:00', '2024-01-32T00:00:00',
    '2024-01-01T25:00:00', '2024-01-01T00:60:00', '2024-04-31',
  ])('rejects %s', (s) => {
    expect(() => EpochUTC.fromDateTimeString(s)).toThrow(/out of range/u);
  });
  it('accepts a leap day', () => {
    expect(EpochUTC.fromDateTimeString('2024-02-29T12:00:00Z').toDateTime().toISOString()).toBe('2024-02-29T12:00:00.000Z');
  });
});
