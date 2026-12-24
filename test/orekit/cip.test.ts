import { describe, expect, it } from 'vitest';
import { iers2010Xys } from '../../src/coordinate/iers2010Series';

// TT centuries from J2000, with no EOP corrections. Orekit 14 IERS_2010
// getXYSpXY2Function (subtract XY/2 for s) and ERFA xys06a.
const cases = [
  {
    t: -1,
    orekit: [-0.009684090413737695, -0.000118911648184292, -2.336591912459101e-7],
    erfa: [-0.009684090418573833, -0.00011891165067118292, -2.3365920357508562e-7],
  },
  {
    t: -0.2,
    orekit: [-0.0019583158376132634, -0.00004702737098825068, -5.224955419717888e-8],
    erfa: [-0.001958315839554427, -0.00004702736665057605, -5.2249549995554225e-8],
  },
  {
    t: 0,
    orekit: [-0.00002694637956857404, -0.00002800472282281282, -1.0133965191775e-8],
    erfa: [-0.00002694638014904722, -0.000028004721164764934, -1.0133965177563803e-8],
  },
  {
    t: 0.2425,
    orekit: [0.002346564816603326, 0.00003805793811001948, -4.8415707026579613e-8],
    erfa: [0.0023465648135532024, 0.000038057934757362855, -4.841570303492587e-8],
  },
  {
    t: 1,
    orekit: [0.009720704461729237, -0.00006730586996167271, -4.805119345335151e-9],
    erfa: [0.009720704468139798, -0.00006730586662695437, -4.805135337506878e-9],
  },
];

describe('IERS 2010 celestial pole and CIO locator', () => {
  it.each(cases)('matches Orekit and ERFA at t = $t TT centuries', ({ t, orekit, erfa }) => {
    const xyz = iers2010Xys(t);
    const error = (reference: number[]) => Math.hypot(...xyz.map((v, i) => v - reference[i]));

    expect(error(orekit)).toBeLessThan(1e-15);
    // ERFA uses the precession-nutation matrix, IERS uses the tabulated series.
    expect(error(erfa)).toBeLessThan(2e-11);
  });
});
