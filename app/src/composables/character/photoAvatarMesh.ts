import type { NormalizedPoint, PhotoAvatarLandmarks } from './photoAvatarLandmarks'
import type { AvatarMouthShape } from './useAvatarMotionController'

export interface PixelSize {
  width: number
  height: number
}

export interface PixelRect extends PixelSize {
  x: number
  y: number
}

export interface NormalizedRect extends PixelSize {
  x: number
  y: number
}

export interface MeshVertex {
  source: NormalizedPoint
  target: NormalizedPoint
}

export interface MeshTriangle {
  a: MeshVertex
  b: MeshVertex
  c: MeshVertex
}

export interface PhotoAvatarMouthMesh {
  triangles: MeshTriangle[]
  cavity: NormalizedRect | null
  opening: number
  widthScale: number
}

function validSize(size: PixelSize) {
  return Number.isFinite(size.width) && Number.isFinite(size.height) && size.width > 0 && size.height > 0
}

function finitePoint(point: NormalizedPoint | undefined): point is NormalizedPoint {
  return !!point && Number.isFinite(point.x) && Number.isFinite(point.y)
    && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1
}

function clamp(value: number, min = 0, max = 1) {
  return Math.max(min, Math.min(max, Number.isFinite(value) ? value : min))
}

export function isValidNormalizedRect(rect: NormalizedRect | null | undefined): rect is NormalizedRect {
  return !!rect && finitePoint(rect) && Number.isFinite(rect.width) && Number.isFinite(rect.height)
    && rect.width > 0 && rect.height > 0
    && rect.x + rect.width <= 1 && rect.y + rect.height <= 1
}

function pointsBox(points: NormalizedPoint[]) {
  if (!points.length || points.some(point => !finitePoint(point)))
    return null
  const xs = points.map(point => point.x)
  const ys = points.map(point => point.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return {
    x,
    y,
    width: Math.max(...xs) - x,
    height: Math.max(...ys) - y,
  }
}

function clampRect(rect: NormalizedRect, bounds: NormalizedRect): NormalizedRect | null {
  if (!isValidNormalizedRect(bounds))
    return null
  const x = clamp(rect.x, bounds.x, bounds.x + bounds.width)
  const y = clamp(rect.y, bounds.y, bounds.y + bounds.height)
  const right = clamp(rect.x + rect.width, x, bounds.x + bounds.width)
  const bottom = clamp(rect.y + rect.height, y, bounds.y + bounds.height)
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null
}

function gridTriangles(rows: MeshVertex[][]) {
  const triangles: MeshTriangle[] = []
  for (let row = 0; row < rows.length - 1; row++) {
    for (let column = 0; column < rows[row].length - 1; column++) {
      const topLeft = rows[row][column]
      const topRight = rows[row][column + 1]
      const bottomLeft = rows[row + 1][column]
      const bottomRight = rows[row + 1][column + 1]
      triangles.push(
        { a: topLeft, b: topRight, c: bottomLeft },
        { a: topRight, b: bottomRight, c: bottomLeft },
      )
    }
  }
  return triangles
}

function mouthHalf(
  patch: NormalizedRect,
  center: NormalizedPoint,
  opening: number,
  widthScale: number,
  weight: number,
  half: 'top' | 'bottom',
) {
  const columns = 4
  const rows = 2
  const openingShare = half === 'top' ? 0.35 : 0.65
  return gridTriangles(Array.from({ length: rows + 1 }, (_, row) => {
    const vertical = row / rows
    const seamInfluence = half === 'top' ? vertical : 1 - vertical
    const sourceY = half === 'top'
      ? patch.y + (center.y - patch.y) * vertical
      : center.y + (patch.y + patch.height - center.y) * vertical
    const targetY = sourceY + (half === 'top' ? -1 : 1) * opening * openingShare * seamInfluence ** 2
    return Array.from({ length: columns + 1 }, (_, column): MeshVertex => {
      const horizontal = column / columns
      const sourceX = patch.x + patch.width * horizontal
      const edgeFalloff = Math.sin(Math.PI * horizontal)
      const scale = 1 + (widthScale - 1) * seamInfluence * edgeFalloff * weight
      return {
        source: { x: sourceX, y: sourceY },
        target: { x: center.x + (sourceX - center.x) * scale, y: targetY },
      }
    })
  }))
}

export function computeAspectFitRect(image: PixelSize, container: PixelSize): PixelRect {
  if (!validSize(image) || !validSize(container))
    return { x: 0, y: 0, width: 0, height: 0 }
  const scale = Math.min(container.width / image.width, container.height / image.height)
  const width = image.width * scale
  const height = image.height * scale
  return {
    x: (container.width - width) / 2,
    y: (container.height - height) / 2,
    width,
    height,
  }
}

export function normalizedRectToPixels(rect: NormalizedRect, content: PixelRect): PixelRect {
  return {
    x: content.x + rect.x * content.width,
    y: content.y + rect.y * content.height,
    width: rect.width * content.width,
    height: rect.height * content.height,
  }
}

export function normalizedPointToPixels(point: NormalizedPoint, content: PixelRect): NormalizedPoint {
  return {
    x: content.x + point.x * content.width,
    y: content.y + point.y * content.height,
    z: point.z,
  }
}

export function buildPhotoAvatarMouthMesh(
  landmarks: PhotoAvatarLandmarks,
  shape: AvatarMouthShape,
  rawWeight: number,
): PhotoAvatarMouthMesh | null {
  if (!isValidNormalizedRect(landmarks.faceBox))
    return null
  const mouthBox = pointsBox([...landmarks.outerLips, ...landmarks.innerLips])
  if (!mouthBox || mouthBox.width <= 0 || mouthBox.height <= 0)
    return null
  const weight = clamp(rawWeight)
  if (shape === 'closed' || weight <= 0)
    return { triangles: [], cavity: null, opening: 0, widthScale: 1 }
  const profile = shape === 'wide'
    ? { faceOpening: 0.075, mouthOpening: 0.75, widthScale: 1.12, cavityWidth: 0.8 }
    : shape === 'round'
      ? { faceOpening: 0.06, mouthOpening: 0.65, widthScale: 0.78, cavityWidth: 0.62 }
      : { faceOpening: 0.025, mouthOpening: 0.35, widthScale: 0.96, cavityWidth: 0.68 }
  const opening = Math.max(
    landmarks.faceBox.height * profile.faceOpening,
    mouthBox.height * profile.mouthOpening,
  ) * weight
  const center = {
    x: mouthBox.x + mouthBox.width / 2,
    y: mouthBox.y + mouthBox.height / 2,
  }
  const patch = clampRect({
    x: mouthBox.x - mouthBox.width * 0.3,
    y: mouthBox.y - mouthBox.height * 0.8 - opening,
    width: mouthBox.width * 1.6,
    height: mouthBox.height * 2.6 + opening * 2,
  }, landmarks.faceBox)
  if (!patch || center.y <= patch.y || center.y >= patch.y + patch.height)
    return null
  const widthScale = 1 + (profile.widthScale - 1) * weight
  return {
    triangles: [
      ...mouthHalf(patch, center, opening, profile.widthScale, weight, 'top'),
      ...mouthHalf(patch, center, opening, profile.widthScale, weight, 'bottom'),
    ],
    cavity: {
      x: center.x - mouthBox.width * profile.cavityWidth * widthScale / 2,
      y: center.y - opening * 0.34,
      width: mouthBox.width * profile.cavityWidth * widthScale,
      height: Math.max(opening * 0.96, landmarks.faceBox.height * 0.002),
    },
    opening,
    widthScale,
  }
}

export function buildPhotoAvatarEyeMesh(
  points: NormalizedPoint[],
  faceBox: NormalizedRect,
  rawClosedWeight: number,
): MeshTriangle[] {
  const eyeBox = pointsBox(points)
  const weight = clamp(rawClosedWeight)
  if (!eyeBox || !isValidNormalizedRect(faceBox) || eyeBox.width <= 0 || eyeBox.height <= 0 || weight <= 0)
    return []
  const patch = clampRect({
    x: eyeBox.x - eyeBox.width * 0.18,
    y: eyeBox.y - eyeBox.height * 0.7,
    width: eyeBox.width * 1.36,
    height: eyeBox.height * 2.4,
  }, faceBox)
  if (!patch)
    return []
  const columns = 4
  const rows = 4
  const centerY = eyeBox.y + eyeBox.height / 2
  return gridTriangles(Array.from({ length: rows + 1 }, (_, row) => {
    const vertical = row / rows
    const sourceY = patch.y + patch.height * vertical
    const verticalFalloff = Math.sin(Math.PI * vertical)
    return Array.from({ length: columns + 1 }, (_, column): MeshVertex => {
      const horizontal = column / columns
      const sourceX = patch.x + patch.width * horizontal
      const horizontalFalloff = Math.sin(Math.PI * horizontal)
      const compression = 0.86 * weight * verticalFalloff * horizontalFalloff
      return {
        source: { x: sourceX, y: sourceY },
        target: { x: sourceX, y: centerY + (sourceY - centerY) * (1 - compression) },
      }
    })
  }))
}
