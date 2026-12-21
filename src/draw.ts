// The one picture: the target as a band across the middle, your voice as a dot with
// a trail behind it, higher above and lower below.

import { noteName } from './music';
import { TOLERANCE, centsOff, colorFor, isOnNote, offsetFor } from './tuning';

export interface Sample {
  t: number;
  /** The sung pitch as a MIDI note number, or null for silence. */
  note: number | null;
}

export interface Scene {
  now: number;
  history: readonly Sample[];
  /** How much of the past the trail covers, in ms. */
  windowMs: number;
  target: number;
  /** From 0 to 1, how far toward locking the note in. */
  progress: number;
  locked: boolean;
}

const COLORS = {
  grid: 'rgba(125,138,165,.1)',
  label: '#8692ab',
  target: '#3ddc84',
  band: 'rgba(61,220,132,.16)',
  bandHeld: 'rgba(61,220,132,.45)',
  bandLocked: 'rgba(61,220,132,.5)',
  bandEdge: 'rgba(61,220,132,.7)',
  tick: '#0f1420',
};
/** Room on the left for the target's name. */
const LABEL_WIDTH = 48;
/** Room on the right of your voice for the arrow. */
const NOW_MARGIN = 72;
/** A bigger jump between frames than this many semitones is a misreading (an octave error), not singing. */
const MAX_JUMP = 1.5;

/** Positions in the view, in CSS pixels. */
interface Layout {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  /** The y for a distance from the target. */
  yOf: (cents: number) => number;
  /** Where your voice is drawn, and the trail ends. */
  nowX: number;
}

export function drawView(canvas: HTMLCanvasElement, s: Scene): void {
  const layout = prepare(canvas);
  drawGrid(layout);
  drawBand(layout, s);
  drawTrail(layout, s);
  drawVoice(layout, s);
}

/** Sizes the canvas to its element at the screen's pixel density, and clears it. */
function prepare(canvas: HTMLCanvasElement): Layout {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No 2D canvas');
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.textBaseline = 'middle';
  const half = h / 2 - 30;
  return { ctx, w, h, yOf: (cents) => h / 2 - half * offsetFor(cents), nowX: w - NOW_MARGIN };
}

/** A faint line per semitone (closer together further away), and which side is which. */
function drawGrid({ ctx, w, h, yOf }: Layout): void {
  ctx.strokeStyle = COLORS.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let k = 1; k <= 12; k++) {
    for (const y of [yOf(k * 100), yOf(-k * 100)]) {
      ctx.moveTo(LABEL_WIDTH, y);
      ctx.lineTo(w, y);
    }
  }
  ctx.stroke();

  ctx.fillStyle = COLORS.label;
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('TOO HIGH', (LABEL_WIDTH + w) / 2, 14);
  ctx.fillText('TOO LOW', (LABEL_WIDTH + w) / 2, h - 14);
}

/** The target: a band as wide as the tolerance, filling from the left as you hold the note. */
function drawBand({ ctx, w, h, yOf }: Layout, s: Scene): void {
  const top = yOf(TOLERANCE);
  const height = yOf(-TOLERANCE) - top;
  ctx.fillStyle = s.locked ? COLORS.bandLocked : COLORS.band;
  ctx.fillRect(LABEL_WIDTH, top, w - LABEL_WIDTH, height);
  if (!s.locked && s.progress > 0) {
    ctx.fillStyle = COLORS.bandHeld;
    ctx.fillRect(LABEL_WIDTH, top, (w - LABEL_WIDTH) * s.progress, height);
  }
  ctx.strokeStyle = COLORS.bandEdge;
  ctx.strokeRect(LABEL_WIDTH, top, w + 1 - LABEL_WIDTH, height); // right edge just off the canvas

  ctx.fillStyle = COLORS.target;
  ctx.font = 'bold 13px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(noteName(s.target), 8, h / 2);
}

/** Your voice over the last few seconds, coloured by its distance, fading with age. */
function drawTrail({ ctx, yOf, nowX }: Layout, s: Scene): void {
  const xOf = (t: number): number => nowX - ((s.now - t) / s.windowMs) * (nowX - LABEL_WIDTH);
  ctx.lineCap = 'round';
  ctx.lineWidth = 5;
  for (let i = 1; i < s.history.length; i++) {
    const p = s.history[i - 1];
    const q = s.history[i];
    if (p?.note == null || q?.note == null || Math.abs(q.note - p.note) > MAX_JUMP) continue;
    const cents = centsOff(q.note, s.target);
    ctx.strokeStyle = colorFor(cents, 0.25 + 0.75 * (1 - (s.now - q.t) / s.windowMs));
    ctx.beginPath();
    ctx.moveTo(xOf(p.t), yOf(centsOff(p.note, s.target)));
    ctx.lineTo(xOf(q.t), yOf(cents));
    ctx.stroke();
  }
}

/** Your voice now: a dot, with an arrow to the band while you're off it, and a tick once locked. */
function drawVoice({ ctx, yOf, nowX }: Layout, s: Scene): void {
  const note = s.history.at(-1)?.note;
  if (note == null) return;
  const cents = centsOff(note, s.target);
  const color = colorFor(cents);
  const y = yOf(cents);

  const edge = yOf(cents < 0 ? -TOLERANCE : TOLERANCE);
  if (!isOnNote(cents) && Math.abs(edge - y) > 16) drawArrow(ctx, nowX + 32, y, edge, color);

  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 18;
  ctx.beginPath();
  ctx.arc(nowX, y, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;

  if (s.locked) {
    ctx.fillStyle = COLORS.tick;
    ctx.font = 'bold 14px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('✓', nowX, y + 1);
  }
}

/** A dashed vertical arrow from `from` to `to`. */
function drawArrow(ctx: CanvasRenderingContext2D, x: number, from: number, to: number, color: string): void {
  const dir = Math.sign(to - from);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.5;
  ctx.setLineDash([6, 5]);
  ctx.beginPath();
  ctx.moveTo(x, from);
  ctx.lineTo(x, to - dir * 10);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(x, to);
  ctx.lineTo(x - 8, to - dir * 13);
  ctx.lineTo(x + 8, to - dir * 13);
  ctx.closePath();
  ctx.fill();
}
