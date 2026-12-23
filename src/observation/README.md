# Atmospheric corrections for observations

Use local pressure, temperature and water vapor partial pressure measured at the station. The radio model assumes constant weather, a ground station fixed to Earth and a path above the geometric horizon. Use an independent trajectory for each stateful propagator. The following example assumes J2000 station and target providers.

```ts
const weather = { pressurePa: 91200, temperatureK: 297, waterVaporPressurePa: 2050 };
const site = stationAt(reception);
const ray = oneWayObservation(site, targetAt, weather);
const echo = twoWayRadarObservation(site, targetAt, stationAt, weather);
const receivedHz = transmittedHz * echo.dopplerFactor;
```

Without weather both calls use vacuum propagation. Supplying weather includes the neutral-atmosphere excess path on each leg in the timing, range, range rate and coherent Doppler. The reported angles still describe geometric pointing to the delayed target. Use `ray.apparentState` for Cartesian geometry. Converting a weather-corrected range to a position would include the excess path in the inferred distance.

For a single radio path, `troposphericDelay(elevationRad, weather)` returns excess meters and the derivative in meters per radian. The model combines Saastamoinen zenith delays and revised Chao mapping factors. Horizon values are extrapolations. Ionospheric dispersion, radio bending and time-dependent weather are excluded.

For optical pointing, add `opticalRefraction(trueElevationRad, weather)` to the true elevation. The returned angle is in radians. Only pressure and temperature enter this separate optical model. It follows Orekit's limits of zero correction at or below −2° and at or above 89.89°.
