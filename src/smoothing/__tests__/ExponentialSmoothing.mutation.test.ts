import { describe, expect, it } from 'vitest';
import { EpochUTC, Seconds } from '../../main';
import { smoothDouble, smoothTime } from '../ExponentialSmoothing';

describe('ExponentialSmoothing mutation hardening', () => {
  it('smoothDouble matches the hand-computed Holt recursion over four samples', () => {
    // i0: s=1, b=3-1=2
    // i1: s=.5*3+.5*(1+2)=3,   b=.25*(3-1)+.75*2=2
    // i2: s=.5*2+.5*(3+2)=3.5, b=.25*(.5)+.75*2=1.625
    // i3: s=.5*6+.5*(3.5+1.625)=5.5625
    const out = smoothDouble([1, 3, 2, 6], 0.5, 0.25);

    expect(out.length).toBe(4);
    expect(out[0]).toBe(1);
    expect(out[1]).toBeCloseTo(3, 12);
    expect(out[2]).toBeCloseTo(3.5, 12);
    expect(out[3]).toBeCloseTo(5.5625, 12);
  });

  it('smoothDouble follows an exact linear trend regardless of alpha and beta', () => {
    const xs = [10, 12, 14, 16, 18, 20];
    const out = smoothDouble(xs, 0.3, 0.7);

    out.forEach((v, i) => expect(v).toBeCloseTo(xs[i], 12));
  });

  it('smoothTime weights each step by the elapsed time since the previous sample', () => {
    const e = [0, 10, 15].map((s) => new EpochUTC(s as Seconds));
    const a1 = 1 - Math.exp(-10 / 10);
    const a2 = 1 - Math.exp(-5 / 10);
    const s1 = a1 * 8 + (1 - a1) * 4;
    const s2 = a2 * 2 + (1 - a2) * s1;
    const out = smoothTime(e, [4, 8, 2], 10);

    expect(out[0]).toBe(4);
    expect(out[1]).toBeCloseTo(s1, 12);
    expect(out[2]).toBeCloseTo(s2, 12);
    // numeric anchors: a1 = 0.63212055882856, s1 = 6.52848223531424
    expect(out[1]).toBeCloseTo(6.52848223531424, 10);
    // a smaller time constant follows the data faster
    const fast = smoothTime(e, [4, 8, 2], 1);

    expect(fast[1]).toBeGreaterThan(out[1]);
  });

  it('smoothTime repeated epochs give zero weight to the new sample', () => {
    const e = [5, 5, 5].map((s) => new EpochUTC(s as Seconds));

    expect(smoothTime(e, [7, 100, -50], 3)).toEqual([7, 7, 7]);
  });
});
