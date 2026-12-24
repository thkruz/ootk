import { describe, expect, it } from 'vitest';
import { CovarianceFrame, Kilometers, Matrix, ProbabilityOfCollision, StateCovariance, Vector3D } from '../../src/main';

const km = (metres: number) => (metres / 1000) as Kilometers;

function probability(mean: number[], covariance: number[][], radius: number, speed = 0): number {
  const matrix = new Matrix(covariance.map((row) => row.map((v) => v / 1e6)));

  return ProbabilityOfCollision.calculate(
    new Vector3D(km(mean[0]), km(mean[1]), km(mean[2])),
    new Vector3D(0, 0, speed),
    new StateCovariance(matrix, CovarianceFrame.ECI),
    km(radius),
  );
}

describe('Stationary Gaussian overlap in a sphere', () => {
  // Metres. Integrate 1 - exp(-(R²-z²)/(2a²)) against N(d,b²) on [-R,R]
  // at 48 digits. Also checked with Simpson integration of Orekit 14 Laas2015 discs.
  it.each([
    [1000, 1000, 1e-5, 1, 2.659614404791799e-10],
    [100000, 100000, 0.001, 1, 2.6596152025964293e-16],
    [1, 1000, 0, 10, 0.007898105012004001],
    [1, 1000, 30, 10, 0.007894551780384612],
  ])('resolves transverse sigma %g, axial sigma %g and miss %g', (a, b, d, radius, reference) => {
    const result = probability([0, 0, d], [[a * a, 0, 0], [0, a * a, 0], [0, 0, b * b]], radius);

    expect(Math.abs(result / reference - 1)).toBeLessThan(1e-10);
  });

  it('preserves a triaxial result under rotation of both miss and covariance', () => {
    // 45-digit Gauss-Legendre quadrature integrating the x chord via erf.
    // Orekit Laas2015 on 4096 z intervals gives 0.44465126939887684.
    const reference = 0.4446512693988907;
    const diagonal = [[4, 0, 0], [0, 9, 0], [0, 0, 25]];
    const rotated = [[140, -74, -22], [-74, 125, 52], [-22, 52, 77]].map((row) => row.map((v) => v / 9));

    expect(probability([1, -2, 4], diagonal, 6)).toBeCloseTo(reference, 12);
    expect(probability([5 / 3, -8 / 3, -10 / 3], rotated, 6)).toBeCloseTo(reference, 12);
  });

  it('reduces a singular covariance to the disc at its deterministic offset', () => {
    const plane = [[4, 0, 0], [0, 4, 0], [0, 0, 0]];

    expect(probability([0, 0, 3], plane, 5)).toBeCloseTo(-Math.expm1(-2), 13);
    expect(probability([0, 0, 6], plane, 5)).toBe(0);
  });
});

describe('Moving encounters at tangency', () => {
  // 48-digit conditional Gaussian integral in the narrow coordinate.
  // Orekit Patera2005 fails on these extreme ratios.
  it.each([
    [1e-5, 4.6386468296690394e-6],
    [1e-6, 1.4668692695774972e-6],
  ])('retains positive variance for narrow sigma %g m', (sigma, reference) => {
    const result = probability([0, 10, 0], [[1e6, 0, 0], [0, sigma ** 2, 0], [0, 0, 1e6]], 10, 13);

    expect(Math.abs(result / reference - 1)).toBeLessThan(1e-9);
  });
});
