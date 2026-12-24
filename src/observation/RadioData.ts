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
import { createMeasuredRadioProfile, type MeasuredRadioProfile, type RadioWeatherSample } from './MeasuredRadioProfile';
import type { TerrainSample } from './RadioTerrain';

export interface IgraOptions {
  /** Explicitly hold surface weather constant down to 0 km if the station is elevated. */
  extendSurfaceToSeaLevel?: boolean;
  /** Reject gaps larger than this distance between retained observations anywhere in the column. */
  maxGapKm?: number;
  /** Reject a sounding ending below this height above sea level. */
  minimumTopKm?: number;
}

export interface IgraSounding {
  stationId: string;
  /** Original IGRA nominal UTC fields YYYY MM DD HH. Hour 99 denotes an unknown hour. */
  nominalTime: string;
  stationHeightKm: number;
  profile: MeasuredRadioProfile;
  skippedLevels: number;
  /** Largest gap between retained observations, excluding the optional surface extension. */
  maxGapKm: number;
  topHeightKm: number;
  extendedSurface: boolean;
}

function checkGapLimit(maxGapKm?: number): void {
  if (maxGapKm !== undefined && (!Number.isFinite(maxGapKm) || maxGapKm <= 0)) {
    throw new ValidationError('Sampling gap limit must be finite and positive in km');
  }
}

/**
 * Check a ground track before interpolation. Returns the largest spacing in km.
 * The caller chooses the acceptable resolution. Even a dense grid can miss narrow ridges.
 */
export function validateTerrainSampling(terrain: readonly TerrainSample[], maxGapKm?: number): number {
  checkGapLimit(maxGapKm);
  if (terrain.length === 0 || terrain[0].distanceKm !== 0) {
    throw new ValidationError('Terrain must start at zero ground distance');
  }
  let last = -1;
  let largest = 0;

  for (const { distanceKm, heightKm } of terrain) {
    if (!Number.isFinite(distanceKm) || distanceKm <= last || !Number.isFinite(heightKm)) {
      throw new ValidationError('Terrain distances must increase strictly and all values must be finite');
    }
    if (last >= 0) {
      largest = Math.max(largest, distanceKm - last);
    }
    // Subtracting large ground distances can add a few ulps to a nominal grid interval.
    if (maxGapKm !== undefined && distanceKm - last > maxGapKm + 4 * Number.EPSILON * distanceKm && last >= 0) {
      throw new ValidationError('Terrain sampling exceeds the requested gap limit');
    }
    last = distanceKm;
  }

  return largest;
}

function field(row: string, start: number, size: number): number {
  const value = row.slice(start, start + size).trim();

  return (/^-?\d+$/u).test(value) ? Number(value) : NaN;
}

// NOAA IGRA v2 data record, columns 10–33. Only use co-located P, GPH, T and RH.
function readLevel(row: string): RadioWeatherSample | null {
  const pressurePa = field(row, 9, 6);
  const height = field(row, 16, 5);
  const celsius = field(row, 22, 5) / 10;
  const rh = field(row, 28, 5) / 1000;

  if (row.length < 33 || !(pressurePa > 0 && height >= 0 && celsius >= -100 && celsius <= 100 && rh >= 0 && rh <= 1)) {
    return null;
  }
  // ITU-R P.835 Annex 1 inverse geopotential conversion. NOAA/NWS saturation over liquid water.
  const heightKm = 6356.766 * height / (6356766 - height);
  const waterVaporPressurePa = rh * 611.2 * Math.exp(17.67 * celsius / (celsius + 243.5));

  if (waterVaporPressurePa >= pressurePa) {
    return null;
  }

  return { heightKm, pressurePa, temperatureK: celsius + 273.15, waterVaporPressurePa };
}

/**
 * Parse one uncompressed NOAA IGRA v2 sounding, including its # header.
 * Uses local sea level as the radio sphere's zero. Requires a usable first surface row.
 * Incomplete and non-increasing upper levels are counted and skipped, with no smoothing.
 */
export function parseIgraSounding(text: string, options: IgraOptions = {}): IgraSounding {
  const { maxGapKm, minimumTopKm = 0 } = options;

  checkGapLimit(maxGapKm);
  if (!Number.isFinite(minimumTopKm) || minimumTopKm < 0) {
    throw new ValidationError('Minimum sounding height must be finite and nonnegative in km');
  }
  const [header, ...rows] = text.trimEnd().split(/\r?\n/u);

  if (!(/^#[A-Z0-9]{11} \d{4} \d{2} \d{2} \d{2} /u).test(header) ||
    field(header, 32, 4) !== rows.length || rows.some((row) => row.startsWith('#'))) {
    throw new ValidationError('Expected one IGRA v2 header with its stated number of levels');
  }
  const surface = rows[0]?.[1] === '1' ? readLevel(rows[0]) : null;

  if (!surface) {
    throw new ValidationError('Expected a valid IGRA surface level at or above sea level');
  }
  const stationHeightKm = surface.heightKm;
  const extendedSurface = stationHeightKm > 0;

  if (extendedSurface && options.extendSurfaceToSeaLevel !== true) {
    throw new ValidationError('Elevated station requires explicit extendSurfaceToSeaLevel');
  }
  const samples = [surface];
  let topHeightKm = stationHeightKm;
  let largest = 0;

  for (let i = 1; i < rows.length; i++) {
    const sample = readLevel(rows[i]);

    if (!sample || sample.heightKm <= topHeightKm) {
      continue;
    }
    largest = Math.max(largest, sample.heightKm - topHeightKm);
    topHeightKm = sample.heightKm;
    samples.push(sample);
  }
  if (samples.length < 2 || topHeightKm < minimumTopKm || (maxGapKm !== undefined && largest > maxGapKm)) {
    throw new ValidationError('Insufficient IGRA coverage or excessive vertical sampling gap');
  }
  const skippedLevels = rows.length - samples.length;

  if (extendedSurface) {
    samples.unshift({ ...surface, heightKm: 0 });
  }

  return {
    stationId: header.slice(1, 12), nominalTime: header.slice(13, 26), stationHeightKm,
    profile: createMeasuredRadioProfile(samples), skippedLevels, maxGapKm: largest, topHeightKm, extendedSurface,
  };
}
