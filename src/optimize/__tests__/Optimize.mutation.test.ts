import { describe, expect, it } from 'vitest';
import { GoldenSection } from '../GoldenSection';
import { SimpleLinearRegression } from '../SimpleLinearRegression';

describe('GoldenSection mutation hardening', () => {
  it('finds the minimum of a parabola to within the tolerance', () => {
    const x = GoldenSection.search((t) => (t - 2) * (t - 2), 0, 5);

    expect(Math.abs(x - 2)).toBeLessThan(1e-5);
  });

  it('finds the maximum when solveMax is set and not the minimum', () => {
    const x = GoldenSection.search((t) => -((t - 1) * (t - 1)), -3, 4, { solveMax: true });

    expect(Math.abs(x - 1)).toBeLessThan(1e-5);
  });

  it('searchMin and searchMax pick opposite ends of a monotone function', () => {
    expect(GoldenSection.searchMin((t) => t, 0, 10)).toBeLessThan(1e-4);
    expect(GoldenSection.searchMax((t) => t, 0, 10)).toBeGreaterThan(10 - 1e-4);
  });

  it('honours an explicit tolerance and keeps the result inside the bracket', () => {
    const coarse = GoldenSection.searchMin((t) => (t - 3) * (t - 3), 0, 8, 0.5);
    const fine = GoldenSection.searchMin((t) => (t - 3) * (t - 3), 0, 8, 1e-9);

    expect(Math.abs(coarse - 3)).toBeLessThan(0.5);
    expect(Math.abs(fine - 3)).toBeLessThan(1e-8);
  });

  it('works for a bracket that does not start at zero and for a tight bracket', () => {
    expect(Math.abs(GoldenSection.searchMin((t) => (t + 7) * (t + 7), -10, -3) + 7)).toBeLessThan(1e-5);
    expect(Math.abs(GoldenSection.searchMax((t) => -Math.abs(t - 100.5), 100, 101) - 100.5)).toBeLessThan(1e-5);
  });

  it('converges to the bracket midpoint when the interval is already within tolerance', () => {
    expect(GoldenSection.search((t) => t * t, 1, 1.000001)).toBeCloseTo(1.0000005, 12);
  });
});

describe('SimpleLinearRegression mutation hardening', () => {
  it('recovers an exact line with zero error', () => {
    const r = new SimpleLinearRegression([0, 1, 2, 3], [1, 3, 5, 7]);

    expect(r.slope).toBeCloseTo(2, 12);
    expect(r.intercept).toBeCloseTo(1, 12);
    expect(r.error).toBeCloseTo(0, 12);
    expect(r.evaluate(10)).toBeCloseTo(21, 10);
  });

  it('matches hand-computed least squares and standard error', () => {
    // xMu 2, yMu 1.6, sxy 8, sxx 10 -> slope 0.8, intercept 0; residual SSE 0.8, /(n-2) then sqrt
    const r = new SimpleLinearRegression([0, 1, 2, 3, 4], [0, 1, 1, 3, 3]);

    expect(r.slope).toBeCloseTo(0.8, 12);
    expect(r.intercept).toBeCloseTo(0, 12);
    expect(r.error).toBeCloseTo(Math.sqrt(0.8 / 3), 12);
    expect(r.length).toBe(5);
  });

  it('reports zero error for two or fewer points', () => {
    expect(new SimpleLinearRegression([0, 1], [0, 5]).error).toBe(0);
    expect(new SimpleLinearRegression([0, 1], [0, 5]).slope).toBeCloseTo(5, 12);
  });

  it('reports a real error for exactly three points', () => {
    // slope 0.5, intercept 1/6 ... residuals: ys-fit; SSE for (0,0),(1,1),(2,1) is 1/6
    const r = new SimpleLinearRegression([0, 1, 2], [0, 1, 1]);

    expect(r.slope).toBeCloseTo(0.5, 12);
    expect(r.error).toBeCloseTo(Math.sqrt((1 / 6) / 1), 12);
  });

  it('uses the shorter of the two arrays', () => {
    const r = new SimpleLinearRegression([0, 1, 2, 3, 99], [0, 2, 4, 6]);

    expect(r.length).toBe(4);
    expect(r.slope).toBeCloseTo(2, 12);
    const r2 = new SimpleLinearRegression([0, 1, 2, 3], [0, 2, 4, 6, -50]);

    expect(r2.length).toBe(4);
    expect(r2.slope).toBeCloseTo(2, 12);
  });

  it('gives a NaN slope when every x is identical', () => {
    const r = new SimpleLinearRegression([2, 2, 2], [1, 2, 3]);

    expect(Number.isNaN(r.slope)).toBe(true);
  });

  it('update recomputes after the data changes', () => {
    const r = new SimpleLinearRegression([0, 1], [0, 1]);

    r.xs = [0, 1, 2];
    r.ys = [0, 2, 4];
    r.update();
    expect(r.slope).toBeCloseTo(2, 12);
  });

  it('filterOutliers keeps points within sigma standard errors', () => {
    const r = new SimpleLinearRegression([0, 1, 2, 3, 4], [0, 1, 1, 3, 3]);
    // residuals |0|, 0.2, 0.6, 0.6, 0.2 against limit 0.5164 * sigma
    const tight = r.filterOutliers(1);

    expect(tight.xs).toEqual([0, 1, 4]);
    expect(tight.ys).toEqual([0, 1, 3]);
    expect(r.filterOutliers(1.2).xs).toEqual([0, 1, 2, 3, 4]);
    expect(r.filterOutliers().xs).toEqual([0, 1, 4]);
  });

  it('filterOutliers keeps a point exactly on the limit', () => {
    // line through 4 points with one residual equal to the error scaled by sigma = residual/error
    const r = new SimpleLinearRegression([0, 1, 2, 3, 4], [0, 1, 1, 3, 3]);
    const sigma = 0.6 / r.error;

    expect(r.filterOutliers(sigma * (1 + 1e-9)).xs).toEqual([0, 1, 2, 3, 4]);
    expect(r.filterOutliers(sigma * (1 - 1e-6)).xs).toEqual([0, 1, 4]);
  });
});
