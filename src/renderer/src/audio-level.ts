/** Dispatched on the recorder window, for Vo during setup. */
export const AUDIO_LEVEL_EVENT = 'voca-audio-level'

const BUFFER_SIZE = 2048

/**
 * Reports loudness (0 to 1) for the waveform. Uses audio callbacks because
 * timers in the hidden recorder window are throttled. Only the level leaves here.
 */
export function watchAudioLevel(stream: MediaStream, onLevel: (level: number, rms: number, frameMs: number) => void): () => void {
  try {
    const context = new AudioContext()
    const source = context.createMediaStreamSource(stream)
    const meter = context.createScriptProcessor(BUFFER_SIZE, 1, 1)
    meter.onaudioprocess = (event) => {
      const samples = event.inputBuffer.getChannelData(0)
      let sum = 0
      for (const sample of samples) sum += sample * sample
      const rms = Math.sqrt(sum / samples.length)
      onLevel(levelFromRms(rms), rms, (samples.length / context.sampleRate) * 1000)
    }
    source.connect(meter)
    meter.connect(context.destination) // Required for callbacks; its output stays silent.
    return () => {
      meter.onaudioprocess = null
      source.disconnect()
      meter.disconnect()
      void context.close().catch(() => {})
    }
  } catch {
    return () => {} // The meter is decoration; recording continues without it.
  }
}

/** Maps speech loudness (about -55 to -15 dB) to 0..1. */
export function levelFromRms(rms: number): number {
  if (!(rms > 0)) return 0
  return Math.min(1, Math.max(0, (20 * Math.log10(rms) + 55) / 40))
}
