# Pitch Mirror

When you sing, it's hard to hear whether you're on the note. Pitch Mirror shows you, and
shows you which way to go until you are.

**Live:** https://asadzaidiprojects.github.io/singapp/

It does one thing: help you find a note with your voice. Sing any note, even the wrong one. A
dot shows where your voice is against a green band for the target: above it is too high,
below it too low, and an arrow points the way. Slide until the dot turns green, hold it for a
second, and it's found. Then **Next note** (or **N**).

There is nothing to read while singing: no numbers, just "Go up ↑", "Up a little ↑",
"Hold it…" and "Got it ✓". The target is never played to you: you find it by sight alone.
The one setting is **Voice** (Low E2–C4, Medium C3–G4, High G3–D5), which picks notes in a
range you can sing.

Your voice never leaves your device: the page analyses the microphone itself and makes no
network requests.

- **The view** keeps the target fixed in the middle. Its scale is compressed, so it shows 7
  semitones off and 10¢ off alike (100¢ is a semitone): a semitone takes about 40% of each
  half, and an octave reaches the edge.
- **Colour** is green within 15¢, then yellow, amber and red by three semitones off.
- **Holding** fills the band from the left. Time off the note drains it twice as fast, so
  sliding through the note doesn't count.

## How it works

- **Pitch detection:** the YIN algorithm (de Cheveigné and Kawahara, 2002) on each 2048-sample
  frame. It compares the sound with itself shifted by each possible period, takes the first
  shift where it nearly repeats, and fits a parabola for a period between samples. It finds
  70–1100 Hz (a bass's low E to above a soprano's high C) to within a cent, and doesn't jump
  an octave when an overtone is louder than the note.
- **Steadying the line:** a median of the last five readings removes one-off jumps, and a gap of
  up to three silent frames keeps the last pitch, so the line doesn't break at every breath.
  Quiet frames (RMS under 0.01) count as silence.
- **The microphone** is opened without echo cancellation, noise suppression or automatic gain:
  they're made for speech, and bend or mute a held note.

```
src/
  main.ts      UI: microphone, controls, the advice, each frame
  draw.ts      The view, on canvas
  pitch.ts     YIN pitch detection, loudness, smoothing
  tuning.ts    Pure rules: distance, colour, advice, the view's scale, holding a note
  music.ts     Note names and frequencies
tests/
  unit/        Vitest: pitch detection on synthetic voices, the rules, notes
  e2e/         Playwright: the built app, singing into a fake microphone
```

## Development

Needs Node 24 and pnpm (`corepack enable`).

```sh
pnpm install
pnpm dev          # http://localhost:5173
pnpm check        # everything CI runs: types, lint, unit, build, end-to-end
```

| Script           | Runs                                                       |
| ---------------- | ---------------------------------------------------------- |
| `pnpm typecheck` | `tsc` (strict) for the app and the tests                   |
| `pnpm lint`      | ESLint (typescript-eslint strict, type-aware) and Prettier |
| `pnpm format`    | Prettier, writing fixes                                    |
| `pnpm test`      | Vitest unit tests                                          |
| `pnpm test:e2e`  | Playwright on the production build                         |
| `pnpm build`     | Type check, then build to `dist/`                          |

The end-to-end tests replace the microphone with an oscillator the test tunes, so they can
sing a wrong note, slide to the target and hold it. They run in desktop Chromium, an emulated
Pixel 7 and Firefox. Each test fails on any console error, including a Content Security Policy
violation, and one runs axe for WCAG 2.1 AA.
Firefox only runs Web Audio with an audio output device, so CI starts PulseAudio to give the
runner one.

## Deployment and security

Pushing to `main` runs CI. Only if everything passes does it build and deploy to GitHub
Pages. Pull requests run the same checks.

- **Content Security Policy:** only the app's own files can load, and it can't make network
  requests (`connect-src 'none'`). No inline scripts or styles. It's set in a `<meta>` tag
  at build time because GitHub Pages can't send headers.
- **No `innerHTML`:** all text goes in through `textContent`.
- **Dependencies:** none at runtime. `pnpm audit` runs in CI, and Dependabot updates
  packages and Actions weekly.
- **CI:** CodeQL scans the code and workflows. Every Action is pinned to a commit SHA, and
  workflow tokens are read-only by default.
