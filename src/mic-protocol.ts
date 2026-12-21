// What passes between the page and the microphone worklet on the audio thread.

export const MIC_PROCESSOR = 'pitch-mirror-mic';

/** Worklet -> page: the microphone's latest samples, mono, in order and without gaps. */
export type MicSamples = Float32Array<ArrayBuffer>;
