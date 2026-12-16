import { vi } from 'vitest';
import { Tle } from '../../coordinate/Tle';
import type { Kilometers, Radians } from '../../types/types';
import type { ConjunctionEvent } from '../ConjunctionEvent';
import { DEFAULT_SHELL_PAD_KM, type OrbitalShell, ScreeningFilter } from '../ScreeningFilter';

const L1 = '1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927';
const L2 = '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537';

const shell = (perigee: number, apogee: number, id?: string): OrbitalShell => ({
  perigee: perigee as Kilometers,
  apogee: apogee as Kilometers,
  inclination: 0 as Radians,
  id,
});

const ev = (missDistance: number, pc?: number) => ({ missDistance, probabilityOfCollision: pc }) as unknown as ConjunctionEvent;

describe('ScreeningFilter.getOrbitalShell', () => {
  it('reports geocentric perigee and apogee radii, inclination in radians, and the id', () => {
    const tle = new Tle(L1 as never, L2 as never);
    const s = ScreeningFilter.getOrbitalShell(tle, 'ISS');
    const a = tle.semimajorAxis;

    expect(s.perigee).toBeCloseTo(a * (1 - 0.0006703), 6);
    expect(s.apogee).toBeCloseTo(a * (1 + 0.0006703), 6);
    expect(s.perigee).toBeLessThan(s.apogee);
    expect(s.inclination).toBeCloseTo(51.6416 * Math.PI / 180, 10);
    expect(s.id).toBe('ISS');
    expect(ScreeningFilter.getOrbitalShell(tle).id).toBeUndefined();
  });
});

describe('ScreeningFilter.shellsOverlap', () => {
  it('has a 10 km default pad', () => {
    expect(DEFAULT_SHELL_PAD_KM).toBe(10);
  });

  it('overlapping and nested shells overlap', () => {
    expect(ScreeningFilter.shellsOverlap(shell(7000, 7100), shell(7050, 7200))).toBe(true);
    expect(ScreeningFilter.shellsOverlap(shell(7000, 8000), shell(7200, 7300))).toBe(true);
    expect(ScreeningFilter.shellsOverlap(shell(7200, 7300), shell(7000, 8000))).toBe(true);
  });

  it('shell 1 entirely above shell 2 is rejected beyond the pad, in both argument orders', () => {
    expect(ScreeningFilter.shellsOverlap(shell(7200, 7300), shell(7000, 7100))).toBe(false);
    expect(ScreeningFilter.shellsOverlap(shell(7000, 7100), shell(7200, 7300))).toBe(false);
  });

  it('the pad boundary is inclusive: a gap exactly equal to the pad still overlaps', () => {
    // perigee1 - pad == apogee2 -> not rejected
    expect(ScreeningFilter.shellsOverlap(shell(7110, 7200), shell(7000, 7100))).toBe(true);
    expect(ScreeningFilter.shellsOverlap(shell(7000, 7100), shell(7110, 7200))).toBe(true);
    // a hair beyond the pad is rejected
    expect(ScreeningFilter.shellsOverlap(shell(7110.001, 7200), shell(7000, 7100))).toBe(false);
    expect(ScreeningFilter.shellsOverlap(shell(7000, 7100), shell(7110.001, 7200))).toBe(false);
  });

  it('an explicit pad replaces the default', () => {
    expect(ScreeningFilter.shellsOverlap(shell(7150, 7200), shell(7000, 7100), 50 as Kilometers)).toBe(true);
    expect(ScreeningFilter.shellsOverlap(shell(7151, 7200), shell(7000, 7100), 50 as Kilometers)).toBe(false);
    expect(ScreeningFilter.shellsOverlap(shell(7105, 7200), shell(7000, 7100), 0 as Kilometers)).toBe(false);
  });
});

describe('ScreeningFilter.filterCandidates', () => {
  const primary = new Tle(L1 as never, L2 as never);

  it('keeps only secondaries whose shell overlaps, returning their indices in order', () => {
    const a = primary.semimajorAxis;
    const spy = vi.spyOn(ScreeningFilter, 'getOrbitalShell');

    spy.mockImplementation((t: Tle) => {
      if (t === primary) {
        return shell(a - 5, a + 5);
      }
      const tag = (t as unknown as { tag: number }).tag;

      if (tag === 0) {
        return shell(a, a + 1);
      }
      if (tag === 1) {
        return shell(a + 500, a + 600);
      }

      return shell(a - 800, a - 400);
    });
    const secs = [0, 1, 2, 0].map((tag) => ({ tag }) as unknown as Tle);

    expect(ScreeningFilter.filterCandidates(primary, secs)).toEqual([0, 3]);
    // a 600 km pad lets the shells above and below through (a+500-600 < apogee, a-5-600 < a-400)
    expect(ScreeningFilter.filterCandidates(primary, secs, 600 as Kilometers)).toEqual([0, 1, 2, 3]);
    spy.mockRestore();
  });

  it('returns an empty array for no secondaries', () => {
    expect(ScreeningFilter.filterCandidates(primary, [])).toEqual([]);
  });
});

describe('ScreeningFilter.computeRiskScore', () => {
  it('without Pc it is exp(-miss / scale)', () => {
    expect(ScreeningFilter.computeRiskScore(ev(0))).toBe(1);
    expect(ScreeningFilter.computeRiskScore(ev(2))).toBeCloseTo(Math.exp(-2), 12);
    expect(ScreeningFilter.computeRiskScore(ev(2), 4 as Kilometers)).toBeCloseTo(Math.exp(-0.5), 12);
  });

  it('Pc = 0 and Pc undefined fall back to the distance risk', () => {
    expect(ScreeningFilter.computeRiskScore(ev(1, 0))).toBeCloseTo(Math.exp(-1), 12);
    expect(ScreeningFilter.computeRiskScore(ev(1, undefined))).toBeCloseTo(Math.exp(-1), 12);
  });

  it('a positive Pc takes the larger of distance risk and 1000 Pc', () => {
    // far miss, Pc dominates
    expect(ScreeningFilter.computeRiskScore(ev(10, 1e-4))).toBeCloseTo(0.1, 12);
    // near miss, distance dominates
    expect(ScreeningFilter.computeRiskScore(ev(0.1, 1e-6))).toBeCloseTo(Math.exp(-0.1), 12);
    // Pc = 1 can exceed 1
    expect(ScreeningFilter.computeRiskScore(ev(0, 1))).toBe(1000);
  });

  it('the scale factor applies to distance only, not to Pc', () => {
    expect(ScreeningFilter.computeRiskScore(ev(10, 1e-4), 0.5 as Kilometers)).toBeCloseTo(0.1, 12);
  });
});

describe('ScreeningFilter.sortByRisk and getPairId', () => {
  it('sorts highest risk first and mutates the input array', () => {
    const lo = ev(5);
    const hi = ev(0.1);
    const mid = ev(1);
    const arr = [lo, hi, mid];
    const out = ScreeningFilter.sortByRisk(arr);

    expect(out).toBe(arr);
    expect(out).toEqual([hi, mid, lo]);
  });

  it('uses the distance scale factor when ranking', () => {
    const closeNoPc = ev(1);
    const farWithPc = ev(8, 1e-4); // Pc risk 0.1
    const withScale1 = ScreeningFilter.sortByRisk([farWithPc, closeNoPc]);

    expect(withScale1[0]).toBe(closeNoPc); // exp(-1) = 0.37 > 0.1
    const withScale01 = ScreeningFilter.sortByRisk([closeNoPc, farWithPc], 0.1 as Kilometers);

    expect(withScale01[0]).toBe(farWithPc); // exp(-10) = 4.5e-5 < 0.1
  });

  it('pair id is the same in both argument orders and orders lexically', () => {
    expect(ScreeningFilter.getPairId('b', 'a')).toBe('a:b');
    expect(ScreeningFilter.getPairId('a', 'b')).toBe('a:b');
    expect(ScreeningFilter.getPairId('25544', '25544')).toBe('25544:25544');
    expect(ScreeningFilter.getPairId('10', '9')).toBe('10:9'); // string compare: '10' < '9'
  });
});
