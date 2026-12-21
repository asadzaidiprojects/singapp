# Pitch Mirror

When you sing, it's hard to hear whether you're on the note. Pitch Mirror listens and shows
you: how far off you are, which way to go, and when you've got it.

**Live:** https://asadzaidiprojects.github.io/singapp/

Pick a target note and start singing anywhere, even on the wrong note. Slide your voice up or
down until everything turns green, then hold it for a second to lock it in. Your voice never
leaves your device: the page analyses the microphone itself and makes no network requests.

| Do this                | It does                                                                 |
| ---------------------- | ----------------------------------------------------------------------- |
| **Start singing**      | Asks for the microphone and starts listening                            |
| Target list            | Picks the note to find, or **Free** to measure against the nearest note |
| **🎲 New note**        | A random target in your voice's range                                   |
| **▶ Hear it**          | Plays the target, if you want to hear it first                          |
| Voice                  | Low (E2–C4), Medium (C3–G4) or High (G3–D5), for random notes           |
| Tolerance              | How close counts as in tune: ±5¢ to ±50¢ (100¢ is a semitone)           |
| Click a piano-roll row | Makes that note the target; click it again for Free                     |

On a computer: **N** picks a new note and **space** plays the target.

**What you see while you adjust:**

- **The gauge**, beside the piano roll: the target in the middle, your voice as a ball, and an
  arrow pointing the way to go. Its scale is compressed, so it reads both 7 semitones off and
  10¢ off.
- **The piano roll:** your pitch over the last 8 seconds as a line across the notes, with a
  dashed arrow from your voice to the target, labelled with the distance.
- **Colour:** green inside the tolerance, then yellow, amber and red by three semitones off.
- **Advice:** "3.0 semitones low — go up ↑", and whether your last third of a second was
  "Getting closer" or "Moving away".
- **Locking in:** a second in tune fills the bar under the advice. Out of tune drains it twice
  as fast, so sliding through the note doesn't count. Then "Nailed it! ✓ Found it in 4.2 s".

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
  main.ts      UI: microphone, controls, keyboard, the readout, each frame
  draw.ts      The piano roll and the gauge, on canvas
  pitch.ts     YIN pitch detection, loudness, smoothing
  tuning.ts    Pure rules: distance, colour, advice, the gauge's scale, locking in
  music.ts     Notes, names and frequencies
tests/
  unit/        Vitest: pitch detection on synthetic voices, tuning rules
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
