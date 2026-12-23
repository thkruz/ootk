import {
  AtmosphericDrag, EpochUTC, ForceModel, ITRF, J2000, Kilometers, KilometersPerSecond, Vector3D,
} from '../../main';

const at = (date: string) => EpochUTC.fromDateTimeString(date);
const params = [500, 10, 2.2, 4] as const;
const observations = [
  { date: '2024-03-01', f107: 125 },
  { date: '2024-02-28', f107: 92 },
  { date: '2024-02-29', f107: 103 },
];

describe('observed solar flux for Harris-Priester drag', () => {
  it('uses two UTC calendar days of lag across leap day, in either propagation direction', () => {
    const drag = new AtmosphericDrag(...params, { observations });

    expect(drag.solarFluxAt(at('2024-03-02T00:00:00Z'))).toBe(103);
    expect(drag.solarFluxAt(at('2024-03-01T23:59:59.999Z'))).toBe(92);
    expect(drag.solarFluxAt(at('2024-03-03T00:00:00Z'))).toBe(125);
  });

  it('uses a snapshot and falls back across gaps without borrowing future or stale data', () => {
    const input = [observations[0], observations[1]];
    const drag = new AtmosphericDrag(...params, { observations: input, fallback: 111 });

    input.splice(0, 2, { date: '2024-02-28', f107: 50 });
    expect(drag.solarFluxAt(at('2024-03-01T00:00:00Z'))).toBe(92);
    expect(drag.solarFluxAt(at('2024-03-02T00:00:00Z'))).toBe(111);
    expect(drag.solarFluxAt(at('2024-02-29T00:00:00Z'))).toBe(111);
    expect(drag.solarFluxAt(at('2024-03-04T00:00:00Z'))).toBe(111);
    expect(new AtmosphericDrag(...params, { observations: [] }).solarFluxAt(at('2024-03-01T00:00:00Z'))).toBe(150);
  });

  it('applies the observed flux through ForceModel at a CHAMP position across New Year', () => {
    // CHAMP accelerometer archive, doi:10.5281/zenodo.14962917, 2003 day 1. GFZ observed F10.7 for Dec 30.
    const t = at('2003-01-01T00:00:07Z');
    const position = new Vector3D<Kilometers>(
      -2025.021138602335 as Kilometers, -4584.951093180435 as Kilometers, 4563.451555764833 as Kilometers,
    );
    const velocity = new Vector3D<KilometersPerSecond>(
      7 as KilometersPerSecond, 0 as KilometersPerSecond, 0 as KilometersPerSecond,
    );
    const state = new J2000(t, new ITRF(t, position, Vector3D.origin as Vector3D<KilometersPerSecond>).toJ2000().position, velocity);
    const flux = { observations: [{ date: '2002-12-30', f107: 113.8 }] };
    const observed = new ForceModel().setAtmosphericDrag(...params, flux).acceleration(state);
    const fixed = new AtmosphericDrag(...params, 113.8).acceleration(state);
    const mean = new AtmosphericDrag(...params).acceleration(state);

    expect(observed).toEqual(fixed);
    // Solar multiplier at 410.0462345136193 km radial height above WGS84.
    expect(observed.magnitude() / mean.magnitude()).toBeCloseTo(0.5605970974789672, 10);
  });

  it.each(['2023-02-29', '2024-04-31', '2024-03-01T12:00Z', 'invalid'])('rejects invalid date %s', (date) => {
    expect(() => new AtmosphericDrag(...params, { observations: [{ date, f107: 100 }] })).toThrow(RangeError);
  });

  it.each([0, -1, NaN, Infinity])('rejects invalid observed and fallback SFU %s', (f107) => {
    expect(() => new AtmosphericDrag(...params, { observations: [{ date: '2024-01-01', f107 }] })).toThrow(RangeError);
    expect(() => new AtmosphericDrag(...params, { observations, fallback: f107 })).toThrow(RangeError);
  });

  it('rejects duplicate dates independently of input order', () => {
    expect(() => new AtmosphericDrag(...params, { observations: [...observations, observations[0]] })).toThrow(RangeError);
  });
});
