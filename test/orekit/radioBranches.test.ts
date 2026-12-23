import { describe, expect, it } from 'vitest';
import { solveRadioBranches } from '../../src/observation/radioBranches';
import { detectRadioDucts } from '../../src/observation/RadioDuct';
import { multipathOptions, narrowOptions } from './radioFixtures';
import { radialLeg } from '../../src/observation/radioRaySolver';

const elevation = -0.02328192470833634;
const column = (n: number) => ({
  heightsKm: [0, 0.4, 0.5, 5],
  indices: [340, 324, n, n - 112.5].map((v) => 1 + v * 1e-6),
});

describe('Measured-profile radio branches', () => {
  // Independent 96-point invariant quadrature and Cartesian RK4 shooting.
  // Same 423 km ground arc from h=0.8 km to H=5 km for both atmospheres.
  it.each([
    [294, 0.17169362368206234, -0.010198920312348538, 0.03902122092887385, -0.011621583609147692],
    [309, 0.4912624057490267, -0.008905510588287377, 0.38302221410891674, -0.009195769746849264],
  ])('finds both paths with %d N-units at 500 m', (n, t1, a1, t2, a2) => {
    const profile = column(n);
    const result = solveRadioBranches(0.8, 5, elevation, profile);

    expect(detectRadioDucts(profile, 5)).toHaveLength(n === 294 ? 1 : 0);
    expect(result.complete).toBe(true);
    expect(result.minimumElevation).toBeLessThan(elevation);
    expect(result.paths).toHaveLength(2);
    expect(result.paths[0].tangentHeightKm).toBeCloseTo(t1, 8);
    expect(result.paths[0].apparentElevation).toBeCloseTo(a1, 10);
    expect(result.paths[1].tangentHeightKm).toBeCloseTo(t2, 8);
    expect(result.paths[1].apparentElevation).toBeCloseTo(a2, 10);
  });

  // Independent 45-digit integration with square-root endpoint substitution
  // and Cartesian RK4 shooting. Both roots precede the first coarse sample.
  it('resolves two hidden low tangents next to the surface', () => {
    const solve = (distanceKm: number) => {
      const { stationHeightKm, targetHeightKm, elevation: angle, profile } = narrowOptions(distanceKm);

      return solveRadioBranches(stationHeightKm, targetHeightKm, angle, profile);
    };
    const result = solve(439.14478);

    expect(result.complete).toBe(true);
    expect(result.paths).toHaveLength(2);
    expect(result.paths[0].tangentHeightKm).toBeCloseTo(0.001595939, 8);
    expect(result.paths[1].tangentHeightKm).toBeCloseTo(0.000267983, 8);
    expect(solve(439.14462).paths).toHaveLength(0);
    expect(solve(439.14495).paths).toHaveLength(1);
  });

  it.each([[-0.5, 0], [-0.05, 0], [0, 1], [0.05, 2], [0.5, 2]])('separates branch count from residual tolerance at %d mm from the fold', (offsetMm, count) => {
    const options = multipathOptions(false, 421.20927851323 + offsetMm * 1e-6);
    const result = solveRadioBranches(0.8, 5, options.elevation, options.profile);

    expect(result.paths).toHaveLength(count);
    expect(result.complete).toBe(offsetMm !== 0);
    if (offsetMm === 0.05) {
      expect(result.paths[0].tangentHeightKm).toBeCloseTo(0.115133625, 7);
      expect(result.paths[1].tangentHeightKm).toBeCloseTo(0.115111702, 7);
    }
  });

  it('detects the stationary path at a fold without a sign change', () => {
    const profile = column(294);
    // Minimum swept arc at t=0.11512267 km from the independent forward solver.
    const limit = -0.0230991613577846;

    expect(solveRadioBranches(0.8, 5, limit, profile).paths).toHaveLength(1);
    expect(solveRadioBranches(0.8, 5, limit - 1e-5, profile).paths).toHaveLength(2);
    expect(solveRadioBranches(0.8, 5, limit + 1e-5, profile).paths).toHaveLength(0);
  });

  it('resolves a direct ray above a surface duct and keeps zenith exact', () => {
    const profile = { heightsKm: [0, 0.1], indices: [1.000315, 1.000285] };
    const result = solveRadioBranches(0, 500, 0, profile);

    expect(result.paths).toHaveLength(1);
    const { apparentElevation, tangentHeightKm } = result.paths[0];

    expect(tangentHeightKm).toBeNull();
    expect(apparentElevation).toBeGreaterThan(0.3063 * Math.PI / 180);
    expect(radialLeg(0, profile).arc(500, apparentElevation)).toBeCloseTo(Math.acos(6370 / 6870), 10);
    expect(solveRadioBranches(0, 500, Math.PI / 2, profile).paths).toEqual([{ apparentElevation: Math.PI / 2, tangentHeightKm: null }]);
  });
});
