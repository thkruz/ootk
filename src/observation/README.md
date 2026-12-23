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
