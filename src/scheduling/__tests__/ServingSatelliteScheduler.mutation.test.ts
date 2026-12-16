/**
 * @author Theodore Kruczek
 * @license AGPL-3.0-or-later
 * @copyright (c) 2025-2026 Kruczek Labs LLC
 *
 * Orbital Object ToolKit is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * Orbital Object ToolKit is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * Orbital Object ToolKit. If not, see <http://www.gnu.org/licenses/>.
 */

import { describe, expect, it } from 'vitest';
import type { Antenna } from '../../comm/Antenna';
import type { Hertz } from '../../comm/CommTypes';
import { ValidationError } from '../../errors';
import { GroundStation } from '../../objects/GroundStation';
import { HorizonProfile } from '../../objects/HorizonProfile';
import { SkyUsageGrid } from '../../objects/SkyUsageGrid';
import type { Degrees, Kilometers } from '../../types/types';
import type { PositionSource } from '../PositionSource';
import { ServingSatelliteScheduler, ServingStrategy, type ServingSchedulerOptions } from '../ServingSatelliteScheduler';

const T0 = new Date('2026-01-01T00:00:00Z');
const at = (s: number) => new Date(T0.getTime() + s * 1000);
const sec = (d: Date) => (d.getTime() - T0.getTime()) / 1000;
const terminal = new GroundStation({ id: 1, name: 'T', lat: 38.9 as Degrees, lon: -77.0 as Degrees, alt: 0.1 as Kilometers });

interface Pose {
  az: number;
  el: number;
  rng: number;
}

// Satellite at an exact azimuth/elevation/range, ENU basis from Vallado 4th ed. Sec. 4.4.
function placeEcf(az: number, el: number, rng: number): [number, number, number] {
  const g = terminal.ecef();
  const lat = (terminal.lat * Math.PI) / 180;
  const lon = (terminal.lon * Math.PI) / 180;
  const E = [-Math.sin(lon), Math.cos(lon), 0];
  const N = [-Math.sin(lat) * Math.cos(lon), -Math.sin(lat) * Math.sin(lon), Math.cos(lat)];
  const U = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
  const a = (az * Math.PI) / 180;
  const e = (el * Math.PI) / 180;
  const d = [0, 1, 2].map((i) => rng * (Math.sin(a) * Math.cos(e) * E[i] + Math.cos(a) * Math.cos(e) * N[i] + Math.sin(e) * U[i]));

  return [g.x + d[0], g.y + d[1], g.z + d[2]];
}

function synthetic(sats: Record<number, (s: number) => Pose>, withSubset = true): PositionSource {
  const ids = Object.keys(sats).map(Number);
  const write = (date: Date, i: number, out: Float64Array, o: number) => {
    const p = sats[ids[i]](sec(date));
    const [x, y, z] = placeEcf(p.az, p.el, p.rng);

    out[o] = x;
    out[o + 1] = y;
    out[o + 2] = z;
  };
  const src: PositionSource = {
    ids,
    positionsEcf(date, out) {
      ids.forEach((_, i) => write(date, i, out, 3 * i));
    },
  };

  if (withSubset) {
    src.positionsEcfSubset = (date, indices, out) => {
      for (let k = 0; k < indices.length; k++) {
        write(date, indices[k], out, 3 * k);
      }
    };
  }

  return src;
}

const fixed = (az: number, el: number, rng = 1000) => () => ({ az, el, rng });
const base = (positions: PositionSource, endSec: number, extra: Partial<ServingSchedulerOptions> = {}): ServingSchedulerOptions => ({
  terminal, positions, start: at(0), end: at(endSec), ...extra,
});

function thrown(fn: () => unknown): ValidationError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ValidationError);

    return e as ValidationError;
  }
  throw new Error('did not throw');
}

/** Antenna stub: isWithinScan decides when present (like PhasedArrayAntenna), otherwise gain is used. */
const scanStub = (within: (az: number, el: number) => boolean): Antenna => ({ isWithinScan: within, getGainToward: () => 10 }) as unknown as Antenna;
const gainStub = (gain: (az: number, el: number) => number): Antenna => ({ getGainToward: gain }) as unknown as Antenna;

describe('ServingSatelliteScheduler option validation', () => {
  const one = () => synthetic({ 1: fixed(0, 45) });
  const err = (extra: Partial<ServingSchedulerOptions>) => thrown(() => ServingSatelliteScheduler.schedule(base(one(), 60, extra)));

  it('rejects duplicate satellite ids', () => {
    const dup: PositionSource = { ids: [5, 5], positionsEcf: () => undefined };
    const e = thrown(() => ServingSatelliteScheduler.schedule({ terminal, positions: dup, start: at(0), end: at(10) }));

    expect(e.message).toBe('positions.ids must be unique');
    expect(e.field).toBe('positions.ids');
    expect(e.value).toBe(2);
  });

  it('requires end after start', () => {
    for (const end of [at(0), at(-5)]) {
      const e = thrown(() => ServingSatelliteScheduler.schedule({ terminal, positions: one(), start: at(0), end }));

      expect(e.message).toBe('end must be after start');
      expect(e.field).toBe('end');
      expect(e.value).toBe(end);
    }
    expect(ServingSatelliteScheduler.schedule({ terminal, positions: one(), start: at(0), end: new Date(T0.getTime() + 1) }).segments.length).toBe(1);
  });

  it('validates the sample step', () => {
    for (const v of [0, -1, Number.NaN]) {
      const e = err({ sampleStepSec: v });

      expect(e.message).toBe('sampleStepSec must be positive');
      expect(e.field).toBe('sampleStepSec');
      if (!Number.isNaN(v)) {
        expect(e.value).toBe(v);
      }
    }
    const small = err({ sampleStepSec: 0.0004 });

    expect(small.message).toBe('sampleStepSec must be at least 0.001 s (1 ms resolution)');
    expect(small.field).toBe('sampleStepSec');
    expect(small.value).toBe(0.0004);
    expect(() => ServingSatelliteScheduler.schedule(base(one(), 2, { sampleStepSec: 0.001 }))).not.toThrow();
    expect(() => ServingSatelliteScheduler.schedule(base(one(), 2, { sampleStepSec: 0.0005 }))).not.toThrow();
  });

  it('validates the reassignment interval', () => {
    for (const v of [0, -2]) {
      const e = err({ reassignmentIntervalSec: v });

      expect(e.message).toBe('reassignmentIntervalSec must be positive');
      expect(e.field).toBe('reassignmentIntervalSec');
      expect(e.value).toBe(v);
    }
    const small = err({ reassignmentIntervalSec: 0.0004 });

    expect(small.message).toBe('reassignmentIntervalSec must be at least 0.001 s (1 ms resolution)');
    expect(small.field).toBe('reassignmentIntervalSec');
    expect(() => ServingSatelliteScheduler.schedule(base(one(), 5, { reassignmentIntervalSec: 0.001 }))).not.toThrow();
  });

  it('requires a positive frequency for BEST_LINK_MARGIN only', () => {
    for (const f of [undefined, 0, -1]) {
      const e = err({ strategy: ServingStrategy.BEST_LINK_MARGIN, frequencyHz: f as Hertz | undefined });

      expect(e.message).toBe('BEST_LINK_MARGIN requires frequencyHz');
      expect(e.field).toBe('frequencyHz');
      expect(e.value).toBe(f);
    }
    expect(() => ServingSatelliteScheduler.schedule(base(one(), 5, { strategy: ServingStrategy.BEST_LINK_MARGIN, frequencyHz: 1e9 as Hertz }))).not.toThrow();
    expect(() => ServingSatelliteScheduler.schedule(base(one(), 5, { strategy: ServingStrategy.HIGHEST_ELEVATION }))).not.toThrow();
    expect(() => ServingSatelliteScheduler.schedule(base(one(), 5, { strategy: () => 0 }))).not.toThrow();
  });

  it('validates lookaheadTopK and hysteresis', () => {
    const k = err({ lookaheadTopK: 0.5 });

    expect(k.message).toBe('lookaheadTopK must be >= 1');
    expect(k.field).toBe('lookaheadTopK');
    expect(k.value).toBe(0.5);
    expect(() => ServingSatelliteScheduler.schedule(base(one(), 5, { lookaheadTopK: 1 }))).not.toThrow();
    const h = err({ hysteresis: -0.1 });

    expect(h.message).toBe('hysteresis must be >= 0');
    expect(h.field).toBe('hysteresis');
    expect(h.value).toBe(-0.1);
    expect(() => ServingSatelliteScheduler.schedule(base(one(), 5, { hysteresis: 0 }))).not.toThrow();
  });

  it('rejects a sky usage grid request for a schedule without a trace', () => {
    const r = ServingSatelliteScheduler.schedule(base(one(), 5));
    const e = thrown(() => ServingSatelliteScheduler.addToSkyUsageGrid(r, {} as SkyUsageGrid));

    expect(e.message).toBe('schedule has no skyTrace; set recordSkyTrace: true');
    expect(e.field).toBe('recordSkyTrace');
    expect(e.value).toBe(false);
  });
});

describe('ServingSatelliteScheduler gap reasons', () => {
  const gapOf = (sats: Record<number, (s: number) => Pose>, extra: Partial<ServingSchedulerOptions>) => {
    const r = ServingSatelliteScheduler.schedule(base(synthetic(sats), 10, extra));

    expect(r.segments).toEqual([]);

    return r.gaps.map((g) => [sec(g.start), sec(g.end), g.reason]);
  };

  it('reports nothing in view for a satellite below the horizon', () => {
    expect(gapOf({ 1: fixed(0, -5) }, {})).toEqual([[0, 10, 'NOTHING_IN_VIEW']]);
    expect(gapOf({}, {})).toEqual([[0, 10, 'NOTHING_IN_VIEW']]);
  });

  it('reports below mask when a visible satellite is under the minimum elevation', () => {
    expect(gapOf({ 1: fixed(0, 9.99) }, { minElevation: 10 })).toEqual([[0, 10, 'BELOW_MASK']]);
    const ok = ServingSatelliteScheduler.schedule(base(synthetic({ 1: fixed(0, 10.01) }), 10, { minElevation: 10 }));

    expect(ok.segments.length).toBe(1);
  });

  it('uses the horizon profile where it is higher than the minimum elevation', () => {
    const horizon = HorizonProfile.fromPoints([{ az: 0, el: 20 }, { az: 180, el: 20 }]);

    expect(gapOf({ 1: fixed(90, 15) }, { horizon })).toEqual([[0, 10, 'BELOW_MASK']]);
    const ok = ServingSatelliteScheduler.schedule(base(synthetic({ 1: fixed(90, 25) }), 10, { horizon }));

    expect(ok.segments.length).toBe(1);
  });

  it('reports a satellite below zero elevation inside a negative-elevation cone as nothing in view', () => {
    expect(gapOf({ 1: fixed(0, -2) }, { minElevation: -5, antenna: scanStub(() => false) })).toEqual([[0, 10, 'NOTHING_IN_VIEW']]);
  });

  it('serves a satellite below zero elevation when the minimum elevation allows it', () => {
    const r = ServingSatelliteScheduler.schedule(base(synthetic({ 1: fixed(0, -2) }), 10, { minElevation: -5 }));

    expect(r.segments.length).toBe(1);
  });

  it('reports outside scan when the antenna cannot point at a visible satellite', () => {
    expect(gapOf({ 1: fixed(0, 30) }, { antenna: scanStub(() => false) })).toEqual([[0, 10, 'OUTSIDE_SCAN']]);
    // Without isWithinScan the gain must exceed the floor (strictly).
    expect(gapOf({ 1: fixed(0, 30) }, { antenna: gainStub(() => 3), antennaGainFloorDbi: 3 })).toEqual([[0, 10, 'OUTSIDE_SCAN']]);
    const ok = ServingSatelliteScheduler.schedule(base(synthetic({ 1: fixed(0, 30) }), 10, { antenna: gainStub(() => 3.01), antennaGainFloorDbi: 3 }));

    expect(ok.segments.length).toBe(1);
    // The floor defaults to 0 dBi.
    expect(gapOf({ 1: fixed(0, 30) }, { antenna: gainStub(() => 0) })).toEqual([[0, 10, 'OUTSIDE_SCAN']]);
  });

  it('reports out of range beyond the maximum slant range (strictly greater)', () => {
    expect(gapOf({ 1: fixed(0, 30, 600) }, { maxRange: 500 as Kilometers })).toEqual([[0, 10, 'OUT_OF_RANGE']]);
    const ok = ServingSatelliteScheduler.schedule(base(synthetic({ 1: fixed(0, 30, 499.9) }), 10, { maxRange: 500 as Kilometers }));

    expect(ok.segments.length).toBe(1);
  });

  it('prefers a mask failure over a scan failure over a range failure when each is the only cause', () => {
    const scanOnly = (az: number, el: number) => !(el > 25 && az >= 0);

    // mask-only (el 5, minEl 10) and scan-only (el 20 outside) together.
    expect(gapOf({ 1: fixed(0, 5), 2: fixed(90, 20) }, { minElevation: 10, antenna: scanStub((_a, e) => e < 10) })).toEqual([[0, 10, 'BELOW_MASK']]);
    // scan-only and range-only together.
    expect(gapOf({ 1: fixed(0, 30, 100), 2: fixed(90, 30, 900) }, { maxRange: 500 as Kilometers, antenna: scanStub((az) => az > 45) }))
      .toEqual([[0, 10, 'OUTSIDE_SCAN']]);
    expect(scanOnly(0, 30)).toBe(false);
  });

  it('with only multi-cause failures, takes the flags of the highest-elevation failing satellite', () => {
    const sats = { 1: fixed(0, 35, 900), 2: fixed(90, 20, 900) };
    // sat 1 (el 35): scan and range fail. sat 2 (el 20): mask (minEl 25) and range fail.
    const extra: Partial<ServingSchedulerOptions> = { minElevation: 25, maxRange: 500 as Kilometers, antenna: scanStub((az) => az > 45) };

    expect(gapOf(sats, extra)).toEqual([[0, 10, 'OUTSIDE_SCAN']]);
    // Same satellites listed in the opposite order: the answer must not depend on the order.
    expect(gapOf({ 2: sats[2], 1: sats[1] } as never, extra)).toEqual([[0, 10, 'OUTSIDE_SCAN']]);
    // Make the mask-and-range satellite the higher one: sat 1 at el 20 fails mask and range, sat 2 at el 35 fails scan and range.
    const swapped = { 1: fixed(0, 20, 900), 2: fixed(90, 35, 900) };
    const extra2: Partial<ServingSchedulerOptions> = { minElevation: 25, maxRange: 500 as Kilometers, antenna: scanStub((az) => az < 45) };

    expect(gapOf(swapped, extra2)).toEqual([[0, 10, 'OUTSIDE_SCAN']]);
  });

  it('with a lone mask-and-range failure reports below mask', () => {
    expect(gapOf({ 1: fixed(0, 20, 900) }, { minElevation: 25, maxRange: 500 as Kilometers })).toEqual([[0, 10, 'BELOW_MASK']]);
  });

  it('ignores a satellite with NaN position', () => {
    const src: PositionSource = { ids: [1], positionsEcf: (_d, out) => {
      // eslint-disable-next-line max-statements-per-line
      out[0] = Number.NaN; out[1] = 0; out[2] = 0;
    } };
    const r = ServingSatelliteScheduler.schedule({ terminal, positions: src, start: at(0), end: at(5) });

    expect(r.segments).toEqual([]);
    expect(r.gaps.map((g) => g.reason)).toEqual(['NOTHING_IN_VIEW']);
    const src2: PositionSource = { ids: [1], positionsEcf: (_d, out) => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const [x, y, z] = placeEcf(0, 40, 800);

      // eslint-disable-next-line max-statements-per-line
      out[0] = x; out[1] = Number.NaN; out[2] = z;
    } };

    expect(ServingSatelliteScheduler.schedule({ terminal, positions: src2, start: at(0), end: at(5) }).segments).toEqual([]);
    const src3: PositionSource = { ids: [1], positionsEcf: (_d, out) => {
      const [x, y] = placeEcf(0, 40, 800);

      // eslint-disable-next-line max-statements-per-line
      out[0] = x; out[1] = y; out[2] = Number.NaN;
    } };

    expect(ServingSatelliteScheduler.schedule({ terminal, positions: src3, start: at(0), end: at(5) }).segments).toEqual([]);
  });
});

describe('ServingSatelliteScheduler selection, trace and statistics', () => {
  it('LONGEST_REMAINING_VISIBILITY prefers the longer pass over the higher elevation', () => {
    // A starts at 50 deg and sets (below 0) at t = 100 s; B stays at 20 deg.
    const src = synthetic({ 1: (s) => ({ az: 10, el: 50 - 0.5 * s, rng: 1000 }), 2: fixed(200, 20) });
    const r = ServingSatelliteScheduler.schedule(base(src, 200, { strategy: ServingStrategy.LONGEST_REMAINING_VISIBILITY }));

    expect(r.segments.map((s) => [s.satId, sec(s.start), sec(s.end)])).toEqual([[2, 0, 200]]);
    const high = ServingSatelliteScheduler.schedule(base(src, 200, { strategy: ServingStrategy.HIGHEST_ELEVATION }));

    expect(high.segments[0].satId).toBe(1);
  });

  it('LONGEST_REMAINING_VISIBILITY examines only the top K by elevation, plus the serving satellite', () => {
    // Elevation order 1 > 2 > 3, remaining time order 3 > 2 > 1.
    const src = synthetic({
      1: (s) => ({ az: 10, el: 60 - 0.5 * s, rng: 1000 }),
      2: (s) => ({ az: 20, el: 40 - 0.1 * s, rng: 1000 }),
      3: fixed(30, 20),
    });
    const k1 = ServingSatelliteScheduler.schedule(base(src, 30, { strategy: ServingStrategy.LONGEST_REMAINING_VISIBILITY, lookaheadTopK: 1 }));
    const k2 = ServingSatelliteScheduler.schedule(base(src, 30, { strategy: ServingStrategy.LONGEST_REMAINING_VISIBILITY, lookaheadTopK: 2 }));
    const k3 = ServingSatelliteScheduler.schedule(base(src, 30, { strategy: ServingStrategy.LONGEST_REMAINING_VISIBILITY, lookaheadTopK: 3 }));

    expect(k1.segments[0].satId).toBe(1);
    expect(k2.segments[0].satId).toBe(2);
    expect(k3.segments[0].satId).toBe(3);
  });

  it('keeps the serving satellite in the lookahead even when it is outside the top K (hysteresis mode)', () => {
    // Serving 3 (el 20, never sets) starts alone; 1 and 2 rise above it. With K = 1 the serving satellite must still be scored.
    const src = synthetic({
      3: fixed(30, 20),
      1: (s) => ({ az: 10, el: s < 10 ? -10 : 60 - 0.5 * (s - 10), rng: 1000 }),
      2: (s) => ({ az: 20, el: s < 10 ? -10 : 40 - 0.5 * (s - 10), rng: 1000 }),
    });
    const r = ServingSatelliteScheduler.schedule(base(src, 60, { strategy: ServingStrategy.LONGEST_REMAINING_VISIBILITY, lookaheadTopK: 1, hysteresis: 1 }));

    // 3 never sets, so it is never worse than the candidates by more than the margin: no handover.
    expect(r.segments.map((s) => s.satId)).toEqual([3]);
  });

  it('records a sky trace of served and blocked samples with their durations', () => {
    // Sat 1 is below the 10 degree mask for 5 s, then at 30 degrees.
    const src = synthetic({ 1: (s) => ({ az: 45, el: s < 5 ? 5 : 30, rng: 1000 }) });
    const r = ServingSatelliteScheduler.schedule(base(src, 10, { minElevation: 10, recordSkyTrace: true }));
    const trace = r.skyTrace ?? [];

    expect(trace.length).toBeGreaterThan(1);
    expect(trace.reduce((a, t) => a + t.durationSec, 0)).toBeCloseTo(10, 9);
    const blocked = trace.filter((t) => !t.served);
    const served = trace.filter((t) => t.served);

    expect(blocked.reduce((a, t) => a + t.durationSec, 0)).toBeCloseTo(5, 9);
    expect(served.reduce((a, t) => a + t.durationSec, 0)).toBeCloseTo(5, 9);
    expect(blocked[0].az).toBeCloseTo(45, 6);
    expect(blocked[0].el).toBeCloseTo(5, 6);
    expect(served[0].el).toBeCloseTo(30, 6);
    expect(sec(trace[0].time)).toBe(0);
    expect(ServingSatelliteScheduler.schedule(base(src, 10, { minElevation: 10 })).skyTrace).toBeUndefined();
  });

  it('does not record blocked samples when nothing is blocked by the mask', () => {
    const r = ServingSatelliteScheduler.schedule(base(synthetic({ 1: fixed(0, -10) }), 6, { recordSkyTrace: true }));

    expect(r.skyTrace).toEqual([]);
  });

  it('counts handovers, mean segment length, served fraction and the longest gap', () => {
    // Sat 1 visible 0-20 s, gap 20-30 s, sat 2 visible 30-40 s.
    const src = synthetic({
      1: (s) => ({ az: 10, el: s < 20 ? 40 : -20, rng: 1000 }),
      2: (s) => ({ az: 20, el: s >= 30 ? 40 : -20, rng: 1000 }),
    });
    const r = ServingSatelliteScheduler.schedule(base(src, 40));

    expect(r.segments.map((s) => [s.satId, sec(s.start), sec(s.end), s.handoverReason])).toEqual([[1, 0, 20, 'INITIAL'], [2, 30, 40, 'GAP_RECOVERY']]);
    expect(r.gaps.map((g) => [sec(g.start), sec(g.end), g.reason])).toEqual([[20, 30, 'NOTHING_IN_VIEW']]);
    expect(r.stats).toEqual({ servedFraction: 0.75, handoverCount: 0, longestGapSec: 10, meanSegmentSec: 15 });
  });

  it('counts SERVING_LOST and SCHEDULED handovers but not INITIAL or GAP_RECOVERY', () => {
    const src = synthetic({
      1: (s) => ({ az: 10, el: s < 20 ? 40 : -20, rng: 1000 }),
      2: fixed(20, 30),
    });
    const r = ServingSatelliteScheduler.schedule(base(src, 40));

    expect(r.segments.map((s) => s.handoverReason)).toEqual(['INITIAL', 'SERVING_LOST']);
    expect(r.stats.handoverCount).toBe(1);
    const sched = ServingSatelliteScheduler.schedule(base(synthetic({ 1: fixed(10, 30), 2: (s) => ({ az: 20, el: s < 20 ? 10 : 50, rng: 1000 }) }), 40, { reassignmentIntervalSec: 10 }));

    expect(sched.segments.map((s) => s.handoverReason)).toEqual(['INITIAL', 'SCHEDULED']);
    expect(sched.stats.handoverCount).toBe(1);
  });

  it('reports BETTER_CANDIDATE in continuous mode with hysteresis', () => {
    const src = synthetic({ 1: fixed(10, 30), 2: (s) => ({ az: 20, el: s < 20 ? 10 : 50, rng: 1000 }) });
    const r = ServingSatelliteScheduler.schedule(base(src, 40, { hysteresis: 5 }));

    expect(r.segments.map((s) => [s.satId, s.handoverReason])).toEqual([[1, 'INITIAL'], [2, 'BETTER_CANDIDATE']]);
    expect(r.stats.handoverCount).toBe(1);
  });

  it('calls a strategy callback with the serving id and tick flag, and switches only to a different satellite', () => {
    const calls: [number | null, boolean][] = [];
    const src = synthetic({ 1: fixed(10, 30), 2: fixed(20, 40) });
    let pick = 1;
    const r = ServingSatelliteScheduler.schedule(base(src, 6, {
      strategy: (_c, ctx) => {
        calls.push([ctx.servingId, ctx.isTick]);

        return pick;
      },
    }));

    expect(r.segments.map((s) => s.satId)).toEqual([1]);
    expect(calls[0]).toEqual([null, true]);
    expect(calls.slice(1).every(([id, tick]) => id === 1 && tick === false)).toBe(true);
    expect(calls.length).toBeGreaterThan(3);
    pick = 2;
    const r2 = ServingSatelliteScheduler.schedule(base(src, 6, { strategy: () => pick }));

    expect(r2.segments.map((s) => [s.satId, s.handoverReason])).toEqual([[2, 'INITIAL']]);
  });

  it('switches a callback strategy mid-run in continuous mode', () => {
    const src = synthetic({ 1: fixed(10, 30), 2: fixed(20, 40) });
    const r = ServingSatelliteScheduler.schedule(base(src, 10, { strategy: (_c, ctx) => (ctx.time.getTime() - T0.getTime() >= 5000 ? 2 : 1) }));

    expect(r.segments.map((s) => [s.satId, sec(s.start), sec(s.end), s.handoverReason])).toEqual([[1, 0, 5, 'INITIAL'], [2, 5, 10, 'BETTER_CANDIDATE']]);
  });

  it('ticks only at multiples of the interval offset by the phase', () => {
    const calls: number[] = [];
    const src = synthetic({ 1: fixed(10, 30) });

    ServingSatelliteScheduler.schedule(base(src, 20, {
      reassignmentIntervalSec: 5,
      reassignmentPhaseSec: 2,
      sampleStepSec: 1,
      strategy: (_c, ctx) => {
        if (ctx.isTick) {
          calls.push(sec(ctx.time));
        }

        return 1;
      },
    }));
    expect(calls).toEqual([0, 2, 7, 12, 17]);
  });
});
