import org.orekit.models.earth.EarthStandardAtmosphereRefraction;
import org.orekit.models.earth.troposphere.CanonicalSaastamoinenModel;
import org.orekit.models.earth.troposphere.RevisedChaoMappingFunction;
import org.orekit.models.earth.weather.ConstantPressureTemperatureHumidityProvider;
import org.orekit.models.earth.weather.PressureTemperatureHumidity;

import java.io.*;
import java.util.*;
import org.hipparchus.geometry.euclidean.threed.Vector3D;
import org.orekit.bodies.*;
import org.hipparchus.ode.nonstiff.DormandPrince853Integrator;
import org.orekit.attitudes.LofOffset;
import org.orekit.forces.maneuvers.ConstantThrustManeuver;
import org.orekit.propagation.SpacecraftState;
import org.orekit.propagation.numerical.NumericalPropagator;
import org.orekit.frames.*;
import org.orekit.orbits.*;
import org.orekit.propagation.analytical.tle.*;
import org.orekit.time.*;
import org.orekit.propagation.analytical.KeplerianPropagator;
import org.orekit.signal.AdjustableEmitterSignalTimer;
import org.orekit.signal.SignalReceptionCondition;
import org.orekit.signal.SignalTravelTimeModel;
import org.orekit.signal.TwoLeggedSignalTimer;
import org.hipparchus.geometry.euclidean.threed.Rotation;
import org.hipparchus.geometry.euclidean.threed.RotationConvention;
import org.orekit.utils.*;

// Standalone reference process. The only input from OOTK is a list of TLE pairs.
class Generate {
    static final Frame axes = FramesFactory.getGCRF();
    static final AbsoluteDate epoch = AbsoluteDate.J2000_EPOCH;

    static void state(String kind, String input, PVCoordinates pv) {
        Vector3D p = pv.getPosition().scalarMultiply(0.001);
        Vector3D v = pv.getVelocity().scalarMultiply(0.001);
        System.out.println(kind + "\t" + input + "\t" + Arrays.toString(p.toArray()) + "\t" + Arrays.toString(v.toArray()));
    }

    // UTC milliseconds, inclination, node, eccentricity, perigee, anomaly, rev/day.
    // Keep numeric elements at full precision until after generating the input PV.
    static void inversion() {
        for (double[] a : new double[][] {
            {1712664000000L, 52.312386, 170.38501218648372, 3.2e-6, 205.56425124941927, 259.1554951906254, 14.823675420737096},
            {1712664000614L, 112.68878875067102, 248.98022096936208, 0.1771845163570487, 315.84487876363846, 220.4696608265375, 9.704675502719958},
            {1712664000219L, 28.701385564153608, 167.6017772977516, 0.5764555057438009, 47.03741290681258, 21.882858926732247, 4.308406401772643},
            {1754973540898L, 69.42120000073805, 75.23361507795032, 0.012820851362916766, 15.266561403579036, 174.74558100936733, 10.547838322068156},
            {1754973540640L, 167.72211483458085, 48.8013836563138, 0.016615370251522956, 211.75115228134686, 160.88697652623355, 12.288457973985475}
        }) {
            long ms = (long) a[0];
            var d = new AbsoluteDate(new Date(ms), TimeScalesFactory.getUTC());
            var tle = new TLE(1, 'U', 1958, 1, "A", 0, 1, d, a[6]*2*Math.PI/86400, 0, 0, a[3],
                Math.toRadians(a[1]), Math.toRadians(a[4]), Math.toRadians(a[2]), Math.toRadians(a[5]), 1, 0);
            var prop = TLEPropagator.selectExtrapolator(tle);
            for (int seconds : new int[]{0, 2400, 3600, 21600, 43200, 64800, 75600, 86400}) {
                state("inversion", "[" + ms + "," + seconds + "]", prop.getPVCoordinates(d.shiftedBy(seconds)));
            }
        }
    }

    static void maneuvers() {
        double mu = 3.986004415e14;
        var initial = new KeplerianOrbit(7200000, .03, .8, .7, 1.2, .6, PositionAngleType.TRUE, axes, epoch, mu);
        var event = initial.shiftedBy(180);
        var start = event.getDate();
        var pv = event.getPVCoordinates();
        var dv = new Vector3D(-3, 4, 12);
        var kick = LOFType.QSW.rotationFromInertial(pv).applyInverseTo(dv);
        var post = new KeplerianOrbit(new PVCoordinates(pv.getPosition(), pv.getVelocity().add(kick)), axes, start, mu);
        state("maneuver", "[0,0]", initial.getPVCoordinates());
        for (double dt : new double[]{-30, -1, -.25, 0, .25, 30, 60}) {
            state("maneuver", "[0," + (180 + dt) + "]", (dt < 0 ? event : post).shiftedBy(dt).getPVCoordinates());
        }
        // Suppress mass loss and put triggers outside the integration interval.
        var p = new NumericalPropagator(new DormandPrince853Integrator(1e-6, 15, 1e-9, 1e-14));
        p.setOrbitParamsType(OrbitParamsType.CARTESIAN);
        p.setInitialState(new SpacecraftState(event).withMass(1000));
        p.addForceModel(new ConstantThrustManeuver(start.shiftedBy(-1), 62, 1000 * dv.getNorm() / 60,
            1e20, new LofOffset(axes, LOFType.QSW), dv.normalize()));
        for (double dt : new double[]{.25, 15, 30, 45, 59, 60}) {
            state("maneuver", "[60," + (180 + dt) + "]", p.propagate(start.shiftedBy(dt)).getPVCoordinates());
        }
        var end = p.getInitialState().getPVCoordinates();
        var coast = new KeplerianOrbit(new PVCoordinates(end.getPosition(), end.getVelocity()), axes, start.shiftedBy(60), mu);
        state("maneuver", "[60,270]", coast.shiftedBy(30).getPVCoordinates());
    }

    static double signalRange(AdjustableEmitterSignalTimer timer, Vector3D site, double dt) {
        var spin = new Rotation(Vector3D.PLUS_K, dt * 7.292115e-5, RotationConvention.VECTOR_OPERATOR);
        var reception = new SignalReceptionCondition(epoch.shiftedBy(dt), spin.applyTo(site), axes);
        return Constants.SPEED_OF_LIGHT * timer.computeDelay(reception);
    }

    static double[] radar(PVCoordinatesProvider target, Vector3D site, AbsoluteDate reception, Frame frame) {
        var timer = new TwoLeggedSignalTimer(new SignalTravelTimeModel());
        double omega = 7.292115e-5;
        PVCoordinatesProvider station = (date, axes) -> {
            var spin = new Rotation(Vector3D.PLUS_K, date.durationFrom(reception) * omega, RotationConvention.VECTOR_OPERATOR);
            var x = spin.applyTo(site);
            return new TimeStampedPVCoordinates(date, x, Vector3D.PLUS_K.crossProduct(x).scalarMultiply(omega), Vector3D.ZERO);
        };
        java.util.function.DoubleFunction<double[]> legs = dt -> {
            var date = reception.shiftedBy(dt);
            var condition = new SignalReceptionCondition(date, station.getPosition(date, frame), frame);
            return timer.computeDelays(condition, target, station);
        };
        java.util.function.DoubleUnaryOperator range = dt -> {
            var times = legs.apply(dt);
            return (times[0] + times[1]) * Constants.SPEED_OF_LIGHT / 2;
        };
        double h = .1;
        double rate = (8 * (range.applyAsDouble(h) - range.applyAsDouble(-h))
            - range.applyAsDouble(2*h) + range.applyAsDouble(-2*h)) / (12*h);
        var times = legs.apply(0);
        var model = new org.orekit.estimation.measurements.model.TwoLeggedRangeRateModel(timer);
        double projected = model.value(frame, station.getPVCoordinates(reception, frame), reception, target, station);
        return new double[]{times[0], times[1], rate, projected};
    }

    static void signals() {
        var site = new Vector3D(6378137, 0, 0);
        double mu = 3.986004418e14;
        for (double r : new double[]{6878137, 26578137, 42164137}) {
            for (double speed : new double[]{-1, 1.26}) {
                var p = new Vector3D(.98, .16, .11).normalize().scalarMultiply(r);
                var v = Vector3D.crossProduct(Vector3D.PLUS_K, p).normalize().scalarMultiply(speed * Math.sqrt(mu / r));
                var orbit = new CartesianOrbit(new PVCoordinates(p, v), axes, epoch, mu);
                var source = new KeplerianPropagator(orbit);
                var timer = new AdjustableEmitterSignalTimer(source);
                double h = .1;
                double range = signalRange(timer, site, 0);
                double rate = (8 * (signalRange(timer, site, h) - signalRange(timer, site, -h))
                    - signalRange(timer, site, 2*h) + signalRange(timer, site, -2*h)) / (12*h);
                state("radar", Arrays.toString(radar(source, site, epoch, axes)), orbit.getPVCoordinates());
                state("signal", "[" + range + "," + rate + "]", orbit.getPVCoordinates());
            }
        }
    }

    static double[] atmosphere(double e, double height, double p, double t, double vapor) {
        var site = new GeodeticPoint(.5, .7, height);
        var weather = new PressureTemperatureHumidity(height, p, t, vapor, Double.NaN, Double.NaN);
        var model = new CanonicalSaastamoinenModel(new ConstantPressureTemperatureHumidityProvider(weather));
        var optical = new EarthStandardAtmosphereRefraction(p, t);
        var mapping = new RevisedChaoMappingFunction();
        var pointing = new TrackingCoordinates(0, e, 1e7);
        var zenith = model.pathDelay(pointing, site, new double[0], AbsoluteDate.J2000_EPOCH);
        java.util.function.DoubleUnaryOperator delay = angle -> {
            var m = mapping.mappingFactors(new TrackingCoordinates(0, angle, 1e7), site, AbsoluteDate.J2000_EPOCH);
            return zenith.getZh() * m[0] + zenith.getZw() * m[1];
        };
        double h = 1e-5;
        double slope = (8 * (delay.applyAsDouble(e+h) - delay.applyAsDouble(e-h))
            - delay.applyAsDouble(e+2*h) + delay.applyAsDouble(e-2*h)) / (12*h);
        return new double[]{delay.applyAsDouble(e), slope, optical.getRefraction(e), zenith.getDelay()};
    }

    public static void main(String[] args) throws Exception {
        // Two bodies at closest approach in SI. Relative position is perpendicular
        // to relative velocity. Generate the search inputs by propagating backwards.
        for (double[] x : new double[][] {
            {5000000, 4000000, 3000000, -5000, 5000, 2200},
            {4999999.9999800045, 3999999.99999, 2999999.9999995558, -4900, 5000, -2300}
        }) {
            var pv = new PVCoordinates(new Vector3D(x[0], x[1], x[2]), new Vector3D(x[3], x[4], x[5]));
            var orbit = new CartesianOrbit(pv, axes, epoch, 3.986004415e14);
            state("encounter", Arrays.toString(x), orbit.shiftedBy(-317.625).getPVCoordinates());
        }
        var retro = new KeplerianOrbit(26560000, .65, 2.1, .7, 1.2, -.3,
                PositionAngleType.TRUE, axes, epoch, 3.986004415e14);
        for (int dt = 0; dt <= 720; dt += 30) {
            state("interpolation", Integer.toString(dt), retro.shiftedBy(dt).getPVCoordinates());
        }

        // No external EOP files. Use simple Earth rotation with zero EOP corrections.
        // Effective dates of integer UTC steps since 1972 (IERS Bulletin C).
        TimeScalesFactory.addUTCTAIOffsetsLoader(() -> {
            List<OffsetModel> steps = new ArrayList<>();
            for (int ym : new int[]{197201,197207,197301,197401,197501,197601,197701,197801,197901,198001,
                    198107,198207,198307,198507,198801,199001,199101,199207,199307,199407,199601,199707,
                    199901,200601,200901,201207,201507,201701}) {
                steps.add(new OffsetModel(new DateComponents(ym/100, ym%100, 1), 10 + steps.size()));
            }
            return steps;
        });
        for (String iso : new String[]{"1980-01-06", "1999-08-22", "2016-12-31", "2017-01-01", "2024-04-09"}) {
            AbsoluteDate d = new AbsoluteDate(iso, TimeScalesFactory.getUTC());
            System.out.println("time\t\"" + iso + "\"\t" + d.durationFrom(AbsoluteDate.GPS_EPOCH)
                + "\t" + d.timeScalesOffset(TimeScalesFactory.getTT(), TimeScalesFactory.getUTC()));
        }
        inversion();
        maneuvers();
        signals();
        for (double[] w : new double[][]{{0, 101325, 293.15, 1200}, {800, 91200, 297, 2050}, {2750, 73300, 267, 0}}) {
            for (double degrees : new double[]{0, 2, 5, 15, 45, 89, 89.89, 90}) {
                double e = Math.toRadians(degrees);
                System.out.println("atmosphere\t" + e + "\t" + Arrays.toString(w) + "\t"
                    + Arrays.toString(atmosphere(e, w[0], w[1], w[2], w[3])));
            }
        }
        PVCoordinates input = new PVCoordinates(new Vector3D(7000000, -1200000, 2300000),
                                                new Vector3D(1250, 6800, -2100));
        Frame j2000 = FramesFactory.getEME2000();
        Frame fixed = FramesFactory.getITRF(IERSConventions.IERS_1996, true);
        OneAxisEllipsoid globe = new OneAxisEllipsoid(6378137, 1 / 298.257223563, fixed);
        Vector3D site = globe.transform(new GeodeticPoint(Math.toRadians(42), Math.toRadians(-72), 250));
        for (String iso : new String[]{"1980-01-06T00:00:00", "2000-01-01T12:00:00",
                "2015-06-30T23:59:59", "2015-07-01T00:00:00", "2016-12-31T23:59:59",
                "2017-01-01T00:00:00", "2019-04-07T00:00:00", "2024-04-09T12:34:56.125"}) {
            AbsoluteDate d = new AbsoluteDate(iso, TimeScalesFactory.getUTC());
            String key = "\"" + iso + "Z\"";
            double[] offsets = {d.timeScalesOffset(TimeScalesFactory.getTAI(), TimeScalesFactory.getUTC()),
                    d.timeScalesOffset(TimeScalesFactory.getTT(), TimeScalesFactory.getUTC()),
                    d.timeScalesOffset(TimeScalesFactory.getTDB(), TimeScalesFactory.getTT()),
                    d.durationFrom(AbsoluteDate.GPS_EPOCH)};
            System.out.println("clocks\t" + key + "\t" + Arrays.toString(offsets));
            state("teme", key, j2000.getTransformTo(FramesFactory.getTEME(), d).transformPVCoordinates(input));
            state("fixed", key, j2000.getTransformTo(fixed, d).transformPVCoordinates(input));
            state("site", key, fixed.getTransformTo(j2000, d).transformPVCoordinates(new PVCoordinates(site, Vector3D.ZERO)));
        }
        PVCoordinates delta = new PVCoordinates(new Vector3D(3000, -5000, 1000), new Vector3D(-4, 2, 6));
        var rotation = LOFType.QSW_INERTIAL.rotationFromInertial(epoch, input);
        state("ric", "0", new PVCoordinates(rotation.applyTo(delta.getPosition()), rotation.applyTo(delta.getVelocity())));
        BufferedReader lines = new BufferedReader(new InputStreamReader(System.in));
        String first;
        int id = 0;
        while ((first = lines.readLine()) != null) {
            TLE tle = new TLE(first, lines.readLine(), TimeScalesFactory.getUTC());
            TLEPropagator prop = TLEPropagator.selectExtrapolator(tle);
            for (double dt : new double[]{-21600, 0, 0.001, 1, 3600, 21600, 86400}) {
                state("tle", "[" + id + "," + dt + "]", prop.getPVCoordinates(tle.getDate().shiftedBy(dt)));
            }
            id++;
        }

        // a in km, e, inclination, RAAN, argument of perigee and true anomaly in radians.
        for (double[] x : new double[][]{{7000, 0, 0, 0, 0, 0}, {7200, .01, 1.7, 2.4, .3, 4.7},
                {26560, .72, 1.1, 3.1, 4.8, .1}, {42164, .0001, .01, .5, .2, 1.8}, {95000, .92, 2.9, 4, 5, 6}}) {
            KeplerianOrbit orbit = new KeplerianOrbit(x[0]*1000, x[1], x[2], x[4], x[3], x[5],
                    PositionAngleType.TRUE, axes, epoch, 3.986004415e14);
            for (double dt : new double[]{-3600, 0, 60, 3600, 86400}) {
                state("kepler", Arrays.toString(x) + "\t" + dt, orbit.shiftedBy(dt).getPVCoordinates());
            }
        }

        // Cartesian round trips. The sixth input is signed mean anomaly for hyperbolas,
        // true anomaly otherwise. Include both sides of the equator and the atan2 branch cut.
        for (double[] x : new double[][]{
                {13000, .3, 1e-9, 1.2, .7, .6}, {13000, .3, Math.PI-1e-9, 1.2, .7, .6},
                {42164, 0, 1e-10, 4.9, 0, 1.7}, {42164, 0, Math.PI-1e-10, 4.9, 0, 1.7},
                {42164, .3, 1e-12, 1.2, .7, .6}, {42164, .3, 1e-8, 1e-9, .7, .6},
                {-15000, 1.6, .8, 1.2, 2.7, .18684093454870015}, {-15000, 1.6, .8, 1.2, 2.7, -.18},
                {-15000, 1.6, 2.4, 5.2, .3, -8}, {-15000, 1.6, 2.4, 5.2, .3, 8},
                {-15000, 1.1, 2.4, 1.2, 5.4, 100}, {-15000, 1.1, .8, 1.2, .7, -100},
                {-15000, 1.6, .8, 4.2, 4.9, 9}, {-15000, 1.6, .8, 1.2, .7, -9}}) {
            KeplerianOrbit orbit = new KeplerianOrbit(x[0]*1000, x[1], x[2], x[4], x[3], x[5],
                    x[1] > 1 ? PositionAngleType.MEAN : PositionAngleType.TRUE, axes, epoch, 3.986004415e14);
            state("elements", Arrays.toString(x) + "\t" + orbit.getMeanAnomaly(), orbit.getPVCoordinates());
        }

        // Same fixed axes for target and station. No rotation model enters this comparison.
        OneAxisEllipsoid earth = new OneAxisEllipsoid(6378137, 1 / 298.257223563, axes);
        Vector3D target = new Vector3D(6500000, -2200000, 3900000);
        for (double[] lla : new double[][]{{0, 0, 0}, {42, -72, .25}, {-34, 151, .01}, {89.999, 180, 1},
                {-89, -179.99, .1}, {31.5, 35.5, -.4}, {45, 45, 400}}) {
            GeodeticPoint point = new GeodeticPoint(Math.toRadians(lla[0]), Math.toRadians(lla[1]), lla[2]*1000);
            TopocentricFrame station = new TopocentricFrame(earth, point, "station");
            TrackingCoordinates obs = station.getTrackingCoordinates(target, axes, epoch);
            double[] rae = {obs.getRange()/1000, Math.toDegrees(obs.getAzimuth()), Math.toDegrees(obs.getElevation())};
            System.out.println("station\t" + Arrays.toString(lla) + "\t" +
                    Arrays.toString(earth.transform(point).scalarMultiply(.001).toArray()) + "\t" + Arrays.toString(rae));
        }
    }
}
