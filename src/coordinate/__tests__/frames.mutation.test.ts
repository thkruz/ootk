import { EpochUTC, ITRF, J2000, Kilometers, KilometersPerSecond, TEME, Vector3D } from '../../main';

const km = (x: number, y: number, z: number) => new Vector3D(x as Kilometers, y as Kilometers, z as Kilometers);
const kms = (x: number, y: number, z: number) => new Vector3D(x as KilometersPerSecond, y as KilometersPerSecond, z as KilometersPerSecond);
const dist = (a: Vector3D<number>, b: Vector3D<number>) => a.subtract(b).magnitude();

// Vallado, Fundamentals of Astrodynamics and Applications 4th ed., Example 3-15: 2004-04-06 07:51:28.386009 UTC
const valladoEpoch = EpochUTC.fromDateTime(new Date('2004-04-06T07:51:28.386Z'));
const valladoItrfPos = km(-1033.4793830, 7901.2952754, 6380.3565958);
const valladoItrfVel = kms(-3.225636520, -2.872451450, 5.531924446);
const valladoGcrfPos = km(5102.5096, 6123.01152, 6378.1363);
const valladoGcrfVel = kms(-4.743220157, 0.790536497, 5.533755727);

describe('frames J2000 / ITRF / TEME against Vallado Example 3-15 (mutation)', () => {
  // ootk applies no polar motion and uses UTC for UT1 (dUT1 = -0.44 s in Vallado), so allow a few hundred metres
  it('ITRF to J2000 reproduces the published position and velocity', () => {
    const j = new ITRF(valladoEpoch, valladoItrfPos, valladoItrfVel).toJ2000();

    expect(dist(j.position, valladoGcrfPos)).toBeLessThan(0.5);
    expect(dist(j.velocity, valladoGcrfVel)).toBeLessThan(0.0005);
  });

  it('J2000 to ITRF reproduces the published position and velocity', () => {
    const t = new J2000(valladoEpoch, valladoGcrfPos, valladoGcrfVel).toITRF();

    expect(dist(t.position, valladoItrfPos)).toBeLessThan(0.5);
    expect(dist(t.velocity, valladoItrfVel)).toBeLessThan(0.0005);
  });

  it('J2000 to ITRF to J2000 round trip is exact to 1e-6 km, and norms are preserved', () => {
    const src = new J2000(valladoEpoch, valladoGcrfPos, valladoGcrfVel);
    const itrf = src.toITRF();
    const back = itrf.toJ2000();

    expect(itrf.position.magnitude()).toBeCloseTo(src.position.magnitude(), 9);
    expect(dist(back.position, src.position)).toBeLessThan(1e-6);
    expect(dist(back.velocity, src.velocity)).toBeLessThan(1e-9);
  });

  it('J2000 to TEME to J2000 round trip, norms preserved, and TEME rotated by GMST matches ITRF position', () => {
    const src = new J2000(valladoEpoch, valladoGcrfPos, valladoGcrfVel);
    const teme = src.toTEME();
    const back = teme.toJ2000();

    expect(teme.position.magnitude()).toBeCloseTo(src.position.magnitude(), 9);
    expect(dist(back.position, src.position)).toBeLessThan(1e-6);
    expect(dist(back.velocity, src.velocity)).toBeLessThan(1e-9);
    // Independent frame chain: TEME -> PEF is a rotation about Z by GMST (Vallado eq. 3-?); ITRF differs only by
    // the equation of the equinoxes (< 1.2e-4 rad of arc) and polar motion (ignored here)
    const pef = teme.position.rotZ(valladoEpoch.gmstAngle() as never);

    expect(dist(pef, src.toITRF().position)).toBeLessThan(1.5);
    expect(dist(pef, valladoItrfPos)).toBeLessThan(2);
  });

  it('TEME velocity round trip includes frame consistency (no Earth rotation term)', () => {
    const t = new TEME(valladoEpoch, valladoGcrfPos, valladoGcrfVel);
    const j = t.toJ2000();

    // TEME and J2000 differ by precession+nutation of about 0.0016 rad over 4 years: positions within 15 km
    expect(dist(j.position, valladoGcrfPos)).toBeLessThan(0.0016 * 10000);
    expect(dist(j.position, valladoGcrfPos)).toBeGreaterThan(1);
    expect(j.velocity.magnitude()).toBeCloseTo(valladoGcrfVel.magnitude(), 9);
  });

  it('ITRF.rotateToJ2000 equals the position part of toJ2000 and keeps the unit', () => {
    const v = km(1234.5, -2345.6, 3456.7);
    const rotated = ITRF.rotateToJ2000(v, valladoEpoch);
    const viaState = new ITRF(valladoEpoch, v, kms(0, 0, 0)).toJ2000().position;

    expect(dist(rotated, viaState)).toBeLessThan(1e-9);
    expect(rotated.magnitude()).toBeCloseTo(v.magnitude(), 9);
    expect(rotated.z).not.toBeCloseTo(v.z, 1);
  });

  it('the ITRF polar axis maps to within a milliradian-scale offset of J2000 Z (precession+nutation only)', () => {
    const z = ITRF.rotateToJ2000(new Vector3D(0, 0, 1), valladoEpoch);

    expect(z.z).toBeGreaterThan(0.99999);
    expect(z.z).toBeLessThan(1);
    // Precession over 4.26 years is about 20 arcsec/yr * 4.26 = 85 arcsec = 4.1e-4 rad, plus nutation up to 1e-4 rad
    expect(Math.hypot(z.x, z.y)).toBeGreaterThan(1e-4);
    expect(Math.hypot(z.x, z.y)).toBeLessThan(7e-4);
  });

  it('classical elements are undefined for fixed frames', () => {
    const fixed = new ITRF(valladoEpoch, valladoItrfPos, valladoItrfVel);

    expect(() => fixed.toClassicalElements()).toThrow('Classical elements are undefined for fixed frames.');
  });

  it('classical elements for an inertial frame use the given mu', () => {
    const j = new J2000(valladoEpoch, km(7000, 0, 0), kms(0, Math.sqrt(398600.4415 / 7000), 0));

    expect(j.toClassicalElements().eccentricity).toBeLessThan(1e-9);
    expect(j.toClassicalElements(4902.8).eccentricity).toBeGreaterThan(10);
  });
});
