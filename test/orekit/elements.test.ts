import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EpochUTC, J2000, Kilometers, KilometersPerSecond, Vector3D, newtonM } from '../../src/main';

type Triple = [number, number, number];
type Sample = [[number, number, number, number, number, number], number, Triple, Triple];
const { elements }: { elements: Sample[] } = JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url), 'utf8'));
const epoch = EpochUTC.fromDateTimeString('2000-01-01T11:58:55.816Z');

describe('Orekit Cartesian element round trips', () => {
  it('covers both orbit families', () => {
    expect(elements.filter(([[, e]]) => e > 1)).toHaveLength(8);
    expect(elements.filter(([[, e]]) => e < 1)).toHaveLength(6);
  });

  for (const [[, e, i, node, periapsis, anomaly], mean, position, velocity] of elements) {
    it(`e=${e}, i=${i}, node=${node}, periapsis=${periapsis}, anomaly=${anomaly}`, () => {
      const state = new J2000(
        epoch,
        new Vector3D(...position) as Vector3D<Kilometers>,
        new Vector3D(...velocity) as Vector3D<KilometersPerSecond>,
      );
      const classical = state.toClassicalElements();
      const equinoctial = classical.toEquinoctialElements();
      // At |M| = 100 these states are over 1.5 million km from the origin.
      const distant = Math.abs(mean) >= 100;

      // Far from periapsis the position and velocity are nearly parallel,
      // so the orbital plane is less well determined from the Cartesian input.
      expect(Math.abs(classical.inclination - i)).toBeLessThan(distant ? 1e-13 : 1e-14);
      if (e > 1) {
        // The mean anomaly of a hyperbola is signed and can exceed a full turn.
        const recovered = equinoctial.lambda - Math.atan2(equinoctial.h, equinoctial.k);

        expect(Math.abs(recovered - mean)).toBeLessThan(distant ? 1e-10 : 1e-11);
      }
      for (const result of [classical.toJ2000(), equinoctial.toPositionVelocity()]) {
        expect(result.position.subtract(state.position).magnitude()).toBeLessThan(distant ? 1e-6 : 1e-7);
        expect(result.velocity.subtract(state.velocity).magnitude()).toBeLessThan(1e-10);
      }
    });
  }
});

describe('Large signed hyperbolic anomalies', () => {
  it.each([-1000, -100, 100, 1000])('solves Kepler’s equation at M=%i', (mean) => {
    const e = 1.6;
    const { e0, nu } = newtonM(e, mean);

    expect(Math.abs(e * Math.sinh(e0) - e0 - mean)).toBeLessThan(1e-11);
    expect(Math.sign(nu)).toBe(Math.sign(mean));
  });
});
