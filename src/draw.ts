// The two pictures: the piano roll with your pitch over time, and the distance gauge.

import { clamp, isBlackKey, noteName, pitchClass } from './music';
import { MAX_JUMP, type Heard } from './track';
import { centsOff, colorFor, describeDistance, gaugeOffset, isInTune } from './tuning';

/** One reading of your voice (see PitchTrack), and when it was sung. */
export interface Sample extends Heard {
  t: number;
}

/** Whether the voice went unheard for a moment at this sample, and what's heard is being held. */
const inGap = (s: Sample | undefined): boolean => s?.note === null && s.heard !== null;

export interface Scene {
  now: number;
  history: readonly Sample[];
  /** How much of the past the roll covers, in ms. */
  windowMs: number;
  /** The note at the vertical middle of the roll. */
  center: number;
  target: number | null;
  tolerance: number;
  /** From 0 to 1, how far toward locking the target in. */
  progress: number;
  /** How long ago the target was locked in, in ms; null until it is. */
  lockedFor: number | null;
  /** Leave out movement that's only for show. */
  reducedMotion: boolean;
}

const COLORS = {
  label: '#8692ab',
  labelStrong: '#c9d3e8',
  target: '#3ddc84',
  blackKey: 'rgba(0,0,0,.22)',
  row: 'rgba(125,138,165,.12)',
  octave: 'rgba(125,138,165,.35)',
  tick: 'rgba(125,138,165,.5)',
  now: 'rgba(110,168,255,.25)',
  wobble: 'rgba(230,235,245,.1)',
  targetRow: 'rgba(61,220,132,.12)',
  targetBand: 'rgba(61,220,132,.3)',
  held: 'rgba(61,220,132,.35)',
  zone: 'rgba(61,220,132,.2)',
  zoneLit: 'rgba(61,220,132,.55)',
  check: '#0f1420',
  banner: 'rgba(15,20,32,.85)',
};
/** Room on the left of the roll for note names. */
const LABEL_WIDTH = 52;
/** Room on the right of your voice on the roll, for the arrow. */
const NOW_MARGIN = 40;
/** How long each part of a found note's celebration lasts, in ms. */
const FLASH_MS = 600;
const RIPPLE_MS = 700;
const POP_MS = 250;

// ---------- Piano roll ----------

/** How many semitones the roll shows: rows about 30px tall, 12 to 24 of them. */
export const rollRows = (height: number): number => clamp(Math.round(height / 30), 12, 24);

/** The whole note at a height on the roll. */
export function noteAtY(y: number, height: number, center: number): number {
  return Math.round(center + (height / 2 - y) / (height / rollRows(height)));
}

interface Roll {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  rowH: number;
  /** The y for a note (fractions between rows). */
  yOf: (note: number) => number;
  /** Where your voice is drawn, and the trail ends. */
  nowX: number;
}

export function drawRoll(canvas: HTMLCanvasElement, s: Scene): void {
  const { ctx, w, h } = prepare(canvas);
  const rowH = h / rollRows(h);
  const roll: Roll = { ctx, w, h, rowH, yOf: (note) => h / 2 - (note - s.center) * rowH, nowX: w - NOW_MARGIN };
  drawRows(roll, s.center);
  if (s.target !== null) drawTargetRow(roll, s.target, s);
  drawTrail(roll, s);
  drawVoiceOnRoll(roll, s);
  if (s.target !== null && s.lockedFor !== null) drawCelebration(roll, s.target, s.lockedFor, s.reducedMotion);
}

/** A row per semitone, named, darker for black keys, with a stronger line under each C. */
function drawRows({ ctx, w, h, rowH, yOf }: Roll, center: number): void {
  const half = h / rowH / 2;
  ctx.font = '12px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.lineWidth = 1;
  for (let note = Math.floor(center - half) - 1; note <= Math.ceil(center + half) + 1; note++) {
    const y = yOf(note);
    if (isBlackKey(note)) {
      ctx.fillStyle = COLORS.blackKey;
      ctx.fillRect(0, y - rowH / 2, w, rowH);
    }
    ctx.strokeStyle = COLORS.row;
    ctx.beginPath();
    ctx.moveTo(LABEL_WIDTH, y);
    ctx.lineTo(w, y);
    ctx.stroke();
    const isC = pitchClass(note) === 0;
    if (isC) {
      ctx.strokeStyle = COLORS.octave;
      ctx.beginPath();
      ctx.moveTo(0, y + rowH / 2);
      ctx.lineTo(w, y + rowH / 2);
      ctx.stroke();
    }
    ctx.fillStyle = isC ? COLORS.labelStrong : COLORS.label;
    ctx.fillText(noteName(note), 10, y);
  }
}

/** The target's row and tolerance band, filling from the left as you hold the note. */
function drawTargetRow({ ctx, w, rowH, yOf }: Roll, target: number, s: Scene): void {
  const y = yOf(target);
  const band = Math.max(3, (s.tolerance / 100) * rowH);
  ctx.fillStyle = COLORS.targetRow;
  ctx.fillRect(LABEL_WIDTH, y - rowH / 2, w, rowH);
  ctx.fillStyle = COLORS.targetBand;
  ctx.fillRect(LABEL_WIDTH, y - band, w, band * 2);
  if (s.progress > 0) {
    ctx.fillStyle = COLORS.held;
    ctx.fillRect(LABEL_WIDTH, y - rowH / 2, (w - LABEL_WIDTH) * s.progress, rowH);
  }
  // A bright flash across the row as the note is found, fading out
  if (s.lockedFor !== null && s.lockedFor < FLASH_MS) {
    ctx.fillStyle = `rgba(61,220,132,${String(0.6 * (1 - s.lockedFor / FLASH_MS))})`;
    ctx.fillRect(0, y - rowH / 2, w, rowH);
  }
  ctx.fillStyle = COLORS.target;
  ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.fillText(noteName(target), 10, y);
}

/**
 * Your voice over the last few seconds: what's heard (and judged) as a bold line,
 * coloured by its distance and fading with age, in a soft band as wide as your voice
 * swings either side of it. Across a moment's gap in the sound, the line carries on
 * faintly.
 */
function drawTrail({ ctx, h, yOf, nowX }: Roll, s: Scene): void {
  const xOf = (t: number): number => nowX - ((s.now - t) / s.windowMs) * (nowX - LABEL_WIDTH);

  // Stretches of unbroken singing: a silence or a jump to another note ends one.
  const runs: Sample[][] = [];
  let run: Sample[] = [];
  for (const p of s.history) {
    const before = run.at(-1)?.heard;
    if (p.heard === null || (before != null && Math.abs(p.heard - before) > MAX_JUMP)) {
      if (run.length > 1) runs.push(run);
      run = [];
    }
    if (p.heard !== null) run.push(p);
  }
  if (run.length > 1) runs.push(run);

  ctx.fillStyle = COLORS.wobble;
  for (const r of runs) {
    ctx.beginPath();
    for (const p of r) ctx.lineTo(xOf(p.t), yOf((p.heard ?? 0) + p.spread));
    for (const p of [...r].reverse()) ctx.lineTo(xOf(p.t), yOf((p.heard ?? 0) - p.spread));
    ctx.fill();
  }

  ctx.lineCap = 'round';
  ctx.lineWidth = 4;
  for (const r of runs) {
    for (let i = 1; i < r.length; i++) {
      const p = r[i - 1];
      const q = r[i];
      if (p?.heard == null || q?.heard == null) continue;
      const fade = (inGap(q) ? 0.3 : 1) * (0.3 + 0.7 * (1 - (s.now - q.t) / s.windowMs));
      ctx.strokeStyle = colorFor(centsOff(q.heard, s.target), s.tolerance, fade);
      ctx.beginPath();
      ctx.moveTo(xOf(p.t), yOf(p.heard));
      ctx.lineTo(xOf(q.t), yOf(q.heard));
      ctx.stroke();
    }
  }

  ctx.strokeStyle = COLORS.now;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(nowX, 0);
  ctx.lineTo(nowX, h);
  ctx.stroke();
}

function drawVoiceOnRoll({ ctx, h, yOf, nowX }: Roll, s: Scene): void {
  const last = s.history.at(-1);
  const note = last?.heard;
  if (note == null) return;
  const cents = centsOff(note, s.target);
  const color = colorFor(cents, s.tolerance, inGap(last) ? 0.45 : 1);
  const y = yOf(note);
  if (s.target !== null && !isInTune(cents, s.tolerance)) {
    const ty = clamp(yOf(s.target), 10, h - 10);
    drawArrow(ctx, nowX + 18, y, ty, color, true);
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillStyle = color;
    ctx.fillText(`${cents < 0 ? '↑' : '↓'} ${describeDistance(cents)}`, nowX - 14, (y + ty) / 2);
  }
  drawDot(ctx, nowX, y, 8, color);
}

/** A found note: rings spreading from the target where your voice is, and its name popping up. */
function drawCelebration({ ctx, w, h, yOf, nowX }: Roll, target: number, lockedFor: number, still: boolean): void {
  const y = yOf(target);
  if (!still) {
    ctx.lineWidth = 3;
    for (const delay of [0, 200]) {
      const t = (lockedFor - delay) / RIPPLE_MS;
      if (t <= 0 || t >= 1) continue;
      ctx.strokeStyle = `rgba(61,220,132,${String(1 - t)})`;
      ctx.beginPath();
      ctx.arc(nowX, y, 10 + 80 * t, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  const scale = still ? 1 : easeOutBack(Math.min(1, lockedFor / POP_MS));
  const label = `${noteName(target)} ✓`;
  const x = (LABEL_WIDTH + w) / 2;
  const by = h * 0.2;
  ctx.save();
  ctx.translate(x, by);
  ctx.scale(scale, scale);
  ctx.font = 'bold 44px system-ui, sans-serif';
  const width = ctx.measureText(label).width + 48;
  ctx.fillStyle = COLORS.banner;
  ctx.strokeStyle = COLORS.target;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(-width / 2, -36, width, 72, 36);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = COLORS.target;
  ctx.textAlign = 'center';
  ctx.fillText(label, 0, 2);
  ctx.restore();
}

/** Overshoots a little and settles: 0 to 1, for a pop. */
function easeOutBack(t: number): number {
  const c = 1.70158;
  return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2;
}

// ---------- Gauge ----------

interface Gauge {
  ctx: CanvasRenderingContext2D;
  h: number;
  /** The gauge's centre line, and its middle: the target. */
  cx: number;
  mid: number;
  half: number;
  /** The y for a distance from the target. */
  yOf: (cents: number) => number;
}

/**
 * Vertical: the target in the middle, higher is sharper. With a target the scale is
 * compressed so it reads 7 semitones off and 10 cents off alike; without, it is ±50¢.
 */
export function drawGauge(canvas: HTMLCanvasElement, s: Scene): void {
  const { ctx, w, h } = prepare(canvas);
  const mid = h / 2;
  const half = h / 2 - 22;
  const hasTarget = s.target !== null;
  const gauge: Gauge = {
    ctx,
    h,
    cx: Math.round(w * 0.42),
    mid,
    half,
    yOf: (cents) => mid - half * gaugeOffset(cents, hasTarget),
  };
  const note = s.history.at(-1)?.heard ?? null;
  const cents = note === null ? null : centsOff(note, s.target);
  drawTrack(gauge, s);
  drawZone(gauge, s, s.lockedFor !== null || (cents !== null && isInTune(cents, s.tolerance)));
  drawTicks(gauge, s.target);
  if (hasTarget && s.progress > 0) drawHoldRing(gauge, s.progress);
  if (cents !== null) drawVoiceOnGauge(gauge, cents, s.tolerance, inGap(s.history.at(-1)));
  if (s.lockedFor !== null) drawCheck(ctx, gauge.cx, mid);
}

/** The track, painted with the colour each distance gets. */
function drawTrack({ ctx, cx, mid, half, yOf }: Gauge, s: Scene): void {
  const top = mid - half;
  const span = s.target === null ? 50 : 1200;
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
}

/** The in-tune zone, lit up while you're in it. */
function drawZone({ ctx, cx, yOf }: Gauge, s: Scene, lit: boolean): void {
  const top = yOf(s.tolerance);
  ctx.fillStyle = lit ? COLORS.zoneLit : COLORS.zone;
  ctx.strokeStyle = COLORS.target;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(cx - 18, top, 36, Math.max(4, yOf(-s.tolerance) - top), 6);
  ctx.fill();
  ctx.stroke();
}

/** Semitones with a target, cents without; and which end is which. */
function drawTicks({ ctx, h, cx, mid, yOf }: Gauge, target: number | null): void {
  const ticks: [number, string][] =
    target === null
      ? [
          [10, '10¢'],
          [25, '25¢'],
          [50, '50¢'],
        ]
      : [
          [50, '½'],
          [100, '1'],
          [200, '2'],
          [300, '3'],
          [500, '5'],
          [700, '7'],
          [1200, '12'],
        ];
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.label;
  ctx.strokeStyle = COLORS.tick;
  ctx.lineWidth = 1;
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
  ctx.fillStyle = COLORS.labelStrong;
  ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.fillText(target === null ? '0' : noteName(target), cx + 22, mid);

  ctx.textAlign = 'center';
  ctx.font = '10px system-ui, sans-serif';
  ctx.fillStyle = COLORS.label;
  ctx.fillText(target === null ? 'SHARP' : 'TOO HIGH', cx, 10);
  ctx.fillText(target === null ? 'FLAT' : 'TOO LOW', cx, h - 10);
}

/** A ring round the target that closes as you hold the note. */
function drawHoldRing({ ctx, cx, mid }: Gauge, progress: number): void {
  ctx.strokeStyle = COLORS.target;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, mid, 24, -Math.PI / 2, -Math.PI / 2 + progress * Math.PI * 2);
  ctx.stroke();
}

/** Your voice, with an arrow pointing the way to go. */
/** Your voice as a ball, with an arrow toward the target; dimmed while it's briefly unheard. */
function drawVoiceOnGauge({ ctx, cx, mid, yOf }: Gauge, cents: number, tolerance: number, faint: boolean): void {
  const y = yOf(cents);
  const color = colorFor(cents, tolerance, faint ? 0.45 : 1);
  if (!isInTune(cents, tolerance)) drawArrow(ctx, cx - 30, y, mid + Math.sign(cents) * 10, color, false);
  drawDot(ctx, cx, y, 11, color);
}

// ---------- Shared ----------

/** Sizes a canvas to its element at the screen's pixel density, and clears it. */
function prepare(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } {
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
  return { ctx, w, h };
}

/** A vertical arrow from `from` to `to`. */
function drawArrow(
  ctx: CanvasRenderingContext2D,
  x: number,
  from: number,
  to: number,
  color: string,
  dashed: boolean,
): void {
  const dir = Math.sign(to - from);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2;
  ctx.setLineDash(dashed ? [5, 5] : []);
  ctx.beginPath();
  ctx.moveTo(x, from);
  ctx.lineTo(x, to - dir * 8);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(x, to);
  ctx.lineTo(x - 6, to - dir * 10);
  ctx.lineTo(x + 6, to - dir * 10);
  ctx.closePath();
  ctx.fill();
}

function drawDot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 16;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
}

function drawCheck(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.fillStyle = COLORS.check;
  ctx.font = 'bold 16px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('✓', x, y + 1);
}
