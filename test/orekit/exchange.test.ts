import { describe, expect, it } from 'vitest';
import { OdmExporter, OemParser, Satellite, TleLine1, TleLine2 } from '../../src/main';

const epoch = new Date('2024-04-09T12:00:00Z');
const satellite = new Satellite({
  tle1: '1 25544U 98067A   22203.46960946  .00003068  00000+0  61583-4 0  9996' as TleLine1,
  tle2: '2 25544  51.6415 161.8339 0005168  35.9781  54.7009 15.50067047350657' as TleLine2,
});
const metadata = { objectName: 'TEST', objectId: '1998-067A' };
const calendar = '2024-04-09T12:00:00';
const template = OdmExporter.formatOemFromStateVectors([satellite.toJ2000(epoch)], metadata);

describe('CCSDS KVN reference frames and epoch precision', () => {
  it('rotates position and velocity into the requested OEM frame', () => {
    const text = OdmExporter.formatOemFromStateVectors([satellite.toJ2000(epoch)], metadata, { refFrame: 'TEME' });
    const block = OemParser.parse(text).dataBlocks[0];
    const { position, velocity } = block.ephemeris[0];

    // Orekit 14 non-interpolating EME2000 to TEME transformVector, without EOP.
    expect(block.metadata.REF_FRAME).toBe('TEME');
    expect(Math.hypot(position.x + 4141.282459975569, position.y + 787.402549530991, position.z + 5316.562613177465))
      .toBeLessThan(1e-6);
    expect(Math.hypot(velocity.x - 1.649473180270614, velocity.y + 7.477183496030491, velocity.z + 0.182014383686337))
      .toBeLessThan(1e-9);
  });

  it.each(['TEME', 'EME2000'] as const)('keeps OPM elements in the %s Cartesian plane', (refFrame) => {
    const text = OdmExporter.formatOpm(satellite, epoch, { refFrame, includeKeplerian: true });
    const value = (key: string) => parseFloat(text.split(`\n${key} = `)[1]);
    // The plane normal is r cross v, independent of any element conversion.
    const hx = value('Y') * value('Z_DOT') - value('Z') * value('Y_DOT');
    const hy = value('Z') * value('X_DOT') - value('X') * value('Z_DOT');
    const hz = value('X') * value('Y_DOT') - value('Y') * value('X_DOT');

    expect(value('INCLINATION')).toBeCloseTo(Math.atan2(Math.hypot(hx, hy), hz) * 180 / Math.PI, 7);
    expect(value('RA_OF_ASC_NODE')).toBeCloseTo((Math.atan2(hx, -hy) * 180 / Math.PI + 360) % 360, 7);
  });

  it.each([['UTC', 0], ['TAI', 37], ['GPS', 18], ['TT', 69.184]] as const)('retains calendar and ordinal fractions on the %s scale', (system, offset) => {
    for (const day of [calendar, '2024-100T12:00:00']) {
      const text = template.replace('TIME_SYSTEM = UTC', `TIME_SYSTEM = ${system}`)
        .replaceAll(`${calendar}.000000`, `${day}.000789`);
      const { posix } = OemParser.parse(text).dataBlocks[0].ephemeris[0].epoch;

      expect(Math.abs(posix - epoch.getTime() / 1000 + offset - 0.000789)).toBeLessThan(3e-7);
    }
  });

  it('preserves microseconds in OEM metadata and state rows through UTC re-export', () => {
    const text = template.replaceAll(`${calendar}.000000`, `${calendar}.000789`);
    const { ephemeris } = OemParser.parse(text).dataBlocks[0];
    const output = OdmExporter.formatOemFromStateVectors(ephemeris, metadata);

    expect(output).toContain(`START_TIME = ${calendar}.000789`);
    expect(output).toContain(`STOP_TIME = ${calendar}.000789`);
    expect(output).toContain(`\n${calendar}.000789  `);
  });
});
