/**
 * @author Theodore Kruczek
 * @license AGPL-3.0-or-later
 * @copyright (c) 2025-2026 Kruczek Labs LLC
 */

import {
  CelestialBodyType, EphemerisBody, Jupiter, Mars, Mercury, Moon, Neptune, Pluto, Saturn, SolarSystem, Sun, Uranus, Venus,
} from '../../main';

const singletons = [
  ['sun', Sun], ['moon', Moon], ['mercury', Mercury], ['venus', Venus], ['mars', Mars],
  ['jupiter', Jupiter], ['saturn', Saturn], ['uranus', Uranus], ['neptune', Neptune], ['pluto', Pluto],
] as const;

const makeCustom = (id: number, name: string) => EphemerisBody.fromData(id, name, CelestialBodyType.ASTEROID, [
  { date: new Date('2024-01-01T00:00:00Z'), position: { x: 1, y: 2, z: 3 } },
  { date: new Date('2024-01-02T00:00:00Z'), position: { x: 2, y: 3, z: 4 } },
]);

describe('SolarSystem mutation-driven tests', () => {
  beforeEach(() => {
    SolarSystem.reset();
  });
  afterAll(() => {
    SolarSystem.reset();
  });

  it('initialize registers all ten standard bodies by id and by name', () => {
    SolarSystem.initialize();
    for (const [name, body] of singletons) {
      expect(SolarSystem.unregister(name)).toBe(true);
      expect(SolarSystem.unregister(name)).toBe(false);
      expect(body.name.toLowerCase()).toBe(name);
    }
  });

  it('initialize registers each body under its numeric id', () => {
    SolarSystem.initialize();
    for (const [, body] of singletons) {
      expect(SolarSystem.unregister(body.id)).toBe(true);
    }
  });

  it('initialize is idempotent: a second explicit call does not re-register removed bodies', () => {
    SolarSystem.initialize();
    expect(SolarSystem.unregister('mars')).toBe(true);
    SolarSystem.initialize();
    expect(SolarSystem.get('mars')).toBeUndefined();
    expect(SolarSystem.count).toBe(9);
  });

  it('is marked initialized after initialize(): lookups do not re-add removed bodies', () => {
    SolarSystem.initialize();
    SolarSystem.unregister('sun');
    expect(SolarSystem.has('sun')).toBe(false);
    expect(SolarSystem.getAll()).toHaveLength(9);
  });

  it('reset clears custom bodies and returns to the standard ten', () => {
    SolarSystem.register(makeCustom(9101, 'Zeta'));
    expect(SolarSystem.count).toBe(11);
    SolarSystem.reset();
    expect(SolarSystem.get('zeta')).toBeUndefined();
    expect(SolarSystem.count).toBe(10);
  });

  it('get finds bodies by number, numeric string and case-insensitive name', () => {
    expect(SolarSystem.get(Mars.id)).toBe(Mars);
    expect(SolarSystem.get(String(Mars.id))).toBe(Mars);
    expect(SolarSystem.get('mars')).toBe(Mars);
    expect(SolarSystem.get('MARS')).toBe(Mars);
    expect(SolarSystem.get('MaRs')).toBe(Mars);
    expect(SolarSystem.get('nope')).toBeUndefined();
    expect(SolarSystem.get(424242)).toBeUndefined();
  });

  it('has mirrors get for numbers, ids, names and unknowns', () => {
    expect(SolarSystem.has('JUPITER')).toBe(true);
    expect(SolarSystem.has(Jupiter.id)).toBe(true);
    expect(SolarSystem.has(String(Jupiter.id))).toBe(true);
    expect(SolarSystem.has('nope')).toBe(false);
    expect(SolarSystem.has(424242)).toBe(false);
    expect(SolarSystem.has('')).toBe(false);
  });

  it('unregister handles numbers, upper case names, string ids and unknown keys', () => {
    expect(SolarSystem.unregister('NOPE')).toBe(false);
    expect(SolarSystem.unregister(424242)).toBe(false);
    SolarSystem.initialize();
    expect(SolarSystem.unregister('SATURN')).toBe(true);
    expect(SolarSystem.has('saturn')).toBe(false);
    expect(SolarSystem.has(Saturn.id)).toBe(false);
    expect(SolarSystem.unregister(String(Uranus.id))).toBe(true);
    expect(SolarSystem.has('uranus')).toBe(false);
    expect(SolarSystem.unregister(Neptune.id)).toBe(true);
    expect(SolarSystem.has('neptune')).toBe(false);
    expect(SolarSystem.count).toBe(7);
  });

  it('registers a custom body under id and lower-cased name and replaces duplicates', () => {
    SolarSystem.register(makeCustom(9102, 'Quaoar'));
    expect(SolarSystem.get('QUAOAR')?.id).toBe(9102);
    expect(SolarSystem.get(9102)?.name).toBe('Quaoar');
    SolarSystem.register(makeCustom(9102, 'Quaoar'));
    expect(SolarSystem.count).toBe(11);
  });

  it('getAll lists each body once and getByType filters by body type', () => {
    const all = SolarSystem.getAll();

    expect(all).toHaveLength(10);
    expect(new Set(all).size).toBe(10);
    const terrestrial = SolarSystem.getByType(CelestialBodyType.TERRESTRIAL_PLANET);

    expect(terrestrial).toContain(Mars);
    expect(terrestrial).not.toContain(Jupiter);
    expect(terrestrial.every((b) => b.bodyType === CelestialBodyType.TERRESTRIAL_PLANET)).toBe(true);
    expect(SolarSystem.getByType(CelestialBodyType.ASTEROID)).toEqual([]);
  });

  it('direct accessors return the singletons and initialize on first use', () => {
    const getters: Array<[string, () => unknown, unknown]> = [
      ['sun', () => SolarSystem.sun, Sun], ['moon', () => SolarSystem.moon, Moon],
      ['mercury', () => SolarSystem.mercury, Mercury], ['venus', () => SolarSystem.venus, Venus],
      ['mars', () => SolarSystem.mars, Mars], ['jupiter', () => SolarSystem.jupiter, Jupiter],
      ['saturn', () => SolarSystem.saturn, Saturn], ['uranus', () => SolarSystem.uranus, Uranus],
      ['neptune', () => SolarSystem.neptune, Neptune], ['pluto', () => SolarSystem.pluto, Pluto],
    ];

    for (const [name, getter, body] of getters) {
      SolarSystem.reset();
      expect(getter()).toBe(body);
      // The accessor itself triggered registration (unregister does not initialize).
      expect(SolarSystem.unregister(name)).toBe(true);
    }
  });

  it('count, getAll, getByType, get and has each initialize on first use', () => {
    SolarSystem.reset();
    expect(SolarSystem.unregister('sun')).toBe(false);
    expect(SolarSystem.has('sun')).toBe(true);
    SolarSystem.reset();
    expect(SolarSystem.getByType(CelestialBodyType.STAR)).toHaveLength(1);
    expect(SolarSystem.unregister('sun')).toBe(true);
    SolarSystem.reset();
    expect(SolarSystem.getAll()).toHaveLength(10);
    SolarSystem.reset();
    expect(SolarSystem.get('sun')).toBe(Sun);
    SolarSystem.reset();
    expect(SolarSystem.count).toBe(10);
  });
});
