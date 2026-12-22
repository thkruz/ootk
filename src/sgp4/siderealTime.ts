import type { GreenwichMeanSiderealTime } from '../types/types';
import { DEG2RAD, TAU } from '../utils/constants';

/** Vallado (2004), Eq. 3-45. Input is Julian centuries of UT1 since J2000. */
export function gmstFromCenturies(t: number): GreenwichMeanSiderealTime {
  const seconds = -6.2e-6 * t * t * t + 0.093104 * t * t + (876600 * 3600 + 8640184.812866) * t + 67310.54841;
  const angle = ((seconds * DEG2RAD) / 240) % TAU;

  return (angle < 0 ? angle + TAU : angle) as GreenwichMeanSiderealTime;
}
