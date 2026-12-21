// Notes as MIDI numbers: 60 is middle C (C4), 69 is A4 at 440 Hz.
// Fractional numbers are between notes: 60.5 is a quarter tone above C4.

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'] as const;

export const freqToMidi = (hz: number): number => 69 + 12 * Math.log2(hz / 440);
export const midiToFreq = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

/** "C4", "F♯3": scientific pitch notation for a whole note number. */
export function noteName(note: number): string {
  return `${NOTE_NAMES[((note % 12) + 12) % 12] ?? '?'}${String(Math.floor(note / 12) - 1)}`;
}

export const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
