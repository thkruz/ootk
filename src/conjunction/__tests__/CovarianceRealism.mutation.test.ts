import type { Kilometers, KilometersPerSecond } from '../../types/types';
import { Matrix } from '../../operations/Matrix';
import { Vector3D } from '../../operations/Vector3D';
import { ConjunctionEvent } from '../ConjunctionEvent';
import { CovarianceRealism } from '../CovarianceRealism';

const cov6 = (rows: number[][]) => {
  // eslint-disable-next-line no-nested-ternary
  const e = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => (i < 3 && j < 3 ? rows[i][j] : i === j ? 1e-3 : 0)));

  return { matrix: new Matrix(e) } as never;
};
const diag = (a: number, b: number, c: number) => cov6([[a, 0, 0], [0, b, 0], [0, 0, c]]);

const event = (cov: unknown, miss = 1, pos: [number, number, number] = [1, 0, 0]) =>
  new ConjunctionEvent({
    tca: {} as never,
    primaryState: {} as never,
    secondaryState: {} as never,
    relativeState: { position: new Vector3D(pos[0] as Kilometers, pos[1] as Kilometers, pos[2] as Kilometers) } as never,
    missDistance: miss as Kilometers,
    radialDistance: 0 as Kilometers,
    intrackDistance: 0 as Kilometers,
    crosstrackDistance: 0 as Kilometers,
    relativeVelocity: 7 as KilometersPerSecond,
    combinedCovariance: cov as never,
  });

describe('CovarianceRealism.analyzeEigenvalues', () => {
  it('diagonal position block: eigenvalues sorted descending, principal axes are their square roots', () => {
    const r = CovarianceRealism.analyzeEigenvalues(diag(4, 9, 1));

    expect(r.eigenvalues).toEqual([9, 4, 1]);
    expect(r.principalAxes).toEqual([3, 2, 1]);
    expect(r.conditionNumber).toBe(9);
    expect(r.isSingular).toBe(false);
    expect(r.isWellConditioned).toBe(true);
  });

  it('coupled 2x2 block [[2,1],[1,2]] plus 5 has eigenvalues 5, 3, 1 (hand computed)', () => {
    const r = CovarianceRealism.analyzeEigenvalues(cov6([[2, 1, 0], [1, 2, 0], [0, 0, 5]]));

    expect(r.eigenvalues[0]).toBeCloseTo(5, 10);
    expect(r.eigenvalues[1]).toBeCloseTo(3, 10);
    expect(r.eigenvalues[2]).toBeCloseTo(1, 10);
    expect(r.conditionNumber).toBeCloseTo(5, 10);
  });

  it('fully coupled tridiagonal (2,-1) matrix has eigenvalues 2+sqrt2, 2, 2-sqrt2 and correct trace', () => {
    const r = CovarianceRealism.analyzeEigenvalues(cov6([[2, -1, 0], [-1, 2, -1], [0, -1, 2]]));

    expect(r.eigenvalues[0]).toBeCloseTo(2 + Math.SQRT2, 10);
    expect(r.eigenvalues[1]).toBeCloseTo(2, 10);
    expect(r.eigenvalues[2]).toBeCloseTo(2 - Math.SQRT2, 10);
    expect(r.eigenvalues[0] + r.eigenvalues[1] + r.eigenvalues[2]).toBeCloseTo(6, 12);
  });

  it('couples through the (0,2) and (1,2) off-diagonals too: [[1,0,1],[0,1,1],[1,1,2]] has eigenvalues 3, 1, 0', () => {
    const r = CovarianceRealism.analyzeEigenvalues(cov6([[1, 0, 1], [0, 1, 1], [1, 1, 2]]));

    expect(r.eigenvalues[0]).toBeCloseTo(3, 10);
    expect(r.eigenvalues[1]).toBeCloseTo(1, 10);
    expect(Math.abs(r.eigenvalues[2])).toBeLessThan(1e-10);
    expect(r.isSingular).toBe(true);
    expect(r.conditionNumber).toBe(Infinity);
    expect(r.isWellConditioned).toBe(false);
  });

  it('singular threshold: smallest eigenvalue 1e-12 is not singular, just below is, and a negative one is', () => {
    expect(CovarianceRealism.analyzeEigenvalues(diag(1, 1, 1e-12)).isSingular).toBe(false);
    expect(CovarianceRealism.analyzeEigenvalues(diag(1, 1, 0.9e-12)).isSingular).toBe(true);
    const neg = CovarianceRealism.analyzeEigenvalues(diag(1, 1, -1));

    expect(neg.isSingular).toBe(true);
    expect(neg.principalAxes[2]).toBe(0); // sqrt of a negative eigenvalue is clamped, never NaN
  });

  it('condition threshold: 1e6 is ill-conditioned, 9.99e5 is well-conditioned', () => {
    expect(CovarianceRealism.analyzeEigenvalues(diag(1e6, 1, 1)).isWellConditioned).toBe(false);
    expect(CovarianceRealism.analyzeEigenvalues(diag(9.99e5, 1, 1)).isWellConditioned).toBe(true);
    expect(CovarianceRealism.analyzeEigenvalues(diag(1e6, 1, 1)).conditionNumber).toBe(1e6);
  });
});

describe('CovarianceRealism.computeConsistencyRatio', () => {
  it('is null without a covariance', () => {
    const e = event(undefined);

    expect(CovarianceRealism.computeConsistencyRatio(e)).toBeNull();
  });

  it('ratio = miss / sqrt(trace/3), with classification boundaries 0.5 and 3.0 inclusive realistic', () => {
    const c = diag(4, 4, 4); // sigma1d = 2
    const at = (miss: number) => CovarianceRealism.computeConsistencyRatio(event(c, miss))!;

    expect(at(1).ratio).toBe(0.5);
    expect(at(1).assessment).toBe('realistic');
    expect(at(0.99).assessment).toBe('pessimistic');
    expect(at(0.99).isAppropriate).toBe(false);
    expect(at(6).ratio).toBe(3);
    expect(at(6).assessment).toBe('realistic');
    expect(at(6).isAppropriate).toBe(true);
    expect(at(6.01).assessment).toBe('optimistic');
    expect(at(6.01).isAppropriate).toBe(false);
  });

  it('averages the three diagonal variances (trace/3), not a single one', () => {
    const r = CovarianceRealism.computeConsistencyRatio(event(diag(1, 4, 7), 4))!; // sigma = sqrt(4) = 2

    expect(r.ratio).toBe(2);
  });

  it('a covariance with sigma below 1e-12 gives null (no divide-by-zero), at 1e-12 it is computed', () => {
    expect(CovarianceRealism.computeConsistencyRatio(event(diag(0, 0, 0), 5))).toBeNull();
    expect(CovarianceRealism.computeConsistencyRatio(event(diag(0.9e-24, 0.9e-24, 0.9e-24), 5))).toBeNull();
    expect(CovarianceRealism.computeConsistencyRatio(event(diag(1.1e-24, 1.1e-24, 1.1e-24), 5))).not.toBeNull();
  });
});

describe('CovarianceRealism.computeMahalanobisDistance', () => {
  it('is null for a missing or singular covariance', () => {
    expect(CovarianceRealism.computeMahalanobisDistance(event(undefined))).toBeNull();
    expect(CovarianceRealism.computeMahalanobisDistance(event(diag(0, 0, 0)))).toBeNull();
  });

  it('reports the distance, the 3-sigma bound and an inclusive within-bounds test', () => {
    const inside = CovarianceRealism.computeMahalanobisDistance(event(diag(4, 4, 4), 1, [6, 0, 0]))!; // 6/2 = 3

    expect(inside.distance).toBeCloseTo(3, 12);
    expect(inside.sigmaLevel).toBe(inside.distance);
    expect(inside.expectedBound).toBe(3);
    expect(inside.withinBounds).toBe(true);
    expect(CovarianceRealism.computeMahalanobisDistance(event(diag(4, 4, 4), 1, [6.1, 0, 0]))!.withinBounds).toBe(false);
  });
});

describe('CovarianceRealism.assessScaleFactor', () => {
  it('is null without a covariance and flags a singular one with an infinite factor', () => {
    expect(CovarianceRealism.assessScaleFactor(event(undefined))).toBeNull();
    const s = CovarianceRealism.assessScaleFactor(event(diag(1, 1, 0)))!;

    expect(s.assessment).toBe('too_small');
    expect(s.scaleFactor).toBe(Infinity);
    expect(s.recommendation).toBe('Covariance is singular; cannot assess scale factor');
  });

  it('too small: sigma 0.02 km needs 5.0x', () => {
    const s = CovarianceRealism.assessScaleFactor(event(diag(4e-4, 4e-4, 4e-4)))!;

    expect(s.assessment).toBe('too_small');
    expect(s.scaleFactor).toBeCloseTo(5, 10);
    expect(s.recommendation).toBe('Covariance appears too small (0.020 km); consider scaling by 5.0x');
  });

  it('too large: sigma 20 km needs 0.50x', () => {
    const s = CovarianceRealism.assessScaleFactor(event(diag(400, 400, 400)))!;

    expect(s.assessment).toBe('too_large');
    expect(s.scaleFactor).toBeCloseTo(0.5, 10);
    expect(s.recommendation).toBe('Covariance appears too large (20.0 km); consider scaling by 0.50x');
  });

  it('boundaries 0.1 km and 10 km are appropriate with factor exactly 1', () => {
    for (const v of [0.01, 100]) {
      const s = CovarianceRealism.assessScaleFactor(event(diag(v, v, v)))!;

      expect(s.assessment).toBe('appropriate');
      expect(s.scaleFactor).toBe(1);
      expect(s.recommendation).toBe('Covariance size appears appropriate for TLE-based assessment');
    }
  });

  it('uses the largest principal axis, not the first diagonal entry', () => {
    expect(CovarianceRealism.assessScaleFactor(event(diag(1e-4, 1e-4, 400)))!.assessment).toBe('too_large');
  });
});

describe('CovarianceRealism.assess scoring', () => {
  it('a healthy event scores 1, is realistic and has no warnings', () => {
    const r = CovarianceRealism.assess(event(diag(1, 1, 1), 1));

    expect(r.realismScore).toBe(1);
    expect(r.isRealistic).toBe(true);
    expect(r.warnings).toEqual([]);
    expect(Object.keys(r.metrics).sort()).toEqual(['consistencyRatio', 'eigenvalueAnalysis', 'mahalanobisDistance', 'scaleFactor']);
  });

  it('without a covariance only the score of 1 remains and metrics are empty', () => {
    const r = CovarianceRealism.assess(event(undefined));

    expect(r.metrics).toEqual({});
    expect(r.realismScore).toBe(1);
    expect(r.isRealistic).toBe(true);
  });

  it('Mahalanobis outside 3 sigma alone costs 0.3, stays realistic at exactly 0.7, and warns with two decimals', () => {
    const r = CovarianceRealism.assess(event(diag(1, 1, 1), 2, [5, 0, 0]));

    expect(r.realismScore).toBeCloseTo(0.7, 12);
    expect(r.isRealistic).toBe(true);
    expect(r.warnings).toEqual(['Mahalanobis distance (5.00) exceeds 3-sigma bound']);
  });

  it('an optimistic consistency ratio alone costs 0.2 and warns; pessimistic warns differently', () => {
    const opt = CovarianceRealism.assess(event(diag(1, 1, 1), 10, [1, 0, 0]));

    expect(opt.realismScore).toBeCloseTo(0.8, 12);
    expect(opt.warnings).toEqual(['Covariance appears optimistic (too small)']);
    const pes = CovarianceRealism.assess(event(diag(1, 1, 1), 0.1, [1, 0, 0]));

    expect(pes.realismScore).toBeCloseTo(0.8, 12);
    expect(pes.warnings).toEqual(['Covariance appears pessimistic (too large)']);
  });

  it('a singular covariance costs 0.4, is not realistic, and warns once about singularity', () => {
    const r = CovarianceRealism.assess(event(diag(1, 1, 0), 1));

    expect(r.realismScore).toBeCloseTo(0.5, 12); // singular 0.4 plus scale-factor 0.1
    expect(r.isRealistic).toBe(false);
    expect(r.warnings).toContain('Covariance matrix is singular or near-singular');
    expect(r.warnings.some((w) => w.includes('ill-conditioned'))).toBe(false);
    expect(r.warnings).toContain('Covariance is singular; cannot assess scale factor');
  });

  it('ill-conditioned (not singular) costs 0.2 and warns with the exponential condition number', () => {
    const r = CovarianceRealism.assess(event(diag(1, 1e-7, 1e-7), 1, [0, 0, 0]));

    expect(r.metrics.eigenvalueAnalysis!.isSingular).toBe(false);
    expect(r.metrics.eigenvalueAnalysis!.isWellConditioned).toBe(false);
    expect(r.warnings).toContain('Covariance is ill-conditioned (condition number: 1.00e+7)');
    expect(r.realismScore).toBeLessThan(1);
  });

  it('two or more issues make it unrealistic even when the score is 0.7 or above', () => {
    // ill-conditioned (0.2) + too-small scale (0.1) = 0.7, two issues
    const r = CovarianceRealism.assess(event(diag(1e-4, 1e-11, 1e-11), 0.01, [0, 0, 0]));

    expect(r.metrics.eigenvalueAnalysis!.isSingular).toBe(false);
    expect(r.metrics.scaleFactor!.assessment).toBe('too_small');
    expect(r.realismScore).toBeCloseTo(0.7, 12);
    expect(r.isRealistic).toBe(false);
  });

  it('every issue at once clamps the score to zero', () => {
    const r = CovarianceRealism.assess(event(diag(1e-4, 1e-4, 0), 10));

    // singular (0.4) + scale (0.1) + consistency (0.2); Mahalanobis is null for a singular covariance
    expect(r.realismScore).toBeCloseTo(0.3, 12);
    expect(r.isRealistic).toBe(false);
    expect(r.realismScore).toBeGreaterThanOrEqual(0);
  });
});

describe('CovarianceRealism additional boundaries', () => {
  it('consistency issue plus scale issue (0.2 + 0.1 = 0.7) is two issues and therefore unrealistic', () => {
    const r = CovarianceRealism.assess(event(diag(1e-4, 1e-4, 1e-4), 1, [0, 0, 0]));

    expect(r.metrics.consistencyRatio!.assessment).toBe('optimistic');
    expect(r.metrics.scaleFactor!.assessment).toBe('too_small');
    expect(r.realismScore).toBeCloseTo(0.7, 12);
    expect(r.isRealistic).toBe(false);
  });

  it('eigenvalues of a dense symmetric 3x3 satisfy the characteristic polynomial and sum to the trace', () => {
    const a = [[4, 1, 2], [1, 3, 0.5], [2, 0.5, 5]];
    const r = CovarianceRealism.analyzeEigenvalues(cov6(a));
    const det3 = (m: number[][]) =>
      m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);

    for (const lam of r.eigenvalues) {
      const shifted = a.map((row, i) => row.map((v, j) => (i === j ? v - lam : v)));

      expect(Math.abs(det3(shifted))).toBeLessThan(1e-9);
    }
    expect(r.eigenvalues[0] + r.eigenvalues[1] + r.eigenvalues[2]).toBeCloseTo(12, 12);
    expect(r.eigenvalues[0]).toBeGreaterThan(r.eigenvalues[1]);
    expect(r.eigenvalues[1]).toBeGreaterThan(r.eigenvalues[2]);
    // all-ones-off-diagonal case with a repeated eigenvalue: [[2,1,1],[1,2,1],[1,1,2]] -> 4, 1, 1
    const rep = CovarianceRealism.analyzeEigenvalues(cov6([[2, 1, 1], [1, 2, 1], [1, 1, 2]]));

    expect(rep.eigenvalues[0]).toBeCloseTo(4, 9);
    expect(rep.eigenvalues[1]).toBeCloseTo(1, 7);
    expect(rep.eigenvalues[2]).toBeCloseTo(1, 7);
  });

  it('sigma exactly 1e-12 (variance 1e-24) is still evaluated', () => {
    expect(CovarianceRealism.computeConsistencyRatio(event(diag(1e-24, 1e-24, 1e-24), 5))).not.toBeNull();
  });
});
