import { ClassicalElements, EpochUTC, ITRF, J2000, Kilometers, KilometersPerSecond, OrbitRegime, Radians, Vector3D } from '../../main';

const TAU = 2 * Math.PI;
const MU = 398600.4415;
const epoch = EpochUTC.fromDateTime(new Date('2024-01-14T14:39:39.914Z'));

const make = (a: number, e: number, iDeg: number, oDeg: number, wDeg: number, vDeg: number) =>
  new ClassicalElements({
    epoch,
    semimajorAxis: a as Kilometers,
    eccentricity: e,
    inclination: (iDeg * Math.PI / 180) as Radians,
    rightAscension: (oDeg * Math.PI / 180) as Radians,
    argPerigee: (wDeg * Math.PI / 180) as Radians,
    trueAnomaly: (vDeg * Math.PI / 180) as Radians,
  });

const roundTrip = (c: ClassicalElements) => {
  const { position, velocity } = c.toPositionVelocity();

  return ClassicalElements.fromStateVector(new J2000(epoch, position, velocity));
};

const angDiff = (x: number, y: number) => {
  const d = Math.abs(x - y) % TAU;

  return Math.min(d, TAU - d);
};

describe('ClassicalElements.fromStateVector round trips (mutation)', () => {
  it('throws for a non-inertial state vector', () => {
    const itrf = new ITRF(epoch, new Vector3D<Kilometers>(7000 as Kilometers, 0 as Kilometers, 0 as Kilometers), new Vector3D<KilometersPerSecond>(0 as KilometersPerSecond, 7.5 as KilometersPerSecond, 0 as KilometersPerSecond));

    expect(() => ClassicalElements.fromStateVector(itrf)).toThrow('State vector must be in inertial frame (like J2000).');
  });

  const incl = [30, 80, 100, 150];
  const raans = [20, 100, 200, 300];
  const args = [10, 130, 250, 340];
  const nus = [15, 100, 200, 350];

  it.each(incl.flatMap((i) => raans.flatMap((o) => args.map((w) => [i, o, w]))))(
    'recovers elements for i=%s raan=%s w=%s across all anomaly quadrants',
    (i, o, w) => {
      nus.forEach((nu) => {
        const src = make(9000, 0.3, i, o, w, nu);
        const out = roundTrip(src);

        expect(out.semimajorAxis).toBeCloseTo(9000, 5);
        expect(out.eccentricity).toBeCloseTo(0.3, 9);
        expect(angDiff(out.inclination, src.inclination)).toBeLessThan(1e-9);
        expect(out.rightAscension).toBeGreaterThanOrEqual(0);
        expect(out.rightAscension).toBeLessThan(TAU);
        expect(angDiff(out.rightAscension, src.rightAscension)).toBeLessThan(1e-9);
        expect(out.argPerigee).toBeGreaterThanOrEqual(0);
        expect(out.argPerigee).toBeLessThan(TAU);
        expect(angDiff(out.argPerigee, src.argPerigee)).toBeLessThan(1e-9);
        expect(out.trueAnomaly).toBeGreaterThanOrEqual(0);
        expect(out.trueAnomaly).toBeLessThan(TAU);
        expect(angDiff(out.trueAnomaly, src.trueAnomaly)).toBeLessThan(1e-9);
      });
    },
  );

  it.each([30, 100, 170])('circular inclined orbit i=%s: w=0 and v holds the argument of latitude', (iDeg) => {
    [20, 200].forEach((o) => {
      [10, 95, 185, 275, 350].forEach((u) => {
        // Exactly circular (e = 0): the argument of latitude is the angle from the node, taken as true anomaly with w = 0
        const out = roundTrip(make(7000, 0, iDeg, o, 0, u));

        expect(out.argPerigee).toBe(0);
        expect(angDiff(out.rightAscension, o * Math.PI / 180)).toBeLessThan(1e-9);
        expect(angDiff(out.trueAnomaly, u * Math.PI / 180)).toBeLessThan(1e-9);
        expect(out.trueAnomaly).toBeGreaterThanOrEqual(0);
        expect(out.trueAnomaly).toBeLessThan(TAU);
      });
    });
  });

  it('circular orbit with raan above 180 deg returns raan in [0, 2pi)', () => {
    const out = roundTrip(make(7000, 0, 40, 250, 0, 60));

    expect(out.rightAscension).toBeCloseTo(250 * Math.PI / 180, 9);
  });

  it.each([0, 180])('equatorial i=%s deg, elliptical: node 0, w is the true longitude of periapsis', (iDeg) => {
    const sgn = iDeg === 0 ? 1 : -1;

    // For i = 0 position angle from +X is w + nu; for i = 180 it is measured clockwise (rotX(-pi) mirror)
    [20, 140, 230, 330].forEach((w) => {
      [10, 120, 200, 300].forEach((nu) => {
        const src = make(9000, 0.2, iDeg, 0, w, nu);
        const { position, velocity } = src.toPositionVelocity();

        expect(Math.sign(position.y)).toBe(Math.sign(sgn * Math.sin((w + nu) * Math.PI / 180)));
        const out = ClassicalElements.fromStateVector(new J2000(epoch, position, velocity));

        expect(out.rightAscension).toBe(0);
        expect(angDiff(out.inclination, iDeg * Math.PI / 180)).toBeLessThan(1e-9);
        expect(angDiff(out.argPerigee, w * Math.PI / 180)).toBeLessThan(1e-9);
        expect(angDiff(out.trueAnomaly, nu * Math.PI / 180)).toBeLessThan(1e-9);
        expect(out.argPerigee).toBeGreaterThanOrEqual(0);
        expect(out.argPerigee).toBeLessThan(TAU);
        expect(out.trueAnomaly).toBeGreaterThanOrEqual(0);
        expect(out.trueAnomaly).toBeLessThan(TAU);
      });
    });
  });

  it.each([0, 180])('equatorial i=%s deg, circular: w=0, v is the true longitude', (iDeg) => {
    const sgn = iDeg === 0 ? 1 : -1;

    [10, 100, 190, 280].forEach((lon) => {
      const src = make(7000, 0, iDeg, 0, 0, lon);
      const { position, velocity } = src.toPositionVelocity();
      const out = ClassicalElements.fromStateVector(new J2000(epoch, position, velocity));
      const expected = (((sgn * Math.atan2(position.y, position.x)) % TAU) + TAU) % TAU;

      expect(out.rightAscension).toBe(0);
      expect(out.argPerigee).toBe(0);
      expect(angDiff(out.trueAnomaly, expected)).toBeLessThan(1e-9);
      expect(out.trueAnomaly).toBeGreaterThanOrEqual(0);
      expect(out.trueAnomaly).toBeLessThan(TAU);
    });
  });

  it('an equatorial prograde orbit built directly from a state vector gives i=0', () => {
    // r along +Y, v along -X: counter-clockwise, h = +Z
    const pos = new Vector3D<Kilometers>(0 as Kilometers, 7000 as Kilometers, 0 as Kilometers);
    const vel = new Vector3D<KilometersPerSecond>(-Math.sqrt(MU / 7000) as KilometersPerSecond, 0 as KilometersPerSecond, 0 as KilometersPerSecond);
    const out = ClassicalElements.fromStateVector(new J2000(epoch, pos, vel));

    expect(out.inclination).toBeCloseTo(0, 12);
    expect(out.trueAnomaly).toBeCloseTo(Math.PI / 2, 9);
  });

  it('an equatorial retrograde orbit built directly from a state vector gives i=pi and clockwise longitude', () => {
    // r along +Y, v along +X: clockwise, h = -Z. Clockwise longitude of +Y is 3pi/2 (measured clockwise from +X).
    const pos = new Vector3D<Kilometers>(0 as Kilometers, 7000 as Kilometers, 0 as Kilometers);
    const vel = new Vector3D<KilometersPerSecond>(Math.sqrt(MU / 7000) as KilometersPerSecond, 0 as KilometersPerSecond, 0 as KilometersPerSecond);
    const out = ClassicalElements.fromStateVector(new J2000(epoch, pos, vel));

    expect(out.inclination).toBeCloseTo(Math.PI, 12);
    expect(out.trueAnomaly).toBeCloseTo(1.5 * Math.PI, 9);
  });

  it('a slightly inclined (below the 1e-11 node threshold is not reachable) orbit with a tiny node still uses the node branch', () => {
    const out = roundTrip(make(9000, 0.2, 0.001, 50, 70, 30));

    expect(angDiff(out.rightAscension, 50 * Math.PI / 180)).toBeLessThan(1e-6);
    expect(angDiff(out.argPerigee, 70 * Math.PI / 180)).toBeLessThan(1e-6);
  });
});

describe('ClassicalElements derived quantities (mutation)', () => {
  it('revsPerDay of a geosynchronous orbit is about 1.0027 and period*revs = 1440', () => {
    // Sidereal day 86164.0905 s: a = (mu (T/2pi)^2)^(1/3) = 42164.17 km
    const c = make(42164.17, 0, 0, 0, 0, 0);

    expect(c.revsPerDay).toBeCloseTo(86400 / 86164.0905, 4);
    expect(c.revsPerDay * c.period).toBeCloseTo(1440, 9);
  });

  it('period of a 7000 km orbit is 97.14 min (2 pi sqrt(a^3/mu))', () => {
    expect(make(7000, 0, 0, 0, 0, 0).period).toBeCloseTo(97.14194, 4);
  });

  describe('getOrbitRegime', () => {
    it('GEO for 1 rev/day with e below 0.01', () => {
      expect(make(42164.17, 0.005, 0, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.GEO);
      expect(make(42164.17, 0.0099, 0, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.GEO);
    });
    it('e of exactly 0.01 at GEO rate is not GEO', () => {
      expect(make(42164.17, 0.01, 0, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.OTHER);
    });
    it('GEO band edges by revs per day', () => {
      // n = 0.985 and 1.015 rev/day are outside the 0.99..1.01 band; a from n: a = (mu (86400/(2 pi n))^2)^(1/3)
      const aOf = (n: number) => Math.cbrt(MU * (86400 / (TAU * n)) ** 2);

      expect(make(aOf(0.9905), 0, 0, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.GEO);
      expect(make(aOf(1.0095), 0, 0, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.GEO);
      expect(make(aOf(0.9895), 0, 0, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.OTHER);
      expect(make(aOf(1.0105), 0, 0, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.OTHER);
    });
    it('MEO needs e <= 0.25, perigee altitude >= 2000 and apogee altitude <= 31570', () => {
      expect(make(26560, 0.01, 55, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.MEO); // GPS
      expect(make(15000, 0.25, 0, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.MEO);
      expect(make(15000, 0.2501, 0, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.HEO);
      // perigee altitude 822 km (below 2000), apogee altitude 2422 km: LEO, not MEO
      expect(make(8000, 0.1, 0, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.LEO);
      // apogee altitude 35622 km (above 31570), perigee 5000+: not MEO, not GEO band
      expect(make(35000, 0.2, 0, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.OTHER);
      // just inside and outside the perigee limit (altitude 2000 -> radius 8378.137)
      expect(make(8378.2, 0, 0, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.MEO);
      expect(make(8378.0, 0, 0, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.LEO);
      // just inside and outside the apogee limit (altitude 31570 -> radius 37948.137)
      expect(make(37948.0, 0, 0, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.MEO);
      expect(make(37948.3, 0, 0, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.OTHER);
    });
    it('LEO for >= 11.25 rev/day with e <= 0.25, HEO for e > 0.25', () => {
      expect(make(7000, 0.001, 51, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.LEO);
      expect(make(7000, 0.25, 51, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.LEO);
      expect(make(7000, 0.2501, 51, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.HEO);
      expect(make(26600, 0.72, 63, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.HEO); // Molniya
    });
    it('LEO / OTHER by revs per day at e=0.1 with perigee below the MEO band', () => {
      const aOf = (n: number) => Math.cbrt(MU * (86400 / (TAU * n)) ** 2);

      expect(make(aOf(11.3), 0.1, 0, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.LEO);
      expect(make(aOf(11.2), 0.1, 0, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.OTHER);
    });
    it('OTHER for slow low-eccentricity orbits above the MEO band', () => {
      expect(make(45000, 0.05, 0, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.OTHER);
    });
  });
});

describe('ClassicalElements toEquinoctialElements (mutation)', () => {
  const D = Math.PI / 180;

  it('prograde: I=1, h/k use w+raan, p/q use tan(i/2)', () => {
    const c = make(9000, 0.1, 40, 70, 30, 50);
    const eq = c.toEquinoctialElements();

    expect(eq.I).toBe(1);
    expect(eq.h).toBeCloseTo(0.1 * Math.sin(100 * D), 12);
    expect(eq.k).toBeCloseTo(0.1 * Math.cos(100 * D), 12);
    expect(eq.p).toBeCloseTo(Math.tan(20 * D) * Math.sin(70 * D), 12);
    expect(eq.q).toBeCloseTo(Math.tan(20 * D) * Math.cos(70 * D), 12);
  });

  it('retrograde (i > 90 deg): I=-1, h/k use w-raan, p/q use cot(i/2)', () => {
    const c = make(9000, 0.1, 120, 70, 30, 50);
    const eq = c.toEquinoctialElements();

    expect(eq.I).toBe(-1);
    expect(eq.h).toBeCloseTo(0.1 * Math.sin(-40 * D), 12);
    expect(eq.k).toBeCloseTo(0.1 * Math.cos(-40 * D), 12);
    expect(eq.p).toBeCloseTo(Math.sin(70 * D) / Math.tan(60 * D), 12);
    expect(eq.q).toBeCloseTo(Math.cos(70 * D) / Math.tan(60 * D), 12);
  });

  it('i of exactly 90 deg is treated as prograde (I=1)', () => {
    const c = new ClassicalElements({
      epoch, semimajorAxis: 9000 as Kilometers, eccentricity: 0.1, inclination: (Math.PI / 2) as Radians,
      rightAscension: 1 as Radians, argPerigee: 0.5 as Radians, trueAnomaly: 0.3 as Radians,
    });

    expect(c.toEquinoctialElements().I).toBe(1);
  });

  it('inverse: classical -> equinoctial -> classical recovers the elements for both senses', () => {
    [40, 120].forEach((iDeg) => {
      const c = make(9000, 0.1, iDeg, 70, 30, 50);
      const back = c.toEquinoctialElements().toClassicalElements();

      expect(back.semimajorAxis).toBeCloseTo(9000, 6);
      expect(back.eccentricity).toBeCloseTo(0.1, 9);
      expect(back.inclination).toBeCloseTo(iDeg * D, 9);
      expect(angDiff(back.rightAscension, 70 * D)).toBeLessThan(1e-9);
      expect(angDiff(back.argPerigee, 30 * D)).toBeLessThan(1e-9);
      expect(angDiff(back.trueAnomaly, 50 * D)).toBeLessThan(1e-9);
    });
  });
});

describe('ClassicalElements propagate (mutation)', () => {
  const solveKepler = (m: number, e: number) => {
    let ea = m;

    for (let k = 0; k < 200; k++) {
      ea -= (ea - e * Math.sin(ea) - m) / (1 - e * Math.cos(ea));
    }

    return ea;
  };

  it.each([0.1, 0.5, 0.85, 0.95])('matches an independent Kepler solution for e=%s over several mean anomalies', (e) => {
    const a = 20000;
    const n = Math.sqrt(MU / a ** 3);
    const c0 = make(a, e, 30, 40, 50, 0); // at perigee, M0 = 0

    [-3000, -500, 1, 200, 3000, 9000, 40000].forEach((dt) => {
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      const out = c0.propagate(epoch.roll(dt));
      const m = (n * dt) % TAU;
      const ea = solveKepler(m, e);
      const nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(ea / 2), Math.sqrt(1 - e) * Math.cos(ea / 2));

      expect(angDiff(out.trueAnomaly, nu)).toBeLessThan(1e-8);
      expect(out.trueAnomaly).toBeGreaterThanOrEqual(0);
      expect(out.trueAnomaly).toBeLessThan(TAU);
    });
  });

  it('propagating from a non-perigee start adds mean motion times dt to the mean anomaly', () => {
    const e = 0.3;
    const a = 12000;
    const n = Math.sqrt(MU / a ** 3);
    const nu0 = 2.4;
    const ea0 = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu0 / 2), Math.sqrt(1 + e) * Math.cos(nu0 / 2));
    const m0 = ea0 - e * Math.sin(ea0);
    const dt = 1800;
    const ea = solveKepler(m0 + n * dt, e);
    const nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(ea / 2), Math.sqrt(1 - e) * Math.cos(ea / 2));
    const out = new ClassicalElements({
      epoch, semimajorAxis: a as Kilometers, eccentricity: e, inclination: 0.5 as Radians,
      rightAscension: 1 as Radians, argPerigee: 2 as Radians, trueAnomaly: nu0 as Radians,
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    }).propagate(epoch.roll(dt));

    expect(angDiff(out.trueAnomaly, nu)).toBeLessThan(1e-9);
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(out.epoch.toString()).toBe(epoch.roll(dt).toString());
  });
});

describe('ClassicalElements J2 nodal precession (mutation)', () => {
  it('matches the textbook rate for a=7500 km, e=0.3, i=60 deg', () => {
    // -3/2 J2 (Re/a)^2 n cos(i) / (1-e^2)^2 with J2 = 1.08262668355315e-3, Re = 6378.1363 km, mu = 398600.4415
    // computed offline: -6.892856913210089e-7 rad/s
    const c = make(7500, 0.3, 60, 10, 0, 0);

    expect(c.nodalPrecessionRate).toBeCloseTo(-6.892856913210089e-7, 15);
  });

  it('is positive for retrograde and zero for polar orbits', () => {
    expect(make(7500, 0.1, 100, 0, 0, 0).nodalPrecessionRate).toBeGreaterThan(0);
    expect(Math.abs(make(7500, 0.1, 90, 0, 0, 0).nodalPrecessionRate)).toBeLessThan(1e-18);
  });

  it('sun-synchronous 98.7 deg at 7078 km precesses about +0.9856 deg/day', () => {
    const c = make(7078.137, 0.0001, 98.19, 0, 0, 0);
    const degPerDay = c.nodalPrecessionRate * 86400 * 180 / Math.PI;

    expect(degPerDay).toBeGreaterThan(0.9);
    expect(degPerDay).toBeLessThan(1.1);
  });

  it('normalizedRaan adds rate * dt and wraps into [0, 2pi)', () => {
    const c = make(7500, 0.3, 60, 10, 0, 0);
    const dt = 86400;
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    const out = c.normalizedRaan(epoch.roll(dt));

    expect(out).toBeCloseTo(10 * Math.PI / 180 + (-6.892856913210089e-7) * dt, 12);
    // Downward wrap: raan 0.001 rad with a negative rate becomes just below 2pi
    const lowRaan = make(7500, 0.3, 60, 0, 0, 0);
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    const wrapped = lowRaan.normalizedRaan(epoch.roll(dt));

    expect(wrapped).toBeCloseTo(TAU - 6.892856913210089e-7 * dt, 12);
    // Upward wrap: retrograde with raan near 2pi
    const retro = make(7500, 0.3, 120, 359.99, 0, 0);
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    const up = retro.normalizedRaan(epoch.roll(dt));

    expect(up).toBeGreaterThanOrEqual(0);
    expect(up).toBeLessThan(0.06);
    expect(up).toBeCloseTo(359.99 * Math.PI / 180 + 6.892856913210089e-7 * dt - TAU, 12);
  });

  it('normalizedRaan for an earlier epoch moves RAAN the opposite way', () => {
    const c = make(7500, 0.3, 60, 10, 0, 0);

    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(c.normalizedRaan(epoch.roll(-86400))).toBeCloseTo(10 * Math.PI / 180 + 6.892856913210089e-7 * 86400, 12);
  });
});

describe('ClassicalElements toJ2000 (mutation)', () => {
  it('returns a J2000 state with the elements epoch and the perifocal-rotated state', () => {
    const c = make(7000, 0, 0, 0, 0, 0);
    const j = c.toJ2000();

    expect(j).toBeInstanceOf(J2000);
    expect(j.epoch.toString()).toBe(epoch.toString());
    // Circular equatorial at true anomaly 0: r = (a, 0, 0), v = (0, sqrt(mu/a), 0)
    expect(j.position.x).toBeCloseTo(7000, 9);
    expect(j.position.y).toBeCloseTo(0, 9);
    expect(j.velocity.y).toBeCloseTo(Math.sqrt(MU / 7000), 9);
  });
});

describe('ClassicalElements exact-boundary cases (round 3)', () => {
  const polar = (speed: number) =>
    ClassicalElements.fromStateVector(new J2000(
      epoch,
      new Vector3D(7000 as Kilometers, 0 as Kilometers, 0 as Kilometers),
      new Vector3D(0 as KilometersPerSecond, 0 as KilometersPerSecond, speed as KilometersPerSecond),
    ));

  it('polar circular orbit at the ascending node: RAAN, argument of latitude and true anomaly are exactly 0 (not 2 pi)', () => {
    // position on +x, velocity along +z: node on +x, so RAAN = 0 and the satellite sits exactly on the ascending node
    const c = polar(Math.sqrt(MU / 7000));

    expect(c.inclination).toBeCloseTo(Math.PI / 2, 12);
    expect(c.eccentricity).toBeLessThan(1e-11);
    expect(c.rightAscension).toBe(0);
    expect(c.argPerigee).toBe(0);
    expect(c.trueAnomaly).toBe(0);
  });

  it('polar eccentric orbit with perigee at the ascending node: RAAN, argument of perigee and true anomaly are exactly 0', () => {
    // pos . vel = 0 and speed above circular: the position is the perigee, on the ascending node
    const c = polar(Math.sqrt(MU / 7000) * 1.1);

    expect(c.eccentricity).toBeCloseTo(1.1 * 1.1 - 1, 12);
    expect(c.rightAscension).toBe(0);
    expect(c.argPerigee).toBe(0);
    expect(c.trueAnomaly).toBe(0);
  });

  it('eccentricity of exactly 0.25 below the MEO perigee floor and at under 11.25 rev/day is OTHER, not HEO', () => {
    // a = 10000 km: perigee altitude 1121.9 km (< 2000), 8.68 rev/day (< 11.25)
    const c = make(10000, 0.25, 0, 0, 0, 0);

    expect(c.revsPerDay).toBeLessThan(11.25);
    expect(c.perigee).toBeLessThan(2000);
    expect(c.getOrbitRegime()).toBe(OrbitRegime.OTHER);
    expect(make(10000, 0.2501, 0, 0, 0, 0).getOrbitRegime()).toBe(OrbitRegime.HEO);
  });

  describe('regime rate boundaries hit exactly (gravitational parameter tuned so revsPerDay equals the limit in floating point)', () => {
    const withMu = (a: number, e: number, mu: number) =>
      new ClassicalElements({
        epoch, semimajorAxis: a as Kilometers, eccentricity: e, inclination: 0 as Radians,
        rightAscension: 0 as Radians, argPerigee: 0 as Radians, trueAnomaly: 0 as Radians, mu,
      });

    it('exactly 0.99 rev/day with e = 0 is GEO', () => {
      const c = withMu(42000, 0, 384017.05449226097);

      expect(c.revsPerDay).toBe(0.99);
      expect(c.getOrbitRegime()).toBe(OrbitRegime.GEO);
    });

    it('exactly 1.01 rev/day with e = 0 is GEO', () => {
      const c = withMu(42000, 0, 399689.620740287);

      expect(c.revsPerDay).toBe(1.01);
      expect(c.getOrbitRegime()).toBe(OrbitRegime.GEO);
    });

    it('exactly 11.25 rev/day below the MEO perigee floor is LEO', () => {
      const c = withMu(8000, 0.1, 342694.59726004704);

      expect(c.revsPerDay).toBe(11.25);
      expect(c.perigee).toBeLessThan(2000);
      expect(c.getOrbitRegime()).toBe(OrbitRegime.LEO);
    });
  });
});
