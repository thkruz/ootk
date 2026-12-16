/**
 * @author Theodore Kruczek
 * @license AGPL-3.0-or-later
 * @copyright (c) 2025-2026 Kruczek Labs LLC
 */

import { Earth, EpochUTC } from '../../main';

const TAU = 2 * Math.PI;

describe('Earth mutation-driven tests', () => {
  it('derived figure constants follow from the equatorial radius and WGS-84 flattening', () => {
    const f = 1 / 298.257223563;
    const a = 6378.1363;

    expect(Earth.flattening).toBeCloseTo(0.0033528106647475, 15);
    expect(Earth.radiusPolar).toBeCloseTo(a - a * f, 9);
    expect(Earth.radiusMean).toBeCloseTo((2 * a + (a - a * f)) / 3, 9);
    expect(Earth.eccentricitySquared).toBeCloseTo(2 * f - f * f, 15);
    expect(Earth.eccentricitySquared).toBeCloseTo(0.00669437999014, 11);
  });

  it('zonal harmonics carry the published EGM-96 signs and magnitudes', () => {
    expect(Earth.j2).toBeCloseTo(1.08262668355315e-3, 15);
    expect(Earth.j3).toBeCloseTo(-2.53265648533224e-6, 15);
    expect(Earth.j4).toBeCloseTo(-1.619621591367e-6, 15);
    expect(Earth.j5).toBeCloseTo(-2.27296082868698e-7, 15);
    expect(Earth.j6).toBeCloseTo(5.40681239107085e-7, 15);
  });

  it('revsPerDayToSma gives the geosynchronous radius for one sidereal revolution per day', () => {
    // Sidereal rotation rate 7.2921150e-5 rad/s -> 86400 * 7.292115e-5 / TAU revolutions per solar day.
    const rpd = (86400 * 7.292115e-5) / TAU;

    expect(Earth.revsPerDayToSma(rpd)).toBeCloseTo(42164.17, 0);
  });

  it('revsPerDayToSma is the inverse of smaToMeanMotion for several rates', () => {
    for (const rpd of [1, 2, 6.5, 15.5]) {
      const sma = Earth.revsPerDayToSma(rpd);
      const n = Earth.smaToMeanMotion(sma as never);

      expect((n * 86400) / TAU).toBeCloseTo(rpd, 9);
    }
    // Kepler's third law: a^3 n^2 = mu; ISS-like 15.5 rev/day gives about 6,795 km.
    expect(Earth.revsPerDayToSma(15.5)).toBeGreaterThan(6780);
    expect(Earth.revsPerDayToSma(15.5)).toBeLessThan(6810);
  });

  it('nutation gast wraps a negative GMST + eqEq sum up into [0, 2pi)', () => {
    const omega = 7.2921158553e-5;
    let found = false;

    for (let day = 0; day < 400 && !found; day++) {
      let epoch = EpochUTC.fromDateTime(new Date(Date.UTC(2000, 0, 1 + day * 20)));

      // Step to GMST = 0 (mod 2pi).
      for (let k = 0; k < 4; k++) {
        let g = epoch.gmstAngle();

        if (g > Math.PI) {
          g -= TAU;
        }
        epoch = epoch.roll((-g / omega) as never);
      }
      const eqEq = Earth.nutation(epoch).eqEq;

      if (eqEq >= 0) {
        continue;
      }
      // Half of |eqEq| after the GMST zero: GMST + eqEq is negative.
      epoch = epoch.roll(((0.5 * Math.abs(eqEq)) / omega) as never);
      const gmst = epoch.gmstAngle();
      const nut = Earth.nutation(epoch);

      if (gmst + nut.eqEq >= 0 || gmst > 1) {
        continue;
      }
      found = true;
      expect(nut.gast).toBeGreaterThanOrEqual(0);
      expect(nut.gast).toBeLessThan(TAU);
      expect(nut.gast).toBeCloseTo(gmst + nut.eqEq + TAU, 12);
    }
    expect(found).toBe(true);
  });
});
