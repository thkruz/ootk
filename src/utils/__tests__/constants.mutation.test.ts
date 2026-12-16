import {
  WGS84_A, WGS84_B, WGS84_E2, WGS84_F, asec2rad, cKmPerMs, cKmPerSec, cMPerSec, masec2rad, sec2day, sec2deg,
  secondsPerWeek, ttasec2rad, x2o3,
} from '../constants';

describe('constants values against published figures', () => {
  it('has exact time and angle conversion factors', () => {
    expect(sec2deg).toBeCloseTo(1 / 3600, 15);
    expect(sec2day).toBeCloseTo(1 / 86400, 18);
    expect(secondsPerWeek).toBe(604800);
    expect(asec2rad).toBeCloseTo(4.84813681109536e-6, 20); // pi / 648000
    expect(ttasec2rad).toBeCloseTo(4.84813681109536e-10, 24);
    expect(masec2rad).toBeCloseTo(4.84813681109536e-9, 23);
    expect(x2o3).toBeCloseTo(2 / 3, 15);
  });

  it('has the defined speed of light in each unit', () => {
    expect(cMPerSec).toBe(299792458);
    expect(cKmPerSec).toBe(299792.458);
    expect(cKmPerMs).toBeCloseTo(299.792458, 9);
  });

  it('matches the WGS84 defining and derived values (NIMA TR8350.2)', () => {
    expect(WGS84_A).toBe(6378.137);
    expect(1 / WGS84_F).toBeCloseTo(298.257223563, 9);
    expect(WGS84_B).toBeCloseTo(6356.752314245, 8);
    expect(WGS84_E2).toBeCloseTo(0.00669437999014, 13);
  });
});
