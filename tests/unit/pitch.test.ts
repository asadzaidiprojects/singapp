import { describe, expect, it } from 'vitest';
import { freqToMidi, midiToFreq } from '../../src/music';
import { LISTEN_MS, PitchSmoother, detectPitch, heardPitch, loudness } from '../../src/pitch';

const RATE = 48_000;
const SIZE = 2048; // what the app's analyser hands over each frame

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

describe('PitchSmoother', () => {
  it('takes the median, so a one-off jump never shows', () => {
    const s = new PitchSmoother();
    const out = [57, 57.1, 69, 57, 57.2].map((n) => s.push(n));
    expect(out).toEqual([null, 57.1, 57.1, 57.1, 57.1]);
  });

  it('bridges a short gap, then lets go', () => {
    const s = new PitchSmoother(5, 3);
    s.push(60);
    s.push(60);
    expect([s.push(null), s.push(null), s.push(null)]).toEqual([60, 60, 60]);
    expect(s.push(null)).toBeNull();
    // and starts afresh, not mixing in the old note
    expect(s.push(50)).toBeNull();
    expect(s.push(50)).toBe(50);
  });
});

describe('heardPitch', () => {
  /** Readings every 16 ms (a frame) up to `now`, from a function of time. */
  const readings = (ms: number, note: (t: number) => number | null) =>
    Array.from({ length: Math.floor(ms / 16) + 1 }, (_, i) => ({ t: i * 16, note: note(i * 16) }));

  it('hears the centre of a vibrato, not its swings', () => {
    // ±60¢ at 5.5 Hz around A3
    const r = readings(2000, (t) => 57 + 0.6 * Math.sin((2 * Math.PI * 5.5 * t) / 1000));
    for (const now of [1200, 1500, 1840, 2000]) {
      const heard = heardPitch(
        r.filter((x) => x.t <= now),
        now,
      );
      expect(Math.abs((heard ?? 0) - 57) * 100).toBeLessThan(10);
    }
  });

  it('averages only the last stretch', () => {
    const r = readings(2000, (t) => (t < 1000 ? 50 : 51));
    expect(heardPitch(r, 2000)).toBeCloseTo(51, 9);
    expect(LISTEN_MS).toBeLessThan(1000);
  });

  it('starts again after silence or a jump to another note', () => {
    expect(
      heardPitch(
        readings(1000, (t) => (t < 900 ? 60 : null)),
        1000,
      ),
    ).toBeNull();
    const afterGap = readings(1000, (t) => (t < 700 ? 40 : t < 760 ? null : 62));
    expect(heardPitch(afterGap, 1000)).toBeCloseTo(62, 9);
    const afterJump = readings(1000, (t) => (t < 800 ? 50 : 55));
    expect(heardPitch(afterJump, 1000)).toBeCloseTo(55, 9);
  });

  it('moves smoothly under a vibrato, not in steps from frame to frame', () => {
    const r = readings(3000, (t) => 57 + 0.5 * Math.sin((2 * Math.PI * 5.6 * t) / 1000)); // ±50¢
    let biggest = 0;
    let last: number | null = null;
    for (const x of r.filter((x) => x.t >= 1000)) {
      const heard =
        heardPitch(
          r.filter((y) => y.t <= x.t),
          x.t,
        ) ?? 0;
      if (last !== null) biggest = Math.max(biggest, Math.abs(heard - last) * 100);
      last = heard;
    }
    expect(biggest).toBeLessThan(0.5); // cents; a plain average steps about 2–4¢
  });

  it('follows a slide, half the window behind it', () => {
    const r = readings(1000, (t) => 50 + t / 1000); // up a semitone a second
    expect(heardPitch(r, 1000)).toBeCloseTo(50 + (1000 - LISTEN_MS / 2) / 1000, 2);
  });

  it('fades a new note in, rather than starting on its first reading', () => {
    const r = [
      { t: 0, note: 60 },
      { t: 16, note: 60.3 },
    ];
    expect(heardPitch(r, 16)).toBeCloseTo(60.15, 5);
    expect(heardPitch([{ t: 0, note: 60 }], 0)).toBe(60);
  });

  it('is null with nothing heard', () => {
    expect(heardPitch([], 0)).toBeNull();
  });
});
