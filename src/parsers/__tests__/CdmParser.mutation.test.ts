import { ParseError } from '../../errors';
import { CdmParser } from '../CdmParser';

const baseLines = (over: Record<string, string | null> = {}): string => {
  const defaults: [string, string][] = [
    ['CCSDS_CDM_VERS', '1.0'],
    ['CREATION_DATE', '2025-01-19T12:00:00.000'],
    ['ORIGINATOR', 'TEST'],
    ['TCA', '2025-01-20T15:30:45.123'],
    ['MISS_DISTANCE', '500'],
  ];
  const lines: string[] = [];

  for (const [k, v] of defaults) {
    const o = over[k];

    if (o === undefined) {
      lines.push(`${k} = ${v}`);
    } else if (o !== null) {
      lines.push(`${k} = ${o}`);
    }
  }

  return lines.join('\n');
};

const objectBlock = (id: 'OBJECT1' | 'OBJECT2', meta: string[] = [], data: string[] = [], skipState: string[] = []): string => {
  const base: Record<string, string> = id === 'OBJECT1'
    ? { X: '6878.137', Y: '1.5', Z: '2.5', X_DOT: '0.5', Y_DOT: '7.612', Z_DOT: '0.25' }
    : { X: '6879.137', Y: '3.5', Z: '4.5', X_DOT: '0.75', Y_DOT: '7.5', Z_DOT: '0.125' };
  const state = Object.entries(base).filter(([k]) => !skipState.includes(k)).map(([k, v]) => `${k} = ${v}`);
  const num = id === 'OBJECT1' ? '1' : '2';

  return [
    `OBJECT = ${id}`,
    `OBJECT_DESIGNATOR = 1000${num}`,
    ...meta,
    `OBJECT = ${id}`,
    ...state,
    ...data,
  ].join('\n');
};

const cdm = (opts: { rel?: string[]; over?: Record<string, string | null>; o1?: string; o2?: string } = {}): string => [
  baseLines(opts.over),
  ...(opts.rel ?? []),
  opts.o1 ?? objectBlock('OBJECT1'),
  opts.o2 ?? objectBlock('OBJECT2'),
].join('\n');

const failure = (text: string): ParseError => {
  try {
    CdmParser.parse(text);
  } catch (e) {
    expect(e).toBeInstanceOf(ParseError);
    expect((e as ParseError).format).toBe('CDM');

    return e as ParseError;
  }
  throw new Error('expected ParseError');
};

describe('CdmParser header and required fields', () => {
  it('parses header fields including optional MESSAGE_FOR/ID', () => {
    const r = CdmParser.parse(`${cdm()}\nMESSAGE_FOR = SAT-A\nMESSAGE_ID = M-1`);

    expect(r.header).toEqual({
      CCSDS_CDM_VERS: '1.0',
      CREATION_DATE: '2025-01-19T12:00:00.000',
      ORIGINATOR: 'TEST',
      MESSAGE_FOR: 'SAT-A',
      MESSAGE_ID: 'M-1',
    });
    expect(r.relativeData.TCA).toBe('2025-01-20T15:30:45.123');
  });

  it('reports every missing mandatory header field, in order, in one error', () => {
    const e = failure(cdm({ over: { CCSDS_CDM_VERS: null, CREATION_DATE: null, ORIGINATOR: null } }));

    expect(e.message).toBe('CDM validation failed: Missing CCSDS_CDM_VERS, Missing CREATION_DATE, Missing ORIGINATOR');
  });

  it.each([
    ['CCSDS_CDM_VERS', 'CDM validation failed: Missing CCSDS_CDM_VERS'],
    ['CREATION_DATE', 'CDM validation failed: Missing CREATION_DATE'],
    ['ORIGINATOR', 'CDM validation failed: Missing ORIGINATOR'],
  ])('missing %s alone', (key, message) => {
    expect(failure(cdm({ over: { [key]: null } })).message).toBe(message);
  });

  it('requires TCA and MISS_DISTANCE', () => {
    expect(failure(cdm({ over: { TCA: null } })).message).toBe('Missing required TCA field');
    expect(failure(cdm({ over: { MISS_DISTANCE: null } })).message).toBe('Missing required MISS_DISTANCE field');
  });

  it('a non-numeric MISS_DISTANCE is reported as missing', () => {
    expect(failure(cdm({ over: { MISS_DISTANCE: 'far' } })).message).toBe('CDM validation failed: Missing MISS_DISTANCE');
  });

  it('accepts MISS_DISTANCE of zero', () => {
    expect(CdmParser.parse(cdm({ over: { MISS_DISTANCE: '0' } })).relativeData.MISS_DISTANCE).toBe(0);
  });

  it('requires each object designator by name', () => {
    const noDes = (id: 'OBJECT1' | 'OBJECT2') => objectBlock(id).replace(/OBJECT_DESIGNATOR = .*\n/u, '');

    expect(failure(cdm({ o1: noDes('OBJECT1') })).message).toBe('Missing required OBJECT1_OBJECT_DESIGNATOR field');
    expect(failure(cdm({ o2: noDes('OBJECT2') })).message).toBe('Missing required OBJECT2_OBJECT_DESIGNATOR field');
  });

  it.each(['X', 'Y', 'Z', 'X_DOT', 'Y_DOT', 'Z_DOT'])('requires state component %s for each object', (k) => {
    expect(failure(cdm({ o1: objectBlock('OBJECT1', [], [], [k]) })).message).toBe('Missing required state vector fields for OBJECT1');
    expect(failure(cdm({ o2: objectBlock('OBJECT2', [], [], [k]) })).message).toBe('Missing required state vector fields for OBJECT2');
  });

  it('accepts a state vector whose components are all zero', () => {
    const zero = ['OBJECT = OBJECT1', 'OBJECT_DESIGNATOR = 1', 'OBJECT = OBJECT1', 'X = 0', 'Y = 0', 'Z = 0', 'X_DOT = 0', 'Y_DOT = 0', 'Z_DOT = 0'].join('\n');
    const r = CdmParser.parse(cdm({ o1: zero }));

    expect(r.object1Data.X).toBe(0);
    expect(r.object1Data.Z_DOT).toBe(0);
  });

  it('ignores COMMENT lines (also indented) even when they contain =', () => {
    const r = CdmParser.parse(`COMMENT ORIGINATOR = FAKE\n   COMMENT TCA = bogus\n${cdm()}`);

    expect(r.header.ORIGINATOR).toBe('TEST');
    expect(r.relativeData.TCA).toBe('2025-01-20T15:30:45.123');
  });

  it('keeps values that merely end in COMMENT and ignores lines with no equals sign', () => {
    const r = CdmParser.parse(`junk line\n${cdm()}\nMESSAGE_FOR = THE COMMENT`);

    expect(r.header.MESSAGE_FOR).toBe('THE COMMENT');
  });

  it('accepts CRLF line endings', () => {
    const r = CdmParser.parse(cdm().replace(/\n/gu, '\r\n'));

    expect(r.object2Data.Y_DOT).toBe(7.5);
  });
});

describe('CdmParser unit conversion', () => {
  it('reads untagged relative lengths and speeds in metres and m/s', () => {
    const r = CdmParser.parse(cdm({
      over: { MISS_DISTANCE: '1500' },
      rel: [
        'RELATIVE_SPEED = 14200', 'RELATIVE_POSITION_R = 100', 'RELATIVE_POSITION_T = -300', 'RELATIVE_POSITION_N = 350',
        'RELATIVE_VELOCITY_R = 1500', 'RELATIVE_VELOCITY_T = 12000', 'RELATIVE_VELOCITY_N = -7000',
        'SCREEN_VOLUME_X = 2000', 'SCREEN_VOLUME_Y = 4000', 'SCREEN_VOLUME_Z = 6000',
      ],
    }));
    const d = r.relativeData;

    expect(d.MISS_DISTANCE).toBeCloseTo(1.5, 12);
    expect(d.RELATIVE_SPEED).toBeCloseTo(14.2, 12);
    expect(d.RELATIVE_POSITION_R).toBeCloseTo(0.1, 12);
    expect(d.RELATIVE_POSITION_T).toBeCloseTo(-0.3, 12);
    expect(d.RELATIVE_POSITION_N).toBeCloseTo(0.35, 12);
    expect(d.RELATIVE_VELOCITY_R).toBeCloseTo(1.5, 12);
    expect(d.RELATIVE_VELOCITY_T).toBeCloseTo(12, 12);
    expect(d.RELATIVE_VELOCITY_N).toBeCloseTo(-7, 12);
    expect(d.SCREEN_VOLUME_X).toBeCloseTo(2, 12);
    expect(d.SCREEN_VOLUME_Y).toBeCloseTo(4, 12);
    expect(d.SCREEN_VOLUME_Z).toBeCloseTo(6, 12);
  });

  it('honours explicit km tags without scaling, tolerating case and spaces', () => {
    const r = CdmParser.parse(cdm({
      over: { MISS_DISTANCE: '1.5 [ KM ]' },
      rel: ['RELATIVE_SPEED = 14.2 [km/s]', 'RELATIVE_POSITION_R = 0.1 [Km]', 'RELATIVE_VELOCITY_R = 1.5 [ km / s ]'],
    }));

    expect(r.relativeData.MISS_DISTANCE).toBe(1.5);
    expect(r.relativeData.RELATIVE_SPEED).toBe(14.2);
    expect(r.relativeData.RELATIVE_POSITION_R).toBe(0.1);
    expect(r.relativeData.RELATIVE_VELOCITY_R).toBe(1.5);
  });

  it('honours an explicit [m] tag', () => {
    expect(CdmParser.parse(cdm({ over: { MISS_DISTANCE: '2500 [m]' } })).relativeData.MISS_DISTANCE).toBeCloseTo(2.5, 12);
  });

  it('reads untagged state vector in km and km/s, and a [m] tagged X in metres', () => {
    const r = CdmParser.parse(cdm({ o1: objectBlock('OBJECT1').replace('X = 6878.137', 'X = 6878137 [m]') }));

    expect(r.object1Data.X).toBeCloseTo(6878.137, 9);
    expect(r.object1Data.Y).toBe(1.5);
    expect(r.object1Data.Z).toBe(2.5);
    expect(r.object1Data.X_DOT).toBe(0.5);
    expect(r.object1Data.Y_DOT).toBe(7.612);
    expect(r.object1Data.Z_DOT).toBe(0.25);
  });

  it('converts covariance terms from m**2, m**2/s, m**2/s**2 to km units, untagged', () => {
    const terms: Record<string, number> = {
      CR_R: 1, CT_R: 2, CT_T: 3, CN_R: 4, CN_T: 5, CN_N: 6,
      CRDOT_R: 7, CRDOT_T: 8, CRDOT_N: 9, CRDOT_RDOT: 10,
      CTDOT_R: 11, CTDOT_T: 12, CTDOT_N: 13, CTDOT_RDOT: 14, CTDOT_TDOT: 15,
      CNDOT_R: 16, CNDOT_T: 17, CNDOT_N: 18, CNDOT_RDOT: 19, CNDOT_TDOT: 20, CNDOT_NDOT: 21,
    };
    const data = Object.entries(terms).map(([k, v]) => `${k} = ${v * 1e6}`);
    const r = CdmParser.parse(cdm({ o1: objectBlock('OBJECT1', [], data) }));
    const d = r.object1Data as unknown as Record<string, number>;

    for (const [k, v] of Object.entries(terms)) {
      expect(d[k]).toBeCloseTo(v, 9);
    }
  });

  it('honours km**2 tagged covariance without scaling', () => {
    const r = CdmParser.parse(cdm({ o1: objectBlock('OBJECT1', [], ['CR_R = 1.0E-06 [km**2]', 'CRDOT_T = 2e-9 [km**2/s]', 'CNDOT_NDOT = 3e-12 [km**2/s**2]']) }));

    expect(r.object1Data.CR_R).toBeCloseTo(1e-6, 15);
    expect(r.object1Data.CRDOT_T).toBeCloseTo(2e-9, 18);
    expect(r.object1Data.CNDOT_NDOT).toBeCloseTo(3e-12, 21);
  });

  it.each([
    ['MISS_DISTANCE', '5 [km/s]', 'Unexpected unit [km/s] for MISS_DISTANCE; CCSDS 508.0-B-1 gives [m]'],
    ['MISS_DISTANCE', '5 [m**2]', 'Unexpected unit [m**2] for MISS_DISTANCE; CCSDS 508.0-B-1 gives [m]'],
    ['MISS_DISTANCE', '5 [furlong]', 'Unexpected unit [furlong] for MISS_DISTANCE; CCSDS 508.0-B-1 gives [m]'],
  ])('rejects %s tagged %s', (key, value, message) => {
    expect(failure(cdm({ over: { [key]: value } })).message).toBe(message);
  });

  it('rejects a velocity covariance with a position-covariance tag', () => {
    const e = failure(cdm({ o1: objectBlock('OBJECT1', [], ['CRDOT_R = 1 [m**2]']) }));

    expect(e.message).toBe('Unexpected unit [m**2] for OBJECT1_CRDOT_R; CCSDS 508.0-B-1 gives [m**2/s]');
  });

  it('rejects a covariance tagged as a length and a speed tagged as a length', () => {
    expect(failure(cdm({ rel: ['RELATIVE_SPEED = 1 [m]'] })).message).toMatch(/Unexpected unit \[m\] for RELATIVE_SPEED/u);
    expect(failure(cdm({ o2: objectBlock('OBJECT2', [], ['CR_R = 1 [m]']) })).message)
      .toBe('Unexpected unit [m] for OBJECT2_CR_R; CCSDS 508.0-B-1 gives [m**2]');
  });

  it('treats a non-numeric value as absent for optional scaled fields', () => {
    const r = CdmParser.parse(cdm({ rel: ['RELATIVE_SPEED = n/a'] }));

    expect(r.relativeData.RELATIVE_SPEED).toBeUndefined();
  });
});

describe('CdmParser optional fields and object separation', () => {
  it('reads relative optional fields', () => {
    const r = CdmParser.parse(cdm({
      rel: [
        'COLLISION_PROBABILITY = 1.5E-05', 'COLLISION_PROBABILITY_METHOD = CHAN-2D',
        'START_SCREEN_PERIOD = 2025-01-20T00:00:00', 'STOP_SCREEN_PERIOD = 2025-01-21T00:00:00',
        'SCREEN_VOLUME_FRAME = RTN', 'SCREEN_VOLUME_SHAPE = BOX',
        'SCREEN_ENTRY_TIME = 2025-01-20T15:00:00', 'SCREEN_EXIT_TIME = 2025-01-20T16:00:00',
      ],
    }));
    const d = r.relativeData;

    expect(d.COLLISION_PROBABILITY).toBe(1.5e-5);
    expect(d.COLLISION_PROBABILITY_METHOD).toBe('CHAN-2D');
    expect(d.START_SCREEN_PERIOD).toBe('2025-01-20T00:00:00');
    expect(d.STOP_SCREEN_PERIOD).toBe('2025-01-21T00:00:00');
    expect(d.SCREEN_VOLUME_FRAME).toBe('RTN');
    expect(d.SCREEN_VOLUME_SHAPE).toBe('BOX');
    expect(d.SCREEN_ENTRY_TIME).toBe('2025-01-20T15:00:00');
    expect(d.SCREEN_EXIT_TIME).toBe('2025-01-20T16:00:00');
  });

  it('a collision probability of zero is kept, a malformed one is dropped', () => {
    expect(CdmParser.parse(cdm({ rel: ['COLLISION_PROBABILITY = 0'] })).relativeData.COLLISION_PROBABILITY).toBe(0);
    expect(CdmParser.parse(cdm({ rel: ['COLLISION_PROBABILITY = 1,5E-05x'] })).relativeData.COLLISION_PROBABILITY).toBeUndefined();
    expect(CdmParser.parse(cdm({ rel: ['COLLISION_PROBABILITY = abc'] })).relativeData.COLLISION_PROBABILITY).toBeUndefined();
  });

  it('absent optional fields stay undefined', () => {
    const r = CdmParser.parse(cdm());

    expect(r.relativeData.RELATIVE_SPEED).toBeUndefined();
    expect(r.relativeData.SCREEN_VOLUME_X).toBeUndefined();
    expect(r.object1Metadata.CATALOG_NAME).toBeUndefined();
    expect(r.object1Data.MASS).toBeUndefined();
    expect(r.object1Data.CR_R).toBeUndefined();
    expect(r.header.MESSAGE_ID).toBeUndefined();
  });

  const metaFor = (n: string): string[] => [
    `CATALOG_NAME = CAT${n}`, `OBJECT_NAME = NAME${n}`, `INTERNATIONAL_DESIGNATOR = 2000-00${n}A`, 'OBJECT_TYPE = PAYLOAD',
    `OPERATOR_CONTACT_POSITION = POS${n}`, `OPERATOR_ORGANIZATION = ORG${n}`, `OPERATOR_PHONE = PH${n}`,
    `OPERATOR_EMAIL = e${n}@x.y`, `EPHEMERIS_NAME = EPH${n}`, 'COVARIANCE_METHOD = CALCULATED', 'MANEUVERABLE = YES',
    'REF_FRAME = GCRF', 'GRAVITY_MODEL = EGM-96: 36D 36O', 'ATMOSPHERIC_MODEL = JACCHIA 70 DCA',
    'N_BODY_PERTURBATIONS = MOON, SUN', 'SOLAR_RAD_PRESSURE = YES', 'EARTH_TIDES = NO', 'INTRACK_THRUST = NO',
  ];

  it('prefixes object-specific keys per object so the two objects never mix', () => {
    const r = CdmParser.parse(cdm({
      o1: objectBlock('OBJECT1', metaFor('1'), ['MASS = 100', 'CD_AREA_OVER_MASS = 0.01', 'CR_AREA_OVER_MASS = 0.02', 'THRUST_ACCELERATION = 0', 'SEDR = 0.5', 'TIME_LASTOB_START = 2025-01-19T00:00:00', 'TIME_LASTOB_END = 2025-01-19T01:00:00']),
      o2: objectBlock('OBJECT2', metaFor('2').map((l) => l.replace('YES', 'NO')), ['MASS = 200']),
    }));
    const m1 = r.object1Metadata;
    const m2 = r.object2Metadata;

    expect(m1).toEqual({
      OBJECT: 'OBJECT1',
      OBJECT_DESIGNATOR: '10001',
      CATALOG_NAME: 'CAT1',
      OBJECT_NAME: 'NAME1',
      INTERNATIONAL_DESIGNATOR: '2000-001A',
      OBJECT_TYPE: 'PAYLOAD',
      OPERATOR_CONTACT_POSITION: 'POS1',
      OPERATOR_ORGANIZATION: 'ORG1',
      OPERATOR_PHONE: 'PH1',
      OPERATOR_EMAIL: 'e1@x.y',
      EPHEMERIS_NAME: 'EPH1',
      COVARIANCE_METHOD: 'CALCULATED',
      MANEUVERABLE: 'YES',
      REF_FRAME: 'GCRF',
      GRAVITY_MODEL: 'EGM-96: 36D 36O',
      ATMOSPHERIC_MODEL: 'JACCHIA 70 DCA',
      N_BODY_PERTURBATIONS: 'MOON, SUN',
      SOLAR_RAD_PRESSURE: 'YES',
      EARTH_TIDES: 'NO',
      INTRACK_THRUST: 'NO',
    });
    expect(m2.OBJECT_NAME).toBe('NAME2');
    expect(m2.OBJECT_DESIGNATOR).toBe('10002');
    expect(m2.MANEUVERABLE).toBe('NO');
    expect(m2.SOLAR_RAD_PRESSURE).toBe('NO');
    expect(r.object1Data.OBJECT).toBe('OBJECT1');
    expect(r.object2Data.OBJECT).toBe('OBJECT2');
    expect(r.object1Data.MASS).toBe(100);
    expect(r.object2Data.MASS).toBe(200);
    expect(r.object1Data.CD_AREA_OVER_MASS).toBe(0.01);
    expect(r.object1Data.CR_AREA_OVER_MASS).toBe(0.02);
    expect(r.object1Data.THRUST_ACCELERATION).toBe(0);
    expect(r.object1Data.SEDR).toBe(0.5);
    expect(r.object1Data.TIME_LASTOB_START).toBe('2025-01-19T00:00:00');
    expect(r.object1Data.TIME_LASTOB_END).toBe('2025-01-19T01:00:00');
    expect(r.object2Data.TIME_LASTOB_START).toBeUndefined();
    expect(r.object2Data.X).toBe(6879.137);
    expect(r.object2Data.Z_DOT).toBe(0.125);
  });

  it('does not prefix non-object keys that appear after an OBJECT line', () => {
    const text = `${objectBlock('OBJECT1')}\n${objectBlock('OBJECT2')}\nCOLLISION_PROBABILITY = 0.25\nMESSAGE_ID = LATE\n`;
    const r = CdmParser.parse(`${baseLines()}\n${text}`);

    expect(r.relativeData.COLLISION_PROBABILITY).toBe(0.25);
    expect(r.header.MESSAGE_ID).toBe('LATE');
  });

  it('keys before the first OBJECT line are not prefixed', () => {
    const r = CdmParser.parse(`X = 99\n${cdm()}`);

    expect(r.object1Data.X).toBe(6878.137);
  });
});

describe('CdmParser.validate (public)', () => {
  const good = () => CdmParser.parse(cdm());

  it('passes for a parsed CDM', () => {
    expect(() => CdmParser.validate(good())).not.toThrow();
  });

  it('collects every failure in order', () => {
    const c = good();

    c.header.CCSDS_CDM_VERS = '';
    c.header.CREATION_DATE = '';
    c.header.ORIGINATOR = '';
    c.relativeData.TCA = '';
    (c.relativeData as { MISS_DISTANCE?: number }).MISS_DISTANCE = undefined;
    c.object1Metadata.OBJECT_DESIGNATOR = '';
    c.object2Metadata.OBJECT_DESIGNATOR = '';

    try {
      CdmParser.validate(c);
      throw new Error('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(ParseError);
      expect((e as ParseError).message).toBe(
        'CDM validation failed: Missing CCSDS_CDM_VERS, Missing CREATION_DATE, Missing ORIGINATOR, Missing TCA, ' +
        'Missing MISS_DISTANCE, Missing OBJECT1 OBJECT_DESIGNATOR, Missing OBJECT2 OBJECT_DESIGNATOR',
      );
    }
  });

  it('each single failure is reported alone', () => {
    const mutate: [(c: ReturnType<typeof good>) => void, string][] = [
      [
        (c) => {
          c.relativeData.TCA = '';
        }, 'Missing TCA',
      ],
      [
        (c) => {
          c.object1Metadata.OBJECT_DESIGNATOR = '';
        }, 'Missing OBJECT1 OBJECT_DESIGNATOR',
      ],
      [
        (c) => {
          c.object2Metadata.OBJECT_DESIGNATOR = '';
        }, 'Missing OBJECT2 OBJECT_DESIGNATOR',
      ],
    ];

    for (const [fn, msg] of mutate) {
      const c = good();

      fn(c);
      expect(() => CdmParser.validate(c)).toThrow(`CDM validation failed: ${msg}`);
    }
  });
});
