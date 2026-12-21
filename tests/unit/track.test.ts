import { describe, expect, it } from 'vitest';
import { GAP_MS, MAX_JUMP, OneEuroFilter, PitchTrack, hannAverage } from '../../src/track';

const HOP = 16; // ms between readings, as in the app

/** Feeds a track a reading every HOP ms from `from` until before `to`, returning what it gave back. */
function sing(track: PitchTrack, from: number, to: number, note: (t: number) => number | null) {
  const out = [];
  for (let t = from; t < to; t += HOP) out.push({ t, ...track.push(t, note(t)) });
  return out;
}

const vibrato = (centre: number, cents: number) => (t: number) =>
  centre + (cents / 100) * Math.sin((2 * Math.PI * 5.6 * t) / 1000);

describe('PitchTrack', () => {
  it('hears the centre of a vibrato, and how wide it swings', () => {
    const out = sing(new PitchTrack(HOP), 0, 3000, vibrato(57, 50));
    for (const { t, heard, spread } of out.filter((o) => o.t > 1000)) {
      expect(Math.abs((heard ?? 0) - 57) * 100, `at ${String(t)} ms`).toBeLessThan(6);
      expect(spread).toBeGreaterThan(0.4);
      expect(spread).toBeLessThan(0.6);
    }
  });

  it('moves smoothly under a vibrato, never in steps', () => {
    const out = sing(new PitchTrack(HOP), 0, 3000, vibrato(57, 50)).filter((o) => o.t > 1000);
    const steps = out.slice(1).map((o, i) => Math.abs((o.heard ?? 0) - (out[i]?.heard ?? 0)) * 100);
    expect(Math.max(...steps)).toBeLessThan(0.5); // cents
  });

  it('ignores a one-off misreading, such as an octave', () => {
    const out = sing(new PitchTrack(HOP), 0, 1000, (t) => (t === 480 ? 69 : 57));
    expect(out.every((o) => o.note === 57 && Math.abs((o.heard ?? 0) - 57) < 0.001)).toBe(true);
  });

  it('keeps the note through a moment unheard, without a jump', () => {
    const track = new PitchTrack(HOP);
    const before = sing(track, 0, 1000, vibrato(57, 40)).at(-1)?.heard ?? 0;
    const gap = sing(track, 1000, 1000 + GAP_MS - HOP, () => null);
    expect(gap.every((o) => o.note === null && o.heard === before)).toBe(true);
    // When the voice is back, it carries on from there, rather than restarting from
    // a single reading somewhere in the vibrato (up to 40¢ off).
    const back = sing(track, 1000 + GAP_MS - HOP, 1100 + GAP_MS, vibrato(57, 40));
    expect(Math.abs((back[0]?.heard ?? 0) - before) * 100).toBeLessThan(1);
    const steps = back.slice(1).map((o, i) => Math.abs((o.heard ?? 0) - (back[i]?.heard ?? 0)) * 100);
    expect(Math.max(...steps)).toBeLessThan(1); // cents
  });

  it('lets go after a longer silence, and starts afresh', () => {
    const track = new PitchTrack(HOP);
    sing(track, 0, 1000, () => 57);
    const silence = sing(track, 1000, 1000 + GAP_MS + 2 * HOP, () => null);
    expect(silence.at(-1)?.heard).toBeNull();
    expect(track.push(1400, 50).heard).toBe(50); // not mixed with the old note
  });

  it('follows a jump to another note at once', () => {
    const track = new PitchTrack(HOP);
    sing(track, 0, 1000, () => 57);
    const out = sing(track, 1000, 1200, () => 57 + MAX_JUMP + 3.5);
    // The median takes three readings to agree; then it's there, not gliding.
    expect(out[2]?.heard).toBeCloseTo(62, 6);
  });

  it('shows a deliberate correction within about half a second', () => {
    const track = new PitchTrack(HOP);
    sing(track, 0, 1500, () => 57.5);
    const out = sing(track, 1500, 2500, () => 57);
    const there = out.find((o) => Math.abs((o.heard ?? 0) - 57) < 0.1);
    expect((there?.t ?? Infinity) - 1500).toBeLessThan(500);
  });

  it('forgets on reset', () => {
    const track = new PitchTrack(HOP);
    sing(track, 0, 500, () => 57);
    track.reset();
    expect(track.push(600, null).heard).toBeNull();
  });
});

describe('OneEuroFilter', () => {
  it('passes the first value, holds a still one, and reaches a new one', () => {
    const f = new OneEuroFilter(1, 0.3);
    expect(f.filter(60, 0)).toBe(60);
    expect(f.filter(60, 16)).toBe(60);
    let v = 60;
    for (let t = 32; t < 3000; t += 16) v = f.filter(61, t);
    expect(v).toBeCloseTo(61, 3);
  });

  it('smooths a small wobble more than a big move', () => {
    const lag = (size: number) => {
      const f = new OneEuroFilter(1, 0.3);
      f.filter(0, 0);
      return 1 - f.filter(size, 16) / size; // the share of the step held back
    };
    expect(lag(0.05)).toBeGreaterThan(lag(2));
  });
});

describe('hannAverage', () => {
  it('weighs the middle most, and measures the swing', () => {
    expect(hannAverage([0, 10, 0]).mean).toBeCloseTo(5, 6); // the middle weighs as much as both ends
    expect(hannAverage([5, 5, 5, 5]).spread).toBe(0);
  });
});
