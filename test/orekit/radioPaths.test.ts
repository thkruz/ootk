import { describe, expect, it } from 'vitest';
import { checkRadioPathTerrain, checkRadioTerrain, radioKnifeEdge, traceRadioPaths, traceRadioRay } from '../../src/observation';
import type { Radians } from '../../src/types/types';
import { multipathOptions } from './radioFixtures';

const config = multipathOptions(false);

describe('Finite multipath API', () => {
  it('returns separate optical lengths and terrain clearances for each launch', () => {
    const { paths, primary, complete } = traceRadioPaths(config);

    expect(complete).toBe(true);
    expect(paths).toHaveLength(2);
    expect(primary).toEqual(paths[0]);
    expect(traceRadioRay(config)).toEqual(primary);
    expect(paths[0].opticalLengthKm).toBeCloseTo(423.264490604064, 7);
    expect(paths[1].opticalLengthKm).toBeCloseTo(423.264472149395, 7);
    const terrain = [{ distanceKm: 0, heightKm: 0.1 }, { distanceKm: 424, heightKm: 0.1 }];

    expect(checkRadioPathTerrain(paths[0], terrain).kind).toBe('clear');
    expect(checkRadioPathTerrain(paths[1], terrain).kind).toBe('terrain');
    expect(checkRadioTerrain(config, terrain).visible).toBe(true);
    expect(() => checkRadioTerrain(config, terrain, 1)).toThrow();
    expect(() => radioKnifeEdge({ ...config, targetHeightKm: 10 }, primary, terrain[1], 1e9)).toThrow();
  });

  it('does not classify the nonducting fold as Earth occultation', () => {
    const { paths } = traceRadioPaths(multipathOptions(true));

    expect(paths).toHaveLength(2);
    expect(paths[0].opticalLengthKm).toBeCloseTo(423.269086091307, 7);
    expect(paths[1].opticalLengthKm).toBeCloseTo(423.269251896732, 7);
  });

  it('integrates vertical optical length through the exponential atmosphere', () => {
    const result = traceRadioPaths({
      stationHeightKm: 0, targetHeightKm: 500, elevation: (Math.PI / 2) as Radians, profile: 'exponential',
    });

    expect(result.paths[0].opticalLengthKm).toBeCloseTo(500 + 0.000315 / 0.1361, 10);
  });
});
