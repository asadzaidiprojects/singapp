// Finding the pitch of a voice in the microphone's samples.

export interface PitchOptions {
  /** Lowest pitch to look for. 70 Hz is below a bass's low E (82 Hz). */
  minHz?: number;
  /** Highest pitch to look for. 1100 Hz is above a soprano's high C (1047 Hz). */
  maxHz?: number;
  /** How periodic the sound must be: lower is stricter. */
  threshold?: number;
  /**
   * Where the voice just was, in Hz. When no period is clear enough, the best one is
   * still taken if it's fairly periodic and within a semitone of here: a breathy
   * moment in a held note, rather than noise. Without it, unclear means no pitch.
   */
  near?: number | null;
}

/** How periodic a sound must be to continue a note when it isn't clear enough to start one. */
const NEAR_THRESHOLD = 0.35;

/**
 * The YIN pitch detector (de Cheveigné and Kawahara, 2002). Compares the buffer with
 * itself shifted by each candidate period and takes the first shift where it nearly
 * repeats. Returns the pitch in Hz, or null when the sound has no clear pitch.
 */
export function detectPitch(
  buf: Float32Array,
  sampleRate: number,
  { minHz = 70, maxHz = 1100, threshold = 0.15, near = null }: PitchOptions = {},
): number | null {
  const minTau = Math.max(2, Math.floor(sampleRate / maxHz));
  const maxTau = Math.min(Math.floor(sampleRate / minHz), Math.floor(buf.length / 2));
  const width = buf.length - maxTau;

  // Difference between the buffer and itself shifted by tau samples
  const diff = new Float32Array(maxTau + 1);
  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    for (let i = 0; i < width; i++) {
      const d = (buf[i] ?? 0) - (buf[i + tau] ?? 0);
      sum += d * d;
    }
    diff[tau] = sum;
  }

  // Cumulative mean normalised difference: 1 on average, near 0 at the period
  const norm = new Float32Array(maxTau + 1);
  norm[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    running += diff[tau] ?? 0;
    norm[tau] = running > 0 ? ((diff[tau] ?? 0) * tau) / running : 1;
  }
  const at = (tau: number): number => norm[tau] ?? 1;

  // The first dip under the threshold, followed down to its lowest point
  let tau = -1;
  for (let t = minTau; t <= maxTau; t++) {
    if (at(t) < threshold) {
      while (t + 1 <= maxTau && at(t + 1) < at(t)) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) tau = nearPeriod(at, minTau, maxTau, sampleRate, near);
  if (tau < 0) return null;

  // Fit a parabola through the dip for a period between whole samples
  let period = tau;
  if (tau > 1 && tau < maxTau) {
    const a = at(tau - 1);
    const b = at(tau);
    const c = at(tau + 1);
    const denom = a - 2 * b + c;
    if (denom !== 0) period = tau + (a - c) / (2 * denom);
  }
  return sampleRate / period;
}

/**
 * The clearest period within a semitone of `near` (in Hz), if it's a dip and periodic
 * enough; else -1. Not the clearest overall: that is often twice the period.
 */
function nearPeriod(
  at: (tau: number) => number,
  minTau: number,
  maxTau: number,
  sampleRate: number,
  near: number | null,
): number {
  if (near === null) return -1;
  const semitone = 2 ** (1 / 12);
  const from = Math.max(minTau + 1, Math.floor(sampleRate / near / semitone));
  const to = Math.min(maxTau - 1, Math.ceil((sampleRate / near) * semitone));
  let best = -1;
  for (let t = from; t <= to; t++) if (best < 0 || at(t) < at(best)) best = t;
  const isDip = best > 0 && at(best) <= at(best - 1) && at(best) <= at(best + 1);
  return isDip && at(best) < NEAR_THRESHOLD ? best : -1;
}

/** Root mean square loudness of a buffer, 0 for silence. */
export function loudness(buf: Float32Array): number {
  let sum = 0;
  for (const x of buf) sum += x * x;
  return buf.length ? Math.sqrt(sum / buf.length) : 0;
}

/**
 * Cuts a stream of samples, arriving in chunks of any size, into overlapping windows:
 * the last `size` samples, every `hop` samples. So the pitch is read at even
 * intervals of the sound itself, however the chunks arrive.
 */
export class Windows {
  /** The last `size` samples, as a ring: the oldest is at `pos`. */
  private readonly ring: Float32Array<ArrayBuffer>;
  private readonly window: Float32Array<ArrayBuffer>;
  private pos = 0;
  private sinceLast = 0;
  /** Samples taken in so far. */
  count = 0;

  constructor(
    readonly size: number,
    readonly hop: number,
  ) {
    this.ring = new Float32Array(size);
    this.window = new Float32Array(size);
  }

  /** Takes in a chunk, calling `each` with every window it completes and the sample count at its end. */
  push(chunk: Float32Array, each: (window: Float32Array, end: number) => void): void {
    for (const x of chunk) {
      this.ring[this.pos] = x;
      this.pos = (this.pos + 1) % this.size;
      this.count++;
      if (++this.sinceLast >= this.hop && this.count >= this.size) {
        this.sinceLast = 0;
        this.window.set(this.ring.subarray(this.pos));
        this.window.set(this.ring.subarray(0, this.pos), this.size - this.pos);
        each(this.window, this.count);
      }
    }
  }
}
