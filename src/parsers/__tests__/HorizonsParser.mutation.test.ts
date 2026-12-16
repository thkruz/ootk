import { ParseError } from '../../errors';
import { HorizonsParser } from '../HorizonsParser';

const wrap = (body: string[], header: string[] = []): string =>
  [...header, '$$SOE', ...body, '$$EOE'].join('\n');
const hdr = (units?: string): string[] => [
  'Target body name: Mars (499)                     {source: mar097}',
  'Center body name: Sun (10)                       {source: DE441}',
  'Output type      : GEOMETRIC cartesian states',
  'Reference frame  : ICRF',
  ...(units ? [`Output units    : ${units}`] : []),
];
const ut = '2460311.500000000 = A.D. 2024-Jan-01 00:00:00.0000 UT';
const tdb = '2460311.500000000 = A.D. 2024-Jan-01 00:00:00.0000 TDB';

describe('HorizonsParser.parseVectors', () => {
  it('rejects empty and marker-less input with ParseError', () => {
    expect(() => HorizonsParser.parseVectors('')).toThrow('Horizons data is empty');
    expect(() => HorizonsParser.parseVectors('   \n ')).toThrow('Horizons data is empty');
    expect(() => HorizonsParser.parseVectors('$$SOE\n1 2 3')).toThrow('Missing $$SOE or $$EOE markers');
    expect(() => HorizonsParser.parseVectors('$$EOE\n')).toThrow(ParseError);
    expect(() => HorizonsParser.parseVectors(wrap([]))).toThrow('No valid ephemeris data found');
  });

  it('reads metadata with padded colons, strips suffixes, and flags heliocentric', () => {
    const r = HorizonsParser.parseVectors(wrap([ut, ' X = 1.0E+03 Y = -2.5 Z = 3', ' VX= 4 VY= 5 VZ= -6'], hdr('KM-S')));

    expect(r.targetName).toBe('Mars');
    expect(r.centerBody).toBe('Sun (10)');
    expect(r.referenceFrame).toBe('ICRF');
    expect(r.isHeliocentric).toBe(true);
    expect(r.metadata).toStrictEqual({
      targetName: 'Mars', centerBody: 'Sun (10)', outputType: 'GEOMETRIC cartesian states', referenceFrame: 'ICRF', outputUnits: 'KM-S',
    });
  });

  it('defaults frame to ICRF, non-heliocentric, and uses Center-site name only when no center body', () => {
    const r = HorizonsParser.parseVectors(wrap([ut, '1 2 3'], ['Center-site name: GEOCENTRIC', 'Center-site name: OTHER']));

    expect(r.referenceFrame).toBe('ICRF');
    expect(r.centerBody).toBe('GEOCENTRIC');
    expect(r.isHeliocentric).toBe(false);
    const r2 = HorizonsParser.parseVectors(wrap([ut, '1 2 3'], ['Center body name: Earth (399)', 'Center-site name: SITE']));

    expect(r2.centerBody).toBe('Earth (399)');
    expect(HorizonsParser.parseVectors(wrap([ut, '1 2 3'], ['Center body name: Solar System Barycenter']))
      .isHeliocentric).toBe(true);
    expect(HorizonsParser.parseVectors(wrap([ut, '1 2 3'], ['Center body name: SUN'])).isHeliocentric).toBe(true);
  });

  it('keeps names without a space-paren suffix and ignores lookalike labels', () => {
    const r = HorizonsParser.parseVectors(wrap([ut, '1 2 3'], ['Target body name: (499)', 'Target body nameX: Foo']));

    expect(r.targetName).toBe('(499)');
    const r2 = HorizonsParser.parseVectors(wrap([ut, '1 2 3'], ['Target body name Mars : x']));

    expect(r2.targetName).toBe('');
  });

  it('parses labeled position, velocity and bare numbers; UT line is exact UTC, TDB line is ~69.18 s earlier', () => {
    const r = HorizonsParser.parseVectors(wrap([
      ut, ' X = 1.5E+03 Y =-2.5E-01 Z = 3', ' VX= 4 VY= 5.5 VZ= -6',
      tdb, ' 7 8 9', ' 1.0E-3 2.0E-3 -3.0E-3', ' 1.0 2.0 3.0',
    ], hdr('KM-S')));

    expect(r.ephemeris).toHaveLength(2);
    const [a, b] = r.ephemeris;

    expect([a.position.x, a.position.y, a.position.z]).toStrictEqual([1500, -0.25, 3]);
    expect([a.velocity?.x, a.velocity?.y, a.velocity?.z]).toStrictEqual([4, 5.5, -6]);
    expect(a.epoch.toDateTime().toISOString()).toBe('2024-01-01T00:00:00.000Z');
    expect([b.position.x, b.position.y, b.position.z]).toStrictEqual([7, 8, 9]);
    expect([b.velocity?.x, b.velocity?.y, b.velocity?.z]).toStrictEqual([0.001, 0.002, -0.003]);
    const dt = (a.epoch.toDateTime().getTime() - b.epoch.toDateTime().getTime()) / 1000;

    expect(dt).toBeGreaterThan(69.1);
    expect(dt).toBeLessThan(69.3);
  });

  it('handles fractional seconds and month names', () => {
    const r = HorizonsParser.parseVectors(wrap(['2460000.5 = A.D. 2023-Mar-25 12:34:56.5000 UT', '1 2 3']));

    expect(r.ephemeris[0].epoch.toDateTime().toISOString()).toBe('2023-03-25T12:34:56.500Z');
    expect(r.ephemeris[0].velocity).toBeUndefined();
    const d = HorizonsParser.parseVectors(wrap(['2460000.5 = A.D. 2023-Dec-31 23:59:59.0000 UT', '1 2 3']));

    expect(d.ephemeris[0].epoch.toDateTime().toISOString()).toBe('2023-12-31T23:59:59.000Z');
  });

  it('skips LT/RG/RR extra lines and stops at the next entry', () => {
    const r = HorizonsParser.parseVectors(wrap([ut, '1 2 3', '4 5 6', '0.1 0.2 0.3', ut.replace('01 00', '02 00'), '10 20 30']));

    expect(r.ephemeris).toHaveLength(2);
    expect(r.ephemeris[1].position.x).toBe(10);
    expect(r.ephemeris[1].velocity).toBeUndefined();
  });

  it('drops an entry whose position line is not three numbers', () => {
    expect(() => HorizonsParser.parseVectors(wrap([ut, 'garbage here']))).toThrow('No valid ephemeris data');
  });

  it('parses plain whitespace "JD X Y Z VX VY VZ" lines, and skips short or NaN ones', () => {
    const r = HorizonsParser.parseVectors(wrap(['2460311.5 1 2 3 4 5 6', '2460311.5 1 2 3 4 5', 'abc 1 2 3 4 5 6']));

    expect(r.ephemeris).toHaveLength(1);
    expect(r.ephemeris[0].velocity?.z).toBe(6);
    expect(r.ephemeris[0].position.z).toBe(3);
    const nv = HorizonsParser.parseVectors(wrap(['2460311.5 1 2 3 x y z']));

    expect(nv.ephemeris[0].velocity).toBeUndefined();
  });

  it('parses CSV vectors with and without velocity and extra columns', () => {
    const r = HorizonsParser.parseVectors(wrap([
      '2460311.500000000, A.D. 2024-Jan-01 00:00:00.0000, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 0.1, 0.2, 0.3,',
      '2460311.500000000, A.D. 2024-Jan-01 00:00:00.0000, 1.0, 2.0, 3.0,',
      '2460311.500000000, A.D. 2024-Jan-01 00:00:00.0000, 1.0, 2.0, 3.0, x, 5.0, 6.0,',
      'JDTDB, Calendar Date (TDB), X, Y, Z, VX, VY, VZ,',
      '2460311.5, date, 1, 2,',
    ]));

    expect(r.ephemeris).toHaveLength(3);
    expect([r.ephemeris[0].velocity?.x, r.ephemeris[0].velocity?.y, r.ephemeris[0].velocity?.z]).toStrictEqual([4, 5, 6]);
    expect(r.ephemeris[1].velocity).toBeUndefined();
    expect(r.ephemeris[2].velocity).toBeUndefined();
    const dt = (new Date('2024-01-02T00:00:00Z').getTime() - r.ephemeris[0].epoch.toDateTime().getTime()) / 1000;

    expect(dt).toBeGreaterThan(69.1);
    expect(dt).toBeLessThan(69.3);
  });

  it('throws ParseError for a CSV record with non-numeric position', () => {
    expect(() => HorizonsParser.parseVectors(wrap(['2460311.5, d, 1, nope, 3, 4, 5, 6'])))
      .toThrow('Malformed Horizons CSV vector line');
  });

  it('accepts exactly 5 CSV fields (position only)', () => {
    const r = HorizonsParser.parseVectors(wrap(['2460311.5, d, 1, 2, 3']));

    expect(r.ephemeris[0].position.z).toBe(3);
  });

  it('converts KM-D and AU-D to km and km/s', () => {
    const body = [ut, 'X = 1 Y = 2 Z = 3', 'VX = 86400 VY = 172800 VZ = -86400'];
    const kmd = HorizonsParser.parseVectors(wrap(body, hdr('KM-D'))).ephemeris[0];

    expect(kmd.position.x).toBe(1);
    expect(kmd.velocity?.x).toBeCloseTo(1, 12);
    expect(kmd.velocity?.y).toBeCloseTo(2, 12);
    expect(kmd.velocity?.z).toBeCloseTo(-1, 12);
    const aud = HorizonsParser.parseVectors(wrap(body, hdr(' au-d '))).ephemeris[0];

    expect(aud.position.x).toBeCloseTo(149597870, 3);
    expect(aud.position.y).toBeCloseTo(2 * 149597870, 3);
    expect(aud.velocity?.x).toBeCloseTo(149597870, 3);
    expect(aud.velocity?.y).toBeCloseTo(2 * 149597870, 3);
    const nov = HorizonsParser.parseVectors(wrap([ut, 'X = 1 Y = 2 Z = 3'], hdr('AU-D'))).ephemeris[0];

    expect(nov.velocity).toBeUndefined();
    expect(nov.position.z).toBeCloseTo(3 * 149597870, 3);
  });

  it('rejects unsupported units naming the value', () => {
    expect(() => HorizonsParser.parseVectors(wrap([ut, '1 2 3'], hdr('AU-S'))))
      .toThrow('Unsupported Horizons output units "AU-S"; use KM-S, KM-D or AU-D');
  });
});

describe('HorizonsParser.parseObserver', () => {
  const head = ['Target body name: Ceres (1)', 'Center-site name: GOLDSTONE'];

  it('parses metadata and a calendar-date whitespace row', () => {
    const r = HorizonsParser.parseObserver(wrap([' 2024-Dec-01 06:30:15.5 *m  123.45 -12.5 1.5 8.0'], head));

    expect(r.targetName).toBe('Ceres');
    expect(r.observerLocation).toBe('GOLDSTONE');
    expect(r.observations).toHaveLength(1);
    const o = r.observations[0];

    expect(o.epoch.toDateTime().toISOString()).toBe('2024-12-01T06:30:15.500Z');
    expect([o.ra, o.dec, o.distance, o.lightTime]).toStrictEqual([123.45, -12.5, 1.5, 480]);
  });

  it('accepts minute-only times and CSV rows', () => {
    const r = HorizonsParser.parseObserver(wrap(['b2024-Jan-02 01:02, , , 10.0, 20.0, 2.0, 1.0,', '2024-Foo-02 01:02 1 2 3 4']));

    expect(r.observations).toHaveLength(1);
    expect(r.observations[0].epoch.toDateTime().toISOString()).toBe('2024-01-02T01:02:00.000Z');
    expect([r.observations[0].ra, r.observations[0].dec, r.observations[0].distance, r.observations[0].lightTime])
      .toStrictEqual([10, 20, 2, 60]);
  });

  it('converts sexagesimal RA/Dec (whitespace and CSV) to degrees', () => {
    const r = HorizonsParser.parseObserver(wrap([
      '2024-Jan-01 00:00 06 30 36.0 -12 30 18.0 1.5 2.0',
      '2024-Jan-01 00:00, 06 30 36.0, +12 30 18.0, 1.5, 2.0',
    ]));
    const [a, b] = r.observations;

    expect(a.ra).toBeCloseTo(97.65, 9);
    expect(a.dec).toBeCloseTo(-(12 + 30 / 60 + 18 / 3600), 9);
    expect(a.distance).toBe(1.5);
    expect(a.lightTime).toBe(120);
    expect(b.ra).toBeCloseTo(97.65, 9);
    expect(b.dec).toBeCloseTo(12 + 30 / 60 + 18 / 3600, 9);
    expect(b.distance).toBe(1.5);
  });

  it('accepts a Julian-date row, and rejects non-finite fields and unknown rows', () => {
    const r = HorizonsParser.parseObserver(wrap(['2460311.5 10 20 2 1', '2460311.5, 10, x, 2, 1', 'nonsense', '2024-Jan-01 00:00 10 20 2']));

    expect(r.observations).toHaveLength(1);
    expect(r.observations[0].epoch.toDateTime().toISOString()).toBe('2024-01-02T00:00:00.000Z');
    expect(r.observations[0].lightTime).toBe(60);
  });

  it('ignores data outside $$SOE/$$EOE', () => {
    const r = HorizonsParser.parseObserver(['2024-Jan-01 00:00 10 20 2 1', '$$SOE', '$$EOE', '2024-Jan-01 00:00 10 20 2 1'].join('\n'));

    expect(r.observations).toHaveLength(0);
    expect(r.targetName).toBe('');
    expect(r.observerLocation).toBe('');
  });
});
