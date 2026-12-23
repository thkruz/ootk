/**
 * @file Mutation-strengthening tests for LevenbergMarquardtOD / LevenbergMarquardtResult.
 */
import { ClassicalElements, DEG2RAD, Degrees, J2000, Kilometers, KilometersPerSecond, RadecTopocentric, Radians, Seconds, Vector3D } from '@src/main';
import { GroundStation } from '../../objects/GroundStation';
import { ObservationOptical } from '@src/observation/ObservationOptical';
import { BatchLeastSquaresOD } from '@src/orbit-determination/BatchLeastSquaresOD';
import { LevenbergMarquardtOD } from '@src/orbit-determination/LevenbergMarquardtOD';
import { LevenbergMarquardtResult } from '@src/orbit-determination/LevenbergMarquardtResult';
import { SingularMatrixError } from '@src/operations/SingularMatrixError';
import { KeplerPropagator } from '@src/propagator/KeplerPropagator';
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
const clean = epochs.map((e) => obsAt(e));
// alternating-sign bias: no orbit fits it exactly, so the fit stops at a non-zero RMS floor
const noisy = epochs.map((e, i) => obsAt(e, i % 2 === 0 ? 2e-4 : -2e-4));
const off = (km: number, kms: number) => new J2000(
  start,
  new Vector3D((truth.position.x + km) as Kilometers, (truth.position.y + km / 2) as Kilometers, (truth.position.z - km / 3) as Kilometers),
  new Vector3D((truth.velocity.x + kms) as KilometersPerSecond, (truth.velocity.y - kms / 2) as KilometersPerSecond, (truth.velocity.z + kms / 3) as KilometersPerSecond),
);

/** Run a solve with printIter and return the parsed iteration log. */
function logged(od: LevenbergMarquardtOD, opts: Parameters<LevenbergMarquardtOD['solve']>[0]) {
  const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const result = od.solve({ ...opts, printIter: true });
  const lines = spy.mock.calls.map((c) => String(c[0]));

  spy.mockRestore();
  const rows = lines.map((l) => {
    const m = (/^(\d+): rms=(\S+) lambda=(\S+) x=/u).exec(l);

    expect(m).not.toBeNull();

    return { iter: Number(m![1]), rms: Number(m![2]), lambda: Number(m![3]) };
  });

  return { result, rows };
}

describe('LevenbergMarquardtOD mutation', () => {
  it('prints nothing by default', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    new LevenbergMarquardtOD(clean, off(1, 0.001)).solve();
    const n = spy.mock.calls.length;

    spy.mockRestore();
    expect(n).toBe(0);
  });

  it('logs "0:" for the start then one numbered line per accepted step; lambda shrinks by lambdaFactor', () => {
    const { result, rows } = logged(new LevenbergMarquardtOD(clean, off(1, 0.001)), {});

    expect(result.converged).toBe(true);
    expect(rows).toHaveLength(result.iterations + 1);
    expect(rows.map((r) => r.iter)).toEqual(rows.map((_, i) => i));
    expect(rows[0].lambda).toBeCloseTo(0.01, 12);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i].lambda / rows[i - 1].lambda).toBeCloseTo(0.1, 6);
      expect(rows[i].rms).toBeLessThan(rows[i - 1].rms);
    }
  });

  it('honours lambdaInit and lambdaFactor', () => {
    const { rows } = logged(new LevenbergMarquardtOD(clean, off(1, 0.001)), { lambdaInit: 0.5, lambdaFactor: 4 });

    expect(rows[0].lambda).toBeCloseTo(0.5, 12);
    expect(rows[1].lambda / rows[0].lambda).toBeCloseTo(0.25, 6);
  });

  it('a rejected step raises lambda by lambdaFactor and the next accepted step lowers it again', () => {
    const { result, rows } = logged(new LevenbergMarquardtOD(clean, off(5000, 1)), { lambdaInit: 1e-12 });

    expect(result.converged).toBe(true);
    const ratios = rows.slice(1).map((r, i) => r.lambda / rows[i].lambda);

    // some step was rejected at least once (lambda went up by at least a factor 10 net of the accept)
    expect(ratios.some((q) => q > 1)).toBe(true);
    // every ratio is 10^k for an integer k (each rejection is x10, the accept is /10)
    for (const q of ratios) {
      expect(Math.abs(Math.log10(q) - Math.round(Math.log10(q)))).toBeLessThan(1e-6);
    }
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i].rms).toBeLessThan(rows[i - 1].rms);
    }
  });

  it('maxIterations bounds accepted steps; 0 returns the apriori at the first epoch', () => {
    const none = new LevenbergMarquardtOD(clean, off(1, 0.001)).solve({ maxIterations: 0 });
    const two = new LevenbergMarquardtOD(clean, off(1, 0.001)).solve({ maxIterations: 2 });

    expect(none.iterations).toBe(0);
    expect(none.converged).toBe(false);
    expect(none.state.position.distance(off(1, 0.001).position)).toBeLessThan(1e-6);
    expect(two.iterations).toBe(2);
    expect(two.converged).toBe(false);
    expect(two.rms).toBeLessThan(none.rms);
  });

  it('noiseless data: converges below epsilon and recovers the truth', () => {
    const r = new LevenbergMarquardtOD(clean, off(1, 0.001)).solve();

    expect(r.converged).toBe(true);
    expect(r.rms).toBeLessThan(1e-5);
    expect(r.state.epoch.posix).toBe(start.posix);
    expect(r.state.position.distance(truth.position)).toBeLessThan(0.01);
    expect(r.state.velocity.distance(truth.velocity)).toBeLessThan(1e-5);
    expect(r.iterations).toBeGreaterThan(0);
  });

  it('a looser epsilon stops earlier than a tight one', () => {
    const loose = new LevenbergMarquardtOD(clean, off(1, 0.001)).solve({ epsilon: 1 });
    const tight = new LevenbergMarquardtOD(clean, off(1, 0.001)).solve({ epsilon: 1e-9 });

    expect(loose.converged).toBe(true);
    expect(tight.converged).toBe(true);
    expect(loose.iterations).toBeLessThan(tight.iterations);
    expect(tight.rms).toBeLessThan(loose.rms);
  });

  it('inconsistent data: stops at the least-squares floor, the same RMS batch least squares finds', () => {
    const lm = new LevenbergMarquardtOD(noisy, off(1, 0.001)).solve({ epsilon: 1e-6 });
    const bls = new BatchLeastSquaresOD(noisy, off(1, 0.001)).solve({ tolerance: 1e-9, maxIter: 100 });

    expect(lm.converged).toBe(true);
    expect(lm.rms).toBeGreaterThan(1e-4);
    expect(Math.abs(lm.rms - bls.rms)).toBeLessThan(1e-6);
  });

  it('stops without convergence when damping prevents a representable step', () => {
    // Force the first trial to round back to the starting state. A noisy fit at
    // its floor can also terminate normally if predicted RMS rounds to current RMS.
    const { result, rows } = logged(new LevenbergMarquardtOD(noisy, off(1, 0.001)), {
      epsilon: 0, lambdaInit: 1e25, outlierSigma: Infinity,
    });

    expect(result.converged).toBe(false);
    expect(result.iterations).toBe(1);
    // the loop ended on the damping limit: the last attempted iteration found no accepted step
    expect(rows).toHaveLength(result.iterations);
    expect(result.rms).toBeGreaterThan(1e-4);
  });

  it('sorts a copy of the observations and solves at the earliest epoch', () => {
    const shuffled = [clean[5], clean[2], clean[7], clean[0], clean[3], clean[6], clean[1], clean[4]];
    const copy = [...shuffled];
    const r = new LevenbergMarquardtOD(shuffled, off(1, 0.001)).solve();

    expect(shuffled).toEqual(copy);
    expect(r.state.epoch.posix).toBe(start.posix);
    expect(r.state.position.distance(truth.position)).toBeLessThan(0.01);
  });

  it('default force model equals an explicit two-body gravity model', () => {
    const a = new LevenbergMarquardtOD(clean, off(1, 0.001)).solve();
    const b = new LevenbergMarquardtOD(clean, off(1, 0.001), new ForceModel().setGravity()).solve();

    expect(a.state.position.distance(b.state.position)).toBeLessThan(1e-9);
  });

  it('covariance is 6x6 symmetric with positive variances', () => {
    const m = new LevenbergMarquardtOD(noisy, off(1, 0.001)).solve().covariance.matrix.elements;

    expect(m).toHaveLength(6);
    for (let i = 0; i < 6; i++) {
      expect(m[i][i]).toBeGreaterThan(0);
      for (let j = 0; j < i; j++) {
        expect(Math.abs(m[i][j] - m[j][i])).toBeLessThanOrEqual(1e-6 * Math.sqrt(m[i][i] * m[j][j]));
      }
    }
  });

  it('a single observation cannot determine six states: SingularMatrixError naming the cause', () => {
    const od = new LevenbergMarquardtOD([clean[0]], off(1, 0.001));

    expect(() => od.solve()).toThrow(SingularMatrixError);
    expect(() => od.solve()).toThrow('LevenbergMarquardtOD: the normal matrix J^T W J is singular; the observations do not determine all six state components (too few observations or degenerate geometry)');
  });

  it('LevenbergMarquardtResult keeps its fields', () => {
    const cov = new LevenbergMarquardtOD(clean, off(1, 0.001)).solve().covariance;
    const r = new LevenbergMarquardtResult(truth, cov, 0.25, 7, true);

    expect([r.state, r.covariance, r.rms, r.iterations, r.converged]).toEqual([truth, cov, 0.25, 7, true]);
  });
});
