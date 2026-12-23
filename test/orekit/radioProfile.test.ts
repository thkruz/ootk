import { describe, expect, it } from 'vitest';
import { radioRefractiveIndex, type RadioProfile } from '../../src/observation/RadioProfile';

describe('Radio refractivity profiles', () => {
  const profiles: Extract<RadioProfile, string>[] = ['global', 'exponential', 'low-latitude', 'high-latitude-winter'];
  // Independent NumPy evaluation of ITU-R P.453 with P.835 and the P.834 exponential model.
  // N-units at geometric heights in km, including the humidity and temperature boundaries.
  const samples: [number, number[]][] = [
    [0, [317.7203689722, 315, 374.1156278526, 312.9654980322]],
    [0.8, [283.1423598392, 282.5039799556, 332.8736693902, 283.3290528089]],
    [8.5, [111.2233887723, 99.0596940701, 110.3386428364, 107.4278607102]],
    [10, [92.5011505720, 80.7673370062, 93.4539159411, 87.0277971582]],
    [15, [43.4157044793, 40.8976514167, 51.3416255714, 41.7212776490]],
    [17, [31.7105112748, 31.1518190135, 40.7184424645, 31.0938874248]],
    [50, [0.2287573328, 0.3490893539, 0.2288055693, 0.2034222265]],
    [72, [0.0138952523, 0.0174812332, 0.0116698694, 0.0090603900]],
    [91, [0.0006387475, 0.0013168308, 0.0005754280, 0.0006077926]],
    [100, [0.0001273463, 0.0003868679, 0.0001303358, 0.0001704596]],
  ];

  it.each(samples)('matches the reference at %d km', (height, expected) => {
    profiles.forEach((profile, i) => {
      const n = radioRefractiveIndex(height, profile);

      expect((n - 1) * 1e6, profile).toBeCloseTo(expected[i], 8);
    });
  });

  it('continues only the exponential model above 100 km', () => {
    expect(radioRefractiveIndex(110)).toBe(1);
    expect(radioRefractiveIndex(110, 'low-latitude')).toBe(1);
    expect(radioRefractiveIndex(110, 'high-latitude-winter')).toBe(1);
    expect(radioRefractiveIndex(110, 'exponential')).toBeGreaterThan(1);
  });

  it('rejects invalid heights and unknown profiles', () => {
    for (const h of [-1, NaN, Infinity]) {
      expect(() => radioRefractiveIndex(h)).toThrow();
    }
    expect(() => radioRefractiveIndex(0, 'unknown' as RadioProfile)).toThrow();
  });
});
