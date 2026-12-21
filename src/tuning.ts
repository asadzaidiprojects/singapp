// How close a sung pitch is to its target, and what to tell the singer.
// Distances are in cents: 100 cents is one semitone. Negative is flat (too low).

import { clamp, noteName } from './music';

/**
 * How close counts as in tune, in cents either way. Listeners don't notice a voice is
 * off until about 50¢; experts hear 10–20¢. Easy stops short of 50¢, since with no
 * target (measured against the nearest note) 50¢ would make everything in tune.
 */
export const LEVELS = { easy: 40, normal: 25, strict: 10 } as const;
export type Level = keyof typeof LEVELS;
export const isLevel = (value: string): value is Level => Object.hasOwn(LEVELS, value);

/** How long to stay in tune to lock a note in. */
export const HOLD_MS = 1000;

/** How long a found note is celebrated before moving on to the next. */
export const ADVANCE_MS = 1500;

/** Notes a random target is picked from, for each kind of voice. */
export const VOICE_RANGES = {
  low: [40, 60], // E2 to C4
  mid: [48, 67], // C3 to G4
  high: [55, 74], // G3 to D5
} as const satisfies Record<string, readonly [number, number]>;
export type Voice = keyof typeof VOICE_RANGES;
export const isVoice = (value: string): value is Voice => Object.hasOwn(VOICE_RANGES, value);

/** Distance from the target, or from the nearest note when there is no target. */
export function centsOff(note: number, target: number | null): number {
  return (note - (target ?? Math.round(note))) * 100;
}

export const isInTune = (cents: number, tolerance: number): boolean => Math.abs(cents) <= tolerance;

/**
 * Hue for a distance: green inside the tolerance, then from yellow just outside it
 * to red at three semitones, evenly on a log scale so each halving of the distance
 * moves the colour the same amount.
 */
export function hueFor(cents: number, tolerance: number): number {
  const a = Math.abs(cents);
  if (a <= tolerance) return 145;
  const far = Math.max(300, tolerance * 2);
  return Math.round(70 * (1 - clamp(Math.log(a / tolerance) / Math.log(far / tolerance), 0, 1)));
}

export function colorFor(cents: number, tolerance: number, alpha = 1): string {
  const hue = hueFor(cents, tolerance);
  return hue === 145 ? `hsla(145, 68%, 55%, ${String(alpha)})` : `hsla(${String(hue)}, 90%, 60%, ${String(alpha)})`;
}

/** "45¢" under a semitone, "2.3 semitones" from there on. */
export function describeDistance(cents: number): string {
  const a = Math.abs(cents);
  return a >= 99.5 ? `${(a / 100).toFixed(1)} semitones` : `${String(Math.round(a))}¢`;
}

/** The main line of advice for where the voice is now. */
export function advice(cents: number, tolerance: number, target: number | null): string {
  if (isInTune(cents, tolerance)) return target === null ? 'In tune ✓' : 'That’s it — hold it…';
  return `${describeDistance(cents)} ${cents < 0 ? 'low — go up ↑' : 'high — go down ↓'}`;
}

export const waiting = (target: number | null): string =>
  target === null ? 'Sing a note…' : `Sing toward ${noteName(target)}`;

/** What to do while the target plays: listen, not sing yet. */
export const listening = (target: number): string => `Listen to ${noteName(target)}, then sing it`;

/**
 * Whether the voice moved toward the target over a short stretch.
 * A change under `deadband` cents is ordinary wobble and counts as steady.
 */
export function trend(before: number, now: number, deadband = 8): 'closer' | 'away' | 'steady' {
  const change = Math.abs(now) - Math.abs(before);
  return change < -deadband ? 'closer' : change > deadband ? 'away' : 'steady';
}

/**
 * Where a distance sits on the gauge, from -1 (bottom, flat) to 1 (top, sharp).
 * With a target the scale is compressed, so it reads 7 semitones off and 10 cents
 * off alike: a semitone takes up about 40% of each half. With no target it is ±50¢.
 */
export function gaugeOffset(cents: number, hasTarget: boolean): number {
  const s = Math.sign(cents);
  const a = Math.abs(cents);
  if (!hasTarget) return s * Math.min(a / 50, 1);
  const K = 3;
  const MAX = 12;
  return (s * Math.log1p(K * Math.min(a / 100, MAX))) / Math.log1p(K * MAX);
}

/**
 * One go at finding the target. Time in tune fills it up; time out of tune
 * drains it twice as fast, and silence drains it at the same rate. When it has
 * been in tune for HOLD_MS in all, it locks.
 */
export class Attempt {
  private held = 0;
  private started: number | null = null;
  /** When it locked, on the clock `update` is given; null until then. */
  lockedAt: number | null = null;

  get locked(): boolean {
    return this.lockedAt !== null;
  }

  /** How long it took from the first sound to locking, in ms. */
  get took(): number {
    return this.lockedAt === null ? 0 : this.lockedAt - (this.started ?? this.lockedAt);
  }

  /** Advances to `now`, by `dt` ms of singing `cents` off (null for silence). True on the frame it locks. */
  update(now: number, dt: number, cents: number | null, tolerance: number): boolean {
    if (this.locked) return false;
    if (cents !== null) this.started ??= now;
    if (cents === null || !isInTune(cents, tolerance)) {
      this.held = Math.max(0, this.held - (cents === null ? dt : 2 * dt));
      return false;
    }
    this.held += dt;
    if (this.held < HOLD_MS) return false;
    this.lockedAt = now;
    return true;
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

/** Share of the sung readings that were in tune, or null if too few to say. */
export function inTuneShare(cents: readonly (number | null)[], tolerance: number, minimum = 10): number | null {
  const sung = cents.filter((c) => c !== null);
  if (sung.length < minimum) return null;
  return sung.filter((c) => isInTune(c, tolerance)).length / sung.length;
}
