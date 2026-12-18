import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  azel2uv, calcGmst, calcIncFromAz, calcInertAz, ecef2eci, ecef2enu, ecef2rae, eci2ecef, eci2lla, eci2rae, enu2rf,
  jday, lla2ecef, lla2eci, lla2sez, llaRad2ecef, llaRad2eci, rae2ecef, rae2eci, rae2enu, rae2sez, rae2raeOffBoresight,
  sez2rae, uv2azel,
} from '../transforms';
import { TransformCache } from '../TransformCache';
import { ValidationError } from '../../errors';
import { Earth } from '../../body/Earth';
import { Degrees, EcefVec3, Kilometers, LlaVec3, Radians } from '../../types/types';
import { PhasedArrayRadar } from '../../sensor/PhasedArrayRadar';

const A = 6378.137;
const B = 6356.752314245179; // WGS84 a * (1 - 1/298.257223563)
const d2r = (d: number) => (d * Math.PI) / 180;

describe('rotations by GMST', () => {
  it('ecef2eci rotates +x by a quarter turn onto +y and keeps z', () => {
    const r = ecef2eci({ x: 1, y: 0, z: 5 } as EcefVec3, Math.PI / 2);

    expect(r.x).toBeCloseTo(0, 12);
    expect(r.y).toBeCloseTo(1, 12);
    expect(r.z).toBe(5);
    const s = ecef2eci({ x: 0, y: 1, z: 0 } as EcefVec3, Math.PI / 2);

    expect(s.x).toBeCloseTo(-1, 12);
    expect(s.y).toBeCloseTo(0, 12);
  });
  it('eci2ecef is the inverse rotation', () => {
    const r = eci2ecef({ x: 0, y: 1, z: 7 } as never, Math.PI / 2);

    expect(r.x).toBeCloseTo(1, 12);
    expect(r.y).toBeCloseTo(0, 12);
    expect(r.z).toBe(7);
    const s = eci2ecef({ x: 1, y: 0, z: 0 } as never, Math.PI / 2);

    expect(s.x).toBeCloseTo(0, 12);
    expect(s.y).toBeCloseTo(-1, 12);
    const rt = eci2ecef(ecef2eci({ x: 1234, y: -4321, z: 99 } as EcefVec3, 2.2) as never, 2.2);

    expect(rt.x).toBeCloseTo(1234, 8);
    expect(rt.y).toBeCloseTo(-4321, 8);
  });
});

describe('ecef2enu', () => {
  it('equator/prime meridian: east=y, north=z, up=x', () => {
    const r = ecef2enu({ x: 1, y: 2, z: 3 } as EcefVec3, { lat: 0 as Radians, lon: 0 as Radians, alt: 0 });

    expect(r.x).toBeCloseTo(2, 12);
    expect(r.y).toBeCloseTo(3, 12);
    expect(r.z).toBeCloseTo(1, 12);
  });
  it('north pole: north=-x, up=z', () => {
    const r = ecef2enu({ x: 1, y: 2, z: 3 } as EcefVec3, { lat: (Math.PI / 2) as Radians, lon: 0 as Radians, alt: 0 });

    expect(r.x).toBeCloseTo(2, 12);
    expect(r.y).toBeCloseTo(-1, 12);
    expect(r.z).toBeCloseTo(3, 12);
  });
  it('lon 90: east=-x, up=y', () => {
    const r = ecef2enu({ x: 1, y: 2, z: 3 } as EcefVec3, { lat: 0 as Radians, lon: (Math.PI / 2) as Radians, alt: 0 });

    expect(r.x).toBeCloseTo(-1, 12);
    expect(r.y).toBeCloseTo(3, 12);
    expect(r.z).toBeCloseTo(2, 12);
  });
  it('general site matches hand-computed rotation (lat 30, lon 60)', () => {
    const lat = d2r(30),
      lon = d2r(60);
    const r = ecef2enu({ x: 1, y: 2, z: 3 } as EcefVec3, { lat: lat as Radians, lon: lon as Radians, alt: 0 });
    // E = (-sin60, cos60, 0); N = (-sin30 cos60, -sin30 sin60, cos30); U = (cos30 cos60, cos30 sin60, sin30)
    const e = -Math.sqrt(3) / 2 + 2 * 0.5;
    const n = -0.5 * 0.5 * 1 - 0.5 * (Math.sqrt(3) / 2) * 2 + (Math.sqrt(3) / 2) * 3;
    const u = (Math.sqrt(3) / 2) * 0.5 * 1 + (Math.sqrt(3) / 2) * (Math.sqrt(3) / 2) * 2 + 0.5 * 3;

    expect(r.x).toBeCloseTo(e, 12);
    expect(r.y).toBeCloseTo(n, 12);
    expect(r.z).toBeCloseTo(u, 12);
  });
});

describe('geodetic conversions', () => {
  it('lla2ecef reference points', () => {
    const eq = lla2ecef({ lat: 0 as Degrees, lon: 0 as Degrees, alt: 0 });

    expect(eq.x).toBeCloseTo(A, 9);
    expect(eq.y).toBeCloseTo(0, 9);
    expect(eq.z).toBeCloseTo(0, 9);
    const l90 = lla2ecef({ lat: 0 as Degrees, lon: 90 as Degrees, alt: 100 });

    expect(l90.x).toBeCloseTo(0, 9);
    expect(l90.y).toBeCloseTo(A + 100, 9);
    const np = lla2ecef({ lat: 90 as Degrees, lon: 0 as Degrees, alt: 10 });

    expect(np.x).toBeCloseTo(0, 9);
    expect(np.z).toBeCloseTo(B + 10, 8);
    const sp = lla2ecef({ lat: -90 as Degrees, lon: 0 as Degrees, alt: 0 });

    expect(sp.z).toBeCloseTo(-B, 8);
  });
  it('llaRad2ecef at 45 N matches closed form', () => {
    const f = 1 / 298.257223563;
    const e2 = 2 * f - f * f;
    const s = Math.sin(Math.PI / 4);
    const N = A / Math.sqrt(1 - e2 * s * s);
    const r = llaRad2ecef({ lat: (Math.PI / 4) as Radians, lon: (Math.PI / 3) as Radians, alt: 2 });

    expect(r.x).toBeCloseTo((N + 2) * s * 0.5, 9);
    expect(r.y).toBeCloseTo((N + 2) * s * (Math.sqrt(3) / 2), 9);
    expect(r.z).toBeCloseTo((N * (1 - e2) + 2) * s, 9);
  });
  it('eci2lla reference points', () => {
    const eq = eci2lla({ x: 7000, y: 0, z: 0 } as never, 0);

    expect(eq.lat).toBeCloseTo(0, 9);
    expect(eq.lon).toBeCloseTo(0, 9);
    expect(eq.alt).toBeCloseTo(7000 - A, 6);
    const np = eci2lla({ x: 0, y: 0, z: 7000 } as never, 0);

    expect(np.lat).toBeCloseTo(90, 9);
    expect(np.alt).toBeCloseTo(7000 - B, 5);
    const sp = eci2lla({ x: 0, y: 0, z: -7000 } as never, 0);

    expect(sp.lat).toBeCloseTo(-90, 9);
    expect(sp.alt).toBeCloseTo(7000 - B, 5);
  });
  it('eci2lla wraps longitude into [-180, 180] for any gmst', () => {
    const p = { x: 7000, y: 0, z: 0 } as never;

    expect(eci2lla(p, 4).lon).toBeCloseTo(((2 * Math.PI - 4) * 180) / Math.PI, 9);
    expect(eci2lla(p, -4).lon).toBeCloseTo(((4 - 2 * Math.PI) * 180) / Math.PI, 9);
    expect(eci2lla(p, 13).lon).toBeCloseTo(((4 * Math.PI - 13) * 180) / Math.PI, 9);
    expect(eci2lla(p, -13).lon).toBeCloseTo(((13 - 4 * Math.PI) * 180) / Math.PI, 9);
    // exactly +-pi stays +-180 (no extra wrap)
    expect(eci2lla({ x: -7000, y: 0.0, z: 0 } as never, 0).lon).toBeCloseTo(180, 9);
    expect(eci2lla({ x: 7000, y: 0, z: 0 } as never, Math.PI).lon).toBeCloseTo(-180, 9);
    expect(eci2lla({ x: 7000, y: 0, z: 0 } as never, -Math.PI).lon).toBeCloseTo(180, 9);
  });
  it('llaRad2eci / eci2lla round trip at mid latitudes and altitudes', () => {
    for (const [lat, lon, alt, gmst] of [[40, -75, 0.3, 1.1], [-33, 151, 550, 5.5], [89.5, 10, 800, 0.2], [0.01, 179.9, 35786, 3]]) {
      const eci = llaRad2eci({ lat: d2r(lat) as Radians, lon: d2r(lon) as Radians, alt: alt as Kilometers }, gmst);
      const back = eci2lla(eci, gmst);

      expect(back.lat).toBeCloseTo(lat, 7);
      expect(back.lon).toBeCloseTo(lon, 7);
      expect(back.alt).toBeCloseTo(alt, 5);
    }
  });
  it('llaRad2eci equals ecef2eci of llaRad2ecef', () => {
    const lla = { lat: d2r(20) as Radians, lon: d2r(30) as Radians, alt: 5 as Kilometers };
    const a = llaRad2eci(lla, 0.7);
    const b = ecef2eci(llaRad2ecef(lla), 0.7);

    expect(a.x).toBeCloseTo(b.x, 9);
    expect(a.y).toBeCloseTo(b.y, 9);
    expect(a.z).toBeCloseTo(b.z, 9);
  });
  it('lla2eci is spherical: lon and gmst add', () => {
    const r = lla2eci({ lat: 0 as Radians, lon: (Math.PI / 4) as Radians, alt: 100 as Kilometers }, (Math.PI / 4) as never);
    const R = Earth.radiusMean + 100;

    expect(r.x).toBeCloseTo(0, 9);
    expect(r.y).toBeCloseTo(R, 9);
    expect(r.z).toBeCloseTo(0, 9);
    const q = lla2eci({ lat: (Math.PI / 6) as Radians, lon: (Math.PI / 6) as Radians, alt: 100 as Kilometers }, (Math.PI / 6) as never);
    const c30 = Math.cos(Math.PI / 6),
      c60 = 0.5;

    expect(q.x).toBeCloseTo(R * c30 * c60, 9);
    expect(q.y).toBeCloseTo(R * c30 * Math.sin(Math.PI / 3), 9);
    expect(q.z).toBeCloseTo(R * 0.5, 9);
    const p = lla2eci({ lat: (Math.PI / 6) as Radians, lon: 0 as Radians, alt: 0 as Kilometers }, 0 as never);

    expect(p.x).toBeCloseTo(Earth.radiusMean * Math.cos(Math.PI / 6), 9);
    expect(p.z).toBeCloseTo(Earth.radiusMean / 2, 9);
  });
});

describe('SEZ / RAE', () => {
  it('lla2sez at lat 0 lon 0: target offsets map to s/e/z', () => {
    const lla: LlaVec3<Radians, Kilometers> = { lat: 0 as Radians, lon: 0 as Radians, alt: 0 as Kilometers };
    const up = lla2sez(lla, { x: A + 1, y: 0, z: 0 } as EcefVec3<Kilometers>);

    expect(up.z).toBeCloseTo(1, 9);
    expect(up.s).toBeCloseTo(0, 9);
    expect(up.e).toBeCloseTo(0, 9);
    const north = lla2sez(lla, { x: A, y: 0, z: 1 } as EcefVec3<Kilometers>);

    expect(north.s).toBeCloseTo(-1, 9);
    const east = lla2sez(lla, { x: A, y: 1, z: 0 } as EcefVec3<Kilometers>);

    expect(east.e).toBeCloseTo(1, 9);
  });
  it('lla2sez at mid latitude matches ENU rotation (S=-N)', () => {
    const lat = d2r(35),
      lon = d2r(-100);
    const lla = { lat: lat as Radians, lon: lon as Radians, alt: 0.2 as Kilometers };
    const site = llaRad2ecef(lla);
    const t = { x: site.x + 10, y: site.y - 20, z: site.z + 30 } as EcefVec3<Kilometers>;
    const sez = lla2sez(lla, t);
    const enu = ecef2enu({ x: 10, y: -20, z: 30 } as EcefVec3<Kilometers>, lla);

    expect(sez.s).toBeCloseTo(-enu.y, 9);
    expect(sez.e).toBeCloseTo(enu.x, 9);
    expect(sez.z).toBeCloseTo(enu.z, 9);
  });
  it('rae2sez cardinal directions', () => {
    const n = rae2sez({ rng: 2 as Kilometers, az: 0 as Radians, el: 0 as Radians });

    expect(n.s).toBeCloseTo(-2, 12);
    expect(n.e).toBeCloseTo(0, 12);
    expect(n.z).toBeCloseTo(0, 12);
    const e = rae2sez({ rng: 2 as Kilometers, az: (Math.PI / 2) as Radians, el: 0 as Radians });

    expect(e.e).toBeCloseTo(2, 12);
    expect(e.s).toBeCloseTo(0, 12);
    const u = rae2sez({ rng: 2 as Kilometers, az: 0 as Radians, el: (Math.PI / 2) as Radians });

    expect(u.z).toBeCloseTo(2, 12);
    const m = rae2sez({ rng: 1 as Kilometers, az: d2r(210) as Radians, el: d2r(30) as Radians });

    expect(m.s).toBeCloseTo(-Math.cos(d2r(30)) * Math.cos(d2r(210)), 12);
    expect(m.e).toBeCloseTo(Math.cos(d2r(30)) * Math.sin(d2r(210)), 12);
    expect(m.z).toBeCloseTo(0.5, 12);
  });
  it('sez2rae inverts rae2sez over all four quadrants and zenith', () => {
    for (const az of [0, 45, 90, 135, 180, 225, 270, 315, 359]) {
      for (const el of [-30, 0, 15, 89]) {
        const sez = rae2sez({ rng: 7 as Kilometers, az: d2r(az) as Radians, el: d2r(el) as Radians });
        const rae = sez2rae(sez);

        expect(rae.rng).toBeCloseTo(7, 9);
        expect(rae.el).toBeCloseTo(d2r(el), 9);
        expect(Math.cos(rae.az)).toBeCloseTo(Math.cos(d2r(az)), 9);
        expect(Math.sin(rae.az)).toBeCloseTo(Math.sin(d2r(az)), 9);
        expect(rae.az).toBeGreaterThanOrEqual(0);
        expect(rae.az).toBeLessThanOrEqual(2 * Math.PI);
      }
    }
  });
  it('rae2enu cardinal directions', () => {
    const r = rae2enu({ rng: 3 as Kilometers, az: (Math.PI / 2) as Radians, el: 0 as Radians });

    expect(r.x).toBeCloseTo(3, 12);
    expect(r.y).toBeCloseTo(0, 12);
    const m = rae2enu({ rng: 1 as Kilometers, az: d2r(30) as Radians, el: d2r(60) as Radians });

    expect(m.x).toBeCloseTo(0.5 * 0.5, 12);
    expect(m.y).toBeCloseTo(0.5 * (Math.sqrt(3) / 2), 12);
    expect(m.z).toBeCloseTo(Math.sqrt(3) / 2, 12);
  });
  it('rae2ecef places a zenith target straight above the site', () => {
    const lla = { lat: 0 as Degrees, lon: 0 as Degrees, alt: 0 as Kilometers };
    const r = rae2ecef({ rng: 100 as Kilometers, az: 0 as Degrees, el: 90 as Degrees }, lla);

    expect(r.x).toBeCloseTo(A + 100, 8);
    expect(r.y).toBeCloseTo(0, 8);
    expect(r.z).toBeCloseTo(0, 8);
  });
  it('rae2ecef: north at the equator goes +z, east goes +y; lon 90 east goes -x', () => {
    const lla = { lat: 0 as Degrees, lon: 0 as Degrees, alt: 0 as Kilometers };
    const n = rae2ecef({ rng: 10 as Kilometers, az: 0 as Degrees, el: 0 as Degrees }, lla);

    expect(n.z).toBeCloseTo(10, 9);
    expect(n.x).toBeCloseTo(A, 9);
    const e = rae2ecef({ rng: 10 as Kilometers, az: 90 as Degrees, el: 0 as Degrees }, lla);

    expect(e.y).toBeCloseTo(10, 9);
    const l = rae2ecef({ rng: 10 as Kilometers, az: 90 as Degrees, el: 0 as Degrees }, { lat: 0 as Degrees, lon: 90 as Degrees, alt: 0 as Kilometers });

    expect(l.x).toBeCloseTo(-10, 9);
    expect(l.y).toBeCloseTo(A, 9);
  });
  it('rae2ecef / ecef2rae round trip at several sites, including poles and zero range', () => {
    const sites = [[45, -120, 0.1], [-60, 30, 2], [89.999, 10, 0], [0, 180, 0]];

    for (const [lat, lon, alt] of sites) {
      const lla = { lat: lat as Degrees, lon: lon as Degrees, alt: alt as Kilometers };

      for (const [az, el, rng] of [[10, 20, 500], [200, 5, 1500], [359, 80, 20], [90, -10, 3]]) {
        const ecef = rae2ecef({ rng: rng as Kilometers, az: az as Degrees, el: el as Degrees }, lla);
        const back = ecef2rae(lla, ecef);

        expect(back.rng).toBeCloseTo(rng, 6);
        expect(back.el).toBeCloseTo(el, 6);
        expect(Math.sin(d2r(back.az))).toBeCloseTo(Math.sin(d2r(az)), 6);
        expect(Math.cos(d2r(back.az))).toBeCloseTo(Math.cos(d2r(az)), 6);
      }
    }
    const lla = { lat: 10 as Degrees, lon: 20 as Degrees, alt: 0.5 as Kilometers };
    const z = rae2ecef({ rng: 0 as Kilometers, az: 33 as Degrees, el: 44 as Degrees }, lla);
    const site = lla2ecef(lla);

    expect(z.x).toBeCloseTo(site.x, 9);
    expect(z.y).toBeCloseTo(site.y, 9);
    expect(z.z).toBeCloseTo(site.z, 9);
  });
  it('rae2eci / eci2rae round trip through a UTC date', () => {
    const date = new Date('2024-12-14T06:30:15.250Z');
    const { gmst } = calcGmst(date);
    const lla = { lat: 42 as Degrees, lon: -71 as Degrees, alt: 0.05 as Kilometers };
    const eci = rae2eci({ rng: 800 as Kilometers, az: 123 as Degrees, el: 33 as Degrees }, lla, gmst);
    const back = eci2rae(date, eci as never, lla);

    expect(back.rng).toBeCloseTo(800, 6);
    expect(back.az).toBeCloseTo(123, 6);
    expect(back.el).toBeCloseTo(33, 6);
    // observer given as GroundObject-like with alt only
    expect(eci2rae(date, eci as never, { ...lla, alt: 0.05 as Kilometers }).rng).toBeCloseTo(800, 6);
  });
});

describe('time', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  it('jday matches published epochs', () => {
    expect(jday(2000, 1, 1, 12, 0, 0)).toBeCloseTo(2451545.0, 9);
    expect(jday(2000, 1, 1, 0, 0, 0)).toBeCloseTo(2451544.5, 9);
    expect(jday(1999, 12, 31, 0, 0, 0)).toBeCloseTo(2451543.5, 9);
    expect(jday(2000, 2, 29, 0, 0, 0)).toBeCloseTo(2451603.5, 9);
    expect(jday(2000, 3, 1, 0, 0, 0)).toBeCloseTo(2451604.5, 9);
    expect(jday(2000, 12, 31, 0, 0, 0)).toBeCloseTo(2451909.5, 9);
    expect(jday(2024, 1, 1, 0, 0, 0)).toBeCloseTo(2460310.5, 9);
    expect(jday(2024, 12, 14, 0, 0, 0)).toBeCloseTo(2460658.5, 9);
    expect(jday(1996, 10, 26, 14, 20, 0)).toBeCloseTo(2450383.0972222224, 9);
    expect(jday(2000, 1, 1, 0, 0, 30)).toBeCloseTo(2451544.5 + 30 / 86400, 9);
    expect(jday(2000, 1, 1, 0, 30, 0)).toBeCloseTo(2451544.5 + 1800 / 86400, 9);
  });
  it('jday with no arguments is now; a partial argument list throws', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2000-01-01T12:00:00Z'));
    expect(jday()).toBeCloseTo(2451545.0, 9);
    expect(() => jday(2000)).toThrow('Invalid date');
    expect(() => jday(2000, 1)).toThrow('Invalid date');
    expect(() => jday(2000, 1, 1)).toThrow('Invalid date');
    expect(() => jday(2000, 1, 1, 0)).toThrow('Invalid date');
    expect(() => jday(2000, 1, 1, 0, 0)).toThrow('Invalid date');
    expect(() => jday(2000, 1, 1, 0, 0, 0)).not.toThrow();
    expect(() => jday(2000, undefined, 1, 0, 0, 0)).toThrow('Invalid date');
    expect(() => jday(2000, 1, undefined, 0, 0, 0)).toThrow('Invalid date');
    expect(() => jday(2000, 1, 1, undefined, 0, 0)).toThrow('Invalid date');
    expect(() => jday(2000, 1, 1, 0, undefined, 0)).toThrow('Invalid date');
    expect(() => jday(2000, 1, 1, 0, 0, undefined)).toThrow('Invalid date');
  });
  it('calcGmst at J2000 is 18.697374558 h and carries milliseconds in j', () => {
    const date = new Date('2000-01-01T12:00:00.000Z');
    const r = calcGmst(date);

    expect(r.j).toBeCloseTo(2451545.0, 9);
    expect(r.gmst).toBeCloseTo((18.697374558 * 15 * Math.PI) / 180, 7);
    const r2 = calcGmst(new Date('2000-01-01T12:00:00.500Z'));

    expect(r2.j - r.j).toBeCloseTo(0.5 / 86400, 8);
    expect(r2.gmst).toBeGreaterThan(r.gmst);
  });
});

describe('launch geometry', () => {
  it('calcInertAz reference values and reachability limits', () => {
    expect(calcInertAz(28.5 as Degrees, 28.5 as Degrees)).toBeCloseTo(90, 4);
    expect(calcInertAz(0 as Degrees, 90 as Degrees)).toBeCloseTo(0, 9);
    expect(calcInertAz(0 as Degrees, 98 as Degrees)).toBeCloseTo((Math.asin(Math.cos(d2r(98))) * 180) / Math.PI, 9);
    expect(calcInertAz(0 as Degrees, 98 as Degrees)).toBeCloseTo(-8, 9);
    expect(calcInertAz(-28.5 as Degrees, 28.5 as Degrees)).toBeCloseTo(90, 4);
    expect(calcInertAz(28.5 as Degrees, 151.5 as Degrees)).toBeCloseTo(-90, 4);
    expect(calcInertAz(45 as Degrees, 60 as Degrees)).toBeCloseTo((Math.asin(0.5 / Math.cos(d2r(45))) * 180) / Math.PI, 9);
    expect(() => calcInertAz(28.5 as Degrees, 28.4 as Degrees)).toThrow(ValidationError);
    expect(() => calcInertAz(-28.5 as Degrees, 28.4 as Degrees)).toThrow(ValidationError);
    expect(() => calcInertAz(28.5 as Degrees, 151.6 as Degrees)).toThrow(ValidationError);
    try {
      calcInertAz(28.5 as Degrees, 10 as Degrees);
      expect.unreachable();
    } catch (e) {
      expect((e as ValidationError).field).toBe('inclination');
      expect((e as ValidationError).value).toEqual({ inclination: 10, latitude: 28.5 });
      expect((e as ValidationError).message).toMatch(/Inclination must satisfy/u);
    }
  });
  it('calcIncFromAz reference values and azimuth bounds', () => {
    expect(calcIncFromAz(0, 90)).toBeCloseTo(0, 6);
    expect(calcIncFromAz(0, 0)).toBeCloseTo(90, 9);
    expect(calcIncFromAz(0, 180)).toBeCloseTo(90, 9);
    expect(calcIncFromAz(0, 270)).toBeCloseTo(180, 6);
    expect(calcIncFromAz(28.5, 90)).toBeCloseTo(28.5, 9);
    expect(calcIncFromAz(45, 30)).toBeCloseTo((Math.acos(0.5 * Math.cos(d2r(45))) * 180) / Math.PI, 9);
    expect(() => calcIncFromAz(0, 360)).not.toThrow();
    expect(() => calcIncFromAz(0, 360.001)).toThrow(ValidationError);
    expect(() => calcIncFromAz(0, -0.001)).toThrow(/between 0 and 360/u);
    try {
      calcIncFromAz(0, -5);
      expect.unreachable();
    } catch (e) {
      expect((e as ValidationError).field).toBe('azimuth');
      expect((e as ValidationError).value).toBe(-5);
    }
  });
});

describe('azel2uv / uv2azel', () => {
  it('flat boresight: u = cos(el) sin(az), v = sin(el)', () => {
    const r = azel2uv(d2r(30) as Radians, d2r(20) as Radians);

    expect(r.u).toBeCloseTo(Math.cos(d2r(20)) * 0.5, 12);
    expect(r.v).toBeCloseTo(Math.sin(d2r(20)), 12);
  });
  it('tilted boresight matches independent vector projection', () => {
    const az = d2r(25);
    const beta = d2r(30);
    const el = d2r(10);
    const e = beta + el;
    const d = [Math.cos(e) * Math.sin(az), Math.cos(e) * Math.cos(az), Math.sin(e)];
    const right = [1, 0, 0];
    const upFace = [0, -Math.sin(beta), Math.cos(beta)];
    const r = azel2uv(az as Radians, el as Radians, (Math.PI / 2) as Radians, beta as Radians);

    expect(r.u).toBeCloseTo(d[0] * right[0] + d[1] * right[1] + d[2] * right[2], 12);
    expect(r.v).toBeCloseTo(d[0] * upFace[0] + d[1] * upFace[1] + d[2] * upFace[2], 12);
  });
  it('never returns negative zero', () => {
    const r = azel2uv(-0 as Radians, -0 as Radians);

    expect(Object.is(r.u, -0)).toBe(false);
    expect(Object.is(r.v, -0)).toBe(false);
    expect(Object.is(r.u, 0)).toBe(true);
    const s = uv2azel(-0, -0);

    expect(Object.is(s.az, -0)).toBe(false);
    expect(Object.is(s.el, -0)).toBe(false);
    // v = cosB*sinE - sinB*cosE*cosAz evaluates to -0 here (az = pi, el = boresight = -0)
    const t = azel2uv(Math.PI as Radians, -0 as Radians, Math.PI as Radians, -0 as Radians);

    expect(Object.is(t.v, -0)).toBe(false);
    expect(t.v).toBe(0);
  });
  it('cone bound: edge allowed, just beyond throws with details', () => {
    expect(() => azel2uv(0.5 as Radians, 0 as Radians, 0.5 as Radians)).not.toThrow();
    expect(() => azel2uv(0.5 as Radians, 0 as Radians, 0.5 - 1e-6 as Radians)).toThrow(ValidationError);
    try {
      azel2uv(0.5 as Radians, 0 as Radians, 0.1 as Radians);
      expect.unreachable();
    } catch (e) {
      expect((e as ValidationError).message).toMatch(/outside the cone half angle/u);
      expect((e as ValidationError).field).toBe('azimuth');
      expect((e as ValidationError).value).toBe(0.5);
    }
  });
  it('uv2azel inverts azel2uv with and without tilt', () => {
    for (const beta of [0, d2r(20), d2r(-15), d2r(60)]) {
      for (const [az, el] of [[0.3, 0.2], [-0.4, 0.1], [0, 0], [0.7, -0.2], [-0.1, -0.3]]) {
        const { u, v } = azel2uv(az as Radians, el as Radians, (Math.PI / 2) as Radians, beta as Radians);
        const back = uv2azel(u, v, (Math.PI / 2) as Radians, beta as Radians);

        expect(back.az).toBeCloseTo(az, 10);
        expect(back.el).toBeCloseTo(el, 10);
      }
    }
  });
  it('uv2azel boundary behaviour', () => {
    const edge = uv2azel(1, 0);

    expect(edge.az).toBeCloseTo(Math.PI / 2, 9);
    expect(edge.el).toBeCloseTo(0, 9);
    const v1 = uv2azel(0, 1);

    expect(v1.el).toBeCloseTo(Math.PI / 2, 9);
    expect(uv2azel(0, -1).el).toBeCloseTo(-Math.PI / 2, 9);
    expect(() => uv2azel(0.8, 0.8)).toThrow(ValidationError);
    expect(() => uv2azel(1.0000001, 0)).toThrow(/must not exceed 1/u);
    // inside the slack: w2 slightly negative within 1e-12 does not throw
    expect(() => uv2azel(1 + 4e-13, 0)).not.toThrow();
    expect(() => uv2azel(1 + 2e-12, 0)).toThrow(ValidationError);
    try {
      uv2azel(2, 0);
      expect.unreachable();
    } catch (e) {
      expect((e as ValidationError).field).toBe('u');
      expect((e as ValidationError).value).toBe(2);
    }
    // cone bound
    const uu = Math.sin(0.4);

    expect(() => uv2azel(uu, 0, 0.4 as Radians)).not.toThrow();
    expect(() => uv2azel(uu, 0, 0.4 - 1e-6 as Radians)).toThrow(/outside the cone half angle/u);
    try {
      uv2azel(0.5, 0, 0.1 as Radians);
      expect.unreachable();
    } catch (e) {
      expect((e as ValidationError).field).toBe('u');
      expect((e as ValidationError).value).toBe(0.5);
    }
    // boresight straight up clamps asin to [-1, 1]
    expect(() => uv2azel(0, 0, (Math.PI / 2) as Radians, (Math.PI / 2) as Radians)).not.toThrow();
    expect(uv2azel(0, 0, (Math.PI / 2) as Radians, (Math.PI / 2) as Radians).el).toBeCloseTo(0, 9);
  });
  it('uv2azel clamps w when u,v are within slack of the unit circle', () => {
    expect(uv2azel(1 + 4e-13, 0).az).toBeCloseTo(Math.PI / 2, 9);
  });
});

describe('rae2raeOffBoresight', () => {
  const sensor = { boresightAz: [10, 20], boresightEl: [5, 15] } as unknown as PhasedArrayRadar;

  it('subtracts the face boresight and wraps azimuth above the max sensor azimuth', () => {
    const r = rae2raeOffBoresight({ rng: 1 as Kilometers, az: 100 as Degrees, el: 30 as Degrees }, sensor, 1, 350 as Degrees);

    expect(r.az).toBeCloseTo(d2r(80), 12);
    expect(r.el).toBeCloseTo(d2r(15), 12);
    // az 350 deg with max 340 wraps to -10, then minus boresight 20
    const w = rae2raeOffBoresight({ rng: 1 as Kilometers, az: 350 as Degrees, el: 0 as Degrees }, sensor, 1, 340 as Degrees);

    expect(w.az).toBeCloseTo(d2r(-30), 12);
    // az equal to the max does not wrap
    const q = rae2raeOffBoresight({ rng: 1 as Kilometers, az: 340 as Degrees, el: 0 as Degrees }, sensor, 1, 340 as Degrees);

    expect(q.az).toBeCloseTo(d2r(320), 12);
    // az 200 with max 180 wraps to -160 (kills a mutated comparison against degrees)
    const m = rae2raeOffBoresight({ rng: 1 as Kilometers, az: 200 as Degrees, el: 0 as Degrees }, sensor, 0, 180 as Degrees);

    expect(m.az).toBeCloseTo(d2r(-160 - 10), 12);
  });
});

describe('enu2rf', () => {
  it('identity at az=0, el=0', () => {
    const r = enu2rf({ x: 2, y: 3, z: 5 }, 0, 0);

    expect(r).toEqual({ x: 2, y: 3, z: 5 });
  });
  it('az = 90 deg: x_rf = -y, y_rf = x', () => {
    const r = enu2rf({ x: 2, y: 3, z: 5 }, Math.PI / 2, 0);

    expect(r.x).toBeCloseTo(-3, 12);
    expect(r.y).toBeCloseTo(2, 12);
    expect(r.z).toBeCloseTo(5, 12);
  });
  it('el = 90 deg: x_rf = z, z_rf = -x', () => {
    const r = enu2rf({ x: 2, y: 3, z: 5 }, 0, Math.PI / 2);

    expect(r.x).toBeCloseTo(5, 12);
    expect(r.y).toBeCloseTo(3, 12);
    expect(r.z).toBeCloseTo(-2, 12);
  });
  it('general angles match the hand-built rotation matrix', () => {
    const az = d2r(40),
      el = d2r(25);
    const r = enu2rf({ x: 2, y: 3, z: 5 }, az, el);
    const [ca, sa, ce, se] = [Math.cos(az), Math.sin(az), Math.cos(el), Math.sin(el)];

    expect(r.x).toBeCloseTo(ce * ca * 2 - sa * 3 + se * ca * 5, 12);
    expect(r.y).toBeCloseTo(ce * sa * 2 + ca * 3 + se * sa * 5, 12);
    expect(r.z).toBeCloseTo(-se * 2 + ce * 5, 12);
  });
});

describe('TransformCache', () => {
  it('stores, returns and evicts the oldest entry beyond 1000', () => {
    TransformCache.add('k0', 'first');
    expect(TransformCache.get('k0')).toBe('first');
    for (let i = 1; i <= 999; i++) {
      TransformCache.add(`k${i}`, i);
    }
    expect(TransformCache.get('k0')).toBe('first');
    TransformCache.add('k1000', 1000);
    expect(TransformCache.get('k0')).toBeUndefined();
    expect(TransformCache.get('k1')).toBe(1);
    expect(TransformCache.get('k1000')).toBe(1000);
    expect(TransformCache.get('missing')).toBeUndefined();
  });
});
