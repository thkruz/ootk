import { ParseError } from '../../errors';
import { HorizonsParser } from '../HorizonsParser';

const ut = '2460311.500000000 = A.D. 2024-Jan-01 00:00:00.0000 UT';
const ut2 = '2460312.500000000 = A.D. 2024-Jan-02 00:00:00.0000 UT';
const pos = ' X = 1.0E+03 Y = 2.0E+03 Z = 3.0E+03';
const vel = ' VX= 4 VY= 5 VZ= 6';

describe('HorizonsParser.parseVectors markers and sections', () => {
  it('accepts padded marker lines', () => {
    const r = HorizonsParser.parseVectors(['   $$SOE   ', ut, pos, vel, '\t$$EOE\t'].join('\n'));

    expect(r.ephemeris).toHaveLength(1);
    expect(r.ephemeris[0].position.x).toBe(1000);
  });

  it('only a marker line alone counts: markers embedded in text do not', () => {
    expect(() => HorizonsParser.parseVectors(['text $$SOE', ut, pos, 'x $$EOE'].join('\n'))).toThrow('Missing $$SOE or $$EOE markers');
    expect(() => HorizonsParser.parseVectors(['$$SOE', ut, pos, 'x $$EOE'].join('\n'))).toThrow('Missing $$SOE or $$EOE markers');
    expect(() => HorizonsParser.parseVectors(['text $$SOE', ut, pos, '$$EOE'].join('\n'))).toThrow('Missing $$SOE or $$EOE markers');
  });

  it('ignores records before $$SOE and after $$EOE, and reads every block', () => {
    const text = [ut, pos, vel, '$$SOE', ut2, pos, vel, '$$EOE', ut, ' X = 9 Y = 9 Z = 9', vel, '$$SOE', ut, ' X = 7 Y = 8 Z = 9', '$$EOE'].join('\n');
    const r = HorizonsParser.parseVectors(text);

    expect(r.ephemeris.map((e) => e.position.x)).toEqual([1000, 7]);
  });

  it('a record at the very end of the text (EOE earlier than SOE) is parsed or dropped without crashing', () => {
    // position is the last line: no velocity, no further lines
    const noVel = HorizonsParser.parseVectors(['$$EOE', '$$SOE', ut, ' X = 1 Y = 2 Z = 3'].join('\n'));

    expect(noVel.ephemeris).toHaveLength(1);
    expect(noVel.ephemeris[0].velocity).toBeUndefined();
    // velocity is the last line
    const withVel = HorizonsParser.parseVectors(['$$EOE', '$$SOE', ut, ' X = 1 Y = 2 Z = 3', vel].join('\n'));

    expect(withVel.ephemeris[0].velocity?.z).toBe(6);
    // numeric extra lines run to the end of the text
    const extras = HorizonsParser.parseVectors(['$$EOE', '$$SOE', ut, ' X = 1 Y = 2 Z = 3', vel, ' 1.0E-3 2.0 3.0', ' 4.0 5.0 6.0'].join('\n'));

    expect(extras.ephemeris).toHaveLength(1);
    // only the date line: no position line exists
    expect(() => HorizonsParser.parseVectors(['$$EOE', '$$SOE', ut].join('\n'))).toThrow('No valid ephemeris data found');
  });

  it('a velocity line that is not numbers leaves velocity undefined and the line is not consumed as data', () => {
    const r = HorizonsParser.parseVectors(['$$SOE', ut, pos, 'garbage text', ut2, pos, vel, '$$EOE'].join('\n'));

    expect(r.ephemeris).toHaveLength(2);
    expect(r.ephemeris[0].velocity).toBeUndefined();
    expect(r.ephemeris[1].velocity?.x).toBe(4);
  });

  it('consecutive entries with LT/RG/RR lines in between each parse once, in order', () => {
    const text = ['$$SOE', ut, pos, vel, ' 1.0E-3 2.0E+0 3.0', ut2, ' X = 5 Y = 5 Z = 5', ' VX= 1 VY= 1 VZ= 1', ' 4.0E-3 5.0 6.0', '$$EOE'].join('\n');
    const r = HorizonsParser.parseVectors(text);

    expect(r.ephemeris).toHaveLength(2);
    expect(r.ephemeris[0].position.y).toBe(2000);
    expect(r.ephemeris[1].position.x).toBe(5);
    expect(r.ephemeris[1].epoch.toJulianDate() - r.ephemeris[0].epoch.toJulianDate()).toBeCloseTo(1, 9);
  });

  it('an extra line with words stops the skip loop and is not an entry', () => {
    const r = HorizonsParser.parseVectors(['$$SOE', ut, pos, vel, 'LT RG RR', ' 1 2 3', '$$EOE'].join('\n'));

    expect(r.ephemeris).toHaveLength(1);
  });

  it('a blank line ends the skip loop', () => {
    const r = HorizonsParser.parseVectors(['$$SOE', ut, pos, vel, '', ut2, pos, '$$EOE'].join('\n'));

    expect(r.ephemeris).toHaveLength(2);
  });

  it('rejects unsupported and accepts lower-case or padded units', () => {
    const body = [ut, pos, vel];
    const r = HorizonsParser.parseVectors(['Output units    :  km-d  ', '$$SOE', ...body, '$$EOE'].join('\n'));

    expect(r.ephemeris[0].position.x).toBe(1000);
    expect(r.ephemeris[0].velocity?.x).toBeCloseTo(4 / 86400, 12);
    expect(() => HorizonsParser.parseVectors(['Output units    : FURLONGS', '$$SOE', ...body, '$$EOE'].join('\n'))).toThrow(ParseError);
  });
});

describe('HorizonsParser.parseVectors whitespace rows', () => {
  const row = (jd: string, rest: string): string => ['$$SOE', `${jd} ${rest}`, '$$EOE'].join('\n');

  it('parses a seven-field row including velocity', () => {
    const r = HorizonsParser.parseVectors(row('2460311.5', '1 2 3 4 5 6'));

    expect(r.ephemeris[0].position.toArray()).toEqual(new Float64Array([1, 2, 3]));
    expect(r.ephemeris[0].velocity?.toArray()).toEqual(new Float64Array([4, 5, 6]));
  });

  it('drops a row whose Julian date is not a number', () => {
    expect(() => HorizonsParser.parseVectors(row('abc', '1 2 3 4 5 6'))).toThrow('No valid ephemeris data found');
  });

  it('keeps the position but no velocity when the fifth field is not numeric', () => {
    const r = HorizonsParser.parseVectors(row('2460311.5', '1 2 3 foo 5 6'));

    expect(r.ephemeris[0].position.y).toBe(2);
    expect(r.ephemeris[0].velocity).toBeUndefined();
  });

  it('a six-field row is not a vector row', () => {
    expect(() => HorizonsParser.parseVectors(row('2460311.5', '1 2 3 4 5'))).toThrow('No valid ephemeris data found');
  });
});

describe('HorizonsParser.parseVectors CSV rows', () => {
  const csv = (...cells: string[]): string => ['$$SOE', cells.join(', '), '$$EOE'].join('\n');

  it('needs at least five fields and a finite JD', () => {
    expect(() => HorizonsParser.parseVectors(csv('2460311.5', 'A.D. 2024-Jan-01', '1', '2'))).toThrow('No valid ephemeris data found');
    expect(() => HorizonsParser.parseVectors(csv('x', 'A.D. 2024-Jan-01', '1', '2', '3'))).toThrow('No valid ephemeris data found');
    expect(HorizonsParser.parseVectors(csv('2460311.5', 'A.D. 2024-Jan-01', '1', '2', '3')).ephemeris).toHaveLength(1);
  });

  it('takes velocity only from six numeric columns after the date', () => {
    const six = HorizonsParser.parseVectors(csv('2460311.5', 'd', '1', '2', '3', '4', '5', '6')).ephemeris[0];
    const five = HorizonsParser.parseVectors(csv('2460311.5', 'd', '1', '2', '3', '4', '5')).ephemeris[0];
    const bad = HorizonsParser.parseVectors(csv('2460311.5', 'd', '1', '2', '3', '4', 'x', '6')).ephemeris[0];

    expect(six.velocity?.toArray()).toEqual(new Float64Array([4, 5, 6]));
    expect(five.velocity).toBeUndefined();
    expect(bad.velocity).toBeUndefined();
  });

  it('a non-numeric position field is a ParseError, but a bad velocity is tolerated', () => {
    expect(() => HorizonsParser.parseVectors(csv('2460311.5', 'd', '1', 'y', '3', '4', '5', '6'))).toThrow('Malformed Horizons CSV vector line');
    expect(() => HorizonsParser.parseVectors(csv('2460311.5', 'd', '1', '2', 'z'))).toThrow(ParseError);
  });

  it('trims trailing empty cells', () => {
    const r = HorizonsParser.parseVectors('$$SOE\n2460311.5, d, 1, 2, 3, , ,\n$$EOE');

    expect(r.ephemeris[0].position.z).toBe(3);
    expect(r.ephemeris[0].velocity).toBeUndefined();
  });

  it('CSV epoch is TDB: about 69.18 s earlier than the UT reading of the same JD', () => {
    const tdb = HorizonsParser.parseVectors(csv('2460311.5', 'd', '1', '2', '3')).ephemeris[0].epoch;
    const jdUtc = 2460311.5;

    expect((jdUtc - tdb.toJulianDate()) * 86400).toBeGreaterThan(68.5);
    expect((jdUtc - tdb.toJulianDate()) * 86400).toBeLessThan(69.5);
  });
});

describe('HorizonsParser.parseObserver sexagesimal detection', () => {
  const obs = (line: string): string => ['$$SOE', line, '$$EOE'].join('\n');

  it('whitespace row: RA 10 30 00.0 and Dec -12 30 00 convert to 157.5 and -12.5 degrees', () => {
    const r = HorizonsParser.parseObserver(obs(' 2024-Dec-01 00:00     10 30 00.0 -12 30 00 1.5 2.5'));

    expect(r.observations[0].ra).toBeCloseTo(157.5, 9);
    expect(r.observations[0].dec).toBeCloseTo(-12.5, 9);
  });

  it('positive declination and small values stay positive', () => {
    const r = HorizonsParser.parseObserver(obs(' 2024-Dec-01 00:00     01 02 03.6 +05 06 07.2 1.5 2.5'));

    expect(r.observations[0].ra).toBeCloseTo((1 + 2 / 60 + 3.6 / 3600) * 15, 9);
    expect(r.observations[0].dec).toBeCloseTo(5 + 6 / 60 + 7.2 / 3600, 9);
  });

  it('negative declination of minus zero degrees keeps its sign', () => {
    const r = HorizonsParser.parseObserver(obs(' 2024-Dec-01 00:00     01 02 03.0 -00 30 00 1.5 2.5'));

    expect(r.observations[0].dec).toBeCloseTo(-0.5, 9);
  });

  it('decimal degrees are not mistaken for sexagesimal', () => {
    const r = HorizonsParser.parseObserver(obs(' 2024-Dec-01 00:00     157.5 -12.5 1.5 2.5'));

    expect(r.observations[0].ra).toBe(157.5);
    expect(r.observations[0].dec).toBe(-12.5);
  });

  it('CSV row with sexagesimal cells and negative declination', () => {
    const r = HorizonsParser.parseObserver(obs(' 2024-Dec-01 00:00, , , 10 30 00.0, -12 30 00, 1.5, 2.5,'));

    expect(r.observations[0].ra).toBeCloseTo(157.5, 9);
    expect(r.observations[0].dec).toBeCloseTo(-12.5, 9);
    const p = HorizonsParser.parseObserver(obs(' 2024-Dec-01 00:00, , , 10 30 00.0, +12 30 00, 1.5, 2.5,'));

    expect(p.observations[0].dec).toBeCloseTo(12.5, 9);
  });
});
