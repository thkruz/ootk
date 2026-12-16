import '../../coordinate/Geodetic';
import { describe, expect, it } from 'vitest';
import { Degrees, Kilometers, KilometersPerSecond } from '../../types/types';
import { SpaceObject, type SpaceObjectParams } from '../SpaceObject';

class TestSpace extends SpaceObject {
  ecefValue: { x: Kilometers; y: Kilometers; z: Kilometers } | null = { x: 7000 as Kilometers, y: 0 as Kilometers, z: 0 as Kilometers };
  eci() {
    return null;
  }
  ecef() {
    return this.ecefValue;
  }
  lla() {
    return null;
  }
  toJ2000(): never {
    throw new Error('n/a');
  }
  toITRF(): never {
    throw new Error('n/a');
  }
  toClassicalElements(): never {
    throw new Error('n/a');
  }
  clone(): TestSpace {
    return new TestSpace({});
  }
  protected serializeSpecific() {
    return {};
  }
}

const observer = (lla: { lat: Degrees; lon: Degrees; alt: Kilometers } | null) => ({ llaAt: () => lla }) as never;
const equator = { lat: 0 as Degrees, lon: 0 as Degrees, alt: 0 as Kilometers };
const comp = (id: number) => ({ id }) as never;

describe('SpaceObject mutation kills', () => {
  it('defaults position and velocity to separate zero vectors, keeps supplied ones', () => {
    const a = new TestSpace({} as SpaceObjectParams);
    const b = new TestSpace({} as SpaceObjectParams);

    expect(a.position).toEqual({ x: 0, y: 0, z: 0 });
    expect(a.velocity).toEqual({ x: 0, y: 0, z: 0 });
    expect(a.position).not.toBe(b.position);
    expect(a.velocity).not.toBe(b.velocity);
    const p = { x: 1 as Kilometers, y: 2 as Kilometers, z: 3 as Kilometers };
    const v = { x: 3 as KilometersPerSecond, y: 4 as KilometersPerSecond, z: 12 as KilometersPerSecond };
    const c = new TestSpace({ position: p, velocity: v } as SpaceObjectParams);

    expect(c.position).toBe(p);
    expect(c.velocity).toBe(v);
    expect(c.totalVelocity).toBeCloseTo(13, 12);
    expect(a.sensors).toEqual([]);
    expect(a.commDevices).toEqual([]);
  });

  it('rae of a satellite on the +x axis seen from lon 0 equator is straight up, 629 km range', () => {
    const s = new TestSpace({} as SpaceObjectParams);
    const r = s.rae(observer(equator))!;

    expect(r.el).toBeCloseTo(90, 6);
    expect(r.rng).toBeCloseTo(7000 - 6378.137, 3);
    expect(s.el(observer(equator))).toBeCloseTo(90, 6);
    expect(s.rng(observer(equator))).toBeCloseTo(621.863, 3);
    expect(typeof s.az(observer(equator))).toBe('number');
  });

  it('az/el/rng return exactly the corresponding rae component (az differs from el)', () => {
    const s = new TestSpace({} as SpaceObjectParams);

    // satellite east of observer: x=6378.137, y=500 -> azimuth near 90 deg, elevation near 0
    s.ecefValue = { x: 6378.137 as Kilometers, y: 500 as Kilometers, z: 0 as Kilometers };
    const o = observer(equator);
    const r = s.rae(o)!;

    expect(s.az(o)).toBe(r.az);
    expect(s.el(o)).toBe(r.el);
    expect(s.rng(o)).toBe(r.rng);
    expect(r.az).toBeCloseTo(90, 1);
    expect(r.rng).toBeCloseTo(500, 0);
  });

  it('returns null from rae/az/el/rng when either the satellite or the observer has no position', () => {
    const s = new TestSpace({} as SpaceObjectParams);

    expect(s.rae(observer(null))).toBeNull();
    expect(s.az(observer(null))).toBeNull();
    expect(s.el(observer(null))).toBeNull();
    expect(s.rng(observer(null))).toBeNull();
    s.ecefValue = null;
    expect(s.rae(observer(equator))).toBeNull();
    expect(s.az(observer(equator))).toBeNull();
    expect(s.el(observer(equator))).toBeNull();
    expect(s.rng(observer(equator))).toBeNull();
    expect(s.rae(observer(null))).toBeNull();
  });

  it('manages sensors and comm devices by id without duplicates', () => {
    const s = new TestSpace({} as SpaceObjectParams);

    s.addSensor(comp(1));
    s.addSensor(comp(1));
    s.addSensor(comp(2));
    expect(s.sensors.map((x) => x.id)).toEqual([1, 2]);
    s.removeSensor(1);
    expect(s.sensors.map((x) => x.id)).toEqual([2]);
    s.removeSensor(42);
    expect(s.sensors.map((x) => x.id)).toEqual([2]);
    s.addCommDevice(comp(5));
    s.addCommDevice(comp(5));
    s.addCommDevice(comp(6));
    expect(s.commDevices.map((x) => x.id)).toEqual([5, 6]);
    s.removeCommDevice(5);
    expect(s.commDevices.map((x) => x.id)).toEqual([6]);
    s.removeCommDevice(42);
    expect(s.commDevices.map((x) => x.id)).toEqual([6]);
  });

  it('is a satellite-class, non-static object', () => {
    const s = new TestSpace({} as SpaceObjectParams);

    expect(s.isSatellite()).toBe(true);
    expect(s.isStatic()).toBe(false);
  });
});
