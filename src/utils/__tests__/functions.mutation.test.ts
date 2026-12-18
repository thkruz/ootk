import { describe, expect, it } from 'vitest';
import { AngularDiameterMethod } from '../../enums/AngularDiameterMethod';
import { AngularDistanceMethod } from '../../enums/AngularDistanceMethod';
import { EcefVec3, Kilometers, KilometersPerSecond, Radians, SpaceObjectType } from '../../types/types';
import {
  acsch,
  angularDiameter,
  angularDistance,
  asech,
  covariance,
  createVec,
  derivative,
  dopplerFactor,
  estimateRcs,
  gamma,
  linearInterpolate,
  matchHalfPlane,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  newtonM,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  newtonNu,
  pow2db,
  relativeVelocity,
  sign,
  spaceObjType2Str,
  wrapAngle,
} from '../functions';

const TAU = 2 * Math.PI;

const typeNames: [SpaceObjectType, string][] = [
  [SpaceObjectType.UNKNOWN, 'Unknown'],
  [SpaceObjectType.PAYLOAD, 'Payload'],
  [SpaceObjectType.ROCKET_BODY, 'Rocket Body'],
  [SpaceObjectType.DEBRIS, 'Debris'],
  [SpaceObjectType.SPECIAL, 'Special'],
  [SpaceObjectType.BALLISTIC_MISSILE, 'Ballistic Missile'],
  [SpaceObjectType.STAR, 'Star'],
  [SpaceObjectType.INTERGOVERNMENTAL_ORGANIZATION, 'Intergovernmental Organization'],
  [SpaceObjectType.SUBORBITAL_PAYLOAD_OPERATOR, 'Suborbital Payload Operator'],
  [SpaceObjectType.PAYLOAD_OWNER, 'Payload Owner'],
  [SpaceObjectType.METEOROLOGICAL_ROCKET_LAUNCH_AGENCY_OR_MANUFACTURER, 'Meteorological Rocket Launch Agency or Manufacturer'],
  [SpaceObjectType.PAYLOAD_MANUFACTURER, 'Payload Manufacturer'],
  [SpaceObjectType.LAUNCH_AGENCY, 'Launch Agency'],
  [SpaceObjectType.LAUNCH_SITE, 'Launch Site'],
  [SpaceObjectType.LAUNCH_POSITION, 'Launch Position'],
  [SpaceObjectType.LAUNCH_FACILITY, 'Launch Facility'],
  [SpaceObjectType.CONTROL_FACILITY, 'Control Facility'],
  [SpaceObjectType.GROUND_SENSOR_STATION, 'Ground Sensor Station'],
  [SpaceObjectType.OPTICAL, 'Optical'],
  [SpaceObjectType.MECHANICAL, 'Mechanical'],
  [SpaceObjectType.PHASED_ARRAY_RADAR, 'Phased Array Radar'],
  [SpaceObjectType.OBSERVER, 'Observer'],
  [SpaceObjectType.BISTATIC_RADIO_TELESCOPE, 'Bi-static Radio Telescope'],
  [SpaceObjectType.COUNTRY, 'Country'],
  [SpaceObjectType.LAUNCH_VEHICLE_MANUFACTURER, 'Launch Vehicle Manufacturer'],
  [SpaceObjectType.ENGINE_MANUFACTURER, 'Engine Manufacturer'],
  [SpaceObjectType.NOTIONAL, 'Notional'],
  [SpaceObjectType.FRAGMENT, 'Fragment'],
  [SpaceObjectType.SHORT_TERM_FENCE, 'Short Term Fence'],
  [SpaceObjectType.EPHEMERIS_SATELLITE, 'Ephemeris Satellite'],
  [SpaceObjectType.TERRESTRIAL_PLANET, 'Terrestrial Planet'],
  [SpaceObjectType.GAS_GIANT, 'Gas Giant'],
  [SpaceObjectType.ICE_GIANT, 'Ice Giant'],
  [SpaceObjectType.DWARF_PLANET, 'Dwarf Planet'],
  [SpaceObjectType.MOON, 'Moon'],
  [SpaceObjectType.DYNAMIC_GROUND_OBJECT, 'Dynamic Ground Object'],
  [SpaceObjectType.ASTEROID, 'Asteroid'],
  [SpaceObjectType.MAX_SPACE_OBJECT_TYPE, 'Max Space Object Type'],
];

describe('utils/functions mutation hardening: simple formulas', () => {
  it('pow2db rejects zero and negative power with a message and converts positive power', () => {
    expect(() => pow2db(0)).toThrow('Power must be positive for decibel conversion');
    expect(() => pow2db(-3)).toThrow('Power must be positive for decibel conversion');
    expect(pow2db(1000)).toBeCloseTo(30, 12);
    expect(pow2db(0.5)).toBeCloseTo(-3.010299956639812, 12);
  });

  it('relativeVelocity is the Euclidean norm of the difference', () => {
    expect(relativeVelocity({ x: 4, y: 6, z: 3 }, { x: 1, y: 2, z: 3 })).toBe(5);
    expect(relativeVelocity({ x: 1, y: 2, z: 3 }, { x: 1, y: 2, z: 3 })).toBe(0);
    expect(relativeVelocity({ x: 0, y: 0, z: 0 }, { x: 2, y: 3, z: 6 })).toBe(7);
  });

  it('estimateRcs is a quarter of the surface area for each shape (hand-derived)', () => {
    expect(estimateRcs(2, 0, 0, 'sphere')).toBeCloseTo(Math.PI, 12);
    expect(estimateRcs(2, 0, 0, 'SPHERE')).toBeCloseTo(Math.PI, 12);
    // cylinder: pi*w*l + pi*w^2/2 = 6pi + 2pi
    expect(estimateRcs(3, 2, 99, 'cylinder')).toBeCloseTo(2 * Math.PI, 12);
    // cone: r = 2, slant = 2.5, area = pi*2*(2+2.5) = 9pi
    expect(estimateRcs(1.5, 4, 99, 'cone')).toBeCloseTo((9 * Math.PI) / 4, 12);
    // hexagon prism: a = 1, 6*a*l + 3*sqrt(3)*a^2 = 30 + 3 sqrt 3
    expect(estimateRcs(5, 2, 99, 'hexagon')).toBeCloseTo((30 + 3 * Math.sqrt(3)) / 4, 12);
    // box: 2(lw + lh + wh) = 2(6 + 8 + 12) = 52
    expect(estimateRcs(2, 3, 4, 'cube')).toBe(13);
    expect(estimateRcs(2, 3, 4, 'something else')).toBe(13);
  });

  it('acsch and asech agree with the inverse hyperbolic functions on their domains', () => {
    for (const x of [0.1, 0.5, 2, 10]) {
      expect(acsch(x)).toBeCloseTo(Math.asinh(1 / x), 12);
    }
    for (const x of [0.1, 0.5, 0.9, 1]) {
      expect(asech(x)).toBeCloseTo(Math.acosh(1 / x), 12);
    }
  });

  it('matchHalfPlane returns the representation of the angle nearest to the match angle', () => {
    expect(matchHalfPlane(2, 2)).toBe(2);
    expect(matchHalfPlane(1, TAU - 1)).toBeCloseTo(TAU - 1, 12);
    expect(matchHalfPlane(1, 1.2)).toBe(1);
    expect(matchHalfPlane(4.5, 1.7)).toBeCloseTo(TAU - 4.5, 12);
    expect(matchHalfPlane(0.4, 5.9)).toBeCloseTo(TAU - 0.4, 12);
  });

  it('wrapAngle maps to (-pi, pi] and keeps in-range values', () => {
    expect(wrapAngle(0.5 as Radians)).toBeCloseTo(0.5, 14);
    expect(wrapAngle(-0.5 as Radians)).toBeCloseTo(-0.5, 14);
    expect(wrapAngle((1.5 * Math.PI) as Radians)).toBeCloseTo(-Math.PI / 2, 12);
    expect(wrapAngle((-1.5 * Math.PI) as Radians)).toBeCloseTo(Math.PI / 2, 12);
    expect(wrapAngle(Math.PI as Radians)).toBe(Math.PI);
    expect(wrapAngle(-Math.PI as Radians)).toBe(Math.PI);
    expect(wrapAngle((7 * Math.PI) as Radians)).toBe(Math.PI);
    expect(wrapAngle((-25) as Radians)).toBeCloseTo(-25 + 4 * TAU, 12);
  });

  it('angularDistance matches the great-circle angle from unit-vector dot products', () => {
    const pts: [number, number, number, number][] = [
      [0, 0, Math.PI / 2, 0],
      [0, 0, 0, Math.PI / 3],
      [0.3, 1.0472, 1.8708, 0.5236], // lat 60, 30 deg
      [-2.5, -0.7, 2.9, 0.2],
      [1, 0.4, 1.2, 0.35],
    ];

    for (const [l1, p1, l2, p2] of pts) {
      const a = [Math.cos(p1) * Math.cos(l1), Math.cos(p1) * Math.sin(l1), Math.sin(p1)];
      const b = [Math.cos(p2) * Math.cos(l2), Math.cos(p2) * Math.sin(l2), Math.sin(p2)];
      const cross = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
      const want = Math.atan2(cross, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);

      expect(angularDistance(l1, p1, l2, p2)).toBeCloseTo(want, 10);
      expect(angularDistance(l1, p1, l2, p2, AngularDistanceMethod.Cosine)).toBeCloseTo(want, 10);
      expect(angularDistance(l1, p1, l2, p2, AngularDistanceMethod.Haversine)).toBeCloseTo(want, 12);
    }
  });

  it('angularDistance of identical points is zero for both methods and an unknown method throws', () => {
    expect(angularDistance(1, 0.5, 1, 0.5)).toBe(0);
    expect(angularDistance(1, 0.5, 1, 0.5, AngularDistanceMethod.Haversine)).toBe(0);
    expect(() => angularDistance(0, 0, 1, 1, 99 as AngularDistanceMethod)).toThrow('Invalid angular distance method.');
  });

  it('angularDiameter: sphere uses asin, circle uses atan, unknown throws', () => {
    expect(angularDiameter(2, 2)).toBeCloseTo(Math.PI / 3, 12);
    expect(angularDiameter(2, 2, AngularDiameterMethod.Sphere)).toBeCloseTo(Math.PI / 3, 12);
    expect(angularDiameter(2, 2, AngularDiameterMethod.Circle)).toBeCloseTo(2 * Math.atan(0.5), 12);
    expect(() => angularDiameter(1, 1, 99 as AngularDiameterMethod)).toThrow('Invalid angular diameter method.');
  });

  it('linearInterpolate hits both end points and weights asymmetric values', () => {
    expect(linearInterpolate(1, 1, 10, 4, 40)).toBe(10);
    expect(linearInterpolate(4, 1, 10, 4, 40)).toBe(40);
    expect(linearInterpolate(2, 1, 10, 4, 40)).toBe(20);
    expect(linearInterpolate(0, 1, 10, 4, 40)).toBe(0);
    expect(linearInterpolate(3, 2, 5, 6, -3)).toBe(3);
  });

  it('covariance centres both series and divides by n or n-1', () => {
    const a = [1, 2, 3, 4];
    const b = [2, 4, 5, 9];

    // means 2.5 and 5; products: (-1.5)(-3) + (-.5)(-1) + (.5)(0) + (1.5)(4) = 4.5+.5+0+6 = 11
    expect(covariance(a, b)).toBeCloseTo(11 / 4, 12);
    expect(covariance(a, b, true)).toBeCloseTo(11 / 3, 12);
    expect(covariance([5, 5, 5], [1, 2, 3])).toBe(0);
  });

  it('gamma: integers, half integers, reflection for x < 0.5, poles', () => {
    expect(gamma(1)).toBe(1);
    expect(gamma(5)).toBe(24);
    expect(gamma(0)).toBeNaN();
    expect(gamma(-3)).toBeNaN();
    expect(gamma(0.5)).toBeCloseTo(Math.sqrt(Math.PI), 12);
    expect(gamma(1.5)).toBeCloseTo(Math.sqrt(Math.PI) / 2, 12);
    expect(gamma(0.25)).toBeCloseTo(3.6256099082219083, 11);
    expect(gamma(-0.5)).toBeCloseTo(-2 * Math.sqrt(Math.PI), 11);
    expect(gamma(4.5)).toBeCloseTo((105 * Math.sqrt(Math.PI)) / 16, 10);
  });

  it('sign treats zero as positive', () => {
    expect(sign(0)).toBe(1);
    expect(sign(3)).toBe(1);
    expect(sign(-3)).toBe(-1);
    expect(sign(-1e-300)).toBe(-1);
  });

  it('spaceObjType2Str names every mapped type and falls back to Unknown', () => {
    for (const [t, name] of typeNames) {
      expect(spaceObjType2Str(t)).toBe(name);
    }
    expect(spaceObjType2Str(123456 as SpaceObjectType)).toBe('Unknown');
  });

  it('createVec includes the stop value and handles fractional steps', () => {
    expect(createVec(0, 3, 1)).toEqual([0, 1, 2, 3]);
    expect(createVec(1, 1, 5)).toEqual([1]);
    expect(createVec(0, 1, 0.25)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(createVec(2, 1, 1)).toEqual([]);
  });

  it('derivative is a central difference with the stated step', () => {
    const d = derivative((x) => x * x * x, 0.1);

    // exact for a cubic: ((x+h/2)^3 - (x-h/2)^3)/h = 3x^2 + h^2/4
    expect(d(2)).toBeCloseTo(12 + 0.0025, 10);
    expect(derivative(Math.sin)(0.3)).toBeCloseTo(Math.cos(0.3), 6);
  });

  it('dopplerFactor accounts for Earth rotation of the station on every axis', () => {
    const w = 7.292115e-5;
    const c = 299792.458;
    const loc = { x: 6000, y: 2000, z: 1000 } as EcefVec3<Kilometers>;
    const pos = { x: 6500, y: 4000, z: 2500 } as EcefVec3<Kilometers>;
    const vel = { x: 1, y: -2, z: 3 } as EcefVec3<KilometersPerSecond>;
    const r = [500, 2000, 1500];
    const range = Math.hypot(r[0], r[1], r[2]);
    // station velocity in the ECEF frame is -w x r_station, so relative velocity = v + w*(y_s, -x_s, 0)
    const rv = [vel.x + w * loc.y, vel.y - w * loc.x, vel.z];
    const rate = (r[0] * rv[0] + r[1] * rv[1] + r[2] * rv[2]) / range;

    expect(dopplerFactor(loc, pos, vel)).toBeCloseTo(1 - rate / c, 14);
  });
});
