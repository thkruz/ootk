import { describe, expect, it } from 'vitest';
import { radioEnsemble } from '../../src/observation/RadioEnsemble';
import { frequencyHz, multipathOptions } from './radioFixtures';

const sample = (x: number, weight = 1) => ({ deltaN: [0, 0, x, 0], weight });

describe('Nonlinear radio ensemble', () => {
  it('separates availability from phase at the independently integrated −0.024094 N transition', () => {
    const options = multipathOptions(false, 421.25);
    const samples = Array.from({ length: 100 }, (_, i) => sample((i - 49.5) / 500));
    const r = radioEnsemble(options, samples, frequencyHz);

    expect(r.pathCountFractions).toEqual({ 0: 0.38, 2: 0.62 });
    expect(r.availableFraction).toBe(0.62);
    expect(r.unresolvedFraction).toBe(0);
    expect(r.phase?.stdRad).toBeCloseTo(0.03881, 4);
    expect(r.phase?.coherence).toBeCloseTo(0.99925, 4);
    expect(options.profile.indices[2]).toBeCloseTo(1.000294, 14);
  });

  it('conditions phase on complete pairs and normalizes relative weights', () => {
    const options = multipathOptions(false, 421.25);
    const r = radioEnsemble(options, [sample(-0.1, 3), sample(0), sample(0.1, 0)], frequencyHz);

    expect(r.availableFraction).toBe(0.25);
    expect(r.phase?.stdRad).toBe(0);
    expect(r.phase?.coherence).toBeCloseTo(1, 14);
    expect(radioEnsemble(options, [sample(-0.1)], frequencyHz).phase).toBeNull();
  });

  it('uses signed unwrapped phase and weighted population statistics', () => {
    const options = multipathOptions(true);
    const r = radioEnsemble(options, [sample(0, 1), sample(0.1, 3)], frequencyHz);

    // Reduced optical action gives −165.80542 mm at nominal and −75.27559° phase change.
    const initial = 2 * Math.PI * frequencyHz * 165.805422284393 / 299792458000;
    const change = -75.2755949285533 * Math.PI / 180;

    expect(r.phase?.meanRad).toBeCloseTo(initial + 0.75 * change, 3);
    expect(r.phase?.stdRad).toBeCloseTo(Math.sqrt(3) * Math.abs(change) / 4, 3);
    expect(r.phase?.coherence).toBeCloseTo(Math.sqrt(10 + 6 * Math.cos(change)) / 4, 3);
  });

  it('keeps uncertain contacts separate from known counts', () => {
    const options = multipathOptions(false, 421.20927851323);
    const r = radioEnsemble(options, [sample(0)], frequencyHz);

    expect(r).toEqual({ pathCountFractions: {}, availableFraction: 0, unresolvedFraction: 1, phase: null });
  });

  it('rejects invalid profile, weights, perturbations and carrier', () => {
    const options = multipathOptions(false);

    for (const samples of [[], [sample(0, 0)], [sample(0, -1)], [sample(NaN)], [sample(-500)], [{ deltaN: [0] }]]) {
      expect(() => radioEnsemble(options, samples, frequencyHz)).toThrow();
    }
    expect(() => radioEnsemble(options, [sample(0)], 0)).toThrow();
    expect(() => radioEnsemble({ ...options, profile: 'global' }, [sample(0)], frequencyHz)).toThrow();
  });
});
