import type { PlaybackMouthShape } from './nativeAudio'

function goertzelPower(samples: ArrayLike<number>, sampleRate: number, frequency: number) {
  const coefficient = 2 * Math.cos(2 * Math.PI * frequency / sampleRate)
  let previous = 0
  let previousPrevious = 0
  for (let index = 0; index < samples.length; index++) {
    const window = samples.length <= 1 ? 1 : 0.5 - 0.5 * Math.cos(2 * Math.PI * index / (samples.length - 1))
    const current = samples[index] * window + coefficient * previous - previousPrevious
    previousPrevious = previous
    previous = current
  }
  return previousPrevious * previousPrevious + previous * previous - coefficient * previous * previousPrevious
}

export function classifyPlaybackMouthShape(samples: ArrayLike<number>, sampleRate = 24000): PlaybackMouthShape {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || samples.length < 2)
    return 'closed'
  let squared = 0
  let peak = 0
  let zeroCrossings = 0
  let previous = samples[0]
  if (!Number.isFinite(previous))
    return 'closed'
  for (let index = 0; index < samples.length; index++) {
    const sample = samples[index]
    if (!Number.isFinite(sample))
      return 'closed'
    squared += sample * sample
    peak = Math.max(peak, Math.abs(sample))
    if (index > 0 && ((previous < 0 && sample >= 0) || (previous >= 0 && sample < 0)))
      zeroCrossings++
    previous = sample
  }
  const rms = Math.sqrt(squared / samples.length)
  if (rms < 0.006)
    return 'closed'
  const crossingRate = zeroCrossings / (samples.length - 1)
  const crest = peak / Math.max(rms, 0.000001)
  if (crossingRate >= 0.22 || crest >= 4.5)
    return 'small'

  const low = [300, 450, 650, 850].reduce((sum, frequency) => sum + goertzelPower(samples, sampleRate, frequency), 0)
  const middle = [1100, 1450].reduce((sum, frequency) => sum + goertzelPower(samples, sampleRate, frequency), 0)
  const high = [1800, 2400, 3200, 4000].reduce((sum, frequency) => sum + goertzelPower(samples, sampleRate, frequency), 0)
  if (low > middle && low > high * 1.2)
    return 'round'
  if (high > low || middle > low)
    return 'wide'
  return crossingRate < 0.06 ? 'round' : 'wide'
}
