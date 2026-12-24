import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BatchLeastSquaresOD, ConjunctionAssessment, CovarianceFrame, CovarianceSample, EpochUTC, ITRF, J2000, Kilometers,
  KilometersPerSecond, LevenbergMarquardtOD, Matrix, ObservationOptical, ObservationRadar, RadecTopocentric, Radians,
  RAE, Seconds, StateCovariance, Vector3D,
} from '../../src/main';

interface Fit {
  kind: string;
  y: number[];
  w: number[];
  b: number[];
  r: number;
  C: number[][];
  F: number[][];
}

const data: {
  cov: { t: Seconds; x: number[]; p: number[][]; y: number[][] }[];
  seed: number[];
  dt: number;
  fits: Fit[];
  filtered: number[];
  combined: number[][];
} = JSON.parse(readFileSync(new URL('./estimation.json', import.meta.url), 'utf8'));
const epoch = EpochUTC.fromDateTimeString('2024-04-09T12:00:00Z');
const fromSI = (x: number[]) => new J2000(epoch,
  new Vector3D(x[0] / 1000, x[1] / 1000, x[2] / 1000) as Vector3D<Kilometers>,
  new Vector3D(x[3] / 1000, x[4] / 1000, x[5] / 1000) as Vector3D<KilometersPerSecond>);

// Scale each block separately so position variance cannot hide a velocity or correlation error.
function checkBlocks(actual: StateCovariance, expected: number[][], limit: number) {
  for (const i of [0, 3]) {
    for (const j of [0, 3]) {
      const block = (a: number[][]) => a.slice(i, i + 3).flatMap((row) => row.slice(j, j + 3));
      const reference = block(expected);
      const delta = block(actual.matrix.elements).map((v, k) => v * 1e6 - reference[k]);

      expect(Math.hypot(...delta) / Math.hypot(...reference)).toBeLessThan(limit);
    }
  }
}

function observations({ kind, y, w }: Fit) {
  let m = 0;

  return Array.from({ length: 21 }, (_, i) => {
    const t = epoch.roll(i * data.dt as Seconds);
    const site = new ITRF(t, new Vector3D(6378.137, 0, 0) as Vector3D<Kilometers>,
      new Vector3D(0, 0, 0) as Vector3D<KilometersPerSecond>).toJ2000();

    if (kind === 'optical' || (kind === 'mixed' && i % 2 === 0)) {
      m += 2;

      return new ObservationOptical(site, new RadecTopocentric(t, y[m - 2] as Radians, y[m - 1] as Radians),
        ObservationOptical.noiseFromSigmas(w[m - 2] as Radians, w[m - 1] as Radians));
    }
    m += 3;

    return new ObservationRadar(site, new RAE(t, y[m - 3] / 1000 as Kilometers, y[m - 2] as Radians, y[m - 1] as Radians),
      ObservationRadar.noiseFromSigmas(w[m - 3] / 1000 as Kilometers, w[m - 2] as Radians, w[m - 1] as Radians));
  });
}

describe('Orekit 14 Cartesian covariance and weighted estimation', () => {
  for (const { t, x, p, y } of data.cov) {
    it(`propagates correlated ECI uncertainty by ${t} s`, () => {
      const sample = new CovarianceSample(fromSI(x), new StateCovariance(new Matrix(p).scale(1e-6), CovarianceFrame.ECI));

      sample.propagate(epoch.roll(t));
      checkBlocks(sample.desampleJ2000(), y, 1e-6);
    });
  }

  it('propagates state covariances by default and never reuses samples after opting out', () => {
    const { x, p, t } = data.cov[0];
    const covariance = new StateCovariance(new Matrix(p).scale(1e-6), CovarianceFrame.ECI);
    const primary = { state: fromSI(x), radius: 0.01 as Kilometers, covariance };
    const secondary = { ...primary, state: fromSI(x.map((a, i) => a + [100, 10, 10, 0, 1, 0][i])) };
    const assessment = new ConjunctionAssessment(primary, secondary);
    const window = { startTime: epoch.roll(t), endTime: epoch.roll(t) };
    const auto = assessment.assess(window);
    const on = assessment.assess({ ...window, propagateCovariance: true });
    const off = assessment.assess({ ...window, propagateCovariance: false });

    expect(off.primaryCovariance).toBe(covariance);
    expect(auto.combinedCovariance).toEqual(on.combinedCovariance);
    checkBlocks(auto.combinedCovariance!, data.combined, 1e-6);
  });

  for (const Solver of [BatchLeastSquaresOD, LevenbergMarquardtOD]) {
    for (const fit of data.fits) {
      it(`${Solver.name} matches the noisy ${fit.kind} fit and its one-hour covariance`, () => {
        const result = new Solver(observations(fit), fromSI(data.seed)).solve();
        const expected = fromSI(fit.b);

        expect(result.converged).toBe(true);
        expect(result.state.position.distance(expected.position)).toBeLessThan(2e-5);
        expect(result.state.velocity.distance(expected.velocity)).toBeLessThan(5e-9);
        expect(result.rms).toBeCloseTo(fit.r, 7);
        checkBlocks(result.covariance, fit.C, 2e-6);
        const sample = new CovarianceSample(result.state, result.covariance);

        sample.propagate(epoch.roll(3600 as Seconds));
        checkBlocks(sample.desampleJ2000(), fit.F, 2e-6);
      });
    }

    it(`${Solver.name} preserves the initial epoch after rejecting the first sample and protects short tracks`, () => {
      const fit = data.fits[2];
      const y = fit.y.slice();

      y[0] += 20 * fit.w[0];
      const obs = observations({ ...fit, y });
      const result = new Solver(obs, fromSI(data.seed)).solve();
      const short = new Solver(obs.slice(0, 5), fromSI(data.seed)).solve();

      expect(result.converged).toBe(true);
      expect(result.rejectedObservation).toBe(obs[0]);
      expect(result.state.epoch.posix).toBe(epoch.posix);
      expect(short.converged).toBe(true);
      expect(short.rms).toBeGreaterThan(3);
      expect(short.rejectedObservation).toBeUndefined();
    });

    it(`${Solver.name} retains multiple suspect observations and honors the stated noise`, () => {
      const fit = data.fits[2];
      const y = fit.y.slice();
      const w = fit.w.slice();

      y[10] += 20 * w[10];
      w[10] *= 100;
      const downweighted = new Solver(observations({ ...fit, y, w }), fromSI(data.seed)).solve();

      expect(downweighted.converged).toBe(true);
      expect(downweighted.rejectedObservation).toBeUndefined();
      y[30] -= 20 * fit.w[30];
      const multiple = new Solver(observations({ ...fit, y }), fromSI(data.seed)).solve();

      expect(multiple.converged).toBe(true);
      expect(multiple.rejectedObservation).toBeUndefined();
    });

    it(`${Solver.name} rejects an isolated mixed-track outlier and supports an unfiltered solve`, () => {
      const fit = data.fits[2];
      const y = fit.y.slice();

      y[10] += 20 * fit.w[10];
      const obs = observations({ ...fit, y });
      const solver = new Solver(obs, fromSI(data.seed));
      const expected = fromSI(data.filtered);
      const result = solver.solve();

      expect(result.state.position.distance(expected.position)).toBeLessThan(2e-5);
      expect(result.rejectedObservation).toBe(obs[4]);
      expect(solver.solve({ outlierSigma: Infinity }).state.position.distance(expected.position)).toBeGreaterThan(0.1);
    });
  }
});
