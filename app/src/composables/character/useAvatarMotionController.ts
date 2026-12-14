import { shallowRef } from 'vue'

export type AvatarMotionState = 'idle' | 'listening' | 'thinking' | 'speaking'
export type AvatarMouthShape = 'closed' | 'small' | 'wide' | 'round'

export interface AvatarMotionController {
  setState: (state: AvatarMotionState) => void
  setMouthShape: (shape: AvatarMouthShape, weight?: number) => void
  setAudioLevel: (rms: number, mouthShape?: AvatarMouthShape) => void
  setPreviewStrength: (weight: number) => void
  setIdleMotionEnabled: (enabled: boolean) => void
  setVisible: (visible: boolean) => void
  blink: () => void
  startPreview: () => void
  stopPreview: () => void
  dispose: () => void
}

interface MotionControllerOptions {
  requestFrame?: (callback: FrameRequestCallback) => number
  cancelFrame?: (id: number) => void
  now?: () => number
  random?: () => number
  reducedMotion?: boolean
}

const PREVIEW_SEQUENCE: { shape: AvatarMouthShape, duration: number }[] = [
  { shape: 'closed', duration: 100 },
  { shape: 'small', duration: 120 },
  { shape: 'wide', duration: 120 },
  { shape: 'round', duration: 120 },
  { shape: 'small', duration: 120 },
  { shape: 'closed', duration: 120 },
]
const PREVIEW_DURATION = PREVIEW_SEQUENCE.reduce((total, item) => total + item.duration, 0)
const INITIAL_BLINK_MIN_MS = 2500
const INITIAL_BLINK_JITTER_MS = 2200
const BLINK_MIN_MS = 2500
const BLINK_JITTER_MS = 3000

export function avatarMotionProfile(state: AvatarMotionState) {
  return state === 'speaking'
    ? { breath: 0.017, sway: 0.8, tilt: 1.8, speed: 1.16, blinkIntervalScale: 1 }
    : state === 'listening'
      ? { breath: 0.008, sway: 0.3, tilt: 0.55, speed: 0.78, blinkIntervalScale: 1.35 }
      : state === 'thinking'
        ? { breath: 0.012, sway: 0.45, tilt: 1.45, speed: 0.64, blinkIntervalScale: 1.08 }
        : { breath: 0.012, sway: 0.6, tilt: 1.1, speed: 0.86, blinkIntervalScale: 1 }
}

function clamp01(value: number) {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0
}

function systemReducedMotionQuery() {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : undefined
  }
  catch {
    return undefined
  }
}

function previewShapeAt(elapsed: number) {
  let cursor = ((elapsed % PREVIEW_DURATION) + PREVIEW_DURATION) % PREVIEW_DURATION
  for (const item of PREVIEW_SEQUENCE) {
    if (cursor < item.duration)
      return item.shape
    cursor -= item.duration
  }
  return 'closed' as const
}

export function createAvatarMotionController(options: MotionControllerOptions = {}) {
  const state = shallowRef<AvatarMotionState>('idle')
  const mouthShape = shallowRef<AvatarMouthShape>('closed')
  const mouthWeight = shallowRef(0)
  const audioLevel = shallowRef(0)
  const eyesClosed = shallowRef(false)
  const breathScale = shallowRef(1)
  const swayX = shallowRef(0)
  const headTilt = shallowRef(0)
  const previewActive = shallowRef(false)
  const idleMotionEnabled = shallowRef(true)
  const previewStrength = shallowRef(0.9)
  const reducedMotionQuery = options.reducedMotion === undefined ? systemReducedMotionQuery() : undefined
  const reducedMotion = shallowRef(options.reducedMotion ?? reducedMotionQuery?.matches ?? false)
  let releaseReducedMotionListener = () => {}
  const now = options.now ?? (() => typeof performance !== 'undefined' ? performance.now() : Date.now())
  const random = options.random ?? Math.random
  const random01 = () => clamp01(random())
  const requestFrame = options.requestFrame
    ?? (typeof globalThis.requestAnimationFrame === 'function'
      ? globalThis.requestAnimationFrame.bind(globalThis)
      : callback => setTimeout(() => callback(now()), 16) as unknown as number)
  const cancelFrame = options.cancelFrame
    ?? (typeof globalThis.cancelAnimationFrame === 'function'
      ? globalThis.cancelAnimationFrame.bind(globalThis)
      : id => clearTimeout(id))

  let disposed = false
  let visible = true
  let frameId: number | undefined
  let lastFrameAt = now()
  const startedAt = lastFrameAt
  let nextBlinkAt = startedAt + INITIAL_BLINK_MIN_MS + random01() * INITIAL_BLINK_JITTER_MS
  let blinkUntil = 0
  let previewStartedAt = startedAt
  let targetMouthShape: AvatarMouthShape = 'closed'
  let targetMouthWeight = 0
  let audioMouthShape: AvatarMouthShape | undefined
  let mouthSource: 'manual' | 'audio' | 'preview' = 'manual'
  let previewPreviousState: AvatarMotionState = 'idle'

  function schedule() {
    if (!disposed && visible && frameId === undefined)
      frameId = requestFrame(frame)
  }

  function updatePreview(at: number) {
    targetMouthShape = previewShapeAt(at - previewStartedAt)
    targetMouthWeight = targetMouthShape === 'closed' ? 0 : previewStrength.value
  }

  function updateAudioMouth() {
    const level = audioLevel.value
    if (state.value !== 'speaking' || level < 0.006) {
      targetMouthShape = 'closed'
      targetMouthWeight = 0
      return
    }
    const speechEnergy = clamp01((level - 0.006) / 0.12)
    targetMouthWeight = 0.18 + Math.sqrt(speechEnergy) * 0.82
    targetMouthShape = audioMouthShape && audioMouthShape !== 'closed'
      ? audioMouthShape
      : targetMouthWeight >= 0.68 ? 'wide' : targetMouthWeight >= 0.42 ? 'round' : 'small'
  }

  function updateMouth(at: number, delta: number) {
    if (previewActive.value)
      updatePreview(at)
    else if (mouthSource === 'audio')
      updateAudioMouth()
    const current = mouthWeight.value
    const duration = targetMouthWeight > current ? 80 : 140
    const weight = current + (targetMouthWeight - current) * Math.min(1, delta / duration)
    mouthWeight.value = weight < 0.005 ? 0 : weight
    if (targetMouthShape !== 'closed')
      mouthShape.value = targetMouthShape
    else if (mouthWeight.value === 0)
      mouthShape.value = 'closed'
  }

  function closeMouthImmediately() {
    targetMouthShape = 'closed'
    targetMouthWeight = 0
    mouthShape.value = 'closed'
    mouthWeight.value = 0
  }

  function updateBlink(at: number) {
    if (at >= nextBlinkAt) {
      blinkUntil = at + 90 + random01() * 50
      const profile = avatarMotionProfile(state.value)
      nextBlinkAt = at + (BLINK_MIN_MS + random01() * BLINK_JITTER_MS) * profile.blinkIntervalScale
    }
    eyesClosed.value = at < blinkUntil
  }

  function updateBody(at: number) {
    if (reducedMotion.value || !idleMotionEnabled.value) {
      breathScale.value = 1
      swayX.value = 0
      headTilt.value = 0
      return
    }
    const elapsed = (at - startedAt) / 1000
    const profile = avatarMotionProfile(state.value)
    breathScale.value = 1 + Math.sin(elapsed * Math.PI * profile.speed) * profile.breath
    swayX.value = Math.sin(elapsed * 0.72 * profile.speed) * profile.sway
    headTilt.value = Math.sin(elapsed * 0.58 * profile.speed) * profile.tilt
  }

  function frame(timestamp: number) {
    frameId = undefined
    if (disposed || !visible)
      return
    const at = Number.isFinite(timestamp) ? timestamp : now()
    const delta = Math.max(1, Math.min(64, at - lastFrameAt))
    lastFrameAt = at
    updateBlink(at)
    updateBody(at)
    updateMouth(at, delta)
    schedule()
  }

  const controller: AvatarMotionController = {
    setState(next) {
      if (disposed)
        return
      if (previewActive.value) {
        previewPreviousState = next
      }
      else {
        state.value = next
        if (next !== 'speaking') {
          audioLevel.value = 0
          audioMouthShape = undefined
          if (mouthSource === 'audio')
            mouthSource = 'manual'
          closeMouthImmediately()
        }
      }
    },
    setMouthShape(shape, weight = 1) {
      if (disposed)
        return
      mouthSource = 'manual'
      targetMouthShape = shape
      targetMouthWeight = shape === 'closed' ? 0 : clamp01(weight)
      schedule()
    },
    setAudioLevel(rms, shape) {
      if (disposed)
        return
      const level = clamp01(rms)
      if (level > 0 && previewActive.value)
        controller.stopPreview()
      mouthSource = 'audio'
      audioLevel.value = level
      audioMouthShape = shape
      if (level === 0) {
        audioMouthShape = undefined
        closeMouthImmediately()
      }
      schedule()
    },
    setPreviewStrength(weight) {
      if (!disposed)
        previewStrength.value = clamp01(weight)
    },
    setIdleMotionEnabled(enabled) {
      if (!disposed)
        idleMotionEnabled.value = enabled
    },
    setVisible(nextVisible) {
      if (disposed || visible === nextVisible)
        return
      visible = nextVisible
      if (!visible) {
        if (frameId !== undefined)
          cancelFrame(frameId)
        frameId = undefined
        controller.stopPreview()
        audioLevel.value = 0
        audioMouthShape = undefined
        mouthSource = 'manual'
        closeMouthImmediately()
        eyesClosed.value = false
        breathScale.value = 1
        swayX.value = 0
        headTilt.value = 0
      }
      else {
        lastFrameAt = now()
        schedule()
      }
    },
    blink() {
      if (!disposed) {
        blinkUntil = now() + 120
        schedule()
      }
    },
    startPreview() {
      if (disposed)
        return
      if (previewActive.value) {
        previewStartedAt = now()
        schedule()
        return
      }
      previewPreviousState = state.value
      previewActive.value = true
      mouthSource = 'preview'
      previewStartedAt = now()
      state.value = 'speaking'
      schedule()
    },
    stopPreview() {
      if (!previewActive.value)
        return
      previewActive.value = false
      mouthSource = 'manual'
      closeMouthImmediately()
      if (state.value === 'speaking')
        state.value = previewPreviousState
    },
    dispose() {
      if (disposed)
        return
      disposed = true
      if (frameId !== undefined)
        cancelFrame(frameId)
      frameId = undefined
      previewActive.value = false
      audioLevel.value = 0
      audioMouthShape = undefined
      closeMouthImmediately()
      eyesClosed.value = false
      breathScale.value = 1
      swayX.value = 0
      headTilt.value = 0
      releaseReducedMotionListener()
    },
  }

  function handleReducedMotionChange(event: MediaQueryListEvent) {
    if (disposed)
      return
    reducedMotion.value = event.matches
    if (event.matches) {
      breathScale.value = 1
      swayX.value = 0
      headTilt.value = 0
    }
    schedule()
  }

  if (reducedMotionQuery) {
    if (typeof reducedMotionQuery.addEventListener === 'function') {
      reducedMotionQuery.addEventListener('change', handleReducedMotionChange)
      releaseReducedMotionListener = () => reducedMotionQuery.removeEventListener('change', handleReducedMotionChange)
    }
    else {
      reducedMotionQuery.addListener?.(handleReducedMotionChange)
      releaseReducedMotionListener = () => reducedMotionQuery.removeListener?.(handleReducedMotionChange)
    }
  }

  schedule()

  return {
    controller,
    state,
    mouthShape,
    mouthWeight,
    audioLevel,
    eyesClosed,
    breathScale,
    swayX,
    headTilt,
    previewActive,
    previewStrength,
    idleMotionEnabled,
    reducedMotion,
  }
}
