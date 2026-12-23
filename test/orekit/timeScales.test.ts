import { describe, expect, it } from 'vitest';
import { EpochUTC, Seconds } from '../../src/main';

// Effective UTC midnights from ERFA's leap-second table. Orekit 14 AbsoluteDate
// confirms TAI - UTC on either side, with GNSSDate as the GPS reference.
const transitions = [
  '1972-07', '1973-01', '1974-01', '1975-01', '1976-01', '1977-01', '1978-01', '1979-01',
  '1980-01', '1981-07', '1982-07', '1983-07', '1985-07', '1988-01', '1990-01', '1991-01',
  '1992-07', '1993-07', '1994-07', '1996-01', '1997-07', '1999-01', '2006-01', '2009-01',
  '2012-07', '2015-07', '2017-01',
].map((month, index) => ({ month, offset: 11 + index }));

const gpsOrigin = Date.UTC(1980, 0, 6) / 1000;

describe('UTC leap-second boundaries', () => {
  it.each(transitions)('changes offset exactly at $month-01 UTC', ({ month, offset }) => {
    const midnight = Date.parse(`${month}-01T00:00:00Z`) / 1000;

    for (const microseconds of [-21, -20, -1, 0, 1]) {
      const utc = new EpochUTC((midnight + microseconds / 1e6) as Seconds);
      const expected = microseconds < 0 ? offset - 1 : offset;

      expect(utc.toTAI().posix).toBe(utc.posix + expected);
      expect(utc.toTT().posix).toBe(utc.posix + expected + 32.184);
      if (midnight > gpsOrigin) {
        const gps = utc.toGPS();
        const elapsed = utc.posix - gpsOrigin + expected - 19;

        expect(Math.abs(gps.week * 604800 + gps.seconds - elapsed)).toBeLessThan(5e-7);
        expect(Math.abs(gps.toUTC().posix - utc.posix)).toBeLessThan(5e-7);
      }
    }
  });
});
