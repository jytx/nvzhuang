import type { AvatarMotionState } from '@/composables/character/useAvatarMotionController'
import type { DuplexState } from '@/composables/voice/voiceProtocol'

export type LegacyVoiceState = 'idle' | 'connecting' | 'recording' | 'processing' | 'playing'

export interface CompanionMotionInput {
  duplexActive: boolean
  duplexState: DuplexState
  voiceState: LegacyVoiceState
  recordingActive: boolean
}

export function resolveCompanionMotionState(input: CompanionMotionInput): AvatarMotionState {
  if (input.duplexActive) {
    if (input.duplexState === 'playing')
      return 'speaking'
    if (input.duplexState === 'thinking' || input.duplexState === 'connecting')
      return 'thinking'
    if (input.duplexState === 'speaking' || input.duplexState === 'listening')
      return 'listening'
    return 'idle'
  }
  if (input.voiceState === 'playing')
    return 'speaking'
  if (input.voiceState === 'processing' || input.voiceState === 'connecting')
    return 'thinking'
  if (input.voiceState === 'recording' || input.recordingActive)
    return 'listening'
  return 'idle'
}
