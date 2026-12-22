import java.io.*;
import java.util.*;
import org.hipparchus.geometry.euclidean.threed.Vector3D;
import org.orekit.bodies.*;
import org.orekit.frames.*;
import org.orekit.orbits.*;
import org.orekit.propagation.analytical.tle.*;
import org.orekit.time.*;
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

    public static void main(String[] args) throws Exception {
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
