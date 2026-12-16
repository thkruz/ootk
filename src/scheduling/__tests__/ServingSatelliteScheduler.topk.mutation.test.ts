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

const LRV = ServingStrategy.LONGEST_REMAINING_VISIBILITY;

describe('ServingSatelliteScheduler LONGEST_REMAINING_VISIBILITY top-K ranking', () => {
  // Index order (1, 2, 3) is the reverse of elevation order (3 > 2 > 1); remaining time is 1 > 2 > 3.
  const src = () => synthetic({
    1: fixed(10, 20),
    2: (s) => ({ az: 20, el: 40 - 0.1 * s, rng: 1000 }),
    3: (s) => ({ az: 30, el: 60 - 0.5 * s, rng: 1000 }),
  });
  const first = (k: number) => ServingSatelliteScheduler.schedule(base(src(), 30, { strategy: LRV, lookaheadTopK: k })).segments[0].satId;

  it('ranks candidates by descending elevation, not by index', () => {
    expect(first(1)).toBe(3);
    expect(first(2)).toBe(2);
    expect(first(3)).toBe(1);
  });

  it('force-includes the serving satellite even when it is the first candidate and outside the top K', () => {
    // Serving satellite 1 (index 0, el 20, never sets) is alone until 2 and 3 rise above it and set within the horizon.
    const s = synthetic({
      1: fixed(10, 20),
      2: (t) => ({ az: 20, el: t < 10 ? -10 : 40 - 0.5 * (t - 10), rng: 1000 }),
      3: (t) => ({ az: 30, el: t < 10 ? -10 : 60 - 0.5 * (t - 10), rng: 1000 }),
    });
    const r = ServingSatelliteScheduler.schedule(base(s, 60, { strategy: LRV, lookaheadTopK: 1, hysteresis: 1 }));

    expect(r.segments.map((x) => x.satId)).toEqual([1]);
  });

  it('breaks a tie at the horizon cap by elevation (a satellite that sets exactly at the horizon ties a never-setting one)', () => {
    // A: 20 deg forever. B: 50 deg falling through 0 deg between 599 s and 600 s, so its remaining time is 600 s, equal to the cap.
    const s = synthetic({ 1: fixed(10, 20), 2: (t) => ({ az: 20, el: 50 - (50 / 599.5) * t, rng: 1000 }) });
    const r = ServingSatelliteScheduler.schedule(base(s, 5, { strategy: LRV }));

    expect(r.segments.map((x) => x.satId)).toEqual([2]);
  });

  it('never asks the position source for zero satellites during lookahead', () => {
    const inner = synthetic({ 1: (t) => ({ az: 10, el: 5 - t, rng: 1000 }) });
    const sizes: number[] = [];
    const spy: PositionSource = {
      ids: inner.ids,
      positionsEcf: inner.positionsEcf.bind(inner),
      positionsEcfSubset(d, idx, out) {
        sizes.push(idx.length);
        inner.positionsEcfSubset!(d, idx, out);
      },
    };

    ServingSatelliteScheduler.schedule(base(spy, 3, { strategy: LRV }));
    expect(sizes.length).toBeGreaterThan(0);
    expect(sizes.every((n) => n > 0)).toBe(true);
  });
});
