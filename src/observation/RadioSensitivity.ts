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
import type { RadioPath } from './RadioRay';
import { measuredLeg } from './radioRaySolver';

export interface RadioUncertainty {
  /** Independent one-sigma refractivity errors at each profile height, in N-units. */
  standardDeviationsN?: readonly number[];
  /** Each independent mode gives a signed one-sigma change across all levels in N-units. */
  modesN?: readonly (readonly number[])[];
}

export interface RadioPhaseSensitivity {
  /** Optical length derivatives in mm per N-unit, in the profile's height order. */
  lengthMmPerN: number[];
  /** Unwrapped phase derivatives in radians per N-unit. */
  phaseRadPerN: number[];
  /** First-order differential standard deviations, null when no uncertainty was supplied. */
  lengthStdMm: number | null;
  phaseStdRad: number | null;
}

function weights(ray: RadioPath): number[] {
  if (typeof ray.profile !== 'object') {
    throw new ValidationError('Radio sensitivity requires a measured profile');
  }
  const { stationHeightKm, targetHeightKm, tangentHeightKm, profile } = ray;
  const base = tangentHeightKm ?? stationHeightKm;
  const leg = measuredLeg(base, profile);
  const result = new Array<number>(profile.heightsKm.length).fill(0);

  // Fermat stationarity at fixed endpoints removes the first-order ray displacement.
  // Integrate each index interpolation weight over ds. One km times 1e-6 is one mm.
  leg.accumulateWeights(stationHeightKm - base, 0, result);
  leg.accumulateWeights(targetHeightKm - base, tangentHeightKm === null ? ray.apparentElevation : 0, result);

  return result;
}

/**
 * Local carrier phase response of path relative to reference, or absolute response
 * for a null reference. Assumes fixed endpoints and persistent stationary paths.
 * Re-trace finite perturbations near coalescing paths or a visibility boundary.
 */
export function radioPhaseSensitivity(path: RadioPath, reference: RadioPath | null, frequencyHz: number,
  uncertainty?: RadioUncertainty): RadioPhaseSensitivity {
  if (!(Number.isFinite(frequencyHz) && frequencyHz > 0)) {
    throw new ValidationError('Expected a positive finite carrier frequency in Hz');
  }
  if (reference && (path.profile !== reference.profile || path.stationHeightKm !== reference.stationHeightKm ||
    path.targetHeightKm !== reference.targetHeightKm || path.geometricElevation !== reference.geometricElevation)) {
    throw new ValidationError('Expected paths from the same profile and endpoints');
  }
  const baseline = reference && weights(reference);
  const lengthMmPerN = weights(path).map((v, i) => v - (baseline?.[i] ?? 0));
  const radiansPerMm = -2 * Math.PI * frequencyHz / (cKmPerSec * 1e6);
  const phaseRadPerN = lengthMmPerN.map((v) => v * radiansPerMm);
  let lengthStdMm: number | null = null;

  if (uncertainty) {
    const { standardDeviationsN, modesN = [] } = uncertainty;

    if (!standardDeviationsN && !modesN.length) {
      throw new ValidationError('Supply independent refractivity errors or correlated modes');
    }
    let sigma = 0;

    if (standardDeviationsN) {
      if (standardDeviationsN.length !== lengthMmPerN.length) {
        throw new ValidationError('Expected a standard deviation per measured height');
      }
      for (let i = 0; i < lengthMmPerN.length; i++) {
        const error = standardDeviationsN[i];

        if (!Number.isFinite(error) || error < 0) {
          throw new ValidationError('Refractivity standard deviations must be finite and nonnegative');
        }
        sigma = Math.hypot(sigma, lengthMmPerN[i] * error);
      }
    }
    for (const mode of modesN) {
      if (mode.length !== lengthMmPerN.length) {
        throw new ValidationError('Expected one refractivity change per measured height');
      }
      const change = lengthMmPerN.reduce((sum, v, i) => sum + v * mode[i], 0);

      if (!Number.isFinite(change)) {
        throw new ValidationError('Refractivity modes must be finite');
      }
      sigma = Math.hypot(sigma, change);
    }
    lengthStdMm = sigma;
  }

  return {
    lengthMmPerN, phaseRadPerN, lengthStdMm,
    phaseStdRad: lengthStdMm === null ? null : Math.abs(radiansPerMm) * lengthStdMm,
  };
}
