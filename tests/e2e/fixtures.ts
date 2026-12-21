import { test as base, expect, type Page } from '@playwright/test';
import { midiToFreq, noteName } from '../../src/music';

export { expect };

declare global {
  interface Window {
    /** Set by the fake microphone: sing at `hz` (gliding over `seconds`), or stop with null. */
    sing: (hz: number | null, seconds?: number) => void;
  }
}

/**
 * Stands in for the microphone: a triangle wave (voice-like, with overtones) whose
 * pitch the test sets. Runs in the page before the app does.
 */
function fakeMicrophone(): void {
  let ctx: AudioContext | null = null;
  let osc: OscillatorNode | null = null;
  let gain: GainNode | null = null;
  let pending: [number | null, number] = [null, 0];

  const apply = (hz: number | null, seconds: number) => {
    if (!ctx || !osc || !gain) {
      pending = [hz, seconds];
      return;
    }
    const t = ctx.currentTime;
    gain.gain.setValueAtTime(hz === null ? 0 : 0.3, t);
    if (hz === null) return;
    osc.frequency.cancelScheduledValues(t);
    osc.frequency.setValueAtTime(osc.frequency.value, t);
    if (seconds > 0) osc.frequency.exponentialRampToValueAtTime(hz, t + seconds);
    else osc.frequency.setValueAtTime(hz, t);
  };
  window.sing = (hz, seconds = 0) => {
    apply(hz, seconds);
  };

  navigator.mediaDevices.getUserMedia = () => {
    ctx = new AudioContext();
    // Not awaited: on CI runners with no sound card, Firefox's resume() never settles.
    ctx.resume().catch(() => undefined);
    osc = ctx.createOscillator();
    osc.type = 'triangle';
    gain = ctx.createGain();
    gain.gain.value = 0;
    const out = ctx.createMediaStreamDestination();
    osc.connect(gain).connect(out);
    osc.start();
    apply(...pending);
    return Promise.resolve(out.stream);
  };
}

function deniedMicrophone(): void {
  navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
}

interface Fixtures {
  app: AppPage;
}

export const test = base.extend<Fixtures & { failOnConsoleErrors: undefined }>({
  // Any console error, uncaught exception or CSP violation fails the test.
  failOnConsoleErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
      });
      page.on('pageerror', (err) => errors.push(err.message));
      await use(undefined);
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
  app: async ({ page }, use) => {
    await page.addInitScript(fakeMicrophone);
    await page.goto('./');
    await use(new AppPage(page));
  },
});

export async function denyMicrophone(page: Page): Promise<void> {
  await page.addInitScript(deniedMicrophone);
}

/** The MIDI note number for a name the app shows, like "F♯3". */
function noteNumber(name: string): number {
  const note = Array.from({ length: 128 }, (_, n) => n).find((n) => noteName(n) === name);
  if (note === undefined) throw new Error(`Not a note name: ${name}`);
  return note;
}

/** Drives the app the way a person would. */
export class AppPage {
  readonly start;
  readonly intro;
  readonly error;
  readonly voice;
  readonly found;
  readonly note;
  readonly advice;
  readonly next;
  readonly announce;
  readonly panel;

  constructor(readonly page: Page) {
    this.start = page.getByRole('button', { name: 'Start singing' });
    this.intro = page.locator('#intro');
    this.error = page.locator('#error');
    this.voice = page.getByRole('combobox', { name: /^Voice/ });
    this.found = page.locator('#found');
    this.note = page.locator('#note');
    this.advice = page.locator('#advice');
    this.next = page.getByRole('button', { name: /^Next note/ });
    this.announce = page.locator('#announce');
    this.panel = page.locator('#panel');
  }

  async begin(): Promise<void> {
    await this.start.click();
    await expect(this.intro).toBeHidden();
  }

  /** The note to find, as a MIDI note number. */
  async target(): Promise<number> {
    return noteNumber((await this.note.textContent()) ?? '');
  }

  /** Sings `semitones` away from the target (fractions for between notes), gliding there over `seconds`. */
  async sing(semitones: number | null, seconds = 0): Promise<void> {
    const freq = semitones === null ? null : midiToFreq((await this.target()) + semitones);
    await this.page.evaluate(
      ([f, s]) => {
        window.sing(f, s);
      },
      [freq, seconds] as const,
    );
  }

  /** Presses a key with focus on the page itself, not a control. */
  async key(key: string): Promise<void> {
    await this.page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    await this.page.keyboard.press(key);
  }
}
