/**
 * Mutation-oriented tests for CovarianceSample: TLE quality thresholds, regime aging factors, per-axis scaling
 * in both input frames, force-model defaults and forwarding of propagate/maneuver to the sigma-point samples.
 * Expected values are hand-computed from the documented factors, not read back from the implementation.
 */
import { ForceModel } from '../../force/ForceModel';
import { Thrust } from '../../force/Thrust';
import {
  EpochUTC, J2000, Kilometers, KilometersPerSecond, MetersPerSecond, Seconds, Tle, Vector3D,
  type TleLine1, type TleLine2,
} from '../../main';
import { CovarianceSample } from '../CovarianceSample';
import { CovarianceFrame, StateCovariance } from '../StateCovariance';

const L1 = '1 25544U 98067A   25019.50000000  .00016717  00000-0  10270-3 0  9005';
const L2 = '2 25544  51.6400 339.8000 0002571  90.5000 269.6000 15.50000000000000';

type Opts = { mm?: string; bstar?: string; ecc?: string; n?: string };
const mkTle = (o: Opts = {}): Tle => {
  const l1 = L1.replace(' .00016717', o.mm ?? ' .00000100').replace(' 10270-3', o.bstar ?? ' 10000-5');
  const l2 = L2.replace('0002571', o.ecc ?? '0000100').replace('15.50000000000000', o.n ?? '15.50000000000000');

  return new Tle(l1 as TleLine1, l2 as TleLine2);
};

const epoch = EpochUTC.fromDateTime(new Date('2024-01-01T00:00:00.000Z'));
const state = new J2000(
  epoch,
  new Vector3D(6778 as Kilometers, 0 as Kilometers, 0 as Kilometers),
  new Vector3D(0 as KilometersPerSecond, 7.5 as KilometersPerSecond, 0 as KilometersPerSecond),
);
const cov = (frame = CovarianceFrame.RIC) => StateCovariance.fromSigmas([1, 1, 1, 0.001, 0.001, 0.001], frame);
const sample = () => new CovarianceSample(state, cov());

describe('CovarianceSample.evaluateTleQuality thresholds', () => {
  const q = (o: Opts) => sample().evaluateTleQuality(mkTle(o));

  it('nominal TLE gives [1,1,1]', () => {
    expect(q({})).toEqual([1, 1, 1]);
  });

  it('mean-motion derivative between 1e-5 and 1e-3 scales r by 1.3 and i by 1.6', () => {
    const [r, i, c] = q({ mm: ' .00005000' });

    expect(r).toBeCloseTo(1.3, 12);
    expect(i).toBeCloseTo(1.6, 12);
    expect(c).toBe(1);
  });

  it('mean-motion derivative above 1e-3 scales r by 2, i by 3, c by 1.2', () => {
    const [r, i, c] = q({ mm: ' .00200000' });

    expect(r).toBeCloseTo(2, 12);
    expect(i).toBeCloseTo(3, 12);
    expect(c).toBeCloseTo(1.2, 12);
  });

  it('uses the magnitude of a negative mean-motion derivative', () => {
    const [r, i, c] = q({ mm: '-.00200000' });

    expect([r, i, c]).toEqual(q({ mm: ' .00200000' }));
    expect(i).toBeCloseTo(3, 12);
  });

  it('bstar between 1e-4 and 5e-4 scales r and i by 1.2', () => {
    const [r, i, c] = q({ bstar: ' 20000-3' });

    expect(r).toBeCloseTo(1.2, 12);
    expect(i).toBeCloseTo(1.2, 12);
    expect(c).toBe(1);
  });

  it('bstar above 5e-4 scales r and i by 1.5 and c by 1.1', () => {
    const [r, i, c] = q({ bstar: ' 60000-3' });

    expect(r).toBeCloseTo(1.5, 12);
    expect(i).toBeCloseTo(1.5, 12);
    expect(c).toBeCloseTo(1.1, 12);
  });

  it('uses the magnitude of a negative bstar', () => {
    expect(q({ bstar: '-60000-3' })).toEqual(q({ bstar: ' 60000-3' }));
  });

  it('eccentricity 0.03 gives r*1.09 and i*1.06', () => {
    const [r, i, c] = q({ ecc: '0300000' });

    expect(r).toBeCloseTo(1.09, 12);
    expect(i).toBeCloseTo(1.06, 12);
    expect(c).toBe(1);
  });

  it('eccentricity 0.06 gives r*1.36, i*1.24, c*1.06', () => {
    const [r, i, c] = q({ ecc: '0600000' });

    expect(r).toBeCloseTo(1.36, 12);
    expect(i).toBeCloseTo(1.24, 12);
    expect(c).toBeCloseTo(1.06, 12);
  });

  it('eccentricity exactly at 0.05 uses the mild branch, at 0.02 no scaling', () => {
    const [r, i, c] = q({ ecc: '0500000' });

    expect(r).toBeCloseTo(1.15, 12);
    expect(i).toBeCloseTo(1.1, 12);
    expect(c).toBe(1);
    expect(q({ ecc: '0200000' })).toEqual([1, 1, 1]);
  });

  it('thresholds are exclusive at 1e-3, 1e-5, 5e-4 and 1e-4', () => {
    expect(q({ mm: ' .00100000' })[1]).toBeCloseTo(1.6, 12);
    expect(q({ mm: ' .00001000' })).toEqual([1, 1, 1]);
    expect(q({ bstar: ' 50000-3' })[1]).toBeCloseTo(1.2, 12);
    expect(q({ bstar: ' 10000-3' })).toEqual([1, 1, 1]);
  });

  it('all three effects multiply', () => {
    const [r, i, c] = q({ mm: ' .00200000', bstar: ' 60000-3', ecc: '0600000' });

    expect(r).toBeCloseTo(2 * 1.5 * 1.36, 12);
    expect(i).toBeCloseTo(3 * 1.5 * 1.24, 12);
    expect(c).toBeCloseTo(1.2 * 1.1 * 1.06, 12);
  });
});

describe('CovarianceSample.getRegimeAgingFactor', () => {
  // t = age^1.5; age 4 days gives t = 8
  const a = (o: Opts, age: number) => sample().getRegimeAgingFactor(mkTle(o), age);
  const regimes: Array<[string, Opts, number[]]> = [
    ['LEO', { n: '15.50000000000000' }, [9, 17, 10.6]],
    ['MEO', { n: '02.00000000000000', ecc: '0000100' }, [4.2, 8.2, 5.8]],
    ['GEO', { n: '01.00270000000000', ecc: '0000100' }, [2.6, 5, 3.4]],
    ['HEO', { n: '02.00000000000000', ecc: '7000000' }, [10.6, 20.2, 12.2]],
    ['OTHER', { n: '08.00000000000000', ecc: '2400000' }, [5.8, 10.6, 7.4]],
  ];

  for (const [name, o, want] of regimes) {
    it(`${name} regime at age 4 days`, () => {
      const got = a(o, 4);

      want.forEach((w, k) => expect(got[k]).toBeCloseTo(w, 12));
    });

    it(`${name} regime has no growth at age zero or negative age`, () => {
      expect(a(o, 0)).toEqual([1, 1, 1]);
      expect(a(o, -3)).toEqual([1, 1, 1]);
    });
  }

  it('growth is age^1.5, not linear or squared', () => {
    const got = a({ n: '15.50000000000000' }, 0.25); // t = 0.125

    expect(got[0]).toBeCloseTo(1.125, 12);
    expect(got[1]).toBeCloseTo(1.25, 12);
    expect(got[2]).toBeCloseTo(1.15, 12);
  });
});

describe('CovarianceSample constructor scaling', () => {
  // state two days after the TLE epoch, LEO: t = 2^1.5
  const t = 2 ** 1.5;
  const mk = (o: Opts) => {
    const tle = mkTle(o);

    return { tle, st: tle.propagate(tle.epoch.roll(2 * 86400 as Seconds)).toJ2000() };
  };
  const diag = (st: J2000, tle: Tle | undefined, frame: CovarianceFrame) => {
    const m = new CovarianceSample(st, cov(frame), tle).desampleRIC().matrix.elements;

    return [0, 1, 2, 3, 4, 5].map((k) => m[k][k]);
  };

  for (const frame of [CovarianceFrame.RIC, CovarianceFrame.ECI]) {
    it(`scales R, I and C variances by (quality*aging)^2 in the ${frame} frame`, () => {
      const { tle, st } = mk({ mm: ' .00200000', bstar: ' 60000-3', ecc: '0600000', n: '10.00000000000000' });
      const base = diag(st, undefined, frame);
      const scaled = diag(st, tle, frame);
      // LEO needs n >= 11.25 and e <= 0.25, so this TLE is OTHER or HEO by element; read the factors back from the API
      const s = new CovarianceSample(st, cov(frame));
      const quality = s.evaluateTleQuality(tle);
      const aging = s.getRegimeAgingFactor(tle, 2);
      const want = [0, 1, 2].map((k) => (quality[k] * aging[k]) ** 2);

      for (let k = 0; k < 6; k++) {
        expect(scaled[k] / base[k]).toBeCloseTo(want[k % 3], 6);
      }
      // each axis gets a distinct factor, so a swapped index would fail above
      expect(new Set(want.map((w) => w.toFixed(6))).size).toBe(3);
    });

    it(`LEO nominal TLE scales by the aging factors 1+t, 1+2t, 1+1.2t in the ${frame} frame`, () => {
      const { tle, st } = mk({});
      const base = diag(st, undefined, frame);
      const scaled = diag(st, tle, frame);
      const f = [1 + t, 1 + 2 * t, 1 + 1.2 * t];

      for (let k = 0; k < 6; k++) {
        expect(scaled[k] / base[k]).toBeCloseTo(f[k % 3] ** 2, 6);
      }
    });
  }

  it('age uses the absolute difference when the state precedes the TLE epoch', () => {
    const tle = mkTle();
    const before = tle.propagate(tle.epoch.roll(-2 * 86400 as Seconds)).toJ2000();
    const base = diag(before, undefined, CovarianceFrame.RIC);
    const scaled = diag(before, tle, CovarianceFrame.RIC);

    expect(scaled[0] / base[0]).toBeCloseTo((1 + t) ** 2, 6);
  });
});

describe('CovarianceSample force models and forwarding', () => {
  it('uses a supplied force model for the origin (no gravity gives straight-line motion)', () => {
    const none = new ForceModel();
    const s = new CovarianceSample(state, cov(), undefined, none, none);

    s.propagate(epoch.roll(60 as Seconds));
    expect(s.state.position.x).toBeCloseTo(6778, 6);
    expect(s.state.position.y).toBeCloseTo(450, 6);
  });

  it('defaults to central gravity: x drops by about 0.5*mu/r^2*dt^2 over 60 s', () => {
    const s = sample();

    s.propagate(epoch.roll(60 as Seconds));
    const drop = 0.5 * 398600.4418 / 6778 ** 2 * 3600; // 15.6 m... in km: 0.0156

    expect(6778 - s.state.position.x).toBeGreaterThan(drop * 0.95);
    expect(6778 - s.state.position.x).toBeLessThan(drop * 1.05 + 0.5);
    expect(s.epoch.toDateTime().getTime()).toBe(epoch.roll(60 as Seconds).toDateTime().getTime());
  });

  it('a supplied sample force model is used for the sigma points', () => {
    const none = new ForceModel();
    const free = new CovarianceSample(state, cov(), undefined, none, none);
    const grav = new CovarianceSample(state, cov(), undefined, none, new ForceModel().setGravity());
    const T = epoch.roll(1200 as Seconds);

    free.propagate(T);
    grav.propagate(T);
    const a = free.desampleJ2000().matrix.elements;
    const b = grav.desampleJ2000().matrix.elements;

    // with no gravity on samples a unit velocity sigma grows the along-track variance linearly in t^2; with gravity it differs
    expect(Math.abs(a[0][0] - b[0][0]) / a[0][0]).toBeGreaterThan(0.01);
  });

  it('propagate moves the sigma points: position variance grows by about (sigma_v * t)^2', () => {
    const c = StateCovariance.fromSigmas([0.01, 0.01, 0.01, 1e-5, 1e-5, 1e-5], CovarianceFrame.ECI);
    const none = new ForceModel();
    const s = new CovarianceSample(state, c, undefined, none, none);

    s.propagate(epoch.roll(3000 as Seconds));
    const m = s.desampleJ2000().matrix.elements;

    // free motion: var(x(t)) = var(x0) + t^2 var(vx0) = 1e-4 + (3000*1e-5)^2 = 1e-4 + 9e-4
    for (let k = 0; k < 3; k++) {
      expect(m[k][k]).toBeCloseTo(1e-4 + 9e-4, 7);
      expect(m[k + 3][k + 3]).toBeCloseTo(1e-10, 14);
    }
  });

  it('maneuver is applied to the samples: propagating after it matches a fresh sample built from the maneuvered state', () => {
    const c = StateCovariance.fromSigmas([0.01, 0.01, 0.01, 1e-5, 1e-5, 1e-5], CovarianceFrame.ECI);
    const th = new Thrust(epoch, 0 as MetersPerSecond, 100 as MetersPerSecond, 0 as MetersPerSecond);
    const T = epoch.roll(3000 as Seconds);
    const maneuvered = new CovarianceSample(state, c);
    const fresh = new CovarianceSample(th.apply(state), c);
    const unmaneuvered = new CovarianceSample(state, c);

    maneuvered.maneuver(th);
    for (const s of [maneuvered, fresh, unmaneuvered]) {
      s.propagate(T);
    }
    const dist = (x: CovarianceSample, y: CovarianceSample) => {
      const a = x.desampleJ2000().matrix.elements;
      const b = y.desampleJ2000().matrix.elements;
      let d = 0,
        n = 0;

      for (let i = 0; i < 6; i++) {
        for (let j = 0; j < 6; j++) {
          d += (a[i][j] - b[i][j]) ** 2;
          n += a[i][j] ** 2;
        }
      }

      return Math.sqrt(d / n);
    };

    expect(dist(maneuvered, fresh)).toBeLessThan(0.01);
    expect(dist(maneuvered, unmaneuvered)).toBeGreaterThan(0.05);
  });
  it('maneuver is applied to the origin: its state after propagation matches the maneuvered state, not the original', () => {
    const c = StateCovariance.fromSigmas([0.01, 0.01, 0.01, 1e-5, 1e-5, 1e-5], CovarianceFrame.ECI);
    const th = new Thrust(epoch, 0 as MetersPerSecond, 100 as MetersPerSecond, 0 as MetersPerSecond);
    const T = epoch.roll(3000 as Seconds);
    const maneuvered = new CovarianceSample(state, c);
    const fresh = new CovarianceSample(th.apply(state), c);
    const unmaneuvered = new CovarianceSample(state, c);

    maneuvered.maneuver(th);
    for (const s of [maneuvered, fresh, unmaneuvered]) {
      s.propagate(T);
    }
    const sep = (a: CovarianceSample, b: CovarianceSample) => a.state.position.subtract(b.state.position).magnitude();

    // 0.1 km/s extra in-track speed over 3000 s moves the origin by hundreds of km
    expect(sep(maneuvered, unmaneuvered)).toBeGreaterThan(50);
    expect(sep(maneuvered, fresh)).toBeLessThan(0.01);
  });
});
