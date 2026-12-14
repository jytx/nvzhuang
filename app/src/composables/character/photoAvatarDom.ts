interface UniComponentRef {
  $el?: unknown
}

function unwrapElement(value: unknown) {
  if (!value || typeof value !== 'object')
    return value
  return '$el' in value ? (value as UniComponentRef).$el : value
}

export function resolvePhotoAvatarElement(value: unknown): HTMLElement | null {
  const candidate = unwrapElement(value)
  if (typeof HTMLElement === 'undefined' || !(candidate instanceof HTMLElement))
    return null
  return candidate
}

export function resolvePhotoAvatarCanvas(value: unknown): HTMLCanvasElement | null {
  const host = resolvePhotoAvatarElement(value)
  if (!host || typeof HTMLCanvasElement === 'undefined')
    return null
  if (host instanceof HTMLCanvasElement)
    return host
  const nested = host.querySelector('canvas')
  return nested instanceof HTMLCanvasElement ? nested : null
}
