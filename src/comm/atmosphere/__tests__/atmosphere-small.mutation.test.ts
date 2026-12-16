/**
 * Round-2 mutation tests: P.835 reference atmosphere anchors (US Standard Atmosphere 1976 values), P.839 and P.840 boundaries.
 */
import { describe, expect, it } from 'vitest';
import { ValidationError } from '../../../errors';
import { Degrees, Kilometers } from '../../../types/types';
import { Hertz } from '../../CommTypes';
import { P839_RAIN_HEIGHT_OFFSET_KM, rainHeightFromIsotherm, rainHeightFromLatitude } from '../P839RainHeight';
import { cloudAttenuation, cloudMassAbsorptionCoefficient, P840_MAX_GHZ, P840_MIN_ELEVATION_DEG, P840_MIN_GHZ, waterPermittivity } from '../P840CloudAttenuation';
import { P835_TOP_KM, referenceAtmosphere } from '../P835ReferenceAtmosphere';

function thrown(fn: () => unknown): ValidationError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ValidationError);

    return e as ValidationError;
  }
  throw new Error('did not throw');
}

describe('P.835 reference atmosphere against the US Standard Atmosphere 1976 (geometric altitude)', () => {
  // [h km, T K, P Pa]. Published table values; P.835-6 reproduces the 1976 standard below 86 km.
  const table: [number, number, number][] = [
    [0, 288.15, 101325],
    [5, 255.676, 54048],
    [10, 223.252, 26499],
    [20, 216.65, 5529.3],
    [30, 226.509, 1197.0],
    [40, 250.35, 287.14],
    [50, 270.65, 79.779],
    [60, 247.021, 21.958],
    [70, 219.585, 5.2209],
    [80, 198.639, 1.0524],
  ];

  for (const [h, T, Pa] of table) {
    it(`h = ${h} km: T = ${T} K, P = ${Pa} Pa`, () => {
      const s = referenceAtmosphere(h as Kilometers);

      expect(Math.abs(s.temperature - T)).toBeLessThan(T * 2e-4);
      expect(Math.abs(s.totalPressure - Pa / 100) / (Pa / 100)).toBeLessThan(1.5e-3);
    });
  }

  it('upper atmosphere (86 to 100 km) follows the P.835 fit: T(100 km) = 195.08 K, P about 3.2e-4 hPa; 90 km is isothermal 186.87 K', () => {
    const top = referenceAtmosphere(100 as Kilometers);

    expect(top.temperature).toBeCloseTo(195.08, 1);
    expect(Math.abs(top.totalPressure - 3.2011e-4) / 3.2011e-4).toBeLessThan(5e-3);
    expect(referenceAtmosphere(90 as Kilometers).temperature).toBeCloseTo(186.8673, 9);
    expect(referenceAtmosphere(91 as Kilometers).temperature).toBeCloseTo(186.8673, 9);
    expect(referenceAtmosphere(95 as Kilometers).temperature).toBeCloseTo(263.1905 - 76.3232 * Math.sqrt(1 - (4 / 19.9429) ** 2), 9);
    expect(referenceAtmosphere(100 as Kilometers)).toEqual(referenceAtmosphere(P835_TOP_KM as Kilometers));
  });

  it('is continuous across the layer boundaries (no jump larger than the local gradient)', () => {
    // Geopotential 11, 20, 32, 47, 51, 71 km and the 86 km geometric switch.
    for (const hp of [11, 20, 32, 47, 51, 71]) {
      const h = (6356.766 * hp) / (6356.766 - hp);
      const lo = referenceAtmosphere((h - 1e-6) as Kilometers);
      const hi = referenceAtmosphere((h + 1e-6) as Kilometers);

      expect(Math.abs(hi.temperature - lo.temperature)).toBeLessThan(1e-4);
      expect(Math.abs(hi.totalPressure - lo.totalPressure) / lo.totalPressure).toBeLessThan(1e-4);
    }
    const lo = referenceAtmosphere(86 as Kilometers);
    const hi = referenceAtmosphere(86.0001 as Kilometers);

    // The two P.835 fits meet within 0.08 K at 86 km (186.946 K layered vs 186.867 K fitted).
    expect(Math.abs(hi.temperature - lo.temperature)).toBeLessThan(0.1);
    expect(lo.temperature).toBeCloseTo(186.946, 2);
  });

  it('exact tropopause and layer temperatures in the isothermal and gradient layers', () => {
    const hOf = (hp: number): number => (6356.766 * hp) / (6356.766 - hp);

    expect(referenceAtmosphere(hOf(15) as Kilometers).temperature).toBeCloseTo(216.65, 9);
    expect(referenceAtmosphere(hOf(25) as Kilometers).temperature).toBeCloseTo(216.65 + 5, 9);
    expect(referenceAtmosphere(hOf(40) as Kilometers).temperature).toBeCloseTo(228.65 + 2.8 * 8, 9);
    expect(referenceAtmosphere(hOf(49) as Kilometers).temperature).toBeCloseTo(270.65, 9);
    expect(referenceAtmosphere(hOf(61) as Kilometers).temperature).toBeCloseTo(270.65 - 28, 9);
    expect(referenceAtmosphere(hOf(75) as Kilometers).temperature).toBeCloseTo(214.65 - 8, 9);
    expect(referenceAtmosphere(hOf(5) as Kilometers).temperature).toBeCloseTo(288.15 - 32.5, 9);
  });

  it('water vapour: 7.5 g/m^3 at sea level, 2 km scale height, and the 2e-6 P floor in the stratosphere', () => {
    const s0 = referenceAtmosphere(0 as Kilometers);

    expect(s0.waterVapourDensity).toBeCloseTo(7.5, 12);
    // e = rho T / 216.7 = 7.5 * 288.15 / 216.7 = 9.97270 hPa
    expect(s0.vapourPressure).toBeCloseTo((7.5 * 288.15) / 216.7, 9);
    expect(s0.dryPressure).toBeCloseTo(1013.25 - s0.vapourPressure, 9);
    const s2 = referenceAtmosphere(2 as Kilometers);

    expect(s2.waterVapourDensity).toBeCloseTo(7.5 * Math.exp(-1), 9);
    const s40 = referenceAtmosphere(40 as Kilometers);

    expect(s40.vapourPressure).toBeCloseTo(2e-6 * s40.totalPressure, 15);
    expect(s40.waterVapourDensity).toBeCloseTo((s40.vapourPressure * 216.7) / s40.temperature, 12);
    expect(s40.dryPressure).toBeCloseTo(s40.totalPressure - s40.vapourPressure, 12);
    // Above the floor crossover the density follows the exponential (20 km: 7.5 e^-10).
    expect(referenceAtmosphere(20 as Kilometers).waterVapourDensity).toBeCloseTo(7.5 * Math.exp(-10), 12);
  });

  it('accepts 0 and 100 km and rejects outside values with the field and value', () => {
    expect(() => referenceAtmosphere(0 as Kilometers)).not.toThrow();
    expect(() => referenceAtmosphere(100 as Kilometers)).not.toThrow();
    const e = thrown(() => referenceAtmosphere(-0.001 as Kilometers));

    expect(e.field).toBe('altitude');
    expect(e.value).toBe(-0.001);
    expect(e.message).toBe('Altitude must be between 0 and 100 km for the P.835-6 reference atmosphere');
    expect(thrown(() => referenceAtmosphere(100.001 as Kilometers)).field).toBe('altitude');
    expect(thrown(() => referenceAtmosphere(NaN as Kilometers)).field).toBe('altitude');
    expect(thrown(() => referenceAtmosphere(Infinity as Kilometers)).field).toBe('altitude');
  });
});

describe('P.839 rain height', () => {
  it('latitude breakpoints at 23, -21 and -71 degrees', () => {
    expect(rainHeightFromLatitude(0 as Degrees)).toBe(5);
    expect(rainHeightFromLatitude(23 as Degrees)).toBe(5);
    expect(rainHeightFromLatitude(24 as Degrees)).toBeCloseTo(5 - 0.075, 12);
    expect(rainHeightFromLatitude(53 as Degrees)).toBeCloseTo(5 - 0.075 * 30, 12);
    expect(rainHeightFromLatitude(-21 as Degrees)).toBe(5);
    expect(rainHeightFromLatitude(-22 as Degrees)).toBeCloseTo(4.9, 12);
    expect(rainHeightFromLatitude(-46 as Degrees)).toBeCloseTo(5 - 2.5, 12);
    expect(rainHeightFromLatitude(-70 as Degrees)).toBeCloseTo(0.1, 12);
    expect(rainHeightFromLatitude(-71 as Degrees)).toBeCloseTo(0, 12);
    expect(rainHeightFromLatitude(-72 as Degrees)).toBe(0);
    expect(rainHeightFromLatitude(-90 as Degrees)).toBe(0);
  });

  it('clamps negative heights at the north pole to zero and accepts the +-90 limits', () => {
    // 5 - 0.075 * 67 = -0.025 -> 0
    expect(rainHeightFromLatitude(90 as Degrees)).toBe(0);
    expect(rainHeightFromLatitude(80 as Degrees)).toBeCloseTo(5 - 0.075 * 57, 12);
  });

  it('rejects non-finite or out-of-range latitudes with field and value', () => {
    const e = thrown(() => rainHeightFromLatitude(90.001 as Degrees));

    expect(e.field).toBe('latitude');
    expect(e.value).toBe(90.001);
    expect(e.message).toBe('Latitude must be between -90 and 90 degrees');
    expect(thrown(() => rainHeightFromLatitude(-90.001 as Degrees)).field).toBe('latitude');
    expect(thrown(() => rainHeightFromLatitude(NaN as Degrees)).field).toBe('latitude');
    expect(thrown(() => rainHeightFromLatitude(Infinity as Degrees)).field).toBe('latitude');
  });

  it('isotherm form adds 0.36 km, accepts zero and rejects negative or non-finite', () => {
    expect(P839_RAIN_HEIGHT_OFFSET_KM).toBe(0.36);
    expect(rainHeightFromIsotherm(0 as Kilometers)).toBeCloseTo(0.36, 12);
    expect(rainHeightFromIsotherm(3 as Kilometers)).toBeCloseTo(3.36, 12);
    const e = thrown(() => rainHeightFromIsotherm(-0.001 as Kilometers));

    expect(e.field).toBe('isothermHeight');
    expect(e.value).toBe(-0.001);
    expect(e.message).toBe('0 degC isotherm height must be a non-negative number of km');
    expect(thrown(() => rainHeightFromIsotherm(NaN as Kilometers)).field).toBe('isothermHeight');
    expect(thrown(() => rainHeightFromIsotherm(Infinity as Kilometers)).field).toBe('isothermHeight');
  });
});

describe('P.840 cloud attenuation limits and scaling', () => {
  const f = (ghz: number): Hertz => (ghz * 1e9) as Hertz;

  it('exports the validity limits', () => {
    expect(P840_MIN_GHZ).toBe(1);
    expect(P840_MAX_GHZ).toBe(200);
    expect(P840_MIN_ELEVATION_DEG).toBe(5);
  });

  it('frequency range is inclusive at 1 and 200 GHz and names the field', () => {
    expect(() => waterPermittivity(f(1), 273.15)).not.toThrow();
    expect(() => waterPermittivity(f(200), 273.15)).not.toThrow();
    const lo = thrown(() => waterPermittivity(f(0.999), 273.15));

    expect(lo.field).toBe('frequency');
    expect(lo.value).toBe(f(0.999));
    expect(lo.message).toBe('ITU-R P.840-9 cloud attenuation is valid from 1 to 200 GHz');
    expect(thrown(() => waterPermittivity(f(200.001), 273.15)).field).toBe('frequency');
    expect(thrown(() => waterPermittivity(NaN as Hertz, 273.15)).field).toBe('frequency');
    expect(thrown(() => waterPermittivity(Infinity as Hertz, 273.15)).field).toBe('frequency');
  });

  it('temperature must be a positive finite number of kelvin', () => {
    const e = thrown(() => waterPermittivity(f(10), 0));

    expect(e.field).toBe('temperature');
    expect(e.value).toBe(0);
    expect(e.message).toBe('Temperature must be a positive number of kelvin');
    expect(thrown(() => waterPermittivity(f(10), -1)).field).toBe('temperature');
    expect(thrown(() => waterPermittivity(f(10), NaN)).field).toBe('temperature');
    expect(() => waterPermittivity(f(10), 1e-3)).not.toThrow();
  });

  it('permittivity at 300 K and 10 GHz follows the double-Debye formula (theta = 0)', () => {
    // theta = 300/300 - 1 = 0: eps0 = 77.66, eps1 = 0.0671*77.66 = 5.21089, eps2 = 3.52, fp = 20.2, fs = 39.8*20.2 = 803.96.
    const eps0 = 77.66;
    const eps1 = 0.0671 * eps0;
    const fp = 20.2;
    const fs = 39.8 * fp;
    const real = (eps0 - eps1) / (1 + (10 / fp) ** 2) + (eps1 - 3.52) / (1 + (10 / fs) ** 2) + 3.52;
    const imag = (10 * (eps0 - eps1)) / (fp * (1 + (10 / fp) ** 2)) + (10 * (eps1 - 3.52)) / (fs * (1 + (10 / fs) ** 2));
    const p = waterPermittivity(f(10), 300);

    expect(p.real).toBeCloseTo(real, 12);
    expect(p.imaginary).toBeCloseTo(imag, 12);
    // Hand check of magnitude: real drops from 77.66 (static) toward 63 at 10 GHz.
    expect(p.real).toBeGreaterThan(60);
    expect(p.real).toBeLessThan(67);
    expect(p.imaginary).toBeGreaterThan(20);
    expect(p.imaginary).toBeLessThan(50);
  });

  it('elevation range 5 to 90 inclusive and liquid water >= 0, with named fields', () => {
    const base = { frequency: f(20), cloudLiquidWater: 1 };

    expect(() => cloudAttenuation({ ...base, elevation: 5 as Degrees })).not.toThrow();
    expect(() => cloudAttenuation({ ...base, elevation: 90 as Degrees })).not.toThrow();
    const lo = thrown(() => cloudAttenuation({ ...base, elevation: 4.999 as Degrees }));

    expect(lo.field).toBe('elevation');
    expect(lo.value).toBe(4.999);
    expect(lo.message).toBe('ITU-R P.840-9 slant-path cloud attenuation is valid for elevations of 5 to 90 degrees');
    expect(thrown(() => cloudAttenuation({ ...base, elevation: 90.001 as Degrees })).field).toBe('elevation');
    expect(thrown(() => cloudAttenuation({ ...base, elevation: NaN as Degrees })).field).toBe('elevation');
    const l = thrown(() => cloudAttenuation({ ...base, elevation: 30 as Degrees, cloudLiquidWater: -0.001 }));

    expect(l.field).toBe('cloudLiquidWater');
    expect(l.value).toBe(-0.001);
    expect(l.message).toBe('Cloud liquid water must be zero or more kg/m^2');
    expect(thrown(() => cloudAttenuation({ ...base, elevation: 30 as Degrees, cloudLiquidWater: NaN })).field).toBe('cloudLiquidWater');
    expect(cloudAttenuation({ ...base, elevation: 30 as Degrees, cloudLiquidWater: 0 })).toBe(0);
  });

  it('A = L Kl / sin(el): doubles from 90 to 30 degrees and is linear in L', () => {
    const a90 = cloudAttenuation({ frequency: f(30), elevation: 90 as Degrees, cloudLiquidWater: 1 });
    const a30 = cloudAttenuation({ frequency: f(30), elevation: 30 as Degrees, cloudLiquidWater: 1 });
    const a90x3 = cloudAttenuation({ frequency: f(30), elevation: 90 as Degrees, cloudLiquidWater: 3 });

    expect(a30 / a90).toBeCloseTo(2, 12);
    expect(a90x3 / a90).toBeCloseTo(3, 12);
    expect(a90).toBeCloseTo(cloudMassAbsorptionCoefficient(f(30)), 12);
  });
});
