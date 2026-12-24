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
import { earthShapiroDelay } from './Shapiro';
import { klobucharDelay, type KlobucharModel } from './Ionosphere';

/** Ground station inputs for radio links. Earth gravity is included by default. */
export interface SignalOptions {
  /** Set false for comparisons with a purely geometric reference. */
  shapiro?: boolean;
  weather?: StationWeather;
  /** Supply decoded GPS coefficients and a common carrier frequency for the link. */
  ionosphere?: Omit<KlobucharModel, 'mode'>;
}

export function signalOptions(input: SignalOptions | StationWeather): SignalOptions {
  return 'pressurePa' in input ? { weather: input } : input;
}

// Project both positions in the local axes at the station event. The two
// velocities refer to their physical events before light-time differentiation.
function pathCorrection(
  receiver: J2000, emitter: J2000, options: SignalOptions, uplink: boolean,
) {
  const { weather, ionosphere } = options;
  const gravity = options.shapiro === false ? null : earthShapiroDelay(receiver, emitter);
  const path = {
    length: gravity?.length ?? 0,
    rate: gravity?.rate ?? 0,
    emitterRate: gravity?.emitterRate ?? 0,
    ionLength: 0, ionRate: 0, ionEmitterRate: 0,
  };

  if (!weather && !ionosphere) {
    return path;
  }
  const site = uplink ? emitter : receiver;
  const target = uplink ? receiver : emitter;
  const local = RAE.fromStateVector(new J2000(site.epoch, target.position, target.velocity), site, true);
  const fixed = new J2000(site.epoch, target.position, Vector3D.origin as Vector3D<KilometersPerSecond>);
  const siteOnly = RAE.fromStateVector(fixed, site, true);
  const siteRate = siteOnly.elRateRad!;
  const both = local.elRateRad!;

  if (weather) {
    const { delayMeters, slopeMetersPerRadian } = troposphericDelay(local.elRad, weather);

    path.length += delayMeters / 1000;
    path.rate += slopeMetersPerRadian * both / 1000;
    path.emitterRate += slopeMetersPerRadian * (uplink ? siteRate : both - siteRate) / 1000;
  }
  if (ionosphere) {
    const geo = site.toITRF().toGeodetic();
    const ion = klobucharDelay(site.epoch, geo.lat, geo.lon, local.elRad, local.azRad, { ...ionosphere, mode: 'group' });
    const angular = (pointing: RAE) => ion.elevationMetersPerRadian * pointing.elRateRad! +
      ion.azimuthMetersPerRadian * pointing.azRateRad!;
    // The explicit GPS-time derivative belongs to the ground event only.
    const siteTerm = ion.timeMetersPerSecond + angular(siteOnly);
    const total = ion.timeMetersPerSecond + angular(local);

    path.ionLength = ion.delayMeters / 1000;
    path.ionRate = total / 1000;
    path.ionEmitterRate = (uplink ? siteTerm : total - siteTerm) / 1000;
    path.length += path.ionLength;
    path.rate += path.ionRate;
    path.emitterRate += path.ionEmitterRate;
  }

  return path;
}

/** Internal propagation leg. Anchor both radar legs to the final reception epoch. */
export function solveSignalLeg(
  receiver: J2000, emitterAt: (epoch: EpochUTC) => J2000 | null,
  reception = receiver.epoch, offset = 0 as Seconds, options: SignalOptions = {}, uplink = false,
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
    const correction = pathCorrection(receiver, new J2000(emissionEpoch, position, sample.velocity), options, uplink);
    const range = (delta.magnitude() + correction.length) as Kilometers;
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
      // R = |x_e(t - R/c) - x_r(t)| + excess path in km. Differentiate with respect to t,
      // including the change of emission time as reception advances.
      const u = delta.normalize();
      const emitter = new J2000(emissionEpoch, position, velocity);
      const path = velocity === sample.velocity ? correction : pathCorrection(receiver, emitter, options, uplink);
      const simultaneousRate = u.dot(velocity.subtract(receiver.velocity)) + path.rate;
      const emitterRate = u.dot(velocity) + path.emitterRate;
      const rangeRate = simultaneousRate / (1 + emitterRate / cKmPerSec);
      const emissionRate = 1 - rangeRate / cKmPerSec;
      // Code and phase follow the same events. The ionosphere delays the
      // envelope but advances the carrier by the same first-order amount.
      const carrierLightTime = (next - 2 * path.ionLength / cKmPerSec) as Seconds;
      const carrierRate = rangeRate - 2 * (path.ionRate - path.ionEmitterRate * rangeRate / cKmPerSec);
      const dopplerFactor = 1 - carrierRate / cKmPerSec;
      const apparentState = new J2000(receiver.epoch, position, velocity.scale(emissionRate as KilometersPerSecond));

      return {
        lightTime: next as Seconds, emitter, apparentState, range,
        rangeRate: rangeRate as KilometersPerSecond, dopplerFactor, emissionRate, carrierLightTime, carrierRate,
      };
    }
    if (reception.roll(-(offset + next) as Seconds).posix !== emissionEpoch.posix) {
      previous = sample;
    }
    delay = next;
  }

  throw new PropagationError('Signal light time did not converge');
}
