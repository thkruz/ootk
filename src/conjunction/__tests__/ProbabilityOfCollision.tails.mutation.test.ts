import { Matrix } from '../../operations/Matrix';
import { Vector3D } from '../../operations/Vector3D';
import type { Kilometers } from '../../types/types';
import { ProbabilityOfCollision } from '../ProbabilityOfCollision';

/** Line covariance (sigma only along x), so Pc is exactly the 1D normal interval probability. */
const lineCov = (sigma: number): never => {
  // eslint-disable-next-line no-nested-ternary
  const e = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => (i === 0 && j === 0 ? sigma * sigma : i === j && i > 2 ? 1 : 0)));

  return { matrix: new Matrix(e), frame: 'RIC' } as never;
};
const v = (x: number, y: number, z: number) => new Vector3D(x as Kilometers, y as Kilometers, z as Kilometers);

/** Independent reference: composite Simpson of the standard normal density over [a, b]. */
const simpson = (a: number, b: number): number => {
  const n = 20000;
  const h = (b - a) / n;
  const f = (z: number): number => Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
  let s = f(a) + f(b);

  for (let i = 1; i < n; i++) {
    s += f(a + i * h) * (i % 2 === 0 ? 2 : 4);
  }

  return (s * h) / 3;
};

/** Pc for a hard-body of radius c, miss `along` in x, y-offset 0, sigma along x; velocity along z puts x,y in the plane. */
const pcLine = (along: number, sigma: number, c: number): number =>
  ProbabilityOfCollision.calculate(v(along, 0, 0), v(0, 0, 7), lineCov(sigma), c as Kilometers);

const cases: [string, number, number, number][] = [
  ['interval straddling zero', 0.3, 1, 1],
  ['interval entirely below zero (right tail)', 5, 1, 1],
  ['interval entirely above zero (left tail)', -5, 1, 1],
  ['narrow interval near zero', 0.2, 1, 0.01],
  ['moderate tail', 2.2, 0.5, 0.3],
  ['tail beyond the series/continued-fraction switch (|z| about 6)', 6, 1, 0.5],
  ['deep tail (|z| about 11), still above the negligible cut-off', 12, 1, 1],
  ['mirror of the deep tail', -12, 1, 1],
  ['tail with sigma scaling', 9, 1.5, 1],
  ['interval just inside 2.5 sigma/sqrt2 switch', 3.2, 1, 0.5],
  ['interval just outside 2.5 sigma/sqrt2 switch', 3.7, 1, 0.5],
];

describe('ProbabilityOfCollision line covariance equals the 1D normal interval probability', () => {
  it.each(cases)('%s', (_name, along, sigma, c) => {
    const expected = simpson((-c - along) / sigma, (c - along) / sigma);
    const actual = pcLine(along, sigma, c);

    expect(actual).toBeGreaterThan(0);
    expect(Math.abs(actual / expected - 1)).toBeLessThan(1e-6);
  });

  it('is symmetric in the sign of the offset', () => {
    for (const a of [0.7, 2.9, 7.5]) {
      expect(pcLine(a, 1, 0.8)).toBeCloseTo(pcLine(-a, 1, 0.8), 14);
    }
  });

  it('never exceeds 1 and tends to 1 for a wide hard body', () => {
    expect(pcLine(0, 1, 50)).toBeLessThanOrEqual(1);
    expect(pcLine(0, 1, 50)).toBeCloseTo(1, 12);
  });
});

const diag = (a: number, b: number, c: number): never => {
  const e = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => (i === j ? [a, b, c, 1, 1, 1][i] : 0)));

  return { matrix: new Matrix(e), frame: 'RIC' } as never;
};

describe('ProbabilityOfCollision relative-velocity handling', () => {
  it('depends on the direction of the relative velocity only, not its magnitude', () => {
    const c = diag(9, 1, 0.25);
    const pos = v(1.2, -0.7, 0.4);
    const dir = [3 / 13, 4 / 13, 12 / 13];
    const at = (s: number): number => ProbabilityOfCollision.calculate(pos, v(dir[0] * s, dir[1] * s, dir[2] * s), c, 1.5 as Kilometers);
    const unit = at(1);

    expect(unit).toBeGreaterThan(0.01);
    expect(unit).toBeLessThan(0.99);
    expect(at(13)).toBeCloseTo(unit, 12);
    expect(at(0.01)).toBeCloseTo(unit, 12);
    expect(at(1000)).toBeCloseTo(unit, 12);
  });

  it('a relative speed of exactly 1e-9 km/s still uses the 2D encounter plane (3D only below it)', () => {
    // Offset along the velocity direction: 2D ignores it, 3D does not.
    const c = diag(1, 1, 1);
    const along = ProbabilityOfCollision.calculate(v(0, 0, 0.9), v(0, 0, 1e-9), c, 1 as Kilometers);
    const centred = ProbabilityOfCollision.calculate(v(0, 0, 0), v(0, 0, 1e-9), c, 1 as Kilometers);

    expect(along).toBeCloseTo(centred, 12);
    const below = ProbabilityOfCollision.calculate(v(0, 0, 0.9), v(0, 0, 0.99e-9), c, 1 as Kilometers);

    expect(below).toBeLessThan(along * 0.9);
  });
});

describe('ProbabilityOfCollision narrow Gaussians against the hard-body boundary', () => {
  const calc = (x: number, y: number, sx: number, sy: number, r: number): number =>
    ProbabilityOfCollision.calculate(v(x, y, 0), v(0, 0, 7), diag(sx * sx, sy * sy, 1), r as Kilometers);

  it('a tiny Gaussian centred on the circle at (0.6, 0.8) has Pc close to one half', () => {
    expect(Math.abs(calc(0.6, 0.8, 1e-3, 1e-3, 1) - 0.5)).toBeLessThan(2e-3);
  });

  it('a tiny Gaussian centred on the circle at (1, 0) and (0, -1) has Pc close to one half', () => {
    expect(Math.abs(calc(1, 0, 1e-3, 2e-3, 1) - 0.5)).toBeLessThan(2e-3);
    expect(Math.abs(calc(0, -1, 2e-3, 1e-3, 1) - 0.5)).toBeLessThan(2e-3);
  });

  it('a tiny Gaussian well inside the disk gives 1 and well outside gives 0', () => {
    expect(calc(0.3, 0.2, 1e-3, 1e-3, 1)).toBeCloseTo(1, 10);
    expect(calc(1.1, 0, 1e-3, 1e-3, 1)).toBeLessThan(1e-12);
  });

  it('a tiny Gaussian just inside the circle by 2 sigma gives about 0.977, just outside about 0.023', () => {
    // Normal to the circle along x at (1 -/+ 2 sigma, 0); curvature correction is O(sigma) = 1e-3.
    expect(Math.abs(calc(1 - 2e-3, 0, 1e-3, 1e-3, 1) - 0.97725)).toBeLessThan(3e-3);
    expect(Math.abs(calc(1 + 2e-3, 0, 1e-3, 1e-3, 1) - 0.02275)).toBeLessThan(3e-3);
  });

  it('a line covariance along y with an x offset integrates the chord at x = across', () => {
    const e = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => (i === j ? [0, 0.49, 0, 1, 1, 1][i] : 0)));
    const c = { matrix: new Matrix(e), frame: 'RIC' } as never;
    const chord = Math.sqrt(1 - 0.36);
    const expected = simpson((-chord - 0.3) / 0.7, (chord - 0.3) / 0.7);

    expect(Math.abs(ProbabilityOfCollision.calculate(v(0.6, 0.3, 0), v(0, 0, 7), c, 1 as Kilometers) / expected - 1)).toBeLessThan(1e-6);
  });

  it('a point mass (zero covariance) is 1 inside the radius and 0 outside, with an exact boundary', () => {
    const z = diag(0, 0, 0);

    expect(ProbabilityOfCollision.calculate(v(0.6, 0.8, 0), v(0, 0, 7), z, 1 as Kilometers)).toBe(1);
    expect(ProbabilityOfCollision.calculate(v(0.6, 0.81, 0), v(0, 0, 7), z, 1 as Kilometers)).toBe(0);
    expect(ProbabilityOfCollision.calculate(v(0.6, 0.8, 0), v(0, 0, 7), z, 1.01 as Kilometers)).toBe(1);
  });
});
