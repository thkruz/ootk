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

Geometric access and horizon masks remain independent. Use `checkRadioTerrain` for a single radio path with a sampled terrain section along its ground track. Supply surface arc distances from the station in km, beginning at zero and strictly increasing to at least the target's ground projection. Supply heights relative to the same 6370 km sphere used for the radio calculation. Convert elevation data to that common reference before tracing.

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

The example uses synthetic data. The tracer checks the interior of each linear terrain segment, including the descending leg of a turning ray. It treats grazing within 0.01 mm as clear. `kind` distinguishes `clear`, `terrain`, `earth` and `duct`. The original spherical result is in `ray`. There is no terrain download, Fresnel-zone calculation or diffraction model.

Pass at least two vertical measurements in increasing order from 0 km, including the column below an elevated station for turning and grazing paths. Weather values are total pressure and partial water vapor pressure in Pa and temperature in K. The profile uses piecewise linear refractive index and continues the last measured refractivity above the sounding with an assumed exponential decay of 0.1361 per km. The same column applies along the whole path. A single surface weather observation cannot determine the vertical gradient.

`detectRadioDucts(profile, targetHeightKm)` returns layers where n(r)r decreases. For a measured profile with any such layer between zero and target height, the inverse tracer conservatively returns `kind: 'duct'` and `visible: null`, even if a particular launch could escape. Use `analyzeRadioLaunch(profile, stationHeightKm, targetHeightKm, apparentElevation)` for a specific upward launch in radians. Its critical elevation and first upper turning height describe radial reachability only. Neither function selects among multiple paths or predicts received power.
