import { describe, expect, it, vi } from 'vitest'
import { imageExtensionForMime, resolveImageDownloadMime, saveImageToAlbum } from './platform'

describe('image download mime resolution', () => {
  it('uses the MIME declared by a data URL', () => {
    expect(resolveImageDownloadMime('data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD')).toBe('image/jpeg')
    expect(resolveImageDownloadMime('data:image/webp;base64,UklGRgQAAABXRUJQ')).toBe('image/webp')
    expect(resolveImageDownloadMime('data:image/png;base64,iVBORw0KGgo')).toBe('image/png')
  })

  it('falls back to the URL extension or png', () => {
    expect(resolveImageDownloadMime('https://example.com/result.jpeg?token=1')).toBe('image/jpeg')
    expect(resolveImageDownloadMime('https://example.com/result.webp')).toBe('image/webp')
    expect(resolveImageDownloadMime('https://example.com/result')).toBe('image/png')
  })

  it('maps supported MIME types to safe extensions', () => {
    expect(imageExtensionForMime('image/jpeg')).toBe('jpg')
    expect(imageExtensionForMime('image/webp')).toBe('webp')
    expect(imageExtensionForMime('image/svg+xml')).toBe('png')
  })
})

describe('saveImageToAlbum on H5', () => {
  it('downloads a JPEG result with a .jpg filename', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    try {
      await saveImageToAlbum('data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD')
      expect(click).toHaveBeenCalledTimes(1)
      expect(click.mock.contexts[0]).toMatchObject({ download: expect.stringMatching(/^tryon_\d+\.jpg$/) })
    }
    finally {
      click.mockRestore()
    }
  })
})
