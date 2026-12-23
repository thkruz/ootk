import { describe, expect, it } from 'vitest';
import { ClassicalElements, EpochUTC, Kilometers, PlaneChangeBurn, Radians, TwoBurnOrbitTransfer } from '../../src/main';

const epoch = EpochUTC.fromDateTimeString('2024-04-09T12:00:00.000Z');
const tau = 2 * Math.PI;

function orbit(nu: number, omega = 0): ClassicalElements {
  return new ClassicalElements({
    epoch,
    semimajorAxis: 26600 as Kilometers,
    eccentricity: 0.74,
    inclination: 1 as Radians,
    rightAscension: 0.7 as Radians,
    argPerigee: omega as Radians,
    trueAnomaly: nu as Radians,
  });
}

// Orekit 14 KeplerianOrbit with GM = 398600.4415 km³/s². Independent checks
// use 60-digit mean-anomaly differences and Cartesian velocity differences.
describe('Plane change node crossings', () => {
  it.each([
    { nu: Math.PI - 1e-8, omega: 0, node: 'descending' as const, seconds: 3.093077254351411e-4, dv: 0.5210617393533415 },
    { nu: tau - 1e-8, omega: 0, node: 'ascending' as const, seconds: 6.9061983440246605e-6, dv: 3.487105486441594 },
    { nu: tau - 1.2 - 1e-10, omega: 1.2, node: 'ascending' as const, seconds: 1.300092234967155e-7, dv: 2.541468088834707 },
  ])('retains the imminent $node crossing at $seconds s', ({ nu, omega, node, seconds, dv }) => {
    const elements = orbit(nu, omega);
    const times = PlaneChangeBurn.timeToNodes(elements);

    expect(Math.abs(times[node] - seconds)).toBeLessThan(1e-10);
    for (const delay of [0, 2]) {
      const burn = PlaneChangeBurn.compute(elements, 0.65, delay);
      const expected = seconds + delay * elements.period * 60;

      expect(burn.nodeType).toBe(node);
      // UTC stores a POSIX double with 238 ns spacing at this epoch.
      expect(Math.abs(burn.burnEpoch.difference(epoch) - expected)).toBeLessThan(1.2e-7);
      expect(Math.abs(burn.deltaV - dv)).toBeLessThan(1e-13);
      expect(Math.abs(burn.postBurnElements.toJ2000().position.z)).toBeLessThan(1e-9);
    }
  });

  it('schedules an exact crossing one period ahead, including equivalent angles', () => {
    for (const nu of [0, tau, -tau]) {
      const elements = orbit(nu);

      expect(PlaneChangeBurn.timeToNodes(elements).ascending).toBeCloseTo(elements.period * 60, 8);
    }
    const descending = orbit(Math.PI - 1.2, 1.2);

    expect(PlaneChangeBurn.timeToNodes(descending).descending).toBeCloseTo(descending.period * 60, 8);
  });
});

describe('Combined Hohmann burns', () => {
  it.each([
    [7000, 7000, 0, 0],
    [7000, 7000, 1e-9, 7.546053287267836e-9],
    [7000, 7000, 1e-8, 7.546053287267835e-8],
    [6613, 6613.000001, 1e-9, 8.062763720986753e-9],
    [6613, 6613.000001, 1e-8, 7.793121440071155e-8],
  ])('resolves %d to %d km at %d rad', (from, to, angle, reference) => {
    for (const [r, s] of [[from, to], [to, from]]) {
      const burn = TwoBurnOrbitTransfer.hohmannTransferWithPlaneChange(r, s, angle as Radians);

      expect(Math.abs(burn.deltaVTotal - reference)).toBeLessThan(r === s ? 1e-20 : 3e-15);
    }
  });
});
