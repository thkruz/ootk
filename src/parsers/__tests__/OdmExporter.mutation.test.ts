import { J2000 } from '../../coordinate/J2000';
import { Satellite } from '../../objects/Satellite';
import { Vector3D } from '../../operations/Vector3D';
import { EpochUTC } from '../../time/EpochUTC';
import type { Kilometers, KilometersPerSecond, TleLine1, TleLine2 } from '../../types/types';
import { OdmExporter } from '../OdmExporter';

const tleChecksum = (body: string): number => {
  let sum = 0;

  for (const ch of body) {
    if (ch >= '0' && ch <= '9') {
      sum += Number(ch);
    } else if (ch === '-') {
      sum += 1;
    }
  }

  return sum % 10;
};

/** Replace characters at a zero-based index and fix the checksum column. */
const patch = (line: string, index: number, text: string): string => {
  const body = line.slice(0, index) + text + line.slice(index + text.length, 68);

  return `${body}${tleChecksum(body)}`;
};

const ISS1 = '1 25544U 98067A   22203.46960946  .00003068  00000+0  61583-4 0  9996';
const ISS2 = '2 25544  51.6415 161.8339 0005168  35.9781  54.7009 15.50067047350657';

const sat = (l1 = ISS1, l2 = ISS2, name = 'ISS (ZARYA)'): Satellite =>
  new Satellite({ tle1: l1 as TleLine1, tle2: l2 as TleLine2, name });

const epoch = new Date(Date.UTC(2022, 6, 22, 11, 0, 0, 0));
const NOW = new Date(Date.UTC(2030, 2, 4, 5, 6, 7, 89));

const kv = (text: string, key: string): string | undefined => {
  const line = text.split('\n').find((l) => l.startsWith(`${key} = `));

  return line?.slice(key.length + 3);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('OdmExporter headers', () => {
  it.each([
    ['OPM', (): string => OdmExporter.formatOpm(sat(), epoch, { comments: ['a b', 'c'], messageId: 'MID-1', originator: 'ACME' }), 'CCSDS_OPM_VERS'],
    ['OEM', (): string => OdmExporter.formatOem(sat(), epoch, 0, 60, { comments: ['a b', 'c'], messageId: 'MID-1', originator: 'ACME' }), 'CCSDS_OEM_VERS'],
    ['OMM', (): string => OdmExporter.formatOmm(sat(), { comments: ['a b', 'c'], messageId: 'MID-1', originator: 'ACME' }), 'CCSDS_OMM_VERS'],
    ['OEM-SV', (): string => OdmExporter.formatOemFromStateVectors([sv(0)], { objectName: 'N', objectId: 'I' }, { comments: ['a b', 'c'], messageId: 'MID-1', originator: 'ACME' }), 'CCSDS_OEM_VERS'],
  ])('%s: version line, comments, creation date, originator and message id in order', (_n, make, ver) => {
    const lines = make().split('\n');

    expect(lines.slice(0, 6)).toEqual([
      `${ver} = 2.0`,
      'COMMENT a b',
      'COMMENT c',
      'CREATION_DATE = 2030-03-04T05:06:07.089000',
      'ORIGINATOR = ACME',
      'MESSAGE_ID = MID-1',
    ]);
    expect(lines[6]).toBe('');
  });

  it.each([
    ['OPM', (): string => OdmExporter.formatOpm(sat(), epoch)],
    ['OEM', (): string => OdmExporter.formatOem(sat(), epoch, 0, 60)],
    ['OMM', (): string => OdmExporter.formatOmm(sat())],
    ['OEM-SV', (): string => OdmExporter.formatOemFromStateVectors([sv(0)], { objectName: 'N', objectId: 'I' })],
  ])('%s: defaults to originator KeepTrack and omits MESSAGE_ID and comments', (_n, make) => {
    const text = make();

    expect(kv(text, 'ORIGINATOR')).toBe('KeepTrack');
    expect(text).not.toContain('MESSAGE_ID');
    expect(text).not.toContain('COMMENT');
    expect(text.split('\n')[1]).toBe('CREATION_DATE = 2030-03-04T05:06:07.089000');
  });

  it('an empty message id is treated as absent', () => {
    expect(OdmExporter.formatOpm(sat(), epoch, { messageId: '' })).not.toContain('MESSAGE_ID');
  });

  it('an empty comment list adds nothing', () => {
    expect(OdmExporter.formatOpm(sat(), epoch, { comments: [] })).not.toContain('COMMENT');
  });

  it('pads every date field and prints milliseconds as ms plus three zero digits', () => {
    vi.setSystemTime(new Date(Date.UTC(2005, 0, 2, 3, 4, 5, 6)));
    expect(kv(OdmExporter.formatOmm(sat()), 'CREATION_DATE')).toBe('2005-01-02T03:04:05.006000');
    vi.setSystemTime(new Date(Date.UTC(2031, 10, 29, 23, 59, 58, 999)));
    expect(kv(OdmExporter.formatOmm(sat()), 'CREATION_DATE')).toBe('2031-11-29T23:59:58.999000');
  });
});

describe('OdmExporter.formatOpm', () => {
  it('writes metadata lines and the epoch in the documented order for TEME', () => {
    const lines = OdmExporter.formatOpm(sat(), epoch).split('\n');
    const i = lines.indexOf('OBJECT_NAME = ISS (ZARYA)');

    expect(lines.slice(i, i + 9)).toEqual([
      'OBJECT_NAME = ISS (ZARYA)',
      'OBJECT_ID = 1998-067A',
      'CENTER_NAME = EARTH',
      'REF_FRAME = TEME',
      'TIME_SYSTEM = UTC',
      '',
      'EPOCH = 2022-07-22T11:00:00.000000',
      expect.stringMatching(/^X = -?\d+\.\d{9} \[km\]$/u),
      expect.stringMatching(/^Y = -?\d+\.\d{9} \[km\]$/u),
    ]);
    expect(lines[i + 9]).toMatch(/^Z = -?\d+\.\d{9} \[km\]$/u);
    expect(lines[i + 10]).toMatch(/^X_DOT = -?\d+\.\d{9} \[km\/s\]$/u);
    expect(lines[i + 11]).toMatch(/^Y_DOT = -?\d+\.\d{9} \[km\/s\]$/u);
    expect(lines[i + 12]).toMatch(/^Z_DOT = -?\d+\.\d{9} \[km\/s\]$/u);
    expect(lines).toHaveLength(i + 13);
  });

  it('TEME state equals the satellite ECI state to 9 decimals and is physically an ISS orbit', () => {
    const s = sat();
    const opm = OdmExporter.formatOpm(s, epoch);
    const pv = s.eci(epoch)!;
    const pos = ['X', 'Y', 'Z'].map((k) => Number(kv(opm, k)!.split(' ')[0]));
    const vel = ['X_DOT', 'Y_DOT', 'Z_DOT'].map((k) => Number(kv(opm, k)!.split(' ')[0]));

    expect(pos[0]).toBeCloseTo(pv.position.x, 8);
    expect(pos[1]).toBeCloseTo(pv.position.y, 8);
    expect(pos[2]).toBeCloseTo(pv.position.z, 8);
    expect(vel[0]).toBeCloseTo(pv.velocity.x, 8);
    expect(vel[1]).toBeCloseTo(pv.velocity.y, 8);
    expect(vel[2]).toBeCloseTo(pv.velocity.z, 8);
    // ISS at ~420 km altitude: radius 6780 km, circular speed sqrt(mu/r) = 7.66 km/s
    expect(Math.hypot(...pos)).toBeGreaterThan(6700);
    expect(Math.hypot(...pos)).toBeLessThan(6850);
    expect(Math.hypot(...vel)).toBeGreaterThan(7.5);
    expect(Math.hypot(...vel)).toBeLessThan(7.8);
  });

  it('EME2000 uses the J2000 state with the same tags, and differs from TEME by the small frame rotation', () => {
    const s = sat();
    const j = s.toJ2000(epoch);
    const t = OdmExporter.formatOpm(s, epoch);
    const e = OdmExporter.formatOpm(s, epoch, { refFrame: 'EME2000' });

    expect(kv(e, 'REF_FRAME')).toBe('EME2000');
    expect(kv(e, 'EPOCH')).toBe('2022-07-22T11:00:00.000000');
    expect(kv(e, 'X')).toBe(`${j.position.x.toFixed(9)} [km]`);
    expect(kv(e, 'Y')).toBe(`${j.position.y.toFixed(9)} [km]`);
    expect(kv(e, 'Z')).toBe(`${j.position.z.toFixed(9)} [km]`);
    expect(kv(e, 'X_DOT')).toBe(`${j.velocity.x.toFixed(9)} [km/s]`);
    expect(kv(e, 'Y_DOT')).toBe(`${j.velocity.y.toFixed(9)} [km/s]`);
    expect(kv(e, 'Z_DOT')).toBe(`${j.velocity.z.toFixed(9)} [km/s]`);
    expect(kv(e, 'X')).not.toBe(kv(t, 'X'));
    expect(Number(kv(e, 'X')!.split(' ')[0]) - Number(kv(t, 'X')!.split(' ')[0])).not.toBe(0);
  });

  it('Keplerian block: ISS elements in degrees follow the TLE mean values and the GM constant is exact', () => {
    const opm = OdmExporter.formatOpm(sat(), epoch, { includeKeplerian: true });
    const lines = opm.split('\n');
    const i = lines.indexOf(`SEMI_MAJOR_AXIS = ${kv(opm, 'SEMI_MAJOR_AXIS')}`);

    expect(lines[i - 1]).toBe('');
    expect(lines[i - 2]).toMatch(/^Z_DOT = /u);
    expect(lines.slice(i + 1).map((l) => l.split(' ')[0])).toEqual(['ECCENTRICITY', 'INCLINATION', 'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER', 'TRUE_ANOMALY', 'GM']);
    const a = Number(kv(opm, 'SEMI_MAJOR_AXIS')!.split(' ')[0]);

    expect(kv(opm, 'SEMI_MAJOR_AXIS')).toMatch(/^\d+\.\d{9} \[km\]$/u);
    // 15.5 rev/day: a = (mu / n^2)^(1/3) = 6730 km mean (osculating a few km different)
    expect(a).toBeGreaterThan(6700);
    expect(a).toBeLessThan(6800);
    expect(kv(opm, 'ECCENTRICITY')).toMatch(/^0\.\d{12}$/u);
    expect(Number(kv(opm, 'ECCENTRICITY'))).toBeLessThan(0.002);
    expect(Number(kv(opm, 'INCLINATION')!.split(' ')[0])).toBeCloseTo(51.64, 0);
    expect(kv(opm, 'INCLINATION')).toMatch(/\[deg\]$/u);
    expect(kv(opm, 'RA_OF_ASC_NODE')).toMatch(/\[deg\]$/u);
    expect(kv(opm, 'ARG_OF_PERICENTER')).toMatch(/\[deg\]$/u);
    expect(kv(opm, 'TRUE_ANOMALY')).toMatch(/\[deg\]$/u);
    // GM of Earth, EGM96 (as in the library constant): 398600.4415 km^3/s^2
    expect(kv(opm, 'GM')).toBe('398600.4415 [km**3/s**2]');
    // RAAN osculating at epoch (11:00 vs TLE epoch 11:16): within a degree of the TLE value 161.83
    expect(Number(kv(opm, 'RA_OF_ASC_NODE')!.split(' ')[0])).toBeCloseTo(161.8, 0);
  });
});

describe('OdmExporter.formatOpm propagation failure', () => {
  it.each([
    ['null state', null],
    ['no position', { position: undefined, velocity: { x: 1, y: 2, z: 3 } }],
    ['no velocity', { position: { x: 1, y: 2, z: 3 }, velocity: undefined }],
  ])('throws when the TEME state is unavailable (%s)', (_n, value) => {
    const s = sat();

    vi.spyOn(s, 'eci').mockReturnValue(value as unknown as ReturnType<typeof s.eci>);
    expect(() => OdmExporter.formatOpm(s, epoch)).toThrow('SGP4 propagation failed for OPM export');
  });

  it('argument of pericenter plus true anomaly is the osculating argument of latitude (about 90.68 deg for this TLE)', () => {
    // TLE mean argument of perigee 35.9781 + mean anomaly 54.7009 = 90.679 deg at TLE epoch; the exporter
    // epoch is 16 minutes earlier, so allow a few degrees of motion plus osculating differences
    const opm = OdmExporter.formatOpm(sat(), epoch, { includeKeplerian: true });
    const arg = Number(kv(opm, 'ARG_OF_PERICENTER')!.split(' ')[0]);
    const ta = Number(kv(opm, 'TRUE_ANOMALY')!.split(' ')[0]);
    const u = (((arg + ta) % 360) + 360) % 360;
    // 16.2 min before epoch at 15.5 rev/day = 62.8 deg earlier
    const expected = 90.679 - (16.2 / 1440) * 15.50067 * 360;

    expect(Math.abs(u - (((expected % 360) + 360) % 360))).toBeLessThan(2);
    expect(arg).toBeGreaterThanOrEqual(0);
    expect(arg).toBeLessThan(360);
  });
});

describe('OdmExporter.formatOem', () => {
  it('includes the end point: floor(span/step)+1 samples, spaced by the step, two spaces between columns', () => {
    const text = OdmExporter.formatOem(sat(), epoch, 1, 900);
    const data = text.split('\n').filter((l) => (/^\d{4}-/u).test(l));

    expect(data).toHaveLength(5);
    expect(data[0].split('  ')[0]).toBe('2022-07-22T11:00:00.000000');
    expect(data[1].split('  ')[0]).toBe('2022-07-22T11:15:00.000000');
    expect(data[4].split('  ')[0]).toBe('2022-07-22T12:00:00.000000');
    expect(data[0].split('  ')).toHaveLength(7);
    expect(kv(text, 'START_TIME')).toBe('2022-07-22T11:00:00.000000');
    expect(kv(text, 'STOP_TIME')).toBe('2022-07-22T12:00:00.000000');
  });

  it('a step that does not divide the span stops at the last whole step', () => {
    const text = OdmExporter.formatOem(sat(), epoch, 1, 1000);

    expect(text.split('\n').filter((l) => (/^\d{4}-/u).test(l))).toHaveLength(4);
    expect(kv(text, 'STOP_TIME')).toBe('2022-07-22T11:50:00.000000');
  });

  it('emits META block lines in order with defaults LAGRANGE and 7, then a blank line and data', () => {
    const lines = OdmExporter.formatOem(sat(), epoch, 0, 60).split('\n');
    const i = lines.indexOf('META_START');

    expect(lines.slice(i, i + 12)).toEqual([
      'META_START',
      'OBJECT_NAME = ISS (ZARYA)',
      'OBJECT_ID = 1998-067A',
      'CENTER_NAME = EARTH',
      'REF_FRAME = TEME',
      'TIME_SYSTEM = UTC',
      'START_TIME = 2022-07-22T11:00:00.000000',
      'STOP_TIME = 2022-07-22T11:00:00.000000',
      'INTERPOLATION = LAGRANGE',
      'INTERPOLATION_DEGREE = 7',
      'META_STOP',
      '',
    ]);
    expect(lines[i + 12]).toMatch(/^2022-07-22T11:00:00\.000000 {2}-?\d+\.\d{9} {2}/u);
  });

  it('honours interpolation options, including a degree of zero', () => {
    const text = OdmExporter.formatOem(sat(), epoch, 0, 60, { interpolation: 'HERMITE', interpolationDegree: 0, refFrame: 'EME2000' });

    expect(kv(text, 'INTERPOLATION')).toBe('HERMITE');
    expect(kv(text, 'INTERPOLATION_DEGREE')).toBe('0');
    expect(kv(text, 'REF_FRAME')).toBe('EME2000');
  });

  it('data columns match eci for TEME and toJ2000 for EME2000', () => {
    const s = sat();
    const teme = OdmExporter.formatOem(s, epoch, 0, 60).split('\n').find((l) => (/^\d{4}-/u).test(l))!.split('  ');
    const eme = OdmExporter.formatOem(s, epoch, 0, 60, { refFrame: 'EME2000' }).split('\n').find((l) => (/^\d{4}-/u).test(l))!.split('  ');
    const pv = s.eci(epoch)!;
    const j = s.toJ2000(epoch);

    expect(teme.slice(1)).toEqual([pv.position.x, pv.position.y, pv.position.z, pv.velocity.x, pv.velocity.y, pv.velocity.z].map((v) => v.toFixed(9)));
    expect(eme.slice(1)).toEqual([j.position.x, j.position.y, j.position.z, j.velocity.x, j.velocity.y, j.velocity.z].map((v) => v.toFixed(9)));
  });

  it('skips points whose propagation fails: START/STOP follow emitted points (TEME)', () => {
    const s = sat();
    const real = s.eci.bind(s);
    const bad = new Date(epoch.getTime() + 60000).getTime();

    // eslint-disable-next-line no-nested-ternary
    vi.spyOn(s, 'eci').mockImplementation((d?: Date) => (d && d.getTime() === epoch.getTime() ? null : d && d.getTime() === bad ? null : real(d)) as ReturnType<typeof real>);
    const text = OdmExporter.formatOem(s, epoch, 0.05, 60);

    // 180 s, step 60 s: points at 0, 60, 120, 180 s; the first two fail
    expect(text.split('\n').filter((l) => (/^\d{4}-/u).test(l))).toHaveLength(2);
    expect(kv(text, 'START_TIME')).toBe('2022-07-22T11:02:00.000000');
    expect(kv(text, 'STOP_TIME')).toBe('2022-07-22T11:03:00.000000');
  });

  it('skips a point whose state lacks a velocity or a position (TEME)', () => {
    const s = sat();
    const real = s.eci.bind(s);

    vi.spyOn(s, 'eci').mockImplementation((d?: Date) => {
      const v = real(d) as { position: unknown; velocity: unknown };

      if (d && d.getTime() === epoch.getTime()) {
        return { position: v.position, velocity: undefined } as unknown as ReturnType<typeof real>;
      }
      if (d && d.getTime() === epoch.getTime() + 60000) {
        return { position: undefined, velocity: v.velocity } as unknown as ReturnType<typeof real>;
      }

      return v as ReturnType<typeof real>;
    });
    const text = OdmExporter.formatOem(s, epoch, 0.05, 60);

    expect(text.split('\n').filter((l) => (/^\d{4}-/u).test(l))).toHaveLength(2);
    expect(kv(text, 'START_TIME')).toBe('2022-07-22T11:02:00.000000');
  });

  it('EME2000: a throwing propagation is skipped, not fatal', () => {
    const s = sat();
    const real = s.toJ2000.bind(s);

    vi.spyOn(s, 'toJ2000').mockImplementation((d?: Date) => {
      if (d && d.getTime() === epoch.getTime()) {
        throw new Error('propagation failed');
      }

      return real(d);
    });
    const text = OdmExporter.formatOem(s, epoch, 0.0167, 30, { refFrame: 'EME2000' });
    const data = text.split('\n').filter((l) => (/^\d{4}-/u).test(l));

    expect(data.length).toBeGreaterThan(0);
    expect(kv(text, 'START_TIME')).toBe('2022-07-22T11:00:30.000000');
  });

  it('with every point failing, START falls back to the requested start and STOP to start + span', () => {
    const s = sat();

    vi.spyOn(s, 'eci').mockReturnValue(null as unknown as ReturnType<typeof s.eci>);
    const text = OdmExporter.formatOem(s, epoch, 2, 600);

    expect(text.split('\n').filter((l) => (/^\d{4}-/u).test(l))).toHaveLength(0);
    expect(kv(text, 'START_TIME')).toBe('2022-07-22T11:00:00.000000');
    expect(kv(text, 'STOP_TIME')).toBe('2022-07-22T13:00:00.000000');
  });
});

function sv(minutes: number, x = 7000, ctr = 'EARTH'): J2000 {
  // eslint-disable-next-line no-void
  void ctr;

  return new J2000(
    EpochUTC.fromDateTime(new Date(Date.UTC(2024, 0, 1, 0, minutes, 0, 0))),
    new Vector3D<Kilometers>(x as Kilometers, 1.5 as Kilometers, -2.25 as Kilometers),
    new Vector3D<KilometersPerSecond>(0.5 as KilometersPerSecond, 7.5 as KilometersPerSecond, -0.125 as KilometersPerSecond),
  );
}

describe('OdmExporter.formatOemFromStateVectors', () => {
  it('throws on an empty list with an explicit message', () => {
    expect(() => OdmExporter.formatOemFromStateVectors([], { objectName: 'N', objectId: 'I' })).toThrow('Cannot export OEM with no state vectors');
  });

  it('writes metadata (defaults EME2000, EARTH), first/last epochs and one line per vector', () => {
    const lines = OdmExporter.formatOemFromStateVectors([sv(0), sv(1, 7001), sv(5, 7002)], { objectName: 'SAT X', objectId: '2024-001A' }).split('\n');
    const i = lines.indexOf('META_START');

    expect(lines.slice(i)).toEqual([
      'META_START',
      'OBJECT_NAME = SAT X',
      'OBJECT_ID = 2024-001A',
      'CENTER_NAME = EARTH',
      'REF_FRAME = EME2000',
      'TIME_SYSTEM = UTC',
      'START_TIME = 2024-01-01T00:00:00.000000',
      'STOP_TIME = 2024-01-01T00:05:00.000000',
      'INTERPOLATION = LAGRANGE',
      'INTERPOLATION_DEGREE = 7',
      'META_STOP',
      '',
      '2024-01-01T00:00:00.000000  7000.000000000  1.500000000  -2.250000000  0.500000000  7.500000000  -0.125000000',
      '2024-01-01T00:01:00.000000  7001.000000000  1.500000000  -2.250000000  0.500000000  7.500000000  -0.125000000',
      '2024-01-01T00:05:00.000000  7002.000000000  1.500000000  -2.250000000  0.500000000  7.500000000  -0.125000000',
    ]);
  });

  it('honours center, frame and interpolation options', () => {
    const text = OdmExporter.formatOemFromStateVectors([sv(0)], { objectName: 'N', objectId: 'I' }, {
      centerName: 'MOON', refFrame: 'TEME', interpolation: 'HERMITE', interpolationDegree: 3,
    });

    expect(kv(text, 'CENTER_NAME')).toBe('MOON');
    expect(kv(text, 'REF_FRAME')).toBe('TEME');
    expect(kv(text, 'INTERPOLATION')).toBe('HERMITE');
    expect(kv(text, 'INTERPOLATION_DEGREE')).toBe('3');
  });
});

describe('OdmExporter.formatOmm', () => {
  const omm = OdmExporter.formatOmm(sat());

  it('writes metadata and fixed-precision mean elements from the TLE', () => {
    const mi = omm.split('\n').indexOf('OBJECT_NAME = ISS (ZARYA)');

    expect(omm.split('\n').slice(mi, mi + 7)).toEqual([
      'OBJECT_NAME = ISS (ZARYA)',
      'OBJECT_ID = 1998-067A',
      'CENTER_NAME = EARTH',
      'REF_FRAME = TEME',
      'TIME_SYSTEM = UTC',
      'MEAN_ELEMENT_THEORY = SGP4',
      '',
    ]);
    expect(kv(omm, 'MEAN_MOTION')).toBe('15.50067047 [rev/day]');
    expect(kv(omm, 'ECCENTRICITY')).toBe('0.0005168');
    expect(kv(omm, 'INCLINATION')).toBe('51.6415 [deg]');
    expect(kv(omm, 'RA_OF_ASC_NODE')).toBe('161.8339 [deg]');
    expect(kv(omm, 'ARG_OF_PERICENTER')).toBe('35.9781 [deg]');
    expect(kv(omm, 'MEAN_ANOMALY')).toBe('54.7009 [deg]');
  });

  it('separates the mean elements from the TLE parameters with a blank line', () => {
    const lines = omm.split('\n');
    const i = lines.findIndex((l) => l.startsWith('MEAN_ANOMALY = '));

    expect(lines[i + 1]).toBe('');
    expect(lines[i + 2]).toMatch(/^EPHEMERIS_TYPE = /u);
    expect(lines[lines.length - 1]).toMatch(/^MEAN_MOTION_DDOT = /u);
  });

  it('falls back to defaults when the satellite carries no TLE lines', () => {
    const s = sat();

    (s as unknown as { tle1?: string }).tle1 = undefined;
    (s as unknown as { tle2?: string }).tle2 = undefined;
    const text = OdmExporter.formatOmm(s);

    expect(kv(text, 'EPHEMERIS_TYPE')).toBe('0');
    expect(kv(text, 'CLASSIFICATION_TYPE')).toBe('U');
    expect(kv(text, 'ELEMENT_SET_NO')).toBe('999');
    expect(kv(text, 'REV_AT_EPOCH')).toBe('0');
  });

  it('epoch: 2-digit year 22, day 203.46960946 is 2022-07-22 at 11:16:14.257', () => {
    // day 1 = Jan 1 00:00; 202 whole days after Jan 1 is Jul 22; 0.46960946 d = 40574.257 s = 11h 16m 14.257s
    expect(kv(omm, 'EPOCH')!.slice(0, 22)).toBe('2022-07-22T11:16:14.25');
  });

  it('TLE parameters: ephemeris type, classification, catalog number, element set, revolution', () => {
    expect(kv(omm, 'EPHEMERIS_TYPE')).toBe('0');
    expect(kv(omm, 'CLASSIFICATION_TYPE')).toBe('U');
    expect(kv(omm, 'NORAD_CAT_ID')).toBe('25544');
    expect(kv(omm, 'ELEMENT_SET_NO')).toBe('999');
    expect(kv(omm, 'REV_AT_EPOCH')).toBe('35065');
  });

  it('writes BSTAR and the mean-motion derivatives in exponent form with 5 decimals', () => {
    // BSTAR 61583-4 => 0.61583e-4 = 6.1583e-5
    expect(kv(omm, 'BSTAR')).toBe('6.15830e-5 [1/ER]');
    // The derivative lines are tagged and in the same exponent format; value from the TLE field .00003068
    expect(kv(omm, 'MEAN_MOTION_DOT')).toMatch(/^3\.068\d*e-5 \[rev\/day2\]$/u);
    expect(kv(omm, 'MEAN_MOTION_DDOT')).toBe('0.00000e+0 [rev/day3]');
  });

  it('epoch year >= 57 is 19xx and year < 57 is 20xx', () => {
    // eslint-disable-next-line camelcase
    const l1_98 = patch(ISS1, 18, '98');
    // eslint-disable-next-line camelcase
    const l1_56 = patch(ISS1, 18, '56');
    // eslint-disable-next-line camelcase
    const l1_57 = patch(ISS1, 18, '57');

    expect(kv(OdmExporter.formatOmm(sat(l1_98)), 'EPOCH')!.slice(0, 4)).toBe('1998');
    expect(kv(OdmExporter.formatOmm(sat(l1_57)), 'EPOCH')!.slice(0, 4)).toBe('1957');
    expect(kv(OdmExporter.formatOmm(sat(l1_56)), 'EPOCH')!.slice(0, 4)).toBe('2056');
  });

  it('reads classification C and S, and falls back to U for any other letter', () => {
    expect(kv(OdmExporter.formatOmm(sat(patch(ISS1, 7, 'C'))), 'CLASSIFICATION_TYPE')).toBe('C');
    expect(kv(OdmExporter.formatOmm(sat(patch(ISS1, 7, 'S'))), 'CLASSIFICATION_TYPE')).toBe('S');
    expect(kv(OdmExporter.formatOmm(sat(patch(ISS1, 7, 'X'))), 'CLASSIFICATION_TYPE')).toBe('U');
  });

  it('reads a non-zero ephemeris type and a different element set number', () => {
    const l1 = patch(patch(ISS1, 62, '1'), 64, '  42');

    expect(kv(OdmExporter.formatOmm(sat(l1)), 'EPHEMERIS_TYPE')).toBe('1');
    expect(kv(OdmExporter.formatOmm(sat(l1)), 'ELEMENT_SET_NO')).toBe('42');
  });

  it('reads revolution number at epoch from columns 64-68 and treats blanks as 0', () => {
    expect(kv(OdmExporter.formatOmm(sat(ISS1, patch(ISS2, 63, '  123'))), 'REV_AT_EPOCH')).toBe('123');
    expect(kv(OdmExporter.formatOmm(sat(ISS1, patch(ISS2, 63, '    0'))), 'REV_AT_EPOCH')).toBe('0');
  });

  it('negative BSTAR and derivative keep their sign', () => {
    const l1 = patch(patch(ISS1, 33, '-.00003068'), 53, '-61583-4');
    const text = OdmExporter.formatOmm(sat(l1));

    expect(kv(text, 'BSTAR')).toBe('-6.15830e-5 [1/ER]');
    expect(kv(text, 'MEAN_MOTION_DOT')).toMatch(/^-3\.068\d*e-5 /u);
  });
});

describe('OdmExporter.formatOmmCatalog', () => {
  it('joins blocks with one blank line and numbers message ids from 1', () => {
    const catalog = OdmExporter.formatOmmCatalog([sat(), sat()], { messageId: 'B' });
    const parts = catalog.split('\n\n');
    const blocks = parts.filter((p) => p.startsWith('CCSDS_OMM_VERS'));

    expect(blocks).toHaveLength(2);
    expect(kv(blocks[0], 'MESSAGE_ID')).toBe('B-1');
    expect(kv(blocks[1], 'MESSAGE_ID')).toBe('B-2');
  });

  it('does not add message ids when none is given, and an empty catalog is an empty string', () => {
    expect(OdmExporter.formatOmmCatalog([sat(), sat()])).not.toContain('MESSAGE_ID');
    expect(OdmExporter.formatOmmCatalog([])).toBe('');
  });

  it('passes the other options (originator, comments) to each block without mutating the caller options', () => {
    const options = { originator: 'Z', comments: ['k'], messageId: 'M' };
    const catalog = OdmExporter.formatOmmCatalog([sat(), sat()], options);

    expect(catalog.split('ORIGINATOR = Z')).toHaveLength(3);
    expect(catalog.split('COMMENT k')).toHaveLength(3);
    expect(options.messageId).toBe('M');
  });
});
