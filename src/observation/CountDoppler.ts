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
import type { Seconds } from '../types/types';
import type { OneWayObservation } from './OneWayObservation';
import type { TwoWayRadarObservation } from './TwoWayRadarObservation';

export interface CountDoppler {
  /** Reception interval in seconds. */
  duration: Seconds;
  /** Mean received frequency divided by transmitted frequency. */
  dopplerFactor: number;
  /** Mean received frequency minus transmitted frequency. Positive for approach. */
  shiftHz: number;
  receivedHz: number;
}

type Endpoint = OneWayObservation | TwoWayRadarObservation;

/**
 * Average Doppler over a reception interval for a constant transmitted carrier.
 * Supply two predictions for the same link with matching propagation settings.
 * The endpoint carrier phase includes the full round trip for coherent radar.
 * Use the observation's dopplerFactor instead for an instantaneous ratio.
 *
 * @example
 * const count = countDoppler(startEcho, endEcho, 10e9);
 * const averageShift = count.shiftHz;
 */
export function countDoppler(start: Endpoint, end: Endpoint, transmittedHz: number): CountDoppler {
  if (!(Number.isFinite(transmittedHz) && transmittedHz > 0)) {
    throw new ValidationError('Transmitted frequency must be finite and positive');
  }
  if (('receptionEpoch' in start) !== ('receptionEpoch' in end)) {
    throw new ValidationError('Count endpoints must use the same link type');
  }
  const epoch = (obs: Endpoint) => ('receptionEpoch' in obs ? obs.receptionEpoch : obs.apparentState.epoch);
  const duration = epoch(end).difference(epoch(start));

  if (!(Number.isFinite(duration) && duration > 0)) {
    throw new ValidationError('The count must end after it starts');
  }
  if ((start.carrierLightTime === undefined) !== (end.carrierLightTime === undefined)) {
    throw new ValidationError('Both endpoints must use the same carrier delay model');
  }
  for (const obs of [start, end]) {
    if (obs.carrierFrequencyHz !== undefined && obs.carrierFrequencyHz !== transmittedHz) {
      throw new ValidationError('Observation carrier frequency must match the transmitted frequency');
    }
  }
  // Subtract propagation times directly. Differencing rounded emission epochs
  // or subtracting one from a near-unity frequency ratio loses small shifts.
  const first = start.carrierLightTime ?? start.lightTime;
  const last = end.carrierLightTime ?? end.lightTime;
  const fractionalShift = (first - last) / duration;

  if (!Number.isFinite(fractionalShift) || fractionalShift <= -1) {
    throw new ValidationError('Invalid carrier delays for this count interval');
  }
  const shiftHz = transmittedHz * fractionalShift;

  return { duration, dopplerFactor: 1 + fractionalShift, shiftHz, receivedHz: transmittedHz + shiftHz };
}
