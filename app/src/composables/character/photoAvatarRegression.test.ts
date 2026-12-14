import type { PhotoAvatarLandmarks } from './photoAvatarLandmarks'
import { describe, expect, it } from 'vitest'
import { pointsBoundingBox } from './photoAvatarLandmarks'
import { buildPhotoAvatarMouthMesh, computeAspectFitRect, normalizedRectToPixels } from './photoAvatarMesh'

function landmarks(faceX: number, faceY: number, faceWidth: number, faceHeight: number): PhotoAvatarLandmarks {
  const point = (x: number, y: number) => ({ x: faceX + faceWidth * x, y: faceY + faceHeight * y })
  return {
    faceBox: { x: faceX, y: faceY, width: faceWidth, height: faceHeight },
    leftEye: [point(0.22, 0.32), point(0.38, 0.33), point(0.3, 0.36)],
    rightEye: [point(0.62, 0.33), point(0.78, 0.32), point(0.7, 0.36)],
    outerLips: [point(0.3, 0.66), point(0.5, 0.63), point(0.7, 0.66), point(0.5, 0.73)],
    innerLips: [point(0.36, 0.67), point(0.5, 0.65), point(0.64, 0.67), point(0.5, 0.7)],
    confidence: 1,
  }
}

describe('photo avatar five-layout regression matrix', () => {
  const fixtures = [
    { name: '正面半身', image: { width: 1200, height: 1600 }, viewport: { width: 360, height: 480 }, face: [0.3, 0.12, 0.4, 0.38] },
    { name: '正面全身', image: { width: 1080, height: 1920 }, viewport: { width: 360, height: 640 }, face: [0.38, 0.07, 0.24, 0.2] },
    { name: '脸偏左', image: { width: 1440, height: 1920 }, viewport: { width: 390, height: 600 }, face: [0.1, 0.14, 0.34, 0.34] },
    { name: '脸偏右', image: { width: 1440, height: 1920 }, viewport: { width: 390, height: 600 }, face: [0.56, 0.14, 0.34, 0.34] },
    { name: '横图小脸', image: { width: 1920, height: 1080 }, viewport: { width: 390, height: 390 }, face: [0.42, 0.12, 0.16, 0.28] },
  ] as const

  it.each(fixtures)('$name keeps the real mouth mesh inside the aspectFit photo content', ({ image, viewport, face }) => {
    const [faceX, faceY, faceWidth, faceHeight] = face
    const source = landmarks(faceX, faceY, faceWidth, faceHeight)
    const content = computeAspectFitRect(image, viewport)
    const mouthBox = pointsBoundingBox([...source.outerLips, ...source.innerLips])
    const mesh = buildPhotoAvatarMouthMesh(source, 'wide', 0.9)
    expect(mouthBox).not.toBeNull()
    expect(mesh?.triangles.length).toBeGreaterThan(0)
    const mouth = normalizedRectToPixels(mouthBox!, content)
    expect(mouth.x).toBeGreaterThanOrEqual(content.x)
    expect(mouth.y).toBeGreaterThanOrEqual(content.y)
    expect(mouth.x + mouth.width).toBeLessThanOrEqual(content.x + content.width)
    expect(mouth.y + mouth.height).toBeLessThanOrEqual(content.y + content.height)
    expect(mesh?.triangles.flatMap(triangle => [triangle.a, triangle.b, triangle.c])
      .every(vertex => Number.isFinite(vertex.target.x) && Number.isFinite(vertex.target.y))).toBe(true)
  })
})
