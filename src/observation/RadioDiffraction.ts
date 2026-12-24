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
import { cKmPerSec } from '../utils/constants';
import { validateTerrainSampling } from './RadioData';
import { radioRefractiveIndex } from './RadioProfile';
import type { RadioRay, RadioRayOptions } from './RadioRay';
import type { TerrainSample } from './RadioTerrain';
import { radioRayPath } from './radioRaySolver';

const R = 6370;

export interface RadioFresnelClearance {
  /** Surface arc from the station in km. */
  distanceKm: number;
  /** Positive when the ray passes above the crest. */
  perpendicularClearanceKm: number;
  /** First free-space Fresnel radius at the ray point in km. */
  radiusKm: number;
  clearanceFraction: number;
}

export interface RadioKnifeEdge extends RadioFresnelClearance {
  /** Dimensionless diffraction parameter, positive for obstruction. */
  nu: number;
  /** Coherent isolated-edge estimate. Constructive interference can produce negative loss. */
  idealLossDb: number;
}

/** ITU-R P.526-16 Eq. 2, first Fresnel zone. Both finite legs must be positive. */
export function fresnelRadiusKm(frequencyHz: number, firstLegKm: number, secondLegKm: number): number {
  if (![frequencyHz, firstLegKm, secondLegKm].every((x) => x > 0 && Number.isFinite(x))) {
    throw new ValidationError('Expected positive finite frequency in Hz and leg lengths in km');
  }
  const shorter = Math.min(firstLegKm, secondLegKm);
  const longer = Math.max(firstLegKm, secondLegKm);

  return Math.sqrt(cKmPerSec / frequencyHz * shorter / (1 + shorter / longer));
}

// Positive nodes and weights of the 12-point Gauss-Legendre rule.
const nodes = [
  0.1252334085114689, 0.3678314989981802, 0.5873179542866175,
  0.7699026741943047, 0.9041172563704749, 0.9815606342467192,
];
const weights = [
  0.2491470458134028, 0.2334925365383548, 0.2031674267230659,
  0.1600783285433462, 0.1069393259953184, 0.0471753363865118,
];

/** ITU-R P.526-16 Eq. 30 for a single ideal knife edge, including lit-side oscillations. */
export function knifeEdgeLossDb(nu: number): number {
  if (!Number.isFinite(nu)) {
    throw new ValidationError('Expected a finite diffraction parameter');
  }
  // Rotate the normalized Fresnel tail from |nu| by π/4. Scaling the integration
  // variable by 1 + |nu| keeps the exponential envelope resolved deep in shadow.
  const v = Math.abs(nu);
  const scale = 1 / (1 + v);
  let real = 0;
  let imag = 0;

  for (let j = 0; j < 18; j++) {
    for (let i = 0; i < nodes.length; i++) {
      for (let sign = -1; sign <= 1; sign += 2) {
        const t = (j + 0.5 + 0.5 * sign * nodes[i]) * scale;
        const phase = Math.PI * (v * t) / Math.SQRT2;
        const amplitude = weights[i] * Math.exp(-phase - Math.PI * t * t / 2);

        real += amplitude * Math.cos(phase);
        imag += amplitude * Math.sin(phase);
      }
    }
  }
  const factor = scale / (2 * Math.SQRT2);

  if (nu >= 0) {
    return -20 * Math.log10(factor * Math.hypot(real, imag));
  }
  // The lit side is the full field minus the complex shadow field.
  if (v > 1e15) {
    return 0;
  }
  const phase = Math.PI / 2 * ((v * v) % 4);
  const c = Math.cos(phase);
  const s = Math.sin(phase);

  return -20 * Math.log10(Math.hypot(1 - factor * (real * c - imag * s), factor * (real * s + imag * c)));
}

function chord(a: number, b: number, distanceKm: number): number {
  return Math.hypot(a - b, 2 * Math.sqrt(a * b) * Math.sin(distanceKm / (2 * R)));
}

function screen(options: RadioRayOptions, ray: RadioRay, frequencyHz: number) {
  const { stationHeightKm: h, targetHeightKm: target } = options;

  if (!ray.visible || ray.stationHeightKm !== h || ray.targetHeightKm !== target ||
    ray.geometricElevation !== options.elevation || ray.profile !== (options.profile ?? 'global')) {
    throw new ValidationError('Expected a resolved visible radio ray for the specified geometry and profile');
  }
  const path = radioRayPath(h, target, ray.profile, ray.apparentElevation, ray.tangentHeightKm);
  const invariant = (R + h) * radioRefractiveIndex(h, ray.profile) * Math.cos(ray.apparentElevation);

  function at({ distanceKm, heightKm }: TerrainSample): RadioFresnelClearance {
    if (!(distanceKm > 0 && distanceKm < path.distanceKm) || !Number.isFinite(heightKm)) {
      throw new ValidationError('The crest must have finite height and lie strictly between the endpoints');
    }
    const z = path.heightAt(distanceKm);
    const r = R + z;
    const cosElevation = Math.min(1, invariant / (r * radioRefractiveIndex(z, ray.profile)));
    const perpendicularClearanceKm = (z - heightKm) * cosElevation;
    const first = chord(R + h, r, distanceKm);
    const second = chord(r, R + target, path.distanceKm - distanceKm);
    const radiusKm = fresnelRadiusKm(frequencyHz, first, second);

    return { distanceKm, perpendicularClearanceKm, radiusKm, clearanceFraction: perpendicularClearanceKm / radiusKm };
  }

  return { at, distanceKm: path.distanceKm };
}

/**
 * Sensitivity estimate for one isolated, sharp crest. Uses chord lengths and
 * local normal clearance on the selected ray. Curvature, focusing and other
 * paths can change the field. Do not sum losses across a terrain profile.
 */
export function radioKnifeEdge(options: RadioRayOptions, ray: RadioRay, edge: TerrainSample, frequencyHz: number): RadioKnifeEdge {
  const sample = screen(options, ray, frequencyHz).at(edge);
  const nu = -Math.SQRT2 * sample.clearanceFraction;

  return { ...sample, nu, idealLossDb: knifeEdgeLossDb(nu) };
}

/**
 * Least fractional first-zone clearance among supplied interior samples.
 * Terrain must span the path. Sampling can miss intermediate intrusions.
 * The antenna endpoints have zero Fresnel radius and are excluded.
 */
export function radioFresnelClearance(options: RadioRayOptions, ray: RadioRay, terrain: readonly TerrainSample[],
  frequencyHz: number, maxGapKm?: number): RadioFresnelClearance {
  validateTerrainSampling(terrain, maxGapKm);
  const path = screen(options, ray, frequencyHz);

  if (terrain[terrain.length - 1].distanceKm < path.distanceKm - 1e-7) {
    throw new ValidationError('Terrain must cover the path through the target ground distance');
  }
  let lowest: RadioFresnelClearance | undefined;

  for (let i = 1; i < terrain.length && terrain[i].distanceKm < path.distanceKm - 1e-7; i++) {
    const sample = path.at(terrain[i]);

    if (!lowest || sample.clearanceFraction < lowest.clearanceFraction) {
      lowest = sample;
    }
  }
  if (!lowest) {
    throw new ValidationError('Fresnel screening needs an interior terrain sample');
  }

  return lowest;
}
