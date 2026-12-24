import { iers2010Terms } from './iers2010Terms';

const arcsec = Math.PI / 648000;
const microarcsec = arcsec / 1e6;

/** IERS Conventions (2010), equations 5.43 and 5.44, in radians. */
function fundamentalArguments(t: number): number[] {
  return [
    (134.96340251 * 3600 + t * (1717915923.2178 + t * (31.8792 + t * (0.051635 - t * 0.00024470)))) * arcsec,
    (357.52910918 * 3600 + t * (129596581.0481 + t * (-0.5532 + t * (0.000136 - t * 0.00001149)))) * arcsec,
    (93.27209062 * 3600 + t * (1739527262.8478 + t * (-12.7512 + t * (-0.001037 + t * 0.00000417)))) * arcsec,
    (297.85019547 * 3600 + t * (1602961601.2090 + t * (-6.3706 + t * (0.006593 - t * 0.00003169)))) * arcsec,
    (125.04455501 * 3600 + t * (-6962890.5431 + t * (7.4722 + t * (0.007702 - t * 0.00005939)))) * arcsec,
    4.402608842 + 2608.7903141574 * t,
    3.176146697 + 1021.3285546211 * t,
    1.753470314 + 628.3075849991 * t,
    6.203480913 + 334.0612426700 * t,
    0.599546497 + 52.9690962641 * t,
    0.874016757 + 21.3299104960 * t,
    5.481293872 + 7.4781598567 * t,
    5.311886287 + 3.8133035638 * t,
    t * (0.02438175 + 0.00000538691 * t),
  ];
}

/**
 * IAU 2006/2000A_R06 celestial intermediate pole coordinates and CIO locator.
 * @param t TT Julian centuries since J2000.0.
 * @returns [X, Y, s] in radians. Apply observed dX and dY to the pole only
 * after evaluating s with the uncorrected coordinates.
 */
export function iers2010Xys(t: number): [number, number, number] {
  const args = fundamentalArguments(t);
  // IERS Tables 5.2a, b and d, polynomial parts in microarcseconds.
  // Triples of X, Y and s + XY/2 for each successive power of t.
  const sums = [
    -16617, -6951, 94,
    2004191898, -25896, 3808.65,
    -429782.9, -22407274.7, -122.68,
    -198618.34, 1900.59, -72574.11,
    7.578, 1112.526, 27.98,
    5.9285, 0.1358, 15.62,
  ];
  const terms = iers2010Terms;
  let i = 0;

  while (i < terms.length) {
    // Each record stores two counts, then (argument index, multiplier)
    // pairs and (sums index, sine amplitude, cosine amplitude) triples.
    const pairs = terms[i++];
    const triples = terms[i++];
    let angle = 0;

    for (let j = 0; j < pairs; j++) {
      angle += args[terms[i++]] * terms[i++];
    }
    const sin = Math.sin(angle);
    const cos = Math.cos(angle);

    for (let j = 0; j < triples; j++) {
      const index = terms[i++];

      sums[index] += sin * terms[i++] + cos * terms[i++];
    }
  }
  for (let j = sums.length - 4; j >= 0; j--) {
    sums[j] += t * sums[j + 3];
  }
  const x = sums[0] * microarcsec;
  const y = sums[1] * microarcsec;

  return [x, y, sums[2] * microarcsec - x * y / 2];
}
