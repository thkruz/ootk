import { ConjunctionEvent } from '../../conjunction/ConjunctionEvent';
import { J2000 } from '../../coordinate/J2000';
import { CovarianceFrame, StateCovariance } from '../../covariance/StateCovariance';
import { Matrix } from '../../operations/Matrix';
import { Vector3D } from '../../operations/Vector3D';
import { EpochUTC } from '../../time/EpochUTC';
import type { Kilometers, KilometersPerSecond } from '../../types/types';
import { CdmExporter } from '../CdmExporter';
import { CdmParser } from '../CdmParser';

type EventOverrides = Partial<ConstructorParameters<typeof ConjunctionEvent>[0]>;

const v3 = (x: number, y: number, z: number) => new Vector3D<Kilometers>(x as Kilometers, y as Kilometers, z as Kilometers);
const v3v = (x: number, y: number, z: number) =>
  new Vector3D<KilometersPerSecond>(x as KilometersPerSecond, y as KilometersPerSecond, z as KilometersPerSecond);

/** Primary: pos (0,7000,0) vel (-7.5,0,0). Its RTN rows in J2000 are R=(0,1,0), T=(-1,0,0), N=(0,0,1). */
const makeEvent = (over: EventOverrides = {}): ConjunctionEvent => {
  const tca = EpochUTC.fromDateTimeString('2025-01-20T15:30:45.123Z');
  const primaryState = new J2000(tca, v3(0, 7000, 0), v3v(-7.5, 0, 0));
  const secondaryState = new J2000(tca, v3(0.5, 7000.25, 0.75), v3v(-7.5, 0.125, 0.0625));

  return new ConjunctionEvent({
    tca,
    primaryState,
    secondaryState,
    relativeState: undefined as never,
    missDistance: 1.5 as Kilometers,
    radialDistance: 0.25 as Kilometers,
    intrackDistance: -0.5 as Kilometers,
    crosstrackDistance: 0.75 as Kilometers,
    relativeVelocity: 14.2 as KilometersPerSecond,
    radialVelocity: 0.5 as KilometersPerSecond,
    intrackVelocity: -1.25 as KilometersPerSecond,
    crosstrackVelocity: 2.5 as KilometersPerSecond,
    ...over,
  } as ConstructorParameters<typeof ConjunctionEvent>[0]);
};

const lineMap = (text: string): Map<string, string[]> => {
  const m = new Map<string, string[]>();

  for (const l of text.split('\n')) {
    const i = l.indexOf(' = ');

    if (i > 0) {
      const k = l.substring(0, i);

      m.set(k, [...(m.get(k) ?? []), l.substring(i + 3)]);
    }
  }

  return m;
};

/** Symmetric 6x6 where term (i,j) = (10(i+1)+(j+1)) * 1e-6 (km**2), i.e. 11..66 in m**2. */
const covMatrix = (): Matrix => {
  const e: number[][] = [];

  for (let i = 0; i < 6; i++) {
    e.push([]);
    for (let j = 0; j < 6; j++) {
      const lo = Math.min(i, j);
      const hi = Math.max(i, j);

      e[i].push((10 * (hi + 1) + (lo + 1)) * 1e-6);
    }
  }

  return new Matrix(e);
};

describe('CdmExporter header', () => {
  it('writes version first, comments after it, then creation date and default originator', () => {
    const lines = CdmExporter.export(makeEvent(), { comments: ['first', 'second'] }).split('\n');

    expect(lines[0]).toBe('CCSDS_CDM_VERS = 1.0');
    expect(lines[1]).toBe('COMMENT first');
    expect(lines[2]).toBe('COMMENT second');
    expect(lines[3]).toMatch(/^CREATION_DATE = \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}$/u);
    expect(lines[4]).toBe('ORIGINATOR = OOTK');
    expect(lines[5]).toBe('');
  });

  it('omits MESSAGE_FOR, MESSAGE_ID and comments when not given; writes them when given', () => {
    const bare = CdmExporter.export(makeEvent());

    expect(bare).not.toContain('MESSAGE_FOR');
    expect(bare).not.toContain('MESSAGE_ID');
    expect(bare).not.toContain('COMMENT');
    const full = lineMap(CdmExporter.export(makeEvent(), { originator: 'ME', messageFor: 'SAT-A', messageId: 'ID-9' }));

    expect(full.get('ORIGINATOR')).toEqual(['ME']);
    expect(full.get('MESSAGE_FOR')).toEqual(['SAT-A']);
    expect(full.get('MESSAGE_ID')).toEqual(['ID-9']);
  });

  it('exportMultiple numbers message ids from 1 and leaves them absent without a base id', () => {
    const out = CdmExporter.exportMultiple([makeEvent(), makeEvent(), makeEvent()], { messageId: 'B' });

    expect(out.map((t) => lineMap(t).get('MESSAGE_ID')?.[0])).toEqual(['B-1', 'B-2', 'B-3']);
    const none = CdmExporter.exportMultiple([makeEvent(), makeEvent()]);

    expect(none).toHaveLength(2);
    expect(none[0]).not.toContain('MESSAGE_ID');
    expect(CdmExporter.exportMultiple([])).toEqual([]);
  });

  it('exportMultiple passes other options and does not mutate them', () => {
    const opts = { messageId: 'B', originator: 'ORG' };
    const out = CdmExporter.exportMultiple([makeEvent()], opts);

    expect(lineMap(out[0]).get('ORIGINATOR')).toEqual(['ORG']);
    expect(opts.messageId).toBe('B');
  });
});

describe('CdmExporter relative data units and source', () => {
  it('writes km values as metres with six decimals when velocity components are stored', () => {
    const m = lineMap(CdmExporter.export(makeEvent()));

    expect(m.get('MISS_DISTANCE')).toEqual(['1500.000000 [m]']);
    expect(m.get('RELATIVE_SPEED')).toEqual(['14200.000000 [m/s]']);
    expect(m.get('RELATIVE_POSITION_R')).toEqual(['250.000000 [m]']);
    expect(m.get('RELATIVE_POSITION_T')).toEqual(['-500.000000 [m]']);
    expect(m.get('RELATIVE_POSITION_N')).toEqual(['750.000000 [m]']);
    expect(m.get('RELATIVE_VELOCITY_R')).toEqual(['500.000000 [m/s]']);
    expect(m.get('RELATIVE_VELOCITY_T')).toEqual(['-1250.000000 [m/s]']);
    expect(m.get('RELATIVE_VELOCITY_N')).toEqual(['2500.000000 [m/s]']);
    expect(m.get('TCA')?.[0]).toBe(makeEvent().tca.toString());
  });

  it('recomputes position and velocity from the states when any velocity component is missing', () => {
    // Stored position is deliberately inconsistent with the states so the source is observable.
    const base = { radialDistance: 99 as Kilometers };

    for (const missing of ['radialVelocity', 'intrackVelocity', 'crosstrackVelocity'] as const) {
      const m = lineMap(CdmExporter.export(makeEvent({ ...base, [missing]: undefined })));

      // secondary - primary in J2000 = (0.5, 0.25, 0.75) km; rel vel = (0, 0.125, 0.0625) km/s.
      // RTN rows of the primary: R=(0,1,0) T=(-1,0,0) N=(0,0,1).
      expect(m.get('RELATIVE_POSITION_R')?.[0]).toBe('250.000000 [m]');
      expect(m.get('RELATIVE_POSITION_T')?.[0]).toBe('-500.000000 [m]');
      expect(m.get('RELATIVE_POSITION_N')?.[0]).toBe('750.000000 [m]');
      expect(m.get('RELATIVE_VELOCITY_R')?.[0]).toBe('125.000000 [m/s]');
      expect(m.get('RELATIVE_VELOCITY_T')?.[0]).toMatch(/^-?0\.000000 \[m\/s\]$/u);
      expect(m.get('RELATIVE_VELOCITY_N')?.[0]).toBe('62.500000 [m/s]');
    }
  });

  it('zero stored velocities are used as stored, not recomputed', () => {
    const m = lineMap(CdmExporter.export(makeEvent({
      radialVelocity: 0 as KilometersPerSecond, intrackVelocity: 0 as KilometersPerSecond, crosstrackVelocity: 0 as KilometersPerSecond,
    })));

    expect(m.get('RELATIVE_VELOCITY_R')).toEqual(['0.000000 [m/s]']);
    expect(m.get('RELATIVE_POSITION_R')).toEqual(['250.000000 [m]']);
  });

  it('writes collision probability in exponential form with the default and custom method', () => {
    const def = lineMap(CdmExporter.export(makeEvent({ probabilityOfCollision: 1.5e-5 })));

    expect(def.get('COLLISION_PROBABILITY')).toEqual(['1.500000e-5']);
    expect(def.get('COLLISION_PROBABILITY_METHOD')).toEqual(['FOSTER-1992']);
    const zero = lineMap(CdmExporter.export(makeEvent({ probabilityOfCollision: 0 }), { collisionProbabilityMethod: 'CHAN-1997' }));

    expect(zero.get('COLLISION_PROBABILITY')).toEqual(['0.000000e+0']);
    expect(zero.get('COLLISION_PROBABILITY_METHOD')).toEqual(['CHAN-1997']);
    const none = CdmExporter.export(makeEvent());

    expect(none).not.toContain('COLLISION_PROBABILITY');
  });

  it('writes the screening volume only for supplied members, in standard order', () => {
    const text = CdmExporter.export(makeEvent({
      screenVolume: {
        startScreenPeriod: '2025-01-20T00:00:00', stopScreenPeriod: '2025-01-21T00:00:00', frame: 'RTN', shape: 'ELLIPSOID',
        x: 2 as Kilometers, y: 0 as Kilometers, z: 0.5 as Kilometers, entryTime: '2025-01-20T15:00:00', exitTime: '2025-01-20T16:00:00',
      },
    }));
    const keys = text.split('\n').map((l) => l.split(' = ')[0]);
    const i = keys.indexOf('START_SCREEN_PERIOD');

    expect(keys.slice(i, i + 9)).toEqual([
      'START_SCREEN_PERIOD', 'STOP_SCREEN_PERIOD', 'SCREEN_VOLUME_FRAME', 'SCREEN_VOLUME_SHAPE',
      'SCREEN_VOLUME_X', 'SCREEN_VOLUME_Y', 'SCREEN_VOLUME_Z', 'SCREEN_ENTRY_TIME', 'SCREEN_EXIT_TIME',
    ]);
    const m = lineMap(text);

    expect(m.get('SCREEN_VOLUME_X')).toEqual(['2000.000000 [m]']);
    expect(m.get('SCREEN_VOLUME_Y')).toEqual(['0.000000 [m]']);
    expect(m.get('SCREEN_VOLUME_Z')).toEqual(['500.000000 [m]']);
    expect(m.get('SCREEN_VOLUME_SHAPE')).toEqual(['ELLIPSOID']);

    const partial = lineMap(CdmExporter.export(makeEvent({ screenVolume: { frame: 'RTN' } })));

    expect(partial.get('SCREEN_VOLUME_FRAME')).toEqual(['RTN']);
    expect(partial.has('SCREEN_VOLUME_X')).toBe(false);
    expect(partial.has('START_SCREEN_PERIOD')).toBe(false);
    expect(lineMap(CdmExporter.export(makeEvent())).has('SCREEN_VOLUME_FRAME')).toBe(false);
  });
});

describe('CdmExporter object metadata and state', () => {
  it('uses neutral defaults when nothing is known', () => {
    const m = lineMap(CdmExporter.export(makeEvent()));

    expect(m.get('OBJECT')).toEqual(['OBJECT1', 'OBJECT1', 'OBJECT2', 'OBJECT2']);
    expect(m.get('OBJECT_DESIGNATOR')).toEqual(['UNKNOWN', 'UNKNOWN']);
    expect(m.get('CATALOG_NAME')).toEqual(['SATCAT', 'SATCAT']);
    expect(m.get('OBJECT_NAME')).toEqual(['UNKNOWN', 'UNKNOWN']);
    expect(m.get('INTERNATIONAL_DESIGNATOR')).toEqual(['UNKNOWN', 'UNKNOWN']);
    expect(m.get('EPHEMERIS_NAME')).toEqual(['NONE', 'NONE']);
    expect(m.get('COVARIANCE_METHOD')).toEqual(['CALCULATED', 'CALCULATED']);
    expect(m.get('MANEUVERABLE')).toEqual(['N/A', 'N/A']);
    expect(m.get('REF_FRAME')).toEqual(['EME2000', 'EME2000']);
    expect(m.has('OBJECT_TYPE')).toBe(false);
    expect(m.has('OPERATOR_ORGANIZATION')).toBe(false);
  });

  it('takes metadata from the event for the correct object', () => {
    const m = lineMap(CdmExporter.export(makeEvent({
      primaryName: 'P-NAME', secondaryName: 'S-NAME', primaryDesignator: '11111', secondaryDesignator: '22222',
      primaryInternationalDesignator: '1999-001A', secondaryInternationalDesignator: '2001-002B',
      primaryEphemerisName: 'EPH-P', secondaryEphemerisName: 'EPH-S', primaryManeuverable: 'YES', secondaryManeuverable: 'NO',
    })));

    expect(m.get('OBJECT_NAME')).toEqual(['P-NAME', 'S-NAME']);
    expect(m.get('OBJECT_DESIGNATOR')).toEqual(['11111', '22222']);
    expect(m.get('INTERNATIONAL_DESIGNATOR')).toEqual(['1999-001A', '2001-002B']);
    expect(m.get('EPHEMERIS_NAME')).toEqual(['EPH-P', 'EPH-S']);
    expect(m.get('MANEUVERABLE')).toEqual(['YES', 'NO']);
  });

  it('options metadata overrides the event, per object', () => {
    const m = lineMap(CdmExporter.export(makeEvent({ primaryName: 'EV', secondaryName: 'EV2' }), {
      object1Metadata: {
        OBJECT_DESIGNATOR: 'D1', CATALOG_NAME: 'C1', OBJECT_NAME: 'N1', INTERNATIONAL_DESIGNATOR: 'I1', OBJECT_TYPE: 'PAYLOAD',
        OPERATOR_ORGANIZATION: 'ORG', EPHEMERIS_NAME: 'E1', COVARIANCE_METHOD: 'CALCULATED', MANEUVERABLE: 'YES',
      },
      object2Metadata: { OBJECT_NAME: 'N2', OBJECT_TYPE: 'DEBRIS', CATALOG_NAME: 'C2', COVARIANCE_METHOD: 'DEFAULT' },
    }));

    expect(m.get('OBJECT_DESIGNATOR')).toEqual(['D1', 'UNKNOWN']);
    expect(m.get('CATALOG_NAME')).toEqual(['C1', 'C2']);
    expect(m.get('OBJECT_NAME')).toEqual(['N1', 'N2']);
    expect(m.get('INTERNATIONAL_DESIGNATOR')).toEqual(['I1', 'UNKNOWN']);
    expect(m.get('OBJECT_TYPE')).toEqual(['PAYLOAD', 'DEBRIS']);
    expect(m.get('OPERATOR_ORGANIZATION')).toEqual(['ORG']);
    expect(m.get('EPHEMERIS_NAME')).toEqual(['E1', 'NONE']);
    expect(m.get('COVARIANCE_METHOD')).toEqual(['CALCULATED', 'DEFAULT']);
    expect(m.get('MANEUVERABLE')).toEqual(['YES', 'N/A']);
  });

  it('writes each object state to nine decimals in km and km/s', () => {
    const m = lineMap(CdmExporter.export(makeEvent()));

    expect(m.get('X')).toEqual(['0.000000000 [km]', '0.500000000 [km]']);
    expect(m.get('Y')).toEqual(['7000.000000000 [km]', '7000.250000000 [km]']);
    expect(m.get('Z')).toEqual(['0.000000000 [km]', '0.750000000 [km]']);
    expect(m.get('X_DOT')).toEqual(['-7.500000000 [km/s]', '-7.500000000 [km/s]']);
    expect(m.get('Y_DOT')).toEqual(['0.000000000 [km/s]', '0.125000000 [km/s]']);
    expect(m.get('Z_DOT')).toEqual(['0.000000000 [km/s]', '0.062500000 [km/s]']);
    expect(m.has('CR_R')).toBe(false);
  });
});

describe('CdmExporter covariance', () => {
  const terms: [string, number, number, string][] = [
    ['CR_R', 0, 0, 'm**2'], ['CT_R', 1, 0, 'm**2'], ['CT_T', 1, 1, 'm**2'],
    ['CN_R', 2, 0, 'm**2'], ['CN_T', 2, 1, 'm**2'], ['CN_N', 2, 2, 'm**2'],
    ['CRDOT_R', 3, 0, 'm**2/s'], ['CRDOT_T', 3, 1, 'm**2/s'], ['CRDOT_N', 3, 2, 'm**2/s'], ['CRDOT_RDOT', 3, 3, 'm**2/s**2'],
    ['CTDOT_R', 4, 0, 'm**2/s'], ['CTDOT_T', 4, 1, 'm**2/s'], ['CTDOT_N', 4, 2, 'm**2/s'], ['CTDOT_RDOT', 4, 3, 'm**2/s**2'],
    ['CTDOT_TDOT', 4, 4, 'm**2/s**2'],
    ['CNDOT_R', 5, 0, 'm**2/s'], ['CNDOT_T', 5, 1, 'm**2/s'], ['CNDOT_N', 5, 2, 'm**2/s'], ['CNDOT_RDOT', 5, 3, 'm**2/s**2'],
    ['CNDOT_TDOT', 5, 4, 'm**2/s**2'], ['CNDOT_NDOT', 5, 5, 'm**2/s**2'],
  ];

  it('writes all 21 RTN terms scaled by 1e6 with nine-digit exponents, one set per object', () => {
    const cov = new StateCovariance(covMatrix(), CovarianceFrame.RIC);
    const m = lineMap(CdmExporter.export(makeEvent({ primaryCovariance: cov, secondaryCovariance: cov })));

    for (const [k, i, j, unit] of terms) {
      const val = 10 * (i + 1) + (j + 1);

      expect(m.get(k)).toEqual([`${val.toExponential(9)} [${unit}]`, `${val.toExponential(9)} [${unit}]`]);
    }
  });

  it('writes position terms only when includeFullCovariance is false', () => {
    const cov = new StateCovariance(covMatrix(), CovarianceFrame.RIC);
    const m = lineMap(CdmExporter.export(makeEvent({ primaryCovariance: cov }), { includeFullCovariance: false }));

    expect(m.get('CR_R')).toEqual(['1.100000000e+1 [m**2]']);
    expect(m.get('CN_N')).toEqual(['3.300000000e+1 [m**2]']);
    expect(m.has('CRDOT_R')).toBe(false);
    expect(m.has('CNDOT_NDOT')).toBe(false);
  });

  it('writes covariance only for the object that has one', () => {
    const cov = new StateCovariance(covMatrix(), CovarianceFrame.RIC);
    const m = lineMap(CdmExporter.export(makeEvent({ secondaryCovariance: cov })));

    expect(m.get('CR_R')).toHaveLength(1);
    const text = CdmExporter.export(makeEvent({ secondaryCovariance: cov }));

    expect(text.indexOf('CR_R')).toBeGreaterThan(text.indexOf('OBJECT = OBJECT2'));
  });

  it('never writes combinedCovariance', () => {
    const cov = new StateCovariance(covMatrix(), CovarianceFrame.RIC);

    expect(CdmExporter.export(makeEvent({ combinedCovariance: cov }))).not.toContain('CR_R');
  });

  it('rotates an ECI covariance into the object RTN frame (R=+y, T=-x, N=+z for this state)', () => {
    const diag = new Matrix([
      [1e-6, 0, 0, 0, 0, 0], [0, 2e-6, 0, 0, 0, 0], [0, 0, 3e-6, 0, 0, 0],
      [0, 0, 0, 4e-6, 0, 0], [0, 0, 0, 0, 5e-6, 0], [0, 0, 0, 0, 0, 6e-6],
    ]);
    const m = lineMap(CdmExporter.export(makeEvent({ primaryCovariance: new StateCovariance(diag, CovarianceFrame.ECI) })));
    const num = (k: string): number => parseFloat((m.get(k) as string[])[0]);

    expect(num('CR_R')).toBeCloseTo(2, 6);
    expect(num('CT_T')).toBeCloseTo(1, 6);
    expect(num('CN_N')).toBeCloseTo(3, 6);
    expect(num('CRDOT_RDOT')).toBeCloseTo(5, 6);
    expect(num('CTDOT_TDOT')).toBeCloseTo(4, 6);
    expect(num('CNDOT_NDOT')).toBeCloseTo(6, 6);
    expect(Math.abs(num('CT_R'))).toBeLessThan(1e-6);
    expect(Math.abs(num('CRDOT_T'))).toBeLessThan(1e-6);
  });

  it('exports then parses back to the same state and covariance', () => {
    const cov = new StateCovariance(covMatrix(), CovarianceFrame.RIC);
    const parsed = CdmParser.parse(CdmExporter.export(makeEvent({ primaryCovariance: cov, probabilityOfCollision: 2.5e-4 })));

    expect(parsed.relativeData.MISS_DISTANCE).toBeCloseTo(1.5, 9);
    expect(parsed.relativeData.RELATIVE_VELOCITY_T).toBeCloseTo(-1.25, 9);
    expect(parsed.relativeData.COLLISION_PROBABILITY).toBeCloseTo(2.5e-4, 12);
    expect(parsed.object1Data.CT_R).toBeCloseTo(21e-6, 12);
    expect(parsed.object1Data.CNDOT_NDOT).toBeCloseTo(66e-6, 12);
    expect(parsed.object1Data.Y).toBe(7000);
    expect(parsed.object2Data.CR_R).toBeUndefined();
  });
});

describe('CdmExporter structure', () => {
  it('emits only KEY = value lines or single blank separators between six sections', () => {
    const cov = new StateCovariance(covMatrix(), CovarianceFrame.RIC);
    const text = CdmExporter.export(makeEvent({ primaryCovariance: cov, secondaryCovariance: cov }));
    const lines = text.split('\n');

    for (const l of lines) {
      expect(l === '' || (/^[A-Z0-9_]+ = \S/u).test(l)).toBe(true);
    }
    const sections = text.split('\n\n');

    expect(sections).toHaveLength(6);
    expect(sections[0]).toMatch(/^CCSDS_CDM_VERS = /u);
    expect(sections[1]).toMatch(/^TCA = /u);
    expect(sections[2]).toMatch(/^OBJECT = OBJECT1\n/u);
    expect(sections[4]).toMatch(/^OBJECT = OBJECT2\n/u);
    expect(sections[3]).toMatch(/\nCR_R = /u);
    expect(sections[5]).toMatch(/\nCR_R = /u);
  });

  it('writes screening X, Y and Z independently', () => {
    const only = (sv: Record<string, unknown>): Map<string, string[]> =>
      lineMap(CdmExporter.export(makeEvent({ screenVolume: sv as never })));
    const x = only({ x: 1 });
    const y = only({ y: 1 });
    const z = only({ z: 1 });

    expect([x.has('SCREEN_VOLUME_X'), x.has('SCREEN_VOLUME_Y'), x.has('SCREEN_VOLUME_Z')]).toEqual([true, false, false]);
    expect([y.has('SCREEN_VOLUME_X'), y.has('SCREEN_VOLUME_Y'), y.has('SCREEN_VOLUME_Z')]).toEqual([false, true, false]);
    expect([z.has('SCREEN_VOLUME_X'), z.has('SCREEN_VOLUME_Y'), z.has('SCREEN_VOLUME_Z')]).toEqual([false, false, true]);
  });
});
