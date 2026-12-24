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

import { J2000 } from '../coordinate/J2000';
import type { ForceModel } from '../force/ForceModel';
import type { Thrust } from '../force/Thrust';
import { VerletBlendInterpolator } from '../interpolator/VerletBlendInterpolator';
import { Vector3D } from '../operations/Vector3D';
import type { EpochUTC } from '../time/EpochUTC';
import type { Kilometers, KilometersPerSecond, Seconds } from '../types/types';
import type { Propagator } from './Propagator';

interface Segment {
  end: J2000;
  a0: Vector3D;
  a1: Vector3D;
}

// Quintic Hermite in normalized time. Match position, velocity and acceleration
// at both ends of a single smooth arc. Differentiate the same polynomial for v.
function evaluate(start: J2000, { end, a0, a1 }: Segment, epoch: EpochUTC): J2000 {
  const h = end.epoch.difference(start.epoch);
  const u = epoch.difference(start.epoch) / h;
  const axis = (key: 'x' | 'y' | 'z') => {
    const p = start.position[key];
    const b = h * start.velocity[key];
    const c = 0.5 * h * h * a0[key];
    const dp = end.position[key] - p - b - c;
    const dv = h * end.velocity[key] - b - 2 * c;
    const da = h * h * a1[key] - 2 * c;
    const d = 10 * dp - 4 * dv + 0.5 * da;
    const e = -15 * dp + 7 * dv - da;
    const f = 6 * dp - 3 * dv + 0.5 * da;

    return [
      p + u * (b + u * (c + u * (d + u * (e + u * f)))),
      (b + u * (2 * c + u * (3 * d + u * (4 * e + u * 5 * f)))) / h,
    ];
  };
  const [x, y, z] = [axis('x'), axis('y'), axis('z')];

  return new J2000(epoch,
    new Vector3D(x[0], y[0], z[0]) as Vector3D<Kilometers>,
    new Vector3D(x[1], y[1], z[1]) as Vector3D<KilometersPerSecond>);
}

class ManeuverEphemeris extends VerletBlendInterpolator {
  constructor(states: J2000[], private readonly knots: J2000[], private readonly segments: Segment[]) {
    super(states);
  }

  override get sizeBytes(): number {
    // Seven scalars per knot, two accelerations per segment and any incoming impulse states.
    const jumps = this.segments.filter((arc, i) => arc.end !== this.knots[i + 1]).length;

    return 8 * (7 * (this.knots.length + jumps) + 6 * this.segments.length);
  }

  // At a jump the public sample is post-impulse. Only the preceding segment
  // sees the incoming velocity. An upper bound also handles simultaneous kicks.
  private indexAt(epoch: EpochUTC): number {
    let lo = 0;
    let hi = this.knots.length;

    while (lo < hi) {
      const mid = (lo + hi) >>> 1;

      if (this.knots[mid].epoch.posix <= epoch.posix) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }

    return lo - 1;
  }

  override interpolate(epoch: EpochUTC): J2000 | null {
    if (!this.inWindow(epoch)) {
      return null;
    }
    const i = this.indexAt(epoch);
    const start = this.knots[i];

    return start.epoch.posix === epoch.posix ? start : evaluate(start, this.segments[i], epoch);
  }

  override getCachedState(epoch: EpochUTC): J2000 | null {
    if (!this.inWindow(epoch)) {
      return null;
    }
    const i = this.indexAt(epoch);
    const start = this.knots[i];
    const end = this.segments[i]?.end;

    return end && epoch.difference(start.epoch) >= end.epoch.difference(epoch) ? end : start;
  }
}

// Kepler applies all maneuvers as impulses at their centers. Numerical
// propagators integrate finite burns and supply their unpowered force model.
export function sampleManeuvers(
  propagator: Propagator, start: EpochUTC, finish: EpochUTC, maneuvers: Thrust[], interval: Seconds,
  model: ForceModel | number,
): VerletBlendInterpolator {
  if (!(interval > 0 && Number.isFinite(interval)) || start.roll(interval).posix <= start.posix) {
    throw new RangeError('Maneuver sample interval must be finite, positive and resolvable at the start epoch');
  }
  const kepler = typeof model === 'number';
  const at = (m: Thrust) => (kepler ? m.center : m.start);
  const events = maneuvers.filter((m) => at(m).posix <= finish.posix && (kepler ? m.center : m.stop).posix >= start.posix)
    .sort((a, b) => at(a).posix - at(b).posix);
  // Long polynomial spans lose accuracy even on a coast. Retain the caller's
  // output grid while subdividing long intervals for interpolation only.
  const subdivisions = events.length ? Math.ceil(interval / 60) : 1;
  const step = interval / subdivisions as Seconds;
  const states: J2000[] = [];
  const knots: J2000[] = [];
  const segments: Segment[] = [];
  const acceleration = (s: J2000, burn?: Thrust) => {
    const a = typeof model === 'number' ? s.position.scale(-model / s.position.magnitude() ** 3) : model.acceleration(s);

    return burn ? a.add(burn.acceleration(s)) : a;
  };
  const append = (state: J2000, visible: boolean, incoming = state, burn?: Thrust) => {
    const previous = knots[knots.length - 1];

    if (previous && events.length) {
      segments.push({ end: incoming, a0: acceleration(previous, burn), a1: acceleration(incoming, burn) });
    }
    knots.push(state);
    if (visible) {
      states.push(state);
    }
  };
  const coast = (until: EpochUTC, includeEnd: boolean) => {
    const origin = propagator.state.epoch;
    let index = 0;

    while (propagator.state.epoch.posix < until.posix) {
      const current = propagator.state.epoch;
      // Anchor each epoch to avoid accumulation when interval / subdivisions
      // is a recurring fraction, including the last step just before a burn.

      index++;
      const offset = index * step;
      const next = offset >= until.difference(origin) ? until : origin.roll(offset as Seconds);

      if (next.posix <= current.posix) {
        throw new RangeError('Maneuver sample interval is below epoch resolution');
      }
      const state = propagator.propagate(next);

      if (includeEnd || next.posix < until.posix) {
        append(state, index % subdivisions === 0 || next.posix === until.posix);
      }
    }
  };

  if (!events.length || events[0].start.posix > start.posix) {
    append(propagator.propagate(start), true);
  }
  for (const event of events) {
    if (knots.length) {
      coast(at(event), false);
    }
    const incoming = propagator.state;
    const samples = propagator.maneuver(event, step);

    append(samples[0], true, kepler || event.isImpulsive ? incoming : samples[0]);
    for (let i = 1; i < samples.length; i++) {
      append(samples[i], i % subdivisions === 0 || i === samples.length - 1, samples[i], event);
    }
  }
  coast(finish, true);

  return events.length ? new ManeuverEphemeris(states, knots, segments) : new VerletBlendInterpolator(states);
}
