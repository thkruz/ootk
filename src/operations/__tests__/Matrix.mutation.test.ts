import { Matrix, Radians, SingularMatrixError, Vector3D } from '../../main';

const EPS = Number.EPSILON;

describe('Matrix mutation hardening', () => {
  describe('zero-column shapes', () => {
    it('zero(2, 0) and fill(2, 0) have no columns', () => {
      expect(Matrix.zero(2, 0).columns).toBe(0);
      expect(Matrix.zero(2, 0).elements).toEqual([[], []]);
      expect(Matrix.fill(2, 0, 5).columns).toBe(0);
      expect(Matrix.fill(2, 0, 5).elements).toEqual([[], []]);
    });
  });

  describe('negate', () => {
    it('flips the sign of every element and keeps the shape', () => {
      const m = new Matrix([[1, -2, 3], [0, 4, -5]]).negate();

      expect(m.rows).toBe(2);
      expect(m.columns).toBe(3);
      expect(m.elements).toEqual([[-1, 2, -3], [-0, -4, 5]]);
    });
  });

  describe('multiplyVector3D', () => {
    it('multiplies a 3x3 matrix by a vector (hand computed)', () => {
      const m = new Matrix([[1, 2, 3], [4, 5, 6], [7, 8, 10]]);
      // [1+4+9, 4+10+18, 7+16+30]
      const r = m.multiplyVector3D(new Vector3D(1, 2, 3));

      expect([r.x, r.y, r.z]).toEqual([14, 32, 53]);
    });

    it('uses each column with its own component', () => {
      const r = new Matrix([[1, 0, 0], [0, 2, 0], [0, 0, 4]]).multiplyVector3D(new Vector3D(3, 5, 7));

      expect([r.x, r.y, r.z]).toEqual([3, 10, 28]);
    });

    it('ignores columns beyond the third', () => {
      const m = new Matrix([[1, 2, 3, 1000], [4, 5, 6, 1000], [7, 8, 9, 1000]]);
      const r = m.multiplyVector3D(new Vector3D(1, 1, 1));

      expect([r.x, r.y, r.z]).toEqual([6, 15, 24]);
    });

    it('applies a z rotation of 90 degrees as the inverse-rotation convention rotZ defines', () => {
      // rotZ(theta) = [[c, s, 0], [-s, c, 0], [0, 0, 1]]; x unit vector -> (c, -s, 0)
      const r = Matrix.rotZ(Math.PI / 2 as Radians).multiplyVector3D(new Vector3D(1, 0, 0));

      expect(r.x).toBeCloseTo(0, 12);
      expect(r.y).toBeCloseTo(-1, 12);
      expect(r.z).toBe(0);
    });
  });

  describe('reciprocal', () => {
    it('inverts nonzero elements and maps zeros (including -0) to +0 on a non-square matrix', () => {
      const out = new Matrix([[2, 0, -4], [0, 0.5, -0]]).reciprocal();

      expect(out.rows).toBe(2);
      expect(out.columns).toBe(3);
      expect(out.elements).toEqual([[0.5, 0, -0.25], [0, 2, 0]]);
      expect(Object.is(out.elements[1][2], 0)).toBe(true);
      expect(Object.is(out.elements[0][1], 0)).toBe(true);
    });

    it('covers every row and column of a 3x3', () => {
      const out = new Matrix([[1, 2, 4], [8, 0, 16], [32, 64, 0]]).reciprocal();

      expect(out.elements).toEqual([[1, 0.5, 0.25], [0.125, 0, 0.0625], [0.03125, 0.015625, 0]]);
    });
  });

  describe('cholesky', () => {
    it('rejects non-square input with the dimensions in the message', () => {
      expect(() => new Matrix([[1, 0, 0], [0, 1, 0]]).cholesky()).toThrow(/must be square, got 2x3/u);
    });

    it('rejects non-finite entries', () => {
      expect(() => new Matrix([[Number.NaN, 0], [0, 1]]).cholesky()).toThrow(/non-finite/u);
      expect(() => new Matrix([[1, 0], [0, Infinity]]).cholesky()).toThrow(/non-finite/u);
    });

    it('rejects a clearly negative pivot', () => {
      expect(() => new Matrix([[1, 0], [0, -1e-6]]).cholesky()).toThrow(/not positive semi-definite \(pivot 1/u);
    });

    it('treats a residual within n*eps*max|A_ii| as zero (scale 1)', () => {
      const L = new Matrix([[1, 0], [0, 1e-17]]).cholesky();

      expect(L.elements).toEqual([[1, 0], [0, 0]]);
    });

    it('scales the tolerance with the largest diagonal entry (multiplies, not divides)', () => {
      // tol = 2 * eps * 100 = 4.4e-14; 1e-15 is inside it.
      const L = new Matrix([[100, 0], [0, 1e-15]]).cholesky();

      expect(L.elements).toEqual([[10, 0], [0, 0]]);
    });

    it('accepts a slightly negative residual inside the tolerance and returns +0', () => {
      const L = new Matrix([[100, 0], [0, -1e-15]]).cholesky();

      expect(L.elements).toEqual([[10, 0], [0, 0]]);
      expect(Object.is(L.elements[1][1], 0)).toBe(true);
    });

    it('treats a residual exactly equal to the tolerance as zero (strictly greater is required)', () => {
      // n = 2, max diag 1: tol = 2 * EPS exactly.
      const L = new Matrix([[1, 0], [0, 2 * EPS]]).cholesky();

      expect(L.elements[1][1]).toBe(0);
    });

    it('takes sqrt for a residual just above the tolerance', () => {
      const L = new Matrix([[1, 0], [0, 4 * EPS]]).cholesky();

      expect(L.elements[1][1]).toBeCloseTo(Math.sqrt(4 * EPS), 20);
    });

    it('rejects a zero pivot with a nonzero column and reports the pivot index', () => {
      expect(() => new Matrix([[0, 1], [1, 1]]).cholesky()).toThrow(/zero pivot 0 with a nonzero column/u);
    });

    it('accepts a zero pivot when the rest of its column is within tolerance', () => {
      const L = new Matrix([[1, 0, 0], [0, 0, 1e-17], [0, 1e-17, 1]]).cholesky();

      expect(L.elements).toEqual([[1, 0, 0], [0, 0, 0], [0, 0, 1]]);
    });

    it('factors an all-zero matrix to all zeros', () => {
      expect(Matrix.zero(3, 3).cholesky().elements).toEqual(Matrix.zero(3, 3).elements);
    });

    it('reproduces a known 3x3 factor (Golub and Van Loan style example) with L * L^T = A', () => {
      const A = new Matrix([[4, 12, -16], [12, 37, -43], [-16, -43, 98]]);
      const L = A.cholesky();

      expect(L.elements).toEqual([[2, 0, 0], [6, 1, 0], [-8, 5, 3]]);
      const back = L.multiply(L.transpose());

      back.elements.forEach((row, i) => row.forEach((v, j) => expect(v).toBeCloseTo(A.elements[i][j], 12)));
    });
  });

  describe('inverse', () => {
    it('rejects non-square input with the dimensions in the message', () => {
      expect(() => new Matrix([[1, 2, 3], [4, 5, 6]]).inverse()).toThrow(/must be square, got 2x3/u);
    });

    it('reports non-finite entries as SingularMatrixError', () => {
      expect(() => new Matrix([[1, Number.NaN], [0, 1]]).inverse()).toThrow(SingularMatrixError);
      expect(() => new Matrix([[1, Number.NaN], [0, 1]]).inverse()).toThrow(/non-finite/u);
      expect(() => new Matrix([[1, 0], [Infinity, 1]]).inverse()).toThrow(/non-finite/u);
    });

    it('reports an all-zero row with its index', () => {
      expect(() => new Matrix([[1, 2], [0, 0]]).inverse()).toThrow(/row 1 is zero/u);
      expect(() => new Matrix([[0, 0], [1, 2]]).inverse()).toThrow(/row 0 is zero/u);
    });

    it('reports an all-zero column with its index', () => {
      expect(() => new Matrix([[1, 0], [2, 0]]).inverse()).toThrow(/column 1 is zero/u);
      expect(() => new Matrix([[0, 1], [0, 2]]).inverse()).toThrow(/column 0 is zero/u);
    });

    it('reports a rank-deficient matrix as singular to working precision with the pivot', () => {
      expect(() => new Matrix([[1, 2], [2, 4]]).inverse()).toThrow(/singular to working precision \(pivot 1/u);
      expect(new Matrix([[1, 2], [2, 4]]).tryInverse()).toBeNull();
    });

    it('declares singular when the pivot equals n*eps exactly (must exceed it)', () => {
      // After elimination the second pivot is (1 + 2 eps) - 1 = 2 eps = n * eps.
      expect(() => new Matrix([[1, 1], [1, 1 + (2 * EPS)]]).inverse()).toThrow(SingularMatrixError);
    });

    it('inverts when the pivot is just above n*eps', () => {
      const e = 4 * EPS;
      const inv = new Matrix([[1, 1], [1, 1 + e]]).inverse();
      // exact inverse = 1/e * [[1+e, -1], [-1, 1]]
      const expected = [[(1 + e) / e, -1 / e], [-1 / e, 1 / e]];

      inv.elements.forEach((row, i) => row.forEach((v, j) => expect(Math.abs(v - expected[i][j]) / Math.abs(expected[i][j])).toBeLessThan(1e-9)));
    });

    it('inverts a matrix whose columns span 20 orders of magnitude (column equilibration)', () => {
      // det = 1e-20; inv = [[2, -1], [-1e20, 1e20]] by the 2x2 formula.
      const A = new Matrix([[1, 1e-20], [1, 2e-20]]);
      const inv = A.inverse();
      const expected = [[2, -1], [-1e20, 1e20]];

      inv.elements.forEach((row, i) => row.forEach((v, j) => expect(Math.abs(v - expected[i][j]) / Math.abs(expected[i][j])).toBeLessThan(1e-12)));
    });

    it('inverts a matrix whose rows span 20 orders of magnitude (row equilibration)', () => {
      // A = diag(1, 1e-20) * [[1, 1], [1, 2]]; inv(A) = inv([[1,1],[1,2]]) * diag(1, 1e20) = [[2, -1e20], [-1, 1e20]]
      const A = new Matrix([[1, 1], [1e-20, 2e-20]]);
      const inv = A.inverse();
      const expected = [[2, -1e20], [-1, 1e20]];

      inv.elements.forEach((row, i) => row.forEach((v, j) => expect(Math.abs(v - expected[i][j]) / Math.abs(expected[i][j])).toBeLessThan(1e-12)));
    });

    it('pivots past a zero leading entry on a 3x3 and returns A * inv(A) = I', () => {
      const A = new Matrix([[0, 2, 1], [1, 0, 3], [4, 1, 0]]);
      const prod = A.multiply(A.inverse());

      prod.elements.forEach((row, i) => row.forEach((v, j) => expect(v).toBeCloseTo(i === j ? 1 : 0, 12)));
    });

    it('selects the largest pivot (partial pivoting keeps a tiny leading entry accurate)', () => {
      // 1e-17 leading entry; exact inverse of [[e,1],[1,1]] = 1/(e-1) * [[1,-1],[-1,e]]
      const e = 1e-17;
      const inv = new Matrix([[e, 1], [1, 1]]).inverse();
      const d = e - 1;

      expect(inv.elements[0][0]).toBeCloseTo(1 / d, 14);
      expect(inv.elements[0][1]).toBeCloseTo(-1 / d, 14);
      expect(inv.elements[1][0]).toBeCloseTo(-1 / d, 14);
      expect(inv.elements[1][1]).toBeCloseTo(e / d, 14);
    });

    it('tryInverse rethrows non-singular errors (non-square)', () => {
      expect(() => new Matrix([[1, 2, 3], [4, 5, 6]]).tryInverse()).toThrow(/must be square/u);
    });
  });
});
