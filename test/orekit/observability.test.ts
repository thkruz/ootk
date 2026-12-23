import { describe, expect, it } from 'vitest';
import {
  BatchLeastSquaresOD, CovarianceFrame, EpochUTC, ITRF, J2000, Kilometers, KilometersPerSecond, LevenbergMarquardtOD,
  Matrix, ObservationOptical, ObservationRadar, OrbitFitObservability, RadecTopocentric, Radians, RAE, Seconds,
  StateCovariance, Vector3D,
} from '../../src/main';

// Orekit 14 CartesianOrbit.shiftedBy, two-body GEO at 42164 km, nine observations with unequal weights.
// The same deterministic noise prescription as GenerateEstimation.java, sampled every 15 seconds.
const epoch = EpochUTC.fromDateTimeString('2024-04-09T12:00:00Z');
const seed = new J2000(epoch,
  new Vector3D(-31371553.850325655 / 1000, 28160333.073966406 / 1000, 209213.31048827936 / 1000) as Vector3D<Kilometers>,
  new Vector3D(-2053.6432338262143 / 1000, -2289.262247818341 / 1000, 7.4953591534801385 / 1000) as Vector3D<KilometersPerSecond>);
const sites = Array.from({ length: 9 }, (_, i) => new ITRF(epoch.roll(i * 15 as Seconds),
  new Vector3D(6378.137 * Math.cos(2.06), 6378.137 * Math.sin(2.06), 0) as Vector3D<Kilometers>,
  new Vector3D(0, 0, 0) as Vector3D<KilometersPerSecond>).toJ2000());

describe('orbit fit observability', () => {
  it('flags a converged optical fit with almost no range information', () => {
    const track = [
      [2.4167745933021196, 0.005541332108791898],
      [2.417872628997424, 0.00552400666178785],
      [2.4189498473746984, 0.00551919742467864],
      [2.420053353285692, 0.005547307339437921],
      [2.4211559929288176, 0.005533349885785716],
      [2.422233156140627, 0.005525859115976277],
      [2.4233321004740738, 0.005552653233320195],
      [2.4244390619234, 0.005542609186786452],
      [2.4255167321213067, 0.005532767770656321],
    ].map(([ra, dec], i) => {
      const sigma = (i % 3 === 0 ? 2e-5 : 1e-5) as Radians;

      return new ObservationOptical(sites[i], new RadecTopocentric(sites[i].epoch, ra as Radians, dec as Radians),
        ObservationOptical.noiseFromSigmas(sigma, sigma));
    });
    const fit = new LevenbergMarquardtOD(track, seed).solve();

    expect(fit.converged).toBe(true);
    expect(fit.rms).toBeLessThan(1);
    expect(fit.observability.weaklyConstrained).toBe(true);
    expect(fit.observability.specificEnergyKm2PerSec2).toBeGreaterThan(0);
    expect(fit.observability.seedDisplacementKm).toBeGreaterThan(1e5);
    expect(fit.observability.seedVelocityChangeKmPerSec).toBeGreaterThan(10);
  });

  for (const Solver of [BatchLeastSquaresOD, LevenbergMarquardtOD]) {
    it(`${Solver.name} resolves the same arc with radar`, () => {
      const track = [
        [35786454.49277976, 1.4851811083492341, 1.5265839668484003],
        [35786439.249246486, 1.4849694866423937, 1.5264627227891887],
        [35786446.14223196, 1.485075817817793, 1.5265487408969458],
        [35786453.135915205, 1.4848853904100925, 1.5264115210685787],
        [35786444.746712156, 1.4850346016924716, 1.526551460261283],
        [35786461.82301209, 1.4849169164690623, 1.5264543685739826],
        [35786431.664193645, 1.485035512842127, 1.5266022621451216],
        [35786472.80708055, 1.4848937834375853, 1.5264525826750606],
        [35786442.79642754, 1.4849484627733038, 1.526552091585729],
      ].map(([range, az, el], i) => {
        const scale = i % 3 === 0 ? 2 : 1;
        const noise = ObservationRadar.noiseFromSigmas(0.035 * scale as Kilometers,
          7e-5 * scale as Radians, 5e-5 * scale as Radians);

        return new ObservationRadar(sites[i],
          new RAE(sites[i].epoch, range / 1000 as Kilometers, az as Radians, el as Radians), noise);
      });
      const fit = new Solver(track, seed).solve();

      expect(fit.converged).toBe(true);
      expect(fit.observability.weaklyConstrained).toBe(false);
      // SciPy DOP853, block Frobenius norms of the SVD pseudoinverse of the weighted Jacobian.
      expect(fit.observability.positionSigmaKm).toBeCloseTo(1.358408, 4);
      expect(fit.observability.velocitySigmaKmPerSec).toBeCloseTo(0.01800021, 6);
      expect(fit.observability.specificEnergyKm2PerSec2).toBeCloseTo(-4.732075, 4);
      expect(fit.observability.seedDisplacementKm).toBeCloseTo(2.45438, 3);
    });
  }

  it('distinguishes very large uncertainty from an invalid inverse normal matrix', () => {
    const p = Matrix.identity(6);
    const covariance = new StateCovariance(p, CovarianceFrame.ECI);

    p.elements[3][3] = 100;
    const weak = new OrbitFitObservability(seed, covariance);

    expect(weak.velocitySigmaKmPerSec).toBeCloseTo(Math.sqrt(102));
    expect(weak.weaklyConstrained).toBe(true);
    p.elements[3][3] = -1;
    const invalid = new OrbitFitObservability(seed, covariance);

    expect(invalid.velocitySigmaKmPerSec).toBeNull();
    expect(invalid.weaklyConstrained).toBe(true);
  });
});
