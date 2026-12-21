// Notes as MIDI numbers: 60 is middle C (C4), 69 is A4 at 440 Hz.
// Fractional numbers are between notes: 60.5 is a quarter tone above C4.

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'] as const;
const BLACK_KEYS = new Set([1, 3, 6, 8, 10]);

/** Lowest and highest notes the app offers as targets (C2 to C6). */
export const LOWEST_NOTE = 36;
export const HIGHEST_NOTE = 84;

export const freqToMidi = (hz: number): number => 69 + 12 * Math.log2(hz / 440);
export const midiToFreq = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

/** 0 for C up to 11 for B, for any whole note number. */
export const pitchClass = (note: number): number => ((note % 12) + 12) % 12;

export const isBlackKey = (note: number): boolean => BLACK_KEYS.has(pitchClass(note));

/** "C4", "F♯3": scientific pitch notation for a whole note number. */
export function noteName(note: number): string {
  return `${NOTE_NAMES[pitchClass(note)] ?? '?'}${String(Math.floor(note / 12) - 1)}`;
}

export const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
