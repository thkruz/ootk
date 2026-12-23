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
import type { RAE } from './RAE';
import { radioRefractiveIndex, type RadioProfile } from './RadioProfile';
import { solveRadioRay } from './radioRaySolver';

export interface RadioRayOptions {
  /** Station and target heights above the 6370 km reference sphere, in km. */
  stationHeightKm: number;
  targetHeightKm: number;
  /** True geometric elevation in radians, before any refraction correction. */
  elevation: Radians;
  /** Defaults to the global P.835 reference atmosphere. */
  profile?: RadioProfile;
}

export type RadioRay = {
  profile: RadioProfile;
  geometricElevation: Radians;
  /** Lowest geometric elevation reaching this target height without crossing Earth. */
  minimumElevation: Radians;
} & ({
  kind: 'blocked';
  visible: false;
  apparentElevation: null;
  bending: null;
  tangentHeightKm: null;
} | ({
  visible: true;
  apparentElevation: Radians;
  /** Signed correction to add to geometric elevation, in radians. */
  bending: Radians;
} & ({ kind: 'upward'; tangentHeightKm: null } | { kind: 'turning'; tangentHeightKm: number })));

/** Trace a neutral-atmosphere radio ray to a higher target. Visibility considers only the reference sphere. */
export function traceRadioRay(options: RadioRayOptions): RadioRay {
  const { stationHeightKm: h, targetHeightKm: target, elevation, profile = 'global' } = options;

  if (!Number.isFinite(h) || h < 0 || h > 8) {
    throw new ValidationError('Radio station height must be between 0 and 8 km');
  }
  if (!Number.isFinite(target) || target <= h) {
    throw new ValidationError('Radio target height must be finite and above the station');
  }
  if (!Number.isFinite(elevation) || Math.abs(elevation) > Math.PI / 2) {
    throw new ValidationError('Geometric radio elevation must be between -π/2 and π/2 radians');
  }
  // Check the profile even for rays that bypass the atmosphere calculation.
  radioRefractiveIndex(h, profile);
  const ray = solveRadioRay(h, target, elevation, profile);
  const common = { profile, geometricElevation: elevation, minimumElevation: ray.minimumElevation as Radians };

  if (ray.kind === 'blocked') {
    return { ...common, kind: 'blocked', visible: false, apparentElevation: null, bending: null, tangentHeightKm: null };
  }
  const apparentElevation = ray.apparentElevation as Radians;
  const visible = { ...common, visible: true as const, apparentElevation, bending: (apparentElevation - elevation) as Radians };

  return ray.kind === 'turning'
    ? { ...visible, kind: 'turning', tangentHeightKm: ray.tangentHeightKm as number }
    : { ...visible, kind: 'upward', tangentHeightKm: null };
}

/** Use an uncorrected geometric slant range and elevation, leaving the observation unchanged. */
export function traceRadioRayFromRae(stationHeightKm: number, observation: Pick<RAE, 'rng' | 'elRad'>,
  profile?: RadioProfile): RadioRay {
  const { rng, elRad: elevation } = observation;

  if (!Number.isFinite(rng) || rng <= 0) {
    throw new ValidationError('Geometric slant range must be finite and positive');
  }
  const r = 6370 + stationHeightKm;
  const vertical = rng * Math.sin(elevation);
  const targetRadius = Math.hypot(r + vertical, rng * Math.cos(elevation));
  // Rationalize targetRadius - r for nearby targets.
  const targetHeightKm = stationHeightKm + rng * ((rng + 2 * r * Math.sin(elevation)) / (targetRadius + r));

  return traceRadioRay({ stationHeightKm, targetHeightKm, elevation, profile });
}
