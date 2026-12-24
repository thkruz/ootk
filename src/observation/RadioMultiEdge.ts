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
import { fresnelRadiusKm, knifeEdgeLossDb } from './RadioDiffraction';

export interface DoubleKnifeEdgeOptions {
  frequencyHz: number;
  /** Distances along the straight line of sight, in propagation order. */
  firstLegKm: number;
  separationKm: number;
  lastLegKm: number;
  /** Signed crest heights above the original line of sight. */
  firstHeightKm: number;
  secondHeightKm: number;
}

interface LocalLosses {
  /** Local losses use the other crest as an endpoint. */
  firstLossDb: number;
  secondLossDb: number;
}

export type DoubleKnifeEdgeResult = LocalLosses & (
  { method: 'itu-double-edge'; correctionDb: number; lossDb: number } |
  { method: 'grazing'; correctionDb: null; lossDb: number } |
  { method: 'outside-range'; correctionDb: null; lossDb: null }
);

/**
 * Ideal parallel half-planes with every edge tangent to the straight line
 * of sight, and equal spacings including both terminal gaps. Rotating the
 * paraxial propagator gives a Gaussian bridge. Exactly one of the N+1 cyclic
 * shifts starts at its minimum, giving a normalized field of 1/(N+1).
 */
export function grazingScreenLossDb(screenCount: number): number {
  if (!Number.isSafeInteger(screenCount) || screenCount < 1) {
    throw new ValidationError('Expected a positive integral number of grazing screens');
  }

  return 20 * Math.log10(screenCount + 1);
}

/**
 * Two parallel, isolated, sharp crests in straight, small-angle geometry.
 * ITU-R P.526-16 §4.3 Fig. 11 is best suited to similar local losses.
 * Enforce the 15 dB applicability threshold for each local loss. A single
 * dominant edge, rounded obstacles and refracted paths need separate models.
 */
export function doubleKnifeEdge(options: DoubleKnifeEdgeOptions): DoubleKnifeEdgeResult {
  const { frequencyHz, firstLegKm: a, separationKm: b, lastLegKm: c, firstHeightKm: h1, secondHeightKm: h2 } = options;

  if (!Number.isFinite(h1) || !Number.isFinite(h2)) {
    throw new ValidationError('Expected finite crest heights in km above the line of sight');
  }
  const firstRadius = fresnelRadiusKm(frequencyHz, a, b);
  const secondRadius = fresnelRadiusKm(frequencyHz, b, c);
  const firstLossDb = knifeEdgeLossDb(Math.SQRT2 * (h1 - h2 * (a / (a + b))) / firstRadius);
  const secondLossDb = knifeEdgeLossDb(Math.SQRT2 * (h2 - h1 * (c / (b + c))) / secondRadius);
  const local = { firstLossDb, secondLossDb };

  if (h1 === 0 && h2 === 0) {
    // Gaussian bridge orthant probability at the two unequal screen positions.
    const rho = Math.sqrt((a / (a + b)) * (c / (b + c)));
    const field = 0.25 + Math.asin(rho) / (2 * Math.PI);

    return { ...local, method: 'grazing', correctionDb: null, lossDb: -20 * Math.log10(field) };
  }
  if (firstLossDb <= 15 || secondLossDb <= 15) {
    return { ...local, method: 'outside-range', correctionDb: null, lossDb: null };
  }

  // P.526-16 Eqs. 39–40. Factor the ratio as 1 + ac/(b(a+b+c)).
  const correctionDb = 10 * Math.log1p((a / (a + b + c)) * (c / b)) / Math.LN10;

  return { ...local, method: 'itu-double-edge', correctionDb, lossDb: firstLossDb + secondLossDb + correctionDb };
}
