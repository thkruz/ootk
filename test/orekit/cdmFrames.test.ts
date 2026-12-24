import { describe, expect, it } from 'vitest';
import { CdmParser } from '../../src/parsers/CdmParser';

// CCSDS annex OBJECT2 in EME2000, transformed by Orekit 14 from EME2000 to GCRF.
const eme = [2569.5408, 2245.093614, 6281.599946, -2.8886125, -6.007247516, 3.328770172];
const gcrf = [
  2569.5404528546383, 2245.093224448445, 6281.600227231492,
  -2.8886131933827124, -6.007247421586412, 3.328769740685,
];

function object(id: number, frame: string, values: number[]): string {
  return [
    `OBJECT = OBJECT${id}`,
    `OBJECT_DESIGNATOR = ${id}`,
    `REF_FRAME = ${frame}`,
    ...['X', 'Y', 'Z', 'X_DOT', 'Y_DOT', 'Z_DOT'].map((key, i) => `${key} = ${values[i]}`),
  ].join('\n');
}

describe('CDM frame bias', () => {
  it.each(['GCRF', 'gcrf', 'ICRF', ' icrf '])('converts geocentric %s in either slot', (frame) => {
    for (const slot of [1, 2]) {
      const message = [
        'CCSDS_CDM_VERS = 1.0',
        'CREATION_DATE = 2010-03-12T00:00:00.000',
        'ORIGINATOR = TEST',
        'TCA = 2010-03-13T22:37:52.618',
        'MISS_DISTANCE = 0',
        ...[1, 2].map((id) => (id === slot ? object(id, frame, gcrf) : object(id, 'EME2000', eme))),
      ].join('\n');
      const event = CdmParser.toConjunctionEvent(CdmParser.parse(message));
      const state = slot === 1 ? event.primaryState : event.secondaryState;

      state.position.toArray().forEach((value, i) => expect(value).toBeCloseTo(eme[i], 8));
      state.velocity.toArray().forEach((value, i) => expect(value).toBeCloseTo(eme[i + 3], 11));
      expect(event.relativeState.position.magnitude()).toBeLessThan(1e-8);
      expect(event.relativeState.velocity.magnitude()).toBeLessThan(1e-11);
    }
  });
});
