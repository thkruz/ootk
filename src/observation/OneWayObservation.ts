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
import type { EpochUTC } from '../time/EpochUTC';
import type { Kilometers, KilometersPerSecond, Seconds } from '../types/types';
import { solveSignalLeg, signalOptions, type SignalOptions } from './signalLeg';
import type { StationWeather } from './Atmosphere';
import { RAE } from './RAE';
import { RadecTopocentric } from './RadecTopocentric';

export interface OneWayObservation {
  /** Seconds of group travel time. More precise than subtracting absolute timestamps. */
  lightTime: Seconds;
  /** Phase path divided by c for coherent Doppler when the ionosphere is modeled. */
  carrierLightTime?: Seconds;
  carrierFrequencyHz?: number;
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
 * No aberration, clock or transponder corrections are applied.
 * The returned angles and rates refer to reception. Local angular rates use the
 * instantaneous site axes and include site translation, but no local axis drift
 * from changes in the receiver's geodetic latitude or longitude.
 *
 * Supply local station weather to include neutral-atmosphere radio delay.
 * With weather, range and Doppler include the atmosphere. Angles remain
 * geometric. Assumes a fixed ground station, constant weather and visible rays.
 * Includes Earth Shapiro delay by default. Supply { shapiro: false } for
 * flat-space light time. With ionospheric coefficients, range uses group
 * delay and Doppler uses carrier phase at the specified frequency.
 *
 * @example
 * const downlink = oneWayObservation(site, (t) => ephemeris.interpolate(t));
 * const receivedHz = transmittedHz * downlink.dopplerFactor;
 * const apparent = downlink.apparentState;
 */
export function oneWayObservation(
  receiver: J2000, emitterAt: (epoch: EpochUTC) => J2000 | null,
  input: StationWeather | SignalOptions = {},
): OneWayObservation {
  const options = signalOptions(input);
  const { emitter, apparentState, lightTime, range, rangeRate, dopplerFactor, carrierLightTime } =
    solveSignalLeg(receiver, emitterAt, receiver.epoch, 0 as Seconds, options);
  const rae = RAE.fromStateVector(apparentState, receiver, true);
  const radec = RadecTopocentric.fromStateVector(apparentState, receiver);

  if (options.weather || options.ionosphere || options.shapiro !== false) {
    rae.rng = range;
    radec.range = range;
    rae.rngRate = rangeRate;
    radec.rangeRate = rangeRate;
  }

  return {
    lightTime, emissionEpoch: emitter.epoch, apparentState, range, rangeRate, dopplerFactor,
    ...(options.ionosphere && { carrierLightTime, carrierFrequencyHz: options.ionosphere.frequencyHz }),
    rae, radec,
  };
}
