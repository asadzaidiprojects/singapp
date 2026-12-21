// Pitch Mirror: find a note with your voice, by seeing which way to go until you're on it.

import './style.css';
import { drawView, type Sample } from './draw';
import { freqToMidi, noteName } from './music';
import { PitchSmoother, detectPitch, loudness } from './pitch';
import { Attempt, advice, centsOff, colorFor, isVoice, randomNote } from './tuning';

function byId<T extends HTMLElement>(id: string, type: new () => T): T {
  const el = document.getElementById(id);
  if (!(el instanceof type)) throw new Error(`Missing #${id}`);
  return el;
}

const ui = {
  voice: byId('voice', HTMLSelectElement),
  found: byId('found', HTMLSpanElement),
  note: byId('note', HTMLParagraphElement),
  advice: byId('advice', HTMLParagraphElement),
  next: byId('next', HTMLButtonElement),
  announce: byId('announce', HTMLParagraphElement),
  panel: byId('panel', HTMLElement),
  view: byId('view', HTMLCanvasElement),
  intro: byId('intro', HTMLDivElement),
  start: byId('start', HTMLButtonElement),
  error: byId('error', HTMLParagraphElement),
};

/** How much of the past the trail shows. */
const WINDOW_MS = 4000;
/** Quieter than this (RMS) is treated as silence. */
const SILENCE = 0.01;
/** The longest a frame can count for, so a tab that stalled in the background doesn't count as a long hold. */
const MAX_FRAME_MS = 100;

let target = 57; // A3: in reach of most voices
let attempt = new Attempt();
let found = 0;
const history: Sample[] = [];
const smoother = new PitchSmoother();

let audio: { ctx: AudioContext; analyser: AnalyserNode; buf: Float32Array<ArrayBuffer> } | null = null;
let lastFrame = 0;

/** Sets text only when it changes, so the page isn't rewritten every frame. */
function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

function draw(now: number): void {
  drawView(ui.view, { now, history, windowMs: WINDOW_MS, target, progress: attempt.progress, locked: attempt.locked });
}

function setTarget(note: number): void {
  target = note;
  attempt = new Attempt();
  history.length = 0; // each note starts with a clean trail
  ui.panel.classList.remove('locked');
  ui.next.classList.remove('ready');
  setText(ui.note, noteName(note));
  setText(ui.advice, 'Sing any note');
  ui.advice.style.color = '';
  setText(ui.announce, `Find ${noteName(note)}`);
  draw(performance.now());
}

function nextNote(): void {
  const voice = ui.voice.value;
  setTarget(randomNote(isVoice(voice) ? voice : 'mid', target));
}

ui.next.addEventListener('click', nextNote);
ui.voice.addEventListener('change', nextNote);
document.addEventListener('keydown', (e) => {
  const plainN = (e.key === 'n' || e.key === 'N') && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey;
  if (plainN && !(e.target instanceof HTMLSelectElement)) nextNote();
});
window.addEventListener('resize', () => {
  draw(performance.now());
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
    const ctx = new AudioContext();
    // Not awaited: with no audio output device (Firefox on Linux, say), resume()
    // may never settle, yet listening to the microphone doesn't need a speaker.
    ctx.resume().catch(() => undefined);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    ctx.createMediaStreamSource(stream).connect(analyser);
    audio = { ctx, analyser, buf: new Float32Array(analyser.fftSize) };
    ui.intro.hidden = true;
    requestAnimationFrame(frame);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    ui.error.textContent = `Couldn't open the microphone (${reason}). Allow microphone access for this page and try again.`;
    ui.start.disabled = false;
  }
}

function frame(now: number): void {
  if (!audio) return;
  const dt = lastFrame ? Math.min(now - lastFrame, MAX_FRAME_MS) : 16;
  lastFrame = now;

  audio.analyser.getFloatTimeDomainData(audio.buf);
  const hz = loudness(audio.buf) > SILENCE ? detectPitch(audio.buf, audio.ctx.sampleRate) : null;
  const note = smoother.push(hz === null ? null : freqToMidi(hz));
  history.push({ t: now, note });
  while (history.length && now - (history[0]?.t ?? now) > WINDOW_MS) history.shift();

  const cents = note === null ? null : centsOff(note, target);
  if (attempt.update(dt, cents)) {
    found++;
    setText(ui.found, String(found));
    ui.panel.classList.add('locked');
    ui.next.classList.add('ready');
    setText(ui.announce, `Got it: ${noteName(target)}`);
  }

  if (attempt.locked) {
    setText(ui.advice, 'Got it ✓');
    ui.advice.style.color = 'var(--good)';
  } else if (cents === null) {
    setText(ui.advice, 'Sing any note');
    ui.advice.style.color = '';
  } else {
    setText(ui.advice, advice(cents));
    ui.advice.style.color = colorFor(cents);
  }

  draw(now);
  requestAnimationFrame(frame);
}

setTarget(target);
