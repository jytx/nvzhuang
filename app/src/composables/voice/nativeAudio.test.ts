import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { supportsDuplexCapture, usePcmCapture } from './usePcmCapture'
import { useStreamingPlayer } from './useStreamingPlayer'
import { getNativeAudioBridge, listenNativeAudio, pcmFromBase64, pcmToBase64 } from './nativeAudio'
import type { NativeAudioBridge, NativeAudioEvent } from './nativeAudio'

function createBridge() {
  return {
    supportsDuplex: vi.fn(() => true),
    startCapture: vi.fn(),
    stopCapture: vi.fn(),
    beginPlayback: vi.fn(),
    pushPlayback: vi.fn(),
    endPlayback: vi.fn(),
    clearPlayback: vi.fn(),
    dispose: vi.fn(),
  } satisfies NativeAudioBridge
}
type MockNativeAudioBridge = ReturnType<typeof createBridge>

function emit(event: NativeAudioEvent) {
  window.dispatchEvent(new CustomEvent('companion-audio', { detail: event }))
}

function frameBase64() {
  const frame = Uint8Array.from({ length: 640 }, (_, index) => index % 256)
  let binary = ''
  for (const byte of frame)
    binary += String.fromCharCode(byte)
  return btoa(binary)
}

const originalBridge = Object.getOwnPropertyDescriptor(window, 'CompanionAudio')
const originalPort = Object.getOwnPropertyDescriptor(window, 'CompanionAudioNative')

function setBridge(bridge?: NativeAudioBridge) {
  if (bridge)
    Object.defineProperty(window, 'CompanionAudio', { configurable: true, writable: true, value: bridge })
  else
    Reflect.deleteProperty(window, 'CompanionAudio')
}

beforeEach(() => {
  vi.useRealTimers()
  setBridge(createBridge())
})

afterEach(() => {
  vi.useRealTimers()
  if (originalBridge)
    Object.defineProperty(window, 'CompanionAudio', originalBridge)
  else
    Reflect.deleteProperty(window, 'CompanionAudio')
  if (originalPort)
    Object.defineProperty(window, 'CompanionAudioNative', originalPort)
  else
    Reflect.deleteProperty(window, 'CompanionAudioNative')
})

describe('native CompanionAudio adapter with the real capture and playback composables', () => {
  it('prefers the native adapter and safely reports an unsupported platform', async () => {
    const unsupported = createBridge()
    unsupported.supportsDuplex.mockReturnValue(false)
    setBridge(unsupported)
    expect(supportsDuplexCapture()).toBe(false)
    expect(getNativeAudioBridge()).toBeUndefined()
    const capture = usePcmCapture()
    await expect(capture.start(vi.fn(), vi.fn())).rejects.toThrow('duplex_not_supported')

    const bridge = createBridge()
    setBridge(bridge)
    expect(supportsDuplexCapture()).toBe(true)
    expect(getNativeAudioBridge()).toBe(bridge)
  })

  it('adapts the Android WebMessage port and dispatches validated native events', () => {
    setBridge()
    const port = { postMessage: vi.fn(), onmessage: null as ((event: MessageEvent<string>) => void) | null }
    Object.defineProperty(window, 'CompanionAudioNative', { configurable: true, value: port })
    const handler = vi.fn()
    const release = listenNativeAudio(handler)
    const bridge = getNativeAudioBridge() as MockNativeAudioBridge
    expect(bridge.supportsDuplex()).toBe(true)
    bridge.startCapture('capture-1')
    expect(JSON.parse(port.postMessage.mock.calls[0][0])).toEqual({ type: 'startCapture', id: 'capture-1' })
    port.onmessage?.(new MessageEvent('message', { data: JSON.stringify({ type: 'capture.started', sessionId: 'capture-1' }) }))
    expect(handler).toHaveBeenCalledWith({ type: 'capture.started', sessionId: 'capture-1' })
    port.onmessage?.(new MessageEvent('message', { data: JSON.stringify({ type: 'unknown.event', sessionId: 'capture-1' }) }))
    port.onmessage?.(new MessageEvent('message', { data: JSON.stringify({ type: 'capture.started' }) }))
    port.onmessage?.(new MessageEvent('message', { data: JSON.stringify({ type: 'capture.started', sessionId: 'x'.repeat(101) }) }))
    port.onmessage?.(new MessageEvent('message', { data: '{bad json' }))
    expect(handler).toHaveBeenCalledOnce()
    release()
  })

  it('accepts trusted native events through the WebView evaluateJavascript fallback', () => {
    setBridge()
    const port = { postMessage: vi.fn(), onmessage: null as ((event: MessageEvent<string>) => void) | null }
    Object.defineProperty(window, 'CompanionAudioNative', { configurable: true, value: port })
    const handler = vi.fn()
    const release = listenNativeAudio(handler)
    getNativeAudioBridge()

    const host = window as Window & { __companionAudioDispatch?: (data: string) => void }
    expect(host.__companionAudioDispatch).toEqual(expect.any(Function))
    host.__companionAudioDispatch?.(JSON.stringify({ type: 'playback.complete', playbackId: 'playback-fallback' }))
    expect(handler).toHaveBeenCalledWith({ type: 'playback.complete', playbackId: 'playback-fallback' })

    setBridge(createBridge())
    getNativeAudioBridge()
    expect(host.__companionAudioDispatch).toBeUndefined()
    release()
  })

  it('detaches the stale Android message handler when the injected port changes', () => {
    setBridge()
    const first = { postMessage: vi.fn(), onmessage: null as ((event: MessageEvent<string>) => void) | null }
    Object.defineProperty(window, 'CompanionAudioNative', { configurable: true, value: first })
    getNativeAudioBridge()
    expect(first.onmessage).toEqual(expect.any(Function))

    const second = { postMessage: vi.fn(), onmessage: null as ((event: MessageEvent<string>) => void) | null }
    Object.defineProperty(window, 'CompanionAudioNative', { configurable: true, value: second })
    getNativeAudioBridge()
    expect(first.onmessage).toBeNull()
    expect(second.onmessage).toEqual(expect.any(Function))
  })

  it('detaches the message-port adapter when a direct native bridge takes over', () => {
    setBridge()
    const port = { postMessage: vi.fn(), onmessage: null as ((event: MessageEvent<string>) => void) | null }
    Object.defineProperty(window, 'CompanionAudioNative', { configurable: true, value: port })
    getNativeAudioBridge()
    expect(port.onmessage).toEqual(expect.any(Function))

    const direct = createBridge()
    setBridge(direct)
    expect(getNativeAudioBridge()).toBe(direct)
    expect(port.onmessage).toBeNull()
  })

  it('detaches the stale message-port adapter when native audio disappears', () => {
    setBridge()
    const port = { postMessage: vi.fn(), onmessage: null as ((event: MessageEvent<string>) => void) | null }
    Object.defineProperty(window, 'CompanionAudioNative', { configurable: true, value: port })
    getNativeAudioBridge()
    expect(port.onmessage).toEqual(expect.any(Function))

    Reflect.deleteProperty(window, 'CompanionAudioNative')
    expect(getNativeAudioBridge()).toBeUndefined()
    expect(port.onmessage).toBeNull()
  })

  it('releases the native event listener when playback falls back to Web Audio', async () => {
    class TestAudioContext {
      state = 'suspended'

      async resume() {
        this.state = 'running'
      }

      async close() {
        this.state = 'closed'
      }
    }
    const removeEventListener = vi.spyOn(window, 'removeEventListener')
    const player = useStreamingPlayer(vi.fn())
    await player.prepare()
    setBridge()
    vi.stubGlobal('AudioContext', TestAudioContext)
    await player.prepare()
    expect(removeEventListener).toHaveBeenCalledWith('companion-audio', expect.any(Function))
    player.dispose()
  })

  it('clears active native playback before switching to Web Audio', async () => {
    class TestAudioContext {
      state = 'suspended'

      async resume() {
        this.state = 'running'
      }

      async close() {
        this.state = 'closed'
      }
    }
    const bridge = getNativeAudioBridge() as MockNativeAudioBridge
    const onLevel = vi.fn()
    const player = useStreamingPlayer(vi.fn(), onLevel)
    await player.prepare()
    player.begin('native-turn')
    setBridge()
    vi.stubGlobal('AudioContext', TestAudioContext)
    await player.prepare()
    expect(bridge.clearPlayback).toHaveBeenCalled()
    expect(onLevel).toHaveBeenLastCalledWith(0)
    expect(player.push('native-turn', new Int16Array([1]).buffer)).toBe(false)
    player.dispose()
  })

  it('clears active Web Audio playback before switching to the native bridge', async () => {
    const stop = vi.fn()
    const disconnect = vi.fn()
    const source = {
      buffer: undefined as unknown,
      onended: null as (() => void) | null,
      connect: vi.fn(),
      disconnect,
      start: vi.fn(),
      stop,
    }
    class TestAudioContext {
      state = 'suspended'
      currentTime = 0
      destination = {}

      async resume() {
        this.state = 'running'
      }

      async close() {
        this.state = 'closed'
      }

      createBuffer() {
        return { getChannelData: () => new Float32Array(1) }
      }

      createBufferSource() {
        return source
      }
    }
    setBridge()
    vi.stubGlobal('AudioContext', TestAudioContext)
    const onLevel = vi.fn()
    const player = useStreamingPlayer(vi.fn(), onLevel)
    await player.prepare()
    player.begin('web-turn')
    expect(player.push('web-turn', new Int16Array([16384]).buffer)).toBe(true)
    expect(onLevel).toHaveBeenLastCalledWith(0.5)

    const bridge = createBridge()
    setBridge(bridge)
    await player.prepare()

    expect(stop).toHaveBeenCalledOnce()
    expect(disconnect).toHaveBeenCalledOnce()
    expect(onLevel).toHaveBeenLastCalledWith(0)
    expect(player.push('web-turn', new Int16Array([1]).buffer)).toBe(false)
    player.begin('native-turn')
    expect(bridge.beginPlayback).toHaveBeenCalledOnce()
    player.dispose()
  })

  it('starts native capture and decodes only matching 20 ms PCM frames', async () => {
    const bridge = getNativeAudioBridge() as MockNativeAudioBridge
    const capture = usePcmCapture()
    const onFrame = vi.fn()
    const onEnded = vi.fn()
    const started = capture.start(onFrame, onEnded)
    let startedSettled = false
    void started.then(() => {
      startedSettled = true
    })
    await Promise.resolve()
    expect(startedSettled).toBe(false)
    const sessionId = bridge.startCapture.mock.calls[0][0]
    emit({ type: 'capture.started', sessionId: 'old-capture' })
    emit({ type: 'capture.frame', sessionId, pcm: 'bad', rms: 0.1, peak: 0.2 })
    expect(onFrame).not.toHaveBeenCalled()
    emit({ type: 'capture.started', sessionId })
    await expect(started).resolves.toBe(true)

    const pcm = frameBase64()
    emit({ type: 'capture.frame', sessionId: 'old-capture', pcm, rms: 0.4, peak: 0.8 })
    emit({ type: 'capture.frame', sessionId, pcm, rms: 0.4, peak: 0.8 })
    expect(onFrame).toHaveBeenCalledOnce()
    expect(onFrame).toHaveBeenCalledWith({ pcm: pcmFromBase64(pcm), rms: 0.4, peak: 0.8 })
    emit({ type: 'capture.error', sessionId, code: 'microphone_denied' })
    expect(onEnded).toHaveBeenCalledOnce()

    capture.stop()
    expect(bridge.stopCapture).toHaveBeenCalledOnce()
  })

  it('rejects native startup errors and releases an outstanding permission request on stop', async () => {
    const bridge = getNativeAudioBridge() as MockNativeAudioBridge
    const capture = usePcmCapture()
    const failed = capture.start(vi.fn(), vi.fn())
    const failedId = bridge.startCapture.mock.calls[0][0]
    emit({ type: 'capture.error', sessionId: failedId, code: 'duplex_not_supported' })
    await expect(failed).rejects.toThrow('duplex_not_supported')

    const pending = capture.start(vi.fn(), vi.fn())
    const pendingId = bridge.startCapture.mock.calls.at(-1)![0]
    capture.stop()
    await expect(pending).resolves.toBe(false)
    expect(bridge.stopCapture).toHaveBeenCalled()
    emit({ type: 'capture.started', sessionId: pendingId })
    expect(bridge.startCapture).toHaveBeenCalledTimes(2)
  })

  it('times out a native capture request with a safe permission error and stops the bridge', async () => {
    vi.useFakeTimers()
    const bridge = getNativeAudioBridge() as MockNativeAudioBridge
    const capture = usePcmCapture()
    const pending = capture.start(vi.fn(), vi.fn())
    const rejection = expect(pending).rejects.toThrow('microphone_denied')
    await vi.advanceTimersByTimeAsync(30000)
    await rejection
    expect(bridge.stopCapture).toHaveBeenCalledOnce()
  })

  it('begins native playback, sends bounded PCM base64 and awaits the matching completion event', async () => {
    const bridge = getNativeAudioBridge() as MockNativeAudioBridge
    const onComplete = vi.fn()
    const onLevel = vi.fn()
    const player = useStreamingPlayer(onComplete, onLevel)
    await player.prepare()
    player.begin('turn-a')
    const playbackId = bridge.beginPlayback.mock.calls[0][0]
    expect(playbackId).toMatch(/^playback-/)
    const pcm = new Int16Array([0x1234, -1, 0x2000]).buffer
    expect(player.push('turn-a', pcm)).toBe(true)
    expect(bridge.pushPlayback).toHaveBeenCalledWith(playbackId, pcmToBase64(pcm))
    expect(bridge.endPlayback).not.toHaveBeenCalled()
    player.end('turn-a')
    expect(bridge.endPlayback).toHaveBeenCalledWith(playbackId)
    expect(onComplete).not.toHaveBeenCalled()
    emit({ type: 'playback.level', playbackId: 'old-playback', rms: 0.8, peak: 0.9, framePosition: 120 })
    expect(onLevel).toHaveBeenLastCalledWith(0)
    emit({ type: 'playback.level', playbackId, rms: 0.5, peak: 0.8, framePosition: 240 })
    expect(onLevel).toHaveBeenLastCalledWith(0.35)
    emit({ type: 'playback.complete', playbackId: 'old-playback' })
    expect(onComplete).not.toHaveBeenCalled()
    emit({ type: 'playback.complete', playbackId })
    expect(onComplete).toHaveBeenCalledOnce()
    expect(onComplete).toHaveBeenCalledWith('turn-a')
    expect(onLevel).toHaveBeenLastCalledWith(0)
    player.dispose()
  })

  it('smooths current native playback levels and fades closed after an event gap', async () => {
    vi.useFakeTimers()
    const bridge = getNativeAudioBridge() as MockNativeAudioBridge
    const onLevel = vi.fn()
    const player = useStreamingPlayer(vi.fn(), onLevel)
    await player.prepare()
    player.begin('turn-level')
    const playbackId = bridge.beginPlayback.mock.calls[0][0]
    emit({ type: 'playback.level', playbackId, rms: 1, peak: 1, framePosition: 0 })
    expect(onLevel).toHaveBeenLastCalledWith(0.7)
    await vi.advanceTimersByTimeAsync(119)
    expect(onLevel).toHaveBeenLastCalledWith(0.7)
    await vi.advanceTimersByTimeAsync(1)
    expect(onLevel).toHaveBeenLastCalledWith(0.7 * 0.55)
    await vi.advanceTimersByTimeAsync(240)
    expect(onLevel.mock.calls.at(-1)![0]).toBeLessThan(0.02)
    player.clear()
    expect(onLevel).toHaveBeenLastCalledWith(0)
    player.dispose()
  })

  it('ignores out-of-order native level frames within the current playback', async () => {
    const bridge = getNativeAudioBridge() as MockNativeAudioBridge
    const onLevel = vi.fn()
    const player = useStreamingPlayer(vi.fn(), onLevel)
    await player.prepare()
    player.begin('turn-ordered-level')
    const playbackId = bridge.beginPlayback.mock.calls[0][0]
    emit({ type: 'playback.level', playbackId, rms: 0.5, peak: 0.7, framePosition: 240 })
    expect(onLevel).toHaveBeenLastCalledWith(0.35)
    emit({ type: 'playback.level', playbackId, rms: 1, peak: 1, framePosition: 120 })
    expect(onLevel).toHaveBeenLastCalledWith(0.35)
    player.dispose()
  })

  it('ignores duplicate active native level frames at the same playback position', async () => {
    const bridge = getNativeAudioBridge() as MockNativeAudioBridge
    const onLevel = vi.fn()
    const player = useStreamingPlayer(vi.fn(), onLevel)
    await player.prepare()
    player.begin('turn-duplicate-level')
    const playbackId = bridge.beginPlayback.mock.calls[0][0]
    emit({ type: 'playback.level', playbackId, rms: 0.5, peak: 0.7, framePosition: 240 })
    expect(onLevel).toHaveBeenLastCalledWith(0.35)
    const callCount = onLevel.mock.calls.length

    emit({ type: 'playback.level', playbackId, rms: 1, peak: 1, framePosition: 240 })
    expect(onLevel).toHaveBeenCalledTimes(callCount)
    expect(onLevel).toHaveBeenLastCalledWith(0.35)
    player.dispose()
  })

  it('closes immediately for a terminal zero frame even if the playback position regresses', async () => {
    vi.useFakeTimers()
    const bridge = getNativeAudioBridge() as MockNativeAudioBridge
    const onLevel = vi.fn()
    const player = useStreamingPlayer(vi.fn(), onLevel)
    await player.prepare()
    player.begin('turn-terminal-level')
    const playbackId = bridge.beginPlayback.mock.calls[0][0]
    emit({ type: 'playback.level', playbackId, rms: 1, peak: 1, framePosition: 240 })
    expect(onLevel).toHaveBeenLastCalledWith(0.7)

    emit({ type: 'playback.level', playbackId, rms: 0, peak: 0, framePosition: 0 })
    expect(onLevel).toHaveBeenLastCalledWith(0)
    const callCount = onLevel.mock.calls.length
    await vi.advanceTimersByTimeAsync(200)
    expect(onLevel).toHaveBeenCalledTimes(callCount)
    player.dispose()
  })

  it('can resume the current playback after a temporary silent buffer gap', async () => {
    const bridge = getNativeAudioBridge() as MockNativeAudioBridge
    const onLevel = vi.fn()
    const player = useStreamingPlayer(vi.fn(), onLevel)
    await player.prepare()
    player.begin('turn-buffer-gap')
    const playbackId = bridge.beginPlayback.mock.calls[0][0]

    emit({ type: 'playback.level', playbackId, rms: 0.4, peak: 0.8, framePosition: 240 })
    expect(onLevel.mock.calls.at(-1)![0]).toBeGreaterThan(0)
    emit({ type: 'playback.level', playbackId, rms: 0, peak: 0, framePosition: 480 })
    expect(onLevel).toHaveBeenLastCalledWith(0)
    emit({ type: 'playback.level', playbackId, rms: 0.5, peak: 0.9, framePosition: 720 })
    expect(onLevel.mock.calls.at(-1)![0]).toBeGreaterThan(0)
    player.dispose()
  })

  it('forwards synchronized acoustic mouth shapes from native playback', async () => {
    const bridge = getNativeAudioBridge() as MockNativeAudioBridge
    const onLevel = vi.fn()
    const player = useStreamingPlayer(vi.fn(), onLevel)
    await player.prepare()
    player.begin('turn-mouth-shapes')
    const playbackId = bridge.beginPlayback.mock.calls[0][0]

    emit({
      type: 'playback.level',
      playbackId,
      rms: 0.04,
      peak: 0.12,
      framePosition: 240,
      mouthShape: 'round',
    })
    expect(onLevel.mock.calls.at(-1)).toEqual([expect.any(Number), 'round'])
    player.dispose()
  })

  it('rejects unknown native mouth shapes before playback consumes them', () => {
    const handler = vi.fn()
    const release = listenNativeAudio(handler)
    window.dispatchEvent(new CustomEvent('companion-audio', {
      detail: { type: 'playback.level', playbackId: 'playback-1', rms: 0.2, peak: 0.4, framePosition: 1, mouthShape: 'unknown' },
    }))
    expect(handler).not.toHaveBeenCalled()
    release()
  })

  it('keeps thirty seconds of native playback levels bounded with one release timer', async () => {
    vi.useFakeTimers()
    const bridge = getNativeAudioBridge() as MockNativeAudioBridge
    const onLevel = vi.fn()
    const player = useStreamingPlayer(vi.fn(), onLevel)
    await player.prepare()
    player.begin('turn-thirty-seconds')
    const playbackId = bridge.beginPlayback.mock.calls[0][0]

    for (let index = 0; index < 750; index++) {
      const rms = 0.01 + (index % 12) * 0.007
      emit({ type: 'playback.level', playbackId, rms, peak: Math.min(1, rms * 3), framePosition: index * 960 })
      expect(vi.getTimerCount()).toBe(1)
      await vi.advanceTimersByTimeAsync(40)
    }

    expect(onLevel.mock.calls.flat().every(level => Number.isFinite(level) && level >= 0 && level <= 1)).toBe(true)
    player.clear()
    expect(vi.getTimerCount()).toBe(0)
    expect(onLevel).toHaveBeenLastCalledWith(0)
    player.dispose()
  })

  it('does not let an old release timer close a replacement playback', async () => {
    vi.useFakeTimers()
    const bridge = getNativeAudioBridge() as MockNativeAudioBridge
    const onLevel = vi.fn()
    const player = useStreamingPlayer(vi.fn(), onLevel)
    await player.prepare()
    player.begin('old-turn')
    const oldPlaybackId = bridge.beginPlayback.mock.calls.at(-1)![0]
    emit({ type: 'playback.level', playbackId: oldPlaybackId, rms: 1, peak: 1, framePosition: 0 })
    expect(onLevel).toHaveBeenLastCalledWith(0.7)

    player.begin('new-turn')
    const newPlaybackId = bridge.beginPlayback.mock.calls.at(-1)![0]
    emit({ type: 'playback.level', playbackId: newPlaybackId, rms: 0.5, peak: 0.8, framePosition: 0 })
    const replacementLevel = onLevel.mock.calls.at(-1)![0]
    expect(replacementLevel).toBeGreaterThan(0)
    await vi.advanceTimersByTimeAsync(119)
    expect(onLevel).toHaveBeenLastCalledWith(replacementLevel)
    emit({ type: 'playback.level', playbackId: oldPlaybackId, rms: 1, peak: 1, framePosition: 960 })
    expect(onLevel).toHaveBeenLastCalledWith(replacementLevel)
    player.dispose()
  })

  it('uses a bounded peak contribution for brief consonant attacks', async () => {
    const bridge = getNativeAudioBridge() as MockNativeAudioBridge
    const onLevel = vi.fn()
    const player = useStreamingPlayer(vi.fn(), onLevel)
    await player.prepare()
    player.begin('turn-peak-level')
    const playbackId = bridge.beginPlayback.mock.calls[0][0]

    emit({ type: 'playback.level', playbackId, rms: 0.05, peak: 1, framePosition: 0 })
    expect(onLevel).toHaveBeenLastCalledWith(0.175)
    player.dispose()
  })

  it('rejects malformed native level payloads before they reach playback', async () => {
    const bridge = getNativeAudioBridge() as MockNativeAudioBridge
    const onLevel = vi.fn()
    const player = useStreamingPlayer(vi.fn(), onLevel)
    await player.prepare()
    player.begin('turn-invalid-level')
    const playbackId = bridge.beginPlayback.mock.calls[0][0]
    emit({ type: 'playback.level', playbackId, rms: Number.NaN, peak: 0.5, framePosition: 0 })
    emit({ type: 'playback.level', playbackId, rms: 0.5, peak: 0.5, framePosition: -1 })
    emit({ type: 'playback.level', playbackId, rms: 0.5, peak: 0.5 })
    expect(onLevel).toHaveBeenCalledTimes(1)
    expect(onLevel).toHaveBeenLastCalledWith(0)
    player.dispose()
  })

  it('clears old playback IDs and reports asynchronous native playback failures', async () => {
    const bridge = getNativeAudioBridge() as MockNativeAudioBridge
    const onComplete = vi.fn()
    const onError = vi.fn()
    const onLevel = vi.fn()
    const player = useStreamingPlayer(onComplete, onLevel, onError)
    await player.prepare()
    player.begin('old-turn')
    const oldPlaybackId = bridge.beginPlayback.mock.calls[0][0]
    emit({ type: 'playback.level', playbackId: oldPlaybackId, rms: 0.6, peak: 0.8, framePosition: 10 })
    expect(onLevel.mock.calls.at(-1)![0]).toBeGreaterThan(0)
    player.clear()
    expect(onLevel).toHaveBeenLastCalledWith(0)
    player.begin('new-turn')
    const newPlaybackId = bridge.beginPlayback.mock.calls.at(-1)![0]
    expect(newPlaybackId).not.toBe(oldPlaybackId)
    emit({ type: 'playback.level', playbackId: oldPlaybackId, rms: 1, peak: 1, framePosition: 20 })
    expect(onLevel).toHaveBeenLastCalledWith(0)
    player.end('new-turn')
    emit({ type: 'playback.complete', playbackId: oldPlaybackId })
    expect(onComplete).not.toHaveBeenCalled()
    emit({ type: 'playback.error', playbackId: newPlaybackId, code: 'audio_backpressure' })
    expect(onError).toHaveBeenCalledOnce()
    expect(onError).toHaveBeenCalledWith('audio_backpressure')
    expect(onLevel).toHaveBeenLastCalledWith(0)
    emit({ type: 'playback.complete', playbackId: newPlaybackId })
    expect(onComplete).not.toHaveBeenCalled()
    player.dispose()
    expect(bridge.clearPlayback).toHaveBeenCalled()
  })

  it('clears local playback state even when the native clear command throws', async () => {
    const bridge = getNativeAudioBridge() as MockNativeAudioBridge
    bridge.clearPlayback.mockImplementation(() => {
      throw new Error('native bridge detached')
    })
    const onLevel = vi.fn()
    const player = useStreamingPlayer(vi.fn(), onLevel)
    await player.prepare()
    player.begin('turn-clear-failure')
    const playbackId = bridge.beginPlayback.mock.calls[0][0]
    emit({ type: 'playback.level', playbackId, rms: 0.8, peak: 0.8, framePosition: 10 })
    expect(onLevel.mock.calls.at(-1)![0]).toBeGreaterThan(0)

    expect(() => player.clear()).not.toThrow()
    expect(onLevel).toHaveBeenLastCalledWith(0)
    expect(player.push('turn-clear-failure', new Int16Array([1]).buffer)).toBe(false)
    const levelCallCount = onLevel.mock.calls.length
    emit({ type: 'playback.level', playbackId, rms: 1, peak: 1, framePosition: 20 })
    expect(onLevel).toHaveBeenCalledTimes(levelCallCount)
    expect(() => player.dispose()).not.toThrow()
  })

  it('retires native playback state when begin, push or end commands fail synchronously', async () => {
    const bridge = getNativeAudioBridge() as MockNativeAudioBridge
    const player = useStreamingPlayer(vi.fn())
    await player.prepare()

    bridge.beginPlayback.mockImplementationOnce(() => {
      throw new Error('begin failed')
    })
    expect(() => player.begin('begin-failure')).toThrow('begin failed')
    expect(player.push('begin-failure', new Int16Array([1]).buffer)).toBe(false)

    player.begin('push-failure')
    bridge.pushPlayback.mockImplementationOnce(() => {
      throw new Error('push failed')
    })
    expect(() => player.push('push-failure', new Int16Array([1]).buffer)).toThrow('push failed')
    expect(player.push('push-failure', new Int16Array([1]).buffer)).toBe(false)

    player.begin('end-failure')
    bridge.endPlayback.mockImplementationOnce(() => {
      throw new Error('end failed')
    })
    expect(() => player.end('end-failure')).toThrow('end failed')
    expect(player.push('end-failure', new Int16Array([1]).buffer)).toBe(false)
    player.dispose()
  })

  it('rolls back a partially started Web Audio source and completes the next chunk', async () => {
    const failed = {
      buffer: undefined as unknown,
      onended: null as (() => void) | null,
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(() => {
        throw new Error('start failed')
      }),
      stop: vi.fn(),
    }
    const successful = {
      buffer: undefined as unknown,
      onended: null as (() => void) | null,
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    }
    const sources = [failed, successful]
    class TestAudioContext {
      state = 'suspended'
      currentTime = 0
      destination = {}

      async resume() {
        this.state = 'running'
      }

      async close() {
        this.state = 'closed'
      }

      createBuffer() {
        return { getChannelData: () => new Float32Array(1) }
      }

      createBufferSource() {
        return sources.shift()!
      }
    }
    setBridge()
    vi.stubGlobal('AudioContext', TestAudioContext)
    const onComplete = vi.fn()
    const player = useStreamingPlayer(onComplete)
    await player.prepare()
    player.begin('web-start-failure')

    expect(() => player.push('web-start-failure', new Int16Array([1]).buffer)).toThrow('start failed')
    expect(failed.onended).toBeNull()
    expect(failed.disconnect).toHaveBeenCalledOnce()
    expect(player.push('web-start-failure', new Int16Array([2]).buffer)).toBe(true)
    player.end('web-start-failure')
    successful.onended?.()
    expect(onComplete).toHaveBeenCalledOnce()
    expect(onComplete).toHaveBeenCalledWith('web-start-failure')
    player.dispose()
  })

  it('completes a drained Web Audio turn even when source disconnection throws', async () => {
    const source = {
      buffer: undefined as unknown,
      onended: null as (() => void) | null,
      connect: vi.fn(),
      disconnect: vi.fn(() => {
        throw new Error('disconnect failed')
      }),
      start: vi.fn(),
      stop: vi.fn(),
    }
    class TestAudioContext {
      state = 'suspended'
      currentTime = 0
      destination = {}

      async resume() {
        this.state = 'running'
      }

      async close() {
        this.state = 'closed'
      }

      createBuffer() {
        return { getChannelData: () => new Float32Array(1) }
      }

      createBufferSource() {
        return source
      }
    }
    setBridge()
    vi.stubGlobal('AudioContext', TestAudioContext)
    const onComplete = vi.fn()
    const player = useStreamingPlayer(onComplete)
    await player.prepare()
    player.begin('web-disconnect-failure')
    expect(player.push('web-disconnect-failure', new Int16Array([1]).buffer)).toBe(true)
    player.end('web-disconnect-failure')

    expect(() => source.onended?.()).not.toThrow()
    expect(source.onended).toBeNull()
    expect(onComplete).toHaveBeenCalledOnce()
    expect(onComplete).toHaveBeenCalledWith('web-disconnect-failure')
    player.dispose()
  })

  it('continues disposing Web Audio resources when individual cleanup operations fail', async () => {
    const first = {
      buffer: undefined as unknown,
      onended: null as (() => void) | null,
      connect: vi.fn(),
      disconnect: vi.fn(() => {
        throw new Error('disconnect failed')
      }),
      start: vi.fn(),
      stop: vi.fn(() => {
        throw new Error('stop failed')
      }),
    }
    const second = {
      buffer: undefined as unknown,
      onended: null as (() => void) | null,
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    }
    const sources = [first, second]
    const close = vi.fn(async () => {
      throw new Error('close failed')
    })
    class TestAudioContext {
      state = 'suspended'
      currentTime = 0
      destination = {}

      async resume() {
        this.state = 'running'
      }

      close = close

      createBuffer() {
        return { getChannelData: () => new Float32Array(1) }
      }

      createBufferSource() {
        return sources.shift()!
      }
    }
    setBridge()
    vi.stubGlobal('AudioContext', TestAudioContext)
    const onLevel = vi.fn()
    const player = useStreamingPlayer(vi.fn(), onLevel)
    await player.prepare()
    player.begin('web-cleanup')
    expect(player.push('web-cleanup', new Int16Array([1]).buffer)).toBe(true)
    expect(player.push('web-cleanup', new Int16Array([2]).buffer)).toBe(true)

    expect(() => player.dispose()).not.toThrow()
    await Promise.resolve()
    expect(first.stop).toHaveBeenCalledOnce()
    expect(first.disconnect).toHaveBeenCalledOnce()
    expect(second.stop).toHaveBeenCalledOnce()
    expect(second.disconnect).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
    expect(onLevel).toHaveBeenLastCalledWith(0)
  })

  it('removes native listeners and stops capture/playback resources on dispose', async () => {
    const bridge = getNativeAudioBridge() as MockNativeAudioBridge
    const capture = usePcmCapture()
    const captureStart = capture.start(vi.fn(), vi.fn())
    const sessionId = bridge.startCapture.mock.calls[0][0]
    emit({ type: 'capture.started', sessionId })
    await expect(captureStart).resolves.toBe(true)

    const onComplete = vi.fn()
    const player = useStreamingPlayer(onComplete)
    await player.prepare()
    player.begin('turn')
    const playbackId = bridge.beginPlayback.mock.calls.at(-1)![0]
    player.end('turn')
    capture.stop()
    player.dispose()
    expect(bridge.stopCapture).toHaveBeenCalledOnce()
    expect(bridge.clearPlayback).toHaveBeenCalled()
    emit({ type: 'playback.complete', playbackId })
    expect(onComplete).not.toHaveBeenCalled()

    const handler = vi.fn()
    const release = listenNativeAudio(handler)
    emit({ type: 'capture.started', sessionId: 'after-dispose' })
    expect(handler).toHaveBeenCalledOnce()
    release()
    emit({ type: 'capture.started', sessionId: 'after-release' })
    expect(handler).toHaveBeenCalledOnce()
  })
})
