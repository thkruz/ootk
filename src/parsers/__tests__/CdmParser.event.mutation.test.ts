import { ParseError } from '../../errors';
import { CdmParser } from '../CdmParser';

type Kv = Record<string, string>;

const HEADER = [
  'CCSDS_CDM_VERS = 1.0',
  'CREATION_DATE = 2025-01-19T12:00:00.000',
  'ORIGINATOR = TEST',
].join('\n');

const REL_BASE = ['TCA = 2025-01-20T15:30:45.123', 'MISS_DISTANCE = 500'];

// Primary at (7000,0,0) moving +y: R=+x, T=+y, N=+z exactly.
const S1: Kv = { X: '7000', Y: '0', Z: '0', X_DOT: '0', Y_DOT: '7.5', Z_DOT: '0' };
// Secondary offset by (1, 10, 5) km; velocity difference (0.1, 0.1, 0.2) km/s in R, T, N.
const S2: Kv = { X: '7001', Y: '10', Z: '5', X_DOT: '0.1', Y_DOT: '7.6', Z_DOT: '0.2' };

const block = (id: string, state: Kv, meta: string[] = [], data: string[] = []): string => [
  `OBJECT = ${id}`,
  `OBJECT_DESIGNATOR = ${id === 'OBJECT1' ? '111' : '222'}`,
  ...meta,
  `OBJECT = ${id}`,
  ...Object.entries(state).map(([k, v]) => `${k} = ${v} [km${k.endsWith('DOT') ? '/s' : ''}]`),
  ...data,
].join('\n');

const build = (rel: string[] = [], o1: string = block('OBJECT1', S1), o2: string = block('OBJECT2', S2)): string =>
  [HEADER, ...REL_BASE, ...rel, o1, o2].join('\n');

const event = (text: string) => CdmParser.toConjunctionEvent(CdmParser.parse(text));

describe('CdmParser.toConjunctionEvent: pass-through fields', () => {
  it('copies names, designators, maneuverability, ephemeris names, PC and miss distance', () => {
    const e = event(build(
      ['MISS_DISTANCE = 0.75 [km]', 'COLLISION_PROBABILITY = 2.5E-04'],
      block('OBJECT1', S1, ['OBJECT_NAME = ALPHA', 'INTERNATIONAL_DESIGNATOR = 1998-067A', 'MANEUVERABLE = YES', 'EPHEMERIS_NAME = EPH-A']),
      block('OBJECT2', S2, ['OBJECT_NAME = BETA', 'INTERNATIONAL_DESIGNATOR = 2009-005B', 'MANEUVERABLE = NO', 'EPHEMERIS_NAME = NONE']),
    ));

    expect(e.primaryName).toBe('ALPHA');
    expect(e.secondaryName).toBe('BETA');
    expect(e.primaryDesignator).toBe('111');
    expect(e.secondaryDesignator).toBe('222');
    expect(e.primaryInternationalDesignator).toBe('1998-067A');
    expect(e.secondaryInternationalDesignator).toBe('2009-005B');
    expect(e.primaryManeuverable).toBe('YES');
    expect(e.secondaryManeuverable).toBe('NO');
    expect(e.primaryEphemerisName).toBe('EPH-A');
    expect(e.secondaryEphemerisName).toBe('NONE');
    expect(e.probabilityOfCollision).toBe(2.5e-4);
    expect(e.missDistance).toBeCloseTo(0.75, 12);
  });

  it('parses TCA into the epoch and puts it on both states', () => {
    const e = event(build());
    const iso = e.tca.toDateTime().toISOString();

    expect(iso).toBe('2025-01-20T15:30:45.123Z');
    expect(e.primaryState.epoch.posix).toBe(e.tca.posix);
    expect(e.secondaryState.epoch.posix).toBe(e.tca.posix);
  });

  it('builds states from the object state vectors (EME2000 default)', () => {
    const e = event(build());

    expect([...e.primaryState.position.toArray()]).toEqual([7000, 0, 0]);
    expect([...e.primaryState.velocity.toArray()]).toEqual([0, 7.5, 0]);
    expect([...e.secondaryState.position.toArray()]).toEqual([7001, 10, 5]);
    expect([...e.secondaryState.velocity.toArray()]).toEqual([0.1, 7.6, 0.2]);
  });
});

describe('CdmParser.toConjunctionEvent: relative position and velocity source', () => {
  const REL_FULL = [
    'RELATIVE_POSITION_R = 0.1 [m]', 'RELATIVE_POSITION_T = 0.2 [m]', 'RELATIVE_POSITION_N = 0.3 [m]',
    'RELATIVE_VELOCITY_R = 4 [m/s]', 'RELATIVE_VELOCITY_T = 5 [m/s]', 'RELATIVE_VELOCITY_N = 6 [m/s]',
    'RELATIVE_SPEED = 1000 [m/s]',
  ];

  it('uses all CDM relative components when present, with km conversion', () => {
    const e = event(build(REL_FULL));

    expect(e.radialDistance).toBeCloseTo(1e-4, 12);
    expect(e.intrackDistance).toBeCloseTo(2e-4, 12);
    expect(e.crosstrackDistance).toBeCloseTo(3e-4, 12);
    expect(e.radialVelocity).toBeCloseTo(0.004, 12);
    expect(e.intrackVelocity).toBeCloseTo(0.005, 12);
    expect(e.crosstrackVelocity).toBeCloseTo(0.006, 12);
    expect(e.relativeVelocity).toBeCloseTo(1, 12);
  });

  it('keeps zero-valued CDM relative components (zero is not missing)', () => {
    const e = event(build([
      'RELATIVE_POSITION_R = 0', 'RELATIVE_POSITION_T = 0', 'RELATIVE_POSITION_N = 0',
      'RELATIVE_VELOCITY_R = 0', 'RELATIVE_VELOCITY_T = 0', 'RELATIVE_VELOCITY_N = 0',
    ]));

    expect(e.radialDistance).toBe(0);
    expect(e.intrackDistance).toBe(0);
    expect(e.crosstrackDistance).toBe(0);
    expect(e.radialVelocity).toBe(0);
    expect(e.intrackVelocity).toBe(0);
    expect(e.crosstrackVelocity).toBe(0);
  });

  it('computes the position from the states when no relative position is given (R,T,N = 1,10,5)', () => {
    const e = event(build());

    expect(e.radialDistance).toBeCloseTo(1, 9);
    expect(e.intrackDistance).toBeCloseTo(10, 9);
    expect(e.crosstrackDistance).toBeCloseTo(5, 9);
    expect(e.radialVelocity).toBeDefined();
    expect(e.intrackVelocity).toBeDefined();
    expect(e.crosstrackVelocity).toBeDefined();
  });

  it('computes relative velocity as the inertial velocity difference rotated into RTN (0.1, 0.1, 0.2)', () => {
    const e = event(build());

    expect(e.radialVelocity).toBeCloseTo(0.1, 9);
    expect(e.intrackVelocity).toBeCloseTo(0.1, 9);
    expect(e.crosstrackVelocity).toBeCloseTo(0.2, 9);
  });

  it.each([
    ['R', 'RELATIVE_POSITION_R'],
    ['T', 'RELATIVE_POSITION_T'],
    ['N', 'RELATIVE_POSITION_N'],
  ])('falls back to computed position and velocity when RELATIVE_POSITION_%s is missing', (_n, drop) => {
    const rel = REL_FULL.filter((l) => !l.startsWith(drop));
    const e = event(build(rel));

    expect(e.radialDistance).toBeCloseTo(1, 9);
    expect(e.intrackDistance).toBeCloseTo(10, 9);
    expect(e.crosstrackDistance).toBeCloseTo(5, 9);
    // computed (not the CDM 0.004) velocities
    expect(e.radialVelocity).toBeCloseTo(0.1, 9);
  });

  it.each([
    ['R', 'RELATIVE_VELOCITY_R'],
    ['T', 'RELATIVE_VELOCITY_T'],
    ['N', 'RELATIVE_VELOCITY_N'],
  ])('uses CDM position but leaves velocity undefined when RELATIVE_VELOCITY_%s is missing', (_n, drop) => {
    const rel = REL_FULL.filter((l) => !l.startsWith(drop));
    const e = event(build(rel));

    expect(e.radialDistance).toBeCloseTo(1e-4, 12);
    expect(e.intrackDistance).toBeCloseTo(2e-4, 12);
    expect(e.crosstrackDistance).toBeCloseTo(3e-4, 12);
    expect(e.radialVelocity).toBeUndefined();
    expect(e.intrackVelocity).toBeUndefined();
    expect(e.crosstrackVelocity).toBeUndefined();
  });

  it('derives relativeVelocity from the relative state when RELATIVE_SPEED is absent', () => {
    const e = event(build());

    expect(e.relativeVelocity).toBeCloseTo(Math.sqrt(0.06), 9);
  });

  it('keeps RELATIVE_SPEED of zero rather than computing it', () => {
    expect(event(build(['RELATIVE_SPEED = 0'])).relativeVelocity).toBe(0);
  });
});

describe('CdmParser.toConjunctionEvent: screening volume', () => {
  it('is undefined when no screen field is present', () => {
    expect(event(build()).screenVolume).toBeUndefined();
  });

  it.each([
    ['START_SCREEN_PERIOD', '2025-01-20T00:00:00.000'],
    ['STOP_SCREEN_PERIOD', '2025-01-21T00:00:00.000'],
    ['SCREEN_VOLUME_FRAME', 'RTN'],
    ['SCREEN_VOLUME_SHAPE', 'BOX'],
    ['SCREEN_VOLUME_X', '2'],
    ['SCREEN_VOLUME_Y', '3'],
    ['SCREEN_VOLUME_Z', '4'],
    ['SCREEN_ENTRY_TIME', '2025-01-20T15:00:00.000'],
    ['SCREEN_EXIT_TIME', '2025-01-20T16:00:00.000'],
  ])('is defined when only %s is present', (key, value) => {
    const sv = event(build([`${key} = ${value}`])).screenVolume;

    expect(sv).toBeDefined();
    const defined = Object.entries(sv!).filter(([, v]) => v !== undefined);

    expect(defined).toHaveLength(1);
  });

  it('maps every field to its own property', () => {
    const sv = event(build([
      'START_SCREEN_PERIOD = 2025-01-20T00:00:00.000', 'STOP_SCREEN_PERIOD = 2025-01-21T00:00:00.000',
      'SCREEN_VOLUME_FRAME = TVN', 'SCREEN_VOLUME_SHAPE = ELLIPSOID',
      'SCREEN_VOLUME_X = 2', 'SCREEN_VOLUME_Y = 3', 'SCREEN_VOLUME_Z = 4',
      'SCREEN_ENTRY_TIME = 2025-01-20T15:00:00.000', 'SCREEN_EXIT_TIME = 2025-01-20T16:00:00.000',
    ])).screenVolume;

    expect(sv).toEqual({
      startScreenPeriod: '2025-01-20T00:00:00.000',
      stopScreenPeriod: '2025-01-21T00:00:00.000',
      frame: 'TVN',
      shape: 'ELLIPSOID',
      x: 0.002,
      y: 0.003,
      z: 0.004,
      entryTime: '2025-01-20T15:00:00.000',
      exitTime: '2025-01-20T16:00:00.000',
    });
  });
});

describe('CdmParser.toConjunctionEvent: covariance', () => {
  // [m**2] default units; 1e6 m**2 = 1 km**2
  const cov = (v: [number, number, number], extra: string[] = []): string[] => [`CR_R = ${v[0]}`, `CT_T = ${v[1]}`, `CN_N = ${v[2]}`, ...extra];

  it('has no covariance at all when neither object supplies one', () => {
    const e = event(build());

    expect(e.combinedCovariance).toBeUndefined();
    expect(e.primaryCovariance).toBeUndefined();
    expect(e.secondaryCovariance).toBeUndefined();
  });

  it('keeps only the primary covariance when just OBJECT1 has one', () => {
    const e = event(build([], block('OBJECT1', S1, [], cov([1e6, 4e6, 9e6])), block('OBJECT2', S2)));

    expect(e.primaryCovariance).toBeDefined();
    expect(e.secondaryCovariance).toBeUndefined();
    expect(e.combinedCovariance).toBeUndefined();
    const m = e.primaryCovariance!.matrix.elements;

    expect([m[0][0], m[1][1], m[2][2]]).toEqual([1, 4, 9]);
  });

  it('keeps only the secondary covariance when just OBJECT2 has one', () => {
    const e = event(build([], block('OBJECT1', S1), block('OBJECT2', S2, [], cov([1e6, 4e6, 9e6]))));

    expect(e.primaryCovariance).toBeUndefined();
    expect(e.secondaryCovariance).toBeDefined();
    expect(e.combinedCovariance).toBeUndefined();
  });

  it.each(['CR_R', 'CT_T', 'CN_N'])('treats the covariance as absent when %s is missing', (drop) => {
    const lines = cov([1e6, 4e6, 9e6]).filter((l) => !l.startsWith(drop));
    const e = event(build([], block('OBJECT1', S1, [], lines), block('OBJECT2', S2, [], cov([1e6, 1e6, 1e6]))));

    expect(e.primaryCovariance).toBeUndefined();
    expect(e.combinedCovariance).toBeUndefined();
    expect(e.secondaryCovariance).toBeDefined();
  });

  it('accepts zero-valued diagonal terms', () => {
    const e = event(build([], block('OBJECT1', S1, [], cov([0, 0, 0])), block('OBJECT2', S2)));

    expect(e.primaryCovariance).toBeDefined();
  });

  it('places the lower-triangle terms symmetrically in rows R,T,N,Rdot,Tdot,Ndot', () => {
    const e = event(build([], block('OBJECT1', S1, [], [
      'CR_R = 1e6', 'CT_R = 2e6', 'CT_T = 3e6', 'CN_R = 4e6', 'CN_T = 5e6', 'CN_N = 6e6',
      'CRDOT_R = 7e6', 'CRDOT_T = 8e6', 'CRDOT_N = 9e6', 'CRDOT_RDOT = 10e6',
      'CTDOT_R = 11e6', 'CTDOT_T = 12e6', 'CTDOT_N = 13e6', 'CTDOT_RDOT = 14e6', 'CTDOT_TDOT = 15e6',
      'CNDOT_R = 16e6', 'CNDOT_T = 17e6', 'CNDOT_N = 18e6', 'CNDOT_RDOT = 19e6', 'CNDOT_TDOT = 20e6', 'CNDOT_NDOT = 21e6',
    ])));
    const m = e.primaryCovariance!.matrix.elements;
    let k = 1;

    for (let i = 0; i < 6; i++) {
      for (let j = 0; j <= i; j++) {
        expect(m[i][j]).toBeCloseTo(k, 9);
        expect(m[j][i]).toBeCloseTo(k, 9);
        k++;
      }
    }
  });

  it('treats omitted lower-triangle terms as zero', () => {
    const e = event(build([], block('OBJECT1', S1, [], cov([1e6, 1e6, 1e6], ['CRDOT_RDOT = 3e6'])), block('OBJECT2', S2)));
    const m = e.primaryCovariance!.matrix.elements;

    expect(m[3][3]).toBeCloseTo(3, 9);
    expect(m[3][0]).toBe(0);
    expect(m[5][5]).toBe(0);
    expect(m[1][0]).toBe(0);
  });

  it('with parallel RTN frames, combined = C1 + C2 (diagonals add)', () => {
    const e = event(build(
      [],
      block('OBJECT1', S1, [], cov([1e6, 2e6, 3e6], ['CRDOT_RDOT = 1e6'])),
      block('OBJECT2', S2, [], cov([4e6, 5e6, 6e6], ['CRDOT_RDOT = 2e6'])),
    ));
    const m = e.combinedCovariance!.matrix.elements;

    // frames differ only by the tiny offset, so rotation is near identity
    expect(m[0][0]).toBeCloseTo(5, 2);
    expect(m[1][1]).toBeCloseTo(7, 2);
    expect(m[2][2]).toBeCloseTo(9, 2);
    expect(m[3][3]).toBeCloseTo(3, 2);
    expect(e.primaryCovariance!.matrix.elements[0][0]).toBeCloseTo(1, 9);
    expect(e.secondaryCovariance!.matrix.elements[0][0]).toBeCloseTo(4, 9);
  });

  it('rotates OBJECT2 into OBJECT1 RTN: a 90 degree phase swaps R and T variances, and the velocity block too', () => {
    // Object 2 at (0,7000,0) moving -x: R2 = +y, T2 = -x, N2 = +z.
    const o2: Kv = { X: '0', Y: '7000', Z: '0', X_DOT: '-7.5', Y_DOT: '0', Z_DOT: '0' };
    const e = event(build(
      [],
      block('OBJECT1', S1, [], cov([1e6, 2e6, 3e6], ['CRDOT_RDOT = 1e6', 'CTDOT_TDOT = 1e6', 'CNDOT_NDOT = 1e6'])),
      block('OBJECT2', o2, [], cov([10e6, 20e6, 30e6], ['CRDOT_RDOT = 40e6', 'CTDOT_TDOT = 50e6', 'CNDOT_NDOT = 60e6'])),
    ));
    const m = e.combinedCovariance!.matrix.elements;

    // R2 = +y = T1 and T2 = -x = -R1, so var_R1 gets var_T2, var_T1 gets var_R2
    expect(m[0][0]).toBeCloseTo(1 + 20, 9);
    expect(m[1][1]).toBeCloseTo(2 + 10, 9);
    expect(m[2][2]).toBeCloseTo(3 + 30, 9);
    expect(m[3][3]).toBeCloseTo(1 + 50, 9);
    expect(m[4][4]).toBeCloseTo(1 + 40, 9);
    expect(m[5][5]).toBeCloseTo(1 + 60, 9);
    expect(m[0][1]).toBeCloseTo(0, 9);
  });
});

describe('CdmParser.toConjunctionEvent: REF_FRAME', () => {
  const withFrame = (f1: string | null, f2: string | null = null): string => build(
    [],
    block('OBJECT1', S1, f1 === null ? [] : [`REF_FRAME = ${f1}`]),
    block('OBJECT2', S2, f2 === null ? [] : [`REF_FRAME = ${f2}`]),
  );

  it.each(['EME2000', 'eme2000', 'J2000', 'GCRF', 'gcrf', 'ICRF', ' icrf '])('uses %s states unrotated', (frame) => {
    const e = event(withFrame(frame, frame));

    expect([...e.primaryState.position.toArray()]).toEqual([7000, 0, 0]);
    expect([...e.secondaryState.velocity.toArray()]).toEqual([0.1, 7.6, 0.2]);
  });

  it('rotates ITRF (case-insensitive, any ITRF suffix) states into J2000, preserving the norm', () => {
    for (const f of ['ITRF', 'itrf2000', 'ITRF-93']) {
      const e = event(withFrame(f, 'EME2000'));
      const p = e.primaryState.position;

      expect(p.magnitude()).toBeCloseTo(7000, 6);
      // at 15:30 UTC the Earth-fixed x axis is far from the J2000 x axis
      expect(Math.hypot(p.x - 7000, p.y, p.z)).toBeGreaterThan(850);
      expect([...e.secondaryState.position.toArray()]).toEqual([7001, 10, 5]);
    }
  });

  it('rotates ITRF about the pole: the z component changes little, x-y rotates by GMST', () => {
    const p = event(withFrame('ITRF')).primaryState.position;
    // GMST at 2025-01-20T15:30:45 UTC: 0h UT GMST on Jan 20 is about 7.95 h (6.70 h on Jan 1 + 19 x 3.94 min),
    // plus 15.5125 h x 1.0027379 = 15.555 h, total 23.50 h = 352.6 deg. The J2000 angle of the ITRF x axis is +GMST.
    const ang = (Math.atan2(p.y, p.x) * 180) / Math.PI;

    expect(ang).toBeGreaterThan(-7.7);
    expect(ang).toBeLessThan(-7.1);
    expect(Math.abs(p.z)).toBeLessThan(35);
  });

  it('rotates TEME states into J2000 by a small precession and nutation angle only', () => {
    const e = event(withFrame('TEME', 'TEME'));
    const p = e.primaryState.position;
    const diff = Math.hypot(p.x - 7000, p.y, p.z);

    expect(p.magnitude()).toBeCloseTo(7000, 6);
    // TEME to J2000 in 2025 is about 25 years of precession (~0.35 deg): 7000 km * 0.0061 rad ~ 40 km
    expect(diff).toBeGreaterThan(20);
    expect(diff).toBeLessThan(80);
  });

  it('tolerates padding and case in a hand-built REF_FRAME', () => {
    const parsed = CdmParser.parse(withFrame(null, null));
    const padded = { ...parsed, object1Metadata: { ...parsed.object1Metadata, REF_FRAME: '  gcrf  ' } };

    expect([...CdmParser.toConjunctionEvent(padded).primaryState.position.toArray()]).toEqual([7000, 0, 0]);
  });

  it('rejects an unsupported REF_FRAME naming the frame and the object', () => {
    let err: unknown;

    try {
      event(withFrame('MARS', null));
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ParseError);
    expect((err as ParseError).message).toContain('Unsupported CDM REF_FRAME "MARS" for OBJECT1');
    expect((err as ParseError).format).toBe('CDM');
  });

  it('rejects the second object\'s unsupported frame', () => {
    expect(() => event(withFrame(null, 'RTN'))).toThrow(/REF_FRAME "RTN" for OBJECT2/u);
  });
});

describe('CdmParser key-value text edge cases', () => {
  const nameOf = (line: string): string | undefined =>
    CdmParser.parse(build([], block('OBJECT1', S1, [line]), block('OBJECT2', S2))).object1Metadata.OBJECT_NAME;

  it('strips only a trailing bracket tag from a text value', () => {
    expect(nameOf('OBJECT_NAME = SAT [abc]')).toBe('SAT');
    expect(nameOf('OBJECT_NAME = SAT[abc]')).toBe('SAT');
    expect(nameOf('OBJECT_NAME = A [b] c')).toBe('A [b] c');
  });

  it('reads a unit tag that touches the number and ignores a tag that is not trailing', () => {
    const r = CdmParser.parse(build(['MISS_DISTANCE = 5[km]']));

    expect(r.relativeData.MISS_DISTANCE).toBe(5);
    // "2 [km] x" has no trailing tag and is not a number, so the value is rejected
    expect(() => CdmParser.parse(build(['MISS_DISTANCE = 2 [km] x']))).toThrow(/Missing MISS_DISTANCE/u);
  });

  it('does not treat text after the closing bracket as a unit tag', () => {
    expect(nameOf('OBJECT_NAME = A [b]c')).toBe('A [b]c');
    expect(() => CdmParser.parse(build(['MISS_DISTANCE = 2 [km]x']))).toThrow(/Missing MISS_DISTANCE/u);
  });

  it('rejects an unknown unit tag rather than producing NaN', () => {
    expect(() => CdmParser.parse(build(['MISS_DISTANCE = 5 [furlong]']))).toThrow(ParseError);
    expect(() => CdmParser.parse(build(['MISS_DISTANCE = 5 [furlong]']))).toThrow(/Unexpected unit \[furlong\] for MISS_DISTANCE/u);
  });
});
