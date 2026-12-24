import { describe, expect, it } from 'vitest';
import {
  analyzeRadioLaunch, checkRadioTerrain, createMeasuredRadioProfile, radioRefractiveIndex, traceRadioRay,
} from '../../src/observation';
import type { Radians } from '../../src/types/types';

// Synthetic hydrostatic dry pressure and prescribed water vapor scale height.
// The reference solves forward from a 1.5 km tangent with 48-point NumPy quadrature.
function sounding(scale: number) {
  const temperatureK = 288.15;

  return createMeasuredRadioProfile([0, 0.02, 0.08, 0.2, 0.5, 1, 2, 4, 8, 12, 18, 26, 40].map((heightKm) => {
    const waterVaporPressurePa = 1000 * Math.exp(-heightKm / scale);
    const pressurePa = 100325 * Math.exp(-heightKm * 9806.65 / (287.05 * temperatureK)) + waterVaporPressurePa;

    return { heightKm, temperatureK, pressurePa, waterVaporPressurePa };
  }));
}

describe('Measured radio propagation', () => {
  it.each([
    [1, -0.03321054420684015, -0.019552480086385486],
    [3, -0.033624176775627596, -0.01942616125238464],
  ])('recovers the tangent above flat terrain for a %d km vapor scale height', (scale, elevation, apparent) => {
    const profile = sounding(scale);
    const options = { stationHeightKm: 3, targetHeightKm: 500, elevation: elevation as Radians, profile };
    const result = checkRadioTerrain(options, [{ distanceKm: 0, heightKm: 1.4 }, { distanceKm: 5000, heightKm: 1.4 }]);

    expect(result.kind).toBe('clear');
    expect(result.ray.kind).toBe('turning');
    expect(result.ray.apparentElevation).toBeCloseTo(apparent, 9);
    expect(result.ray.tangentHeightKm).toBeCloseTo(1.5, 6);
    expect(result.minimumClearanceKm).toBeCloseTo(0.1, 6);
  });

  it('rejects malformed profile arrays before solving', () => {
    const profile = { heightsKm: [0, 1], indices: [1.0003] };

    expect(() => traceRadioRay({ profile, stationHeightKm: 0, targetHeightKm: 500, elevation: 0 as Radians })).toThrow();
    expect(() => analyzeRadioLaunch(profile, 0, 500, 0 as Radians)).toThrow();
  });

  it('finds an escaping launch even when a near-horizontal launch is trapped', () => {
    const profile = createMeasuredRadioProfile([0, 0.1].map((heightKm) => ({
      heightKm, pressurePa: (315 - 300 * heightKm) * 25000 / 77.6, temperatureK: 250, waterVaporPressurePa: 0,
    })));

    expect(radioRefractiveIndex(0.05, profile)).toBeCloseTo(1.0003, 12);
    expect(traceRadioRay({ profile, stationHeightKm: 0, targetHeightKm: 500, elevation: 0 as Radians }))
      .toMatchObject({ kind: 'upward', visible: true });
    expect(analyzeRadioLaunch(profile, 0, 500, 0 as Radians).trapped).toBe(true);
    expect(analyzeRadioLaunch(profile, 0, 500, 0.01 as Radians).trapped).toBe(false);
  });
});
