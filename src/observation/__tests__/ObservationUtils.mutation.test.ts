import { describe, expect, it } from 'vitest';
import {
  normalizeAngle, observationDerivative, observationNoiseFromSigmas, radecToPosition, radecToVelocity, wrapTwoPi,
} from '../ObservationUtils';
import { Kilometers, KilometersPerSecond, Radians, RadiansPerSecond } from '../../types/types';

const rad = (d: number) => ((d * Math.PI) / 180) as Radians;

describe('radecToPosition', () => {
  it('cardinal directions', () => {
    const x = radecToPosition(0 as Radians, 0 as Radians, 10 as Kilometers);

    expect([x.x, x.y, x.z]).toEqual([10, 0, 0]);
    const y = radecToPosition(rad(90), 0 as Radians, 10 as Kilometers);

    expect(y.x).toBeCloseTo(0, 12);
    expect(y.y).toBeCloseTo(10, 12);
    expect(y.z).toBeCloseTo(0, 12);
    const z = radecToPosition(0 as Radians, rad(90), 10 as Kilometers);

    expect(z.x).toBeCloseTo(0, 12);
    expect(z.z).toBeCloseTo(10, 12);
  });

  it('general direction: independent spherical formula', () => {
    const p = radecToPosition(rad(30), rad(60), 4 as Kilometers);

    expect(p.x).toBeCloseTo(4 * 0.5 * (Math.sqrt(3) / 2), 12);
    expect(p.y).toBeCloseTo(4 * 0.5 * 0.5, 12);
    expect(p.z).toBeCloseTo(4 * (Math.sqrt(3) / 2), 12);
    expect(p.magnitude()).toBeCloseTo(4, 12);
  });
});

describe('radecToVelocity', () => {
  it('pure range rate points along the line of sight', () => {
    const v = radecToVelocity(rad(30), rad(60), 4 as Kilometers, 0 as RadiansPerSecond, 0 as RadiansPerSecond, 2 as KilometersPerSecond);
    const u = radecToPosition(rad(30), rad(60), 1 as Kilometers);

    expect(v.x).toBeCloseTo(2 * u.x, 12);
    expect(v.y).toBeCloseTo(2 * u.y, 12);
    expect(v.z).toBeCloseTo(2 * u.z, 12);
  });

  it('right-ascension rate at the equator moves along +y; declination rate along +z', () => {
    const ra = radecToVelocity(0 as Radians, 0 as Radians, 10 as Kilometers, 0.1 as RadiansPerSecond, 0 as RadiansPerSecond, 0 as KilometersPerSecond);

    expect(ra.x).toBeCloseTo(0, 12);
    expect(ra.y).toBeCloseTo(1, 12);
    expect(ra.z).toBeCloseTo(0, 12);
    const dec = radecToVelocity(0 as Radians, 0 as Radians, 10 as Kilometers, 0 as RadiansPerSecond, 0.1 as RadiansPerSecond, 0 as KilometersPerSecond);

    expect(dec.x).toBeCloseTo(0, 12);
    expect(dec.y).toBeCloseTo(0, 12);
    expect(dec.z).toBeCloseTo(1, 12);
  });

  it('matches the numerical derivative of radecToPosition for general rates', () => {
    const dec = rad(-25);
    const decD = -0.02;
    const r = 7;
    const ra = rad(40);
    const raD = 0.01;
    const rD = 0.5;
    const v = radecToVelocity(ra, dec, r as Kilometers, raD as RadiansPerSecond, decD as RadiansPerSecond, rD as KilometersPerSecond);
    const h = 1e-6;
    const p1 = radecToPosition((ra + raD * h) as Radians, (dec + decD * h) as Radians, (r + rD * h) as Kilometers);
    const p0 = radecToPosition((ra - raD * h) as Radians, (dec - decD * h) as Radians, (r - rD * h) as Kilometers);

    expect(v.x).toBeCloseTo((p1.x - p0.x) / (2 * h), 6);
    expect(v.y).toBeCloseTo((p1.y - p0.y) / (2 * h), 6);
    expect(v.z).toBeCloseTo((p1.z - p0.z) / (2 * h), 6);
  });
});

describe('wrapTwoPi', () => {
  it('leaves in-range values untouched and wraps others', () => {
    expect(wrapTwoPi(0)).toBe(0);
    expect(wrapTwoPi(1.5)).toBe(1.5);
    expect(wrapTwoPi(-Math.PI / 2)).toBeCloseTo((3 * Math.PI) / 2, 12);
    expect(wrapTwoPi(2 * Math.PI + 0.25)).toBeCloseTo(0.25, 12);
    expect(wrapTwoPi(-4 * Math.PI - 0.25)).toBeCloseTo(2 * Math.PI - 0.25, 12);
    expect(wrapTwoPi(2 * Math.PI)).toBe(0);
    expect(Math.abs(wrapTwoPi(-2 * Math.PI))).toBe(0);
  });

  it('never returns 2pi, even when -tiny + 2pi rounds up', () => {
    const r = wrapTwoPi(-1e-20);

    expect(r).toBeLessThan(2 * Math.PI);
    expect(r).toBeGreaterThanOrEqual(0);
    for (const a of [-1e-17, -5e-17, -1e-300]) {
      expect(wrapTwoPi(a)).toBeLessThan(2 * Math.PI);
    }
  });
});

describe('normalizeAngle and derivative', () => {
  it('returns the signed shortest difference in (-pi, pi]', () => {
    expect(normalizeAngle(0.1, 0)).toBeCloseTo(0.1, 12);
    expect(normalizeAngle(0, 0.1)).toBeCloseTo(-0.1, 12);
    expect(normalizeAngle(0.1, 2 * Math.PI - 0.1)).toBeCloseTo(0.2, 12);
    expect(normalizeAngle(2 * Math.PI - 0.1, 0.1)).toBeCloseTo(-0.2, 12);
    expect(normalizeAngle(Math.PI, 0)).toBeCloseTo(Math.PI, 12);
    expect(normalizeAngle(5, 5)).toBe(0);
  });

  it('observationDerivative is plain difference over step unless angular', () => {
    expect(observationDerivative(5, 3, 0.5)).toBe(4);
    expect(observationDerivative(0.1, 2 * Math.PI - 0.1, 0.5)).toBeCloseTo((0.1 - (2 * Math.PI - 0.1)) / 0.5, 12);
    expect(observationDerivative(0.1, 2 * Math.PI - 0.1, 0.5, true)).toBeCloseTo(0.4, 12);
    expect(observationDerivative(0.1, 2 * Math.PI - 0.1, 0.5, false)).toBeCloseTo((0.1 - (2 * Math.PI - 0.1)) / 0.5, 12);
    expect(observationDerivative(2, 1, 4, true)).toBeCloseTo(0.25, 12);
  });
});

describe('observationNoiseFromSigmas', () => {
  it('builds diag(1/sigma^2) with zero off-diagonals', () => {
    const m = observationNoiseFromSigmas([0.5, 2, 4]);

    expect(m.elements).toEqual([
      [4, 0, 0],
      [0, 0.25, 0],
      [0, 0, 1 / 16],
    ]);
    expect(observationNoiseFromSigmas([1]).elements).toEqual([[1]]);
  });
});
