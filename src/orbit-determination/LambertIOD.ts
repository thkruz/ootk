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

import { Earth } from '../body/Earth';
import { EpochUTC } from '../time/EpochUTC';
import { J2000 } from '../coordinate/J2000';
import { Kilometers, KilometersPerSecond, Radians } from '../types/types';
import { Vector3D } from '../operations/Vector3D';

// / Lambert two-position and time initial orbit determination.
export class LambertIOD {
  constructor(public mu: number = Earth.mu) {
    // Nothing to do here.
  }

  /**
   * Try to guess the short path argument given an [interceptor] and
   * [target] state.
   * @param interceptor Interceptor
   * @param target Target
   * @returns True if the short path should be used, false otherwise.
   */
  static useShortPath(interceptor: J2000, target: J2000): boolean {
    const transN = interceptor.position.cross(target.position);
    const h = interceptor.position.cross(interceptor.velocity);

    return h.dot(transN) >= 0;
  }


  // Lancaster-Blanchard time in units of sqrt(s^3 / 2), where s is the semiperimeter.
  private static timeOfFlight_(x: number, lambda: number, y: number, m: number, chordRatio: number): number {
    const u = (1 - x) * (1 + x);

    // Battin's series avoids the difference of nearly equal angles on short arcs.
    // Rationalize y - lambda*x using 1 - lambda² = chord/s. Here |z| <= 0.1.
    if (m === 0 && lambda >= 0.8 && x >= 0) {
      const eta = chordRatio / (y + lambda * x);
      const z = (chordRatio / (1 + lambda) - x * eta) / 2;
      let sum = 1;
      let term = 1;

      // Gauss hypergeometric function 2F1(3, 1, 5/2, z).
      for (let k = 0; k < 24; k++) {
        term *= (k + 3) * z / (k + 2.5);
        sum += term;
        if (Math.abs(term) <= Number.EPSILON) {
          break;
        }
      }

      return eta * (2 * lambda + 2 / 3 * eta * eta * sum);
    }

    // Expand the zero-turn parabolic limit to avoid subtracting nearly equal angles.
    if (m === 0 && x > 0 && Math.abs(u) < 1e-3) {
      const series = (z: number): number => 2 / 3 + z * (1 / 5 + z * (3 / 28 + z * (5 / 72 + z * 35 / 704)));

      return series(u) - lambda ** 3 * series(lambda * lambda * u);
    }

    const h = Math.sqrt(Math.abs(u));
    const psi = u > 0
      ? Math.acos(x) - Math.atan2(lambda * h, y) + m * Math.PI
      : Math.asinh(h) - Math.asinh(lambda * h);

    return (psi / h - x + lambda * y) / u;
  }

  private static findRoot_(
    lambda: number, chordRatio: number, m: number, target: number, upperBranch: boolean,
  ): number {
    const y = (x: number): number => Math.hypot(Math.sqrt(chordRatio), lambda * x);
    const time = (x: number): number => LambertIOD.timeOfFlight_(x, lambda, y(x), m, chordRatio);
    let lo = -1;
    let hi = 1;

    if (m > 0) {
      // Split at the minimum, where (1 - x^2) dT/dx vanishes. Both roots can be positive.
      let a = 0;
      let b = 1;

      for (let i = 0; i < 52; i++) {
        const x = (a + b) / 2;
        const slope = 3 * x * time(x) - 2 + 2 * lambda ** 3 * x / y(x);

        if (slope < 0) {
          a = x;
        } else {
          b = x;
        }
      }

      const minimum = (a + b) / 2;
      const gap = time(minimum) - target;

      if (Math.abs(gap) <= 8 * Number.EPSILON * target) {
        return minimum;
      }
      if (gap > 0) {
        return NaN;
      }
      if (upperBranch) {
        lo = minimum;
      } else {
        hi = minimum;
      }
    } else {
      // The zero-turn curve decreases through the parabolic point into hyperbolic transfers.
      while (time(hi) > target && hi < Number.MAX_SAFE_INTEGER) {
        hi *= 2;
      }
    }

    for (let i = 0; i < 80; i++) {
      const x = (lo + hi) / 2;
      const residual = time(x) - target;

      if (Math.abs(residual) <= 4 * Number.EPSILON * target) {
        return x;
      }
      if (x === lo || x === hi) {
        return Math.abs(residual) <= 1e-12 * target ? x : NaN;
      }
      if ((residual < 0) === upperBranch) {
        lo = x;
      } else {
        hi = x;
      }
    }

    return NaN;
  }

  /**
   * Attempt to solve the departure velocity [v1] given radii [r1] and [r2], sweep angle
   * [dth] _(rad)_, time of flight [tau] and number of complete revolutions [mRev]. All
   * inputs and outputs are canonical: lengths in units of the larger radius r, time in
   * units of r / sqrt(mu / r), velocity in units of sqrt(mu / r).
   *
   * A transfer with |mRev| >= 1 complete revolutions has two solutions for the same time of
   * flight (the two branches of the Lancaster-Blanchard x variable). The sign of [mRev]
   * selects the branch: a positive value gives the branch this solver has always returned
   * (larger x for a short-way sweep, smaller x for a long-way sweep), a negative value gives the
   * other branch. mRev = 0 has a single solution and the sign is irrelevant.
   * @param r1 Radius 1 (canonical)
   * @param r2 Radius 2 (canonical)
   * @param dth Sweep angle in radians, in (0, 2 pi); above pi is the long way
   * @param tau Time of flight (canonical)
   * @param mRev Number of complete revolutions; its sign selects the multi-revolution branch
   * @param v1 Output departure velocity [radial, transverse] (canonical)
   * @returns True if successful, false otherwise.
   */
  static solve(r1: number, r2: number, dth: number, tau: number, mRev: number, v1: Float64Array): boolean {
    if (![r1, r2, dth, tau].every(Number.isFinite) || r1 <= 0 || r2 <= 0 || tau === 0 ||
      dth <= 0 || dth >= 2 * Math.PI || !Number.isSafeInteger(mRev) || v1.length < 2) {
      return false;
    }

    // The cosine law loses the entire chord for nearly coincident endpoints.
    const product = Math.sqrt(r1 * r2);
    const lateral = 2 * product * Math.sin(dth / 2);
    const chord = Math.hypot(r1 - r2, lateral);
    const s = (r1 + r2 + chord) / 2;
    const lambda = product * Math.cos(dth / 2) / s;
    const target = Math.abs(tau) * Math.sqrt(2 / s ** 3);
    const upperBranch = mRev !== 0 && (mRev > 0) === (dth < Math.PI);
    const x = LambertIOD.findRoot_(lambda, chord / s, Math.abs(mRev), target, upperBranch);

    // Reconstruct directly in radial and transverse components. Computing sigma from
    // lateral/chord avoids loss of precision when the chord is almost radial.
    const y = Math.hypot(Math.sqrt(chord / s), lambda * x);
    const rho = (r1 - r2) / chord;
    const sigma = lateral / chord;
    const scale = Math.sqrt(s / 2) / r1;
    const vr1 = scale * (lambda * y - x - rho * (lambda * y + x));
    const vt1 = scale * sigma * (y + lambda * x);

    if (!Number.isFinite(vr1) || !Number.isFinite(vt1)) {
      return false;
    }

    v1[0] = vr1;
    v1[1] = vt1;

    return true;
  }

  /**
   * Estimate the J2000 state at [t1] of an orbit that passes through [p1] _(km)_ at [t1]
   * and [p2] _(km)_ at [t2] (two-body Lambert problem).
   *
   * `shortWay` selects the transfer angle, not the sense of motion: `true` sweeps the angle
   * between p1 and p2 that is below 180 deg, `false` sweeps 360 deg minus that angle. The
   * orbit normal is p1 x p2 for the short way and its opposite for the long way, so a
   * retrograde transfer is obtained by choosing the sweep that matches the desired motion
   * (see {@link LambertIOD.useShortPath}). This option was named `posigrade` before ootk 8.
   * @param p1 Position vector 1 (km)
   * @param p2 Position vector 2 (km)
   * @param t1 Epoch 1
   * @param t2 Epoch 2
   * @param root0 Optional parameters
   * @param root0.shortWay True for the transfer angle below 180 deg, false for the long way (default: true)
   * @param root0.nRev Number of complete revolutions (default: 0). For nRev != 0 the sign selects
   *   one of the two multi-revolution solutions; see {@link LambertIOD.solve}.
   * @returns A [J2000] state at t1 with the departure velocity (km/s), or null if the solver fails.
   */
  estimate(
    p1: Vector3D<Kilometers>,
    p2: Vector3D<Kilometers>,
    t1: EpochUTC,
    t2: EpochUTC,
    { shortWay = true, nRev = 0 }: { shortWay?: boolean; nRev?: number } = {},
  ): J2000 | null {
    const r1 = p1.magnitude();
    const r2 = p2.magnitude();
    const tof = t2.difference(t1);

    const r = Math.max(r1, r2);
    const v = Math.sqrt(this.mu / r);
    const t = r / v;

    const pn = p1.cross(p2);

    // Collinear endpoints do not determine a transfer plane.
    if (pn.magnitude() === 0) {
      return null;
    }

    let dth = p1.angle(p2);

    if (!shortWay) {
      dth = 2 * Math.PI - dth as Radians;
    }

    const vDep = new Float64Array(2);
    const exitFlag = LambertIOD.solve(r1 / r, r2 / r, dth, tof / t, nRev, vDep);

    if (exitFlag) {
      const pt = pn.cross(p1);
      let rt = pt.magnitude();

      if (!shortWay) {
        rt = -rt as Kilometers;
      }
      const vel1 = p1.scale((v * vDep[0]) / r1).add(pt.scale((v * vDep[1]) / rt)) as Vector3D<KilometersPerSecond>;

      return Number.isFinite(vel1.magnitude()) ? new J2000(t1, p1, vel1) : null;
    }

    return null;
  }
}
