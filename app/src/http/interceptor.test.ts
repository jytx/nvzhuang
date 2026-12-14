import { describe, expect, it } from 'vitest'
import { isProxyEnabled } from './interceptor'

describe('http proxy environment parsing', () => {
  it('treats a missing production environment value as disabled', () => {
    expect(isProxyEnabled(undefined)).toBe(false)
    expect(isProxyEnabled('')).toBe(false)
    expect(isProxyEnabled('false')).toBe(false)
  })

  it('only enables the H5 proxy for the explicit true value', () => {
    expect(isProxyEnabled('true')).toBe(true)
    expect(isProxyEnabled(true)).toBe(true)
  })
})
