<script setup lang="ts">
import type { PhotoAvatarLandmarks } from '@/composables/character/photoAvatarLandmarks'
import type { MeshTriangle, PixelRect, PixelSize } from '@/composables/character/photoAvatarMesh'
import type { AvatarMouthShape } from '@/composables/character/useAvatarMotionController'
import { computed, nextTick, onMounted, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { resolvePhotoAvatarCanvas, resolvePhotoAvatarElement } from '@/composables/character/photoAvatarDom'
import { isAllowedPhotoAvatarSource, loadPhotoAvatarImage, pointsBoundingBox, releasePhotoAvatarImage } from '@/composables/character/photoAvatarLandmarks'
import { buildPhotoAvatarEyeMesh, buildPhotoAvatarMouthMesh, computeAspectFitRect, normalizedPointToPixels, normalizedRectToPixels } from '@/composables/character/photoAvatarMesh'

const props = defineProps<{
  src: string
  landmarks: PhotoAvatarLandmarks
  mouthShape: AvatarMouthShape
  mouthWeight: number
  eyesClosed: boolean
  label?: string
}>()
const emit = defineEmits<{
  unavailable: []
}>()

const canvasRef = ref<unknown>()
const loadedImage = shallowRef<HTMLImageElement>()
const viewport = shallowRef<PixelSize>({ width: 0, height: 0 })
const pixelRatio = shallowRef(1)
const rendererAvailable = ref(true)
const safeMouthWeight = computed(() => Number.isFinite(props.mouthWeight) ? Math.max(0, Math.min(1, props.mouthWeight)) : 0)
const safeFallbackSrc = computed(() => isAllowedPhotoAvatarSource(props.src) ? props.src : '')
const MAX_CANVAS_BUFFER_DIMENSION = 4096
const MAX_CANVAS_BUFFER_PIXELS = 8 * 1024 * 1024
let imageGeneration = 0
let imageLoadController: AbortController | undefined
let unavailableEmitted = false
let resizeObserver: ResizeObserver | undefined
let pageVisible = typeof document === 'undefined' || !document.hidden

watch(() => props.src, loadImage, { immediate: true })
watch([
  loadedImage,
  viewport,
  pixelRatio,
  () => props.landmarks,
  () => props.mouthShape,
  safeMouthWeight,
  () => props.eyesClosed,
], () => renderFrame(), { flush: 'post' })

onMounted(() => {
  measureCanvas()
  const canvasHost = resolvePhotoAvatarElement(canvasRef.value)
  if (typeof ResizeObserver !== 'undefined' && canvasHost) {
    resizeObserver = new ResizeObserver(measureCanvas)
    resizeObserver.observe(canvasHost)
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function')
    window.addEventListener('resize', measureCanvas)
  if (typeof document !== 'undefined')
    document.addEventListener('visibilitychange', handleVisibilityChange)
})

onScopeDispose(() => {
  imageGeneration++
  imageLoadController?.abort()
  imageLoadController = undefined
  releaseLoadedImage()
  releaseCanvasBuffer()
  resizeObserver?.disconnect()
  resizeObserver = undefined
  if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function')
    window.removeEventListener('resize', measureCanvas)
  if (typeof document !== 'undefined')
    document.removeEventListener('visibilitychange', handleVisibilityChange)
})

async function loadImage() {
  const generation = ++imageGeneration
  imageLoadController?.abort()
  const controller = new AbortController()
  imageLoadController = controller
  releaseLoadedImage()
  rendererAvailable.value = true
  unavailableEmitted = false
  try {
    const image = await loadPhotoAvatarImage(props.src, controller.signal)
    if (generation !== imageGeneration) {
      releasePhotoAvatarImage(image)
      return
    }
    loadedImage.value = image
    await nextTick()
    measureCanvas()
    renderFrame()
  }
  catch {
    if (generation === imageGeneration)
      markUnavailable()
  }
  finally {
    if (imageLoadController === controller)
      imageLoadController = undefined
  }
}

function releaseLoadedImage() {
  const image = loadedImage.value
  loadedImage.value = undefined
  releasePhotoAvatarImage(image)
}

function measureCanvas() {
  const canvas = resolvePhotoAvatarCanvas(canvasRef.value)
  if (!canvas)
    return
  const ownRect = canvas.getBoundingClientRect?.()
  const parentRect = canvas.parentElement?.getBoundingClientRect?.()
  const measuredWidth = canvas.clientWidth || canvas.parentElement?.clientWidth || ownRect?.width || parentRect?.width || 0
  const measuredHeight = canvas.clientHeight || canvas.parentElement?.clientHeight || ownRect?.height || parentRect?.height || 0
  if (!Number.isFinite(measuredWidth) || !Number.isFinite(measuredHeight) || measuredWidth <= 0 || measuredHeight <= 0)
    return
  const width = Math.round(measuredWidth)
  const height = Math.round(measuredHeight)
  const deviceRatio = typeof window !== 'undefined' ? window.devicePixelRatio : 1
  const requestedRatio = Number.isFinite(deviceRatio) && deviceRatio > 0 ? Math.max(1, Math.min(2, deviceRatio)) : 1
  const areaRatio = Math.sqrt(MAX_CANVAS_BUFFER_PIXELS / width / height)
  const ratio = Math.min(
    requestedRatio,
    MAX_CANVAS_BUFFER_DIMENSION / width,
    MAX_CANVAS_BUFFER_DIMENSION / height,
    areaRatio,
  )
  if (pixelRatio.value !== ratio)
    pixelRatio.value = ratio
  if (width > 0 && height > 0 && (viewport.value.width !== width || viewport.value.height !== height))
    viewport.value = { width, height }
}

function handleVisibilityChange() {
  pageVisible = !document.hidden
  if (pageVisible) {
    measureCanvas()
    renderFrame()
  }
}

function renderFrame() {
  if (!rendererAvailable.value || !pageVisible)
    return
  const canvas = resolvePhotoAvatarCanvas(canvasRef.value)
  const image = loadedImage.value
  const width = viewport.value.width
  const height = viewport.value.height
  if (!canvas || !image || width <= 0 || height <= 0)
    return
  try {
    const context = canvas.getContext?.('2d')
    if (!context) {
      markUnavailable()
      return
    }
    rendererAvailable.value = true
    const ratio = pixelRatio.value
    const pixelWidth = Math.max(1, Math.min(MAX_CANVAS_BUFFER_DIMENSION, Math.floor(width * ratio)))
    const pixelHeight = Math.max(1, Math.min(MAX_CANVAS_BUFFER_DIMENSION, Math.floor(height * ratio)))
    if (canvas.width !== pixelWidth)
      canvas.width = pixelWidth
    if (canvas.height !== pixelHeight)
      canvas.height = pixelHeight
    const contextManagesPixelRatio = (context as CanvasRenderingContext2D & { __hidpi__?: boolean }).__hidpi__ === true
    context.setTransform(
      contextManagesPixelRatio ? 1 : pixelWidth / width,
      0,
      0,
      contextManagesPixelRatio ? 1 : pixelHeight / height,
      0,
      0,
    )
    context.clearRect(0, 0, width, height)
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    const content = computeAspectFitRect({ width: image.naturalWidth, height: image.naturalHeight }, { width, height })
    context.drawImage(image, content.x, content.y, content.width, content.height)
    drawMouth(context, image, content)
    if (props.eyesClosed)
      drawEyes(context, image, content)
  }
  catch {
    markUnavailable()
  }
}

function markUnavailable() {
  rendererAvailable.value = false
  releaseCanvasBuffer()
  if (!unavailableEmitted) {
    unavailableEmitted = true
    emit('unavailable')
  }
}

function releaseCanvasBuffer() {
  const canvas = resolvePhotoAvatarCanvas(canvasRef.value)
  if (!canvas)
    return
  try {
    canvas.width = 0
    canvas.height = 0
  }
  catch { /* A detached WebView canvas must not interrupt the remaining cleanup. */ }
}

function drawMouth(context: CanvasRenderingContext2D, image: HTMLImageElement, content: PixelRect) {
  const mesh = buildPhotoAvatarMouthMesh(props.landmarks, props.mouthShape, safeMouthWeight.value)
  if (!mesh || !mesh.triangles.length || !mesh.cavity)
    return
  const cavity = normalizedRectToPixels(mesh.cavity, content)
  context.save()
  try {
    context.beginPath()
    context.ellipse(cavity.x + cavity.width / 2, cavity.y + cavity.height / 2, cavity.width / 2, cavity.height / 2, 0, 0, Math.PI * 2)
    context.fillStyle = `rgba(45, 12, 24, ${Math.min(0.72, 0.28 + safeMouthWeight.value * 0.44)})`
    context.fill()
  }
  finally {
    context.restore()
  }
  drawMesh(context, image, content, mesh.triangles)
}

function drawEyes(context: CanvasRenderingContext2D, image: HTMLImageElement, content: PixelRect) {
  for (const points of [props.landmarks.leftEye, props.landmarks.rightEye]) {
    drawMesh(context, image, content, buildPhotoAvatarEyeMesh(points, props.landmarks.faceBox, 1))
    const eyeBox = pointsBoundingBox(points)
    if (!eyeBox)
      continue
    const eye = normalizedRectToPixels(eyeBox, content)
    context.save()
    try {
      context.beginPath()
      context.ellipse(eye.x + eye.width / 2, eye.y + eye.height / 2, eye.width * 0.48, Math.max(1, eye.height * 0.28), 0, 0, Math.PI * 2)
      context.fillStyle = 'rgba(104, 68, 64, 0.18)'
      context.fill()
      context.beginPath()
      context.moveTo(eye.x + eye.width * 0.08, eye.y + eye.height / 2)
      context.lineTo(eye.x + eye.width * 0.92, eye.y + eye.height / 2)
      context.strokeStyle = 'rgba(62, 38, 40, 0.68)'
      context.lineWidth = Math.max(1, eye.height * 0.08)
      context.stroke()
    }
    finally {
      context.restore()
    }
  }
}

function drawMesh(context: CanvasRenderingContext2D, image: HTMLImageElement, content: PixelRect, triangles: MeshTriangle[]) {
  for (const triangle of triangles) {
    const source = [triangle.a, triangle.b, triangle.c].map(vertex => ({
      x: vertex.source.x * image.naturalWidth,
      y: vertex.source.y * image.naturalHeight,
    }))
    const target = [triangle.a, triangle.b, triangle.c].map(vertex => normalizedPointToPixels(vertex.target, content))
    const transform = affineTransform(source, target)
    if (!transform)
      continue
    context.save()
    try {
      context.beginPath()
      context.moveTo(target[0].x, target[0].y)
      context.lineTo(target[1].x, target[1].y)
      context.lineTo(target[2].x, target[2].y)
      context.closePath()
      context.clip()
      context.transform(...transform)
      context.drawImage(image, 0, 0)
    }
    finally {
      context.restore()
    }
  }
}

function affineTransform(source: Array<{ x: number, y: number }>, target: Array<{ x: number, y: number }>) {
  const [s0, s1, s2] = source
  const [t0, t1, t2] = target
  const denominator = s0.x * (s1.y - s2.y) + s1.x * (s2.y - s0.y) + s2.x * (s0.y - s1.y)
  if (!Number.isFinite(denominator) || Math.abs(denominator) < 0.000001)
    return null
  const a = (t0.x * (s1.y - s2.y) + t1.x * (s2.y - s0.y) + t2.x * (s0.y - s1.y)) / denominator
  const c = (t0.x * (s2.x - s1.x) + t1.x * (s0.x - s2.x) + t2.x * (s1.x - s0.x)) / denominator
  const e = (t0.x * (s1.x * s2.y - s2.x * s1.y) + t1.x * (s2.x * s0.y - s0.x * s2.y) + t2.x * (s0.x * s1.y - s1.x * s0.y)) / denominator
  const b = (t0.y * (s1.y - s2.y) + t1.y * (s2.y - s0.y) + t2.y * (s0.y - s1.y)) / denominator
  const d = (t0.y * (s2.x - s1.x) + t1.y * (s0.x - s2.x) + t2.y * (s1.x - s0.x)) / denominator
  const f = (t0.y * (s1.x * s2.y - s2.x * s1.y) + t1.y * (s2.x * s0.y - s0.x * s2.y) + t2.y * (s0.x * s1.y - s1.x * s0.y)) / denominator
  const transform = [a, b, c, d, e, f] as const
  return transform.every(Number.isFinite) ? transform : null
}
</script>

<template>
  <view class="photo-avatar-canvas-host">
    <canvas v-show="rendererAvailable" ref="canvasRef" class="photo-avatar-canvas" role="img" :aria-hidden="!rendererAvailable" :aria-label="label || '本地照片动态形象'" />
    <image v-if="!rendererAvailable && safeFallbackSrc" class="photo-avatar-canvas-fallback" :src="safeFallbackSrc" mode="aspectFit" role="img" :aria-label="label || '静态照片形象'" />
  </view>
</template>

<style scoped>
.photo-avatar-canvas-host,
.photo-avatar-canvas,
.photo-avatar-canvas-fallback {
  display: block;
  width: 100%;
  height: 100%;
}
.photo-avatar-canvas-host {
  position: relative;
}
.photo-avatar-canvas-fallback {
  position: absolute;
  inset: 0;
}
</style>
