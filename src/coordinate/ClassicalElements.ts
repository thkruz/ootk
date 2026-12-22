/**
 * @author Theodore Kruczek
 * @description Orbital Object ToolKit (ootk) is a collection of tools for working
 * with satellites and other orbital objects.
 * @license AGPL-3.0-or-later
 * @copyright (c) 2025-2026 Kruczek Labs LLC
 *
 * Many of the classes are based off of the work of @david-rc-dayton and his
 * Pious Squid library (https://github.com/david-rc-dayton/pious_squid) which
 * is licensed under the MIT license.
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

import { OrbitRegime } from '../enums/OrbitRegime';
import { ClassicalElementsParams } from '../interfaces/ClassicalElementsParams';
import { Degrees, Kilometers, KilometersPerSecond, Minutes, PositionVelocity, Radians, Seconds } from '../types/types';
import { Earth } from '../body/Earth';
import { J2000 } from './J2000';
import { Vector3D } from '../operations/Vector3D';
import { EpochUTC } from '../time/EpochUTC';
import { earthGravityParam, MINUTES_PER_DAY, RAD2DEG, TAU } from '../utils/constants';
import { clamp, matchHalfPlane, newtonNu } from '../utils/functions';
import { EquinoctialElements } from './EquinoctialElements';
import { StateVector } from './StateVector';

/** WGS-84 equatorial radius in km, the reference for apogee and perigee altitudes (plan decision, ootk v8). */
const WGS84_EQUATORIAL_RADIUS = 6378.137;

/**
 * The ClassicalElements class represents the classical orbital elements of an object.
 * @example
 * ```ts
 * const epoch = EpochUTC.fromDateTime(new Date('2024-01-14T14:39:39.914Z'));
 * const elements = new ClassicalElements({
 *  epoch,
 *  semimajorAxis: 6943.547853722985 as Kilometers,
 *  eccentricity: 0.0011235968124658146,
 *  inclination: 0.7509087232045765 as Radians,
 *  rightAscension: 0.028239555738616327 as Radians,
 *  argPerigee: 2.5386411901807353 as Radians,
 *  trueAnomaly: 0.5931399364974058 as Radians,
 * });
 * ```
 */
export class ClassicalElements {
  epoch: EpochUTC;
  semimajorAxis: Kilometers;
  eccentricity: number;
  inclination: Radians;
  rightAscension: Radians;
  argPerigee: Radians;
  trueAnomaly: Radians;
  /** Gravitational parameter in km³/s².  */
  mu: number;

  constructor({
    epoch,
    semimajorAxis,
    eccentricity,
    inclination,
    rightAscension,
    argPerigee,
    trueAnomaly,
    mu = earthGravityParam,
  }: ClassicalElementsParams) {
    this.epoch = epoch;
    this.semimajorAxis = semimajorAxis;
    this.eccentricity = eccentricity;
    this.inclination = inclination;
    this.rightAscension = rightAscension;
    this.argPerigee = argPerigee;
    this.trueAnomaly = trueAnomaly;
    this.mu = mu;
  }

  /**
   * Creates a new instance of ClassicalElements from a StateVector (Vallado, Fundamentals of Astrodynamics and
   * Applications, 4th ed., Algorithm 9 "RV2COE").
   *
   * Special cases follow Vallado Algorithm 9, mapped onto the angles {@link toPositionVelocity} consumes, so that
   * `fromStateVector(s).toJ2000()` reproduces `s` in every case:
   * - Inclined, elliptical: RAAN, argument of perigee and true anomaly as usual.
   * - Inclined, circular (e below 1e-11): perigee is undefined, so `argPerigee` = 0 and `trueAnomaly` holds the
   *   argument of latitude u (angle from the ascending node to the position).
   * - Equatorial, elliptical (sin i at machine precision): the node is undefined, so `rightAscension` = 0 and `argPerigee`
   *   holds the true longitude of periapsis measured from +X (for i = 180 deg it is measured clockwise, because
   *   {@link toPositionVelocity} applies the rotX(-pi) mirror).
   * - Equatorial, circular: `rightAscension` = `argPerigee` = 0 and `trueAnomaly` holds the true longitude
   *   (angle from +X to the position, clockwise for i = 180 deg).
   *
   * All returned angles are in radians in [0, 2pi).
   * @param state The StateVector to convert. Must be inertial; position in km, velocity in km/s.
   * @param mu The gravitational parameter of the central body in km^3/s^2. Default is Earth's.
   * @returns A new instance of ClassicalElements.
   * @throws Error if the StateVector is not in an inertial frame.
   */
  static fromStateVector(state: StateVector, mu = earthGravityParam): ClassicalElements {
    if (!state.inertial) {
      throw new Error('State vector must be in inertial frame (like J2000).');
    }
    const small = 1e-11;
    const pos = state.position;
    const vel = state.velocity;
    // Vis-viva with the caller's mu (state.semimajorAxis always uses Earth's)
    const a = (1 / (2 / pos.magnitude() - vel.magnitude() ** 2 / mu)) as Kilometers;
    const h = pos.cross(vel);
    // Far along a hyperbola the two terms in the expanded eccentricity vector
    // nearly cancel. Form the angular momentum first in that regime.
    const eVec = a < 0
      ? vel.cross(h).scale(1 / mu).subtract(pos.scale(1 / pos.magnitude()))
      : pos.scale(vel.magnitude() ** 2 - mu / pos.magnitude() as KilometersPerSecond)
        .subtract(vel.scale(pos.dot(vel))).scale(1 / mu);
    const e = eVec.magnitude();
    const hMag = h.magnitude();
    const n = Vector3D.zAxis.cross(h);
    const nMag = n.magnitude();
    // The transverse component retains tiny tilts even when h.z / |h| rounds to ±1.
    const i = Math.atan2(nMag, h.z) as Radians;
    const isCircular = e < small;
    const wrap = (angle: number): Radians => (((angle % TAU) + TAU) % TAU) as Radians;
    let o: Radians;
    let w: Radians;
    let v: Radians;

    if (nMag <= Number.EPSILON * hMag) {
      /*
       * Equatorial. toPositionVelocity maps the perifocal angle theta to inertial (cos theta, sin theta) for i = 0
       * and, through rotX(-pi), to (cos theta, -sin theta) for i = pi. Measure angles with the same handedness.
       */
      const ySign = h.z >= 0 ? 1 : -1;

      o = 0 as Radians;
      if (isCircular) {
        w = 0 as Radians;
        v = wrap(Math.atan2(ySign * pos.y, pos.x));
      } else {
        w = wrap(Math.atan2(ySign * eVec.y, eVec.x));
        v = wrap(Math.atan2(ySign * pos.y, pos.x) - w);
      }
    } else {
      o = wrap(Math.atan2(n.y, n.x));
      if (isCircular) {
        // Argument of latitude u, measured from the ascending node in the direction of motion.
        w = 0 as Radians;
        v = n.angle(pos);
        if (pos.z < 0) {
          v = TAU - v as Radians;
        }
      } else {
        w = n.angle(eVec);
        if (eVec.z < 0) {
          w = TAU - w as Radians;
        }
        v = eVec.angle(pos);
        if (pos.dot(vel) < 0) {
          v = TAU - v as Radians;
        }
      }
    }

    return new ClassicalElements({
      epoch: state.epoch,
      semimajorAxis: a,
      eccentricity: e,
      inclination: i,
      rightAscension: o,
      argPerigee: w,
      trueAnomaly: v,
      mu,
    });
  }

  /**
   * Gets the inclination in degrees.
   * @returns The inclination in degrees.
   */
  get inclinationDegrees(): Degrees {
    return (this.inclination * RAD2DEG) as Degrees;
  }

  /**
   * Gets the right ascension in degrees.
   * @returns The right ascension in degrees.
   */
  get rightAscensionDegrees(): Degrees {
    return (this.rightAscension * RAD2DEG) as Degrees;
  }

  /**
   * Gets the argument of perigee in degrees.
   * @returns The argument of perigee in degrees.
   */
  get argPerigeeDegrees(): Degrees {
    return (this.argPerigee * RAD2DEG) as Degrees;
  }

  /**
   * Gets the true anomaly in degrees.
   * @returns The true anomaly in degrees.
   */
  get trueAnomalyDegrees(): Degrees {
    return (this.trueAnomaly * RAD2DEG) as Degrees;
  }

  /**
   * Apogee altitude: geocentric apogee radius a (1 + e) minus the WGS-84 equatorial radius 6378.137 km. This is the
   * reference radius used for apogee and perigee altitudes across ootk. For the geocentric distance use
   * {@link apogeeRadius}.
   * @returns The apogee altitude in kilometers above the equatorial radius.
   */
  get apogee(): Kilometers {
    return (this.apogeeRadius - WGS84_EQUATORIAL_RADIUS) as Kilometers;
  }

  /**
   * Perigee altitude: geocentric perigee radius a (1 - e) minus the WGS-84 equatorial radius 6378.137 km. This is the
   * reference radius used for apogee and perigee altitudes across ootk. For the geocentric distance use
   * {@link perigeeRadius}.
   * @returns The perigee altitude in kilometers above the equatorial radius.
   */
  get perigee(): Kilometers {
    return (this.perigeeRadius - WGS84_EQUATORIAL_RADIUS) as Kilometers;
  }

  /**
   * Geocentric apogee radius a (1 + e), measured from the Earth's center.
   * @returns The apogee radius in kilometers.
   */
  get apogeeRadius(): Kilometers {
    return (this.semimajorAxis * (1.0 + this.eccentricity)) as Kilometers;
  }

  /**
   * Geocentric perigee radius a (1 - e), measured from the Earth's center.
   * @returns The perigee radius in kilometers.
   */
  get perigeeRadius(): Kilometers {
    return (this.semimajorAxis * (1.0 - this.eccentricity)) as Kilometers;
  }

  toString(): string {
    return [
      '[ClassicalElements]',
      `  Epoch: ${this.epoch}`,
      `  Semimajor Axis (a):       ${this.semimajorAxis.toFixed(4)} km`,
      `  Eccentricity (e):         ${this.eccentricity.toFixed(7)}`,
      `  Inclination (i):          ${this.inclinationDegrees.toFixed(4)}°`,
      `  Right Ascension (Ω):      ${this.rightAscensionDegrees.toFixed(4)}°`,
      `  Argument of Perigee (ω):  ${this.argPerigeeDegrees.toFixed(4)}°`,
      `  True Anomaly (ν):         ${this.trueAnomalyDegrees.toFixed(4)}°`,
    ].join('\n');
  }

  /**
   * Calculates the Keplerian mean motion n = sqrt(mu / a^3).
   * @returns The mean motion in radians per second.
   */
  get meanMotion(): Radians {
    return Math.sqrt(this.mu / this.semimajorAxis ** 3) as Radians;
  }

  /**
   * Calculates the Keplerian period of the orbit, 2 pi sqrt(a^3 / mu).
   * @returns The period in minutes.
   */
  get period(): Minutes {
    const periodSec = (TAU * Math.sqrt(this.semimajorAxis ** 3 / this.mu)) as Seconds;

    return (periodSec / 60) as Minutes;
  }

  /**
   * Compute the number of revolutions completed per day for this orbit.
   * @returns The number of revolutions per day.
   */
  get revsPerDay(): number {
    return MINUTES_PER_DAY / this.period;
  }

  /**
   * Returns the orbit regime based on the classical elements, checked in this order:
   * - GEO: 0.99 to 1.01 revolutions per day and e below 0.01.
   * - MEO: e at most 0.25 with perigee and apogee altitudes (above 6378.137 km) both within 2,000 to 31,570 km, the
   *   MEO band of the ESA Space Environment Report orbit classes. Covers O3b/mPOWER (about 288 min period), GPS
   *   (718 min), GLONASS (676 min), BeiDou MEO (773 min) and Galileo (845 min).
   * - LEO: at least 11.25 revolutions per day (period at most 128 min, a at most about 8,378 km, i.e. below about
   *   2,000 km altitude) and e at most 0.25.
   * - HEO: e above 0.25.
   * - OTHER: anything else (for example near-circular orbits between the MEO band and GEO).
   * @returns The orbit regime.
   */
  getOrbitRegime(): OrbitRegime {
    const n = this.revsPerDay;

    if (n >= 0.99 && n <= 1.01 && this.eccentricity < 0.01) {
      return OrbitRegime.GEO;
    }
    if (this.eccentricity <= 0.25 && this.perigee >= 2000 && this.apogee <= 31570) {
      return OrbitRegime.MEO;
    }
    if (n >= 11.25 && this.eccentricity <= 0.25) {
      return OrbitRegime.LEO;
    }
    if (this.eccentricity > 0.25) {
      return OrbitRegime.HEO;
    }

    return OrbitRegime.OTHER;
  }

  /**
   * Converts the classical orbital elements to position and velocity vectors.
   * @returns An object containing the position and velocity vectors.
   */
  toPositionVelocity(): PositionVelocity {
    const rVec = new Vector3D(Math.cos(this.trueAnomaly), Math.sin(this.trueAnomaly), 0.0);
    const rPQW = rVec.scale(
      (this.semimajorAxis * (1.0 - this.eccentricity ** 2)) / (1.0 + this.eccentricity * Math.cos(this.trueAnomaly)),
    );
    const vVec = new Vector3D(-Math.sin(this.trueAnomaly), this.eccentricity + Math.cos(this.trueAnomaly), 0.0);
    const vPQW = vVec.scale(Math.sqrt(this.mu / (this.semimajorAxis * (1 - this.eccentricity ** 2))));
    const position = rPQW
      .rotZ(-this.argPerigee as Radians)
      .rotX(-this.inclination)
      .rotZ(-this.rightAscension as Radians) as Vector3D<Kilometers>;
    const velocity = vPQW
      .rotZ(-this.argPerigee as Radians)
      .rotX(-this.inclination)
      .rotZ(-this.rightAscension as Radians) as Vector3D<KilometersPerSecond>;

    return { position, velocity };
  }

  /**
   * Converts the classical elements to J2000 state vector.
   * @return The J2000 state vector.
   */
  toJ2000(): J2000 {
    const { position, velocity } = this.toPositionVelocity();

    return new J2000(this.epoch, position, velocity);
  }

  /**
   * Converts the classical elements to equinoctial elements.
   * @returns The equinoctial elements.
   */
  toEquinoctialElements(): EquinoctialElements {
    const I = this.inclination > Math.PI / 2 ? -1 : 1;
    const h = this.eccentricity * Math.sin(this.argPerigee + I * this.rightAscension);
    const k = this.eccentricity * Math.cos(this.argPerigee + I * this.rightAscension);
    const meanAnomaly = newtonNu(this.eccentricity, this.trueAnomaly).m;
    // A hyperbolic mean anomaly cannot absorb an extra turn. Use the same
    // principal longitude of periapsis that the inverse recovers from h and k.
    const lambda = (this.eccentricity > 1
      ? meanAnomaly + Math.atan2(h, k)
      : meanAnomaly + this.argPerigee + I * this.rightAscension) as Radians;
    const a = this.semimajorAxis;
    const p = Math.tan(0.5 * this.inclination) ** I * Math.sin(this.rightAscension);
    const q = Math.tan(0.5 * this.inclination) ** I * Math.cos(this.rightAscension);

    return new EquinoctialElements({ epoch: this.epoch, k, h, lambda, a, p, q, mu: this.mu, I });
  }

  /**
   * Propagates the classical elements to a given epoch.
   * @param propEpoch - The epoch to propagate the classical elements to.
   * @returns The classical elements at the propagated epoch.
   */
  propagate(propEpoch: EpochUTC): ClassicalElements {
    const t = this.epoch;
    const n = this.meanMotion;
    const delta = propEpoch.difference(t);
    const cosV = Math.cos(this.trueAnomaly);
    let eaInit = Math.acos(clamp((this.eccentricity + cosV) / (1 + this.eccentricity * cosV), -1, 1));

    eaInit = matchHalfPlane(eaInit, this.trueAnomaly);
    let maInit = eaInit - this.eccentricity * Math.sin(eaInit);

    maInit = matchHalfPlane(maInit, eaInit);
    const maFinal = (maInit + n * delta) % TAU;
    // Newton-Raphson on Kepler's equation. (Fixed-point iteration E = M + e sin E, capped at
    // 32 steps, stopped hundreds of km short near perigee for e > ~0.7.)
    const ecc = this.eccentricity;
    let eaFinal = ecc > 0.8 ? Math.PI * Math.sign(maFinal || 1) : maFinal;

    for (let iter = 0; iter < 50; iter++) {
      const step = (eaFinal - ecc * Math.sin(eaFinal) - maFinal) / (1 - ecc * Math.cos(eaFinal));

      eaFinal -= step;
      if (Math.abs(step) < 1e-12) {
        break;
      }
    }
    const cosEaFinal = Math.cos(eaFinal);
    let vFinal = Math.acos(clamp((cosEaFinal - this.eccentricity) / (1 - this.eccentricity * cosEaFinal), -1, 1));

    vFinal = matchHalfPlane(vFinal, eaFinal);

    return new ClassicalElements({
      epoch: propEpoch,
      semimajorAxis: this.semimajorAxis,
      eccentricity: this.eccentricity,
      inclination: this.inclination,
      rightAscension: this.rightAscension,
      argPerigee: this.argPerigee,
      trueAnomaly: vFinal as Radians,
      mu: this.mu,
    });
  }

  /**
   * Calculates the J2 nodal precession rate (RAAN drift rate).
   *
   * The nodal precession is caused by Earth's oblateness (J2 perturbation) and
   * causes the right ascension of the ascending node to drift over time.
   *
   * @returns Precession rate in radians per second.
   *
   * @example
   * ```ts
   * const elements = ClassicalElements.fromStateVector(state);
   * const raanDriftPerDay = elements.nodalPrecessionRate * 86400; // rad/day
   * const raanDriftDegreesPerDay = raanDriftPerDay * RAD2DEG; // deg/day
   * ```
   */
  get nodalPrecessionRate(): number {
    const Re = Earth.radiusEquator; // km
    const a = this.semimajorAxis; // km
    const e = this.eccentricity;
    const i = this.inclination; // radians
    const n = this.meanMotion; // rad/s

    // J2 nodal precession: Ω̇ = -3/2 * (Re/a)² * (1-e²)^-2 * J2 * n * cos(i)
    return (-3 / 2) * (Re / a) ** 2 / (1 - e * e) ** 2 * Earth.j2 * n * Math.cos(i);
  }

  /**
   * Returns the RAAN normalized for J2 precession since the epoch.
   *
   * This accounts for the secular drift of the right ascension due to
   * Earth's oblateness, allowing comparison of RAAN values across different epochs.
   *
   * @param targetEpoch - The epoch to normalize the RAAN to.
   * @returns The normalized RAAN in radians, wrapped to [0, 2π).
   *
   * @example
   * ```ts
   * const elements = ClassicalElements.fromStateVector(state);
   * const futureEpoch = elements.epoch.roll(86400); // 1 day later
   * const normalizedRaan = elements.normalizedRaan(futureEpoch);
   * ```
   */
  normalizedRaan(targetEpoch: EpochUTC): Radians {
    const deltaSeconds = targetEpoch.difference(this.epoch);
    const precessionRad = this.nodalPrecessionRate * deltaSeconds;
    const newRaan = this.rightAscension + precessionRad;

    // Wrap to [0, 2π)
    return (((newRaan % TAU) + TAU) % TAU) as Radians;
  }
}
