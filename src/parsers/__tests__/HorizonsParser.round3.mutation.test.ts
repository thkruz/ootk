import { ParseError } from '../../errors';
import { HorizonsParser } from '../HorizonsParser';

const ut = '2460311.500000000 = A.D. 2024-Jan-01 00:00:00.0000 TDB';
const pos = ' X = 1.0E+03 Y = 2.0E+03 Z = 3.0E+03';
const vel = ' VX= 4 VY= 5 VZ= 6';
const thrown = (fn: () => unknown): ParseError => {
  try {
    fn();
  } catch (e) {
    return e as ParseError;
  }
  throw new Error('expected a throw');
};

describe('HorizonsParser round 3: error format tags', () => {
  it('every ParseError carries the HORIZONS format tag', () => {
    const empty = thrown(() => HorizonsParser.parseVectors('  '));
    const markers = thrown(() => HorizonsParser.parseVectors('no markers here'));
    const none = thrown(() => HorizonsParser.parseVectors(['$$SOE', 'junk', '$$EOE'].join('\n')));
    const units = thrown(() => HorizonsParser.parseVectors(['Output units   : FURLONGS', '$$SOE', ut, pos, vel, '$$EOE'].join('\n')));

    for (const e of [empty, markers, none, units]) {
      expect(e).toBeInstanceOf(ParseError);
      expect(e.format).toBe('HORIZONS');
    }
    expect(empty.message).toBe('Horizons data is empty');
    expect(markers.message).toBe('Missing $$SOE or $$EOE markers in Horizons data');
  });

  it('unsupported-units error reports the units as written', () => {
    const e = thrown(() => HorizonsParser.parseVectors(['Output units   : FURLONGS', '$$SOE', ut, pos, vel, '$$EOE'].join('\n')));

    expect(e.message).toBe('Unsupported Horizons output units "FURLONGS"; use KM-S, KM-D or AU-D');
  });
});

describe('HorizonsParser round 3: metadata defaults and ordering', () => {
  it('defaults the reference frame to ICRF and units to KM-S when the header omits them', () => {
    const r = HorizonsParser.parseVectors(['$$SOE', ut, pos, vel, '$$EOE'].join('\n'));

    expect(r.referenceFrame).toBe('ICRF');
    expect(r.ephemeris[0].position.x).toBe(1000);
    expect(r.ephemeris[0].velocity?.x).toBe(4);
  });

  it('a table without a center body is not heliocentric; Sun and solar-system centers are', () => {
    const none = HorizonsParser.parseVectors(['$$SOE', ut, pos, vel, '$$EOE'].join('\n'));
    const sun = HorizonsParser.parseVectors(['Center body name: Sun (10)', '$$SOE', ut, pos, vel, '$$EOE'].join('\n'));
    const earth = HorizonsParser.parseVectors(['Center body name: Earth (399)', '$$SOE', ut, pos, vel, '$$EOE'].join('\n'));

    expect(none.isHeliocentric).toBe(false);
    expect(none.centerBody).toBe('');
    expect(sun.isHeliocentric).toBe(true);
    expect(earth.isHeliocentric).toBe(false);
  });

  it('reads an explicit reference frame', () => {
    const r = HorizonsParser.parseVectors(['Reference frame  : Ecliptic of J2000.0', '$$SOE', ut, pos, vel, '$$EOE'].join('\n'));

    expect(r.referenceFrame).toBe('Ecliptic of J2000.0');
  });

  it('Center body name overrides an earlier Center-site name; the site name never overrides a body name', () => {
    const siteFirst = HorizonsParser.parseVectors(
      ['Center-site name: SOMEWHERE', 'Center body name: Earth (399)', '$$SOE', ut, pos, vel, '$$EOE'].join('\n'),
    );
    const bodyFirst = HorizonsParser.parseVectors(
      ['Center body name: Earth (399)', 'Center-site name: SOMEWHERE', '$$SOE', ut, pos, vel, '$$EOE'].join('\n'),
    );

    expect(siteFirst.centerBody).toBe('Earth (399)');
    expect(bodyFirst.centerBody).toBe('Earth (399)');
  });

  it('a label followed by other text before the colon is not metadata', () => {
    const r = HorizonsParser.parseVectors(
      ['Target body name: Ceres (1)', 'Target body name extra: Bogus', '$$SOE', ut, pos, vel, '$$EOE'].join('\n'),
    );

    expect(r.targetName).toBe('Ceres');
  });

  it('a label with no colon is not metadata', () => {
    const r = HorizonsParser.parseVectors(['Target body name Ceres', 'Center body name Earth', '$$SOE', ut, pos, vel, '$$EOE'].join('\n'));

    expect(r.targetName).toBe('');
    expect(r.centerBody).toBe('');
  });

  it('strips a parenthetical suffix after several spaces', () => {
    const r = HorizonsParser.parseVectors(['Target body name: Mars   (499)', '$$SOE', ut, pos, vel, '$$EOE'].join('\n'));

    expect(r.targetName).toBe('Mars');
  });
});

describe('HorizonsParser round 3: lines after an entry', () => {
  it('a seven-number extra line after the velocity is skipped, not read as a second entry', () => {
    const r = HorizonsParser.parseVectors(['$$SOE', ut, pos, vel, ' 1.0 2.0 3.0 4.0 5.0 6.0 7.0', '$$EOE'].join('\n'));

    expect(r.ephemeris).toHaveLength(1);
  });

  it('the velocity line is consumed: a following line is not re-read from the position line', () => {
    // The position line also has a leading number and seven or more tokens, so it would parse as a
    // second (alternate-format) entry if the parser stepped back onto it.
    const r = HorizonsParser.parseVectors(['$$SOE', ut, '7 X = 1 Y = 2 Z = 3', vel, '$$EOE'].join('\n'));

    expect(r.ephemeris).toHaveLength(1);
    expect(r.ephemeris[0].position.y).toBe(2);
    expect(r.ephemeris[0].velocity?.z).toBe(6);
  });
});

describe('HorizonsParser round 3: observer sexagesimal detection', () => {
  const row = (tokens: string[]): string =>
    ['Target body name: Ceres (1)', 'Center-site name: GOLDSTONE', '$$SOE', ` 2024-Dec-01 06:30 ${tokens.join(' ')}`, '$$EOE'].join('\n');
  const parse = (tokens: string[]) => HorizonsParser.parseObserver(row(tokens)).observations[0];

  it('reads hh mm ss.s  +dd mm ss.s as sexagesimal', () => {
    const o = parse(['12', '34', '5.5', '-10', '20', '30.5', '2.0', '8.0']);

    expect(o.ra).toBeCloseTo((12 + 34 / 60 + 5.5 / 3600) * 15, 10);
    expect(o.dec).toBeCloseTo(-(10 + 20 / 60 + 30.5 / 3600), 10);
    expect(o.distance).toBe(2);
    expect(o.lightTime).toBe(480);
  });

  const decimal = (name: string, tokens: string[], ra: number, dec: number, dist: number, lt: number) => {
    it(`${name}: a row that fails one sexagesimal field is read as decimal degrees`, () => {
      const o = parse(tokens);

      expect(o.ra).toBe(ra);
      expect(o.dec).toBe(dec);
      expect(o.distance).toBe(dist);
      expect(o.lightTime).toBe(lt * 60);
    });
  };

  decimal('RA hours not two digits', ['123.4', '34', '5.5', '-10', '20', '30.5'], 123.4, 34, 5.5, -10);
  decimal('RA minutes not an integer', ['12', '34.5', '5.5', '-10', '20', '30.5'], 12, 34.5, 5.5, -10);
  decimal('RA seconds three digits', ['12', '34', '100.5', '-10', '20', '30.5'], 12, 34, 100.5, -10);
  decimal('Dec degrees fractional', ['12', '34', '5.5', '-10.5', '20', '30.5'], 12, 34, 5.5, -10.5);
  decimal('Dec minutes fractional', ['12', '34', '5.5', '-10', '20.5', '30.5'], 12, 34, 5.5, -10);
  decimal('Dec seconds three digits', ['12', '34', '5.5', '-10', '20', '300.5'], 12, 34, 5.5, -10);
});

describe('HorizonsParser round 3: CSV and observer edges', () => {
  it('a CSV velocity is kept when a later extra column is not numeric', () => {
    const r = HorizonsParser.parseVectors(
      ['$$SOE', '2460311.5, A.D. 2024-Jan-01 00:00:00.0000, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, n/a,', '$$EOE'].join('\n'),
    );

    expect(r.ephemeris[0].velocity?.z).toBe(6);
  });

  it('blank trailing CSV cells do not count as fields', () => {
    expect(() => HorizonsParser.parseVectors(['$$SOE', '2460311.5, d, 1.0, 2.0,   ,  ,', '$$EOE'].join('\n')))
      .toThrow('No valid ephemeris data found');
  });

  it('a malformed CSV record error carries the HORIZONS tag and the offending line', () => {
    const e = thrown(() => HorizonsParser.parseVectors(['$$SOE', '2460311.5, d, 1, nope, 3, 4, 5, 6', '$$EOE'].join('\n')));

    expect(e.format).toBe('HORIZONS');
    expect(e.message).toBe('Malformed Horizons CSV vector line: "2460311.5, d, 1, nope, 3, 4, 5, 6"');
  });

  it('an observer CSV row with only blank cells yields no observation instead of crashing', () => {
    const text = ['Target body name: Ceres (1)', 'Center-site name: GOLDSTONE', '$$SOE', ' 2024-Dec-01 06:30, , ,', '$$EOE'].join('\n');

    expect(() => HorizonsParser.parseObserver(text)).not.toThrow(TypeError);
    expect(HorizonsParser.parseObserver(text).observations).toHaveLength(0);
  });
});
