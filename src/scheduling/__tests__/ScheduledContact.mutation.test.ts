/**
 * Mutation-campaign tests (ootk-2026-12-14-a, worker w8) for ScheduledContact:
 * touching intervals, handover buffers, default times, formatting.
 * Windows are synthetic so every boundary is exact.
 */

import type { Degrees, Kilometers } from '../../types/types';
import type { AccessWindow } from '../../objects/AccessWindow';
import type { GroundStation } from '../../objects/GroundStation';
import type { Satellite } from '../../objects/Satellite';
import { ScheduledContact } from '../ScheduledContact';

const t0 = Date.UTC(2024, 0, 1, 0, 0, 0);
const S = 1000;
const stationA = { id: 1, name: 'Alpha' } as unknown as GroundStation;
const stationB = { id: 2, name: 'Bravo' } as unknown as GroundStation;
const sat = { id: 55, name: 'SAT-55' } as unknown as Satellite;

function win(station: GroundStation, startS: number, endS: number, target: Satellite = sat): AccessWindow {
  return {
    start: new Date(t0 + startS * S),
    end: new Date(t0 + endS * S),
    duration: (endS - startS) * S,
    maxElevation: 47.26 as Degrees,
    maxElevationTime: new Date(t0 + ((startS + endS) / 2) * S),
    rangeAtMaxEl: 812.5 as Kilometers,
    observer: station,
    target,
  } as unknown as AccessWindow;
}

const contact = (station: GroundStation, a: number, b: number, extra: Record<string, unknown> = {}) =>
  new ScheduledContact({ accessWindow: win(station, a, b), priority: 3, ...extra });

describe('ScheduledContact construction and delegation', () => {
  it('defaults scheduled times to the access window and computes the duration in ms', () => {
    const w = win(stationA, 100, 400);
    const c = new ScheduledContact({ accessWindow: w, priority: 2, metadata: { k: 'v' } });

    expect(c.scheduledStart).toBe(w.start);
    expect(c.scheduledEnd).toBe(w.end);
    expect(c.scheduledDuration).toBe(300 * S);
    expect(c.priority).toBe(2);
    expect(c.metadata).toEqual({ k: 'v' });
  });

  it('uses explicit trimmed times independently of each other', () => {
    const w = win(stationA, 100, 400);
    const s = new Date(t0 + 150 * S);
    const e = new Date(t0 + 350 * S);

    const both = new ScheduledContact({ accessWindow: w, priority: 1, scheduledStart: s, scheduledEnd: e });

    expect(both.scheduledStart).toBe(s);
    expect(both.scheduledEnd).toBe(e);
    expect(both.scheduledDuration).toBe(200 * S);

    const onlyStart = new ScheduledContact({ accessWindow: w, priority: 1, scheduledStart: s });

    expect(onlyStart.scheduledStart).toBe(s);
    expect(onlyStart.scheduledEnd).toBe(w.end);
    expect(onlyStart.scheduledDuration).toBe(250 * S);

    const onlyEnd = new ScheduledContact({ accessWindow: w, priority: 1, scheduledEnd: e });

    expect(onlyEnd.scheduledStart).toBe(w.start);
    expect(onlyEnd.scheduledDuration).toBe(250 * S);
  });

  it('forwards the access-window properties unchanged', () => {
    const w = win(stationA, 100, 400);
    const c = new ScheduledContact({ accessWindow: w, priority: 1, scheduledStart: new Date(t0 + 200 * S) });

    expect(c.start).toBe(w.start);
    expect(c.end).toBe(w.end);
    expect(c.duration).toBe(w.duration);
    expect(c.maxElevation).toBe(47.26);
    expect(c.maxElevationTime).toBe(w.maxElevationTime);
    expect(c.rangeAtMaxEl).toBe(812.5);
    expect(c.observer).toBe(stationA);
    expect(c.target).toBe(sat);
    expect(c.station).toBe(stationA);
    expect(c.satellite).toBe(sat);
  });

  it('withTimes keeps window, priority and metadata and applies the new times', () => {
    const c = contact(stationA, 100, 400, { metadata: { a: 1 } });
    const n = c.withTimes(new Date(t0 + 120 * S), new Date(t0 + 180 * S));

    expect(n).not.toBe(c);
    expect(n.accessWindow).toBe(c.accessWindow);
    expect(n.priority).toBe(3);
    expect(n.metadata).toBe(c.metadata);
    expect(n.scheduledDuration).toBe(60 * S);
    expect(c.scheduledDuration).toBe(300 * S);
  });
});

describe('ScheduledContact.overlaps', () => {
  const base = contact(stationA, 100, 200);

  it('is false for intervals that only touch at an endpoint, in both orders', () => {
    expect(base.overlaps(contact(stationA, 200, 300))).toBe(false);
    expect(contact(stationA, 200, 300).overlaps(base)).toBe(false);
    expect(base.overlaps(contact(stationA, 0, 100))).toBe(false);
    expect(contact(stationA, 0, 100).overlaps(base)).toBe(false);
  });

  it('is true for a one-second overlap at either end, containment and identity', () => {
    expect(base.overlaps(contact(stationA, 199, 300))).toBe(true);
    expect(base.overlaps(contact(stationA, 0, 101))).toBe(true);
    expect(base.overlaps(contact(stationA, 120, 150))).toBe(true);
    expect(contact(stationA, 120, 150).overlaps(base)).toBe(true);
    expect(base.overlaps(base)).toBe(true);
  });

  it('ignores the station: overlap is purely temporal', () => {
    expect(base.overlaps(contact(stationB, 150, 250))).toBe(true);
  });

  it('is false for disjoint intervals', () => {
    expect(base.overlaps(contact(stationA, 300, 400))).toBe(false);
    expect(base.overlaps(contact(stationA, -50, 50))).toBe(false);
  });

  it('uses scheduled times, not the access window', () => {
    const trimmed = new ScheduledContact({
      accessWindow: win(stationA, 100, 400), priority: 1,
      scheduledStart: new Date(t0 + 300 * S), scheduledEnd: new Date(t0 + 350 * S),
    });

    expect(trimmed.overlaps(contact(stationA, 100, 200))).toBe(false);
    expect(contact(stationA, 100, 200).overlaps(trimmed)).toBe(false);
    expect(trimmed.overlaps(contact(stationA, 340, 360))).toBe(true);
  });
});

describe('ScheduledContact.conflictsWith', () => {
  const base = contact(stationA, 100, 200);

  it('never conflicts across different stations, whatever the overlap', () => {
    expect(base.conflictsWith(contact(stationB, 100, 200))).toBe(false);
    expect(base.conflictsWith(contact(stationB, 150, 250), 60 * S)).toBe(false);
  });

  it('touching contacts at one station do not conflict without a handover buffer', () => {
    expect(base.conflictsWith(contact(stationA, 200, 300))).toBe(false);
    expect(base.conflictsWith(contact(stationA, 0, 100))).toBe(false);
    expect(base.conflictsWith(contact(stationA, 199, 300))).toBe(true);
    expect(base.conflictsWith(contact(stationA, 0, 101))).toBe(true);
  });

  it('a handover buffer extends the end of both contacts, exactly at the limit', () => {
    const next = contact(stationA, 230, 300);

    // this ends 200 + 30 = 230: touching, no conflict
    expect(base.conflictsWith(next, 30 * S)).toBe(false);
    expect(base.conflictsWith(next, 31 * S)).toBe(true);
    expect(base.conflictsWith(next, 29 * S)).toBe(false);

    // other ends 100 + 30 = 130 when the other is earlier: touching
    const prev = contact(stationA, 0, 70);

    expect(base.conflictsWith(prev, 30 * S)).toBe(false);
    expect(base.conflictsWith(prev, 31 * S)).toBe(true);
  });

  it('is symmetric for the same station and handover', () => {
    const a = contact(stationA, 100, 200);

    for (const [x, y] of [[150, 250], [210, 300], [231, 300], [0, 60]]) {
      const b = contact(stationA, x, y);

      expect(a.conflictsWith(b, 30 * S)).toBe(b.conflictsWith(a, 30 * S));
    }
  });

  it('conflicts for identical and containing intervals', () => {
    expect(base.conflictsWith(contact(stationA, 100, 200))).toBe(true);
    expect(base.conflictsWith(contact(stationA, 120, 130))).toBe(true);
    expect(base.conflictsWith(contact(stationA, 50, 300))).toBe(true);
  });
});

describe('ScheduledContact.toString', () => {
  it('formats UTC times with zero padding, names, elevation to one decimal and priority', () => {
    const w = {
      ...win(stationA, 0, 1), start: new Date(Date.UTC(2024, 0, 1, 3, 4, 5)), end: new Date(Date.UTC(2024, 0, 1, 13, 14, 15)),
    } as AccessWindow;
    const c = new ScheduledContact({ accessWindow: w, priority: 7 });

    expect(c.toString()).toBe([
      '[ScheduledContact]',
      '  Station: Alpha',
      '  Satellite: SAT-55',
      '  Time: 03:04:05 - 13:14:15',
      '  Max Elevation: 47.3°',
      '  Priority: 7',
    ].join('\n'));
  });

  it('falls back to ids when names are empty', () => {
    const nameless = { id: 9, name: '' } as unknown as GroundStation;
    const satNameless = { id: 77, name: '' } as unknown as Satellite;
    const c = new ScheduledContact({ accessWindow: win(nameless, 0, 60, satNameless), priority: 1 });
    const lines = c.toString().split('\n');

    expect(lines[1]).toBe('  Station: 9');
    expect(lines[2]).toBe('  Satellite: 77');
    expect(lines[3]).toBe('  Time: 00:00:00 - 00:01:00');
  });

  it('formats the scheduled (trimmed) times, not the window times', () => {
    const c = new ScheduledContact({
      accessWindow: win(stationA, 0, 7200), priority: 1,
      scheduledStart: new Date(Date.UTC(2024, 0, 1, 1, 2, 3)), scheduledEnd: new Date(Date.UTC(2024, 0, 1, 1, 59, 59)),
    });

    expect(c.toString().split('\n')[3]).toBe('  Time: 01:02:03 - 01:59:59');
  });
});
