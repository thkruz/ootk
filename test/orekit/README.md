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
| Cartesian element round trips | Six nearly equatorial states and eight hyperbolas, both directions of motion. Orekit supplies position, velocity and mean anomaly. OOTK reconstructs the state through classical and equinoctial elements. | Limits 0.1 mm and 1e-7 m/s, with a 1 mm position limit for the two hyperbolas beyond 1.5 million km |
| Numerical propagation | RK4 with 5 s steps under point gravity versus Orekit analytical Kepler motion. Limits 0.1 m and 0.0001 m/s | 15 forward or backward comparisons passed. No perturbing forces included |
| Adaptive propagation | DP5/4 and RK8/9 under point gravity at explicit tolerance 1e-11 versus Orekit analytical Kepler motion | One day on the 7000 km circular orbit. Limits 1 mm and 1e-6 m/s for both solvers |
| RK8/9 ninth-order advancement | Default tolerance, point gravity, five elliptic orbits with eccentricities from 0 to 0.92 | One hour backward and one day forward per orbit. Limits 1 mm and 1e-6 m/s |
| Station geometry | WGS84 radius 6378.137 km and inverse flattening 298.257223563. Seven sites including polar, date-line and negative heights. Common fixed axes, target (6500, -2200, 3900) km | Cartesian position, range and topocentric azimuth/elevation passed within 1e-8 km or degrees. No Earth rotation model tested |
| Time | Five UTC midnights from the GPS epoch through 2024, including both sides of the 2016 leap second | GPS elapsed seconds and TT minus UTC agreed within 1 microsecond. No test at 23:59:60 |

### Deep-space perigee

Pair 11 has one revolution per day and eccentricity 0.3674036. The WGS72 Keplerian estimate a(1−e) is 26721.573060 km. At epoch SDP4 recovers mean motion, applies periodic corrections (eccentricity becomes 0.36882053), solves for orbital phase and applies short-period corrections. Orekit gives a TEME radius of 26661.573057 km. The former 60 km margin fails even when both propagators agree. The property test now checks both quantities independently.

### Time and frame comparisons

Eight UTC epochs span 1980–2024, including the last ordinary second and the following midnight at the 2015 and 2016 leap steps. The POSIX interface cannot label 23:59:60. ERFA utcut1 with DUT1 zero gives uniform civil Julian dates on those days. TAI, TT and GPS comparisons use a 1 µs budget or tighter. Single-double Julian dates allow 5e−10 day. GMST82 allows 2e−9 rad. The two-term TDB−TT approximation differed by under 1 µs from Orekit and up to 27 µs from ERFA geocentric dtdb (40 µs limit).

The EME2000 input is (7000, −1200, 2300) km and (1.25, 6.8, −2.1) km/s. ERFA pnm80 uses TT, IAU 1976 precession and 1980 nutation. TEME uses eqeq94 including the complementary terms. Fixed axes use GMST82 + eqeq94, UT1=UTC and zero polar motion. Velocities include Earth spin and omit precession and nutation rates. Forward and inverse bounds are 1 mm and 1 µm/s for TEME, 2 cm and 20 µm/s for fixed axes.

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


## Operational predictions

`prediction.test.ts` checks both TCA searches against an encounter constructed at closest approach and shifted back 317.625 seconds in Orekit. It also compares padded 60-second Lagrange interpolation with direct Orekit states every 30 seconds on an eccentric retrograde orbit. Both use the same two-body gravitational parameter as OOTK.

## Estimation and covariance

Build the package, then run `node test/orekit/generate.mjs --estimation` to regenerate `estimation.json`. The normal generator still works without a build. Run `test/orekit/estimation.test.ts` with Vitest to use the saved results without Java.

`GenerateEstimation.java` uses the Orekit Keplerian Cartesian state transition matrix to propagate correlated uncertainties and project a two-object sum into primary RIC axes. Position, velocity and both cross blocks are checked separately. The linear reference applies to small initial errors.

The synthetic GEO fits use 21 observations spaced 1,436 s apart beginning 2024-04-09 12:00 UTC. Only the inertial basis of the equatorial station is shared with OOTK. Orekit supplies the trajectory and Hipparchus solves the weighted optical, radar and mixed fits with independent finite differences. The fixture uses SI units and radians. The filtered reference excludes both components of the known contaminated observation. These geometric measurements omit signal delay, visibility filtering and atmospheric effects. They do not test Earth orientation independently.

## State-to-TLE quantization

Run `node test/orekit/generate.mjs` to regenerate the inversion rows in `vectors.json`. Generate.inversion builds numeric zero-drag TLEs directly in Orekit 14 and propagates them in TEME before any line formatting. Each row contains [Unix milliseconds, elapsed seconds], position in km and velocity in km/s. Only the initial state is passed to the fitter.

`rv2tle.test.ts` compares the default and position-only fits at the epoch and five forecast horizons. Three orbits exercise large day-ahead drift from rounding. Two others retain the previous fit because a candidate that passed those five horizons increased errors between them. The extra samples at 40 minutes and 21 hours capture those excursions.

## Maneuver interpolation

Generate.maneuvers supplies J2000-relative Cartesian states from Orekit 14. The maneuver rows hold [duration in seconds, elapsed seconds], position in km and velocity in km/s. At 180 seconds, a QSW vector of (−3, 4, 12) m/s is applied as an impulse or over 60 seconds. The finite burn uses Cartesian DP853 and constant thrust with negligible mass loss. The coast starts from terminal position and velocity only, excluding thrust acceleration. Run `node test/orekit/generate.mjs` to refresh the rows used by `maneuver.test.ts`.

## One-way signals

Generate.signals uses Orekit 14 AdjustableEmitterSignalTimer with a Keplerian emitter and a receiver rotating about the inertial z axis. Each signal row contains [one-way range in m, range rate in m/s], initial position in km and initial velocity in km/s. Range rate comes from a five-point centered difference of signal delay at 0.1 s spacing. The three orbital radii each have a retrograde circular case and a faster eccentric case. Run `node test/orekit/generate.mjs` to regenerate these rows. The TypeScript test uses independent RK8/9 trajectories and checks constant-velocity solutions separately.

## Two-way radar

Generate.radar uses Orekit 14 TwoLeggedSignalTimer to compute both delays for the same six orbits as the one-way tests. The station rotates about the inertial z axis. Each radar row holds [uplink seconds, downlink seconds, differenced range rate in m/s, sum of projected velocities in m/s], followed by the initial target position in km and velocity in km/s. Run `node test/orekit/generate.mjs` to refresh the fixture.

The reference range is half the round-trip vacuum distance. The reference rate uses a five-point centered difference at 0.1 s spacing with both delays recomputed at each reception time. Orekit's TwoLeggedRangeRateModel returns the sum of two velocity projections. Halving this is a separate control. It omits the dependence of transmission and bounce times on the reception time. The radial tests verify the derivative and coherent Doppler ratio against constant-velocity solutions.

## Neutral atmosphere

Each atmosphere row contains geometric elevation in radians, [height in m, station pressure in Pa, temperature in K, water vapor partial pressure in Pa] and [mapped delay in m, slope in m/rad, optical bending in radians, canonical slant delay in m]. Generate.atmosphere uses Orekit 14 CanonicalSaastamoinenModel for the dry and wet zenith terms, RevisedChaoMappingFunction for the two slant factors and EarthStandardAtmosphereRefraction for optical bending. The slope uses a five-point difference with a 1e-5 radian step. The last field is a separate low-elevation control. Run `node test/orekit/generate.mjs` to regenerate.

The moving-site test uses an equatorial station at radius 6378.137 km rotating at Earth.rotation.z. The target follows the stated linear inertial trajectory. For each reception time, iterate the downlink distance plus mapped excess path at the receiver, then the uplink distance plus mapped excess at transmission. Divide the sum by two and differentiate using a five-point stencil with 20 ms spacing. This checks both endpoint velocities and Earth's rotation.

## Finite radio ray references

`radioProfile.test.ts` checks ITU-R P.835-7 Annexes 1 and 2 with P.453 refractivity, and the P.834 exponential profile. `radioRay.test.ts` uses independent radial integration and prescribed tangent heights. For a tangent radius b, fix k = b n(b) and integrate k / (r sqrt((rn)² − k²)) on both legs using u = sqrt(r − b), splitting at atmospheric layers. Sum the central angles φ, then compute geometric elevation with atan2(S cos φ − R, S sin φ) for station and target radii R and S. The station launch angle is −acos(k / (R n(R))). Upward reference cases were also checked by Cartesian ray shooting for the exponential atmosphere.

For the Orekit comparison construct `ITURP834AtmosphericRefraction(3000)` with height in metres. Its `getThetaMin()` gives −1.54854597475917° apparent at surface tangency, matching the exponential ray. Its `getTheta0()` gives −2.80545624387470° geometric. The finite 500 km and 35786 km targets give −2.66514211330443° and −2.78740532158138° respectively. At sea level, `getRefraction(0)` gives 2083.333333 arcsec for both distances. The exponential ray gives 1987.584881 and 2091.353376 arcsec. Orekit's fit has no target distance or selectable climatology. Use the independent finite solutions for those assertions.

## Sounding, terrain and trapping checks

- `measuredRadioProfile.test.ts` checks ITU-R P.453-14 Annex 1 refractivity, height interpolation and the assumed exponential continuation. `radioPropagation.test.ts` uses synthetic columns with 1 and 3 km vapor scale heights. Generate expected elevations from a prescribed 1.5 km tangent using the radial integral above with 48-point Gauss-Legendre quadrature per layer.
- `radioDuct.test.ts` checks the exact spherical invariant against independent Cartesian RK4 shooting through a 100 m linear layer. The modified refractivity approximation in ITU-R P.453-14 Eq. 17 gives a useful comparison. A decreasing layer is a possible barrier. Whether it reflects a given ray depends on its minimum n(r)r relative to the launch invariant.
- `radioTerrain.test.ts` checks synthetic ridges against independent shooting. Orekit ElevationMask.getElevation verifies angular interpolation only. Equal angular elevations at different ranges can give opposite clearance results. Orekit ITURP834AtmosphericRefraction.getThetaMin verifies the shared exponential grazing geometry. Neither Orekit method accepts a measured column, a terrain cross section or a ducted path.

## Multipath and observed data checks

For the 423 km test geometry in `radioBranches.test.ts` and `radioPaths.test.ts`, prescribe a 0.8 km station and 5 km target. Use refractivity values [340, 324, 294, 181.5] or [340, 324, 309, 196.5] N-units at [0, 0.4, 0.5, 5] km. Integrate both radial legs independently with 96-point Gauss-Legendre quadrature and verify launches by Cartesian RK4 shooting with events at each layer. Optical length is the integral of n ds. The second profile has increasing n(r)r but two valid lower turns. A sea-level tangent alone misses both.

`radioDiffraction.test.ts` checks the ITU-R P.526-16 first-zone radius and Eq. 30 single-edge field against independent Fresnel C and S values. Orekit provides the angular mask and exponential grazing controls described above. The finite measured branches, diffraction and real profiles use separate references.

`radioData.test.ts` uses synthetic fixed-width NOAA IGRA v2 records. The external validation also used Key West soundings and a Copernicus GLO-30 transect. Those observations are not required for offline tests. Height conversion follows ITU-R P.835 Annex 1. The relative humidity conversion assumes saturation over water. Actual soundings test ingestion and internal consistency. They do not provide measured propagation delays or received power.

## Narrow branches, multiple edges and field response

`radioFixtures.ts` provides shared geometric endpoints, refractivity knots and carrier frequencies. The 439.14478 km case has two tangencies below 2 m. A second range minimum at 421.20927851323 km has zero, one estimated contact and two roots at −0.05, 0 and +0.05 mm respectively. Independent 45-digit quadrature and Cartesian shooting supplied the tangent checks. Numerical contact returns an uncertain count.

- `radioMultiEdge.test.ts` compares the ITU-R P.526-16 §4.3 local knife-edge losses and correction (Eqs. 39–40) with a rotated paraxial wave integral for straight double edges. Equally spaced grazing screens have normalized field 1/(N+1).
- `radioInterference.test.ts` uses direct complex field integration across a flat frequency band, including the independently verified 423 km rays. It checks the analytic band average, relative delay sign and destructive interference.
- `radioSensitivity.test.ts` uses 42-digit integration of the linear interpolation basis along each independently shot ray. Fermat stationarity at fixed endpoints gives the first derivative of optical length as the integral of the index change along the original path. A kilometre of path multiplied by one N-unit gives one millimetre of optical length. Differentiate both paths before taking the difference so shared atmospheric errors cancel correctly.

The Orekit radio and mask controls remain applicable to the underlying reference geometry. These field and perturbation checks use independent calculations. They do not establish field accuracy for a measured link.

## Atmospheric ensembles and ray spreading

- `radioBranches.test.ts` checks the 363.22274 km three-path case and 15 near-knot profiles with and without a collinear sample. One-sided changes in the derivative of n(r)r guide additional samples near a profile knot. Independent radial quadrature and Cartesian shooting establish the reference path count.
- `radioEnsemble.test.ts` checks 100 uniformly spaced perturbations of the 500 m knot. At 421.25 km the independent radial minimum crosses the requested range at about −0.024094 N-units relative to nominal. The count and phase assertions distinguish missing and unresolved paths from pairs.
- `radioSpreading.test.ts` uses vacuum geometry, Cartesian launch-angle sweeps and checks near merging paths. The relative derivative tolerance and caustic guard are numerical diagnostics. The method omits finite-frequency focusing.
- Orekit supplies the shared grazing and atmospheric controls. The branch, ensemble and spreading assertions use independent references. No wave solver is required at runtime.

## Hill targeting, swaths, TEME and solar gravity

These tests use fixed vectors and require no Java installation.

- `hillTargeting.test.ts` checks a single impulse against an independent high-precision Hill–Clohessy–Wiltshire (HCW) calculation. Orekit 14 CartesianOrbit.shiftedBy supplies a nonlinear two-body control. The linear solution misses by 8.2 cm after 1200 s in that model. Singular cases test which components can still be controlled.
- `swath.test.ts` checks ground intersections against Orekit and independent ray geometry. The width conversion uses the local sphere and saturates at the horizon before the existing 0.2° safety margin.
- `teme.test.ts` rotates the same input position and velocity independently in each direction. Orekit 14 FramesFactory.getNonInterpolatingTransform between EME2000 and TEME uses transformVector with no EOP data. The ERFA matrix is rz(eqeq94(TT), pnm80(TT)) and its inverse is its transpose. OOTK applies the complementary terms at every epoch, consistent with ERFA and the GAST rotation. Orekit's IERSConventions.IAU1994ResolutionC7 applies them from 1997 onward. The GMST check includes Earth spin in the fixed-frame velocity.
- `solarGravity.test.ts` compares solar acceleration and propagated states with matched Earth and Sun gravitational parameters. Independent integration with SciPy DOP853 and direct JPL DE440 interpolation checks the Orekit reference. Only solar gravity uses the new geometric Sun vector.

## Maneuver planning, orbit design, access events and Walker spacing

- `burnPlanning.test.ts` checks node selection and combined transfer costs near small angles. Orekit 14 Keplerian orbits and independent high-precision calculations supply the controls. Node times use the next crossing when the orbit starts exactly on the node.
- `apsis.test.ts` checks signed coasts from either side of apoapsis against Orekit and a 60-digit solve of Kepler's equation. The shared signed mean anomaly conversion preserves the sine when cosine rounds to ±1.
- `repeatGroundTrack.test.ts` compares J2-adjusted repeat orbits with independent Delaunay calculations and Orekit DSSTZonal rates. The search bounds assume orbits clear of Earth.
- `accessEvents.test.ts` uses a fixed Earth to isolate window detection. Orekit elevation and range crossings agree with separate Cartesian geometry and root bisection. Subdivision at mask vertices assumes monotonic azimuth motion of less than 180° per step.
- `walkerSpacing.test.ts` checks the nominal true-anomaly grid and an Orekit TLEPropagator position in TEME. Orekit WalkerConstellation spaces mean anomalies. TLE propagation and nominal slot geometry are separate comparisons.

## Interpolation, exchange and Earth rotation

- `interpolation.test.ts` checks short records and moving polynomial windows against Orekit position-only Hermite interpolation and independent polynomial controls. Shared knots preserve positions. The one-sided velocity derivatives can differ.
- `exchange.test.ts` compares TEME and EME2000 export, conic reconstruction and calendar/ordinal timestamps. State-vector export expects J2000 inputs. Convert parsed coordinates from the declared frame before exporting them.
- `timeScales.test.ts` compares TAI, TT and applicable GPS offsets around 27 leap transitions with Orekit and ERFA. POSIX timestamps omit the inserted second.
- `sidereal.test.ts` checks the same UTC-as-UT1 convention in ERFA gmst82 and Orekit IERS 1996 at fractional epochs. The estimation fixture uses the same station rotation as OOTK. Regenerate it after changing that convention.

## IERS 2010

- `cip.test.ts` checks IERS 2010 tables 5.2a, 5.2b and 5.2d. Regenerate the grouped series with `node scripts/generate-iers2010.mjs path/to/orekit.jar`. The script verifies the pinned jar hash. The runtime interpolates only the smooth TT series on a 600 s grid.
- `eop.test.ts` checks daily [USNO finals2000A](https://maia.usno.navy.mil/ser7/finals2000A.all) records and interpolation against Orekit 14 EOPHistory. To refresh the bundled snapshot use `tsx scripts/generate-eop.ts path/to/finals2000A.all`. The generated header records the input hash. Check the coverage and forecast dates in the coordinate guide after a refresh.
- `iers2010.test.ts` compares EME2000 and ITRF positions and velocities with Orekit 14 non-interpolating frame transforms (IERS_2010, simple EOP) and an independent ERFA rotation using bp00, xys06a, c2ixys, era00 and pom00. The position tolerance is 1 mm. Subdaily tides are excluded. The estimation fixture also uses this default for station axes.
- `orientationOptions.test.ts` covers strict data overrides, forecasts, fallback, length of day and the pre-IERS legacy option. The GMST identity in `teme.test.ts` applies to that legacy chain.

## Campaign D

- `collision.test.ts` checks stationary Gaussian sphere probabilities and moving encounters with highly unequal variances. Independent integration covers cases where Orekit Patera2005 loses accuracy.
- `gibbs.test.ts` checks short arcs against 70-digit Gibbs calculations on the supplied positions. Orekit IodGibbs works in metres, so unit conversion can change the last bits of the inputs.
- `observability.test.ts` checks Batch and Levenberg–Marquardt fit diagnostics. Check `converged` and `observability.weaklyConstrained` separately. A small formal uncertainty cannot rule out a second solution.
- `sampling.test.ts` compares a one-hour small-spread covariance with the Orekit Cartesian state transition matrix. Use the same gravitational parameter for both propagators.

## Campaign F

- `lambert.test.ts` checks both multi-revolution branches against Orekit and tests coalescence at a high-precision minimum flight time. Collinear positions alone cannot select a plane.
- `forceDefaults.test.ts` checks J2 propagation with EGM96 C20 and IERS 2010, and solar pressure with an independently evaluated disk overlap using the same apparent Sun and scaled Earth geometry. The reference uses Orekit 14 Cartesian DP853.
- `cdmFrames.test.ts` checks frame bias when reading conjunction data.
