import { Degrees, Kilometers, Radians, SpaceObjectType } from '../../types/types';
import { DEFAULT_INTERPOLATOR, DEFAULT_LAGRANGE_ORDER, InterpolatorType } from '../InterpolatorType';
import { LandObject } from '../LandObject';
import { Marker } from '../Marker';
import { Star } from '../Star';

const J2000_DATE = new Date('2000-01-01T12:00:00Z');
// GMST at J2000.0 (IAU 1982): 280.46061837 degrees
const GMST_J2000_RAD = (280.46061837 * Math.PI) / 180;
const DEG = Math.PI / 180;

describe('Star construction, clone and serialization', () => {
  const full = (): Star =>
    new Star({
      id: 11,
      name: 'Sirius',
      ra: 1.7 as Radians,
      dec: -0.29 as Radians,
      bf: 'Alp CMa',
      h: 'HR2491',
      pname: 'Sirius',
      vmag: -1.46,
      constellation: 'CMa',
      colorTemp: 9940,
      hr: 2491,
      flamsteed: '9',
      bayer: 'Alpha',
      active: false,
      metadata: { k: 1 },
    });

  it('forces the STAR type and defaults the string fields to empty', () => {
    const s = new Star({ ra: 0 as Radians, dec: 0 as Radians, type: SpaceObjectType.PAYLOAD });

    expect(s.type).toBe(SpaceObjectType.STAR);
    expect(s.isStar()).toBe(true);
    expect([s.bf, s.h, s.pname]).toEqual(['', '', '']);
    expect([s.vmag, s.constellation, s.colorTemp, s.hr, s.flamsteed, s.bayer]).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('serializes every field', () => {
    expect(full().serialize()).toEqual({
      type: 'Star',
      id: 11,
      name: 'Sirius',
      objectType: SpaceObjectType.STAR,
      active: false,
      metadata: { k: 1 },
      ra: 1.7,
      dec: -0.29,
      bf: 'Alp CMa',
      h: 'HR2491',
      pname: 'Sirius',
      vmag: -1.46,
      constellation: 'CMa',
      colorTemp: 9940,
      hr: 2491,
      flamsteed: '9',
      bayer: 'Alpha',
    });
  });

  it('clones every field and copies metadata rather than sharing it', () => {
    const s = full();
    const c = s.clone();

    expect(c).not.toBe(s);
    expect(c.serialize()).toEqual(s.serialize());
    expect(c.metadata).not.toBe(s.metadata);
    c.metadata!.k = 2;
    expect(s.metadata).toEqual({ k: 1 });
  });

  it('clones an object without metadata as undefined metadata', () => {
    expect(new Star({ ra: 0 as Radians, dec: 0 as Radians }).clone().metadata).toBeUndefined();
  });
});

describe('Star geometry', () => {
  it('eci places the star on a 250000 km sphere along its right ascension and declination', () => {
    const cases: [number, number, [number, number, number]][] = [
      [0, 0, [1, 0, 0]],
      [Math.PI / 2, 0, [0, 1, 0]],
      [0, Math.PI / 2, [0, 0, 1]],
      [Math.PI, 0, [-1, 0, 0]],
      [0, -Math.PI / 2, [0, 0, -1]],
    ];

    for (const [ra, dec, dir] of cases) {
      const p = new Star({ ra: ra as Radians, dec: dec as Radians }).eci(undefined, J2000_DATE);

      // TEME vs J2000 at the J2000 epoch differs by nutation only (< 20 arcsec = 25 km at this range).
      expect(Math.hypot(p.x, p.y, p.z)).toBeCloseTo(250000, -1);
      expect(Math.abs(p.x - dir[0] * 250000)).toBeLessThan(40);
      expect(Math.abs(p.y - dir[1] * 250000)).toBeLessThan(40);
      expect(Math.abs(p.z - dir[2] * 250000)).toBeLessThan(40);
    }
  });

  it('eci combines declination and right ascension for an off-axis star', () => {
    const ra = 60 * DEG;
    const dec = 30 * DEG;
    const p = new Star({ ra: ra as Radians, dec: dec as Radians }).eci(undefined, J2000_DATE);

    expect(Math.abs(p.x - 250000 * Math.cos(dec) * Math.cos(ra))).toBeLessThan(40);
    expect(Math.abs(p.y - 250000 * Math.cos(dec) * Math.sin(ra))).toBeLessThan(40);
    expect(Math.abs(p.z - 250000 * Math.sin(dec))).toBeLessThan(40);
  });

  it('rae of a star on the local meridian south of zenith has azimuth 180 and elevation 90-(lat-dec)', () => {
    const star = new Star({ ra: GMST_J2000_RAD as Radians, dec: (10 * DEG) as Radians });
    const rae = star.rae({ lat: 40 as Degrees, lon: 0 as Degrees, alt: 0 as Kilometers }, J2000_DATE);

    expect(rae.el).toBeCloseTo(60, 1);
    expect(rae.az).toBeCloseTo(180, 1);
    expect(rae.rng).toBe(250000);
  });

  it('rae respects observer longitude (local sidereal time shifts with longitude)', () => {
    const star = new Star({ ra: (GMST_J2000_RAD - 90 * DEG) as Radians, dec: (10 * DEG) as Radians });
    const rae = star.rae({ lat: 40 as Degrees, lon: -90 as Degrees, alt: 0 as Kilometers }, J2000_DATE);

    expect(rae.el).toBeCloseTo(60, 1);
    expect(rae.az).toBeCloseTo(180, 1);
  });

  it('rae of the north celestial pole has elevation equal to latitude', () => {
    const star = new Star({ ra: 0 as Radians, dec: (Math.PI / 2) as Radians });

    expect(star.rae({ lat: 35 as Degrees, lon: 20 as Degrees, alt: 0 as Kilometers }, J2000_DATE).el).toBeCloseTo(35, 1);
    expect(star.rae({ lat: -35 as Degrees, lon: 20 as Degrees, alt: 0 as Kilometers }, J2000_DATE).el).toBeCloseTo(-35, 1);
  });

  it('rae uses a default observer at 0,0 and a default date without throwing', () => {
    const rae = new Star({ ra: 0 as Radians, dec: (Math.PI / 2) as Radians }).rae();

    // pole seen from the equator sits on the horizon (within the precession offset since J2000)
    expect(Math.abs(rae.el)).toBeLessThan(0.5);
  });
});

describe('LandObject, Marker and InterpolatorType', () => {
  it('LandObject keeps coordinates and serializes them', () => {
    const l = new LandObject({ id: 2, name: 'Site', lat: 12 as Degrees, lon: -34 as Degrees, alt: 0.5 as Kilometers, country: 'US', Code: 'X1' });

    expect(l.isLandObject()).toBe(true);
    expect(l.serialize()).toMatchObject({ type: 'LandObject', id: 2, name: 'Site', lat: 12, lon: -34, alt: 0.5, country: 'US', Code: 'X1' });
    expect(new LandObject({ lat: 1 as Degrees, lon: 2 as Degrees, alt: 3 as Kilometers }).serialize()).toMatchObject({
      country: undefined,
      Code: undefined,
    });
  });

  it('Marker reports itself as a marker with no extra serialized fields', () => {
    const m = new Marker({ id: 1, name: 'M' });

    expect(m.isMarker()).toBe(true);
    expect(m.serialize()).toEqual({
      type: 'Marker',
      id: 1,
      name: 'M',
      objectType: SpaceObjectType.UNKNOWN,
      active: true,
      metadata: undefined,
    });
  });

  it('InterpolatorType has the documented string values and defaults', () => {
    expect(InterpolatorType.LAGRANGE).toBe('lagrange');
    expect(InterpolatorType.CHEBYSHEV).toBe('chebyshev');
    expect(InterpolatorType.CUBIC_SPLINE).toBe('cubic-spline');
    expect(InterpolatorType.VERLET_BLEND).toBe('verlet-blend');
    expect(DEFAULT_INTERPOLATOR).toBe(InterpolatorType.LAGRANGE);
    expect(DEFAULT_LAGRANGE_ORDER).toBe(10);
  });
});
