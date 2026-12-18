import '../../coordinate/Geodetic';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Sgp4 } from '../../sgp4/sgp4';
import { PayloadStatus } from '../../types/PayloadStatus';
import type { TleLine1, TleLine2 } from '../../types/types';
import { Vector3D } from '../../operations/Vector3D';
import { Satellite } from '../Satellite';

const tle1 = '1 25544U 98067A   22203.46960946  .00003068  00000+0  61583-4 0  9996' as TleLine1;
const tle2 = '2 25544  51.6415 161.8339 0005168  35.9781  54.7009 15.50067047350657' as TleLine2;
const polar1 = '1 61701U 27015A   27076.25694444  .00001000  00000-0  10000-3 0  9995' as TleLine1;
const polar2 = '2 61701  97.2000 280.0000 0010000  90.0000 275.7500 15.60000000123458' as TleLine2;
const d = new Date('2022-07-22T12:00:00Z');

const rich = () => new Satellite({
  tle1, tle2, name: 'ISS', id: 42, launchDate: 'L1', launchMass: 'L2', launchSite: 'L3', launchPad: 'L4', launchVehicle: 'L5',
  bus: 'S1', configuration: 'S2', dryMass: 'S3', equipment: 'S4', lifetime: 'S5', maneuver: 'S6', manufacturer: 'S7', motor: 'S8',
  payload: 'S9', power: 'T1', purpose: 'T2', shape: 'T3', span: 'T4', length: 'D1', diameter: 'D2', mission: 'O1', user: 'O2',
  owner: 'O3', country: 'O4', source: 'C1', altId: 'C2', altName: 'C3', vmag: 3.5, rcs: 2.5, status: PayloadStatus.OPERATIONAL,
}, { notes: 'n' });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Satellite detail getters', () => {
  const s = rich();

  it('launch details', () => {
    expect(s.getLaunchDetails()).toEqual({ launchDate: 'L1', launchMass: 'L2', launchSite: 'L3', launchPad: 'L4', launchVehicle: 'L5' });
  });
  it('operations details', () => {
    expect(s.getOperationsDetails()).toEqual({ user: 'O2', mission: 'O1', owner: 'O3', country: 'O4' });
  });
  it('spacecraft details', () => {
    expect(s.getSpaceCraftDetails()).toEqual({
      lifetime: 'S5', maneuver: 'S6', manufacturer: 'S7', motor: 'S8', power: 'T1', payload: 'S9', purpose: 'T2', shape: 'T3',
      span: 'T4', configuration: 'S2', equipment: 'S4', dryMass: 'S3', bus: 'S1',
    });
  });
});

describe('Satellite serialize', () => {
  it('contains identity, TLE, catalog, details and component ids', () => {
    const s = rich();

    s.addSensor({ id: 7 } as never);
    s.addCommDevice({ id: 8 } as never);
    s.addCommDevice({ id: 9 } as never);
    const o = s.serialize() as unknown as Record<string, unknown>;

    expect(o).toMatchObject({
      type: 'Satellite', id: 42, name: 'ISS', active: true, tle1, tle2, sccNum: '25544', options: { notes: 'n' },
      sensorIds: [7], commDeviceIds: [8, 9], launchDate: 'L1', launchMass: 'L2', launchSite: 'L3', launchPad: 'L4',
      launchVehicle: 'L5', user: 'O2', mission: 'O1', owner: 'O3', country: 'O4', lifetime: 'S5', maneuver: 'S6',
      manufacturer: 'S7', motor: 'S8', power: 'T1', payload: 'S9', purpose: 'T2', shape: 'T3', span: 'T4', configuration: 'S2',
      equipment: 'S4', dryMass: 'S3', bus: 'S1', length: 'D1', diameter: 'D2', source: 'C1', altId: 'C2', altName: 'C3',
      vmag: 3.5, rcs: 2.5, status: PayloadStatus.OPERATIONAL,
    });
  });
});

describe('Satellite clone', () => {
  const stub = (id: number) => {
    const self = {
      id,
      parent: null as unknown,
      setParent(p: unknown) {
        self.parent = p;
      },
      clone: () => stub(id),
    };

    return self;
  };

  it('copies identity and every detail, independently of the original', () => {
    const s = rich();

    s.metadata = { a: 1 };
    s.active = false;
    const c = s.clone();

    expect(c).not.toBe(s);
    expect(c.id).toBe(42);
    expect(c.active).toBe(false);
    expect(c.name).toBe('ISS');
    expect(c.tle1).toBe(tle1);
    expect(c.tle2).toBe(tle2);
    expect(c.sccNum).toBe('25544');
    expect(c.metadata).toEqual({ a: 1 });
    expect(c.metadata).not.toBe(s.metadata);
    expect(c.options).toEqual({ notes: 'n' });
    expect(c.options).not.toBe(s.options);
    expect(c.serialize()).toEqual(s.serialize());
    expect(c.isHistoryEnabled).toBe(false);
  });

  it('leaves metadata undefined when the source has none', () => {
    expect(rich().clone().metadata).toBeUndefined();
  });

  it('re-parents cloned sensors and devices to the clone', () => {
    const s = rich();

    s.addSensor(stub(1) as never);
    s.addCommDevice(stub(2) as never);
    const c = s.clone();

    expect(c.sensors).toHaveLength(1);
    expect(c.commDevices).toHaveLength(1);
    expect(c.sensors[0]).not.toBe(s.sensors[0]);
    expect((c.sensors[0] as unknown as { parent: unknown }).parent).toBe(c);
    expect((c.commDevices[0] as unknown as { parent: unknown }).parent).toBe(c);
  });

  it('keeps history config and only copies entries on request', () => {
    const s = new Satellite({ tle1, tle2, historyConfig: { maxEntries: 7 } as never });

    s.eci(d);
    s.eci(new Date(d.getTime() + 60000));
    expect(s.history!.length).toBe(2);
    const plain = s.clone();

    expect(plain.isHistoryEnabled).toBe(true);
    expect(plain.history!.length).toBe(0);
    expect(plain.history!.config).toEqual(s.history!.config);
    const deep = s.clone({ cloneHistory: true });

    expect(deep.history!.length).toBe(2);
    expect(deep.history).not.toBe(s.history);
    expect(s.clone({ cloneHistory: false }).history!.length).toBe(0);
  });

  it('cloneHistory on a satellite without history stays without history', () => {
    expect(rich().clone({ cloneHistory: true }).isHistoryEnabled).toBe(false);
  });
});

describe('Satellite orbit point generators', () => {
  const s = new Satellite({ tle1, tle2 });
  const periodMs = (1440 / 15.50067047) * 60000;

  it('eci points: default 180, spaced period/points, matching eci() at each time', () => {
    const pts = s.getOrbitPointsEci(d);

    expect(pts).toHaveLength(180);
    const mid = s.eci(new Date(d.getTime() + (90 * periodMs) / 180))!;

    expect(pts[90].x).toBeCloseTo(mid.position.x, 6);
    expect(pts[90].y).toBeCloseTo(mid.position.y, 6);
    expect(pts[90].z).toBeCloseTo(mid.position.z, 6);
    const first = s.eci(d)!;

    expect(pts[0].x).toBeCloseTo(first.position.x, 9);
    // one period later returns near the start (not exactly, perturbed)
    const full = s.getOrbitPointsEci(d, 4, 1);

    expect(full).toHaveLength(4);
    const quarter = s.eci(new Date(d.getTime() + periodMs / 4))!;

    expect(full[1].x).toBeCloseTo(quarter.position.x, 6);
  });

  it('orbits scales the span; points sets the count', () => {
    const two = s.getOrbitPointsEci(d, 8, 2);
    const ref = s.eci(new Date(d.getTime() + (3 * 2 * periodMs) / 8))!;

    expect(two).toHaveLength(8);
    expect(two[3].x).toBeCloseTo(ref.position.x, 6);
    expect(s.getOrbitPointsEci(d, 0)).toHaveLength(0);
  });

  it('ecef points rotate with the earth: same index, different frame', () => {
    const e = s.getOrbitPointsEcef(d, 6, 1);
    const ref = s.ecef(new Date(d.getTime() + (2 * periodMs) / 6))!;

    expect(e).toHaveLength(6);
    expect(e[2].x).toBeCloseTo(ref.x, 6);
    expect(e[2].y).toBeCloseTo(ref.y, 6);
    expect(e[2].z).toBeCloseTo(ref.z, 6);
  });

  it('lla points carry their sample time', () => {
    const l = s.getOrbitPointsLla(d, 6, 2);
    const t = new Date(d.getTime() + (4 * 2 * periodMs) / 6);

    expect(l).toHaveLength(6);
    expect(l[4].time.getTime()).toBe(Math.round(t.getTime()) === t.getTime() ? t.getTime() : t.getTime());
    expect(l[4].lat).toBeCloseTo(s.lla(t)!.lat, 9);
    expect(l[4].lon).toBeCloseTo(s.lla(t)!.lon, 9);
    expect(l[0].time.getTime()).toBe(d.getTime());
    expect(Object.keys(l[0]).sort()).toEqual(['alt', 'lat', 'lon', 'time']);
  });

  it('ric points relative to a reference satellite, one per sample', () => {
    const ref = new Satellite({ tle1, tle2: tle2.replace('15.50067047', '15.50067000') as TleLine2 });
    const pts = s.getOrbitPointsRic(ref, d, 5, 1);

    expect(pts).toHaveLength(5);
    // reference nearly identical: the in-plane offset at t0 is tiny
    expect(pts[0].position.magnitude()).toBeLessThan(5);
  });

  it('failed propagation yields no points (and ric swallows the throw)', () => {
    vi.spyOn(Sgp4, 'propagate').mockReturnValue({ position: false, velocity: false } as never);
    expect(s.getOrbitPointsEci(d, 5)).toHaveLength(0);
    expect(s.getOrbitPointsEcef(d, 5)).toHaveLength(0);
    expect(s.getOrbitPointsLla(d, 5)).toHaveLength(0);
    expect(s.getOrbitPointsRic(s, d, 5)).toHaveLength(0);
  });
});

describe('Satellite.getDirection', () => {
  const s = new Satellite({ tle1, tle2 });

  it('matches the sign of the latitude change over 5 s at many phases', () => {
    let n = 0;
    let south = 0;

    for (let m = 0; m < 100; m++) {
      const t = new Date(d.getTime() + m * 60000);
      const a = s.lla(t)!.lat;
      const b = s.lla(new Date(t.getTime() + 5000))!.lat;
      const expected = b > a ? 'N' : 'S';

      expect(s.getDirection(t)).toBe(expected);
      n++;
      south += expected === 'S' ? 1 : 0;
    }
    expect(n).toBe(100);
    expect(south).toBeGreaterThan(20);
    expect(south).toBeLessThan(80);
  });

  it('throws descriptive errors when a position is unavailable', () => {
    const spy = vi.spyOn(Sgp4, 'propagate');
    const ok = Sgp4.propagate(s.satrec, 10);

    spy.mockReturnValueOnce({ position: false, velocity: false } as never);
    expect(() => s.getDirection(d)).toThrow('Cannot determine current position');
    spy.mockReset();
    spy.mockReturnValueOnce(ok).mockReturnValueOnce({ position: false, velocity: false } as never);
    expect(() => s.getDirection(d)).toThrow('Cannot determine future position');
  });

  it('equal latitudes fall through to the 10 s sample: northbound unless lat falls', () => {
    const spy = vi.spyOn(Satellite.prototype, 'lla');

    spy.mockReturnValueOnce({ lat: 10, lon: 0, alt: 400 } as never)
      .mockReturnValueOnce({ lat: 10, lon: 0, alt: 400 } as never)
      .mockReturnValueOnce({ lat: 11, lon: 0, alt: 400 } as never);
    expect(s.getDirection(d)).toBe('N');
    spy.mockReset();
    spy.mockReturnValueOnce({ lat: 10, lon: 0, alt: 400 } as never)
      .mockReturnValueOnce({ lat: 10, lon: 0, alt: 400 } as never)
      .mockReturnValueOnce({ lat: 9, lon: 0, alt: 400 } as never);
    expect(s.getDirection(d)).toBe('S');
    spy.mockReset();
    spy.mockReturnValueOnce({ lat: 10, lon: 0, alt: 400 } as never)
      .mockReturnValueOnce({ lat: 10, lon: 0, alt: 400 } as never)
      .mockReturnValueOnce({ lat: 10, lon: 0, alt: 400 } as never);
    expect(s.getDirection(d)).toBe('S');
    spy.mockReset();
    spy.mockReturnValueOnce({ lat: 10, lon: 0, alt: 400 } as never)
      .mockReturnValueOnce({ lat: 10, lon: 0, alt: 400 } as never)
      .mockReturnValueOnce(null);
    expect(() => s.getDirection(d)).toThrow('Cannot determine far future position');
    const calls: number[] = [];

    spy.mockReset();
    spy.mockImplementation(function (this: Satellite, date?: Date) {
      calls.push(date!.getTime() - d.getTime());

      return { lat: 10, lon: 0, alt: 400 } as never;
    });
    s.getDirection(d);
    expect(calls).toEqual([0, 5000, 10000]);
  });
});

describe('Satellite nodal precession', () => {
  it('matches the J2 secular formula for an inclined and a sun-synchronous orbit', () => {
    const J2 = 1.08262668e-3;
    const Re = 6378.137;
    const mu = 398600.8;
    const expected = (mm: number, e: number, incDeg: number) => {
      const n = (mm * 2 * Math.PI) / 86400;
      const a = Math.cbrt(mu / (n * n));
      const rate = -1.5 * J2 * (Re / a) ** 2 * n * Math.cos((incDeg * Math.PI) / 180) / (1 - e * e) ** 2;

      return rate * (180 / Math.PI) * 86400;
    };
    const iss = new Satellite({ tle1, tle2 }).getNodalPrecessionRate();
    const sso = new Satellite({ tle1: polar1, tle2: polar2 }).getNodalPrecessionRate();

    expect(iss).toBeCloseTo(expected(15.50067047, 0.0005168, 51.6415), 1);
    expect(iss).toBeLessThan(-4.5);
    expect(iss).toBeGreaterThan(-5.5);
    expect(sso).toBeCloseTo(expected(15.6, 0.001, 97.2), 1);
    expect(sso).toBeGreaterThan(0);
  });

  it('normalizeRaan advances the epoch RAAN by rate * days and wraps into [0, 360)', () => {
    const s = new Satellite({ tle1, tle2 });
    const epochMs = Date.UTC(2022, 0, 1) + (203.46960946 - 1) * 86400000;
    const rate = s.getNodalPrecessionRate();

    expect(s.normalizeRaan(new Date(epochMs))).toBeCloseTo(161.8339, 4);
    expect(s.normalizeRaan(new Date(epochMs + 10 * 86400000))).toBeCloseTo(161.8339 + 10 * rate, 3);
    const wrapped = s.normalizeRaan(new Date(epochMs + 60 * 86400000));

    expect(wrapped).toBeCloseTo((((161.8339 + 60 * rate) % 360) + 360) % 360, 3);
    expect(wrapped).toBeGreaterThanOrEqual(0);
    expect(wrapped).toBeLessThan(360);
    expect(wrapped).toBeGreaterThan(100); // 161.8 - ~300 deg wraps to ~220
  });
});

describe('Satellite angleTo and sunAngleTo', () => {
  const a = new Satellite({ tle1, tle2 });
  const b = new Satellite({ tle1: polar1, tle2: polar2 });
  const t = new Date('2027-03-17T06:00:00Z');

  it('angleTo is the direction of the relative angular-momentum vector', () => {
    const pa = a.eci(t)!;
    const pb = b.eci(t)!;
    const r = new Vector3D(pa.position.x - pb.position.x, pa.position.y - pb.position.y, pa.position.z - pb.position.z);
    const v = new Vector3D(pa.velocity.x - pb.velocity.x, pa.velocity.y - pb.velocity.y, pa.velocity.z - pb.velocity.z);
    const h = { x: r.y * v.z - r.z * v.y, y: r.z * v.x - r.x * v.z, z: r.x * v.y - r.y * v.x };
    const mag = Math.hypot(h.x, h.y, h.z);
    const res = a.angleTo(b, t);

    expect(res.az).toBeCloseTo((Math.atan2(h.y, h.x) * 180) / Math.PI, 8);
    expect(res.el).toBeCloseTo((Math.asin(h.z / mag) * 180) / Math.PI, 8);
    const rev = b.angleTo(a, t);

    // (-r) x (-v) = r x v, so the relative direction is symmetric
    expect(rev.el).toBeCloseTo(res.el, 8);
    expect(rev.az).toBeCloseTo(res.az, 8);
  });

  it('angleTo of a satellite with itself is exactly zero; unavailable positions throw', () => {
    expect(a.angleTo(a, t)).toEqual({ az: 0, el: 0 });
    vi.spyOn(Sgp4, 'propagate').mockReturnValue({ position: false, velocity: false } as never);
    expect(() => a.angleTo(b, t)).toThrow('Cannot determine satellite positions');
  });

  it('sunAngleTo is the angle at the other satellite between the Sun and this satellite', () => {
    const pa = a.eci(t)!.position;
    const pb = b.eci(t)!.position;
    const sun = new Vector3D(1.5e8, 0, 0) as never;
    const s2s = [1.5e8 - pb.x, -pb.y, -pb.z];
    const s2a = [pa.x - pb.x, pa.y - pb.y, pa.z - pb.z];
    const dot = s2s[0] * s2a[0] + s2s[1] * s2a[1] + s2s[2] * s2a[2];
    const expected = Math.acos(dot / (Math.hypot(...s2s) * Math.hypot(...s2a)));

    expect(a.sunAngleTo(b, sun, t)).toBeCloseTo(expected, 9);
  });

  it('sunAngleTo is NaN for identical positions and throws when a position is unavailable', () => {
    const sun = new Vector3D(1.5e8, 0, 0) as never;

    expect(a.sunAngleTo(a, sun, t)).toBeNaN();
    vi.spyOn(Sgp4, 'propagate').mockReturnValue({ position: false, velocity: false } as never);
    expect(() => a.sunAngleTo(b, sun, t)).toThrow('Cannot determine satellite positions');
  });
});
