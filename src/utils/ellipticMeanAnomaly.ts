/** Signed elliptic mean anomaly in radians. Preserve the sine near either apsis
 * where the cosine of the true anomaly may round to exactly +1 or -1.
 */
export function ellipticMeanAnomaly(v: number, e: number): number {
  const ea = Math.atan2(Math.sqrt((1 - e) * (1 + e)) * Math.sin(v), e + Math.cos(v));

  return ea - e * Math.sin(ea);
}
