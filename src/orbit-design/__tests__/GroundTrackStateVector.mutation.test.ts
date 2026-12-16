import { Earth } from '../../body/Earth';
import type { GreenwichMeanSiderealTime, Kilometers, Radians } from '../../types/types';
import { groundTrackStateVector, perigeeSpeed, semimajorAxisFromMeanMotion } from '../GroundTrackStateVector';

const D = Math.PI / 180;
const WGS_A = 6378.137;
const WGS_E2 = 2 * (1 / 298.257223563) - (1 / 298.257223563) ** 2;

const state = (over: Partial<Parameters<typeof groundTrackStateVector>[0]> = {}) =>
  groundTrackStateVector({
    semimajorAxisKm: 7000 as Kilometers,
    eccentricity: 0.01,
    inclinationRad: (51.6 * D) as Radians,
    latRad: (28.5 * D) as Radians,
    lonRad: (-80.6 * D) as Radians,
    gmstRad: (1.234 as unknown) as GreenwichMeanSiderealTime,
    direction: 'N',
    ...over,
  });
const mag = (v: { x: number; y: number; z: number }) => Math.hypot(v.x, v.y, v.z);
const cross = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const dot = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => a.x * b.x + a.y * b.y + a.z * b.z;

describe('groundTrackStateVector invariants (independent of the implementation)', () => {
  it('speed is the vis-viva perigee speed and the radius is the perigee radius', () => {
    const s = state()!;
    const e = 0.01;

    expect(mag(s.velocity)).toBeCloseTo(Math.sqrt((Earth.mu / 7000) * ((1 + e) / (1 - e))), 9);
    expect(mag(s.position)).toBeCloseTo(7000 * (1 - e), 6);
  });

  it('the position sits over the requested geodetic latitude and (GMST-corrected) longitude', () => {
    const gmst = 1.234;
    const s = state()!;
    const lon = Math.atan2(s.position.y, s.position.x) - gmst;
    const p = Math.hypot(s.position.x, s.position.y);
    // Bowring iteration for geodetic latitude of an ECEF point
    let lat = Math.atan2(s.position.z, p * (1 - WGS_E2));

    for (let i = 0; i < 10; i++) {
      const n = WGS_A / Math.sqrt(1 - WGS_E2 * Math.sin(lat) ** 2);

      lat = Math.atan2(s.position.z + WGS_E2 * n * Math.sin(lat), p);
    }
    const wrapLon = Math.atan2(Math.sin(lon), Math.cos(lon));

    expect(lat / D).toBeCloseTo(28.5, 6);
    expect(wrapLon / D).toBeCloseTo(-80.6, 6);
  });

  it('velocity is horizontal (perpendicular to the radius) and the orbit has the requested inclination', () => {
    for (const inc of [28.5, 51.6, 90, 98]) {
      for (const direction of ['N', 'S'] as const) {
        const s = state({ inclinationRad: (inc * D) as Radians, direction })!;
        const h = cross(s.position, s.velocity);

        expect(dot(s.position, s.velocity) / (mag(s.position) * mag(s.velocity))).toBeCloseTo(0, 10);
        expect(h.z / mag(h)).toBeCloseTo(Math.cos(inc * D), 10);
      }
    }
  });

  it('N heads north (vz > 0), S heads south (vz < 0)', () => {
    expect(state({ direction: 'N' })!.velocity.z).toBeGreaterThan(0);
    expect(state({ direction: 'S' })!.velocity.z).toBeLessThan(0);
  });

  it('eccentricity is floored at 1e-3: 0 and 1e-3 give identical states, 2e-3 differs', () => {
    const a = state({ eccentricity: 0 })!;
    const b = state({ eccentricity: 1e-3 })!;
    const c = state({ eccentricity: 2e-3 })!;

    expect(a).toEqual(b);
    expect(mag(c.position)).toBeCloseTo(7000 * (1 - 2e-3), 6);
  });

  it('GMST rotates the ECI position about z without changing radius or z', () => {
    const a = state({ gmstRad: 0 as unknown as GreenwichMeanSiderealTime })!;
    const b = state({ gmstRad: (Math.PI / 2) as unknown as GreenwichMeanSiderealTime })!;

    expect(b.position.x).toBeCloseTo(-a.position.y, 8);
    expect(b.position.y).toBeCloseTo(a.position.x, 8);
    expect(b.position.z).toBeCloseTo(a.position.z, 10);
  });

  it('the reachable-latitude boundary: geodetic latitude equal to the inclination is accepted (the check is geocentric, about 0.2 deg lower there), 52 deg is rejected', () => {
    expect(state({ latRad: (51.6 * D) as Radians })).not.toBeNull();
    expect(state({ latRad: (52 * D) as Radians })).toBeNull();
    expect(state({ latRad: (-52 * D) as Radians })).toBeNull();
  });

  it('a perigee radius too small to reach the ellipsoid shell at that latitude returns null', () => {
    expect(state({ semimajorAxisKm: 1 as Kilometers, latRad: (45 * D) as Radians })).toBeNull();
  });

  it('retrograde inclination launched from the equator heads west-ish: east component of velocity is negative', () => {
    const s = state({ latRad: 0 as Radians, inclinationRad: (98 * D) as Radians, lonRad: 0 as Radians, gmstRad: 0 as unknown as GreenwichMeanSiderealTime })!;

    // at lon 0, gmst 0: east = +y
    expect(s.velocity.y).toBeLessThan(0);
    expect(s.velocity.z).toBeGreaterThan(0);
  });
});

describe('semimajorAxisFromMeanMotion and perigeeSpeed', () => {
  it('ISS mean motion 15.5 rev/day gives about 6730 km via Kepler third law', () => {
    const n = (15.5 * 2 * Math.PI) / 86_400;

    expect(semimajorAxisFromMeanMotion(15.5)).toBeCloseTo((Earth.mu / (n * n)) ** (1 / 3), 6);
    expect(semimajorAxisFromMeanMotion(15.5)).toBeGreaterThan(6700);
    expect(semimajorAxisFromMeanMotion(15.5)).toBeLessThan(6800);
    // geosynchronous: 1.00273790935 rev/day -> 42164 km
    expect(semimajorAxisFromMeanMotion(1.00273790935)).toBeCloseTo(42_164.17, 0);
  });

  it('perigeeSpeed reduces to circular speed at e = 0 and follows vis-viva', () => {
    expect(perigeeSpeed(7000 as Kilometers, 0)).toBeCloseTo(Math.sqrt(Earth.mu / 7000), 10);
    expect(perigeeSpeed(10_000 as Kilometers, 0.5)).toBeCloseTo(Math.sqrt((Earth.mu / 10_000) * 3), 10);
  });
});

describe('groundTrackStateVector degenerate geometry', () => {
  const g0 = 0 as unknown as GreenwichMeanSiderealTime;

  it('equatorial site with zero inclination is valid and heads due east (sinAz is exactly 1)', () => {
    const s = state({ latRad: 0 as Radians, lonRad: 0 as Radians, inclinationRad: 0 as Radians, gmstRad: g0, eccentricity: 0 })!;

    expect(s).not.toBeNull();
    expect(s.velocity.y).toBeCloseTo(Math.sqrt(Earth.mu / 7000 * (1.001 / 0.999)), 9);
    expect(Math.abs(s.velocity.x)).toBeLessThan(1e-9);
    expect(Math.abs(s.velocity.z)).toBeLessThan(1e-9);
  });

  it('equatorial site with inclination 180 deg is valid and heads due west (sinAz is exactly -1)', () => {
    const s = state({ latRad: 0 as Radians, lonRad: 0 as Radians, inclinationRad: Math.PI as Radians, gmstRad: g0 })!;

    expect(s).not.toBeNull();
    expect(s.velocity.y).toBeLessThan(0);
    expect(Math.abs(s.velocity.z)).toBeLessThan(1e-9);
  });

  it('a retrograde orbit cannot reach a high latitude beyond 180 - inclination: lat 80 with inc 130 is null', () => {
    expect(state({ latRad: (80 * D) as Radians, inclinationRad: (130 * D) as Radians })).toBeNull();
    expect(state({ latRad: (80 * D) as Radians, inclinationRad: (100 * D) as Radians })).not.toBeNull();
  });

  it('at the pole of a polar orbit the state is finite, horizontal and at the perigee speed', () => {
    const s = state({ latRad: (Math.PI / 2) as Radians, inclinationRad: (Math.PI / 2) as Radians, gmstRad: g0, eccentricity: 0 })!;

    expect(s).not.toBeNull();
    for (const v of [s.position.x, s.position.y, s.position.z, s.velocity.x, s.velocity.y, s.velocity.z]) {
      expect(Number.isFinite(v)).toBe(true);
    }
    expect(mag(s.velocity)).toBeCloseTo(Math.sqrt(Earth.mu / 7000 * (1.001 / 0.999)), 9);
    expect(dot(s.position, s.velocity) / (mag(s.position) * mag(s.velocity))).toBeCloseTo(0, 9);
  });
});
