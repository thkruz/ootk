import { EpochUTC, J2000, Kilometers, KilometersPerSecond, Seconds, Vector3D } from '../../main';
import { LagrangeInterpolator } from '../LagrangeInterpolator';
import { SegmentedLagrangeInterpolator } from '../SegmentedLagrangeInterpolator';

/** Newton divided-difference polynomial: returns [p(x), p'(x)]. Independent of the Lagrange basis code. */
function newton(xs: number[], ys: number[], x: number): [number, number] {
  const n = xs.length;
  const c = [...ys];

  for (let level = 1; level < n; level++) {
    for (let i = n - 1; i >= level; i--) {
      c[i] = (c[i] - c[i - 1]) / (xs[i] - xs[i - level]);
    }
  }
  let p = 0;
  let dp = 0;

  for (let k = 0; k < n; k++) {
    let prod = 1;

    for (let i = 0; i < k; i++) {
      prod *= x - xs[i];
    }
    let dprod = 0;

    for (let i = 0; i < k; i++) {
      let t = 1;

      for (let m = 0; m < k; m++) {
        if (m !== i) {
          t *= x - xs[m];
        }
      }
      dprod += t;
    }
    p += c[k] * prod;
    dp += c[k] * dprod;
  }

  return [p, dp];
}

const times = [0, 1, 3, 4, 6, 7, 9, 10, 12, 13, 15, 16];
const fx = (t: number): number => 7000 * Math.sin(t / 7);
const fy = (t: number): number => 6000 * Math.cos(t / 5);
const fz = (t: number): number => 100 * t - 3 * t * t / 10;

function makeEphemeris(): J2000[] {
  return times.map((t) => new J2000(
    new EpochUTC(t as Seconds),
    new Vector3D(fx(t), fy(t), fz(t)) as Vector3D<Kilometers>,
    new Vector3D(0, 0, 0) as Vector3D<KilometersPerSecond>,
  ));
}

/** Expected window per slice_: nearest node (ties go up), centred by floor(order/2), clamped. */
function expectedWindow(posix: number, order: number): number[] {
  const n = times.length;

  if (posix <= times[0]) {
    return times.slice(0, order).map((_, i) => i);
  }
  if (posix >= times[n - 1]) {
    return times.slice(n - order).map((_, i) => n - order + i);
  }
  let mid = 0;

  for (let i = 0; i < n - 1; i++) {
    if (posix >= times[i] && posix <= times[i + 1]) {
      mid = posix - times[i] >= times[i + 1] - posix ? i + 1 : i;
      break;
    }
  }
  const left = Math.max(0, Math.min(n - order, mid - Math.floor(order / 2)));

  return Array.from({ length: order }, (_, i) => left + i);
}

describe('LagrangeInterpolator mutation hardening', () => {
  const order = 6;
  const interp = LagrangeInterpolator.fromEphemeris(makeEphemeris(), order);
  const probes = [0, 0.4, 1, 2, 2.5, 3, 3.5, 5, 5.5, 6.5, 8, 8.4, 8.6, 9, 11, 11.5, 12.9, 13, 14.2, 15.5, 16];

  probes.forEach((p) => {
    it(`position and velocity at t=${p} match the Newton polynomial through the expected ${order}-node window`, () => {
      const idx = expectedWindow(p, order);
      const ts = idx.map((i) => times[i]);
      const r = interp.interpolate(new EpochUTC(p as Seconds));

      expect(r).not.toBeNull();
      const [px, vx] = newton(ts, idx.map((i) => fx(times[i])), p);
      const [py, vy] = newton(ts, idx.map((i) => fy(times[i])), p);
      const [pz, vz] = newton(ts, idx.map((i) => fz(times[i])), p);
      const tol = (v: number): number => 1e-9 * Math.max(1, Math.abs(v));

      expect(Math.abs((r as J2000).position.x - px)).toBeLessThan(tol(px));
      expect(Math.abs((r as J2000).position.y - py)).toBeLessThan(tol(py));
      expect(Math.abs((r as J2000).position.z - pz)).toBeLessThan(tol(pz));
      expect(Math.abs((r as J2000).velocity.x - vx)).toBeLessThan(tol(vx));
      expect(Math.abs((r as J2000).velocity.y - vy)).toBeLessThan(tol(vy));
      expect(Math.abs((r as J2000).velocity.z - vz)).toBeLessThan(tol(vz));
    });
  });

  it('reproduces the sampled positions exactly at the nodes', () => {
    times.forEach((t) => {
      const r = interp.interpolate(new EpochUTC(t as Seconds)) as J2000;

      expect(r.position.x).toBeCloseTo(fx(t), 8);
      expect(r.position.y).toBeCloseTo(fy(t), 8);
      expect(r.position.z).toBeCloseTo(fz(t), 8);
    });
  });

  it('differentiates a cubic exactly (velocity of x = t^3 is 3 t^2)', () => {
    const e = [0, 1, 2.5, 4, 5, 7].map((t) => new J2000(
      new EpochUTC(t as Seconds),
      new Vector3D(t ** 3, 2 * t, -t * t) as Vector3D<Kilometers>,
      new Vector3D(0, 0, 0) as Vector3D<KilometersPerSecond>,
    ));
    const r = LagrangeInterpolator.fromEphemeris(e, 4).interpolate(new EpochUTC(3.3 as Seconds)) as J2000;

    expect(r.velocity.x).toBeCloseTo(3 * 3.3 * 3.3, 10);
    expect(r.velocity.y).toBeCloseTo(2, 10);
    expect(r.velocity.z).toBeCloseTo(-6.6, 10);
  });

  it('returns null outside the window and keeps both endpoints inside', () => {
    expect(interp.interpolate(new EpochUTC(-0.001 as Seconds))).toBeNull();
    expect(interp.interpolate(new EpochUTC(16.001 as Seconds))).toBeNull();
    expect(interp.interpolate(new EpochUTC(0 as Seconds))).not.toBeNull();
    expect(interp.interpolate(new EpochUTC(16 as Seconds))).not.toBeNull();
  });

  it('window spans the first and last sample; size is 32 bytes per sample', () => {
    const w = interp.window();

    expect(w.start.posix).toBe(0);
    expect(w.end.posix).toBe(16);
    expect(interp.sizeBytes).toBe(32 * times.length);
  });

  it('default order is 10: an exact degree-9 polynomial is reproduced, degree-10 is not', () => {
    const ts = Array.from({ length: 14 }, (_, i) => i * 1.5);
    const mk = (f: (t: number) => number): J2000[] => ts.map((t) => new J2000(
      new EpochUTC(t as Seconds),
      new Vector3D(f(t), 0, 0) as Vector3D<Kilometers>,
      new Vector3D(0, 0, 0) as Vector3D<KilometersPerSecond>,
    ));
    const p9 = (t: number): number => (t / 10) ** 9;
    const p10 = (t: number): number => (t / 10) ** 10;
    const at = new EpochUTC(9.7 as Seconds);
    const r9 = LagrangeInterpolator.fromEphemeris(mk(p9)).interpolate(at) as J2000;
    const r10 = LagrangeInterpolator.fromEphemeris(mk(p10)).interpolate(at) as J2000;

    expect(r9.position.x).toBeCloseTo(p9(9.7), 10);
    expect(Math.abs(r10.position.x - p10(9.7))).toBeGreaterThan(1e-12);
  });
});

describe('SegmentedLagrangeInterpolator (previously untested)', () => {
  const mkStates = (ts: number[], f: (t: number) => number): J2000[] => ts.map((t) => new J2000(
    new EpochUTC(t as Seconds),
    new Vector3D(f(t), 0, 0) as Vector3D<Kilometers>,
    new Vector3D(0, 0, 0) as Vector3D<KilometersPerSecond>,
  ));
  // two phases: t = 0..4 follows 10 + t^2; t = 10..14 follows 500 - t
  const ts = [0, 1, 2, 3, 4, 10, 11, 12, 13, 14];
  const f = (t: number): number => (t < 5 ? 10 + t * t : 500 - t);
  const states = mkStates(ts, f);

  it('routes each epoch to its own segment, including both segment endpoints', () => {
    const seg = SegmentedLagrangeInterpolator.fromPhasedEphemeris(states, 4, 3);

    expect((seg.interpolate(new EpochUTC(2.5 as Seconds)) as J2000).position.x).toBeCloseTo(10 + 6.25, 10);
    expect((seg.interpolate(new EpochUTC(4 as Seconds)) as J2000).position.x).toBeCloseTo(26, 10);
    expect((seg.interpolate(new EpochUTC(10 as Seconds)) as J2000).position.x).toBeCloseTo(490, 10);
    expect((seg.interpolate(new EpochUTC(12.25 as Seconds)) as J2000).position.x).toBeCloseTo(487.75, 10);
    expect((seg.interpolate(new EpochUTC(14 as Seconds)) as J2000).position.x).toBeCloseTo(486, 10);
    expect((seg.interpolate(new EpochUTC(0 as Seconds)) as J2000).position.x).toBeCloseTo(10, 10);
    expect((seg.interpolate(new EpochUTC(2.5 as Seconds)) as J2000).velocity.x).toBeCloseTo(5, 10);
  });

  it('returns null in the gap between segments and outside the whole span', () => {
    const seg = SegmentedLagrangeInterpolator.fromPhasedEphemeris(states, 4, 3);

    expect(seg.interpolate(new EpochUTC(7 as Seconds))).toBeNull();
    expect(seg.interpolate(new EpochUTC(4.001 as Seconds))).toBeNull();
    expect(seg.interpolate(new EpochUTC(9.999 as Seconds))).toBeNull();
    expect(seg.interpolate(new EpochUTC(-0.5 as Seconds))).toBeNull();
    expect(seg.interpolate(new EpochUTC(14.5 as Seconds))).toBeNull();
  });

  it('window spans the first start to the last end; sizeBytes sums the segments', () => {
    const seg = SegmentedLagrangeInterpolator.fromPhasedEphemeris(states, 4, 3);
    const w = seg.window();

    expect([w.start.posix, w.end.posix]).toEqual([0, 14]);
    expect(seg.sizeBytes).toBe(32 * 10);
  });

  it('supports several boundaries given in any order and a boundary at the last index', () => {
    const three = [0, 1, 2, 3, 20, 21, 22, 23, 40, 41, 42, 43];
    const st = mkStates(three, (t) => t * 2);
    const seg = SegmentedLagrangeInterpolator.fromMultipleBoundaries(st, [7, 3], 2);

    expect((seg.interpolate(new EpochUTC(1.5 as Seconds)) as J2000).position.x).toBeCloseTo(3, 10);
    expect((seg.interpolate(new EpochUTC(21.5 as Seconds)) as J2000).position.x).toBeCloseTo(43, 10);
    expect((seg.interpolate(new EpochUTC(41.5 as Seconds)) as J2000).position.x).toBeCloseTo(83, 10);
    expect(seg.interpolate(new EpochUTC(10 as Seconds))).toBeNull();
    expect(seg.interpolate(new EpochUTC(30 as Seconds))).toBeNull();
    expect(seg.window().end.posix).toBe(43);
    const last = SegmentedLagrangeInterpolator.fromMultipleBoundaries(st, [11], 2);

    expect(last.window().end.posix).toBe(43);
    expect(last.sizeBytes).toBe(32 * 12);
  });

  it('uses the default order of 5', () => {
    const t5 = [0, 1, 2, 3, 4, 5, 6, 7];
    const quartic = mkStates(t5, (t) => (t ** 4) / 10);
    const seg = SegmentedLagrangeInterpolator.fromPhasedEphemeris(quartic, 7);

    expect((seg.interpolate(new EpochUTC(3.3 as Seconds)) as J2000).position.x).toBeCloseTo((3.3 ** 4) / 10, 9);
    const quintic = mkStates(t5, (t) => (t ** 5) / 10);
    const seg2 = SegmentedLagrangeInterpolator.fromPhasedEphemeris(quintic, 7);

    expect(Math.abs((seg2.interpolate(new EpochUTC(3.3 as Seconds)) as J2000).position.x - (3.3 ** 5) / 10)).toBeGreaterThan(1e-6);
  });
});
