import { ParseError } from '../../errors';
import { InterpolatorType } from '../../objects/InterpolatorType';
import { OemParser } from '../OemParser';
import type { OemMetadata } from '../OemTypes';

const meta = (over: Record<string, string | null> = {}): string[] => {
  const d: [string, string][] = [
    ['OBJECT_NAME', 'SAT'], ['OBJECT_ID', '2024-001A'], ['CENTER_NAME', 'EARTH'], ['REF_FRAME', 'EME2000'],
    ['TIME_SYSTEM', 'UTC'], ['START_TIME', '2024-01-01T00:00:00'], ['STOP_TIME', '2024-01-01T00:10:00'],
  ];
  const out: string[] = ['META_START'];

  for (const [k, v] of d) {
    if (over[k] !== null) {
      out.push(`${k} = ${over[k] ?? v}`);
    }
  }
  for (const [k, v] of Object.entries(over)) {
    if (!d.some(([dk]) => dk === k) && v !== null) {
      out.push(`${k} = ${v}`);
    }
  }
  out.push('META_STOP');

  return out;
};

const row = (epoch: string, n = 1): string => `${epoch} ${6878 + n} ${n * 2} ${n * 3} ${n * 0.5} ${7.5 + n} ${n * 0.25}`;
const iso = (d: Date): string => d.toISOString();

const parseOne = (metaOver: Record<string, string | null>, ...data: string[]) =>
  OemParser.parse(['CCSDS_OEM_VERS = 2.0', ...meta(metaOver), ...data].join('\n'));

const parseError = (text: string): ParseError => {
  try {
    OemParser.parse(text);
  } catch (e) {
    expect(e).toBeInstanceOf(ParseError);
    expect((e as ParseError).format).toBe('OEM');

    return e as ParseError;
  }
  throw new Error('expected ParseError');
};

describe('OemParser header', () => {
  it('collects header keys and trimmed comments up to the first META_START only', () => {
    const r = OemParser.parse([
      'CCSDS_OEM_VERS = 2.0', 'COMMENT   first  ', 'CREATION_DATE = 2024-01-01T00:00:00', 'ORIGINATOR = ME=YOU', 'COMMENT second',
      ...meta(), row('2024-01-01T00:00:00'), 'LATE_KEY = nope',
    ].join('\n'));

    expect(r.header.CCSDS_OEM_VERS).toBe('2.0');
    expect(r.header.CREATION_DATE).toBe('2024-01-01T00:00:00');
    expect(r.header.ORIGINATOR).toBe('ME=YOU');
    expect(r.header.COMMENT).toEqual(['first', 'second']);
    expect((r.header as unknown as Record<string, string>).LATE_KEY).toBeUndefined();
    expect((r.header as unknown as Record<string, string>).OBJECT_NAME).toBeUndefined();
  });

  it('omits COMMENT when the header has none and ignores lines without =', () => {
    const r = OemParser.parse(['stray', 'CCSDS_OEM_VERS = 2.0', ...meta(), row('2024-01-01T00:00:00')].join('\r\n\r\n'));

    expect(r.header).toStrictEqual({ CCSDS_OEM_VERS: '2.0' });
  });

  it('throws when there are no data blocks', () => {
    expect(parseError('CCSDS_OEM_VERS = 2.0\nORIGINATOR = X').message).toBe('OEM file contains no data blocks');
  });
});

describe('OemParser metadata', () => {
  it('stores metadata as strings, INTERPOLATION_DEGREE as an integer, comments and user-defined keys without prefix', () => {
    const text = [
      'CCSDS_OEM_VERS = 2.0', 'META_START', 'COMMENT  meta note ', 'OBJECT_NAME = SAT', 'noequals',
      'TIME_SYSTEM = UTC', 'INTERPOLATION = HERMITE', 'INTERPOLATION_DEGREE = 7.9', 'USER_DEFINED_FOO = bar', 'USER_DEFINED_BAZ = 1',
      'META_STOP', row('2024-01-01T00:00:00'),
    ].join('\n');
    const m = OemParser.parse(text).dataBlocks[0].metadata;

    expect(m.OBJECT_NAME).toBe('SAT');
    expect(m.INTERPOLATION).toBe('HERMITE');
    expect(m.INTERPOLATION_DEGREE).toBe(7);
    expect(m.COMMENT).toEqual(['meta note']);
    expect(m.USER_DEFINED).toEqual({ FOO: 'bar', BAZ: '1' });
    expect((m as unknown as Record<string, unknown>).USER_DEFINED_FOO).toBeUndefined();
  });

  it('omits COMMENT and USER_DEFINED when absent', () => {
    const m = parseOne({}, row('2024-01-01T00:00:00')).dataBlocks[0].metadata;

    expect(m).not.toHaveProperty('COMMENT');
    expect(m).not.toHaveProperty('USER_DEFINED');
  });

  it('metadata and comments do not leak from one block to the next', () => {
    const text = [
      'CCSDS_OEM_VERS = 2.0',
      'META_START', 'COMMENT one', 'OBJECT_NAME = A', 'USER_DEFINED_X = 1', 'META_STOP', row('2024-01-01T00:00:00'),
      'META_START', 'OBJECT_NAME = B', 'META_STOP', row('2024-01-01T00:01:00'),
    ].join('\n');
    const r = OemParser.parse(text);

    expect(r.dataBlocks).toHaveLength(2);
    expect(r.dataBlocks[0].metadata.OBJECT_NAME).toBe('A');
    expect(r.dataBlocks[1].metadata.OBJECT_NAME).toBe('B');
    expect(r.dataBlocks[1].metadata).not.toHaveProperty('COMMENT');
    expect(r.dataBlocks[1].metadata).not.toHaveProperty('USER_DEFINED');
    expect(r.dataBlocks[0].ephemeris).toHaveLength(1);
    expect(r.dataBlocks[1].ephemeris).toHaveLength(1);
  });

  it('getRecommendedInterpolator maps each INTERPOLATION value, case-insensitively, defaulting to Lagrange', () => {
    const t = (i?: string) => OemParser.getRecommendedInterpolator({ INTERPOLATION: i } as OemMetadata);

    expect(t('lagrange')).toBe(InterpolatorType.LAGRANGE);
    expect(t('Hermite')).toBe(InterpolatorType.CUBIC_SPLINE);
    expect(t('CHEBYSHEV')).toBe(InterpolatorType.CHEBYSHEV);
    expect(t('LINEAR')).toBe(InterpolatorType.LAGRANGE);
    expect(t(undefined)).toBe(InterpolatorType.LAGRANGE);
    expect(InterpolatorType.CUBIC_SPLINE).not.toBe(InterpolatorType.LAGRANGE);
    expect(InterpolatorType.CHEBYSHEV).not.toBe(InterpolatorType.LAGRANGE);
  });

  it('getInterpolationOrder defaults to 10 but keeps zero', () => {
    expect(OemParser.getInterpolationOrder({} as OemMetadata)).toBe(10);
    expect(OemParser.getInterpolationOrder({ INTERPOLATION_DEGREE: 0 } as OemMetadata)).toBe(0);
    expect(OemParser.getInterpolationOrder({ INTERPOLATION_DEGREE: 5 } as OemMetadata)).toBe(5);
  });
});

describe('OemParser data lines and markers', () => {
  it('reads state vectors in km and km/s, ignoring extra acceleration columns', () => {
    const r = parseOne({}, '2024-01-01T00:00:00.500 1.5 -2.5 3.5 -0.125 0.25 0.5 9 9 9');
    const s = r.dataBlocks[0].ephemeris[0];

    expect(iso(s.epoch.toDateTime())).toBe('2024-01-01T00:00:00.500Z');
    expect([s.position.x, s.position.y, s.position.z]).toEqual([1.5, -2.5, 3.5]);
    expect([s.velocity.x, s.velocity.y, s.velocity.z]).toEqual([-0.125, 0.25, 0.5]);
  });

  it('skips short, non-numeric and bad-epoch lines but keeps good ones in order', () => {
    const r = parseOne(
      {},
      row('2024-01-01T00:00:00', 1),
      '2024-01-01T00:01:00 1 2 3 4 5',
      '2024-01-01T00:02:00 1 2 3 4 5 abc',
      '2024-01-01T00:03:00 1 2 3 4 5 Infinity',
      'garbage 1 2 3 4 5 6',
      '2024-13-45T00:04:00 1 2 3 4 5 6',
      row('2024-01-01T00:05:00', 2),
    );
    const eph = r.dataBlocks[0].ephemeris;

    expect(eph.map((s) => s.position.x)).toEqual([6879, 6880]);
    expect(iso(eph[1].epoch.toDateTime())).toBe('2024-01-01T00:05:00.000Z');
  });

  it('accepts a zero value and an exponent-format value in a data line', () => {
    const s = parseOne({}, '2024-01-01T00:00:00 0 1.5e3 -2E-2 0 0 0').dataBlocks[0].ephemeris[0];

    expect([s.position.x, s.position.y, s.position.z]).toEqual([0, 1500, -0.02]);
  });

  it('ignores COMMENT lines in the data section and lines before the first META_STOP', () => {
    const text = ['CCSDS_OEM_VERS = 2.0', row('2023-01-01T00:00:00'), ...meta(), 'COMMENT in data', row('2024-01-01T00:00:00')].join('\n');

    expect(OemParser.parse(text).dataBlocks[0].ephemeris).toHaveLength(1);
  });

  it('honours optional DATA_START/DATA_STOP and EPHEMERIS_DATA_BLOCK markers', () => {
    const text = [
      'CCSDS_OEM_VERS = 2.0', ...meta(), 'DATA_START', row('2024-01-01T00:00:00', 1), 'DATA_STOP', row('2024-01-01T00:01:00', 2),
      'EPHEMERIS_DATA_BLOCK_START', row('2024-01-01T00:02:00', 3), 'EPHEMERIS_DATA_BLOCK_STOP', row('2024-01-01T00:03:00', 4),
      'ephemeris_data_blockxstart', row('2024-01-01T00:04:00', 5),
    ].join('\n');
    const eph = OemParser.parse(text).dataBlocks[0].ephemeris;

    expect(eph.map((s) => s.position.x)).toEqual([6879, 6881, 6883]);
  });

  it('DATA_START before any block does not open a data section', () => {
    const text = ['CCSDS_OEM_VERS = 2.0', 'DATA_START', row('2024-01-01T00:00:00'), ...meta(), row('2024-01-01T00:01:00')].join('\n');

    expect(OemParser.parse(text).dataBlocks[0].ephemeris).toHaveLength(1);
  });

  it('metadata lookalike markers with extra text are not markers', () => {
    const text = ['CCSDS_OEM_VERS = 2.0', ...meta(), 'META_START_X', row('2024-01-01T00:00:00')].join('\n');

    expect(OemParser.parse(text).dataBlocks).toHaveLength(1);
  });
});

describe('OemParser epochs and time systems', () => {
  const epochOf = (timeSystem: string | null, epoch: string): string =>
    iso(parseOne({ TIME_SYSTEM: timeSystem }, `${epoch} 1 2 3 4 5 6`).dataBlocks[0].ephemeris[0].epoch.toDateTime());

  it('reads UTC by default (no TIME_SYSTEM) and explicit UTC unchanged', () => {
    expect(epochOf(null, '2024-01-01T00:00:00')).toBe('2024-01-01T00:00:00.000Z');
    expect(epochOf('utc', '2024-06-15T12:34:56.789')).toBe('2024-06-15T12:34:56.789Z');
  });

  it('converts TAI, GPS, TT and TDB to UTC with 37 leap seconds in 2024', () => {
    expect(epochOf('TAI', '2024-01-01T00:00:37')).toBe('2024-01-01T00:00:00.000Z');
    expect(epochOf('gps', '2024-01-01T00:00:18')).toBe('2024-01-01T00:00:00.000Z');
    expect(epochOf('TT', '2024-01-01T00:01:09.184')).toBe('2024-01-01T00:00:00.000Z');
    expect(epochOf(' TDB ', '2024-01-01T00:01:09.184')).toBe('2024-01-01T00:00:00.000Z');
  });

  it('accepts day-of-year epochs and a trailing Z in either case', () => {
    expect(epochOf('UTC', '2024-032T12:30:15.5')).toBe('2024-02-01T12:30:15.500Z');
    expect(epochOf('UTC', '2024-001T00:00:00')).toBe('2024-01-01T00:00:00.000Z');
    expect(epochOf('UTC', '2024-366T23:59:59')).toBe('2024-12-31T23:59:59.000Z');
    expect(epochOf('UTC', '2024-01-01T00:00:00Z')).toBe('2024-01-01T00:00:00.000Z');
    expect(epochOf('UTC', '2024-01-01T00:00:00z')).toBe('2024-01-01T00:00:00.000Z');
  });

  it('accepts a date-only epoch', () => {
    expect(epochOf('UTC', '2024-03-04')).toBe('2024-03-04T00:00:00.000Z');
  });

  it.each(['2024/01/01T00:00:00', '24-01-01T00:00:00', '2024-01-01T00:00', '2024-1-1T00:00:00', 'x2024-01-01T00:00:00', '2024-01-01T00:00:00Zjunk'])(
    'rejects malformed epoch %s (line skipped)',
    (e) => {
      const r = parseOne({}, `${e} 1 2 3 4 5 6`, row('2024-01-01T00:00:00'));

      expect(r.dataBlocks[0].ephemeris).toHaveLength(1);
    },
  );

  it('rejects an unsupported TIME_SYSTEM at META_STOP with the offered list', () => {
    const e = parseError(['CCSDS_OEM_VERS = 2.0', ...meta({ TIME_SYSTEM: 'MET' }), row('2024-01-01T00:00:00')].join('\n'));

    expect(e.message).toBe('Unsupported OEM TIME_SYSTEM "MET"; use UTC, TAI, TT, TDB or GPS');
  });
});

describe('OemParser covariance', () => {
  const tri = (): string[] => ['1', '2 3', '4 5 6', '7 8 9 10', '11 12 13 14 15', '16 17 18 19 20 21'];
  const withCov = (lines: string[], metaOver: Record<string, string | null> = {}): string =>
    ['CCSDS_OEM_VERS = 2.0', ...meta(metaOver), row('2024-01-01T00:00:00'), ...lines].join('\n');

  it('reads a covariance block with epoch, frame and the 21 terms in order', () => {
    const r = OemParser.parse(withCov(['COVARIANCE_START', 'EPOCH = 2024-01-01T00:05:00', 'COV_REF_FRAME = RTN', ...tri(), 'COVARIANCE_STOP']));
    const cov = r.dataBlocks[0].covariance;

    expect(cov).toHaveLength(1);
    expect(iso(cov![0].epoch)).toBe('2024-01-01T00:05:00.000Z');
    expect(cov![0].refFrame).toBe('RTN');
    expect(cov![0].values).toEqual(Array.from({ length: 21 }, (_, i) => i + 1));
  });

  it('accepts terms spread over several lines, several matrices, and omits refFrame when not given', () => {
    const r = OemParser.parse(withCov([
      'COVARIANCE_START',
      'EPOCH = 2024-01-01T00:05:00', '1 2 3 4 5 6 7 8 9 10 11', '12 13 14 15 16 17 18 19 20 21',
      'EPOCH = 2024-01-01T00:06:00', 'COV_REF_FRAME = TNW', ...tri(),
      'COVARIANCE_STOP',
    ]));
    const cov = r.dataBlocks[0].covariance!;

    expect(cov).toHaveLength(2);
    expect(cov[0]).not.toHaveProperty('refFrame');
    expect(cov[0].values[20]).toBe(21);
    expect(cov[1].refFrame).toBe('TNW');
    expect(iso(cov[1].epoch)).toBe('2024-01-01T00:06:00.000Z');
  });

  it('a COV_REF_FRAME from one matrix does not carry into the next', () => {
    const r = OemParser.parse(withCov([
      'COVARIANCE_START', 'EPOCH = 2024-01-01T00:05:00', 'COV_REF_FRAME = RTN', ...tri(),
      'EPOCH = 2024-01-01T00:06:00', ...tri(), 'COVARIANCE_STOP',
    ]));

    expect(r.dataBlocks[0].covariance![0].refFrame).toBe('RTN');
    expect(r.dataBlocks[0].covariance![1]).not.toHaveProperty('refFrame');
  });

  it('omits covariance when the block has none and ignores COMMENT lines inside it', () => {
    expect(parseOne({}, row('2024-01-01T00:00:00')).dataBlocks[0]).not.toHaveProperty('covariance');
    const r = OemParser.parse(withCov(['COVARIANCE_START', 'COMMENT c', 'EPOCH = 2024-01-01T00:05:00', ...tri(), 'COVARIANCE_STOP']));

    expect(r.dataBlocks[0].covariance).toHaveLength(1);
  });

  it('does not read data lines while in a covariance section and resumes none afterwards', () => {
    const r = OemParser.parse(withCov(['COVARIANCE_START', 'EPOCH = 2024-01-01T00:05:00', ...tri(), 'COVARIANCE_STOP', row('2024-01-01T00:09:00', 7)]));

    expect(r.dataBlocks[0].ephemeris).toHaveLength(1);
  });

  it('rejects a non-numeric covariance line quoting it', () => {
    const e = parseError(withCov(['COVARIANCE_START', 'EPOCH = 2024-01-01T00:05:00', '1 two 3', 'COVARIANCE_STOP']));

    expect(e.message).toBe('Malformed OEM covariance line: "1 two 3"');
  });

  it('rejects a non-finite covariance value', () => {
    expect(parseError(withCov(['COVARIANCE_START', 'EPOCH = 2024-01-01T00:05:00', 'Infinity', 'COVARIANCE_STOP'])).message)
      .toMatch(/Malformed OEM covariance line/u);
  });

  it('rejects a matrix with no EPOCH', () => {
    expect(parseError(withCov(['COVARIANCE_START', ...tri(), 'COVARIANCE_STOP'])).message).toBe('OEM covariance matrix has no EPOCH');
  });

  it('rejects a partial matrix at COVARIANCE_STOP and at the next EPOCH, reporting the term count', () => {
    expect(parseError(withCov(['COVARIANCE_START', 'EPOCH = 2024-01-01T00:05:00', '1 2 3', 'COVARIANCE_STOP'])).message)
      .toBe('OEM covariance matrix has 3 of 21 lower-triangular terms');
    expect(parseError(withCov(['COVARIANCE_START', 'EPOCH = 2024-01-01T00:05:00', '1 2', 'EPOCH = 2024-01-01T00:06:00', ...tri(), 'COVARIANCE_STOP'])).message)
      .toBe('OEM covariance matrix has 2 of 21 lower-triangular terms');
  });

  it('rejects a malformed covariance EPOCH quoting the text', () => {
    expect(parseError(withCov(['COVARIANCE_START', 'EPOCH = not-a-date', ...tri(), 'COVARIANCE_STOP'])).message)
      .toBe('Malformed OEM epoch: "not-a-date"');
  });

  it('applies the block TIME_SYSTEM to covariance epochs', () => {
    const r = OemParser.parse(withCov(['COVARIANCE_START', 'EPOCH = 2024-01-01T00:00:37', ...tri(), 'COVARIANCE_STOP'], { TIME_SYSTEM: 'TAI' }));

    expect(iso(r.dataBlocks[0].covariance![0].epoch)).toBe('2024-01-01T00:00:00.000Z');
  });

  it('a covariance start resets leftovers from an earlier unfinished section', () => {
    const r = OemParser.parse(withCov([
      'COVARIANCE_START', 'EPOCH = 2024-01-01T00:05:00', 'COVARIANCE_STOP'.replace('STOP', 'STOP'),
      'COVARIANCE_START', 'EPOCH = 2024-01-01T00:06:00', ...tri(), 'COVARIANCE_STOP',
    ]));

    expect(iso(r.dataBlocks[0].covariance![0].epoch)).toBe('2024-01-01T00:06:00.000Z');
  });

  it('keeps covariance with the block it appeared in', () => {
    const text = [
      'CCSDS_OEM_VERS = 2.0', ...meta(), row('2024-01-01T00:00:00'),
      'COVARIANCE_START', 'EPOCH = 2024-01-01T00:05:00', ...tri(), 'COVARIANCE_STOP',
      ...meta({ OBJECT_NAME: 'B' }), row('2024-01-01T00:00:00'),
    ].join('\n');
    const r = OemParser.parse(text);

    expect(r.dataBlocks[0].covariance).toHaveLength(1);
    expect(r.dataBlocks[1]).not.toHaveProperty('covariance');
  });
});
