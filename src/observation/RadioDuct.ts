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
import type { Radians } from '../types/types';
import { measuredIndex, validateMeasuredProfile, type MeasuredRadioProfile } from './MeasuredRadioProfile';

const R = 6370;

/** Contiguous decreasing portion of n(r)r on the radio reference sphere. */
export interface RadioDuct {
  baseHeightKm: number;
  topHeightKm: number;
}

export interface RadioLaunch {
  /** The direct upward branch cannot cross an intervening layer, or grazes its minimum. */
  trapped: boolean;
  /** First upper turning point or limiting tangent, in km above the reference sphere. */
  turningHeightKm: number | null;
  /** Limiting upward launch angle in radians for reaching the requested height. */
  criticalElevation: Radians;
}

function bisect(lo: number, hi: number, before: (height: number) => boolean): number {
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;

    if (before(mid)) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  return (lo + hi) / 2;
}

/**
 * Find potential trapping layers in a measured profile up to maxHeightKm.
 * Uses the exact spherical criterion, corresponding to decreasing modified
 * refractivity in ITU-R P.453-14 Eq. 17. A layer need not trap a given launch.
 */
export function detectRadioDucts(profile: MeasuredRadioProfile, maxHeightKm: number): RadioDuct[] {
  if (!Number.isFinite(maxHeightKm) || maxHeightKm < 0) {
    throw new ValidationError('Expected a finite nonnegative height limit in km');
  }
  validateMeasuredProfile(profile);
  const { heightsKm, indices } = profile;
  const ducts: RadioDuct[] = [];

  function add(baseHeightKm: number, topHeightKm: number): void {
    const previous = ducts[ducts.length - 1];

    if (previous && previous.topHeightKm === baseHeightKm) {
      previous.topHeightKm = topHeightKm;
    } else {
      ducts.push({ baseHeightKm, topHeightKm });
    }
  }

  for (let i = 0; i + 1 < heightsKm.length && heightsKm[i] < maxHeightKm; i++) {
    const h = heightsKm[i];
    const top = Math.min(maxHeightKm, heightsKm[i + 1]);
    const slope = (indices[i + 1] - indices[i]) / (heightsKm[i + 1] - h);

    if (slope < 0) {
      // For linear n, d(nr)/dh = n(h) + slope * (R + h + 2 * deltaHeight).
      const derivative = indices[i] + slope * (R + h);
      const start = h + Math.max(0, -derivative / (2 * slope));

      if (start < top) {
        add(start, top);
      }
    }
  }

  const last = heightsKm.length - 1;
  const tail = heightsKm[last];
  const decay = 0.1361;
  const falling = (z: number) => (indices[last] - 1) * Math.exp(-decay * (z - tail)) * (decay * (R + z) - 1) > 1;

  // The exponential continuation's derivative increases towards 1.
  if (tail < maxHeightKm && falling(tail)) {
    const end = Math.min(maxHeightKm, tail + 256);

    add(tail, falling(end) ? end : bisect(tail, end, falling));
  }

  return ducts;
}

/**
 * Check an upward apparent launch in a spherically stratified medium.
 * Conservative at a limiting interior tangent. Reaching the target height
 * does not establish endpoint alignment, terrain clearance or wave confinement.
 */
export function analyzeRadioLaunch(profile: MeasuredRadioProfile, stationHeightKm: number, targetHeightKm: number,
  apparentElevation: Radians): RadioLaunch {
  if (!Number.isFinite(stationHeightKm) || stationHeightKm < 0 || !(targetHeightKm > stationHeightKm)) {
    throw new ValidationError('Expected a nonnegative station height and a higher target in km');
  }
  if (!Number.isFinite(apparentElevation) || apparentElevation < 0 || apparentElevation > Math.PI / 2) {
    throw new ValidationError('Expected an upward launch angle between 0 and π/2 radians');
  }
  const layers = detectRadioDucts(profile, targetHeightKm);
  const n = measuredIndex(stationHeightKm, profile);
  const q = (R + stationHeightKm) * n;
  // Difference from the launch radius times index. Avoid subtracting two Earth-sized terms.
  const delta = (z: number) => (z - stationHeightKm) * n + (R + z) * (measuredIndex(z, profile) - n);
  const gap = 2 * q * Math.sin(apparentElevation / 2) ** 2;
  let minimum = 0;
  let turningHeightKm: number | null = null;

  for (const { baseHeightKm, topHeightKm } of layers) {
    if (topHeightKm <= stationHeightKm) {
      continue;
    }
    const change = delta(topHeightKm);

    minimum = Math.min(minimum, change);
    if (turningHeightKm !== null) {
      continue;
    }
    const start = Math.max(baseHeightKm, stationHeightKm);
    const residual = change + gap;
    const epsilon = 4 * Number.EPSILON * q;

    if (residual < -epsilon) {
      turningHeightKm = start === stationHeightKm && gap === 0 ? start
        : bisect(start, topHeightKm, (z) => delta(z) + gap > 0);
    } else if (Math.abs(residual) <= epsilon && topHeightKm < targetHeightKm) {
      turningHeightKm = topHeightKm;
    }
  }

  const criticalElevation = (2 * Math.asin(Math.sqrt(Math.max(0, -minimum / (2 * q))))) as Radians;

  return { trapped: turningHeightKm !== null, turningHeightKm, criticalElevation };
}
