/**
 * Mutation-campaign tests (ootk-2026-12-14-a, worker w8) for PhasedArrayRadar:
 * constructor validation, face index limits, multi-face selection at exact angular limits,
 * uv round trips with a non-zero boresight azimuth, serialization.
 * Angular distances are derived with the spherical law of cosines.
 */

import {
  Degrees,
  Kilometers,
  Milliseconds,
  PhasedArrayRadar,
  SensorType,
  ValidationError,
} from '../../main';

const D2R = Math.PI / 180;

const make = (az: number[], el: number[], halfAngle = 20) => new PhasedArrayRadar({
  id: 77,
  name: 'PAR',
  sensorType: SensorType.PHASED_ARRAY_RADAR,
  boresightAz: az as Degrees[],
  boresightEl: el as Degrees[],
  beamwidth: 2 as Degrees,
  frequency: 'UHF',
  peakPower: 500,
  fieldOfView: { halfAngle: halfAngle as Degrees, minRange: 100 as Kilometers, maxRange: 5000 as Kilometers },
});

/** Great-circle separation of two az/el directions in degrees (spherical law of cosines). */
function sep(az1: number, el1: number, az2: number, el2: number): number {
  const c = Math.sin(el1 * D2R) * Math.sin(el2 * D2R) +
    Math.cos(el1 * D2R) * Math.cos(el2 * D2R) * Math.cos((az1 - az2) * D2R);

  return Math.acos(Math.min(1, Math.max(-1, c))) / D2R;
}

describe('PhasedArrayRadar constructor', () => {
  it('rejects boresight arrays of different length', () => {
    expect(() => make([0, 90], [10])).toThrow('Boresight azimuth and elevation arrays must be the same length');
    expect(() => make([0], [10, 20])).toThrow('Boresight azimuth and elevation arrays must be the same length');
  });

  it('rejects empty boresight arrays', () => {
    expect(() => make([], [])).toThrow('At least one boresight direction must be specified');
  });

  it('builds one field of view per face with that face boresight and forces the type', () => {
    const r = make([0, 120, 240], [20, 25, 30]);

    expect(r.sensorType).toBe(SensorType.PHASED_ARRAY_RADAR);
    expect(r.faceCount).toBe(3);
    expect(r.faceFovs).toHaveLength(3);
    expect(r.faceFovs.map((f) => f.boresightAz)).toEqual([0, 120, 240]);
    expect(r.faceFovs.map((f) => f.boresightEl)).toEqual([20, 25, 30]);
    expect(r.faceFovs.every((f) => f.halfAngle === 20 && f.maxRange === 5000)).toBe(true);
  });
});

describe('PhasedArrayRadar face index validation', () => {
  const r = make([0, 120], [20, 20]);
  const calls: Array<[string, (f: number) => unknown]> = [
    ['uvFromAzEl', (f) => r.uvFromAzEl(r.boresightAz[f] ?? 0, 20 as Degrees, f)],
    ['azElFromUV', (f) => r.azElFromUV(0, 0, f)],
    ['boresightAzRad', (f) => r.boresightAzRad(f)],
    ['boresightElRad', (f) => r.boresightElRad(f)],
    ['generateRuv', (f) => r.generateRuv(500 as Kilometers, r.boresightAz[f] ?? 0, 20 as Degrees, f)],
    ['ruvToRae', (f) => r.ruvToRae({ rng: 500 as Kilometers, u: 0, v: 0 }, f)],
  ];

  it.each(calls)('%s rejects -1 and the face count, accepts 0 and the last face', (_name, call) => {
    expect(() => call(-1)).toThrow(ValidationError);
    expect(() => call(2)).toThrow(ValidationError);
    expect(() => call(-1)).toThrow('Face index must be between 0 and 1');
    expect(() => call(0)).not.toThrow();
    expect(() => call(1)).not.toThrow();
  });

  it('validation error carries the face field and value', () => {
    try {
      r.boresightAzRad(5);
      expect.fail('should throw');
    } catch (e) {
      expect((e as ValidationError).field).toBe('face');
      expect((e as ValidationError).value).toBe(5);
    }
  });

  it('azElFromUV requires a face on multi-face radars but not on single-face ones', () => {
    expect(() => r.azElFromUV(0, 0)).toThrow('Face number must be specified for multi-faced sensors');
    expect(() => r.azElFromUV(0, 0, 0)).not.toThrow();
    expect(() => make([30], [20]).azElFromUV(0, 0)).not.toThrow();
  });
});

describe('PhasedArrayRadar boresight and uv geometry', () => {
  it('boresight radians are degrees times pi/180 for each face', () => {
    const r = make([90, 270], [30, 45]);

    expect(r.boresightAzRad(0)).toBeCloseTo(Math.PI / 2, 14);
    expect(r.boresightAzRad(1)).toBeCloseTo(1.5 * Math.PI, 14);
    expect(r.boresightElRad(0)).toBeCloseTo(Math.PI / 6, 14);
    expect(r.boresightElRad(1)).toBeCloseTo(Math.PI / 4, 14);
    expect(r.boresightAzRad()).toBeCloseTo(Math.PI / 2, 14);
    expect(r.boresightElRad()).toBeCloseTo(Math.PI / 6, 14);
  });

  it('boresight direction maps to the uv origin on every face', () => {
    const r = make([90, 250], [30, 40]);

    for (const f of [0, 1]) {
      const { u, v } = r.uvFromAzEl(r.boresightAz[f], r.boresightEl[f], f);

      expect(u).toBeCloseTo(0, 12);
      expect(v).toBeCloseTo(0, 12);
    }
  });

  it('uv round trip works with a non-zero boresight azimuth and a second face', () => {
    const r = make([90, 250], [30, 40], 60);

    for (const [face, az, el] of [[0, 100, 35], [0, 80, 25], [1, 260, 45], [1, 240, 38]]) {
      const { u, v } = r.uvFromAzEl(az as Degrees, el as Degrees, face);
      const back = r.azElFromUV(u, v, face);

      expect(back.az).toBeCloseTo(az, 8);
      expect(back.el).toBeCloseTo(el, 8);
    }
  });

  it('azElFromUV wraps azimuth into [0, 360)', () => {
    const r = make([350], [20], 60);
    const { u, v } = r.uvFromAzEl(10 as Degrees, 20 as Degrees, 0);
    const back = r.azElFromUV(u, v, 0);

    expect(back.az).toBeCloseTo(10, 8);
    expect(back.az).toBeGreaterThanOrEqual(0);
    expect(back.az).toBeLessThan(360);
  });

  it('generateRuv carries the range and the uv of uvFromAzEl; ruvToRae inverts it', () => {
    const r = make([90, 250], [30, 40], 60);
    const ruv = r.generateRuv(1234 as Kilometers, 255 as Degrees, 42 as Degrees, 1);
    const uv = r.uvFromAzEl(255 as Degrees, 42 as Degrees, 1);
    const rae = r.ruvToRae(ruv, 1);

    expect(ruv).toEqual({ rng: 1234, u: uv.u, v: uv.v });
    expect(rae.rng).toBe(1234);
    expect(rae.az).toBeCloseTo(255, 8);
    expect(rae.el).toBeCloseTo(42, 8);
  });
});

describe('PhasedArrayRadar field of view and face selection', () => {
  const r = make([0, 180], [20, 20]);

  it('isInFov is true when any face contains the target', () => {
    expect(r.isInFov({ rng: 1000 as Kilometers, az: 0 as Degrees, el: 20 as Degrees })).toBe(true);
    expect(r.isInFov({ rng: 1000 as Kilometers, az: 180 as Degrees, el: 20 as Degrees })).toBe(true);
    expect(r.isInFov({ rng: 1000 as Kilometers, az: 90 as Degrees, el: 20 as Degrees })).toBe(false);
    expect(r.isInFov({ rng: 6000 as Kilometers, az: 0 as Degrees, el: 20 as Degrees })).toBe(false);
  });

  it('getFacesInFov returns the indices of the faces that contain the target', () => {
    expect(r.getFacesInFov({ rng: 1000 as Kilometers, az: 180 as Degrees, el: 20 as Degrees })).toEqual([1]);
    expect(r.getFacesInFov({ rng: 1000 as Kilometers, az: 0 as Degrees, el: 20 as Degrees })).toEqual([0]);
    expect(r.getFacesInFov({ rng: 1000 as Kilometers, az: 90 as Degrees, el: 20 as Degrees })).toEqual([]);
    const overlap = make([0, 10], [20, 20]);

    expect(overlap.getFacesInFov({ rng: 1000 as Kilometers, az: 5 as Degrees, el: 20 as Degrees })).toEqual([0, 1]);
  });

  it('getVisibleFaces compares the great-circle angle with the limit (default 60 deg)', () => {
    const rr = make([0, 120, 240], [20, 20, 20]);

    expect(rr.getVisibleFaces(0 as Degrees, 20 as Degrees)).toEqual([0]);
    expect(rr.getVisibleFaces(60 as Degrees, 20 as Degrees)).toEqual([0, 1]);
    expect(rr.getVisibleFaces(60 as Degrees, 20 as Degrees, 10 as Degrees)).toEqual([]);

    // Separation of (az 70, el 50) from the (0, 20) boresight, by spherical trig
    const d = sep(70, 50, 0, 20);

    expect(rr.getVisibleFaces(70 as Degrees, 50 as Degrees, (d + 1e-6) as Degrees)).toContain(0);
    expect(rr.getVisibleFaces(70 as Degrees, 50 as Degrees, (d - 1e-6) as Degrees)).not.toContain(0);
  });

  it('getVisibleFaces uses azimuth and elevation of both the target and the boresight in the angle', () => {
    // Boresights chosen so each of az/el of target and boresight matters
    const rr = make([40, 200], [10, 55]);
    const cases: Array<[number, number, number]> = [[100, 35, 0], [100, 35, 1], [330, 70, 0], [330, 70, 1]];

    for (const [az, el, face] of cases) {
      const d = sep(az, el, rr.boresightAz[face], rr.boresightEl[face]);

      expect(rr.getVisibleFaces(az as Degrees, el as Degrees, (d + 1e-6) as Degrees)).toContain(face);
      expect(rr.getVisibleFaces(az as Degrees, el as Degrees, (d - 1e-6) as Degrees)).not.toContain(face);
    }
  });

  it('getVisibleFaces includes a face exactly at the limit (equator separation)', () => {
    const rr = make([0], [0]);

    expect(rr.getVisibleFaces(45 as Degrees, 0 as Degrees, 45 as Degrees)).toEqual([0]);
  });

  it('getBestFace returns the nearest face, the first on an exact tie, -1 if none within 90 deg', () => {
    const rr = make([0, 90, 180], [20, 20, 20]);

    expect(rr.getBestFace(80 as Degrees, 20 as Degrees)).toBe(1);
    expect(rr.getBestFace(10 as Degrees, 20 as Degrees)).toBe(0);
    expect(rr.getBestFace(170 as Degrees, 20 as Degrees)).toBe(2);

    // Identical faces tie exactly; the earlier index wins
    expect(make([30, 30], [20, 20]).getBestFace(35 as Degrees, 25 as Degrees)).toBe(0);

    // The nearest wins even when a later face is also within 90 deg
    expect(make([0, 60], [20, 20]).getBestFace(5 as Degrees, 20 as Degrees)).toBe(0);
    expect(make([60, 0], [20, 20]).getBestFace(5 as Degrees, 20 as Degrees)).toBe(1);

    // A face 140 deg away is not selectable
    expect(make([180], [20]).getBestFace(0 as Degrees, 20 as Degrees)).toBe(-1);
  });

  it('getBestFace rejects faces beyond 90 deg and accepts those just inside', () => {
    expect(make([0], [0]).getBestFace(91 as Degrees, 0 as Degrees)).toBe(-1);
    expect(make([0], [0]).getBestFace(89 as Degrees, 0 as Degrees)).toBe(0);
  });
});

describe('PhasedArrayRadar serialization', () => {
  it('serializes radar fields, boresights and face count', () => {
    const ser = make([0, 120], [20, 25]).serialize();

    expect(ser).toMatchObject({
      sensorType: SensorType.PHASED_ARRAY_RADAR, beamwidth: 2, frequency: 'UHF', peakPower: 500,
      boresightAz: [0, 120], boresightEl: [20, 25], faceCount: 2,
    });
  });

  it('clone copies faces and fields independently and has no parent', () => {
    const base = new PhasedArrayRadar({
      id: 78, name: 'PAR2', sensorType: SensorType.PHASED_ARRAY_RADAR, boresightAz: [0, 120] as Degrees[],
      boresightEl: [20, 25] as Degrees[], beamwidth: 2 as Degrees, frequency: 'UHF', peakPower: 500,
      fieldOfView: { halfAngle: 20 as Degrees, minRange: 100 as Kilometers, maxRange: 5000 as Kilometers },
      shortName: 'P', system: 'sys', country: 'US', operator: 'op', dwellTime: 3 as Milliseconds, freqBand: 'UHF',
      isVolumetric: true, url: 'u', metadata: { k: 2 },
    });
    const c = base.clone();

    expect(c.serialize()).toEqual(base.serialize());
    expect(c.boresightAz).toEqual([0, 120]);
    expect(c.boresightAz).not.toBe(base.boresightAz);
    expect(c.boresightEl).not.toBe(base.boresightEl);
    expect(c.metadata).toEqual({ k: 2 });
    expect(c.metadata).not.toBe(base.metadata);
    expect(c.hasParent()).toBe(false);
    expect(c.isVolumetric).toBe(true);
    expect(make([0], [20]).clone().metadata).toBeUndefined();
  });

  it('toString appends the face list', () => {
    const text = make([0, 120.55], [20, 25]).toString();

    expect(text).toContain('\n  Faces: 2\n');
    expect(text.split('\n').slice(-2)).toEqual([
      '    Face 0: Az=0.0°, El=20.0°',
      `    Face 1: Az=${(120.55).toFixed(1)}°, El=25.0°`,
    ]);
    expect(text).toContain('    Face 0: Az=0.0°, El=20.0°');
    expect(text).toContain('    Face 1: Az=120.5°, El=25.0°'.replace('120.5', (120.55).toFixed(1)));
  });

  it('uv conversions use the FOV half angle as the cone limit, not a hemisphere', () => {
    const r = make([0], [20], 10);

    // 30 deg off boresight is outside a 10 deg cone but inside the 90 deg default cone
    expect(() => r.uvFromAzEl(0 as Degrees, 50 as Degrees, 0)).toThrow('outside the cone half angle');
    expect(() => r.uvFromAzEl(0 as Degrees, 29 as Degrees, 0)).not.toThrow();
    // sin(30 deg) = 0.5 is the u,v magnitude of the 30 deg direction: outside the 10 deg cone
    expect(() => r.azElFromUV(0, 0.5, 0)).toThrow('outside the cone half angle');
    expect(() => r.azElFromUV(0, 0.1, 0)).not.toThrow();
  });
});
