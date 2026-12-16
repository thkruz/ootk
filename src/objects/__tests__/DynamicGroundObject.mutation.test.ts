import { Degrees, Kilometers } from '../../types/types';
import { DynamicGroundObject, WaypointData } from '../DynamicGroundObject';

const wp = (ms: number, lat: number, lon = 0, alt = 0): WaypointData => ({
  time: new Date(Date.UTC(2025, 11, 24) + ms),
  lat: lat as Degrees,
  lon: lon as Degrees,
  alt: alt as Kilometers,
});
const at = (ms: number) => new Date(Date.UTC(2025, 11, 24) + ms);

describe('DynamicGroundObject mutation coverage', () => {
  describe('spline interpolation against a hand-derived natural cubic spline', () => {
    // Knots (0 s, 0), (1 s, 10), (2 s, 0): natural spline c = [0, -15, 0], so on segment 0
    // S(u) = 15u - 5u^3 and on segment 1 S(u) = 10 - 15u^2 + 5u^3 (u in seconds from the segment start).
    const three = () => [wp(0, 0), wp(1000, 10), wp(2000, 0)];

    it('is cubic (not linear) between waypoints', () => {
      const obj = new DynamicGroundObject({ id: 1, name: 's', waypoints: three(), interpolationMethod: 'spline' });

      expect(obj.getLLA(at(500))!.lat).toBeCloseTo(6.875, 9);
      expect(obj.getLLA(at(1500))!.lat).toBeCloseTo(6.875, 9);
      expect(obj.getLLA(at(250))!.lat).toBeCloseTo(15 * 0.25 - 5 * 0.25 ** 3, 9);
      expect(obj.getLLA(at(1000))!.lat).toBe(10);
    });

    it('interpolates altitude with the same spline', () => {
      const obj = new DynamicGroundObject({
        id: 1,
        name: 's',
        waypoints: [wp(0, 0, 0, 0), wp(1000, 0, 0, 10), wp(2000, 0, 0, 0)],
        interpolationMethod: 'spline',
      });

      expect(obj.getLLA(at(500))!.alt).toBeCloseTo(6.875, 9);
    });

    it('switches to the spline when the method is set after construction', () => {
      const obj = new DynamicGroundObject({ id: 1, name: 's', waypoints: three(), interpolationMethod: 'linear' });

      expect(obj.getLLA(at(500))!.lat).toBeCloseTo(5, 9);
      obj.interpolationMethod = 'spline';
      expect(obj.interpolationMethod).toBe('spline');
      expect(obj.getLLA(at(500))!.lat).toBeCloseTo(6.875, 9);
    });

    it('recomputes the spline when a waypoint is added', () => {
      const obj = new DynamicGroundObject({ id: 1, name: 's', waypoints: [wp(0, 0), wp(1000, 10)], interpolationMethod: 'spline' });

      expect(obj.getLLA(at(500))!.lat).toBeCloseTo(5, 9);
      obj.addWaypoint(wp(2000, 0));
      expect(obj.getLLA(at(500))!.lat).toBeCloseTo(6.875, 9);
      expect(obj.getLLA(at(1500))!.lat).toBeCloseTo(6.875, 9);
    });

    it('does not use the spline after a waypoint is added to a linear path', () => {
      const obj = new DynamicGroundObject({ id: 1, name: 's', waypoints: [wp(0, 0), wp(1000, 10)], interpolationMethod: 'linear' });

      obj.addWaypoint(wp(2000, 0));
      expect(obj.getLLA(at(500))!.lat).toBeCloseTo(5, 9);
    });

    it('recomputes the spline when a waypoint is removed', () => {
      const obj = new DynamicGroundObject({
        id: 1,
        name: 's',
        waypoints: [wp(0, 0), wp(1000, 10), wp(2000, 0), wp(3000, -30)],
        interpolationMethod: 'spline',
      });

      expect(obj.removeWaypoint(at(3000))).toBe(true);
      expect(obj.getLLA(at(500))!.lat).toBeCloseTo(6.875, 9);
      expect(obj.getLLA(at(1500))!.lat).toBeCloseTo(6.875, 9);
    });

    it('keeps the current spline when nothing was removed', () => {
      const obj = new DynamicGroundObject({ id: 1, name: 's', waypoints: three(), interpolationMethod: 'spline' });

      expect(obj.removeWaypoint(at(777))).toBe(false);
      expect(obj.getLLA(at(500))!.lat).toBeCloseTo(6.875, 9);
    });

    it('a linear path is unchanged by removing a waypoint', () => {
      const obj = new DynamicGroundObject({ id: 1, name: 's', waypoints: [wp(0, 0), wp(1000, 10), wp(2000, 0), wp(3000, 0)], interpolationMethod: 'linear' });

      obj.removeWaypoint(at(3000));
      expect(obj.getLLA(at(500))!.lat).toBeCloseTo(5, 9);
    });
  });

  describe('exact waypoint positions', () => {
    it.each(['linear', 'greatCircle', 'spline'] as const)('returns the stored values bit-for-bit at the first and middle waypoints (%s)', (method) => {
      const obj = new DynamicGroundObject({
        id: 2,
        name: 'x',
        waypoints: [wp(0, 37.123456789, -122.987654321, 3.3), wp(1000, 41.5, -100.25, 4.4), wp(2000, 50.77, -90.1, 5.5)],
        interpolationMethod: method,
      });

      expect(obj.getLLA(at(0))).toEqual({ lat: 37.123456789, lon: -122.987654321, alt: 3.3 });
      expect(obj.getLLA(at(1000))).toEqual({ lat: 41.5, lon: -100.25, alt: 4.4 });
      expect(obj.getLLA(at(2000))).toEqual({ lat: 50.77, lon: -90.1, alt: 5.5 });
    });

    it('llaAt matches getLLA inside the range and is null outside', () => {
      const obj = new DynamicGroundObject({ id: 2, name: 'x', waypoints: [wp(0, 10, 10, 1), wp(2000, 20, 30, 3)], interpolationMethod: 'linear' });

      expect(obj.llaAt(at(1000))).toEqual({ lat: 15, lon: 20, alt: 2 });
      expect(obj.llaAt(at(-1))).toBeNull();
      expect(obj.llaAt(at(2001))).toBeNull();
    });
  });

  describe('null outside the waypoint range', () => {
    const obj = new DynamicGroundObject({ id: 3, name: 'x', waypoints: [wp(0, 10, 10, 1), wp(2000, 20, 30, 3)] });

    it('getEcef, getEci, getGeodetic, getJ2000 and getLLA return null', () => {
      expect(obj.getLLA(at(5000))).toBeNull();
      expect(obj.getEcef(at(5000))).toBeNull();
      expect(obj.getEci(at(5000))).toBeNull();
      expect(obj.getGeodetic(at(5000))).toBeNull();
      expect(obj.getJ2000(at(5000))).toBeNull();
      expect(obj.getEcef(at(-5000))).toBeNull();
    });

    it('eci(date) throws with the offending ISO time outside the range and returns getEci inside', () => {
      expect(() => obj.eci(at(5000))).toThrow(`no position at ${at(5000).toISOString()}`);
      expect(obj.eci(at(1000))).toEqual(obj.getEci(at(1000)));
      expect(() => obj.eci()).toThrow('time-dependent');
    });
  });

  describe('current-time helpers', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('getCurrentLLA and getCurrentEci evaluate at the system clock', () => {
      const obj = new DynamicGroundObject({ id: 4, name: 'x', waypoints: [wp(0, 10, 10, 1), wp(2000, 20, 30, 3)], interpolationMethod: 'linear' });

      vi.useFakeTimers();
      vi.setSystemTime(at(1000));
      expect(obj.getCurrentLLA()).toEqual({ lat: 15, lon: 20, alt: 2 });
      expect(obj.getCurrentEci()).toEqual(obj.getEci(at(1000)));
      vi.setSystemTime(at(9000));
      expect(obj.getCurrentLLA()).toBeNull();
      expect(obj.getCurrentEci()).toBeNull();
    });
  });

  describe('position history recording', () => {
    it('records only successful lookups', () => {
      const obj = new DynamicGroundObject({
        id: 5,
        name: 'x',
        waypoints: [wp(0, 10, 10, 1), wp(2000, 20, 30, 3)],
        interpolationMethod: 'linear',
        historyConfig: { maxLength: 10 },
      } as never);

      expect(obj.getLLA(at(9000))).toBeNull();
      expect(obj.positionHistory!.length).toBe(0);
      obj.getLLA(at(1000));
      expect(obj.positionHistory!.length).toBe(1);
      expect(obj.positionHistory!.getAll()[0].data).toEqual({ lat: 15, lon: 20, alt: 2 });
    });
  });

  describe('constructor validation', () => {
    it('rejects every invalid waypoint, not only the first', () => {
      expect(() => new DynamicGroundObject({ id: 6, name: 'x', waypoints: [wp(0, 10), wp(1000, 95)] })).toThrow();
      expect(() => new DynamicGroundObject({ id: 6, name: 'x', waypoints: [wp(0, 10), wp(1000, 10, 200)] })).toThrow();
      expect(() => new DynamicGroundObject({ id: 6, name: 'x', waypoints: [wp(0, 10), wp(1000, Number.NaN)] })).toThrow();
    });

    it('rejects an empty or missing list with the documented message', () => {
      expect(() => new DynamicGroundObject({ id: 6, name: 'x', waypoints: [] })).toThrow('requires at least one waypoint');
      expect(() => new DynamicGroundObject({ id: 6, name: 'x' } as never)).toThrow('requires at least one waypoint');
    });

    it('a single-waypoint spline object works and reports that waypoint', () => {
      const obj = new DynamicGroundObject({ id: 6, name: 'x', waypoints: [wp(0, 10, 20, 1)], interpolationMethod: 'spline' });

      expect(obj.getLLA(at(0))).toEqual({ lat: 10, lon: 20, alt: 1 });
    });
  });
});
