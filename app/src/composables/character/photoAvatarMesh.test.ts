import { describe, expect, it } from 'vitest'
import type { PhotoAvatarLandmarks } from './photoAvatarLandmarks'
import { buildPhotoAvatarEyeMesh, buildPhotoAvatarMouthMesh, computeAspectFitRect, isValidNormalizedRect, normalizedRectToPixels } from './photoAvatarMesh'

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

describe('photoAvatarMesh aspectFit mapping', () => {
  it('centers portrait images with horizontal letterboxing', () => {
    expect(computeAspectFitRect({ width: 1000, height: 2000 }, { width: 600, height: 600 }))
      .toEqual({ x: 150, y: 0, width: 300, height: 600 })
  })

  it('centers landscape images with vertical letterboxing', () => {
    expect(computeAspectFitRect({ width: 2000, height: 1000 }, { width: 600, height: 600 }))
      .toEqual({ x: 0, y: 150, width: 600, height: 300 })
  })

  it('maps normalized image coordinates into the visible aspectFit content', () => {
    const content = computeAspectFitRect({ width: 1000, height: 2000 }, { width: 600, height: 600 })
    expect(normalizedRectToPixels({ x: 0.4, y: 0.2, width: 0.2, height: 0.1 }, content))
      .toEqual({ x: 270, y: 120, width: 60, height: 60 })
  })

  it('fails closed for invalid image or container dimensions', () => {
    expect(computeAspectFitRect({ width: Number.NaN, height: 1 }, { width: 1, height: 1 }))
      .toEqual({ x: 0, y: 0, width: 0, height: 0 })
    expect(computeAspectFitRect({ width: 1, height: 1 }, { width: 0, height: 1 }))
      .toEqual({ x: 0, y: 0, width: 0, height: 0 })
  })

  it('accepts only finite positive normalized rectangles inside the source image', () => {
    expect(isValidNormalizedRect({ x: 0.2, y: 0.1, width: 0.6, height: 0.7 })).toBe(true)
    expect(isValidNormalizedRect({ x: Number.NaN, y: 0.1, width: 0.6, height: 0.7 })).toBe(false)
    expect(isValidNormalizedRect({ x: 0.2, y: 0.1, width: -0.1, height: 0.7 })).toBe(false)
    expect(isValidNormalizedRect({ x: 0.8, y: 0.1, width: 0.3, height: 0.7 })).toBe(false)
  })

  it('builds face-relative mouth meshes with a real gap between lip halves', () => {
    const small = buildPhotoAvatarMouthMesh(landmarks(), 'small', 1)
    const wide = buildPhotoAvatarMouthMesh(landmarks(), 'wide', 1)
    const round = buildPhotoAvatarMouthMesh(landmarks(), 'round', 1)
    expect(small?.triangles.length).toBeGreaterThan(0)
    expect(wide?.opening).toBeGreaterThan(small?.opening ?? 0)
    expect(wide?.widthScale).toBeGreaterThan(1)
    expect(round?.widthScale).toBeLessThan(1)
    expect(wide?.cavity?.height).toBeCloseTo((wide?.opening ?? 0) * 0.96)
  })

  it('opens a representative portrait mouth by enough display pixels to remain visible', () => {
    const source = landmarks()
    source.faceBox = { x: 0.37, y: 0.08, width: 0.25, height: 0.245 }
    source.outerLips = [
      { x: 0.435, y: 0.247 },
      { x: 0.495, y: 0.24 },
      { x: 0.555, y: 0.247 },
      { x: 0.495, y: 0.269 },
    ]
    source.innerLips = [
      { x: 0.45, y: 0.249 },
      { x: 0.495, y: 0.244 },
      { x: 0.54, y: 0.249 },
      { x: 0.495, y: 0.263 },
    ]
    const wide = buildPhotoAvatarMouthMesh(source, 'wide', 1)

    expect((wide?.opening ?? 0) * 310).toBeGreaterThanOrEqual(5)
    expect((wide?.cavity?.height ?? 0) * 310).toBeGreaterThanOrEqual(4.5)
  })

  it('moves the lower lip farther than the upper lip like a speaking jaw', () => {
    const mesh = buildPhotoAvatarMouthMesh(landmarks(), 'wide', 1)
    const vertices = mesh?.triangles.flatMap(triangle => [triangle.a, triangle.b, triangle.c]) ?? []
    const upward = Math.max(0, ...vertices.map(vertex => vertex.source.y - vertex.target.y))
    const downward = Math.max(0, ...vertices.map(vertex => vertex.target.y - vertex.source.y))

    expect(downward).toBeGreaterThan(upward * 1.5)
  })

  it('clamps mouth input and fails safely for malformed landmarks', () => {
    const closed = buildPhotoAvatarMouthMesh(landmarks(), 'closed', 5)
    expect(closed).toEqual({ triangles: [], cavity: null, opening: 0, widthScale: 1 })
    const invalid = landmarks()
    invalid.outerLips[0].x = Number.NaN
    expect(buildPhotoAvatarMouthMesh(invalid, 'wide', 1)).toBeNull()
  })

  it('builds finite local eye meshes without moving the patch boundary', () => {
    const source = landmarks()
    const mesh = buildPhotoAvatarEyeMesh(source.leftEye, source.faceBox, 1)
    expect(mesh.length).toBeGreaterThan(0)
    const vertices = mesh.flatMap(triangle => [triangle.a, triangle.b, triangle.c])
    expect(vertices.every(vertex => Number.isFinite(vertex.target.x) && Number.isFinite(vertex.target.y))).toBe(true)
    expect(buildPhotoAvatarEyeMesh([{ x: Number.NaN, y: 0.3 }], source.faceBox, 1)).toEqual([])
  })
})
