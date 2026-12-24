import { describe, expect, it } from 'vitest';
import { Degrees, Kilometers, RepeatGroundTrack } from '../../src/main';

// 233 revolutions in 16 relative nodal days. Semimajor axes from a 60-digit
// Delaunay Hamiltonian solve. Node rates (rad/s) from Orekit 14 DSSTZonal at
// the default OOTK solutions, with the same J2-only field and EME2000 equator.
const cases = [
  { inclination: 51.6, eccentricity: 0.0001, sma: 7016.666976303718, node: -8.952892819044253e-7 },
  { inclination: 150, eccentricity: 0.015, sma: 7159.085175914063, node: 1.1639952176164097e-6 },
  { inclination: undefined, eccentricity: 0.015, sma: 7077.718264086829, node: 1.9909681837564945e-7 },
];

describe('J2 repeat ground track search', () => {
  it.each(cases)('finds 233/16 in a ±10 m window at a = $sma km', ({ inclination, eccentricity, sma, node }) => {
    const results = RepeatGroundTrack.findNearest((sma - 6378.137) as Kilometers, 0.01 as Kilometers, {
      inclination: inclination as Degrees | undefined,
      sunSynchronous: inclination === undefined,
      eccentricity,
      maxDays: 16,
      epoch: new Date('2024-04-09T12:00:00Z'),
    });

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ revolutions: 233, days: 16 });
    expect(Math.abs(results[0].elements.semimajorAxis - sma)).toBeLessThan(0.00002);
    expect(Math.abs(results[0].elements.nodalPrecessionRate - node)).toBeLessThan(1e-16);
  });

  it('ranks the exact solution ahead of 102/7 before limiting the results', () => {
    const results = RepeatGroundTrack.findNearest(638.529977 as Kilometers, 10 as Kilometers, {
      inclination: 51.6 as Degrees,
      maxDays: 16,
      maxResults: 1,
    });

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ revolutions: 233, days: 16 });
  });
});
