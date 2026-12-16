/**
 * @author Theodore Kruczek
 * @license AGPL-3.0-or-later
 * @copyright (c) 2025-2026 Kruczek Labs LLC
 */

import { vi } from 'vitest';
import { CelestialBodyType, EphemerisBody, Kilometers, SpaceObjectType } from '../../main';
import { LagrangeInterpolator } from '../../interpolator/LagrangeInterpolator';

type Samples = Parameters<typeof EphemerisBody.fromData>[3];

const T0 = Date.UTC(2024, 0, 1, 0, 0, 0);
const HOUR = 3_600_000;

// Cubic polynomials in tau (hours since T0), one per axis.
const poly = {
  x: (tau: number) => 7000 + 120 * tau - 3.5 * tau ** 2 + 0.25 * tau ** 3,
  y: (tau: number) => -2000 + 45 * tau + 1.5 * tau ** 2 - 0.1 * tau ** 3,
  z: (tau: number) => 500 - 80 * tau + 0.75 * tau ** 2 + 0.05 * tau ** 3,
};

const sampleAt = (hours: number) => ({
  date: new Date(T0 + hours * HOUR),
  position: { x: poly.x(hours), y: poly.y(hours), z: poly.z(hours) },
});

/** Samples without velocity at irregular spacing (hours). */
const irregular = (hours: number[]): Samples => hours.map(sampleAt);

describe('EphemerisBody mutation-driven tests', () => {
  it('maps DWARF_PLANET to the dwarf planet object type and others to UNKNOWN', () => {
    const data = irregular([0, 1, 2]);
    const dwarf = EphemerisBody.fromData(1, 'a', CelestialBodyType.DWARF_PLANET, data);
    const asteroid = EphemerisBody.fromData(2, 'b', CelestialBodyType.ASTEROID, data);

    expect(dwarf.type).toBe(SpaceObjectType.DWARF_PLANET);
    expect(asteroid.type).toBe(SpaceObjectType.UNKNOWN);
  });

  it('treats both ends of the window as valid and rejects one millisecond outside', () => {
    const body = EphemerisBody.fromData(1, 'a', CelestialBodyType.ASTEROID, irregular([0, 1, 2]));
    const start = new Date(T0);
    const end = new Date(T0 + 2 * HOUR);

    expect(body.isValidAt(start)).toBe(true);
    expect(body.isValidAt(end)).toBe(true);
    expect(body.isValidAt(new Date(T0 - 1))).toBe(false);
    expect(body.isValidAt(new Date(T0 + 2 * HOUR + 1))).toBe(false);
  });

  it('reports the offending time and the window in the validity error', () => {
    const body = EphemerisBody.fromData(1, 'a', CelestialBodyType.ASTEROID, irregular([0, 1, 2]));
    const late = new Date(T0 + 3 * HOUR);
    const expected = 'Time 2024-01-01T03:00:00.000Z outside ephemeris validity [2024-01-01T00:00:00.000Z, 2024-01-01T02:00:00.000Z]';

    expect(() => body.eci(late)).toThrow(expected);
    expect(() => body.velocity(late)).toThrow(expected);
    const helio = EphemerisBody.fromData(1, 'a', CelestialBodyType.ASTEROID, irregular([0, 1, 2]), { isHeliocentric: true });

    expect(() => helio.heliocentric(late)).toThrow(expected);
    expect(() => helio.heliocentric(new Date(T0 - 1))).toThrow('outside ephemeris validity');
  });

  it('returns the exact sample position at both ends of the window', () => {
    const body = EphemerisBody.fromData(1, 'a', CelestialBodyType.ASTEROID, irregular([0, 1, 2, 3, 4, 5, 6, 7, 8]));
    const first = body.eci(new Date(T0));
    const last = body.eci(new Date(T0 + 8 * HOUR));

    expect(first.x).toBeCloseTo(poly.x(0), 6);
    expect(last.x).toBeCloseTo(poly.x(8), 6);
    expect(last.z).toBeCloseTo(poly.z(8), 6);
  });

  it('uses the lagrange order given in the options (not the default of 8)', () => {
    // Quartic positions: an order-2 (3 point) Lagrange polynomial cannot reproduce it, order 8 can.
    const quartic = (tau: number) => 1000 + tau ** 4;
    const data: Samples = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((h) => ({
      date: new Date(T0 + h * HOUR),
      position: { x: quartic(h), y: 0, z: 0 },
    }));
    const low = EphemerisBody.fromData(1, 'a', CelestialBodyType.ASTEROID, data, { interpolationOrder: 2 });
    const dflt = EphemerisBody.fromData(1, 'a', CelestialBodyType.ASTEROID, data);
    const at = new Date(T0 + 4.5 * HOUR);

    expect(dflt.eci(at).x).toBeCloseTo(quartic(4.5), 6);
    expect(Math.abs(low.eci(at).x - quartic(4.5))).toBeGreaterThan(0.5);
  });

  it('uses the spline interpolator when requested and lagrange otherwise', () => {
    const spy = vi.spyOn(LagrangeInterpolator, 'fromEphemeris');

    try {
      const data = irregular([0, 1, 2, 3, 4]);

      EphemerisBody.fromData(1, 'a', CelestialBodyType.ASTEROID, data, { interpolationType: 'spline' });
      expect(spy).not.toHaveBeenCalled();
      EphemerisBody.fromData(1, 'a', CelestialBodyType.ASTEROID, data, { interpolationType: 'lagrange' });
      expect(spy).toHaveBeenCalledTimes(1);
      EphemerisBody.fromData(1, 'a', CelestialBodyType.ASTEROID, data);
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });

  it('fromData works without an options argument and forwards each option', () => {
    const data = irregular([0, 1, 2]);
    const plain = EphemerisBody.fromData(1, 'a', CelestialBodyType.ASTEROID, data);

    expect(() => plain.eci(new Date(T0 + 0.5 * HOUR))).not.toThrow();
    const helio = EphemerisBody.fromData(1, 'a', CelestialBodyType.ASTEROID, data, {
      isHeliocentric: true,
      mu: 123.5,
      radius: 77 as Kilometers,
    });

    expect(() => helio.heliocentric(new Date(T0 + 0.5 * HOUR))).not.toThrow();
    expect(() => helio.eci(new Date(T0 + 0.5 * HOUR))).toThrow('Heliocentric to geocentric');
    expect(helio.mu).toBe(123.5);
    expect(helio.radius).toBe(77);
    expect(helio.bodyType).toBe(CelestialBodyType.ASTEROID);
  });

  it('throws a clear error when the interpolator returns no state', () => {
    const spy = vi.spyOn(LagrangeInterpolator.prototype, 'interpolate').mockReturnValue(null);

    try {
      const geo = EphemerisBody.fromData(1, 'a', CelestialBodyType.ASTEROID, irregular([0, 1, 2]));
      const helio = EphemerisBody.fromData(1, 'a', CelestialBodyType.ASTEROID, irregular([0, 1, 2]), { isHeliocentric: true });
      const when = new Date(T0 + HOUR);

      expect(() => geo.eci(when)).toThrow('Failed to interpolate position at 2024-01-01T01:00:00.000Z');
      expect(() => helio.heliocentric(when)).toThrow('Failed to interpolate position at 2024-01-01T01:00:00.000Z');
    } finally {
      spy.mockRestore();
    }
  });

  it('velocity returns null when no velocities were supplied and when interpolation fails', () => {
    const withVel = EphemerisBody.fromData(1, 'a', CelestialBodyType.ASTEROID, [0, 1, 2].map((h) => ({
      ...sampleAt(h),
      velocity: { x: 1, y: 2, z: 3 },
    })));

    expect(withVel.velocity(new Date(T0 + HOUR))).not.toBeNull();
    const spy = vi.spyOn(LagrangeInterpolator.prototype, 'interpolate').mockReturnValue(null);

    try {
      expect(withVel.velocity(new Date(T0 + HOUR))).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  describe('spline tangents estimated from positions when velocity is missing', () => {
    // Cubic Hermite with exact tangents reproduces a cubic polynomial exactly, and the degree-4
    // derivative estimate is exact for cubics, so the spline must match the polynomial everywhere.
    const check = (hours: number[], queries: number[]) => {
      const body = EphemerisBody.fromData(1, 'a', CelestialBodyType.ASTEROID, irregular(hours), {
        interpolationType: 'spline',
      });

      for (const q of queries) {
        const p = body.eci(new Date(T0 + q * HOUR));

        expect(p.x).toBeCloseTo(poly.x(q), 5);
        expect(p.y).toBeCloseTo(poly.y(q), 5);
        expect(p.z).toBeCloseTo(poly.z(q), 5);
      }
    };

    it('seven irregularly spaced samples', () => {
      check([0, 1, 2.5, 3, 4.5, 6, 7], [0.25, 0.5, 1.7, 2.75, 3.4, 4, 5.2, 6.5, 6.9]);
    });

    it('exactly five samples (window equals the whole set)', () => {
      check([0, 1.5, 2, 3.5, 5], [0.3, 1.2, 1.9, 2.8, 4.4]);
    });

    it('three samples (width limited by sample count)', () => {
      const lin = (h: number) => ({
        date: new Date(T0 + h * HOUR),
        position: { x: 100 + 20 * h, y: -50 + 3 * h, z: 9 - 4 * h },
      });
      const body = EphemerisBody.fromData(1, 'a', CelestialBodyType.ASTEROID, [0, 1, 3].map(lin), {
        interpolationType: 'spline',
      });
      const p = body.eci(new Date(T0 + 0.25 * HOUR));

      expect(p.x).toBeCloseTo(105, 6);
      expect(p.y).toBeCloseTo(-49.25, 6);
      expect(p.z).toBeCloseTo(8, 6);
    });

    it('two samples of uniform motion are interpolated linearly', () => {
      const lin = (h: number) => ({
        date: new Date(T0 + h * HOUR),
        position: { x: 100 + 20 * h, y: -50 + 3 * h, z: 9 - 4 * h },
      });
      const body = EphemerisBody.fromData(1, 'a', CelestialBodyType.ASTEROID, [0, 2].map(lin), {
        interpolationType: 'spline',
      });
      const p = body.eci(new Date(T0 + 0.5 * HOUR));

      expect(p.x).toBeCloseTo(110, 6);
      expect(p.y).toBeCloseTo(-48.5, 6);
      expect(p.z).toBeCloseTo(7, 6);
    });
  });
});
