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
import type { StationWeather } from './Atmosphere';

/** Local conditions at a geometric height above the radio model's 6370 km sphere. */
export interface RadioWeatherSample extends StationWeather {
  heightKm: number;
}

/** Immutable snapshot of a vertical sounding, with matching height and index knots. */
export interface MeasuredRadioProfile {
  readonly heightsKm: readonly number[];
  readonly indices: readonly number[];
}

// Factory profiles are immutable. Validate structural inputs from callers before use.
const soundings = new WeakSet<MeasuredRadioProfile>();

export function validateMeasuredProfile(profile: MeasuredRadioProfile): void {
  if (soundings.has(profile)) {
    return;
  }
  const { heightsKm, indices } = profile;

  if (!Array.isArray(heightsKm) || !Array.isArray(indices) || heightsKm.length < 2 ||
    heightsKm.length !== indices.length || heightsKm[0] !== 0) {
    throw new ValidationError('Expected paired radio heights and indices starting at sea level');
  }
  for (let i = 0; i < indices.length; i++) {
    if (!Number.isFinite(heightsKm[i]) || heightsKm[i] > 100 || (i > 0 && heightsKm[i] <= heightsKm[i - 1]) ||
      !Number.isFinite(indices[i]) || indices[i] < 1) {
      throw new ValidationError('Invalid height or refractive index in measured radio profile');
    }
  }
}

/**
 * Build a sounding from at least two samples starting at sea level in ascending order.
 * Supply total pressure and water vapor partial pressure in Pa and temperature in K.
 * Broad bounds for a terrestrial column up to 100 km catch common unit mistakes.
 */
export function createMeasuredRadioProfile(samples: readonly RadioWeatherSample[]): MeasuredRadioProfile {
  if (!Array.isArray(samples) || samples.length < 2) {
    throw new ValidationError('A radio sounding needs at least two weather samples');
  }
  const heightsKm: number[] = [];
  const indices: number[] = [];

  for (const sample of samples) {
    if (!sample || typeof sample !== 'object') {
      throw new ValidationError('Expected a radio weather sample');
    }
    const { heightKm: h, temperatureK: t, pressurePa: p, waterVaporPressurePa: e } = sample;
    const previous = heightsKm[heightsKm.length - 1];

    if (!Number.isFinite(h) || (previous === undefined ? h !== 0 : h <= previous) || h > 100) {
      throw new ValidationError('Radio sounding heights must start at 0 km and increase strictly up to 100 km');
    }
    if (!Number.isFinite(t) || t < 100 || t > 400) {
      throw new ValidationError('Radio sounding temperature must be between 100 and 400 K');
    }
    if (!Number.isFinite(p) || p <= 0 || p > 120000 || (h === 0 && p < 50000)) {
      throw new ValidationError('Expected positive total pressure in Pa up to 120000 Pa and at least 50000 Pa at sea level');
    }
    if (!Number.isFinite(e) || e < 0 || e >= p) {
      throw new ValidationError('Water vapor pressure must be nonnegative and below total pressure in Pa');
    }
    // ITU-R P.453-14 Annex 1. Convert Pa to hPa and N-units to dimensionless n.
    heightsKm.push(h);
    indices.push(1 + 1e-8 * (77.6 * p + e * (375000 / t - 5.6)) / t);
  }

  return snapshot(heightsKm, indices);
}

// Ensemble rays query every interval many times. Validate each immutable
// realization once, without freezing or caching arrays owned by callers.
export function perturbMeasuredProfile(source: MeasuredRadioProfile, deltaN: readonly number[]): MeasuredRadioProfile {
  const indices = source.indices.map((n, i) => n + 1e-6 * deltaN[i]);

  return snapshot([...source.heightsKm], indices);
}

function snapshot(heightsKm: number[], indices: number[]): MeasuredRadioProfile {
  const profile = Object.freeze({ heightsKm: Object.freeze(heightsKm), indices: Object.freeze(indices) });

  validateMeasuredProfile(profile);

  soundings.add(profile);

  return profile;
}

/**
 * Interpolate n linearly between measurements. Continue the last measured
 * refractivity with the P.834 exponential decay rate above the sounding.
 */
export function measuredIndex(heightKm: number, profile: MeasuredRadioProfile): number {
  if (!Number.isFinite(heightKm) || heightKm < 0) {
    throw new ValidationError('Expected a finite nonnegative radio profile height in km');
  }
  validateMeasuredProfile(profile);
  const { heightsKm, indices } = profile;
  let lo = 0;
  let hi = heightsKm.length - 1;

  if (heightKm >= heightsKm[hi]) {
    return 1 + (indices[hi] - 1) * Math.exp(-0.1361 * (heightKm - heightsKm[hi]));
  }
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);

    if (heightKm < heightsKm[mid]) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  const fraction = (heightKm - heightsKm[lo]) / (heightsKm[hi] - heightsKm[lo]);

  return indices[lo] + fraction * (indices[hi] - indices[lo]);
}
