import { describe, expect, it } from 'vitest'
import { resolveCompanionMotionState } from './avatarMotionState'

describe('companion avatar motion state', () => {
  it('maps duplex user speech, model thinking and playback to distinct avatar states', () => {
    const base = { duplexActive: true, voiceState: 'idle' as const, recordingActive: false }
    expect(resolveCompanionMotionState({ ...base, duplexState: 'speaking' })).toBe('listening')
    expect(resolveCompanionMotionState({ ...base, duplexState: 'listening' })).toBe('listening')
    expect(resolveCompanionMotionState({ ...base, duplexState: 'thinking' })).toBe('thinking')
    expect(resolveCompanionMotionState({ ...base, duplexState: 'connecting' })).toBe('thinking')
    expect(resolveCompanionMotionState({ ...base, duplexState: 'playing' })).toBe('speaking')
  })

  it('maps the legacy record/process/play path and otherwise stays idle', () => {
    const base = { duplexActive: false, duplexState: 'idle' as const, recordingActive: false }
    expect(resolveCompanionMotionState({ ...base, voiceState: 'recording' })).toBe('listening')
    expect(resolveCompanionMotionState({ ...base, voiceState: 'processing' })).toBe('thinking')
    expect(resolveCompanionMotionState({ ...base, voiceState: 'connecting' })).toBe('thinking')
    expect(resolveCompanionMotionState({ ...base, voiceState: 'playing' })).toBe('speaking')
    expect(resolveCompanionMotionState({ ...base, voiceState: 'idle' })).toBe('idle')
  })
})
