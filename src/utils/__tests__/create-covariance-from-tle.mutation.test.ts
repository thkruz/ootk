import { CovarianceFrame } from '../../covariance/StateCovariance';
import {
  cappedScreeningCovarianceFromTle,
  createCovarianceFromTle,
  createSampleCovarianceFromTle,
} from '../create-covariance-from-tle';

const L1 = '1 25544U 98067A   21001.00000000  .00002182  00000-0  41420-4 0  9990';
const L2 = '2 25544  51.6461 339.8014 0002571  34.5857 120.4689 15.48919393265019';

const diag = (m: number[][]) => m.map((row, i) => row[i]);

describe('createCovarianceFromTle diagonal', () => {
  it('has variances (1 km)^2 and (0.001 km/s)^2 at scale 1', () => {
    const d = diag(createCovarianceFromTle(L1, L2).matrix.elements);

    for (let i = 0; i < 3; i++) {
      expect(d[i]).toBeCloseTo(1, 12);
      expect(d[i + 3]).toBeCloseTo(1e-6, 18);
    }
  });

  it('scales sigmas (not variances) by sigmaScale', () => {
    const d = diag(createCovarianceFromTle(L1, L2, CovarianceFrame.ECI, 3).matrix.elements);

    for (let i = 0; i < 3; i++) {
      expect(d[i]).toBeCloseTo(9, 12);
      expect(d[i + 3]).toBeCloseTo(9e-6, 17);
    }
  });
});

describe('createSampleCovarianceFromTle frame seeds', () => {
  // The seed sigma ratios are what the frame choice selects; the sampler rescales absolute values.
  it('RIC output keeps the RIC seed pattern: in-track far larger than radial and cross-track', () => {
    const d = diag(createSampleCovarianceFromTle(L1, L2, CovarianceFrame.RIC).matrix.elements);

    expect(d[1] / d[0]).toBeGreaterThan(50); // seed ratio (1 / 0.12)^2 = 69
    expect(d[1] / d[2]).toBeGreaterThan(50); // seed ratio (1 / 0.1)^2 = 100
    expect(d[2]).toBeLessThan(d[1] / 50);
  });

  it('ECI output keeps the equal ECI seed sigmas: the three position variances are comparable', () => {
    const d = diag(createSampleCovarianceFromTle(L1, L2, CovarianceFrame.ECI).matrix.elements);
    const pos = [d[0], d[1], d[2]];

    expect(Math.max(...pos) / Math.min(...pos)).toBeLessThan(3);
  });

  it('velocity variances are 1e-6 of position variances in both frames (seed velocity sigma = sigma / 1000)', () => {
    for (const f of [CovarianceFrame.RIC, CovarianceFrame.ECI]) {
      const d = diag(createSampleCovarianceFromTle(L1, L2, f).matrix.elements);

      for (let i = 0; i < 3; i++) {
        expect(d[i + 3] / d[i]).toBeCloseTo(1e-6, 9);
      }
    }
  });
});

describe('cappedScreeningCovarianceFromTle degenerate diagonal', () => {
  const caps: [number, number, number] = [2, 3, 4];
  const expectFallback = (m: number[][]) => {
    expect(diag(m)).toEqual([4, 9, 16, 4e-6, 9e-6, 16e-6].map((v) => expect.closeTo(v, 15)));
    expect(m[0][1]).toBe(0);
  };

  it('falls back when the confidence level is 0 (zero sigma)', () => {
    expectFallback(cappedScreeningCovarianceFromTle(L1, L2, 0, caps).matrix.elements);
  });

  it('falls back when the confidence level is infinite', () => {
    expectFallback(cappedScreeningCovarianceFromTle(L1, L2, Infinity, caps).matrix.elements);
  });

  it('falls back when the confidence level is NaN', () => {
    expectFallback(cappedScreeningCovarianceFromTle(L1, L2, NaN, caps).matrix.elements);
  });

  it('does not fall back for a small positive confidence level', () => {
    const m = cappedScreeningCovarianceFromTle(L1, L2, 1, [100, 100, 100]).matrix.elements;

    expect(m[0][0]).toBeGreaterThan(0);
    expect(m[1][1]).toBeLessThan(100 * 100);
    expect(m[3][3]).toBeLessThan(1e-3);
  });
});
