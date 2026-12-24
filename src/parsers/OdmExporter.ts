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

import { TEME } from '../coordinate/TEME';
import { Vector3D } from '../operations/Vector3D';
import { EpochUTC } from '../time/EpochUTC';
import type { J2000 } from '../coordinate/J2000';
import { earthGravityParam, RAD2DEG } from '../utils/constants';
import type { Satellite } from '../objects/Satellite';
import type { OpmExportOptions, OemExportOptions, OemFromStateVectorsOptions, OmmExportOptions } from './OdmTypes';

/**
 * Exporter for CCSDS Orbit Data Messages (ODM) in KVN format.
 *
 * Supports three message types from the CCSDS 502.0-B-3 standard:
 * - **OPM** (Orbit Parameter Message): single-epoch state vector
 * - **OEM** (Orbit Ephemeris Message): propagated ephemeris over a time span
 * - **OMM** (Orbit Mean-Elements Message): mean orbital elements (TLE equivalent)
 *
 * @see https://public.ccsds.org/Pubs/502x0b3e1.pdf CCSDS ODM Standard
 *
 * @example
 * ```typescript
 * const opm = OdmExporter.formatOpm(satellite, new Date(), {
 *   originator: 'KeepTrack',
 *   includeKeplerian: true,
 * });
 *
 * const oem = OdmExporter.formatOem(satellite, startTime, 24, 60);
 *
 * const omm = OdmExporter.formatOmm(satellite);
 * ```
 */
export class OdmExporter {
  private constructor() {
    // Static-only utility class
  }

  // ==========================================================================
  // OPM: Orbit Parameter Message
  // ==========================================================================

  /**
   * Export a satellite's state at a given epoch as OPM KVN.
   * @param satellite - The satellite to export
   * @param date - The epoch for the state vector
   * @param options - Export configuration
   * @returns OPM KVN format string
   */
  static formatOpm(satellite: Satellite, date: Date, options: OpmExportOptions = {}): string {
    const refFrame = options.refFrame ?? 'TEME';
    const lines: string[] = [];

    // Header
    lines.push('CCSDS_OPM_VERS = 2.0');
    OdmExporter.appendComments_(lines, options.comments);
    lines.push(`CREATION_DATE = ${OdmExporter.formatDateTime_(new Date())}`);
    lines.push(`ORIGINATOR = ${options.originator ?? 'KeepTrack'}`);
    if (options.messageId) {
      lines.push(`MESSAGE_ID = ${options.messageId}`);
    }
    lines.push('');

    // Metadata (CCSDS 502.0-B-3 section 3.2.3: OPM KVN has no META_START/META_STOP; those exist only in OEM)
    lines.push(`OBJECT_NAME = ${satellite.name}`);
    lines.push(`OBJECT_ID = ${satellite.intlDes}`);
    lines.push('CENTER_NAME = EARTH');
    lines.push(`REF_FRAME = ${refFrame}`);
    lines.push('TIME_SYSTEM = UTC');
    lines.push('');

    // State vector
    const stateEpoch = OdmExporter.formatDateTime_(date);

    let state: J2000 | TEME;

    if (refFrame === 'EME2000') {
      state = satellite.toJ2000(date);
    } else {
      const pv = satellite.eci(date);

      if (!pv || !pv.position || !pv.velocity) {
        throw new Error('SGP4 propagation failed for OPM export');
      }
      const { position, velocity } = pv;

      state = new TEME(
        EpochUTC.fromDateTime(date),
        new Vector3D(position.x, position.y, position.z),
        new Vector3D(velocity.x, velocity.y, velocity.z),
      );
    }
    lines.push(`EPOCH = ${stateEpoch}`);
    lines.push(`X = ${OdmExporter.formatNumber_(state.position.x)} [km]`);
    lines.push(`Y = ${OdmExporter.formatNumber_(state.position.y)} [km]`);
    lines.push(`Z = ${OdmExporter.formatNumber_(state.position.z)} [km]`);
    lines.push(`X_DOT = ${OdmExporter.formatNumber_(state.velocity.x)} [km/s]`);
    lines.push(`Y_DOT = ${OdmExporter.formatNumber_(state.velocity.y)} [km/s]`);
    lines.push(`Z_DOT = ${OdmExporter.formatNumber_(state.velocity.z)} [km/s]`);

    // Both representations share the message's REF_FRAME.
    if (options.includeKeplerian) {
      lines.push('');
      const ce = state.toClassicalElements(earthGravityParam);

      lines.push(`SEMI_MAJOR_AXIS = ${OdmExporter.formatNumber_(ce.semimajorAxis)} [km]`);
      lines.push(`ECCENTRICITY = ${ce.eccentricity.toFixed(12)}`);
      lines.push(`INCLINATION = ${OdmExporter.formatNumber_(ce.inclination * RAD2DEG)} [deg]`);
      lines.push(`RA_OF_ASC_NODE = ${OdmExporter.formatNumber_(ce.rightAscension * RAD2DEG)} [deg]`);
      lines.push(`ARG_OF_PERICENTER = ${OdmExporter.formatNumber_(ce.argPerigee * RAD2DEG)} [deg]`);
      lines.push(`TRUE_ANOMALY = ${OdmExporter.formatNumber_(ce.trueAnomaly * RAD2DEG)} [deg]`);
      lines.push(`GM = ${earthGravityParam.toFixed(4)} [km**3/s**2]`);
    }

    return lines.join('\n');
  }

  // ==========================================================================
  // OEM: Orbit Ephemeris Message
  // ==========================================================================

  /**
   * Export propagated ephemeris as OEM KVN.
   * @param satellite - The satellite to export
   * @param startTime - Start of ephemeris span
   * @param spanHours - Duration in hours
   * @param stepSec - Step size in seconds
   * @param options - Export configuration
   * @returns OEM KVN format string
   */
  static formatOem(
    satellite: Satellite,
    startTime: Date,
    spanHours: number,
    stepSec: number,
    options: OemExportOptions = {},
  ): string {
    const refFrame = options.refFrame ?? 'TEME';
    const totalSeconds = spanHours * 3600;
    const numPoints = Math.floor(totalSeconds / stepSec) + 1;
    const dataLines: string[] = [];
    let firstTime: Date | null = null;
    let lastTime: Date | null = null;

    // Ephemeris data (propagation failures are skipped, so START/STOP_TIME follow the emitted points)
    for (let i = 0; i < numPoints; i++) {
      const time = new Date(startTime.getTime() + i * stepSec * 1000);
      let pos: { x: number; y: number; z: number } | null = null;
      let vel: { x: number; y: number; z: number } | null = null;

      if (refFrame === 'EME2000') {
        try {
          const j2k = satellite.toJ2000(time);

          pos = j2k.position;
          vel = j2k.velocity;
        } catch {
          // Skip points where propagation fails
        }
      } else {
        const pv = satellite.eci(time);

        if (pv?.position && pv?.velocity) {
          pos = pv.position;
          vel = pv.velocity;
        }
      }

      if (pos && vel) {
        firstTime ??= time;
        lastTime = time;
        dataLines.push([
          OdmExporter.formatDateTime_(time),
          OdmExporter.formatNumber_(pos.x),
          OdmExporter.formatNumber_(pos.y),
          OdmExporter.formatNumber_(pos.z),
          OdmExporter.formatNumber_(vel.x),
          OdmExporter.formatNumber_(vel.y),
          OdmExporter.formatNumber_(vel.z),
        ].join('  '));
      }
    }

    const lines: string[] = [];

    // Header
    lines.push('CCSDS_OEM_VERS = 2.0');
    OdmExporter.appendComments_(lines, options.comments);
    lines.push(`CREATION_DATE = ${OdmExporter.formatDateTime_(new Date())}`);
    lines.push(`ORIGINATOR = ${options.originator ?? 'KeepTrack'}`);
    if (options.messageId) {
      lines.push(`MESSAGE_ID = ${options.messageId}`);
    }
    lines.push('');

    // Metadata
    lines.push('META_START');
    lines.push(`OBJECT_NAME = ${satellite.name}`);
    lines.push(`OBJECT_ID = ${satellite.intlDes}`);
    lines.push('CENTER_NAME = EARTH');
    lines.push(`REF_FRAME = ${refFrame}`);
    lines.push('TIME_SYSTEM = UTC');
    lines.push(`START_TIME = ${OdmExporter.formatDateTime_(firstTime ?? startTime)}`);
    lines.push(`STOP_TIME = ${OdmExporter.formatDateTime_(lastTime ?? new Date(startTime.getTime() + totalSeconds * 1000))}`);
    lines.push(`INTERPOLATION = ${options.interpolation ?? 'LAGRANGE'}`);
    lines.push(`INTERPOLATION_DEGREE = ${options.interpolationDegree ?? 7}`);
    lines.push('META_STOP');
    lines.push('');
    lines.push(...dataLines);

    return lines.join('\n');
  }

  // ==========================================================================
  // OEM from State Vectors: direct J2000 array export
  // ==========================================================================

  /**
   * Export an array of J2000 state vectors as OEM KVN.
   *
   * Unlike {@link formatOem}, which propagates a TLE-based satellite, this
   * method rotates pre-computed J2000 states to the requested output frame
   * (EME2000 by default). Convert raw OEM data in other frames to J2000 first.
   *
   * @param stateVectors - Array of J2000 state vectors to export
   * @param metadata - Object identification metadata
   * @param options - Export configuration
   * @returns OEM KVN format string
   */
  static formatOemFromStateVectors(
    stateVectors: J2000[],
    metadata: {
      objectName: string;
      objectId: string;
    },
    options: OemFromStateVectorsOptions = {},
  ): string {
    if (stateVectors.length === 0) {
      throw new Error('Cannot export OEM with no state vectors');
    }

    const refFrame = options.refFrame ?? 'EME2000';
    const centerName = options.centerName ?? 'EARTH';
    const startTime = stateVectors[0].epoch;
    const stopTime = stateVectors[stateVectors.length - 1].epoch;
    const lines: string[] = [];

    // Header
    lines.push('CCSDS_OEM_VERS = 2.0');
    OdmExporter.appendComments_(lines, options.comments);
    lines.push(`CREATION_DATE = ${OdmExporter.formatDateTime_(new Date())}`);
    lines.push(`ORIGINATOR = ${options.originator ?? 'KeepTrack'}`);
    if (options.messageId) {
      lines.push(`MESSAGE_ID = ${options.messageId}`);
    }
    lines.push('');

    // Metadata
    lines.push('META_START');
    lines.push(`OBJECT_NAME = ${metadata.objectName}`);
    lines.push(`OBJECT_ID = ${metadata.objectId}`);
    lines.push(`CENTER_NAME = ${centerName}`);
    lines.push(`REF_FRAME = ${refFrame}`);
    lines.push('TIME_SYSTEM = UTC');
    lines.push(`START_TIME = ${OdmExporter.formatEpoch_(startTime)}`);
    lines.push(`STOP_TIME = ${OdmExporter.formatEpoch_(stopTime)}`);
    lines.push(`INTERPOLATION = ${options.interpolation ?? 'LAGRANGE'}`);
    lines.push(`INTERPOLATION_DEGREE = ${options.interpolationDegree ?? 7}`);
    lines.push('META_STOP');
    lines.push('');

    // Ephemeris data
    for (const sv of stateVectors) {
      const epoch = OdmExporter.formatEpoch_(sv.epoch);
      const { position, velocity } = refFrame === 'TEME' ? sv.toTEME() : sv;

      lines.push([
        epoch,
        OdmExporter.formatNumber_(position.x),
        OdmExporter.formatNumber_(position.y),
        OdmExporter.formatNumber_(position.z),
        OdmExporter.formatNumber_(velocity.x),
        OdmExporter.formatNumber_(velocity.y),
        OdmExporter.formatNumber_(velocity.z),
      ].join('  '));
    }

    return lines.join('\n');
  }

  // ==========================================================================
  // OMM: Orbit Mean-Elements Message
  // ==========================================================================

  /**
   * Export a satellite's mean elements as OMM KVN.
   * @param satellite - The satellite to export
   * @param options - Export configuration
   * @returns OMM KVN format string
   */
  static formatOmm(satellite: Satellite, options: OmmExportOptions = {}): string {
    const lines: string[] = [];

    // Header
    lines.push('CCSDS_OMM_VERS = 2.0');
    OdmExporter.appendComments_(lines, options.comments);
    lines.push(`CREATION_DATE = ${OdmExporter.formatDateTime_(new Date())}`);
    lines.push(`ORIGINATOR = ${options.originator ?? 'KeepTrack'}`);
    if (options.messageId) {
      lines.push(`MESSAGE_ID = ${options.messageId}`);
    }
    lines.push('');

    // Metadata (CCSDS 502.0-B-3 section 4.2.3: OMM KVN has no META_START/META_STOP; those exist only in OEM)
    lines.push(`OBJECT_NAME = ${satellite.name}`);
    lines.push(`OBJECT_ID = ${satellite.intlDes}`);
    lines.push('CENTER_NAME = EARTH');
    lines.push('REF_FRAME = TEME');
    lines.push('TIME_SYSTEM = UTC');
    lines.push('MEAN_ELEMENT_THEORY = SGP4');
    lines.push('');

    // Mean elements
    lines.push(`EPOCH = ${OdmExporter.formatTleEpoch_(satellite.epochYear, satellite.epochDay)}`);
    lines.push(`MEAN_MOTION = ${satellite.meanMotion.toFixed(8)} [rev/day]`);
    lines.push(`ECCENTRICITY = ${satellite.eccentricity.toFixed(7)}`);
    lines.push(`INCLINATION = ${satellite.inclination.toFixed(4)} [deg]`);
    lines.push(`RA_OF_ASC_NODE = ${satellite.rightAscension.toFixed(4)} [deg]`);
    lines.push(`ARG_OF_PERICENTER = ${satellite.argOfPerigee.toFixed(4)} [deg]`);
    lines.push(`MEAN_ANOMALY = ${satellite.meanAnomaly.toFixed(4)} [deg]`);
    lines.push('');

    // TLE parameters
    lines.push(`EPHEMERIS_TYPE = ${OdmExporter.getEphemerisType_(satellite)}`);
    lines.push(`CLASSIFICATION_TYPE = ${OdmExporter.getClassificationType_(satellite)}`);
    lines.push(`NORAD_CAT_ID = ${satellite.sccNum}`);
    lines.push(`ELEMENT_SET_NO = ${OdmExporter.getElementSetNo_(satellite)}`);
    lines.push(`REV_AT_EPOCH = ${OdmExporter.getRevAtEpoch_(satellite)}`);
    lines.push(`BSTAR = ${satellite.bstar.toExponential(5)} [1/ER]`);
    // TLE fields store n'/2 and n''/6. Include the factors in the units.
    lines.push(`MEAN_MOTION_DOT = ${satellite.meanMoDev1.toExponential(7)} [2rev/d**2]`);
    lines.push(`MEAN_MOTION_DDOT = ${satellite.meanMoDev2.toExponential(5)} [6rev/d**3]`);

    return lines.join('\n');
  }

  /**
   * Export multiple satellites' mean elements as concatenated OMM KVN blocks.
   * @param satellites - Array of satellites
   * @param options - Export configuration
   * @returns OMM KVN format string with all satellites
   */
  static formatOmmCatalog(satellites: Satellite[], options: OmmExportOptions = {}): string {
    return satellites
      .map((sat, i) => {
        const satOptions = { ...options };

        if (options.messageId) {
          satOptions.messageId = `${options.messageId}-${i + 1}`;
        }

        return OdmExporter.formatOmm(sat, satOptions);
      })
      .join('\n\n');
  }

  // ==========================================================================
  // Private helpers
  // ==========================================================================

  /**
   * Format Date to CCSDS datetime string: YYYY-MM-DDTHH:MM:SS.ssssss
   */
  private static formatDateTime_(date: Date): string {
    const y = date.getUTCFullYear();
    const mo = (date.getUTCMonth() + 1).toString().padStart(2, '0');
    const d = date.getUTCDate().toString().padStart(2, '0');
    const h = date.getUTCHours().toString().padStart(2, '0');
    const mi = date.getUTCMinutes().toString().padStart(2, '0');
    const s = date.getUTCSeconds().toString().padStart(2, '0');
    const ms = date.getUTCMilliseconds().toString().padStart(3, '0');

    return `${y}-${mo}-${d}T${h}:${mi}:${s}.${ms}000`;
  }

  /** Round to microseconds before passing whole milliseconds to Date. */
  private static formatEpoch_(epoch: EpochUTC): string {
    const seconds = Math.floor(epoch.posix);
    const micros = Math.round((epoch.posix - seconds) * 1e6);
    const date = new Date(seconds * 1000 + Math.floor(micros / 1000));

    return OdmExporter.formatDateTime_(date).slice(0, -3) + (micros % 1000).toString().padStart(3, '0');
  }

  /**
   * Format number with 9 decimal places.
   */
  private static formatNumber_(value: number): string {
    return value.toFixed(9);
  }

  /**
   * Append COMMENT lines if provided.
   */
  private static appendComments_(lines: string[], comments?: string[]): void {
    if (comments) {
      for (const comment of comments) {
        lines.push(`COMMENT ${comment}`);
      }
    }
  }

  /**
   * Preserve the TLE's 864-microsecond ticks across the millisecond Date conversion.
   */
  private static formatTleEpoch_(epochYear: number, epochDay: number): string {
    const fullYear = epochYear < 57 ? 2000 + epochYear : 1900 + epochYear;
    const day = Math.floor(epochDay);
    const micros = Math.round((epochDay - day) * 86_400_000_000);
    const date = new Date(Date.UTC(fullYear, 0, day) + Math.floor(micros / 1000));

    return OdmExporter.formatDateTime_(date).slice(0, -3) + (micros % 1000).toString().padStart(3, '0');
  }

  /**
   * Extract ephemeris type from TLE line 1 column 62 (0-indexed).
   */
  private static getEphemerisType_(satellite: Satellite): number {
    if (satellite.tle1) {
      const val = parseInt(satellite.tle1.charAt(62), 10);

      return isNaN(val) ? 0 : val;
    }

    return 0;
  }

  /**
   * Extract classification type from TLE line 1 column 7 (0-indexed).
   */
  private static getClassificationType_(satellite: Satellite): string {
    if (satellite.tle1) {
      const c = satellite.tle1.charAt(7);

      return c === 'C' || c === 'S' ? c : 'U';
    }

    return 'U';
  }

  /**
   * Extract element set number from TLE line 1 columns 64-67 (0-indexed).
   */
  private static getElementSetNo_(satellite: Satellite): number {
    if (satellite.tle1) {
      const val = parseInt(satellite.tle1.substring(64, 68).trim(), 10);

      return isNaN(val) ? 999 : val;
    }

    return 999;
  }

  /**
   * Extract revolution number at epoch from TLE line 2 columns 63-67 (0-indexed).
   */
  private static getRevAtEpoch_(satellite: Satellite): number {
    if (satellite.tle2) {
      const val = parseInt(satellite.tle2.substring(63, 68).trim(), 10);

      return isNaN(val) ? 0 : val;
    }

    return 0;
  }
}
