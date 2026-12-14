import type { AvatarRenderer } from './staticAvatar'
import type { AvatarMouthShape } from './useAvatarMotionController'
import { computed, shallowRef, watch } from 'vue'
import { CHARACTERS, OUTFITS, POSES } from './catalog'
import { createAvatarMotionController } from './useAvatarMotionController'

export type { AvatarMouthShape } from './useAvatarMotionController'
export type AvatarRuntimeMode = 'dynamic2d' | 'reduced-motion' | 'static-fallback'

export function normalizeAvatarAudioLevel(level: number) {
  return Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0
}

export function avatarMouthForLevel(level: number, speaking: boolean): { openness: number, shape: AvatarMouthShape } {
  if (!speaking)
    return { openness: 0, shape: 'closed' }
  const openness = Math.max(0.12, Math.min(1, Math.sqrt(normalizeAvatarAudioLevel(level)) * 1.8))
  const shape = openness >= 0.72 ? 'wide' : openness >= 0.42 ? 'round' : 'small'
  return { openness, shape }
}

export function createDynamicAvatarRenderer() {
  const model = shallowRef(CHARACTERS[0])
  const poseId = shallowRef(model.value.poseId)
  const outfitId = shallowRef(model.value.outfitId)
  const speaking = shallowRef(false)
  const motion = createAvatarMotionController()
  const runtimeMode = shallowRef<AvatarRuntimeMode>(motion.reducedMotion.value ? 'reduced-motion' : 'dynamic2d')
  const breath = computed(() => (motion.breathScale.value - 1) * 100)
  let disposed = false
  const stopReducedMotionWatch = watch(motion.reducedMotion, (enabled) => {
    if (!disposed && runtimeMode.value !== 'static-fallback')
      runtimeMode.value = enabled ? 'reduced-motion' : 'dynamic2d'
  }, { flush: 'sync' })

  const renderer: AvatarRenderer = {
    async load(modelId) {
      const next = CHARACTERS.find(item => item.avatarModelId === modelId)
      if (!next) {
        if (!disposed) {
          runtimeMode.value = 'static-fallback'
          motion.controller.setVisible(false)
        }
        throw new Error('avatar_asset_missing')
      }
      if (!disposed) {
        model.value = next
        runtimeMode.value = motion.reducedMotion.value ? 'reduced-motion' : 'dynamic2d'
        motion.controller.setVisible(true)
      }
    },
    setExpression(name, weight = 1) {
      if (disposed)
        return
      speaking.value = name === 'speaking' && weight > 0
      motion.controller.setState(speaking.value ? 'speaking' : 'idle')
      if (!speaking.value && !motion.previewActive.value)
        motion.controller.setMouthShape('closed')
    },
    setPose(id) {
      if (!disposed && POSES.some(item => item.id === id))
        poseId.value = id
    },
    async setOutfit(id) {
      if (!disposed && OUTFITS.some(item => item.id === id))
        outfitId.value = id
    },
    feedAudioLevel(level) {
      if (!disposed)
        motion.controller.setAudioLevel(normalizeAvatarAudioLevel(level))
    },
    dispose() {
      disposed = true
      speaking.value = false
      stopReducedMotionWatch()
      motion.controller.dispose()
    },
  }

  return {
    renderer,
    motionController: motion.controller,
    motionState: motion.state,
    model,
    poseId,
    outfitId,
    speaking,
    rms: motion.audioLevel,
    mouthShape: motion.mouthShape,
    mouthOpenness: motion.mouthWeight,
    eyesClosed: motion.eyesClosed,
    breath,
    breathScale: motion.breathScale,
    swayX: motion.swayX,
    headTilt: motion.headTilt,
    previewActive: motion.previewActive,
    previewStrength: motion.previewStrength,
    idleMotionEnabled: motion.idleMotionEnabled,
    runtimeMode,
  }
}
