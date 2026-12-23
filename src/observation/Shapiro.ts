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

import { ITRF, J2000 } from '../coordinate/frames';
import { ValidationError } from '../errors';
import { Vector3D } from '../operations/Vector3D';
import { cKmPerSec, WGS84_A, WGS84_B } from '../utils/constants';

// WGS84 GM in km³/s², independent of the orbit propagator's force model.
const schwarzschildKm = 2 * 398600.4418 / (cKmPerSec * cKmPerSec);

function checkVisibility(receiver: J2000, emitter: J2000): void {
  const a = receiver.position;
  const b = emitter.position;
  const d = b.subtract(a);
  const fraction = Math.min(1, Math.max(0, -a.dot(d) / d.dot(d)));

  // A ray outside the circumscribed sphere also clears the ellipsoid.
  if (Math.hypot(a.x + fraction * d.x, a.y + fraction * d.y, a.z + fraction * d.z) >= WGS84_A) {
    return;
  }

  // Use a single Earth orientation for the chord. Stretch the polar axis
  // to turn WGS84 into a sphere with radius A, then minimize along the ray.
  const pole = ITRF.rotateToJ2000(new Vector3D(0, 0, 1), receiver.epoch);
  const stretch = WGS84_A ** 2 / WGS84_B ** 2 - 1;
  const z = a.dot(pole);
  const dz = d.dot(pole);
  const t = Math.min(1, Math.max(0, -(a.dot(d) + stretch * z * dz) / (d.dot(d) + stretch * dz * dz)));
  const radius = (u: number) => Math.hypot(
    a.x + u * d.x, a.y + u * d.y, a.z + u * d.z, Math.sqrt(stretch) * (z + u * dz),
  );
  const surface = Math.min(WGS84_A, radius(0), radius(1));

  // Allow ground stations down to 1 km below the ellipsoid, but only on
  // rays that stay above their local surface. Allow 1 µm for round-off.
  if (surface < WGS84_A - WGS84_A / WGS84_B - 1e-9 || radius(t) < surface - 1e-9) {
    throw new ValidationError('Shapiro delay requires a path clear of Earth');
  }
}

/**
 * First-order Earth monopole Shapiro excess path for a single visible leg.
 * Positions and velocities are inertial at the respective signal events.
 * Length is in km. Rates in km/s are partial derivatives with respect to
 * endpoint times, and their sum for simultaneous time translation.
 */
export function earthShapiroDelay(receiver: J2000, emitter: J2000): {
  length: number;
  rate: number;
  emitterRate: number;
  receiverRate: number;
} {
  const a = receiver.position;
  const b = emitter.position;
  const d = b.subtract(a);
  const range = d.magnitude();
  const r1 = a.magnitude();
  const r2 = b.magnitude();
  const sum = r1 + r2;

  if (!(range > 0 && sum > range && Number.isFinite(sum))) {
    throw new ValidationError('Shapiro delay requires finite, separated endpoints on a path clear of Earth');
  }
  checkVisibility(receiver, emitter);

  // Differentiate k log((sum + range) / (sum - range)). log1p also
  // preserves short paths where forming the ratio first loses precision.
  const length = schwarzschildKm * Math.log1p(2 * range / (sum - range));
  const scale = 2 * schwarzschildKm / ((sum - range) * (sum + range));
  const receiverRate = scale * (-sum * d.dot(receiver.velocity) / range - range * a.dot(receiver.velocity) / r1);
  const emitterRate = scale * (sum * d.dot(emitter.velocity) / range - range * b.dot(emitter.velocity) / r2);

  if (!Number.isFinite(receiverRate + emitterRate)) {
    throw new ValidationError('Shapiro delay requires finite velocities');
  }

  return { length, rate: receiverRate + emitterRate, emitterRate, receiverRate };
}
