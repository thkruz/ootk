import { Matrix } from '../../operations/Matrix';
import { Vector3D } from '../../operations/Vector3D';
import type { Kilometers } from '../../types/types';
import { ProbabilityOfCollision } from '../ProbabilityOfCollision';

const cov = (c: number[][]): never => {
  const e = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => (i < 3 && j < 3 ? c[i][j] : Number(i === j))));

  return { matrix: new Matrix(e), frame: 'RIC' } as never;
};
const iso = (s: number): never => cov([[s * s, 0, 0], [0, s * s, 0], [0, 0, s * s]]);
const v = (x: number, y: number, z: number) => new Vector3D(x as Kilometers, y as Kilometers, z as Kilometers);
const pc = (pos: Vector3D<Kilometers>, vel: Vector3D, c: never, r: number): number => ProbabilityOfCollision.calculate(pos, vel, c, r as Kilometers);

/** Brute-force reference: midpoint rule in polar coordinates over the disk, centred on the origin, Gaussian centred at (mx,my). */
const diskRef = (mx: number, my: number, sxx: number, sxy: number, syy: number, R: number): number => {
  const det = sxx * syy - sxy * sxy;
  const nr = 800;
  const nt = 720;
  let sum = 0;

  for (let i = 0; i < nr; i++) {
    const r = ((i + 0.5) / nr) * R;

    for (let j = 0; j < nt; j++) {
      const t = ((j + 0.5) / nt) * 2 * Math.PI;
      const dx = r * Math.cos(t) - mx;
      const dy = r * Math.sin(t) - my;
      const q = (syy * dx * dx - 2 * sxy * dx * dy + sxx * dy * dy) / det;

      sum += Math.exp(-0.5 * q) * r;
    }
  }

  return sum * (R / nr) * ((2 * Math.PI) / nt) / (2 * Math.PI * Math.sqrt(det));
};

describe('ProbabilityOfCollision.calculate, isotropic centred (exact: 1 - exp(-R^2 / 2 sigma^2))', () => {
  it.each([
    [0.1, 1],
    [1, 1],
    [2, 1],
    [3, 1],
    [0.05, 0.5],
  ])('R = %f, sigma = %f', (R, s) => {
    const exact = 1 - Math.exp(-(R * R) / (2 * s * s));

    expect(pc(v(0, 0, 0), v(0, 7.5, 0), iso(s), R)).toBeCloseTo(exact, 9);
  });

  it('does not depend on the direction of the relative velocity (including a z-aligned one)', () => {
    const exact = 1 - Math.exp(-2); // R = 2, sigma = 1
    const vels = [v(7, 0, 0), v(0, 7, 0), v(0, 0, 7), v(0, 0, -7), v(3, 4, 5), v(0.1, 0.1, 7.5), v(5, 5, 0)];

    for (const vel of vels) {
      expect(pc(v(0, 0, 0), vel, iso(1), 2)).toBeCloseTo(exact, 9);
    }
  });

  it('an out-of-plane (along-velocity) offset does not change Pc', () => {
    const a = pc(v(0, 0, 0), v(0, 0, 7), iso(1), 1.5);
    const b = pc(v(0, 0, 50), v(0, 0, 7), iso(1), 1.5);

    expect(b).toBeCloseTo(a, 12);
  });

  it('a relative speed just above the 1e-9 threshold uses the 2D plane; below uses the 3D sphere', () => {
    const two = pc(v(0, 0, 0), v(0, 2e-9, 0), iso(1), 1);
    const three = pc(v(0, 0, 0), v(0, 0.5e-9, 0), iso(1), 1);
    const R = 1;
    const chi3 = Math.sqrt(2 / Math.PI) * (-R * Math.exp(-R * R / 2));

    expect(two).toBeCloseTo(1 - Math.exp(-0.5), 9);
    // chi-3 CDF at R = erf(R / sqrt 2) - sqrt(2/pi) R exp(-R^2/2)
    const erf1 = 0.682689492137086; // erf(1/sqrt2) = P(|Z| < 1)

    expect(three).toBeCloseTo(erf1 + chi3, 9);
  });
});

describe('ProbabilityOfCollision.calculate, offset and anisotropic against brute-force integration', () => {
  it('offset isotropic miss in the plane', () => {
    const ref = diskRef(1.5, 0, 1, 0, 1, 1);

    expect(pc(v(1.5, 0, 0), v(0, 0, 7), iso(1), 1)).toBeCloseTo(ref, 5);
    expect(pc(v(0, 1.5, 0), v(0, 0, 7), iso(1), 1)).toBeCloseTo(ref, 5);
  });

  it('correlated covariance: the plane sees the top-left xy block when the velocity is along z', () => {
    const c = cov([[4, 1.5, 0], [1.5, 1, 0], [0, 0, 9]]);
    const ref = diskRef(0.8, -0.6, 4, 1.5, 1, 1.2);

    expect(pc(v(0.8, -0.6, 0), v(0, 0, 7), c, 1.2)).toBeCloseTo(ref, 5);
  });

  it('velocity along x: the plane is y-z, so the x variance is irrelevant and y,z variances rule', () => {
    const c = cov([[100, 0, 0], [0, 4, 0], [0, 0, 1]]);
    const ref = diskRef(1, 0.5, 4, 0, 1, 1);
    const ref2 = diskRef(0.5, 1, 1, 0, 4, 1);
    const got = pc(v(7, 1, 0.5), v(7, 0, 0), c, 1);

    // The axis order inside the plane is an implementation choice; Pc is invariant to it.
    expect(Math.abs(got - ref) < 1e-5 || Math.abs(got - ref2) < 1e-5).toBe(true);
    expect(got).toBeCloseTo(diskRef(1, 0.5, 4, 0, 1, 1), 5);
  });

  it('oblique velocity (1,1,0): in-plane variances are (sr+si)/2 along (-1,1,0)/sqrt2 and sc along z', () => {
    const c = cov([[3, 0, 0], [0, 1, 0], [0, 0, 2]]);
    const ex = [-Math.SQRT1_2, Math.SQRT1_2, 0];
    const rel = [1.0, 0.4, 0.3];
    const px = ex[0] * rel[0] + ex[1] * rel[1];
    const pz = rel[2];
    // variance along ex: (3 + 1)/2 = 2 ; along z: 2 ; cross term: ex.x ex.y (3 - 1)... = -0.5*2*... compute explicitly
    const sxx = ex[0] * ex[0] * 3 + ex[1] * ex[1] * 1;
    const ref = diskRef(px, pz, sxx, 0, 2, 1);

    expect(pc(v(rel[0], rel[1], rel[2]), v(1, 1, 0), c, 1)).toBeCloseTo(ref, 5);
  });

  it('thin ellipse (sigma ratio 1:20) at a modest miss', () => {
    const c = cov([[0.01, 0, 0], [0, 400, 0], [0, 0, 1]]);
    const ref = diskRef(0.05, 10, 0.01, 0, 400, 0.2);

    expect(pc(v(0.05, 10, 0), v(0, 0, 7), c, 0.2)).toBeCloseTo(ref, 7);
  });
});

describe('ProbabilityOfCollision.calculate, limiting values', () => {
  it('zero or negative radius gives exactly 0', () => {
    expect(pc(v(0, 0, 0), v(0, 7, 0), iso(1), 0)).toBe(0);
    expect(pc(v(0, 0, 0), v(0, 7, 0), iso(1), -1)).toBe(0);
    expect(pc(v(0, 0, 0), v(0, 7, 0), iso(1), Number.NaN)).toBe(0);
  });

  it('huge radius gives 1 and the result is always within [0, 1]', () => {
    expect(pc(v(0, 0, 0), v(0, 7, 0), iso(1), 1e3)).toBeCloseTo(1, 12);
    expect(pc(v(2, 1, 0), v(0, 7, 0), iso(1), 1e3)).toBeLessThanOrEqual(1);
    expect(pc(v(2, 1, 0), v(0, 7, 0), iso(1), 1e3)).toBeGreaterThan(1 - 1e-12);
  });

  it('is monotone increasing in the hard-body radius', () => {
    let prev = 0;

    for (const R of [0.05, 0.1, 0.2, 0.5, 1, 2]) {
      const p = pc(v(1, 0, 0), v(0, 0, 7), iso(1), R);

      expect(p).toBeGreaterThan(prev);
      prev = p;
    }
  });

  it('decreases as the miss distance grows', () => {
    const near = pc(v(1, 0, 0), v(0, 0, 7), iso(1), 0.5);
    const far = pc(v(3, 0, 0), v(0, 0, 7), iso(1), 0.5);

    expect(near).toBeGreaterThan(far);
    expect(far).toBeGreaterThan(0);
  });

  it('a miss 100 sigma away is exactly 0 (below PC_NEGLIGIBLE)', () => {
    expect(pc(v(100, 0, 0), v(0, 0, 7), iso(1), 0.5)).toBe(0);
  });

  it('zero covariance: 1 inside the disk, 0 outside, boundary inclusive', () => {
    const z = cov([[0, 0, 0], [0, 0, 0], [0, 0, 0]]);

    expect(pc(v(0.5, 0, 0), v(0, 0, 7), z, 1)).toBe(1);
    expect(pc(v(1, 0, 0), v(0, 0, 7), z, 1)).toBe(1);
    expect(pc(v(1.0001, 0, 0), v(0, 0, 7), z, 1)).toBe(0);
    expect(pc(v(0.8, 0.8, 0), v(0, 0, 7), z, 1)).toBe(0); // diagonal distance 1.13 > 1
  });

  it('a degenerate (line) covariance integrates a 1D Gaussian across the chord', () => {
    // Only the x direction has uncertainty (sigma 1); y is exact. Disk radius 1, offset (0, 0.6) -> chord half-width 0.8.
    const c = cov([[1, 0, 0], [0, 0, 0], [0, 0, 5]]);
    const phi = (z: number): number => 0.5 * (1 + erf(z / Math.SQRT2));
    const expected = phi(0.8) - phi(-0.8);

    expect(pc(v(0, 0.6, 0), v(0, 0, 7), c, 1)).toBeCloseTo(expected, 6);
    // and the same with the exact direction first
    const c2 = cov([[0, 0, 0], [0, 1, 0], [0, 0, 5]]);

    expect(pc(v(0.6, 0, 0), v(0, 0, 7), c2, 1)).toBeCloseTo(expected, 6);
    // beyond the disk in the exact direction -> 0
    expect(pc(v(0, 1.01, 0), v(0, 0, 7), c, 1)).toBe(0);
  });

  it('a slightly negative variance from rounding is clamped, not NaN', () => {
    const c = cov([[1, 1, 0], [1, 1 - 1e-12, 0], [0, 0, 1]]);
    const p = pc(v(0, 0, 0), v(0, 0, 7), c, 0.5);

    expect(Number.isFinite(p)).toBe(true);
    expect(p).toBeGreaterThanOrEqual(0);
    expect(p).toBeLessThanOrEqual(1);
  });
});

describe('ProbabilityOfCollision.calculate, zero relative velocity (3D overlap)', () => {
  it('centred sphere: chi-3 CDF', () => {
    const R = 2;
    const erf2 = erf(R / Math.SQRT2);
    const exact = erf2 - Math.sqrt(2 / Math.PI) * R * Math.exp(-R * R / 2);

    expect(pc(v(0, 0, 0), v(0, 0, 0), iso(1), R)).toBeCloseTo(exact, 9);
  });

  it('sigma scaling: depends only on R / sigma', () => {
    const a = pc(v(0, 0, 0), v(0, 0, 0), iso(1), 1.3);
    const b = pc(v(0, 0, 0), v(0, 0, 0), iso(10), 13);

    expect(b).toBeCloseTo(a, 12);
  });

  it('offset sphere matches a brute-force integral over the ball (cylindrical midpoint rule)', () => {
    const d = 1.5;
    const R = 1;
    const nr = 300;
    const nz = 600;
    let sum = 0;

    for (let i = 0; i < nr; i++) {
      const rho = ((i + 0.5) / nr) * R;
      const zmax = Math.sqrt(R * R - rho * rho);

      for (let k = 0; k < nz; k++) {
        const z = -zmax + ((k + 0.5) / nz) * 2 * zmax;

        sum += Math.exp(-0.5 * (rho * rho + (z - d) ** 2)) * rho * (2 * zmax / nz) * (R / nr);
      }
    }
    const ref = (sum * 2 * Math.PI) / ((2 * Math.PI) ** 1.5);

    expect(pc(v(0, 0, d), v(0, 0, 0), iso(1), R)).toBeCloseTo(ref, 5);
    expect(pc(v(d, 0, 0), v(0, 0, 0), iso(1), R)).toBeCloseTo(ref, 5);
  });

  it('zero covariance: 1 when overlapping (inclusive), else 0', () => {
    const z = cov([[0, 0, 0], [0, 0, 0], [0, 0, 0]]);

    expect(pc(v(0.5, 0, 0), v(0, 0, 0), z, 1)).toBe(1);
    expect(pc(v(0, 0, 1), v(0, 0, 0), z, 1)).toBe(1);
    expect(pc(v(0, 0, 1.5), v(0, 0, 0), z, 1)).toBe(0);
  });

  it('far offset gives 0 and stays within [0, 1]', () => {
    const p = pc(v(100, 0, 0), v(0, 0, 0), iso(1), 1);

    expect(p).toBeGreaterThanOrEqual(0);
    expect(p).toBeLessThan(1e-30);
  });
});

describe('ProbabilityOfCollision.combineCovarianceMatrices', () => {
  it('adds the matrices elementwise and keeps the primary frame', () => {
    const a = { matrix: new Matrix([[1, 2], [3, 4]]), frame: 'RIC' } as never;
    const b = { matrix: new Matrix([[10, 20], [30, 40]]), frame: 'ECI' } as never;
    const out = ProbabilityOfCollision.combineCovarianceMatrices(a, b);

    expect(out.matrix.elements).toEqual([[11, 22], [33, 44]]);
    expect(out.frame).toBe('RIC');
  });
});

/** Abramowitz-Stegun 7.1.26 is too coarse; use a series/continued fraction good to 1e-14. */
function erf(x: number): number {
  const ax = Math.abs(x);
  let result: number;

  if (ax < 3) {
    let term = ax;
    let sum = ax;

    for (let n = 1; n < 200; n++) {
      term *= -(ax * ax) / n;
      sum += term / (2 * n + 1);
    }
    result = (2 / Math.sqrt(Math.PI)) * sum;
  } else {
    let f = 0;

    for (let k = 60; k >= 1; k--) {
      f = k / 2 / (ax + f);
    }
    result = 1 - Math.exp(-ax * ax) / (Math.sqrt(Math.PI) * (ax + f));
  }

  return x < 0 ? -result : result;
}
