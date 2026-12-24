import type { MeasuredRadioProfile } from '../../src/observation/MeasuredRadioProfile';
import type { RadioRayOptions } from '../../src/observation/RadioRay';
import type { Radians } from '../../src/types/types';

export const frequencyHz = 8.4e9;
export const l1Hz = 1575.42e6;

function geometry(n: number, distanceKm: number): RadioRayOptions & { profile: MeasuredRadioProfile } {
  const phi = distanceKm / 6370;
  const elevation = Math.atan2(4.2 - 2 * 6375 * Math.sin(phi / 2) ** 2, 6375 * Math.sin(phi)) as Radians;
  const profile = {
    heightsKm: [0, 0.4, 0.5, 5],
    indices: [340, 324, n, n - 112.5].map((v) => 1 + v * 1e-6),
  };

  return { stationHeightKm: 0.8, targetHeightKm: 5, elevation, profile };
}

// Independent high-order radial integration and Cartesian shooting use the same knots.
export const multipathOptions = (weak: boolean, distanceKm = 423) => geometry(weak ? 309 : 294, distanceKm);
export const narrowOptions = (distanceKm: number) => geometry(283.6, distanceKm);
