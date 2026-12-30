/**
 * Our 2D collision probability against the values NASA's CARA team publishes for its own tools.
 */
import { describe, expect, it } from 'vitest';
import { CovarianceFrame, type Kilometers, Matrix, ProbabilityOfCollision, StateCovariance, Vector3D } from '../../main';
import { PC_NEGLIGIBLE } from '../ProbabilityOfCollision';
import { ALFANO_2009_CASES, CARA_MESSAGE_CASES, type PublishedPcCase } from './fixtures/published-pc-cases';

const calculatePc = ([, radius, x, y, z, vx, vy, vz, rr, rt, rn, tt, tn, nn]: PublishedPcCase): number => {
  const covariance = new Matrix([
    [rr, rt, rn, 0, 0, 0],
    [rt, tt, tn, 0, 0, 0],
    [rn, tn, nn, 0, 0, 0],
    [0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0],
  ]);

  return ProbabilityOfCollision.calculate(
    new Vector3D(x as Kilometers, y as Kilometers, z as Kilometers),
    new Vector3D(vx, vy, vz),
    new StateCovariance(covariance, CovarianceFrame.RIC),
    radius as Kilometers,
  );
};

const relativeError = (row: PublishedPcCase): number => Math.abs(calculatePc(row) / row[14] - 1);

describe('2D probability of collision against NASA CARA', () => {
  it.each(ALFANO_2009_CASES)('%s is within 1e-3, the tolerance of NASA\'s own test', (...row) => {
    expect(relativeError(row)).toBeLessThan(1e-3);
  });

  const measurable = CARA_MESSAGE_CASES.filter((row) => row[14] >= PC_NEGLIGIBLE);

  it('has 50 messages with a Pc that we calculate, and returns 0 for the 3 below our limit', () => {
    expect(measurable).toHaveLength(50);
    for (const row of CARA_MESSAGE_CASES.filter((message) => message[14] < PC_NEGLIGIBLE)) {
      expect(calculatePc(row)).toBe(0);
    }
  });

  it.each(measurable)('message %s is within 1e-7', (...row) => {
    expect(relativeError(row)).toBeLessThan(1e-7);
  });
});
