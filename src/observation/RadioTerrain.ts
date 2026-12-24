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

import { ValidationError } from '../errors';
import { validateTerrainSampling } from './RadioData';
import { traceRadioPaths, type RadioPath, type RadioRay, type RadioRayOptions } from './RadioRay';
import { radioRayPath } from './radioRaySolver';

export interface TerrainSample {
  /** Along-track surface arc from the station on the 6370 km sphere. */
  distanceKm: number;
  /** Radial height relative to that same sphere. */
  heightKm: number;
}

export interface RadioTerrainResult {
  /** The original ray retains its separate spherical visibility. */
  ray: RadioRay;
  kind: 'earth' | 'duct' | 'terrain' | 'clear';
  visible: boolean | null;
  /** Minimum signed radial clearance and its surface distance, if a path exists. */
  minimumClearanceKm: number | null;
  minimumDistanceKm: number | null;
  /** Entry distance into the first obstructing terrain segment, if any. */
  firstObstructionKm: number | null;
}

const DISTANCE_TOLERANCE = 1e-7;
const HEIGHT_TOLERANCE = 1e-8;

// A non-ducting ray has increasing local slope on both legs. Subtracting a
// linear terrain segment preserves convexity. Check endpoints separately.
function interiorMinimum(fn: (distance: number) => number, start: number, end: number): number {
  const ratio = (Math.sqrt(5) - 1) / 2;
  let lo = start;
  let hi = end;
  let a = hi - ratio * (hi - lo);
  let b = lo + ratio * (hi - lo);
  let fa = fn(a);
  let fb = fn(b);

  while (hi - lo > DISTANCE_TOLERANCE) {
    if (fa < fb) {
      hi = b;
      b = a;
      fb = fa;
      a = hi - ratio * (hi - lo);
      fa = fn(a);
    } else {
      lo = a;
      a = b;
      fa = fb;
      b = lo + ratio * (hi - lo);
      fb = fn(b);
    }
  }

  return (lo + hi) / 2;
}

function entry(fn: (distance: number) => number, start: number, blocked: number): number {
  let lo = start;
  let hi = blocked;

  while (hi - lo > DISTANCE_TOLERANCE) {
    const mid = (lo + hi) / 2;

    if (fn(mid) < 0) {
      hi = mid;
    } else {
      lo = mid;
    }
  }

  return hi;
}

/**
 * Check a piecewise linear terrain section along the radio path. Provide samples
 * through at least the target's surface distance (within 0.1 mm). Tangency is
 * clear within 0.01 mm. This models radial clearance, excluding diffraction.
 */
export function checkRadioTerrain(options: RadioRayOptions, terrain: readonly TerrainSample[],
  maxGapKm?: number): RadioTerrainResult {
  validateTerrainSampling(terrain, maxGapKm);
  const { paths, primary, complete } = traceRadioPaths(options);
  const first = checkPath(terrain, primary);

  if (first.kind !== 'terrain') {
    return first;
  }
  for (const ray of paths.slice(1)) {
    const other = checkPath(terrain, ray);

    if (other.visible) {
      return other;
    }
  }
  if (!complete) {
    return { ...first, kind: 'duct', visible: null };
  }

  return first;
}

/** Evaluate terrain against one specified branch, without re-solving the endpoints. */
export function checkRadioPathTerrain(ray: RadioPath, terrain: readonly TerrainSample[],
  maxGapKm?: number): RadioTerrainResult {
  validateTerrainSampling(terrain, maxGapKm);

  return checkPath(terrain, ray);
}

function checkPath(terrain: readonly TerrainSample[], ray: RadioRay): RadioTerrainResult {
  if (ray.kind === 'blocked' || ray.kind === 'duct') {
    return {
      ray, kind: ray.kind === 'blocked' ? 'earth' : 'duct', visible: ray.visible,
      minimumClearanceKm: null, minimumDistanceKm: null, firstObstructionKm: null,
    };
  }
  const { stationHeightKm, targetHeightKm } = ray;
  const path = radioRayPath(stationHeightKm, targetHeightKm, ray.profile, ray.apparentElevation, ray.tangentHeightKm);

  if (terrain[terrain.length - 1].distanceKm < path.distanceKm - DISTANCE_TOLERANCE) {
    throw new ValidationError('Terrain must cover the path through the target ground distance');
  }
  let minimumClearanceKm = stationHeightKm - terrain[0].heightKm;
  let minimumDistanceKm = 0;
  let firstObstructionKm: number | null = minimumClearanceKm < -HEIGHT_TOLERANCE ? 0 : null;
  const layers = path.layerDistances();
  const floor = ray.tangentHeightKm ?? stationHeightKm;

  for (let i = 1; i < terrain.length; i++) {
    const left = terrain[i - 1];
    const right = terrain[i];
    const start = left.distanceKm;
    const end = Math.min(path.distanceKm, right.distanceKm);

    if (start >= end) {
      break;
    }
    if (floor - Math.max(left.heightKm, right.heightKm) >= minimumClearanceKm) {
      continue;
    }
    const clearance = (s: number) => {
      const t = (s - start) / (right.distanceKm - start);

      return path.heightAt(s) - ((1 - t) * left.heightKm + t * right.heightKm);
    };
    const cuts = [start, ...layers.filter((s) => s > start && s < end), end];
    const samples = [start];

    for (let j = 1; j < cuts.length; j++) {
      samples.push(interiorMinimum(clearance, cuts[j - 1], cuts[j]), cuts[j]);
    }
    let previous = start;

    for (const s of samples) {
      const value = clearance(s);

      if (value < minimumClearanceKm) {
        minimumClearanceKm = value;
        minimumDistanceKm = s;
      }
      if (firstObstructionKm === null && value < -HEIGHT_TOLERANCE) {
        firstObstructionKm = entry(clearance, previous, s);
      }
      previous = s;
    }
  }
  const visible = firstObstructionKm === null;

  return { ray, kind: visible ? 'clear' : 'terrain', visible, minimumClearanceKm, minimumDistanceKm, firstObstructionKm };
}
