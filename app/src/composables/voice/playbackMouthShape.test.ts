import { describe, expect, it } from 'vitest'
import { classifyPlaybackMouthShape } from './playbackMouthShape'

function tone(frequency: number, amplitude = 0.4, frames = 600) {
  return Float32Array.from({ length: frames }, (_, index) => Math.sin(2 * Math.PI * frequency * index / 24000) * amplitude)
}

describe('playbackMouthShape', () => {
  it('classifies rounded, spread, consonant-like, and silent playback windows', () => {
    expect(classifyPlaybackMouthShape(tone(350))).toBe('round')
    expect(classifyPlaybackMouthShape(tone(2400))).toBe('wide')
    expect(classifyPlaybackMouthShape(Float32Array.from({ length: 600 }, (_, index) => index % 2 ? -0.4 : 0.4))).toBe('small')
    expect(classifyPlaybackMouthShape(new Float32Array(600))).toBe('closed')
  })

  it('fails closed for malformed or undersized sample windows', () => {
    expect(classifyPlaybackMouthShape([])).toBe('closed')
    expect(classifyPlaybackMouthShape([Number.NaN, 1])).toBe('closed')
  })
})
