import { describe, expect, it } from 'vitest';
import { createMeasuredRadioProfile } from '../../src/observation/MeasuredRadioProfile';
import { checkRadioTerrain } from '../../src/observation/RadioTerrain';
import type { Radians } from '../../src/types/types';

const turning = {
  stationHeightKm: 3, targetHeightKm: 500, elevation: (-Math.PI / 180) as Radians, profile: 'exponential' as const,
};
const upward = { ...turning, stationHeightKm: 0, elevation: 0 as Radians };
const sample = (distanceKm: number, heightKm = 0) => ({ distanceKm, heightKm });

describe('Radio terrain clearance', () => {
  // Orekit ElevationMask gave -0.5 and +0.48 degrees respectively. Crest heights
  // from straight geometry, clearances in metres from independent Cartesian RK4 shooting.
  const cases = [
    { options: turning, distance: 20, height: 2.856795884503299, metres: 12.659837119 },
    { options: turning, distance: 100, height: 2.912222190024295, metres: -53.615446462 },
    { options: upward, distance: 20, height: 0.19895861529767, metres: 16.679444277 },
    { options: upward, distance: 100, height: 1.623069917460271, metres: -76.885793146 },
  ];

  it.each(cases)('resolves a crest at $distance km and $height km altitude', ({ options, distance, height, metres }) => {
    const result = checkRadioTerrain(options, [sample(0), sample(distance - 1), sample(distance, height), sample(distance + 1), sample(4000)]);

    expect(result.visible).toBe(metres > 0);
    expect(result.ray.visible).toBe(true);
    // A sea-level antenna has zero clearance at the origin.
    expect(result.minimumClearanceKm).toBeCloseTo(Math.min(options.stationHeightKm, metres / 1000), 7);
    if (!result.visible) {
      expect(result.firstObstructionKm).toBeGreaterThan(distance - 1);
      expect(result.firstObstructionKm).toBeLessThan(distance);
      expect(result.minimumDistanceKm).toBeCloseTo(distance, 5);
    }
  });

  it('finds an obstruction between clear samples and allows exact tangency', () => {
    const plateau = (height: number) => [sample(0, height), sample(100, height), sample(4000)];
    const result = checkRadioTerrain(turning, plateau(2.8));

    expect(result.kind).toBe('terrain');
    expect(result.minimumClearanceKm).toBeCloseTo(2.76182690849 - 2.8, 8);
    expect(result.firstObstructionKm).toBeGreaterThan(0);
    expect(result.firstObstructionKm).toBeLessThan(result.minimumDistanceKm!);
    expect(checkRadioTerrain(turning, plateau(2.76182690849)).visible).toBe(true);
  });

  it('distinguishes Earth from terrain and checks a vertical path at the station', () => {
    const blocked = checkRadioTerrain({ ...turning, elevation: -1 as Radians }, [sample(0), sample(20000)]);

    expect(blocked).toMatchObject({ kind: 'earth', visible: false, minimumClearanceKm: null });
    const vertical = { ...turning, elevation: (Math.PI / 2) as Radians };

    expect(checkRadioTerrain(vertical, [sample(0, 3)])).toMatchObject({ kind: 'clear', minimumClearanceKm: 0 });
    expect(checkRadioTerrain(vertical, [sample(0, 4)])).toMatchObject({ kind: 'terrain', firstObstructionKm: 0 });
  });

  it('leaves terrain visibility unresolved when a duct prevents tracing', () => {
    const profile = createMeasuredRadioProfile([
      { heightKm: 0, pressurePa: 101300, temperatureK: 290, waterVaporPressurePa: 1500 },
      { heightKm: 0.1, pressurePa: 100000, temperatureK: 291, waterVaporPressurePa: 300 },
    ]);

    expect(checkRadioTerrain({ ...upward, profile }, [sample(0), sample(4000)])).toMatchObject({
      kind: 'duct', visible: null, minimumClearanceKm: null,
    });
  });

  it('rejects gaps in endpoint coverage and invalid sections', () => {
    for (const terrain of [
      [], [sample(1), sample(4000)], [sample(0), sample(10)], [sample(0), sample(4000), sample(4000)],
      [sample(0), sample(4000, NaN)], [sample(0), sample(Infinity)],
    ]) {
      expect(() => checkRadioTerrain(turning, terrain)).toThrow();
    }
  });
});
