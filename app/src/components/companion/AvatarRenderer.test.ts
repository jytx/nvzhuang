import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AvatarRenderer from './AvatarRenderer.vue'

const detectPhotoMock = vi.hoisted(() => vi.fn())
const invalidateDetectorMock = vi.hoisted(() => vi.fn())
const disposeDetectorMock = vi.hoisted(() => vi.fn())

vi.mock('@/composables/character/photoAvatarLandmarks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/composables/character/photoAvatarLandmarks')>()
  return {
    ...actual,
    createPhotoAvatarLandmarkDetector: () => ({
      detect: detectPhotoMock,
      invalidate: invalidateDetectorMock,
      dispose: disposeDetectorMock,
    }),
  }
})

beforeEach(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
  detectPhotoMock.mockReset()
  invalidateDetectorMock.mockReset()
  disposeDetectorMock.mockReset()
  detectPhotoMock.mockResolvedValue({ status: 'error', code: 'avatar_face_not_found' })
})

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('avatarRenderer', () => {
  it('renders audio-driven mouth motion and releases its animation timer', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const wrapper = mount(AvatarRenderer, {
      global: { stubs: { slider: true } },
      props: {
        modelId: 'zhixia-static',
        faceSrc: '/static/test.webp',
        poseId: 'natural',
        outfitId: 'SPR-0001',
        outfitLibrary: 'real',
        speaking: true,
        audioLevel: 1,
        mouthBox: { x: 0.44, y: 0.32, width: 0.12, height: 0.05 },
      },
    })
    await flushPromises()
    vi.advanceTimersByTime(100)
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('动态 2D · 音量嘴型')
    expect(wrapper.find('.avatar-mouth').exists()).toBe(true)
    expect(wrapper.find('.mouth-wide').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('暂无头像')
    expect(wrapper.attributes('style')).toContain('--avatar-breath-scale')
    wrapper.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('pauses its frame loop while hidden and resumes only one loop', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const wrapper = mount(AvatarRenderer, {
      global: { stubs: { slider: true } },
      props: {
        modelId: 'zhixia-static',
        faceSrc: '/static/test.webp',
        speaking: true,
        audioLevel: 1,
        visible: true,
        mouthBox: { x: 0.44, y: 0.32, width: 0.12, height: 0.05 },
      },
    })
    await flushPromises()
    expect(vi.getTimerCount()).toBe(1)

    await wrapper.setProps({ visible: false })
    expect(vi.getTimerCount()).toBe(0)
    expect(wrapper.get('.avatar-mouth').classes()).toContain('mouth-closed')

    await wrapper.setProps({ visible: true })
    await wrapper.setProps({ visible: true })
    expect(vi.getTimerCount()).toBe(1)
    wrapper.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reports only image geometry and detector state in development diagnostics', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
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
    const wrapper = mount(AvatarRenderer, {
      global: { stubs: { slider: true } },
      props: {
        modelId: 'zhixia-static',
        portraitSrc: 'data:image/png;base64,AAAA',
        debug: true,
        detectorStatus: '等待检测',
        motionState: 'thinking',
        faceBox: { x: 0.3, y: 0.1, width: 0.4, height: 0.4 },
        mouthBox: { x: 0.44, y: 0.32, width: 0.12, height: 0.05 },
      },
    })
    const stage = wrapper.get('.avatar-stage').element as HTMLElement
    expect(observe).toHaveBeenCalledWith(stage)
    const stageRect = vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 600,
      bottom: 600,
      width: 600,
      height: 600,
      toJSON: () => ({}),
    })
    const loadEvent = new Event('load')
    Object.defineProperty(loadEvent, 'detail', { value: { width: '1000', height: '2000' } })
    wrapper.get('.avatar-image').element.dispatchEvent(loadEvent)
    resize?.()
    await wrapper.vm.$nextTick()

    const diagnostics = wrapper.get('[data-testid="avatar-diagnostics"]').text()
    expect(diagnostics).toContain('检测 等待检测')
    expect(diagnostics).toContain('动作 thinking')
    expect(diagnostics).toContain('原图 1000×2000')
    expect(diagnostics).toContain('画布 600×600')
    expect(diagnostics).toContain('内容 150,0 300×600')
    expect(diagnostics).toContain('脸框 0.300,0.100 0.400×0.400')
    expect(diagnostics).not.toContain('data:image')
    expect(wrapper.get('.avatar-debug-mouth').attributes('style')).toContain('left: 282px')

    stageRect.mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: Number.POSITIVE_INFINITY,
      bottom: Number.NaN,
      width: Number.POSITIVE_INFINITY,
      height: Number.NaN,
      toJSON: () => ({}),
    })
    resize?.()
    await wrapper.vm.$nextTick()

    expect(wrapper.get('[data-testid="avatar-diagnostics"]').text()).toContain('画布 600×600')
    expect(wrapper.get('.avatar-debug-mouth').attributes('style')).toContain('left: 282px')
    expect(wrapper.html()).not.toMatch(/NaN|Infinity/)
    wrapper.unmount()
    expect(disconnect).toHaveBeenCalledOnce()
  })

  it('shows the friendly hint for an externally supplied detector error', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const wrapper = mount(AvatarRenderer, {
      global: { stubs: { slider: true } },
      props: {
        modelId: 'zhixia-static',
        faceSrc: '/static/test.webp',
        detectorStatus: 'avatar_face_too_small',
      },
    })
    await flushPromises()
    expect(wrapper.get('.avatar-detector-hint').text()).toContain('脸部较小')
    wrapper.unmount()
  })

  it('shows a specific hint when a portrait exceeds the local animation size budget', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const wrapper = mount(AvatarRenderer, {
      global: { stubs: { slider: true } },
      props: {
        modelId: 'zhixia-static',
        faceSrc: '/static/test.webp',
        detectorStatus: 'avatar_image_too_large',
      },
    })
    await flushPromises()
    expect(wrapper.get('.avatar-detector-hint').text()).toContain('图片尺寸过大')
    wrapper.unmount()
  })

  it('does not render arbitrary remote portrait or face sources', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const wrapper = mount(AvatarRenderer, {
      global: { stubs: { slider: true } },
      props: {
        modelId: 'zhixia-static',
        portraitSrc: 'https://external.invalid/private-portrait.webp',
        faceSrc: 'https://external.invalid/private-face.webp',
      },
    })
    await flushPromises()

    expect(wrapper.html()).not.toContain('external.invalid')
    expect(wrapper.classes()).not.toContain('avatar-generated')
    expect(detectPhotoMock).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('offers a development-only motion panel backed by the shared frame loop', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const wrapper = mount(AvatarRenderer, {
      global: { stubs: { slider: true } },
      props: {
        modelId: 'zhixia-static',
        faceSrc: '/static/test.webp',
        debug: true,
        mouthBox: { x: 0.44, y: 0.32, width: 0.12, height: 0.05 },
      },
    })
    await flushPromises()

    expect(wrapper.find('[data-testid="avatar-motion-panel"]').exists()).toBe(true)
    await wrapper.get('[data-testid="avatar-preview"]').trigger('tap')
    vi.advanceTimersByTime(260)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="avatar-preview"]').text()).toBe('停止口型')
    expect(wrapper.find('.avatar-mouth').exists()).toBe(true)
    await wrapper.get('[data-testid="avatar-preview-strength"]').trigger('change', { detail: { value: 50 } })
    expect(wrapper.get('[data-testid="avatar-motion-panel"]').text()).toContain('口型强度 50%')

    await wrapper.get('[data-testid="avatar-idle-toggle"]').trigger('tap')
    expect(wrapper.get('[data-testid="avatar-idle-toggle"]').text()).toBe('开启待机动作')
    await wrapper.get('[data-testid="avatar-blink"]').trigger('tap')
    vi.advanceTimersByTime(20)
    await wrapper.vm.$nextTick()
    expect(wrapper.classes()).toContain('avatar-eyes-closed')

    await wrapper.get('[data-testid="avatar-overlay-toggle"]').trigger('tap')
    expect(wrapper.find('.avatar-debug-mouth').exists()).toBe(false)
    await wrapper.get('[data-testid="avatar-preview"]').trigger('tap')
    expect(wrapper.find('.avatar-mouth').exists()).toBe(false)
    wrapper.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('detects generated photos locally and maps real face regions into diagnostics', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const images: LoadedImage[] = []
    class LoadedImage {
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
        queueMicrotask(() => this.onload?.())
      }
    }
    vi.stubGlobal('Image', LoadedImage)
    detectPhotoMock.mockResolvedValueOnce({
      status: 'ready',
      landmarks: {
        faceBox: { x: 0.25, y: 0.1, width: 0.5, height: 0.6 },
        leftEye: [{ x: 0.36, y: 0.27 }, { x: 0.43, y: 0.28 }],
        rightEye: [{ x: 0.57, y: 0.28 }, { x: 0.64, y: 0.27 }],
        outerLips: [{ x: 0.42, y: 0.47 }, { x: 0.58, y: 0.47 }, { x: 0.5, y: 0.52 }],
        innerLips: [{ x: 0.45, y: 0.48 }, { x: 0.55, y: 0.48 }, { x: 0.5, y: 0.51 }],
        confidence: 1,
      },
    })
    const wrapper = mount(AvatarRenderer, {
      global: {
        stubs: {
          slider: true,
          PhotoAvatarCanvas: {
            template: '<canvas data-testid="photo-avatar-canvas" />',
          },
        },
      },
      props: {
        modelId: 'zhixia-static',
        portraitSrc: 'data:image/png;base64,AAAA',
        debug: true,
      },
    })
    const loadEvent = new Event('load')
    Object.defineProperty(loadEvent, 'detail', { value: { width: '1000', height: '1400' } })
    wrapper.get('.avatar-image').element.dispatchEvent(loadEvent)
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(detectPhotoMock).toHaveBeenCalledTimes(1)
    expect(images).toHaveLength(1)
    expect(images[0].src).toBe('')
    expect(wrapper.get('[data-testid="avatar-diagnostics"]').text()).toContain('检测 已定位')
    expect(wrapper.text()).toContain('照片动作 · 本地关键点')
    expect(wrapper.findAll('.avatar-debug-eye')).toHaveLength(2)
    expect(wrapper.find('.avatar-debug-mouth').exists()).toBe(true)
    expect(wrapper.find('[data-testid="photo-avatar-canvas"]').exists()).toBe(true)
    await wrapper.setProps({
      faceBox: { x: Number.NaN, y: 0.1, width: 0.5, height: 0.6 },
      mouthBox: { x: 0.9, y: 0.5, width: 0.2, height: 0.1 },
    })
    const sanitizedDiagnostics = wrapper.get('[data-testid="avatar-diagnostics"]').text()
    expect(sanitizedDiagnostics).toContain('脸框 0.250,0.100 0.500×0.600')
    expect(sanitizedDiagnostics).toContain('嘴框 0.420,0.470 0.160×0.050')
    expect(wrapper.html()).not.toMatch(/NaN|Infinity/)
    await wrapper.setProps({ modelId: 'linxi-static' })
    await flushPromises()
    expect(detectPhotoMock).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="avatar-diagnostics"]').text()).toContain('检测 已定位')
    expect(wrapper.find('[data-testid="photo-avatar-canvas"]').exists()).toBe(true)
    await wrapper.get('[data-testid="avatar-preview"]').trigger('tap')
    vi.advanceTimersByTime(260)
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.avatar-mouth').exists()).toBe(false)
    wrapper.unmount()
    expect(disposeDetectorMock).toHaveBeenCalledTimes(1)
  })

  it('invalidates background detection and retries once after returning visible', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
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
    let resolveFirst: ((value: Awaited<ReturnType<typeof detectPhotoMock>>) => void) | undefined
    const ready = {
      status: 'ready' as const,
      landmarks: {
        faceBox: { x: 0.25, y: 0.1, width: 0.5, height: 0.6 },
        leftEye: [{ x: 0.36, y: 0.27 }, { x: 0.43, y: 0.28 }],
        rightEye: [{ x: 0.57, y: 0.28 }, { x: 0.64, y: 0.27 }],
        outerLips: [{ x: 0.42, y: 0.47 }, { x: 0.58, y: 0.47 }, { x: 0.5, y: 0.52 }],
        innerLips: [{ x: 0.45, y: 0.48 }, { x: 0.55, y: 0.48 }, { x: 0.5, y: 0.51 }],
        confidence: 1,
      },
    }
    detectPhotoMock
      .mockReturnValueOnce(new Promise((resolve) => { resolveFirst = resolve }))
      .mockResolvedValueOnce(ready)
    const wrapper = mount(AvatarRenderer, {
      global: { stubs: { slider: true } },
      props: { modelId: 'zhixia-static', portraitSrc: '[image omitted]', debug: true, visible: true },
    })
    const loadEvent = new Event('load')
    Object.defineProperty(loadEvent, 'detail', { value: { width: '1000', height: '1400' } })
    wrapper.get('.avatar-image').element.dispatchEvent(loadEvent)
    await flushPromises()
    await wrapper.setProps({ visible: false })
    expect(wrapper.get('[data-testid="avatar-diagnostics"]').text()).toContain('检测 等待前台')
    resolveFirst?.(ready)
    await flushPromises()
    expect(wrapper.get('[data-testid="avatar-diagnostics"]').text()).not.toContain('检测 已定位')
    await wrapper.setProps({ visible: true })
    await flushPromises()
    expect(detectPhotoMock).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="avatar-diagnostics"]').text()).toContain('检测 已定位')
    wrapper.unmount()
  })

  it('defers a photo load that completes while the renderer is already hidden', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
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
    const wrapper = mount(AvatarRenderer, {
      global: { stubs: { slider: true } },
      props: { modelId: 'zhixia-static', portraitSrc: '[image omitted]', debug: true, visible: false },
    })
    const loadEvent = new Event('load')
    Object.defineProperty(loadEvent, 'detail', { value: { width: '1000', height: '1400' } })
    wrapper.get('.avatar-image').element.dispatchEvent(loadEvent)
    await flushPromises()
    expect(detectPhotoMock).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="avatar-diagnostics"]').text()).toContain('检测 等待前台')
    await wrapper.setProps({ visible: true })
    await flushPromises()
    expect(detectPhotoMock).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('aborts an outstanding detector image decode when the portrait changes', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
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
    const wrapper = mount(AvatarRenderer, {
      global: { stubs: { slider: true } },
      props: { modelId: 'zhixia-static', portraitSrc: '/first.webp', debug: true },
    })
    const loadEvent = new Event('load')
    Object.defineProperty(loadEvent, 'detail', { value: { width: '1000', height: '1400' } })
    wrapper.get('.avatar-image').element.dispatchEvent(loadEvent)
    await flushPromises()
    expect(images).toHaveLength(1)

    await wrapper.setProps({ portraitSrc: '/second.webp' })
    expect(images[0].src).toBe('')
    expect(images[0].onload).toBeNull()
    expect(images[0].onerror).toBeNull()
    wrapper.unmount()
  })
})
