import { describe, expect, it } from 'vitest'
import { resolvePhotoAvatarCanvas, resolvePhotoAvatarElement } from './photoAvatarDom'

describe('photo avatar DOM resolution', () => {
  it('unwraps uni-app component refs to their host element', () => {
    const host = document.createElement('uni-view')

    expect(resolvePhotoAvatarElement({ $el: host })).toBe(host)
  })

  it('finds the native canvas inside a uni-canvas wrapper', () => {
    const wrapper = document.createElement('uni-canvas')
    const canvas = document.createElement('canvas')
    wrapper.append(canvas)

    expect(resolvePhotoAvatarCanvas({ $el: wrapper })).toBe(canvas)
  })

  it('keeps direct native elements unchanged and rejects unrelated values', () => {
    const canvas = document.createElement('canvas')

    expect(resolvePhotoAvatarElement(canvas)).toBe(canvas)
    expect(resolvePhotoAvatarCanvas(canvas)).toBe(canvas)
    expect(resolvePhotoAvatarElement({})).toBeNull()
    expect(resolvePhotoAvatarCanvas(null)).toBeNull()
  })
})
