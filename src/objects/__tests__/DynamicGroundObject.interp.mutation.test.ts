import { Degrees, Kilometers } from '../../types/types';
import { OpticalSensor, SensorType } from '../../main';
import { DynamicGroundObject, WaypointData } from '../DynamicGroundObject';

const BASE = Date.UTC(2025, 11, 24);
const wp = (ms: number, lat: number, lon = 0, alt = 0): WaypointData => ({
  time: new Date(BASE + ms),
  lat: lat as Degrees,
  lon: lon as Degrees,
  alt: alt as Kilometers,
});
const at = (ms: number) => new Date(BASE + ms);
const D = Math.PI / 180;

/** Great-circle angular distance by the spherical law of cosines (independent of the haversine in the source). */
const gcDist = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  Math.acos(Math.max(-1, Math.min(1, Math.sin(a.lat * D) * Math.sin(b.lat * D) + Math.cos(a.lat * D) * Math.cos(b.lat * D) * Math.cos((b.lon - a.lon) * D))));
const unit = (p: { lat: number; lon: number }) => [Math.cos(p.lat * D) * Math.cos(p.lon * D), Math.cos(p.lat * D) * Math.sin(p.lon * D), Math.sin(p.lat * D)];

describe('DynamicGroundObject interpolation oracles', () => {
  describe('bracketing search against a linear scan', () => {
    it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 16, 17])('finds the right segment for %i waypoints', (n) => {
      const times: number[] = [];
      let t = 1000;

      for (let i = 0; i < n; i++) {
        times.push(t);
        t += 1000 + (i % 3) * 700;
      }
      const wps = times.map((ms, i) => wp(ms, i * 2, 0, i * 10));
      const obj = new DynamicGroundObject({ id: 1, name: 'b', waypoints: wps, interpolationMethod: 'linear' });
      const expected = (ms: number) => {
        if (ms < times[0] || ms > times[n - 1]) {
          return null;
        }
        for (let i = 0; i < n; i++) {
          if (times[i] === ms) {
            return { lat: i * 2, alt: i * 10 };
          }
        }
        for (let i = 0; i < n - 1; i++) {
          if (ms > times[i] && ms < times[i + 1]) {
            const f = (ms - times[i]) / (times[i + 1] - times[i]);

            return { lat: i * 2 + 2 * f, alt: i * 10 + 10 * f };
          }
        }

        return null;
      };
      const probes = new Set<number>([times[0] - 1, times[n - 1] + 1, times[0] - 1000, times[n - 1] + 1000]);

      times.forEach((x) => {
        probes.add(x);
        probes.add(x + 1);
        probes.add(x - 1);
        probes.add(x + 333);
      });
      for (const ms of probes) {
        const got = obj.getLLA(at(ms));
        const exp = expected(ms);

        if (exp === null) {
          expect(got).toBeNull();
        } else {
          expect(got!.lat).toBeCloseTo(exp.lat, 9);
          expect(got!.alt).toBeCloseTo(exp.alt, 9);
        }
      }
    });
  });

  describe('great-circle interpolation', () => {
    it.each([
      [10, 20, -50, -100, 0.25],
      [-30, 150, 40, -170, 0.5],
      [-60, -45, -10, 60, 0.8],
      [5, 5, 80, 5, 0.4],
    ])('stays on the great circle between (%d,%d) and (%d,%d) at fraction %d', (lat1, lon1, lat2, lon2, f) => {
      const obj = new DynamicGroundObject({
        id: 2,
        name: 'g',
        waypoints: [wp(0, lat1, lon1, 1), wp(10000, lat2, lon2, 5)],
        interpolationMethod: 'greatCircle',
      });
      const p = obj.getLLA(at(10000 * f))!;
      const total = gcDist({ lat: lat1, lon: lon1 }, { lat: lat2, lon: lon2 });

      expect(gcDist({ lat: lat1, lon: lon1 }, p)).toBeCloseTo(total * f, 9);
      expect(gcDist(p, { lat: lat2, lon: lon2 })).toBeCloseTo(total * (1 - f), 9);
      // coplanar with the end points: triple product is zero
      const a = unit({ lat: lat1, lon: lon1 });
      const b = unit({ lat: lat2, lon: lon2 });
      const c = unit(p);
      const cross = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

      expect(cross[0] * c[0] + cross[1] * c[1] + cross[2] * c[2]).toBeCloseTo(0, 9);
      expect(p.alt).toBeCloseTo(1 + 4 * f, 9);
      expect(p.lat).toBeGreaterThanOrEqual(-90);
      expect(p.lon).toBeGreaterThanOrEqual(-180);
      expect(p.lon).toBeLessThanOrEqual(180);
    });

    it('moves along the equator at a constant rate (known midpoint)', () => {
      const obj = new DynamicGroundObject({ id: 2, name: 'g', waypoints: [wp(0, 0, 0, 0), wp(4000, 0, 90, 8)], interpolationMethod: 'greatCircle' });

      expect(obj.getLLA(at(2000))!.lat).toBeCloseTo(0, 9);
      expect(obj.getLLA(at(2000))!.lon).toBeCloseTo(45, 9);
      expect(obj.getLLA(at(1000))!.lon).toBeCloseTo(22.5, 9);
      expect(obj.getLLA(at(2000))!.alt).toBeCloseTo(4, 9);
    });

    it('interpolates altitude only when the end points coincide', () => {
      const obj = new DynamicGroundObject({ id: 2, name: 'g', waypoints: [wp(0, 12.5, 33.25, 2), wp(4000, 12.5, 33.25, 10)], interpolationMethod: 'greatCircle' });

      expect(obj.getLLA(at(1000))).toEqual({ lat: 12.5, lon: 33.25, alt: 4 });
    });

    it('treats a near-coincident pair (1e-11 rad apart) as stationary in latitude/longitude', () => {
      const tiny = (1e-11 / D);
      const obj = new DynamicGroundObject({ id: 2, name: 'g', waypoints: [wp(0, 10, 20, 0), wp(4000, 10 + tiny, 20, 8)], interpolationMethod: 'greatCircle' });
      const p = obj.getLLA(at(2000))!;

      expect(p.lat).toBe(10);
      expect(p.lon).toBe(20);
      expect(p.alt).toBeCloseTo(4, 12);
    });

    it('falls back to a straight lon/lat/alt blend for antipodal end points', () => {
      const obj = new DynamicGroundObject({ id: 2, name: 'g', waypoints: [wp(0, 0, 0, 0), wp(4000, 0, 180, 8)], interpolationMethod: 'greatCircle' });
      const p = obj.getLLA(at(2000))!;

      expect(Number.isFinite(p.lat)).toBe(true);
      expect(p.lat).toBeCloseTo(0, 9);
      expect(p.lon).toBeCloseTo(90, 9);
      expect(p.alt).toBeCloseTo(4, 9);
    });
  });

  describe('linear interpolation and the antimeridian', () => {
    const lin = (lon1: number, lon2: number, f: number) => {
      const obj = new DynamicGroundObject({ id: 3, name: 'l', waypoints: [wp(0, 0, lon1, 0), wp(4000, 8, lon2, 4)], interpolationMethod: 'linear' });

      return obj.getLLA(at(4000 * f))!;
    };

    it('blends lat and alt linearly', () => {
      const p = lin(10, 30, 0.25);

      expect(p.lat).toBeCloseTo(2, 12);
      expect(p.alt).toBeCloseTo(1, 12);
      expect(p.lon).toBeCloseTo(15, 12);
    });

    it('takes the short way across +180', () => {
      expect(lin(170, -170, 0.75).lon).toBeCloseTo(-175, 9);
      expect(lin(170, -170, 0.25).lon).toBeCloseTo(175, 9);
      expect(lin(170, -170, 0.5).lon).toBeCloseTo(180, 9);
    });

    it('takes the short way across -180', () => {
      expect(lin(-170, 170, 0.75).lon).toBeCloseTo(175, 9);
      expect(lin(-170, 170, 0.25).lon).toBeCloseTo(-175, 9);
    });

    it('goes the direct way when the longitude difference is exactly 180', () => {
      expect(lin(0, 180, 0.5).lon).toBeCloseTo(90, 9);
      expect(lin(0, -180, 0.5).lon).toBeCloseTo(-90, 9);
      expect(lin(-90, 90, 0.5).lon).toBeCloseTo(0, 9);
      expect(lin(90, -90, 0.5).lon).toBeCloseTo(0, 9);
    });
  });

  describe('natural cubic spline against an independent solver', () => {
    /** Natural spline by solving the full second-derivative system with Gaussian elimination. */
    const naturalSpline = (xs: number[], ys: number[]) => {
      const n = xs.length;
      const h = xs.slice(1).map((x, i) => x - xs[i]);
      const A = Array.from({ length: n }, () => new Array(n).fill(0));
      const r = new Array(n).fill(0);

      A[0][0] = 1;
      A[n - 1][n - 1] = 1;
      for (let i = 1; i < n - 1; i++) {
        A[i][i - 1] = h[i - 1];
        A[i][i] = 2 * (h[i - 1] + h[i]);
        A[i][i + 1] = h[i];
        r[i] = 6 * ((ys[i + 1] - ys[i]) / h[i] - (ys[i] - ys[i - 1]) / h[i - 1]);
      }
      for (let c = 0; c < n; c++) {
        let piv = c;

        for (let k = c + 1; k < n; k++) {
          if (Math.abs(A[k][c]) > Math.abs(A[piv][c])) {
            piv = k;
          }
        }
        [A[c], A[piv]] = [A[piv], A[c]];
        [r[c], r[piv]] = [r[piv], r[c]];
        for (let k = c + 1; k < n; k++) {
          const f = A[k][c] / A[c][c];

          for (let j = c; j < n; j++) {
            A[k][j] -= f * A[c][j];
          }
          r[k] -= f * r[c];
        }
      }
      const M = new Array(n).fill(0);

      for (let i = n - 1; i >= 0; i--) {
        let s = r[i];

        for (let j = i + 1; j < n; j++) {
          s -= A[i][j] * M[j];
        }
        M[i] = s / A[i][i];
      }

      return (x: number) => {
        let i = 0;

        while (i < n - 2 && x > xs[i + 1]) {
          i++;
        }
        const hi = h[i];
        const a = xs[i + 1] - x;
        const b = x - xs[i];

        return (M[i] * a ** 3) / (6 * hi) + (M[i + 1] * b ** 3) / (6 * hi) + (ys[i] / hi - (M[i] * hi) / 6) * a + (ys[i + 1] / hi - (M[i + 1] * hi) / 6) * b;
      };
    };

    const secs = [0, 1.5, 4, 5, 9.25];
    const lats = [0, 12, -3, 20, 7];
    const lons = [10, 25, 31, 18, 40];
    const alts = [0, 3, 1, 8, 2];

    it('matches the reference on unevenly spaced knots for lat, lon and alt', () => {
      const obj = new DynamicGroundObject({
        id: 4,
        name: 's',
        waypoints: secs.map((s, i) => wp(s * 1000, lats[i], lons[i], alts[i])),
        interpolationMethod: 'spline',
      });
      const fLat = naturalSpline(secs, lats);
      const fLon = naturalSpline(secs, lons);
      const fAlt = naturalSpline(secs, alts);

      for (const s of [0.3, 0.75, 1.2, 1.8, 2.5, 3.9, 4.2, 4.8, 5.1, 6.5, 8, 9.1]) {
        const p = obj.getLLA(at(s * 1000))!;

        expect(p.lat).toBeCloseTo(fLat(s), 8);
        expect(p.lon).toBeCloseTo(fLon(s), 8);
        expect(p.alt).toBeCloseTo(fAlt(s), 8);
      }
    });

    it('has zero curvature at the ends (natural boundary): a straight line stays straight', () => {
      const obj = new DynamicGroundObject({
        id: 4,
        name: 's',
        waypoints: [wp(0, 0, 0, 0), wp(1000, 1, 2, 3), wp(3000, 3, 6, 9), wp(4000, 4, 8, 12)],
        interpolationMethod: 'spline',
      });
      const p = obj.getLLA(at(2500))!;

      expect(p.lat).toBeCloseTo(2.5, 9);
      expect(p.lon).toBeCloseTo(5, 9);
      expect(p.alt).toBeCloseTo(7.5, 9);
    });

    it('unwraps longitudes eastward across +180 and renormalises', () => {
      const obj = new DynamicGroundObject({
        id: 4,
        name: 's',
        waypoints: [wp(0, 0, 170), wp(1000, 0, -170), wp(2000, 0, -150)],
        interpolationMethod: 'spline',
      });

      expect(obj.getLLA(at(500))!.lon).toBeCloseTo(180, 9);
      expect(obj.getLLA(at(1250))!.lon).toBeCloseTo(-165, 9);
      expect(obj.getLLA(at(1500))!.lon).toBeCloseTo(-160, 9);
    });

    it('unwraps longitudes westward across -180 and renormalises', () => {
      const obj = new DynamicGroundObject({
        id: 4,
        name: 's',
        waypoints: [wp(0, 0, -170), wp(1000, 0, 170), wp(2000, 0, 150)],
        interpolationMethod: 'spline',
      });

      expect(obj.getLLA(at(500))!.lon).toBeCloseTo(-180, 9);
      expect(obj.getLLA(at(1250))!.lon).toBeCloseTo(165, 9);
      expect(obj.getLLA(at(1500))!.lon).toBeCloseTo(160, 9);
    });

    it('does not unwrap a step of exactly 180 degrees', () => {
      const obj = new DynamicGroundObject({
        id: 4,
        name: 's',
        waypoints: [wp(0, 0, 0), wp(1000, 0, 180), wp(2000, 0, 0)],
        interpolationMethod: 'spline',
      });

      // Same shape as lat 0,10,0 scaled by 18: S(0.5) = 6.875 * 18 = 123.75
      expect(obj.getLLA(at(500))!.lon).toBeCloseTo(123.75, 9);
      expect(obj.getLLA(at(1500))!.lon).toBeCloseTo(123.75, 9);
    });

    it('does not unwrap a step of exactly -180 degrees', () => {
      const obj = new DynamicGroundObject({
        id: 4,
        name: 's',
        waypoints: [wp(0, 0, 0), wp(1000, 0, -180), wp(2000, 0, 0)],
        interpolationMethod: 'spline',
      });

      expect(obj.getLLA(at(500))!.lon).toBeCloseTo(-123.75, 9);
    });

    it('with duplicate waypoint times falls back to per-segment slopes', () => {
      const obj = new DynamicGroundObject({
        id: 4,
        name: 's',
        waypoints: [wp(0, 0), wp(1000, 10), wp(1000, 20), wp(2000, 30)],
        interpolationMethod: 'spline',
      });

      expect(obj.getLLA(at(500))!.lat).toBeCloseTo(5, 9);
      expect(obj.getLLA(at(1500))!.lat).toBeCloseTo(25, 9);
    });
  });

  describe('getTrail', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => wp(i * 1000, i, i * 2, i * 3));
    const mk = (n: number) => new DynamicGroundObject({ id: 5, name: 't', waypoints: many(n), interpolationMethod: 'linear' });

    it('returns every waypoint with copied times when the count fits', () => {
      const trail = mk(4).getTrail(10);

      expect(trail.map((p) => p.lla)).toEqual([0, 1, 2, 3].map((i) => ({ lat: i, lon: i * 2, alt: i * 3 })));
      expect(trail.map((p) => p.time.getTime())).toEqual([0, 1000, 2000, 3000].map((ms) => BASE + ms));
      expect(trail[0].time).not.toBe(mk(4).startTime);
    });

    it('returns all waypoints when the count equals maxPoints', () => {
      expect(mk(5).getTrail(5).map((p) => p.lla.lat)).toEqual([0, 1, 2, 3, 4]);
    });

    it('samples evenly including both end points', () => {
      expect(mk(10).getTrail(4).map((p) => p.lla.lat)).toEqual([0, 3, 6, 9]);
      expect(mk(7).getTrail(3).map((p) => p.lla.lat)).toEqual([0, 3, 6]);
      expect(mk(11).getTrail(5).map((p) => p.lla.lat)).toEqual([0, 3, 5, 8, 10]);
      expect(mk(10).getTrail(4).map((p) => p.time.getTime())).toEqual([0, 3000, 6000, 9000].map((ms) => BASE + ms));
      expect(mk(10).getTrail(4)[3].lla).toEqual({ lat: 9, lon: 18, alt: 27 });
    });

    it('uses the recorded history only once it has entries', () => {
      const obj = new DynamicGroundObject({ id: 5, name: 't', waypoints: many(6), interpolationMethod: 'linear', historyConfig: { maxLength: 50 } } as never);

      expect(obj.getTrail(100).map((p) => p.lla.lat)).toEqual([0, 1, 2, 3, 4, 5]);
      obj.getLLA(at(500));
      obj.getLLA(at(1500));
      obj.getLLA(at(2500));
      const trail = obj.getTrail(2);

      expect(trail).toHaveLength(2);
      expect(trail.map((p) => p.lla.lat)).toEqual([1.5, 2.5]);
      expect(trail.map((p) => p.time.getTime())).toEqual([BASE + 1500, BASE + 2500]);
    });
  });

  describe('clone, waypoints and serialization', () => {
    it('deep-copies waypoint metadata in clone, waypoints and serialize', () => {
      const w = wp(0, 1, 2, 3);

      w.metadata = { label: 'a' };
      const obj = new DynamicGroundObject({ id: 6, name: 'c', waypoints: [w, wp(1000, 4)] });
      const copy = obj.clone();

      expect(copy.waypoints[0].metadata).toEqual({ label: 'a' });
      expect(copy.waypoints[0].metadata).not.toBe(obj.waypoints[0].metadata);
      expect(copy.waypoints[1].metadata).toBeUndefined();
      expect(obj.waypoints[0].metadata).toEqual({ label: 'a' });
      expect(obj.waypoints[1].metadata).toBeUndefined();
      const s = obj.serialize() as unknown as { waypoints: Array<{ time: string; lat: number; lon: number; alt: number; metadata: unknown }> };

      expect(s.waypoints).toEqual([
        { time: new Date(BASE).toISOString(), lat: 1, lon: 2, alt: 3, metadata: { label: 'a' } },
        { time: new Date(BASE + 1000).toISOString(), lat: 4, lon: 0, alt: 0, metadata: undefined },
      ]);
    });

    it('serializes interpolation method and the ids of sensors', () => {
      const obj = new DynamicGroundObject({ id: 6, name: 'c', waypoints: [wp(0, 1)], interpolationMethod: 'spline' });
      const sensor = new OpticalSensor({
        id: 77,
        name: 'S',
        sensorType: SensorType.OPTICAL,
        fieldOfView: { boresightAz: 0 as Degrees, boresightEl: 45 as Degrees, halfAngle: 30 as Degrees, minRange: 1 as Kilometers, maxRange: 5000 as Kilometers },
      });

      sensor.setParent(obj);
      obj.addSensor(sensor);
      const s = obj.serialize() as unknown as Record<string, unknown>;

      expect(s.interpolationMethod).toBe('spline');
      expect(s.sensorIds).toEqual([77]);
      expect(s.commDeviceIds).toEqual([]);
    });

    it('clones sensors and re-parents them to the clone', () => {
      const obj = new DynamicGroundObject({ id: 6, name: 'c', waypoints: [wp(0, 1), wp(1000, 2)] });
      const sensor = new OpticalSensor({
        id: 78,
        name: 'S',
        sensorType: SensorType.OPTICAL,
        fieldOfView: { boresightAz: 0 as Degrees, boresightEl: 45 as Degrees, halfAngle: 30 as Degrees, minRange: 1 as Kilometers, maxRange: 5000 as Kilometers },
      });

      sensor.setParent(obj);
      obj.addSensor(sensor);
      const copy = obj.clone();

      expect(copy.sensors).toHaveLength(1);
      expect(copy.sensors[0]).not.toBe(sensor);
      expect(copy.sensors[0].id).toBe(78);
      expect((copy.sensors[0] as OpticalSensor).parent).toBe(copy);
      expect(sensor.parent).toBe(obj);
    });
  });

  describe('setInterpolationMethod to spline with fewer than two waypoints', () => {
    it('keeps a single-waypoint object usable', () => {
      const obj = new DynamicGroundObject({ id: 7, name: 's', waypoints: [wp(0, 5, 6, 7)], interpolationMethod: 'linear' });

      obj.interpolationMethod = 'spline';
      expect(obj.getLLA(at(0))).toEqual({ lat: 5, lon: 6, alt: 7 });
    });
  });
});
