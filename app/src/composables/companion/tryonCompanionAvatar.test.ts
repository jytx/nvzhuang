import { describe, expect, it } from 'vitest'
import type { TryonJob } from '@/types/tryon'
import { isSafeTryonJobId, tryonJobToCompanionPortrait } from './tryonCompanionAvatar'

const imageUrl = (mime = 'image/png', data = 'AAAA') => `data:${mime};base64,${data}`

function job(overrides: Partial<TryonJob> = {}): TryonJob {
  return {
    id: 'job-123',
    status: 'success',
    garment_id: 'SPR-0001',
    model: 'gemini',
    created_at: new Date(0).toISOString(),
    result_url: imageUrl(),
    ...overrides,
  }
}

describe('tryon companion avatar transfer', () => {
  it('accepts only bounded local image data and keeps the navigation identifier non-sensitive', () => {
    expect(isSafeTryonJobId('job-a.b:c_1')).toBe(true)
    expect(isSafeTryonJobId('../job?image=private')).toBe(false)
    expect(tryonJobToCompanionPortrait(job())).toEqual({
      imageUrl: imageUrl(),
      mime: 'image/png',
      model: 'gemini',
    })
  })

  it('builds a data URL from a validated base64 result', () => {
    expect(tryonJobToCompanionPortrait(job({ result_url: undefined, result_b64: 'AAAA', mime: 'image/webp' })))
      .toEqual({ imageUrl: imageUrl('image/webp'), mime: 'image/webp', model: 'gemini' })
  })

  it('accepts the backend model_key field used by mobile try-on jobs', () => {
    expect(tryonJobToCompanionPortrait(job({ model: undefined as unknown as string, model_key: 'gemini' })))
      .toEqual({ imageUrl: imageUrl(), mime: 'image/png', model: 'gemini' })
  })

  it('rejects remote URLs, unfinished jobs, malformed base64 and unsafe identifiers', () => {
    expect(tryonJobToCompanionPortrait(job({ result_url: 'https://external.invalid/private.png' }))).toBeNull()
    expect(tryonJobToCompanionPortrait(job({ status: 'processing' }))).toBeNull()
    expect(tryonJobToCompanionPortrait(job({ result_url: imageUrl('image/png', '***') }))).toBeNull()
    expect(tryonJobToCompanionPortrait(job({ id: '../unsafe' }))).toBeNull()
  })
})
