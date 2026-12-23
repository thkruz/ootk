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
import { cKmPerSec } from '../utils/constants';
import { perturbMeasuredProfile, validateMeasuredProfile } from './MeasuredRadioProfile';
import { traceRadioPaths, type RadioRayOptions } from './RadioRay';

export interface RadioPerturbation {
  /** Signed refractivity perturbations, in N-units, in profile height order. */
  deltaN: readonly number[];
  /** Nonnegative relative weight, default 1. */
  weight?: number;
}

export interface RadioEnsemble {
  /** Complete cases grouped by number of paths, divided by total weight. Absent counts have zero mass. */
  pathCountFractions: Record<number, number>;
  /** Weight fraction with a complete solution and at least one path. */
  availableFraction: number;
  /** Weight fraction omitted from counts and phase because the search was incomplete. */
  unresolvedFraction: number;
  /** Conditional on exactly two resolved paths. Null when their total weight is zero. */
  phase: {
    meanRad: number;
    stdRad: number;
    /** Magnitude of the weighted mean unit phasor. */
    coherence: number;
  } | null;
}

/**
 * Re-solve fixed geometric endpoints for each perturbed measured profile.
 * Report unwrapped differential phase of the higher launch relative to the
 * lower launch, using exp(-i 2π f ΔL/c). Order is local to each realization,
 * without tracking branch identity or testing terrain clearance.
 */
export function radioEnsemble(options: RadioRayOptions, samples: readonly RadioPerturbation[],
  frequencyHz: number): RadioEnsemble {
  const { profile } = options;

  if (!profile || typeof profile !== 'object') {
    throw new ValidationError('Radio ensembles require a measured profile');
  }
  validateMeasuredProfile(profile);
  if (!Number.isFinite(frequencyHz) || frequencyHz <= 0) {
    throw new ValidationError('Expected a positive finite carrier frequency in Hz');
  }
  let scale = 0;

  for (const { deltaN, weight = 1 } of samples) {
    if (!Number.isFinite(weight) || weight < 0 || deltaN.length !== profile.indices.length) {
      throw new ValidationError('Expected nonnegative finite weights and one perturbation per profile height');
    }
    for (const value of deltaN) {
      if (!Number.isFinite(value)) {
        throw new ValidationError('Expected finite refractivity perturbations');
      }
    }
    scale = Math.max(scale, weight);
  }
  if (scale === 0) {
    throw new ValidationError('Expected at least one positive ensemble weight');
  }

  const counts: Record<number, number> = {};
  let total = 0;
  let available = 0;
  let unresolved = 0;
  let pairs = 0;
  let meanRad = 0;
  let m2 = 0;
  let real = 0;
  let imaginary = 0;

  for (const { deltaN, weight = 1 } of samples) {
    const w = weight / scale;

    if (w === 0) {
      continue;
    }
    const realization = perturbMeasuredProfile(profile, deltaN);
    const { paths, complete } = traceRadioPaths({ ...options, profile: realization });

    total += w;
    if (!complete) {
      unresolved += w;
      continue;
    }
    const count = paths.length;

    counts[count] = (counts[count] ?? 0) + w;
    if (count > 0) {
      available += w;
    }
    if (count === 2) {
      const delay = (paths[0].opticalLengthKm - paths[1].opticalLengthKm) / cKmPerSec;
      const phase = -2 * Math.PI * (frequencyHz * delay);

      // Weighted population moments avoid subtracting nearly equal squared phases.
      const difference = phase - meanRad;

      pairs += w;
      meanRad += w / pairs * difference;
      m2 += w * difference * (phase - meanRad);
      real += w * Math.cos(phase);
      imaginary += w * Math.sin(phase);
    }
  }
  for (const key of Object.keys(counts)) {
    counts[Number(key)] /= total;
  }

  return {
    pathCountFractions: counts, availableFraction: available / total, unresolvedFraction: unresolved / total,
    phase: pairs > 0 ? {
      meanRad, stdRad: Math.sqrt(Math.max(0, m2 / pairs)), coherence: Math.min(1, Math.hypot(real, imaginary) / pairs),
    } : null,
  };
}
