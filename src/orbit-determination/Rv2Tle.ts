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

import { ClassicalElements } from '../coordinate/ClassicalElements';
import { FormatTle } from '../coordinate/FormatTle';
import { Sgp4 } from '../sgp4/sgp4';
import { newtonNu } from '../utils/functions';
import { Tle } from '../coordinate/Tle';
import { J2000 } from '../coordinate/J2000';
import { TEME } from '../coordinate/TEME';
import { Vector3D } from '../operations/Vector3D';
import { EpochUTC } from '../time/EpochUTC';
import { Kilometers, KilometersPerSecond, Radians, SatelliteRecord, Seconds } from '../types/types';
import { RAD2DEG, TAU } from '../utils/constants';

/** Cartesian vector in km (position) or km/s (velocity). */
export interface RvVector {
  x: number;
  y: number;
  z: number;
}

export interface Rv2TleOptions {
  /** Compare representable candidates with a continuous SGP4 reference (default true). */
  quantizationAware?: boolean;
  /** Maximum iterations per fixed-point fit. */
  maxIterations?: number;
  /** Position convergence tolerance at the epoch in km. */
  toleranceKm?: number;
  /**
   * Catalog number stamped on both lines (5-digit, alpha-5, or 6-digit numeric,
   * which is converted to alpha-5). Defaults to "00001". The checksums are
   * computed with this value, so callers never need to splice it in afterwards.
   */
  scc?: string;
  /** International designator (up to 8 chars, e.g. "98067A"). Defaults to "58001A". */
  intl?: string;
}

export interface Rv2TleResult {
  tle1: string;
  tle2: string;
  /** Position error at the epoch between the fitted TLE and the input state, in km. */
  positionErrorKm: number;
  /** One-based iteration that produced the best candidate. */
  iterations: number;
}

/** Smallest signed angular difference a - b, wrapped to (-pi, pi]. */
const angleDiff_ = (a: number, b: number): number => {
  let diff = (a - b) % TAU;

  if (diff > Math.PI) {
    diff -= TAU;
  } else if (diff < -Math.PI) {
    diff += TAU;
  }

  return diff;
};

const wrapTau_ = (angle: number): Radians => {
  let wrapped = angle % TAU;

  if (wrapped < 0) {
    wrapped += TAU;
  }

  return wrapped as Radians;
};

const toElements_ = (epoch: EpochUTC, position: RvVector, velocity: RvVector): ClassicalElements => new J2000(
  epoch,
  new Vector3D(position.x as Kilometers, position.y as Kilometers, position.z as Kilometers),
  new Vector3D(velocity.x as KilometersPerSecond, velocity.y as KilometersPerSecond, velocity.z as KilometersPerSecond),
).toClassicalElements();

/**
 * Fits SGP4 mean elements to an osculating TEME state vector at a single epoch.
 *
 * A TLE built directly from osculating elements places the satellite kilometers
 * away from the input state (SGP4 expects Brouwer mean elements), so this runs
 * the classic fixed-point correction instead: build a TLE from the current
 * element guess, propagate it at the epoch, and shift each element by the
 * difference between the target and achieved osculating elements until the
 * propagated position matches the input state. By default a second, unrounded
 * fit guides a bounded search over adjacent TLE fields. A replacement must
 * preserve or improve position and velocity at the epoch and position against
 * that reference at 1, 6, 12, 18 and 24 hours. Each six-hour block must also
 * preserve or improve sampled RMS and peak position error.
 *
 * Position and velocity are treated as TEME (the SGP4 output frame), which is
 * the frame KeepTrack uses for satellite states.
 *
 * @param epoch Epoch of the state vector.
 * @param position TEME position in km.
 * @param velocity TEME velocity in km/s.
 * @param options Iteration limits and optional catalog number / international designator.
 * @returns The best fitted TLE even if its positionErrorKm exceeds toleranceKm, or null when
 * the state cannot be represented (propagation failure on every iteration).
 */
export const rv2tle = (epoch: Date, position: RvVector, velocity: RvVector, options: Rv2TleOptions = {}): Rv2TleResult | null => {
  const maxIterations = options.maxIterations ?? 15;
  const toleranceKm = options.toleranceKm ?? 1e-4;
  const ids = { scc: options.scc, intl: options.intl };

  const epochUtc = EpochUTC.fromDateTime(epoch);
  const target = toElements_(epochUtc, position, velocity);

  let mean = new ClassicalElements({
    epoch: epochUtc,
    semimajorAxis: target.semimajorAxis,
    eccentricity: target.eccentricity,
    inclination: target.inclination,
    rightAscension: target.rightAscension,
    argPerigee: target.argPerigee,
    trueAnomaly: target.trueAnomaly,
  });

  let best: Rv2TleResult | null = null;

  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    let tle: Tle;
    let sv: TEME;

    try {
      tle = Tle.fromClassicalElements(mean, ids);
      // The written epoch can contain fractional milliseconds. Keep them when scoring the fit.
      sv = tle.propagate(epochUtc);
    } catch {
      return best;
    }

    const achievedPos = sv.position;
    const achievedVel = sv.velocity;
    const dx = achievedPos.x - position.x;
    const dy = achievedPos.y - position.y;
    const dz = achievedPos.z - position.z;
    const positionErrorKm = Math.sqrt(dx * dx + dy * dy + dz * dz);

    if (!Number.isFinite(positionErrorKm)) {
      return best;
    }

    if (!best || positionErrorKm < best.positionErrorKm) {
      best = { tle1: tle.line1, tle2: tle.line2, positionErrorKm, iterations: iteration };
    }

    if (positionErrorKm < toleranceKm) {
      break;
    }

    const achieved = toElements_(epochUtc, achievedPos, achievedVel);

    mean = correctMeanElements_(epochUtc, mean, target, achieved);
  }

  if (!best || options.quantizationAware === false || best.positionErrorKm < 1e-9 ||
    (best.iterations === 1 && best.positionErrorKm < toleranceKm) || Sgp4.isWasmBackendActive) {
    return best;
  }

  try {
    return selectCandidate(best, target, position, velocity, maxIterations);
  } catch {
    // A valid epoch fit can still decay or fail during the forecast.
    return best;
  }
};

/**
 * One fixed-point step: shift the mean elements by (target - achieved).
 *
 * Eccentricity and argument of perigee are corrected through the eccentricity
 * vector (e cos w, e sin w) and the in-orbit position through the argument of
 * latitude (w + nu). Correcting e, w and nu separately is singular near e = 0:
 * SGP4's short-period terms give a mean e of 0 a non-zero osculating e, the
 * target e can sit below that, the clamped e then never moves, and the fit stalls
 * kilometres off. The vector form passes through e = 0 smoothly.
 */
const correctMeanElements_ = (
  epoch: EpochUTC,
  mean: ClassicalElements,
  target: ClassicalElements,
  achieved: ClassicalElements,
): ClassicalElements => {
  const eVec_ = (el: ClassicalElements) => ({ k: el.eccentricity * Math.cos(el.argPerigee), h: el.eccentricity * Math.sin(el.argPerigee) });
  const argLat_ = (el: ClassicalElements) => el.argPerigee + el.trueAnomaly;
  const eMean = eVec_(mean);
  const eTarget = eVec_(target);
  const eAchieved = eVec_(achieved);
  const k = eMean.k + (eTarget.k - eAchieved.k);
  const h = eMean.h + (eTarget.h - eAchieved.h);
  const argPerigee = Math.atan2(h, k);
  const argLatitude = argLat_(mean) + angleDiff_(argLat_(target), argLat_(achieved));

  return new ClassicalElements({
    epoch,
    semimajorAxis: (mean.semimajorAxis + (target.semimajorAxis - achieved.semimajorAxis)) as Kilometers,
    eccentricity: Math.min(Math.hypot(k, h), 0.999),
    inclination: Math.min(Math.max(mean.inclination + angleDiff_(target.inclination, achieved.inclination), 0), Math.PI) as Radians,
    rightAscension: wrapTau_(mean.rightAscension + angleDiff_(target.rightAscension, achieved.rightAscension)),
    argPerigee: wrapTau_(argPerigee),
    trueAnomaly: wrapTau_(argLatitude - argPerigee),
  });
};

// A quarter-day grid samples secular drift. The one-hour check also catches
// short-period errors that a whole number of revolutions could conceal.
const horizons = [60, 360, 720, 1080, 1440];

interface GridPoint {
  inc: number;
  node: number;
  ecc: number;
  arg: number;
  anomaly: number;
  motion: number;
}

function distance(a: RvVector, b: RvVector): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function elementsAt(mean: ClassicalElements): GridPoint {
  return {
    inc: mean.inclinationDegrees, node: mean.rightAscensionDegrees, ecc: mean.eccentricity,
    arg: mean.argPerigeeDegrees, anomaly: newtonNu(mean.eccentricity, mean.trueAnomaly).m * RAD2DEG,
    motion: mean.revsPerDay,
  };
}

// Use the numeric SGP4 initializer to avoid feeding line-2 rounding back into
// the reference orbit. Fit at the actual input time relative to the written epoch.
function continuousFit(
  target: ClassicalElements, position: RvVector, velocity: RvVector, baseline: Tle, maxIterations: number,
) {
  const dt = target.epoch.difference(baseline.epoch) / 60;
  const epoch = { year: baseline.epoch.toDateTime().getUTCFullYear(), doy: Number(baseline.line1.slice(20, 32)) };
  let mean = target;

  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    const point = elementsAt(mean);
    const sat = Sgp4.createSatrecFromOmm({
      NORAD_CAT_ID: baseline.line1.slice(2, 7), epoch, MEAN_MOTION_DOT: '0', MEAN_MOTION_DDOT: '0', BSTAR: '0',
      INCLINATION: String(point.inc), RA_OF_ASC_NODE: String(point.node), ECCENTRICITY: String(point.ecc),
      ARG_OF_PERICENTER: String(point.arg), MEAN_ANOMALY: String(point.anomaly), MEAN_MOTION: String(point.motion),
    }, undefined, Tle.defaultOpsMode);
    const state = Sgp4.propagate(sat, dt);

    if (!state.position || !state.velocity) {
      return null;
    }
    // Convert velocity error to a length using the inverse mean angular rate.
    const timeScale = 86400 / (TAU * point.motion);
    const error = Math.hypot(distance(position, state.position), timeScale * distance(velocity, state.velocity));

    if (error <= 1e-8 || (iteration === maxIterations && error <= 1e-6)) {
      const future: RvVector[] = [];

      for (const minutes of horizons) {
        const predicted = Sgp4.propagate(sat, dt + minutes);

        if (!predicted.position) {
          return null;
        }
        future.push(predicted.position);
      }

      return { point, timeScale, future, iteration, sat, dt };
    }
    mean = correctMeanElements_(target.epoch, mean, target, toElements_(target.epoch, state.position, state.velocity));
  }

  return null;
}

function encodePoint(base: Tle, point: GridPoint): Tle {
  const turn = 360 * 1e4;
  const angle = (degrees: number) => ((Math.round(degrees * 1e4) % turn + turn) % turn) / 1e4;
  const { tle2 } = FormatTle.createTle({
    scc: base.line1.slice(2, 7), intl: base.line1.slice(9, 17),
    epochyr: base.line1.slice(18, 20), epochday: base.line1.slice(20, 32),
    inc: point.inc, rasc: angle(point.node), ecen: point.ecc.toFixed(7),
    argPe: angle(point.arg), meana: angle(point.anomaly), meanmo: point.motion,
  });

  return new Tle(base.line1, tle2);
}

// One tick is the least significant printed digit. Sample the local change
// along each axis once, then combine those changes to shortlist joint moves.
// Only the shortlist is propagated exactly. The linearization never decides
// whether a replacement is accepted.
const axes: [keyof GridPoint, number, number][] = [
  ['inc', 1e-4, 1], ['node', 1e-4, 1], ['arg', 1e-4, 2], ['anomaly', 1e-4, 2],
  ['ecc', 1e-7, 6], ['motion', 1e-8, 1],
];

function shortlist(center: GridPoint, residual: (point: GridPoint) => number[], limits: number[]): GridPoint[] {
  const origin = residual(center);
  // Close to circular, perigee and anomaly can move many ticks in opposite
  // directions with almost no change in mean longitude. Probe this direction
  // when the day-ahead miss is over ten times the scaled epoch error.
  const drift = limits[limits.length - 1] > 100 * (limits[0] + limits[1]);
  const offsets = axes.map(([, , radius]) => Array.from({ length: 2 * radius + 1 }, (_, i) => i - radius));

  if (drift) {
    for (let step = 4; step <= Math.min(64, 1 / center.ecc); step *= 2) {
      offsets[2].push(-step, step);
    }
    // For strong drift, a few more mean-motion ticks can compensate
    // for radius rounding while staying near the converged mean motion.
    for (let step = 2; step <= 64; step *= 2) {
      offsets[5].push(-step, step);
    }
  }
  const slopes = axes.map(([field, tick]) => {
    const sign = field === 'inc' && center.inc + tick > 180 ? -1 : 1;
    const next = residual({ ...center, [field]: center[field] + sign * tick });

    return next.map((x, i) => (x - origin[i]) * sign);
  });
  // Reuse one residual vector per depth instead of allocating one for every combination.
  const work = [origin, ...slopes.map(() => new Array<number>(origin.length))];
  const point = { ...center };
  const candidates: { point: GridPoint; score: number }[] = [];

  function expand(depth: number, argShift: number): void {
    const current = work[depth];

    if (depth === axes.length) {
      let score = 0;

      for (let i = 0; i < current.length; i += 3) {
        const squared = current[i] ** 2 + current[i + 1] ** 2 + current[i + 2] ** 2;

        if (squared > limits[i / 3]) {
          return;
        }
        score += i < 6 ? squared : squared / horizons.length;
      }
      candidates.push({ point: { ...point }, score });

      return;
    }

    const [field, tick] = axes[depth];
    const next = work[depth + 1];

    for (const offset of offsets[depth]) {
      const j = field === 'anomaly' ? offset - argShift : offset;

      point[field] = center[field] + j * tick;
      if (point.inc < 0 || point.inc > 180 || point.ecc < 0 || point.ecc >= 1) {
        continue;
      }
      for (let i = 0; i < current.length; i++) {
        next[i] = current[i] + j * slopes[depth][i];
      }
      expand(depth + 1, field === 'arg' && Math.abs(j) > 2 ? j : argShift);
    }
    point[field] = center[field];
  }

  expand(0, 0);

  return candidates.sort((a, b) => a.score - b.score).slice(0, 8).map((item) => item.point);
}

function selectCandidate(
  original: Rv2TleResult, target: ClassicalElements, position: RvVector, velocity: RvVector, maxIterations: number,
): Rv2TleResult {
  const base = new Tle(original.tle1, original.tle2);
  const ref = continuousFit(target, position, velocity, base, maxIterations);

  if (!ref) {
    return original;
  }

  const times = horizons.map((minutes) => target.epoch.roll(minutes * 60 as Seconds));
  const residual = (tle: Tle) => {
    const state = tle.propagate(target.epoch);
    const delta = (a: RvVector, b: RvVector, scale = 1) => [(a.x - b.x) * scale, (a.y - b.y) * scale, (a.z - b.z) * scale];

    return [
      ...delta(state.position, position), ...delta(state.velocity, velocity, ref.timeScale),
      ...times.flatMap((time, i) => delta(tle.propagate(time).position, ref.future[i])),
    ];
  };
  const errors = (tle: Tle) => {
    const vector = residual(tle);
    const result: number[] = [];

    for (let i = 0; i < vector.length; i += 3) {
      result.push(vector[i] ** 2 + vector[i + 1] ** 2 + vector[i + 2] ** 2);
    }

    return result;
  };
  const limits = errors(base);
  const score = (values: number[]) => values[0] + values[1] +
    values.slice(2).reduce((sum, value) => sum + value, 0) / horizons.length;
  let bestScore = score(limits);
  let best = original;

  for (const point of shortlist(ref.point, (p) => residual(encodePoint(base, p)), limits)) {
    const tle = encodePoint(base, point);
    const actual = errors(tle);
    const cost = score(actual);

    if (cost < bestScore && actual.every((value, i) => value <= limits[i])) {
      best = { tle1: tle.line1, tle2: tle.line2, positionErrorKm: Math.sqrt(actual[0]), iterations: ref.iteration };
      bestScore = cost;
    }
  }

  if (best !== original && !checkArc(target.epoch, ref.sat, ref.dt, base, new Tle(best.tle1, best.tle2))) {
    return original;
  }

  return best;
}

// A few matching phases can miss a large excursion between them. Verify
// the winner across a full day before replacing the position-only result.
function checkArc(
  epoch: EpochUTC, reference: SatelliteRecord, offset: number, original: Tle, candidate: Tle,
): boolean {
  let originalSum = 0;
  let candidateSum = 0;
  let originalPeak = 0;
  let candidatePeak = 0;

  for (let minutes = 5; minutes <= 1440; minutes += 5) {
    const predicted = Sgp4.propagate(reference, offset + minutes).position;

    if (!predicted) {
      return false;
    }
    const time = epoch.roll(minutes * 60 as Seconds);
    const before = distance(original.propagate(time).position, predicted);
    const after = distance(candidate.propagate(time).position, predicted);

    originalSum += before * before;
    candidateSum += after * after;
    originalPeak = Math.max(originalPeak, before);
    candidatePeak = Math.max(candidatePeak, after);

    // Check each quarter separately so a good final phase cannot hide
    // a worse peak or RMS error earlier in the day.
    if (minutes % 360 === 0) {
      if (!(candidateSum <= originalSum && candidatePeak <= originalPeak)) {
        return false;
      }
      originalSum = 0;
      candidateSum = 0;
      originalPeak = 0;
      candidatePeak = 0;
    }
  }

  return true;
}
