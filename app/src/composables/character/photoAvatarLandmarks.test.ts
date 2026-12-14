import type { NormalizedLandmark } from '@mediapipe/tasks-vision'
import { describe, expect, it, vi } from 'vitest'
import { createPhotoAvatarLandmarkDetector, extractPhotoAvatarLandmarks, isAllowedPhotoAvatarSource, loadPhotoAvatarImage } from './photoAvatarLandmarks'

function face(box: { x: number, y: number, width: number, height: number }) {
  return Array.from({ length: 478 }, (_, index): NormalizedLandmark => ({
    x: box.x + box.width * ((index % 22) / 21),
    y: box.y + box.height * ((Math.floor(index / 22) % 22) / 21),
    z: 0,
    visibility: 1,
  }))
}

function image(width = 1000, height = 1400) {
  return { naturalWidth: width, naturalHeight: height, width, height } as HTMLImageElement
}

describe('photoAvatarLandmarks', () => {
  it('only accepts local, same-origin, loopback or bounded image data sources', () => {
    const origin = 'https://appassets.androidplatform.net'
    expect(isAllowedPhotoAvatarSource('/static/avatar.webp', origin)).toBe(true)
    expect(isAllowedPhotoAvatarSource('https://appassets.androidplatform.net/static/avatar.webp', origin)).toBe(true)
    expect(isAllowedPhotoAvatarSource('http://127.0.0.1:8000/avatar.webp', origin)).toBe(true)
    expect(isAllowedPhotoAvatarSource('data:image/webp;base64,AAAA', origin)).toBe(true)
    expect(isAllowedPhotoAvatarSource('https://external.invalid/avatar.webp', origin)).toBe(false)
    expect(isAllowedPhotoAvatarSource('http://appassets.androidplatform.net/avatar.webp', origin)).toBe(false)
    expect(isAllowedPhotoAvatarSource('data:text/html;base64,AAAA', origin)).toBe(false)
    expect(isAllowedPhotoAvatarSource('data:image/png;base64,***', origin)).toBe(false)
  })

  it('times out a photo decode that never finishes and releases its handlers', async () => {
    vi.useFakeTimers()
    const images: PendingImage[] = []
    class PendingImage {
      private source = ''
      decoding = 'auto'
      onload: (() => void) | null = null
      onerror: (() => void) | null = null

      constructor() {
        images.push(this)
      }

      get src() {
        return this.source
      }

      set src(value: string) {
        this.source = value
      }
    }
    vi.stubGlobal('Image', PendingImage)
    try {
      const pending = loadPhotoAvatarImage('/static/pending.webp')
      const rejection = expect(pending).rejects.toThrow('avatar_detector_unavailable')
      await vi.advanceTimersByTimeAsync(15_000)
      await rejection
      expect(images[0].onload).toBeNull()
      expect(images[0].onerror).toBeNull()
      expect(images[0].src).toBe('')
    }
    finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it('aborts a stale photo decode and releases the underlying image immediately', async () => {
    const images: PendingImage[] = []
    class PendingImage {
      private source = ''
      decoding = 'auto'
      onload: (() => void) | null = null
      onerror: (() => void) | null = null

      constructor() {
        images.push(this)
      }

      get src() {
        return this.source
      }

      set src(value: string) {
        this.source = value
      }
    }
    vi.stubGlobal('Image', PendingImage)
    try {
      const controller = new AbortController()
      const pending = loadPhotoAvatarImage('/static/stale.webp', controller.signal)
      const rejection = expect(pending).rejects.toThrow('avatar_detector_unavailable')
      controller.abort()
      await rejection
      expect(images[0].src).toBe('')
      expect(images[0].onload).toBeNull()
      expect(images[0].onerror).toBeNull()
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('rejects a loaded photo that has no decodable pixel dimensions', async () => {
    class EmptyImage {
      private source = ''
      naturalWidth = 0
      naturalHeight = 0
      width = 0
      height = 0
      decoding = 'auto'
      onload: (() => void) | null = null
      onerror: (() => void) | null = null

      get src() {
        return this.source
      }

      set src(value: string) {
        this.source = value
        queueMicrotask(() => this.onload?.())
      }
    }
    vi.stubGlobal('Image', EmptyImage)
    try {
      await expect(loadPhotoAvatarImage('/static/empty.webp')).rejects.toThrow('avatar_detector_unavailable')
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('rejects a decoded photo whose dimensions exceed the local animation budget', async () => {
    const images: OversizedImage[] = []
    class OversizedImage {
      private source = ''
      naturalWidth = 9000
      naturalHeight = 1000
      width = 9000
      height = 1000
      decoding = 'auto'
      onload: (() => void) | null = null
      onerror: (() => void) | null = null

      constructor() {
        images.push(this)
      }

      get src() {
        return this.source
      }

      set src(value: string) {
        this.source = value
        if (value)
          queueMicrotask(() => this.onload?.())
      }
    }
    vi.stubGlobal('Image', OversizedImage)
    try {
      await expect(loadPhotoAvatarImage('/static/oversized.webp')).rejects.toThrow('avatar_image_too_large')
      expect(images[0].src).toBe('')
      expect(images[0].onload).toBeNull()
      expect(images[0].onerror).toBeNull()
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('cleans up image handlers when assigning the source throws synchronously', async () => {
    const images: ThrowingSourceImage[] = []
    class ThrowingSourceImage {
      private source = ''
      decoding = 'auto'
      onload: (() => void) | null = null
      onerror: (() => void) | null = null

      constructor() {
        images.push(this)
      }

      get src() {
        return this.source
      }

      set src(value: string) {
        if (value)
          throw new Error('source assignment failed')
        this.source = value
      }
    }
    vi.stubGlobal('Image', ThrowingSourceImage)
    try {
      await expect(loadPhotoAvatarImage('/static/throwing-source.webp')).rejects.toThrow('avatar_detector_unavailable')
      expect(images[0].src).toBe('')
      expect(images[0].onload).toBeNull()
      expect(images[0].onerror).toBeNull()
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('cleans up a decoded image when reading its dimensions throws', async () => {
    const images: ThrowingDimensionsImage[] = []
    class ThrowingDimensionsImage {
      private source = ''
      decoding = 'auto'
      onload: (() => void) | null = null
      onerror: (() => void) | null = null

      constructor() {
        images.push(this)
      }

      get naturalWidth(): number {
        throw new Error('dimensions unavailable')
      }

      get naturalHeight() {
        return 1400
      }

      get width() {
        return 1000
      }

      get height() {
        return 1400
      }

      get src() {
        return this.source
      }

      set src(value: string) {
        this.source = value
        if (value)
          this.onload?.()
      }
    }
    vi.stubGlobal('Image', ThrowingDimensionsImage)
    try {
      await expect(loadPhotoAvatarImage('/static/throwing-dimensions.webp')).rejects.toThrow('avatar_detector_unavailable')
      expect(images[0].src).toBe('')
      expect(images[0].onload).toBeNull()
      expect(images[0].onerror).toBeNull()
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('selects the largest face nearest the image center and returns only required points', () => {
    const result = extractPhotoAvatarLandmarks([
      face({ x: 0.02, y: 0.05, width: 0.2, height: 0.2 }),
      face({ x: 0.28, y: 0.16, width: 0.46, height: 0.58 }),
    ], { width: 1000, height: 1400 })
    expect(result.status).toBe('ready')
    if (result.status !== 'ready')
      return
    expect(result.landmarks.faceBox.width).toBeGreaterThan(0.4)
    expect(result.landmarks.leftEye).toHaveLength(6)
    expect(result.landmarks.outerLips).toHaveLength(20)
    expect(result.landmarks.innerLips).toHaveLength(20)
  })

  it('fails safely for missing, malformed, out-of-range and too-small faces', () => {
    expect(extractPhotoAvatarLandmarks([], { width: 1000, height: 1000 })).toEqual({ status: 'error', code: 'avatar_face_not_found' })
    expect(extractPhotoAvatarLandmarks([face({ x: 0.1, y: 0.1, width: 0.5, height: 0.5 }).slice(0, 100)], { width: 1000, height: 1000 }))
      .toEqual({ status: 'error', code: 'avatar_landmarks_invalid' })
    const invalid = face({ x: 0.1, y: 0.1, width: 0.5, height: 0.5 })
    invalid[10].x = Number.NaN
    expect(extractPhotoAvatarLandmarks([invalid], { width: 1000, height: 1000 }))
      .toEqual({ status: 'error', code: 'avatar_landmarks_invalid' })
    expect(extractPhotoAvatarLandmarks([face({ x: 0.45, y: 0.45, width: 0.02, height: 0.02 })], { width: 1000, height: 1000 }))
      .toEqual({ status: 'error', code: 'avatar_face_too_small' })
    const collapsedMouth = face({ x: 0.1, y: 0.1, width: 0.5, height: 0.5 })
    const lipIndices = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185, 78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191]
    lipIndices.forEach((index) => {
      collapsedMouth[index] = { ...collapsedMouth[index], x: 0.5, y: 0.5 }
    })
    expect(extractPhotoAvatarLandmarks([collapsedMouth], { width: 1000, height: 1000 }))
      .toEqual({ status: 'error', code: 'avatar_landmarks_invalid' })
  })

  it('does not let an invalid minimum face size disable the small-face guard', () => {
    const tinyFace = face({ x: 0.45, y: 0.45, width: 0.02, height: 0.02 })
    expect(extractPhotoAvatarLandmarks([tinyFace], { width: 1000, height: 1000 }, Number.NaN))
      .toEqual({ status: 'error', code: 'avatar_face_too_small' })
    expect(extractPhotoAvatarLandmarks([tinyFace], { width: 1000, height: 1000 }, -1))
      .toEqual({ status: 'error', code: 'avatar_face_too_small' })
  })

  it('does not let an older asynchronous detection overwrite a newer image', async () => {
    let resolveLoader: ((value: { detect: () => { faceLandmarks: NormalizedLandmark[][] } }) => void) | undefined
    const loader = new Promise<{ detect: () => { faceLandmarks: NormalizedLandmark[][] } }>((resolve) => {
      resolveLoader = resolve
    })
    const detector = createPhotoAvatarLandmarkDetector({ loadLandmarker: () => loader })
    const older = detector.detect(image())
    const newer = detector.detect(image())
    resolveLoader?.({ detect: () => ({ faceLandmarks: [face({ x: 0.2, y: 0.1, width: 0.5, height: 0.6 })] }) })
    await expect(older).resolves.toEqual({ status: 'stale' })
    await expect(newer).resolves.toMatchObject({ status: 'ready' })
    detector.dispose()
  })

  it('retries centered crops and maps recovered landmarks back to the original photo', async () => {
    const detect = vi.fn((source: HTMLImageElement & { cropName?: string }) => ({
      faceLandmarks: source.cropName === 'top-center'
        ? [face({ x: 0.42, y: 0.12, width: 0.16, height: 0.2 })]
        : [],
    }))
    const createCropSource = vi.fn((_source, crop: { x: number, y: number, width: number, height: number }) => ({
      cropName: crop.x === 0.15 && crop.y === 0 ? 'top-center' : 'other',
    } as unknown as HTMLCanvasElement))
    const detector = createPhotoAvatarLandmarkDetector({
      loadLandmarker: async () => ({ detect }),
      createCropSource,
    })

    const result = await detector.detect(image(1024, 1536))

    expect(result.status).toBe('ready')
    if (result.status === 'ready') {
      expect(result.landmarks.faceBox.x).toBeCloseTo(0.15 + 0.42 * 0.7, 4)
      expect(result.landmarks.faceBox.y).toBeCloseTo(0.12 * 0.55, 4)
      expect(result.landmarks.faceBox.width).toBeCloseTo(0.16 * 0.7, 4)
      expect(result.landmarks.faceBox.height).toBeCloseTo(0.2 * 0.55, 4)
    }
    expect(detect).toHaveBeenCalledTimes(2)
    expect(createCropSource).toHaveBeenCalledTimes(1)
    detector.dispose()
  })

  it('uses a tighter crop to distinguish a detectable but truly undersized face', async () => {
    const detect = vi.fn((source: HTMLImageElement & { cropName?: string }) => ({
      faceLandmarks: source.cropName === 'top-center-tight'
        ? [face({ x: 0.45, y: 0.66, width: 0.12, height: 0.12 })]
        : [],
    }))
    const detector = createPhotoAvatarLandmarkDetector({
      loadLandmarker: async () => ({ detect }),
      createCropSource: (_source, crop) => ({
        cropName: crop.width === 0.5 && crop.y === 0 ? 'top-center-tight' : 'other',
      } as unknown as HTMLCanvasElement),
    })

    await expect(detector.detect(image(1024, 1536))).resolves.toEqual({
      status: 'error',
      code: 'avatar_face_too_small',
    })
    expect(detect).toHaveBeenCalledTimes(11)
    detector.dispose()
  })

  it('does not allocate fallback crops when full-photo detection succeeds', async () => {
    const createCropSource = vi.fn()
    const detector = createPhotoAvatarLandmarkDetector({
      loadLandmarker: async () => ({
        detect: () => ({ faceLandmarks: [face({ x: 0.2, y: 0.1, width: 0.5, height: 0.6 })] }),
      }),
      createCropSource,
    })

    await expect(detector.detect(image())).resolves.toMatchObject({ status: 'ready' })
    expect(createCropSource).not.toHaveBeenCalled()
    detector.dispose()
  })

  it('covers a small off-center face after centered crop attempts miss it', async () => {
    const detect = vi.fn((source: HTMLImageElement & { crop?: string }) => ({
      faceLandmarks: source.crop === 'upper-left'
        ? [face({ x: 0.2, y: 0.2, width: 0.28, height: 0.32 })]
        : [],
    }))
    const detector = createPhotoAvatarLandmarkDetector({
      loadLandmarker: async () => ({ detect }),
      createCropSource: (_source, crop) => ({
        crop: crop.x === 0 && crop.y === 0 && crop.width === 0.6 ? 'upper-left' : 'other',
      } as unknown as HTMLCanvasElement),
    })

    const result = await detector.detect(image(1024, 1536))
    expect(result.status).toBe('ready')
    if (result.status === 'ready') {
      expect(result.landmarks.faceBox.x).toBeCloseTo(0.12, 4)
      expect(result.landmarks.faceBox.y).toBeCloseTo(0.11, 4)
    }
    detector.dispose()
  })

  it('continues with later crops when one crop inference fails', async () => {
    const detect = vi.fn((source: HTMLImageElement & { cropIndex?: number }) => {
      if (source.cropIndex === 0)
        throw new Error('single crop failed')
      return {
        faceLandmarks: source.cropIndex === 1
          ? [face({ x: 0.3, y: 0.2, width: 0.3, height: 0.4 })]
          : [],
      }
    })
    let cropIndex = 0
    const detector = createPhotoAvatarLandmarkDetector({
      loadLandmarker: async () => ({ detect }),
      createCropSource: () => ({ cropIndex: cropIndex++ } as unknown as HTMLCanvasElement),
    })

    await expect(detector.detect(image())).resolves.toMatchObject({ status: 'ready' })
    detector.dispose()
  })

  it('continues with later crops when one crop source cannot be created', async () => {
    const detect = vi.fn((source: HTMLImageElement & { recovered?: boolean }) => ({
      faceLandmarks: source.recovered
        ? [face({ x: 0.3, y: 0.2, width: 0.3, height: 0.4 })]
        : [],
    }))
    let cropIndex = 0
    const detector = createPhotoAvatarLandmarkDetector({
      loadLandmarker: async () => ({ detect }),
      createCropSource: () => {
        if (cropIndex++ === 0)
          throw new Error('crop allocation failed')
        return { recovered: true } as unknown as HTMLCanvasElement
      },
      yieldControl: async () => {},
    })

    await expect(detector.detect(image())).resolves.toMatchObject({ status: 'ready' })
    expect(detect).toHaveBeenCalledTimes(2)
    detector.dispose()
  })

  it('releases transient crop canvases after synchronous inference', async () => {
    const crops: HTMLCanvasElement[] = []
    const detector = createPhotoAvatarLandmarkDetector({
      loadLandmarker: async () => ({ detect: () => ({ faceLandmarks: [] }) }),
      createCropSource: () => {
        const canvas = document.createElement('canvas')
        canvas.width = 64
        canvas.height = 96
        crops.push(canvas)
        return canvas
      },
    })

    await expect(detector.detect(image())).resolves.toEqual({ status: 'error', code: 'avatar_face_not_found' })
    expect(crops.length).toBeGreaterThan(0)
    expect(crops.every(canvas => canvas.width === 0 && canvas.height === 0)).toBe(true)
    detector.dispose()
  })

  it('stops before allocating a fallback crop when detection is invalidated during a yield', async () => {
    let resumeFallback: (() => void) | undefined
    const createCropSource = vi.fn(() => document.createElement('canvas'))
    const detect = vi.fn(() => ({ faceLandmarks: [] }))
    const detector = createPhotoAvatarLandmarkDetector({
      loadLandmarker: async () => ({ detect }),
      createCropSource,
      yieldControl: () => new Promise<void>((resolve) => {
        resumeFallback = resolve
      }),
    })

    const pending = detector.detect(image())
    await vi.waitFor(() => expect(resumeFallback).toBeTypeOf('function'))
    detector.invalidate()
    resumeFallback?.()

    await expect(pending).resolves.toEqual({ status: 'stale' })
    expect(detect).toHaveBeenCalledOnce()
    expect(createCropSource).not.toHaveBeenCalled()
    detector.dispose()
  })

  it('stops before allocating a fallback crop when disposed during a yield', async () => {
    let resumeFallback: (() => void) | undefined
    const createCropSource = vi.fn(() => document.createElement('canvas'))
    const detector = createPhotoAvatarLandmarkDetector({
      loadLandmarker: async () => ({ detect: () => ({ faceLandmarks: [] }) }),
      createCropSource,
      yieldControl: () => new Promise<void>((resolve) => {
        resumeFallback = resolve
      }),
    })

    const pending = detector.detect(image())
    await vi.waitFor(() => expect(resumeFallback).toBeTypeOf('function'))
    detector.dispose()
    resumeFallback?.()

    await expect(pending).resolves.toEqual({ status: 'stale' })
    expect(createCropSource).not.toHaveBeenCalled()
  })

  it('returns a stale result after invalidation without logging image content', async () => {
    let release: (() => void) | undefined
    const detector = createPhotoAvatarLandmarkDetector({
      loadLandmarker: () => new Promise((resolve) => {
        release = () => resolve({ detect: () => ({ faceLandmarks: [] }) })
      }),
    })
    const pending = detector.detect(image())
    detector.invalidate()
    release?.()
    await expect(pending).resolves.toEqual({ status: 'stale' })
    detector.dispose()
  })

  it('does not load the local model after the detector is disposed', async () => {
    const loadLandmarker = vi.fn(async () => ({ detect: () => ({ faceLandmarks: [] }) }))
    const detector = createPhotoAvatarLandmarkDetector({ loadLandmarker })
    detector.dispose()
    await expect(detector.detect(image())).resolves.toEqual({ status: 'stale' })
    expect(loadLandmarker).not.toHaveBeenCalled()
  })

  it('rejects invalid and oversized image dimensions before loading the local model', async () => {
    const loadLandmarker = vi.fn(async () => ({ detect: () => ({ faceLandmarks: [] }) }))
    const detector = createPhotoAvatarLandmarkDetector({ loadLandmarker })
    await expect(detector.detect(image(Number.NaN, 1000))).resolves.toEqual({
      status: 'error',
      code: 'avatar_landmarks_invalid',
    })
    await expect(detector.detect(image(9000, 1000))).resolves.toEqual({
      status: 'error',
      code: 'avatar_image_too_large',
    })
    await expect(detector.detect(image(5000, 5000))).resolves.toEqual({
      status: 'error',
      code: 'avatar_image_too_large',
    })
    expect(loadLandmarker).not.toHaveBeenCalled()
    detector.dispose()
  })

  it('retries shared MediaPipe initialization after a transient local model failure', async () => {
    vi.resetModules()
    const landmarker = { detect: () => ({ faceLandmarks: [face({ x: 0.2, y: 0.1, width: 0.5, height: 0.6 })] }) }
    const createFromOptions = vi.fn()
      .mockRejectedValueOnce(new Error('temporary model load failure'))
      .mockResolvedValueOnce(landmarker)
    vi.doMock('@mediapipe/tasks-vision', () => ({
      FilesetResolver: { forVisionTasks: vi.fn(async () => ({})) },
      FaceLandmarker: { createFromOptions },
    }))
    try {
      const { createPhotoAvatarLandmarkDetector: createDetector } = await import('./photoAvatarLandmarks')
      const detector = createDetector()
      await expect(detector.detect(image())).resolves.toEqual({ status: 'error', code: 'avatar_detector_unavailable' })
      await expect(detector.detect(image())).resolves.toMatchObject({ status: 'ready' })
      expect(createFromOptions).toHaveBeenCalledTimes(2)
      detector.dispose()
    }
    finally {
      vi.doUnmock('@mediapipe/tasks-vision')
      vi.resetModules()
    }
  })

  it('times out a stuck local model load, closes a late instance and keeps the retry cached', async () => {
    vi.useFakeTimers()
    vi.resetModules()
    let resolveLateLandmarker: ((value: { detect: () => { faceLandmarks: NormalizedLandmark[][] }, close: () => void }) => void) | undefined
    const lateLandmarker = {
      detect: () => ({ faceLandmarks: [] }),
      close: vi.fn(() => {
        throw new Error('late close failed')
      }),
    }
    const currentLandmarker = {
      detect: () => ({ faceLandmarks: [face({ x: 0.2, y: 0.1, width: 0.5, height: 0.6 })] }),
      close: vi.fn(),
    }
    const createFromOptions = vi.fn()
      .mockReturnValueOnce(new Promise((resolve) => {
        resolveLateLandmarker = resolve
      }))
      .mockResolvedValueOnce(currentLandmarker)
    vi.doMock('@mediapipe/tasks-vision', () => ({
      FilesetResolver: { forVisionTasks: vi.fn(async () => ({})) },
      FaceLandmarker: { createFromOptions },
    }))
    try {
      const { createPhotoAvatarLandmarkDetector: createDetector } = await import('./photoAvatarLandmarks')
      const detector = createDetector()
      const timedOut = detector.detect(image())
      await vi.advanceTimersByTimeAsync(15_000)
      await expect(timedOut).resolves.toEqual({ status: 'error', code: 'avatar_detector_unavailable' })
      await expect(detector.detect(image())).resolves.toMatchObject({ status: 'ready' })
      resolveLateLandmarker?.(lateLandmarker)
      await Promise.resolve()
      await expect(detector.detect(image())).resolves.toMatchObject({ status: 'ready' })
      expect(createFromOptions).toHaveBeenCalledTimes(2)
      expect(lateLandmarker.close).toHaveBeenCalledOnce()
      expect(currentLandmarker.close).not.toHaveBeenCalled()
      detector.dispose()
    }
    finally {
      vi.useRealTimers()
      vi.doUnmock('@mediapipe/tasks-vision')
      vi.resetModules()
    }
  })
})
