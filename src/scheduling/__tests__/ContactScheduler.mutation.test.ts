/**
 * Mutation-campaign tests (ootk-2026-12-14-a, worker w8) for ContactScheduler.
 * AccessCalculator.calculateAccess is mocked with synthetic windows so that every boundary
 * (touching intervals, equal priorities, exact duration limits, handover buffers) is exact.
 * Expected schedules are derived by hand in each test.
 */

import type { Degrees, Kilometers, Milliseconds } from '../../types/types';
import { AccessCalculator } from '../../objects/AccessCalculator';
import type { AccessWindow } from '../../objects/AccessWindow';
import type { GroundStation } from '../../objects/GroundStation';
import type { Satellite } from '../../objects/Satellite';
import { ContactScheduler, ContactSelectionStrategy } from '../ContactScheduler';
import { ScheduledContact } from '../ScheduledContact';

const t0 = Date.UTC(2024, 0, 1, 0, 0, 0);
const MIN = 60_000;
const at = (m: number) => new Date(t0 + m * MIN);
const stationA = { id: 1, name: 'A' } as unknown as GroundStation;
const stationB = { id: 2, name: 'B' } as unknown as GroundStation;
const sat = (id: number): Satellite => ({ id, name: `S${id}` }) as unknown as Satellite;
const s1 = sat(1);
const s2 = sat(2);
const s3 = sat(3);

function win(station: GroundStation, s: Satellite, startMin: number, endMin: number, maxEl = 45): AccessWindow {
  return {
    start: at(startMin),
    end: at(endMin),
    duration: (endMin - startMin) * MIN,
    maxElevation: maxEl as Degrees,
    maxElevationTime: at((startMin + endMin) / 2),
    rangeAtMaxEl: 1000 as Kilometers,
    observer: station,
    target: s,
  } as unknown as AccessWindow;
}

function mockAccess(windows: AccessWindow[]): void {
  vi.spyOn(AccessCalculator, 'calculateAccess').mockImplementation(
    ((station: GroundStation, s: Satellite) =>
      windows.filter((w) => w.observer === station && w.target === s)) as unknown as typeof AccessCalculator.calculateAccess,
  );
}

const run = (stations: GroundStation[], sats: Satellite[], options = {}, endMin = 600) =>
  ContactScheduler.schedule(stations, sats, at(0), at(endMin), options);

const summary = (cs: ScheduledContact[]) => cs.map((c) => `${c.station.id}/${c.satellite.id}@${(c.scheduledStart.getTime() - t0) / MIN}-${(c.scheduledEnd.getTime() - t0) / MIN}`);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ContactScheduler.schedule: inputs, constraints and defaults', () => {
  it('returns [] for no stations, no satellites or no windows without querying access', () => {
    const spy = vi.spyOn(AccessCalculator, 'calculateAccess').mockReturnValue([]);

    expect(run([], [s1])).toEqual([]);
    expect(run([stationA], [])).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
    expect(run([stationA], [s1])).toEqual([]);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('queries every station-satellite pair with the constraints and step, defaulting to 10 s and {}', () => {
    const spy = vi.spyOn(AccessCalculator, 'calculateAccess').mockReturnValue([]);

    run([stationA, stationB], [s1, s2]);
    expect(spy).toHaveBeenCalledTimes(4);
    expect(spy).toHaveBeenCalledWith(stationA, s1, at(0), at(600), {}, 10000);
    expect(spy).toHaveBeenCalledWith(stationB, s2, at(0), at(600), {}, 10000);

    spy.mockClear();
    const constraints = { minElevation: 12 as Degrees };

    run([stationA], [s1], { accessConstraints: constraints, accessStepMs: 2500 });
    expect(spy).toHaveBeenCalledWith(stationA, s1, at(0), at(600), constraints, 2500);
  });

  it('default minimum contact duration is 60 s, inclusive', () => {
    mockAccess([win(stationA, s1, 0, 0.99), win(stationA, s2, 10, 11), win(stationA, s3, 20, 25)]);

    expect(summary(run([stationA], [s1, s2, s3]))).toEqual(['1/2@10-11', '1/3@20-25']);
  });

  it('honours an explicit minimum duration, inclusive at the limit', () => {
    mockAccess([win(stationA, s1, 0, 4), win(stationA, s2, 10, 15), win(stationA, s3, 20, 26)]);

    expect(summary(run([stationA], [s1, s2, s3], { minContactDuration: (5 * MIN) as Milliseconds }))).toEqual(['1/2@10-15', '1/3@20-26']);
    expect(run([stationA], [s1, s2, s3], { minContactDuration: (7 * MIN) as Milliseconds })).toEqual([]);
    // a zero minimum keeps even very short windows
    mockAccess([win(stationA, s1, 0, 0.5)]);
    expect(run([stationA], [s1], { minContactDuration: 0 as Milliseconds })).toHaveLength(1);
  });

  it('returns contacts sorted by scheduled start regardless of selection order', () => {
    mockAccess([win(stationA, s1, 100, 110, 20), win(stationA, s2, 10, 20, 80), win(stationA, s3, 50, 60, 50)]);

    expect(summary(run([stationA], [s1, s2, s3]))).toEqual(['1/2@10-20', '1/3@50-60', '1/1@100-110']);
  });
});

describe('ContactScheduler.schedule: selection and conflicts', () => {
  it('on one antenna the higher elevation wins an overlap by default', () => {
    mockAccess([win(stationA, s1, 0, 10, 30), win(stationA, s2, 5, 15, 70)]);

    expect(summary(run([stationA], [s1, s2]))).toEqual(['1/2@5-15']);
  });

  it('touching contacts at one antenna are both scheduled; one second of overlap excludes one', () => {
    mockAccess([win(stationA, s1, 0, 10), win(stationA, s2, 10, 20)]);
    expect(summary(run([stationA], [s1, s2]))).toEqual(['1/1@0-10', '1/2@10-20']);

    const base = win(stationA, s2, 10, 20);
    const overlappingStart = new Date(t0 + 10 * MIN - 1000);
    const overlapping = { ...base, start: overlappingStart, duration: base.end.getTime() - overlappingStart.getTime() } as AccessWindow;

    mockAccess([win(stationA, s1, 0, 10, 40), overlapping]);
    expect(run([stationA], [s1, s2])).toHaveLength(1);
  });

  it('the station handover time separates contacts: exactly the buffer is enough, one ms less is not', () => {
    mockAccess([win(stationA, s1, 0, 10, 60), win(stationA, s2, 12, 20, 30)]);

    expect(run([stationA], [s1, s2], { stationHandoverTime: (2 * MIN) as Milliseconds })).toHaveLength(2);
    expect(run([stationA], [s1, s2], { stationHandoverTime: (2 * MIN + 1) as Milliseconds })).toHaveLength(1);
    expect(run([stationA], [s1, s2], { stationHandoverTime: 0 as Milliseconds })).toHaveLength(2);
  });

  it('priority beats elevation; equal priority falls back to elevation', () => {
    mockAccess([win(stationA, s1, 0, 10, 80), win(stationA, s2, 5, 15, 20)]);

    expect(summary(run([stationA], [s1, s2], { satellitePriority: (s: Satellite) => (s.id === 2 ? 5 : 1) }))).toEqual(['1/2@5-15']);
    expect(summary(run([stationA], [s1, s2], { satellitePriority: () => 3 }))).toEqual(['1/1@0-10']);
  });

  it('equal priority and elevation fall back to station priority, then to input order', () => {
    mockAccess([win(stationA, s1, 0, 10, 50), win(stationB, s1, 0, 10, 50)]);

    // same satellite cannot be in two contacts at once (oneContactPerSatellite default)
    expect(summary(run([stationA, stationB], [s1], { stationPriority: (st: GroundStation) => (st.id === 2 ? 9 : 1) }))).toEqual(['2/1@0-10']);
    expect(summary(run([stationA, stationB], [s1], { stationPriority: (st: GroundStation) => (st.id === 1 ? 9 : 1) }))).toEqual(['1/1@0-10']);
  });

  it('elevation outranks station priority', () => {
    mockAccess([win(stationA, s1, 0, 10, 30), win(stationB, s1, 0, 10, 70)]);

    expect(summary(run([stationA, stationB], [s1], { stationPriority: (st: GroundStation) => (st.id === 1 ? 9 : 0) }))).toEqual(['2/1@0-10']);
  });

  it('selection strategies rank by elevation, duration, earliest start, and priority only', () => {
    // three mutually overlapping windows on one antenna
    mockAccess([win(stationA, s1, 0, 10, 20), win(stationA, s2, 2, 30, 50), win(stationA, s3, 4, 14, 80)]);
    const pick = (strategy: ContactSelectionStrategy) => summary(run([stationA], [s1, s2, s3], { selectionStrategy: strategy }));

    expect(pick(ContactSelectionStrategy.MAX_ELEVATION)).toEqual(['1/3@4-14']);
    expect(pick(ContactSelectionStrategy.LONGEST_DURATION)).toEqual(['1/2@2-30']);
    expect(pick(ContactSelectionStrategy.EARLIEST)).toEqual(['1/1@0-10']);
    // PRIORITY strategy has a zero quality score: ties resolve by input order (stable sort)
    expect(pick(ContactSelectionStrategy.PRIORITY)).toEqual(['1/1@0-10']);
  });

  it('an unknown strategy falls back to elevation ranking', () => {
    mockAccess([win(stationA, s1, 0, 10, 20), win(stationA, s2, 2, 12, 60)]);

    expect(summary(run([stationA], [s1, s2], { selectionStrategy: 'bogus' as unknown as ContactSelectionStrategy }))).toEqual(['1/2@2-12']);
  });

  it('MAX_TOTAL_TIME replaces one long contact with two shorter ones that cover more time', () => {
    // long: 0-30 (30 min). Two others 0-14 and 16-30 -> 28 min; long wins.  Use 0-20 and 20-40 vs long 10-40...
    mockAccess([win(stationA, s1, 10, 40, 10), win(stationA, s2, 0, 20, 10), win(stationA, s3, 20, 45, 10)]);
    // greedy by duration: s1 (30) first; s2 overlaps, s3 overlaps -> total 30.
    // improvement: drop s1, add s3 (25) then s2 (20) = 45 > 30
    const res = run([stationA], [s1, s2, s3], { selectionStrategy: ContactSelectionStrategy.MAX_TOTAL_TIME });

    expect(summary(res)).toEqual(['1/2@0-20', '1/3@20-45']);
    // plain longest-duration keeps the greedy result
    expect(summary(run([stationA], [s1, s2, s3], { selectionStrategy: ContactSelectionStrategy.LONGEST_DURATION }))).toEqual(['1/1@10-40']);
  });

  it('MAX_TOTAL_TIME never swaps in contacts of lower priority than the one removed', () => {
    mockAccess([win(stationA, s1, 10, 40, 10), win(stationA, s2, 0, 20, 10), win(stationA, s3, 20, 45, 10)]);
    const res = run([stationA], [s1, s2, s3], {
      selectionStrategy: ContactSelectionStrategy.MAX_TOTAL_TIME,
      satellitePriority: (s: Satellite) => (s.id === 1 ? 5 : 1),
    });

    expect(summary(res)).toEqual(['1/1@10-40']);
  });

  it('MAX_TOTAL_TIME keeps the greedy result when a swap gains nothing', () => {
    mockAccess([win(stationA, s1, 0, 20, 10), win(stationA, s2, 0, 20, 10)]);

    expect(run([stationA], [s1, s2], { selectionStrategy: ContactSelectionStrategy.MAX_TOTAL_TIME })).toHaveLength(1);
  });
});

describe('ContactScheduler.schedule: per-satellite, per-station limits and concurrency', () => {
  it('maxContactsPerSatellite caps contacts per satellite exactly', () => {
    mockAccess([win(stationA, s1, 0, 10, 30), win(stationA, s1, 20, 30, 50), win(stationA, s1, 40, 50, 40), win(stationA, s2, 60, 70)]);

    expect(summary(run([stationA], [s1, s2], { maxContactsPerSatellite: 2 }))).toEqual(['1/1@20-30', '1/1@40-50', '1/2@60-70']);
    expect(run([stationA], [s1, s2], { maxContactsPerSatellite: 0 })).toEqual([]);
    expect(run([stationA], [s1, s2])).toHaveLength(4);
  });

  it('maxContactsPerStation caps contacts per station exactly', () => {
    mockAccess([win(stationA, s1, 0, 10, 30), win(stationA, s2, 20, 30, 50), win(stationA, s3, 40, 50, 40), win(stationB, s1, 60, 70, 10)]);

    expect(summary(run([stationA, stationB], [s1, s2, s3], { maxContactsPerStation: 2 }))).toEqual(['1/2@20-30', '1/3@40-50', '2/1@60-70']);
    expect(run([stationA, stationB], [s1, s2, s3], { maxContactsPerStation: 0 })).toEqual([]);
  });

  it('one satellite cannot hold two contacts at once unless oneContactPerSatellite is false', () => {
    mockAccess([win(stationA, s1, 0, 10), win(stationB, s1, 5, 15)]);

    expect(run([stationA, stationB], [s1])).toHaveLength(1);
    expect(run([stationA, stationB], [s1], { oneContactPerSatellite: true })).toHaveLength(1);
    expect(run([stationA, stationB], [s1], { oneContactPerSatellite: false })).toHaveLength(2);
  });

  it('touching contacts of one satellite at different stations are both kept', () => {
    mockAccess([win(stationA, s1, 0, 10), win(stationB, s1, 10, 20)]);

    expect(run([stationA, stationB], [s1])).toHaveLength(2);
  });

  it('maxConcurrentPerStation allows that many simultaneous contacts, not more', () => {
    mockAccess([win(stationA, s1, 0, 10, 50), win(stationA, s2, 0, 10, 40), win(stationA, s3, 0, 10, 30)]);

    expect(run([stationA], [s1, s2, s3])).toHaveLength(1);
    expect(summary(run([stationA], [s1, s2, s3], { maxConcurrentPerStation: 2 }))).toEqual(['1/1@0-10', '1/2@0-10']);
    expect(run([stationA], [s1, s2, s3], { maxConcurrentPerStation: 3 })).toHaveLength(3);
  });

  it('concurrency counts peak overlap, not the number of overlapping contacts', () => {
    // existing: 0-10 and 20-30 (never simultaneous); candidate 5-25 overlaps both but peak is 1 -> fits at limit 2
    mockAccess([win(stationA, s1, 0, 10, 60), win(stationA, s2, 20, 30, 60), win(stationA, s3, 5, 25, 10)]);

    expect(run([stationA], [s1, s2, s3], { maxConcurrentPerStation: 2 })).toHaveLength(3);
    expect(run([stationA], [s1, s2, s3], { maxConcurrentPerStation: 1 })).toHaveLength(2);
  });

  it('concurrency counts handover-extended ends when peak overlap is computed', () => {
    mockAccess([win(stationA, s1, 0, 10, 60), win(stationA, s2, 11, 20, 60), win(stationA, s3, 5, 25, 10)]);

    // With 2 min handover, s1 (ends 12) and s2 (starts 11) overlap each other? s2 is rejected on the single antenna.
    const res = run([stationA], [s1, s2, s3], { maxConcurrentPerStation: 2, stationHandoverTime: (2 * MIN) as Milliseconds });

    expect(res.map((c) => c.satellite.id).sort()).toEqual([1, 2]);
  });

  it('stationConcurrencyLimit overrides the default per station', () => {
    mockAccess([win(stationA, s1, 0, 10, 50), win(stationA, s2, 0, 10, 40), win(stationB, s1, 20, 30, 50), win(stationB, s2, 20, 30, 40)]);
    const res = run([stationA, stationB], [s1, s2], { stationConcurrencyLimit: (st: GroundStation) => (st.id === 1 ? 2 : 1) });

    expect(summary(res)).toEqual(['1/1@0-10', '1/2@0-10', '2/1@20-30']);
  });
});

describe('ContactScheduler.schedule: handover splitting', () => {
  it('splits overlapping windows of one satellite at different stations at the midpoint', () => {
    mockAccess([win(stationA, s1, 0, 20), win(stationB, s1, 10, 30)]);
    const res = run([stationA, stationB], [s1], { allowHandover: true, minHandoverDuration: 0 as Milliseconds });

    expect(summary(res)).toEqual(['1/1@0-15', '2/1@15-30']);
    expect(res[0].scheduledDuration).toBe(15 * MIN);
  });

  it('without allowHandover the same input keeps one full window only', () => {
    mockAccess([win(stationA, s1, 0, 20), win(stationB, s1, 10, 30)]);

    expect(run([stationA, stationB], [s1])).toHaveLength(1);
  });

  it('a window fully contained in the current one is kept as is and does not split it', () => {
    mockAccess([win(stationA, s1, 0, 30, 70), win(stationB, s1, 5, 10, 20)]);
    const res = run([stationA, stationB], [s1], { allowHandover: true, minHandoverDuration: 0 as Milliseconds, oneContactPerSatellite: false });

    expect(summary(res)).toEqual(['1/1@0-30', '2/1@5-10']);
  });

  it('windows at the same station or that merely touch are not split', () => {
    mockAccess([win(stationA, s1, 0, 10), win(stationA, s1, 5, 20), win(stationB, s1, 20, 30)]);
    const res = run([stationA, stationB], [s1], { allowHandover: true, minHandoverDuration: 0 as Milliseconds });

    expect(summary(res)).toContain('2/1@20-30');
  });

  it('drops trimmed fragments shorter than the minimum handover duration, keeps exact-limit ones', () => {
    mockAccess([win(stationA, s1, 0, 20), win(stationB, s1, 10, 30)]);
    // each half is 15 min
    expect(run([stationA, stationB], [s1], { allowHandover: true, minHandoverDuration: (15 * MIN) as Milliseconds, minContactDuration: 0 as Milliseconds })).toHaveLength(2);
    expect(run([stationA, stationB], [s1], { allowHandover: true, minHandoverDuration: (15 * MIN + 1) as Milliseconds, minContactDuration: 0 as Milliseconds })).toHaveLength(0);
  });

  it('the default minimum handover duration is 60 s', () => {
    // windows overlap by 1 min; halves: first 0-10.5 (10.5 min), second 10.5-21 -> keep; make tiny halves instead
    mockAccess([win(stationA, s1, 0, 1.5), win(stationB, s1, 0.5, 2)]);
    // halves are 1 min each (0-1, 1-2): exactly the default minimum -> kept
    expect(summary(run([stationA, stationB], [s1], { allowHandover: true }))).toEqual(['1/1@0-1', '2/1@1-2']);
    mockAccess([win(stationA, s1, 0, 1.4), win(stationB, s1, 0.6, 2)]);
    // halves 0-1 and 1-2: still 1 min each
    expect(run([stationA, stationB], [s1], { allowHandover: true })).toHaveLength(2);
    mockAccess([win(stationA, s1, 0, 1.0), win(stationB, s1, 0.5, 1.5)]);
    // halves 0-0.75 and 0.75-1.5: 45 s each < 60 s -> dropped
    expect(run([stationA, stationB], [s1], { allowHandover: true, minContactDuration: 0 as Milliseconds })).toHaveLength(0);
  });

  it('a trimmed window whose peak lies outside gets the elevation at the new edge from the station', () => {
    const w1 = { ...win(stationA, s1, 0, 20, 60), maxElevationTime: at(2) } as AccessWindow; // peak early, trimmed end at the midpoint 15
    const rae = vi.fn((_s: Satellite, d: Date) => ({ rng: 1500 + (d.getTime() - t0) / MIN, el: 25 }));

    (stationA as unknown as { rae: typeof rae }).rae = rae;
    mockAccess([w1, win(stationB, s1, 10, 30)]);
    const res = run([stationA, stationB], [s1], { allowHandover: true, minHandoverDuration: 0 as Milliseconds });
    const first = res.find((c) => c.station.id === 1)!;

    expect(first.maxElevation).toBe(60); // peak (min 2) is inside 0-15: unchanged
    const w2 = { ...win(stationA, s1, 0, 20, 60), maxElevationTime: at(18) } as AccessWindow; // peak after the trimmed end 15

    mockAccess([w2, win(stationB, s1, 10, 30)]);
    const res2 = run([stationA, stationB], [s1], { allowHandover: true, minHandoverDuration: 0 as Milliseconds });
    const trimmed = res2.find((c) => c.station.id === 1)!;

    expect(trimmed.maxElevation).toBe(25);
    expect(trimmed.maxElevationTime.getTime()).toBe(at(15).getTime());
    expect(trimmed.rangeAtMaxEl).toBe(1515);
    expect(rae).toHaveBeenLastCalledWith(s1, at(15));
    delete (stationA as unknown as { rae?: unknown }).rae;
  });
});

describe('ContactScheduler.findCoverageGaps', () => {
  const contact = (station: GroundStation, s: Satellite, a: number, b: number) =>
    new ScheduledContact({ accessWindow: win(station, s, a, b), priority: 1 });

  it('returns the whole window for a satellite with no contacts when bounds are given, else nothing', () => {
    const gaps = ContactScheduler.findCoverageGaps([contact(stationA, s2, 0, 10)], s1, at(0), at(100));

    expect(gaps).toEqual([{ start: at(0), end: at(100), duration: 100 * MIN }]);
    expect(ContactScheduler.findCoverageGaps([], s1)).toEqual([]);
    expect(ContactScheduler.findCoverageGaps([], s1, at(0))).toEqual([]);
    expect(ContactScheduler.findCoverageGaps([], s1, undefined, at(5))).toEqual([]);
  });

  it('finds gaps before, between and after contacts, ignoring other satellites', () => {
    const schedule = [contact(stationA, s1, 20, 30), contact(stationA, s2, 0, 100), contact(stationA, s1, 50, 60)];
    const gaps = ContactScheduler.findCoverageGaps(schedule, s1, at(0), at(100));

    expect(gaps.map((g) => [(g.start.getTime() - t0) / MIN, (g.end.getTime() - t0) / MIN, g.duration / MIN])).toEqual([[0, 20, 20], [30, 50, 20], [60, 100, 40]]);
  });

  it('defaults the window to the first start and last end, so edge gaps vanish', () => {
    const schedule = [contact(stationA, s1, 50, 60), contact(stationA, s1, 20, 30)];
    const gaps = ContactScheduler.findCoverageGaps(schedule, s1);

    expect(gaps.map((g) => [(g.start.getTime() - t0) / MIN, (g.end.getTime() - t0) / MIN])).toEqual([[30, 50]]);
  });

  it('touching contacts leave no gap and a gap equal to zero is not reported', () => {
    const gaps = ContactScheduler.findCoverageGaps([contact(stationA, s1, 0, 10), contact(stationA, s1, 10, 20)], s1, at(0), at(20));

    expect(gaps).toEqual([]);
  });

  it('handles contacts that overlap, contacts before the window and contacts running past the end', () => {
    const schedule = [contact(stationA, s1, -20, -10), contact(stationA, s1, 5, 25), contact(stationA, s1, 10, 15), contact(stationA, s1, 80, 120)];
    const gaps = ContactScheduler.findCoverageGaps(schedule, s1, at(0), at(100));

    expect(gaps.map((g) => [(g.start.getTime() - t0) / MIN, (g.end.getTime() - t0) / MIN])).toEqual([[0, 5], [25, 80]]);
  });

  it('clips a gap before a contact that starts after the window end, and stops at the window end', () => {
    const gaps = ContactScheduler.findCoverageGaps([contact(stationA, s1, 150, 160)], s1, at(0), at(100));

    expect(gaps.map((g) => [(g.start.getTime() - t0) / MIN, (g.end.getTime() - t0) / MIN])).toEqual([[0, 100]]);
    const exact = ContactScheduler.findCoverageGaps([contact(stationA, s1, 0, 100)], s1, at(0), at(100));

    expect(exact).toEqual([]);
  });

  it('does not reorder the caller schedule', () => {
    const schedule = [contact(stationA, s1, 50, 60), contact(stationA, s1, 20, 30)];

    ContactScheduler.findCoverageGaps(schedule, s1);
    expect(schedule.map((c) => (c.scheduledStart.getTime() - t0) / MIN)).toEqual([50, 20]);
  });
});

describe('ContactScheduler.getCoverageStatistics', () => {
  const contact = (station: GroundStation, s: Satellite, a: number, b: number) =>
    new ScheduledContact({ accessWindow: win(station, s, a, b), priority: 1 });

  it('computes totals, per-satellite and per-station percentages, and gap statistics', () => {
    const schedule = [contact(stationA, s1, 10, 20), contact(stationA, s1, 40, 60), contact(stationB, s2, 0, 50)];
    const stats = ContactScheduler.getCoverageStatistics(schedule, [s1, s2, s3], at(0), at(100));

    expect(stats.contactCount).toBe(3);
    expect(stats.totalContactTime).toBe(80 * MIN);

    const b1 = stats.bySatellite.get(1)!;
    const b2 = stats.bySatellite.get(2)!;
    const b3 = stats.bySatellite.get(3)!;

    expect(b1.satellite).toBe(s1);
    expect(b1.contactCount).toBe(2);
    expect(b1.totalContactTime).toBe(30 * MIN);
    expect(b1.coveragePercent).toBeCloseTo(30, 10);
    expect(b1.gaps.map((g) => g.duration / MIN)).toEqual([10, 20, 40]);
    expect(b2.coveragePercent).toBeCloseTo(50, 10);
    expect(b2.gaps.map((g) => g.duration / MIN)).toEqual([50]);
    expect(b3.contactCount).toBe(0);
    expect(b3.coveragePercent).toBe(0);
    expect(b3.gaps.map((g) => g.duration / MIN)).toEqual([100]);

    const sA = stats.byStation.get(1)!;
    const sB = stats.byStation.get(2)!;

    expect(sA.station).toBe(stationA);
    expect(sA.contactCount).toBe(2);
    expect(sA.totalContactTime).toBe(30 * MIN);
    expect(sA.utilizationPercent).toBeCloseTo(30, 10);
    expect(sB.utilizationPercent).toBeCloseTo(50, 10);
    expect(stats.byStation.size).toBe(2);

    // gaps: sat1 10,20,40 ; sat2 50 ; sat3 100 -> mean 220/5 = 44, max 100
    expect(stats.averageGapDuration).toBeCloseTo(44 * MIN, 6);
    expect(stats.maxGapDuration).toBe(100 * MIN);
    expect(stats.overallCoveragePercent).toBeCloseTo((80 / 3 / 100) * 100, 10);
  });

  it('caps overall coverage at 100 percent and reports zero for degenerate input', () => {
    const over = ContactScheduler.getCoverageStatistics(
      [contact(stationA, s1, 0, 200), contact(stationB, s1, 0, 200)], [s1], at(0), at(100),
    );

    expect(over.overallCoveragePercent).toBe(100);

    const empty = ContactScheduler.getCoverageStatistics([], [s1], at(0), at(100));

    expect(empty.overallCoveragePercent).toBe(0);
    expect(empty.totalContactTime).toBe(0);
    expect(empty.byStation.size).toBe(0);
    expect(empty.averageGapDuration).toBe(100 * MIN);
    expect(empty.maxGapDuration).toBe(100 * MIN);

    const noSats = ContactScheduler.getCoverageStatistics([contact(stationA, s1, 0, 10)], [], at(0), at(100));

    expect(noSats.overallCoveragePercent).toBe(0);
    expect(noSats.averageGapDuration).toBe(0);
    expect(noSats.maxGapDuration).toBe(0);

    const zeroWindow = ContactScheduler.getCoverageStatistics([contact(stationA, s1, 0, 10)], [s1], at(0), at(0));

    expect(zeroWindow.overallCoveragePercent).toBe(0);
    expect(zeroWindow.bySatellite.get(1)!.coveragePercent).toBe(0);
    expect(zeroWindow.byStation.get(1)!.utilizationPercent).toBe(0);
  });
});
