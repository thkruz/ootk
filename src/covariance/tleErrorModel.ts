/**
 * @author Theodore Kruczek
 * @license AGPL-3.0-or-later
 * @copyright (c) 2026 Kruczek Labs LLC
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
import type { RicSigmas } from './displayRadii';

/** What {@link estimateTleError} needs to know about an element set. */
export interface TleErrorInput {
  /** Time from the element set epoch, in days. The sign is ignored: running backward is no better known. */
  ageDays: number;
  /** Perigee height above the equatorial radius (km). */
  perigee: number;
  /** Apogee height above the equatorial radius (km). */
  apogee: number;
  /** B* drag term (1 / Earth radii). Used below 2,000 km perigee only. Default 0. */
  bstar?: number;
  /** True for payloads, which can maneuver. Rocket bodies, debris and unknown objects: false (default). */
  isPayload?: boolean;
}

/** Estimated 1-sigma position error (km) of a propagated element set, with its root sum square. */
export interface TleErrorEstimate extends RicSigmas {
  /** sqrt(radial^2 + inTrack^2 + crossTrack^2), in km. */
  rss: number;
}

interface GrowthModel {
  /** Perigee heights (km) that `linear` and `power` belong to; one entry means no height dependence. */
  heights: readonly number[];
  /** In-track growth per day (km). */
  linear: readonly number[];
  /** In-track growth (km) after one day for B* = 2e-4, before the age exponent. */
  power: readonly number[];
  ageExponent: number;
  /** Exponent on |B*| / 2e-4; 0 where drag does not matter. */
  bstarExponent: number;
  /** Radial growth per day (km). */
  radialRate: number;
  /** Radial error per km of in-track error and unit of eccentricity. */
  radialPerEccentricity: number;
  /** Cross-track growth per day (km). */
  crossTrackRate: number;
}

const LOW_ORBIT_HEIGHTS = [250, 350, 450, 550, 700, 900, 1200, 1700] as const;

/** Growth terms, fitted to orbit history. See {@link estimateTleError} for the method. */
const GROWTH = {
  lowPayload: {
    heights: LOW_ORBIT_HEIGHTS,
    linear: [5.94, 5.3, 3.81, 0.93, 0.311, 0.117, 0.0766, 0.0379],
    power: [6.88, 12.9, 8.85, 0.895, 0.348, 0.101, 0.0608, 0.0102],
    ageExponent: 1.98,
    bstarExponent: 0.67,
    radialRate: 0.0625,
    radialPerEccentricity: 0,
    crossTrackRate: 0.154,
  },
  lowOther: {
    heights: LOW_ORBIT_HEIGHTS,
    linear: [0.201, 0.2, 0.197, 0.184, 0.136, 0.118, 0.118, 0.0872],
    power: [0.856, 0.592, 0.393, 0.222, 0.0726, 0.0216, 0.0116, 0.0041],
    ageExponent: 2.25,
    bstarExponent: 0.83,
    radialRate: 0.0484,
    radialPerEccentricity: 0.29,
    crossTrackRate: 0.053,
  },
  eccentric: {
    heights: [200, 350, 600, 1200],
    linear: [0.758, 0.621, 0.535, 1.02],
    power: [1.49, 0.183, 0.0387, 0.0332],
    ageExponent: 2.23,
    bstarExponent: 0.43,
    radialRate: 0.0558,
    radialPerEccentricity: 0.6,
    crossTrackRate: 0.167,
  },
  high: {
    heights: [0],
    linear: [0],
    power: [0.31],
    ageExponent: 1.15,
    bstarExponent: 0,
    radialRate: 0.039,
    radialPerEccentricity: 1.76,
    crossTrackRate: 0.0413,
  },
  geoPayload: {
    heights: [0],
    linear: [0],
    power: [0.558],
    ageExponent: 1.53,
    bstarExponent: 0,
    radialRate: 0.213,
    radialPerEccentricity: 1.66,
    crossTrackRate: 0.111,
  },
  geoOther: {
    heights: [0],
    linear: [0],
    power: [0.408],
    ageExponent: 1,
    bstarExponent: 0,
    radialRate: 0.0739,
    radialPerEccentricity: 2,
    crossTrackRate: 0.0479,
  },
} as const satisfies Record<string, GrowthModel>;

/**
 * 1-sigma error (km) at the element set epoch by orbit class: Flohrer, Krag, Klinkrad, Bastida Virgili and Frueh (2009),
 * "Improving ESA's collision risk estimates by an assessment of the TLE orbit errors of the US SSN
 * catalogue", 5th European Conference on Space Debris, Table 1 (catalog of 2008 Jan 01).
 */
const EPOCH_ERROR = {
  leo: { radial: 0.102, inTrack: 0.471, crossTrack: 0.126 },
  meo: { radial: 0.073, inTrack: 0.131, crossTrack: 0.054 },
  gto: { radial: 1.96, inTrack: 3.897, crossTrack: 1.808 },
  heo: { radial: 0.824, inTrack: 1.367, crossTrack: 1.059 },
  geo: { radial: 0.359, inTrack: 0.432, crossTrack: 0.086 },
} as const satisfies Record<string, RicSigmas>;

const LOW_PERIGEE_LIMIT = 2000;
const LOW_ORBIT_MAX_SPREAD = 1000;
const GEO_MIN_PERIGEE = 33786;
const GEO_MAX_APOGEE = 37786;
const BSTAR_REFERENCE = 2e-4;
const BSTAR_MIN = 1e-5;
const BSTAR_MAX = 1e-2;
/** 68.3 percent of |sin(x)| for a position that could be anywhere around the orbit. */
const LOST_ON_ORBIT = 0.878;

/** The orbit classes of the source paper, by perigee and apogee height. */
const epochErrorOf = (perigee: number, apogee: number): RicSigmas => {
  if (apogee < LOW_PERIGEE_LIMIT) {
    return EPOCH_ERROR.leo;
  }
  if (perigee > GEO_MIN_PERIGEE && apogee < GEO_MAX_APOGEE) {
    return EPOCH_ERROR.geo;
  }
  if (perigee > LOW_PERIGEE_LIMIT && apogee < GEO_MIN_PERIGEE) {
    return EPOCH_ERROR.meo;
  }

  return perigee < LOW_PERIGEE_LIMIT && apogee > GEO_MIN_PERIGEE ? EPOCH_ERROR.gto : EPOCH_ERROR.heo;
};

const growthModelOf = (perigee: number, apogee: number, isPayload: boolean): GrowthModel => {
  if (perigee < LOW_PERIGEE_LIMIT) {
    if (apogee - perigee >= LOW_ORBIT_MAX_SPREAD) {
      return GROWTH.eccentric;
    }

    return isPayload ? GROWTH.lowPayload : GROWTH.lowOther;
  }
  if (perigee > GEO_MIN_PERIGEE && apogee < GEO_MAX_APOGEE) {
    return isPayload ? GROWTH.geoPayload : GROWTH.geoOther;
  }

  return GROWTH.high;
};

/** Interpolates in the logarithm of `values`, holding the end values outside `heights`. */
const atHeight = (heights: readonly number[], values: readonly number[], height: number): number => {
  const last = heights.length - 1;

  if (last === 0 || height <= heights[0]) {
    return values[0];
  }
  if (height >= heights[last]) {
    return values[last];
  }

  let i = 1;

  while (heights[i] < height) {
    i++;
  }

  const f = (height - heights[i - 1]) / (heights[i] - heights[i - 1]);

  return values[i - 1] * (values[i] / values[i - 1]) ** f;
};

/**
 * Estimate how far a satellite can be from the position its element set gives, as 1-sigma radial,
 * in-track and cross-track errors that grow with the age of the element set.
 *
 * This is an estimate for a typical object in the same kind of orbit, not a measurement of this
 * object. Use a measured covariance where there is one.
 *
 * Method: error at epoch and growth are added in quadrature.
 *
 * - **At epoch:** published averages per orbit class (see `EPOCH_ERROR`).
 * - **Growth in-track:** `hypot(a t, b (|B*| / 2e-4)^p t^g)`, with `a` and `b` depending on perigee height
 *   in low orbit. It levels off at 0.878 semi-major axes, where the satellite can be anywhere on its orbit.
 * - **Growth radial and cross-track:** linear in time. The radial part also has the share that in-track error
 *   adds through eccentricity, and `inTrack^2 / 2a` for the curve of the orbit.
 *
 * The growth terms were fitted in December 2026 to 290,000 comparisons of an older element set with a
 * newer one of the same object: 4,700 cataloged objects, ages 0.5 to 90 days, six dates from March to December 2026.
 * They are the 68.3 percent point of the difference. On the 30 percent of objects left out of the fit, the
 * in-track estimate held 60 to 93 percent of the cases in every orbit class and at every age (68.3 is the
 * target; the high values are at ages under two days, where the epoch error is the larger part).
 *
 * Limits: a satellite that maneuvers after the epoch can be much further off, and the errors have long
 * tails, so do not read 3 sigma as 99.7 percent. Growth in low orbit follows drag, so it changes with solar
 * activity: the fit holds for the activity of 2026. Above 90 days the estimate is an extrapolation.
 * @param input Age of the element set and the orbit it describes.
 * @returns The errors in km, or `null` when the age or the heights are not finite numbers or the
 * apogee is below the perigee.
 */
export function estimateTleError(input: TleErrorInput): TleErrorEstimate | null {
  const { perigee, apogee, bstar = 0, isPayload = false } = input;
  const age = Math.abs(input.ageDays);

  if (![age, perigee, apogee].every(Number.isFinite) || apogee < perigee) {
    return null;
  }

  const semimajorAxis = (perigee + apogee) / 2 + Earth.radiusEquator;

  if (semimajorAxis <= 0) {
    return null;
  }

  const eccentricity = (apogee - perigee) / 2 / semimajorAxis;
  const epochError = epochErrorOf(perigee, apogee);
  const model = growthModelOf(perigee, apogee, isPayload);

  const drag = Math.min(BSTAR_MAX, Math.max(BSTAR_MIN, Math.abs(Number.isFinite(bstar) ? bstar : 0))) / BSTAR_REFERENCE;
  const freeGrowth = Math.hypot(
    atHeight(model.heights, model.linear, perigee) * age,
    atHeight(model.heights, model.power, perigee) * drag ** model.bstarExponent * age ** model.ageExponent,
  );
  const growth = freeGrowth / Math.hypot(1, freeGrowth / (LOST_ON_ORBIT * semimajorAxis));

  const radial =
    Math.hypot(epochError.radial, model.radialRate * age, model.radialPerEccentricity * eccentricity * growth) +
    growth ** 2 / (2 * semimajorAxis);
  const inTrack = Math.hypot(epochError.inTrack, growth);
  const crossTrack = Math.hypot(epochError.crossTrack, model.crossTrackRate * age);

  return { radial, inTrack, crossTrack, rss: Math.hypot(radial, inTrack, crossTrack) };
}
