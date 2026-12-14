import { MAX_PLAYER_SECONDS, OUTPUT_RATE } from './voiceProtocol'
import { audioGeneration, getNativeAudioBridge, listenNativeAudio, pcmToBase64 } from './nativeAudio'
import type { NativeAudioBridge, PlaybackMouthShape } from './nativeAudio'
import { classifyPlaybackMouthShape } from './playbackMouthShape'

export function useStreamingPlayer(onComplete: (turn: string) => void, onLevel: (rms: number, mouthShape?: PlaybackMouthShape) => void = () => {}, onError: (code: string) => void = () => {}) {
  let context: AudioContext | undefined
  let nativeBridge: NativeAudioBridge | undefined
  let releaseNative: (() => void) | undefined
  let playbackId = ''
  let turn = ''
  let epoch = 0
  let nextTime = 0
  let ended = false
  let bytes = 0
  let outputDeviceId = ''
  let nativeLevel = 0
  let nativeMouthShape: PlaybackMouthShape | undefined
  let lastNativeFramePosition = -1
  let nativeLevelTimer: ReturnType<typeof setTimeout> | undefined
  const sources = new Set<AudioBufferSourceNode>()
  function stopNativeLevelTimer() {
    if (nativeLevelTimer !== undefined) {
      clearTimeout(nativeLevelTimer)
      nativeLevelTimer = undefined
    }
  }
  function closeNativeLevel() {
    stopNativeLevelTimer()
    nativeLevel = 0
    nativeMouthShape = undefined
    onLevel(0)
  }
  function fadeNativeLevel(levelEpoch: number, levelPlaybackId: string) {
    if (levelEpoch !== epoch || levelPlaybackId !== playbackId)
      return
    nativeLevel *= 0.55
    if (nativeLevel < 0.01) {
      closeNativeLevel()
      return
    }
    if (nativeMouthShape)
      onLevel(nativeLevel, nativeMouthShape)
    else
      onLevel(nativeLevel)
    nativeLevelTimer = setTimeout(() => fadeNativeLevel(levelEpoch, levelPlaybackId), 40)
  }
  function updateNativeLevel(rms: number, mouthShape?: PlaybackMouthShape) {
    stopNativeLevelTimer()
    const coefficient = rms >= nativeLevel ? 0.7 : 0.3
    nativeLevel += (rms - nativeLevel) * coefficient
    nativeMouthShape = mouthShape
    if (mouthShape)
      onLevel(nativeLevel, mouthShape)
    else
      onLevel(nativeLevel)
    const levelEpoch = epoch
    const levelPlaybackId = playbackId
    nativeLevelTimer = setTimeout(() => fadeNativeLevel(levelEpoch, levelPlaybackId), 120)
  }
  function clear() {
    epoch++
    try {
      nativeBridge?.clearPlayback()
    }
    catch { /* Local cleanup must survive a detached native bridge. */ }
    playbackId = ''
    lastNativeFramePosition = -1
    for (const source of sources) {
      source.onended = null
      try {
        source.stop()
      }
      catch { /* Continue releasing the remaining sources. */ }
      try {
        source.disconnect()
      }
      catch { /* Continue releasing the remaining sources. */ }
    }
    sources.clear()
    nextTime = 0
    ended = false
    bytes = 0
    turn = ''
    closeNativeLevel()
  }
  async function prepare() {
    releaseNative?.()
    releaseNative = undefined
    const nextNativeBridge = getNativeAudioBridge()
    const outputModeChanged = nativeBridge !== nextNativeBridge
    if (outputModeChanged && (nativeBridge || turn || playbackId || sources.size))
      clear()
    nativeBridge = nextNativeBridge
    if (nativeBridge) {
      releaseNative = listenNativeAudio((event) => {
        if (!playbackId || event.playbackId !== playbackId)
          return
        if (event.type === 'playback.complete' && ended && turn) {
          const completed = turn
          playbackId = turn = ''
          closeNativeLevel()
          onComplete(completed)
        }
        else if (event.type === 'playback.level' && typeof event.rms === 'number' && typeof event.peak === 'number' && typeof event.framePosition === 'number') {
          const terminalZero = event.rms === 0 && event.peak === 0
          if (terminalZero) {
            lastNativeFramePosition = Math.max(lastNativeFramePosition, event.framePosition)
            closeNativeLevel()
            return
          }
          if (event.framePosition <= lastNativeFramePosition) {
            return
          }
          lastNativeFramePosition = event.framePosition
          updateNativeLevel(Math.max(event.rms, event.peak * 0.25), event.mouthShape)
        }
        else if (event.type === 'playback.error') {
          clear()
          onError(event.code || 'invalid_audio_frame')
        }
      })
      return
    }
    if (!context || context.state === 'closed')
      context = new AudioContext()
    const selectable = context as AudioContext & { setSinkId?: (sinkId: string) => Promise<void> }
    if (outputDeviceId && selectable.setSinkId)
      await selectable.setSinkId(outputDeviceId)
    await context.resume()
  }
  async function setOutputDevice(deviceId: string) {
    outputDeviceId = deviceId
    if (!context || context.state === 'closed')
      return
    const selectable = context as AudioContext & { setSinkId?: (sinkId: string) => Promise<void> }
    if (deviceId && !selectable.setSinkId)
      throw new Error('output_device_not_supported')
    if (selectable.setSinkId)
      await selectable.setSinkId(deviceId)
  }
  function begin(id: string, rate = OUTPUT_RATE, channels = 1) {
    if (!id || rate !== OUTPUT_RATE || channels !== 1)
      throw new Error('invalid_audio_frame')
    clear()
    turn = id
    if (nativeBridge) {
      playbackId = audioGeneration('playback')
      try {
        nativeBridge.beginPlayback(playbackId)
      }
      catch (error) {
        clear()
        throw error
      }
    }
  }
  function completeIfDrained() {
    if (ended && !sources.size && turn) {
      const completed = turn
      turn = ''
      onLevel(0)
      onComplete(completed)
    }
  }
  function push(id: string, pcm: ArrayBuffer) {
    if (id !== turn || !turn || ended)
      return false
    if ((!nativeBridge && (!context || context.state !== 'running')) || !pcm.byteLength || pcm.byteLength % 2 || pcm.byteLength > 256 * 1024)
      throw new Error('invalid_audio_frame')
    if (nativeBridge) {
      if (pcm.byteLength > 64 * 1024 || bytes + pcm.byteLength > 32 * 1024 * 1024)
        throw new Error('audio_backpressure')
      try {
        nativeBridge.pushPlayback(playbackId, pcmToBase64(pcm))
      }
      catch (error) {
        clear()
        throw error
      }
      bytes += pcm.byteLength
      return true
    }
    if (!context)
      throw new Error('invalid_audio_frame')
    const duration = pcm.byteLength / 2 / OUTPUT_RATE
    if (Math.max(0, nextTime - context.currentTime) + duration > MAX_PLAYER_SECONDS || bytes + pcm.byteLength > 32 * 1024 * 1024)
      throw new Error('audio_backpressure')
    const buffer = context.createBuffer(1, pcm.byteLength / 2, OUTPUT_RATE)
    const output = buffer.getChannelData(0)
    const view = new DataView(pcm)
    let squared = 0
    for (let i = 0; i < output.length; i++) {
      output[i] = view.getInt16(i * 2, true) / 32768
      squared += output[i] * output[i]
    }
    const source = context.createBufferSource()
    source.buffer = buffer
    const generation = epoch
    source.onended = () => {
      source.onended = null
      try {
        source.disconnect()
      }
      catch { /* Completion must survive a detached output node. */ }
      sources.delete(source)
      if (generation === epoch)
        completeIfDrained()
    }
    const startAt = Math.max(nextTime, context.currentTime + (sources.size ? 0 : 0.08))
    try {
      source.connect(context.destination)
      sources.add(source)
      source.start(startAt)
    }
    catch (error) {
      source.onended = null
      sources.delete(source)
      try {
        source.disconnect()
      }
      catch { /* Preserve the original scheduling failure. */ }
      throw error
    }
    bytes += pcm.byteLength
    nextTime = startAt + duration
    const level = Math.sqrt(squared / output.length)
    const mouthShape = classifyPlaybackMouthShape(output, OUTPUT_RATE)
    if (mouthShape === 'closed' && level > 0)
      onLevel(level)
    else
      onLevel(level, mouthShape)
    return true
  }
  function end(id: string) {
    if (turn === id) {
      ended = true
      if (nativeBridge) {
        try {
          nativeBridge.endPlayback(playbackId)
        }
        catch (error) {
          clear()
          throw error
        }
      }
      else {
        completeIfDrained()
      }
    }
  }
  function dispose() {
    clear()
    if (context && context.state !== 'closed') {
      try {
        void context.close().catch(() => {})
      }
      catch { /* The rest of disposal must still complete. */ }
    }
    context = undefined
    releaseNative?.()
    releaseNative = undefined
    nativeBridge = undefined
  }
  return { prepare, setOutputDevice, begin, push, end, clear, dispose }
}
