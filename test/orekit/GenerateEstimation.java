import java.util.*;
import org.hipparchus.geometry.euclidean.threed.Vector3D;
import org.hipparchus.linear.*;
import org.hipparchus.optim.nonlinear.vector.leastsquares.*;
import org.orekit.frames.*;
import org.orekit.orbits.*;
import org.orekit.propagation.analytical.KeplerianPropagator;
import org.orekit.time.*;
import org.orekit.utils.PVCoordinates;

// All quantities in SI. Use elapsed seconds only. The input is the site basis in inertial axes.
class GenerateEstimation {
    static final AbsoluteDate EPOCH = AbsoluteDate.J2000_EPOCH;
    static final Frame FRAME = FramesFactory.getEME2000();
    static final double MU = 398600.4415e9;
    static final int COUNT = 21;
    static final Vector3D[][] AXES = new Vector3D[COUNT][3];
    static final int STEP = 1436;

    static double[] initial(double a, double e, double i) {
        var orbit = new KeplerianOrbit(a * 1000, e, Math.toRadians(i), .72, 1.26, .43,
                PositionAngleType.MEAN, FRAME, EPOCH, MU);
        var r = orbit.getPosition();
        var v = orbit.getPVCoordinates().getVelocity();
        return new double[]{r.getX(), r.getY(), r.getZ(), v.getX(), v.getY(), v.getZ()};
    }

    static Orbit orbit(double[] x) {
        return new CartesianOrbit(new PVCoordinates(new Vector3D(x[0], x[1], x[2]),
                new Vector3D(x[3], x[4], x[5])), FRAME, EPOCH, MU);
    }

    static String matrix(RealMatrix p) {
        return Arrays.deepToString(p.getData());
    }

    static RealMatrix propagate(double[] x, RealMatrix p, int seconds) {
        var prop = new KeplerianPropagator(orbit(x));
        var harvester = prop.setupMatricesComputation("stm", null, null);
        var phi = harvester.getStateTransitionMatrix(prop.propagate(EPOCH.shiftedBy(seconds)));
        return phi.multiply(p).multiplyTransposed(phi);
    }

    static void covariance(double[] x, int t) {
        var l = MatrixUtils.createRealMatrix(new double[][]{
            {1,0,0,0,0,0}, {.5,2,0,0,0,0}, {-.3,.2,1,0,0,0},
            {.0004,0,0,.001,0,0}, {0,-.0006,0,.0002,.002,0}, {0,0,.0005,0,0,.001}
        });
        var p = l.multiplyTransposed(l);
        if (t > 0) {
            // A second, independent state. Express both uncertainties in the primary RIC basis.
            var second = x.clone();
            second[0] += 100;
            second[1] += 10;
            second[2] += 10;
            second[4] += 1;
            var end = orbit(x).shiftedBy(t).getPVCoordinates();
            var radial = end.getPosition().normalize();
            var cross = end.getMomentum().normalize();
            var rotation = new double[][]{radial.toArray(), cross.crossProduct(radial).toArray(), cross.toArray()};
            var q = MatrixUtils.createRealMatrix(6, 6);
            q.setSubMatrix(rotation, 0, 0);
            q.setSubMatrix(rotation, 3, 3);
            var combined = propagate(x, p, t).add(propagate(second, p, t));
            System.out.println("combined\t" + matrix(q.multiply(combined).multiplyTransposed(q)));
        }
        System.out.printf("cov\t%d\t%s\t%s\t%s%n", t, Arrays.toString(x), matrix(p), matrix(propagate(x, p, t)));
    }

    static boolean optical(String kind, int i) {
        return kind.equals("optical") || (kind.equals("mixed") && i % 2 == 0);
    }

    static double[] predict(double[] x, String kind) {
        var result = new ArrayList<Double>();
        var orbit = orbit(x);
        for (int i = 0; i < COUNT; i++) {
            var up = AXES[i][0];
            var d = orbit.shiftedBy(i * STEP).getPosition().subtract(up.scalarMultiply(6378137));
            if (optical(kind, i)) {
                result.add(d.getAlpha());
                result.add(d.getDelta());
            } else {
                result.add(d.getNorm());
                result.add(Math.atan2(d.dotProduct(AXES[i][1]), d.dotProduct(AXES[i][2])));
                result.add(Math.asin(d.dotProduct(up) / d.getNorm()));
            }
        }
        return result.stream().mapToDouble(a -> a).toArray();
    }

    static double[] residual(double[] x, String kind, double[] y, double[] sigma, boolean filtered) {
        var z = predict(x, kind);
        for (int j = 0; j < z.length; j++) {
            double d = z[j] - y[j];
            if (sigma[j] < 1) d = Math.atan2(Math.sin(d), Math.cos(d));
            // The filtered control removes both coordinates of mixed-track observation 4.
            z[j] = filtered && (j == 10 || j == 11) ? 0 : d / sigma[j];
        }
        return z;
    }

    static double[][] jacobian(double[] x, String kind, double[] y, double[] sigma, boolean filtered) {
        double[][] jac = new double[y.length][6];
        for (int k = 0; k < 6; k++) {
            var a = x.clone();
            var b = x.clone();
            double h = k < 3 ? 1 : .0001;
            a[k] += h;
            b[k] -= h;
            var high = residual(a, kind, y, sigma, filtered);
            var low = residual(b, kind, y, sigma, filtered);
            for (int j = 0; j < y.length; j++) jac[j][k] = (high[j] - low[j]) / (2 * h);
        }
        return jac;
    }

    static void fit(double[] x, double[] seed, String kind, boolean filtered) {
        var y = predict(x, kind);
        var sigma = new double[y.length];
        int m = 0;
        for (int i = 0; i < COUNT; i++) {
            for (double s : optical(kind, i) ? new double[]{1e-5, 1e-5} : new double[]{35, 7e-5, 5e-5}) {
                sigma[m] = s * (i % 3 == 0 ? 2 : 1);
                y[m] += sigma[m] * Math.sin(7.3 * m + .2);
                m++;
            }
        }
        var problem = new LeastSquaresBuilder().start(seed).target(new double[m])
                .model(a -> residual(a, kind, y, sigma, filtered), a -> jacobian(a, kind, y, sigma, filtered))
                .maxIterations(100).maxEvaluations(200).build();
        var ref = new LevenbergMarquardtOptimizer().optimize(problem);
        var best = ref.getPoint().toArray();
        if (filtered) {
            System.out.println("filtered\t" + Arrays.toString(best));
        } else {
            var p = ref.getCovariances(1e-16);
            System.out.printf("fit\t%s\t%s\t%s\t%s\t%s\t%s\t%s%n", kind, Arrays.toString(y),
                    Arrays.toString(sigma), Arrays.toString(best), ref.getRMS(), matrix(p), matrix(propagate(best, p, 3600)));
        }
    }

    public static void main(String[] args) {
        var scanner = new Scanner(System.in).useLocale(Locale.ROOT);
        for (var basis : AXES) {
            for (int i = 0; i < 3; i++) {
                basis[i] = new Vector3D(scanner.nextDouble(), scanner.nextDouble(), scanner.nextDouble());
            }
        }
        covariance(initial(7000, .01234567, 51.61), 3600);
        covariance(initial(26560, .70123456, 63.4), -3600);
        var truth = initial(42164, .00012346, .31);
        var seed = truth.clone();
        double[] offset = {2000, -1000, 1000, .5, -1, .7};
        for (int i = 0; i < seed.length; i++) seed[i] += offset[i];
        System.out.printf("seed\t%s\t%d%n", Arrays.toString(seed), STEP);
        for (String kind : List.of("optical", "radar", "mixed")) fit(truth, seed, kind, false);
        fit(truth, seed, "mixed", true);
    }
}
