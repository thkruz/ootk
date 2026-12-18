import type { Seconds } from '../../types/types';
import { secondsPerDay } from '../../utils/constants';
import { estimateBreakupEpoch } from '../BreakupEpoch';
import { SYNTH_T0, syntheticCloud } from './synthetic-cloud';

const fresh = (count = 40, seed = 11) => syntheticCloud({ count, ageDays: 20, epochJitterDays: 1, argLatDeg: 30, seed }).fragments;
const earliest = (fr: { epoch: { posix: number } }[]): number => Math.min(...fr.map((f) => f.epoch.posix));
const latest = (fr: { epoch: { posix: number } }[]): number => Math.max(...fr.map((f) => f.epoch.posix));

describe('estimateBreakupEpoch: drag filter', () => {
  it('drops fragments whose |mean motion derivative| exceeds the limit, in either sign, and counts them', () => {
    const fr = fresh();

    fr[0].meanMotionDot = 1e-3;
    fr[1].meanMotionDot = -1e-3;
    fr[2].meanMotionDot = 6e-4;
    fr[3].meanMotionDot = 4e-4; // below the default 5e-4 limit: kept
    const r = estimateBreakupEpoch(fr, { trimFraction: 0 });

    expect(r.fragmentsDragFiltered).toBe(3);
    expect(r.fragmentsUsed).toBe(37);
    expect(r.fragmentsInvalid).toBe(0);
  });

  it('keeps a fragment exactly at the limit and honours a caller limit', () => {
    const fr = fresh();

    fr[0].meanMotionDot = 5e-4;
    fr[1].meanMotionDot = 5e-4;
    expect(estimateBreakupEpoch(fr, { trimFraction: 0 }).fragmentsDragFiltered).toBe(0);
    expect(estimateBreakupEpoch(fr, { trimFraction: 0, maxMeanMotionDot: 4e-4 }).fragmentsDragFiltered).toBe(2);
    fr[2].meanMotionDot = 1e-3;
    expect(estimateBreakupEpoch(fr, { trimFraction: 0, maxMeanMotionDot: 2e-3 }).fragmentsDragFiltered).toBe(0);
  });

  it('with every fragment filtered: no estimate, and the "now" epoch and window end are the earliest fragment epoch', () => {
    const fr = fresh(5);

    fr.forEach((f) => {
      f.meanMotionDot = 1e-2;
    });
    const r = estimateBreakupEpoch(fr);

    expect(r.fragmentsUsed).toBe(0);
    expect(r.fragmentsDragFiltered).toBe(5);
    expect(r.quality).toBe('none');
    expect(r.epoch).toBeNull();
    expect(r.reasons).toEqual(['too-few-fragments']);
    expect(r.searchEnd.posix).toBeCloseTo(earliest(fr), 6);
    expect(r.nowEpoch.posix).toBeCloseTo(earliest(fr), 6);
  });

  it('the "now" epoch is the latest retained fragment epoch', () => {
    const fr = fresh(12);
    const r = estimateBreakupEpoch(fr, { trimFraction: 0 });

    expect(r.nowEpoch.posix).toBeCloseTo(latest(fr), 6);
    expect(r.searchEnd.posix).toBeCloseTo(earliest(fr), 6);
    // drop the latest fragment through the drag filter: now moves to the next latest
    const sorted = [...fr].sort((a, b) => b.epoch.posix - a.epoch.posix);

    sorted[0].meanMotionDot = 1;
    const r2 = estimateBreakupEpoch(fr, { trimFraction: 0 });

    expect(r2.nowEpoch.posix).toBeCloseTo(sorted[1].epoch.posix, 6);
  });

  it('a nonzero mean motion derivative changes the epoch unless the drag model is none', () => {
    const base = fresh();
    const dragged = base.map((f, i) => ({ ...f, meanMotionDot: 2e-4 + 1e-5 * (i % 7) }));
    const a = estimateBreakupEpoch(base, { trimFraction: 0 });
    const none = estimateBreakupEpoch(dragged, { trimFraction: 0, dragModel: 'none' });
    const withDrag = estimateBreakupEpoch(dragged, { trimFraction: 0 });

    expect(none.epoch!.posix).toBeCloseTo(a.epoch!.posix, 3);
    expect(Math.abs(withDrag.epoch!.posix - none.epoch!.posix)).toBeGreaterThan(1);
  });
});

describe('estimateBreakupEpoch: options', () => {
  const fr = fresh();

  it('trimFraction 0 trims nothing; fractions are clamped to [0, 0.5]', () => {
    expect(estimateBreakupEpoch(fr, { trimFraction: 0 }).fragmentsTrimmed).toBe(0);
    expect(estimateBreakupEpoch(fr, { trimFraction: -1 }).fragmentsTrimmed).toBe(0);
    const half = estimateBreakupEpoch(fr, { trimFraction: 0.5 });
    const over = estimateBreakupEpoch(fr, { trimFraction: 5 });

    expect(half.fragmentsTrimmed).toBe(20);
    expect(over.fragmentsTrimmed).toBe(20);
    expect(estimateBreakupEpoch(fr).fragmentsTrimmed).toBe(4);
  });

  it('bootstrapSamples below 2 give no bootstrap sigma; 2 or more do', () => {
    expect(Number.isNaN(estimateBreakupEpoch(fr, { bootstrapSamples: 0 }).bootstrapStdSec)).toBe(true);
    expect(Number.isNaN(estimateBreakupEpoch(fr, { bootstrapSamples: 1 }).bootstrapStdSec)).toBe(true);
    expect(Number.isNaN(estimateBreakupEpoch(fr, { bootstrapSamples: 1.9 }).bootstrapStdSec)).toBe(true);
    expect(Number.isFinite(estimateBreakupEpoch(fr, { bootstrapSamples: 2 }).bootstrapStdSec)).toBe(true);
    expect(Number.isFinite(estimateBreakupEpoch(fr, { bootstrapSamples: 2.9 }).bootstrapStdSec)).toBe(true);
    expect(Number.isNaN(estimateBreakupEpoch(fr, { bootstrapSamples: -5 }).bootstrapStdSec)).toBe(true);
  });

  it('without a bootstrap the uncertainty is built from the valley half-width and the metric disagreement', () => {
    const r = estimateBreakupEpoch(fr, { bootstrapSamples: 0, trimFraction: 0 });
    const statistical = Math.max(r.valleyHalfWidthSec, 60);

    expect(r.uncertaintySec).toBeGreaterThanOrEqual(Math.hypot(statistical, r.metricDisagreementSec) - 1e-6);
  });

  it('flags indistinguishable drift rates when the differential drift is below the threshold', () => {
    const r = estimateBreakupEpoch(fr, { minDifferentialDriftDeg: 1e6 });

    expect(r.reasons).toEqual(['indistinguishable-drift-rates']);
    expect(r.quality).toBe('none');
    expect(r.epoch).toBeNull();
    expect(Number.isFinite(r.spreadNowDeg)).toBe(true);
    expect(Number.isNaN(r.uncertaintySec)).toBe(true);
    expect(estimateBreakupEpoch(fr).reasons).not.toContain('indistinguishable-drift-rates');
  });

  it('flags large uncertainty and old elements by their thresholds', () => {
    expect(estimateBreakupEpoch(fr).reasons).toEqual([]);
    expect(estimateBreakupEpoch(fr, { maxGoodUncertaintySec: 1 }).reasons).toEqual(['large-uncertainty']);
    expect(estimateBreakupEpoch(fr, { oldElementsDays: 1 }).reasons).toEqual(['old-elements']);
    expect(estimateBreakupEpoch(fr, { oldElementsDays: 15 }).reasons).toEqual(['old-elements']);
    expect(estimateBreakupEpoch(fr, { oldElementsDays: 40 }).reasons).toEqual([]);
  });

  it('the systematic check uses the pure common-line metric for the weighted plane metric, and the reverse', () => {
    const w = estimateBreakupEpoch(fr, { trimFraction: 0, bootstrapSamples: 0 });
    const pure = estimateBreakupEpoch(fr, { trimFraction: 0, bootstrapSamples: 0, alongLineWeight: 0 });

    expect(w.metricDisagreementSec).toBeCloseTo(Math.abs(w.epoch!.posix - pure.epoch!.posix), -2);
    expect(pure.metricDisagreementSec).toBeCloseTo(Math.abs(w.epoch!.posix - pure.epoch!.posix), -2);
    expect(Math.abs(w.epoch!.posix - pure.epoch!.posix)).toBeGreaterThan(0.01);
  });

  it('the raan metric is checked against the weighted plane metric even when the plane weight is zero', () => {
    const raan = estimateBreakupEpoch(fr, { metric: 'raan', trimFraction: 0, bootstrapSamples: 0, alongLineWeight: 0 });
    const plane = estimateBreakupEpoch(fr, { metric: 'plane', trimFraction: 0, bootstrapSamples: 0 });

    expect(raan.metricDisagreementSec).toBeCloseTo(Math.abs(raan.epoch!.posix - plane.epoch!.posix), -2);
  });

  it('tolerances: toleranceSec has a 1 ms floor and the uncertainty floor is the tolerance', () => {
    const r = estimateBreakupEpoch(fr, { trimFraction: 0, bootstrapSamples: 0, toleranceSec: 600, valleyTolerance: 0.1 });

    expect(r.uncertaintySec).toBeGreaterThanOrEqual(600);
  });
});

describe('estimateBreakupEpoch: search window and curve', () => {
  const fr = fresh();
  const end = earliest(fr);

  it('default look-back is 30 days and its curve grid has window/2000 steps (864 s for 20 days)', () => {
    const r = estimateBreakupEpoch(fr, { lookbackDays: 20 });

    expect(r.searchEnd.posix).toBeCloseTo(end, 6);
    expect(r.searchStart.posix).toBeCloseTo(end - 20 * secondsPerDay, 6);
    expect(r.curve.posix.length).toBe(2001);
    expect(r.curve.posix[0]).toBeCloseTo(r.searchStart.posix, 6);
    expect(r.curve.posix[2000]).toBeCloseTo(end, 6);
    expect(r.windowFinal).toBe(false);
    expect(estimateBreakupEpoch(fr).searchStart.posix).toBeCloseTo(end - 30 * secondsPerDay, 6);
  });

  it('coarseStepSec sets the grid; a short window uses a 60 s floor and a long one a 6 h ceiling', () => {
    const r = estimateBreakupEpoch(fr, { lookbackDays: 20, coarseStepSec: 1200 as Seconds });

    expect(r.curve.posix.length).toBe(1441);
    const short = estimateBreakupEpoch(fr, { searchStart: SYNTH_T0.roll(0 as Seconds), searchEnd: SYNTH_T0.roll(3600 as Seconds), trimFraction: 0 });

    expect(short.curve.posix.length).toBe(61); // 3600 s / 60 s floor + 1
    const long = estimateBreakupEpoch(fr, { lookbackDays: 700 });

    expect(long.curve.posix.length).toBe(Math.ceil((700 * secondsPerDay) / (6 * 3600)) + 1); // 2801 points, 6 h
  });

  it('the look-back is capped at 730 days and only then is the window final', () => {
    const capped = estimateBreakupEpoch(fr, { lookbackDays: 5000 });

    expect(capped.searchStart.posix).toBeCloseTo(end - 730 * secondsPerDay, 6);
    expect(capped.windowFinal).toBe(true);
    expect(estimateBreakupEpoch(fr, { lookbackDays: 729 }).windowFinal).toBe(false);
    expect(estimateBreakupEpoch(fr, { lookbackDays: 730 }).windowFinal).toBe(true);
    expect(estimateBreakupEpoch(fr, { lookbackDays: -5 }).searchStart.posix).toBeCloseTo(end - secondsPerDay, 6);
  });

  it('searchStart and searchEnd are taken as given and are final; an inverted window falls back to one day', () => {
    const s = SYNTH_T0.roll(1000 as Seconds);
    const e = SYNTH_T0.roll((10 * secondsPerDay) as Seconds);
    const r = estimateBreakupEpoch(fr, { searchStart: s, searchEnd: e });

    expect(r.searchStart.posix).toBe(s.posix);
    expect(r.searchEnd.posix).toBe(e.posix);
    expect(r.windowFinal).toBe(true);
    const inv = estimateBreakupEpoch(fr, { searchStart: e, searchEnd: s });

    expect(inv.searchEnd.posix).toBe(s.posix);
    expect(inv.searchStart.posix).toBeCloseTo(s.posix - secondsPerDay, 6);
    const same = estimateBreakupEpoch(fr, { searchStart: s, searchEnd: s });

    expect(same.searchStart.posix).toBeCloseTo(s.posix - secondsPerDay, 6);
  });

  it('launchEpoch: start is the launch minus the larger of the margin days and three coarse steps', () => {
    const launch = SYNTH_T0.roll(-5 * secondsPerDay as Seconds);
    const win = end - launch.posix;
    const step = Math.min(6 * 3600, Math.max(60, win / 2000));
    const def = estimateBreakupEpoch(fr, { launchEpoch: launch });

    expect(def.searchStart.posix).toBeCloseTo(launch.posix - secondsPerDay, 6);
    expect(def.windowFinal).toBe(true);
    const two = estimateBreakupEpoch(fr, { launchEpoch: launch, launchMarginDays: 2 });

    expect(two.searchStart.posix).toBeCloseTo(launch.posix - 2 * secondsPerDay, 6);
    const zero = estimateBreakupEpoch(fr, { launchEpoch: launch, launchMarginDays: 0 });

    expect(zero.searchStart.posix).toBeCloseTo(launch.posix - 3 * step, 6);
    const neg = estimateBreakupEpoch(fr, { launchEpoch: launch, launchMarginDays: -4 });

    expect(neg.searchStart.posix).toBeCloseTo(launch.posix - 3 * step, 6);
    const coarse = estimateBreakupEpoch(fr, { launchEpoch: launch, launchMarginDays: 0, coarseStepSec: 100 as Seconds });

    expect(coarse.searchStart.posix).toBeCloseTo(launch.posix - 300, 6);
  });

  it('curve spread is non-negative and its minimum matches spreadAtMinDeg', () => {
    const r = estimateBreakupEpoch(fr, { lookbackDays: 30, trimFraction: 0 });
    let min = Infinity;

    r.curve.spreadDeg.forEach((v) => {
      expect(v).toBeGreaterThanOrEqual(0);
      min = Math.min(min, v);
    });
    expect(r.spreadAtMinDeg).toBeLessThanOrEqual(min + 1e-12);
    expect(r.spreadAtMinDeg).toBeGreaterThan(min - 0.05);
  });
});

describe('estimateBreakupEpoch: valley width and fragment-count thresholds', () => {
  const fr = fresh();

  const bracket = (tol: number): { lo: number; hi: number; hw: number; r: ReturnType<typeof estimateBreakupEpoch> } => {
    const r = estimateBreakupEpoch(fr, { trimFraction: 0, bootstrapSamples: 0, valleyTolerance: tol });
    const { posix, spreadDeg } = r.curve;
    const level = Math.max(r.spreadAtMinDeg * (1 + tol), r.spreadAtMinDeg + 1e-9);
    let iBest = 0;

    for (let i = 1; i < posix.length; i++) {
      if (Math.abs(posix[i] - r.epoch!.posix) < Math.abs(posix[iBest] - r.epoch!.posix)) {
        iBest = i;
      }
    }
    let l = iBest;
    let h = iBest;

    while (l > 0 && spreadDeg[l] <= level) {
      l--;
    }
    while (h < posix.length - 1 && spreadDeg[h] <= level) {
      h++;
    }

    return { lo: 0.5 * (posix[h - 1] - posix[l + 1]), hi: 0.5 * (posix[h] - posix[l]), hw: r.valleyHalfWidthSec, r };
  };

  it('the valley half-width lies between the grid brackets of the two level crossings', () => {
    let prev = 0;

    for (const tol of [0.01, 0.1, 1, 10]) {
      const { lo, hi, hw } = bracket(tol);

      expect(hw, `tol ${tol}`).toBeGreaterThanOrEqual(lo - 1e-6);
      expect(hw, `tol ${tol}`).toBeLessThanOrEqual(hi + 1e-6);
      expect(hw).toBeGreaterThan(prev);
      prev = hw;
    }
  });

  it('a valley that never closes is flat and spans half of the window', () => {
    const r = estimateBreakupEpoch(fr, { trimFraction: 0, bootstrapSamples: 0, valleyTolerance: 1e9 });

    expect(r.valleyHalfWidthSec).toBeCloseTo((r.searchEnd.posix - r.searchStart.posix) / 2, 3);
    expect(r.reasons).toContain('flat-valley');
    expect(r.uncertaintySec).toBeGreaterThanOrEqual(r.valleyHalfWidthSec);
  });

  it('three usable fragments are enough to estimate; two are not', () => {
    const three = estimateBreakupEpoch(fr.slice(0, 3));
    const two = estimateBreakupEpoch(fr.slice(0, 2));

    expect(three.reasons).not.toContain('too-few-fragments');
    expect(three.reasons).toContain('few-fragments');
    expect(three.fragmentsUsed).toBe(3);
    expect(Number.isFinite(three.spreadNowDeg)).toBe(true);
    expect(two.reasons).toEqual(['too-few-fragments']);
    expect(two.fragmentsUsed).toBe(2);
    expect(Number.isNaN(two.spreadNowDeg)).toBe(true);
  });

  it('ten fragments are not "few"; nine are', () => {
    expect(estimateBreakupEpoch(fresh(10), { trimFraction: 0 }).reasons).not.toContain('few-fragments');
    expect(estimateBreakupEpoch(fresh(9), { trimFraction: 0 }).reasons).toContain('few-fragments');
  });

  it('the RAAN metric adds the inclination spread with its weight; a negative weight is treated as zero', () => {
    const a = estimateBreakupEpoch(fr, { metric: 'raan', trimFraction: 0, bootstrapSamples: 0 });
    const b = estimateBreakupEpoch(fr, { metric: 'raan', trimFraction: 0, bootstrapSamples: 0, inclinationWeight: 1 });
    const c = estimateBreakupEpoch(fr, { metric: 'raan', trimFraction: 0, bootstrapSamples: 0, inclinationWeight: -1 });

    expect(b.spreadAtMinDeg).toBeGreaterThan(a.spreadAtMinDeg);
    expect(c.spreadAtMinDeg).toBeCloseTo(a.spreadAtMinDeg, 12);
  });
});
