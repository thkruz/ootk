import { SpaceObjectType } from '../../types/types';
import { BaseObject } from '../BaseObject';
import { CenterBody, CenterBodyMu, parseCenterBody } from '../CenterBody';
import type { HistoricalState } from '../ObjectTypes';

class Probe extends BaseObject {
  protected serializeSpecific(): Record<string, unknown> {
    return { extra: 7 };
  }

  record(time: Date, s: HistoricalState): void {
    this.recordToHistory(time, s);
  }
}

const state = { position: { x: 1, y: 2, z: 3 } } as unknown as HistoricalState;

describe('BaseObject defaults and identity', () => {
  it('uses documented defaults', () => {
    const o = new Probe({});

    expect(o.type).toBe(SpaceObjectType.UNKNOWN);
    expect(o.name).toBe('Unknown');
    expect(o.id).toBe(-1);
    expect(o.active).toBe(true);
    expect(o.metadata).toBeUndefined();
  });

  it('keeps falsy-but-defined values: id 0, empty name, inactive', () => {
    const o = new Probe({ id: 0, name: '', active: false, type: SpaceObjectType.PAYLOAD });

    expect(o.id).toBe(0);
    expect(o.name).toBe('');
    expect(o.active).toBe(false);
    expect(o.type).toBe(SpaceObjectType.PAYLOAD);
  });

  it('serializes base fields, class name and subclass fields', () => {
    const o = new Probe({ id: 5, name: 'N', type: SpaceObjectType.DEBRIS, active: false, metadata: { a: 1 } });

    expect(o.serialize()).toEqual({
      type: 'Probe',
      id: 5,
      name: 'N',
      objectType: SpaceObjectType.DEBRIS,
      active: false,
      metadata: { a: 1 },
      extra: 7,
    });
  });

  it('has default predicates', () => {
    const o = new Probe({});

    expect([o.isSatellite(), o.isGroundObject(), o.isSensor(), o.isMarker()]).toEqual([false, false, false, false]);
    expect(o.isStatic()).toBe(true);
  });

  it.each([
    ['isPayload', SpaceObjectType.PAYLOAD],
    ['isRocketBody', SpaceObjectType.ROCKET_BODY],
    ['isDebris', SpaceObjectType.DEBRIS],
    ['isStar', SpaceObjectType.STAR],
    ['isMissile', SpaceObjectType.BALLISTIC_MISSILE],
    ['isNotional', SpaceObjectType.NOTIONAL],
  ] as const)('%s is true only for its own type', (method, own) => {
    const preds = ['isPayload', 'isRocketBody', 'isDebris', 'isStar', 'isMissile', 'isNotional'] as const;
    const types = [
      SpaceObjectType.PAYLOAD,
      SpaceObjectType.ROCKET_BODY,
      SpaceObjectType.DEBRIS,
      SpaceObjectType.STAR,
      SpaceObjectType.BALLISTIC_MISSILE,
      SpaceObjectType.NOTIONAL,
    ];

    for (const ty of types) {
      expect(new Probe({ type: ty })[method]()).toBe(ty === own);
    }
    expect(new Probe({ type: SpaceObjectType.UNKNOWN })[method]()).toBe(false);
    expect(preds).toContain(method);
  });

  it('maps every named type to its label and unmapped types to Unknown', () => {
    const labels: [SpaceObjectType, string][] = [
      [SpaceObjectType.UNKNOWN, 'Unknown'],
      [SpaceObjectType.PAYLOAD, 'Payload'],
      [SpaceObjectType.ROCKET_BODY, 'Rocket Body'],
      [SpaceObjectType.DEBRIS, 'Debris'],
      [SpaceObjectType.SPECIAL, 'Special'],
      [SpaceObjectType.BALLISTIC_MISSILE, 'Ballistic Missile'],
      [SpaceObjectType.STAR, 'Star'],
      [SpaceObjectType.INTERGOVERNMENTAL_ORGANIZATION, 'Intergovernmental Organization'],
      [SpaceObjectType.SUBORBITAL_PAYLOAD_OPERATOR, 'Suborbital Payload Operator'],
      [SpaceObjectType.PAYLOAD_OWNER, 'Payload Owner'],
      [SpaceObjectType.METEOROLOGICAL_ROCKET_LAUNCH_AGENCY_OR_MANUFACTURER, 'Meteorological Rocket Launch Agency or Manufacturer'],
      [SpaceObjectType.PAYLOAD_MANUFACTURER, 'Payload Manufacturer'],
      [SpaceObjectType.LAUNCH_AGENCY, 'Launch Agency'],
      [SpaceObjectType.LAUNCH_SITE, 'Launch Site'],
      [SpaceObjectType.LAUNCH_POSITION, 'Launch Position'],
      [SpaceObjectType.LAUNCH_FACILITY, 'Launch Facility'],
      [SpaceObjectType.CONTROL_FACILITY, 'Control Facility'],
      [SpaceObjectType.GROUND_SENSOR_STATION, 'Ground Sensor Station'],
      [SpaceObjectType.OPTICAL, 'Optical'],
      [SpaceObjectType.MECHANICAL, 'Mechanical'],
      [SpaceObjectType.PHASED_ARRAY_RADAR, 'Phased Array Radar'],
      [SpaceObjectType.OBSERVER, 'Observer'],
      [SpaceObjectType.BISTATIC_RADIO_TELESCOPE, 'Bistatic Radio Telescope'],
      [SpaceObjectType.COUNTRY, 'Country'],
      [SpaceObjectType.LAUNCH_VEHICLE_MANUFACTURER, 'Launch Vehicle Manufacturer'],
      [SpaceObjectType.ENGINE_MANUFACTURER, 'Engine Manufacturer'],
      [SpaceObjectType.NOTIONAL, 'Unknown'],
    ];

    for (const [ty, label] of labels) {
      expect(new Probe({ type: ty }).getTypeString()).toBe(label);
    }
  });
});

describe('BaseObject.validateParameter', () => {
  const o = new Probe({});

  it('accepts values inside and on the bounds', () => {
    expect(() => o.validateParameter(5, 5, 10, 'bad')).not.toThrow();
    expect(() => o.validateParameter(10, 5, 10, 'bad')).not.toThrow();
  });

  it('throws the given message below min and above max', () => {
    expect(() => o.validateParameter(4.9, 5, 10, 'too low')).toThrow('too low');
    expect(() => o.validateParameter(10.1, 5, 10, 'too high')).toThrow('too high');
  });

  it('treats null or undefined bounds as absent but a bound of 0 as real', () => {
    expect(() => o.validateParameter(-100, null, 10, 'bad')).not.toThrow();
    expect(() => o.validateParameter(100, 0, null, 'bad')).not.toThrow();
    expect(() => o.validateParameter(-100, undefined as unknown as null, 10, 'bad')).not.toThrow();
    expect(() => o.validateParameter(100, 0, undefined as unknown as null, 'bad')).not.toThrow();
    expect(() => o.validateParameter(-1, 0, null, 'neg')).toThrow('neg');
    expect(() => o.validateParameter(1, null, 0, 'pos')).toThrow('pos');
  });
});

describe('BaseObject history lifecycle', () => {
  it('is disabled until enabled and records nothing while disabled', () => {
    const o = new Probe({});

    expect(o.isHistoryEnabled).toBe(false);
    expect(o.history).toBeNull();
    o.record(new Date(0), state);
    expect(o.history).toBeNull();
  });

  it('records after enable and passes the config through', () => {
    const o = new Probe({});

    o.enableHistory({ maxLength: 1 });
    o.record(new Date(0), state);
    o.record(new Date(1000), state);

    expect(o.isHistoryEnabled).toBe(true);
    expect(o.history?.length).toBe(1);
    expect(o.history?.config.maxLength).toBe(1);
  });

  it('keeps the existing history when enabled twice', () => {
    const o = new Probe({});

    o.enableHistory({ maxLength: 3 });
    o.record(new Date(0), state);
    const first = o.history;

    o.enableHistory({ maxLength: 9 });

    expect(o.history).toBe(first);
    expect(o.history?.length).toBe(1);
    expect(o.history?.config.maxLength).toBe(3);
  });

  it('drops recorded data on disable and starts fresh on re-enable', () => {
    const o = new Probe({});

    o.enableHistory();
    o.record(new Date(0), state);
    o.disableHistory();

    expect(o.history).toBeNull();
    o.enableHistory();
    expect(o.history?.length).toBe(0);
  });
});

describe('CenterBody', () => {
  it('has the published gravitational parameters (km^3/s^2)', () => {
    expect(CenterBodyMu[CenterBody.EARTH]).toBeCloseTo(398600.4418, 4);
    expect(CenterBodyMu[CenterBody.MOON]).toBeCloseTo(4902.8, 1);
    expect(CenterBodyMu[CenterBody.SUN] / 1.3271244e11).toBeCloseTo(1, 6);
    expect(CenterBodyMu[CenterBody.MARS]).toBeCloseTo(42828.37, 1);
    expect(CenterBodyMu[CenterBody.MARS_BARYCENTER]).toBeCloseTo(42828.376, 1);
    expect(CenterBodyMu[CenterBody.JUPITER_BARYCENTER] / 1.267127648e8).toBeCloseTo(1, 6);
    expect(CenterBodyMu[CenterBody.SATURN_BARYCENTER] / 3.7940585e7).toBeCloseTo(1, 6);
  });

  it('parses names case-insensitively with trimming and whitespace-to-underscore', () => {
    expect(parseCenterBody('earth')).toBe(CenterBody.EARTH);
    expect(parseCenterBody('  Moon ')).toBe(CenterBody.MOON);
    expect(parseCenterBody('mars barycenter')).toBe(CenterBody.MARS_BARYCENTER);
    expect(parseCenterBody('Jupiter   Barycenter')).toBe(CenterBody.JUPITER_BARYCENTER);
    expect(parseCenterBody('SATURN_BARYCENTER')).toBe(CenterBody.SATURN_BARYCENTER);
    expect(parseCenterBody('SUN')).toBe(CenterBody.SUN);
    expect(parseCenterBody('mars')).toBe(CenterBody.MARS);
  });

  it('maps aliases to the right body', () => {
    expect(parseCenterBody('Geocentric')).toBe(CenterBody.EARTH);
    expect(parseCenterBody('lunar')).toBe(CenterBody.MOON);
    expect(parseCenterBody('selenocentric')).toBe(CenterBody.MOON);
    expect(parseCenterBody('solar')).toBe(CenterBody.SUN);
    expect(parseCenterBody('heliocentric')).toBe(CenterBody.SUN);
    expect(parseCenterBody('areocentric')).toBe(CenterBody.MARS);
    expect(parseCenterBody('jupiter')).toBe(CenterBody.JUPITER_BARYCENTER);
    expect(parseCenterBody('saturn')).toBe(CenterBody.SATURN_BARYCENTER);
  });

  it('falls back to EARTH for unknown names', () => {
    expect(parseCenterBody('Pluto')).toBe(CenterBody.EARTH);
    expect(parseCenterBody('')).toBe(CenterBody.EARTH);
  });
});
