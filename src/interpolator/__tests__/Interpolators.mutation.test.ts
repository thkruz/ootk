import { Earth, EpochUTC, EpochWindow, J2000, Kilometers, KilometersPerSecond, Seconds, Vector3D } from '../../main';
import { ChebyshevCoefficients } from '../ChebyshevCoefficients';
import { ChebyshevInterpolator } from '../ChebyshevInterpolator';
import { CubicSpline } from '../CubicSpline';
import { CubicSplineInterpolator } from '../CubicSplineInterpolator';
import { Interpolator } from '../Interpolator';
import { VerletBlendInterpolator } from '../VerletBlendInterpolator';

const km = (x: number, y: number, z: number): Vector3D<Kilometers> => new Vector3D(x, y, z) as Vector3D<Kilometers>;
const kmps = (x: number, y: number, z: number): Vector3D<KilometersPerSecond> => new Vector3D(x, y, z) as Vector3D<KilometersPerSecond>;
const ep = (t: number): EpochUTC => new EpochUTC(t as Seconds);

class FixedWindow extends Interpolator {
  constructor(private readonly a_: number, private readonly b_: number) {
    super();
  }
  window(): EpochWindow {
    return new EpochWindow(ep(this.a_), ep(this.b_));
  }
}

describe('Interpolator.overlap / inWindow', () => {
  it('windows that touch at a single instant overlap in a zero-length window', () => {
    const o = new FixedWindow(0, 10).overlap(new FixedWindow(10, 20));

    expect(o).not.toBeNull();
    expect([(o as EpochWindow).start.posix, (o as EpochWindow).end.posix]).toEqual([10, 10]);
    const r = new FixedWindow(10, 20).overlap(new FixedWindow(0, 10));

    expect([(r as EpochWindow).start.posix, (r as EpochWindow).end.posix]).toEqual([10, 10]);
  });

  it('disjoint windows return null in both directions', () => {
    expect(new FixedWindow(0, 10).overlap(new FixedWindow(10.001, 20))).toBeNull();
    expect(new FixedWindow(10.001, 20).overlap(new FixedWindow(0, 10))).toBeNull();
  });

  it('partially overlapping and nested windows return the intersection', () => {
    const a = new FixedWindow(0, 10).overlap(new FixedWindow(4, 20)) as EpochWindow;
    const b = new FixedWindow(0, 100).overlap(new FixedWindow(4, 20)) as EpochWindow;

    expect([a.start.posix, a.end.posix]).toEqual([4, 10]);
    expect([b.start.posix, b.end.posix]).toEqual([4, 20]);
  });

  it('inWindow includes both endpoints and excludes anything outside', () => {
    const w = new FixedWindow(5, 9);

    expect(w.inWindow(ep(5))).toBe(true);
    expect(w.inWindow(ep(9))).toBe(true);
    expect(w.inWindow(ep(4.999))).toBe(false);
    expect(w.inWindow(ep(9.001))).toBe(false);
  });
});

describe('CubicSpline (Hermite) mutation hardening', () => {
  // cubic polynomials in real time, so a Hermite spline reproduces them exactly
  const cx = (t: number): number => 1 + 2 * t - 0.5 * t * t + 0.1 * t * t * t;
  const dx = (t: number): number => 2 - t + 0.3 * t * t;
  const cy = (t: number): number => -3 + 0.25 * t * t * t;
  const dy = (t: number): number => 0.75 * t * t;
  const cz = (t: number): number => 4 * t - 7;
  const dz = (): number => 4;
  const t0 = 2;
  const t1 = 7;
  const s = new CubicSpline(
    t0 as Seconds, km(cx(t0), cy(t0), cz(t0)), kmps(dx(t0), dy(t0), dz()) as unknown as Vector3D,
    t1 as Seconds, km(cx(t1), cy(t1), cz(t1)), kmps(dx(t1), dy(t1), dz()) as unknown as Vector3D,
  );

  [2, 2.5, 3.7, 5, 6.9, 7, 8.5, 0].forEach((t) => {
    it(`reproduces a cubic and its derivative exactly at t=${t}`, () => {
      const [p, v] = s.interpolate(t as Seconds);

      expect(p.x).toBeCloseTo(cx(t), 10);
      expect(p.y).toBeCloseTo(cy(t), 10);
      expect(p.z).toBeCloseTo(cz(t), 10);
      expect(v.x).toBeCloseTo(dx(t), 10);
      expect(v.y).toBeCloseTo(dy(t), 10);
      expect(v.z).toBeCloseTo(dz(), 10);
    });
  });
});

describe('CubicSplineInterpolator segment selection', () => {
  const times = [0, 2, 3, 7, 8, 12, 13, 20, 21];
  const f = (t: number): number => 100 * Math.sin(t / 4);
  const df = (t: number): number => 25 * Math.cos(t / 4);
  const states = times.map((t) => new J2000(ep(t), km(f(t), -f(t), 2 * f(t)), kmps(df(t), -df(t), 2 * df(t))));
  const interp = CubicSplineInterpolator.fromEphemeris(states);

  const hermite = (t: number, i: number): [number, number] => {
    const ta = times[i];
    const tb = times[i + 1];
    const h = tb - ta;
    const u = (t - ta) / h;
    const pa = f(ta);
    const pb = f(tb);
    const ma = df(ta);
    const mb = df(tb);
    const h00 = (2 * u ** 3) - (3 * u ** 2) + 1;
    const h10 = u ** 3 - (2 * u ** 2) + u;
    const h01 = (-2 * u ** 3) + (3 * u ** 2);
    const h11 = u ** 3 - u ** 2;
    const dh00 = (6 * u ** 2) - (6 * u);
    const dh10 = (3 * u ** 2) - (4 * u) + 1;
    const dh01 = (-6 * u ** 2) + (6 * u);
    const dh11 = (3 * u ** 2) - (2 * u);

    return [
      (h00 * pa) + (h10 * h * ma) + (h01 * pb) + (h11 * h * mb),
      ((dh00 * pa) + (dh10 * h * ma) + (dh01 * pb) + (dh11 * h * mb)) / h,
    ];
  };

  [0.5, 1.9, 2.5, 4, 6.5, 7.5, 9, 11.9, 12.5, 15, 19.5, 20.5].forEach((t) => {
    it(`uses the segment containing t=${t}`, () => {
      let i = 0;

      while (!(times[i] <= t && t <= times[i + 1])) {
        i++;
      }
      const [p, v] = hermite(t, i);
      const r = interp.interpolate(ep(t)) as J2000;

      expect(r.position.x).toBeCloseTo(p, 9);
      expect(r.position.y).toBeCloseTo(-p, 9);
      expect(r.velocity.x).toBeCloseTo(v, 9);
      expect(r.velocity.z).toBeCloseTo(2 * v, 9);
    });
  });

  it('hits the nodes exactly, including the first and last', () => {
    times.forEach((t) => {
      const r = interp.interpolate(ep(t)) as J2000;

      expect(r.position.x).toBeCloseTo(f(t), 10);
      expect(r.velocity.x).toBeCloseTo(df(t), 10);
    });
  });

  it('is null outside the window and reports the size and window', () => {
    expect(interp.interpolate(ep(-0.1))).toBeNull();
    expect(interp.interpolate(ep(21.1))).toBeNull();
    expect(interp.sizeBytes).toBe(112 * (times.length - 1));
    expect([interp.window().start.posix, interp.window().end.posix]).toEqual([0, 21]);
  });
});

describe('ChebyshevCoefficients (hand-evaluated series)', () => {
  // f(x) = c0/2 + 3 T1 + 5 T2 + 7 T3 = -4 - 18 x + 10 x^2 + 28 x^3 with x = (t - 4) / 2 on [2, 6]
  const c = new ChebyshevCoefficients(2 as Seconds, 6 as Seconds, new Float64Array([2, 3, 5, 7]), new Float64Array([0, 1]), new Float64Array([4]));
  const f = (t: number): number => {
    const x = (t - 4) / 2;

    return -4 - (18 * x) + (10 * x * x) + (28 * x ** 3);
  };
  const df = (t: number): number => {
    const x = (t - 4) / 2;

    return (-18 + (20 * x) + (84 * x * x)) * 0.5;
  };

  [2, 2.5, 3, 4, 5.25, 6].forEach((t) => {
    it(`evaluates value and derivative at t=${t}`, () => {
      const r = c.interpolate(t);

      expect(r.position.x).toBeCloseTo(f(t), 12);
      expect(r.velocity.x).toBeCloseTo(df(t), 12);
    });
  });

  it('handles a two-term series and a constant series', () => {
    const r = c.interpolate(5);
    // y series [0, 1]: f = x = (t-4)/2, f' = 1/2

    expect(r.position.y).toBeCloseTo(0.5, 14);
    expect(r.velocity.y).toBeCloseTo(0.5, 14);
    // z series [4]: constant 2
    expect(r.position.z).toBeCloseTo(2, 14);
    expect(r.velocity.z).toBeCloseTo(0, 14);
  });

  it('derivative scales with the interval length (2 / (b - a))', () => {
    const wide = new ChebyshevCoefficients(0 as Seconds, 20 as Seconds, new Float64Array([0, 1]), new Float64Array([0, 1]), new Float64Array([0, 1]));

    expect(wide.interpolate(5).velocity.x).toBeCloseTo(0.1, 14);
    expect(wide.interpolate(5).position.x).toBeCloseTo(-0.5, 14);
  });

  it('size in bytes is 16 + 24 per coefficient', () => {
    expect(c.sizeBytes).toBe(16 + (24 * 4));
  });
});

describe('ChebyshevInterpolator segment boundaries', () => {
  // two deliberately discontinuous segments so the choice at the shared boundary is observable
  const a = new ChebyshevCoefficients(0 as Seconds, 10 as Seconds, new Float64Array([2, 0]), new Float64Array([0]), new Float64Array([0]));
  const b = new ChebyshevCoefficients(10 as Seconds, 20 as Seconds, new Float64Array([8, 0]), new Float64Array([0]), new Float64Array([0]));
  const interp = new ChebyshevInterpolator([a, b]);

  it('a boundary epoch belongs to the earlier segment (b < posix is strict)', () => {
    expect((interp.interpolate(ep(10)) as J2000).position.x).toBeCloseTo(1, 12);
    expect((interp.interpolate(ep(10.001)) as J2000).position.x).toBeCloseTo(4, 12);
    expect((interp.interpolate(ep(9.999)) as J2000).position.x).toBeCloseTo(1, 12);
  });

  it('window and size cover every segment', () => {
    expect([interp.window().start.posix, interp.window().end.posix]).toEqual([0, 20]);
    expect(interp.sizeBytes).toBe(a.sizeBytes + b.sizeBytes);
    expect(interp.interpolate(ep(20.001))).toBeNull();
  });
});

describe('VerletBlendInterpolator', () => {
  const r0 = 7000;
  const w = Math.sqrt(Earth.mu / (r0 ** 3));
  const v0 = w * r0;
  const at = (t: number): J2000 => new J2000(
    ep(t), km(r0 * Math.cos(w * t), r0 * Math.sin(w * t), 0), kmps(-v0 * Math.sin(w * t), v0 * Math.cos(w * t), 0),
  );
  const nodes = [0, 10, 30, 60, 100, 150, 210, 280, 360];
  const states = nodes.map((t, i) => new J2000(ep(t), km(i, 0, 0), kmps(0, 0, 0)));
  const verletMarked = new VerletBlendInterpolator(states);

  it('getCachedState picks the nearest sample; exact ties go to the later one', () => {
    const idx = (t: number): number => ((verletMarked.getCachedState(ep(t)) as J2000).position.x);

    expect(idx(-0)).toBe(0);
    expect(idx(4)).toBe(0);
    expect(idx(5)).toBe(1);
    expect(idx(6)).toBe(1);
    expect(idx(10)).toBe(1);
    expect(idx(19.9)).toBe(1);
    expect(idx(20)).toBe(2);
    expect(idx(44.9)).toBe(2);
    expect(idx(45)).toBe(3);
    expect(idx(79)).toBe(3);
    expect(idx(80)).toBe(4);
    expect(idx(124)).toBe(4);
    expect(idx(125)).toBe(5);
    expect(idx(179.9)).toBe(5);
    expect(idx(180)).toBe(6);
    expect(idx(244.9)).toBe(6);
    expect(idx(245)).toBe(7);
    expect(idx(319.9)).toBe(7);
    expect(idx(320)).toBe(8);
    expect(idx(359)).toBe(8);
    expect(idx(360)).toBe(8);
    expect(idx(60)).toBe(3);
    expect(idx(150)).toBe(5);
    expect(idx(280)).toBe(7);
  });

  it('getCachedState is null outside the window', () => {
    expect(verletMarked.getCachedState(ep(-0.5))).toBeNull();
    expect(verletMarked.getCachedState(ep(360.5))).toBeNull();
    expect(verletMarked.interpolate(ep(-0.5))).toBeNull();
    expect(verletMarked.interpolate(ep(360.5))).toBeNull();
  });

  it('window, size and conversion helpers', () => {
    expect([verletMarked.window().start.posix, verletMarked.window().end.posix]).toEqual([0, 360]);
    expect(verletMarked.sizeBytes).toBe(56 * nodes.length);
    expect(verletMarked.toCubicSpline()).toBeInstanceOf(CubicSplineInterpolator);
    expect(verletMarked.toLagrange().window().end.posix).toBe(360);
  });

  describe('two-body integration against the analytic circular orbit', () => {
    const interp = new VerletBlendInterpolator([at(0), at(120), at(240)]);

    [[0, 0], [120, 0], [122, 0], [117, 0], [127.5, 0], [100, 0], [185, 0], [240, 0], [238.25, 0]].forEach(([t]) => {
      it(`propagates to t=${t} s from the nearest sample`, () => {
        const r = interp.interpolate(ep(t)) as J2000;
        const e = at(t);

        expect(r.epoch.posix).toBe(t);
        expect(r.position.x).toBeCloseTo(e.position.x, 1);
        expect(r.position.y).toBeCloseTo(e.position.y, 1);
        expect(r.velocity.x).toBeCloseTo(e.velocity.x, 3);
        expect(r.velocity.y).toBeCloseTo(e.velocity.y, 3);
      });
    });

    it('a 2 second step (shorter than the 5 second cap) lands exactly on the target', () => {
      const r = interp.interpolate(ep(122)) as J2000;

      expect(r.epoch.posix).toBe(122);
    });
  });
});
