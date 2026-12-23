import { describe, expect, it } from 'vitest';
import { radioInterference } from '../../src/observation/RadioInterference';
import { traceRadioPaths } from '../../src/observation/RadioRay';
import { cKmPerSec } from '../../src/utils/constants';
import { frequencyHz, multipathOptions } from './radioFixtures';

const unit = { opticalLengthKm: 0, real: 1, imaginary: 0 };
const delayed = (cycles: number) => ({ ...unit, opticalLengthKm: cycles * cKmPerSec / frequencyHz });

describe('Coherent radio interference', () => {
  // Numerical complex-field integration over 96 frequencies, relative to the primary ray.
  it.each([
    { weak: false, carrier: -19.38874, broad: -18.35393 },
    { weak: true, carrier: -1.06914, broad: -0.31824 },
  ])('recovers the 423 km example with weak=$weak', ({ weak, carrier, broad }) => {
    const { paths } = traceRadioPaths(multipathOptions(weak));
    const terms = paths.map((path) => ({ ...path, real: 1, imaginary: 0 }));
    const result = radioInterference(terms, frequencyHz, 500e6);

    expect(result.delaysSec).toHaveLength(2);
    expect(Math.sign(result.delaysSec[1])).toBe(weak ? 1 : -1);
    expect(10 * Math.log10(result.carrierPower)).toBeCloseTo(carrier, 2);
    expect(10 * Math.log10(result.meanPower)).toBeCloseTo(broad, 2);
  });

  it('uses negative propagation phase and explicit complex gains', () => {
    const shifted = { ...delayed(0.25), real: 0, imaginary: 0.5 };
    const v = radioInterference([unit, shifted], frequencyHz, 0);

    expect(v.real).toBeCloseTo(1.5, 13);
    expect(v.imaginary).toBeCloseTo(0, 13);
    expect(v.meanPower).toBe(v.carrierPower);
    expect(v.carrierPower).toBeCloseTo(2.25, 13);
  });

  it('preserves sub-ulp bandwidth power near a null', () => {
    const result = radioInterference([unit, delayed(0.5)], frequencyHz, 1);

    expect(result.carrierPower).toBeLessThan(1e-28);
    expect(result.meanPower / (Math.PI / (2 * frequencyHz)) ** 2).toBeCloseTo(1 / 3, 9);
  });

  it('averages three orthogonal delays independently of input order', () => {
    const terms = [unit, delayed(10), delayed(20)];

    for (const paths of [terms, [...terms].reverse()]) {
      const v = radioInterference(paths, frequencyHz, frequencyHz / 10);

      expect(v.meanPower).toBeCloseTo(3, 12);
      expect(v.carrierPower).toBeCloseTo(9, 12);
    }
  });

  it('rejects invalid bands, missing gains and invalid paths', () => {
    expect(() => radioInterference([], frequencyHz, 0)).toThrow();
    expect(() => radioInterference([unit], Infinity, 0)).toThrow();
    expect(() => radioInterference([unit], frequencyHz, -1)).toThrow();
    expect(() => radioInterference([unit], frequencyHz, 3 * frequencyHz)).toThrow();
    expect(() => radioInterference([{ ...unit, imaginary: NaN }], frequencyHz, 0)).toThrow();
    expect(() => radioInterference([{ ...unit, opticalLengthKm: -1 }], frequencyHz, 0)).toThrow();
  });
});
