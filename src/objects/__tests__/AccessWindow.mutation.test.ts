import { AccessWindow } from '../AccessWindow';
import type { Degrees, Kilometers } from '../../types/types';
import type { GroundObject } from '../GroundObject';
import type { SpaceObject } from '../SpaceObject';

function make(over: { observer?: Partial<GroundObject>; target?: Partial<SpaceObject>; start?: Date; end?: Date } = {}): AccessWindow {
  return new AccessWindow({
    start: over.start ?? new Date('2024-03-05T01:02:03Z'),
    end: over.end ?? new Date('2024-03-05T13:14:15Z'),
    duration: 12,
    maxElevation: 45.04 as Degrees,
    maxElevationTime: new Date('2024-03-05T07:00:00Z'),
    rangeAtMaxEl: 1234.56 as Kilometers,
    observer: { id: 3, name: 'Obs', ...over.observer } as unknown as GroundObject,
    target: { id: 25544, name: 'ISS', ...over.target } as unknown as SpaceObject,
  });
}

describe('AccessWindow', () => {
  it('stores every constructor parameter', () => {
    const w = make();

    expect(w.start.toISOString()).toBe('2024-03-05T01:02:03.000Z');
    expect(w.end.toISOString()).toBe('2024-03-05T13:14:15.000Z');
    expect(w.duration).toBe(12);
    expect(w.maxElevation).toBe(45.04);
    expect(w.maxElevationTime.toISOString()).toBe('2024-03-05T07:00:00.000Z');
    expect(w.rangeAtMaxEl).toBe(1234.56);
    expect(w.observer.name).toBe('Obs');
    expect(w.target.name).toBe('ISS');
  });

  it('formats times as zero-padded UTC and rounds to one decimal', () => {
    expect(make().toString()).toBe(
      'Pass: 01:02:03 - 13:14:15 (max el: 45.0°, range: 1234.6 km)\n  Observer: Obs\n  Target: ISS',
    );
  });

  it('pads single-digit hours, minutes and seconds independently', () => {
    const s = make({ start: new Date('2024-01-01T09:08:07Z'), end: new Date('2024-01-01T10:11:12Z') }).toString();

    expect(s.split('\n')[0]).toContain('Pass: 09:08:07 - 10:11:12 (');
  });

  it('falls back to the numeric id when a name is empty or missing', () => {
    const lines = make({ observer: { name: '' }, target: { name: undefined } }).toString().split('\n');

    expect(lines[1]).toBe('  Observer: 3');
    expect(lines[2]).toBe('  Target: 25544');
  });
});
