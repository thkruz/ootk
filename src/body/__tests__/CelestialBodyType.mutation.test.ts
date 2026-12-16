/**
 * @author Theodore Kruczek
 * @license AGPL-3.0-or-later
 * @copyright (c) 2025-2026 Kruczek Labs LLC
 */

import { bodyTypeLookup, CelestialBodyType } from '../CelestialBodyType';

describe('CelestialBodyType', () => {
  it('enum values are the documented strings', () => {
    expect(CelestialBodyType.STAR).toBe('star');
    expect(CelestialBodyType.TERRESTRIAL_PLANET).toBe('terrestrial_planet');
    expect(CelestialBodyType.GAS_GIANT).toBe('gas_giant');
    expect(CelestialBodyType.ICE_GIANT).toBe('ice_giant');
    expect(CelestialBodyType.DWARF_PLANET).toBe('dwarf_planet');
    expect(CelestialBodyType.MOON).toBe('moon');
    expect(CelestialBodyType.ASTEROID).toBe('asteroid');
    expect(CelestialBodyType.COMET).toBe('comet');
  });

  it('bodyTypeLookup classifies the standard bodies per the IAU scheme', () => {
    expect(bodyTypeLookup).toEqual({
      Sun: CelestialBodyType.STAR,
      Moon: CelestialBodyType.MOON,
      Mercury: CelestialBodyType.TERRESTRIAL_PLANET,
      Venus: CelestialBodyType.TERRESTRIAL_PLANET,
      Earth: CelestialBodyType.TERRESTRIAL_PLANET,
      Mars: CelestialBodyType.TERRESTRIAL_PLANET,
      Jupiter: CelestialBodyType.GAS_GIANT,
      Saturn: CelestialBodyType.GAS_GIANT,
      Uranus: CelestialBodyType.ICE_GIANT,
      Neptune: CelestialBodyType.ICE_GIANT,
      Pluto: CelestialBodyType.DWARF_PLANET,
    });
  });
});
