import { describe, expect, it } from 'vitest';
import {
  Attempt,
  HOLD_MS,
  TOLERANCE,
  VOICE_RANGES,
  advice,
  centsOff,
  hueFor,
  isOnNote,
  isVoice,
  offsetFor,
  randomNote,
} from '../../src/tuning';

describe('distance', () => {
  it('is in cents from the target, negative when low', () => {
    expect(centsOff(54, 57)).toBeCloseTo(-300);
    expect(centsOff(57.1, 57)).toBeCloseTo(10);
  });

  it('counts as on the note within the tolerance either way', () => {
    expect([isOnNote(0), isOnNote(TOLERANCE), isOnNote(-TOLERANCE)]).toEqual([true, true, true]);
    expect([isOnNote(TOLERANCE + 1), isOnNote(-TOLERANCE - 1)]).toEqual([false, false]);
  });
});

describe('advice', () => {
  it('says which way to go, and whether it is far, in words only', () => {
    expect(advice(-300)).toBe('Go up ↑');
    expect(advice(-40)).toBe('Up a little ↑');
    expect(advice(40)).toBe('Down a little ↓');
    expect(advice(250)).toBe('Go down ↓');
    expect(advice(10)).toBe('Hold it…');
  });

  it('calls a full semitone far', () => {
    expect(advice(-99)).toBe('Up a little ↑');
    expect(advice(-100)).toBe('Go up ↑');
  });
});

describe('colour', () => {
  it('is green on the note, then goes from yellow to red as you get further off', () => {
    expect(hueFor(0)).toBe(145);
    expect(hueFor(-TOLERANCE)).toBe(145);
    const hues = [16, 30, 60, 120, 200, 300].map(hueFor);
    expect(hues[0]).toBeGreaterThan(60);
    for (let i = 1; i < hues.length; i++) expect(hues[i]).toBeLessThan(hues[i - 1] ?? 0);
    expect(hueFor(300)).toBe(0);
    expect(hueFor(-900)).toBe(0);
  });
});

describe('offsetFor', () => {
  it('runs from -1 at the bottom to 1 at the top, the same each side', () => {
    expect(offsetFor(0)).toBe(0);
    expect(offsetFor(1200)).toBeCloseTo(1);
    expect(offsetFor(-5000)).toBeCloseTo(-1);
    expect(offsetFor(-250)).toBeCloseTo(-offsetFor(250));
  });

  it('gives a semitone about 40% of each half, so near and far both show', () => {
    expect(offsetFor(100)).toBeGreaterThan(0.35);
    expect(offsetFor(100)).toBeLessThan(0.45);
    expect(offsetFor(TOLERANCE)).toBeGreaterThan(0.08); // the band is easy to see
    const steps = [10, 50, 100, 300, 700, 1200].map(offsetFor);
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1] ?? 0);
  });
});

describe('Attempt', () => {
  /** Feeds `ms` of 16 ms frames; true if any of them locked. */
  const sing = (a: Attempt, cents: number | null, ms: number) => {
    let locked = false;
    for (let t = 0; t < ms; t += 16) locked = a.update(16, cents) || locked;
    return locked;
  };

  it('locks after a second on the note, and says so once', () => {
    const a = new Attempt();
    expect(sing(a, -300, 2000)).toBe(false);
    expect(a.progress).toBe(0);
    expect(sing(a, 5, HOLD_MS - 32)).toBe(false);
    expect(sing(a, 5, 64)).toBe(true);
    expect(a.locked).toBe(true);
    expect(a.progress).toBe(1);
    expect(sing(a, 5, 1000)).toBe(false);
  });

  it('drains twice as fast off the note, so sliding through it doesn’t count', () => {
    const a = new Attempt();
    sing(a, 0, 600);
    expect(a.progress).toBeCloseTo(0.6, 1);
    sing(a, 40, 160);
    expect(a.progress).toBeCloseTo(0.28, 1);
    sing(a, 40, 1000);
    expect(a.progress).toBe(0);
  });

  it('drains at the same rate in silence', () => {
    const a = new Attempt();
    sing(a, 0, 800);
    sing(a, null, 400);
    expect(a.progress).toBeCloseTo(0.4, 1);
  });

  it('stays locked once locked, whatever comes after', () => {
    const a = new Attempt();
    sing(a, 0, 1100);
    sing(a, 400, 1000);
    expect(a.locked).toBe(true);
  });
});

describe('voices', () => {
  it('knows its voices', () => {
    expect([isVoice('low'), isVoice('mid'), isVoice('high')]).toEqual([true, true, true]);
    expect([isVoice('tenor'), isVoice('toString'), isVoice('')]).toEqual([false, false, false]);
  });

  it('picks notes in the voice’s range, never the current one', () => {
    for (const voice of ['low', 'mid', 'high'] as const) {
      const [lo, hi] = VOICE_RANGES[voice];
      const seen = new Set<number>();
      for (let i = 0; i < 400; i++) {
        const n = randomNote(voice, 57);
        expect(n).toBeGreaterThanOrEqual(lo);
        expect(n).toBeLessThanOrEqual(hi);
        expect(n).not.toBe(57);
        seen.add(n);
      }
      // every note but the current one turns up
      expect(seen.size).toBe(hi - lo + (57 >= lo && 57 <= hi ? 0 : 1));
    }
  });

  it('can pick either end of the range', () => {
    expect(randomNote('mid', 57, () => 0)).toBe(48);
    expect(randomNote('mid', 57, () => 0.9999)).toBe(67);
    expect(randomNote('mid', 67, () => 0.9999)).toBe(66);
    expect(randomNote('mid', null, () => 0.9999)).toBe(67);
  });
});
