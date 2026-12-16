/**
 * @file Mutation-strengthening tests for BatchLeastSquaresOD / BatchLeastSquaresResult.
 */
import { ClassicalElements, DEG2RAD, Degrees, J2000, Kilometers, KilometersPerSecond, RadecTopocentric, Radians, Seconds, Vector3D } from '@src/main';
import { GroundStation } from '../../objects/GroundStation';
import { ObservationOptical } from '@src/observation/ObservationOptical';
import { BatchLeastSquaresOD } from '@src/orbit-determination/BatchLeastSquaresOD';
import { BatchLeastSquaresResult } from '@src/orbit-determination/BatchLeastSquaresResult';
import { SingularMatrixError } from '@src/operations/SingularMatrixError';
import { KeplerPropagator } from '@src/propagator/KeplerPropagator';
import { RungeKutta89Propagator } from '@src/propagator/RungeKutta89Propagator';
import { ForceModel } from '@src/force/ForceModel';
import { EpochUTC } from '@src/time';

const start = EpochUTC.fromDateTimeString('2024-01-01T12:00:00.000Z');
const prop = new KeplerPropagator(new ClassicalElements({
  epoch: start,
  semimajorAxis: 6778 as Kilometers,
  eccentricity: 0.0001,
  inclination: 51.6 * DEG2RAD as Radians,
  argPerigee: 90 * DEG2RAD as Radians,
  rightAscension: 45 * DEG2RAD as Radians,
  trueAnomaly: 0 as Radians,
}));
const sensor = new GroundStation({ lat: 41.75 as Degrees, lon: -70.54 as Degrees, alt: 0.1 as Kilometers });
const epochs = Array.from({ length: 8 }, (_, i) => start.roll((30 * i) as Seconds));
const truth = prop.propagate(start);

function obsAt(e: EpochUTC, raBias = 0) {
  const site = sensor.toJ2000(e.toDateTime());
  const rd = RadecTopocentric.fromStateVector(prop.propagate(e), site);
  const biased = raBias === 0 ? rd : new RadecTopocentric(rd.epoch, (rd.rightAscension + raBias) as Radians, rd.declination, rd.range);

  return new ObservationOptical(site, biased);
}
const perturbed = new J2000(
  start,
  new Vector3D((truth.position.x + 1) as Kilometers, (truth.position.y + 0.5) as Kilometers, (truth.position.z - 0.3) as Kilometers),
  new Vector3D((truth.velocity.x + 0.001) as KilometersPerSecond, (truth.velocity.y - 0.0005) as KilometersPerSecond, (truth.velocity.z + 0.0003) as KilometersPerSecond),
);

describe('BatchLeastSquaresOD mutation', () => {
  it('sorts a copy of the observations by epoch and solves at the earliest epoch', () => {
    const obs = epochs.map((e) => obsAt(e));
    const shuffled = [obs[5], obs[2], obs[7], obs[0], obs[3], obs[6], obs[1], obs[4]];
    const before = [...shuffled];
    const od = new BatchLeastSquaresOD(shuffled, perturbed);

    expect(shuffled).toEqual(before);
    expect(shuffled[0]).toBe(obs[5]);
    const r = od.solve({ tolerance: 1e-6 });
    const sorted = new BatchLeastSquaresOD(obs, perturbed).solve({ tolerance: 1e-6 });

    expect(r.state.epoch.posix).toBe(start.posix);
    expect(r.state.position.distance(sorted.state.position)).toBeLessThan(1e-9);
    expect(r.state.position.distance(truth.position)).toBeLessThan(0.05);
    expect(r.converged).toBe(true);
  });

  it('does not print unless asked; prints one numbered line per iteration when asked', () => {
    const obs = epochs.map((e) => obsAt(e));
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    new BatchLeastSquaresOD(obs, perturbed).solve({ tolerance: 1e-6 });
    expect(log).not.toHaveBeenCalled();

    new BatchLeastSquaresOD(obs, perturbed).solve({ tolerance: -1, maxIter: 3, printIter: true });
    const lines = log.mock.calls.map((c) => String(c[0]));

    log.mockRestore();
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^1: rms=[0-9.e+-]+ x=/u);
    expect(lines[1]).toMatch(/^2: rms=/u);
    expect(lines[2]).toMatch(/^3: rms=/u);
  });

  it('applies exactly maxIter steps when the tolerance cannot be met and reports not converged', () => {
    const obs = epochs.map((e) => obsAt(e));
    const od = new BatchLeastSquaresOD(obs, perturbed);
    const one = od.solve({ tolerance: -1, maxIter: 1 });
    const many = new BatchLeastSquaresOD(obs, perturbed).solve({ tolerance: -1, maxIter: 6 });

    expect(one.converged).toBe(false);
    expect(many.converged).toBe(false);
    // one Gauss-Newton step from a 1 km error improves but is not yet at the noise-free solution
    expect(one.state.position.distance(truth.position)).toBeLessThan(perturbed.position.distance(truth.position));
    expect(many.state.position.distance(truth.position)).toBeLessThan(0.01);
    expect(many.rms).toBeLessThan(one.rms);
  });

  it('maxIter 0 evaluates the apriori once: rms is sqrt(mean of r^T W r) over all measurements', () => {
    const bias = 2e-4;
    const obs = epochs.map((e) => obsAt(e, bias));
    const od = new BatchLeastSquaresOD(obs, truth);
    const r = od.solve({ maxIter: 0 });
    let sum = 0;
    let n = 0;
    const p = new RungeKutta89Propagator(truth, new ForceModel().setGravity());

    for (const ob of obs) {
      const res = ob.residual(p);

      sum += res.transpose().multiply(ob.noise).multiply(res).elements[0][0];
      n += ob.noise.rows;
    }
    expect(n).toBe(16);
    expect(r.converged).toBe(false);
    expect(r.rms).toBeCloseTo(Math.sqrt(sum / n), 6);
    expect(r.rms).toBeGreaterThan(0.5);
  });

  it('result holds a 6x6 symmetric covariance with positive variances', () => {
    const obs = epochs.map((e) => obsAt(e, 1e-5));
    const r = new BatchLeastSquaresOD(obs, perturbed).solve({ tolerance: 1e-6 });
    const m = r.covariance.matrix.elements;

    expect(m).toHaveLength(6);
    for (let i = 0; i < 6; i++) {
      expect(m[i][i]).toBeGreaterThan(0);
      for (let j = 0; j < i; j++) {
        expect(Math.abs(m[i][j] - m[j][i])).toBeLessThanOrEqual(1e-6 * Math.sqrt(m[i][i] * m[j][j]));
      }
    }
  });

  it('a single observation cannot determine six states: SingularMatrixError naming the cause', () => {
    const od = new BatchLeastSquaresOD([obsAt(epochs[0])], perturbed);

    expect(() => od.solve()).toThrow(SingularMatrixError);
    expect(() => od.solve({ maxIter: 0 })).toThrow('BatchLeastSquaresOD: the normal matrix A^T W A is singular; the observations do not determine all six state components (too few observations or degenerate geometry)');
  });

  it('with no force model supplied, the default is two-body gravity (matches an explicit one)', () => {
    const obs = epochs.map((e) => obsAt(e));
    const a = new BatchLeastSquaresOD(obs, perturbed).solve({ tolerance: 1e-6 });
    const b = new BatchLeastSquaresOD(obs, perturbed, new ForceModel().setGravity()).solve({ tolerance: 1e-6 });

    expect(a.state.position.distance(b.state.position)).toBeLessThan(1e-9);
  });

  it('BatchLeastSquaresResult defaults converged to false and keeps its fields', () => {
    const cov = new BatchLeastSquaresOD(epochs.map((e) => obsAt(e)), perturbed).solve({ tolerance: 1e-6 }).covariance;
    const r = new BatchLeastSquaresResult(truth, cov, 0.5);

    expect(r.converged).toBe(false);
    expect(r.rms).toBe(0.5);
    expect(r.state).toBe(truth);
    expect(r.covariance).toBe(cov);
    expect(new BatchLeastSquaresResult(truth, cov, 0.5, true).converged).toBe(true);
  });
});
