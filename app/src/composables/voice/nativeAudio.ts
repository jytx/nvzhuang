export interface NativeAudioBridge {
  supportsDuplex: () => boolean
  startCapture: (sessionId: string) => void
  stopCapture: () => void
  beginPlayback: (playbackId: string) => void
  pushPlayback: (playbackId: string, pcm: string) => void
  endPlayback: (playbackId: string) => void
  clearPlayback: () => void
  dispose: () => void
}
export interface NativeAudioEvent {
  type: string
  sessionId?: string
  playbackId?: string
  pcm?: string
  rms?: number
  peak?: number
  mouthShape?: PlaybackMouthShape
  framePosition?: number
  code?: string
}
export type PlaybackMouthShape = 'closed' | 'small' | 'wide' | 'round'
interface NativeAudioMessagePort {
  postMessage: (message: string) => void
  onmessage: ((event: MessageEvent<string>) => void) | null
}
let sequence = 0
let messagePort: NativeAudioMessagePort | undefined
let messageBridge: NativeAudioBridge | undefined
let messageDispatch: ((data: string) => void) | undefined
const NATIVE_AUDIO_EVENT_TYPES = new Set([
  'capture.started',
  'capture.frame',
  'capture.error',
  'playback.level',
  'playback.complete',
  'playback.error',
])
function boundedString(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength
}
export function audioGeneration(prefix: string) {
  return `${prefix}-${Date.now()}-${++sequence}`
}
function releaseMessagePortAdapter() {
  if (messagePort)
    messagePort.onmessage = null
  if (typeof window !== 'undefined') {
    const host = window as Window & { __companionAudioDispatch?: (data: string) => void }
    if (host.__companionAudioDispatch === messageDispatch)
      delete host.__companionAudioDispatch
  }
  messagePort = undefined
  messageBridge = undefined
  messageDispatch = undefined
}
export function getNativeAudioBridge(): NativeAudioBridge | undefined {
  if (typeof window === 'undefined')
    return undefined
  const host = window as Window & { CompanionAudio?: NativeAudioBridge, CompanionAudioNative?: NativeAudioMessagePort, __companionAudioDispatch?: (data: string) => void }
  const bridge = host.CompanionAudio
  try {
    if (bridge?.supportsDuplex()) {
      releaseMessagePortAdapter()
      return bridge
    }
  }
  catch { /* Fall through to the Android message port adapter. */ }
  const port = host.CompanionAudioNative
  if (!port || typeof port.postMessage !== 'function') {
    releaseMessagePortAdapter()
    return undefined
  }
  if (messagePort === port && messageBridge)
    return messageBridge
  releaseMessagePortAdapter()
  const post = (type: string, detail: Record<string, string> = {}) => port.postMessage(JSON.stringify({ type, ...detail }))
  const dispatch = (data: string) => {
    if (typeof data !== 'string' || data.length > 96 * 1024)
      return
    try {
      const detail: unknown = JSON.parse(data)
      if (detail && typeof detail === 'object' && 'type' in detail && typeof detail.type === 'string')
        window.dispatchEvent(new CustomEvent('companion-audio', { detail }))
    }
    catch { /* Ignore malformed native events. */ }
  }
  port.onmessage = ({ data }) => dispatch(data)
  messageDispatch = dispatch
  host.__companionAudioDispatch = dispatch
  messagePort = port
  messageBridge = {
    supportsDuplex: () => true,
    startCapture: sessionId => post('startCapture', { id: sessionId }),
    stopCapture: () => post('stopCapture', { id: audioGeneration('stop') }),
    beginPlayback: playbackId => post('beginPlayback', { id: playbackId }),
    pushPlayback: (playbackId, pcm) => post('pushPlayback', { id: playbackId, pcm }),
    endPlayback: playbackId => post('endPlayback', { id: playbackId }),
    clearPlayback: () => post('clearPlayback', { id: audioGeneration('clear') }),
    dispose: () => post('dispose', { id: audioGeneration('dispose') }),
  }
  return messageBridge
}
export function listenNativeAudio(handler: (event: NativeAudioEvent) => void) {
  const listener = (event: Event) => {
    const detail: unknown = (event as CustomEvent).detail
    if (!detail || typeof detail !== 'object' || !('type' in detail) || typeof detail.type !== 'string')
      return
    const value = detail as Record<string, unknown>
    if (!NATIVE_AUDIO_EVENT_TYPES.has(value.type as string))
      return
    if (['sessionId', 'playbackId', 'pcm', 'code'].some(key => value[key] !== undefined && typeof value[key] !== 'string'))
      return
    if (['rms', 'peak'].some((key) => {
      const numeric = value[key]
      return numeric !== undefined && (typeof numeric !== 'number' || !Number.isFinite(numeric) || numeric < 0 || numeric > 1)
    })) {
      return
    }
    if (value.mouthShape !== undefined && !['closed', 'small', 'wide', 'round'].includes(value.mouthShape as string))
      return
    if (value.framePosition !== undefined
      && (typeof value.framePosition !== 'number' || !Number.isSafeInteger(value.framePosition) || value.framePosition < 0)) {
      return
    }
    const validPayload = value.type === 'capture.started'
      ? boundedString(value.sessionId, 100)
      : value.type === 'capture.frame'
        ? boundedString(value.sessionId, 100) && boundedString(value.pcm, 856)
        && value.pcm.length === 856 && typeof value.rms === 'number' && typeof value.peak === 'number'
        : value.type === 'capture.error'
          ? boundedString(value.sessionId, 100) && boundedString(value.code, 100)
          : value.type === 'playback.level'
            ? boundedString(value.playbackId, 100) && typeof value.rms === 'number'
            && typeof value.peak === 'number' && typeof value.framePosition === 'number'
            : value.type === 'playback.complete'
              ? boundedString(value.playbackId, 100)
              : boundedString(value.playbackId, 100) && boundedString(value.code, 100)
    if (!validPayload) {
      return
    }
    handler(value as unknown as NativeAudioEvent)
  }
  window.addEventListener('companion-audio', listener)
  return () => window.removeEventListener('companion-audio', listener)
}
export function pcmToBase64(pcm: ArrayBuffer) {
  const bytes = new Uint8Array(pcm)
  let output = ''
  for (let index = 0; index < bytes.length; index += 8192)
    output += String.fromCharCode(...bytes.subarray(index, index + 8192))
  return btoa(output)
}
export function pcmFromBase64(value: string) {
  if (value.length !== 856 || !/^[A-Z\d+/]+={0,2}$/i.test(value))
    throw new Error('invalid_audio_frame')
  const decoded = atob(value)
  if (decoded.length !== 640)
    throw new Error('invalid_audio_frame')
  return Uint8Array.from(decoded, character => character.charCodeAt(0)).buffer
}
