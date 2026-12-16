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
import { GroundStation } from '../../objects/GroundStation';
import type { Degrees, Kilometers } from '../../types/types';
import type { PositionSource } from '../PositionSource';
import { ServingSatelliteScheduler, type ServingSchedulerOptions } from '../ServingSatelliteScheduler';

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
const rise = (t: number, lo: number, hi: number) => (s: number) => ({ az: 20, el: s < t ? lo : hi, rng: 1000 });
const summary = (r: ReturnType<typeof ServingSatelliteScheduler.schedule>) => r.segments.map((s) => [s.satId, sec(s.start), sec(s.end), s.handoverReason]);

describe('ServingSatelliteScheduler tick arithmetic off the sample grid', () => {
  it('places ticks at phase + n * interval even when they are not multiples of the sample step', () => {
    const src = synthetic({ 1: fixed(10, 30), 2: rise(12, 10, 50) });
    const r = ServingSatelliteScheduler.schedule(base(src, 30, { reassignmentIntervalSec: 5, reassignmentPhaseSec: 3, sampleStepSec: 2 }));

    expect(summary(r)).toEqual([[1, 0, 13, 'INITIAL'], [2, 13, 30, 'SCHEDULED']]);
  });

  it('places ticks at multiples of the interval with zero phase and a coarser step', () => {
    const src = synthetic({ 1: fixed(10, 30), 2: rise(12, 10, 50) });
    const r = ServingSatelliteScheduler.schedule(base(src, 30, { reassignmentIntervalSec: 5, sampleStepSec: 2 }));

    expect(summary(r)).toEqual([[1, 0, 15, 'INITIAL'], [2, 15, 30, 'SCHEDULED']]);
  });
});

describe('ServingSatelliteScheduler mid-interval re-examination', () => {
  it('fixed-interval mode ignores a better satellite until the next tick', () => {
    const src = synthetic({ 1: fixed(10, 30), 2: rise(3, 10, 50) });
    const r = ServingSatelliteScheduler.schedule(base(src, 20, { reassignmentIntervalSec: 10 }));

    expect(summary(r)).toEqual([[1, 0, 10, 'INITIAL'], [2, 10, 20, 'SCHEDULED']]);
  });

  it('fixed-interval mode with hysteresis or a callback still waits for the tick', () => {
    const src = synthetic({ 1: fixed(10, 30), 2: rise(3, 10, 50) });
    const withH = ServingSatelliteScheduler.schedule(base(src, 20, { reassignmentIntervalSec: 10, hysteresis: 1 }));

    expect(summary(withH)).toEqual([[1, 0, 10, 'INITIAL'], [2, 10, 20, 'SCHEDULED']]);
    const withCb = ServingSatelliteScheduler.schedule(base(src, 20, { reassignmentIntervalSec: 10, strategy: (c) => c.reduce((a, b) => (b.el > a.el ? b : a)).id }));

    expect(summary(withCb)).toEqual([[1, 0, 10, 'INITIAL'], [2, 10, 20, 'SCHEDULED']]);
  });

  it('continuous mode without hysteresis or callback keeps a usable serving satellite', () => {
    const src = synthetic({ 1: fixed(10, 30), 2: rise(3, 10, 50) });
    const r = ServingSatelliteScheduler.schedule(base(src, 20));

    expect(summary(r)).toEqual([[1, 0, 20, 'INITIAL']]);
    expect(r.stats.handoverCount).toBe(0);
  });

  it('fixed-interval mode does not restart the serving satellite at a tick when it is still best', () => {
    const src = synthetic({ 1: fixed(10, 40), 2: fixed(20, 30) });
    const r = ServingSatelliteScheduler.schedule(base(src, 20, { reassignmentIntervalSec: 5 }));

    expect(summary(r)).toEqual([[1, 0, 20, 'INITIAL']]);
    expect(r.stats.handoverCount).toBe(0);
  });

  it('hysteresis 0 does not switch on an exact score tie', () => {
    const src = synthetic({ 1: fixed(10, 30), 2: (s) => ({ az: 20, el: s < 5 ? 40 : 30, rng: 1000 }) });
    const r = ServingSatelliteScheduler.schedule(base(src, 12, { hysteresis: 0 }));

    expect(summary(r)).toEqual([[2, 0, 12, 'INITIAL']]);
  });

  it('hysteresis switches once the margin is exceeded and only then', () => {
    // eslint-disable-next-line no-nested-ternary
    const src = synthetic({ 1: fixed(10, 30), 2: (s) => ({ az: 20, el: s < 5 ? 40 : s < 8 ? 34 : 36.5, rng: 1000 }) });
    const r = ServingSatelliteScheduler.schedule(base(src, 12, { hysteresis: 5 }));

    expect(summary(r)).toEqual([[2, 0, 12, 'INITIAL']]);
    const r2 = ServingSatelliteScheduler.schedule(base(synthetic({ 1: (s) => ({ az: 10, el: s < 5 ? 20 : 30, rng: 1000 }), 2: fixed(20, 24) }), 12, { hysteresis: 5 }));

    expect(summary(r2)).toEqual([[2, 0, 5, 'INITIAL'], [1, 5, 12, 'BETTER_CANDIDATE']]);
    const r3 = ServingSatelliteScheduler.schedule(base(synthetic({ 1: (s) => ({ az: 10, el: s < 5 ? 20 : 28.5, rng: 1000 }), 2: fixed(20, 24) }), 12, { hysteresis: 5 }));

    expect(summary(r3)).toEqual([[2, 0, 12, 'INITIAL']]);
  });

  it('a callback may select a lower-positioned candidate, and declining keeps the serving satellite', () => {
    const src = synthetic({ 1: fixed(10, 30), 2: fixed(20, 40) });
    const r = ServingSatelliteScheduler.schedule(base(src, 10, { strategy: (_c, ctx) => (sec(ctx.time) >= 5 ? 1 : 2) }));

    expect(summary(r)).toEqual([[2, 0, 5, 'INITIAL'], [1, 5, 10, 'BETTER_CANDIDATE']]);
    const declined = ServingSatelliteScheduler.schedule(base(src, 10, { strategy: (_c, ctx) => (sec(ctx.time) >= 5 ? null : 2) }));

    expect(summary(declined)).toEqual([[2, 0, 10, 'INITIAL']]);
  });

  it('records the serving sample as served when a fixed-interval tick keeps the serving satellite', () => {
    const src = synthetic({ 1: fixed(10, 30) });
    const r = ServingSatelliteScheduler.schedule(base(src, 10, { reassignmentIntervalSec: 5, recordSkyTrace: true }));
    const trace = r.skyTrace ?? [];

    expect(trace.length).toBeGreaterThan(0);
    expect(trace.every((p) => p.served)).toBe(true);
    expect(trace.reduce((a, p) => a + p.durationSec, 0)).toBeCloseTo(10, 9);
    const r2 = ServingSatelliteScheduler.schedule(base(synthetic({ 1: fixed(10, 30), 2: fixed(20, 20) }), 10, { hysteresis: 3, recordSkyTrace: true }));

    expect((r2.skyTrace ?? []).every((p) => p.served)).toBe(true);
  });
});
