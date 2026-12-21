// Following a voice from reading to reading: one-off misreadings removed, the
// wobble averaged out, short gaps bridged.

/** A bigger jump between readings than this many semitones is a new note (or an octave error), not a wobble. */
export const MAX_JUMP = 1.5;

/** How many readings the median that removes one-off misreadings covers. */
const MEDIAN = 5;

/**
 * How long a stretch of singing what's heard is averaged over: more than two cycles
 * of a 5 Hz vibrato, so a wobble evens out.
 */
export const LISTEN_MS = 500;

/**
 * How long the voice can go unheard and still count as one note: a breathy moment,
 * a consonant, a quiet patch. Longer is silence.
 */
export const GAP_MS = 250;

/**
 * The 1€ filter (Casiez, Roussel and Vogel, CHI 2012): a low-pass filter whose cutoff
 * rises with speed. A held note is smoothed hard; a deliberate move gets through
 * quickly. Values are in semitones, times in ms.
 */
export class OneEuroFilter {
  private value: number | null = null;
  private speed = 0;
  private t = 0;

  /**
   * @param minCutoff The cutoff when still, in Hz: lower is smoother.
   * @param beta How much the cutoff rises per semitone a second of movement.
   * @param speedCutoff The cutoff for the speed estimate itself, in Hz.
   */
  constructor(
    private readonly minCutoff: number,
    private readonly beta: number,
    private readonly speedCutoff = 1,
  ) {}

  filter(value: number, t: number): number {
    if (this.value === null) {
      this.value = value;
      this.t = t;
      return value;
    }
    const dt = Math.max(1, t - this.t) / 1000;
    this.t = t;
    // How much of a step to take toward the input, for a cutoff in Hz
    const share = (cutoff: number): number => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));
    this.speed += share(this.speedCutoff) * ((value - this.value) / dt - this.speed);
    this.value += share(this.minCutoff + this.beta * Math.abs(this.speed)) * (value - this.value);
    return this.value;
  }

  reset(): void {
    this.value = null;
    this.speed = 0;
  }
}

export interface Heard {
  /** This reading, less one-off misreadings (a median of the last few); null when there was none. */
  note: number | null;
  /** What a listener hears: the wobble averaged out. Held through a short gap; null in silence. */
  heard: number | null;
  /** How far the voice swings either side of what's heard, in semitones. */
  spread: number;
}

/**
 * Turns readings, one at a time and evenly spaced, into what a listener hears:
 *
 * 1. A median of the last five readings removes one-off misreadings.
 * 2. A Hann-weighted average of the last LISTEN_MS evens out vibrato and wobble.
 *    Readings count less toward either end, so they fade in and out of it rather
 *    than stepping it as they come and go.
 * 3. A 1€ filter steadies what's left while the note is held, without slowing a
 *    deliberate move.
 *
 * A gap of up to GAP_MS keeps the note, and pauses the average: it counts the last
 * LISTEN_MS worth of readings, not of time, so it carries on where it was. A jump
 * of more than MAX_JUMP starts afresh.
 */
export class PitchTrack {
  private recent: number[] = [];
  private run: number[] = [];
  /** How many readings the average covers. */
  private readonly size: number;
  private lastAt = -Infinity;
  private readonly smooth = new OneEuroFilter(0.8, 0.3);
  private heard: number | null = null;
  private spread = 0;

  /** @param hopMs How far apart the readings are, in ms. */
  constructor(hopMs: number) {
    this.size = Math.round(LISTEN_MS / hopMs);
  }

  push(t: number, reading: number | null): Heard {
    if (reading === null) {
      if (t - this.lastAt > GAP_MS) this.reset();
      return { note: null, heard: this.heard, spread: this.spread };
    }
    this.lastAt = t;
    this.recent.push(reading);
    if (this.recent.length > MEDIAN) this.recent.shift();
    const note = median(this.recent);

    const last = this.run.at(-1);
    if (last !== undefined && Math.abs(note - last) > MAX_JUMP) {
      this.run = [];
      this.smooth.reset();
    }
    this.run.push(note);
    if (this.run.length > this.size) this.run.shift();

    const { mean, spread } = hannAverage(this.run);
    this.heard = this.smooth.filter(mean, t);
    this.spread = spread;
    return { note, heard: this.heard, spread };
  }

  /** Forgets the voice: after silence, or while the app isn't listening. */
  reset(): void {
    this.recent = [];
    this.run = [];
    this.smooth.reset();
    this.heard = null;
    this.spread = 0;
  }
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length / 2;
  return Number.isInteger(mid) ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2 : (sorted[Math.floor(mid)] ?? 0);
}

/**
 * The Hann-weighted mean of evenly spaced values, and how far they swing either side
 * of it: √2 × their weighted RMS distance, which for a vibrato is its extent.
 */
export function hannAverage(values: readonly number[]): { mean: number; spread: number } {
  const n = values.length;
  const weights = values.map((_, k) => Math.sin((Math.PI * (k + 1)) / (n + 1)) ** 2);
  const total = weights.reduce((a, b) => a + b, 0);
  const mean = values.reduce((sum, v, k) => sum + (weights[k] ?? 0) * v, 0) / total;
  const variance = values.reduce((sum, v, k) => sum + (weights[k] ?? 0) * (v - mean) ** 2, 0) / total;
  return { mean, spread: Math.SQRT2 * Math.sqrt(variance) };
}
