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

export * from './ObservationUtils';
export { Observation } from './Observation';
export { ObservationOptical } from './ObservationOptical';
export { ObservationRadar } from './ObservationRadar';
export { RadecGeocentric } from './RadecGeocentric';
export { RadecTopocentric } from './RadecTopocentric';
export { RAE } from './RAE';

export { oneWayObservation, type OneWayObservation } from './OneWayObservation';
export { twoWayRadarObservation, type TwoWayRadarObservation } from './TwoWayRadarObservation';
export { opticalRefraction, troposphericDelay, type StationWeather } from './Atmosphere';
export { countDoppler, type CountDoppler } from './CountDoppler';
export { earthShapiroDelay } from './Shapiro';
export { klobucharDelay, type KlobucharModel, type IonosphericDelay } from './Ionosphere';
export type { SignalOptions } from './signalLeg';

export { radioRefractiveIndex, type RadioProfile } from './RadioProfile';
export { traceRadioPaths, type RadioPath, type RadioPaths } from './RadioRay';
export { traceRadioRay, traceRadioRayFromRae, type RadioRayOptions, type RadioRay } from './RadioRay';
export { createMeasuredRadioProfile, type MeasuredRadioProfile, type RadioWeatherSample } from './MeasuredRadioProfile';
export { analyzeRadioLaunch, detectRadioDucts, type RadioDuct, type RadioLaunch } from './RadioDuct';
export { checkRadioPathTerrain, checkRadioTerrain, type TerrainSample, type RadioTerrainResult } from './RadioTerrain';
export { parseIgraSounding, validateTerrainSampling, type IgraOptions, type IgraSounding } from './RadioData';
export {
  fresnelRadiusKm, knifeEdgeLossDb, radioKnifeEdge, radioFresnelClearance,
  type RadioKnifeEdge, type RadioFresnelClearance,
} from './RadioDiffraction';
export { radioPhaseSensitivity, type RadioPhaseSensitivity, type RadioUncertainty } from './RadioSensitivity';
export {
  doubleKnifeEdge, grazingScreenLossDb, type DoubleKnifeEdgeOptions, type DoubleKnifeEdgeResult,
} from './RadioMultiEdge';
export { radioInterference, type RadioContribution, type RadioInterference } from './RadioInterference';
export { radioEnsemble, type RadioEnsemble, type RadioPerturbation } from './RadioEnsemble';
export { radioSpreading, type RadioSpreading } from './RadioSpreading';
