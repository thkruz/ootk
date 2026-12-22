import { Sun } from '../SunBody';
import { Vector3D } from '../../operations/Vector3D';
import { Kilometers } from '../../types/types';

const position = (x: number, y: number, z = 0) => new Vector3D(x, y, z) as Vector3D<Kilometers>;
const distance = 149600000;
const solarRadius = Math.asin(695500 / distance);

// Put the satellite on the negative x axis and keep the apparent solar radius fixed.
const ratioAt = (radius: number, separation: number) => Sun.lightingRatio(
  position(-radius, 0),
  position(distance * Math.cos(separation) - radius, distance * Math.sin(separation)),
);

describe('Sun.lightingRatio near eclipse contacts', () => {
  // Independent 60-decimal circle-intersection areas evaluated at the measured eclipse angles.
  it('preserves the small obscured fraction at polar orbit penumbra entry', () => {
    const satellite = position(-2956.0023950006457, 271.11842306425496, -6701.292794214862);
    const sun = position(140333844.78731737, 48315274.162120394, 20943477.084502712);

    expect(Sun.lightingRatio(satellite, sun)).toBeCloseTo(0.9999999997841682, 14);
  });

  it('resolves the first visible crescent just outside the umbra', () => {
    const inner = Math.asin(6378.137 / 7000) - solarRadius;

    expect(ratioAt(7000, inner + 1e-9)).toBeCloseTo(5.999787683627717e-11, 14);
    expect(ratioAt(7000, inner + 1e-11)).toBeCloseTo(5.999788649627969e-14, 15);
  });

  it.each([7000, 42164, 1500000])('is bounded and monotone across both contacts at %i km', (radius) => {
    const earthRadius = Math.asin(6378.137 / radius);
    const inner = Math.abs(earthRadius - solarRadius);
    const outer = earthRadius + solarRadius;
    const floor = Math.max(0, 1 - (earthRadius / solarRadius) ** 2);
    const offsets = [-1e-7, -1e-9, -1e-11, 0, 1e-11, 1e-9, 1e-7];
    const samples = [inner, outer].flatMap((contact) => offsets.map((offset) => ratioAt(radius, contact + offset)));

    expect(samples[0]).toBeCloseTo(floor, 14);
    expect(samples[samples.length - 1]).toBe(1);
    for (let i = 0; i < samples.length; i++) {
      expect(samples[i]).toBeGreaterThanOrEqual(0);
      expect(samples[i]).toBeLessThanOrEqual(1);
      if (i > 0) {
        expect(samples[i]).toBeGreaterThanOrEqual(samples[i - 1] - 1e-15);
      }
    }
    expect(ratioAt(radius, inner + 1e-11)).toBeGreaterThan(floor);
    expect(ratioAt(radius, outer - 1e-11)).toBeLessThan(1);
  });
});
