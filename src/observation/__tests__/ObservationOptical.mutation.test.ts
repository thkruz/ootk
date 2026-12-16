import { vi } from 'vitest';
import {
  DEG2RAD, EpochUTC, ITRF, J2000, Kilometers, KilometersPerSecond, Matrix, ObservationOptical, ObservationRadar, Propagator,
  RAE, RadecTopocentric, Radians, RandomGaussianSource, Vector3D,
} from '../../main';
import { PropagatorPairs } from '../PropagatorPairs';

const TAU = 2 * Math.PI;
const epoch = EpochUTC.fromDateTime(new Date('2024-01-13T03:00:00Z'));
const km = (x: number, y: number, z: number) => new Vector3D(x as Kilometers, y as Kilometers, z as Kilometers);
const kms = (x: number, y: number, z: number) => new Vector3D(x as KilometersPerSecond, y as KilometersPerSecond, z as KilometersPerSecond);
const site = new J2000(epoch, km(4000, 3000, 3500), kms(0, 0, 0));
const target = new J2000(epoch, km(5000, 4500, 4200), kms(-3, 5, 2));
const propOf = (s: J2000) => ({ propagate: () => s }) as unknown as Propagator;
const fixed = propOf(target);
const rho = target.position.subtract(site.position).magnitude();
const truth = RadecTopocentric.fromStateVector(target, site);
const noise2 = new Matrix([[4, 0], [0, 9]]);

describe('ObservationOptical (mutation)', () => {
  it('exposes epoch, site, noise and vector [ra, dec]', () => {
    const o = new ObservationOptical(site, truth, noise2);

    expect(o.epoch).toBe(truth.epoch);
    expect(o.site).toBe(site);
    expect(o.noise).toBe(noise2);
    expect(o.toVector().elements).toEqual([truth.rightAscension, truth.declination]);
  });

  it('default noise is diag(1/sigma^2) with sigma_ra = 0.0037 deg and sigma_dec = 0.003 deg', () => {
    const d = new ObservationOptical(site, truth).noise.elements;

    expect(d[0][0]).toBeCloseTo(1 / (0.0037 * DEG2RAD) ** 2, 0);
    expect(d[1][1]).toBeCloseTo(1 / (0.003 * DEG2RAD) ** 2, 0);
    expect(d[0][1]).toBe(0);
    expect(d[1][0]).toBe(0);
    expect(ObservationOptical.noiseFromSigmas(0.5 as Radians, 0.25 as Radians).elements).toEqual([[4, 0], [0, 16]]);
  });

  it('clos is zero for a perfect observation, chord 2 rho sin(theta/2) for a declination error, and ignores range', () => {
    expect(new ObservationOptical(site, truth).clos(fixed)).toBeCloseTo(0, 6);
    const off = new RadecTopocentric(epoch, truth.rightAscension, truth.declination + 0.002 as Radians, 123 as Kilometers);
    const c = new ObservationOptical(site, off).clos(fixed);

    expect(c).toBeCloseTo(2 * rho * Math.sin(0.001), 9);
    expect(c).toBeGreaterThan(0);
  });

  it('clos for a pure right-ascension error scales the angle by cos(dec)', () => {
    const dRa = 0.002;
    const off = new RadecTopocentric(epoch, truth.rightAscension + dRa as Radians, truth.declination);
    // angle between directions: cos th = sin^2 d + cos^2 d cos dRa
    const th = Math.acos(Math.sin(truth.declination) ** 2 + Math.cos(truth.declination) ** 2 * Math.cos(dRa));

    expect(new ObservationOptical(site, off).clos(fixed)).toBeCloseTo(2 * rho * Math.sin(th / 2), 9);
  });

  it('ricDiff is zero for a perfect observation and has the chord length for an angular error', () => {
    const perfect = new ObservationOptical(site, truth).ricDiff(fixed);

    expect(perfect.magnitude()).toBeLessThan(1e-6);
    const off = new RadecTopocentric(epoch, truth.rightAscension, truth.declination + 0.002 as Radians);
    const d = new ObservationOptical(site, off).ricDiff(fixed);

    expect(d.magnitude()).toBeCloseTo(2 * rho * Math.sin(0.001), 6);
  });

  it('sample with sigma 0 returns the measurement; sigma 1 adds diag(1/sqrt(noise)) * gaussian draws', () => {
    const o = new ObservationOptical(site, truth, noise2);
    const same = o.sample(new RandomGaussianSource(7), 0) as ObservationOptical;

    expect(same.observation.rightAscension).toBeCloseTo(truth.rightAscension, 15);
    expect(same.observation.declination).toBeCloseTo(truth.declination, 15);
    const g = new RandomGaussianSource(7).gaussVector(2).elements;
    const s = o.sample(new RandomGaussianSource(7), 1) as ObservationOptical;

    expect(s.observation.rightAscension).toBeCloseTo(truth.rightAscension + g[0] / 2, 12);
    expect(s.observation.declination).toBeCloseTo(truth.declination + g[1] / 3, 12);
    expect(s.site).toBe(site);
    expect(s.noise).toBe(noise2);
    expect(s.epoch).toBe(epoch);
    const half = o.sample(new RandomGaussianSource(7), 0.5) as ObservationOptical;

    expect(half.observation.rightAscension).toBeCloseTo(truth.rightAscension + 0.5 * g[0] / 2, 12);
  });

  it('residual is observed minus predicted, wrapped to (-pi, pi]', () => {
    const o = new ObservationOptical(site, new RadecTopocentric(epoch, truth.rightAscension + 0.002 + TAU as Radians, truth.declination - 0.003 as Radians));
    const r = o.residual(fixed).elements;

    expect(r).toHaveLength(2);
    expect(r[0][0]).toBeCloseTo(0.002, 9);
    expect(r[1][0]).toBeCloseTo(-0.003, 9);
    const below = new ObservationOptical(site, new RadecTopocentric(epoch, truth.rightAscension - 0.004 - TAU as Radians, truth.declination)).residual(fixed).elements;

    expect(below[0][0]).toBeCloseTo(-0.004, 9);
  });

  it('jacobian columns equal the analytic partials of right ascension and declination w.r.t. the state (velocity columns zero)', () => {
    const step = 1e-3;
    const pairs = new PropagatorPairs(step, 1e-6);
    const shifted = (i: number, d: number) => {
      const p = [target.position.x, target.position.y, target.position.z];
      const v = [target.velocity.x, target.velocity.y, target.velocity.z];

      if (i < 3) {
        // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
        p[i] += d;
      } else {
        // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
        v[i - 3] += d;
      }

      return propOf(new J2000(epoch, km(p[0], p[1], p[2]), kms(v[0], v[1], v[2])));
    };

    for (let i = 0; i < 6; i++) {
      const h = i < 3 ? step : 1e-6;

      pairs.set(i, shifted(i, h / 2), shifted(i, -h / 2));
    }
    const J = new ObservationOptical(site, truth).jacobian(pairs).elements;
    const dx = target.position.x - site.position.x;
    const dy = target.position.y - site.position.y;
    const dz = target.position.z - site.position.z;
    const rxy2 = dx * dx + dy * dy;
    const rxy = Math.sqrt(rxy2);
    const r2 = rxy2 + dz * dz;

    expect(J).toHaveLength(2);
    expect(J[0]).toHaveLength(6);
    // d(ra) = (-y dx + x dy) / (x^2 + y^2)
    expect(J[0][0]).toBeCloseTo(-dy / rxy2, 8);
    expect(J[0][1]).toBeCloseTo(dx / rxy2, 8);
    expect(J[0][2]).toBeCloseTo(0, 9);
    // d(dec) = (-x z dx - y z dy + (x^2 + y^2) dz) / (r^2 rxy)
    expect(J[1][0]).toBeCloseTo(-dx * dz / (r2 * rxy), 8);
    expect(J[1][1]).toBeCloseTo(-dy * dz / (r2 * rxy), 8);
    expect(J[1][2]).toBeCloseTo(rxy / r2, 8);
    for (let i = 3; i < 6; i++) {
      expect(J[0][i]).toBeCloseTo(0, 6);
      expect(J[1][i]).toBeCloseTo(0, 6);
    }
  });

  it('jacobian uses angle wrap: a high/low pair straddling ra = 0 gives the small difference, not 2 pi', () => {
    const nearZero = new J2000(epoch, km(site.position.x + 1000, site.position.y + 1e-3, site.position.z), kms(0, 0, 0));
    const pairs = new PropagatorPairs(0.01, 1e-6);
    const mv = (dy: number) => propOf(new J2000(epoch, km(nearZero.position.x, nearZero.position.y + dy, nearZero.position.z), kms(0, 0, 0)));

    for (let i = 0; i < 6; i++) {
      pairs.set(i, i === 1 ? mv(0.005 + 0.0015) : mv(0), i === 1 ? mv(-0.005 + 0.0015) : mv(0));
    }
    const J = new ObservationOptical(site, truth).jacobian(pairs).elements;

    // ra goes from slightly negative (wrapped to near 2 pi) to slightly positive; derivative d ra / d y = 1 / 1000
    expect(J[0][1]).toBeCloseTo(1 / 1000, 5);
  });
});

describe('ObservationRadar (mutation)', () => {
  const rae = RAE.fromStateVector(target, site);
  const noise3 = new Matrix([[4, 0, 0], [0, 9, 0], [0, 0, 16]]);

  it('exposes epoch, site, noise and vector [rng, az, el]', () => {
    const o = new ObservationRadar(site, rae, noise3);

    expect(o.epoch).toBe(rae.epoch);
    expect(o.site).toBe(site);
    expect(o.noise).toBe(noise3);
    expect(o.toVector().elements).toEqual([rae.rng, rae.azRad, rae.elRad]);
  });

  it('default noise is diag(1/sigma^2): 0.32 km range, 0.015 deg angles', () => {
    const d = new ObservationRadar(site, rae).noise.elements;

    expect(d[0][0]).toBeCloseTo(1 / 0.32 ** 2, 9);
    expect(d[1][1]).toBeCloseTo(1 / (0.015 * DEG2RAD) ** 2, 0);
    expect(d[2][2]).toBeCloseTo(1 / (0.015 * DEG2RAD) ** 2, 0);
    expect(ObservationRadar.noiseFromSigmas(0.5 as Kilometers, 0.25 as Radians, 0.125 as Radians).elements)
      .toEqual([[4, 0, 0], [0, 16, 0], [0, 0, 64]]);
  });

  it('clos is the chord 2 rho sin(theta/2) for an elevation error and zero for a perfect observation', () => {
    expect(new ObservationRadar(site, rae).clos(fixed)).toBeCloseTo(0, 6);
    const off = new RAE(epoch, rae.rng + 5 as Kilometers, rae.azRad, rae.elRad + 0.002 as Radians);

    expect(new ObservationRadar(site, off).clos(fixed)).toBeCloseTo(2 * rae.rng * Math.sin(0.001), 6);
  });

  it('ricDiff is zero for a perfect observation; a range error is placed along the true line of sight (angles come from the propagated state)', () => {
    expect(new ObservationRadar(site, rae).ricDiff(fixed).magnitude()).toBeLessThan(1e-5);
    const off = new RAE(epoch, rae.rng + 5 as Kilometers, rae.azRad + 0.01 as Radians, rae.elRad + 0.01 as Radians);

    expect(new ObservationRadar(site, off).ricDiff(fixed).magnitude()).toBeCloseTo(5, 5);
  });

  it('sample with sigma 0 returns the measurement; sigma 1 adds draws scaled by 1/sqrt(noise)', () => {
    const o = new ObservationRadar(site, rae, noise3);
    const same = o.sample(new RandomGaussianSource(11), 0) as ObservationRadar;

    expect(same.observation.rng).toBeCloseTo(rae.rng, 12);
    expect(same.observation.azRad).toBeCloseTo(rae.azRad, 12);
    expect(same.observation.elRad).toBeCloseTo(rae.elRad, 12);
    const g = new RandomGaussianSource(11).gaussVector(3).elements;
    const s = o.sample(new RandomGaussianSource(11), 1) as ObservationRadar;

    expect(s.observation.rng).toBeCloseTo(rae.rng + g[0] / 2, 12);
    expect(s.observation.azRad).toBeCloseTo(rae.azRad + g[1] / 3, 12);
    expect(s.observation.elRad).toBeCloseTo(rae.elRad + g[2] / 4, 12);
    expect(s.site).toBe(site);
    expect(s.noise).toBe(noise3);
    expect(s.epoch).toBe(epoch);
  });

  it('residual: range is a plain difference, angles are wrapped', () => {
    const o = new ObservationRadar(site, new RAE(epoch, rae.rng + 0.25 as Kilometers, rae.azRad + 0.002 + TAU as Radians, rae.elRad - 0.003 - TAU as Radians));
    const r = o.residual(fixed).elements;

    expect(r).toHaveLength(3);
    expect(r[0][0]).toBeCloseTo(0.25, 9);
    expect(r[1][0]).toBeCloseTo(0.002, 9);
    expect(r[2][0]).toBeCloseTo(-0.003, 9);
  });

  it('jacobian: range columns are the line-of-sight unit vector, velocity columns zero', () => {
    const step = 1e-3;
    const pairs = new PropagatorPairs(step, 1e-6);
    const shifted = (i: number, d: number) => {
      const p = [target.position.x, target.position.y, target.position.z];
      const v = [target.velocity.x, target.velocity.y, target.velocity.z];

      if (i < 3) {
        // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
        p[i] += d;
      } else {
        // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
        v[i - 3] += d;
      }

      return propOf(new J2000(epoch, km(p[0], p[1], p[2]), kms(v[0], v[1], v[2])));
    };

    for (let i = 0; i < 6; i++) {
      const h = i < 3 ? step : 1e-6;

      pairs.set(i, shifted(i, h / 2), shifted(i, -h / 2));
    }
    const J = new ObservationRadar(site, rae).jacobian(pairs).elements;
    const los = target.position.subtract(site.position).normalize();

    expect(J).toHaveLength(3);
    expect(J[0]).toHaveLength(6);
    expect(J[0][0]).toBeCloseTo(los.x, 7);
    expect(J[0][1]).toBeCloseTo(los.y, 7);
    expect(J[0][2]).toBeCloseTo(los.z, 7);
    for (let i = 3; i < 6; i++) {
      expect(J[0][i]).toBeCloseTo(0, 6);
      expect(J[1][i]).toBeCloseTo(0, 6);
      expect(J[2][i]).toBeCloseTo(0, 6);
    }
    // angular rows: each column is a finite difference over the step, so small in magnitude and finite
    for (let i = 0; i < 3; i++) {
      expect(Math.abs(J[1][i])).toBeLessThan(1e-3);
      expect(Math.abs(J[2][i])).toBeLessThan(1e-3);
      expect(Number.isFinite(J[1][i] + J[2][i])).toBe(true);
    }
    // elevation increases with height above the local horizon: d el / d (outward radial) > 0 at the site zenith direction
    const outward = site.position.normalize();
    const dEl = J[2][0] * outward.x + J[2][1] * outward.y + J[2][2] * outward.z;

    expect(dEl).toBeGreaterThan(0);
  });
});

describe('observation edge cases (round 2)', () => {
  it('clos is exactly 0 (not NaN) when the propagated state coincides with the site (undefined direction)', () => {
    const atSite = propOf(new J2000(epoch, site.position, kms(0, 0, 0)));
    const rae0 = new RAE(epoch, 100 as Kilometers, 1 as Radians, 0.5 as Radians);

    expect(new ObservationRadar(site, rae0).clos(atSite)).toBe(0);
    expect(new ObservationOptical(site, truth).clos(atSite)).toBe(0);
  });

  it('radar jacobian azimuth column unwraps across north (az 0 / 2 pi)', () => {
    const s = new ITRF(epoch, km(6378.137, 0, 0), kms(0, 0, 0)).toJ2000();
    const at = (east: number) => new ITRF(epoch, km(6378.137 + 500, east, 50), kms(0, 0, 0)).toJ2000();
    const pairs = new PropagatorPairs(0.01, 1e-6);

    for (let i = 0; i < 6; i++) {
      pairs.set(i, propOf(at(i === 0 ? 0.005 : 0)), propOf(at(i === 0 ? -0.005 : 0)));
    }
    const obs = new ObservationRadar(s, RAE.fromStateVector(at(0), s));
    const J = obs.jacobian(pairs).elements;
    const lo = RAE.fromStateVector(at(-0.005), s).azRad;
    const hi = RAE.fromStateVector(at(0.005), s).azRad;

    // The two samples straddle north: one is just above 0 and the other just below 2 pi
    expect(Math.abs(hi - lo)).toBeGreaterThan(Math.PI);
    // Eastward motion at 50 km north-offset (about 500 km up) increases azimuth by about 1/50 rad per km
    expect(J[1][0]).toBeGreaterThan(0.015);
    expect(J[1][0]).toBeLessThan(0.025);
  });
});

describe('clos NaN-angle guard (stubbed angle)', () => {
  it('ObservationOptical.clos returns exactly 0 when the line-of-sight angle is NaN', () => {
    const off = new RadecTopocentric(epoch, truth.rightAscension, truth.declination + 0.002 as Radians);
    const spy = vi.spyOn(Vector3D.prototype, 'angle').mockReturnValue(NaN as Radians);

    try {
      expect(new ObservationOptical(site, off).clos(fixed)).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });

  it('ObservationRadar.clos returns exactly 0 when the line-of-sight angle is NaN', () => {
    const r = RAE.fromStateVector(target, site);
    const off = new RAE(epoch, r.rng, r.azRad, r.elRad + 0.002 as Radians);
    const spy = vi.spyOn(Vector3D.prototype, 'angle').mockReturnValue(NaN as Radians);

    try {
      expect(new ObservationRadar(site, off).clos(fixed)).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });
});
