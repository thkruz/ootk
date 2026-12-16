/**
 * Mutation-campaign tests (ootk-2026-12-14-a, worker w8) for the concrete sensor subclasses:
 * LaserRangingSensor, OpticalSensor, PassiveRFSensor, TtcAntenna and MechanicalRadar.
 * Observation values are compared with the ground station's own look-angle computation
 * (a different code path from the sensor's J2000 route).
 */

import {
  Degrees,
  FieldOfView,
  GroundStation,
  Kilometers,
  LaserRangingSensor,
  MechanicalRadar,
  ObservationOptical,
  ObservationRadar,
  OpticalSensor,
  PassiveRFSensor,
  Satellite,
  SensorType,
  SLR_WAVELENGTHS,
  TleLine1,
  TleLine2,
  TtcAntenna,
} from '../../main';

const tle1 = '1 25544U 98067A   22203.46960946  .00003068  00000+0  61583-4 0  9996' as TleLine1;
const tle2 = '2 25544  51.6415 161.8339 0005168  35.9781  54.7009 15.50067047350657' as TleLine2;

const sat = new Satellite({ tle1, tle2 });
const gs = new GroundStation({ lat: 40 as Degrees, lon: -75 as Degrees, alt: 0.1 as Kilometers });

/** First time after the TLE epoch (60 s steps) where the satellite is above `minEl` degrees. */
function findVisibleTime(minEl: number): { date: Date; az: number; el: number; rng: number } {
  const t0 = Date.UTC(2022, 6, 22, 12, 0, 0);

  for (let i = 0; i < 3 * 24 * 60; i++) {
    const date = new Date(t0 + i * 60000);
    const rae = gs.rae(sat, date);

    if (rae && rae.el > minEl) {
      return { date, az: rae.az, el: rae.el, rng: rae.rng };
    }
  }
  throw new Error('no visible pass found');
}

const vis = findVisibleTime(20);

const hemisphere = {
  halfAngle: 90 as Degrees,
  boresightEl: 90 as Degrees,
  minRange: 0 as Kilometers,
  maxRange: 100000 as Kilometers,
};
/** Range limit that excludes the satellite at the visible time. */
const tooFar = { ...hemisphere, maxRange: (vis.rng - 1) as Kilometers };

describe('LaserRangingSensor', () => {
  const make = (over: Record<string, unknown> = {}, fov: typeof hemisphere = hemisphere) => {
    const s = new LaserRangingSensor({
      id: 7,
      name: 'SLR',
      sensorType: SensorType.OPTICAL, // must be overridden by the constructor
      fieldOfView: fov,
      wavelength: SLR_WAVELENGTHS.GREEN_532,
      pulseEnergy: 0.1,
      pulseRate: 20,
      aperture: 0.76,
      timingPrecision: 30,
      ...over,
    });

    s.setParent(gs);

    return s;
  };

  it('forces the laser ranging sensor type and stores the parameters', () => {
    const s = make();

    expect(s.sensorType).toBe(SensorType.LASER_RANGING);
    expect(s.wavelength).toBe(532);
    expect(s.pulseEnergy).toBe(0.1);
    expect(s.pulseRate).toBe(20);
    expect(s.aperture).toBe(0.76);
    expect(s.timingPrecision).toBe(30);
  });

  it('range precision is c * t / 2 with t in picoseconds', () => {
    // 299792458 m/s * 30e-12 s / 2 = 4.49688687e-3 m
    expect(make().rangePrecisionMeters).toBeCloseTo(4.49688687e-3, 12);
    expect(make({ timingPrecision: 1000 }).rangePrecisionMeters).toBeCloseTo(0.149896229, 9);
    expect(make({ timingPrecision: undefined }).rangePrecisionMeters).toBeUndefined();
  });

  it('range precision of zero timing is zero, not undefined', () => {
    expect(make({ timingPrecision: 0 }).rangePrecisionMeters).toBe(0);
  });

  it('observeRae returns the look angle matching the ground station', () => {
    const rae = make().observeRae(sat, vis.date);

    expect(rae).not.toBeNull();
    expect(rae!.az).toBeCloseTo(vis.az, 1);
    expect(rae!.el).toBeCloseTo(vis.el, 1);
    expect(rae!.rng).toBeCloseTo(vis.rng, 0);
  });

  it('observe wraps the same look angle in an ObservationRadar', () => {
    const obs = make().observe(sat, vis.date);

    expect(obs).toBeInstanceOf(ObservationRadar);
    expect(obs!.observation.el).toBeCloseTo(vis.el, 1);
    expect(obs!.observation.rng).toBeCloseTo(vis.rng, 0);
  });

  it('returns null from observe and observeRae when the target is outside the field of view', () => {
    const s = make({}, tooFar);

    expect(s.observe(sat, vis.date)).toBeNull();
    expect(s.observeRae(sat, vis.date)).toBeNull();
  });

  it('detects green and infrared lasers exclusively', () => {
    const green = make();
    const ir = make({ wavelength: SLR_WAVELENGTHS.NIR_1064 });
    const other = make({ wavelength: 800 });

    expect(green.isGreenLaser()).toBe(true);
    expect(green.isInfraredLaser()).toBe(false);
    expect(ir.isGreenLaser()).toBe(false);
    expect(ir.isInfraredLaser()).toBe(true);
    expect(other.isGreenLaser()).toBe(false);
    expect(other.isInfraredLaser()).toBe(false);
  });

  it('serializes laser fields on top of the base fields', () => {
    const ser = make({ shortName: 'S', country: 'US' }).serialize();

    expect(ser).toMatchObject({
      id: 7, name: 'SLR', sensorType: SensorType.LASER_RANGING, shortName: 'S', country: 'US',
      wavelength: 532, pulseEnergy: 0.1, pulseRate: 20, aperture: 0.76, timingPrecision: 30,
    });
  });

  it('clone copies every field, is independent and has no parent', () => {
    const meta = { a: 1 };
    const s = make({
      shortName: 'S', system: 'sys', country: 'US', operator: 'op', dwellTime: 5, freqBand: 'L',
      isVolumetric: true, url: 'http://x', metadata: meta,
    });
    const c = s.clone();

    expect(c).not.toBe(s);
    expect(c).toBeInstanceOf(LaserRangingSensor);
    expect(c.hasParent()).toBe(false);
    expect(c.serialize()).toEqual(s.serialize());
    expect(c.metadata).toEqual({ a: 1 });
    expect(c.metadata).not.toBe(meta);
    expect(c.isVolumetric).toBe(true);
  });

  it('clone keeps undefined metadata undefined', () => {
    expect(make().clone().metadata).toBeUndefined();
  });
});

describe('OpticalSensor', () => {
  const make = (over: Record<string, unknown> = {}, fov: typeof hemisphere = hemisphere) => {
    const s = new OpticalSensor({
      id: 3,
      name: 'Optical',
      sensorType: SensorType.MECHANICAL_RADAR as never,
      fieldOfView: fov,
      aperture: 0.5,
      focalLength: 2,
      limitingMagnitude: 14,
      wavelength: 550,
      ccdFov: 1.5,
      ...over,
    });

    s.setParent(gs);

    return s;
  };

  it('forces the optical type and stores parameters', () => {
    const s = make();

    expect(s.sensorType).toBe(SensorType.OPTICAL);
    expect([s.aperture, s.focalLength, s.limitingMagnitude, s.wavelength, s.ccdFov]).toEqual([0.5, 2, 14, 550, 1.5]);
  });

  it('focal ratio is focal length over aperture, undefined when either is missing or zero', () => {
    expect(make().focalRatio).toBe(4);
    expect(make({ aperture: undefined }).focalRatio).toBeUndefined();
    expect(make({ focalLength: undefined }).focalRatio).toBeUndefined();
    expect(make({ aperture: 0 }).focalRatio).toBeUndefined();
    expect(make({ focalLength: 0 }).focalRatio).toBeUndefined();
  });

  it('magnitude detection includes the limit exactly and rejects fainter objects', () => {
    const s = make();

    expect(s.canDetectMagnitude(13.9)).toBe(true);
    expect(s.canDetectMagnitude(14)).toBe(true);
    expect(s.canDetectMagnitude(14.1)).toBe(false);
    expect(make({ limitingMagnitude: undefined }).canDetectMagnitude(99)).toBe(true);
    expect(make({ limitingMagnitude: 0 }).canDetectMagnitude(0.5)).toBe(false);
  });

  it('observe returns an ObservationOptical for a target in view, null otherwise', () => {
    const obs = make().observe(sat, vis.date);

    expect(obs).toBeInstanceOf(ObservationOptical);
    expect(obs!.epoch.toDateTime().getTime()).toBeCloseTo(vis.date.getTime(), -1);
    expect(make({}, tooFar).observe(sat, vis.date)).toBeNull();
  });

  it('observeRadec returns topocentric RA/Dec with the right declination magnitude, null out of view', () => {
    const radec = make().observeRadec(sat, vis.date);

    expect(radec).not.toBeNull();
    // Declination of a LEO object seen from 40 N cannot exceed 90 deg and must be finite
    expect(Math.abs(radec!.declination)).toBeLessThanOrEqual(Math.PI / 2);
    expect(radec!.rightAscension).toBeGreaterThanOrEqual(0);
    expect(make({}, tooFar).observeRadec(sat, vis.date)).toBeNull();
  });

  it('observe and observeRadec use the same angles', () => {
    const s = make();
    const radec = s.observeRadec(sat, vis.date)!;
    const obs = s.observe(sat, vis.date)!;

    expect(obs.observation.rightAscension).toBeCloseTo(radec.rightAscension, 12);
    expect(obs.observation.declination).toBeCloseTo(radec.declination, 12);
  });

  it('serializes and clones every field', () => {
    const s = make({ shortName: 'O', system: 'sys', country: 'US', operator: 'op', dwellTime: 9, freqBand: 'V', isVolumetric: true, url: 'u', metadata: { k: 1 } });
    const c = s.clone();

    expect(s.serialize()).toMatchObject({ aperture: 0.5, focalLength: 2, limitingMagnitude: 14, wavelength: 550, ccdFov: 1.5 });
    expect(c.serialize()).toEqual(s.serialize());
    expect(c.hasParent()).toBe(false);
    expect(c.metadata).toEqual({ k: 1 });
    expect(c.metadata).not.toBe(s.metadata);
    expect(make().clone().metadata).toBeUndefined();
  });
});

describe('PassiveRFSensor', () => {
  const make = (over: Record<string, unknown> = {}, fov: typeof hemisphere = hemisphere) => {
    const s = new PassiveRFSensor({
      id: 4,
      name: 'RF',
      sensorType: SensorType.MECHANICAL_RADAR as never,
      fieldOfView: fov,
      frequencyBands: ['L', 'S', 'X'],
      minFrequency: 1000,
      maxFrequency: 10000,
      sensitivity: -120,
      antennaGain: 35,
      ...over,
    });

    s.setParent(gs);

    return s;
  };

  it('forces the passive RF type and stores parameters', () => {
    const s = make();

    expect(s.sensorType).toBe(SensorType.PASSIVE_RF);
    expect(s.frequencyBands).toEqual(['L', 'S', 'X']);
    expect([s.minFrequency, s.maxFrequency, s.sensitivity, s.antennaGain]).toEqual([1000, 10000, -120, 35]);
  });

  it('defaults to no frequency bands', () => {
    expect(make({ frequencyBands: undefined }).frequencyBands).toEqual([]);
  });

  it('bandwidth is max minus min, undefined when either bound is missing, zero allowed', () => {
    expect(make().bandwidth).toBe(9000);
    expect(make({ minFrequency: undefined }).bandwidth).toBeUndefined();
    expect(make({ maxFrequency: undefined }).bandwidth).toBeUndefined();
    expect(make({ minFrequency: 0, maxFrequency: 5 }).bandwidth).toBe(5);
    expect(make({ minFrequency: 7, maxFrequency: 7 }).bandwidth).toBe(0);
  });

  it('receives frequencies inclusive of both limits', () => {
    const s = make();

    expect(s.canReceiveFrequency(1000)).toBe(true);
    expect(s.canReceiveFrequency(10000)).toBe(true);
    expect(s.canReceiveFrequency(999.999)).toBe(false);
    expect(s.canReceiveFrequency(10000.001)).toBe(false);
    expect(s.canReceiveFrequency(5000)).toBe(true);
  });

  it('receives any frequency when either limit is missing', () => {
    expect(make({ minFrequency: undefined }).canReceiveFrequency(1e12)).toBe(true);
    expect(make({ maxFrequency: undefined }).canReceiveFrequency(-5)).toBe(true);
    expect(make({ minFrequency: 0 }).canReceiveFrequency(20000)).toBe(false);
    expect(make({ maxFrequency: 0, minFrequency: -10 }).canReceiveFrequency(1)).toBe(false);
  });

  it('matches bands case-insensitively and exactly', () => {
    const s = make({ frequencyBands: ['Ku', 'x'] });

    expect(s.hasBand('ku')).toBe(true);
    expect(s.hasBand('KU')).toBe(true);
    expect(s.hasBand('X')).toBe(true);
    expect(s.hasBand('K')).toBe(false);
    expect(s.hasBand('Ka')).toBe(false);
    expect(make({ frequencyBands: [] }).hasBand('L')).toBe(false);
  });

  it('observes in-view targets and returns null otherwise', () => {
    expect(make().observe(sat, vis.date)).toBeInstanceOf(ObservationOptical);
    expect(make().observeRadec(sat, vis.date)).not.toBeNull();
    expect(make({}, tooFar).observe(sat, vis.date)).toBeNull();
    expect(make({}, tooFar).observeRadec(sat, vis.date)).toBeNull();
  });

  it('observe and observeRadec agree', () => {
    const s = make();
    const radec = s.observeRadec(sat, vis.date)!;
    const obs = s.observe(sat, vis.date)!;

    expect(obs.observation.rightAscension).toBeCloseTo(radec.rightAscension, 12);
    expect(obs.observation.declination).toBeCloseTo(radec.declination, 12);
  });

  it('serializes and clones every field with an independent band list', () => {
    const s = make({ shortName: 'R', system: 'sys', country: 'US', operator: 'op', dwellTime: 2, freqBand: 'S', isVolumetric: false, url: 'u', metadata: { z: 3 } });
    const c = s.clone();

    expect(s.serialize()).toMatchObject({ frequencyBands: ['L', 'S', 'X'], minFrequency: 1000, maxFrequency: 10000, sensitivity: -120, antennaGain: 35 });
    expect(c.serialize()).toEqual(s.serialize());
    expect(c.frequencyBands).not.toBe(s.frequencyBands);
    expect(c.metadata).toEqual({ z: 3 });
    expect(c.metadata).not.toBe(s.metadata);
    expect(c.isVolumetric).toBe(false);
    expect(make().clone().metadata).toBeUndefined();
    expect(c.hasParent()).toBe(false);
  });
});

describe('TtcAntenna', () => {
  const make = (over: Record<string, unknown> = {}, fov: typeof hemisphere = hemisphere) => {
    const s = new TtcAntenna({
      id: 5,
      name: 'TTC',
      sensorType: SensorType.MECHANICAL_RADAR as never,
      fieldOfView: fov,
      antennaDiameter: 11,
      antennaGain: 45,
      ...over,
    });

    s.setParent(gs);

    return s;
  };

  it('forces the TT&C type, defaults ranging and uplink to true', () => {
    const s = make();

    expect(s.sensorType).toBe(SensorType.TT_C_ANTENNA);
    expect(s.hasRanging).toBe(true);
    expect(s.hasUplink).toBe(true);
    expect([s.antennaDiameter, s.antennaGain]).toEqual([11, 45]);
  });

  it('keeps explicit false for ranging and uplink independently', () => {
    expect(make({ hasRanging: false }).hasRanging).toBe(false);
    expect(make({ hasRanging: false }).hasUplink).toBe(true);
    expect(make({ hasUplink: false }).hasUplink).toBe(false);
    expect(make({ hasUplink: false }).hasRanging).toBe(true);
  });

  it('observes in-view targets and returns null otherwise', () => {
    const obs = make().observe(sat, vis.date);

    expect(obs).toBeInstanceOf(ObservationOptical);
    expect(obs!.observation.declination).toBeGreaterThanOrEqual(-Math.PI / 2);
    expect(make({}, tooFar).observe(sat, vis.date)).toBeNull();
  });

  it('serializes and clones every field', () => {
    const s = make({ hasRanging: false, hasUplink: false, shortName: 'T', system: 'sys', country: 'US', operator: 'op', dwellTime: 4, freqBand: 'S', isVolumetric: true, url: 'u', metadata: { q: 1 } });
    const c = s.clone();

    expect(s.serialize()).toMatchObject({ antennaDiameter: 11, antennaGain: 45, hasRanging: false, hasUplink: false });
    expect(c.serialize()).toEqual(s.serialize());
    expect(c.hasRanging).toBe(false);
    expect(c.hasUplink).toBe(false);
    expect(c.metadata).toEqual({ q: 1 });
    expect(c.metadata).not.toBe(s.metadata);
    expect(make().clone().metadata).toBeUndefined();
    expect(c.hasParent()).toBe(false);
  });
});

describe('MechanicalRadar', () => {
  const make = (over: Record<string, unknown> = {}, fov: ConstructorParameters<typeof FieldOfView>[0] = hemisphere) => {
    const s = new MechanicalRadar({
      id: 6,
      name: 'MR',
      sensorType: SensorType.OPTICAL as never,
      fieldOfView: fov,
      beamwidth: 1 as Degrees,
      frequency: 'X',
      peakPower: 1000,
      scanRate: 10 as never,
      antennaDiameter: 9,
      ...over,
    });

    s.setParent(gs);

    return s;
  };

  it('forces the mechanical radar type, tracking defaults to false', () => {
    const s = make();

    expect(s.sensorType).toBe(SensorType.MECHANICAL_RADAR);
    expect(s.hasTracking).toBe(false);
    expect(make({ hasTracking: true }).hasTracking).toBe(true);
    expect(s.beamwidth).toBe(1);
    expect(s.beamwidthRad).toBeCloseTo(Math.PI / 180, 14);
  });

  it('scan period is undefined without a scan rate and for a zero rate', () => {
    expect(make({ scanRate: undefined }).scanPeriod).toBeUndefined();
    expect(make({ scanRate: 0 }).scanPeriod).toBeUndefined();
  });

  it('scan period of a sector containing the zenith is 360 / rate, for an elliptical FOV too', () => {
    const ell = {
      boresightAz: 20 as Degrees, boresightEl: 80 as Degrees, halfAngle: 30 as Degrees, minorHalfAngle: 15 as Degrees,
      rollAngle: 0 as Degrees, minRange: 0 as Kilometers, maxRange: 1000 as Kilometers,
    };

    expect(make({}, ell).scanPeriod).toBe(36);
  });

  it('a circular cone off the zenith scans exactly 2 asin(sin a / cos el) of azimuth', () => {
    const fov = { boresightAz: 100 as Degrees, boresightEl: 45 as Degrees, halfAngle: 10 as Degrees, minRange: 0 as Kilometers, maxRange: 1000 as Kilometers };
    const expectedSpan = 2 * Math.asin(Math.sin(10 * Math.PI / 180) / Math.cos(45 * Math.PI / 180)) * 180 / Math.PI;

    expect(make({}, fov).scanPeriod).toBeCloseTo(expectedSpan / 10, 10);
  });

  it('an elliptical fan scans the same azimuth span wherever it points (rotation invariance)', () => {
    const base = {
      boresightEl: 20 as Degrees, halfAngle: 40 as Degrees, minorHalfAngle: 5 as Degrees,
      rollAngle: 90 as Degrees, minRange: 0 as Kilometers, maxRange: 1000 as Kilometers,
    };
    const periods = [0, 90, 180, 270, 315].map((az) => make({}, { ...base, boresightAz: az as Degrees }).scanPeriod!);

    for (const p of periods) {
      expect(p).toBeCloseTo(periods[0], 8);
    }
    expect(periods[0] * 10).toBeGreaterThan(30);
    expect(periods[0] * 10).toBeLessThan(180);
  });

  it('time to target is the clockwise azimuth difference over the rate', () => {
    const s = make();

    expect(s.timeToTarget(90, 30)).toBe(6);
    expect(s.timeToTarget(30, 90)).toBe(30); // wraps: 300 deg / 10
    expect(s.timeToTarget(45, 45)).toBe(0);
    expect(make({ scanRate: undefined }).timeToTarget(90, 30)).toBeUndefined();
    expect(make({ scanRate: 0 }).timeToTarget(90, 30)).toBeUndefined();
  });

  it('serializes and clones every field', () => {
    const s = make({ hasTracking: true, shortName: 'M', system: 'sys', country: 'US', operator: 'op', dwellTime: 8, freqBand: 'X', isVolumetric: true, url: 'u', metadata: { m: 1 } });
    const c = s.clone();

    expect(s.serialize()).toMatchObject({ beamwidth: 1, frequency: 'X', peakPower: 1000, scanRate: 10, hasTracking: true, antennaDiameter: 9 });
    expect(c.serialize()).toEqual(s.serialize());
    expect(c.hasTracking).toBe(true);
    expect(c.metadata).toEqual({ m: 1 });
    expect(c.metadata).not.toBe(s.metadata);
    expect(make().clone().metadata).toBeUndefined();
    expect(c.hasParent()).toBe(false);
  });

  it('observe and observeRae return radar observations or null (RadarSensor base behaviour)', () => {
    const s = make();
    const rae = s.observeRae(sat, vis.date);

    expect(rae!.el).toBeCloseTo(vis.el, 1);
    expect(rae!.az).toBeCloseTo(vis.az, 1);
    expect(s.observe(sat, vis.date)).toBeInstanceOf(ObservationRadar);

    const far = make({}, tooFar);

    expect(far.observe(sat, vis.date)).toBeNull();
    expect(far.observeRae(sat, vis.date)).toBeNull();
  });

  it('createRae builds a RAE from degrees', () => {
    const rae = (make() as unknown as { createRae: (...a: unknown[]) => { rng: number; az: number; el: number } })
      .createRae(new (Object.getPrototypeOf(sat.toJ2000(vis.date).epoch).constructor)(0), 1234, 45, 30);

    expect(rae.rng).toBe(1234);
    expect(rae.az).toBeCloseTo(45, 10);
    expect(rae.el).toBeCloseTo(30, 10);
  });
});
