import { describe, expect, it } from 'vitest';
import { ITRF, J2000 } from '../../src/coordinate/frames';
import { Vector3D } from '../../src/operations/Vector3D';
import { earthShapiroDelay } from '../../src/observation/Shapiro';
import { EpochUTC } from '../../src/time/EpochUTC';
import type { Kilometers, KilometersPerSecond } from '../../src/types/types';
import { WGS84_A, WGS84_B } from '../../src/utils/constants';

const t = EpochUTC.fromDateTime(new Date('2024-04-09T12:00:00Z'));
const state = (p: number[], v = [0, 0, 0]) => new J2000(t,
  new Vector3D(p[0], p[1], p[2]) as Vector3D<Kilometers>,
  new Vector3D(v[0], v[1], v[2]) as Vector3D<KilometersPerSecond>);
const ground = (x: number, y = 0, z = 0) => new ITRF(t,
  new Vector3D(x, y, z) as Vector3D<Kilometers>, Vector3D.origin as Vector3D<KilometersPerSecond>).toJ2000();

describe('Earth Shapiro excess path', () => {
  it('matches Orekit 14 ShapiroRangeModifier for one-way and reflected paths', () => {
    // 500 km retrograde target, station at -65 degrees, 2 degrees elevation.
    const tx = state([903.5467969830002, 2547.826019698734, -5758.434887725598]);
    const bounce = state([-1348.0876035110266, 3383.9255008041817, -5834.421703051303], [-3, 5.7, 1.2]);
    const rx = state([903.543818488134, 2547.827075973567, -5758.434887725596], [-0.12, 0.35, 0.001]);
    const down = earthShapiroDelay(rx, bounce);
    const up = earthShapiroDelay(bounce, tx);
    const reverse = earthShapiroDelay(bounce, rx);

    expect(down.length * 1000).toBeCloseTo(0.0032560137101201414, 15);
    expect((up.length + down.length) * 500).toBeCloseTo(0.0032560158981764066, 15);
    expect(reverse.length).toBe(down.length);
    expect(reverse.receiverRate).toBe(down.emitterRate);
    // Time derivatives of the independent 65-digit straight-line potential integral.
    expect(down.receiverRate).toBeCloseTo(-3.552192443344184e-10, 20);
    expect(down.emitterRate).toBeCloseTo(5.992999532008536e-9, 20);
    expect(down.rate).toBeCloseTo(5.637780287674117e-9, 20);
  });

  it('retains precision over a millimeter path and matches radial derivatives', () => {
    const a = state([7000, 0, 0], [1, 0, 0]);
    const b = state([7000.000001, 0, 0], [-2, 0, 0]);
    const leg = earthShapiroDelay(a, b);
    const k = 2 * 398600.4418 / 299792.458 ** 2;

    expect(leg.length / (k * Math.log1p((b.position.x - a.position.x) / a.position.x))).toBeCloseTo(1, 12);
    expect(leg.receiverRate).toBeCloseTo(-k / 7000, 20);
    expect(leg.emitterRate).toBeCloseTo(-2 * k / 7000.000001, 20);
  });

  it('accepts surface tangent and below-sea-level outward rays on the WGS84 ellipsoid', () => {
    expect(earthShapiroDelay(ground(WGS84_A), ground(WGS84_A, 1000)).length).toBeGreaterThan(0);
    expect(earthShapiroDelay(ground(0, 0, WGS84_B), ground(0, 0, 7000)).length).toBeGreaterThan(0);
    expect(earthShapiroDelay(ground(WGS84_A - 1), ground(7000)).length).toBeGreaterThan(0);
  });

  it('rejects occulted, singular and invalid paths', () => {
    expect(() => earthShapiroDelay(ground(7000), ground(-7000))).toThrow(/clear of Earth/u);
    expect(() => earthShapiroDelay(ground(7000), ground(-7000, 2000))).toThrow(/clear of Earth/u);
    expect(() => earthShapiroDelay(ground(WGS84_A - 2), ground(7000))).toThrow(/clear of Earth/u);
    expect(() => earthShapiroDelay(ground(7000), ground(7000))).toThrow(/separated/u);
    expect(() => earthShapiroDelay(ground(7000), state([NaN, 0, 0]))).toThrow(/finite/u);
    expect(() => earthShapiroDelay(ground(7000), state([8000, 0, 0], [0, NaN, 0]))).toThrow(/finite/u);
  });
});
