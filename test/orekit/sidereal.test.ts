import { describe, expect, it } from 'vitest';
import { calcGmst, EpochUTC, Seconds } from '../../src/main';

// Uniform UTC as UT1, no EOP. ERFA gmst82 and Orekit 14 IERS_1996.getGMSTFunction(UTC).
const references: [string, number, number][] = [
  ['1980-01-06T00:00:00.001Z', 1.8280934716004538, 1.8280934716038644],
  ['2012-06-30T00:00:00.342Z', 4.860110321326388, 4.860110321326928],
  ['2020-04-03T00:00:00.123Z', 3.347324042430131, 3.347324042432035],
  ['2024-05-24T00:00:00.456Z', 4.22522843121439, 4.22522843121223],
  ['2024-11-19T00:00:00.502Z', 1.0213462279081469, 1.021346227906271],
  ['2025-05-23T00:00:00.999Z', 4.203898970945666, 4.203898970942255],
];

describe('Sidereal time precision', () => {
  it.each(references)('preserves milliseconds at %s', (iso, erfa, orekit) => {
    const date = new Date(iso);
    const epoch = EpochUTC.fromDateTime(date);

    for (const angle of [epoch.gmstAngle(), calcGmst(date).gmst]) {
      // 0.63 mm at GEO, including binary64 POSIX rounding.
      expect(Math.abs(angle - erfa)).toBeLessThan(1.5e-11);
      expect(Math.abs(angle - orekit)).toBeLessThan(1.5e-11);
    }
  });

  it('retains sub-millisecond offsets in a fractional POSIX epoch', () => {
    const start = new EpochUTC(1712664000 as Seconds);
    const end = start.roll(0.00001 as Seconds);
    const rate = (end.gmstAngle() - start.gmstAngle()) / end.difference(start);

    expect(rate).toBeCloseTo(7.2921158553e-5, 8);
  });
});
