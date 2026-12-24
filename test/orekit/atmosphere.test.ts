import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  Earth, EpochUTC, ITRF, J2000, Kilometers, KilometersPerSecond, oneWayObservation, opticalRefraction, Radians,
  troposphericDelay, twoWayRadarObservation, Vector3D,
} from '../../src/main';

const { atmosphere }: { atmosphere: [Radians, number[], number[]][] } =
  JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url), 'utf8'));
const weather = { pressurePa: 101325, temperatureK: 293.15, waterVaporPressurePa: 1200 };

// Orekit fixtures and analytic controls here use flat-space light time.
const flat = { shapiro: false };

describe('Neutral atmosphere', () => {
  it('matches Orekit optical refraction and mapped dry and wet zenith delays', () => {
    expect(atmosphere).toHaveLength(24);
    for (const [angle, [, pressurePa, temperatureK, waterVaporPressurePa], [meters, slope, bending]] of atmosphere) {
      const local = { pressurePa, temperatureK, waterVaporPressurePa };
      const result = troposphericDelay(angle, local);

      expect(result.delayMeters).toBeCloseTo(meters, 10);
      expect(result.slopeMetersPerRadian).toBeCloseTo(slope, 6);
      expect(opticalRefraction(angle, local)).toBeCloseTo(bending, 13);
    }
  });

  it('rejects invalid weather and occulted radio paths', () => {
    const e = 0 as Radians;

    expect(() => troposphericDelay(e, { ...weather, waterVaporPressurePa: -1 })).toThrow();
    expect(() => troposphericDelay(e, { ...weather, waterVaporPressurePa: 110000 })).toThrow();
    expect(() => troposphericDelay(-0.01 as Radians, weather)).toThrow();
    expect(() => opticalRefraction(e, { ...weather, temperatureK: 0 })).toThrow();
    expect(() => opticalRefraction(e, { ...weather, pressurePa: NaN })).toThrow();
  });

  it('includes station motion and the atmospheric slope on both legs at low elevation', () => {
    const epoch = EpochUTC.fromDateTime(new Date('2024-04-09T12:00:00Z'));
    const w = Earth.rotation.z;
    const state = (t: EpochUTC, p: number[], v: number[]) => new J2000(t,
      ITRF.rotateToJ2000(new Vector3D(p[0], p[1], p[2]), epoch) as Vector3D<Kilometers>,
      ITRF.rotateToJ2000(new Vector3D(v[0], v[1], v[2]), epoch) as Vector3D<KilometersPerSecond>);
    const station = (t: EpochUTC) => {
      const a = w * t.difference(epoch);
      const x = 6378.137 * Math.cos(a);
      const y = 6378.137 * Math.sin(a);

      return state(t, [x, y, 0], [-w * y, w * x, 0]);
    };
    const target = (t: EpochUTC) => {
      const seconds = t.difference(epoch);

      return state(t, [6395.589406437283 - 2.4 * seconds, 999.8476951563912 + 5.1 * seconds, 1.8 * seconds], [-2.4, 5.1, 1.8]);
    };
    const ray = oneWayObservation(station(epoch), target, { ...flat, weather });
    const echo = twoWayRadarObservation(station(epoch), target, station, { ...flat, weather });

    // Independent moving-site solution with Orekit mapping factors and a
    // five-point derivative of the delayed path at 20 ms reception intervals.
    expect(ray.range * 1000).toBeCloseTo(1000041.0125294905, 5);
    expect(ray.rangeRate * 1000).toBeCloseTo(4594.124237882595, 5);
    expect(echo.range * 1000).toBeCloseTo(1000042.5639855166, 5);
    expect(echo.rangeRate * 1000).toBeCloseTo(4594.1314282671865, 5);
    expect(ray.rae.rngRate).toBe(ray.rangeRate);
    expect(ray.radec.range).toBe(ray.range);
    expect(echo.downlinkLightTime).toBe(ray.lightTime);
    expect(echo.dopplerFactor).toBeCloseTo(1 - 2 * echo.rangeRate / 299792.458, 14);
    expect(ray.range - oneWayObservation(station(epoch), target, flat).range).toBeCloseTo(0.0578816544, 9);
  });
});
