import { test as base, expect, type Page } from '@playwright/test';
import { midiToFreq } from '../../src/music';

export { expect };

declare global {
  interface Window {
    /**
     * Set by the fake microphone: sing at `hz` (gliding over `seconds`, with a 5.5 Hz
     * vibrato `vibrato` cents either way), or stop with null.
     */
    sing: (hz: number | null, seconds?: number, vibrato?: number) => void;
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
  let depth: GainNode | null = null;
  let pending: [number | null, number, number] = [null, 0, 0];

  const apply = (hz: number | null, seconds: number, vibrato: number) => {
    if (!ctx || !osc || !gain || !depth) {
      pending = [hz, seconds, vibrato];
      return;
    }
    const t = ctx.currentTime;
    gain.gain.setValueAtTime(hz === null ? 0 : 0.3, t);
    depth.gain.setValueAtTime(vibrato, t);
    if (hz === null) return;
    osc.frequency.cancelScheduledValues(t);
    osc.frequency.setValueAtTime(osc.frequency.value, t);
    if (seconds > 0) osc.frequency.exponentialRampToValueAtTime(hz, t + seconds);
    else osc.frequency.setValueAtTime(hz, t);
  };
  window.sing = (hz, seconds = 0, vibrato = 0) => {
    apply(hz, seconds, vibrato);
  };

  navigator.mediaDevices.getUserMedia = () => {
    ctx = new AudioContext();
    // Not awaited: on CI runners with no sound card, Firefox's resume() never settles.
    ctx.resume().catch(() => undefined);
    osc = ctx.createOscillator();
    osc.type = 'triangle';
    gain = ctx.createGain();
    gain.gain.value = 0;
    // Vibrato: a slow wave swinging the pitch (detune is in cents) either way.
    const wobble = ctx.createOscillator();
    wobble.frequency.value = 5.5;
    depth = ctx.createGain();
    depth.gain.value = 0;
    wobble.connect(depth).connect(osc.detune);
    wobble.start();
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

/** Drives the app the way a person would. */
export class AppPage {
  readonly start;
  readonly intro;
  readonly error;
  readonly target;
  readonly next;
  readonly play;
  readonly voice;
  readonly level;
  readonly noteLabel;
  readonly note;
  readonly youNote;
  readonly advice;
  readonly trend;
  readonly hold;
  readonly auto;
  readonly score;
  readonly scoreLabel;
  readonly announce;
  readonly roll;
  readonly rollPanel;

  constructor(readonly page: Page) {
    this.start = page.getByRole('button', { name: 'Start singing' });
    this.intro = page.locator('#intro');
    this.error = page.locator('#error');
    this.target = page.locator('#target');
    this.next = page.locator('#next');
    this.play = page.locator('#play');
    this.voice = page.locator('#voice');
    this.level = page.getByRole('combobox', { name: /^Accuracy/ });
    this.noteLabel = page.locator('#note-label');
    this.note = page.locator('#note');
    this.youNote = page.locator('#you-note');
    this.advice = page.locator('#advice');
    this.trend = page.locator('#trend');
    this.hold = page.getByRole('progressbar', { name: 'Held in tune' });
    this.auto = page.getByRole('checkbox', { name: 'Auto next' });
    this.score = page.locator('#score');
    this.scoreLabel = page.locator('#score-label');
    this.announce = page.locator('#announce');
    this.roll = page.locator('#roll');
    this.rollPanel = page.locator('#roll-panel');
  }

  async begin(): Promise<void> {
    await this.start.click();
    await expect(this.intro).toBeHidden();
  }

  /**
   * Sings a MIDI note (fractions for between notes), gliding there over `seconds`,
   * with a vibrato of `vibrato` cents either way.
   */
  async sing(note: number | null, seconds = 0, vibrato = 0): Promise<void> {
    const freq = note === null ? null : midiToFreq(note);
    await this.page.evaluate(
      ([f, s, v]) => {
        window.sing(f, s, v);
      },
      [freq, seconds, vibrato] as const,
    );
  }

  async targetNote(): Promise<number | null> {
    const value = await this.target.inputValue();
    return value === '' ? null : Number(value);
  }

  /** Presses a key with focus on the page itself, not a control. */
  async key(key: string): Promise<void> {
    await this.page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    await this.page.keyboard.press(key);
  }
}
