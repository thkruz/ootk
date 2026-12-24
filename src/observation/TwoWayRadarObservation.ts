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

import type { J2000 } from '../coordinate/J2000';
import type { EpochUTC } from '../time/EpochUTC';
import type { Kilometers, KilometersPerSecond, Seconds } from '../types/types';
import { cKmPerSec } from '../utils/constants';
import type { StationWeather } from './Atmosphere';
import { RAE } from './RAE';
import { solveSignalLeg, signalOptions, type SignalOptions } from './signalLeg';

export interface TwoWayRadarObservation {
  transmissionEpoch: EpochUTC;
  bounceEpoch: EpochUTC;
  receptionEpoch: EpochUTC;
  /** Travel times in seconds. Use these instead of differencing rounded epoch timestamps. */
  uplinkLightTime: Seconds;
  downlinkLightTime: Seconds;
  lightTime: Seconds;
  /** Phase path divided by c for coherent Doppler when the ionosphere is modeled. */
  carrierLightTime?: Seconds;
  carrierFrequencyHz?: number;
  /** Half the round-trip path length in km. */
  range: Kilometers;
  /** Derivative of range with respect to reception time in km/s, positive for recession. */
  rangeRate: KilometersPerSecond;
  /** Received echo frequency divided by transmitted frequency for a coherent reflection. */
  dopplerFactor: number;
  /** Radar range and rate with pointing angles and angular rates from the arriving ray. */
  rae: RAE;
}

/**
 * Predict a monostatic radar echo with instantaneous reflection.
 * Supply the station at reception, the target trajectory and the same station's
 * trajectory at earlier epochs. All states must use the same J2000 axes.
 * Callbacks may be queried out of order and must be smooth near emission.
 * Excludes hardware and clock delays.
 * Use the returned range and rate as radar observables. Combining the averaged
 * range with the arrival direction does not reconstruct the physical bounce state.
 *
 * Supply local station weather to include neutral-atmosphere radio delay.
 * With weather, range and Doppler include the atmosphere. Angles remain
 * geometric. Assumes a fixed ground station, constant weather and visible rays.
 * Includes Earth Shapiro delay by default. Supply { shapiro: false } for
 * flat-space light time. With ionospheric coefficients, range uses group
 * delay and Doppler uses carrier phase at the specified frequency.
 *
 * @example
 * const echo = twoWayRadarObservation(stationAt(reception), (t) => orbit.interpolate(t), stationAt);
 * const receivedHz = transmittedHz * echo.dopplerFactor;
 */
export function twoWayRadarObservation(
  receiver: J2000, targetAt: (epoch: EpochUTC) => J2000 | null, stationAt: (epoch: EpochUTC) => J2000 | null,
  input: StationWeather | SignalOptions = {},
): TwoWayRadarObservation {
  const options = signalOptions(input);
  const down = solveSignalLeg(receiver, targetAt, receiver.epoch, 0 as Seconds, options);
  // The bounce is the uplink reception. Use its physical velocity, not its
  // apparent velocity, and retain both delays relative to the same clock.
  const up = solveSignalLeg(down.emitter, stationAt, receiver.epoch, down.lightTime, options, true);
  const lightTime = (up.lightTime + down.lightTime) as Seconds;
  const range = (0.5 * cKmPerSec * lightTime) as Kilometers;
  // dt_bounce / dt_receive equals the downlink emission time derivative. Chain the
  // uplink rate through it without subtracting two near-unity frequencies.
  const rangeRate = (0.5 * (down.rangeRate + down.emissionRate * up.rangeRate)) as KilometersPerSecond;
  const carrierRate = down.carrierRate + down.emissionRate * up.carrierRate;
  const pointing = RAE.fromStateVector(down.apparentState, receiver, true);

  return {
    transmissionEpoch: up.emitter.epoch,
    bounceEpoch: down.emitter.epoch,
    receptionEpoch: receiver.epoch,
    uplinkLightTime: up.lightTime,
    downlinkLightTime: down.lightTime,
    lightTime, range, rangeRate,
    dopplerFactor: 1 - carrierRate / cKmPerSec,
    ...(options.ionosphere && {
      carrierLightTime: (down.carrierLightTime + up.carrierLightTime) as Seconds,
      carrierFrequencyHz: options.ionosphere.frequencyHz,
    }),
    rae: new RAE(receiver.epoch, range, pointing.azRad, pointing.elRad, rangeRate, pointing.azRateRad, pointing.elRateRad),
  };
}
