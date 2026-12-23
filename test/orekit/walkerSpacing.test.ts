import { describe, expect, it } from 'vitest';
import { ConstellationGenerator, Degrees, Kilometers, Tle } from '../../src/main';

const epoch = new Date('2024-04-09T12:00:00Z');

describe('Walker Delta slot convention', () => {
  it('spaces nominal true anomalies uniformly, including wrapped plane offsets', () => {
    const slots = ConstellationGenerator.walker(550 as Kilometers, 53 as Degrees, 72, 12, 11, epoch);
    const e = 0.0001;

    for (const [index, slot] of slots.entries()) {
      const plane = Math.floor(index / 6);
      const phase = (12 * (index % 6) + 11 * plane) * 2 * Math.PI / 72;
      // Independent true-to-eccentric anomaly conversion, then Kepler's equation.
      const eccentric = Math.atan2(Math.sqrt(1 - e * e) * Math.sin(phase), e + Math.cos(phase));
      const mean = eccentric - e * Math.sin(eccentric);
      const delta = Tle.meanAnomaly(slot.tle2) * Math.PI / 180 - mean;

      expect(Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta)))).toBeLessThan(0.000051 * Math.PI / 180);
    }
  });

  it('matches Orekit TLE propagation for a quarter turn in true anomaly', () => {
    const slot = ConstellationGenerator.fromPattern('550:53:24/3/1', epoch)[2];

    // Orekit WalkerConstellation uses 90 degrees of mean anomaly for this slot.
    // TLEPropagator instead consumes the actual generated elements in TEME.
    expect(Tle.meanAnomaly(slot.tle2)).toBe(89.9885);
    const position = slot.eci(epoch)!.position;

    expect(Math.hypot(
      position.x - 0.004716509456825043,
      position.y - 4166.998970956694,
      position.z - 5525.990983985498,
    )).toBeLessThan(1e-6);
  });
});
