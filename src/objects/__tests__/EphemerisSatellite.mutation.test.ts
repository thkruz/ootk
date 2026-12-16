import { CubicSplineInterpolator } from '../../interpolator/CubicSplineInterpolator';
import { LagrangeInterpolator } from '../../interpolator/LagrangeInterpolator';
import { VerletBlendInterpolator } from '../../interpolator/VerletBlendInterpolator';
import { ITRF, J2000, Kilometers, KilometersPerSecond, Seconds, SpaceObjectType, TEME, Vector3D } from '../../main';
import type { ParsedOem } from '../../parsers/OemTypes';
import { EpochUTC } from '../../time/EpochUTC';
import { CenterBody, CenterBodyMu } from '../CenterBody';
import { EphemerisSatellite } from '../EphemerisSatellite';
import { InterpolatorType } from '../InterpolatorType';

const T0 = 1704067200;
const ep = (s: number) => new EpochUTC((T0 + s) as Seconds);
const st = (s: number, x: number, y = 0, z = 0, vx = 0, vy = 0, vz = 0) =>
  new J2000(ep(s), new Vector3D(x, y, z) as Vector3D<Kilometers>, new Vector3D(vx, vy, vz) as Vector3D<KilometersPerSecond>);

/** Zig-zag positions at uneven times so a swapped bracket or wrong index is visible. */
const makeEphemeris = () => [st(0, 7000, 1, 2, 0.1, 0.2, 0.3), st(10, 7100, 11, 12, 1.1, 1.2, 1.3), st(30, 7050, 31, 32, 2.1, 2.2, 2.3), st(60, 7300, 61, 62, 3.1, 3.2, 3.3)];

const makeSat = (opts: Record<string, unknown> = {}) =>
  new EphemerisSatellite({ id: 5, name: 'Eph', ephemeris: makeEphemeris(), referenceFrame: 'TEME', interpolatorType: InterpolatorType.LAGRANGE, interpolatorOrder: 3, ...opts });

describe('EphemerisSatellite mutation tests', () => {
  describe('constructor', () => {
    it('rejects an empty ephemeris with the exact message', () => {
      expect(() => new EphemerisSatellite({ id: 1, name: 'x', ephemeris: [] })).toThrow('Ephemeris array cannot be empty');
      expect(() => new EphemerisSatellite({ id: 1, name: 'x', ephemeris: undefined as never })).toThrow('Ephemeris array cannot be empty');
    });

    it('takes initial position and velocity from the last state in TEME', () => {
      const sat = makeSat();

      expect(sat.position).toEqual({ x: 7300, y: 61, z: 62 });
      expect(sat.velocity).toEqual({ x: 3.1, y: 3.2, z: 3.3 });
      expect(sat.type).toBe(SpaceObjectType.EPHEMERIS_SATELLITE);
      expect(sat.id).toBe(5);
      expect(sat.name).toBe('Eph');
    });

    it('converts the last J2000 state to TEME for the initial position', () => {
      const eph = makeEphemeris();
      const sat = new EphemerisSatellite({ id: 1, name: 'j', ephemeris: eph });
      const teme = eph[3].toTEME();

      expect(sat.position).toEqual({ x: teme.position.x, y: teme.position.y, z: teme.position.z });
      expect(sat.velocity).toEqual({ x: teme.velocity.x, y: teme.velocity.y, z: teme.velocity.z });
    });

    it('defaults: Earth, Lagrange, and keeps metadata', () => {
      const sat = new EphemerisSatellite({ id: 1, name: 'd', ephemeris: makeEphemeris(), metadata: { a: 1 } });

      expect(sat.centerBody).toBe(CenterBody.EARTH);
      expect(sat.metadata).toEqual({ a: 1 });
      expect(sat.toString()).toContain('Interpolator: lagrange');
      expect(sat.toString()).toContain('Reference Frame: J2000');
    });

    it('honours explicit center body and mu', () => {
      const sat = makeSat({ centerBody: CenterBody.MARS });

      expect(sat.centerBody).toBe(CenterBody.MARS);
      expect(sat.mu).toBe(CenterBodyMu[CenterBody.MARS]);
    });
  });

  describe('fromEphemeris', () => {
    it('defaults the id to -1 and passes options through', () => {
      const a = EphemerisSatellite.fromEphemeris('n', makeEphemeris());

      expect(a.id).toBe(-1);
      expect(a.name).toBe('n');
      expect(a.centerBody).toBe(CenterBody.EARTH);
      const b = EphemerisSatellite.fromEphemeris('n', makeEphemeris(), { id: 9, centerBody: CenterBody.MOON, interpolatorType: InterpolatorType.CUBIC_SPLINE });

      expect(b.id).toBe(9);
      expect(b.centerBody).toBe(CenterBody.MOON);
      expect(b.toString()).toContain('Interpolator: cubic-spline');
    });
  });

  describe('eci', () => {
    it('returns the interpolated TEME state, updates position/velocity, and returns copies', () => {
      const sat = makeSat();
      const r = sat.eci(new Date((T0 + 20) * 1000))!;

      // Lagrange order 3 through 4 points is not linear; check against the bracketing data at a node instead
      const atNode = sat.eci(new Date((T0 + 10) * 1000))!;

      expect(atNode.position.x).toBeCloseTo(7100, 6);
      expect(atNode.position.y).toBeCloseTo(11, 6);
      expect(atNode.position.z).toBeCloseTo(12, 6);
      expect(sat.position.x).toBeCloseTo(7100, 6);
      expect(sat.position.y).toBeCloseTo(11, 6);
      expect(sat.position.z).toBeCloseTo(12, 6);
      expect(sat.velocity).toEqual({ x: atNode.velocity.x, y: atNode.velocity.y, z: atNode.velocity.z });
      expect(r.position).not.toBe(sat.position);
      expect(atNode.position).not.toBe(sat.position);
      expect(atNode.velocity).not.toBe(sat.velocity);
    });

    it('returns null outside coverage without touching the stored state', () => {
      const sat = makeSat();
      const before = { ...sat.position };

      expect(sat.eci(new Date((T0 - 100) * 1000))).toBeNull();
      expect(sat.eci(new Date((T0 + 1000) * 1000))).toBeNull();
      expect(sat.position).toEqual(before);
    });

    it('converts J2000-stored states to TEME', () => {
      const sat = new EphemerisSatellite({ id: 1, name: 'j', ephemeris: makeEphemeris(), interpolatorOrder: 3 });
      const r = sat.eci(new Date((T0 + 30) * 1000))!;
      const teme = makeEphemeris()[2].toTEME();

      expect(r.position.x).toBeCloseTo(teme.position.x, 5);
      expect(r.position.y).toBeCloseTo(teme.position.y, 5);
      expect(r.position.z).toBeCloseTo(teme.position.z, 5);
    });
  });

  describe('frames', () => {
    it('getJ2000 / getTEME at a node for a TEME-stored ephemeris', () => {
      const sat = makeSat();
      const j = sat.getJ2000(ep(30))!;
      const expectJ = new TEME(ep(30), new Vector3D(7050, 31, 32) as Vector3D<Kilometers>, new Vector3D(2.1, 2.2, 2.3) as Vector3D<KilometersPerSecond>).toJ2000();

      expect(j.position.x).toBeCloseTo(expectJ.position.x, 5);
      expect(j.position.y).toBeCloseTo(expectJ.position.y, 5);
      expect(j.position.z).toBeCloseTo(expectJ.position.z, 5);
      const t = sat.getTEME(ep(30))!;

      expect(t.position.x).toBeCloseTo(7050, 6);
      expect(t.position.y).toBeCloseTo(31, 6);
      expect(sat.getJ2000(ep(-1))).toBeNull();
      expect(sat.getTEME(ep(61))).toBeNull();
    });

    it('getJ2000 returns the stored state and getTEME converts it for J2000 ephemerides', () => {
      const sat = new EphemerisSatellite({ id: 1, name: 'j', ephemeris: makeEphemeris(), interpolatorOrder: 3 });
      const j = sat.getJ2000(ep(30))!;

      expect(j.position.x).toBeCloseTo(7050, 6);
      const t = sat.getTEME(ep(30))!;
      const exp = makeEphemeris()[2].toTEME();

      expect(t.position.x).toBeCloseTo(exp.position.x, 5);
      expect(t.position.y).toBeCloseTo(exp.position.y, 5);
    });

    it('toJ2000 error names the epoch and reports coverage', () => {
      const sat = makeSat();

      expect(() => sat.toJ2000(new Date((T0 + 500) * 1000))).toThrow(/Date .* is outside ephemeris coverage window/u);
      expect(sat.toJ2000(new Date((T0 + 30) * 1000)).epoch.posix).toBeCloseTo(T0 + 30, 6);
    });

    it('toITRF requires an Earth centre and names the body', () => {
      const moon = makeSat({ centerBody: CenterBody.MOON });

      expect(() => moon.toITRF(new Date((T0 + 30) * 1000))).toThrow('ITRF is undefined for an ephemeris centered on MOON');
      const earth = makeSat();
      const itrf = earth.toITRF(new Date((T0 + 30) * 1000));

      expect(itrf).toBeInstanceOf(ITRF);
      expect(Math.hypot(itrf.position.x, itrf.position.y, itrf.position.z)).toBeCloseTo(Math.hypot(7050, 31, 32), 4);
    });

    it('ecef and lla are null off Earth and consistent on Earth', () => {
      const moon = makeSat({ centerBody: CenterBody.MOON });
      const d = new Date((T0 + 30) * 1000);

      expect(moon.ecef(d)).toBeNull();
      expect(moon.lla(d)).toBeNull();
      const earth = makeSat();
      const ecef = earth.ecef(d)!;
      const lla = earth.lla(d)!;
      const itrf = earth.toITRF(d);

      expect(ecef).toEqual({ x: itrf.position.x, y: itrf.position.y, z: itrf.position.z });
      expect(lla.lat).toBeCloseTo(itrf.toGeodetic().latDeg, 9);
      expect(lla.lon).toBeCloseTo(itrf.toGeodetic().lonDeg, 9);
      expect(lla.alt).toBeCloseTo(itrf.toGeodetic().alt, 9);
      expect(lla.alt).toBeGreaterThan(500);
      expect(lla.alt).toBeLessThan(900);
    });

    it('toClassicalElements uses the centre-body mu', () => {
      const d = new Date((T0 + 30) * 1000);
      const earth = makeSat().toClassicalElements(d);
      const moon = makeSat({ centerBody: CenterBody.MOON }).toClassicalElements(d);

      expect(earth.semimajorAxis).not.toBeCloseTo(moon.semimajorAxis, 0);
      const j = makeSat().toJ2000(d);

      expect(earth.semimajorAxis).toBeCloseTo(j.toClassicalElements(CenterBodyMu[CenterBody.EARTH]).semimajorAxis, 6);
      expect(moon.semimajorAxis).toBeCloseTo(j.toClassicalElements(CenterBodyMu[CenterBody.MOON]).semimajorAxis, 6);
    });
  });

  describe('coverage', () => {
    it('window and inCoverage are inclusive at the ends', () => {
      const sat = makeSat();

      expect(sat.coverageWindow.start.posix).toBe(T0);
      expect(sat.coverageWindow.end.posix).toBe(T0 + 60);
      expect(sat.inCoverage(ep(0))).toBe(true);
      expect(sat.inCoverage(ep(60))).toBe(true);
      expect(sat.inCoverage(ep(30))).toBe(true);
      expect(sat.inCoverage(ep(-0.001))).toBe(false);
      expect(sat.inCoverage(ep(60.001))).toBe(false);
    });
  });

  describe('getOrbitPath', () => {
    it('samples evenly across the whole window by default (4 floats each)', () => {
      const sat = makeSat();
      const path = sat.getOrbitPath(5);

      expect(path).toBeInstanceOf(Float32Array);
      expect(path.length).toBe(20);
      for (let i = 0; i < 5; i++) {
        expect(Math.abs(path[i * 4 + 3] - (T0 + i * 15))).toBeLessThan(128);
      }
      expect(path[0]).toBeCloseTo(7000, 3);
      expect(path[1]).toBeCloseTo(1, 3);
      expect(path[2]).toBeCloseTo(2, 3);
      expect(path[16]).toBeCloseTo(7300, 2);
      expect(path[17]).toBeCloseTo(61, 3);
      expect(path[18]).toBeCloseTo(62, 3);
    });

    it('honours custom start and end epochs and leaves out-of-coverage samples as zeros', () => {
      const sat = makeSat();
      const path = sat.getOrbitPath(3, ep(10), ep(30));

      expect(path.length).toBe(12);
      expect(path[0]).toBeCloseTo(7100, 3);
      expect(path[1]).toBeCloseTo(11, 3);
      expect(path[2]).toBeCloseTo(12, 3);
      expect(path[8]).toBeCloseTo(7050, 3);
      expect(path[9]).toBeCloseTo(31, 3);
      const out = sat.getOrbitPath(3, ep(50), ep(70));

      expect(out[4]).toBeCloseTo(7300, 2);
      expect(out[5]).toBeCloseTo(61, 3);
      expect(out[8]).toBe(0);
      expect(out[9]).toBe(0);
      expect(out[10]).toBe(0);
      expect(out[11]).toBe(0);
    });

    it('converts J2000-stored states to TEME', () => {
      const sat = new EphemerisSatellite({ id: 1, name: 'j', ephemeris: makeEphemeris(), interpolatorOrder: 3 });
      const path = sat.getOrbitPath(2);
      const first = makeEphemeris()[0].toTEME();

      expect(path[0]).toBeCloseTo(first.position.x, 2);
      expect(path[1]).toBeCloseTo(first.position.y, 2);
      expect(path[2]).toBeCloseTo(first.position.z, 2);
    });
  });

  describe('getEphemerisAsFloat32', () => {
    it('lists raw states as x y z posix', () => {
      const sat = makeSat();
      const f = sat.getEphemerisAsFloat32();

      expect(f.length).toBe(16);
      expect(Array.from(f.slice(0, 3))).toEqual([7000, 1, 2]);
      expect(Array.from(f.slice(4, 7))).toEqual([7100, 11, 12]);
      expect(Array.from(f.slice(8, 11))).toEqual([7050, 31, 32]);
      expect(Array.from(f.slice(12, 15))).toEqual([7300, 61, 62]);
      expect(f[3]).toBe(Math.fround(T0));
      expect(f[7]).toBe(Math.fround(T0 + 10));
      expect(f[15]).toBe(Math.fround(T0 + 60));
    });

    it('converts J2000-stored states to TEME', () => {
      const sat = new EphemerisSatellite({ id: 1, name: 'j', ephemeris: makeEphemeris() });
      const f = sat.getEphemerisAsFloat32();
      const t = makeEphemeris()[1].toTEME();

      expect(f[4]).toBeCloseTo(t.position.x, 2);
      expect(f[5]).toBeCloseTo(t.position.y, 2);
      expect(f[6]).toBeCloseTo(t.position.z, 2);
    });
  });

  describe('getLinearInterpolatedState', () => {
    it('blends position between the bracketing states and keeps the earlier velocity', () => {
      const sat = makeSat();
      const r = sat.getLinearInterpolatedState(ep(20))!;

      expect(r.stateVectorIndex).toBe(1);
      expect(r.position.x).toBeCloseTo(7075, 9);
      expect(r.position.y).toBeCloseTo(21, 9);
      expect(r.position.z).toBeCloseTo(22, 9);
      expect(r.velocity).toEqual({ x: 1.1, y: 1.2, z: 1.3 });
      const r2 = sat.getLinearInterpolatedState(ep(45))!;

      expect(r2.stateVectorIndex).toBe(2);
      expect(r2.position.x).toBeCloseTo(7050 + 250 * 0.5, 9);
      expect(r2.position.y).toBeCloseTo(46, 9);
      expect(r2.position.z).toBeCloseTo(47, 9);
      expect(r2.velocity).toEqual({ x: 2.1, y: 2.2, z: 2.3 });
      const r3 = sat.getLinearInterpolatedState(ep(5))!;

      expect(r3.stateVectorIndex).toBe(0);
      expect(r3.position.x).toBeCloseTo(7050, 9);
    });

    it('returns the node itself at each node, including the last', () => {
      const sat = makeSat();
      const expectX = [7000, 7100, 7050, 7300];

      [0, 10, 30, 60].forEach((s, i) => {
        const r = sat.getLinearInterpolatedState(ep(s))!;

        expect(r.stateVectorIndex).toBe(i);
        expect(r.position.x).toBe(expectX[i]);
      });
      const last = sat.getLinearInterpolatedState(ep(60))!;

      expect(last.velocity).toEqual({ x: 3.1, y: 3.2, z: 3.3 });
      expect(last.position).toEqual({ x: 7300, y: 61, z: 62 });
    });

    it('is null just outside the ends', () => {
      const sat = makeSat();

      expect(sat.getLinearInterpolatedState(ep(-0.001))).toBeNull();
      expect(sat.getLinearInterpolatedState(ep(60.001))).toBeNull();
    });

    it('finds the bracket for many sizes', () => {
      for (const n of [2, 3, 4, 5, 7, 8, 9, 16]) {
        const eph = Array.from({ length: n }, (_, i) => st(i * (i + 1), i * 100));
        const sat = new EphemerisSatellite({ id: 1, name: 'n', ephemeris: eph, referenceFrame: 'TEME', interpolatorType: InterpolatorType.LAGRANGE, interpolatorOrder: Math.min(n, 3) });

        for (let i = 0; i < n - 1; i++) {
          const t0 = i * (i + 1);
          const t1 = (i + 1) * (i + 2);
          const mid = (t0 + t1) / 2;
          const r = sat.getLinearInterpolatedState(ep(mid))!;

          expect(r.stateVectorIndex).toBe(i);
          expect(r.position.x).toBeCloseTo(i * 100 + 50, 9);
          expect(sat.getLinearInterpolatedState(ep(t0))!.stateVectorIndex).toBe(i);
        }
        expect(sat.getLinearInterpolatedState(ep((n - 1) * n))!.stateVectorIndex).toBe(n - 1);
      }
    });

    it('converts J2000-stored states to TEME before blending', () => {
      const sat = new EphemerisSatellite({ id: 1, name: 'j', ephemeris: makeEphemeris() });
      const r = sat.getLinearInterpolatedState(ep(20))!;
      const a = makeEphemeris()[1].toTEME();
      const b = makeEphemeris()[2].toTEME();

      expect(r.position.x).toBeCloseTo((a.position.x + b.position.x) / 2, 6);
      expect(r.position.y).toBeCloseTo((a.position.y + b.position.y) / 2, 6);
      expect(r.position.z).toBeCloseTo((a.position.z + b.position.z) / 2, 6);
      expect(r.velocity.x).toBeCloseTo(a.velocity.x, 9);
      expect(r.velocity.y).toBeCloseTo(a.velocity.y, 9);
      expect(r.velocity.z).toBeCloseTo(a.velocity.z, 9);
      const last = sat.getLinearInterpolatedState(ep(60))!;
      const lt = makeEphemeris()[3].toTEME();

      expect(last.position.x).toBeCloseTo(lt.position.x, 9);
      expect(last.position.y).toBeCloseTo(lt.position.y, 9);
      expect(last.position.z).toBeCloseTo(lt.position.z, 9);
    });
  });

  describe('getNearestEphemerisPoint', () => {
    it('returns the nearest, preferring the earlier point on a tie', () => {
      const sat = makeSat();

      expect(sat.getNearestEphemerisPoint(ep(0))!.position.x).toBe(7000);
      expect(sat.getNearestEphemerisPoint(ep(6))!.position.x).toBe(7100);
      expect(sat.getNearestEphemerisPoint(ep(4))!.position.x).toBe(7000);
      expect(sat.getNearestEphemerisPoint(ep(5))!.position.x).toBe(7000);
      expect(sat.getNearestEphemerisPoint(ep(20))!.position.x).toBe(7100);
      expect(sat.getNearestEphemerisPoint(ep(21))!.position.x).toBe(7050);
      expect(sat.getNearestEphemerisPoint(ep(44))!.position.x).toBe(7050);
      expect(sat.getNearestEphemerisPoint(ep(46))!.position.x).toBe(7300);
      expect(sat.getNearestEphemerisPoint(ep(500))!.position.x).toBe(7300);
      expect(sat.getNearestEphemerisPoint(ep(-500))!.position.x).toBe(7000);
    });
  });

  describe('misc accessors', () => {
    it('ephemerisLength and interpolatorSizeBytes', () => {
      const sat = makeSat();

      expect(sat.ephemerisLength).toBe(4);
      expect(sat.interpolatorSizeBytes).toBeGreaterThan(0);
      const bigger = makeSat({ ephemeris: [...makeEphemeris(), st(90, 7400, 91, 92, 4.1, 4.2, 4.3)] });

      expect(bigger.interpolatorSizeBytes).toBeGreaterThan(sat.interpolatorSizeBytes);
    });
  });

  describe('clone', () => {
    it('keeps every field and copies metadata and the ephemeris array', () => {
      const sat = makeSat({ metadata: { k: 'v' }, centerBody: CenterBody.MARS, interpolatorType: InterpolatorType.CUBIC_SPLINE, interpolatorOrder: 3 });
      const c = sat.clone();

      expect(c).not.toBe(sat);
      expect(c.id).toBe(5);
      expect(c.name).toBe('Eph');
      expect(c.centerBody).toBe(CenterBody.MARS);
      expect(c.ephemerisLength).toBe(4);
      expect(c.metadata).toEqual({ k: 'v' });
      expect(c.metadata).not.toBe(sat.metadata);
      expect(c.toString()).toBe(sat.toString());
      expect(c.toString()).toContain('Reference Frame: TEME');
      expect(c.toString()).toContain('Interpolator: cubic-spline');
    });

    it('leaves metadata undefined when the source has none', () => {
      expect(makeSat().clone().metadata).toBeUndefined();
    });

    it('passes the interpolator order through (order changes the interpolated values)', () => {
      const eph = Array.from({ length: 8 }, (_, i) => st(i * 10, 7000 + (i * i * i) % 11 * 13, i * i));
      const mk = (order: number) => new EphemerisSatellite({ id: 1, name: 'o', ephemeris: eph, referenceFrame: 'TEME', interpolatorType: InterpolatorType.LAGRANGE, interpolatorOrder: order });
      const a = mk(2).clone().getTEME(ep(25))!;
      const b = mk(2).getTEME(ep(25))!;
      const other = mk(6).getTEME(ep(25))!;

      expect(a.position.x).toBeCloseTo(b.position.x, 9);
      expect(Math.abs(other.position.x - b.position.x)).toBeGreaterThan(1e-3);
    });
  });

  describe('serialize and toString', () => {
    it('serializes centre body, frame, count and ISO coverage', () => {
      const s = makeSat().serialize() as unknown as Record<string, unknown>;

      expect(s.centerBody).toBe('EARTH');
      expect(s.referenceFrame).toBe('TEME');
      expect(s.ephemerisLength).toBe(4);
      expect(s.coverageStart).toBe(new Date(T0 * 1000).toISOString());
      expect(s.coverageEnd).toBe(new Date((T0 + 60) * 1000).toISOString());
    });

    it('toString prints every field on its own line', () => {
      expect(makeSat().toString()).toBe(
        [
          '[EphemerisSatellite]',
          '  ID: 5',
          '  Name: Eph',
          '  Center Body: EARTH',
          '  Reference Frame: TEME',
          '  Interpolator: lagrange',
          '  Ephemeris Points: 4',
          `  Coverage: ${new Date(T0 * 1000).toISOString()} - ${new Date((T0 + 60) * 1000).toISOString()}`,
        ].join('\n'),
      );
    });
  });

  describe('interpolator dispatch', () => {
    const probe = (sat: EphemerisSatellite) => sat.getTEME(ep(20))!.position;
    const eph = () => [st(0, 7000, 1, 2, 0.1, 0.2, 0.3), st(10, 7100, 11, 12, 1.1, 1.2, 1.3), st(30, 7050, 31, 32, 2.1, 2.2, 2.3), st(60, 7300, 61, 62, 3.1, 3.2, 3.3)];

    it('cubic spline and verlet blend use their own interpolators', () => {
      const cubic = CubicSplineInterpolator.fromEphemeris(eph()).interpolate(ep(20))!;
      const verlet = new VerletBlendInterpolator(eph()).interpolate(ep(20))!;
      const lagrange = LagrangeInterpolator.fromEphemeris(eph(), 3).interpolate(ep(20))!;

      expect(Math.abs(cubic.position.x - lagrange.position.x)).toBeGreaterThan(1e-6);
      expect(Math.abs(verlet.position.x - lagrange.position.x)).toBeGreaterThan(1e-6);
      expect(probe(makeSat({ interpolatorType: InterpolatorType.CUBIC_SPLINE })).x).toBeCloseTo(cubic.position.x, 9);
      expect(probe(makeSat({ interpolatorType: InterpolatorType.VERLET_BLEND })).x).toBeCloseTo(verlet.position.x, 9);
      expect(probe(makeSat({ interpolatorType: InterpolatorType.LAGRANGE })).x).toBeCloseTo(lagrange.position.x, 9);
    });

    it('chebyshev and unknown types fall back to Lagrange of the requested order', () => {
      const lagrange = LagrangeInterpolator.fromEphemeris(eph(), 3).interpolate(ep(20))!;
      const other = LagrangeInterpolator.fromEphemeris(eph(), 2).interpolate(ep(20))!;

      expect(Math.abs(other.position.x - lagrange.position.x)).toBeGreaterThan(1e-6);
      expect(probe(makeSat({ interpolatorType: InterpolatorType.CHEBYSHEV })).x).toBeCloseTo(lagrange.position.x, 9);
      expect(probe(makeSat({ interpolatorType: 'bogus' })).x).toBeCloseTo(lagrange.position.x, 9);
    });
  });

  describe('interpolator selection', () => {
    it('creates each supported type', () => {
      for (const t of [InterpolatorType.LAGRANGE, InterpolatorType.CUBIC_SPLINE, InterpolatorType.VERLET_BLEND]) {
        const sat = makeSat({ interpolatorType: t });

        expect(sat.toString()).toContain(`Interpolator: ${t}`);
        expect(sat.getTEME(ep(30))!.position.x).toBeCloseTo(7050, 4);
      }
    });
  });

  describe('fromParsedOem', () => {
    const meta = (over: Record<string, unknown> = {}) => ({
      OBJECT_NAME: 'OemSat',
      OBJECT_ID: '2024-001A',
      CENTER_NAME: 'EARTH',
      REF_FRAME: 'EME2000',
      TIME_SYSTEM: 'UTC',
      START_TIME: '2024-01-01T00:00:00',
      STOP_TIME: '2024-01-01T00:01:00',
      ...over,
    });
    const oem = (blocks: Array<{ metadata: Record<string, unknown>; ephemeris: J2000[] }>): ParsedOem =>
      ({
        header: { CCSDS_OEM_VERS: '2.0', CREATION_DATE: '2024-01-01T00:00:00', ORIGINATOR: 'ORIG' },
        dataBlocks: blocks,
      }) as unknown as ParsedOem;

    it('builds a satellite from the first block metadata', () => {
      const sat = EphemerisSatellite.fromParsedOem(oem([{ metadata: meta({ CENTER_NAME: 'Moon', INTERPOLATION: 'HERMITE', INTERPOLATION_DEGREE: 3 }), ephemeris: makeEphemeris() }]), { id: 42 });

      expect(sat.id).toBe(42);
      expect(sat.name).toBe('OemSat');
      expect(sat.centerBody).toBe(CenterBody.MOON);
      expect(sat.metadata).toEqual({ originator: 'ORIG', creationDate: '2024-01-01T00:00:00', objectId: '2024-001A' });
      expect(sat.toString()).toContain('Interpolator: cubic-spline');
      expect(sat.toString()).toContain('Reference Frame: J2000');
      expect(sat.ephemerisLength).toBe(4);
    });

    it('defaults id to -1, name to Unnamed, and lets options override the interpolator', () => {
      const sat = EphemerisSatellite.fromParsedOem(oem([{ metadata: meta({ OBJECT_NAME: undefined, INTERPOLATION: 'HERMITE' }), ephemeris: makeEphemeris() }]), { interpolatorType: InterpolatorType.VERLET_BLEND });

      expect(sat.id).toBe(-1);
      expect(sat.name).toBe('Unnamed');
      expect(sat.toString()).toContain('Interpolator: verlet-blend');
      expect(EphemerisSatellite.fromParsedOem(oem([{ metadata: meta(), ephemeris: makeEphemeris() }])).id).toBe(-1);
    });

    it('rejects an OEM with no blocks or an empty first block', () => {
      expect(() => EphemerisSatellite.fromParsedOem(oem([]))).toThrow('OEM contains no ephemeris data');
      expect(() => EphemerisSatellite.fromParsedOem(oem([{ metadata: meta(), ephemeris: [] }]))).toThrow('OEM contains no ephemeris data');
    });

    it.each(['EME2000', 'j2000', 'ICRF', ' gcrf ', undefined])('stores %s states unchanged as J2000', (frame) => {
      const sat = EphemerisSatellite.fromParsedOem(oem([{ metadata: meta({ REF_FRAME: frame }), ephemeris: makeEphemeris() }]));

      expect(sat.toString()).toContain('Reference Frame: J2000');
      expect(sat.getJ2000(ep(30))!.position.x).toBeCloseTo(7050, 6);
    });

    it('keeps an all-TEME OEM in TEME', () => {
      const sat = EphemerisSatellite.fromParsedOem(oem([{ metadata: meta({ REF_FRAME: 'teme' }), ephemeris: makeEphemeris() }]));

      expect(sat.toString()).toContain('Reference Frame: TEME');
      expect(sat.getTEME(ep(30))!.position.x).toBeCloseTo(7050, 6);
    });

    it('converts TEME blocks to J2000 when the OEM mixes frames', () => {
      const teme = [st(0, 7000, 1, 2), st(10, 7100, 11, 12)];
      const j2k = [st(20, 7200, 21, 22), st(30, 7300, 31, 32)];
      const sat = EphemerisSatellite.fromParsedOem(oem([{ metadata: meta({ REF_FRAME: 'TEME' }), ephemeris: teme }, { metadata: meta({ REF_FRAME: 'EME2000' }), ephemeris: j2k }]));

      expect(sat.toString()).toContain('Reference Frame: J2000');
      expect(sat.ephemerisLength).toBe(4);
      const expected = new TEME(teme[1].epoch, teme[1].position, teme[1].velocity).toJ2000();
      const got = sat.getJ2000(ep(10))!;

      expect(got.position.x).toBeCloseTo(expected.position.x, 5);
      expect(got.position.y).toBeCloseTo(expected.position.y, 5);
      expect(got.position.z).toBeCloseTo(expected.position.z, 5);
      expect(sat.getJ2000(ep(30))!.position.x).toBeCloseTo(7300, 6);
    });

    it.each(['ECEF', 'ITRF', 'ITRF2000', 'itrf93'])('converts %s states to J2000', (frame) => {
      const eph = [st(0, 7000, 1, 2), st(10, 7100, 11, 12)];
      const sat = EphemerisSatellite.fromParsedOem(oem([{ metadata: meta({ REF_FRAME: frame }), ephemeris: eph }]));
      const expected = new ITRF(eph[1].epoch, eph[1].position, eph[1].velocity).toJ2000();
      const got = sat.getJ2000(ep(10))!;

      expect(sat.toString()).toContain('Reference Frame: J2000');
      expect(got.position.x).toBeCloseTo(expected.position.x, 5);
      expect(got.position.y).toBeCloseTo(expected.position.y, 5);
      expect(got.position.z).toBeCloseTo(expected.position.z, 5);
      expect(Math.abs(got.position.x - 7100)).toBeGreaterThan(1);
    });

    it('rejects an unsupported frame and quotes it', () => {
      expect(() => EphemerisSatellite.fromParsedOem(oem([{ metadata: meta({ REF_FRAME: 'MARS-FIXED' }), ephemeris: makeEphemeris() }]))).toThrow('EphemerisSatellite: unsupported OEM REF_FRAME "MARS-FIXED"');
    });
  });
});
