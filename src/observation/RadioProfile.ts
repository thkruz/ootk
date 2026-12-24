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

import { referenceAtmosphere } from '../comm/atmosphere/P835ReferenceAtmosphere';
import { ValidationError } from '../errors';
import type { Kilometers } from '../types/types';
import { measuredIndex, type MeasuredRadioProfile } from './MeasuredRadioProfile';

export type RadioProfile = MeasuredRadioProfile | 'global' | 'exponential' | 'low-latitude' | 'high-latitude-winter';

// ITU-R P.453-14, using total and water vapour pressures in hPa and temperature in K.
function refractiveIndex(t: number, p: number, e: number): number {
  return 1 + 1e-6 * (77.6 * p + e * (375000 / t - 5.6)) / t;
}

// ITU-R P.835-7 Annex 2, equations 9–11 and 21–23. Heights are geometric km.
function seasonalPressure(h: number, p0: number, b: number, d: number, k: number): number {
  const z = Math.min(h, 10);
  const p = p0 + z * (b + d * z);

  return h <= 10 ? p : p * Math.exp(-0.147 * (Math.min(h, 72) - 10) - k * Math.max(0, h - 72));
}

function lowLatitude(h: number): number {
  let t: number;

  if (h < 17) {
    t = 300.4222 - 6.3533 * h + 0.005886 * h ** 2;
  } else if (h < 47) {
    t = 194 + 2.533 * (h - 17);
  } else if (h < 52) {
    t = 270;
  } else if (h < 80) {
    t = 270 - 3.0714 * (h - 52);
  } else {
    t = 184;
  }
  const p = seasonalPressure(h, 1012.0306, -109.0338, 3.6316, 0.165);
  const rho = h <= 15 ? 19.6542 * Math.exp(-0.2313 * h - 0.1122 * h ** 2 + 0.01351 * h ** 3 - 0.0005923 * h ** 4) : 0;

  return refractiveIndex(t, p, rho * t / 216.7);
}

function highLatitudeWinter(h: number): number {
  let t: number;

  if (h < 8.5) {
    t = 257.4345 + 2.3474 * h - 1.5479 * h ** 2 + 0.08473 * h ** 3;
  } else if (h < 30) {
    t = 217.5;
  } else if (h < 50) {
    t = 217.5 + 2.125 * (h - 30);
  } else if (h < 54) {
    t = 260;
  } else {
    t = 260 - 1.667 * (h - 54);
  }
  const p = seasonalPressure(h, 1010.8828, -122.2411, 4.554, 0.150);
  const rho = h <= 10 ? 1.2319 * Math.exp(0.07481 * h - 0.0981 * h ** 2 + 0.00281 * h ** 3) : 0;

  return refractiveIndex(t, p, rho * t / 216.7);
}

/**
 * Neutral radio refractive index n at a geometric height above sea level in km.
 * The P.835 profiles use vacuum above 100 km. The P.834 exponential atmosphere
 * approaches vacuum continuously. These climatologies omit local ducting.
 */
export function radioRefractiveIndex(heightKm: number, profile: RadioProfile = 'global'): number {
  if (!Number.isFinite(heightKm) || heightKm < 0) {
    throw new ValidationError('Expected a finite nonnegative radio profile height in km', 'heightKm', heightKm);
  }
  if (profile && typeof profile === 'object') {
    return measuredIndex(heightKm, profile);
  }
  switch (profile) {
    case 'exponential':
      return 1 + 0.000315 * Math.exp(-0.1361 * heightKm);
    case 'global': {
      if (heightKm > 100) {
        return 1;
      }
      const { temperature, totalPressure, vapourPressure } = referenceAtmosphere(heightKm as Kilometers);

      return refractiveIndex(temperature, totalPressure, vapourPressure);
    }
    case 'low-latitude':
      return heightKm > 100 ? 1 : lowLatitude(heightKm);
    case 'high-latitude-winter':
      return heightKm > 100 ? 1 : highLatitudeWinter(heightKm);
    default:
      throw new ValidationError('Unknown radio profile', 'profile', profile);
  }
}
