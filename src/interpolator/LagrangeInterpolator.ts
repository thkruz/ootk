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

import { EpochUTC } from '../time/EpochUTC';
import { EpochWindow } from '../time/EpochWindow';
import { J2000 } from '../coordinate/J2000';
import { Kilometers, KilometersPerSecond, Seconds } from '../types/types';
import { Vector3D } from '../operations/Vector3D';
import { StateInterpolator } from './StateInterpolator';

export class LagrangeInterpolator extends StateInterpolator {
  private readonly t_: Float64Array;
  private readonly x_: Float64Array;
  private readonly y_: Float64Array;
  private readonly z_: Float64Array;
  private readonly order: number;
  private outputWindow_?: EpochWindow;

  constructor(t: Float64Array, x: Float64Array, y: Float64Array, z: Float64Array, order = 10) {
    super();
    this.t_ = t;
    this.x_ = x;
    this.y_ = y;
    this.z_ = z;
    if (!Number.isInteger(order) || order < 1) {
      throw new RangeError('Lagrange sample count must be a positive integer');
    }
    if (!t.length || x.length !== t.length || y.length !== t.length || z.length !== t.length) {
      throw new RangeError('Lagrange time and position arrays must have the same nonzero length');
    }
    this.order = Math.min(order, t.length);
  }

  /**
   * Creates a LagrangeInterpolator from an array of J2000 ephemeris data.
   * Uses positions only. Returned velocities differentiate the position polynomial,
   * including at input epochs. Check velocity accuracy at both endpoints, where
   * the fit is one-sided and especially sensitive to sample spacing.
   * For two or more points per fit, positions are continuous across window
   * changes at knots. Derivatives can jump there. A single point defines
   * a constant polynomial with zero derivative.
   * @param ephemeris - The array of J2000 ephemeris data.
   * @param order - Maximum samples per polynomial (default 10), capped at the available count.
   * @param outputWindow Limit interpolation to this interval when boundary samples are included.
   * @returns A new LagrangeInterpolator instance.
   */
  static fromEphemeris(ephemeris: J2000[], order = 10, outputWindow?: EpochWindow): LagrangeInterpolator {
    const k = ephemeris.length;
    const t = new Float64Array(k);
    const x = new Float64Array(k);
    const y = new Float64Array(k);
    const z = new Float64Array(k);

    for (let i = 0; i < k; i++) {
      const state = ephemeris[i];

      t[i] = state.epoch.posix;
      x[i] = state.position.x;
      y[i] = state.position.y;
      z[i] = state.position.z;
    }

    const result = new LagrangeInterpolator(t, x, y, z, order);

    if (outputWindow) {
      const start = Math.max(t[0], outputWindow.start.posix) as Seconds;
      const end = Math.min(t[k - 1], outputWindow.end.posix) as Seconds;

      result.outputWindow_ = new EpochWindow(new EpochUTC(start), new EpochUTC(end));
    }

    return result;
  }

  get sizeBytes(): number {
    return (64 * 4 * this.t_.length) / 8;
  }

  interpolate(epoch: EpochUTC): J2000 | null {
    if (!this.inWindow(epoch)) {
      return null;
    }
    const posix = epoch.posix;
    const subDex = this.slice_(posix);
    const start = subDex.left;
    const stop = subDex.right;
    const ts = this.t_.subarray(start, stop);
    const xs = this.x_.subarray(start, stop);
    const ys = this.y_.subarray(start, stop);
    const zs = this.z_.subarray(start, stop);
    const position = new Vector3D(
      LagrangeInterpolator.position_(ts, xs, posix) as Kilometers,
      LagrangeInterpolator.position_(ts, ys, posix) as Kilometers,
      LagrangeInterpolator.position_(ts, zs, posix) as Kilometers,
    );
    const velocity = new Vector3D(
      LagrangeInterpolator.velocity_(ts, xs, posix) as KilometersPerSecond,
      LagrangeInterpolator.velocity_(ts, ys, posix) as KilometersPerSecond,
      LagrangeInterpolator.velocity_(ts, zs, posix) as KilometersPerSecond,
    );

    return new J2000(epoch, position, velocity);
  }

  private static position_(xs: Float64Array, ys: Float64Array, x: number): number {
    const k = xs.length;
    let result = 0.0;

    for (let j = 0; j < k; j++) {
      let product = ys[j];

      for (let m = 0; m < k; m++) {
        if (j === m) {
          continue;
        }
        product *= (x - xs[m]) / (xs[j] - xs[m]);
      }
      result += product;
    }

    return result;
  }

  private static velocity_(xs: Float64Array, ys: Float64Array, x: number): number {
    const k = xs.length;
    let result = 0.0;

    for (let j = 0; j < k; j++) {
      let total = 0.0;

      for (let i = 0; i < k; i++) {
        if (i === j) {
          continue;
        }
        let product = 1 / (xs[j] - xs[i]);

        for (let m = 0; m < k; m++) {
          if (m === i || m === j) {
            continue;
          }
          product *= (x - xs[m]) / (xs[j] - xs[m]);
        }
        total += product;
      }
      result += ys[j] * total;
    }

    return result;
  }

  private slice_(posix: number): { left: number; right: number } {
    const n = this.t_.length;

    if (this.order === n) {
      return { left: 0, right: n };
    }

    // Find the first sample strictly after the query. Switch polynomials
    // at shared knots, where both positions agree, never at a midpoint.
    let lo = 0;
    let hi = n;

    while (lo < hi) {
      const mid = (lo + hi) >> 1;

      if (this.t_[mid] <= posix) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }

    // Balanced around the interval, with the extra point on the past side for odd counts.
    const left = Math.max(0, Math.min(n - this.order, lo - Math.ceil(this.order / 2)));

    return { left, right: left + this.order };
  }

  window(): EpochWindow {
    if (this.outputWindow_) {
      return new EpochWindow(this.outputWindow_.start, this.outputWindow_.end);
    }

    return new EpochWindow(new EpochUTC(this.t_[0] as Seconds), new EpochUTC(this.t_[this.t_.length - 1] as Seconds));
  }
}
