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

/** A radial leg begins at the station or the lowest point of a turning ray. */
function radialLeg(base: number, profile: RadioProfile) {
  const r = R + base;
  const n = radioRefractiveIndex(base, profile);
  // At a tangent the denominator vanishes. Interpolate n's change over the first
  // metre to avoid subtracting almost equal indices at sub-millimetre offsets.
  const measured = typeof profile === 'object' ? profile : null;
  const heights = measured?.heightsKm;
  const last = heights ? heights[heights.length - 1] : 0;
  const layers = typeof profile === 'string' ? LAYERS[profile]
    : [...profile.heightsKm, last + 4, last + 8, last + 32, last + 96, last + 256];
  const next = heights?.findIndex((z) => z > base) ?? -1;
  const step = 0.001;
  const dn = radioRefractiveIndex(base + step, profile) - n;
  const curvature = (radioRefractiveIndex(base + 2 * step, profile) - n - 2 * dn) / (2 * step ** 2);
  let slope = dn / step - step * curvature;

  if (measured && heights) {
    slope = next < 0 ? -0.1361 * (n - 1)
      : (measured.indices[next] - measured.indices[next - 1]) / (heights[next] - heights[next - 1]);
  }

  function increment(y: number): number {
    if (profile === 'exponential' || (measured && next < 0)) {
      return y * n + (r + y) * (n - 1) * Math.expm1(-0.1361 * y);
    }
    if (heights) {
      const delta = y <= heights[next] - base ? slope * y : radioRefractiveIndex(base + y, profile) - n;

      return y * n + (r + y) * delta;
    }
    const delta = y < step ? y * (slope + y * curvature) : radioRefractiveIndex(base + y, profile) - n;

    return y * n + (r + y) * delta;
  }

  // Bouguer's invariant k = nr cos(a). Integrate k dr / (r sqrt((nr)^2 - k^2))
  // with u = sqrt(y + shift) to cancel the singularity even near horizontal.
  function arc(distance: number, angle = 0): number {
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

          sum += WEIGHTS[i] * width * (lower + offset) * k / ((r + y) * Math.sqrt(d * (2 * k + d)));
        }
      }
      if (end === distance) {
        return sum;
      }
      start = end;
    }
    // The remaining path is straight in vacuum.

    return sum + (Math.asin(k / (r + start)) - Math.asin(k / (r + distance)));
  }

  return { arc, increment, invariant: r * n };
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

  return { distanceKm, heightAt };
}
