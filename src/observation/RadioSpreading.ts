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
import { radioRefractiveIndex } from './RadioProfile';
import type { RadioPath } from './RadioRay';
import { radialLeg } from './radioRaySolver';

const R = 6370;

export interface RadioSpreading {
  status: 'regular' | 'near-caustic' | 'unresolved';
  /** Signed perpendicular area per unit launch solid angle, negative in free space. */
  jacobianKm2: number | null;
  /** Derivative of ground distance with respect to apparent elevation. */
  rangeSlopeKmPerRad: number | null;
  /** Relative difference of two Richardson estimates. This is a convergence check only. */
  relativeError: number | null;
  /** Flux-equivalent field factor relative to the unobstructed chord. */
  fieldFactor: number | null;
}

/**
 * Local ray tube diagnostic in a lossless spherical atmosphere. No antenna,
 * impedance, absorption, reflection, terrain, polarization or phase effects.
 * Withhold the factor at a slope reversal or |J| <= 1% of free-space area
 * (a conservative 10x field guard), and for unreliable derivatives.
 * This guard cannot establish frequency-dependent wave validity.
 */
export function radioSpreading(path: RadioPath): RadioSpreading {
  if (!path.visible || !Number.isFinite(path.apparentElevation)) {
    throw new ValidationError('Expected a resolved radio path');
  }
  const unavailable: RadioSpreading = {
    status: 'unresolved', jacobianKm2: null, rangeSlopeKmPerRad: null, relativeError: null, fieldFactor: null,
  };
  const { profile, stationHeightKm: h, targetHeightKm: target, apparentElevation: a, tangentHeightKm: t } = path;
  const station = radialLeg(h, profile);
  const top = R + target;
  const rise = target - h;
  const zenith = a === Math.PI / 2;
  const center = t ?? a;
  // Differentiate a turning branch in tangent height. This avoids finding
  // a neighboring branch by re-solving the inverse endpoint problem.
  // 0.4 m avoids amplifying quadrature roundoff at millimetre steps.
  // Stay within one smooth profile interval for the entire stencil.
  let step = t === null ? Math.min(1e-5, a / 4) : Math.min(0.0004, t / 4, (h - t) / 4);

  if (t !== null && typeof profile === 'object') {
    for (const z of profile.heightsKm) {
      step = Math.min(step, Math.abs(z - t) / 4);
    }
  }
  if (step < 1e-11) {
    return unavailable;
  }

  function sample(x: number) {
    if (t === null) {
      return { angle: x, arc: station.arc(rise, x) };
    }
    const leg = radialLeg(x, profile);
    const angle = -2 * Math.asin(Math.sqrt(leg.increment(h - x) / (2 * station.invariant)));

    return { angle, arc: leg.arc(h - x) + leg.arc(target - x) };
  }
  const point = sample(center);

  function slope(dx: number) {
    const left = sample(center - dx);
    const right = zenith ? { angle: a + dx, arc: -left.arc } : sample(center + dx);

    return {
      derivative: (right.arc - left.arc) / (right.angle - left.angle),
      reversal: (right.arc - point.arc) * (point.arc - left.arc) < 0,
    };
  }
  const coarse = slope(step);
  const medium = slope(step / 2);
  const fine = slope(step / 4);
  const previous = (4 * medium.derivative - coarse.derivative) / 3;
  const derivative = (4 * fine.derivative - medium.derivative) / 3;
  const relativeError = Math.abs(derivative - previous) / Math.max(Math.abs(derivative), Number.EPSILON);
  const cosArrival = station.invariant * Math.cos(a) / (top * radioRefractiveIndex(target, profile));
  const sinArrival = Math.sqrt(1 - cosArrival ** 2);
  // At zenith, sin(arc)/cos(a) tends to -d(arc)/da by axial symmetry.
  const azimuthScale = zenith ? -derivative : Math.sin(point.arc) / Math.cos(a);
  const jacobianKm2 = top ** 2 * azimuthScale * sinArrival * derivative;
  const chordSq = rise ** 2 + 4 * top * (R + h) * Math.sin(point.arc / 2) ** 2;

  if (!Number.isFinite(jacobianKm2) || !Number.isFinite(relativeError)) {
    return unavailable;
  }
  const diagnostic = { jacobianKm2, rangeSlopeKmPerRad: R * derivative, relativeError };

  if (coarse.reversal || medium.reversal || fine.reversal || Math.abs(jacobianKm2) <= 0.01 * chordSq) {
    return { ...diagnostic, status: 'near-caustic', fieldFactor: null };
  }
  if (relativeError > 1e-5 || path.minimumElevation === null) {
    return { ...diagnostic, status: 'unresolved', fieldFactor: null };
  }

  return { ...diagnostic, status: 'regular', fieldFactor: Math.sqrt(chordSq / Math.abs(jacobianKm2)) };
}
