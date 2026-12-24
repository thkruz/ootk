import { describe, expect, it } from 'vitest';
import { analyzeRadioLaunch, detectRadioDucts } from '../../src/observation/RadioDuct';
import { createMeasuredRadioProfile } from '../../src/observation/MeasuredRadioProfile';
import type { Radians } from '../../src/types/types';

const rad = (degrees: number) => (degrees * Math.PI / 180) as Radians;
const layer = (gradient: number) => createMeasuredRadioProfile([0, 0.1].map((heightKm) => ({
  heightKm, pressurePa: (315 + gradient * heightKm) * 25000 / 77.6, temperatureK: 250, waterVaporPressurePa: 0,
})));

describe('Radio duct detection', () => {
  // Independent Cartesian RK4 ray shooting at a 0.1 degree launch. Peaks in metres.
  const cases: [number, number, number | null][] = [
    [-40, 0, null], [-150, 0, null], [-160, 0.04413081268, null],
    [-200, 0.16793493266, 35.45998846], [-300, 0.30633123766, 10.65690574], [-500, 0.47446059316, 4.44233770],
  ];

  it.each(cases)('resolves %d N/km through a 100 m layer', (gradient, limit, peak) => {
    const profile = layer(gradient);
    const launch = analyzeRadioLaunch(profile, 0, 500, rad(0.1));

    expect(launch.criticalElevation).toBeCloseTo(rad(limit), 10);
    expect(launch.trapped).toBe(peak !== null);
    if (peak === null) {
      expect(launch.turningHeightKm).toBeNull();
    } else {
      expect(launch.turningHeightKm! * 1000).toBeCloseTo(peak, 4);
    }
  });

  it('distinguishes an interior limiting tangent from a tangent at the target', () => {
    const profile = layer(-300);
    const { criticalElevation } = analyzeRadioLaunch(profile, 0, 500, rad(0));

    expect(analyzeRadioLaunch(profile, 0, 500, criticalElevation).trapped).toBe(true);
    expect(analyzeRadioLaunch(profile, 0, 0.1, criticalElevation).trapped).toBe(false);
    expect(analyzeRadioLaunch(profile, 0, 500, rad(0)).turningHeightKm).toBe(0);
    expect(analyzeRadioLaunch(profile, 0, 0.005, rad(0.1)).trapped).toBe(false);
  });

  it('checks whether a layer is reachable and merges adjacent declining intervals', () => {
    const profile = { heightsKm: [0, 1, 1.1, 1.2], indices: [1.000315, 1.0003, 1.00027, 1.00024] };

    expect(detectRadioDucts(profile, 1.15)).toEqual([{ baseHeightKm: 1, topHeightKm: 1.15 }]);
    expect(analyzeRadioLaunch(profile, 0, 500, rad(0)).trapped).toBe(false);
    expect(analyzeRadioLaunch(profile, 1.01, 500, rad(0.1)).trapped).toBe(true);
    expect(analyzeRadioLaunch(profile, 1.2, 500, rad(0)).trapped).toBe(false);
  });

  it('detects a maximum inside a measured segment', () => {
    const n = 1.000315;
    const profile = { heightsKm: [0, 1], indices: [n, n - n / 6371] };

    expect(detectRadioDucts(profile, 1)[0].baseHeightKm).toBeCloseTo(0.5, 7);
  });

  it('finds a minimum in a synthetic exponential continuation', () => {
    const profile = { heightsKm: [0, 1], indices: [1.002, 1.002] };
    const [duct] = detectRadioDucts(profile, 500);
    const h = duct.topHeightKm;

    expect(duct.baseHeightKm).toBe(1);
    expect(0.002 * Math.exp(-0.1361 * (h - 1)) * (0.1361 * (6370 + h) - 1)).toBeCloseTo(1, 12);
  });

  it('rejects invalid endpoints or a downward launch', () => {
    const profile = layer(-40);

    expect(() => detectRadioDucts(profile, Infinity)).toThrow();
    expect(() => analyzeRadioLaunch(profile, 1, 1, rad(0))).toThrow();
    expect(() => analyzeRadioLaunch(profile, -1, 10, rad(0))).toThrow();
    expect(() => analyzeRadioLaunch(profile, 0, 10, rad(-1))).toThrow();
  });
});
