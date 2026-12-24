import { expect, it } from 'vitest';
import {
  CovarianceFrame, CovarianceSample, EpochUTC, J2000, Kilometers, KilometersPerSecond, Matrix,
  Seconds, StateCovariance, Vector3D,
} from '../../src/main';

it('reproduces the Orekit Keplerian covariance in the small-uncertainty limit', () => {
  const epoch = EpochUTC.fromDateTime(new Date('2024-04-09T12:00:00Z'));
  const state = new J2000(
    epoch,
    new Vector3D(-2906.1328036011523 as Kilometers, 3895.095602365123 as Kilometers, 4993.863035025698 as Kilometers),
    new Vector3D(-3.9406051122329693 as KilometersPerSecond, -6.008347569654956 as KilometersPerSecond,
      2.415318418552935 as KilometersPerSecond),
  );
  const l = new Matrix([
    [1, 0, 0, 0, 0, 0], [0.5, 2, 0, 0, 0, 0], [-0.3, 0.2, 1, 0, 0, 0],
    [0.0004, 0, 0, 0.001, 0, 0], [0, -0.0006, 0, 0.0002, 0.002, 0], [0, 0, 0.0005, 0, 0, 0.001],
  ]).scale(0.001);
  const sample = new CovarianceSample(state, new StateCovariance(l.multiply(l.transpose()), CovarianceFrame.ECI));

  sample.propagate(epoch.roll(3600 as Seconds));
  const p = sample.desampleJ2000().matrix.elements;
  // Orekit 14 Cartesian STM times L L^T times STM^T, mu = 398600.4415 km³/s².
  const variances = [9.35528274e-6, 9.26610088e-4, 2.09919983e-4, 4.25591915e-10, 1.39566974e-11, 6.88460159e-10];

  variances.forEach((v, i) => expect(Math.abs(p[i][i] / v - 1)).toBeLessThan(2e-8));
  expect(Math.abs(p[0][5] / -5.495280057013383e-8 - 1)).toBeLessThan(2e-8);
});
