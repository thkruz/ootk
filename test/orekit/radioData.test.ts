import { describe, expect, it } from 'vitest';
import { parseIgraSounding, validateTerrainSampling } from '../../src/observation/RadioData';

// First two levels of NOAA IGRA Key West 2026-01-01 00 UTC, with a shortened level count.
const ground = '21     0 101910B   13   159B  670    61   355    57';
const upper = '20    21 100232   154B  147B  697    55   345    69';
const header = '#USM00072201 2026 01 01 00 2301    2 ncdc-nws ncdc-gts  245531  -817886';
const data = [header, ground, upper].join('\r\n');
const options = { extendSurfaceToSeaLevel: true };

describe('Radio observation ingestion', () => {
  it('matches independent dry and vapor refractivity terms with the geopotential height conversion', () => {
    const sounding = parseIgraSounding(data, options);

    expect(sounding).toMatchObject({
      stationId: 'USM00072201', nominalTime: '2026 01 01 00', extendedSurface: true, skippedLevels: 0,
    });
    expect(sounding.stationHeightKm).toBeCloseTo(0.013000026585900066, 14);
    expect(sounding.topHeightKm).toBeCloseTo(0.1540037309182942, 14);
    expect(sounding.maxGapKm).toBeCloseTo(0.14100370433239412, 14);
    expect(sounding.profile.indices[0]).toBe(sounding.profile.indices[1]);
    expect((sounding.profile.indices[1] - 1) * 1e6).toBeCloseTo(327.6493548024079, 8);
    expect((sounding.profile.indices[2] - 1) * 1e6).toBeCloseTo(322.7084366958406, 8);
  });

  it('requires explicit downward extrapolation and checks coverage', () => {
    expect(() => parseIgraSounding(data)).toThrow();
    expect(() => parseIgraSounding(data, { ...options, maxGapKm: 0.14 })).toThrow();
    expect(() => parseIgraSounding(data, { ...options, minimumTopKm: 0.16 })).toThrow();
    const sea = parseIgraSounding(data.replace('   13 ', '    0 '));

    expect(sea.extendedSurface).toBe(false);
    expect(sea.profile.heightsKm).toHaveLength(2);
  });

  it('counts skipped missing humidity and duplicate levels', () => {
    const rows = [header.replace('    2 ', '    4 '), ground, upper.replace('  697', '-9999'), upper, upper];

    expect(parseIgraSounding(rows.join('\n'), options).skippedLevels).toBe(2);
  });

  it('rejects truncated soundings, unavailable surface levels and missing upper observations', () => {
    expect(() => parseIgraSounding([header, ground].join('\n'), options)).toThrow();
    expect(() => parseIgraSounding(data.replace('  670', '-8888'), options)).toThrow();
    expect(() => parseIgraSounding(data.replace('  697', '-9999'), options)).toThrow();
    expect(() => parseIgraSounding(data.replace('21 ', '20 '), options)).toThrow();
  });

  it('detects terrain decimation while allowing floating point grid rounding', () => {
    const samples = [0, 1, 2, 3, 4].map((i) => ({ distanceKm: i * 0.1, heightKm: 1 }));

    expect(validateTerrainSampling(samples, 0.1)).toBeCloseTo(0.1);
    expect(() => validateTerrainSampling([samples[0], samples[4]], 0.1)).toThrow();
    expect(() => validateTerrainSampling(samples, 0)).toThrow();
    expect(() => validateTerrainSampling(samples, NaN)).toThrow();
  });
});
