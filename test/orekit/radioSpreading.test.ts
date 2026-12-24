import { describe, expect, it } from 'vitest';
import { traceRadioPaths } from '../../src/observation/RadioRay';
import { radioSpreading } from '../../src/observation/RadioSpreading';
import type { Radians } from '../../src/types/types';
import { multipathOptions } from './radioFixtures';

describe('Geometric radio spreading', () => {
  // Cartesian RK4 launch perturbations and independent radial quadrature.
  const references: [boolean, number, number, number][] = [
    [false, 0, 1.3698134961, 6475.37], [false, 1, 1.7168932297, -4070.11],
    [true, 0, 0.0422811591, -6867017.49], [true, 1, 0.2800390190, 156194.43],
  ];

  it.each(references)('matches weak=%s branch %i', (weak, i, factor, slope) => {
    const ray = traceRadioPaths(multipathOptions(weak)).paths[i];
    const result = radioSpreading(ray);

    expect(result.status).toBe('regular');
    expect(result.fieldFactor).toBeCloseTo(factor, 6);
    expect(result.rangeSlopeKmPerRad! / slope).toBeCloseTo(1, 5);
    expect(Math.sign(result.jacobianKm2!)).toBe(Math.sign(slope));
    expect(result.relativeError).toBeLessThan(1e-5);
  });

  it.each([-1, 5, 45, 90])('recovers free space at %d degrees', (degrees) => {
    const profile = { heightsKm: [0, 5], indices: [1, 1] };
    const elevation = (degrees * Math.PI / 180) as Radians;
    const [ray] = traceRadioPaths({ stationHeightKm: 3, targetHeightKm: 500, profile, elevation }).paths;
    const result = radioSpreading(ray);
    const y = 6373 * Math.sin(elevation);
    const chord = Math.sqrt(y * y + 497 * (6373 + 6870)) - y;

    expect(result.fieldFactor).toBeCloseTo(1, 8);
    expect(result.jacobianKm2! / chord ** 2).toBeCloseTo(-1, 8);
  });

  it.each([0, 0.00000005, 0.00042])('withholds divergent factors %d km from a fold', (offset) => {
    const { paths } = traceRadioPaths(multipathOptions(false, 421.20927851323 + offset));

    expect(paths.length).toBeGreaterThan(0);
    for (const ray of paths) {
      expect(radioSpreading(ray)).toMatchObject({ status: 'near-caustic', fieldFactor: null });
    }
  });

  it('withholds a factor without a two-sided stencil at horizontal launch', () => {
    const profile = { heightsKm: [0, 5], indices: [1, 1] };
    const [ray] = traceRadioPaths({ stationHeightKm: 3, targetHeightKm: 500, profile, elevation: 0 as Radians }).paths;

    expect(radioSpreading(ray)).toMatchObject({ status: 'unresolved', fieldFactor: null });
  });
});
