import { timingSafeEqual } from 'node:crypto';
import { AccessToken } from 'livekit-server-sdk';

export const VOICE_AGENT_NAME = 'caredesk-receptionist';

export interface VoiceTokenInput {
  apiKey: string;
  apiSecret: string;
  roomName: string;
  identity: string;
  name: string;
  callId: string;
  role: 'caller' | 'nurse';
}

export interface VoiceRoomPermissionService {
  updateParticipant(
    room: string,
    identity: string,
    options: {
      permission: {
        canPublish: boolean;
        canSubscribe: boolean;
        canPublishData: boolean;
      };
    }
  ): Promise<unknown>;
  getParticipant(room: string, identity: string): Promise<{ tracks: Array<{ sid: string }> }>;
  mutePublishedTrack(room: string, identity: string, trackSid: string, muted: boolean): Promise<unknown>;
}

export function isConfiguredSharedSecret(value: string | undefined): value is string {
  return typeof value === 'string' && value.length >= 32;
}

export function isVoiceAccessAuthorized(
  role: 'caller' | 'nurse',
  authorizationHeader: string | undefined,
  callerSecret: string | undefined,
  nurseSecret: string | undefined
): boolean {
  if (
    !isConfiguredSharedSecret(callerSecret) ||
    !isConfiguredSharedSecret(nurseSecret) ||
    callerSecret === nurseSecret
  ) {
    return false;
  }
  return isBearerAuthorized(
    authorizationHeader,
    role === 'caller' ? callerSecret : nurseSecret
  );
}

export function isBearerAuthorized(
  authorizationHeader: string | undefined,
  expectedSecret: string | undefined
): boolean {
  if (!isConfiguredSharedSecret(expectedSecret) || !authorizationHeader?.startsWith('Bearer ')) {
    return false;
  }

  const provided = Buffer.from(authorizationHeader.slice('Bearer '.length));
  const expected = Buffer.from(expectedSecret);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export async function setNurseAudioPublishing(
  roomService: VoiceRoomPermissionService,
  roomName: string,
  identity: string,
  canPublish: boolean
): Promise<void> {
  await roomService.updateParticipant(roomName, identity, {
    permission: {
      canPublish,
      canSubscribe: true,
      canPublishData: true,
    },
  });

  if (!canPublish) {
    const participant = await roomService.getParticipant(roomName, identity);
    await Promise.all(
      participant.tracks.map((track) =>
        roomService.mutePublishedTrack(roomName, identity, track.sid, true)
      )
    );
  }
}

export async function createVoiceParticipantToken(input: VoiceTokenInput): Promise<string> {
  const accessToken = new AccessToken(input.apiKey, input.apiSecret, {
    identity: input.identity,
    name: input.name,
    metadata: JSON.stringify({ callId: input.callId, role: input.role }),
    ttl: '5m',
  });

  accessToken.addGrant({
    roomJoin: true,
    room: input.roomName,
    canPublish: input.role === 'caller',
    canSubscribe: true,
    canPublishData: true,
  });

  return accessToken.toJwt();
}
