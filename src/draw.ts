// The two pictures: the piano roll with your pitch over time, and the distance gauge.

import { clamp, isBlackKey, noteName, pitchClass } from './music';
import { centsOff, colorFor, describeDistance, gaugeOffset, isInTune } from './tuning';

export interface Sample {
  t: number;
  /** The sung pitch as a MIDI note number, or null for silence. */
  note: number | null;
}

export interface Scene {
  now: number;
  history: readonly Sample[];
  windowMs: number;
  /** The note at the vertical middle of the roll. */
  center: number;
  target: number | null;
  tolerance: number;
  /** From 0 to 1, how far toward locking the target in. */
  progress: number;
  locked: boolean;
}

const GREEN = '#3ddc84';
const LABEL = '#8692ab';
const LABEL_STRONG = '#c9d3e8';
const LABEL_WIDTH = 52;
const NOW_MARGIN = 40;

/** Sets up a canvas for drawing in CSS pixels, and gives its size. */
export function prepare(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } {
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
  return { ctx, w, h };
}

/** How many semitones the roll shows: rows about 30px tall, 12 to 24 of them. */
export const rollRows = (height: number): number => clamp(Math.round(height / 30), 12, 24);

/** The whole note at a height on the roll. */
export function noteAtY(y: number, height: number, center: number): number {
  return Math.round(center + (height / 2 - y) / (height / rollRows(height)));
}

function arrow(ctx: CanvasRenderingContext2D, x: number, from: number, to: number, color: string): void {
  const dir = Math.sign(to - from);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, from);
  ctx.lineTo(x, to - dir * 8);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x, to);
  ctx.lineTo(x - 6, to - dir * 10);
  ctx.lineTo(x + 6, to - dir * 10);
  ctx.closePath();
  ctx.fill();
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 16;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
}

export function drawRoll(canvas: HTMLCanvasElement, s: Scene): void {
  const { ctx, w, h } = prepare(canvas);
  const rows = rollRows(h);
  const rowH = h / rows;
  const yOf = (note: number): number => h / 2 - (note - s.center) * rowH;

  // A row per semitone, darker for black keys, with a stronger line under each C
  ctx.font = '12px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  const lo = Math.floor(s.center - rows / 2) - 1;
  const hi = Math.ceil(s.center + rows / 2) + 1;
  for (let note = lo; note <= hi; note++) {
    const y = yOf(note);
    if (isBlackKey(note)) {
      ctx.fillStyle = 'rgba(0,0,0,.22)';
      ctx.fillRect(0, y - rowH / 2, w, rowH);
    }
    ctx.strokeStyle = 'rgba(125,138,165,.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(LABEL_WIDTH, y);
    ctx.lineTo(w, y);
    ctx.stroke();
    if (pitchClass(note) === 0) {
      ctx.strokeStyle = 'rgba(125,138,165,.35)';
      ctx.beginPath();
      ctx.moveTo(0, y + rowH / 2);
      ctx.lineTo(w, y + rowH / 2);
      ctx.stroke();
    }
    ctx.fillStyle = pitchClass(note) === 0 ? LABEL_STRONG : LABEL;
    ctx.fillText(noteName(note), 10, y);
  }

  // The target row, its tolerance band, and a fill that grows as you hold the note
  if (s.target !== null) {
    const y = yOf(s.target);
    const band = Math.max(3, (s.tolerance / 100) * rowH);
    ctx.fillStyle = 'rgba(61,220,132,.12)';
    ctx.fillRect(LABEL_WIDTH, y - rowH / 2, w, rowH);
    ctx.fillStyle = 'rgba(61,220,132,.3)';
    ctx.fillRect(LABEL_WIDTH, y - band, w, band * 2);
    if (s.progress > 0) {
      ctx.fillStyle = 'rgba(61,220,132,.35)';
      ctx.fillRect(LABEL_WIDTH, y - rowH / 2, (w - LABEL_WIDTH) * s.progress, rowH);
    }
    ctx.fillStyle = GREEN;
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.fillText(noteName(s.target), 10, y);
  }

  // Your pitch over the last few seconds, coloured by its distance, fading with age
  const nowX = w - NOW_MARGIN;
  const xOf = (t: number): number => nowX - ((s.now - t) / s.windowMs) * (nowX - LABEL_WIDTH);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 4;
  for (let i = 1; i < s.history.length; i++) {
    const p = s.history[i - 1];
    const q = s.history[i];
    if (p?.note == null || q?.note == null || Math.abs(q.note - p.note) > 1.5) continue;
    const age = (s.now - q.t) / s.windowMs;
    ctx.strokeStyle = colorFor(centsOff(q.note, s.target), s.tolerance, 0.3 + 0.7 * (1 - age));
    ctx.beginPath();
    ctx.moveTo(xOf(p.t), yOf(p.note));
    ctx.lineTo(xOf(q.t), yOf(q.note));
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(110,168,255,.25)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(nowX, 0);
  ctx.lineTo(nowX, h);
  ctx.stroke();

  const note = s.history.at(-1)?.note;
  if (note == null) return;
  const cents = centsOff(note, s.target);
  const color = colorFor(cents, s.tolerance);
  const y = yOf(note);
  // A dashed arrow from your voice to the target, labelled with the distance
  if (s.target !== null && !isInTune(cents, s.tolerance)) {
    const ty = clamp(yOf(s.target), 10, h - 10);
    ctx.setLineDash([5, 5]);
    arrow(ctx, nowX + 18, y, ty, color);
    ctx.setLineDash([]);
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillStyle = color;
    ctx.fillText(`${cents < 0 ? '↑' : '↓'} ${describeDistance(cents)}`, nowX - 14, (y + ty) / 2);
    ctx.textAlign = 'left';
  }
  dot(ctx, nowX, y, 8, color);
}

export function drawGauge(canvas: HTMLCanvasElement, s: Scene): void {
  const { ctx, w, h } = prepare(canvas);
  const hasTarget = s.target !== null;
  const cx = Math.round(w * 0.42);
  const mid = h / 2;
  const half = h / 2 - 22;
  const top = mid - half;
  const yOf = (cents: number): number => mid - half * gaugeOffset(cents, hasTarget);

  // The track, painted with the colour each distance gets
  const span = hasTarget ? 1200 : 50;
  const stops = [span, 300, 200, 100, 50, s.tolerance * 1.01, s.tolerance, 0].filter((c) => c <= span);
  const gradient = ctx.createLinearGradient(0, top, 0, mid + half);
  // From the top (sharpest) down: the stops in order, then mirrored below the target
  for (const c of [...stops, ...[...stops].reverse().map((c) => -c)]) {
    gradient.addColorStop(clamp((yOf(c) - top) / (2 * half), 0, 1), colorFor(c, s.tolerance, 0.45));
  }
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.roundRect(cx - 9, top, 18, 2 * half, 9);
  ctx.fill();

  // The in-tune zone, lit up while you're in it
  const note = s.history.at(-1)?.note ?? null;
  const cents = note === null ? null : centsOff(note, s.target);
  const inside = s.locked || (cents !== null && isInTune(cents, s.tolerance));
  const zoneTop = yOf(s.tolerance);
  ctx.fillStyle = inside ? 'rgba(61,220,132,.55)' : 'rgba(61,220,132,.2)';
  ctx.strokeStyle = GREEN;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(cx - 18, zoneTop, 36, Math.max(4, yOf(-s.tolerance) - zoneTop), 6);
  ctx.fill();
  ctx.stroke();

  // Ticks: semitones with a target, cents without
  ctx.font = '11px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = LABEL;
  ctx.strokeStyle = 'rgba(125,138,165,.5)';
  ctx.lineWidth = 1;
  const ticks: [number, string][] = hasTarget
    ? [
        [50, '½'],
        [100, '1'],
        [200, '2'],
        [300, '3'],
        [500, '5'],
        [700, '7'],
        [1200, '12'],
      ]
    : [
        [10, '10¢'],
        [25, '25¢'],
        [50, '50¢'],
      ];
  for (const [c, label] of ticks) {
    for (const sign of [1, -1]) {
      const y = yOf(sign * c);
      ctx.beginPath();
      ctx.moveTo(cx + 12, y);
      ctx.lineTo(cx + 18, y);
      ctx.stroke();
      ctx.fillText(`${sign > 0 ? '+' : '−'}${label}`, cx + 22, y);
    }
  }
  ctx.fillStyle = LABEL_STRONG;
  ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.fillText(s.target === null ? '0' : noteName(s.target), cx + 22, mid);
  ctx.textAlign = 'center';
  ctx.font = '10px system-ui, sans-serif';
  ctx.fillStyle = LABEL;
  ctx.fillText(hasTarget ? 'TOO HIGH' : 'SHARP', cx, 10);
  ctx.fillText(hasTarget ? 'TOO LOW' : 'FLAT', cx, h - 10);
  ctx.textAlign = 'left';

  // A ring round the target that closes as you hold the note
  if (hasTarget && s.progress > 0) {
    ctx.strokeStyle = GREEN;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, mid, 24, -Math.PI / 2, -Math.PI / 2 + s.progress * Math.PI * 2);
    ctx.stroke();
  }

  // Your voice, with an arrow pointing the way to go
  if (cents !== null) {
    const y = yOf(cents);
    const color = colorFor(cents, s.tolerance);
    if (!isInTune(cents, s.tolerance)) arrow(ctx, cx - 30, y, mid + Math.sign(cents) * 10, color);
    dot(ctx, cx, y, 11, color);
  }
  if (s.locked) {
    ctx.fillStyle = '#0f1420';
    ctx.font = 'bold 16px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('✓', cx, mid + 1);
    ctx.textAlign = 'left';
  }
}
