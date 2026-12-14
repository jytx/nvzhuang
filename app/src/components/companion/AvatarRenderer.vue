<script setup lang="ts">
import type { OutfitLibrary } from '@/composables/character/useCharacter'
import type { PhotoAvatarDetectionError, PhotoAvatarLandmarks } from '@/composables/character/photoAvatarLandmarks'
import type { NormalizedRect, PixelSize } from '@/composables/character/photoAvatarMesh'
import type { AvatarMotionState, AvatarMouthShape } from '@/composables/character/useAvatarMotionController'
import { computed, nextTick, onMounted, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { FACES, OUTFITS } from '@/composables/character/catalog'
import { createDynamicAvatarRenderer } from '@/composables/character/dynamicAvatar'
import { resolvePhotoAvatarElement } from '@/composables/character/photoAvatarDom'
import { createPhotoAvatarLandmarkDetector, isAllowedPhotoAvatarSource, loadPhotoAvatarImage, pointsBoundingBox, releasePhotoAvatarImage } from '@/composables/character/photoAvatarLandmarks'
import { computeAspectFitRect, isValidNormalizedRect, normalizedRectToPixels } from '@/composables/character/photoAvatarMesh'
import PhotoAvatarCanvas from './PhotoAvatarCanvas.vue'

const props = withDefaults(defineProps<{
  modelId: string
  faceSrc?: string
  portraitSrc?: string
  poseId?: string
  outfitId?: string
  outfitLibrary?: OutfitLibrary
  speaking?: boolean
  audioLevel?: number
  audioMouthShape?: AvatarMouthShape
  motionState?: AvatarMotionState
  visible?: boolean
  debug?: boolean
  detectorStatus?: string
  faceBox?: NormalizedRect
  mouthBox?: NormalizedRect
}>(), {
  visible: true,
})

const {
  renderer,
  motionController,
  motionState: activeMotionState,
  model,
  poseId,
  outfitId,
  speaking,
  rms,
  mouthShape,
  mouthOpenness,
  eyesClosed,
  breathScale,
  swayX,
  headTilt,
  previewActive,
  previewStrength,
  idleMotionEnabled,
  runtimeMode,
} = createDynamicAvatarRenderer()
const missing = shallowRef<string[]>([])
const detector = createPhotoAvatarLandmarkDetector()
const detectedLandmarks = shallowRef<PhotoAvatarLandmarks>()
const detectionStatus = shallowRef('等待图片')
const stageRef = ref<unknown>()
const imageSize = shallowRef<PixelSize>({ width: 0, height: 0 })
const stageSize = shallowRef<PixelSize>({ width: 0, height: 0 })
const overlayEnabled = ref(true)
let detectionGeneration = 0
let detectionImageController: AbortController | undefined
let resizeObserver: ResizeObserver | undefined
let effectiveVisible = true
const trustedCatalogFaceSources = new Set(FACES.map(item => item.src))
function isAllowedAvatarSource(source: string | undefined): source is string {
  return !!source && (isAllowedPhotoAvatarSource(source) || trustedCatalogFaceSources.has(source))
}
const avatarSrc = computed(() => [props.portraitSrc, props.faceSrc, FACES.find(item => item.id === model.value.faceId)?.src, '/static/images/default-avatar.png']
  .find((src): src is string => isAllowedAvatarSource(src) && !missing.value.includes(src)))
const photoDetectionEnabled = computed(() => !!props.portraitSrc && avatarSrc.value === props.portraitSrc)
const photoCanvasActive = computed(() => photoDetectionEnabled.value && !!detectedLandmarks.value)
const outfitPreview = computed(() => OUTFITS.find(item => item.id === outfitId.value && item.library === (props.outfitLibrary ?? model.value.outfitLibrary)))
const motionStyle = computed(() => ({
  '--avatar-breath-scale': breathScale.value.toFixed(4),
  '--avatar-sway': `${swayX.value.toFixed(3)}%`,
  '--avatar-tilt': `${headTilt.value}deg`,
  '--audio-scale': (1 + rms.value * 2).toFixed(3),
}))
const runtimeLabel = computed(() => photoDetectionEnabled.value && detectedLandmarks.value && detectionStatus.value === '已定位'
  ? '照片动作 · 本地关键点'
  : photoDetectionEnabled.value
    ? '照片动作 · 整体模式'
    : runtimeMode.value === 'dynamic2d'
      ? '动态 2D · 音量嘴型'
      : runtimeMode.value === 'reduced-motion'
        ? '减少动态模式'
        : '静态降级')
const diagnosticsEnabled = computed(() => props.debug === true || import.meta.env.DEV)
const contentRect = computed(() => computeAspectFitRect(imageSize.value, stageSize.value))
const detectedMouthBox = computed(() => detectedLandmarks.value
  ? validBox(pointsBoundingBox([...detectedLandmarks.value.outerLips, ...detectedLandmarks.value.innerLips]))
  : undefined)
const leftEyeBox = computed(() => detectedLandmarks.value ? validBox(pointsBoundingBox(detectedLandmarks.value.leftEye)) : undefined)
const rightEyeBox = computed(() => detectedLandmarks.value ? validBox(pointsBoundingBox(detectedLandmarks.value.rightEye)) : undefined)
const activeFaceBox = computed(() => validBox(props.faceBox) ?? validBox(detectedLandmarks.value?.faceBox))
const activeMouthBox = computed(() => validBox(props.mouthBox) ?? detectedMouthBox.value)
const faceOverlayStyle = computed(() => activeFaceBox.value ? overlayStyle(activeFaceBox.value) : undefined)
const mouthOverlayStyle = computed(() => activeMouthBox.value ? overlayStyle(activeMouthBox.value) : undefined)
const leftEyeStyle = computed(() => leftEyeBox.value ? overlayStyle(leftEyeBox.value) : undefined)
const rightEyeStyle = computed(() => rightEyeBox.value ? overlayStyle(rightEyeBox.value) : undefined)
const detectorStatusLabel = computed(() => props.detectorStatus ?? detectionStatus.value)
const detectorHint = computed(() => detectionHint(detectorStatusLabel.value))
const mouthStyle = computed(() => {
  if (!activeMouthBox.value)
    return undefined
  const base = normalizedRectToPixels(activeMouthBox.value, contentRect.value)
  const widthScale = mouthShape.value === 'wide' ? 1.08 : mouthShape.value === 'round' ? 0.82 : mouthShape.value === 'small' ? 0.96 : 1
  const heightScale = mouthShape.value === 'closed' ? 0.2 : 0.45 + mouthOpenness.value * 2.8
  const width = base.width * widthScale
  const height = Math.max(1, base.height * heightScale)
  return {
    left: `${base.x + (base.width - width) / 2}px`,
    top: `${base.y + (base.height - height) / 2}px`,
    width: `${width}px`,
    height: `${height}px`,
  }
})

watch(() => props.modelId, id => void renderer.load(id).then(syncMotionVisibility).catch(() => {}), { immediate: true })
watch(() => props.poseId ?? model.value.poseId, renderer.setPose, { immediate: true })
watch(() => props.outfitId ?? model.value.outfitId, id => void renderer.setOutfit(id), { immediate: true })
watch(() => [props.speaking, props.motionState] as const, ([active, state]) => {
  renderer.setExpression(active ? 'speaking' : 'neutral')
  motionController.setState(state ?? (active ? 'speaking' : 'idle'))
}, { immediate: true })
watch(() => [props.audioLevel ?? 0, props.audioMouthShape] as const, ([level, shape]) => motionController.setAudioLevel(level, shape), { immediate: true })
watch(() => props.visible, syncMotionVisibility, { immediate: true })
watch(() => props.portraitSrc, resetPhotoDetection)
watch(() => [props.modelId, props.faceSrc], () => {
  if (props.portraitSrc)
    return
  resetPhotoDetection()
})
onMounted(() => {
  measureStage()
  syncMotionVisibility()
  const stage = resolvePhotoAvatarElement(stageRef.value)
  if (typeof ResizeObserver !== 'undefined' && stage) {
    resizeObserver = new ResizeObserver(measureStage)
    resizeObserver.observe(stage)
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function')
    window.addEventListener('resize', measureStage)
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function')
    document.addEventListener('visibilitychange', handleVisibilityChange)
})
onScopeDispose(() => {
  abortDetectionImageLoad()
  detector.dispose()
  renderer.dispose()
  resizeObserver?.disconnect()
  resizeObserver = undefined
  if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function')
    window.removeEventListener('resize', measureStage)
  if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function')
    document.removeEventListener('visibilitychange', handleVisibilityChange)
})

function resetPhotoDetection() {
  detectionGeneration++
  abortDetectionImageLoad()
  detector.invalidate()
  detectedLandmarks.value = undefined
  detectionStatus.value = props.portraitSrc ? '等待图片' : '整体动作'
  missing.value = []
  imageSize.value = { width: 0, height: 0 }
  motionController.stopPreview()
}

function markMissing() {
  if (avatarSrc.value)
    missing.value = [...missing.value, avatarSrc.value]
}

function recordImageMetrics(event: { detail?: { width?: number | string, height?: number | string }, target?: unknown }) {
  const width = Number(event.detail?.width)
  const height = Number(event.detail?.height)
  imageSize.value = Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
    ? { width, height }
    : { width: 0, height: 0 }
  void nextTick(measureStage)
  if (photoDetectionEnabled.value && !(props.faceBox && props.mouthBox)) {
    if (!effectiveVisible) {
      detectionStatus.value = '等待前台'
      return
    }
    void detectPhoto(event.target)
  }
}

async function detectPhoto(eventTarget?: unknown) {
  const source = avatarSrc.value
  if (!source || !photoDetectionEnabled.value)
    return
  if (!effectiveVisible) {
    detectionStatus.value = '等待前台'
    return
  }
  const requestGeneration = ++detectionGeneration
  abortDetectionImageLoad()
  const controller = new AbortController()
  detectionImageController = controller
  detector.invalidate()
  detectedLandmarks.value = undefined
  detectionStatus.value = '加载本地模型'
  let ownedImage: HTMLImageElement | undefined
  try {
    const nestedImage = resolvePhotoAvatarElement(stageRef.value)?.querySelector?.('.avatar-image img')
    const hasHtmlImage = typeof HTMLImageElement !== 'undefined'
    const loadedImage = hasHtmlImage && eventTarget instanceof HTMLImageElement
      ? eventTarget
      : hasHtmlImage && nestedImage instanceof HTMLImageElement
        ? nestedImage
        : ownedImage = await loadPhotoAvatarImage(source, controller.signal)
    if (requestGeneration !== detectionGeneration)
      return
    detectionStatus.value = '检测中'
    const result = await detector.detect(loadedImage)
    if (requestGeneration !== detectionGeneration || result.status === 'stale')
      return
    if (result.status === 'ready') {
      detectedLandmarks.value = result.landmarks
      detectionStatus.value = '已定位'
      return
    }
    detectionStatus.value = result.code
  }
  catch {
    if (requestGeneration === detectionGeneration)
      detectionStatus.value = 'avatar_detector_unavailable'
  }
  finally {
    releasePhotoAvatarImage(ownedImage)
    if (detectionImageController === controller)
      detectionImageController = undefined
  }
}

function abortDetectionImageLoad() {
  detectionImageController?.abort()
  detectionImageController = undefined
}

function measureStage() {
  const rect = resolvePhotoAvatarElement(stageRef.value)?.getBoundingClientRect?.()
  if (!rect)
    return
  if (!Number.isFinite(rect.width) || !Number.isFinite(rect.height) || rect.width <= 0 || rect.height <= 0)
    return
  stageSize.value = {
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  }
}

function handleVisibilityChange() {
  syncMotionVisibility()
}

function syncMotionVisibility() {
  const documentVisible = typeof document === 'undefined' || document.visibilityState !== 'hidden'
  const nextVisible = props.visible && documentVisible && runtimeMode.value !== 'static-fallback'
  motionController.setVisible(nextVisible)
  if (effectiveVisible === nextVisible)
    return
  effectiveVisible = nextVisible
  if (!nextVisible && ['加载本地模型', '检测中'].includes(detectionStatus.value)) {
    detectionGeneration++
    abortDetectionImageLoad()
    detector.invalidate()
    detectionStatus.value = '等待前台'
  }
  else if (nextVisible && detectionStatus.value === '等待前台' && photoDetectionEnabled.value && !detectedLandmarks.value) {
    void detectPhoto()
  }
}

function toggleIdleMotion() {
  motionController.setIdleMotionEnabled(!idleMotionEnabled.value)
}

function togglePreview() {
  if (previewActive.value)
    motionController.stopPreview()
  else
    motionController.startPreview()
}

function updatePreviewStrength(event: { detail?: { value?: number | string } }) {
  motionController.setPreviewStrength(Number(event.detail?.value) / 100)
}

function overlayStyle(rect: NormalizedRect) {
  const pixels = normalizedRectToPixels(rect, contentRect.value)
  return {
    left: `${pixels.x}px`,
    top: `${pixels.y}px`,
    width: `${pixels.width}px`,
    height: `${pixels.height}px`,
  }
}

function validBox(rect: NormalizedRect | null | undefined) {
  return isValidNormalizedRect(rect) ? rect : undefined
}

function formatSize(size: PixelSize) {
  return `${Math.round(size.width)}×${Math.round(size.height)}`
}

function formatRect(rect: { x: number, y: number, width: number, height: number }) {
  return `${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.width)}×${Math.round(rect.height)}`
}

function formatNormalizedRect(rect: NormalizedRect) {
  return `${rect.x.toFixed(3)},${rect.y.toFixed(3)} ${rect.width.toFixed(3)}×${rect.height.toFixed(3)}`
}

function detectionHint(status: string) {
  const hints: Partial<Record<PhotoAvatarDetectionError | 'avatar_renderer_unavailable', string>> = {
    avatar_detector_unavailable: '本地人脸检测暂不可用，当前仅保留整体动作',
    avatar_image_too_large: '图片尺寸过大，当前仅保留整体动作，请换用较小图片',
    avatar_face_not_found: '未识别到清晰正脸，当前仅保留整体动作',
    avatar_face_too_small: '照片中的脸部较小，当前仅保留整体动作',
    avatar_landmarks_invalid: '脸部定位结果不可靠，当前仅保留整体动作',
    avatar_renderer_unavailable: '当前环境不支持照片局部动画，已切换为整体动作',
  }
  return hints[status as keyof typeof hints]
}

function handleRendererUnavailable() {
  detectionStatus.value = 'avatar_renderer_unavailable'
}
</script>

<template>
  <view ref="stageRef" class="avatar-stage overflow-hidden rounded-xl bg-gray-100 dark:bg-gray-800" :class="[{ 'avatar-speaking': speaking, 'avatar-generated': avatarSrc === portraitSrc, 'avatar-eyes-closed': eyesClosed }, `pose-${poseId}`, `runtime-${runtimeMode}`]" :style="motionStyle">
    <view v-if="avatarSrc" class="avatar-motion-layer">
      <PhotoAvatarCanvas
        v-if="photoCanvasActive && detectedLandmarks"
        class="avatar-image"
        :src="avatarSrc"
        :landmarks="detectedLandmarks"
        :mouth-shape="mouthShape"
        :mouth-weight="mouthOpenness"
        :eyes-closed="eyesClosed"
        :label="`${model.displayName}的本地照片动态形象`"
        @unavailable="handleRendererUnavailable"
      />
      <image v-else :key="avatarSrc" class="avatar-image" :src="avatarSrc" mode="aspectFit" role="img" :aria-label="`${model.displayName}的${avatarSrc === portraitSrc ? '生成写真' : '动态 2D 形象'}`" @load="recordImageMetrics" @error="markMissing" />
      <view v-if="!photoCanvasActive && runtimeMode === 'dynamic2d' && leftEyeStyle && rightEyeStyle" class="avatar-eyelids" aria-hidden="true">
        <view class="avatar-eyelid" :style="leftEyeStyle" />
        <view class="avatar-eyelid" :style="rightEyeStyle" />
      </view>
      <view v-if="!photoCanvasActive && (speaking || previewActive) && runtimeMode !== 'static-fallback' && activeMouthBox" class="avatar-mouth" :class="`mouth-${mouthShape}`" :style="mouthStyle" aria-hidden="true" />
    </view>
    <view v-if="diagnosticsEnabled && overlayEnabled && activeFaceBox" class="avatar-debug-box avatar-debug-face" :style="faceOverlayStyle" aria-hidden="true" />
    <view v-if="diagnosticsEnabled && overlayEnabled && leftEyeBox" class="avatar-debug-box avatar-debug-eye" :style="leftEyeStyle" aria-hidden="true" />
    <view v-if="diagnosticsEnabled && overlayEnabled && rightEyeBox" class="avatar-debug-box avatar-debug-eye" :style="rightEyeStyle" aria-hidden="true" />
    <view v-if="diagnosticsEnabled && overlayEnabled && activeMouthBox" class="avatar-debug-box avatar-debug-mouth" :style="mouthOverlayStyle" aria-hidden="true" />
    <text v-if="!avatarSrc" class="avatar-fallback">
      {{ model.displayName }} · 暂无头像
    </text>
    <image v-if="outfitPreview && avatarSrc !== portraitSrc" class="outfit-preview" :src="outfitPreview.src" mode="aspectFit" role="img" :aria-label="`选择的服装参考：${outfitPreview.label}`" />
    <view v-if="speaking || previewActive" class="avatar-indicator" aria-hidden="true" />
    <text class="avatar-runtime-label">{{ runtimeLabel }}</text>
    <text v-if="detectorHint" class="avatar-detector-hint">{{ detectorHint }}</text>
    <view v-if="diagnosticsEnabled" data-testid="avatar-motion-panel" class="avatar-motion-panel">
      <button data-testid="avatar-idle-toggle" @tap="toggleIdleMotion">
        {{ idleMotionEnabled ? '关闭待机动作' : '开启待机动作' }}
      </button>
      <button data-testid="avatar-blink" @tap="motionController.blink()">
        眨眼一次
      </button>
      <button data-testid="avatar-preview" @tap="togglePreview">
        {{ previewActive ? '停止口型' : '测试口型' }}
      </button>
      <button data-testid="avatar-overlay-toggle" @tap="overlayEnabled = !overlayEnabled">
        {{ overlayEnabled ? '隐藏覆盖层' : '显示覆盖层' }}
      </button>
      <text>口型强度 {{ Math.round(previewStrength * 100) }}%</text>
      <slider data-testid="avatar-preview-strength" :value="Math.round(previewStrength * 100)" :min="10" :max="100" :step="5" @change="updatePreviewStrength" />
    </view>
    <view v-if="diagnosticsEnabled" data-testid="avatar-diagnostics" class="avatar-diagnostics">
      <text>运行 {{ runtimeMode }}</text>
      <text>动作 {{ activeMotionState }}</text>
      <text>检测 {{ detectorStatusLabel }}</text>
      <text>原图 {{ formatSize(imageSize) }}</text>
      <text>画布 {{ formatSize(stageSize) }}</text>
      <text>内容 {{ formatRect(contentRect) }}</text>
      <text>脸框 {{ activeFaceBox ? formatNormalizedRect(activeFaceBox) : '--' }}</text>
      <text>嘴框 {{ activeMouthBox ? formatNormalizedRect(activeMouthBox) : '--' }}</text>
    </view>
  </view>
</template>

<style scoped>
.avatar-stage {
  position: relative;
  height: clamp(192px, 36vh, 340px);
}
.avatar-motion-layer {
  position: relative;
  width: 100%;
  height: 100%;
  transform: translateX(var(--avatar-sway)) scaleY(var(--avatar-breath-scale)) rotate(var(--avatar-tilt));
  transform-origin: 50% 72%;
  transition: transform 80ms linear;
}
.avatar-image {
  display: block;
  width: 100%;
  height: 100%;
}
.avatar-fallback {
  display: grid;
  height: 100%;
  place-items: center;
}
.outfit-preview {
  position: absolute;
  right: 8px;
  bottom: 8px;
  width: 52px;
  height: 60px;
  border-radius: 8px;
}
.avatar-indicator {
  position: absolute;
  bottom: 12px;
  left: calc(50% - 8px);
  width: 16px;
  height: 5px;
  border-radius: 12px;
  background: var(--wot-color-theme, #7635d1);
}
.avatar-speaking .avatar-indicator {
  transform: scaleY(var(--audio-scale));
  transition: transform 90ms ease;
}
.avatar-runtime-label {
  position: absolute;
  top: 10px;
  left: 10px;
  padding: 3px 7px;
  border: 1px solid rgb(255 255 255 / 45%);
  border-radius: 999px;
  color: white;
  background: rgb(17 24 39 / 62%);
  font-size: 10px;
  line-height: 1.4;
  backdrop-filter: blur(4px);
}
.avatar-detector-hint {
  position: absolute;
  top: 38px;
  left: 10px;
  max-width: calc(100% - 20px);
  padding: 3px 7px;
  border-radius: 6px;
  color: white;
  background: rgb(17 24 39 / 62%);
  font-size: 10px;
  line-height: 1.4;
}
.avatar-diagnostics {
  position: absolute;
  right: 8px;
  bottom: 8px;
  display: grid;
  gap: 1px;
  max-width: calc(100% - 16px);
  padding: 5px 7px;
  border-radius: 6px;
  background: rgb(17 24 39 / 72%);
  color: white;
  font-size: 9px;
  line-height: 1.25;
  pointer-events: none;
}
.avatar-motion-panel {
  position: absolute;
  bottom: 8px;
  left: 8px;
  z-index: 4;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  width: min(230px, calc(100% - 16px));
  padding: 6px;
  border-radius: 8px;
  background: rgb(17 24 39 / 78%);
  color: white;
  font-size: 10px;
}
.avatar-motion-panel button {
  min-height: 26px;
  margin: 0;
  padding: 2px 5px;
  border-radius: 5px;
  background: rgb(255 255 255 / 92%);
  color: #111827;
  font-size: 10px;
  line-height: 1.2;
}
.avatar-motion-panel button::after {
  border: 0;
}
.avatar-motion-panel text,
.avatar-motion-panel slider {
  grid-column: 1 / -1;
}
.avatar-diagnostics text {
  display: block;
}
.avatar-debug-box {
  position: absolute;
  z-index: 2;
  box-sizing: border-box;
  pointer-events: none;
}
.avatar-debug-face {
  border: 1px solid rgb(45 212 191 / 90%);
}
.avatar-debug-mouth {
  border: 1px solid rgb(251 113 133 / 95%);
}
.avatar-debug-eye {
  border: 1px solid rgb(250 204 21 / 95%);
}
.avatar-mouth {
  position: absolute;
  z-index: 3;
  box-sizing: border-box;
  border: 1px solid rgb(255 255 255 / 48%);
  border-radius: 50%;
  background: rgb(102 24 48 / 82%);
  box-shadow: 0 1px 4px rgb(17 24 39 / 38%);
  transform-origin: center;
  transition:
    width 80ms linear,
    height 80ms linear,
    transform 80ms linear;
}
.mouth-round {
  border-radius: 46%;
}
.avatar-eyelids {
  position: absolute;
  inset: 0;
  opacity: 0;
  transition: opacity 45ms linear;
}
.avatar-eyes-closed .avatar-eyelids {
  opacity: 0.72;
}
.avatar-eyelid {
  position: absolute;
  box-sizing: border-box;
  border-top: 2px solid rgb(59 30 38 / 82%);
  border-radius: 50%;
  background: rgb(116 76 72 / 18%);
}
.runtime-static-fallback .avatar-motion-layer,
.runtime-reduced-motion .avatar-motion-layer {
  transform: none;
  transition: none;
}
@media (prefers-reduced-motion: reduce) {
  .avatar-motion-layer {
    transform: none;
    transition: none;
  }
  .avatar-mouth,
  .avatar-eyelids,
  .avatar-speaking .avatar-indicator {
    transition: none;
  }
  .avatar-speaking .avatar-indicator {
    transform: none;
  }
}
</style>
