import { describe, expect, it } from 'vitest';
import { Geodetic } from '../Geodetic';
import { RIC } from '../RIC';
import { J2000 } from '../J2000';
import { Vector3D } from '../../operations/Vector3D';
import { Earth } from '../../body/Earth';
import { AngularDistanceMethod } from '../../enums/AngularDistanceMethod';
import { ValidationError } from '../../errors';
import { EpochUTC } from '../../time/EpochUTC';
import { Degrees, Kilometers, Radians } from '../../types/types';

const HALF_PI = Math.PI / 2;
const g = (latDeg: number, lonDeg: number, alt = 0) => Geodetic.fromDegrees(latDeg as Degrees, lonDeg as Degrees, alt as Kilometers);
const fail = (fn: () => unknown): ValidationError => {
  try {
    fn();
  } catch (e) {
    return e as ValidationError;
  }
  throw new Error('did not throw');
};

describe('Geodetic constructor limits', () => {
  it('accepts the poles, the antimeridian and the minimum altitude', () => {
    expect(() => new Geodetic(HALF_PI as Radians, Math.PI as Radians, 0 as Kilometers)).not.toThrow();
    expect(() => new Geodetic(-HALF_PI as Radians, -Math.PI as Radians, 0 as Kilometers)).not.toThrow();
    expect(() => new Geodetic(0 as Radians, 0 as Radians, -Earth.radiusMean as Kilometers)).not.toThrow();
  });

  it('rejects values just beyond each limit with field and value', () => {
    let e = fail(() => new Geodetic((HALF_PI + 1e-9) as Radians, 0 as Radians, 0 as Kilometers));

    expect(e.message).toMatch(/Latitude must be between -90/u);
    expect(e.field).toBe('latitude');
    expect(e.value).toBe(HALF_PI + 1e-9);
    e = fail(() => new Geodetic((-HALF_PI - 1e-9) as Radians, 0 as Radians, 0 as Kilometers));
    expect(e.field).toBe('latitude');
    e = fail(() => new Geodetic(0 as Radians, (Math.PI + 1e-9) as Radians, 0 as Kilometers));
    expect(e.message).toMatch(/Longitude must be between -180/u);
    expect(e.field).toBe('longitude');
    expect(e.value).toBe(Math.PI + 1e-9);
    e = fail(() => new Geodetic(0 as Radians, (-Math.PI - 1e-9) as Radians, 0 as Kilometers));
    expect(e.field).toBe('longitude');
    e = fail(() => new Geodetic(0 as Radians, 0 as Radians, (-Earth.radiusMean - 1e-6) as Kilometers));
    expect(e.message).toBe(`Altitude must be greater than ${-Earth.radiusMean} km`);
    expect(e.field).toBe('altitude');
    expect(e.value).toBe(-Earth.radiusMean - 1e-6);
  });

  it('stores the arguments in radians/km and reports degrees', () => {
    const x = g(30, -45, 12.5);

    expect(x.lat).toBeCloseTo(Math.PI / 6, 12);
    expect(x.lon).toBeCloseTo(-Math.PI / 4, 12);
    expect(x.alt).toBe(12.5);
    expect(x.latDeg).toBeCloseTo(30, 12);
    expect(x.lonDeg).toBeCloseTo(-45, 12);
  });

  it('toString prints 4/4/3 decimals', () => {
    expect(g(12.34567, -98.76543, 1.23456).toString()).toBe(
      'Geodetic\n  Latitude:  12.3457°\n  Longitude: -98.7654°\n  Altitude:  1.235 km',
    );
  });
});

describe('Geodetic.toITRF (ellipsoid with Earth.radiusEquator)', () => {
  const epoch = EpochUTC.fromDateTimeString('2024-12-14T00:00:00.000Z');

  it('equator, prime meridian: x = equatorial radius + alt', () => {
    const r = g(0, 0, 0.5).toITRF(epoch);

    expect(r.position.x).toBeCloseTo(Earth.radiusEquator + 0.5, 9);
    expect(r.position.y).toBeCloseTo(0, 9);
    expect(r.position.z).toBeCloseTo(0, 9);
    expect(r.velocity.magnitude()).toBe(0);
  });

  it('lon 90 and the poles', () => {
    const e = g(0, 90, 0).toITRF(epoch);

    expect(e.position.x).toBeCloseTo(0, 9);
    expect(e.position.y).toBeCloseTo(Earth.radiusEquator, 9);
    const n = g(90, 0, 10).toITRF(epoch);

    expect(n.position.x).toBeCloseTo(0, 9);
    expect(n.position.z).toBeCloseTo(Earth.radiusPolar + 10, 6);
    const s = g(-90, 0, 0).toITRF(epoch);

    expect(s.position.z).toBeCloseTo(-Earth.radiusPolar, 6);
  });

  it('45 degrees matches the closed form with the class eccentricity', () => {
    const e2 = Earth.eccentricitySquared;
    const s = Math.sin(Math.PI / 4);
    const N = Earth.radiusEquator / Math.sqrt(1 - e2 * s * s);
    const r = g(45, 60, 3).toITRF(epoch);

    expect(r.position.x).toBeCloseTo((N + 3) * s * 0.5, 8);
    expect(r.position.y).toBeCloseTo((N + 3) * s * (Math.sqrt(3) / 2), 8);
    expect(r.position.z).toBeCloseTo((N * (1 - e2) + 3) * s, 8);
  });
});

describe('Geodetic angles and visibility', () => {
  it('angle between orthogonal equatorial points is 90 degrees by both methods', () => {
    const a = g(0, 0),
      b = g(0, 90);

    expect(a.angle(b)).toBeCloseTo(HALF_PI, 12);
    expect(a.angle(b, AngularDistanceMethod.Cosine)).toBeCloseTo(HALF_PI, 12);
    expect(a.angleDeg(b)).toBeCloseTo(90, 10);
    expect(a.distance(b)).toBeCloseTo(HALF_PI * Earth.radiusMean, 8);
    expect(g(90, 0).angleDeg(g(-90, 50))).toBeCloseTo(180, 9);
    expect(g(0, 0).angle(g(0, 0))).toBe(0);
  });

  it('fieldOfView is acos(R/(R+alt))', () => {
    expect(g(0, 0, 0).fieldOfView()).toBe(0);
    const h = 550;

    expect(g(0, 0, h).fieldOfView()).toBeCloseTo(Math.acos(Earth.radiusMean / (Earth.radiusMean + h)), 12);
    expect(g(0, 0, h).fieldOfView() * (180 / Math.PI)).toBeCloseTo(22.8, 0);
  });

  it('isInView uses the sum of both horizon angles and is inclusive at the limit', () => {
    const h = 550;
    const fov = Math.acos(Earth.radiusMean / (Earth.radiusMean + h));
    const sat = g(0, 0, h);
    const near = g(0, (fov * 0.99 * 180) / Math.PI, 0);
    const far = g(0, (fov * 1.01 * 180) / Math.PI, 0);

    expect(sat.isInView(near)).toBe(true);
    expect(sat.isInView(far)).toBe(false);
    expect(near.isInView(sat)).toBe(true);
    // two satellites see each other out to the sum of the two angles
    const sat2 = g(0, (fov * 1.5 * 180) / Math.PI, h);

    expect(sat.isInView(sat2)).toBe(true);
    expect(sat.isInView(g(0, (fov * 2.02 * 180) / Math.PI, h))).toBe(false);
    expect(sat.isInView(near, AngularDistanceMethod.Cosine)).toBe(true);
    expect(sat.isInView(far, AngularDistanceMethod.Cosine)).toBe(false);
    // two ground points at the same location: angle 0 <= 0 is true
    expect(g(10, 10).isInView(g(10, 10))).toBe(true);
  });

  it('toGroundStation carries degrees and altitude', () => {
    const gs = g(33, -117, 0.2).toGroundStation();

    expect(gs.lat).toBeCloseTo(33, 10);
    expect(gs.lon).toBeCloseTo(-117, 10);
    expect(gs.alt).toBe(0.2);
  });
});

describe('RIC independent references', () => {
  it('maps a circular-orbit offset to radial/in-track/cross-track components', () => {
    const o = { position: { x: 7000, y: 0, z: 0 }, velocity: { x: 0, y: 7.5, z: 0 } };
    const s = { position: { x: 7001, y: 2, z: 3 }, velocity: { x: 0.1, y: 7.7, z: 0.3 } };
    const ric = RIC.fromPosVel(s, o, new Date('2024-12-14T00:00:00Z'));

    expect(ric.name).toBe('RIC');
    expect(ric.position.x).toBeCloseTo(1, 12);
    expect(ric.position.y).toBeCloseTo(2, 12);
    expect(ric.position.z).toBeCloseTo(3, 12);
    expect(ric.velocity.x).toBeCloseTo(0.1, 12);
    expect(ric.velocity.y).toBeCloseTo(0.2, 12);
    expect(ric.velocity.z).toBeCloseTo(0.3, 12);
  });

  it('rotates correctly for an origin on the +y axis (R=y, C=z, I=-x)', () => {
    const o = { position: { x: 0, y: 7000, z: 0 }, velocity: { x: -7.5, y: 0, z: 0 } };
    const s = { position: { x: -4, y: 7010, z: 5 }, velocity: { x: -7.5, y: 0, z: 0 } };
    const ric = RIC.fromPosVel(s, o);

    expect(ric.position.x).toBeCloseTo(10, 10);
    expect(ric.position.y).toBeCloseTo(4, 10);
    expect(ric.position.z).toBeCloseTo(5, 10);
  });

  it('toJ2000 is the exact inverse of fromJ2000 for a generic orbit', () => {
    const epoch = new Date('2024-12-14T00:00:00Z');
    const o = { position: { x: 4000, y: -5000, z: 3000 }, velocity: { x: 3, y: 4, z: -4 } };
    const s = { position: { x: 4100, y: -5200, z: 2900 }, velocity: { x: 3.1, y: 3.9, z: -4.2 } };
    const ric = RIC.fromPosVel(s, o, epoch);
    const v3 = (x: number, y: number, z: number) => new Vector3D<Kilometers>(x as Kilometers, y as Kilometers, z as Kilometers);
    const originJ = new J2000(EpochUTC.fromDateTime(epoch), v3(o.position.x, o.position.y, o.position.z), v3(o.velocity.x, o.velocity.y, o.velocity.z) as never);
    const back = ric.toJ2000(originJ);

    expect(ric.position.magnitude()).toBeCloseTo(Math.hypot(100, 200, 100), 9);
    expect(back.position.x).toBeCloseTo(s.position.x, 8);
    expect(back.position.y).toBeCloseTo(s.position.y, 8);
    expect(back.position.z).toBeCloseTo(s.position.z, 8);
    expect(back.velocity.x).toBeCloseTo(s.velocity.x, 10);
    expect(back.velocity.y).toBeCloseTo(s.velocity.y, 10);
    expect(back.velocity.z).toBeCloseTo(s.velocity.z, 10);
  });
});
