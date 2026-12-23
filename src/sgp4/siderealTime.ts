import type { GreenwichMeanSiderealTime } from '../types/types';
import { DEG2RAD, MS_PER_DAY, secondsPerDay, TAU } from '../utils/constants';

/** Vallado (2004), Eq. 3-45. Input is Julian centuries of UT1 since J2000. */
export function gmstFromCenturies(t: number): GreenwichMeanSiderealTime {
  const seconds = -6.2e-6 * t * t * t + 0.093104 * t * t + (876600 * 3600 + 8640184.812866) * t + 67310.54841;
  const angle = ((seconds * DEG2RAD) / 240) % TAU;

  return (angle < 0 ? angle + TAU : angle) as GreenwichMeanSiderealTime;
}

/** Vallado Eq. 3-45 with whole rotations removed before evaluating the polynomial.
 * UTC stands in for UT1. Keep the fractional day separate from the slow secular
 * terms to avoid rounding a full Julian date or reducing a large angle.
 */
function gmstFromSplit(posix: number, daySeconds: number): GreenwichMeanSiderealTime {
  const t = (posix - 946728000) / (36525 * secondsPerDay);
  // Midnight origin instead of J2000 noon, hence 67310.54841 - 43200.
  const secular = 24110.54841 + t * (8640184.812866 + t * (0.093104 - 6.2e-6 * t));
  const seconds = (daySeconds + secular) % secondsPerDay;

  return ((seconds < 0 ? seconds + secondsPerDay : seconds) * (TAU / secondsPerDay)) as GreenwichMeanSiderealTime;
}

export function gmstFromUnixSeconds(posix: number, dut1Seconds = 0): GreenwichMeanSiderealTime {
  return gmstFromSplit(posix + dut1Seconds, posix % secondsPerDay + dut1Seconds);
}

export function gmstFromUnixMilliseconds(ms: number): GreenwichMeanSiderealTime {
  return gmstFromSplit(ms / 1000, (ms % MS_PER_DAY) / 1000);
}
