import { describe, expect, it } from 'vitest';
import { freqToMidi, midiToFreq } from '../../src/music';
import { Windows, detectPitch, loudness } from '../../src/pitch';

const RATE = 48_000;
const SIZE = 2048; // what the app reads the pitch from each time

/** A voice-like tone: a fundamental with weaker overtones, plus a little noise. */
function tone(hz: number, { rate = RATE, overtones = [1, 0.6, 0.3], noise = 0.02, seed = 1 } = {}): Float32Array {
  let s = seed;
  const random = () => ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const buf = new Float32Array(SIZE);
  for (let i = 0; i < SIZE; i++) {
    let x = 0;
    overtones.forEach((amp, k) => (x += amp * Math.sin((2 * Math.PI * hz * (k + 1) * i) / rate)));
    buf[i] = 0.3 * x + noise * random();
  }
  return buf;
}

const cents = (found: number, wanted: number) => 1200 * Math.log2(found / wanted);

describe('detectPitch', () => {
  it.each([
    ['E2, a bass’s low E', 82.41],
    ['A2', 110],
    ['G3', 196],
    ['middle C', 261.63],
    ['A4', 440],
    ['E5', 659.26],
    ['C6, a soprano’s high C', 1046.5],
  ])('finds %s within a cent', (_, hz) => {
    const found = detectPitch(tone(hz), RATE);
    expect(found).not.toBeNull();
    expect(Math.abs(cents(found ?? 0, hz))).toBeLessThan(1);
  });

  it('works at the other common sample rate, 44.1 kHz', () => {
    const found = detectPitch(tone(220, { rate: 44_100 }), 44_100);
    expect(Math.abs(cents(found ?? 0, 220))).toBeLessThan(1);
  });

  it('reads a note a quarter tone sharp as a quarter tone sharp', () => {
    const hz = midiToFreq(57.5);
    expect(freqToMidi(detectPitch(tone(hz), RATE) ?? 0)).toBeCloseTo(57.5, 2);
  });

  it('finds the fundamental, not an octave up, when an overtone is louder', () => {
    const found = detectPitch(tone(150, { overtones: [0.5, 1, 0.4] }), RATE);
    expect(Math.abs(cents(found ?? 0, 150))).toBeLessThan(5);
  });

  it('finds nothing in noise or silence', () => {
    expect(detectPitch(tone(220, { overtones: [], noise: 0.5 }), RATE)).toBeNull();
    expect(detectPitch(new Float32Array(SIZE), RATE)).toBeNull();
  });
});

describe('loudness', () => {
  it('is 0 for silence and the RMS otherwise', () => {
    expect(loudness(new Float32Array(SIZE))).toBe(0);
    expect(loudness(new Float32Array(SIZE).fill(0.5))).toBeCloseTo(0.5);
    expect(loudness(new Float32Array(0))).toBe(0);
  });
});

describe('detectPitch, continuing a note', () => {
  // A very strict threshold stands in for a breathy moment: no period is clear enough.
  const unclear = tone(220, { noise: 0.1 });

  it('takes the best period when it is close to where the voice just was', () => {
    expect(detectPitch(unclear, RATE, { threshold: 0.01 })).toBeNull();
    const hz = detectPitch(unclear, RATE, { threshold: 0.01, near: 225 });
    expect(Math.abs(cents(hz ?? 0, 220))).toBeLessThan(15);
  });

  it('still says nothing when that is far from where the voice was', () => {
    expect(detectPitch(unclear, RATE, { threshold: 0.01, near: 330 })).toBeNull();
  });

  it('never makes a pitch out of noise', () => {
    let s = 3;
    const noise = new Float32Array(SIZE).map(() => ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1);
    expect(detectPitch(noise, RATE, { near: 220 })).toBeNull();
  });
});

describe('Windows', () => {
  it('hands over the last `size` samples every `hop`, however the chunks arrive', () => {
    const w = new Windows(4, 3);
    const seen: [number[], number][] = [];
    const ramp = Array.from({ length: 12 }, (_, i) => i);
    for (const chunk of [ramp.slice(0, 1), ramp.slice(1, 6), ramp.slice(6, 7), ramp.slice(7)]) {
      w.push(new Float32Array(chunk), (window, end) => seen.push([[...window], end]));
    }
    expect(seen).toEqual([
      [[0, 1, 2, 3], 4], // as soon as it's full
      [[3, 4, 5, 6], 7],
      [[6, 7, 8, 9], 10],
    ]);
    expect(w.count).toBe(12);
  });
});
