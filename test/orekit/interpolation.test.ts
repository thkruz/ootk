import { describe, expect, it } from 'vitest';
import {
  EpochUTC, J2000, Kilometers, KilometersPerSecond, LagrangeInterpolator, Seconds,
  SegmentedLagrangeInterpolator, Vector3D,
} from '../../src/main';

const at = (t: number) => new EpochUTC(t as Seconds);
const state = (t: number, x: number, y: number) => new J2000(
  at(t),
  new Vector3D(x, y, 0) as Vector3D<Kilometers>,
  new Vector3D(0, 0, 0) as Vector3D<KilometersPerSecond>,
);

// Construct position samples independently by bisecting Kepler's equation from periapsis.
function track(count: number, a: number, e: number): J2000[] {
  return Array.from({ length: count }, (_, i) => {
    const t = i * 300;
    const mean = t * Math.sqrt(398600.4415 / a ** 3);
    let lo = mean - e;
    let hi = mean + e;

    for (let j = 0; j < 60; j++) {
      const mid = (lo + hi) / 2;

      if (mid - e * Math.sin(mid) < mean) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    return state(t, a * (Math.cos(lo) - e), a * Math.sqrt(1 - e ** 2) * Math.sin(lo));
  });
}

describe('Orekit 14 position-only Lagrange interpolation', () => {
  // TimeStampedPVCoordinatesHermiteInterpolator(USE_P), checked with 60-digit forward differences.
  it('uses all nine available points when ten are requested', () => {
    const interp = LagrangeInterpolator.fromEphemeris(track(9, 7000, 0));
    const { position, velocity } = interp.interpolate(at(1350))!;

    expect(Math.hypot(position.x - 806.606736067298, position.y - 6953.372224184387)).toBeLessThan(1e-7);
    expect(Math.hypot(velocity.x + 7.495788124741, velocity.y - 0.869528043223)).toBeLessThan(1e-10);
  });

  it('switches windows at shared knots and keeps the midpoint continuous', () => {
    const interp = LagrangeInterpolator.fromEphemeris(track(15, 26600, 0.74));
    const knot = interp.interpolate(at(1500))!;
    const current = interp.interpolate(at(1650))!;
    const before = interp.interpolate(at(1650 - 1e-7))!;

    expect(knot.velocity.x).toBeCloseTo(-5.738930227264134, 10);
    expect(current.position.x).toBeCloseTo(-4.90974310336516, 8);
    expect(current.position.distance(before.position)).toBeLessThan(1e-6);
    expect(current.velocity.distance(before.velocity)).toBeLessThan(1e-9);
  });

  it('caps odd windows separately on either side of a segment gap', () => {
    const knots = Array.from({ length: 8 }, (_, i) => state(60 * i, 7000 + 120 * i, 180 * i));
    const interp = SegmentedLagrangeInterpolator.fromPhasedEphemeris(knots, 3);

    for (const t of [90, 180, 330, 420]) {
      const { position, velocity } = interp.interpolate(at(t))!;

      expect(position.x).toBeCloseTo(7000 + 2 * t, 10);
      expect(velocity.y).toBeCloseTo(3, 10);
    }
    expect(interp.interpolate(at(210))).toBeNull();
  });

  it('treats an isolated sample as a constant and rejects invalid sample counts', () => {
    const samples = [state(12, 4, 7)];
    const interp = LagrangeInterpolator.fromEphemeris(samples);

    expect(interp.interpolate(at(12))!.position.x).toBe(4);
    expect(interp.interpolate(at(12))!.velocity.x).toBe(0);
    expect(interp.interpolate(at(13))).toBeNull();
    for (const count of [0, -1, 1.5, Number.NaN]) {
      expect(() => LagrangeInterpolator.fromEphemeris(samples, count)).toThrow(RangeError);
    }
    expect(() => LagrangeInterpolator.fromEphemeris([])).toThrow(RangeError);
  });
});
