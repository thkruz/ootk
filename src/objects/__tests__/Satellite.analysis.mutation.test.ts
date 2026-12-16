import '../../coordinate/Geodetic';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Sun } from '../../body/SunBody';
import { SunStatus } from '../../enums/SunStatus';
import { Sgp4 } from '../../sgp4/sgp4';
import type { TleLine1, TleLine2 } from '../../types/types';
import { Satellite } from '../Satellite';

const tle1 = '1 25544U 98067A   22203.46960946  .00003068  00000+0  61583-4 0  9996' as TleLine1;
const tle2 = '2 25544  51.6415 161.8339 0005168  35.9781  54.7009 15.50067047350657' as TleLine2;
const polar1 = '1 61701U 27015A   27076.25694444  .00001000  00000-0  10000-3 0  9995' as TleLine1;
const polar2 = '2 61701  97.2000 280.0000 0010000  90.0000 275.7500 15.60000000123458' as TleLine2;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Satellite.findClosestApproach', () => {
  const a = new Satellite({ tle1, tle2 });
  // a neighbour in nearly the same orbit but phased by a few degrees of mean anomaly
  const b = new Satellite({ tle1, tle2: tle2.replace(' 54.7009 ', ' 56.7009 ') as TleLine2 });
  const start = new Date('2022-07-22T12:00:00Z');

  it('returns the sample with the smallest separation (independent brute force over TEME states)', () => {
    const duration = 600;
    const step = 20;
    let best = Infinity;
    let bestT = -1;

    for (let t = 0; t < duration; t += step) {
      const when = new Date(start.getTime() + t * 1000);
      const p = a.eci(when)!.position;
      const q = b.eci(when)!.position;
      const dist = Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);

      if (dist < best) {
        best = dist;
        bestT = t;
      }
    }
    const r = a.findClosestApproach(b, start, duration, step);

    expect(r.offset).toBe(bestT * 1000);
    expect(r.distance).toBeCloseTo(best, 3);
    expect(r.ric.range).toBeCloseTo(best, 3);
    expect(r.date.getTime()).toBe(start.getTime() + bestT * 1000);
  });

  it('the window excludes its end and a step of 1 s is the default', () => {
    const r = a.findClosestApproach(b, start, 3);

    expect(r.offset).toBeLessThanOrEqual(2000);
    expect(r.offset % 1000).toBe(0);
    const only = a.findClosestApproach(b, start, 1, 5);

    expect(only.offset).toBe(0);
  });

  it('throws when no sample has a positive separation or the window is empty', () => {
    expect(() => a.findClosestApproach(a, start, 5, 1)).toThrow('No closest approach found in the search window');
    expect(() => a.findClosestApproach(b, start, 0, 1)).toThrow('No closest approach found in the search window');
  });

  it('skips samples where propagation fails', () => {
    const real = Sgp4.propagate.bind(Sgp4);
    let calls = 0;

    vi.spyOn(Sgp4, 'propagate').mockImplementation((...args: Parameters<typeof Sgp4.propagate>) => {
      calls++;

      // toRIC propagates twice per sample (this, reference); fail the first sample entirely
      return calls <= 2 ? ({ position: false, velocity: false } as never) : real(...args);
    });
    const r = a.findClosestApproach(b, start, 3, 1);

    expect(r.offset).toBeGreaterThanOrEqual(1000);
  });
});

describe('Satellite.getSunStatus', () => {
  const s = new Satellite({ tle1: polar1, tle2: polar2 });

  it('is UNKNOWN when the position cannot be computed', () => {
    vi.spyOn(Sgp4, 'propagate').mockReturnValue({ position: false, velocity: false } as never);
    expect(s.getSunStatus(new Date('2027-03-17T06:00:00Z'))).toBe(SunStatus.UNKNOWN);
  });

  it('maps the lighting ratio to UMBRAL, PENUMBRAL and SUN', () => {
    const when = new Date('2027-03-17T06:00:00Z');
    const spy = vi.spyOn(Sun, 'lightingRatio');

    spy.mockReturnValue(0);
    expect(s.getSunStatus(when)).toBe(SunStatus.UMBRAL);
    spy.mockReturnValue(0.5);
    expect(s.getSunStatus(when)).toBe(SunStatus.PENUMBRAL);
    spy.mockReturnValue(0.999);
    expect(s.getSunStatus(when)).toBe(SunStatus.PENUMBRAL);
    spy.mockReturnValue(1);
    expect(s.getSunStatus(when)).toBe(SunStatus.SUN);
  });
});

describe('Satellite.createPropagator', () => {
  it('rejects an unknown propagator type with its name', () => {
    const s = new Satellite({ tle1, tle2 });

    expect(() => s.createPropagator(new Date('2022-07-22T12:00:00Z'), { type: 'bogus' as never })).toThrow('Unknown propagator type: bogus');
  });
});
