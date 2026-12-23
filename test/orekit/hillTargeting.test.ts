import { describe, expect, it } from 'vitest';
import { Earth, EpochUTC, Hill, J2000, Kilometers, KilometersPerSecond, Seconds, Vector3D, Waypoint } from '../../src/main';

const epoch = EpochUTC.fromDateTimeString('2024-04-09T12:00:00Z');
const position = (x: number, y: number, z: number) =>
  new Vector3D(x as Kilometers, y as Kilometers, z as Kilometers);
const velocity = (x: number, y: number, z: number) =>
  new Vector3D(x as KilometersPerSecond, y as KilometersPerSecond, z as KilometersPerSecond);
const chief = new J2000(epoch, position(7000, 0, 0), velocity(0, Math.sqrt(Earth.mu / 7000), 0));
const hill = Hill.fromNmc(chief, 1 as Kilometers, 0 as KilometersPerSecond, 0 as Seconds);
const waypoint = (t: number, x: number, y: number, z: number) =>
  new Waypoint(epoch.roll(t as Seconds), position(x, y, z));

describe('Hill single-impulse targeting', () => {
  it('preserves the regular 1200 s transfer checked with Orekit CartesianOrbit.shiftedBy', () => {
    const target = waypoint(1200, 0, 0, 0.1);
    const burn = hill.solveManeuver(target);

    // Independent HCW matrix exponential. Nonlinear two-body propagation misses by 0.082 m.
    expect(burn.deltaV.x).toBeCloseTo(0.000214579185322452, 15);
    expect(burn.deltaV.y).toBeCloseTo(-0.000498946268860471, 15);
    expect(burn.deltaV.z).toBeCloseTo(0.000112078929327299, 15);
    expect(hill.maneuver(burn).propagate(target.epoch).position.subtract(target.relativePosition).magnitude())
      .toBeLessThan(1e-12);
  });

  it.each([0, -0.00001, 0.00001])('rejects unresolved normal targeting at half-period plus %d s', (offset) => {
    const target = waypoint(hill.period / 2 + offset, 0, 0, 0.1);

    expect(() => hill.solveManeuver(target)).toThrow(/cross-track/u);
    const burn = hill.solveManeuver(target, true);
    const reached = hill.maneuver(burn).propagate(target.epoch).position;

    expect(burn.crosstrack).toBe(0);
    expect(Math.hypot(reached.x, reached.y)).toBeLessThan(1e-12);
  });

  it.each([-0.01, 0.01])('retains resolved transfers at half-period plus %d s', (offset) => {
    const target = waypoint(hill.period / 2 + offset, 0, 0, 0.1);
    const burn = hill.solveManeuver(target);

    expect(burn.deltaV.z).toBeCloseTo(-0.1 / offset, 3);
    expect(hill.maneuver(burn).propagate(target.epoch).position.z).toBeCloseTo(0.1, 12);
  });

  it('preserves free normal velocity at a feasible half-period', () => {
    const state = new Hill(epoch, position(0, 1, 2), velocity(0, 0, 0.001), 7000 as Kilometers);
    const burn = state.solveManeuver(waypoint(state.period / 2, 0, 0, -2));

    expect(burn.crosstrack).toBe(0);
    expect(burn.magnitude).toBeGreaterThan(0);
  });

  it('only permits along-track displacement after a whole period', () => {
    const burn = hill.solveManeuver(waypoint(hill.period, 0, 0, 0));

    expect(burn.deltaV.y).toBeCloseTo(1 / (3 * hill.period), 13);
    expect(Math.abs(burn.radial)).toBeLessThan(1e-12);
    expect(burn.crosstrack).toBe(0);
    expect(() => hill.solveManeuver(waypoint(hill.period, 1, 0, 0), true)).toThrow(/in-plane/u);
  });

  it('detects the first non-periodic root of 8(1-cos q) - 3q sin q', () => {
    const t = 8.83874284415204 / hill.meanMotion;
    const coast = hill.transition(t as Seconds).position;

    expect(() => hill.solveManeuver(waypoint(t, coast.x + 1, coast.y, 0))).toThrow(/in-plane/u);
    expect(hill.solveManeuver(waypoint(t, coast.x, coast.y, 0)).magnitude).toBeLessThan(1e-9);
  });

  it('permits only the current position at zero flight time', () => {
    expect(hill.solveManeuver(waypoint(0, 0, 1, 0)).magnitude).toBe(0);
    expect(() => hill.solveManeuver(waypoint(0, 0, 0, 0))).toThrow(RangeError);
  });
});
