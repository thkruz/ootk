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

import { measuredIndex, type MeasuredRadioProfile } from './MeasuredRadioProfile';
import { detectRadioDucts } from './RadioDuct';
import { radialLeg } from './radioRaySolver';

const R = 6370;
const ZENITH = Math.PI / 2;
// Range convergence and root identity are different tests. A loose residual
// bound on an already bracketed root cannot decide which side of a fold we are on.
const ARC_TOLERANCE = 2e-11;
const CONTACT_TOLERANCE = 2e-13;

interface Candidate {
  apparentElevation: number;
  tangentHeightKm: number | null;
}

interface Point {
  x: number;
  arc: number;
}

// Refine a range extremum before bracketing roots on either side. Two roots
// can be arbitrarily close to each other near a fold of the range function.
function extremum(fn: (x: number) => Point, lo: number, hi: number, maximum: boolean): Point {
  const ratio = (Math.sqrt(5) - 1) / 2;
  let a = fn(hi - ratio * (hi - lo));
  let b = fn(lo + ratio * (hi - lo));

  for (let i = 0; i < 44; i++) {
    if ((a.arc > b.arc) === maximum) {
      hi = b.x;
      b = a;
      a = fn(hi - ratio * (hi - lo));
    } else {
      lo = a.x;
      a = b;
      b = fn(lo + ratio * (hi - lo));
    }
  }

  return (a.arc > b.arc) === maximum ? a : b;
}

/**
 * Search direct and single lower-turn paths to a higher target. A path
 * requires k <= n(r)r along both legs. Even when nr is strictly increasing,
 * the angle swept by a turning ray need not be monotone in tangent height.
 * Completeness applies to this finite search, excluding reflections, paths
 * beyond the target height, and circuits around the Earth.
 */
export function solveRadioBranches(h: number, target: number, elevation: number, profile: MeasuredRadioProfile) {
  const paths: Candidate[] = [];
  const ducts = detectRadioDucts(profile, target);
  const station = radialLeg(h, profile);
  const rise = target - h;
  const radius = R + target;
  const vertical = (R + h) * Math.sin(elevation);
  const diagonal = Math.sqrt(vertical ** 2 + rise * (2 * R + h + target));
  const slant = vertical > 0 ? rise * (2 * R + h + target) / (diagonal + vertical) : diagonal - vertical;
  const goal = elevation === ZENITH ? 0
    : Math.atan2(slant * Math.cos(elevation), R + h + slant * Math.sin(elevation));
  let maximumArc = 0;
  let complete = true;

  function sample(x: number, arc: number): Point {
    if (Number.isFinite(arc)) {
      maximumArc = Math.max(maximumArc, arc);
    } else {
      complete = false;
    }

    return { x, arc };
  }

  function add(angle: number, tangent: number | null): void {
    if (Number.isFinite(angle) && !paths.some((p) => Math.abs(p.apparentElevation - angle) < 1e-11)) {
      paths.push({ apparentElevation: angle, tangentHeightKm: tangent });
    }
  }

  function bracket(fn: (x: number) => Point, a: Point, b: Point, accept: (x: number) => void): void {
    const atStart = Math.abs(a.arc - goal) <= CONTACT_TOLERANCE;
    const atEnd = Math.abs(b.arc - goal) <= CONTACT_TOLERANCE;

    if (atStart) {
      accept(a.x);
    }
    if (atEnd) {
      accept(b.x);
    }
    if (atStart || atEnd || !((a.arc - goal) * (b.arc - goal) < 0)) {
      return;
    }
    let lo = a;
    let hi = b;

    for (let i = 0; i < 55; i++) {
      // Alternate interpolation and bisection to retain a shrinking bracket.
      const fraction = i % 2 === 0 ? (goal - lo.arc) / (hi.arc - lo.arc) : 0.5;
      const mid = fn(lo.x + fraction * (hi.x - lo.x));

      if (Math.abs(mid.arc - goal) < 1e-14) {
        accept(mid.x);

        return;
      }
      if ((mid.arc < goal) === (lo.arc < goal)) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    const best = Math.abs(lo.arc - goal) < Math.abs(hi.arc - goal) ? lo : hi;

    if (Math.abs(best.arc - goal) <= ARC_TOLERANCE) {
      accept(best.x);
    } else {
      complete = false;
    }
  }

  // Minimum nr above the station bounds all escaping launch invariants.
  let ceiling = 0;

  for (const duct of ducts) {
    if (duct.topHeightKm > h) {
      ceiling = Math.min(ceiling, station.increment(duct.topHeightKm - h));
    }
  }
  const critical = 2 * Math.asin(Math.sqrt(-ceiling / (2 * station.invariant)));
  const upward = (a: number) => sample(a, a === ZENITH ? 0 : station.arc(rise, a));

  bracket(upward, upward(critical), upward(ZENITH), (angle) => add(angle, null));

  function turning(t: number): Point {
    const leg = radialLeg(t, profile);

    return sample(t, leg.arc(h - t) + leg.arc(target - t));
  }

  function acceptTurn(t: number): void {
    if (t < h) {
      const change = radialLeg(t, profile).increment(h - t);

      add(-2 * Math.asin(Math.sqrt(Math.max(0, change) / (2 * station.invariant))), t);
    }
  }

  // As a lower turn approaches a knot from below, the leading range
  // change is proportional to (1/q'below - 1/q'above) sqrt(q(knot) - q(turn)),
  // where q = nr. A secant with the opposite sign has already passed a fold.
  function refineKnot(points: Point[], end: number): void {
    const { heightsKm: z, indices: index } = profile;
    const i = z.indexOf(end);

    if (i < 1 || end >= h) {
      return;
    }
    const left = end - z[i - 1];
    const right = i + 1 < z.length ? z[i + 1] - end : Infinity;
    const below = (index[i] - index[i - 1]) / left;
    const above = right === Infinity ? -0.1361 * (index[i] - 1) : (index[i + 1] - index[i]) / right;
    const radiusAtKnot = R + end;
    const knot = points[points.length - 1];

    // Ignore changes smaller than index rounding on collinear subdivisions.
    if (Math.abs(above - below) <= 4 * Number.EPSILON * (1 / left + 1 / right) ||
        index[i] + radiusAtKnot * Math.min(below, above) <= 0) {
      return;
    }
    const direction = Math.sign(above - below);
    let near = points[points.length - 2];

    for (let j = 0; j < 12; j++) {
      if ((near.arc - knot.arc) * direction > 0) {
        return;
      }
      const x = end - (end - near.x) / 4;

      if (x === end) {
        break;
      }
      near = turning(x);
      points.splice(points.length - 1, 0, near);
    }
    // Keep the candidate search, but avoid claiming a resolved count.
    complete = false;
  }

  function inspect(start: number, end: number): void {
    const points: Point[] = [];
    const count = 12;

    // Cluster samples at the layer edges, where the derivative can diverge.
    for (let i = 0; i <= count; i++) {
      const x = i === count ? end : start + (end - start) * Math.sin(i * ZENITH / count) ** 2;

      points.push(turning(x));
    }
    // A fold in the first or last cell can leave all sampled secants
    // pointing the same way. Compare the one-sided slopes at both ends.
    const edgeStep = (points[1].x - start) / 1024;

    points.splice(1, 0, turning(start + edgeStep));
    points.splice(points.length - 1, 0, turning(end - edgeStep));
    refineKnot(points, end);
    // Only bracket between extrema. Treating intermediate samples as
    // potential contacts can create spurious paths near a shallow fold.
    const refined = [points[0], points[points.length - 1]];

    for (let i = 1; i < points.length - 1; i++) {
      const a = points[i - 1];
      const b = points[i];
      const c = points[i + 1];

      if (!Number.isFinite(a.arc) || !Number.isFinite(c.arc)) {
        // Keep the last usable bracket next to a singularity.
        refined.push(b);
      } else if ((b.arc - a.arc) * (c.arc - b.arc) < 0) {
        const point = extremum(turning, a.x, c.x, b.arc > a.arc);

        // A contact within numerical resolution may represent a pair of
        // coalescing paths. Keep the estimate but do not certify the count.
        if (Math.abs(point.arc - goal) <= CONTACT_TOLERANCE) {
          complete = false;
        }
        refined.push(point);
      }
    }
    refined.sort((a, b) => a.x - b.x);
    for (let i = 1; i < refined.length; i++) {
      bracket(turning, refined[i - 1], refined[i], acceptTurn);
    }
  }

  // Sweep downwards. Only an increasing piece of nr can be a lower
  // tangent. Trim it to the lowest invariant encountered farther up.
  const knots = new Set([0, h, ...profile.heightsKm.filter((z) => z < h)]);

  for (const duct of ducts) {
    knots.add(Math.min(h, duct.baseHeightKm));
    knots.add(Math.min(h, duct.topHeightKm));
  }
  const boundaries = [...knots].sort((a, b) => b - a);
  const n = measuredIndex(h, profile);
  const offset = (z: number) => (z - h) * n + (R + z) * (measuredIndex(z, profile) - n);

  for (let i = 1; i < boundaries.length; i++) {
    const start = boundaries[i];
    let end = boundaries[i - 1];
    const low = offset(start);

    if (low >= ceiling) {
      continue;
    }
    if (offset(end) > ceiling) {
      let lo = start;

      for (let j = 0; j < 55; j++) {
        const mid = (lo + end) / 2;

        if (offset(mid) < ceiling - 3e-12) {
          lo = mid;
        } else {
          end = mid;
        }
      }
      end = lo;
    }
    inspect(start, end);
    ceiling = low;
  }

  paths.sort((a, b) => b.apparentElevation - a.apparentElevation);
  const phi = Math.min(Math.PI, maximumArc);
  const minimumElevation = complete ? Math.atan2(rise - 2 * radius * Math.sin(phi / 2) ** 2, radius * Math.sin(phi)) : null;

  return { paths, complete, minimumElevation };
}
