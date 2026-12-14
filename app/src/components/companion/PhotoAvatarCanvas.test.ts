import type { PhotoAvatarLandmarks } from '@/composables/character/photoAvatarLandmarks'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PhotoAvatarCanvas from './PhotoAvatarCanvas.vue'

function landmarks(): PhotoAvatarLandmarks {
  return {
    faceBox: { x: 0.2, y: 0.1, width: 0.6, height: 0.7 },
    leftEye: [{ x: 0.33, y: 0.31 }, { x: 0.43, y: 0.32 }, { x: 0.38, y: 0.34 }],
    rightEye: [{ x: 0.57, y: 0.32 }, { x: 0.67, y: 0.31 }, { x: 0.62, y: 0.34 }],
    outerLips: [{ x: 0.4, y: 0.52 }, { x: 0.5, y: 0.5 }, { x: 0.6, y: 0.52 }, { x: 0.5, y: 0.56 }],
    innerLips: [{ x: 0.44, y: 0.525 }, { x: 0.5, y: 0.515 }, { x: 0.56, y: 0.525 }, { x: 0.5, y: 0.545 }],
    confidence: 1,
  }
}

const context = {
  setTransform: vi.fn(),
  clearRect: vi.fn(),
  drawImage: vi.fn(),
  save: vi.fn(),
  restore: vi.fn(),
  beginPath: vi.fn(),
  ellipse: vi.fn(),
  fill: vi.fn(),
  moveTo: vi.fn(),
  lineTo: vi.fn(),
  stroke: vi.fn(),
  closePath: vi.fn(),
  clip: vi.fn(),
  transform: vi.fn(),
  imageSmoothingEnabled: false,
  imageSmoothingQuality: 'low',
  fillStyle: '',
  strokeStyle: '',
  lineWidth: 1,
}

beforeEach(() => {
  delete (context as typeof context & { __hidpi__?: boolean }).__hidpi__
  Object.values(context).forEach((value) => {
    if (typeof value === 'function' && 'mockClear' in value)
      value.mockClear()
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 300,
    bottom: 300,
    width: 300,
    height: 300,
    toJSON: () => ({}),
  })
  class LoadedImage {
    private source = ''
    naturalWidth = 1000
    naturalHeight = 1400
    width = 1000
    height = 1400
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
  vi.stubGlobal('Image', LoadedImage)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('photoAvatarCanvas', () => {
  it('draws the source photo and real local mouth/eye mesh pixels', async () => {
    const wrapper = mount(PhotoAvatarCanvas, {
      props: {
        src: '[image omitted]',
        landmarks: landmarks(),
        mouthShape: 'wide',
        mouthWeight: 1,
        eyesClosed: true,
      },
    })
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(context.drawImage).toHaveBeenCalled()
    expect(context.clip).toHaveBeenCalled()
    expect(context.transform).toHaveBeenCalled()
    expect(context.ellipse).toHaveBeenCalled()
    expect(wrapper.find('.photo-avatar-canvas-fallback').exists()).toBe(false)
    const canvas = wrapper.get('canvas').element as HTMLCanvasElement
    expect([canvas.width, canvas.height]).toEqual([300, 300])
    wrapper.unmount()
    expect([canvas.width, canvas.height]).toEqual([0, 0])
  })

  it('keeps the original image visible when Canvas 2D is unavailable', async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null)
    const wrapper = mount(PhotoAvatarCanvas, {
      props: {
        src: '[image omitted]',
        landmarks: landmarks(),
        mouthShape: 'closed',
        mouthWeight: 0,
        eyesClosed: false,
      },
    })
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.photo-avatar-canvas-fallback').exists()).toBe(true)
    expect(wrapper.get('canvas').attributes('aria-hidden')).toBe('true')
    expect(wrapper.get('canvas').attributes('style')).toContain('display: none')
    expect(wrapper.emitted('unavailable')).toHaveLength(1)
    wrapper.unmount()
  })

  it('does not render an untrusted remote source as its static fallback', async () => {
    const wrapper = mount(PhotoAvatarCanvas, {
      props: {
        src: 'https://external.invalid/private.webp',
        landmarks: landmarks(),
        mouthShape: 'closed',
        mouthWeight: 0,
        eyesClosed: false,
      },
    })
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.photo-avatar-canvas-fallback').exists()).toBe(false)
    expect(wrapper.emitted('unavailable')).toHaveLength(1)
    expect(wrapper.html()).not.toContain('external.invalid')
    wrapper.unmount()
  })

  it('falls back to the original image when Canvas drawing throws', async () => {
    context.drawImage.mockImplementationOnce(() => {
      throw new Error('canvas draw failed')
    })
    const wrapper = mount(PhotoAvatarCanvas, {
      props: {
        src: '[image omitted]',
        landmarks: landmarks(),
        mouthShape: 'wide',
        mouthWeight: 1,
        eyesClosed: true,
      },
    })
    await flushPromises()
    await wrapper.vm.$nextTick()
    const canvas = wrapper.get('canvas').element as HTMLCanvasElement
    expect(wrapper.find('.photo-avatar-canvas-fallback').exists()).toBe(true)
    expect(wrapper.emitted('unavailable')).toHaveLength(1)
    expect([canvas.width, canvas.height]).toEqual([0, 0])
    wrapper.unmount()
  })

  it('restores Canvas state before falling back from a local mesh failure', async () => {
    context.drawImage
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {
        throw new Error('mesh draw failed')
      })
    const wrapper = mount(PhotoAvatarCanvas, {
      props: {
        src: '[image omitted]',
        landmarks: landmarks(),
        mouthShape: 'wide',
        mouthWeight: 1,
        eyesClosed: false,
      },
    })
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.photo-avatar-canvas-fallback').exists()).toBe(true)
    expect(context.restore).toHaveBeenCalledTimes(context.save.mock.calls.length)
    wrapper.unmount()
  })

  it('recomputes the Canvas mapping for element-only layout changes', async () => {
    let resize: (() => void) | undefined
    const observe = vi.fn()
    const disconnect = vi.fn()
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) {
        resize = callback
      }

      observe = observe
      disconnect = disconnect
    })
    const wrapper = mount(PhotoAvatarCanvas, {
      props: {
        src: '[image omitted]',
        landmarks: landmarks(),
        mouthShape: 'closed',
        mouthWeight: 0,
        eyesClosed: false,
      },
    })
    await flushPromises()
    const canvas = wrapper.get('canvas').element as HTMLCanvasElement
    expect(observe).toHaveBeenCalledWith(canvas)
    vi.mocked(HTMLCanvasElement.prototype.getBoundingClientRect).mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 420,
      bottom: 240,
      width: 420,
      height: 240,
      toJSON: () => ({}),
    })
    resize?.()
    await wrapper.vm.$nextTick()
    expect(canvas.width).toBe(420)
    expect(canvas.height).toBe(240)
    wrapper.unmount()
    expect(disconnect).toHaveBeenCalledOnce()
  })

  it('rebuilds the backing buffer when device pixel ratio changes', async () => {
    const ratio = vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(1)
    const wrapper = mount(PhotoAvatarCanvas, {
      props: {
        src: '[image omitted]',
        landmarks: landmarks(),
        mouthShape: 'closed',
        mouthWeight: 0,
        eyesClosed: false,
      },
    })
    await flushPromises()
    const canvas = wrapper.get('canvas').element as HTMLCanvasElement
    expect(canvas.width).toBe(300)
    ratio.mockReturnValue(2)
    window.dispatchEvent(new Event('resize'))
    await wrapper.vm.$nextTick()
    expect(canvas.width).toBe(600)
    expect(canvas.height).toBe(600)
    wrapper.unmount()
  })

  it('does not double-apply device scaling managed by the uni-app canvas context', async () => {
    Object.assign(context, { __hidpi__: true })
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(1.5)
    const wrapper = mount(PhotoAvatarCanvas, {
      props: {
        src: '[image omitted]',
        landmarks: landmarks(),
        mouthShape: 'closed',
        mouthWeight: 0,
        eyesClosed: false,
      },
    })
    await flushPromises()

    expect(context.setTransform).toHaveBeenLastCalledWith(1, 0, 0, 1, 0, 0)
    wrapper.unmount()
  })

  it('caps the backing buffer dimension for an extremely wide viewport', async () => {
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(2)
    vi.mocked(HTMLCanvasElement.prototype.getBoundingClientRect).mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 20_000,
      bottom: 200,
      width: 20_000,
      height: 200,
      toJSON: () => ({}),
    })
    const wrapper = mount(PhotoAvatarCanvas, {
      props: {
        src: '[image omitted]',
        landmarks: landmarks(),
        mouthShape: 'closed',
        mouthWeight: 0,
        eyesClosed: false,
      },
    })
    await flushPromises()
    const canvas = wrapper.get('canvas').element as HTMLCanvasElement
    expect(canvas.width).toBeLessThanOrEqual(4096)
    expect(canvas.height).toBeGreaterThan(0)
    wrapper.unmount()
  })

  it('caps total backing pixels for a very large square viewport', async () => {
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(2)
    vi.mocked(HTMLCanvasElement.prototype.getBoundingClientRect).mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 8000,
      bottom: 8000,
      width: 8000,
      height: 8000,
      toJSON: () => ({}),
    })
    const wrapper = mount(PhotoAvatarCanvas, {
      props: {
        src: '[image omitted]',
        landmarks: landmarks(),
        mouthShape: 'closed',
        mouthWeight: 0,
        eyesClosed: false,
      },
    })
    await flushPromises()
    const canvas = wrapper.get('canvas').element as HTMLCanvasElement
    expect(canvas.width * canvas.height).toBeLessThanOrEqual(8 * 1024 * 1024)
    wrapper.unmount()
  })

  it('keeps the backing buffer within budget when finite layout area multiplication overflows', async () => {
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(2)
    vi.mocked(HTMLCanvasElement.prototype.getBoundingClientRect).mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: Number.MAX_VALUE,
      bottom: Number.MAX_VALUE,
      width: Number.MAX_VALUE,
      height: Number.MAX_VALUE,
      toJSON: () => ({}),
    })
    const wrapper = mount(PhotoAvatarCanvas, {
      props: {
        src: '[image omitted]',
        landmarks: landmarks(),
        mouthShape: 'closed',
        mouthWeight: 0,
        eyesClosed: false,
      },
    })
    await flushPromises()
    const canvas = wrapper.get('canvas').element as HTMLCanvasElement
    expect(canvas.width * canvas.height).toBeLessThanOrEqual(8 * 1024 * 1024)
    wrapper.unmount()
  })

  it('skips non-finite mesh transforms without hiding the static photo frame', async () => {
    vi.mocked(HTMLCanvasElement.prototype.getBoundingClientRect).mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: Number.MAX_VALUE,
      bottom: Number.MAX_VALUE,
      width: Number.MAX_VALUE,
      height: Number.MAX_VALUE,
      toJSON: () => ({}),
    })
    const wrapper = mount(PhotoAvatarCanvas, {
      props: {
        src: '[image omitted]',
        landmarks: landmarks(),
        mouthShape: 'wide',
        mouthWeight: 1,
        eyesClosed: true,
      },
    })
    await flushPromises()
    expect(context.drawImage).toHaveBeenCalled()
    expect(context.transform.mock.calls.flat().every(Number.isFinite)).toBe(true)
    expect(wrapper.find('.photo-avatar-canvas-fallback').exists()).toBe(false)
    expect(wrapper.emitted('unavailable')).toBeUndefined()
    wrapper.unmount()
  })

  it('keeps the last valid backing buffer when layout metrics become non-finite', async () => {
    const wrapper = mount(PhotoAvatarCanvas, {
      props: {
        src: '[image omitted]',
        landmarks: landmarks(),
        mouthShape: 'closed',
        mouthWeight: 0,
        eyesClosed: false,
      },
    })
    await flushPromises()
    const canvas = wrapper.get('canvas').element as HTMLCanvasElement
    expect([canvas.width, canvas.height]).toEqual([300, 300])
    vi.mocked(HTMLCanvasElement.prototype.getBoundingClientRect).mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: Number.POSITIVE_INFINITY,
      bottom: 300,
      width: Number.POSITIVE_INFINITY,
      height: 300,
      toJSON: () => ({}),
    })
    window.dispatchEvent(new Event('resize'))
    await wrapper.vm.$nextTick()
    expect([canvas.width, canvas.height]).toEqual([300, 300])
    wrapper.unmount()
  })

  it('skips hidden-page draws and repaints when the page becomes visible', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const removeEventListener = vi.spyOn(document, 'removeEventListener')
    const wrapper = mount(PhotoAvatarCanvas, {
      props: {
        src: '[image omitted]',
        landmarks: landmarks(),
        mouthShape: 'closed',
        mouthWeight: 0,
        eyesClosed: false,
      },
    })
    await flushPromises()
    const initialDraws = context.drawImage.mock.calls.length
    hidden.mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    await wrapper.setProps({ mouthShape: 'wide', mouthWeight: 1 })
    await wrapper.vm.$nextTick()
    expect(context.drawImage).toHaveBeenCalledTimes(initialDraws)
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(context.drawImage.mock.calls.length).toBeGreaterThan(initialDraws)
    wrapper.unmount()
    expect(removeEventListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
  })

  it('clamps invalid mouth weights before drawing the local mesh', async () => {
    const wrapper = mount(PhotoAvatarCanvas, {
      props: {
        src: '[image omitted]',
        landmarks: landmarks(),
        mouthShape: 'wide',
        mouthWeight: Number.NaN,
        eyesClosed: false,
      },
    })
    await flushPromises()
    expect(context.ellipse).not.toHaveBeenCalled()
    await wrapper.setProps({ mouthWeight: 5 })
    await wrapper.vm.$nextTick()
    expect(context.ellipse).toHaveBeenCalled()
    expect(context.fillStyle).toBe('rgba(45, 12, 24, 0.72)')
    wrapper.unmount()
  })

  it('ignores stale image loads after source switches and after unmount', async () => {
    const images: PendingImage[] = []
    class PendingImage {
      private source = ''
      naturalWidth = 1000
      naturalHeight = 1400
      width = 1000
      height = 1400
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
    const wrapper = mount(PhotoAvatarCanvas, {
      props: {
        src: '/first.webp',
        landmarks: landmarks(),
        mouthShape: 'closed',
        mouthWeight: 0,
        eyesClosed: false,
      },
    })
    await wrapper.setProps({ src: '/second.webp' })
    expect(images).toHaveLength(2)
    expect(images[0].src).toBe('')
    images[0].onload?.()
    await flushPromises()
    expect(context.drawImage).not.toHaveBeenCalled()
    images[1].onload?.()
    await flushPromises()
    expect(context.drawImage).toHaveBeenCalledWith(images[1], expect.any(Number), expect.any(Number), expect.any(Number), expect.any(Number))

    await wrapper.setProps({ src: '/third.webp' })
    const drawCount = context.drawImage.mock.calls.length
    wrapper.unmount()
    expect(images[2].src).toBe('')
    images[2].onload?.()
    await flushPromises()
    expect(context.drawImage).toHaveBeenCalledTimes(drawCount)
  })

  it('releases decoded images after source switches and component disposal', async () => {
    const images: LoadedTrackedImage[] = []
    class LoadedTrackedImage {
      private source = ''
      naturalWidth = 1000
      naturalHeight = 1400
      width = 1000
      height = 1400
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
    vi.stubGlobal('Image', LoadedTrackedImage)
    const wrapper = mount(PhotoAvatarCanvas, {
      props: {
        src: '/first.webp',
        landmarks: landmarks(),
        mouthShape: 'closed',
        mouthWeight: 0,
        eyesClosed: false,
      },
    })
    await flushPromises()
    expect(images[0].src).toBe('/first.webp')

    await wrapper.setProps({ src: '/second.webp' })
    await flushPromises()
    expect(images[0].src).toBe('')
    expect(images[1].src).toBe('/second.webp')

    wrapper.unmount()
    expect(images[1].src).toBe('')
    expect(images[1].onload).toBeNull()
    expect(images[1].onerror).toBeNull()
  })
})
