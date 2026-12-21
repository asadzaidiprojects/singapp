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
| **▶ Hear it**          | Plays the target; it stops listening meanwhile, so the tone can't count |
| Voice                  | Low (E2–C4), Medium (C3–G4) or High (G3–D5), for random notes           |
| Auto next              | After a note is found, moves on to a new one by itself (on by default)  |
| Accuracy               | How close counts as in tune: Easy ±40¢, Normal ±25¢, Strict ±10¢        |
| Click a piano-roll row | Makes that note the target; click it again for Free                     |

On a computer: **N** picks a new note and **space** plays the target.

**What you see while you adjust:**

- **The gauge**, beside the piano roll: the target in the middle, your voice as a ball, and an
  arrow pointing the way to go. Its scale is compressed, so it reads both 7 semitones off and
  10¢ off.
- **The piano roll:** your pitch over the last 8 seconds across the notes, with a dashed arrow
  from your voice to the target, labelled with the distance. The bold line is what a listener
  hears, and what's judged (see below). The soft band around it is as wide as your voice swings
  either side: vibrato and wobble. If the app loses you for a moment, the line carries on
  faintly and the ball dims, rather than vanishing.
- **Colour:** green within the accuracy level, then yellow, amber and red by three semitones off.
- **Advice:** "3.0 semitones low — go up ↑", and whether your last third of a second was
  "Getting closer" or "Moving away".
- **Locking in:** a second in tune fills the bar under the advice. Out of tune drains it twice
  as fast, so sliding through the note doesn't count. Then "Nailed it! ✓ Found it in 4.2 s":
  the note pops up on the roll, rings spread from your voice, and the row flashes. With
  **Auto next** on, a new note comes up 1.5 s later; the New note button fills as it comes, and
  pressing it skips the wait. With reduced motion, the pop, rings and bounce are left out.

**How close is close enough?** People don't notice that a voice is out of tune until it's
about 50¢ off (half a semitone); trained ears hear 10–20¢. Easy stops at ±40¢ because, with
no target, you're measured against the nearest note, which is never more than 50¢ away.

## How it works

- **Listening:** an `AudioWorklet` passes every microphone sample to the page, and the pitch is
  read every 16 ms of sound, from the last 2048 samples. Readings are evenly spaced and stamped
  with when they were sung, however busy the page is. (Reading an `AnalyserNode` once a screen
  frame, as before, skipped sound and spaced readings unevenly.)
- **Pitch detection:** the YIN algorithm (de Cheveigné and Kawahara, 2002). It compares the
  sound with itself shifted by each possible period, takes the first shift where it nearly
  repeats, and fits a parabola for a period between samples. It finds 70–1100 Hz (a bass's low
  E to above a soprano's high C) to within a cent, and doesn't jump an octave when an overtone
  is louder than the note. When no period is clear enough (a breathy moment), it still takes
  the clearest one within a semitone of where your voice just was, if that's fairly periodic:
  the idea behind pYIN (Mauch and Dixon, 2014), which weighs several candidates rather than
  trusting one threshold.
- **What's heard, not each instant:** a held note wobbles, and vibrato swings it as much as a
  semitone either way, 4–7 times a second. Listeners hear the centre of that, so everything
  that judges you (colour, advice, the gauge, holding, the score) uses it, found in three steps
  (`src/track.ts`):
  1. A median of the last five readings removes one-off misreadings, such as an octave.
  2. A Hann-weighted average of the last 500 ms of readings evens out the vibrato. Readings
     fade in and out of it rather than stepping it every reading.
  3. A [1€ filter](https://cristal.univ-lille.fr/~casiez/1euro) (Casiez, Roussel and Vogel, 2012) steadies what's left of a held note, while letting a deliberate move through.

  It follows a slide about 250 ms behind, and a jump of more than 1.5 semitones at once.

- **Moments without a note:** up to 250 ms unheard counts as the same note. What's heard is
  held, the average pauses and carries on where it was, and holding the note pauses rather than
  draining. Longer is silence. A sound starts counting above an RMS of 0.01 and stops below
  0.006, so a note's fading end doesn't flicker on and off.
- **Hear it** stops the app listening while the target plays and for 300 ms after, as its
  echo dies away: with echo cancellation off, the microphone hears the speaker.
- **Readable numbers:** colours, the gauge and the roll move every frame, but words and numbers
  change at most five times a second, straight away when the state changes (say, into tune).
- **The microphone** is opened without echo cancellation, noise suppression or automatic gain:
  they're made for speech, and bend or mute a held note.

```
src/
  main.ts         UI: microphone, controls, keyboard, each reading, each frame
  mic-worklet.ts  Runs on the audio thread; passes every microphone sample to the page
  mic-protocol.ts What passes between the two
  draw.ts         The piano roll and the gauge, on canvas
  pitch.ts        YIN pitch detection, loudness, cutting sound into even windows
  track.ts        Following a voice: misreadings removed, wobble evened out, gaps bridged
  tuning.ts       Pure rules: distance, colour, advice, the gauge's scale, locking in
  music.ts        Notes, names and frequencies
tests/
  unit/           Vitest: pitch detection on synthetic voices, the tracker, tuning rules
  e2e/            Playwright: the built app, singing into a fake microphone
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
