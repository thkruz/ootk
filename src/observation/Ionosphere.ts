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
import type { EpochUTC } from '../time/EpochUTC';
import type { Radians } from '../types/types';
import { cMPerSec, TAU } from '../utils/constants';

/** Decoded GPS broadcast coefficients in seconds per semicircle to powers 0 through 3. */
export interface KlobucharModel {
  alpha: readonly number[];
  beta: readonly number[];
  frequencyHz: number;
  /** Group delay for code by default. Carrier phase has the opposite sign. */
  mode?: 'group' | 'phase';
}

export interface IonosphericDelay {
  delayMeters: number;
  timeMetersPerSecond: number;
  elevationMetersPerRadian: number;
  azimuthMetersPerRadian: number;
}

function polynomial(c: readonly number[], x: number): number {
  return c[0] + x * (c[1] + x * (c[2] + x * c[3]));
}

function derivative(c: readonly number[], x: number): number {
  return c[1] + x * (2 * c[2] + 3 * x * c[3]);
}

/**
 * First-order GPS broadcast ionosphere model (IS-GPS-200N, Fig. 20-4).
 * Use the ground event epoch, geodetic latitude, east longitude, geometric
 * elevation and azimuth clockwise from north. Assumes a path through the full
 * ionosphere. Partials hold the site fixed and follow the active branch at
 * clamps and the day/night cutoff. No smoothing across discontinuities.
 */
export function klobucharDelay(
  epoch: EpochUTC, latitude: Radians, longitude: Radians, elevation: Radians, azimuth: Radians, model: KlobucharModel,
): IonosphericDelay {
  const { alpha, beta, frequencyHz, mode = 'group' } = model;

  if (!(frequencyHz > 0 && Number.isFinite(frequencyHz)) || (mode !== 'group' && mode !== 'phase')) {
    throw new ValidationError('Expected a positive frequency in Hz and group or phase mode');
  }
  if (![alpha, beta].every((c) => c?.length === 4 && [0, 1, 2, 3].every((i) => Number.isFinite(c[i])))) {
    throw new ValidationError('Expected four finite alpha and four finite beta coefficients');
  }
  if (!(Math.abs(latitude) <= Math.PI / 2 && Math.abs(longitude) <= Math.PI &&
    elevation >= 0 && elevation <= Math.PI / 2 && Number.isFinite(azimuth) && Number.isFinite(epoch.posix))) {
    throw new ValidationError('Expected a finite epoch, geodetic coordinates and visible path in radians');
  }

  const el = elevation / Math.PI;
  const psi = 0.0137 / (el + 0.11) - 0.022;
  const sin = Math.sin(azimuth);
  const cos = Math.cos(azimuth);
  const raw = latitude / Math.PI + psi * cos;
  const phi = Math.min(0.416, Math.max(-0.416, raw));
  const sec = 1 / Math.cos(phi * Math.PI);
  const east = psi * sin * sec;
  const lambda = longitude / Math.PI + east;
  const angle = Math.PI * (lambda - 1.617);
  const magnetic = phi + 0.064 * Math.cos(angle);
  const period = Math.max(72000, polynomial(beta, magnetic));
  const amplitude = Math.max(0, polynomial(alpha, magnetic));
  const local = ((epoch.toGPS().seconds + 43200 * lambda) % 86400 + 86400) % 86400;
  const phase = TAU * (local - 50400) / period;
  const mapping = 1 + 16 * (0.53 - el) ** 3;
  const scale = (mode === 'phase' ? -1 : 1) * cMPerSec * (1575420000 / frequencyHz) ** 2;
  let vertical = 5e-9;
  let timeSlope = 0;
  let magneticSlope = 0;

  if (Math.abs(phase) < 1.57 && amplitude > 0) {
    const pulse = 1 - phase ** 2 / 2 + phase ** 4 / 24;
    const phaseSlope = amplitude * (-phase + phase ** 3 / 6);

    vertical += amplitude * pulse;
    timeSlope = phaseSlope * TAU / period;
    magneticSlope = derivative(alpha, magnetic) * pulse;
    if (period > 72000) {
      magneticSlope -= phaseSlope * phase * derivative(beta, magnetic) / period;
    }
  }

  // Chain the local-time and geomagnetic gradients through the pierce point.
  const angularSlope = (northChange: number, eastChange: number) => {
    const dPhi = Math.abs(raw) < 0.416 ? northChange : 0;
    const dLambda = eastChange * sec + east * Math.PI * Math.tan(phi * Math.PI) * dPhi;
    const dMagnetic = dPhi - 0.064 * Math.PI * Math.sin(angle) * dLambda;

    return mapping * (magneticSlope * dMagnetic + timeSlope * 43200 * dLambda);
  };
  const dPsi = -0.0137 / (Math.PI * (el + 0.11) ** 2);
  const dMapping = -48 * (0.53 - el) ** 2 / Math.PI;

  return {
    delayMeters: scale * mapping * vertical,
    timeMetersPerSecond: scale * mapping * timeSlope,
    elevationMetersPerRadian: scale * (dMapping * vertical + angularSlope(dPsi * cos, dPsi * sin)),
    azimuthMetersPerRadian: scale * angularSlope(-psi * sin, psi * cos),
  };
}
