import { ParseError } from '../../errors';
import { OmmParser } from '../OmmParser';

type Overrides = Record<string, string | null>;

const baseFields: [string, string][] = [
  ['CCSDS_OMM_VERS', '3.0'],
  ['CREATION_DATE', '2024-01-15T12:00:00'],
  ['ORIGINATOR', 'TEST'],
  ['OBJECT_NAME', 'ISS'],
  ['OBJECT_ID', '1998-067A'],
  ['CENTER_NAME', 'EARTH'],
  ['REF_FRAME', 'TEME'],
  ['TIME_SYSTEM', 'UTC'],
  ['MEAN_ELEMENT_THEORY', 'SGP4'],
  ['EPOCH', '2024-01-15T10:00:00.000'],
  ['MEAN_MOTION', '15.5'],
  ['ECCENTRICITY', '0.0001'],
  ['INCLINATION', '51.6'],
  ['RA_OF_ASC_NODE', '10'],
  ['ARG_OF_PERICENTER', '20'],
  ['MEAN_ANOMALY', '30'],
];

/** Build KVN text; override value null removes the key; extra keys are appended. */
const build = (over: Overrides = {}, extra: string[] = []): string => {
  const lines: string[] = [];

  for (const [k, v] of baseFields) {
    if (k in over) {
      if (over[k] !== null) {
        lines.push(`${k} = ${over[k]}`);
      }
    } else {
      lines.push(`${k} = ${v}`);
    }
  }
  for (const [k, v] of Object.entries(over)) {
    if (!baseFields.some(([bk]) => bk === k) && v !== null) {
      lines.push(`${k} = ${v}`);
    }
  }

  return [...lines, ...extra].join('\n');
};

const expectParseError = (text: string, message: string | RegExp): ParseError => {
  try {
    OmmParser.parse(text);
  } catch (e) {
    expect(e).toBeInstanceOf(ParseError);
    expect((e as ParseError).format).toBe('OMM');
    if (typeof message === 'string') {
      expect((e as ParseError).message).toBe(message);
    } else {
      expect((e as ParseError).message).toMatch(message);
    }

    return e as ParseError;
  }
  throw new Error('expected ParseError');
};

const covLines = (skip: string[] = []): string[] => [
  'CX_X', 'CY_X', 'CY_Y', 'CZ_X', 'CZ_Y', 'CZ_Z',
  'CX_DOT_X', 'CX_DOT_Y', 'CX_DOT_Z', 'CX_DOT_X_DOT',
  'CY_DOT_X', 'CY_DOT_Y', 'CY_DOT_Z', 'CY_DOT_X_DOT', 'CY_DOT_Y_DOT',
  'CZ_DOT_X', 'CZ_DOT_Y', 'CZ_DOT_Z', 'CZ_DOT_X_DOT', 'CZ_DOT_Y_DOT', 'CZ_DOT_Z_DOT',
].filter((k) => !skip.includes(k)).map((k, i) => `${k} = ${i + 1}.5`);

describe('OmmParser.parseJson field mapping', () => {
  const json = {
    OBJECT_NAME: 'SAT',
    OBJECT_ID: '2000-001A',
    EPOCH: '2024-01-01T00:00:00',
    MEAN_MOTION: '14.5',
    ECCENTRICITY: '0.001',
    INCLINATION: '98.2',
    RA_OF_ASC_NODE: '11.1',
    ARG_OF_PERICENTER: '22.2',
    MEAN_ANOMALY: '33.3',
    EPHEMERIS_TYPE: '0',
    CLASSIFICATION_TYPE: 'U',
    NORAD_CAT_ID: '25544',
    ELEMENT_SET_NO: '999',
    REV_AT_EPOCH: '12345',
    BSTAR: '1.5e-5',
    MEAN_MOTION_DOT: '-2.5e-6',
    MEAN_MOTION_DDOT: 0,
  };

  it('fills constant header and metadata for GP data', () => {
    const r = OmmParser.parseJson(json);

    expect(r.header.CCSDS_OMM_VERS).toBe('3.0');
    expect(r.header.ORIGINATOR).toBe('CelesTrak');
    expect(new Date(r.header.CREATION_DATE).toISOString()).toBe(r.header.CREATION_DATE);
    expect(Math.abs(Date.now() - new Date(r.header.CREATION_DATE).getTime())).toBeLessThan(60000);
    expect(r.metadata).toEqual({
      OBJECT_NAME: 'SAT',
      OBJECT_ID: '2000-001A',
      CENTER_NAME: 'EARTH',
      REF_FRAME: 'TEME',
      TIME_SYSTEM: 'UTC',
      MEAN_ELEMENT_THEORY: 'SGP4',
    });
  });

  it('converts string numerics to numbers, each into its own field', () => {
    const r = OmmParser.parseJson(json);

    expect(r.meanElements).toEqual({
      EPOCH: '2024-01-01T00:00:00',
      MEAN_MOTION: 14.5,
      ECCENTRICITY: 0.001,
      INCLINATION: 98.2,
      RA_OF_ASC_NODE: 11.1,
      ARG_OF_PERICENTER: 22.2,
      MEAN_ANOMALY: 33.3,
    });
    expect(r.tleParameters).toStrictEqual({
      EPHEMERIS_TYPE: 0,
      CLASSIFICATION_TYPE: 'U',
      NORAD_CAT_ID: 25544,
      ELEMENT_SET_NO: 999,
      REV_AT_EPOCH: 12345,
      BSTAR: 1.5e-5,
      MEAN_MOTION_DOT: -2.5e-6,
      MEAN_MOTION_DDOT: 0,
    });
    expect(OmmParser.isTleCompatible(r)).toBe(true);
  });

  it('parseJsonArray maps every element in order', () => {
    const out = OmmParser.parseJsonArray([json, { ...json, OBJECT_NAME: 'B', NORAD_CAT_ID: 7 }]);

    expect(out).toHaveLength(2);
    expect(out[0].metadata.OBJECT_NAME).toBe('SAT');
    expect(out[1].metadata.OBJECT_NAME).toBe('B');
    expect(out[1].tleParameters?.NORAD_CAT_ID).toBe(7);
    expect(OmmParser.parseJsonArray([])).toEqual([]);
  });
});

describe('OmmParser.isTleCompatible', () => {
  const withTheory = (t: string) => ({ metadata: { MEAN_ELEMENT_THEORY: t } }) as never;

  it.each([['SGP', true], ['sgp4', true], ['Sgp4-Xp', true], ['DSST', false], ['USM', false], ['SGP5', false], ['', false]])('theory %s -> %s', (t, expected) => {
    expect(OmmParser.isTleCompatible(withTheory(t))).toBe(expected);
  });
});

describe('OmmParser.parse line handling', () => {
  it('accepts CRLF, blank lines and surrounding whitespace', () => {
    const text = build().split('\n').map((l) => `   ${l}  `).join('\r\n\r\n');
    const r = OmmParser.parse(text);

    expect(r.header.ORIGINATOR).toBe('TEST');
    expect(r.metadata.OBJECT_NAME).toBe('ISS');
    expect(r.meanElements.MEAN_ANOMALY).toBe(30);
  });

  it('splits on the first equals sign only and trims key and value', () => {
    const r = OmmParser.parse(build({ OBJECT_NAME: 'A=B=C' }));

    expect(r.metadata.OBJECT_NAME).toBe('A=B=C');
  });

  it('ignores lines without equals sign', () => {
    const r = OmmParser.parse(`random text without separator\n${build()}\nmore junk`);

    expect(r.header.ORIGINATOR).toBe('TEST');
  });

  it('does not treat COMMENT lines as key-values even if they contain =', () => {
    const r = OmmParser.parse(`COMMENT ORIGINATOR = FAKE\n${build()}`);

    expect(r.header.ORIGINATOR).toBe('TEST');
  });

  it('a later duplicate key overrides an earlier one', () => {
    const r = OmmParser.parse(`${build()}\nORIGINATOR = SECOND`);

    expect(r.header.ORIGINATOR).toBe('SECOND');
  });
});

describe('OmmParser comment sectioning', () => {
  const text = [
    'COMMENT h1',
    'COMMENT   h2  ',
    'CCSDS_OMM_VERS = 3.0',
    'CREATION_DATE = 2024-01-15T12:00:00',
    'ORIGINATOR = TEST',
    'COMMENT m1',
    'OBJECT_NAME = ISS',
    'OBJECT_ID = 1998-067A',
    'CENTER_NAME = EARTH',
    'REF_FRAME = TEME',
    'TIME_SYSTEM = UTC',
    'MEAN_ELEMENT_THEORY = SGP4',
    'COMMENT e1',
    'EPOCH = 2024-01-15T10:00:00',
    'MEAN_MOTION = 15.5',
    'ECCENTRICITY = 0.0001',
    'INCLINATION = 51.6',
    'RA_OF_ASC_NODE = 10',
    'ARG_OF_PERICENTER = 20',
    'MEAN_ANOMALY = 30',
    'COMMENT s1',
    'MASS = 100',
    'COMMENT t1',
    'EPHEMERIS_TYPE = 0',
    'COMMENT c1',
    'COV_REF_FRAME = TEME',
    ...covLines(),
    'COMMENT trailing',
  ].join('\n');

  it('assigns each comment to the section of the following key, trimmed', () => {
    const r = OmmParser.parse(text);

    expect(r.header.COMMENT).toEqual(['h1', 'h2']);
    expect(r.metadata.COMMENT).toEqual(['m1']);
    expect(r.meanElements.COMMENT).toEqual(['e1']);
    expect(r.spacecraftParameters?.COMMENT).toEqual(['s1']);
    expect(r.tleParameters?.COMMENT).toEqual(['t1']);
    expect(r.covarianceMatrix?.COMMENT).toEqual(['c1', 'trailing']);
  });

  it('omits COMMENT arrays when there are none', () => {
    const r = OmmParser.parse(build());

    expect(r.header).not.toHaveProperty('COMMENT');
    expect(OmmParser.parse(build({}, covLines())).covarianceMatrix).not.toHaveProperty('COMMENT');
    expect(OmmParser.parse(build({ MASS: '1', NORAD_CAT_ID: '1' }))).toMatchObject({ spacecraftParameters: { MASS: 1 } });
    expect(OmmParser.parse(build({ MASS: '1', NORAD_CAT_ID: '1' })).spacecraftParameters).not.toHaveProperty('COMMENT');
    expect(OmmParser.parse(build({ MASS: '1', NORAD_CAT_ID: '1' })).tleParameters).not.toHaveProperty('COMMENT');
    expect(r.metadata).not.toHaveProperty('COMMENT');
    expect(r.meanElements).not.toHaveProperty('COMMENT');
  });

  it.each([
    ['SOLAR_RAD_AREA = 2', 'spacecraft'],
    ['NORAD_CAT_ID = 5', 'tle'],
    ['CLASSIFICATION_TYPE = U', 'tle'],
    ['CX_X = 1', 'covariance'],
  ])('key %s switches section for preceding comment', (key, section) => {
    const extra = ['COMMENT sec', key];
    const r = OmmParser.parse(`${build()}\n${extra.join('\n')}${section === 'covariance' ? `\n${covLines(['CX_X']).join('\n')}` : ''}`);
    const holder = {
      spacecraft: r.spacecraftParameters,
      tle: r.tleParameters,
      covariance: r.covarianceMatrix,
    }[section as 'spacecraft' | 'tle' | 'covariance'];

    expect(holder?.COMMENT).toEqual(['sec']);
  });

  it('trailing comments at end go to the last section', () => {
    const r = OmmParser.parse(`${build()}\nCOMMENT tail`);

    expect(r.meanElements.COMMENT).toEqual(['tail']);
  });

  it('a keyless junk line does not flush pending comments or change section', () => {
    const r = OmmParser.parse(`CCSDS_OMM_VERS = 3.0\nCREATION_DATE = d\nORIGINATOR = T\nCOMMENT x\njunk\n${build().split('\n').slice(3).join('\n')}`);

    expect(r.header.COMMENT).toBeUndefined();
    expect(r.metadata.COMMENT).toEqual(['x']);
  });

  it('a COMMENT line is recognised after leading whitespace but a value ending in COMMENT is kept', () => {
    const r = OmmParser.parse(`   COMMENT lead\n${build({ OBJECT_NAME: 'SAT COMMENT' })}`);

    expect(r.header.COMMENT).toEqual(['lead']);
    expect(r.metadata.OBJECT_NAME).toBe('SAT COMMENT');
  });
});

describe('OmmParser required-field errors', () => {
  it.each([
    ['CCSDS_OMM_VERS', 'Missing required CCSDS_OMM_VERS field'],
    ['CREATION_DATE', 'Missing required CREATION_DATE field'],
    ['ORIGINATOR', 'Missing required ORIGINATOR field'],
    ['OBJECT_NAME', 'Missing required OBJECT_NAME field'],
    ['OBJECT_ID', 'Missing required OBJECT_ID field'],
    ['CENTER_NAME', 'Missing required CENTER_NAME field'],
    ['REF_FRAME', 'Missing required REF_FRAME field'],
    ['TIME_SYSTEM', 'Missing required TIME_SYSTEM field'],
    ['MEAN_ELEMENT_THEORY', 'Missing required MEAN_ELEMENT_THEORY field'],
    ['EPOCH', 'Missing required EPOCH field'],
    ['ECCENTRICITY', 'Missing required ECCENTRICITY field'],
    ['INCLINATION', 'Missing required INCLINATION field'],
    ['RA_OF_ASC_NODE', 'Missing required RA_OF_ASC_NODE field'],
    ['ARG_OF_PERICENTER', 'Missing required ARG_OF_PERICENTER field'],
    ['MEAN_ANOMALY', 'Missing required MEAN_ANOMALY field'],
  ])('%s absent', (key, message) => {
    expectParseError(build({ [key]: null }), message);
  });

  it.each([
    'CCSDS_OMM_VERS', 'CREATION_DATE', 'ORIGINATOR', 'OBJECT_NAME', 'OBJECT_ID', 'CENTER_NAME', 'REF_FRAME',
    'TIME_SYSTEM', 'MEAN_ELEMENT_THEORY', 'EPOCH',
  ])('%s present but empty is treated as missing', (key) => {
    expectParseError(build({ [key]: '' }), `Missing required ${key} field`);
  });

  it('requires MEAN_MOTION or SEMI_MAJOR_AXIS', () => {
    expectParseError(build({ MEAN_MOTION: null }), 'Either SEMI_MAJOR_AXIS or MEAN_MOTION must be provided');
  });

  it('rejects non-numeric required floats with the key and raw value', () => {
    expectParseError(build({ ECCENTRICITY: 'abc' }), 'Invalid numeric value for ECCENTRICITY: abc');
    expectParseError(build({ MEAN_ANOMALY: '' }), 'Invalid numeric value for MEAN_ANOMALY: ');
  });

  it('accepts zero for required floats (zero is not missing)', () => {
    const r = OmmParser.parse(build({ ECCENTRICITY: '0', INCLINATION: '0.0', RA_OF_ASC_NODE: '-0', MEAN_ANOMALY: '0' }));

    expect(r.meanElements.ECCENTRICITY).toBe(0);
    expect(r.meanElements.INCLINATION).toBe(0);
    expect(r.meanElements.MEAN_ANOMALY).toBe(0);
  });

  it.each([['1.5e-5', 1.5e-5], ['-1.25E+3', -1250], ['.5', 0.5], ['  7  ', 7]])('parses exponent/format %s', (raw, val) => {
    const r = OmmParser.parse(build({ ECCENTRICITY: raw }));

    expect(r.meanElements.ECCENTRICITY).toBe(val);
  });
});

describe('OmmParser optional sections', () => {
  it('returns no optional sections when absent', () => {
    const r = OmmParser.parse(build());

    expect(r.spacecraftParameters).toBeUndefined();
    expect(r.tleParameters).toBeUndefined();
    expect(r.covarianceMatrix).toBeUndefined();
    expect(r.userDefined).toBeUndefined();
    expect(r.meanElements.SEMI_MAJOR_AXIS).toBeUndefined();
    expect(r.meanElements.GM).toBeUndefined();
    expect(r.header.MESSAGE_ID).toBeUndefined();
    expect(r.header.CLASSIFICATION).toBeUndefined();
    expect(r.metadata.REF_FRAME_EPOCH).toBeUndefined();
  });

  it('keeps optional header and metadata fields and zero-valued mean-element extras', () => {
    const r = OmmParser.parse(build(
      { MESSAGE_ID: 'MSG-1', CLASSIFICATION: 'UNCLASSIFIED', REF_FRAME_EPOCH: '2000-01-01T00:00:00', SEMI_MAJOR_AXIS: '0', GM: '0' },
    ));

    expect(r.header.MESSAGE_ID).toBe('MSG-1');
    expect(r.header.CLASSIFICATION).toBe('UNCLASSIFIED');
    expect(r.metadata.REF_FRAME_EPOCH).toBe('2000-01-01T00:00:00');
    expect(r.meanElements.SEMI_MAJOR_AXIS).toBe(0);
    expect(r.meanElements.GM).toBe(0);
    expect(r.meanElements.MEAN_MOTION).toBe(15.5);
  });

  it('accepts SEMI_MAJOR_AXIS without MEAN_MOTION for non-SGP theory', () => {
    const r = OmmParser.parse(build({ MEAN_MOTION: null, SEMI_MAJOR_AXIS: '7000.5', MEAN_ELEMENT_THEORY: 'DSST', REF_FRAME: 'ICRF' }));

    expect(r.meanElements.SEMI_MAJOR_AXIS).toBe(7000.5);
    expect(r.meanElements.MEAN_MOTION).toBeUndefined();
  });

  it('an unparseable optional float is treated as absent', () => {
    const r = OmmParser.parse(build({ GM: 'xyz', MASS: 'n/a' }));

    expect(r.meanElements.GM).toBeUndefined();
    expect(r.spacecraftParameters).toBeUndefined();
  });

  it('spacecraft: each field maps independently and zero is kept', () => {
    const r = OmmParser.parse(build({ MASS: '0', SOLAR_RAD_AREA: '1.5', SOLAR_RAD_COEFF: '2.5', DRAG_AREA: '3.5', DRAG_COEFF: '0' }));

    expect(r.spacecraftParameters).toStrictEqual({
      MASS: 0, SOLAR_RAD_AREA: 1.5, SOLAR_RAD_COEFF: 2.5, DRAG_AREA: 3.5, DRAG_COEFF: 0,
    });
  });

  it.each([
    ['MASS', 'MASS'], ['SOLAR_RAD_AREA', 'SOLAR_RAD_AREA'], ['SOLAR_RAD_COEFF', 'SOLAR_RAD_COEFF'],
    ['DRAG_AREA', 'DRAG_AREA'], ['DRAG_COEFF', 'DRAG_COEFF'],
  ])('spacecraft section exists with only %s', (k) => {
    const r = OmmParser.parse(build({ [k]: '4' }));

    expect(r.spacecraftParameters).toStrictEqual({ [k]: 4 });
  });

  it('spacecraft section exists with only a comment', () => {
    const r = OmmParser.parse(build({}, ['COMMENT s', 'MASS = abc']));

    // MASS=abc is not numeric so section values are empty, but comment keeps it present
    expect(r.spacecraftParameters).toStrictEqual({ COMMENT: ['s'] });
  });

  it('tle: every field maps independently, integers truncate, zero kept', () => {
    const r = OmmParser.parse(build({
      EPHEMERIS_TYPE: '0', CLASSIFICATION_TYPE: 'U', NORAD_CAT_ID: '25544.9', ELEMENT_SET_NO: '999',
      REV_AT_EPOCH: '0', BSTAR: '1.1606e-4', BTERM: '0.25', MEAN_MOTION_DOT: '-2.1e-5', MEAN_MOTION_DDOT: '0',
      AGOM: '0.01',
    }));

    expect(r.tleParameters).toStrictEqual({
      EPHEMERIS_TYPE: 0,
      CLASSIFICATION_TYPE: 'U',
      NORAD_CAT_ID: 25544,
      ELEMENT_SET_NO: 999,
      REV_AT_EPOCH: 0,
      BSTAR: 1.1606e-4,
      BTERM: 0.25,
      MEAN_MOTION_DOT: -2.1e-5,
      MEAN_MOTION_DDOT: 0,
      AGOM: 0.01,
    });
  });

  it.each([
    ['EPHEMERIS_TYPE', '2', 2], ['CLASSIFICATION_TYPE', 'S', 'S'], ['NORAD_CAT_ID', '42', 42],
    ['ELEMENT_SET_NO', '17', 17], ['REV_AT_EPOCH', '88', 88], ['BSTAR', '3e-3', 3e-3], ['BTERM', '1', 1],
    ['MEAN_MOTION_DOT', '1e-7', 1e-7], ['MEAN_MOTION_DDOT', '2e-9', 2e-9], ['AGOM', '5', 5],
  ])('tle section exists with only %s', (k, raw, val) => {
    const r = OmmParser.parse(build({ [k]: raw }));

    expect(r.tleParameters).toStrictEqual({ [k]: val });
  });

  it('tle section exists with only a comment', () => {
    const r = OmmParser.parse(build({}, ['COMMENT t', 'NORAD_CAT_ID = x']));

    expect(r.tleParameters).toStrictEqual({ COMMENT: ['t'] });
  });

  it('collects USER_DEFINED_ keys only', () => {
    const r = OmmParser.parse(build({ USER_DEFINED_FOO: 'bar', USER_DEFINED_X: '1', NOT_USER_DEFINED_Y: '2' }));

    expect(r.userDefined).toEqual({ USER_DEFINED_FOO: 'bar', USER_DEFINED_X: '1' });
  });

  it('a key containing but not starting with USER_DEFINED_ is not collected', () => {
    const r = OmmParser.parse(build({ XUSER_DEFINED_A: '1' }));

    expect(r.userDefined).toBeUndefined();
  });
});

describe('OmmParser covariance', () => {
  it('parses a complete matrix with every field distinct', () => {
    const r = OmmParser.parse(build({ COV_REF_FRAME: 'RTN' }, covLines()));
    const cov = r.covarianceMatrix as unknown as Record<string, unknown>;
    const keys = [
      'CX_X', 'CY_X', 'CY_Y', 'CZ_X', 'CZ_Y', 'CZ_Z',
      'CX_DOT_X', 'CX_DOT_Y', 'CX_DOT_Z', 'CX_DOT_X_DOT',
      'CY_DOT_X', 'CY_DOT_Y', 'CY_DOT_Z', 'CY_DOT_X_DOT', 'CY_DOT_Y_DOT',
      'CZ_DOT_X', 'CZ_DOT_Y', 'CZ_DOT_Z', 'CZ_DOT_X_DOT', 'CZ_DOT_Y_DOT', 'CZ_DOT_Z_DOT',
    ];

    keys.forEach((k, i) => {
      expect(cov[k]).toBe(i + 1.5);
    });
    expect(r.covarianceMatrix?.COV_REF_FRAME).toBe('RTN');
  });

  it('omits COV_REF_FRAME when absent', () => {
    const r = OmmParser.parse(build({}, covLines()));

    expect(r.covarianceMatrix).not.toHaveProperty('COV_REF_FRAME');
  });

  it('accepts a matrix of zeros', () => {
    const zeros = covLines().map((l) => l.replace(/[=].*$/u, '= 0'));
    const r = OmmParser.parse(build({}, zeros));

    expect(r.covarianceMatrix?.CX_X).toBe(0);
    expect(r.covarianceMatrix?.CZ_DOT_Z_DOT).toBe(0);
  });

  it('rejects an incomplete matrix and names all missing keys in order', () => {
    expectParseError(
      build({}, covLines(['CZ_Z', 'CY_DOT_Y_DOT'])),
      'OMM validation failed: Incomplete covariance matrix: missing CZ_Z, CY_DOT_Y_DOT',
    );
  });

  it('rejects a matrix with only CX_X', () => {
    expectParseError(build({}, ['CX_X = 1']), /Incomplete covariance matrix: missing CY_X, CY_Y, CZ_X/u);
  });

  it('rejects a matrix missing only the last element', () => {
    expectParseError(build({}, covLines(['CZ_DOT_Z_DOT'])), /missing CZ_DOT_Z_DOT$/u);
  });

  it('no covariance when CX_X is absent even if other terms are present', () => {
    const r = OmmParser.parse(build({}, ['CY_X = 1']));

    expect(r.covarianceMatrix).toBeUndefined();
  });
});

describe('OmmParser validation rules', () => {
  it('SGP/SGP4 require MEAN_MOTION', () => {
    for (const t of ['SGP', 'SGP4', 'sgp4']) {
      expectParseError(
        build({ MEAN_MOTION: null, SEMI_MAJOR_AXIS: '7000', MEAN_ELEMENT_THEORY: t }),
        'OMM validation failed: MEAN_MOTION is required when MEAN_ELEMENT_THEORY is SGP/SGP4',
      );
    }
  });

  it('SGP4-XP and other theories do not require MEAN_MOTION', () => {
    const xp = OmmParser.parse(build({ MEAN_MOTION: null, SEMI_MAJOR_AXIS: '7000', MEAN_ELEMENT_THEORY: 'SGP4-XP' }));

    expect(xp.meanElements.SEMI_MAJOR_AXIS).toBe(7000);
    const dsst = OmmParser.parse(build({ MEAN_MOTION: null, SEMI_MAJOR_AXIS: '7000', MEAN_ELEMENT_THEORY: 'DSST' }));

    expect(dsst.meanElements.SEMI_MAJOR_AXIS).toBe(7000);
  });

  it.each(['SGP', 'SGP4', 'SGP4-XP', 'sgp4-xp'])('%s requires EARTH/TEME/UTC', (t) => {
    expectParseError(
      build({ MEAN_ELEMENT_THEORY: t, CENTER_NAME: 'MARS' }),
      'OMM validation failed: CENTER_NAME must be EARTH for SGP/SGP4/SGP4-XP mean element theory',
    );
    expectParseError(
      build({ MEAN_ELEMENT_THEORY: t, REF_FRAME: 'ICRF' }),
      'OMM validation failed: REF_FRAME must be TEME for SGP/SGP4/SGP4-XP mean element theory',
    );
    expectParseError(
      build({ MEAN_ELEMENT_THEORY: t, TIME_SYSTEM: 'TAI' }),
      'OMM validation failed: TIME_SYSTEM must be UTC for SGP/SGP4/SGP4-XP mean element theory',
    );
  });

  it('joins several errors with comma-space', () => {
    expectParseError(
      build({ CENTER_NAME: 'MARS', REF_FRAME: 'ICRF', TIME_SYSTEM: 'TAI' }),
      'OMM validation failed: CENTER_NAME must be EARTH for SGP/SGP4/SGP4-XP mean element theory, ' +
      'REF_FRAME must be TEME for SGP/SGP4/SGP4-XP mean element theory, ' +
      'TIME_SYSTEM must be UTC for SGP/SGP4/SGP4-XP mean element theory',
    );
  });

  it('other theories may use any center, frame and time system', () => {
    const r = OmmParser.parse(build({ MEAN_ELEMENT_THEORY: 'DSST', CENTER_NAME: 'MARS', REF_FRAME: 'ICRF', TIME_SYSTEM: 'TAI' }));

    expect(r.metadata.CENTER_NAME).toBe('MARS');
  });

  it('frame comparison is case sensitive', () => {
    expectParseError(build({ REF_FRAME: 'teme' }), /REF_FRAME must be TEME/u);
  });
});
