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
import { radioRefractiveIndex, type RadioProfile } from './RadioProfile';

// Spherical radio propagation model (ITU-R P.834). Distances in km, angles in radians.
const R = 6370;
const ZENITH = Math.PI / 2;
const LAYERS: Record<Extract<RadioProfile, string>, number[]> = {
  exponential: [4, 8, 32, 96, 256],
  global: [4, ...[11, 20, 32, 47, 51, 71].map((z) => 6356.766 * z / (6356.766 - z)), 86, 91, 100],
  'low-latitude': [4, 10, 15, 17, 47, 52, 72, 80, 100],
  'high-latitude-winter': [4, 8.5, 10, 30, 50, 54, 72, 100],
};

// Positive abscissae and weights for 16-point Gauss-Legendre quadrature.
const NODES = [
  0.09501250983763744, 0.2816035507792589, 0.4580167776572274, 0.6178762444026438,
  0.755404408355003, 0.8656312023878318, 0.9445750230732326, 0.9894009349916499,
];
const WEIGHTS = [
  0.1894506104550685, 0.1826034150449236, 0.16915651939500254, 0.14959598881657673,
  0.12462897125553387, 0.09515851168249279, 0.06225352393864789, 0.027152459411754095,
];

interface RadioRay {
  kind: 'upward' | 'turning' | 'blocked';
  minimumElevation: number;
  apparentElevation: number | null;
  tangentHeightKm: number | null;
}

// In a sounding either end of a layer can be a grazing point. Integrate
// outwards from the smaller n*r, using a local square-root substitution.
export function measuredLeg(base: number, profile: MeasuredRadioProfile) {
  const { heightsKm: z, indices } = profile;
  const r = R + base;
  const n = measuredIndex(base, profile);
  const last = z.length - 1;
  const tail = z[last];
  const next = z.findIndex((h) => h > base);
  const slopeAt = (i: number) => (indices[i] - indices[i - 1]) / (z[i] - z[i - 1]);

  function increment(y: number): number {
    if (next < 0) {
      return y * n + (r + y) * (n - 1) * Math.expm1(-0.1361 * y);
    }
    const delta = y <= z[next] - base ? y * slopeAt(next) : measuredIndex(base + y, profile) - n;

    return y * n + (r + y) * delta;
  }

  function integral(distance: number, angle: number, optical: boolean, weights?: number[]): number {
    const k = r * n * Math.cos(angle);
    const gap = 2 * r * n * Math.sin(angle / 2) ** 2;
    const top = base + distance;
    let start = base;
    let sum = 0;

    function piece(a: number, b: number, slope: number | null, upper = last): number {
      const left = gap + increment(a - base);
      const right = gap + increment(b - base);
      const dir = left <= right ? 1 : -1;
      const low = dir === 1 ? a : b;
      const radius = R + low;
      const index = measuredIndex(low, profile);
      const derivative = index + radius * (slope ?? (-0.1361 * (index - 1)));
      const minimum = Math.min(left, right);

      if (minimum < -4e-12) {
        return NaN;
      }
      const d0 = Math.max(0, minimum);
      const shift = d0 / Math.max(Math.abs(derivative), 1e-12);
      const lower = Math.sqrt(shift);
      const width = (b - a) / (Math.sqrt(b - a + shift) + lower);
      let result = 0;

      for (let i = 0; i < NODES.length; i++) {
        for (let sign = -1; sign <= 1; sign += 2) {
          const offset = width * (1 + sign * NODES[i]) / 2;
          const y = dir * offset * (2 * lower + offset);
          const dn = slope === null ? (index - 1) * Math.expm1(-0.1361 * y) : slope * y;
          const d = d0 + index * y + (radius + y) * dn;
          const numerator = optical ? (index + dn) * (k + d) : k / (radius + y);

          const factor = WEIGHTS[i] * width * (lower + offset);
          const denominator = Math.sqrt(d * (2 * k + d));

          result += factor * numerator / denominator;
          if (weights) {
            const ds = factor * (k + d) / denominator;
            const height = low + y;

            if (slope === null) {
              weights[last] += ds * Math.exp(-0.1361 * (height - tail));
            } else {
              const fraction = (height - z[upper - 1]) / (z[upper] - z[upper - 1]);

              weights[upper - 1] += ds * (1 - fraction);
              weights[upper] += ds * fraction;
            }
          }
        }
      }

      return result;
    }

    for (let i = next; i > 0 && i <= last && start < top; i++) {
      const end = Math.min(top, z[i]);
      const slope = slopeAt(i);
      const peak = slope < 0 ? z[i] - (indices[i] + (R + z[i]) * slope) / (2 * slope) : Infinity;

      if (peak > start && peak < end) {
        sum += piece(start, peak, slope, i);
        start = peak;
      }
      sum += piece(start, end, slope, i);
      start = end;
    }
    if (start < top) {
      const tailSlope = (h: number) => 1 + (indices[last] - 1) * Math.exp(-0.1361 * (h - tail)) * (1 - 0.1361 * (R + h));

      if (tailSlope(start) < 0 && tailSlope(top) > 0) {
        let lo = start;
        let hi = Math.min(top, tail + 256);

        for (let i = 0; i < 55; i++) {
          const mid = (lo + hi) / 2;

          if (tailSlope(mid) < 0) {
            lo = mid;
          } else {
            hi = mid;
          }
        }
        sum += piece(start, hi, null);
        start = hi;
      }
      for (const offset of [4, 8, 32, 96, 256]) {
        const end = Math.min(top, tail + offset);

        if (end > start) {
          sum += piece(start, end, null);
          start = end;
        }
      }
    }
    if (start < top) {
      sum += optical ? Math.sqrt((R + top) ** 2 - k ** 2) - Math.sqrt((R + start) ** 2 - k ** 2)
        : Math.asin(k / (R + start)) - Math.asin(k / (R + top));
    }

    return sum;
  }

  return {
    accumulateWeights: (distance: number, angle: number, weights: number[]) => integral(distance, angle, true, weights),
    arc: (distance: number, angle = 0) => integral(distance, angle, false),
    opticalLength: (distance: number, angle = 0) => integral(distance, angle, true),
    increment, invariant: r * n,
  };
}

/** A radial leg begins at the station or the lowest point of a turning ray. */
export function radialLeg(base: number, profile: RadioProfile) {
  if (typeof profile !== 'string') {
    return measuredLeg(base, profile);
  }
  const r = R + base;
  const n = radioRefractiveIndex(base, profile);
  // At a tangent the denominator vanishes. Interpolate n's change over the first
  // metre to avoid subtracting almost equal indices at sub-millimetre offsets.
  const layers = LAYERS[profile];
  const step = 0.001;
  const dn = radioRefractiveIndex(base + step, profile) - n;
  const curvature = (radioRefractiveIndex(base + 2 * step, profile) - n - 2 * dn) / (2 * step ** 2);
  const slope = dn / step - step * curvature;

  function increment(y: number): number {
    if (profile === 'exponential') {
      return y * n + (r + y) * (n - 1) * Math.expm1(-0.1361 * y);
    }
    const delta = y < step ? y * (slope + y * curvature) : radioRefractiveIndex(base + y, profile) - n;

    return y * n + (r + y) * delta;
  }

  // Bouguer's invariant k = nr cos(a). Integrate k dr / (r sqrt((nr)^2 - k^2))
  // with u = sqrt(y + shift) to cancel the singularity even near horizontal.
  function arc(distance: number, angle = 0, optical = false): number {
    if (distance === 0) {
      return 0;
    }
    const k = r * n * Math.cos(angle);
    const gap = 2 * r * n * Math.sin(angle / 2) ** 2;
    const shift = gap / (n + r * slope);
    let sum = 0;
    let start = 0;

    for (const layer of layers) {
      if (layer <= base) {
        continue;
      }
      const end = Math.min(distance, layer - base);
      const lower = Math.sqrt(start + shift);
      const width = (end - start) / (Math.sqrt(end + shift) + lower);

      for (let i = 0; i < NODES.length; i++) {
        for (let sign = -1; sign <= 1; sign += 2) {
          const offset = width * (1 + sign * NODES[i]) / 2;
          const y = start + offset * (2 * lower + offset);
          const d = gap + increment(y);

          const numerator = optical ? (k + d) ** 2 : k;

          sum += WEIGHTS[i] * width * (lower + offset) * numerator / ((r + y) * Math.sqrt(d * (2 * k + d)));
        }
      }
      if (end === distance) {
        return sum;
      }
      start = end;
    }
    // The remaining path is straight in vacuum.

    if (optical) {
      return sum + Math.sqrt((r + distance) ** 2 - k ** 2) - Math.sqrt((r + start) ** 2 - k ** 2);
    }

    return sum + (Math.asin(k / (r + start)) - Math.asin(k / (r + distance)));
  }

  return { arc, increment, invariant: r * n, opticalLength: (d: number, a = 0) => arc(d, a, true) };
}

/** Invert an increasing elevation function with a bracketed secant iteration. */
function invert(fn: (x: number) => number, lo: number, hi: number, left: number, right: number): number {
  for (let i = 0; i < 96; i++) {
    const x = i % 2 === 0 ? lo - (hi - lo) * left / (right - left) : (lo + hi) / 2;
    const residual = fn(x);

    if (Math.abs(residual) < 1e-13) {
      return x;
    }
    if (residual < 0) {
      lo = x;
      left = residual;
    } else {
      hi = x;
      right = residual;
    }
  }

  return (lo + hi) / 2;
}

/** Solve for a ray to a higher target above a 0-8 km station. */
export function solveRadioRay(h: number, target: number, elevation: number, profile: RadioProfile): RadioRay {
  const rise = target - h;
  const station = radialLeg(h, profile);

  function geometric(phi: number): number {
    return Math.atan2(rise - 2 * (R + target) * Math.sin(phi / 2) ** 2, (R + target) * Math.sin(phi));
  }

  function upward(angle: number): number {
    return geometric(station.arc(rise, angle));
  }

  // Parameterize by negative square root of the drop for a smooth horizontal limit.
  function turning(x: number): number {
    const drop = x === -Math.sqrt(h) ? h : Math.min(h, x * x);
    const leg = radialLeg(h - drop, profile);

    return geometric(leg.arc(drop) + leg.arc(rise + drop));
  }

  const horizontal = upward(0);
  const minimumElevation = h === 0 ? horizontal : turning(-Math.sqrt(h));

  if (elevation < minimumElevation - 1e-12) {
    return { kind: 'blocked', minimumElevation, apparentElevation: null, tangentHeightKm: null };
  }
  if (elevation >= horizontal - 1e-12) {
    let apparentElevation = 0;

    if (elevation === ZENITH) {
      apparentElevation = ZENITH;
    } else if (elevation > horizontal + 1e-12) {
      apparentElevation = invert((a) => upward(a) - elevation, 0, ZENITH, horizontal - elevation, ZENITH - elevation);
    }

    return { kind: 'upward', minimumElevation, apparentElevation, tangentHeightKm: null };
  }

  const x = elevation <= minimumElevation + 1e-12 ? -Math.sqrt(h)
    : invert((a) => turning(a) - elevation, -Math.sqrt(h), 0, minimumElevation - elevation, horizontal - elevation);
  const drop = x === -Math.sqrt(h) ? h : Math.min(h, x * x);
  const tangentHeightKm = h - drop;
  const change = radialLeg(tangentHeightKm, profile).increment(drop);
  const apparentElevation = -2 * Math.asin(Math.sqrt(change / (2 * station.invariant)));

  return { kind: 'turning', minimumElevation, apparentElevation, tangentHeightKm };
}

/** Invert the same radial integrals used for pointing, on either side of a tangent. */
export function radioRayPath(h: number, target: number, profile: RadioProfile,
  apparentElevation: number, tangentHeightKm: number | null) {
  const base = tangentHeightKm ?? h;
  const leg = radialLeg(base, profile);
  const angle = tangentHeightKm === null ? apparentElevation : 0;
  const inward = leg.arc(h - base);
  const outward = angle === ZENITH ? 0 : leg.arc(target - base, angle);
  const distanceKm = R * (inward + outward);

  function heightAt(distance: number): number {
    if (distance <= 0) {
      return h;
    }
    if (distance >= distanceKm) {
      return target;
    }
    const phi = distance / R - inward;
    const arc = Math.abs(phi);
    const rise = (phi < 0 ? h : target) - base;

    // Invert in sqrt(height) to keep the root well conditioned at tangency.
    return base + invert((x) => leg.arc(x * x, angle) - arc, 0, Math.sqrt(rise),
      -arc, (phi < 0 ? inward : outward) - arc) ** 2;
  }

  // Terrain clearance need not be convex across a duct. Split at each
  // measured layer on both legs when a search traverses such a column.
  function layerDistances(): number[] {
    if (typeof profile === 'string') {
      return [];
    }
    const distances = [inward * R];

    for (const z of profile.heightsKm) {
      if (z > base && z < target) {
        const arc = leg.arc(z - base, angle);

        distances.push((inward + arc) * R);
        if (z < h) {
          distances.push((inward - arc) * R);
        }
      }
    }

    return distances.sort((a, b) => a - b);
  }

  return { distanceKm, heightAt, layerDistances };
}
