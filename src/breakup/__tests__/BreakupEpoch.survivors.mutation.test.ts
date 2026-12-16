import { Earth } from '../../body/Earth';
import { EpochUTC } from '../../time/EpochUTC';
import type { Seconds } from '../../types/types';
import { DEG2RAD, RAD2DEG, secondsPerDay, TAU } from '../../utils/constants';
import { estimateBreakupEpoch } from '../BreakupEpoch';
import type { BreakupFragmentElements } from '../BreakupFragments';
import { j2SecularRates } from '../J2Secular';
import { SYNTH_T0, syntheticCloud } from './synthetic-cloud';

const fresh = (count = 40, seed = 11) => syntheticCloud({ count, ageDays: 20, epochJitterDays: 1, argLatDeg: 30, seed }).fragments;
const days = (d: number): Seconds => (d * secondsPerDay) as Seconds;

const plain = (over: Partial<BreakupFragmentElements> & { epoch: EpochUTC }): BreakupFragmentElements => ({
  semimajorAxis: 6858,
  eccentricity: 0.001,
  inclination: 82 * DEG2RAD,
  rightAscension: 0,
  argPerigee: 0,
  meanAnomaly: 0,
  ...over,
});

describe('estimateBreakupEpoch: spread metrics at the latest element epoch (hand-derived)', () => {
  it('raan metric with inclinationWeight w: sqrt(raanStd^2 + w * population variance of inclination in degrees)', () => {
    // Same RAAN and epoch, so the RAAN term is 0 and spreadNow is the inclination term alone.
    const incs = [80, 82, 84, 86];
    const fr = incs.map((i) => plain({ epoch: SYNTH_T0, inclination: i * DEG2RAD, rightAscension: 1 }));
    const varDeg2 = 5; // mean 83; deviations -3, -1, 1, 3; (9 + 1 + 1 + 9) / 4

    const w1 = estimateBreakupEpoch(fr, { metric: 'raan', inclinationWeight: 1, trimFraction: 0 });
    const w4 = estimateBreakupEpoch(fr, { metric: 'raan', inclinationWeight: 4, trimFraction: 0 });
    const w0 = estimateBreakupEpoch(fr, { metric: 'raan', inclinationWeight: 0, trimFraction: 0 });

    expect(w1.spreadNowDeg).toBeCloseTo(Math.sqrt(varDeg2), 5);
    expect(w4.spreadNowDeg).toBeCloseTo(Math.sqrt(4 * varDeg2), 5);
    expect(w0.spreadNowDeg).toBeCloseTo(0, 5);
  });

  it('plane metric on three mutually orthogonal plane normals: the matrix is isotropic, asin(sqrt(1/3))', () => {
    const fr = [
      plain({ epoch: SYNTH_T0, inclination: 0 }),
      plain({ epoch: SYNTH_T0, inclination: 90 * DEG2RAD, rightAscension: 0 }),
      plain({ epoch: SYNTH_T0, inclination: 90 * DEG2RAD, rightAscension: 90 * DEG2RAD }),
    ];
    const r = estimateBreakupEpoch(fr, { alongLineWeight: 0, trimFraction: 0 });

    expect(r.spreadNowDeg).toBeCloseTo(Math.asin(Math.sqrt(1 / 3)) * RAD2DEG, 4);
  });

  it('mean-motion-derivative drag model adds 1/2 (7/3) raanDot (ndot / n) dt^2 to the RAAN', () => {
    const a = 6858;
    const inc = 82.56 * DEG2RAD;
    const { raanDot } = j2SecularRates(a, 0.001, inc);
    const revsPerDay = (Math.sqrt(Earth.mu / a ** 3) * secondsPerDay) / TAU;
    const ndot = 4e-4; // rev/day^2, below the default 5e-4 drag limit
    const dtSec = 300 * secondsPerDay;
    const quad = 0.5 * (7 / 3) * raanDot * (ndot / revsPerDay / secondsPerDay) * dtSec * dtSec;
    const old = SYNTH_T0.roll(-dtSec as Seconds);
    // The two old fragments carry exactly the plain J2 drift, so only the quadratic term separates them from the young one.
    const young = plain({ epoch: SYNTH_T0, inclination: inc, rightAscension: 1, meanMotionDot: ndot });
    const oldRaan = 1 - raanDot * dtSec;
    const olds = [0, 1].map(() => plain({ epoch: old, inclination: inc, rightAscension: oldRaan, meanMotionDot: ndot }));
    const angles = [1, 1 + quad, 1 + quad];
    const c = angles.reduce((s, x) => s + Math.cos(x), 0);
    const sn = angles.reduce((s, x) => s + Math.sin(x), 0);
    const expected = Math.sqrt(-2 * Math.log(Math.hypot(c, sn) / 3)) * RAD2DEG;
    const opts = { metric: 'raan', trimFraction: 0, minDifferentialDriftDeg: 0 } as const;

    expect(Math.abs(quad)).toBeGreaterThan(0.01);
    expect(estimateBreakupEpoch([young, ...olds], opts).spreadNowDeg).toBeCloseTo(expected, 4);
    expect(estimateBreakupEpoch([young, ...olds], { ...opts, dragModel: 'none' }).spreadNowDeg).toBeCloseTo(0, 5);
  });
});

describe('estimateBreakupEpoch: trimming and statistics', () => {
  it('trims the unrelated cloud even when it comes first in the input, and keeps the right fragments in input order', () => {
    const cloud = fresh(40, 11);
    const stray = syntheticCloud({ count: 4, ageDays: 280, argLatDeg: 200, seed: 99, t0: SYNTH_T0.roll(days(120)) }).fragments;
    const r = estimateBreakupEpoch([...stray, ...cloud], { lookbackDays: 450, trimFraction: 0.1 });
    const clean = estimateBreakupEpoch(cloud, { lookbackDays: 450, trimFraction: 0 });

    expect(r.fragmentsTrimmed).toBe(4);
    expect(r.fragmentsUsed).toBe(40);
    expect(Math.abs(r.epoch!.posix - SYNTH_T0.posix)).toBeLessThan(3600);
    expect(Math.abs(r.epoch!.posix - clean.epoch!.posix)).toBeLessThan(600);
  });

  it('the old-elements test uses the median fragment epoch (odd count: the middle one)', () => {
    // Five clouds' worth of ages is not needed: five fragments whose element epochs lie 100, 150, 200, 250, 300 days after the event.
    const parts = [100, 150, 200, 250, 300].map((age) => syntheticCloud({ count: 1, ageDays: age, epochJitterDays: 0, seed: 3 + age }).fragments[0]);
    const opt = { lookbackDays: 700, trimFraction: 0, bootstrapSamples: 0 };
    const hi = estimateBreakupEpoch(parts, { ...opt, oldElementsDays: 190 });
    const lo = estimateBreakupEpoch(parts, { ...opt, oldElementsDays: 210 });

    expect(hi.reasons).toContain('old-elements');
    expect(lo.reasons).not.toContain('old-elements');
  });

  it('the old-elements test uses the mean of the two middle epochs for an even count', () => {
    const parts = [100, 140, 220, 300].map((age) => syntheticCloud({ count: 1, ageDays: age, epochJitterDays: 0, seed: 5 + age }).fragments[0]);
    const opt = { lookbackDays: 700, trimFraction: 0, bootstrapSamples: 0 };
    // Median = 180 days; the upper middle element alone would be 220 and the lower 140.

    expect(estimateBreakupEpoch(parts, { ...opt, oldElementsDays: 170 }).reasons).toContain('old-elements');
    expect(estimateBreakupEpoch(parts, { ...opt, oldElementsDays: 190 }).reasons).not.toContain('old-elements');
  });

  it('flags indistinguishable drift against the sample (n - 1) standard deviation of the RAAN rates', () => {
    const incs = [80, 82, 84, 86];
    const fr = incs.map((i, k) => plain({ epoch: SYNTH_T0, inclination: i * DEG2RAD, rightAscension: k }));
    const rates = incs.map((i) => j2SecularRates(6858, 0.001, i * DEG2RAD).raanDot);
    const mean = rates.reduce((s, x) => s + x, 0) / rates.length;
    const std = Math.sqrt(rates.reduce((s, x) => s + (x - mean) ** 2, 0) / (rates.length - 1));
    const probe = estimateBreakupEpoch(fr, { trimFraction: 0 });
    const windowSec = probe.searchEnd.posix - probe.searchStart.posix;
    const driftDeg = std * windowSec * RAD2DEG;

    expect(windowSec).toBeCloseTo(30 * secondsPerDay, 3);
    expect(estimateBreakupEpoch(fr, { trimFraction: 0, minDifferentialDriftDeg: driftDeg * 1.1 }).reasons).toContain('indistinguishable-drift-rates');
    expect(estimateBreakupEpoch(fr, { trimFraction: 0, minDifferentialDriftDeg: driftDeg * 0.9 }).reasons).not.toContain('indistinguishable-drift-rates');
  });

  it('identical rates are not flagged when the required drift is 0 (strict comparison)', () => {
    const fr = [0, 1, 2, 3].map((k) => plain({ epoch: SYNTH_T0, rightAscension: k }));

    expect(estimateBreakupEpoch(fr, { trimFraction: 0 }).reasons).toContain('indistinguishable-drift-rates');
    expect(estimateBreakupEpoch(fr, { trimFraction: 0, minDifferentialDriftDeg: 0 }).reasons).not.toContain('indistinguishable-drift-rates');
  });

  it('floors the uncertainty at the refinement tolerance', () => {
    const r = estimateBreakupEpoch(fresh(), { toleranceSec: 3600 });

    expect(r.uncertaintySec).toBeGreaterThanOrEqual(3600);
  });
});

describe('estimateBreakupEpoch: search window and edges', () => {
  it('with no fragments at all, the window ends at the current time and the curve is empty', () => {
    const before = Date.now() / 1000;
    const r = estimateBreakupEpoch([]);
    const after = Date.now() / 1000;

    expect(r.searchEnd.posix).toBeGreaterThanOrEqual(before - 1);
    expect(r.searchEnd.posix).toBeLessThanOrEqual(after + 1);
    expect(r.curve.posix).toBeInstanceOf(Float64Array);
    expect(r.curve.posix.length).toBe(0);
    expect(r.curve.spreadDeg.length).toBe(0);
    expect(r.reasons).toContain('too-few-fragments');
  });

  it('the window ends at the earliest fragment that passed the drag filter, not at a dragged one', () => {
    const fr = fresh();

    fr[0].epoch = SYNTH_T0.roll(days(5));
    fr[0].meanMotionDot = 1e-2;
    const kept = Math.min(...fr.slice(1).map((f) => f.epoch.posix));
    const r = estimateBreakupEpoch(fr, { trimFraction: 0 });

    expect(fr[0].epoch.posix).toBeLessThan(kept);
    expect(r.fragmentsDragFiltered).toBe(1);
    expect(r.searchEnd.posix).toBe(kept);
  });

  it('a minimum on the right edge of the window is kept, flagged as an edge minimum, and has a finite valley', () => {
    const end = SYNTH_T0.roll(-days(5) as Seconds);
    const r = estimateBreakupEpoch(fresh(), { searchEnd: end });

    expect(r.epoch).not.toBeNull();
    expect(Math.abs(r.epoch!.posix - end.posix)).toBeLessThan(120);
    expect(r.reasons).toContain('minimum-at-window-edge');
    expect(Number.isFinite(r.valleyHalfWidthSec)).toBe(true);
    expect(r.valleyHalfWidthSec).toBeGreaterThan(0);
  });

  it('a minimum on the left edge of the window is kept, flagged, and has a finite valley', () => {
    const fr = fresh();
    const start = SYNTH_T0.roll(days(5));
    const r = estimateBreakupEpoch(fr, { searchStart: start });

    expect(r.reasons).toContain('minimum-at-window-edge');
    expect(Number.isFinite(r.valleyHalfWidthSec)).toBe(true);
    expect(r.valleyHalfWidthSec).toBeGreaterThan(0);
  });

  it('a valley open on one side only is not flat', () => {
    // The window ends 0.01 day after the event: the valley reaches the right edge but closes on the left.
    const r = estimateBreakupEpoch(fresh(), { searchEnd: SYNTH_T0.roll(days(0.01)) });

    expect(r.reasons).not.toContain('flat-valley');
    expect(r.epoch).not.toBeNull();
  });

  it('a closed valley whose curve varies by less than 20 percent is still flat', () => {
    const r = estimateBreakupEpoch(fresh(), { metric: 'raan', inclinationWeight: 180, lookbackDays: 60 });
    const max = Math.max(...r.curve.spreadDeg);

    expect(max / r.spreadAtMinDeg).toBeLessThan(1.2);
    expect(max / r.spreadAtMinDeg).toBeGreaterThan(1.1);
    expect(r.reasons).toContain('flat-valley');
  });
});

describe('estimateBreakupEpoch: eigenvalues and valley width against independent derivations', () => {
  it('plane metric: lambda = smallest + alongLineWeight * middle eigenvalue of the normal matrix', () => {
    // 2 normals along x, 3 along y, 5 along z (same epoch, so no drift to the latest epoch): matrix diag(0.2, 0.3, 0.5).
    const nx = { inclination: 90 * DEG2RAD, rightAscension: 90 * DEG2RAD };
    const ny = { inclination: 90 * DEG2RAD, rightAscension: 0 };
    const nz = { inclination: 0, rightAscension: 0 };
    const fr = [nx, nx, ny, ny, ny, nz, nz, nz, nz, nz].map((o) => plain({ epoch: SYNTH_T0, ...o }));
    const spread = (w: number) => estimateBreakupEpoch(fr, { alongLineWeight: w, trimFraction: 0 }).spreadNowDeg;

    expect(spread(0)).toBeCloseTo(Math.asin(Math.sqrt(0.2)) * RAD2DEG, 4);
    expect(spread(0.5)).toBeCloseTo(Math.asin(Math.sqrt(0.2 + 0.5 * 0.3)) * RAD2DEG, 4);
    expect(spread(1)).toBeCloseTo(Math.asin(Math.sqrt(0.5)) * RAD2DEG, 4);
  });

  it('the valley half-width is half the distance between the two crossings of 1.1 times the minimum spread on the curve', () => {
    const r = estimateBreakupEpoch(fresh(), { trimFraction: 0 });
    const { posix, spreadDeg } = r.curve;
    const level = r.spreadAtMinDeg * 1.1;
    let iMin = 0;

    spreadDeg.forEach((v, i) => {
      if (v < spreadDeg[iMin]) {
        iMin = i;
      }
    });
    let iL = iMin;
    let iR = iMin;

    while (iL > 0 && spreadDeg[iL] <= level) {
      iL--;
    }
    while (iR < spreadDeg.length - 1 && spreadDeg[iR] <= level) {
      iR++;
    }
    expect(spreadDeg[iL]).toBeGreaterThan(level);
    expect(spreadDeg[iR]).toBeGreaterThan(level);
    const cross = (i0: number, i1: number): number => posix[i0] + ((level - spreadDeg[i0]) / (spreadDeg[i1] - spreadDeg[i0])) * (posix[i1] - posix[i0]);
    const width = cross(iR - 1, iR) - cross(iL + 1, iL);

    expect(r.valleyHalfWidthSec).toBeGreaterThan(0);
    expect(Math.abs(r.valleyHalfWidthSec - 0.5 * width) / (0.5 * width)).toBeLessThan(0.01);
  });

  it('a minimum on the right edge leaves the metric-disagreement and uncertainty finite', () => {
    const r = estimateBreakupEpoch(fresh(), { searchEnd: SYNTH_T0.roll(-days(5) as Seconds) });

    expect(Number.isFinite(r.metricDisagreementSec)).toBe(true);
    expect(Number.isFinite(r.uncertaintySec)).toBe(true);
  });
});
