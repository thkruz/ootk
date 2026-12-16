/**
 * Mutation-campaign tests (ootk-2026-12-16-e, worker w4) for ContactScheduler: handover splitting
 * chains and trimmed-window peaks, MAX_TOTAL_TIME exchange search, and the PRIORITY strategy.
 * AccessCalculator.calculateAccess is mocked with synthetic windows; every schedule is derived by hand.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Degrees, Kilometers, Milliseconds } from '../../types/types';
import { AccessCalculator } from '../../objects/AccessCalculator';
import type { AccessWindow } from '../../objects/AccessWindow';
import type { GroundStation } from '../../objects/GroundStation';
import type { Satellite } from '../../objects/Satellite';
import { ContactScheduler, ContactSelectionStrategy } from '../ContactScheduler';
import type { ScheduledContact } from '../ScheduledContact';

const t0 = Date.UTC(2024, 0, 1, 0, 0, 0);
const MIN = 60_000;
const at = (m: number) => new Date(t0 + m * MIN);
const sat = (id: number): Satellite => ({ id, name: `S${id}` }) as unknown as Satellite;
const [s1, s2, s3, s4] = [1, 2, 3, 4].map(sat);
const station = (id: number) => ({ id, name: `G${id}` }) as unknown as GroundStation;

function win(st: GroundStation, s: Satellite, startMin: number, endMin: number, maxEl = 45, peakMin = (startMin + endMin) / 2): AccessWindow {
  return {
    start: at(startMin),
    end: at(endMin),
    duration: (endMin - startMin) * MIN,
    maxElevation: maxEl as Degrees,
    maxElevationTime: at(peakMin),
    rangeAtMaxEl: 1000 as Kilometers,
    observer: st,
    target: s,
  } as unknown as AccessWindow;
}

function mockAccess(windows: AccessWindow[]): void {
  vi.spyOn(AccessCalculator, 'calculateAccess').mockImplementation(
    ((st: GroundStation, s: Satellite) =>
      windows.filter((w) => w.observer === st && w.target === s)) as unknown as typeof AccessCalculator.calculateAccess,
  );
}

const run = (stations: GroundStation[], sats: Satellite[], options = {}, endMin = 600) =>
  ContactScheduler.schedule(stations, sats, at(0), at(endMin), options);

const summary = (cs: ScheduledContact[]) => cs.map((c) => `${c.station.id}/${c.satellite.id}@${(c.scheduledStart.getTime() - t0) / MIN}-${(c.scheduledEnd.getTime() - t0) / MIN}`);

const HO = { allowHandover: true, minHandoverDuration: 0 as Milliseconds, minContactDuration: 0 as Milliseconds };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ContactScheduler handover splitting: chains and window classes', () => {
  it('hands over twice along a three-station chain, each at the midpoint of its overlap', () => {
    const [a, b, c] = [station(1), station(2), station(3)];

    // A 0-20, B 10-30, C 25-50: A->B at (10+20)/2 = 15, B->C at (25+30)/2 = 27.5
    mockAccess([win(a, s1, 0, 20), win(b, s1, 10, 30), win(c, s1, 25, 50)]);
    expect(summary(run([a, b, c], [s1], HO))).toEqual(['1/1@0-15', '2/1@15-27.5', '3/1@27.5-50']);
  });

  it('keeps disjoint windows of one satellite at different stations whole', () => {
    const [a, b] = [station(1), station(2)];

    mockAccess([win(a, s1, 0, 10), win(b, s1, 20, 30)]);
    expect(summary(run([a, b], [s1], HO))).toEqual(['1/1@0-10', '2/1@20-30']);
  });

  it('does not split overlapping windows at the same station', () => {
    const [a, b] = [station(1), station(2)];

    mockAccess([win(a, s1, 0, 10), win(a, s1, 5, 20), win(b, s1, 20, 30)]);
    const res = run([a, b], [s1], { ...HO, oneContactPerSatellite: false, maxConcurrentPerStation: 2 });

    expect(summary(res)).toEqual(['1/1@0-10', '1/1@5-20', '2/1@20-30']);
  });

  it('keeps a window that ends together with the current one whole instead of splitting', () => {
    const [a, b] = [station(1), station(2)];

    mockAccess([win(a, s1, 0, 20), win(b, s1, 10, 20)]);
    const res = run([a, b], [s1], { ...HO, oneContactPerSatellite: false });

    expect(summary(res)).toEqual(['1/1@0-20', '2/1@10-20']);
  });

  it('splits touching windows of two stations without changing either', () => {
    const [a, b] = [station(1), station(2)];

    mockAccess([win(a, s1, 0, 10), win(b, s1, 10, 20)]);
    expect(summary(run([a, b], [s1], HO))).toEqual(['1/1@0-10', '2/1@10-20']);
  });
});

describe('ContactScheduler handover splitting: trimmed window peak', () => {
  const stubRae = (st: GroundStation, el: number) => {
    const rae = vi.fn((_s: Satellite, d: Date) => ({ rng: 2000 + (d.getTime() - t0) / MIN, el }));

    (st as unknown as { rae: typeof rae }).rae = rae;

    return rae;
  };

  it('keeps the original peak when it falls exactly on the new end or the new start', () => {
    const [a, b] = [station(1), station(2)];
    const raeA = stubRae(a, 11);
    const raeB = stubRae(b, 12);

    // overlap 10-20 -> handover at 15. A's peak is at 15 (its new end), B's peak is at 15 (its new start).
    mockAccess([win(a, s1, 0, 20, 60, 15), win(b, s1, 10, 30, 70, 15)]);
    const res = run([a, b], [s1], HO);

    expect(res.map((c) => [c.maxElevation, c.maxElevationTime.getTime(), c.rangeAtMaxEl])).toEqual([
      [60, at(15).getTime(), 1000],
      [70, at(15).getTime(), 1000],
    ]);
    expect(raeA).not.toHaveBeenCalled();
    expect(raeB).not.toHaveBeenCalled();
  });

  it('evaluates the new start edge when the original peak lies before the trimmed piece', () => {
    const [a, b] = [station(1), station(2)];

    stubRae(a, 11);
    const raeB = stubRae(b, 33);

    // B 10-30 is trimmed to 15-30 and its peak (12) is before it: the best point is the new start, 15.
    mockAccess([win(a, s1, 0, 20, 60, 5), win(b, s1, 10, 30, 70, 12)]);
    const res = run([a, b], [s1], HO);
    const second = res[1];

    expect(raeB).toHaveBeenCalledTimes(1);
    expect(raeB).toHaveBeenCalledWith(s1, at(15));
    expect(second.maxElevation).toBe(33);
    expect(second.maxElevationTime.getTime()).toBe(at(15).getTime());
    expect(second.rangeAtMaxEl).toBe(2015);
    // A keeps its own peak (5 is inside 0-15)
    expect(res[0].maxElevation).toBe(60);
  });

  it('keeps the original peak values when the station has no rae method or rae returns null', () => {
    const [a, b] = [station(1), station(2)];

    // no rae at all: the peak (18) is after A's new end (15)
    mockAccess([win(a, s1, 0, 20, 60, 18), win(b, s1, 10, 30, 70, 20)]);
    const plain = run([a, b], [s1], HO);

    expect(plain.map((c) => [c.maxElevation, c.maxElevationTime.getTime()])).toEqual([[60, at(18).getTime()], [70, at(20).getTime()]]);

    const raeA = vi.fn(() => null);

    (a as unknown as { rae: unknown }).rae = raeA;
    const nulled = run([a, b], [s1], HO);

    expect(raeA).toHaveBeenCalledTimes(1);
    expect(nulled.map((c) => [c.maxElevation, c.maxElevationTime.getTime(), c.rangeAtMaxEl])).toEqual([
      [60, at(18).getTime(), 1000],
      [70, at(20).getTime(), 1000],
    ]);
  });
});

describe('ContactScheduler MAX_TOTAL_TIME exchange search', () => {
  const MTT = { selectionStrategy: ContactSelectionStrategy.MAX_TOTAL_TIME };

  it('refills the removed time longest first', () => {
    const a = station(1);

    // R 10-40 (30 min) is the greedy pick. Refill candidates: B 20-45 (25), A 0-20 (20), C 10-28 (18, overlaps both).
    // Longest first gives B + A = 45 min; shortest first would add C (18 min) and block both.
    mockAccess([win(a, s1, 10, 40), win(a, s2, 0, 20), win(a, s3, 20, 45), win(a, s4, 10, 28)]);
    expect(summary(run([a], [s1, s2, s3, s4], MTT))).toEqual(['1/2@0-20', '1/3@20-45']);
  });

  it('keeps improving after the first accepted exchange', () => {
    const a = station(1);
    const [s5, s6, s7] = [5, 6, 7].map(sat);

    // two independent copies of the improvable pattern, 100 minutes apart
    mockAccess([
      win(a, s1, 10, 40), win(a, s2, 0, 20), win(a, s3, 20, 45),
      win(a, s5, 110, 140), win(a, s6, 100, 120), win(a, s7, 120, 145),
    ]);
    expect(summary(run([a], [s1, s2, s3, s5, s6, s7], MTT))).toEqual(['1/2@0-20', '1/3@20-45', '1/6@100-120', '1/7@120-145']);
  });

  it('does not swap for an equal total time', () => {
    const a = station(1);

    // two components, each with two interchangeable 20 minute contacts: the greedy choice (first in input order) must stay
    mockAccess([win(a, s1, 0, 20), win(a, s2, 0, 20), win(a, s3, 100, 120), win(a, s4, 100, 120)]);
    expect(summary(run([a], [s1, s2, s3, s4], MTT))).toEqual(['1/1@0-20', '1/3@100-120']);
  });

  it('never schedules the same contact twice when it is already in the schedule', () => {
    const a = station(1);

    // a station that allows two simultaneous contacts and no satellite exclusivity makes a duplicate legal for canSchedule
    mockAccess([win(a, s1, 0, 20), win(a, s2, 100, 110)]);
    const res = run([a], [s1, s2], { ...MTT, oneContactPerSatellite: false, maxConcurrentPerStation: 5 });

    expect(summary(res)).toEqual(['1/1@0-20', '1/2@100-110']);
  });
});

describe('ContactScheduler PRIORITY strategy', () => {
  it('ranks by satellite priority and then by input order, not by start time or elevation', () => {
    const a = station(1);

    // s1 is first in input order but starts later and has the lowest elevation
    mockAccess([win(a, s1, 4, 14, 20), win(a, s2, 0, 10, 80)]);
    expect(summary(run([a], [s1, s2], { selectionStrategy: ContactSelectionStrategy.PRIORITY }))).toEqual(['1/1@4-14']);
    // while EARLIEST picks the earlier window and MAX_ELEVATION the higher one
    expect(summary(run([a], [s1, s2], { selectionStrategy: ContactSelectionStrategy.EARLIEST }))).toEqual(['1/2@0-10']);
  });
});
