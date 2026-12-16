/**
 * @author Theodore Kruczek
 * @license AGPL-3.0-or-later
 * @copyright (c) 2025-2026 Kruczek Labs LLC
 */

import { CelestialBodyType, Jupiter, Mars, PlanetBody, SpaceObjectType, Venus } from '../../main';

const KM_PER_AU = 149_597_870.7;

describe('PlanetBody mutation-driven tests', () => {
  const date = new Date('2024-06-21T12:00:00Z');

  it('rejects an unknown planet name with a message naming it', () => {
    expect(() => PlanetBody.create('Vulcan')).toThrow('Unknown planet: Vulcan');
  });

  it('Earth carries its catalog constants', () => {
    const earth = PlanetBody.Earth();

    expect(earth.name).toBe('Earth');
    expect(earth.id).toBe(3);
    expect(earth.mu).toBe(398600.4418);
    expect(earth.radius).toBe(6371);
    expect(earth.bodyType).toBe(CelestialBodyType.TERRESTRIAL_PLANET);
    expect(earth.type).toBe(SpaceObjectType.TERRESTRIAL_PLANET);
  });

  it('Mars heliocentric distance in AU matches the heliocentric vector and the orbit bounds', () => {
    const au = Mars.getHeliocentricDistanceAU(date);
    const r = Mars.heliocentric(date);
    const km = Math.hypot(r.x, r.y, r.z);

    // Mars perihelion 1.3814 AU, aphelion 1.6660 AU
    expect(au).toBeGreaterThan(1.38);
    expect(au).toBeLessThan(1.67);
    expect(km / KM_PER_AU).toBeCloseTo(au, 4);
  });

  it('Mars geocentric distance in AU matches the ECI vector', () => {
    const au = Mars.getGeocentricDistanceAU(date);
    const r = Mars.eci(date);
    const km = Math.hypot(r.x, r.y, r.z);

    expect(au).toBeGreaterThan(0.37);
    expect(au).toBeLessThan(2.7);
    expect(km / KM_PER_AU).toBeCloseTo(au, 3);
  });

  it('illuminated fraction is (1 + cos(phase angle)) / 2 of the reported phase angle', () => {
    for (const planet of [Mars, Venus, Jupiter]) {
      const phase = planet.getPhaseAngle(date);
      const fraction = planet.getIlluminatedFraction(date);

      expect(fraction).toBeCloseTo((1 + Math.cos((phase * Math.PI) / 180)) / 2, 12);
      expect(fraction).toBeGreaterThan(0);
      expect(fraction).toBeLessThanOrEqual(1);
    }
  });

  it('phase angles respect geometry: outer planets stay small, Venus can be large', () => {
    // Jupiter's maximum phase angle seen from Earth is about 11.5 degrees.
    expect(Jupiter.getPhaseAngle(date)).toBeGreaterThanOrEqual(0);
    expect(Jupiter.getPhaseAngle(date)).toBeLessThan(12);
    // Venus at inferior conjunction (2023-08-13) is nearly backlit, at superior conjunction (2021-03-26) nearly full.
    expect(Venus.getPhaseAngle(new Date('2023-08-13T00:00:00Z'))).toBeGreaterThan(150);
    expect(Venus.getIlluminatedFraction(new Date('2023-08-13T00:00:00Z'))).toBeLessThan(0.05);
    expect(Venus.getPhaseAngle(new Date('2021-03-26T00:00:00Z'))).toBeLessThan(10);
    expect(Venus.getIlluminatedFraction(new Date('2021-03-26T00:00:00Z'))).toBeGreaterThan(0.99);
  });

  it('visual magnitudes are within the known ranges', () => {
    // Venus -4.9 .. -3.0 (excluding conjunction extremes), Jupiter -2.9 .. -1.6
    const venus = Venus.getVisualMagnitude(new Date('2024-01-01T00:00:00Z'));
    const jupiter = Jupiter.getVisualMagnitude(date);

    expect(venus).toBeGreaterThan(-5);
    expect(venus).toBeLessThan(-3);
    expect(jupiter).toBeGreaterThan(-3);
    expect(jupiter).toBeLessThan(-1.5);
  });
});
