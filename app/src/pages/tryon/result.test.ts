import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TryonJob } from '@/types/tryon'
import ResultPage from './result.vue'

const lifecycle = vi.hoisted(() => ({ load: undefined as ((options?: Record<string, string>) => void | Promise<void>) | undefined }))
const store = vi.hoisted(() => ({
  history: [] as TryonJob[],
  currentJob: null as TryonJob | null,
  stageCompanionAvatar: vi.fn(() => true),
}))
const api = vi.hoisted(() => ({ getTryonJob: vi.fn() }))
const platform = vi.hoisted(() => ({ showToast: vi.fn() }))

vi.mock('@dcloudio/uni-app', () => ({
  onLoad: (handler: typeof lifecycle.load) => {
    lifecycle.load = handler
  },
}))
vi.mock('@/store/tryon', () => ({ useTryonStore: () => store }))
vi.mock('@/api/tryon', () => ({ getTryonJob: api.getTryonJob }))
vi.mock('@/utils/platform', () => ({
  copyToClipboard: vi.fn(),
  saveImageToAlbum: vi.fn(),
  showToast: platform.showToast,
}))

const resultImage = () => `data:image/png;base64,AAAA`
const completedJob: TryonJob = {
  id: 'job-123',
  status: 'success',
  garment_id: 'SPR-0001',
  result_url: resultImage(),
  model: 'gemini',
  created_at: new Date(0).toISOString(),
}

beforeEach(() => {
  vi.stubGlobal('definePage', vi.fn())
  lifecycle.load = undefined
  store.history = []
  store.currentJob = null
  store.stageCompanionAvatar.mockReset().mockReturnValue(true)
  api.getTryonJob.mockReset().mockResolvedValue(completedJob)
  platform.showToast.mockReset()
  Object.assign(uni, {
    navigateTo: vi.fn(),
    navigateBack: vi.fn(),
    switchTab: vi.fn(),
  })
})

describe('tryon result companion handoff', () => {
  it('stages the private image in memory and navigates with only the safe job identifier', async () => {
    const wrapper = mount(ResultPage, { global: { stubs: { TryonCompare: true } } })
    await lifecycle.load?.({ id: completedJob.id })
    await flushPromises()

    await wrapper.get('[data-testid="start-companion"]').trigger('tap')

    expect(store.stageCompanionAvatar).toHaveBeenCalledWith(completedJob)
    expect(uni.navigateTo).toHaveBeenCalledWith({
      url: '/pages/mine/voice?provider=seeduplex&tryonJobId=job-123',
    })
    expect(JSON.stringify(vi.mocked(uni.navigateTo).mock.calls)).not.toContain(resultImage())
  })

  it('does not navigate when the result cannot be staged safely', async () => {
    store.stageCompanionAvatar.mockReturnValue(false)
    const wrapper = mount(ResultPage, { global: { stubs: { TryonCompare: true } } })
    await lifecycle.load?.({ id: completedJob.id })
    await flushPromises()

    await wrapper.get('[data-testid="start-companion"]').trigger('tap')

    expect(platform.showToast).toHaveBeenCalled()
    expect(uni.navigateTo).not.toHaveBeenCalled()
  })
})
