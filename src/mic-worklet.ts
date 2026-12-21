// Runs on the audio thread: passes every microphone sample to the page, in small
// batches. Unlike an AnalyserNode read once a screen frame, nothing is skipped and
// the timing is the sound's own, so the page can read the pitch at even intervals.

import { MIC_PROCESSOR, type MicSamples } from './mic-protocol';

/** Samples per message: about 5 ms at 48 kHz, so the page hears you promptly. */
const BATCH_SIZE = 256;
/**
 * A block of silence. With nothing sounding, some browsers (Firefox) hand over no
 * channels at all; passing on silence instead keeps the page's sense of time going.
 */
const SILENCE = new Float32Array(128);

class MicProcessor extends AudioWorkletProcessor {
  private batch: MicSamples = new Float32Array(BATCH_SIZE);
  private length = 0;

  process(inputs: Float32Array[][]): boolean {
    for (const x of inputs[0]?.[0] ?? SILENCE) {
      this.batch[this.length++] = x;
      if (this.length === BATCH_SIZE) {
        this.port.postMessage(this.batch, [this.batch.buffer]);
        this.batch = new Float32Array(BATCH_SIZE);
        this.length = 0;
      }
    }
    return true;
  }
}

registerProcessor(MIC_PROCESSOR, MicProcessor);
