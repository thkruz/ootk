import '../../coordinate/Geodetic';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Sgp4 } from '../../sgp4/sgp4';
import type { Degrees, Kilometers, TleLine1, TleLine2 } from '../../types/types';
import { ecef2rae, eci2ecef, eci2lla, jday } from '../../transforms/index';
import { GroundStation } from '../GroundStation';
import { Satellite } from '../Satellite';

const tle1 = '1 25544U 98067A   22203.46960946  .00003068  00000+0  61583-4 0  9996' as TleLine1;
const tle2 = '2 25544  51.6415 161.8339 0005168  35.9781  54.7009 15.50067047350657' as TleLine2;
const polar1 = '1 61701U 27015A   27076.25694444  .00001000  00000-0  10000-3 0  9995' as TleLine1;
const polar2 = '2 61701  97.2000 280.0000 0010000  90.0000 275.7500 15.60000000123458' as TleLine2;

const sat = new Satellite({ tle1, tle2 });
const d = new Date('2022-07-22T12:00:00Z');
const gs = new GroundStation({ lat: 35 as Degrees, lon: -100 as Degrees, alt: 0.3 as Kilometers });
const C = 299792.458;

const failing = () => vi.spyOn(Sgp4, 'propagate').mockReturnValue({ position: false, velocity: false } as never);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Satellite failed propagation returns null / throws', () => {
  it('position-based methods return null', () => {
    failing();
    expect(sat.eci(d)).toBeNull();
    expect(sat.ecef(d)).toBeNull();
    expect(sat.lla(d)).toBeNull();
    expect(sat.rae(gs, d)).toBeNull();
    expect(sat.az(gs, d)).toBeNull();
    expect(sat.el(gs, d)).toBeNull();
    expect(sat.rng(gs, d)).toBeNull();
    expect(sat.toRae(gs, d)).toBeNull();
    expect(sat.dopplerFactor(gs, d)).toBeNull();
    expect(sat.applyDoppler(1e9, gs, d)).toBeNull();
  });

  it('a state with only one of position or velocity is still a failure', () => {
    const p = { x: 7000, y: 0, z: 0 };

    vi.spyOn(Sgp4, 'propagate').mockReturnValue({ position: p, velocity: false } as never);
    expect(sat.eci(d)).toBeNull();
    expect(sat.rae(gs, d)).toBeNull();
    expect(() => sat.toJ2000(d)).toThrow('Propagation failed!');
    expect(() => sat.toITRF(d)).toThrow('Propagation failed!');
    vi.restoreAllMocks();
    vi.spyOn(Sgp4, 'propagate').mockReturnValue({ position: false, velocity: p } as never);
    expect(sat.eci(d)).toBeNull();
    expect(() => sat.toJ2000(d)).toThrow('Propagation failed!');
  });

  it('conversions throw "Propagation failed!"', () => {
    failing();
    expect(() => sat.toJ2000(d)).toThrow('Propagation failed!');
    expect(() => sat.toITRF(d)).toThrow('Propagation failed!');
    expect(() => sat.toGeodetic(d)).toThrow('Propagation failed!');
    expect(() => sat.toClassicalElements(d)).toThrow('Propagation failed!');
    expect(() => sat.toRIC(sat, d)).toThrow('Propagation failed!');
  });

  it('an observer with no position at the date gives null from rae, az, el, rng, toRae', () => {
    const blind = { llaAt: () => null, eciAt: () => null } as never;

    expect(sat.rae(blind, d)).toBeNull();
    expect(sat.az(blind, d)).toBeNull();
    expect(sat.el(blind, d)).toBeNull();
    expect(sat.rng(blind, d)).toBeNull();
    expect(sat.toRae(blind, d)).toBeNull();
    expect(sat.dopplerFactor(blind, d)).toBeNull();
    expect(sat.applyDoppler(1e9, blind, d)).toBeNull();
  });

  it('toRae returns null when only the earlier or only the later sample has no observer position', () => {
    const lla = gs.lla();
    const only = (keep: (t: number) => boolean) => ({ llaAt: (t: Date) => (keep(t.getTime()) ? lla : null) }) as never;
    const t0 = d.getTime();

    expect(sat.toRae(only((t) => t >= t0), d)).toBeNull(); // before missing
    expect(sat.toRae(only((t) => t <= t0), d)).toBeNull(); // after missing
    expect(sat.toRae(only(() => true), d)).not.toBeNull();
    // observer unavailable exactly at the requested instant but available half a second either side
    expect(sat.toRae(only((t) => t !== t0), d)).toBeNull();
  });
});

describe('Satellite rae, az, el, rng', () => {
  it('az, el and rng are the components of rae', () => {
    const r = sat.rae(gs, d)!;

    expect(sat.az(gs, d)).toBe(r.az);
    expect(sat.el(gs, d)).toBe(r.el);
    expect(sat.rng(gs, d)).toBe(r.rng);
    expect(r.az).toBeGreaterThanOrEqual(0);
    expect(r.az).toBeLessThan(360);
    expect(r.rng).toBeGreaterThan(400);
  });

  it('rng equals the distance between ecef positions (independent of the az/el path)', () => {
    const e = sat.ecef(d)!;
    const o = gs.ecef();

    expect(sat.rng(gs, d)).toBeCloseTo(Math.hypot(e.x - o.x, e.y - o.y, e.z - o.z), 6);
  });

  it('explicit j and gmst are honored; j alone derives gmst; a wrong gmst changes the answer', () => {
    const j = jday(2022, 7, 22, 12, 0, 0);
    const gmst = Sgp4.gstime(j);
    const ref = ecef2rae(gs.llaAt(d)!, eci2ecef(sat.eci(d, j)!.position, gmst));
    const same = sat.rae(gs, d, j, gmst)!;
    const jOnly = sat.rae(gs, d, j)!;
    const shifted = sat.rae(gs, d, j, (gmst + 0.5) as never)!;

    expect(same.az).toBeCloseTo(ref.az, 9);
    expect(same.rng).toBeCloseTo(ref.rng, 6);
    expect(jOnly.az).toBeCloseTo(ref.az, 9);
    expect(jOnly.rng).toBeCloseTo(ref.rng, 6);
    expect(Math.abs(shifted.rng - ref.rng)).toBeGreaterThan(100);
  });

  it('default date is now', () => {
    vi.useFakeTimers();
    vi.setSystemTime(d);
    try {
      expect(sat.az(gs)).toBe(sat.az(gs, d));
      expect(sat.el(gs)).toBe(sat.el(gs, d));
      expect(sat.rng(gs)).toBe(sat.rng(gs, d));
      expect(sat.rae(gs)).toEqual(sat.rae(gs, d));
      expect(sat.lla()).toEqual(sat.lla(d));
      expect(sat.ecef()).toEqual(sat.ecef(d));
      expect(sat.eci()).toEqual(sat.eci(d));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Satellite lla', () => {
  it('agrees with the J2000 -> ITRF -> geodetic route and stays within the inclination band', () => {
    const lla = sat.lla(d)!;
    const g = sat.toGeodetic(d);

    expect(Math.abs(lla.lat - g.latDeg)).toBeLessThan(0.02);
    let dlon = Math.abs(lla.lon - g.lonDeg);

    dlon = Math.min(dlon, 360 - dlon);
    expect(dlon).toBeLessThan(0.02);
    expect(Math.abs(lla.alt - g.alt)).toBeLessThan(1);
    expect(lla.alt).toBeGreaterThan(380);
    expect(lla.alt).toBeLessThan(440);
    expect(Math.abs(lla.lat)).toBeLessThanOrEqual(51.7);
  });

  it('explicit j and gmst are used; a shifted gmst moves the longitude by the same angle', () => {
    const j = jday(2022, 7, 22, 12, 0, 0);
    const gmst = Sgp4.gstime(j);
    const ref = eci2lla(sat.eci(d, j)!.position, gmst);
    const same = sat.lla(d, j, gmst)!;
    const shifted = sat.lla(d, j, (gmst + 0.1) as never)!;

    expect(same.lon).toBeCloseTo(ref.lon, 9);
    expect(same.lat).toBeCloseTo(ref.lat, 9);
    let dl = ref.lon - shifted.lon;

    dl = ((dl + 540) % 360) - 180;
    expect(dl).toBeCloseTo((0.1 * 180) / Math.PI, 5);
  });
});

describe('Satellite toRae', () => {
  it('range, azimuth and elevation equal rae() at the same instant, in radians', () => {
    const r = sat.rae(gs, d)!;
    const t = sat.toRae(gs, d)!;

    expect(t.rng).toBeCloseTo(r.rng, 9);
    expect(t.azRad).toBeCloseTo((r.az * Math.PI) / 180, 9);
    expect(t.elRad).toBeCloseTo((r.el * Math.PI) / 180, 9);
    expect(t.epoch.toDateTime().getTime()).toBe(d.getTime());
  });

  it('rates are the central difference of rae() over +-0.5 s (range km/s, angles rad/s)', () => {
    const a = sat.rae(gs, new Date(d.getTime() - 500))!;
    const b = sat.rae(gs, new Date(d.getTime() + 500))!;
    const t = sat.toRae(gs, d)!;

    expect(t.rngRate).toBeCloseTo(b.rng - a.rng, 9);
    expect(t.elRateRad).toBeCloseTo(((b.el - a.el) * Math.PI) / 180, 9);
    let da = b.az - a.az;

    if (da > 180) {
      da -= 360;
    } else if (da < -180) {
      da += 360;
    }
    expect(t.azRateRad).toBeCloseTo((da * Math.PI) / 180, 9);
  });

  it('azimuth rate is continuous through north (no 360 degree jump)', () => {
    const p = new Satellite({ tle1: polar1, tle2: polar2 });
    const site = new GroundStation({ lat: 10 as Degrees, lon: 0 as Degrees, alt: 0 as Kilometers });
    const start = Date.UTC(2027, 2, 17, 6, 0, 0);
    let wraps = 0;

    for (let ms = start; ms < start + 86400e3 && wraps < 3; ms += 1000) {
      const a = p.rae(site, new Date(ms - 500))!;
      const b = p.rae(site, new Date(ms + 500))!;

      if (Math.abs(b.az - a.az) > 180) {
        wraps++;
        const raw = b.az - a.az;
        const wrapped = raw > 0 ? raw - 360 : raw + 360;
        const t = p.toRae(site, new Date(ms))!;

        expect(Math.abs(wrapped)).toBeLessThan(180);
        expect(t.azRateRad).toBeCloseTo((wrapped * Math.PI) / 180, 9);
      }
    }
    expect(wraps).toBeGreaterThan(0);
  });
});

describe('Satellite doppler', () => {
  it('dopplerFactor is 1 - rangeRate / c (finite-difference range rate)', () => {
    const a = sat.rng(gs, new Date(d.getTime() - 500))!;
    const b = sat.rng(gs, new Date(d.getTime() + 500))!;
    const rangeRate = b - a;
    const f = sat.dopplerFactor(gs, d)!;

    expect(f).toBeCloseTo(1 - rangeRate / C, 7);
    expect(sat.applyDoppler(1.2e9, gs, d)).toBeCloseTo(1.2e9 * f, 0);
  });
});

describe('Satellite time-variable memo does not go stale', () => {
  it('alternating dates give the same result as fresh evaluation, never the previous date', () => {
    const d2 = new Date(d.getTime() + 3600e3);
    const a1 = sat.ecef(d)!;
    const b1 = sat.ecef(d2)!;
    const a2 = sat.ecef(new Date(d.getTime()))!;
    const b2 = sat.ecef(new Date(d2.getTime()))!;

    expect(a2).toEqual(a1);
    expect(b2).toEqual(b1);
    expect(b1).not.toEqual(a1);
    const g1 = sat.lla(d)!;
    const g2 = sat.lla(d2)!;

    expect(sat.lla(d)).toEqual(g1);
    expect(g2.lon).not.toBeCloseTo(g1.lon, 1);
  });

  it('a millisecond difference changes the state', () => {
    const a = sat.eci(d)!;
    const b = sat.eci(new Date(d.getTime() + 1))!;

    expect(b.position).not.toEqual(a.position);
    expect(Math.hypot(b.position.x - a.position.x, b.position.y - a.position.y, b.position.z - a.position.z)).toBeCloseTo(0.00766, 3);
  });

  it('two satellites at the same instant share the date but not the state', () => {
    const other = new Satellite({ tle1: polar1, tle2: polar2 });

    expect(other.ecef(d)).not.toEqual(sat.ecef(d));
    expect(sat.ecef(d)).toEqual(sat.ecef(d));
  });
});
