import { Degrees, SatelliteRecord } from '../../types/types';
import { LaunchWindowFinder, type LaunchWindowOptions } from '../LaunchWindow';

const DEG = Math.PI / 180;
const J2000_NOON = new Date('2000-01-01T12:00:00.000Z');
const GMST_J2000_DEG = 280.46061837; // IAU 1982 GMST at J2000.0 (Meeus, Astronomical Algorithms)

const make = (over: Partial<LaunchWindowOptions> = {}): LaunchWindowFinder =>
  new LaunchWindowFinder({
    siteLat: 28.5 as Degrees,
    siteLon: -80.6 as Degrees,
    inclination: 51.6 as Degrees,
    direction: 'N',
    targetRaan: 0 as Degrees,
    startTime: new Date('2024-03-20T12:00:00.000Z'),
    ...over,
  });
const wrap = (d: number) => ((d % 360) + 360) % 360;
const diff180 = (a: number, b: number) => ((a - b + 540) % 360) - 180;

describe('LaunchWindowFinder.isGeometryPossible', () => {
  it('the site latitude must not exceed the inclination (either hemisphere), boundary inclusive', () => {
    expect(make({ siteLat: 28.5 as Degrees, inclination: 28.5 as Degrees }).isGeometryPossible()).toBe(true);
    expect(make({ siteLat: -28.5 as Degrees, inclination: 28.5 as Degrees }).isGeometryPossible()).toBe(true);
    expect(make({ siteLat: 28.5 as Degrees, inclination: 28.4 as Degrees }).isGeometryPossible()).toBe(false);
    expect(make({ siteLat: -28.5 as Degrees, inclination: 28.4 as Degrees }).isGeometryPossible()).toBe(false);
    expect(make({ siteLat: 28.5 as Degrees, inclination: 51.6 as Degrees }).isGeometryPossible()).toBe(true);
  });

  it('retrograde inclinations use the supplementary angle: lat 80 reaches 98 deg, lat 85 does not', () => {
    expect(make({ siteLat: 80 as Degrees, inclination: 98 as Degrees }).isGeometryPossible()).toBe(true);
    expect(make({ siteLat: 85 as Degrees, inclination: 98 as Degrees }).isGeometryPossible()).toBe(false);
  });

  it('a zero-inclination orbit only exists over the equator', () => {
    expect(make({ siteLat: 0 as Degrees, inclination: 0 as Degrees }).isGeometryPossible()).toBe(true);
    expect(make({ siteLat: 10 as Degrees, inclination: 0 as Degrees }).isGeometryPossible()).toBe(false);
  });
});

describe('LaunchWindowFinder.achievableRaan', () => {
  it('equator site, any inclination: node under the site for N, opposite node for S (LST = GMST + lon)', () => {
    const n = make({ siteLat: 0 as Degrees, siteLon: 10 as Degrees, inclination: 45 as Degrees, direction: 'N' }).achievableRaan(J2000_NOON);
    const s = make({ siteLat: 0 as Degrees, siteLon: 10 as Degrees, inclination: 45 as Degrees, direction: 'S' }).achievableRaan(J2000_NOON);

    expect(n).toBeCloseTo(wrap(GMST_J2000_DEG + 10), 4);
    expect(s).toBeCloseTo(wrap(GMST_J2000_DEG + 10 - 180), 4);
  });

  it('the orbital plane with the returned RAAN contains the site, and the site is on the requested pass (ascending or descending)', () => {
    const cases: [number, number, number][] = [[28.5, -80.6, 51.6], [-5.2, -52.8, 98], [45.9, 63.3, 70], [34.7, -120.6, 130]];

    for (const [lat, lon, inc] of cases) {
      for (const direction of ['N', 'S'] as const) {
        for (const time of [new Date('2024-03-20T12:00:00.000Z'), new Date('2025-07-04T03:17:45.900Z')]) {
          const f = make({ siteLat: lat as Degrees, siteLon: lon as Degrees, inclination: inc as Degrees, direction });
          const raan = f.achievableRaan(time) * DEG;
          // GMST via the 1982 polynomial from days since J2000 (independent of the implementation)
          const d = (time.getTime() - J2000_NOON.getTime()) / 86_400_000;
          const gmst = wrap(280.46061837 + 360.98564736629 * d) * DEG;
          const lst = gmst + lon * DEG;
          const r = [Math.cos(lat * DEG) * Math.cos(lst), Math.cos(lat * DEG) * Math.sin(lst), Math.sin(lat * DEG)];
          const n = [Math.sin(inc * DEG) * Math.sin(raan), -Math.sin(inc * DEG) * Math.cos(raan), Math.cos(inc * DEG)];
          const dot = n[0] * r[0] + n[1] * r[1] + n[2] * r[2];
          // velocity direction n x r: its z component is positive on an ascending pass
          const vz = n[0] * r[1] - n[1] * r[0];

          expect(Math.abs(dot)).toBeLessThan(2e-5);
          expect(direction === 'N' ? vz > 0 : vz < 0).toBe(true);
        }
      }
    }
  });

  it('results are normalised to [0, 360)', () => {
    for (let h = 0; h < 24; h += 3) {
      const v = make({ direction: 'S' }).achievableRaan(new Date(Date.UTC(2024, 0, 1, h)));

      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(360);
    }
  });

  it('advances one sidereal day (360.9856 deg) per solar day, i.e. 0.9856 deg more than 360', () => {
    const f = make();
    const a = f.achievableRaan(new Date('2024-03-20T00:00:00.000Z'));
    const b = f.achievableRaan(new Date('2024-03-21T00:00:00.000Z'));

    expect(diff180(b, a)).toBeCloseTo(0.98564736629, 5);
  });
});

describe('LaunchWindowFinder.findBestLaunchTime', () => {
  const start = new Date('2024-03-20T12:00:00.000Z');

  it('returns null when the geometry is impossible', () => {
    expect(make({ siteLat: 60 as Degrees, inclination: 51.6 as Degrees }).findBestLaunchTime()).toBeNull();
  });

  it('finds the instant a constant target plane passes over the site, within the 1 s fine step', () => {
    const probe = make();
    const want = new Date(start.getTime() + 7 * 3600_000 + 12_345);
    const target = probe.achievableRaan(want);
    const r = make({ targetRaan: target }).findBestLaunchTime()!;

    expect(Math.abs(r.time.getTime() - want.getTime())).toBeLessThanOrEqual(1000);
    expect(Math.abs(r.raanError)).toBeLessThan(0.0025);
    expect(r.targetRaan).toBe(target);
    expect(r.achievableRaan).toBeCloseTo(target, 2);
  });

  it('the window is inclusive of its end: a target met exactly at start+searchHours returns that instant', () => {
    const end = new Date(start.getTime() + 2 * 3600_000);
    const target = make().achievableRaan(end);
    const r = make({ targetRaan: target, searchHours: 2 }).findBestLaunchTime()!;

    expect(r.time.getTime()).toBe(end.getTime());
    expect(Math.abs(r.raanError)).toBeLessThan(1e-9);
  });

  it('never returns a time before the start or after the end of the window', () => {
    // target not reachable inside a 1 hour window: best point is a window edge
    const target = make().achievableRaan(new Date(start.getTime() + 12 * 3600_000));
    const r = make({ targetRaan: target, searchHours: 1 }).findBestLaunchTime()!;

    expect(r.time.getTime()).toBeGreaterThanOrEqual(start.getTime());
    expect(r.time.getTime()).toBeLessThanOrEqual(start.getTime() + 3600_000);
  });

  it('a target met exactly at the start returns the start (the refine window clamps to the start)', () => {
    const target = make().achievableRaan(start);
    const r = make({ targetRaan: target }).findBestLaunchTime()!;

    expect(r.time.getTime()).toBe(start.getTime());
  });

  it('honours custom coarse and fine steps (hourly coarse, 60 s fine)', () => {
    const want = new Date(start.getTime() + 10 * 3600_000 + 17 * 60_000);
    const target = make().achievableRaan(want);
    const r = make({ targetRaan: target, coarseStepSec: 3600, fineStepSec: 60 }).findBestLaunchTime()!;

    expect(Math.abs(r.time.getTime() - want.getTime())).toBeLessThanOrEqual(60_000);
  });

  it('a time-varying target is evaluated at the returned time and the error is wrapped to (-180, 180]', () => {
    const f = make();
    const offset = 200;
    const r = make({ targetRaan: (t: Date) => wrap(f.achievableRaan(t) + offset) as Degrees }).findBestLaunchTime()!;

    // constant 200 deg offset: error is -200 -> +160 at every instant
    expect(r.raanError).toBeCloseTo(160, 6);
    expect(r.targetRaan).toBeCloseTo(wrap(f.achievableRaan(r.time) + offset), 8);
    expect(r.time.getTime()).toBeGreaterThanOrEqual(start.getTime());
  });

  it('searches 24 hours by default', () => {
    const want = new Date(start.getTime() + 23.5 * 3600_000);
    const r = make({ targetRaan: make().achievableRaan(want) }).findBestLaunchTime()!;

    expect(Math.abs(r.time.getTime() - want.getTime())).toBeLessThanOrEqual(1000);
  });
});

describe('LaunchWindowFinder.meanRaanAt', () => {
  const sat = (nodeo: number, nodedot: number): SatelliteRecord => ({ nodeo, nodedot, jdsatepoch: 2460389 }) as unknown as SatelliteRecord;
  const time = new Date('2024-03-20T12:00:00.000Z'); // JD 2460390.0, exactly one day after the epoch

  it('adds nodedot (rad/min) times the elapsed minutes to nodeo and converts to degrees', () => {
    expect(LaunchWindowFinder.meanRaanAt(sat(0.5, -1e-5), time)).toBeCloseTo((0.5 - 1e-5 * 1440) / DEG, 6);
  });

  it('wraps a negative result into [0, 360)', () => {
    expect(LaunchWindowFinder.meanRaanAt(sat(0.01, -1e-4), time)).toBeCloseTo(360 + (0.01 - 1e-4 * 1440) / DEG, 6);
  });

  it('is nodeo at the epoch and goes backwards in time for earlier instants', () => {
    expect(LaunchWindowFinder.meanRaanAt(sat(1, 2e-4), new Date('2024-03-19T12:00:00.000Z'))).toBeCloseTo(1 / DEG, 6);
    expect(LaunchWindowFinder.meanRaanAt(sat(1, 2e-4), new Date('2024-03-19T00:00:00.000Z'))).toBeCloseTo((1 - 2e-4 * 720) / DEG, 6);
  });
});

describe('LaunchWindowFinder search-window edges', () => {
  it('a coarse step that does not divide the window still reaches a target met exactly at the window end', () => {
    const start = new Date('2024-03-20T12:00:00.000Z');
    const end = new Date(start.getTime() + 2 * 3600_000);
    const target = make().achievableRaan(end);
    const r = make({ targetRaan: target, searchHours: 2, coarseStepSec: 7000, fineStepSec: 1 }).findBestLaunchTime()!;

    expect(r.time.getTime()).toBe(end.getTime());
  });
});
