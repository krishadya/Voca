import { useEffect, useRef } from 'react'
import { judgeVoice } from '../../shared/voice-check'
import { RecordingController } from './recording-controller'
import { AUDIO_LEVEL_EVENT, watchAudioLevel } from './audio-level'

interface AudioRecorderProps {
  listening: boolean
  sessionId: number
}

function preferredMimeType(): string | undefined {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']
  return candidates.find((type) => MediaRecorder.isTypeSupported(type))
}

/** Loudness of the current recording, used to tell speech from silence. */
let heard: { frames: number[]; frameMs: number } = { frames: [], frameMs: 0 }

/** Runs the waveform meter for as long as the microphone stream is live. */
function meter(stream: MediaStream): MediaStream {
  const recording: typeof heard = { frames: [], frameMs: 0 }
  heard = recording
  const stop = watchAudioLevel(stream, (level, rms, frameMs) => {
    recording.frames.push(rms)
    recording.frameMs = frameMs
    window.voca.reportAudioLevel(level)
    window.dispatchEvent(new CustomEvent(AUDIO_LEVEL_EVENT, { detail: level }))
  })
  const [track] = stream.getAudioTracks()
  if (!track) return stream
  const stopTrack = track.stop.bind(track)
  // The recording controller ends every session by stopping its tracks.
  track.stop = () => { stop(); stopTrack() }
  track.addEventListener('ended', stop, { once: true })
  return stream
}

export function AudioRecorder({ listening, sessionId }: AudioRecorderProps): null {
  const controllerRef = useRef<RecordingController | null>(null)

  // Register teardown before the state effect so React StrictMode remounts
  // create a fresh controller without leaving a pending microphone request.
  useEffect(() => () => {
    controllerRef.current?.dispose()
    controllerRef.current = null
  }, [])

  useEffect(() => {
    controllerRef.current ??= new RecordingController({
      acquireStream: () => navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false
      }).then(meter),
      createRecorder: (stream) => {
        const mimeType = preferredMimeType()
        return new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
      },
      now: () => performance.now(),
      onComplete: (payload) => window.voca.transcribeRecording({
        ...payload, voice: judgeVoice(heard.frames, heard.frameMs)
      }),
      onError: (id, category) => window.voca.reportRecordingError({ sessionId: id, message: category }),
      onDiscard: (id) => window.voca.discardRecording(id),
      onDiagnostic: (event) => {
        if (import.meta.env.DEV) window.voca.reportRecordingDiagnostic(event)
      }
    })
    controllerRef.current.update(listening, sessionId)
  }, [listening, sessionId])

  return null
}
