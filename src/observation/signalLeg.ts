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
import { Vector3D } from '../operations/Vector3D';
import { StationWeather, troposphericDelay } from './Atmosphere';
import { RAE } from './RAE';

// The target and site positions belong to different events. Project them
// in the local axes at the station event, using the same inertial basis.
function pathCorrection(
  receiver: J2000, emitter: J2000, weather: StationWeather, uplink: boolean,
) {
  const site = uplink ? emitter : receiver;
  const target = uplink ? receiver : emitter;
  const local = RAE.fromStateVector(new J2000(site.epoch, target.position, target.velocity), site, true);
  const { delayMeters, slopeMetersPerRadian } = troposphericDelay(local.elRad, weather);
  const fixed = new J2000(site.epoch, target.position, Vector3D.origin as Vector3D<KilometersPerSecond>);
  const siteRate = RAE.fromStateVector(fixed, site, true).elRateRad!;
  const both = local.elRateRad!;

  // Hold the target fixed to isolate site translation and Earth rotation.
  // The emitting endpoint is the site only on the uplink.
  return {
    length: delayMeters / 1000,
    rate: slopeMetersPerRadian * both / 1000,
    emitterRate: slopeMetersPerRadian * (uplink ? siteRate : both - siteRate) / 1000,
  };
}

/** Internal propagation leg. Anchor both radar legs to the final reception epoch. */
export function solveSignalLeg(
  receiver: J2000, emitterAt: (epoch: EpochUTC) => J2000 | null,
  reception = receiver.epoch, offset = 0 as Seconds, weather?: StationWeather, uplink = false,
) {
  let delay = 0;
  let previous: J2000 | undefined;

  for (let i = 0; i < 12; i++) {
    const emissionEpoch = reception.roll(-(offset + delay) as Seconds);
    const sample = emitterAt(emissionEpoch);

    if (!sample || sample.epoch.posix !== emissionEpoch.posix) {
      throw new PropagationError('Signal propagation requires an emitter state at the requested epoch');
    }

    // EpochUTC stores absolute seconds. Recover the sub-ULP part of the delay
    // locally instead of allowing timestamp rounding to set the range accuracy.
    const residual = reception.difference(emissionEpoch) - offset - delay;
    const position = sample.position.add(sample.velocity.scale(residual as Kilometers));
    const delta = position.subtract(receiver.position);
    const correction = weather ? pathCorrection(receiver, new J2000(emissionEpoch, position, sample.velocity), weather, uplink) : null;
    const range = (delta.magnitude() + (correction?.length ?? 0)) as Kilometers;
    const next = range / cKmPerSec;

    if (!(range > 0 && Number.isFinite(range) && sample.velocity.magnitude() < cKmPerSec &&
      receiver.velocity.magnitude() < cKmPerSec)) {
      throw new ValidationError('Signal propagation requires finite, separated states with subluminal velocities');
    }
    if (Math.abs(next - delay) <= 1e-14) {
      // Use the last distinct trajectory samples to interpolate velocity over
      // the same tiny time remainder. No additional trajectory query is needed.
      let velocity = sample.velocity;

      if (previous) {
        const dt = emissionEpoch.difference(previous.epoch);

        velocity = velocity.add(velocity.subtract(previous.velocity).scale(residual / dt as KilometersPerSecond));
      }
      // R = |x_e(t - R/c) - x_r(t)| + atmospheric delay in km. Differentiate with respect to t,
      // including the change of emission time as reception advances.
      const u = delta.normalize();
      const emitter = new J2000(emissionEpoch, position, velocity);
      const path = weather ? pathCorrection(receiver, emitter, weather, uplink) : null;
      const simultaneousRate = u.dot(velocity.subtract(receiver.velocity)) + (path?.rate ?? 0);
      const emitterRate = u.dot(velocity) + (path?.emitterRate ?? 0);
      const rangeRate = simultaneousRate / (1 + emitterRate / cKmPerSec);
      const dopplerFactor = 1 - rangeRate / cKmPerSec;
      const apparentState = new J2000(receiver.epoch, position, velocity.scale(dopplerFactor as KilometersPerSecond));

      return {
        lightTime: next as Seconds, emitter, apparentState, range,
        rangeRate: rangeRate as KilometersPerSecond, dopplerFactor,
      };
    }
    if (reception.roll(-(offset + next) as Seconds).posix !== emissionEpoch.posix) {
      previous = sample;
    }
    delay = next;
  }

  throw new PropagationError('Signal light time did not converge');
}
