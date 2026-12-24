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
import { DEG2RAD, RAD2DEG } from '../utils/constants';

/** Local measurements at the station, not sea-level reductions. */
export interface StationWeather {
  pressurePa: number;
  temperatureK: number;
  /** Partial pressure of water vapor in Pa, not relative humidity. */
  waterVaporPressurePa: number;
}

function checkWeather({ pressurePa: p, temperatureK: t }: Pick<StationWeather, 'pressurePa' | 'temperatureK'>): void {
  if (!(p > 0 && t > 0 && Number.isFinite(p) && Number.isFinite(t))) {
    throw new ValidationError('Station pressure in Pa and temperature in K must be finite and positive');
  }
}

/**
 * Optical bending in radians to add to true elevation. Saemundsson's formula
 * with the limits of Orekit EarthStandardAtmosphereRefraction. Near the
 * horizon, local atmospheric variability limits accuracy.
 */
export function opticalRefraction(
  elevation: Radians, weather: Pick<StationWeather, 'pressurePa' | 'temperatureK'>,
): Radians {
  checkWeather(weather);
  if (!Number.isFinite(elevation) || Math.abs(elevation) > Math.PI / 2) {
    throw new ValidationError('Optical elevation must be between -π/2 and π/2 radians');
  }
  const degrees = elevation * RAD2DEG;

  if (degrees <= -2 || degrees >= 89.89) {
    return 0 as Radians;
  }
  const scale = (weather.pressurePa / 101000) * (283 / weather.temperatureK);
  const angle = (degrees + 10.3 / (degrees + 5.11)) * DEG2RAD;

  return (scale * DEG2RAD * 1.02 / (60 * Math.tan(angle))) as Radians;
}

/**
 * One-leg neutral-atmosphere radio excess path length and elevation derivative.
 * Saastamoinen zenith delays with revised Chao dry and wet mapping factors.
 * Use geometric elevation. The weather is held fixed over the observation.
 * The horizon limit is a model extrapolation. Ionospheric delay is excluded.
 */
export function troposphericDelay(elevation: Radians, weather: StationWeather): {
  delayMeters: number;
  slopeMetersPerRadian: number;
} {
  checkWeather(weather);
  const { pressurePa, temperatureK, waterVaporPressurePa } = weather;

  if (!(waterVaporPressurePa >= 0 && waterVaporPressurePa <= pressurePa)) {
    throw new ValidationError('Water vapor partial pressure must lie between zero and total station pressure');
  }
  if (!(elevation >= 0 && elevation <= Math.PI / 2)) {
    throw new ValidationError('Radio elevation must be between the horizon and zenith in radians');
  }
  const sin = Math.sin(elevation);
  const cos = Math.cos(elevation);
  // Write 1/(tan(E) + b) as cos(E)/(sin(E) + b cos(E)) even at zenith.
  const map = (zenith: number, a: number, b: number) => {
    const q = sin + b * cos;
    const denominator = sin + a * cos / q;

    return {
      length: zenith / denominator,
      slope: zenith * (a / (q * q) - cos) / (denominator * denominator),
    };
  };
  const dry = map(2.2768e-5 * pressurePa, 0.00147, 0.0400);
  const wet = map(2.2768e-5 * (1255 / temperatureK + 0.05) * waterVaporPressurePa, 0.00035, 0.017);

  return { delayMeters: dry.length + wet.length, slopeMetersPerRadian: dry.slope + wet.slope };
}
