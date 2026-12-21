// Pitch Mirror: sing, and see whether you're on the note and which way to go if you're not.

import './style.css';
import { drawGauge, drawRoll, noteAtY, type Sample, type Scene } from './draw';
import { HIGHEST_NOTE, LOWEST_NOTE, clamp, freqToMidi, midiToFreq, noteName } from './music';
import { MIC_PROCESSOR, type MicSamples } from './mic-protocol';
import workletUrl from './mic-worklet.ts?worker&url';
import { Windows, detectPitch, loudness } from './pitch';
import { PitchTrack } from './track';
import {
  ADVANCE_MS,
  Attempt,
  LEVELS,
  advice,
  centsOff,
  colorFor,
  describeDistance,
  inTuneShare,
  isInTune,
  isLevel,
  isVoice,
  listening,
  randomNote,
  trend,
  waiting,
  type Voice,
} from './tuning';

function byId<T extends HTMLElement>(id: string, type: new () => T): T {
  const el = document.getElementById(id);
  if (!(el instanceof type)) throw new Error(`Missing #${id}`);
  return el;
}

const ui = {
  target: byId('target', HTMLSelectElement),
  next: byId('next', HTMLButtonElement),
  auto: byId('auto', HTMLInputElement),
  play: byId('play', HTMLButtonElement),
  voice: byId('voice', HTMLSelectElement),
  level: byId('level', HTMLSelectElement),
  noteLabel: byId('note-label', HTMLParagraphElement),
  note: byId('note', HTMLParagraphElement),
  youNote: byId('you-note', HTMLElement),
  youDetail: byId('you-detail', HTMLSpanElement),
  advice: byId('advice', HTMLParagraphElement),
  trend: byId('trend', HTMLParagraphElement),
  hold: byId('hold', HTMLDivElement),
  holdBar: byId('hold-bar', HTMLDivElement),
  score: byId('score', HTMLParagraphElement),
  scoreLabel: byId('score-label', HTMLParagraphElement),
  announce: byId('announce', HTMLParagraphElement),
  roll: byId('roll', HTMLCanvasElement),
  gauge: byId('gauge', HTMLCanvasElement),
  rollPanel: byId('roll-panel', HTMLDivElement),
  gaugePanel: byId('gauge-panel', HTMLDivElement),
  intro: byId('intro', HTMLDivElement),
  start: byId('start', HTMLButtonElement),
  error: byId('error', HTMLParagraphElement),
};

/** How much of the past the roll shows, and the in-tune share covers. */
const WINDOW_MS = 8000;
/** How far back to look to say whether you're getting closer. */
const TREND_MS = 300;
/**
 * How loud (RMS) a sound must get to count, and how quiet it must get to stop: the
 * gap between them keeps a note's fading end from flickering on and off.
 */
const SOUND_ON = 0.01;
const SOUND_OFF = 0.006;
/** How quickly the roll re-centres on your voice and the target, in ms (a time constant). */
const RECENTER_MS = 400;
/** How long the target plays for, and how long its echo lasts in a room, in ms. */
const PLAY_MS = 1550;
const ECHO_MS = 300;
/** How often the readout's words and numbers change at most, so they can be read. */
const TEXT_MS = 200;
/** The longest a frame can count for, so a tab that stalled in the background doesn't count as a long hold. */
const MAX_FRAME_MS = 100;
/** How often the pitch is read, in ms of sound: about once a screen frame, but evenly spaced. */
const READ_MS = 16;
/** How many samples each reading looks at: 43 ms at 48 kHz, three periods of the lowest note. */
const READ_SIZE = 2048;

let target: number | null = 57; // A3: in reach of most voices
let voice: Voice = 'mid';
let tolerance: number = LEVELS.normal;
let attempt = new Attempt();
let hits = 0;
let center = target;
let sounding = false;
/** Until when (on the frame clock) the microphone is ignored: it would hear the target being played. */
let listenFrom = 0;
/** When the readout's words last changed, and in which state: they change straight away when the state does. */
let textAt = -Infinity;
let textState = '';
const history: Sample[] = [];
const track = new PitchTrack(READ_MS);

/** Animations are skipped for people who've asked for less motion. */
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

let audio: AudioContext | null = null;
let lastFrame = 0;
/**
 * The page's clock less the sound's, in ms: a reading is stamped with when it was
 * sung. The smallest gap seen is the truest (messages can only arrive late).
 */
let clockOffset: number | null = null;

/** Sets text only when it changes, so the page isn't rewritten every frame. */
function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

// ---------- Controls ----------

for (let note = LOWEST_NOTE; note <= HIGHEST_NOTE; note++) {
  ui.target.add(new Option(noteName(note) + (note === 60 ? ' (middle C)' : ''), String(note)));
}

function setTarget(note: number | null): void {
  target = note;
  attempt = new Attempt();
  ui.target.value = note === null ? '' : String(note);
  ui.play.disabled = note === null || !audio;
  ui.rollPanel.classList.remove('win');
  ui.gaugePanel.classList.remove('win');
  showCountdown(0);
  setText(ui.noteLabel, note === null ? 'Nearest note' : 'Target');
  setText(ui.scoreLabel, note === null ? 'in tune (last 8 s)' : 'notes hit');
  setText(ui.note, note === null ? '–' : noteName(note));
  ui.note.style.color = '';
  textAt = -Infinity;
  setText(ui.announce, note === null ? 'Free singing: measured against the nearest note' : `Target ${noteName(note)}`);
}

function newNote(): void {
  setTarget(randomNote(voice, target));
}

ui.target.addEventListener('change', () => {
  setTarget(ui.target.value === '' ? null : Number(ui.target.value));
});
ui.next.addEventListener('click', newNote);
ui.voice.addEventListener('change', () => {
  if (isVoice(ui.voice.value)) voice = ui.voice.value;
  newNote();
});
ui.level.addEventListener('change', () => {
  if (isLevel(ui.level.value)) tolerance = LEVELS[ui.level.value];
});

// Clicking a row of the roll makes it the target; clicking the target again clears it.
ui.roll.addEventListener('click', (e) => {
  const note = noteAtY(e.clientY - ui.roll.getBoundingClientRect().top, ui.roll.clientHeight, center);
  setTarget(note === target ? null : clamp(note, LOWEST_NOTE, HIGHEST_NOTE));
});

/**
 * Plays the target for a second and a half, so you can hear it if you want to. The
 * microphone would hear it too (echo cancellation is off, to keep a sung note true),
 * so the app stops listening until it and its echo have died away.
 */
function playTarget(): void {
  if (target === null || !audio) return;
  listenFrom = performance.now() + PLAY_MS + ECHO_MS;
  const ctx = audio;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.value = midiToFreq(target);
  const t = ctx.currentTime;
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(0.25, t + 0.03);
  gain.gain.setValueAtTime(0.25, t + 1);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + PLAY_MS / 1000);
}
ui.play.addEventListener('click', playTarget);

document.addEventListener('keydown', (e) => {
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
  if (e.target instanceof HTMLButtonElement && e.key === ' ') return; // the button handles its own
  if (e.key === ' ') {
    e.preventDefault();
    playTarget();
  } else if (e.key === 'n' || e.key === 'N') {
    newNote();
  }
});

ui.start.addEventListener('click', () => {
  void start();
});

async function start(): Promise<void> {
  ui.start.disabled = true;
  try {
    // Echo cancellation and the rest are for speech; they bend and mute a sung note.
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    // Not awaited: with no audio output device (Firefox on Linux, say), resume()
    // may never settle, yet listening to the microphone doesn't need a speaker.
    ctx.resume().catch(() => undefined);
    await ctx.audioWorklet.addModule(workletUrl);
    const mic = new AudioWorkletNode(ctx, MIC_PROCESSOR, { numberOfOutputs: 1, outputChannelCount: [1] });
    const windows = new Windows(READ_SIZE, Math.round((ctx.sampleRate * READ_MS) / 1000));
    mic.port.onmessage = (e: MessageEvent<MicSamples>) => {
      const soundMs = (samples: number): number => (samples / ctx.sampleRate) * 1000;
      const lag = performance.now() - soundMs(windows.count + e.data.length);
      // Re-set after a long stall too (the sound's clock stops while a phone sleeps).
      clockOffset = clockOffset === null || lag - clockOffset > 1000 ? lag : Math.min(clockOffset, lag);
      const offset = clockOffset;
      windows.push(e.data, (window, end) => {
        hear(window, offset + soundMs(end), ctx.sampleRate);
      });
    };
    ctx.createMediaStreamSource(stream).connect(mic);
    // Some browsers only run nodes that lead to the speakers. It outputs silence.
    mic.connect(ctx.destination);
    audio = ctx;
    ui.intro.hidden = true;
    ui.play.disabled = target === null;
    requestAnimationFrame(frame);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    ui.error.textContent = `Couldn't open the microphone (${reason}). Allow microphone access for this page and try again.`;
    ui.start.disabled = false;
  }
}

// ---------- Each reading: hearing you ----------

/** Reads one window of sound, sung at time `t`: follows your voice and judges it. */
function hear(window: Float32Array, t: number, sampleRate: number): void {
  const last = history.at(-1);
  const dt = last ? Math.min(t - last.t, MAX_FRAME_MS) : READ_MS;
  // While the target plays, what the microphone hears is the speaker, not you.
  const playing = t < listenFrom;
  if (playing) track.reset();
  sounding = !playing && loudness(window) > (sounding ? SOUND_OFF : SOUND_ON);
  const near = last?.heard == null ? null : midiToFreq(last.heard);
  const hz = sounding ? detectPitch(window, sampleRate, { near }) : null;
  const sample: Sample = { t, ...track.push(t, hz === null ? null : freqToMidi(hz)) };
  history.push(sample);
  while (history.length && t - (history[0]?.t ?? t) > WINDOW_MS) history.shift();

  // Listening doesn't count for or against holding the note, and nor does a
  // moment's gap in the sound: only silence lets it go.
  const gap = sample.note === null && sample.heard !== null;
  const cents = sample.heard === null ? null : centsOff(sample.heard, target);
  if (target !== null && !playing && !gap && attempt.update(t, dt, cents, tolerance)) celebrate(target);
}

// ---------- Each frame: showing it ----------

function frame(now: number): void {
  if (!audio) return;
  const dt = lastFrame ? Math.min(now - lastFrame, MAX_FRAME_MS) : 16;
  lastFrame = now;

  const note = history.at(-1)?.heard ?? null;
  const cents = note === null ? null : centsOff(note, target);
  const lockedFor = attempt.lockedAt === null ? null : now - attempt.lockedAt;
  if (lockedFor !== null && ui.auto.checked && lockedFor >= ADVANCE_MS) newNote();
  else showCountdown(lockedFor !== null && ui.auto.checked ? lockedFor / ADVANCE_MS : 0);

  // Keep both your voice and the target on screen, moving smoothly.
  const want = note === null ? (target ?? center) : target === null ? note : (note + target) / 2;
  center += (want - center) * (1 - Math.exp(-dt / RECENTER_MS));

  const scene: Scene = {
    now,
    history,
    windowMs: WINDOW_MS,
    center,
    target,
    tolerance,
    progress: attempt.progress,
    lockedFor: attempt.lockedAt === null ? null : Math.max(0, now - attempt.lockedAt),
    reducedMotion: reducedMotion.matches,
  };
  drawRoll(ui.roll, scene);
  drawGauge(ui.gauge, scene);
  showReadout(now, note, cents, now < listenFrom);
  requestAnimationFrame(frame);
}

function celebrate(found: number): void {
  hits++;
  ui.rollPanel.classList.add('win');
  ui.gaugePanel.classList.add('win');
  ui.note.style.color = 'var(--good)';
  setText(ui.announce, `Nailed it: ${noteName(found)} in ${(attempt.took / 1000).toFixed(1)} seconds`);
  pop(ui.note);
  pop(ui.score);
}

/** A quick bounce, to mark a found note. */
function pop(el: HTMLElement): void {
  if (reducedMotion.matches) return;
  el.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.3)' }, { transform: 'scale(1)' }], {
    duration: 450,
    easing: 'ease-out',
  });
}

/** Fills the Next note button as the move to the next note comes up: 0 is none, 1 is now. */
function showCountdown(fraction: number): void {
  ui.next.classList.toggle('counting', fraction > 0);
  ui.next.style.setProperty('--countdown', String(Math.min(1, fraction)));
}

function showReadout(now: number, note: number | null, cents: number | null, playing: boolean): void {
  const percent = Math.round(attempt.progress * 100);
  ui.holdBar.style.width = `${String(percent)}%`;
  ui.hold.setAttribute('aria-valuenow', String(percent));

  // Colours follow your voice every frame.
  const locked = attempt.locked && target !== null;
  const color = cents === null ? '' : colorFor(cents, tolerance);
  ui.youNote.style.color = color;
  if (target === null) ui.note.style.color = color;
  ui.advice.style.color = locked ? 'var(--good)' : playing ? '' : color;

  // Words and numbers change at most every TEXT_MS, or they'd blur at 60 a second.
  const state = locked
    ? 'locked'
    : playing
      ? 'listening'
      : cents === null
        ? 'silent'
        : isInTune(cents, tolerance)
          ? 'in tune'
          : 'off';
  if (state === textState && now - textAt < TEXT_MS) return;
  textState = state;
  textAt = now;
  showWords(now, note, cents, state);
}

function showWords(now: number, note: number | null, cents: number | null, state: string): void {
  if (target === null) {
    const share = inTuneShare(
      history.filter((p) => now - p.t <= WINDOW_MS).map((p) => (p.heard === null ? null : centsOff(p.heard, null))),
      tolerance,
    );
    setText(ui.score, share === null ? '–' : `${String(Math.round(share * 100))}%`);
  } else {
    setText(ui.score, String(hits));
  }

  setText(ui.youNote, note === null ? '—' : noteName(Math.round(note)));
  setText(ui.youDetail, cents === null ? '' : `· ${cents >= 0 ? '+' : '−'}${describeDistance(cents)}`);
  if (target === null && note !== null) setText(ui.note, noteName(Math.round(note)));

  if (state === 'locked') {
    setText(ui.advice, `Nailed it! ✓ Found it in ${(attempt.took / 1000).toFixed(1)} s`);
    showTrend('steady', ui.auto.checked ? 'Next note coming up…' : 'Press N or 🎲 for a new note');
    return;
  }
  if (state === 'listening' && target !== null) {
    setText(ui.advice, listening(target));
    showTrend('steady', '');
    return;
  }
  if (cents === null) {
    setText(ui.advice, waiting(target));
    showTrend('steady', '');
    return;
  }
  setText(ui.advice, advice(cents, tolerance, target));

  let before: Sample | undefined;
  for (let i = history.length - 1; i >= 0 && !before; i--) {
    const p = history[i];
    if (p && now - p.t >= TREND_MS) before = p;
  }
  if (target === null || state === 'in tune' || before?.heard == null) {
    showTrend('steady', '');
    return;
  }
  const way = trend(centsOff(before.heard, target), cents);
  showTrend(way, way === 'closer' ? 'Getting closer — keep going' : way === 'away' ? 'Moving away — wrong way' : '');
}

function showTrend(way: 'closer' | 'away' | 'steady', text: string): void {
  setText(ui.trend, text);
  ui.trend.classList.toggle('closer', way === 'closer');
  ui.trend.classList.toggle('away', way === 'away');
}

// The empty roll and gauge behind the intro
setTarget(target);
const blank: Scene = {
  now: 0,
  history: [],
  windowMs: WINDOW_MS,
  center,
  target,
  tolerance,
  progress: 0,
  lockedFor: null,
  reducedMotion: reducedMotion.matches,
};
drawRoll(ui.roll, blank);
drawGauge(ui.gauge, blank);
