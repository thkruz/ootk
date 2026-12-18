import { jacobian } from '../jacobian';

describe('jacobian mutation kills', () => {
  it('returns an m x n matrix with exactly n columns', () => {
    const x0 = new Float64Array([1, 2, 3]);
    const result = jacobian((x) => new Float64Array([x[0] + x[1], x[1] * x[2]]), 2, x0);

    expect(result.rows).toBe(2);
    expect(result.columns).toBe(3);
    expect(result.elements[0]).toHaveLength(3);
  });

  it('does not modify the caller x0 array', () => {
    const x0 = new Float64Array([1.5, -2.5]);

    jacobian((x) => new Float64Array([x[0] * x[1]]), 1, x0);

    expect(Array.from(x0)).toEqual([1.5, -2.5]);
  });

  it('evaluates the function at x0 + h and x0 - h, each perturbing only one component', () => {
    const calls: number[][] = [];

    jacobian((x) => {
      calls.push(Array.from(x));

      return new Float64Array([x[0]]);
    }, 1, new Float64Array([10, 20]), 0.5);

    expect(calls).toEqual([[10.25, 20], [9.75, 20], [10, 20.25], [10, 19.75]]);
  });
});
