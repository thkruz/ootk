import { Degrees, Kilometers, SpaceObjectType } from '../../types/types';
import { GroundStation } from '../GroundStation';

function stubComponent(id: number) {
  const self = {
    id,
    parent: null as unknown,
    cloneCalls: 0,
    setParent(p: unknown) {
      self.parent = p;
    },
    clone() {
      self.cloneCalls++;

      return stubComponent(id);
    },
  };

  return self;
}

const base = {
  id: 77,
  name: 'Alpha',
  type: SpaceObjectType.GROUND_SENSOR_STATION,
  lat: 12.5 as Degrees,
  lon: -45.25 as Degrees,
  alt: 0.123 as Kilometers,
};

describe('GroundStation mutation kills', () => {
  it('clone deep-copies sensors and comm devices and re-parents them to the clone', () => {
    const gs = new GroundStation({ ...base, active: false, metadata: { k: 1 } });
    const s = stubComponent(1);
    const d = stubComponent(2);

    gs.addSensor(s as never);
    gs.addCommDevice(d as never);
    const c = gs.clone();

    expect(c.sensors).toHaveLength(1);
    expect(c.commDevices).toHaveLength(1);
    expect(s.cloneCalls).toBe(1);
    expect(d.cloneCalls).toBe(1);
    expect(c.sensors[0]).not.toBe(s);
    expect(c.commDevices[0]).not.toBe(d);
    expect((c.sensors[0] as unknown as { parent: unknown }).parent).toBe(c);
    expect((c.commDevices[0] as unknown as { parent: unknown }).parent).toBe(c);
    expect(c.sensors[0].id).toBe(1);
    expect(c.commDevices[0].id).toBe(2);
    expect(c.active).toBe(false);
    expect(c.type).toBe(gs.type);
  });

  it('clone copies metadata into a distinct object', () => {
    const gs = new GroundStation({ ...base, metadata: { k: 1, nested: 'x' } });
    const c = gs.clone();

    expect(c.metadata).toEqual({ k: 1, nested: 'x' });
    expect(c.metadata).not.toBe(gs.metadata);
  });

  it('moveTo copies metadata into a distinct object and keeps identity fields', () => {
    const gs = new GroundStation({ ...base, active: false, metadata: { k: 1 } });
    const m = gs.moveTo(1 as Degrees, 2 as Degrees);

    expect(m.metadata).toEqual({ k: 1 });
    expect(m.metadata).not.toBe(gs.metadata);
    expect(m.id).toBe(77);
    expect(m.name).toBe('Alpha');
    expect(m.active).toBe(false);
    expect(m.alt).toBe(0.123);
  });

  it('clone and moveTo leave metadata undefined when the source has none', () => {
    const gs = new GroundStation(base);

    expect(gs.clone().metadata).toBeUndefined();
    expect(gs.moveTo(1 as Degrees, 2 as Degrees).metadata).toBeUndefined();
  });

  it('serialize lists position and component ids', () => {
    const gs = new GroundStation(base);

    gs.addSensor(stubComponent(5) as never);
    gs.addSensor(stubComponent(6) as never);
    gs.addCommDevice(stubComponent(9) as never);
    const o = gs.serialize() as unknown as Record<string, unknown>;

    expect(o.type).toBe('GroundStation');
    expect(o.lat).toBe(12.5);
    expect(o.lon).toBe(-45.25);
    expect(o.alt).toBe(0.123);
    expect(o.sensorIds).toEqual([5, 6]);
    expect(o.commDeviceIds).toEqual([9]);
  });

  it('toString has the exact multi-line layout', () => {
    const gs = new GroundStation(base);

    gs.addSensor(stubComponent(5) as never);
    expect(gs.toString()).toBe(
      ['[GroundStation]', '  ID: 77', '  Name: Alpha', '  Location: 12.5000°, -45.2500°, 0.123 km', '  Sensors: 1', '  Comm Devices: 0'].join('\n'),
    );
  });
});
