import {
  AngularDistanceMethod, DEG2RAD, Degrees, EpochUTC, J2000, Kilometers, KilometersPerSecond, RadecGeocentric,
  Radians, RadiansPerSecond, Vector3D,
} from '../../main';

const TAU = 2 * Math.PI;
const epoch = EpochUTC.fromDateTime(new Date('2024-01-14T14:39:39.914Z'));
const km = (x: number, y: number, z: number) => new Vector3D(x as Kilometers, y as Kilometers, z as Kilometers);
const kms = (x: number, y: number, z: number) => new Vector3D(x as KilometersPerSecond, y as KilometersPerSecond, z as KilometersPerSecond);
const st = (p: [number, number, number], v: [number, number, number]) => new J2000(epoch, km(...p), kms(...v));
const rd = (ra: number, dec: number, ...rest: (number | null | undefined)[]) =>
  new RadecGeocentric(epoch, ra as Radians, dec as Radians, ...(rest as [Kilometers?, RadiansPerSecond?, RadiansPerSecond?, KilometersPerSecond?]));

describe('RadecGeocentric.fromStateVector (hand-derived)', () => {
  it('derives angles and rates for r = (3, 4, 12), v = (1, 2, 3)', () => {
    const r = RadecGeocentric.fromStateVector(st([3, 4, 12], [1, 2, 3]));

    expect(r.range).toBeCloseTo(13, 12);
    expect(r.rightAscension).toBeCloseTo(Math.atan2(4, 3), 12);
    expect(r.declination).toBeCloseTo(Math.asin(12 / 13), 12);
    expect(r.rangeRate).toBeCloseTo(47 / 13, 12);
    expect(r.rightAscensionRate).toBeCloseTo(2 / 25, 12);
    expect(r.declinationRate).toBeCloseTo(-57 / 845, 12);
    expect(r.epoch).toBe(epoch);
  });

  it.each([
    [[-3, -4, 12], Math.atan2(-4, -3) + TAU],
    [[-3, 4, 12], Math.atan2(4, -3)],
    [[3, -4, 12], Math.atan2(-4, 3) + TAU],
  ])('wraps right ascension into [0, 2pi) for r=%j', (p, ra) => {
    const r = RadecGeocentric.fromStateVector(st(p as [number, number, number], [0, 0, 0]));

    expect(r.rightAscension).toBeCloseTo(ra, 12);
    expect(r.rightAscension).toBeGreaterThanOrEqual(0);
    expect(r.rightAscension).toBeLessThan(TAU);
  });

  it('negative declination below the equator and negative velocity components', () => {
    const r = RadecGeocentric.fromStateVector(st([3, -4, -12], [-1, -2, -3]));

    expect(r.declination).toBeCloseTo(-Math.asin(12 / 13), 12);
    expect(r.rangeRate).toBeCloseTo((-3 + 8 + 36) / 13, 12);
    expect(r.rightAscensionRate).toBeCloseTo((3 * -2 - -4 * -1) / 25, 12);
  });

  it('on the polar axis the right ascension comes from the velocity direction', () => {
    const r = RadecGeocentric.fromStateVector(st([0, 0, 5], [-1, 2, 0]));

    expect(r.declination).toBeCloseTo(Math.PI / 2, 12);
    expect(r.rightAscension).toBeCloseTo(Math.atan2(2, -1), 12);
    expect(RadecGeocentric.fromStateVector(st([0, 0, -5], [1, 1, 0])).declination).toBeCloseTo(-Math.PI / 2, 12);
  });

  it('inverse: position() and velocity() reproduce the original state', () => {
    const state = st([4, -4, 12], [1.5, -2.5, 3.5]);
    const r = RadecGeocentric.fromStateVector(state);

    expect(r.position().subtract(state.position).magnitude()).toBeLessThan(1e-12);
    expect(r.velocity().subtract(state.velocity).magnitude()).toBeLessThan(1e-12);
  });
});

describe('RadecGeocentric degrees, rates and geometry (mutation)', () => {
  it('fromDegrees wraps right ascension and converts rates', () => {
    const a = RadecGeocentric.fromDegrees(epoch, 370 as Degrees, 45 as Degrees);
    const b = RadecGeocentric.fromDegrees(epoch, -10 as Degrees, -45 as Degrees);

    expect(a.rightAscension).toBeCloseTo(10 * DEG2RAD, 12);
    expect(b.rightAscension).toBeCloseTo(350 * DEG2RAD, 12);
    expect(b.declination).toBeCloseTo(-45 * DEG2RAD, 12);
    expect(a.rightAscensionRate).toBeNull();
    expect(a.declinationRate).toBeNull();
    const c = RadecGeocentric.fromDegrees(epoch, 10 as Degrees, 20 as Degrees, 500 as Kilometers, 0.5 as never, -0.25 as never, 1.5 as KilometersPerSecond);

    expect(c.rightAscensionRate).toBeCloseTo(0.5 * DEG2RAD, 15);
    expect(c.declinationRate).toBeCloseTo(-0.25 * DEG2RAD, 15);
    expect(c.range).toBe(500);
    expect(c.rangeRate).toBe(1.5);
    const z = RadecGeocentric.fromDegrees(epoch, 10 as Degrees, 20 as Degrees, undefined, 0 as never, 0 as never);

    expect(z.rightAscensionRate).toBe(0);
    expect(z.declinationRate).toBe(0);
  });

  it('degree getters', () => {
    expect(rd(-0.5, -0.25).rightAscensionDegrees).toBeCloseTo(360 - 0.5 / DEG2RAD, 9);
    expect(rd(7, 0).rightAscensionDegrees).toBeCloseTo((7 - TAU) / DEG2RAD, 9);
    expect(rd(1, -0.25).declinationDegrees).toBeCloseTo(-0.25 / DEG2RAD, 9);
    expect(rd(1, 0).rightAscensionRateDegrees).toBeNull();
    expect(rd(1, 0).declinationRateDegrees).toBeNull();
    const r = rd(1, 0, 1, 0.02, -0.04);

    expect(r.rightAscensionRateDegrees).toBeCloseTo(0.02 / DEG2RAD, 12);
    expect(r.declinationRateDegrees).toBeCloseTo(-0.04 / DEG2RAD, 12);
    expect(rd(1, 0, 1, 0, 0).rightAscensionRateDegrees).toBe(0);
    expect(rd(1, 0, 1, 0, 0).declinationRateDegrees).toBe(0);
  });

  it('position uses the argument range, then own range, then 1 km', () => {
    const r = rd(Math.PI / 2, 0, 5);

    expect(r.position(7 as Kilometers).y).toBeCloseTo(7, 12);
    expect(r.position().y).toBeCloseTo(5, 12);
    expect(rd(Math.PI / 2, 0).position().y).toBeCloseTo(1, 12);
    const p = rd(0, Math.PI / 6, 100).position();

    expect(p.x).toBeCloseTo(100 * Math.cos(Math.PI / 6), 12);
    expect(p.z).toBeCloseTo(50, 12);
  });

  it('velocity throws unless both angular rates are numbers, and maps rates at (0, 0)', () => {
    expect(() => rd(1, 0).velocity()).toThrow('Velocity unsolvable, missing ra/dec rates.');
    expect(() => rd(1, 0, 1, 0.1, null).velocity()).toThrow('Velocity unsolvable, missing ra/dec rates.');
    expect(() => rd(1, 0, 1, null, 0.1).velocity()).toThrow('Velocity unsolvable, missing ra/dec rates.');
    expect(() => rd(1, 0, 1, 0, 0).velocity()).not.toThrow();
    const v = rd(0, 0, 100, 0.01, 0.02, 3).velocity();

    expect(v.x).toBeCloseTo(3, 12);
    expect(v.y).toBeCloseTo(1, 12);
    expect(v.z).toBeCloseTo(2, 12);
    const o = rd(0, 0, 100, 0.01, 0.02, 3).velocity(10 as Kilometers, 5 as KilometersPerSecond);

    expect(o.x).toBeCloseTo(5, 12);
    expect(o.y).toBeCloseTo(0.1, 12);
    expect(o.z).toBeCloseTo(0.2, 12);
    const d = rd(0, 0, undefined, 0.01, 0.02).velocity();

    expect(d.x).toBeCloseTo(0, 12);
    expect(d.y).toBeCloseTo(0.01, 12);
    expect(d.z).toBeCloseTo(0.02, 12);
  });

  it('angle is 90 deg between orthogonal directions for both methods and matches the spherical law of cosines', () => {
    const a = rd(0, 0);
    const b = rd(Math.PI / 2, 0);

    expect(a.angle(b)).toBeCloseTo(Math.PI / 2, 12);
    expect(a.angle(b, AngularDistanceMethod.Haversine)).toBeCloseTo(Math.PI / 2, 12);
    expect(a.angleDegrees(b)).toBeCloseTo(90, 9);
    expect(a.angleDegrees(rd(0, Math.PI / 2), AngularDistanceMethod.Haversine)).toBeCloseTo(90, 9);
    const e = rd(0, Math.PI / 3);
    const f = rd(10 * DEG2RAD, Math.PI / 3);
    const expected = Math.acos(0.75 + 0.25 * Math.cos(10 * DEG2RAD));

    expect(e.angle(f)).toBeCloseTo(expected, 12);
    expect(e.angle(f, AngularDistanceMethod.Haversine)).toBeCloseTo(expected, 12);
    expect(e.angleDegrees(f)).toBeCloseTo(expected / DEG2RAD, 9);
  });
});
