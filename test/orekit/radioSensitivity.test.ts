import { describe, expect, it } from 'vitest';
import { radioPhaseSensitivity, traceRadioPaths } from '../../src/observation';
import type { Radians } from '../../src/types/types';
import { frequencyHz, l1Hz, multipathOptions } from './radioFixtures';

describe('Atmospheric phase sensitivity', () => {
  // Independent 42-digit integration of the interpolation weights along each ray.
  const cases: [boolean, number[]][] = [
    [false, [-46.97800619, 18.47055434, 25.98025692, 2.52910422]],
    [true, [-0.96414467, -74.84722322, 75.18173529, 0.63069001]],
  ];

  it.each(cases)('recovers signed differential derivatives for weak = %s', (weak, expected) => {
    const [a, b] = traceRadioPaths(multipathOptions(weak)).paths;
    const result = radioPhaseSensitivity(a, b, frequencyHz, { standardDeviationsN: [0, 0, 0.1, 0] });

    expected.forEach((v, i) => expect(result.lengthMmPerN[i]).toBeCloseTo(v, 5));
    expect(result.phaseRadPerN[2]).toBeCloseTo(-2 * Math.PI * expected[2] * frequencyHz / 299792458000, 6);
    expect(result.lengthStdMm).toBeCloseTo(expected[2] / 10, 6);
    expect(result.phaseStdRad).toBeCloseTo(-result.phaseRadPerN[2] / 10, 9);
    const reverse = radioPhaseSensitivity(b, a, l1Hz);

    expect(reverse.phaseRadPerN[2]).toBeCloseTo(-result.phaseRadPerN[2] * l1Hz / frequencyHz, 10);
    expect(reverse.phaseStdRad).toBeNull();
  });

  it('adds independent error sources in quadrature and retains cancellation within a mode', () => {
    const [a, b] = traceRadioPaths(multipathOptions(false)).paths;
    const input = { standardDeviationsN: [1, 0, 0, 0], modesN: [[1, 1, 1, 1]] };
    const { lengthMmPerN: g, lengthStdMm } = radioPhaseSensitivity(a, b, frequencyHz, input);

    expect(lengthStdMm).toBeCloseTo(Math.hypot(g[0], g[0] + g[1] + g[2] + g[3]), 9);
    expect(radioPhaseSensitivity(a, a, frequencyHz, input).phaseStdRad).toBe(0);
  });

  it('integrates the exponential continuation for a vertical ray', () => {
    const profile = { heightsKm: [0, 1], indices: [1.000315, 1.00028] };
    const options = { stationHeightKm: 0, targetHeightKm: 500, elevation: (Math.PI / 2) as Radians, profile };
    const [ray] = traceRadioPaths(options).paths;
    const result = radioPhaseSensitivity(ray, null, frequencyHz);

    expect(result.lengthMmPerN[0]).toBeCloseTo(0.5, 10);
    expect(result.lengthMmPerN[1]).toBeCloseTo(0.5 + 1 / 0.1361, 10);
  });

  it('rejects incompatible rays and invalid uncertainty inputs', () => {
    const [a, b] = traceRadioPaths(multipathOptions(true)).paths;
    const [other] = traceRadioPaths(multipathOptions(false)).paths;

    expect(() => radioPhaseSensitivity(a, other, frequencyHz)).toThrow();
    expect(() => radioPhaseSensitivity(a, b, 0)).toThrow();
    for (const input of [{}, { modesN: [[1]] }, { standardDeviationsN: [-1, 0, 0, 0] }, { modesN: [[0, NaN, 0, 0]] }]) {
      expect(() => radioPhaseSensitivity(a, b, frequencyHz, input)).toThrow();
    }
  });
});
