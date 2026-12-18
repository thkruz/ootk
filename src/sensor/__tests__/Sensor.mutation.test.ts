/**
 * Mutation-campaign tests (ootk-2026-12-14-a, worker w8) for the Sensor base class:
 * observability, look angles by platform kind, pass calculation, serialization.
 * Pass times are checked against a one-second brute force built from ground-station
 * look angles and the field of view, not from Sensor's own pass logic.
 */

import {
  Degrees,
  GroundStation,
  Kilometers,
  Milliseconds,
  OpticalSensor,
  PassType,
  Satellite,
  SensorType,
  TleLine1,
  TleLine2,
  ValidationError,
} from '../../main';

const tle1 = '1 25544U 98067A   22203.46960946  .00003068  00000+0  61583-4 0  9996' as TleLine1;
const tle2 = '2 25544  51.6415 161.8339 0005168  35.9781  54.7009 15.50067047350657' as TleLine2;
const sat = new Satellite({ tle1, tle2 });
const gs = new GroundStation({ lat: 40 as Degrees, lon: -75 as Degrees, alt: 0.1 as Kilometers });

const fovParams = {
  halfAngle: 90 as Degrees,
  boresightEl: 90 as Degrees,
  minRange: 0 as Kilometers,
  maxRange: 100000 as Kilometers,
  minElevation: 10 as Degrees,
};

const make = (fov = fovParams, name = 'Probe') => {
  const s = new OpticalSensor({ id: 11, name, sensorType: SensorType.OPTICAL, fieldOfView: fov });

  s.setParent(gs);

  return s;
};

const inView = (el: number, rng: number) => el >= 10 && rng >= 0 && rng <= 100000;

/** Finds the first second at which the satellite rises above 10 deg after a search start. */
function findRise(): { riseMs: number } {
  const t0 = Date.UTC(2022, 6, 22, 12, 0, 0);
  let prev = false;

  for (let s = 0; s < 3 * 24 * 3600; s++) {
    const rae = gs.rae(sat, new Date(t0 + s * 1000));
    const now = !!rae && inView(rae.el, rae.rng);

    if (now && !prev && s > 0) {
      return { riseMs: t0 + s * 1000 };
    }
    prev = now;
  }
  throw new Error('no rise found');
}

const { riseMs } = findRise();

describe('Sensor.requireParent and parent', () => {
  it('requireParent errors name the method, sensor and the parent field', () => {
    const s = new OpticalSensor({ id: 1, name: 'NoParent', sensorType: SensorType.OPTICAL, fieldOfView: fovParams });

    for (const call of [() => s.getJ2000(), () => s.getRae(sat), () => s.canObserve(sat)]) {
      try {
        call();
        expect.fail('should throw');
      } catch (e) {
        expect(e).toBeInstanceOf(ValidationError);
        expect((e as ValidationError).field).toBe('parent');
        expect((e as ValidationError).message).toContain('NoParent');
        expect((e as ValidationError).message).toContain('without a parent platform');
      }
    }
  });

  it('parent getter message tells the caller to call setParent', () => {
    const s = new OpticalSensor({ id: 1, name: 'NoParent', sensorType: SensorType.OPTICAL, fieldOfView: fovParams });

    expect(() => s.parent).toThrow(/has no parent platform assigned\. Call setParent\(\) first\./u);
  });
});

describe('Sensor.getRae and canObserve', () => {
  it('returns the ground station look angle for a ground parent', () => {
    const rae = make().getRae(sat, new Date(riseMs + 60000))!;
    const ref = gs.rae(sat, new Date(riseMs + 60000))!;

    expect(rae).toEqual(ref);
  });

  it('returns null for a space-based parent even when the target can compute look angles', () => {
    const s = new OpticalSensor({ id: 2, name: 'Space', sensorType: SensorType.OPTICAL, fieldOfView: fovParams });

    s.setParent(sat);
    expect(s.getRae(sat, new Date(riseMs))).toBeNull();
    expect(s.canObserve(sat, new Date(riseMs))).toBe(false);
  });

  it('returns null for a ground parent when the target has no rae method', () => {
    const notASat = { toJ2000: () => null } as never;

    expect(make().getRae(notASat, new Date(riseMs))).toBeNull();
    expect(make().canObserve(notASat, new Date(riseMs))).toBe(false);
  });

  it('isInFov and canObserve follow the elevation limit at the rise second', () => {
    const s = make();
    const before = new Date(riseMs - 1000);
    const at = new Date(riseMs);

    expect(s.canObserve(sat, before)).toBe(false);
    expect(s.canObserve(sat, at)).toBe(true);
    expect(s.isInFov(s.getRae(sat, at)!)).toBe(true);
    expect(s.isInFov(s.getRae(sat, before)!)).toBe(false);
  });
});

describe('Sensor.calculatePasses', () => {
  it('returns an empty list when the target never enters the field of view', () => {
    const away = new Date(riseMs - 600000);

    expect(make().calculatePasses(sat, 10, away)).toEqual([]);
  });

  it('reports ENTER at the exact rise second with its look angle', () => {
    const s = make();
    const passes = s.calculatePasses(sat, 30, new Date(riseMs - 10000));
    const ref = gs.rae(sat, new Date(riseMs))!;

    expect(passes).toHaveLength(1);
    expect(passes[0].type).toBe(PassType.ENTER);
    expect(passes[0].time.getTime()).toBe(riseMs);
    expect(passes[0].az).toBeCloseTo(ref.az, 12);
    expect(passes[0].el).toBeCloseTo(ref.el, 12);
    expect(passes[0].rng).toBeCloseTo(ref.rng, 9);
    expect(passes[0].maxElPass).toBeUndefined();
  });

  it('starting exactly at the rise second still reports ENTER, using the sample one second earlier', () => {
    const s = make();
    const passes = s.calculatePasses(sat, 5, new Date(riseMs));

    expect(passes).toHaveLength(1);
    expect(passes[0].type).toBe(PassType.ENTER);
    expect(passes[0].time.getTime()).toBe(riseMs);
  });

  it('the planning interval is exclusive: a rise exactly at the interval end is not reported', () => {
    const s = make();

    expect(s.calculatePasses(sat, 10, new Date(riseMs - 10000))).toEqual([]);
    expect(s.calculatePasses(sat, 11, new Date(riseMs - 10000))).toHaveLength(1);
  });

  it('reports a full pass as ENTER then EXIT with the brute-force maximum elevation', () => {
    const start = riseMs - 20000;
    const horizon = 15 * 60;
    const passes = make().calculatePasses(sat, horizon, new Date(start));

    // Brute force reference
    let lastIn = false;
    let exitMs = 0;
    let maxEl = 0;

    for (let s = 0; s < horizon; s++) {
      const t = start + s * 1000;
      const rae = gs.rae(sat, new Date(t))!;
      const now = inView(rae.el, rae.rng);

      if (s > 0 && now && !lastIn) {
        maxEl = 0;
      }
      maxEl = Math.max(maxEl, rae.el);
      if (!now && lastIn) {
        exitMs = t;
        break;
      }
      lastIn = now;
    }

    expect(exitMs).toBeGreaterThan(riseMs);
    expect(passes.map((p) => p.type)).toEqual([PassType.ENTER, PassType.EXIT]);
    expect(passes[0].time.getTime()).toBe(riseMs);
    expect(passes[1].time.getTime()).toBe(exitMs);
    expect(passes[1].maxElPass).toBeCloseTo(maxEl, 10);
    expect(passes[1].maxElPass).toBeGreaterThan(10);
  });

  it('a target already in view at the start has no ENTER, only EXIT', () => {
    const start = riseMs + 30000;
    const passes = make().calculatePasses(sat, 15 * 60, new Date(start));

    expect(passes.map((p) => p.type)).toEqual([PassType.EXIT]);
    expect(passes[0].time.getTime()).toBeGreaterThan(start);
  });

  it('passes are empty for a space-based parent', () => {
    const s = new OpticalSensor({ id: 2, name: 'Space', sensorType: SensorType.OPTICAL, fieldOfView: fovParams });

    s.setParent(sat);
    expect(s.calculatePasses(sat, 60, new Date(riseMs))).toEqual([]);
  });
});

describe('Sensor conveniences and serialization', () => {
  it('deep space and near earth follow the 6000 km range threshold', () => {
    const near = make({ ...fovParams, maxRange: 6000 as Kilometers });
    const deep = make({ ...fovParams, maxRange: 6001 as Kilometers });

    expect([near.isNearEarth(), near.isDeepSpace()]).toEqual([true, false]);
    expect([deep.isNearEarth(), deep.isDeepSpace()]).toEqual([false, true]);
  });

  it('serialize merges base fields with sensor-specific ones', () => {
    const s = new OpticalSensor({
      id: 9, name: 'Ser', sensorType: SensorType.OPTICAL, fieldOfView: fovParams, shortName: 'SR', system: 'sys',
      country: 'US', operator: 'op', dwellTime: 12 as Milliseconds, freqBand: 'V', isVolumetric: true, url: 'http://u', metadata: { a: 1 }, aperture: 2,
    });
    const ser = s.serialize();

    expect(ser).toMatchObject({
      id: 9, name: 'Ser', sensorType: SensorType.OPTICAL, shortName: 'SR', system: 'sys', country: 'US', operator: 'op',
      dwellTime: 12, freqBand: 'V', isVolumetric: true, url: 'http://u', metadata: { a: 1 }, aperture: 2,
    });
    expect(ser.fieldOfView).toEqual(s.fieldOfView.serialize());
  });

  it('toString lists class, id, name, type, parent name and the field of view', () => {
    const named = new GroundStation({ lat: 1 as Degrees, lon: 2 as Degrees, alt: 0 as Kilometers, name: 'Site A' } as never);
    const s = make(fovParams, 'Probe');
    const noParent = new OpticalSensor({ id: 11, name: 'Probe', sensorType: SensorType.OPTICAL, fieldOfView: fovParams });
    const text = noParent.toString();

    expect(text.split('\n').slice(0, 4)).toEqual(['[OpticalSensor]', '  ID: 11', '  Name: Probe', `  Type: ${SensorType.OPTICAL}`]);
    expect(text).not.toContain('Parent:');
    expect(text).toContain('  [FieldOfView]');
    expect(text).toContain('    Boresight: Az 0.0°, El 90.0°');
    // every field-of-view line is on its own line and indented by two spaces
    const fovLines = text.split('\n').slice(4);

    expect(fovLines).toEqual(noParent.fieldOfView.toString().split('\n').map((l) => `  ${l}`));
    expect(fovLines.length).toBeGreaterThan(1);

    s.setParent(named);
    expect(s.toString()).toContain(`  Parent: ${named.name}`);
  });
});
