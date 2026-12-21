// How close a sung pitch is to its target, and what to tell the singer.
// Distances are in cents: 100 cents is one semitone. Negative is flat (too low).

import { clamp } from './music';

/** How close counts as on the note: about a sixth of a semitone either way. */
export const TOLERANCE = 15;

/** How long to stay on the note to lock it in. */
export const HOLD_MS = 1000;

/** Notes a target is picked from, for each kind of voice. */
export const VOICE_RANGES = {
  low: [40, 60], // E2 to C4
  mid: [48, 67], // C3 to G4
  high: [55, 74], // G3 to D5
} as const satisfies Record<string, readonly [number, number]>;
export type Voice = keyof typeof VOICE_RANGES;
export const isVoice = (value: string): value is Voice => Object.hasOwn(VOICE_RANGES, value);

export const centsOff = (note: number, target: number): number => (note - target) * 100;

export const isOnNote = (cents: number): boolean => Math.abs(cents) <= TOLERANCE;

/**
 * Hue for a distance: green on the note, then from yellow just off it to red at
 * three semitones, evenly on a log scale so each halving of the distance moves the
 * colour the same amount.
 */
export function hueFor(cents: number): number {
  const a = Math.abs(cents);
  if (a <= TOLERANCE) return 145;
  return Math.round(70 * (1 - clamp(Math.log(a / TOLERANCE) / Math.log(300 / TOLERANCE), 0, 1)));
}

export function colorFor(cents: number, alpha = 1): string {
  const hue = hueFor(cents);
  return hue === 145 ? `hsla(145, 68%, 55%, ${String(alpha)})` : `hsla(${String(hue)}, 90%, 60%, ${String(alpha)})`;
}

/** What to do now, in a couple of words: no numbers to read while singing. */
export function advice(cents: number): string {
  if (isOnNote(cents)) return 'Hold it…';
  const near = Math.abs(cents) < 100;
  if (cents < 0) return near ? 'Up a little ↑' : 'Go up ↑';
  return near ? 'Down a little ↓' : 'Go down ↓';
}

/**
 * Where a distance sits in the view, from -1 (bottom, too low) to 1 (top, too high).
 * The scale is compressed so it reads 7 semitones off and 10 cents off alike: a
 * semitone takes up about 40% of each half, and 12 semitones reach the edge.
 */
export function offsetFor(cents: number): number {
  const K = 3;
  const MAX = 12;
  return (Math.sign(cents) * Math.log1p(K * Math.min(Math.abs(cents) / 100, MAX))) / Math.log1p(K * MAX);
}

/**
 * One go at finding the target. Time on the note fills it up; time off it drains
 * it twice as fast, and silence drains it at the same rate. When it has been on
 * the note for HOLD_MS in all, it locks.
 */
export class Attempt {
  private held = 0;
  locked = false;

  /** Advances by `dt` ms of singing `cents` off (null for silence). True on the frame it locks. */
  update(dt: number, cents: number | null): boolean {
    if (this.locked) return false;
    if (cents === null || !isOnNote(cents)) {
      this.held = Math.max(0, this.held - (cents === null ? dt : 2 * dt));
      return false;
    }
    this.held += dt;
    this.locked = this.held >= HOLD_MS;
    return this.locked;
  }

  /** From 0 to 1, how far toward locking. */
  get progress(): number {
    return this.locked ? 1 : Math.min(1, this.held / HOLD_MS);
  }
}

/** A random note for this voice, never the current one. */
export function randomNote(voice: Voice, current: number | null, random: () => number = Math.random): number {
  const [lo, hi] = VOICE_RANGES[voice];
  const skip = current !== null && current >= lo && current <= hi ? current : null;
  // Pick from the range with the current note taken out, then step over its gap.
  const note = lo + Math.floor(random() * (hi - lo + (skip === null ? 1 : 0)));
  return skip !== null && note >= skip ? note + 1 : note;
}
