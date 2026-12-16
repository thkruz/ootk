import '../../coordinate/Geodetic';
import { describe, expect, it, vi } from 'vitest';
import { Sgp4 } from '../../sgp4/sgp4';
import { Degrees, Kilometers, SpaceObjectType } from '../../types/types';
import { GroundObject, type GroundObjectParams } from '../GroundObject';

class TestGround extends GroundObject {
  llaOverride: { lat: Degrees; lon: Degrees; alt: Kilometers } | null | undefined;

  protected serializeSpecific(): Record<string, unknown> {
    return {};
  }

  override llaAt(date: Date) {
    return this.llaOverride === undefined ? super.llaAt(date) : this.llaOverride;
  }
}

const mk = (p: Partial<GroundObjectParams> = {}) =>
  new TestGround({ lat: 0 as Degrees, lon: 0 as Degrees, alt: 0 as Kilometers, ...p });
const comp = (id: number) => ({ id }) as never;

describe('GroundObject mutation kills', () => {
  it('defaults the name when none is given and uses the given name otherwise', () => {
    expect(mk().name).toBe('Unknown Ground Object');
    expect(mk({ name: 'Zed' }).name).toBe('Zed');
  });

  describe('validateLla', () => {
    it('accepts the closed boundaries', () => {
      expect(() => GroundObject.validateLla(90, 180, 0)).not.toThrow();
      expect(() => GroundObject.validateLla(-90, -180, -0.4)).not.toThrow();
    });
    it('rejects out-of-range and non-finite latitude with the latitude message', () => {
      for (const v of [90.0001, -90.0001, NaN, Infinity, -Infinity]) {
        expect(() => GroundObject.validateLla(v, 0, 0)).toThrow('Invalid latitude - must be between -90 and 90');
      }
    });
    it('rejects out-of-range and non-finite longitude with the longitude message', () => {
      for (const v of [180.0001, -180.0001, NaN, Infinity, -Infinity]) {
        expect(() => GroundObject.validateLla(0, v, 0)).toThrow('Invalid longitude - must be between -180 and 180');
      }
    });
    it('rejects non-finite altitude with the altitude message, as a RangeError', () => {
      for (const v of [NaN, Infinity, -Infinity]) {
        expect(() => GroundObject.validateLla(0, 0, v)).toThrow(RangeError);
        expect(() => GroundObject.validateLla(0, 0, v)).toThrow('Invalid altitude - must be a finite number of kilometers');
      }
    });
    it('constructor validates', () => {
      expect(() => mk({ lat: 91 as Degrees })).toThrow(RangeError);
    });
  });

  it('lla / llaRad / latRad / lonRad convert degrees to radians', () => {
    const g = mk({ lat: 30 as Degrees, lon: -60 as Degrees, alt: 1.5 as Kilometers });

    expect(g.lla()).toEqual({ lat: 30, lon: -60, alt: 1.5 });
    expect(g.llaRad().lat).toBeCloseTo(Math.PI / 6, 12);
    expect(g.llaRad().lon).toBeCloseTo(-Math.PI / 3, 12);
    expect(g.llaRad().alt).toBe(1.5);
    expect(g.latRad).toBeCloseTo(Math.PI / 6, 12);
    expect(g.lonRad).toBeCloseTo(-Math.PI / 3, 12);
  });

  it('ecef gives WGS-84 equatorial and polar radii', () => {
    const eq = mk().ecef();

    expect(eq.x).toBeCloseTo(6378.137, 3);
    expect(eq.y).toBeCloseTo(0, 6);
    expect(eq.z).toBeCloseTo(0, 6);
    const pole = mk({ lat: 90 as Degrees }).ecef();

    expect(pole.x).toBeCloseTo(0, 3);
    expect(pole.z).toBeCloseTo(6356.752, 3);
    const hi = mk({ lon: 90 as Degrees, alt: 10 as Kilometers }).ecef();

    expect(hi.y).toBeCloseTo(6388.137, 3);
  });

  it('eci rotates ecef about z by GMST (hand derivation)', () => {
    const date = new Date('2024-03-01T06:00:00Z');
    const g = mk({ lat: 20 as Degrees, lon: 100 as Degrees, alt: 0.2 as Kilometers });
    const e = g.ecef();
    const gmst = Sgp4.gstime(date.getTime() / 86400000 + 2440587.5);
    const eci = g.eci(date);

    expect(eci.x).toBeCloseTo(e.x * Math.cos(gmst) - e.y * Math.sin(gmst), 4);
    expect(eci.y).toBeCloseTo(e.x * Math.sin(gmst) + e.y * Math.cos(gmst), 4);
    expect(eci.z).toBeCloseTo(e.z, 6);
    const at = g.eciAt(date)!;

    expect(at.x).toBeCloseTo(eci.x, 6);
    expect(at.y).toBeCloseTo(eci.y, 6);
    expect(at.z).toBeCloseTo(eci.z, 6);
  });

  it('eciAt returns null when llaAt has no position and uses the supplied lla otherwise', () => {
    const date = new Date('2024-03-01T06:00:00Z');
    const g = mk({ lat: 20 as Degrees, lon: 100 as Degrees });

    g.llaOverride = null;
    expect(g.eciAt(date)).toBeNull();
    g.llaOverride = { lat: 0 as Degrees, lon: 0 as Degrees, alt: 0 as Kilometers };
    const gmst = Sgp4.gstime(date.getTime() / 86400000 + 2440587.5);
    const r = g.eciAt(date)!;

    expect(r.x).toBeCloseTo(6378.137 * Math.cos(gmst), 3);
    expect(r.y).toBeCloseTo(6378.137 * Math.sin(gmst), 3);
  });

  it('rae delegates to satellite.rae(this, date)', () => {
    const g = mk();
    const d = new Date('2024-01-01T00:00:00Z');
    const sat = { rae: vi.fn().mockReturnValue({ az: 1, el: 2, rng: 3 }) };

    expect(g.rae(sat as never, d)).toEqual({ az: 1, el: 2, rng: 3 });
    expect(sat.rae).toHaveBeenCalledWith(g, d);
  });

  describe('component management', () => {
    it('ignores duplicate ids and removes by id only', () => {
      const g = mk();

      g.addSensor(comp(1));
      g.addSensor(comp(1));
      g.addSensor(comp(2));
      expect(g.sensors.map((s) => s.id)).toEqual([1, 2]);
      g.removeSensor(1);
      expect(g.sensors.map((s) => s.id)).toEqual([2]);
      g.removeSensor(99);
      expect(g.sensors.map((s) => s.id)).toEqual([2]);

      g.addCommDevice(comp(5));
      g.addCommDevice(comp(5));
      g.addCommDevice(comp(6));
      expect(g.commDevices.map((s) => s.id)).toEqual([5, 6]);
      g.removeCommDevice(5);
      expect(g.commDevices.map((s) => s.id)).toEqual([6]);
      g.removeCommDevice(99);
      expect(g.commDevices.map((s) => s.id)).toEqual([6]);
    });
  });

  it('isGroundObject is true for exactly the ground-type list', () => {
    const yes = [
      SpaceObjectType.GROUND_SENSOR_STATION, SpaceObjectType.INTERGOVERNMENTAL_ORGANIZATION,
      SpaceObjectType.SUBORBITAL_PAYLOAD_OPERATOR, SpaceObjectType.PAYLOAD_OWNER,
      SpaceObjectType.METEOROLOGICAL_ROCKET_LAUNCH_AGENCY_OR_MANUFACTURER, SpaceObjectType.PAYLOAD_MANUFACTURER,
      SpaceObjectType.LAUNCH_VEHICLE_MANUFACTURER, SpaceObjectType.ENGINE_MANUFACTURER,
      SpaceObjectType.LAUNCH_AGENCY, SpaceObjectType.LAUNCH_SITE, SpaceObjectType.LAUNCH_POSITION,
      SpaceObjectType.CONTROL_FACILITY, SpaceObjectType.OBSERVER,
    ];

    for (const t of yes) {
      expect(mk({ type: t }).isGroundObject(), `type ${t}`).toBe(true);
    }
    const no = [
      SpaceObjectType.UNKNOWN, SpaceObjectType.PAYLOAD, SpaceObjectType.DEBRIS, SpaceObjectType.STAR,
      SpaceObjectType.OPTICAL, SpaceObjectType.COUNTRY, SpaceObjectType.LAUNCH_FACILITY, SpaceObjectType.DYNAMIC_GROUND_OBJECT,
    ];

    for (const t of no) {
      expect(mk({ type: t }).isGroundObject(), `type ${t}`).toBe(false);
    }
  });
});
