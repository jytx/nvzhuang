import { afterEach, describe, expect, it, vi } from 'vitest'
import { avatarMotionProfile, createAvatarMotionController } from './useAvatarMotionController'

function frameHarness() {
  let now = 0
  let nextId = 1
  const frames = new Map<number, FrameRequestCallback>()
  return {
    now: () => now,
    requestFrame: (callback: FrameRequestCallback) => {
      const id = nextId++
      frames.set(id, callback)
      return id
    },
    cancelFrame: (id: number) => frames.delete(id),
    step: (elapsed: number) => {
      now += elapsed
      const pending = [...frames.values()]
      frames.clear()
      pending.forEach(callback => callback(now))
    },
    pending: () => frames.size,
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('avatarMotionController', () => {
  it('runs the complete preview sequence and closes immediately when stopped', () => {
    const frames = frameHarness()
    const motion = createAvatarMotionController({ ...frames, random: () => 0 })
    motion.controller.startPreview()
    const shapes = new Set<string>()
    for (let elapsed = 0; elapsed < 720; elapsed += 40) {
      frames.step(40)
      shapes.add(motion.mouthShape.value)
    }
    expect(shapes).toEqual(new Set(['closed', 'small', 'wide', 'round']))
    motion.controller.stopPreview()
    expect([motion.previewActive.value, motion.mouthShape.value, motion.mouthWeight.value]).toEqual([false, 'closed', 0])
    motion.controller.dispose()
  })

  it('restores the active call state after a development mouth preview', () => {
    const frames = frameHarness()
    const motion = createAvatarMotionController({ ...frames })
    motion.controller.setState('thinking')
    motion.controller.startPreview()
    expect(motion.state.value).toBe('speaking')
    motion.controller.setState('listening')
    motion.controller.stopPreview()
    expect(motion.state.value).toBe('listening')
    motion.controller.dispose()
  })

  it('does not change a real speaking state when preview is already stopped', () => {
    const frames = frameHarness()
    const motion = createAvatarMotionController({ ...frames })
    motion.controller.setState('speaking')
    motion.controller.stopPreview()
    expect(motion.state.value).toBe('speaking')
    motion.controller.dispose()
  })

  it('keeps the original state across repeated preview starts', () => {
    const frames = frameHarness()
    const motion = createAvatarMotionController({ ...frames })
    motion.controller.setState('thinking')
    motion.controller.startPreview()
    motion.controller.startPreview()
    motion.controller.stopPreview()
    expect(motion.state.value).toBe('thinking')
    motion.controller.dispose()
  })

  it('uses visibly distinct state motion profiles', () => {
    const idle = avatarMotionProfile('idle')
    const listening = avatarMotionProfile('listening')
    const thinking = avatarMotionProfile('thinking')
    const speaking = avatarMotionProfile('speaking')
    expect(listening.sway).toBeLessThan(idle.sway)
    expect(listening.blinkIntervalScale).toBeGreaterThan(idle.blinkIntervalScale)
    expect(thinking.tilt).toBeGreaterThan(listening.tilt)
    expect(speaking.breath).toBeGreaterThan(idle.breath)
    expect(speaking.sway).toBeGreaterThan(thinking.sway)
  })

  it('uses one animation-frame loop for body motion and manual blinks', () => {
    const frames = frameHarness()
    const motion = createAvatarMotionController({ ...frames, random: () => 0 })
    expect(frames.pending()).toBe(1)
    frames.step(1000)
    expect(motion.breathScale.value).not.toBe(1)
    expect(motion.swayX.value).not.toBe(0)
    motion.controller.blink()
    frames.step(16)
    expect(motion.eyesClosed.value).toBe(true)
    expect(frames.pending()).toBe(1)
    motion.controller.dispose()
    expect(frames.pending()).toBe(0)
  })

  it('shows the first natural blink within five seconds at the slowest random interval', () => {
    const frames = frameHarness()
    const motion = createAvatarMotionController({ ...frames, random: () => 1 })
    let blinkObserved = false
    for (let elapsed = 0; elapsed < 5000; elapsed += 50) {
      frames.step(50)
      blinkObserved ||= motion.eyesClosed.value
    }
    expect(blinkObserved).toBe(true)
    motion.controller.dispose()
  })

  it('keeps blink scheduling finite when the random source returns invalid samples', () => {
    const frames = frameHarness()
    const samples = [Number.NaN, 2, -1]
    const motion = createAvatarMotionController({ ...frames, random: () => samples.shift() ?? 0 })
    frames.step(2500)
    expect(motion.eyesClosed.value).toBe(true)
    frames.step(140)
    expect(motion.eyesClosed.value).toBe(false)
    expect(frames.pending()).toBe(1)
    motion.controller.dispose()
  })

  it('keeps mouth previews but disables nonessential motion for reduced-motion users', () => {
    const frames = frameHarness()
    const motion = createAvatarMotionController({ ...frames, reducedMotion: true })
    motion.controller.startPreview()
    frames.step(220)
    expect(motion.mouthShape.value).not.toBe('closed')
    expect([motion.breathScale.value, motion.swayX.value, motion.headTilt.value]).toEqual([1, 0, 0])
    motion.controller.dispose()
  })

  it('reacts to reduced-motion changes and releases the media listener', () => {
    const frames = frameHarness()
    let listener: ((event: MediaQueryListEvent) => void) | undefined
    const media = {
      matches: false,
      addEventListener: vi.fn((_type: string, callback: (event: MediaQueryListEvent) => void) => {
        listener = callback
      }),
      removeEventListener: vi.fn(),
    }
    vi.stubGlobal('window', { matchMedia: () => media })
    const motion = createAvatarMotionController({ ...frames })
    frames.step(1000)
    expect(motion.breathScale.value).not.toBe(1)
    listener?.({ matches: true } as MediaQueryListEvent)
    expect(motion.reducedMotion.value).toBe(true)
    expect([motion.breathScale.value, motion.swayX.value, motion.headTilt.value]).toEqual([1, 0, 0])
    motion.controller.dispose()
    expect(media.removeEventListener).toHaveBeenCalledWith('change', listener)
  })

  it('supports legacy WebView reduced-motion listeners and releases them', () => {
    const frames = frameHarness()
    let listener: ((event: MediaQueryListEvent) => void) | undefined
    const media = {
      matches: false,
      addListener: vi.fn((callback: (event: MediaQueryListEvent) => void) => {
        listener = callback
      }),
      removeListener: vi.fn(),
    }
    vi.stubGlobal('window', { matchMedia: () => media })
    const motion = createAvatarMotionController({ ...frames })
    expect(media.addListener).toHaveBeenCalledOnce()
    listener?.({ matches: true } as MediaQueryListEvent)
    expect(motion.reducedMotion.value).toBe(true)
    expect([motion.breathScale.value, motion.swayX.value, motion.headTilt.value]).toEqual([1, 0, 0])
    motion.controller.dispose()
    expect(media.removeListener).toHaveBeenCalledWith(listener)
  })

  it('cancels the frame and closes the mouth when hidden or disposed', () => {
    const frames = frameHarness()
    const cancelFrame = vi.fn(frames.cancelFrame)
    const motion = createAvatarMotionController({ ...frames, cancelFrame })
    motion.controller.startPreview()
    motion.controller.setVisible(false)
    expect(cancelFrame).toHaveBeenCalled()
    expect(frames.pending()).toBe(0)
    expect(motion.mouthShape.value).toBe('closed')
    motion.controller.setVisible(true)
    expect(frames.pending()).toBe(1)
    motion.controller.dispose()
    expect(frames.pending()).toBe(0)
  })

  it('does not reopen from a stale audio level after returning from the background', () => {
    const frames = frameHarness()
    const motion = createAvatarMotionController({ ...frames })
    motion.controller.setState('speaking')
    motion.controller.setAudioLevel(1)
    frames.step(100)
    expect(motion.mouthWeight.value).toBeGreaterThan(0)

    motion.controller.setVisible(false)
    expect(motion.audioLevel.value).toBe(0)
    motion.controller.setVisible(true)
    frames.step(100)
    expect([motion.mouthShape.value, motion.mouthWeight.value]).toEqual(['closed', 0])
    motion.controller.dispose()
  })

  it('closes immediately when the audio driver reports a terminal zero level', () => {
    const frames = frameHarness()
    const motion = createAvatarMotionController({ ...frames })
    motion.controller.setState('speaking')
    motion.controller.setAudioLevel(1)
    frames.step(100)
    expect(motion.mouthWeight.value).toBeGreaterThan(0)

    motion.controller.setAudioLevel(0)
    expect([motion.audioLevel.value, motion.mouthShape.value, motion.mouthWeight.value]).toEqual([0, 'closed', 0])
    motion.controller.dispose()
  })

  it('clears stale audio and closes immediately when leaving the speaking state', () => {
    const frames = frameHarness()
    const motion = createAvatarMotionController({ ...frames })
    motion.controller.setState('speaking')
    motion.controller.setAudioLevel(0.8)
    frames.step(100)
    expect(motion.mouthWeight.value).toBeGreaterThan(0)

    motion.controller.setState('listening')
    expect(motion.state.value).toBe('listening')
    expect([motion.audioLevel.value, motion.mouthShape.value, motion.mouthWeight.value]).toEqual([0, 'closed', 0])
    motion.controller.dispose()
  })

  it('does not reuse an old acoustic mouth hint in a later speaking turn', () => {
    const frames = frameHarness()
    const motion = createAvatarMotionController({ ...frames })
    motion.controller.setState('speaking')
    motion.controller.setAudioLevel(0.04, 'round')
    frames.step(100)
    expect(motion.mouthShape.value).toBe('round')

    motion.controller.setState('listening')
    motion.controller.setState('speaking')
    motion.controller.setAudioLevel(0.08)
    frames.step(100)
    expect(motion.mouthShape.value).toBe('wide')
    motion.controller.dispose()
  })

  it('hands control from a development preview to real playback audio', () => {
    const frames = frameHarness()
    const motion = createAvatarMotionController({ ...frames })
    motion.controller.startPreview()
    frames.step(220)
    expect(motion.previewActive.value).toBe(true)

    motion.controller.setState('speaking')
    motion.controller.setAudioLevel(0.25)
    expect(motion.previewActive.value).toBe(false)
    frames.step(100)
    expect(motion.state.value).toBe('speaking')
    expect(motion.audioLevel.value).toBe(0.25)
    expect(motion.mouthWeight.value).toBeGreaterThan(0)
    motion.controller.dispose()
  })

  it('turns quiet, normal, and loud playback into distinct visible mouth poses', () => {
    const frames = frameHarness()
    const motion = createAvatarMotionController({ ...frames })
    motion.controller.setState('speaking')

    motion.controller.setAudioLevel(0.01)
    frames.step(100)
    const quietWeight = motion.mouthWeight.value
    expect(motion.mouthShape.value).toBe('small')

    motion.controller.setAudioLevel(0.03)
    frames.step(100)
    const normalWeight = motion.mouthWeight.value
    expect(motion.mouthShape.value).toBe('round')

    motion.controller.setAudioLevel(0.08)
    frames.step(100)
    expect(motion.mouthShape.value).toBe('wide')
    expect(quietWeight).toBeGreaterThan(0.2)
    expect(normalWeight).toBeGreaterThan(quietWeight)
    expect(motion.mouthWeight.value).toBeGreaterThan(normalWeight)
    motion.controller.dispose()
  })

  it('uses synchronized acoustic mouth hints instead of deriving every pose from loudness', () => {
    const frames = frameHarness()
    const motion = createAvatarMotionController({ ...frames })
    motion.controller.setState('speaking')

    motion.controller.setAudioLevel(0.04, 'round')
    frames.step(100)
    expect(motion.mouthShape.value).toBe('round')

    motion.controller.setAudioLevel(0.04, 'wide')
    frames.step(100)
    expect(motion.mouthShape.value).toBe('wide')

    motion.controller.setAudioLevel(0.04, 'small')
    frames.step(100)
    expect(motion.mouthShape.value).toBe('small')
    motion.controller.dispose()
  })

  it('never creates duplicate frame loops across repeated background restores', () => {
    const frames = frameHarness()
    const cancelFrame = vi.fn(frames.cancelFrame)
    const motion = createAvatarMotionController({ ...frames, cancelFrame })
    expect(frames.pending()).toBe(1)
    for (let cycle = 0; cycle < 3; cycle++) {
      motion.controller.setVisible(false)
      expect(frames.pending()).toBe(0)
      motion.controller.setVisible(true)
      motion.controller.setVisible(true)
      expect(frames.pending()).toBe(1)
      frames.step(16)
      expect(frames.pending()).toBe(1)
    }
    motion.controller.dispose()
    motion.controller.dispose()
    motion.controller.setVisible(true)
    expect(frames.pending()).toBe(0)
    expect(cancelFrame).toHaveBeenCalledTimes(4)
  })

  it('keeps the preview sequence bounded and drift-free for thirty seconds', () => {
    const frames = frameHarness()
    const motion = createAvatarMotionController({ ...frames, random: () => 0.5 })
    motion.controller.startPreview()
    const shapes = new Set<string>()
    for (let elapsed = 0; elapsed < 30_000; elapsed += 20) {
      frames.step(20)
      shapes.add(motion.mouthShape.value)
      expect(motion.mouthWeight.value).toBeGreaterThanOrEqual(0)
      expect(motion.mouthWeight.value).toBeLessThanOrEqual(1)
      expect(frames.pending()).toBe(1)
    }
    expect(shapes).toEqual(new Set(['closed', 'small', 'wide', 'round']))
    motion.controller.stopPreview()
    expect([motion.mouthShape.value, motion.mouthWeight.value]).toEqual(['closed', 0])
    motion.controller.dispose()
  })

  it('keeps long-running body motion finite during a fifteen-minute soak', () => {
    const frames = frameHarness()
    const motion = createAvatarMotionController({ ...frames, random: () => 0.5 })
    motion.controller.setState('speaking')
    for (let elapsed = 0; elapsed < 15 * 60_000; elapsed += 1000) {
      frames.step(1000)
      expect([
        motion.breathScale.value,
        motion.swayX.value,
        motion.headTilt.value,
        motion.mouthWeight.value,
      ].every(Number.isFinite)).toBe(true)
      expect(frames.pending()).toBe(1)
    }
    expect(motion.breathScale.value).toBeGreaterThanOrEqual(0.983)
    expect(motion.breathScale.value).toBeLessThanOrEqual(1.017)
    expect(Math.abs(motion.swayX.value)).toBeLessThanOrEqual(0.8)
    expect(Math.abs(motion.headTilt.value)).toBeLessThanOrEqual(1.8)
    motion.controller.dispose()
  })

  it('survives repeated foreground cycles during a long-running preview', () => {
    const frames = frameHarness()
    const motion = createAvatarMotionController({ ...frames })
    motion.controller.startPreview()
    for (let cycle = 0; cycle < 10; cycle++) {
      frames.step(3000)
      motion.controller.setVisible(false)
      expect(frames.pending()).toBe(0)
      expect([motion.mouthShape.value, motion.mouthWeight.value]).toEqual(['closed', 0])
      motion.controller.setVisible(true)
      expect(frames.pending()).toBe(1)
      motion.controller.startPreview()
    }
    frames.step(200)
    expect(motion.previewActive.value).toBe(true)
    expect(frames.pending()).toBe(1)
    motion.controller.dispose()
    expect(frames.pending()).toBe(0)
  })
})
