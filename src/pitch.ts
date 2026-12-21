// Finding the pitch of a voice in a short buffer of microphone samples, and the
// pitch a listener hears from a run of them.

/** A bigger jump between readings than this many semitones is a new note (or an octave error), not a wobble. */
export const MAX_JUMP = 1.5;

/**
 * How long a stretch of singing the heard pitch is averaged over: more than two
 * cycles of a 5 Hz vibrato, so a wobble evens out.
 */
export const LISTEN_MS = 500;

export interface PitchOptions {
  /** Lowest pitch to look for. 70 Hz is below a bass's low E (82 Hz). */
  minHz?: number;
  /** Highest pitch to look for. 1100 Hz is above a soprano's high C (1047 Hz). */
  maxHz?: number;
  /** How periodic the sound must be: lower is stricter. */
  threshold?: number;
}

/**
 * The YIN pitch detector (de Cheveigné and Kawahara, 2002). Compares the buffer with
 * itself shifted by each candidate period and takes the first shift where it nearly
 * repeats. Returns the pitch in Hz, or null when the sound has no clear pitch.
 */
export function detectPitch(
  buf: Float32Array,
  sampleRate: number,
  { minHz = 70, maxHz = 1100, threshold = 0.15 }: PitchOptions = {},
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

/** Root mean square loudness of a buffer, 0 for silence. */
export function loudness(buf: Float32Array): number {
  let sum = 0;
  for (const x of buf) sum += x * x;
  return buf.length ? Math.sqrt(sum / buf.length) : 0;
}

/**
 * Steadies a stream of pitch readings (in MIDI note numbers, null for none).
 * A median of the last few readings removes one-off jumps, and a gap of up to
 * three missing readings keeps the last value, so a line drawn from it doesn't
 * break at every breath of noise.
 */
export class PitchSmoother {
  private readonly recent: number[] = [];
  private misses = 0;
  private last: number | null = null;

  constructor(
    private readonly size = 5,
    private readonly maxGap = 3,
  ) {}

  push(note: number | null): number | null {
    if (note === null) {
      if (++this.misses > this.maxGap) {
        this.recent.length = 0;
        this.last = null;
      }
      return this.last;
    }
    this.misses = 0;
    this.recent.push(note);
    if (this.recent.length > this.size) this.recent.shift();
    if (this.recent.length < 2) return this.last;
    const sorted = [...this.recent].sort((a, b) => a - b);
    this.last = sorted[Math.floor(sorted.length / 2)] ?? null;
    return this.last;
  }
}

/**
 * The pitch a listener hears now: an average of the last `windowMs` of readings, as
 * a voice wobbles around a note and its vibrato swings either side of it. Only the
 * current run of singing counts: the average starts again after silence or a jump.
 * Null while silent.
 *
 * The average is weighted by a Hann window, which counts readings less toward
 * either end of the run. So each frame's new reading fades in and the oldest fades
 * out, rather than jumping the average as they come and go: with a plain average, a
 * vibrato made the result step a few cents every frame.
 */
export function heardPitch(
  readings: readonly { t: number; note: number | null }[],
  now: number,
  windowMs = LISTEN_MS,
): number | null {
  let first = readings.length;
  let next: number | null = null;
  for (let i = readings.length - 1; i >= 0; i--) {
    const r = readings[i];
    if (!r || now - r.t > windowMs || r.note === null) break;
    if (next !== null && Math.abs(next - r.note) > MAX_JUMP) break;
    first = i;
    next = r.note;
  }
  const n = readings.length - first;
  let sum = 0;
  let total = 0;
  for (let k = 0; k < n; k++) {
    const weight = Math.sin((Math.PI * (k + 1)) / (n + 1)) ** 2;
    sum += weight * (readings[first + k]?.note ?? 0);
    total += weight;
  }
  return n ? sum / total : null;
}
