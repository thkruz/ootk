# Orekit comparison

The normal OOTK test suite reads checked-in numeric fixtures. It requires no Java installation, network or Orekit runtime. These are our tests against independent outputs, with no Java libraries in the npm package.

## Reproduce

- Run `pnpm exec vitest run test/orekit src/propagator/__tests__/propagation.property.test.ts` from the repository root.
- After regenerating vectors.json, run `python test/orekit/erfa_vectors.py` with Python 3.12, pyerfa 2.0.1.4 and NumPy 1.26.4. Only the epoch strings go into the ERFA calculations. The script writes erfa.json and prints the separate Earth orientation experiment below.
- To refresh the fixtures, use JDK 21 and Node 24. Run `node test/orekit/generate.mjs` and review the diff before committing. The generator caches [Orekit 14.0](https://repo.maven.apache.org/maven2/org/orekit/orekit/14.0/) and Hipparchus 5.0 in a temporary directory. Override with `OREKIT_CACHE` for offline runs. Each jar is checked against sha256.json. Both projects use Apache-2.0. Never commit the jars.
- Generate.java reads TLE lines only. It never reads OOTK positions or velocities. TLE input comes from the existing Python SGP4 corpus and the synthetic #76 case. Orekit computes the answers in a separate process. The generator converts SI distances and velocities to km and km/s. The UTC step table uses the [IERS leap-second history](https://hpiers.obspm.fr/iers/bul/bulc/Leap_Second.dat) from 1972 onward. Do not use it for pre-1972 UTC.

## Measured scope

| Comparison | Inputs and tolerance | Result |
| --- | --- | --- |
| SGP4 and SDP4 | Eleven WGS72 TLEs, improved mode, native TEME. Seven offsets from -6 h to +24 h each, including 1 ms and 1 s. Limits 1 mm and 1 micrometre/s | Maximum position residual below 0.049 mm, velocity below 0.006 micrometres/s. Includes LEO, Molniya, GPS and GEO |
| Exactly circular synchronous orbit | Seven additional points on #76 | **Known difference** of 42.24 to 84.48 m, detailed below |
| Keplerian elements and propagation | Five elliptic orbits from e=0 through e=0.92, five offsets each, common inertial axes, GM 398600.4415 km³/s². Limits 0.1 mm and 1e-7 m/s | 25 state comparisons passed. This does not validate an inertial frame conversion |
| Numerical propagation | RK4 with 5 s steps under point gravity versus Orekit analytical Kepler motion. Limits 0.1 m and 0.0001 m/s | 15 forward or backward comparisons passed. No perturbing forces included |
| Station geometry | WGS84 radius 6378.137 km and inverse flattening 298.257223563. Seven sites including polar, date-line and negative heights. Common fixed axes, target (6500, -2200, 3900) km | Cartesian position, range and topocentric azimuth/elevation passed within 1e-8 km or degrees. No Earth rotation model tested |
| Time | Five UTC midnights from the GPS epoch through 2024, including both sides of the 2016 leap second | GPS elapsed seconds and TT minus UTC agreed within 1 microsecond. No test at 23:59:60 |

### Deep-space perigee

Pair 11 has one revolution per day and eccentricity 0.3674036. The WGS72 Keplerian estimate a(1−e) is 26721.573060 km. At epoch SDP4 recovers mean motion, applies periodic corrections (eccentricity becomes 0.36882053), solves for orbital phase and applies short-period corrections. Orekit gives a TEME radius of 26661.573057 km. The former 60 km margin fails even when both propagators agree. The property test now checks both quantities independently.

### Time and frame comparisons

Eight UTC epochs span 1980–2024, including the last ordinary second and the following midnight at the 2015 and 2016 leap steps. The POSIX interface cannot label 23:59:60. ERFA utcut1 with DUT1 zero gives uniform civil Julian dates on those days. TAI, TT and GPS comparisons use a 1 µs budget or tighter. Single-double Julian dates allow 5e−10 day. GMST82 allows 2e−9 rad. The two-term TDB−TT approximation differed by under 1 µs from Orekit and up to 27 µs from ERFA geocentric dtdb (40 µs limit).

The EME2000 input is (7000, −1200, 2300) km and (1.25, 6.8, −2.1) km/s. ERFA pnm80 uses TT, IAU 1976 precession and 1980 nutation. TEME uses Δψ cos(true obliquity) to match the library. Fixed axes use GMST82 + eqeq94, UT1=UTC and zero polar motion. Velocities include Earth spin and omit precession and nutation rates. Forward and inverse bounds are 1 mm and 1 µm/s for TEME, 2 cm and 20 µm/s for fixed axes.

Orekit uses EME2000, TEME and IERS 1996 simple ITRF without external EOP data. Its conventions and transform rates differ. Across this sample TEME residuals stayed below 0.1 m and 0.15 mm/s and fixed residuals below 1 m and 1 mm/s. The stationary site and all fixed-axis comparisons use WGS84 (6378137 m and inverse flattening 298.257223563). The 1 mm position and height limits apply to the seven fixed-axis sites independently of the inertial rotation model. RIC uses Orekit QSW_INERTIAL rotation of both relative vectors, without a rotating-frame velocity term.

### Optional UT1 and polar motion

`erfa_vectors.py` also writes orientation.json. At each C04 midnight below, five tests exercise DUT1 alone, xp alone, yp alone, both pole coordinates, and all three together. ERFA uses utcut1, gmst82, pnm80, eqeq94 and pom00(xp, yp, 0). The reference rotates PEF velocities after subtracting Earth spin × position. Forward and inverse state limits are 1 mm and 1 µm/s at these two midnights. The largest forward differences were 0.518 mm and 0.483 µm/s rounded up. These bounds apply to the matched model and sampled epochs. Fractional-day rounding in the single Julian date can contribute centimetre-scale differences elsewhere.

### Sensitivity to Earth orientation

The generator includes two UTC midnights from IERS 20 C04 (source rows in erfa_vectors.py). Starting from the matched fixed model, each row gives the magnitude of the incremental change in position and velocity after adding that correction. Vector magnitudes do not add. The modern calculation uses IAU 2006/2000A with frame bias and instantaneous spin. It omits slow axis rates and subdaily tides.

| Step | 2017-01-01 (m, m/s) | 2019-04-07 (m, m/s) |
| --- | --- | --- |
| Modern model | 0.911, 0.000329 | 0.969, 0.000358 |
| UT1−UTC | 306.06, 0.27582 | 65.38, 0.05893 |
| Polar motion | 8.13, 0.00597 | 8.45, 0.01105 |
| Celestial pole offsets | 0.00555, 0.00000525 | 0.00662, 0.00000587 |
| Length of day | 0, 0.00000597 | 0, 0.00000764 |

### Two different effects on #76

1. The 36 m jump immediately after epoch is operation-mode dependent. In WGS72 at +1 s, OOTK and python-sgp4 2.27 give TEME y = 7.774328484 km in AFSPC mode and 7.810828946 km in improved mode. The Tle test pins these values. Always match modes before comparing implementations.
2. The remaining Orekit difference occurs even with improved mode. OOTK floors mean eccentricity at 1e-6 in src/sgp4/sgp4.ts. In Orekit 14.0 the near-Earth SGP4 class applies this floor, while SDP4 carries em into e without it. In a local control build, replacing only that assignment with a zero floor reduced the worst residual across all seven samples to less than 1 micrometre. Production retains the Vallado behavior. The comparison tracks a separate residual band so this distinction stays visible. Reassess that band if the policy changes.

## Capabilities still to compare

This is an inventory of selected capabilities, not a claim of library-wide parity. Compare the [Orekit source](https://github.com/CS-SI/Orekit/tree/14.0/src/main/java/org/orekit) and the OOTK source directories below. A shared capability name does not establish matching models or accuracy.

| Area | OOTK evidence | Outstanding Orekit comparison or gap |
| --- | --- | --- |
| Propagation | src/propagator, src/sgp4 | No equivalent found for DSSTPropagator, BrouwerLyddanePropagator or CR3BPSystem |
| Frames and Earth orientation | src/coordinate, src/transforms, src/time | Live EOP interpolation, subdaily corrections and explicit leap-second labels remain outside the tested scope |
| Forces and events | src/force, src/body | Gravity harmonics, third bodies, drag, SRP, eclipse timing and station access untested. No NRLMSISE00 implementation found |
| Orbit determination | src/orbit-determination | Compare Gauss, Gooding, Lambert and batch fits on common measurements. No equivalent sequential KalmanEstimator found |
| Navigation | src/gnss | Signal, receiver and DOP tools exist. No equivalent GNSSPropagator for broadcast navigation messages or RINEX observation parser found |
| Data exchange | src/parsers | OEM, OMM and CDM exist but need independent interoperability tests. No equivalent SP3, TDM or OPM parser found |
| Attitude and uncertainty | src/operations, src/covariance, src/conjunction | Compare attitude laws, covariance frame changes, state transitions and encounter probabilities separately |

For each extension, record the input data version, model options, reference axes, time scale, units, comparison interval and physical tolerances. Keep model differences separate from agreement tests.

