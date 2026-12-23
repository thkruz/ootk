import { defaultEarthOrientationData, type EarthOrientation, type EarthOrientationData } from '../data/EarthOrientation';
import { Vector3D } from '../operations/Vector3D';
import type { EpochUTC } from '../time/EpochUTC';
import type { Kilometers, KilometersPerSecond, Radians } from '../types/types';
import { secondsPerDay, TAU } from '../utils/constants';
import { iers2010Xys } from './iers2010Series';

/** Options for the EME2000 (J2000) to terrestrial rotation, in either direction. */
export interface EarthOrientationOptions {
  /** IERS 2010 with daily EOP by default. Direct legacy corrections select IAU 1976/1980. */
  model?: 'iers2010' | 'legacy';
  /** Override the bundled observations. An explicit series must cover the requested epoch. */
  eop?: EarthOrientationData | EarthOrientation;
  // Legacy corrections for a single epoch. Unspecified components are zero.
  /** UT1 minus UTC in seconds. */
  readonly dut1Seconds?: number;
  /** Pole coordinate along the Greenwich meridian, in arcseconds. */
  readonly xpArcsec?: number;
  /** Pole coordinate along the 90° west meridian, in arcseconds. */
  readonly ypArcsec?: number;
}

const zeroEop = { dut1: 0, xp: 0, yp: 0, dx: 0, dy: 0, lod: 0 };
const century = 36525 * secondsPerDay;
const interval = 600;

type Xys = [number, number, number];
const samples = new Map<number, Xys>();

// Only the smooth TT series is interpolated. ERA and observed offsets are evaluated at the query epoch.
function sample(index: number): Xys {
  const cached = samples.get(index);

  if (cached) {
    return cached;
  }
  const value = iers2010Xys(index * interval / century);

  if (samples.size >= 32) {
    samples.delete(samples.keys().next().value!);
  }
  samples.set(index, value);

  return value;
}

function celestialPole(ttSeconds: number): Xys {
  const t = ttSeconds / interval;
  const i = Math.floor(t);
  const u = t - i;
  const a = sample(i - 1);
  const b = sample(i);
  const c = sample(i + 1);
  const d = sample(i + 2);
  const wa = -u * (u - 1) * (u - 2) / 6;
  const wb = (u + 1) * (u - 1) * (u - 2) / 2;
  const wc = -(u + 1) * u * (u - 2) / 2;
  const wd = (u + 1) * u * (u - 1) / 6;
  const component = (j: number) => wa * a[j] + wb * b[j] + wc * c[j] + wd * d[j];

  return [component(0), component(1), component(2)];
}

// Columns of the EME2000 to GCRS frame bias (transpose of IAU 2000 frame bias).
const biasX = new Vector3D(0.9999999999999942, -7.078279744199198e-8, 8.056217146976134e-8);
const biasY = new Vector3D(7.078279477857338e-8, 0.9999999999999969, 3.3060414542221364e-8);
const biasZ = new Vector3D(-8.056217380986972e-8, -3.306040883980552e-8, 0.9999999999999962);

/** Apply the constant IAU 2000 frame bias to a geocentric position or velocity. */
export function gcrfToEme2000<T extends number>(vector: Vector3D<T>): Vector3D<T> {
  return new Vector3D(biasX.dot(vector), biasY.dot(vector), biasZ.dot(vector));
}

/** IERS Conventions (2010), chapter 5. CIO-based rotation with daily EOP (no subdaily tides). */
class TerrestrialRotation {
  private readonly x_: Vector3D;
  private readonly y_: Vector3D;
  private readonly z_: Vector3D;
  private readonly spin_: Vector3D;

  constructor(epoch: EpochUTC, eop: EarthOrientation) {
    const ttSeconds = epoch.toTT().posix - 946728000;
    const [x0, y0, s] = celestialPole(ttSeconds);
    const x = x0 + eop.dx;
    const y = y0 + eop.dy;
    const a = 1 / (1 + Math.sqrt(1 - x * x - y * y));
    // Eq. 5.15. Split completed rotations from UT1 relative to J2000 noon.
    const days = (epoch.posix - 946728000 + eop.dut1) / secondsPerDay;
    const fraction = (epoch.posix % secondsPerDay + eop.dut1) / secondsPerDay - 0.5;
    const era = TAU * (0.779057273264 + fraction + 0.00273781191135448 * days);
    const sp = -47e-6 * (Math.PI / 648000) * (ttSeconds / century);
    const polar = (v: Vector3D) => v.rotY(-eop.xp as Radians).rotX(-eop.yp);
    const rotate = (v: Vector3D) => {
      // Align the pole, then combine the CIO locator, ERA and TIO locator about z.
      const dot = x * v.x + y * v.y;
      const q = a * dot + v.z;
      const cirs = new Vector3D(v.x - x * q, v.y - y * q, dot + (1 - a * (x * x + y * y)) * v.z);

      return polar(cirs.rotZ((era - s + sp) as Radians));
    };

    this.x_ = rotate(biasX);
    this.y_ = rotate(biasY);
    this.z_ = rotate(biasZ);
    this.spin_ = polar(new Vector3D(0, 0, 7.29211514670698e-5 * (1 - eop.lod / secondsPerDay)));
  }

  transport(position: Vector3D<Kilometers>): Vector3D<KilometersPerSecond> {
    // Angular velocity (rad/s) crossed with position (km) gives km/s.
    return this.spin_.cross(position) as unknown as Vector3D<KilometersPerSecond>;
  }

  forward<T extends number>(v: Vector3D<T>): Vector3D<T> {
    return new Vector3D(
      (this.x_.x * v.x + this.y_.x * v.y + this.z_.x * v.z) as T,
      (this.x_.y * v.x + this.y_.y * v.y + this.z_.y * v.z) as T,
      (this.x_.z * v.x + this.y_.z * v.y + this.z_.z * v.z) as T,
    );
  }

  inverse<T extends number>(v: Vector3D<T>): Vector3D<T> {
    return new Vector3D(this.x_.dot(v) as T, this.y_.dot(v) as T, this.z_.dot(v) as T);
  }
}

let last: { posix: number; rotation: TerrestrialRotation } | undefined;

export function terrestrialRotation(epoch: EpochUTC, options?: EarthOrientationOptions): TerrestrialRotation | null {
  if (options && (options.dut1Seconds !== undefined || options.xpArcsec !== undefined || options.ypArcsec !== undefined)) {
    if (options.model === 'iers2010' || options.eop) {
      throw new RangeError('Use legacy corrections or IERS 2010 Earth orientation data separately');
    }

    return null;
  }
  if (options?.model === 'legacy') {
    return null;
  }
  const source = options?.eop;

  if (!source && last?.posix === epoch.posix) {
    return last.rotation;
  }
  let eop: EarthOrientation | null;

  if (source) {
    eop = 'at' in source ? source.at(epoch) : source;
  } else {
    eop = defaultEarthOrientationData.at(epoch) ?? zeroEop;
  }

  if (!eop) {
    throw new RangeError('Earth orientation data do not cover this epoch');
  }
  const rotation = new TerrestrialRotation(epoch, eop);

  if (!source) {
    last = { posix: epoch.posix, rotation };
  }

  return rotation;
}
