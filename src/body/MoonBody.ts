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

import {
  Body,
  Libration,
  MakeTime,
  MoonPhase,
  Observer,
  SearchHourAngle,
  SearchRiseSet,
} from 'astronomy-engine';
import { Vector3D } from '../operations/Vector3D';
import { Degrees, Kilometers, SpaceObjectType } from '../types/types';
import { MS_PER_DAY } from '../utils/constants';
import { CelestialBody, CelestialBodyParams } from './CelestialBody';
import { CelestialBodyType } from './CelestialBodyType';
import { GroundObject } from '../objects/GroundObject';

/**
 * Moon phase information with display data.
 */
export interface MoonPhaseInfo {
  /** Illuminated fraction (0-1) */
  fraction: number;
  /** Phase details with emoji and name */
  phase: {
    from: number;
    to: number;
    id: string;
    emoji: string;
    code: string;
    name: string;
    weight: number;
    css: string;
  };
  /** Lunar ecliptic longitude relative to the Sun, in turns [0, 1) */
  phaseValue: number;
  /** Position angle of the bright limb east of J2000 north, radians */
  angle: number;
  /** Next phase event times, strictly after the query, in UTC milliseconds and ISO format */
  next: {
    value: number;
    date: string;
    type: string;
    newMoon: { value: number; date: string };
    fullMoon: { value: number; date: string };
    firstQuarter: { value: number; date: string };
    thirdQuarter: { value: number; date: string };
  };
}

/**
 * Moon rise/set times result.
 */
export interface MoonTimes {
  rise: Date | null;
  set: Date | null;
  /** Unused, always null (kept for suncalc result-shape compatibility). */
  ye: number | null;
  alwaysUp: boolean | null;
  alwaysDown: boolean | null;
  /** Upper culmination (hour angle 0) between rise and set, or null. */
  highest: Date | null;
}

/**
 * Libration information for the Moon.
 */
export interface LibrationData {
  /** Sub-Earth libration ecliptic latitude (degrees) */
  elat: number;
  /** Sub-Earth libration ecliptic longitude (degrees) */
  elon: number;
  /** Moon's geocentric ecliptic latitude (degrees) */
  mlat: number;
  /** Moon's geocentric ecliptic longitude (degrees) */
  mlon: number;
  /** Distance to Moon (km) */
  distanceKm: Kilometers;
  /** Apparent angular diameter (degrees) */
  diameterDeg: Degrees;
}

/**
 * Moon body with position calculations and phase information.
 *
 * MoonBody provides:
 * - High-precision position calculations via astronomy-engine
 * - Moon phase and illumination calculations
 * - Moonrise/moonset times
 * - Libration data
 *
 * @example
 * ```typescript
 * // Get Moon position
 * const moonPos = Moon.eci(new Date());
 *
 * // Get moon phase
 * const phase = Moon.getPhase(new Date());
 *
 * // Get moonrise/moonset
 * const times = Moon.getMoonTimes(new Date(), observer);
 * ```
 */
export class MoonBody extends CelestialBody {
  // ==================== Physical Constants ====================

  /** Gravitational parameter (km³/s²) */
  static readonly MU = 4902.799;

  /** Equatorial radius (km) */
  static readonly RADIUS = 1738.0 as Kilometers;

  // ==================== Moon Phase Data ====================

  private static readonly moonCycles_ = [
    {
      from: 0,
      to: 0.033863193308711,
      id: 'newMoon',
      emoji: '🌚',
      code: ':new_moon_with_face:',
      name: 'New Moon',
      weight: 1,
      css: 'wi-moon-new',
    },
    {
      from: 0.033863193308711,
      to: 0.216136806691289,
      id: 'waxingCrescentMoon',
      emoji: '🌒',
      code: ':waxing_crescent_moon:',
      name: 'Waxing Crescent',
      weight: 6.3825,
      css: 'wi-moon-wax-cres',
    },
    {
      from: 0.216136806691289,
      to: 0.283863193308711,
      id: 'firstQuarterMoon',
      emoji: '🌓',
      code: ':first_quarter_moon:',
      name: 'First Quarter',
      weight: 1,
      css: 'wi-moon-first-quart',
    },
    {
      from: 0.283863193308711,
      to: 0.466136806691289,
      id: 'waxingGibbousMoon',
      emoji: '🌔',
      code: ':waxing_gibbous_moon:',
      name: 'Waxing Gibbous',
      weight: 6.3825,
      css: 'wi-moon-wax-gibb',
    },
    {
      from: 0.466136806691289,
      to: 0.533863193308711,
      id: 'fullMoon',
      emoji: '🌝',
      code: ':full_moon_with_face:',
      name: 'Full Moon',
      weight: 1,
      css: 'wi-moon-full',
    },
    {
      from: 0.533863193308711,
      to: 0.716136806691289,
      id: 'waningGibbousMoon',
      emoji: '🌖',
      code: ':waning_gibbous_moon:',
      name: 'Waning Gibbous',
      weight: 6.3825,
      css: 'wi-moon-wan-gibb',
    },
    {
      from: 0.716136806691289,
      to: 0.783863193308711,
      id: 'thirdQuarterMoon',
      emoji: '🌗',
      code: ':last_quarter_moon:',
      name: 'Third Quarter',
      weight: 1,
      css: 'wi-moon-third-quart',
    },
    {
      from: 0.783863193308711,
      to: 0.966136806691289,
      id: 'waningCrescentMoon',
      emoji: '🌘',
      code: ':waning_crescent_moon:',
      name: 'Waning Crescent',
      weight: 6.3825,
      css: 'wi-moon-wan-cres',
    },
    {
      from: 0.966136806691289,
      to: 1,
      id: 'newMoon',
      emoji: '🌚',
      code: ':new_moon_with_face:',
      name: 'New Moon',
      weight: 1,
      css: 'wi-moon-new',
    },
  ];

  // ==================== Singleton Instance ====================

  private static instance_: MoonBody | null = null;

  /**
   * Gets the singleton Moon instance.
   */
  static getInstance(): MoonBody {
    if (!MoonBody.instance_) {
      MoonBody.instance_ = new MoonBody();
    }

    return MoonBody.instance_;
  }

  private constructor() {
    super({
      id: 10,
      name: 'Moon',
      type: SpaceObjectType.MOON,
      bodyType: CelestialBodyType.MOON,
      mu: MoonBody.MU,
      radius: MoonBody.RADIUS,
      astronomyBody: Body.Moon,
    } as CelestialBodyParams);
  }

  // ==================== Position Methods ====================

  /**
   * Gets the Moon's position in Earth-Centered Inertial (J2000) coordinates.
   * @param date - The date/time for the position calculation
   * @returns Position vector in kilometers
   */
  eci(date: Date = new Date()): Vector3D<Kilometers> {
    return this.geoVectorToKm(Body.Moon, date);
  }

  /**
   * Gets the Moon's position in heliocentric coordinates.
   * @param date - The date/time for the position calculation
   * @returns Position vector in kilometers (Sun-centered)
   */
  heliocentric(date: Date = new Date()): Vector3D<Kilometers> {
    return this.helioVectorToKm(Body.Moon, date);
  }

  /**
   * Moon's velocity is not provided by astronomy-engine, returns null.
   */
  velocity(_date?: Date): Vector3D | null {
    return null;
  }

  // ==================== Illumination Methods ====================

  /**
   * Gets the Moon's illumination fraction as seen from a position.
   * @param date - The date/time for the calculation
   * @param origin - Observer in geocentric J2000 kilometres (defaults to Earth center)
   * @returns Illumination fraction (0-1)
   */
  getIlluminationFraction(date: Date = new Date(), origin?: Vector3D<Kilometers>): number {
    // Measure the Sun–Moon–observer angle at the Moon using simultaneous positions.
    const moon = this.heliocentric(date);
    const toEarth = this.helioVectorToKm(Body.Earth, date).subtract(moon);
    const toObserver = origin ? toEarth.add(origin) : toEarth;

    return 0.5 * (1 + Math.cos(moon.negate().angle(toObserver)));
  }

  /**
   * Gets the current moon phase angle (0-360 degrees).
   * 0 = new moon, 90 = first quarter, 180 = full moon, 270 = third quarter
   * @param date - The date/time for the calculation
   * @returns Phase angle in degrees
   */
  getPhaseAngle(date: Date = new Date()): Degrees {
    const time = MakeTime(date);

    return MoonPhase(time) as Degrees;
  }

  /**
   * Gets detailed moon phase information including emoji and next phase times.
   * @param date - The date/time for the calculation
   * @returns Detailed phase information
   */
  getPhase(date: Date | number = new Date()): MoonPhaseInfo {
    const dateObj = new Date(date);
    const phaseValue = this.getPhaseAngle(dateObj) / 360;
    const angle = this.brightLimbAngle_(dateObj);
    const types = ['newMoon', 'firstQuarter', 'fullMoon', 'thirdQuarter'] as const;
    const first = (Math.floor(phaseValue * 4) + 1) % 4;
    const type = types[first];
    const events = {} as Pick<MoonPhaseInfo['next'], typeof types[number]>;
    let value = dateObj.getTime();

    for (let i = 0; i < 4; i++) {
      const index = (first + i) % 4;

      value = this.nextQuarter_(value, index * 90);
      events[types[index]] = { value, date: new Date(value).toISOString() };
    }

    let phase = MoonBody.moonCycles_.find((mc) => phaseValue >= mc.from && phaseValue <= mc.to);

    if (!phase) {
      phase = MoonBody.moonCycles_[0];
    }

    return {
      fraction: this.getIlluminationFraction(dateObj),
      phase,
      phaseValue,
      angle,
      next: { type, ...events[type], ...events },
    };
  }

  // ==================== Rise/Set Methods ====================

  /**
   * Gets moonrise and moonset times for a ground location.
   * @param date - The date for calculation
   * @param observer - Ground observer location
   * @param isUtc - If true, treat date as UTC
   * @returns Moonrise/moonset times and visibility info
   */
  getMoonTimes(date: Date, observer: GroundObject, isUtc = false): MoonTimes {
    const date_ = new Date(date);

    if (isUtc) {
      date_.setUTCHours(0, 0, 0, 0);
    } else {
      date_.setHours(0, 0, 0, 0);
    }

    const obs = new Observer(observer.lat, observer.lon, observer.alt * 1000);
    const time = MakeTime(date_);

    const riseTime = SearchRiseSet(Body.Moon, obs, +1, time, 1, 0);
    const setTime = SearchRiseSet(Body.Moon, obs, -1, time, 1, 0);

    const result: MoonTimes = {
      rise: riseTime?.date ?? null,
      set: setTime?.date ?? null,
      ye: null,
      alwaysUp: null,
      alwaysDown: null,
      highest: null,
    };

    if (!riseTime && !setTime) {
      // Moon is either always up or always down
      const { el } = this.getAzEl(observer, date_);

      if (el > 0) {
        result.alwaysUp = true;
        result.alwaysDown = false;
      } else {
        result.alwaysUp = false;
        result.alwaysDown = true;
      }
    } else if (riseTime && setTime) {
      result.alwaysUp = false;
      result.alwaysDown = false;

      const riseMs = riseTime.date.getTime();
      const setMs = setTime.date.getTime();

      if (setMs > riseMs) {
        // Upper culmination (hour angle 0) after the rise. The Moon's rise-to-set interval is
        // not symmetric about culmination because of its fast eastward motion, so the midpoint
        // of rise and set is only an approximation.
        result.highest = SearchHourAngle(Body.Moon, obs, 0, riseTime, +1).time.date;
      }
    } else {
      result.alwaysUp = false;
      result.alwaysDown = false;
    }

    return result;
  }

  // ==================== Libration ====================

  /**
   * Gets the Moon's libration data.
   * @param date - The date/time for the calculation
   * @returns Libration angles and Moon position data
   */
  getLibration(date: Date = new Date()): LibrationData {
    const time = MakeTime(date);
    const lib = Libration(time);

    return {
      elat: lib.elat,
      elon: lib.elon,
      mlat: lib.mlat,
      mlon: lib.mlon,
      distanceKm: lib.dist_km as Kilometers,
      diameterDeg: lib.diam_deg as Degrees,
    };
  }

  /**
   * Gets the Moon's angular diameter.
   * @param date - The date/time for the calculation
   * @returns Angular diameter in degrees
   */
  getAngularDiameterDeg(date: Date = new Date()): Degrees {
    const lib = this.getLibration(date);

    return lib.diameterDeg;
  }

  // ==================== Private Helper Methods ====================

  /** First UTC millisecond at or past the next quarter, including the wrap through zero. */
  private nextQuarter_(start: number, target: number): number {
    let lo = start;
    // A quarter spans roughly 6–9 days. This bracket limits the signed offset to ±180°.
    let hi = lo + 12 * MS_PER_DAY;

    while (hi - lo > 1) {
      const mid = lo + Math.floor((hi - lo) / 2);
      const offset = (this.getPhaseAngle(new Date(mid)) - target + 540) % 360 - 180;

      if (offset < 0) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    return hi;
  }

  private brightLimbAngle_(date: Date): number {
    const earth = this.helioVectorToKm(Body.Earth, date);
    const moon = this.heliocentric(date).subtract(earth);
    const sun = earth.negate();
    const ra = Math.atan2(sun.y, sun.x) - Math.atan2(moon.y, moon.x);
    const sunDec = Math.atan2(sun.z, Math.hypot(sun.x, sun.y));
    const moonDec = Math.atan2(moon.z, Math.hypot(moon.x, moon.y));

    return Math.atan2(
      Math.cos(sunDec) * Math.sin(ra),
      Math.sin(sunDec) * Math.cos(moonDec) - Math.cos(sunDec) * Math.sin(moonDec) * Math.cos(ra),
    );
  }
}

/**
 * Pre-instantiated Moon singleton for convenience.
 *
 * @example
 * ```typescript
 * import { Moon } from 'ootk';
 *
 * const moonPos = Moon.eci(new Date());
 * const phase = Moon.getPhase(new Date());
 * ```
 */
export const Moon = MoonBody.getInstance();
