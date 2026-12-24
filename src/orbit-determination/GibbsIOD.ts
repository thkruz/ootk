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

import { OrbitDeterminationError } from '../errors';
import { ForceModel } from '../force/ForceModel';
import { DEG2RAD, halfPi } from '../utils/constants';
import { Earth } from '../body/Earth';
import { EpochUTC } from '../time/EpochUTC';
import { J2000 } from '../coordinate/J2000';
import { Kilometers, KilometersPerSecond, Radians } from '../types/types';
import { Vector3D } from '../operations/Vector3D';
import { RungeKutta89Propagator } from '../propagator/RungeKutta89Propagator';

/**
 * Gibbs 3-position inital orbit determination.
 */
export class GibbsIOD {
  constructor(public mu: number = Earth.mu) {
    // Nothing to do here.
  }

  /** Abort solve if position plane exceeds this value. */
  private static readonly coplanarThreshold_: Radians = (5.0 * DEG2RAD) as Radians;

  /**
   * Attempt to create a state estimate from three inertial position vectors.
   *
   * Throws an error if r1 lies more than 5 deg from the plane of r2 and r3, or if r2 and r3
   * are collinear.
   * @param r1 Position vector 1.
   * @param r2 Position vector 2.
   * @param r3 Position vector 3.
   * @param t2 Time of position 2.
   * @param t3 Time of position 3.
   * @returns State estimate at time t2.
   */
  solve(
    r1: Vector3D<Kilometers>,
    r2: Vector3D<Kilometers>,
    r3: Vector3D<Kilometers>,
    t2: EpochUTC,
    t3: EpochUTC,
  ): J2000 {
    /*
     * Coplanarity angle of r1 from the r2/r3 plane (Vallado, 4th ed., Algorithm 54):
     * alpha = 90 deg - acos(r1 . (r2 x r3) / (|r1| |r2 x r3|)). The cross product must be
     * normalised; r2hat x r3hat alone has magnitude sin(theta23) and understates alpha.
     */
    const z23 = r2.cross(r3);
    const z23m = z23.magnitude();

    if (z23m === 0) {
      throw new OrbitDeterminationError('Positions 2 and 3 are collinear; the orbit plane is undefined', 'Gibbs');
    }
    const num = Math.max(-1, Math.min(1, r1.dot(z23) / (r1.magnitude() * z23m)));
    const alpha = halfPi - Math.acos(num);

    if (Math.abs(alpha) > GibbsIOD.coplanarThreshold_) {
      throw new OrbitDeterminationError('Orbits are not coplanar', 'Gibbs');
    }

    const r1m = r1.magnitude();
    const r2m = r2.magnitude();
    const r3m = r3.magnitude();

    // Center Gibbs' D, N and S on r2 so short arcs do not subtract large cross products.
    const u = r1.subtract(r2);
    const w = r3.subtract(r2);
    // Factor the difference of squared radii to retain small radial changes.
    const dr1 = (u.dot(r1.add(r2)) / (r1m + r2m)) as Kilometers;
    const dr3 = (w.dot(r3.add(r2)) / (r3m + r2m)) as Kilometers;
    const d = w.cross(u);
    const n = d.scale(r2m).add(r2.cross(w).scale(dr1)).add(u.cross(r2).scale(dr3));
    const b = d.cross(r2);
    const s = w.scale(dr1).subtract(u.scale(dr3));

    const nm = n.magnitude();
    const dm = d.magnitude();

    const vm = Math.sqrt(this.mu / (nm * dm)) as KilometersPerSecond;
    const vlEci = b.scale((vm / r2m) as KilometersPerSecond).add(s.scale(vm));

    const pv = new J2000(t2, r2, vlEci);

    const forceModel = new ForceModel().setGravity(this.mu);
    const orbit = new RungeKutta89Propagator(pv, forceModel);

    const pv2 = new J2000(t2, r2, vlEci.negate());
    const orbit2 = new RungeKutta89Propagator(pv2, forceModel);

    const estP3 = orbit.propagate(t3).position;
    const dist = estP3.subtract(r3).magnitude();
    const estP3b = orbit2.propagate(t3).position;
    const dist2 = estP3b.subtract(r3).magnitude();

    if (dist <= dist2) {
      orbit.reset();

      return orbit.propagate(t2);
    }
    orbit2.reset();

    return orbit2.propagate(t2);
  }
}
