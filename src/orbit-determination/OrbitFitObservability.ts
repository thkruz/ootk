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
import type { J2000 } from '../coordinate/J2000';
import type { StateCovariance } from '../covariance/StateCovariance';

/**
 * Local diagnostics at the fit epoch, independent of the solver's stopping test.
 * Formal uncertainties assume the supplied measurement weights are correct.
 * They do not capture systematic errors or alternate nonlinear solutions.
 * A null sigma indicates a nonpositive or nonfinite variance in that block.
 */
export class OrbitFitObservability {
  /** Root sum of the three position variances in the inverse weighted normal matrix, km. */
  readonly positionSigmaKm: number | null;

  /** Root sum of the three velocity variances, km/s. */
  readonly velocitySigmaKmPerSec: number | null;

  /** True for invalid variances or a formal uncertainty at least as large as the radius or speed. */
  readonly weaklyConstrained: boolean;

  /** Geocentric two-body energy in km²/s² using Earth.mu. Positive values indicate escape. */
  readonly specificEnergyKm2PerSec2: number;

  /** Displacement from the propagated initial estimate, absent for results constructed without a seed. */
  readonly seedDisplacementKm?: number;

  /** Speed of the vector difference from the propagated initial velocity. */
  readonly seedVelocityChangeKmPerSec?: number;

  constructor(state: J2000, covariance: StateCovariance, seedAtEpoch?: J2000) {
    const p = covariance.matrix.elements;
    const radius = state.position.magnitude();
    const speed = state.velocity.magnitude();
    const sigma = (i: number) => {
      const variances = [p[i][i], p[i + 1][i + 1], p[i + 2][i + 2]];

      return variances.every((v) => v > 0 && Number.isFinite(v)) ? Math.hypot(...variances.map(Math.sqrt)) : null;
    };

    this.positionSigmaKm = sigma(0);
    this.velocitySigmaKmPerSec = sigma(3);
    this.weaklyConstrained = this.positionSigmaKm === null || this.velocitySigmaKmPerSec === null ||
      this.positionSigmaKm >= radius || this.velocitySigmaKmPerSec >= speed;
    this.specificEnergyKm2PerSec2 = 0.5 * speed * speed - Earth.mu / radius;
    if (seedAtEpoch) {
      this.seedDisplacementKm = state.position.subtract(seedAtEpoch.position).magnitude();
      this.seedVelocityChangeKmPerSec = state.velocity.subtract(seedAtEpoch.velocity).magnitude();
    }
  }
}
