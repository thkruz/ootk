import { describe, expect, it } from 'vitest';
import { defaultEarthOrientationData as eop, EarthOrientationData, EpochUTC, Seconds } from '../../src/main';

const at = (iso: string, offset = 0) => new EpochUTC((Date.parse(`${iso}Z`) / 1000 + offset) as Seconds);

// Orekit 14 EOPHistory, IERS 2010 with simple EOP. UTC labels shifted by 0.123456 s.
// The last two probes span the final leap of 2016, which makes that UTC day 86401 s long.
const controls: [string, number, number, number, number, number, number][] = [
  [
    '1980-01-06T12:00:00', 0.63055624643373, 6.035930260539234e-7, 1.1677949393631273e-6,
    0.002444625114120587, -2.1998724163843858e-8, -3.736701181022405e-9,
  ],
  [
    '2016-12-31T18:00:00', -0.40845556915062, 3.907160641518551e-7, 1.2750433406804446e-6,
    0.0009936237547217455, -9.188732582864744e-11, -2.6588969561270073e-10,
  ],
  [
    '2017-01-01T00:00:00', 0.59129749855885, 3.900326033503189e-7, 1.2754187461645994e-6,
    0.0010342002068546164, -9.21146409759017e-11, -2.763438548063243e-10,
  ],
];

describe('IERS daily Earth orientation', () => {
  it.each(controls)('matches Orekit at %s + 0.123456 s', (iso, dut1, xp, yp, lod, dx, dy) => {
    const sample = eop.at(at(iso, 0.123456))!;

    expect(sample.predicted).toBe(false);
    expect(sample.dut1).toBeCloseTo(dut1, 12);
    expect(sample.xp).toBeCloseTo(xp, 17);
    expect(sample.yp).toBeCloseTo(yp, 17);
    expect(sample.lod).toBeCloseTo(lod, 13);
    expect(sample.dx).toBeCloseTo(dx, 18);
    expect(sample.dy).toBeCloseTo(dy, 18);
  });

  it('selects Bulletin B over simultaneous Bulletin A estimates and uses A for LOD', () => {
    const arcsecond = Math.PI / 648000;
    const row = eop.at(at('2017-01-01T00:00:00'))!;

    expect(row.dut1).toBe(0.5912975);
    expect(row.lod).toBe(0.0010342);
    expect(row.xp / arcsecond).toBeCloseTo(0.080450, 12);
    expect(row.yp / arcsecond).toBeCloseTo(0.263074, 12);
    expect(row.dx / arcsecond).toBeCloseTo(-0.000019, 12);
    expect(row.dy / arcsecond).toBeCloseTo(-0.000057, 12);
  });

  it('includes the first and last midnight without extrapolating', () => {
    const first = new EpochUTC((eop.startMjd - 40587) * 86400 as Seconds);
    const last = new EpochUTC((eop.endMjd - 40587) * 86400 as Seconds);

    expect(eop.at(first)).not.toBeNull();
    expect(eop.at(last)).not.toBeNull();
    expect(eop.at(first.roll(-0.000001 as Seconds))).toBeNull();
    expect(eop.at(last.roll(0.000001 as Seconds))).toBeNull();
  });

  it('applies the new UTC offset when a custom bulletin ends on a leap transition', () => {
    const custom = EarthOrientationData.fromFinals2000A([
      '161231 57753.00 I  0.081400 0.000052  0.263094 0.000039  I-0.4077601 0.0000078  0.8842 0.0055',
      '17 1 1 57754.00 I  0.080504 0.000028  0.263145 0.000028  I 0.5912821 0.0000077  1.0342 0.0050',
    ].join('\n'));

    expect(custom.at(at('2017-01-01T00:00:00'))?.dut1).toBe(0.5912821);
  });

  const rows = [
    '261223 61397.00 P  0.083889 0.001666  0.350906 0.001454  P-0.1139528 0.0000564                 P     0.404    0.128     0.066    0.160',
    '261224 61398.00 P  0.083200 0.001819  0.351884 0.001624  P-0.1147156 0.0000605                 P     0.401    0.128     0.067    0.160',
    '261225 61399.00 P  0.082561 0.001963  0.352839 0.001788  P-0.1155401 0.0005500                 P     0.399    0.128     0.069    0.160',
    '261226 61400.00',
  ];

  it('accepts forecast rows without LOD, labels them and ignores blank date-only lines', () => {
    const custom = EarthOrientationData.fromFinals2000A(rows.join('\r\n'));
    const sample = custom.at(at('2026-12-24T00:00:00'))!;

    expect(custom.endMjd).toBe(61399);
    expect(sample.dut1).toBe(-0.1147156);
    expect(sample.predicted).toBe(true);
    expect(sample.lod).toBeCloseTo((0.1155401 - 0.1139528) / 2, 13);
    expect(sample.dx).toBeCloseTo(0.000401 * Math.PI / 648000, 18);
    expect(custom.at(at('2026-12-26T00:00:00'))).toBeNull();
  });

  it('rejects malformed, duplicate and missing days', () => {
    for (const text of ['', 'invalid', rows[0], [rows[0], rows[0]].join('\n'), [rows[0], rows[2]].join('\n')]) {
      expect(() => EarthOrientationData.fromFinals2000A(text)).toThrow(RangeError);
    }
  });
});
