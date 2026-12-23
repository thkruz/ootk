import { describe, expect, it } from 'vitest';
import { fresnelRadiusKm, knifeEdgeLossDb, radioFresnelClearance, radioKnifeEdge } from '../../src/observation/RadioDiffraction';
import { traceRadioRay } from '../../src/observation/RadioRay';
import type { Radians } from '../../src/types/types';

const frequency = 1.57542e9;
const options = { stationHeightKm: 0, targetHeightKm: 500, elevation: 0 as Radians, profile: 'exponential' as const };
const upward = traceRadioRay(options);
const edge = { distanceKm: 20, heightKm: 0.1989586152976699 };
const far = { distanceKm: 100, heightKm: 1.6230699174602705 };
const terrain = [{ distanceKm: 0, heightKm: 0 }, edge, far, { distanceKm: 3000, heightKm: 0 }];

describe('Radio Fresnel clearance and isolated diffraction', () => {
  // ITU-R P.526-16 Eq. 30 evaluated via 32-digit mpmath Fresnel C and S.
  it.each([
    [-5, -0.2728735918503179], [-1.2, -1.3661253201737964], [-0.78, -0.011137945076424769],
    [0, 6.020599913279624], [2, 19.09096237866164], [8, 31.015633831340658], [40, 44.994498096518626],
  ])('matches ideal coherent edge loss at nu = %d', (nu, db) => {
    expect(knifeEdgeLossDb(nu)).toBeCloseTo(db, 10);
  });

  // Independent Cartesian ray shooting, local normal projection and finite chord lengths.
  it('distinguishes a clear centerline from fractional clearance at two frequencies', () => {
    const low = radioKnifeEdge(options, upward, edge, frequency);
    const high = radioKnifeEdge(options, upward, edge, 8.4e9);

    expect(low.radiusKm * 1000).toBeCloseTo(61.4537974, 5);
    expect(low.clearanceFraction).toBeCloseTo(0.27139506, 6);
    expect(low.idealLossDb).toBeCloseTo(2.766008, 5);
    expect(high.clearanceFraction).toBeCloseTo(0.6266765, 6);
    expect(high.idealLossDb).toBeCloseTo(-0.5545425, 5);
  });

  it('uses the selected turning branch', () => {
    const config = { ...options, stationHeightKm: 3, elevation: (-Math.PI / 180) as Radians };
    const sample = radioKnifeEdge(config, traceRadioRay(config), { distanceKm: 20, heightKm: 2.856795884503299 }, frequency);

    expect(sample.clearanceFraction).toBeCloseTo(0.20592938, 6);
    expect(sample.idealLossDb).toBeCloseTo(3.5246625, 5);
  });

  it('finds the lowest sampled fraction without combining losses', () => {
    const sample = radioFresnelClearance(options, upward, terrain, frequency);

    expect(sample.distanceKm).toBe(100);
    expect(sample.clearanceFraction).toBeCloseTo(-0.56832179, 6);
    expect(sample).not.toHaveProperty('idealLossDb');
    expect(radioKnifeEdge(options, upward, far, frequency).idealLossDb).toBeCloseTo(12.5257213, 5);
  });

  it('rejects missing interior samples, large gaps, invalid dimensions and occulted rays', () => {
    expect(() => radioFresnelClearance(options, upward, [terrain[0], terrain[3]], frequency)).toThrow();
    expect(() => radioFresnelClearance(options, upward, terrain, frequency, 1)).toThrow();
    expect(() => radioFresnelClearance(options, upward, terrain.slice(0, 2), frequency)).toThrow();
    expect(() => radioKnifeEdge(options, upward, terrain[0], frequency)).toThrow();
    expect(() => fresnelRadiusKm(-1, 1, 1)).toThrow();
    expect(() => fresnelRadiusKm(1, 1, Infinity)).toThrow();
    expect(() => knifeEdgeLossDb(NaN)).toThrow();
    const blocked = { ...options, elevation: -1 as Radians };

    expect(() => radioKnifeEdge(blocked, traceRadioRay(blocked), edge, frequency)).toThrow();
  });
});
