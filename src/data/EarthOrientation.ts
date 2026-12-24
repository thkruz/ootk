import type { EpochUTC } from '../time/EpochUTC';
import { leapSecondData } from './values/LeapSecondData';
import { eopBlocks, eopBlockSize, firstEopDay, lastEopDay } from './values/ObservedEop';

/** Earth orientation at a UTC epoch. Angles are in radians, time offsets in seconds. */
export interface EarthOrientation {
  /** UT1 minus UTC. */
  dut1: number;
  /** Angular coordinates of the terrestrial pole. */
  xp: number;
  yp: number;
  /** Excess length of day. */
  lod: number;
  /** Observed corrections to the celestial intermediate pole. */
  dx: number;
  dy: number;
  /** A contributing bulletin value is predicted. */
  predicted?: boolean;
}

const arcsecond = Math.PI / 648000;
const day = 86400;
const unixMjd = 40587;

// Integer units from finals2000A: 0.1 microsecond for DUT1 and LOD, microarcsecond for the angles.
// Missing LOD is inferred from UT1. The last column identifies predictions.
type RecordValues = [number, number, number, number, number, number, number];
interface Daily {
  tai: number;
  values: RecordValues;
}

function sample(mjd: number, values: RecordValues): Daily {
  return { tai: leapSecondData.getLeapSeconds(mjd + 2400000.5), values };
}

function field(line: string, start: number, end: number): number {
  const text = line.slice(start, end).trim();

  if (!text) {
    return NaN;
  }
  const value = Number(text);

  if (!Number.isFinite(value)) {
    throw new RangeError(`Invalid finals2000A field at column ${start + 1}`);
  }

  return value;
}

/** @internal Fixed-width USNO finals2000A layout, shared with the offline snapshot generator. */
export function parseFinals(text: string): { start: number; data: RecordValues[] } {
  const data: RecordValues[] = [];
  let start = 0;

  for (const line of text.split(/\r?\n/u)) {
    if (!line.trim() || (/^.{7}\d{5}\.00\s*$/u).test(line)) {
      continue;
    }
    const mjd = field(line, 7, 15);

    if (!Number.isInteger(mjd) || !['I', 'P'].includes(line[16]) || !['I', 'P'].includes(line[57])) {
      throw new RangeError('Invalid finals2000A date or status');
    }
    if (data.length === 0) {
      start = mjd;
    }
    if (mjd !== start + data.length) {
      throw new RangeError('Expected consecutive daily finals2000A records');
    }

    // Prefer final Bulletin B fields, then Bulletin A estimates. Only A supplies LOD.
    const best = (a: number, width: number, b: number, scale: number): number => {
      const final = field(line, b, b + width + 1);

      return Math.round(scale * (Number.isNaN(final) ? field(line, a, a + width) : final));
    };
    const ut = best(58, 10, 154, 1e7);
    const x = best(18, 9, 134, 1e6);
    const y = best(37, 9, 144, 1e6);
    const lod = Math.round(field(line, 79, 86) * 1e4);
    const dx = best(97, 9, 165, 1e3);
    const dy = best(116, 9, 175, 1e3);
    const predicted = line[16] === 'P' || line[57] === 'P' || (line[95] === 'P' && !line.slice(165, 185).trim());

    if (![ut, x, y].every(Number.isFinite)) {
      throw new RangeError('Missing finals2000A UT1 or polar motion');
    }
    data.push([ut, x, y, lod, dx || 0, dy || 0, Number(predicted)]);
  }
  if (data.length < 2) {
    throw new RangeError('At least two finals2000A days are required');
  }

  return { start, data };
}

// The bundled snapshot is split into independently decodable blocks. Only accessed
// blocks are expanded. Each column uses signed deltas encoded as base-32 varints.
const blocks: Daily[][] = [];
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function observed(index: number): Daily {
  const block = Math.floor(index / eopBlockSize);

  if (!blocks[block]) {
    const rows: Daily[] = [];
    const source = eopBlocks[block];
    const values: RecordValues = [0, 0, 0, 0, 0, 0, 0];
    let cursor = 0;

    while (cursor < source.length) {
      for (let i = 0; i < values.length; i++) {
        let word = 0;
        let shift = 0;
        let digit: number;

        do {
          digit = alphabet.indexOf(source[cursor++]);
          word |= (digit & 31) << shift;
          shift += 5;
        } while (digit >= 32);
        values[i] = (values[i] + ((word >>> 1) ^ -(word & 1))) | 0;
      }
      const row: RecordValues = [...values];

      if (row[3] === -2147483648) {
        row[3] = NaN;
      }
      rows.push(sample(firstEopDay + block * eopBlockSize + rows.length, row));
    }
    blocks[block] = rows;
  }

  return blocks[block][index % eopBlockSize];
}

/** Daily IERS data for the simple (no subdaily tidal corrections) model. */
export class EarthOrientationData {
  private constructor(
    readonly startMjd: number,
    readonly endMjd: number,
    private readonly get_: (index: number) => Daily,
  ) {}

  /** Snapshot of observed Earth orientation and published Bulletin A predictions. */
  static readonly observed = new EarthOrientationData(firstEopDay, lastEopDay, observed);

  /** Load a contiguous finals2000A bulletin, including any forecasts it contains.
   * Missing celestial pole offsets are treated as zero and missing LOD is inferred from UT1.
   */
  static fromFinals2000A(text: string): EarthOrientationData {
    const { start, data } = parseFinals(text);
    const rows = data.map((values, i) => sample(start + i, values));

    return new EarthOrientationData(start, start + rows.length - 1, (i) => rows[i]);
  }

  /** Interpolate only within the inclusive span of the published daily epochs. */
  at(epoch: EpochUTC): EarthOrientation | null {
    const first = (this.startMjd - unixMjd) * day;
    const last = this.endMjd - this.startMjd;

    if (!Number.isFinite(epoch.posix) || epoch.posix < first || epoch.posix > first + last * day) {
      return null;
    }
    const index = Math.floor(epoch.posix / day) + unixMjd - this.startMjd;
    const i = Math.min(last - 1, index);
    const left = this.get_(i);
    const right = this.get_(i + 1);
    const span = day + right.tai - left.tai;
    const elapsed = index === last ? span : epoch.posix - (first + i * day);
    const u = elapsed / span;
    const lo = Math.max(0, Math.min(i - 1, last - 3));
    const hi = Math.min(lo + 3, last);
    const next = Math.max(0, Math.min(i, last - 3));
    let predicted = false;

    // Use SI seconds between UTC midnights and interpolate continuous UT1-TAI.
    // A local cubic derivative at each daily knot supplies the polar motion rates.
    const fit = (column: number, start: number, t: number, derivative: boolean): number => {
      let result = 0;
      let slope = 0;

      for (let j = start; j <= start + hi - lo; j++) {
        const row = this.get_(j);
        const tj = (j - i) * day + row.tai - left.tai;
        let basis = 1;
        let rate = 0;

        for (let k = start; k <= start + hi - lo; k++) {
          if (k === j) {
            continue;
          }
          const tk = (k - i) * day + this.get_(k).tai - left.tai;

          rate = (basis + (t - tk) * rate) / (tj - tk);
          basis *= (t - tk) / (tj - tk);
        }

        let value = row.values[column] - (column === 0 ? (row.tai - left.tai) * 1e7 : 0);

        // Infer absent daily LOD from the local UT1 rate before interpolating LOD.
        if (column === 3 && Number.isNaN(value)) {
          value = -day * fit(0, Math.max(0, Math.min(j - 1, last - 3)), tj, true);
        }

        if (row.values[6] && (derivative ? rate : basis)) {
          predicted = true;
        }
        result += basis * value;
        slope += rate * value;
      }

      return derivative ? slope : result;
    };
    const pole = (column: number): number => {
      const a = left.values[column];
      const b = right.values[column];

      if (u === 0 || u === 1) {
        return u === 0 ? a : b;
      }
      const v0 = span * fit(column, lo, 0, true);
      const v1 = span * fit(column, next, span, true);

      return a + (b - a) * u * u * (3 - 2 * u) + u * (1 - u) * ((1 - u) * v0 - u * v1);
    };
    const lod = fit(3, lo, elapsed, false);
    const taiStep = index === last ? right.tai - left.tai : 0;

    return {
      dut1: (fit(0, lo, elapsed, false) + taiStep * 1e7) / 1e7,
      xp: pole(1) * arcsecond / 1e6,
      yp: pole(2) * arcsecond / 1e6,
      lod: lod / 1e7,
      dx: fit(4, lo, elapsed, false) * arcsecond / 1e6,
      dy: fit(5, lo, elapsed, false) * arcsecond / 1e6,
      predicted,
    };
  }
}

/** Daily Earth orientation observations and flagged forecasts included with this release. */
export const defaultEarthOrientationData = EarthOrientationData.observed;
