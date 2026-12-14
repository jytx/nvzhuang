import type { FaceLandmarkerResult, ImageSource, NormalizedLandmark } from '@mediapipe/tasks-vision'
import type { NormalizedRect, PixelSize } from './photoAvatarMesh'
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision'

export interface NormalizedPoint {
  x: number
  y: number
  z?: number
}

export interface PhotoAvatarLandmarks {
  faceBox: NormalizedRect
  leftEye: NormalizedPoint[]
  rightEye: NormalizedPoint[]
  outerLips: NormalizedPoint[]
  innerLips: NormalizedPoint[]
  confidence: number
}

export type PhotoAvatarDetectionError
  = | 'avatar_detector_unavailable'
    | 'avatar_image_too_large'
    | 'avatar_face_not_found'
    | 'avatar_face_too_small'
    | 'avatar_landmarks_invalid'

export type PhotoAvatarDetectionResult
  = | { status: 'ready', landmarks: PhotoAvatarLandmarks }
    | { status: 'stale' }
    | { status: 'error', code: PhotoAvatarDetectionError }

interface FaceLandmarkerLike {
  detect: (image: ImageSource) => Pick<FaceLandmarkerResult, 'faceLandmarks'>
  close?: () => void
}

interface DetectorOptions {
  loadLandmarker?: () => Promise<FaceLandmarkerLike>
  minFacePixels?: number
  createCropSource?: (image: HTMLImageElement, crop: NormalizedRect) => ImageSource | null
  yieldControl?: () => Promise<void>
}

const WASM_ROOT = '/static/models/mediapipe/wasm'
const MODEL_PATH = '/static/models/mediapipe/face_landmarker.task'
const LEFT_EYE_INDICES = [33, 160, 158, 133, 153, 144]
const RIGHT_EYE_INDICES = [362, 385, 387, 263, 373, 380]
const OUTER_LIP_INDICES = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185]
const INNER_LIP_INDICES = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191]
const REQUIRED_POINT_COUNT = 468
const MAX_DATA_IMAGE_CHARS = 25 * 1024 * 1024
const MODEL_LOAD_TIMEOUT_MS = 15_000
const IMAGE_LOAD_TIMEOUT_MS = 15_000
const DEFAULT_MIN_FACE_PIXELS = 72
const MAX_PHOTO_AVATAR_DIMENSION = 8192
const MAX_PHOTO_AVATAR_PIXELS = 24_000_000
const FALLBACK_CROP_MAX_DIMENSION = 1024
const FALLBACK_CROPS: NormalizedRect[] = [
  { x: 0.15, y: 0, width: 0.7, height: 0.55 },
  { x: 0.15, y: 0.225, width: 0.7, height: 0.55 },
  { x: 0.15, y: 0.45, width: 0.7, height: 0.55 },
  { x: 0.25, y: 0, width: 0.5, height: 0.4 },
  { x: 0.25, y: 0.15, width: 0.5, height: 0.4 },
  { x: 0.25, y: 0.3, width: 0.5, height: 0.4 },
  { x: 0, y: 0, width: 0.6, height: 0.55 },
  { x: 0.4, y: 0, width: 0.6, height: 0.55 },
  { x: 0, y: 0.45, width: 0.6, height: 0.55 },
  { x: 0.4, y: 0.45, width: 0.6, height: 0.55 },
]
const ALLOWED_DATA_IMAGE = /^data:image\/(?:jpeg|png|webp);base64,([a-z0-9+/]+={0,2})$/i
let sharedLandmarker: Promise<FaceLandmarkerLike> | undefined

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, onLateResolve?: (value: T) => void) {
  return new Promise<T>((resolve, reject) => {
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      reject(new Error('avatar_detector_unavailable'))
    }, timeoutMs)
    promise.then(
      (value) => {
        if (timedOut) {
          try {
            onLateResolve?.(value)
          }
          catch { /* Late cleanup must not create an unhandled rejection. */ }
          return
        }
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        if (timedOut)
          return
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

function yieldToMainThread() {
  return new Promise<void>(resolve => setTimeout(resolve, 0))
}

function finitePoint(point: NormalizedPoint | undefined): point is NormalizedPoint {
  return !!point
    && Number.isFinite(point.x)
    && Number.isFinite(point.y)
    && (point.z === undefined || Number.isFinite(point.z))
    && point.x >= 0
    && point.x <= 1
    && point.y >= 0
    && point.y <= 1
}

function validateImageSize(size: PixelSize): PhotoAvatarDetectionError | undefined {
  if (!Number.isFinite(size.width) || !Number.isFinite(size.height) || size.width <= 0 || size.height <= 0)
    return 'avatar_landmarks_invalid'
  if (size.width > MAX_PHOTO_AVATAR_DIMENSION
    || size.height > MAX_PHOTO_AVATAR_DIMENSION
    || size.width * size.height > MAX_PHOTO_AVATAR_PIXELS) {
    return 'avatar_image_too_large'
  }
  return undefined
}

function pickPoints(points: NormalizedPoint[], indices: number[]) {
  return indices.map(index => points[index])
}

export function pointsBoundingBox(points: NormalizedPoint[]): NormalizedRect | null {
  if (!points.length || points.some(point => !finitePoint(point)))
    return null
  const xs = points.map(point => point.x)
  const ys = points.map(point => point.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return {
    x,
    y,
    width: Math.max(...xs) - x,
    height: Math.max(...ys) - y,
  }
}

export function isAllowedPhotoAvatarSource(source: string, pageOrigin = typeof window !== 'undefined' ? window.location.origin : '') {
  if (source.startsWith('data:')) {
    if (source.length > MAX_DATA_IMAGE_CHARS)
      return false
    const match = ALLOWED_DATA_IMAGE.exec(source)
    return !!match && match[1].length % 4 === 0
  }
  if (!pageOrigin)
    return false
  try {
    const url = new URL(source, pageOrigin)
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    return !url.username && !url.password
      && (url.origin === pageOrigin || loopback)
      && (url.protocol === 'https:' || (url.protocol === 'http:' && loopback))
  }
  catch {
    return false
  }
}

export function releasePhotoAvatarImage(image: HTMLImageElement | undefined) {
  if (!image)
    return
  image.onload = null
  image.onerror = null
  try {
    image.src = ''
  }
  catch { /* Some WebViews can detach an image while its source setter is unavailable. */ }
}

export function loadPhotoAvatarImage(source: string, signal?: AbortSignal) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    if (typeof Image === 'undefined' || !isAllowedPhotoAvatarSource(source) || signal?.aborted) {
      reject(new Error('avatar_detector_unavailable'))
      return
    }
    const image = new Image()
    let settled = false
    let timer: ReturnType<typeof setTimeout>
    let abort = () => {}
    const finish = (loaded?: HTMLImageElement, errorCode = 'avatar_detector_unavailable') => {
      if (settled)
        return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      image.onload = null
      image.onerror = null
      if (loaded) {
        resolve(loaded)
      }
      else {
        releasePhotoAvatarImage(image)
        reject(new Error(errorCode))
      }
    }
    abort = () => finish()
    timer = setTimeout(() => finish(), IMAGE_LOAD_TIMEOUT_MS)
    signal?.addEventListener('abort', abort, { once: true })
    try {
      image.decoding = 'async'
      image.onload = () => {
        try {
          const width = image.naturalWidth || image.width
          const height = image.naturalHeight || image.height
          const sizeError = validateImageSize({ width, height })
          finish(sizeError ? undefined : image, sizeError === 'avatar_image_too_large' ? sizeError : undefined)
        }
        catch {
          finish()
        }
      }
      image.onerror = () => finish()
      image.src = source
    }
    catch {
      finish()
    }
  })
}

function rectContains(outer: NormalizedRect, inner: NormalizedRect, tolerance = 0.01) {
  return inner.x >= outer.x - tolerance
    && inner.y >= outer.y - tolerance
    && inner.x + inner.width <= outer.x + outer.width + tolerance
    && inner.y + inner.height <= outer.y + outer.height + tolerance
}

function normalizePoints(points: NormalizedLandmark[]): NormalizedPoint[] {
  return points.map(point => ({ x: point.x, y: point.y, z: point.z }))
}

function mapCropLandmarks(faces: NormalizedLandmark[][], crop: NormalizedRect): NormalizedLandmark[][] {
  return faces.map(face => face.map(point => ({
    ...point,
    x: crop.x + point.x * crop.width,
    y: crop.y + point.y * crop.height,
    z: point.z * crop.width,
  })))
}

function createDefaultCropSource(image: HTMLImageElement, crop: NormalizedRect): ImageSource | null {
  if (typeof document === 'undefined')
    return null
  const sourceWidth = image.naturalWidth || image.width
  const sourceHeight = image.naturalHeight || image.height
  const cropWidth = sourceWidth * crop.width
  const cropHeight = sourceHeight * crop.height
  if (cropWidth <= 0 || cropHeight <= 0)
    return null
  const scale = FALLBACK_CROP_MAX_DIMENSION / Math.max(cropWidth, cropHeight)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(cropWidth * scale))
  canvas.height = Math.max(1, Math.round(cropHeight * scale))
  const context = canvas.getContext('2d')
  if (!context)
    return null
  try {
    context.drawImage(
      image,
      sourceWidth * crop.x,
      sourceHeight * crop.y,
      cropWidth,
      cropHeight,
      0,
      0,
      canvas.width,
      canvas.height,
    )
    return canvas
  }
  catch {
    return null
  }
}

function releaseCropSource(source: ImageSource) {
  if (typeof HTMLCanvasElement !== 'undefined' && source instanceof HTMLCanvasElement) {
    source.width = 0
    source.height = 0
  }
}

function validateFace(points: NormalizedPoint[], imageSize: PixelSize, minFacePixels: number): PhotoAvatarDetectionResult {
  if (points.length < REQUIRED_POINT_COUNT || points.some(point => !finitePoint(point)))
    return { status: 'error', code: 'avatar_landmarks_invalid' }
  const faceBox = pointsBoundingBox(points)
  const leftEye = pickPoints(points, LEFT_EYE_INDICES)
  const rightEye = pickPoints(points, RIGHT_EYE_INDICES)
  const outerLips = pickPoints(points, OUTER_LIP_INDICES)
  const innerLips = pickPoints(points, INNER_LIP_INDICES)
  const leftEyeBox = pointsBoundingBox(leftEye)
  const rightEyeBox = pointsBoundingBox(rightEye)
  const mouthBox = pointsBoundingBox([...outerLips, ...innerLips])
  if (!faceBox || !leftEyeBox || !rightEyeBox || !mouthBox
    || faceBox.width <= 0 || faceBox.height <= 0
    || leftEyeBox.width <= 0 || leftEyeBox.height <= 0
    || rightEyeBox.width <= 0 || rightEyeBox.height <= 0
    || mouthBox.width <= 0 || mouthBox.height <= 0) {
    return { status: 'error', code: 'avatar_landmarks_invalid' }
  }
  if (faceBox.width * imageSize.width < minFacePixels || faceBox.height * imageSize.height < minFacePixels)
    return { status: 'error', code: 'avatar_face_too_small' }
  if (![leftEyeBox, rightEyeBox, mouthBox].every(region => rectContains(faceBox, region)))
    return { status: 'error', code: 'avatar_landmarks_invalid' }
  return {
    status: 'ready',
    landmarks: { faceBox, leftEye, rightEye, outerLips, innerLips, confidence: 1 },
  }
}

function candidateScore(landmarks: PhotoAvatarLandmarks) {
  const box = landmarks.faceBox
  const area = box.width * box.height
  const centerX = box.x + box.width / 2
  const centerY = box.y + box.height / 2
  const centerDistance = Math.hypot(centerX - 0.5, centerY - 0.5)
  return area - centerDistance * 0.05
}

function safeMinFacePixels(value: number) {
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_MIN_FACE_PIXELS
}

export function extractPhotoAvatarLandmarks(
  faces: NormalizedLandmark[][],
  imageSize: PixelSize,
  minFacePixels = DEFAULT_MIN_FACE_PIXELS,
): PhotoAvatarDetectionResult {
  const sizeError = validateImageSize(imageSize)
  if (sizeError)
    return { status: 'error', code: sizeError }
  if (!faces.length)
    return { status: 'error', code: 'avatar_face_not_found' }
  const minimumFacePixels = safeMinFacePixels(minFacePixels)
  const candidates = faces
    .map(face => validateFace(normalizePoints(face), imageSize, minimumFacePixels))
    .filter((result): result is Extract<PhotoAvatarDetectionResult, { status: 'ready' }> => result.status === 'ready')
    .sort((a, b) => candidateScore(b.landmarks) - candidateScore(a.landmarks))
  if (candidates.length)
    return candidates[0]
  const tooSmall = faces.some((face) => {
    const result = validateFace(normalizePoints(face), imageSize, minimumFacePixels)
    return result.status === 'error' && result.code === 'avatar_face_too_small'
  })
  return { status: 'error', code: tooSmall ? 'avatar_face_too_small' : 'avatar_landmarks_invalid' }
}

async function loadSharedLandmarker() {
  if (typeof WebAssembly === 'undefined')
    throw new Error('avatar_detector_unavailable')
  if (sharedLandmarker)
    return sharedLandmarker
  const pending = withTimeout((async () => {
    const fileset = await FilesetResolver.forVisionTasks(WASM_ROOT)
    return FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_PATH },
      runningMode: 'IMAGE',
      numFaces: 5,
      minFaceDetectionConfidence: 0.5,
      minFacePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
      outputFaceBlendshapes: false,
      outputFacialTransformationMatrixes: false,
    })
  })(), MODEL_LOAD_TIMEOUT_MS, landmarker => landmarker.close?.())
  sharedLandmarker = pending
  try {
    return await pending
  }
  catch (error) {
    if (sharedLandmarker === pending)
      sharedLandmarker = undefined
    throw error
  }
}

export function createPhotoAvatarLandmarkDetector(options: DetectorOptions = {}) {
  const loadLandmarker = options.loadLandmarker ?? loadSharedLandmarker
  const minFacePixels = safeMinFacePixels(options.minFacePixels ?? DEFAULT_MIN_FACE_PIXELS)
  const createCropSource = options.createCropSource ?? createDefaultCropSource
  const yieldControl = options.yieldControl ?? yieldToMainThread
  let generation = 0
  let disposed = false

  return {
    async detect(image: HTMLImageElement): Promise<PhotoAvatarDetectionResult> {
      const requestGeneration = ++generation
      if (disposed)
        return { status: 'stale' }
      const imageSize = {
        width: image.naturalWidth || image.width,
        height: image.naturalHeight || image.height,
      }
      const sizeError = validateImageSize(imageSize)
      if (sizeError)
        return { status: 'error', code: sizeError }
      try {
        const landmarker = await loadLandmarker()
        if (disposed || requestGeneration !== generation)
          return { status: 'stale' }
        const result = landmarker.detect(image)
        if (disposed || requestGeneration !== generation)
          return { status: 'stale' }
        const directResult = extractPhotoAvatarLandmarks(result.faceLandmarks, imageSize, minFacePixels)
        if (directResult.status !== 'error' || directResult.code !== 'avatar_face_not_found')
          return directResult

        let fallbackError: PhotoAvatarDetectionError = 'avatar_face_not_found'
        for (const crop of FALLBACK_CROPS) {
          await yieldControl()
          if (disposed || requestGeneration !== generation)
            return { status: 'stale' }
          let cropSource: ImageSource | null
          try {
            cropSource = createCropSource(image, crop)
          }
          catch {
            continue
          }
          if (!cropSource)
            continue
          let cropDetection: Pick<FaceLandmarkerResult, 'faceLandmarks'>
          try {
            cropDetection = landmarker.detect(cropSource)
          }
          catch {
            continue
          }
          finally {
            releaseCropSource(cropSource)
          }
          if (disposed || requestGeneration !== generation)
            return { status: 'stale' }
          if (!cropDetection.faceLandmarks.length)
            continue
          const cropResult = extractPhotoAvatarLandmarks(
            mapCropLandmarks(cropDetection.faceLandmarks, crop),
            imageSize,
            minFacePixels,
          )
          if (cropResult.status === 'ready')
            return cropResult
          if (cropResult.status === 'stale')
            continue
          if (cropResult.code === 'avatar_face_too_small')
            fallbackError = 'avatar_face_too_small'
          else if (fallbackError === 'avatar_face_not_found')
            fallbackError = cropResult.code
        }
        return { status: 'error', code: fallbackError }
      }
      catch {
        return disposed || requestGeneration !== generation
          ? { status: 'stale' }
          : { status: 'error', code: 'avatar_detector_unavailable' }
      }
    },
    invalidate() {
      generation++
    },
    dispose() {
      disposed = true
      generation++
    },
  }
}
