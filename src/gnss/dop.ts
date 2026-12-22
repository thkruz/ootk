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

/** A look direction to a satellite in the local topocentric frame (degrees). */
export interface GnssLookAngle {
  /** Azimuth in degrees, clockwise from true north. */
  az: number;
  /** Elevation in degrees above the local horizon. */
  el: number;
}

/** Dilution of precision values. All are dimensionless. */
export interface DilutionOfPrecision {
  /** Geometric DOP, sqrt(D11 + D22 + D33 + D44). */
  gdop: number;
  /** Position DOP, sqrt(D11 + D22 + D33). */
  pdop: number;
  /** Horizontal DOP, sqrt(D11 + D22). */
  hdop: number;
  /** Vertical DOP, sqrt(D33). */
  vdop: number;
  /** Time DOP, sqrt(D44), in range-equivalent units (see {@link DopOptions.tdopInSeconds}). */
  tdop: number;
}

/** Options for {@link calculateDop}. */
export interface DopOptions {
  /**
   * When true, TDOP is returned in seconds per metre of UERE, sqrt(D44) / c, which is the
   * definition of Kaplan and Hegarty (2nd ed., Eq. 7.53, p. 328). When false (default) TDOP is the
   * range-equivalent sqrt(D44) that the same text gives as the simpler alternative form in the
   * parenthetical following Eq. 7.53 (the common textbook definition).
   */
  tdopInSeconds?: boolean;
}

/**
 * Sentinel returned by {@link calculateDop} when fewer than four satellites are supplied or the
 * geometry is singular (the satellite unit vectors, with the clock column, are rank deficient).
 * Every field of the result is `Infinity`.
 */
export const SINGULAR_DOP: Readonly<DilutionOfPrecision> = Object.freeze({
  gdop: Infinity,
  pdop: Infinity,
  hdop: Infinity,
  vdop: Infinity,
  tdop: Infinity,
});

const SPEED_OF_LIGHT_M_S = 299792458;

/**
 * Dilution of precision for a set of satellites, from their look angles.
 *
 * Formulation (Kaplan and Hegarty, Understanding GPS: Principles and Applications, 2nd ed., 2006,
 * Section 7.3.1, Eqs. 7.31 and 7.42 to 7.53, pp. 324 to 328): each row of the geometry matrix H is
 * the unit line-of-sight vector from the user to a satellite in local east, north, up axes, with a
 * 1 in the clock column, `[sin(az)cos(el), cos(az)cos(el), sin(el), 1]`. With D = (H^T H)^-1:
 * GDOP = sqrt(D11 + D22 + D33 + D44), PDOP = sqrt(D11 + D22 + D33), HDOP = sqrt(D11 + D22),
 * VDOP = sqrt(D33), TDOP = sqrt(D44).
 *
 * No elevation mask is applied here; pass only the satellites that contribute to the solution.
 * Negative elevations are accepted (the regular-tetrahedron optimum needs them).
 *
 * @param lookAngles - Azimuth and elevation of each satellite, degrees.
 * @param options - See {@link DopOptions}.
 * @returns The DOP values, or {@link SINGULAR_DOP} (all `Infinity`) for fewer than four satellites
 * or singular geometry (for example four satellites on one great circle through the zenith).
 * @throws ValidationError if any angle is not finite.
 */
export function calculateDop(lookAngles: readonly GnssLookAngle[], options: DopOptions = {}): DilutionOfPrecision {
  for (const la of lookAngles) {
    if (!Number.isFinite(la.az) || !Number.isFinite(la.el)) {
      throw new ValidationError('Look angles must be finite', 'lookAngles', la);
    }
  }

  if (lookAngles.length < 4) {
    return { ...SINGULAR_DOP };
  }

  // Fold each line of sight into the upper triangular QR factor with Givens
  // rotations. Forming H^T H first squares the condition number, which can
  // make a small elevation spread indistinguishable from exact rank loss.
  const r = Array.from({ length: 4 }, () => [0, 0, 0, 0]);

  for (const { az, el } of lookAngles) {
    const azR = (az * Math.PI) / 180;
    const elR = (el * Math.PI) / 180;
    const row = [Math.sin(azR) * Math.cos(elR), Math.cos(azR) * Math.cos(elR), Math.sin(elR), 1];

    for (let i = 0; i < 4; i++) {
      if (row[i] === 0) {
        continue;
      }
      const norm = Math.hypot(r[i][i], row[i]);
      const cos = r[i][i] / norm;
      const sin = row[i] / norm;

      r[i][i] = norm;
      for (let j = i + 1; j < 4; j++) {
        const value = r[i][j];

        r[i][j] = cos * value + sin * row[j];
        row[j] = cos * row[j] - sin * value;
      }
    }
  }

  // The clock column has norm sqrt(n), the largest possible column norm.
  const tolerance = 1e-12 * Math.sqrt(lookAngles.length);

  if (r.some((row, i) => row[i] <= tolerance)) {
    return { ...SINGULAR_DOP };
  }

  // D = R^-1 R^-T. Accumulate its diagonal one column of R^-1 at a time.
  const d = [0, 0, 0, 0];
  const x = [0, 0, 0, 0];

  for (let col = 0; col < 4; col++) {
    for (let i = col; i >= 0; i--) {
      let rhs = i === col ? 1 : 0;

      for (let j = i + 1; j <= col; j++) {
        rhs -= r[i][j] * x[j];
      }
      x[i] = rhs / r[i][i];
      d[i] += x[i] * x[i];
    }
  }

  const tdop = Math.sqrt(d[3]);

  return {
    gdop: Math.sqrt(d[0] + d[1] + d[2] + d[3]),
    pdop: Math.sqrt(d[0] + d[1] + d[2]),
    hdop: Math.sqrt(d[0] + d[1]),
    vdop: Math.sqrt(d[2]),
    tdop: options.tdopInSeconds ? tdop / SPEED_OF_LIGHT_M_S : tdop,
  };
}
