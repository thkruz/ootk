import { ParseError } from '../../errors';
import { CdmParser } from '../CdmParser';
import { OemParser } from '../OemParser';
import { OmmParser } from '../OmmParser';
import { parseStrictFloat } from '../strictNumber';

const ommText = (over: Record<string, string> = {}): string => {
  const f: Record<string, string> = {
    CCSDS_OMM_VERS: '3.0', CREATION_DATE: '2024-01-15T12:00:00', ORIGINATOR: 'TEST', OBJECT_NAME: 'ISS',
    OBJECT_ID: '1998-067A', CENTER_NAME: 'EARTH', REF_FRAME: 'TEME', TIME_SYSTEM: 'UTC', MEAN_ELEMENT_THEORY: 'SGP4',
    EPOCH: '2024-01-15T10:00:00.000', MEAN_MOTION: '15.5', ECCENTRICITY: '0.0001', INCLINATION: '51.6',
    RA_OF_ASC_NODE: '10', ARG_OF_PERICENTER: '20', MEAN_ANOMALY: '30', ...over,
  };

  return Object.entries(f).map(([k, v]) => `${k} = ${v}`).join('\n');
};

const cdmText = (x: string): string => {
  const obj = (id: string, n: string, xv: string): string => [
    `OBJECT = ${id}`, `OBJECT_DESIGNATOR = 1000${n}`, `OBJECT = ${id}`,
    `X = ${xv}`, 'Y = 1.5', 'Z = 2.5', 'X_DOT = 0.5', 'Y_DOT = 7.612', 'Z_DOT = 0.25',
  ].join('\n');

  return [
    'CCSDS_CDM_VERS = 1.0', 'CREATION_DATE = 2025-01-19T12:00:00.000', 'ORIGINATOR = TEST',
    'TCA = 2025-01-20T15:30:45.123', 'MISS_DISTANCE = 500', obj('OBJECT1', '1', x), obj('OBJECT2', '2', '6879.137'),
  ].join('\n');
};

const oemText = (data: string): string => ['CCSDS_OEM_VERS = 2.0', 'META_START', 'OBJECT_NAME = S', 'TIME_SYSTEM = UTC', 'META_STOP', `${data} 1 2 3 4 5 6`].join('\n');

describe('parseStrictFloat', () => {
  it.each([['1.5', 1.5], [' -2 ', -2], ['+3.25', 3.25], ['1e3', 1000], ['-1.5E-2', -0.015], ['.5', 0.5], ['5.', 5]])('accepts %j', (t, v) => {
    expect(parseStrictFloat(t)).toBe(v);
  });
  it.each(['1.5abc', 'abc', '', '1 2', '1e', '--1', '0x10', 'Infinity', 'N/A'])('rejects %j', (t) => {
    expect(parseStrictFloat(t)).toBeNaN();
  });
});

describe('CDM strict state parsing', () => {
  it('throws ParseError naming the field for X = abc', () => {
    expect(() => CdmParser.parse(cdmText('abc'))).toThrow(ParseError);
    expect(() => CdmParser.parse(cdmText('abc'))).toThrow(/OBJECT1_X/u);
  });
  it('rejects trailing garbage on a state field', () => {
    expect(() => CdmParser.parse(cdmText('6878.137xyz'))).toThrow(/OBJECT1_X/u);
  });
  it('accepts exponent, sign and whitespace forms', () => {
    expect(CdmParser.parse(cdmText('  +6.878137e3 ')).object1Data.X).toBeCloseTo(6878.137, 6);
  });
});

describe('OMM strict numeric parsing', () => {
  it('rejects trailing garbage on a required float', () => {
    expect(() => OmmParser.parse(ommText({ INCLINATION: '51.6abc' }))).toThrow(ParseError);
  });
  it('accepts exponent and signed forms', () => {
    const omm = OmmParser.parse(ommText({ ECCENTRICITY: ' +1.0E-4 ' }));

    expect(omm.meanElements.ECCENTRICITY).toBeCloseTo(1e-4, 12);
  });
});

describe('OEM epoch range checks', () => {
  it.each([
    '2024-400T00:00:00', '2024-000T00:00:00', '2023-366T00:00:00', '2024-001T25:00:00', '2024-001T00:61:00',
    '2024-02-30T00:00:00', '2024-13-01T00:00:00', '2024-01-01T24:00:00',
  ])('does not roll over %s', (e) => {
    expect(OemParser.parse(oemText(e)).dataBlocks[0].ephemeris).toHaveLength(0);
  });
  it.each(['2024-13-45T00:00:00', '2024-366T00:00:00Z'].slice(0, 1))('throws ParseError for covariance epoch %s', (e) => {
    const text = ['CCSDS_OEM_VERS = 2.0', 'META_START', 'OBJECT_NAME = S', 'TIME_SYSTEM = UTC', 'META_STOP', 'COVARIANCE_START', `EPOCH = ${e}`].join('\n');

    expect(() => OemParser.parse(text)).toThrow(ParseError);
  });
  it('keeps valid epochs: leap day, DOY 366 in a leap year, leap second', () => {
    expect(OemParser.parse(oemText('2024-02-29T00:00:00')).dataBlocks[0].ephemeris).toHaveLength(1);
    expect(OemParser.parse(oemText('2024-366T23:59:59')).dataBlocks[0].ephemeris).toHaveLength(1);
    const leap = OemParser.parse(oemText('2016-366T23:59:60')).dataBlocks[0].ephemeris[0];

    expect(leap.epoch.toDateTime().toISOString()).toBe('2017-01-01T00:00:00.000Z');
  });
});
