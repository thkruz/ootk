import { describe, expect, it } from 'vitest';
import { EpochUTC, EpochWindow, J2000, Kilometers, KilometersPerSecond, Seconds, Vector3D } from '../../main';
import { StateInterpolator } from '../../interpolator/StateInterpolator';
import { ChebyshevCompressor } from '../ChebyshevCompressor';

// Position is a cubic polynomial in absolute POSIX seconds, which a Chebyshev fit with
// at least four coefficients per window reproduces exactly (independent hand derivation).
const px = (s: number) => 7000 + 0.01 * (s - 1000) + 1e-6 * (s - 1000) ** 2;
const py = (s: number) => -2000 + 3e-9 * (s - 1000) ** 3;
const pz = (s: number) => 50 - 0.002 * (s - 1000);
const vx = (s: number) => 0.01 + 2e-6 * (s - 1000);
const vy = (s: number) => 9e-9 * (s - 1000) ** 2;
const vz = -0.002;

function fake(start: number, end: number, period = 90): { calls: number[]; src: StateInterpolator } {
  const calls: number[] = [];
  const src = {
    window: () => new EpochWindow(new EpochUTC(start as Seconds), new EpochUTC(end as Seconds)),
    interpolate: (e: EpochUTC) => {
      calls.push(e.posix);
      const j = new J2000(
        e,
        new Vector3D(px(e.posix) as Kilometers, py(e.posix) as Kilometers, pz(e.posix) as Kilometers),
        new Vector3D(0 as KilometersPerSecond, 0 as KilometersPerSecond, 0 as KilometersPerSecond),
      );

      Object.defineProperty(j, 'period', { value: period });

      return j;
    },
  } as unknown as StateInterpolator;

  return { calls, src };
}

describe('ChebyshevCompressor mutation hardening', () => {
  it('reproduces a cubic position and its derivative inside and at the ends of one window', () => {
    const { src } = fake(1000, 1600);
    const out = new ChebyshevCompressor(src).compress(6, 600 as Seconds);

    for (const s of [1000, 1000.5, 1123.4, 1300, 1599.5, 1600]) {
      const j = out.interpolate(new EpochUTC(s as Seconds))!;

      expect(j.position.x).toBeCloseTo(px(s), 6);
      expect(j.position.y).toBeCloseTo(py(s), 6);
      expect(j.position.z).toBeCloseTo(pz(s), 6);
      expect(j.velocity.x).toBeCloseTo(vx(s), 8);
      expect(j.velocity.y).toBeCloseTo(vy(s), 8);
      expect(j.velocity.z).toBeCloseTo(vz, 8);
    }
  });

  it('samples at Chebyshev nodes of the window and nowhere else', () => {
    const n = 5;
    const { calls, src } = fake(1000, 1600);

    new ChebyshevCompressor(src).compress(n, 600 as Seconds);
    // First call is not made in compress when segmentDuration is given; the rest are n coefficients * n nodes.
    expect(calls.length).toBe(n * n);
    const nodes = [...Array(n).keys()].map((i) => 1300 + 300 * Math.cos((Math.PI * (i + 0.5)) / n));

    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        expect(calls[j * n + i]).toBeCloseTo(nodes[i], 9);
      }
    }
  });

  it('splits the span into segments of the given duration with a short final segment', () => {
    const { src } = fake(1000, 2250);
    const comp = new ChebyshevCompressor(src);
    const three = comp.compress(5, 500 as Seconds);
    const one = new ChebyshevCompressor(fake(1000, 1500).src).compress(5, 500 as Seconds);

    expect(three.sizeBytes).toBe(3 * one.sizeBytes);
    const w = three.window();

    expect(w.start.posix).toBe(1000);
    expect(w.end.posix).toBe(2250);
    for (const s of [1000, 1499.9, 1500, 1500.1, 1999, 2000, 2100, 2250]) {
      expect(three.interpolate(new EpochUTC(s as Seconds))!.position.y).toBeCloseTo(py(s), 5);
    }
  });

  it('uses one orbital period (minutes converted to seconds) when no duration is given', () => {
    // 10 minute period -> 600 s segments; window of 1500 s -> 3 segments (600, 600, 300)
    const { src } = fake(1000, 2500, 10);
    const out = new ChebyshevCompressor(src).compress(4);
    const single = new ChebyshevCompressor(fake(1000, 1600).src).compress(4, 600 as Seconds);

    expect(out.sizeBytes).toBe(3 * single.sizeBytes);
  });

  it('defaults to 21 coefficients per window', () => {
    const { calls, src } = fake(1000, 1100);

    new ChebyshevCompressor(src).compress(undefined, 100 as Seconds);
    expect(calls.length).toBe(21 * 21);
  });

  it('builds nothing for an empty window', () => {
    const { calls, src } = fake(1000, 1000);

    expect(new ChebyshevCompressor(src).compress(5, 100 as Seconds).sizeBytes).toBe(0);
    expect(calls.length).toBe(0);
  });
});
