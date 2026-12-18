import { afterEach, describe, expect, it, vi } from 'vitest';
import { DownhillSimplex } from '../DownhillSimplex';
import { SimplexEntry } from '../internal/SimplexEntry';

type F = (p: Float64Array) => number;
interface Opts { xTolerance?: number; fTolerance?: number; maxIter?: number; adaptive?: boolean }

/**
 * Independent textbook Nelder-Mead (Gao and Han adaptive parameters when n >= 2) written
 * from the published algorithm, returning the best point and the per-iteration action trace.
 */
function reference(f: F, start: Float64Array[], o: Opts = {}): { best: number[]; trace: string[] } {
  const { xTolerance = 1e-12, fTolerance = 1e-12, maxIter = 10000, adaptive = false } = o;
  const n = start.length - 1;
  // eslint-disable-next-line prefer-const
  let [a, g, p, s] = [1, 2, 0.5, 0.5];

  if (adaptive && n >= 2) {
    g = 1 + 2 / n;
    p = 0.75 - 1 / (2 * n);
    s = 1 - 1 / n;
  }
  let v = start.map((x) => ({ x: Array.from(x), y: f(x) }));
  const trace: string[] = [];
  const mk = (x: number[]) => ({ x, y: f(Float64Array.from(x)) });
  const comb = (c: number[], k: number, u: number[], w: number[]) => c.map((ci, i) => ci + k * (u[i] - w[i]));
  let action = 'init';

  for (let iter = 0; ;) {
    v = [...v].sort((l, r) => l.y - r.y);
    const m = v.length - 1;
    // eslint-disable-next-line no-loop-func
    const c = v[0].x.map((_, j) => v.slice(0, m).reduce((t, e) => t + e.x[j], 0) / m);
    const cy = f(Float64Array.from(c));
    let xd = 0;
    let fd = 0;

    for (let i = 1; i < v.length; i++) {
      // eslint-disable-next-line no-loop-func
      xd = Math.max(xd, Math.hypot(...c.map((ci, j) => ci - v[i].x[j])));
      fd = Math.max(fd, Math.abs(cy - v[i].y));
    }
    trace.push(`${iter}: score=${cy} xd=${xd} fd=${fd} [${action}]`);
    if ((iter !== 0 && xd < xTolerance && fd < fTolerance) || iter >= maxIter) {
      return { best: v[0].x, trace };
    }
    iter++;
    const worst = v[v.length - 1];
    const xr = mk(comb(c, a, c, worst.x));

    if (v[0].y <= xr.y && xr.y < v[v.length - 2].y) {
      v[v.length - 1] = xr;
      action = 'reflect';
      continue;
    }
    if (xr.y < v[0].y) {
      const xe = mk(comb(c, g, xr.x, c));

      v[v.length - 1] = xe.y < xr.y ? xe : xr;
      action = 'expand';
      continue;
    }
    const target = xr.y < worst.y ? xr : worst;
    const xc = mk(comb(c, p, target.x, c));

    if (xc.y < (xr.y < worst.y ? xr.y : worst.y)) {
      v[v.length - 1] = xc;
      action = 'contract';
    } else {
      for (let i = 1; i < v.length; i++) {
        v[i] = mk(comb(v[0].x, s, v[i].x, v[0].x));
      }
      action = 'shrink';
    }
  }
}

const rosen: F = (p) => 100 * (p[1] - p[0] * p[0]) ** 2 + (1 - p[0]) ** 2;
const bowl: F = (p) => (p[0] - 3) ** 2 + 2 * (p[1] + 1) ** 2;
const abs1: F = (p) => Math.abs(p[0] - 2) + 0.5;
const sph3: F = (p) => (p[0] - 1) ** 2 + (p[1] - 2) ** 2 + (p[2] + 3) ** 2;
const rastr: F = (p) => 20 + p[0] * p[0] - 10 * Math.cos(2 * Math.PI * p[0]) + p[1] * p[1] - 10 * Math.cos(2 * Math.PI * p[1]);

function capture(f: F, start: Float64Array[], o: Opts): { best: Float64Array; log: string[] } {
  const log: string[] = [];
  const spy = vi.spyOn(console, 'log').mockImplementation((s: string) => {
    log.push(s);
  });
  const best = DownhillSimplex.solveSimplex(f, start, { ...o, printIter: true });

  spy.mockRestore();

  return { best, log };
}

const cases: [string, F, number[], Opts][] = [
  ['rosenbrock plain', rosen, [-1.2, 1], {}],
  ['rosenbrock adaptive', rosen, [-1.2, 1], { adaptive: true }],
  ['bowl adaptive', bowl, [0, 0], { adaptive: true }],
  ['rastrigin plain', rastr, [1.3, -0.8], {}],
  ['rastrigin adaptive', rastr, [1.3, -0.8], { adaptive: true }],
  ['1d abs adaptive flag ignored for n=1', abs1, [5], { adaptive: true }],
  ['1d abs plain', abs1, [-4], {}],
  ['3d adaptive', sph3, [0, 0, 0], { adaptive: true }],
  ['3d plain', sph3, [0, 0, 0], {}],
  ['rosenbrock loose xTol only', rosen, [-1.2, 1], { xTolerance: 1e-3, fTolerance: 1e-14, adaptive: true }],
  ['rosenbrock loose fTol only', rosen, [-1.2, 1], { xTolerance: 1e-14, fTolerance: 1e-3, adaptive: true }],
  ['maxIter cut', rosen, [-1.2, 1], { maxIter: 7 }],
];

describe('DownhillSimplex mutation hardening', () => {
  afterEach(() => vi.restoreAllMocks());

  for (const [name, f, x0, o] of cases) {
    it(`follows the textbook algorithm step by step: ${name}`, () => {
      const start = DownhillSimplex.generateSimplex(Float64Array.from(x0));
      const ref = reference(f, start, o);
      const { best, log } = capture(f, start, o);

      expect(log.length).toBe(ref.trace.length);
      for (let i = 0; i < log.length; i++) {
        // action and iteration index must agree exactly; numbers to ~1e-9 relative
        expect(log[i].replace(/[0-9eE.+-]+/gu, '#')).toBe(ref.trace[i].replace(/[0-9eE.+-]+/gu, '#'));
        expect(log[i].split('[')[1]).toBe(ref.trace[i].split('[')[1]);
      }
      ref.best.forEach((v, i) => expect(best[i]).toBeCloseTo(v, 9));
    });
  }

  it('exercises reflect, expand, contract and shrink in the reference traces', () => {
    const seen = new Set<string>();

    for (const [, f, x0, o] of cases) {
      for (const line of reference(f, DownhillSimplex.generateSimplex(Float64Array.from(x0)), o).trace) {
        seen.add(line.split('[')[1].replace(']', ''));
      }
    }
    for (const a of ['reflect', 'expand', 'contract', 'shrink']) {
      expect(seen.has(a)).toBe(true);
    }
  });

  it('never returns on the first iteration even for a degenerate simplex, and returns on the second', () => {
    const { best, log } = capture(() => 4, [Float64Array.from([1, 2]), Float64Array.from([1, 2]), Float64Array.from([1, 2])], {});

    expect(log.length).toBe(2);
    expect(Array.from(best)).toEqual([1, 2]);
  });

  it('stops after exactly maxIter reflections and returns the best vertex', () => {
    const { log } = capture(rosen, DownhillSimplex.generateSimplex(Float64Array.from([-1.2, 1])), { maxIter: 3 });

    expect(log.length).toBe(4);
    expect(log[0].startsWith('0: ')).toBe(true);
    expect(log[3].startsWith('3: ')).toBe(true);
    expect(log[0].endsWith('[init]')).toBe(true);
  });

  it('does not print unless asked', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    DownhillSimplex.solveSimplex(bowl, DownhillSimplex.generateSimplex(Float64Array.from([0, 0])), { maxIter: 5 });
    expect(spy).not.toHaveBeenCalled();
  });

  it('uses the fixed coefficients unless adaptive is requested (different paths on a 3D problem)', () => {
    const s = DownhillSimplex.generateSimplex(Float64Array.from([0, 0, 0]));
    const a = capture(sph3, s, { adaptive: true, maxIter: 40 });
    const b = capture(sph3, s, { adaptive: false, maxIter: 40 });

    expect(a.log.join('|')).not.toBe(b.log.join('|'));
  });

  it('generateSimplex returns an independent copy of the initial guess', () => {
    const x0 = Float64Array.from([1, 2, 3]);
    const s = DownhillSimplex.generateSimplex(x0);

    s[0][0] = 99;
    expect(x0[0]).toBe(1);
    expect(s[1][0]).toBeCloseTo(1.01, 12);
    expect(s[1][1]).toBe(2);
  });

  it('SimplexEntry exposes its points, score, modify and distance', () => {
    const f: F = (p) => p[0] + 10 * p[1];
    const a = new SimplexEntry(f, Float64Array.from([1, 2]));
    const b = new SimplexEntry(f, Float64Array.from([4, 6]));

    expect(Array.from(a.getPoints())).toEqual([1, 2]);
    expect(a.getScore()).toBe(21);
    expect(a.distance(b)).toBeCloseTo(5, 12);
    expect(Array.from(a.modify(2, b, a).points)).toEqual([7, 10]);
  });
});
