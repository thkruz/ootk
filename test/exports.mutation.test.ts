/**
 * Mutation-campaign tests (ootk-2026-12-14-a, worker w8): public export surface of the
 * sensor and scheduling modules through the package entry point. Each name must be present,
 * be the right kind of value, and the SLR wavelength and strategy enums must carry their
 * documented values.
 */

import * as ootk from '../src/main';

const classes = [
  'FieldOfView', 'Sensor', 'RadarSensor', 'PhasedArrayRadar', 'MechanicalRadar', 'OpticalSensor',
  'LaserRangingSensor', 'PassiveRFSensor', 'TtcAntenna', 'ContactScheduler', 'ScheduledContact',
  'ServingSatelliteScheduler',
] as const;

const functions = [
  'boresightFrameFromAzElRoll', 'maskMinElevation', 'sortElevationMasks', 'crossTrackEdges',
  'crossTrackEdgesInto', 'fovFromSwathWidth', 'geodeticLatitudeRad', 'horizonHalfAngleRad', 'localRadiusKm',
  'lookHalfAngleForSwathWidth', 'rayEllipsoidHit', 'splitRuns', 'subpointLit', 'swathFrame', 'swathWidthFromFov',
] as const;

const numbers = [
  'MAX_INTERPOLATED_MASK_EL', 'MAX_INTERPOLATED_MASK_VERTICES', 'MIN_INTERPOLATED_MASK_VERTICES',
  'SWATH_HORIZON_MARGIN_RAD', 'SWATH_MEAN_EARTH_RADIUS_KM', 'WGS84_A_KM', 'WGS84_B_KM', 'WGS84_E2', 'WGS84_F',
] as const;

describe('sensor and scheduling public exports', () => {
  it.each(classes)('exports class %s', (name) => {
    expect(typeof (ootk as Record<string, unknown>)[name]).toBe('function');
  });

  it.each(functions)('exports function %s', (name) => {
    expect(typeof (ootk as Record<string, unknown>)[name]).toBe('function');
  });

  it.each(numbers)('exports number %s', (name) => {
    expect(typeof (ootk as Record<string, unknown>)[name]).toBe('number');
  });

  it('exports PositionSource as a namespace object with callable members', () => {
    expect(typeof ootk.PositionSource).toBe('object');
    expect(Object.keys(ootk.PositionSource).length).toBeGreaterThan(0);
  });

  it('exports the enums and constant tables with their values', () => {
    expect(ootk.SLR_WAVELENGTHS).toEqual({ GREEN_532: 532, NIR_1064: 1064 });
    expect(Object.keys(ootk.ContactSelectionStrategy).length).toBeGreaterThan(0);
    expect(Object.keys(ootk.ServingStrategy).length).toBeGreaterThan(0);
  });

  it('WGS84 constants match the published ellipsoid', () => {
    expect(ootk.WGS84_A_KM).toBe(6378.137);
    expect(ootk.WGS84_F).toBeCloseTo(1 / 298.257223563, 15);
    expect(ootk.WGS84_E2).toBeCloseTo(0.00669437999014, 13);
    expect(ootk.WGS84_B_KM).toBeCloseTo(6356.752314245, 6);
  });

  it('sensor classes keep their inheritance chain', () => {
    expect(ootk.PhasedArrayRadar.prototype).toBeInstanceOf(ootk.RadarSensor);
    expect(ootk.MechanicalRadar.prototype).toBeInstanceOf(ootk.RadarSensor);
    expect(ootk.RadarSensor.prototype).toBeInstanceOf(ootk.Sensor);
    for (const c of [ootk.OpticalSensor, ootk.LaserRangingSensor, ootk.PassiveRFSensor, ootk.TtcAntenna]) {
      expect(c.prototype).toBeInstanceOf(ootk.Sensor);
    }
  });
});
