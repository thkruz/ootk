# Radio and optical observations

One-way and two-way radio observations include Earth's first-order gravitational (Shapiro) delay by default. The visibility check rejects rays through Earth and allows stations approximately 1 km below the WGS84 ellipsoid. Use `{ shapiro: false }` to reproduce flat-space propagation. This correction excludes relativistic clock offsets.

## Radio paths

Use local pressure, temperature and water vapor partial pressure measured at the station. The radio model assumes constant weather, a ground station fixed to Earth and a path above the geometric horizon. Use an independent trajectory for each stateful propagator. The following example assumes J2000 station and target providers.

```ts
const weather = { pressurePa: 91200, temperatureK: 297, waterVaporPressurePa: 2050 };
const site = stationAt(reception);
const ray = oneWayObservation(site, targetAt, weather);
const echo = twoWayRadarObservation(site, targetAt, stationAt, weather);
const receivedHz = transmittedHz * echo.dopplerFactor;
```

Without weather the calls omit tropospheric delay. Supplying weather includes the neutral-atmosphere excess path on each leg in the timing, range, range rate and coherent Doppler. The reported angles still describe geometric pointing to the delayed target. Use `ray.apparentState` for Cartesian geometry. Converting a weather-corrected range to a position would include the excess path in the inferred distance.

For a single radio path, `troposphericDelay(elevationRad, weather)` returns excess meters and the derivative in meters per radian. The model combines Saastamoinen zenith delays and revised Chao mapping factors. Horizon values are extrapolations. This function does not model ionospheric dispersion, radio bending or time-dependent weather.

For optical pointing, add `opticalRefraction(trueElevationRad, weather)` to the true elevation. The returned angle is in radians. Only pressure and temperature enter this separate optical model. It follows Orekit's limits of zero correction at or below −2° and at or above 89.89°.

## Ionosphere and frequency counts

For a path through the full ionosphere, supply decoded GPS broadcast coefficients and a nominal carrier frequency in Hz. The station event uses GPS time. The example assumes a coherent link with the same nominal frequency on both legs and a constant transmitter frequency over the count.

```ts
const options = { weather, ionosphere: { alpha, beta, frequencyHz } };
const observe = (t: EpochUTC) => twoWayRadarObservation(stationAt(t), targetAt, stationAt, options);
const first = observe(start);
const last = observe(end);
const average = countDoppler(first, last, frequencyHz);
```

Range, range rate and light time use the code group delay. Doppler and carrierLightTime use the opposite first-order ionospheric sign on the same signal events. The radio model uses the supplied coefficients only when present. It cannot infer them from weather. Do not use the full-column correction for a transmitter below or inside the ionosphere.

Use countDoppler with matching link endpoints and correction settings to predict an interval average. It uses the complete round-trip phase path for radar. The observation's dopplerFactor describes reception at one instant. Shift is positive for approach. The broadcast model has piecewise branches, so a count crossing a cutoff can differ sharply from an instantaneous derivative.

## Finite-distance radio pointing

Use `traceRadioRay` for the apparent direction and Earth clearance of a neutral-atmosphere ray. For an existing geometric RAE observation, use `traceRadioRayFromRae(stationHeightKm, rae, profile)`. Both take radians and kilometres. The latter derives the target height from the uncorrected slant range and elevation on the same sphere.

```ts
const ray = traceRadioRay({
  stationHeightKm: 3,
  targetHeightKm: 500,
  elevation: (-Math.PI / 180) as Radians,
  profile: 'exponential',
});

if (ray.visible) {
  // At geometric −1° the ray leaves at about −0.447° and turns at 2.762 km.
  console.log(ray.apparentElevation, ray.bending, ray.tangentHeightKm);
}
```

The default `global` profile uses the ITU-R P.835 reference atmosphere. Choose `low-latitude` or `high-latitude-winter` for the corresponding climatology, or `exponential` for the P.834 approximation. `radioRefractiveIndex(heightKm, profile)` returns the dimensionless index. These models omit local weather variations, ducting, terrain and the ionosphere.

Heights refer to the 6370 km P.834 sphere. Use ground stations from 0 through 8 km and targets strictly higher than the station. This keeps turning points below the first seasonal temperature boundary at 8.5 km. `minimumElevation` is the geometric grazing limit at the specified target height. A ray can start upward even at negative geometric elevation. A turning ray starts downward and reaches its lowest height before ascending. Surface tangency counts as visible. Blocked rays return null pointing, bending and tangent height.

Radio visibility is separate from geometric access, antenna masks and timing. The tracer leaves RAE, access intervals, light time, range, Doppler and existing observation visibility checks unchanged. Do not feed a bent elevation into the straight-path delay models.

## Terrain, soundings and ducts

Geometric access and horizon masks remain independent. Use `checkRadioTerrain` for radio paths with a sampled terrain section along its ground track. Supply surface arc distances from the station in km, beginning at zero and strictly increasing to at least the target's ground projection. Supply heights relative to the same 6370 km sphere used for the radio calculation. Convert elevation data to that common reference before tracing.

```ts
const profile = createMeasuredRadioProfile([
  { heightKm: 0, pressurePa: 101325, temperatureK: 288.15, waterVaporPressurePa: 1000 },
  { heightKm: 1, pressurePa: 89875, temperatureK: 281.65, waterVaporPressurePa: 610 },
  { heightKm: 5, pressurePa: 54020, temperatureK: 255.65, waterVaporPressurePa: 70 },
]);
const options = { stationHeightKm: 1, targetHeightKm: 500, elevation: 0 as Radians, profile };
const result = checkRadioTerrain(options, [
  { distanceKm: 0, heightKm: 0.98 },
  { distanceKm: 20, heightKm: 1.25 },
  { distanceKm: 21, heightKm: 0 },
  { distanceKm: 3000, heightKm: 0 },
]);
console.log(result.kind, result.minimumClearanceKm, result.firstObstructionKm);
```

The example uses synthetic data. The tracer checks the interior of each linear terrain segment, including the descending leg of a turning ray. It treats grazing within 0.01 mm as clear. `kind` distinguishes `clear`, `terrain`, `earth` and `duct`. The original spherical result is in `ray`. Terrain comes from the caller. Evaluate Fresnel clearance and diffraction separately.

Pass at least two vertical measurements in increasing order from 0 km, including the column below an elevated station for turning and grazing paths. Weather values are total pressure and partial water vapor pressure in Pa and temperature in K. The profile uses piecewise linear refractive index and continues the last measured refractivity above the sounding with an assumed exponential decay of 0.1361 per km. The same column applies along the whole path. A single surface weather observation cannot determine the vertical gradient.

Use `detectRadioDucts(profile, targetHeightKm)` to find intervals of decreasing n(r)r. For a known upward launch, `analyzeRadioLaunch(profile, stationHeightKm, targetHeightKm, apparentElevation)` tests whether the ray can reach that height. To connect two specified endpoints, use the inverse solver below.

### Resolving paths

`traceRadioPaths(options)` returns direct and single lower-turn candidates in descending order of apparent elevation. `traceRadioRay(options)` returns the same primary result as `traceRadioPaths(options).primary`. It selects the highest launch when multiple paths exist. This convention leaves amplitude and receiver selection to the caller.

```ts
const { paths, complete } = traceRadioPaths(options);
for (const ray of paths) {
  console.log(ray.apparentElevation, ray.tangentHeightKm, ray.opticalLengthKm);
}
```

The search tests reachability through each measured layer and refines extrema in the range versus tangent-height curve. Multiple paths can exist even when no duct is detected. An intervening duct can also leave gaps in reachable elevations above `minimumElevation`. Use the returned paths to determine visibility. A null minimum or `complete === false` indicates an unresolved numerical search. When no path is found and the search is incomplete, the primary result is `kind: 'duct'` with null visibility. A completed search with no path returns `blocked`. Completeness refers to the numerical search. Very narrow extrema can escape finite sampling. This model excludes repeated reflections, upper turns beyond the target and paths around the globe.

`checkRadioTerrain(options, terrain, maxGapKm)` tries paths in the same order until one clears terrain. Use `checkRadioPathTerrain(ray, terrain, maxGapKm)` for individual paths. The optional gap limit rejects sparse samples before interpolation. Choose it from the source resolution and required ridge detail. `validateTerrainSampling(terrain, maxGapKm)` returns the largest spacing in km. No gap limit applies by default.

### Measured soundings

Use one uncompressed NOAA IGRA v2 record with its header. The parser uses pressure, geopotential height, temperature and relative humidity from the same level. It converts heights to geometric km and estimates vapor pressure from relative humidity and temperature. Review skipped levels, the top height and the largest retained spacing. A usable surface row is required. Incomplete or non-increasing upper levels are skipped.

```ts
const sounding = parseIgraSounding(recordText, {
  minimumTopKm: 10,
  extendSurfaceToSeaLevel: true,
});
const observed = traceRadioPaths({
  stationHeightKm: sounding.stationHeightKm,
  targetHeightKm: 500,
  elevation: 0 as Radians,
  profile: sounding.profile,
});
```

For an elevated station the explicit extension holds surface weather constant down to local sea level. This is an assumption for the unobserved portion of the column. Without that option elevated soundings are rejected. The optional `maxGapKm` for this parser applies vertically throughout the observed column. Treating local sea level as the spherical zero is an approximation. The parser does not download data, convert geoid datums or model balloon drift.

### Fresnel screening and diffraction

```ts
const terrain = [
  { distanceKm: 0, heightKm: 0.98 },
  { distanceKm: 20, heightKm: 1.25 },
  { distanceKm: 21, heightKm: 0 },
  { distanceKm: 3000, heightKm: 0 },
];
for (const ray of paths) {
  const zone = radioFresnelClearance(options, ray, terrain, 1.57542e9);
  const edge = radioKnifeEdge(options, ray, terrain[1], 1.57542e9);
  console.log(zone.clearanceFraction, edge.idealLossDb);
}
```

Use the same geometry and profile object used to solve the ray. The clearance fraction is signed normal clearance divided by the first free-space Fresnel radius. The scan compares supplied interior points and can miss an intrusion between samples. `radioKnifeEdge` models a single isolated sharp edge with the ideal Fresnel integral. `fresnelRadiusKm` and `knifeEdgeLossDb` expose the underlying calculations. On curved rays the chord distances and local normal clearance give a screening approximation. Do not add losses for several crests or infer received power from a ray's optical length. Supply focusing and antenna response as external gains when combining paths.

### Near-coincident paths

A small change in range can split a single tangent solution into two paths or remove it entirely. The measured solver checks for reversals near both ends of each tangent interval and separates contact detection from root convergence. At an unresolved stationary contact it returns a candidate with `complete: false`. Check this flag before interpreting the number of arrivals or predicting a fade. Finite sampling cannot exclude all narrower extrema.

### Multiple sharp edges

`doubleKnifeEdge` takes two isolated, parallel crests in straight, small-angle geometry. Specify all distances in km and heights above the original line of sight. The ITU-R P.526-16 §4.3 correction applies when both local losses exceed 15 dB and is best suited to similar losses. A result with `method: 'outside-range'` has null total loss. Two exactly grazing edges use the paraxial solution. For a chain of equally spaced grazing screens with equal terminal gaps, use `grazingScreenLossDb(count)`.

```ts
const edges = doubleKnifeEdge({
  frequencyHz: 3e9, firstLegKm: 1, separationKm: 0.1, lastLegKm: 1,
  firstHeightKm: 0.03, secondHeightKm: 0.03,
});
console.log(edges.method, edges.lossDb);
```

These formulas do not model arbitrary terrain, rounded ridges, or a chain of refracted or turning legs.

### Interference and atmospheric uncertainty

Use explicit complex field gains for the paths that reach the receiver. This synthetic example assumes unimpeded paths, unit amplitudes and zero extra phase. For terrain, first filter each path with `checkRadioPathTerrain`. Gains must account for the antenna, attenuation and phase contributions outside neutral propagation. The example uses the same profile for all paths.

```ts
const phi = 423 / 6370;
const solution = traceRadioPaths({
  stationHeightKm: 0.8, targetHeightKm: 5,
  elevation: Math.atan2(4.2 - 2 * 6375 * Math.sin(phi / 2) ** 2, 6375 * Math.sin(phi)) as Radians,
  profile: { heightsKm: [0, 0.4, 0.5, 5], indices: [1.00034, 1.000324, 1.000294, 1.0001815] },
});
if (solution.complete && solution.paths.length === 2) {
  const terms = solution.paths.map(({ opticalLengthKm }) => ({ opticalLengthKm, real: 1, imaginary: 0 }));
  const field = radioInterference(terms, 8.4e9, 500e6);
  const [first, second] = solution.paths;
  const uncertainty = radioPhaseSensitivity(second, first, 8.4e9, {
    standardDeviationsN: [0, 0, 0.1, 0],
  });

  console.log(field.carrierPower, field.meanPower, uncertainty.phaseStdRad);
}
```

`radioInterference` uses the first path as the delay reference and the convention exp(−i 2π f ΔL/c). Power is in units of squared input field. The final argument is rectangular bandwidth in Hz. Zero selects a monochromatic carrier. The calculation assumes flat spectrum, constant gains and nondispersive delays.

`radioPhaseSensitivity(path, reference, frequencyHz, uncertainty?)` computes derivatives of path minus reference. Pass null for an absolute response. The returned arrays follow the measured height order. Units are mm and unwrapped radians per N-unit, where N = 10⁶(n − 1). The final knot also controls the exponential continuation. Supply independent one-sigma errors with `standardDeviationsN` or a set of independent perturbations with `modesN`. Each mode is a signed one-sigma change across the whole profile. For example, `modesN: [[0.1, 0.1, 0.1, 0.1]]` describes one common error at all four heights. The two sources combine in quadrature. Without uncertainty inputs the standard deviations are null.

This is a local linear estimate at fixed endpoints. Near a visibility change or merging paths, retrace perturbed profiles and check the resulting path counts. A phase standard deviation alone does not predict received power.

### Retracing atmospheric uncertainty

Use `radioEnsemble(options, samples, frequencyHz)` with measured profiles when small changes can create or remove paths. Each sample supplies `deltaN` in the same height order as the original profile, with one signed change in N-units per knot. Optional nonnegative relative weights default to one. The function leaves the supplied profile and geometric endpoints unchanged.

```ts
const angle = 421.25 / 6370;
const link = {
  stationHeightKm: 0.8, targetHeightKm: 5,
  elevation: Math.atan2(4.2 - 12750 * Math.sin(angle / 2) ** 2, 6375 * Math.sin(angle)) as Radians,
  profile: { heightsKm: [0, 0.4, 0.5, 5], indices: [1.00034, 1.000324, 1.000294, 1.0001815] },
};
const samples = Array.from({ length: 100 }, (_, i) => ({ deltaN: [0, 0, (i - 49.5) / 500, 0] }));
const stats = radioEnsemble(link, samples, 8.4e9);
console.log(stats.pathCountFractions, stats.unresolvedFraction, stats.phase?.stdRad);
```

In this synthetic sweep, 62 samples have two paths and 38 have none. Fractions describe the specified weights. `availableFraction` counts complete solutions with at least one path. `pathCountFractions` and `unresolvedFraction` share the total weight as denominator. Unresolved results are excluded from path counts. Phase statistics use only complete two-path solutions and are null if none exist. The sign convention is higher launch minus lower launch with the negative propagation phase above. `coherence` is the magnitude of the mean unit phasor. No path identities are tracked across samples. This calculation omits terrain and antenna response.

### Geometric spreading

```ts
for (const ray of traceRadioPaths(link).paths) {
  const diagnostic = radioSpreading(ray);
  console.log(diagnostic.status, diagnostic.fieldFactor);
}
```

`radioSpreading` estimates how neighboring launch directions spread over a surface perpendicular to a ray. `jacobianKm2` is the signed area per unit solid angle. Its free-space sign is negative. `rangeSlopeKmPerRad` is the local derivative of surface range with respect to launch elevation. For regular paths the dimensionless field factor is the straight chord length divided by the square root of the absolute Jacobian.

The function withholds the factor near a caustic, where neighboring rays converge, or when it cannot resolve the derivative. A slope reversal or absolute Jacobian at most 1% of the squared chord length triggers the caustic guard. The 1% threshold is a conservative numerical choice. It cannot establish validity at a particular frequency. `relativeError` measures numerical convergence only. The diagnostic does not set interference gains, phase, antenna response or polarization.
