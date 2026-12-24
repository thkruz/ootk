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

/** Constant complex field gain excluding propagation phase. A gain of 1 + 0i has unit power. */
export interface RadioContribution {
  opticalLengthKm: number;
  real: number;
  imaginary: number;
}

export interface RadioInterference {
  /** Combined carrier field in the phase frame of the first path's delay. */
  real: number;
  imaginary: number;
  /** Magnitude squared at the carrier, in units of the supplied field squared. */
  carrierPower: number;
  /** Mean power over the specified rectangular frequency band. */
  meanPower: number;
  /** Signed propagation delays relative to the first path, in input order. */
  delaysSec: number[];
}

// sinc(x) - 1. Near a carrier null the bandwidth correction can be far
// smaller than one ulp of the individual powers.
function sincCorrection(x: number): number {
  if (Math.abs(x) < 0.1) {
    const y = x * x;

    return y * (-1 / 6 + y * (1 / 120 + y * (-1 / 5040 + y / 362880)));
  }

  return Math.sin(x) / x - 1;
}

/**
 * Sum coherent fields with exp(-i 2π f ΔL/c). Gains must include all
 * assumed amplitudes and other phases. Filter obstructed paths beforehand.
 * Assumes nondispersive delays, frequency-independent gains and a flat
 * spectrum. Set bandwidthHz to zero for a monochromatic signal.
 */
export function radioInterference(paths: readonly RadioContribution[], frequencyHz: number,
  bandwidthHz: number): RadioInterference {
  if (!paths.length || !(frequencyHz > 0 && Number.isFinite(frequencyHz)) ||
    !(bandwidthHz >= 0 && bandwidthHz <= 2 * frequencyHz && Number.isFinite(bandwidthHz))) {
    throw new ValidationError('Expected paths, a positive carrier and a nonnegative band within positive frequencies');
  }
  const delaysSec: number[] = [];
  let real = 0;
  let imaginary = 0;
  const fields = paths.map((path) => {
    const { opticalLengthKm, real: a, imaginary: b } = path;

    if (!(opticalLengthKm >= 0) || ![opticalLengthKm, a, b].every(Number.isFinite)) {
      throw new ValidationError('Expected a finite nonnegative optical length in km and a finite complex field gain');
    }
    const delay = (opticalLengthKm - paths[0].opticalLengthKm) / cKmPerSec;
    const cycles = frequencyHz * delay;
    const phase = 2 * Math.PI * (cycles - Math.round(cycles));
    const c = Math.cos(phase);
    const s = Math.sin(phase);
    const re = a * c + b * s;
    const im = b * c - a * s;

    delaysSec.push(delay);
    real += re;
    imaginary += im;

    return { re, im };
  });
  const carrierPower = real * real + imaginary * imaginary;
  let meanPower = carrierPower;

  // Each cross term averages to its carrier value times sinc(π B Δτ).
  // Start from the squared net field to preserve destructive interference.
  if (bandwidthHz > 0) {
    for (let i = 1; i < paths.length; i++) {
      for (let j = 0; j < i; j++) {
        const delay = (paths[i].opticalLengthKm - paths[j].opticalLengthKm) / cKmPerSec;
        const cross = fields[i].re * fields[j].re + fields[i].im * fields[j].im;

        meanPower += 2 * cross * sincCorrection(Math.PI * bandwidthHz * delay);
      }
    }
  }

  return { real, imaginary, carrierPower, meanPower: Math.max(0, meanPower), delaysSec };
}
