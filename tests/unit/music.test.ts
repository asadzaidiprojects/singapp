import { describe, expect, it } from 'vitest';
import { clamp, freqToMidi, isBlackKey, midiToFreq, noteName } from '../../src/music';

describe('music', () => {
  it('names notes in scientific pitch notation', () => {
    expect(noteName(60)).toBe('C4');
    expect(noteName(57)).toBe('A3');
    expect(noteName(66)).toBe('F♯4');
    expect(noteName(36)).toBe('C2');
    expect(noteName(59)).toBe('B3');
  });

  it('converts between Hz and note numbers', () => {
    expect(midiToFreq(69)).toBe(440);
    expect(midiToFreq(57)).toBeCloseTo(220);
    expect(freqToMidi(261.6256)).toBeCloseTo(60, 4);
    expect(freqToMidi(midiToFreq(52.3))).toBeCloseTo(52.3);
  });

  it('knows the black keys', () => {
    expect([60, 61, 62, 63, 64, 65, 66].map(isBlackKey)).toEqual([false, true, false, true, false, false, true]);
  });

  it('clamps', () => {
    expect([clamp(-1, 0, 1), clamp(0.5, 0, 1), clamp(2, 0, 1)]).toEqual([0, 0.5, 1]);
  });
});
