import {
  Degrees,
  GroundStation,
  Kilometers,
  OpticalSensor,
  rae2ecef,
  rae2enu,
  Radians,
  Satellite,
  SensorType,
  ValidationError,
  Vector3D,
  VisualizationHelpers,
} from '../../main';

const DEG = Math.PI / 180;

describe('VisualizationHelpers mutation coverage', () => {
  describe('generateOrbitTrack with a stub satellite', () => {
    const start = new Date('2022-07-22T00:00:00Z');
    const mk = (eci: (d: Date) => unknown) => ({ period: 100, eci }) as unknown as Satellite;
    const pv = { position: new Vector3D(7000 as Kilometers, 0 as Kilometers, 0 as Kilometers), velocity: new Vector3D(0, 7.5, 0) };

    it('steps by period/samples in milliseconds and stops before the end of the span', () => {
      const pts = VisualizationHelpers.generateOrbitTrack(mk(() => pv), start, 1, 10);

      // period 100 min = 6,000,000 ms; 10 samples per period -> 600,000 ms step, 10 points
      expect(pts).toHaveLength(10);
      pts.forEach((p, i) => expect(p.time.getTime()).toBe(start.getTime() + i * 600000));
    });

    it('scales the count by the number of periods', () => {
      const pts = VisualizationHelpers.generateOrbitTrack(mk(() => pv), start, 2.5, 4);

      expect(pts).toHaveLength(10);
      expect(pts[9].time.getTime()).toBe(start.getTime() + 9 * 1500000);
    });

    it('reports geodetic altitude from a position on the equatorial plane', () => {
      const pts = VisualizationHelpers.generateOrbitTrack(mk(() => pv), start, 1, 2);

      // |r| = 7000 km on the equator: height above the WGS-84 equatorial radius 6378.137 km
      expect(pts[0].altitude).toBeCloseTo(7000 - 6378.137, 3);
    });

    it('skips epochs where the satellite cannot be propagated', () => {
      const pts = VisualizationHelpers.generateOrbitTrack(mk((d: Date) => (d.getTime() === start.getTime() + 600000 ? null : pv)), start, 1, 10);

      expect(pts).toHaveLength(9);
      expect(pts.some((p) => p.time.getTime() === start.getTime() + 600000)).toBe(false);
    });

    it('returns nothing for non-positive periods or samples', () => {
      expect(VisualizationHelpers.generateOrbitTrack(mk(() => pv), start, 0, 10)).toEqual([]);
      expect(VisualizationHelpers.generateOrbitTrack(mk(() => pv), start, -1, 10)).toEqual([]);
      expect(VisualizationHelpers.generateOrbitTrack(mk(() => pv), start, 1, 0)).toEqual([]);
      expect(VisualizationHelpers.generateOrbitTrack(mk(() => pv), start, 1, -5)).toEqual([]);
    });
  });

  describe('generateGroundTrack with a stub satellite', () => {
    const start = new Date('2022-07-22T00:00:00Z');
    const lla = { lat: 10 as Degrees, lon: 20 as Degrees, alt: 400 as Kilometers };
    const mk = (f: (d: Date) => unknown) => ({ lla: f }) as unknown as Satellite;

    it('includes both end points and steps forward', () => {
      const pts = VisualizationHelpers.generateGroundTrack(mk(() => lla), start, new Date(start.getTime() + 300000), 60000);

      expect(pts).toHaveLength(6);
      expect(pts[0].time.getTime()).toBe(start.getTime());
      expect(pts[5].time.getTime()).toBe(start.getTime() + 300000);
      expect(pts[0]).toMatchObject({ lat: 10, lon: 20, alt: 400 });
    });

    it('defaults to a one-minute step', () => {
      expect(VisualizationHelpers.generateGroundTrack(mk(() => lla), start, new Date(start.getTime() + 120000))).toHaveLength(3);
    });

    it('returns nothing for equal, reversed or non-positive-step ranges', () => {
      const f = mk(() => lla);

      expect(VisualizationHelpers.generateGroundTrack(f, start, start, 1000)).toEqual([]);
      expect(VisualizationHelpers.generateGroundTrack(f, new Date(start.getTime() + 1), start, 1000)).toEqual([]);
      expect(VisualizationHelpers.generateGroundTrack(f, start, new Date(start.getTime() + 1000), 0)).toEqual([]);
      expect(VisualizationHelpers.generateGroundTrack(f, start, new Date(start.getTime() + 1000), -10)).toEqual([]);
    });

    it('skips epochs with no position', () => {
      const pts = VisualizationHelpers.generateGroundTrack(mk((d: Date) => (d.getTime() === start.getTime() + 60000 ? null : lla)), start, new Date(start.getTime() + 180000), 60000);

      expect(pts.map((p) => p.time.getTime() - start.getTime())).toEqual([0, 120000, 180000]);
    });
  });

  describe('generateFOVBoundary geometry', () => {
    const lla = { lat: 30 as Degrees, lon: 10 as Degrees, alt: 0.2 as Kilometers };
    const mkSensor = (fov: Record<string, number>) => {
      const gs = new GroundStation({ id: 9301, name: 'GS', lat: lla.lat, lon: lla.lon, alt: lla.alt });
      const sensor = new OpticalSensor({
        id: 9302,
        name: 'S',
        sensorType: SensorType.OPTICAL,
        fieldOfView: { minRange: 1 as Kilometers, maxRange: 5000 as Kilometers, ...fov } as never,
      });

      sensor.setParent(gs);

      return { sensor, gs };
    };
    const dirOf = (az: number, el: number) => {
      const e = rae2enu({ rng: 1 as Kilometers, az: (az * DEG) as Radians, el: (el * DEG) as Radians });

      return new Vector3D(e.x, e.y, e.z);
    };

    it('places a circular boundary at the half angle from the boresight, evenly spaced in phase', () => {
      const { sensor } = mkSensor({ boresightAz: 90, boresightEl: 60, halfAngle: 20 });
      const pts = VisualizationHelpers.generateFOVBoundary(sensor, 8);
      const bore = dirOf(90, 60);
      const dirs = pts.map((p) => dirOf(p.az, p.el));

      expect(pts).toHaveLength(8);
      dirs.forEach((d) => {
        expect(Math.acos(d.dot(bore)) / DEG).toBeCloseTo(20, 6);
      });
      // Tangential offsets: point i and i+4 are opposite, i and i+2 are perpendicular
      const off = dirs.map((d) => new Vector3D(d.x - bore.x * Math.cos(20 * DEG), d.y - bore.y * Math.cos(20 * DEG), d.z - bore.z * Math.cos(20 * DEG)));

      for (let i = 0; i < 4; i++) {
        expect(off[i].dot(off[i + 4])).toBeCloseTo(-(Math.sin(20 * DEG) ** 2), 8);
        expect(off[i].dot(off[(i + 2) % 8])).toBeCloseTo(0, 8);
        expect(off[i].dot(off[(i + 1) % 8])).toBeCloseTo(Math.sin(20 * DEG) ** 2 * Math.cos(Math.PI / 4), 8);
      }
    });

    it('keeps every boundary point at the half angle for oblique boresights and rolls', () => {
      for (const [az, el, roll] of [[200, 50, 0], [37, 65, 0], [310, 40, 25], [123, 55, -40]]) {
        const { sensor } = mkSensor({ boresightAz: az, boresightEl: el, halfAngle: 15, rollAngle: roll });
        const pts = VisualizationHelpers.generateFOVBoundary(sensor, 12);
        const bore = dirOf(az, el);

        expect(pts).toHaveLength(12);
        pts.forEach((p) => {
          expect(Math.acos(dirOf(p.az, p.el).dot(bore)) / DEG).toBeCloseTo(15, 5);
        });
        // The 12 points are distinct and span a full circle: their mean direction is the boresight
        // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
        const mean = pts.reduce((acc, p) => acc.add(dirOf(p.az, p.el)), new Vector3D(0, 0, 0)).scale(1 / 12);

        expect(mean.dot(bore)).toBeCloseTo(Math.cos(15 * DEG), 5);
        expect(mean.magnitude()).toBeCloseTo(Math.cos(15 * DEG), 5);
      }
    });

    it('carries the range and an ECEF position consistent with its own az/el/range', () => {
      const { sensor } = mkSensor({ boresightAz: 200, boresightEl: 50, halfAngle: 15 });
      const pts = VisualizationHelpers.generateFOVBoundary(sensor, 6, 1234 as Kilometers);

      pts.forEach((p) => {
        expect(p.range).toBe(1234);
        const e = rae2ecef({ rng: p.range, az: p.az, el: p.el }, lla);

        expect(p.ecef.x).toBeCloseTo(e.x, 6);
        expect(p.ecef.y).toBeCloseTo(e.y, 6);
        expect(p.ecef.z).toBeCloseTo(e.z, 6);
        expect(p.az).toBeGreaterThanOrEqual(0);
        expect(p.az).toBeLessThan(360);
      });
    });

    it('swings the boundary azimuths around the boresight azimuth', () => {
      const { sensor } = mkSensor({ boresightAz: 90, boresightEl: 60, halfAngle: 20 });
      const pts = VisualizationHelpers.generateFOVBoundary(sensor, 36);
      const azs = pts.map((p) => p.az);

      // Cone of half angle 20 at el 60: az excursion asin(sin 20 / cos 60) ~ 43.2 deg each side
      expect(Math.min(...azs)).toBeCloseTo(90 - Math.asin(Math.sin(20 * DEG) / Math.cos(60 * DEG)) / DEG, 0);
      expect(Math.max(...azs)).toBeCloseTo(90 + Math.asin(Math.sin(20 * DEG) / Math.cos(60 * DEG)) / DEG, 0);
      // el spans boresight el +- 20
      expect(Math.min(...pts.map((p) => p.el))).toBeCloseTo(40, 4);
      expect(Math.max(...pts.map((p) => p.el))).toBeCloseTo(80, 4);
    });

    it('returns nothing for zero or negative sample counts', () => {
      const { sensor } = mkSensor({ boresightAz: 0, boresightEl: 45, halfAngle: 20 });

      expect(VisualizationHelpers.generateFOVBoundary(sensor, 0)).toEqual([]);
      expect(VisualizationHelpers.generateFOVBoundary(sensor, -3)).toEqual([]);
    });

    it('names the missing parent field and throws when the parent has no position', () => {
      const orphan = new OpticalSensor({
        id: 9303,
        name: 'O',
        sensorType: SensorType.OPTICAL,
        fieldOfView: { boresightAz: 0 as Degrees, boresightEl: 45 as Degrees, halfAngle: 30 as Degrees, minRange: 1 as Kilometers, maxRange: 5000 as Kilometers },
      });

      try {
        VisualizationHelpers.generateFOVBoundary(orphan);
        throw new Error('should have thrown');
      } catch (e) {
        expect(e).toBeInstanceOf(ValidationError);
        expect((e as ValidationError).field).toBe('sensor.parent');
      }

      const { sensor, gs } = mkSensor({ boresightAz: 0, boresightEl: 45, halfAngle: 20 });

      gs.lla = () => null as never;
      expect(() => VisualizationHelpers.generateFOVBoundary(sensor)).toThrow('Sensor parent must have a valid geodetic position (LLA)');
    });
  });
});
