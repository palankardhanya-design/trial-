export interface VoiceScreenResult {
  emergency: boolean;
  humanTakeover: boolean;
  response?: string;
}

export interface VoiceSafetyState {
  emergencyHold: boolean;
  humanTakeover: boolean;
}

export function mergeVoiceScreenState(
  current: VoiceSafetyState,
  result: VoiceScreenResult
): VoiceSafetyState {
  return {
    emergencyHold: current.emergencyHold || result.emergency,
    humanTakeover: current.humanTakeover || result.humanTakeover,
  };
}

export function canReturnVoiceControlToAi(
  emergencyHold: boolean,
  activeNurseIdentity: string | null,
  requestingNurseIdentity: string
): boolean {
  return !emergencyHold && activeNurseIdentity === requestingNurseIdentity;
}

export function parseVoiceScreenResult(value: unknown): VoiceScreenResult {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Voice safety screening returned an invalid result.');
  }

  const result = value as Record<string, unknown>;
  if (
    typeof result.emergency !== 'boolean' ||
    typeof result.humanTakeover !== 'boolean' ||
    (result.response !== undefined && typeof result.response !== 'string')
  ) {
    throw new Error('Voice safety screening returned an invalid result.');
  }

  return {
    emergency: result.emergency,
    humanTakeover: result.humanTakeover,
    ...(typeof result.response === 'string' ? { response: result.response } : {}),
  };
}
