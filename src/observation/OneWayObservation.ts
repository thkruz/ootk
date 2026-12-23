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

import { J2000 } from '../coordinate/J2000';
import { PropagationError, ValidationError } from '../errors';
import type { EpochUTC } from '../time/EpochUTC';
import type { Kilometers, KilometersPerSecond, Seconds } from '../types/types';
import { cKmPerSec } from '../utils/constants';
import { RAE } from './RAE';
import { RadecTopocentric } from './RadecTopocentric';

export interface OneWayObservation {
  /** Seconds of vacuum travel time. More precise than subtracting absolute timestamps. */
  lightTime: Seconds;
  emissionEpoch: EpochUTC;
  /** Emitter position at transmission and its derivative with respect to reception time. */
  apparentState: J2000;
  /** One-way path length in km and its reception-time derivative in km/s. */
  range: Kilometers;
  rangeRate: KilometersPerSecond;
  /** Received frequency divided by transmitted frequency, ignoring clock and relativistic effects. */
  dopplerFactor: number;
  rae: RAE;
  radec: RadecTopocentric;
}

/**
 * Predict a one-way downlink at the receiver's epoch in a common J2000 frame.
 * The trajectory must cover reception and transmission and be smooth near emission.
 * Use a dedicated propagator if evaluating the trajectory changes its cached state.
 * No atmosphere, aberration, transponder delay or relativistic corrections are applied.
 * The returned angles and rates refer to reception. Local angular rates use the
 * instantaneous site axes and include site translation, but no local axis drift
 * from changes in the receiver's geodetic latitude or longitude.
 *
 * @example
 * const downlink = oneWayObservation(site, (t) => ephemeris.interpolate(t));
 * const receivedHz = transmittedHz * downlink.dopplerFactor;
 * const apparent = downlink.rae.toStateVector(site, true);
 */
export function oneWayObservation(
  receiver: J2000, emitterAt: (epoch: EpochUTC) => J2000 | null,
): OneWayObservation {
  const reception = receiver.epoch;
  let delay = 0;
  let previous: J2000 | undefined;

  for (let i = 0; i < 12; i++) {
    const emissionEpoch = reception.roll(-delay as Seconds);
    const sample = emitterAt(emissionEpoch);

    if (!sample || sample.epoch.posix !== emissionEpoch.posix) {
      throw new PropagationError('One-way observation requires an emitter state at the requested epoch');
    }

    // EpochUTC stores absolute seconds. Recover the sub-ULP part of the delay
    // locally instead of allowing timestamp rounding to set the range accuracy.
    const residual = reception.difference(emissionEpoch) - delay;
    const position = sample.position.add(sample.velocity.scale(residual as Kilometers));
    const delta = position.subtract(receiver.position);
    const range = delta.magnitude() as Kilometers;
    const next = range / cKmPerSec;

    if (!(range > 0 && Number.isFinite(range) && sample.velocity.magnitude() < cKmPerSec &&
      receiver.velocity.magnitude() < cKmPerSec)) {
      throw new ValidationError('One-way observation requires finite, separated states with subluminal velocities');
    }
    if (Math.abs(next - delay) <= 1e-14) {
      // Use the last distinct trajectory samples to interpolate velocity over
      // the same tiny time remainder. No additional trajectory query is needed.
      let velocity = sample.velocity;

      if (previous) {
        const dt = emissionEpoch.difference(previous.epoch);

        velocity = velocity.add(velocity.subtract(previous.velocity).scale(residual / dt as KilometersPerSecond));
      }
      // R = |x_e(t - R/c) - x_r(t)|. Differentiate with respect to t,
      // including the change of emission time as reception advances.
      const u = delta.normalize();
      const rangeRate = u.dot(velocity.subtract(receiver.velocity)) / (1 + u.dot(velocity) / cKmPerSec);
      const dopplerFactor = 1 - rangeRate / cKmPerSec;
      const apparentState = new J2000(reception, position, velocity.scale(dopplerFactor as KilometersPerSecond));

      return {
        lightTime: next as Seconds, emissionEpoch, apparentState, range,
        rangeRate: rangeRate as KilometersPerSecond, dopplerFactor,
        rae: RAE.fromStateVector(apparentState, receiver, true),
        radec: RadecTopocentric.fromStateVector(apparentState, receiver),
      };
    }
    if (reception.roll(-next as Seconds).posix !== emissionEpoch.posix) {
      previous = sample;
    }
    delay = next;
  }

  throw new PropagationError('One-way light time did not converge');
}
