import {
  AngularDistanceMethod, DEG2RAD, Degrees, EpochUTC, J2000, Kilometers, KilometersPerSecond, RadecTopocentric,
  Radians, RadiansPerSecond, Vector3D,
} from '../../main';

const TAU = 2 * Math.PI;
const epoch = EpochUTC.fromDateTime(new Date('2024-01-14T14:39:39.914Z'));
const km = (x: number, y: number, z: number) => new Vector3D(x as Kilometers, y as Kilometers, z as Kilometers);
const kms = (x: number, y: number, z: number) => new Vector3D(x as KilometersPerSecond, y as KilometersPerSecond, z as KilometersPerSecond);
const st = (p: [number, number, number], v: [number, number, number]) => new J2000(epoch, km(...p), kms(...v));
const rd = (ra: number, dec: number, ...rest: (number | null | undefined)[]) =>
  new RadecTopocentric(epoch, ra as Radians, dec as Radians, ...(rest as [Kilometers?, RadiansPerSecond?, RadiansPerSecond?, KilometersPerSecond?]));

describe('RadecTopocentric.fromStateVector (hand-derived)', () => {
  it('subtracts the site position and velocity and derives angles and rates', () => {
    // relative p = (3, 4, 12) km, pDot = (1, 2, 3) km/s: |p| = 13
    const r = RadecTopocentric.fromStateVector(st([4, 4, 12], [1.5, 2.5, 3.5]), st([1, 0, 0], [0.5, 0.5, 0.5]));

    expect(r.range).toBeCloseTo(13, 12);
    expect(r.rightAscension).toBeCloseTo(Math.atan2(4, 3), 12);
    expect(r.declination).toBeCloseTo(Math.asin(12 / 13), 12);
    expect(r.rangeRate).toBeCloseTo(47 / 13, 12);
    expect(r.rightAscensionRate).toBeCloseTo(2 / 25, 12); // (x vy - y vx) / (x^2 + y^2) = (6 - 4) / 25
    expect(r.declinationRate).toBeCloseTo(-57 / 845, 12); // (vz - rangeRate sin dec) / sqrt(x^2 + y^2)
    expect(r.epoch).toBe(epoch);
  });

  it.each([
    [[-3, -4, 12], Math.atan2(-4, -3) + TAU], // third quadrant
    [[-3, 4, 12], Math.atan2(4, -3)], // second quadrant
    [[3, -4, 12], Math.atan2(-4, 3) + TAU], // fourth quadrant
  ])('wraps right ascension into [0, 2pi) for p=%j', (p, ra) => {
    const r = RadecTopocentric.fromStateVector(st(p as [number, number, number], [0, 0, 0]), st([0, 0, 0], [0, 0, 0]));

    expect(r.rightAscension).toBeCloseTo(ra, 12);
    expect(r.rightAscension).toBeGreaterThanOrEqual(0);
    expect(r.rightAscension).toBeLessThan(TAU);
  });

  it('negative declination for a target below the equator', () => {
    const r = RadecTopocentric.fromStateVector(st([3, 4, -12], [0, 0, 0]), st([0, 0, 0], [0, 0, 0]));

    expect(r.declination).toBeCloseTo(-Math.asin(12 / 13), 12);
  });

  it('on the polar axis the right ascension comes from the velocity direction', () => {
    const r = RadecTopocentric.fromStateVector(st([0, 0, 5], [-1, 2, 0]), st([0, 0, 0], [0, 0, 0]));

    expect(r.declination).toBeCloseTo(Math.PI / 2, 12);
    expect(r.rightAscension).toBeCloseTo(Math.atan2(2, -1), 12);
    expect(r.range).toBeCloseTo(5, 12);
    expect(r.rangeRate).toBeCloseTo(0, 12);
  });

  it('on the south polar axis the declination is -pi/2', () => {
    const r = RadecTopocentric.fromStateVector(st([0, 0, -5], [1, 1, 0]), st([0, 0, 0], [0, 0, 0]));

    expect(r.declination).toBeCloseTo(-Math.PI / 2, 12);
    expect(r.rightAscension).toBeCloseTo(Math.PI / 4, 12);
  });

  it('inverse: position(site) and velocity(site) reproduce the original state', () => {
    const state = st([4, -4, 12], [1.5, -2.5, 3.5]);
    const site = st([1, 0.5, -0.25], [0.5, 0.25, 0.125]);
    const r = RadecTopocentric.fromStateVector(state, site);
    const p = r.position(site);
    const v = r.velocity(site);

    expect(p.subtract(state.position).magnitude()).toBeLessThan(1e-12);
    expect(v.subtract(state.velocity).magnitude()).toBeLessThan(1e-12);
  });
});

describe('RadecTopocentric degrees and rates (mutation)', () => {
  it('fromDegrees wraps right ascension and converts rates', () => {
    const a = RadecTopocentric.fromDegrees(epoch, 370 as Degrees, 45 as Degrees);
    const b = RadecTopocentric.fromDegrees(epoch, -10 as Degrees, -45 as Degrees);

    expect(a.rightAscension).toBeCloseTo(10 * DEG2RAD, 12);
    expect(b.rightAscension).toBeCloseTo(350 * DEG2RAD, 12);
    expect(b.declination).toBeCloseTo(-45 * DEG2RAD, 12);
    expect(a.rightAscensionRate).toBeNull();
    expect(a.declinationRate).toBeNull();
    expect(a.range).toBeUndefined();
    expect(a.rangeRate).toBeUndefined();
    const c = RadecTopocentric.fromDegrees(epoch, 10 as Degrees, 20 as Degrees, 500 as Kilometers, 0.5 as never, -0.25 as never, 1.5 as KilometersPerSecond);

    expect(c.rightAscensionRate).toBeCloseTo(0.5 * DEG2RAD, 15);
    expect(c.declinationRate).toBeCloseTo(-0.25 * DEG2RAD, 15);
    expect(c.range).toBe(500);
    expect(c.rangeRate).toBe(1.5);
    // zero rates are numbers, not null
    const z = RadecTopocentric.fromDegrees(epoch, 10 as Degrees, 20 as Degrees, undefined, 0 as never, 0 as never);

    expect(z.rightAscensionRate).toBe(0);
    expect(z.declinationRate).toBe(0);
  });

  it('degree getters normalize right ascension to [0, 360) and keep declination signed', () => {
    expect(rd(-0.5, -0.25).rightAscensionDegrees).toBeCloseTo(360 - 0.5 / DEG2RAD, 9);
    expect(rd(7, 0).rightAscensionDegrees).toBeCloseTo((7 - TAU) / DEG2RAD, 9);
    expect(rd(1, -0.25).declinationDegrees).toBeCloseTo(-0.25 / DEG2RAD, 9);
    expect(rd(0, 0).rightAscensionDegrees).toBe(0);
  });

  it('rate degree getters are null when unset and converted when set (including zero)', () => {
    expect(rd(1, 0).rightAscensionRateDegrees).toBeNull();
    expect(rd(1, 0).declinationRateDegrees).toBeNull();
    expect(rd(1, 0, 1, null, null).rightAscensionRateDegrees).toBeNull();
    const r = rd(1, 0, 1, 0.02, -0.04);

    expect(r.rightAscensionRateDegrees).toBeCloseTo(0.02 / DEG2RAD, 12);
    expect(r.declinationRateDegrees).toBeCloseTo(-0.04 / DEG2RAD, 12);
    expect(rd(1, 0, 1, 0, 0).rightAscensionRateDegrees).toBe(0);
    expect(rd(1, 0, 1, 0, 0).declinationRateDegrees).toBe(0);
  });
});

describe('RadecTopocentric position, velocity, line of sight, angle (mutation)', () => {
  const site = st([10, 20, 30], [0.1, 0.2, 0.3]);

  it('position uses range argument first, then own range, then 1 km, and adds the site', () => {
    const r = rd(Math.PI / 2, 0, 5);
    const p1 = r.position(site, 7 as Kilometers);
    const p2 = r.position(site);
    const p3 = rd(Math.PI / 2, 0).position(site);

    expect(p1.x).toBeCloseTo(10, 12);
    expect(p1.y).toBeCloseTo(27, 12);
    expect(p2.y).toBeCloseTo(25, 12);
    expect(p3.y).toBeCloseTo(21, 12);
    expect(p3.z).toBeCloseTo(30, 12);
  });

  it('position for a 30 deg declination at RA 0 follows spherical-to-Cartesian', () => {
    const p = rd(0, Math.PI / 6, 100).position(st([0, 0, 0], [0, 0, 0]));

    expect(p.x).toBeCloseTo(100 * Math.cos(Math.PI / 6), 12);
    expect(p.y).toBeCloseTo(0, 12);
    expect(p.z).toBeCloseTo(50, 12);
  });

  it('velocity throws unless both angular rates are numbers', () => {
    expect(() => rd(1, 0).velocity(site)).toThrow('Velocity unsolvable, missing ra/dec rates.');
    expect(() => rd(1, 0, 1, 0.1, null).velocity(site)).toThrow('Velocity unsolvable, missing ra/dec rates.');
    expect(() => rd(1, 0, 1, null, 0.1).velocity(site)).toThrow('Velocity unsolvable, missing ra/dec rates.');
    expect(() => rd(1, 0, 1, 0, 0).velocity(site)).not.toThrow();
  });

  it('velocity at RA 0, dec 0 maps range rate to +X and angular rates to +Y / +Z, plus the site velocity', () => {
    // v = rdot*xhat + r*raDot*yhat + r*decDot*zhat at (ra, dec) = (0, 0)
    const r = rd(0, 0, 100, 0.01, 0.02, 3);
    const v = r.velocity(site);

    expect(v.x).toBeCloseTo(3 + 0.1, 12);
    expect(v.y).toBeCloseTo(100 * 0.01 + 0.2, 12);
    expect(v.z).toBeCloseTo(100 * 0.02 + 0.3, 12);
  });

  it('velocity arguments override own range / rangeRate; defaults are 1 km and 0 km/s', () => {
    const r = rd(0, 0, 100, 0.01, 0.02, 3);
    const o = r.velocity(site, 10 as Kilometers, 5 as KilometersPerSecond);

    expect(o.x).toBeCloseTo(5.1, 12);
    expect(o.y).toBeCloseTo(0.1 + 0.2, 12);
    expect(o.z).toBeCloseTo(0.2 + 0.3, 12);
    const d = rd(0, 0, undefined, 0.01, 0.02).velocity(site);

    expect(d.x).toBeCloseTo(0.1, 12);
    expect(d.y).toBeCloseTo(0.01 + 0.2, 12);
    expect(d.z).toBeCloseTo(0.02 + 0.3, 12);
  });

  it('lineOfSight is the unit vector (cos d cos a, cos d sin a, sin d)', () => {
    const los = rd(2, -0.7).lineOfSight();

    expect(los.x).toBeCloseTo(Math.cos(-0.7) * Math.cos(2), 12);
    expect(los.y).toBeCloseTo(Math.cos(-0.7) * Math.sin(2), 12);
    expect(los.z).toBeCloseTo(Math.sin(-0.7), 12);
    expect(los.magnitude()).toBeCloseTo(1, 12);
  });

  it('angle between orthogonal directions is 90 deg for both methods; default is the cosine method', () => {
    const a = rd(0, 0);
    const b = rd(Math.PI / 2, 0);
    const c = rd(0, Math.PI / 2);

    expect(a.angle(b)).toBeCloseTo(Math.PI / 2, 12);
    expect(a.angle(b, AngularDistanceMethod.Haversine)).toBeCloseTo(Math.PI / 2, 12);
    expect(a.angleDegrees(b)).toBeCloseTo(90, 9);
    expect(a.angleDegrees(c, AngularDistanceMethod.Haversine)).toBeCloseTo(90, 9);
    expect(a.angleDegrees(rd(Math.PI, 0))).toBeCloseTo(180, 6);
    expect(a.angleDegrees(a)).toBeCloseTo(0, 6);
    // 10 deg of RA at declination 60 deg spans 10 * cos 60 = about 4.98 deg of arc: cos d = sin60 sin60 + cos60 cos60 cos 10
    const e = rd(0, Math.PI / 3);
    const f = rd(10 * DEG2RAD, Math.PI / 3);
    const expected = Math.acos(0.75 + 0.25 * Math.cos(10 * DEG2RAD));

    expect(e.angle(f)).toBeCloseTo(expected, 12);
    expect(e.angle(f, AngularDistanceMethod.Haversine)).toBeCloseTo(expected, 12);
  });
});
