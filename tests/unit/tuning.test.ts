import { describe, expect, it } from 'vitest';
import {
  Attempt,
  HOLD_MS,
  VOICE_RANGES,
  advice,
  centsOff,
  describeDistance,
  gaugeOffset,
  hueFor,
  inTuneShare,
  LEVELS,
  isLevel,
  isVoice,
  randomNote,
  trend,
  listening,
  waiting,
} from '../../src/tuning';

describe('distance', () => {
  it('is measured from the target, or the nearest note without one', () => {
    expect(centsOff(54, 57)).toBeCloseTo(-300);
    expect(centsOff(57.1, 57)).toBeCloseTo(10);
    expect(centsOff(60.4, null)).toBeCloseTo(40);
    expect(centsOff(60.6, null)).toBeCloseTo(-40);
  });

  it('is described in cents under a semitone and semitones above', () => {
    expect(describeDistance(-45)).toBe('45¢');
    expect(describeDistance(230)).toBe('2.3 semitones');
    expect(describeDistance(-100)).toBe('1.0 semitones');
  });

  it('says which way to go', () => {
    expect(advice(-300, 15, 57)).toBe('3.0 semitones low — go up ↑');
    expect(advice(40, 15, 57)).toBe('40¢ high — go down ↓');
    expect(advice(10, 15, 57)).toBe('That’s it — hold it…');
    expect(advice(-15, 15, null)).toBe('In tune ✓');
    expect(waiting(57)).toBe('Sing toward A3');
    expect(waiting(null)).toBe('Sing a note…');
    expect(listening(57)).toBe('Listen to A3, then sing it');
  });

  it('tells closer from further, ignoring wobble', () => {
    expect(trend(-300, -200)).toBe('closer');
    expect(trend(-50, 60)).toBe('away');
    expect(trend(-40, 35)).toBe('steady');
    expect(trend(100, 105)).toBe('steady');
  });
});

describe('colour', () => {
  it('is green in tune, then goes from yellow to red as you get further off', () => {
    expect(hueFor(0, 15)).toBe(145);
    expect(hueFor(-15, 15)).toBe(145);
    const hues = [16, 30, 60, 120, 200, 300].map((c) => hueFor(c, 15));
    expect(hues[0]).toBeGreaterThan(60);
    for (let i = 1; i < hues.length; i++) expect(hues[i]).toBeLessThan(hues[i - 1] ?? 0);
    expect(hueFor(300, 15)).toBe(0);
    expect(hueFor(-900, 15)).toBe(0);
  });
});

describe('gauge', () => {
  it('runs from -1 at the bottom to 1 at the top, the same each side', () => {
    expect(gaugeOffset(0, true)).toBe(0);
    expect(gaugeOffset(1200, true)).toBeCloseTo(1);
    expect(gaugeOffset(-5000, true)).toBeCloseTo(-1);
    expect(gaugeOffset(-250, true)).toBeCloseTo(-gaugeOffset(250, true));
    expect(gaugeOffset(-50, false)).toBe(-1);
    expect(gaugeOffset(25, false)).toBe(0.5);
  });

  it('gives a semitone about 40% of each half, so small and large distances both show', () => {
    expect(gaugeOffset(100, true)).toBeGreaterThan(0.35);
    expect(gaugeOffset(100, true)).toBeLessThan(0.45);
    expect(gaugeOffset(15, true)).toBeGreaterThan(0.08);
    const steps = [10, 50, 100, 300, 700, 1200].map((c) => gaugeOffset(c, true));
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1] ?? 0);
  });
});

describe('Attempt', () => {
  const run = (a: Attempt, cents: number | null, ms: number, from: number) => {
    let locked = false;
    for (let t = from; t < from + ms; t += 16) locked = a.update(t, 16, cents, 15) || locked;
    return locked;
  };

  it('locks after a second in tune, timed from the first sound', () => {
    const a = new Attempt();
    expect(run(a, null, 500, 0)).toBe(false); // silence before singing doesn't count
    expect(run(a, -300, 1500, 500)).toBe(false);
    expect(a.progress).toBe(0);
    expect(run(a, 5, HOLD_MS + 32, 2000)).toBe(true);
    expect(a.locked).toBe(true);
    expect(a.progress).toBe(1);
    expect(a.took).toBeGreaterThan(2450); // from 500 ms, when singing began
    expect(a.took).toBeLessThan(2550);
    expect(a.lockedAt).toBe(500 + a.took);
  });

  it('has no lock time until it locks', () => {
    const a = new Attempt();
    run(a, 0, 500, 0);
    expect(a.lockedAt).toBeNull();
    expect(a.took).toBe(0);
  });

  it('drains twice as fast out of tune, so drifting through the note doesn’t count', () => {
    const a = new Attempt();
    run(a, 0, 600, 0);
    expect(a.progress).toBeCloseTo(0.6, 1);
    run(a, 40, 160, 600);
    expect(a.progress).toBeCloseTo(0.28, 1);
    run(a, 40, 1000, 800);
    expect(a.progress).toBe(0);
  });

  it('stays locked and reports the lock only once', () => {
    const a = new Attempt();
    expect(run(a, 0, 1100, 0)).toBe(true);
    expect(run(a, 400, 1000, 1100)).toBe(false);
    expect(a.locked).toBe(true);
  });
});

describe('levels', () => {
  it('run from loose to strict, and Easy still leaves something to miss with no target', () => {
    expect(LEVELS.easy).toBeGreaterThan(LEVELS.normal);
    expect(LEVELS.normal).toBeGreaterThan(LEVELS.strict);
    expect(LEVELS.easy).toBeLessThan(50); // the nearest note is never more than 50¢ away
  });

  it('knows its levels, and nothing else', () => {
    expect([isLevel('easy'), isLevel('normal'), isLevel('strict')]).toEqual([true, true, true]);
    expect([isLevel('hard'), isLevel('constructor'), isLevel('')]).toEqual([false, false, false]);
  });
});

describe('isVoice', () => {
  it('knows its voices, and nothing else', () => {
    expect([isVoice('low'), isVoice('mid'), isVoice('high')]).toEqual([true, true, true]);
    expect([isVoice('tenor'), isVoice('toString'), isVoice('')]).toEqual([false, false, false]);
  });
});

describe('randomNote', () => {
  it('stays in the voice’s range and never repeats the current note', () => {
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
      expect(seen.size).toBe(hi - lo + 1 - (57 >= lo && 57 <= hi ? 1 : 0));
    }
  });

  it('can pick either end of the range', () => {
    expect(randomNote('mid', 57, () => 0)).toBe(48);
    expect(randomNote('mid', 57, () => 0.9999)).toBe(67);
    expect(randomNote('mid', 67, () => 0.9999)).toBe(66);
    expect(randomNote('mid', null, () => 0.9999)).toBe(67);
  });
});

describe('inTuneShare', () => {
  it('counts only sung readings, and waits for enough of them', () => {
    expect(inTuneShare([0, 0, null], 15)).toBeNull();
    expect(inTuneShare([...Array<number>(6).fill(5), ...Array<number>(4).fill(40), null, null], 15)).toBe(0.6);
  });
});
