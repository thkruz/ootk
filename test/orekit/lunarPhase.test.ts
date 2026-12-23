import { expect, it } from 'vitest';
import { Kilometers, Moon, Vector3D } from '../../src/main';

const epoch = Date.UTC(2024, 0, 1);

it('tracks unequal lunar quarters against Orekit 14 DE440 ecliptic longitude crossings', () => {
  // Hours after the epoch, from unwrapped IERS 2010 ecliptic longitudes on a six-hour grid.
  // The geometric DE440 convention differs slightly from Astronomy Engine's apparent longitude.
  const hours = { thirdQuarter: 75.51979317, newMoon: 251.96662799, firstQuarter: 411.88733866, fullMoon: 593.91209283 };
  const { next, phaseValue } = Moon.getPhase(epoch);

  expect(Math.abs(phaseValue * 360 - 235.94760368)).toBeLessThan(0.002);
  for (const type of Object.keys(hours) as (keyof typeof hours)[]) {
    expect(Math.abs(next[type].value - epoch - hours[type] * 3600000)).toBeLessThan(10000);
  }
  expect(Moon.getPhase(epoch + 76 * 3600000).next.type).toBe('newMoon');
});

it('measures the illuminated fraction at the Moon for geocentric and displaced observers', () => {
  // Orekit DE440 GCRF positions, normalized dot product of Moon-to-Sun and Moon-to-observer.
  const date = new Date(epoch);
  const cases = [[0, 0, 0, 0.78037645], [6378, 0, 0, 0.77773691], [0, -6378, 0, 0.7858799], [0, 0, 42164, 0.76464385]];

  expect(Moon.getPhase(date).fraction).toBe(Moon.getIlluminationFraction(date));
  for (const [x, y, z, expected] of cases) {
    const observer = new Vector3D(x as Kilometers, y as Kilometers, z as Kilometers);

    expect(Math.abs(Moon.getIlluminationFraction(date, observer) - expected)).toBeLessThan(2e-5);
  }
});
