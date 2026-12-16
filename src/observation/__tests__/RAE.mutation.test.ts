import { describe, expect, it } from 'vitest';
import { RAE } from '../RAE';
import { ITRF } from '../../coordinate/ITRF';
import { EpochUTC } from '../../time/EpochUTC';
import { Vector3D } from '../../operations/Vector3D';
import { Degrees, Kilometers, KilometersPerSecond } from '../../types/types';

const epoch = EpochUTC.fromDateTime(new Date('2024-01-13T03:00:00Z'));

describe('RAE degree/radian handling', () => {
  it('fromDegrees converts angles and angular rates from degrees to radians', () => {
    const r = RAE.fromDegrees(epoch, 100 as Kilometers, 90 as Degrees, 30 as Degrees, 0.5, 2, -3);

    expect(r.azRad).toBeCloseTo(Math.PI / 2, 12);
    expect(r.elRad).toBeCloseTo(Math.PI / 6, 12);
    expect(r.azRateRad).toBeCloseTo((2 * Math.PI) / 180, 12);
    expect(r.elRateRad).toBeCloseTo((-3 * Math.PI) / 180, 12);
    expect(r.rngRate).toBe(0.5);
  });

  it('fromDegrees leaves missing rates undefined', () => {
    const r = RAE.fromDegrees(epoch, 100 as Kilometers, 10 as Degrees, 20 as Degrees);

    expect(r.azRateRad).toBeUndefined();
    expect(r.elRateRad).toBeUndefined();
    expect(r.azRate).toBeUndefined();
    expect(r.elRate).toBeUndefined();
  });

  it('degree getters convert radians back, including the rates', () => {
    const r = RAE.fromDegrees(epoch, 100 as Kilometers, 123 as Degrees, -45 as Degrees, 0, 2, -3);

    expect(r.az).toBeCloseTo(123, 10);
    expect(r.el).toBeCloseTo(-45, 10);
    expect(r.azRate).toBeCloseTo(2, 10);
    expect(r.elRate).toBeCloseTo(-3, 10);
    expect(RAE.fromDegrees(epoch, 1 as Kilometers, 0 as Degrees, 0 as Degrees, 0, 0, 0).azRate).toBe(0);
  });
});

describe('RAE.fromStateVector near zenith', () => {
  it('reports zero azimuth rate when the horizontal offset is round-off (undefined azimuth)', () => {
    const s = new ITRF(epoch, new Vector3D(6378.137 as Kilometers, 0 as Kilometers, 0 as Kilometers), Vector3D.origin as Vector3D<KilometersPerSecond>).toJ2000();
    const t = new ITRF(
      epoch,
      new Vector3D(6878.137 as Kilometers, 0 as Kilometers, 0 as Kilometers),
      new Vector3D(0 as KilometersPerSecond, 0 as KilometersPerSecond, 7 as KilometersPerSecond),
    ).toJ2000();
    const rae = RAE.fromStateVector(t, s);

    expect(rae.azRateRad).toBe(0);
    expect(rae.elRateRad).toBeLessThan(0);
    expect(rae.rng).toBeCloseTo(500, 6);
  });

  it('reports a nonzero azimuth rate for a clearly off-zenith pass', () => {
    // Site at lat 0 / lon 0; target 500 km up and 50 km east, moving north at 7 km/s
    const s = new ITRF(epoch, new Vector3D(6378.137 as Kilometers, 0 as Kilometers, 0 as Kilometers), Vector3D.origin as Vector3D<KilometersPerSecond>).toJ2000();
    const t = new ITRF(
      epoch,
      new Vector3D(6878.137 as Kilometers, 50 as Kilometers, 0 as Kilometers),
      new Vector3D(0 as KilometersPerSecond, 0 as KilometersPerSecond, 7 as KilometersPerSecond),
    ).toJ2000();
    const rae = RAE.fromStateVector(t, s);
    // Local frame: east 50, up 500, north velocity 7: az = 90 deg (east), azimuth rate from the north motion
    // d(az)/dt = (vN * E - vE * N) / (E^2 + N^2) with the az-from-north convention = -vN * ... sign checked below.

    expect(rae.az).toBeCloseTo(90, 1);
    expect(Math.abs(rae.azRateRad!)).toBeCloseTo(7 / 50, 3);
    expect(rae.azRateRad!).toBeLessThan(0); // moving north of an eastern bearing decreases azimuth
  });

  it('treats a 1e-7 km horizontal offset at 500 km (2e-10 rad) as zenith: azimuth rate 0, not a huge number', () => {
    const s = new ITRF(epoch, new Vector3D(6378.137 as Kilometers, 0 as Kilometers, 0 as Kilometers), Vector3D.origin as Vector3D<KilometersPerSecond>).toJ2000();
    const t = new ITRF(
      epoch,
      new Vector3D(6878.137 as Kilometers, 1e-7 as Kilometers, 0 as Kilometers),
      new Vector3D(0 as KilometersPerSecond, 0 as KilometersPerSecond, 7 as KilometersPerSecond),
    ).toJ2000();
    const rae = RAE.fromStateVector(t, s);

    expect(rae.azRateRad).toBe(0);
    expect(rae.elRateRad).toBeCloseTo(-7 / 500, 6);
  });
});

describe('RAE.fromStateVector exact-zenith and exact-threshold branches (round 2)', () => {
  // States whose toITRF() returns exact ITRF vectors, so no frame round-off perturbs the geometry. Site at lat 0, lon 0.
  const siteItrf = new ITRF(epoch, new Vector3D(6378.137 as Kilometers, 0 as Kilometers, 0 as Kilometers), Vector3D.origin as Vector3D<KilometersPerSecond>);
  const asState = (e: ITRF) => ({ epoch, toITRF: () => e }) as unknown as Parameters<typeof RAE.fromStateVector>[0];
  const site = asState(siteItrf);
  const target = (x: number, y: number, z: number, v: [number, number, number]) =>
    asState(new ITRF(
      epoch,
      new Vector3D((6378.137 + x) as Kilometers, y as Kilometers, z as Kilometers),
      new Vector3D(v[0] as KilometersPerSecond, v[1] as KilometersPerSecond, v[2] as KilometersPerSecond),
    ));

  it('directly overhead: azimuth is taken from the horizontal velocity direction (east-moving -> 90 deg)', () => {
    // relative r = (500, 0, 0) is straight up at lat 0 / lon 0; velocity 3 km/s toward ITRF +Y = east
    const rae = RAE.fromStateVector(target(500, 0, 0, [0, 3, 0]), site);

    expect(rae.elRad).toBe(Math.PI / 2);
    expect(rae.azRad).toBeCloseTo(Math.PI / 2, 9);
  });

  it('directly overhead, moving north (ITRF +Z): azimuth 0 from the velocity direction', () => {
    const rae = RAE.fromStateVector(target(500, 0, 0, [0, 0, 3]), site);
    const az = rae.azRad;

    expect(Math.min(az, 2 * Math.PI - az)).toBeCloseTo(0, 9);
  });

  it('directly overhead, moving west (ITRF -Y): azimuth 270 deg', () => {
    expect(RAE.fromStateVector(target(500, 0, 0, [0, -3, 0]), site).azRad).toBeCloseTo(1.5 * Math.PI, 9);
  });

  it('a horizontal offset of exactly 1e-9 of the range counts as zenith (strict > comparison)', () => {
    // y found by scanning doubles so that the computed horizontal magnitude (including the 3e-14 rotY residue of the
    // radial component) equals 1e-9 * 500 exactly: sqrt(pS^2 + pE^2) === 1e-9 * pMag
    const rae = RAE.fromStateVector(target(500, 4.999999999999991e-7, 0, [0, 0, 7]), site);

    expect(rae.rng).toBe(500);
    expect(rae.azRateRad).toBe(0);
  });

  it('an offset just above the threshold uses the full azimuth-rate formula', () => {
    const e = 1e-9 * 500 * 1.01;
    const rae = RAE.fromStateVector(target(500, e, 0, [0, 0, 7]), site);

    expect(Math.abs(rae.azRateRad!)).toBeGreaterThan(1e6);
  });
});
