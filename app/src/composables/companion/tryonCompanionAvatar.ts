import type { GeneratedPortrait } from '@/composables/character/useCharacter'
import type { TryonJob } from '@/types/tryon'

const ALLOWED_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const
const MAX_IMAGE_URL_CHARS = 25 * 1024 * 1024
const SAFE_JOB_ID = /^\w[\w.:-]{0,127}$/
const DATA_SCHEME = 'data'

export function isSafeTryonJobId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_JOB_ID.test(value)
}

function normalizedImage(job: Readonly<TryonJob>) {
  if (typeof job.result_url === 'string' && job.result_url.startsWith(`${DATA_SCHEME}:image/`))
    return job.result_url
  if (typeof job.result_b64 !== 'string' || !ALLOWED_IMAGE_MIMES.includes(job.mime as typeof ALLOWED_IMAGE_MIMES[number]))
    return ''
  return `${DATA_SCHEME}:${job.mime};base64,${job.result_b64}`
}

export function tryonJobToCompanionPortrait(job: Readonly<TryonJob> | null | undefined): GeneratedPortrait | null {
  if (!job || job.status !== 'success' || !isSafeTryonJobId(job.id))
    return null
  const imageUrl = normalizedImage(job)
  if (!imageUrl || imageUrl.length > MAX_IMAGE_URL_CHARS)
    return null
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(imageUrl)
  if (!match || match[2].length % 4 !== 0)
    return null
  const rawModel = typeof job.model === 'string' && job.model.trim()
    ? job.model
    : job.model_key
  const model = typeof rawModel === 'string' ? rawModel.trim().slice(0, 100) : ''
  if (!model)
    return null
  return { imageUrl, mime: match[1], model }
}
