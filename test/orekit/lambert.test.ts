import { describe, expect, it } from 'vitest';
import { EpochUTC, Kilometers, LambertIOD, Seconds, Vector3D } from '../../src/main';

const epoch = EpochUTC.fromDateTimeString('2024-04-09T12:00:00Z');
const solver = new LambertIOD(398600.4415);
const position = (r: number, a: number) =>
  new Vector3D(r * Math.cos(a), r * Math.sin(a), 0) as Vector3D<Kilometers>;
const start = position(7000, 0);

// Orekit 14.0 LambertSolver.solve, km and km/s. For a short sweep positive turns
// select result 0, for a long sweep they select result 1. Times include epoch rounding.
describe('Lambert multi-revolution departures', () => {
  const cases = [
    [7000, 3.05, false, 1, 8465.775707960129, -1.2679623307594843, -7.51705489713445],
    [7000, 3.05, false, -1, 8465.775707960129, -1.2801498620645482, -7.516776710201288],
    [7000, Math.PI / 2, true, -20, 94134.91336536407, 2.5619089846179146, 6.37304868417668],
    [12000, Math.PI / 2, true, 20, 152005.904358387, 3.969793664372288, 7.046944961516691],
    [7000, 3.05, false, 20, 119371.5880150795, -0.2446762656510207, -7.540448812834699],
    [12000, 3.05, false, 20, 188739.5813741684, -0.30700706631863456, -8.474490073786855],
    [7000, 1e-9, true, 20, 61513.43241548538, 2.9286363686960346e-9, 5.165795720359629],
    [7000, 1e-9, false, 20, 64871.999441862106, -2.8903747292972154e-9, -5.190292905931036],
    [7000, Math.PI - 1e-9, false, -20, 179198.07487726212, -3.729556923242808, -7.546053287267834],
  ] as const;

  for (const [radius, angle, shortWay, nRev, dt, vx, vy] of cases) {
    it(`matches radius ${radius}, angle ${angle}, short ${shortWay}, turns ${nRev}`, () => {
      const end = epoch.roll(dt as Seconds);
      const state = solver.estimate(start, position(radius, angle), epoch, end, { shortWay, nRev });

      expect(state).not.toBeNull();
      const { x, y, z } = state!.velocity;

      // At 1e-9 rad from either collinear limit Orekit can miss the endpoint by millimeters.
      const tolerance = Math.abs(Math.sin(angle)) < 1e-8 ? 2e-8 : 1e-10;

      expect(Math.hypot(x - vx, y - vy, z)).toBeLessThan(tolerance);
    });
  }

  it('rejects a time below the minimum for either branch', () => {
    for (const nRev of [1, -1]) {
      expect(solver.estimate(start, position(7000, 3.05), epoch, epoch.roll(8465 as Seconds),
        { shortWay: false, nRev })).toBeNull();
    }
  });

  it('requires a transfer plane', () => {
    for (const radius of [7000, -7000]) {
      expect(solver.estimate(start, position(radius, 0), epoch, epoch.roll(10000 as Seconds), { nRev: 1 })).toBeNull();
    }
  });

  it('handles the zero-turn parabolic limit', () => {
    const s = 1 + Math.SQRT1_2;
    const dt = Math.SQRT2 / 3 * (s ** 1.5 - (s - Math.SQRT2) ** 1.5);
    const output = new Float64Array(2);

    expect(LambertIOD.solve(1, 1, Math.PI / 2, dt, 0, output)).toBe(true);
    expect(Math.hypot(...output)).toBeCloseTo(Math.SQRT2, 12);
  });

  it('leaves the output unchanged on invalid input', () => {
    const output = new Float64Array([1, 2]);

    expect(LambertIOD.solve(1, 1, 1, Infinity, 1, output)).toBe(false);
    expect(Array.from(output)).toEqual([1, 2]);
  });
});

it('coalesces the one-revolution branches at the minimum flight time', () => {
  // Stationary point of the Lancaster-Blanchard time curve evaluated at 60 digits.
  const minimum = 7.123494946649135;
  const left = new Float64Array(2);
  const right = new Float64Array(2);
  const solve = (dt: number, branch: number, v: Float64Array) => LambertIOD.solve(1, 1, Math.PI / 2, dt, branch, v);

  expect(solve(minimum - 1e-11, 1, left)).toBe(false);
  expect(solve(minimum, -1, left)).toBe(true);
  expect(solve(minimum, 1, right)).toBe(true);
  expect(left).toEqual(right);
  expect(solve(minimum + 1e-11, -1, left)).toBe(true);
  expect(solve(minimum + 1e-11, 1, right)).toBe(true);
  expect(left[0]).toBeGreaterThan(right[0]);
});

it('resolves the short zero-turn arc used in the Gooding range derivative', () => {
  // Canonical inputs and a 70-digit Lancaster-Blanchard reference.
  const output = new Float64Array(2);
  const ok = LambertIOD.solve(
    1.0977108467373002, 1.097711846800432, 0.00032884253435558493, 0.00037797542013716764, 0, output,
  );

  expect(ok).toBe(true);
  expect(output[0]).toBeCloseTo(0.0026456561982407083, 13);
  expect(output[1]).toBeCloseTo(0.9550206877349874, 13);
});
