import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Phone, PhoneOff, ShieldCheck } from 'lucide-react';
import {
  Room,
  RoomEvent,
  Track,
  ParticipantKind,
  type RemoteTrackPublication,
  type RemoteParticipant,
  type RemoteTrack,
} from 'livekit-client';
import type { LiveCall } from '../types/caredesk';

interface LiveKitVoicePanelProps {
  call: LiveCall;
}

interface VoiceTokenResponse {
  server_url: string;
  participant_token: string;
}

type VoiceRole = 'caller' | 'nurse';
type NurseControlAction = 'takeover' | 'return_to_ai';

interface NurseControlAck {
  action: NurseControlAction;
  accepted: boolean;
  humanTakeover: boolean;
  safetyHold: boolean;
  canSpeak: boolean;
  reason?: string;
}

interface PendingNurseControlAck {
  action: NurseControlAction;
  resolve: (ack: NurseControlAck | null) => void;
  timeout: ReturnType<typeof setTimeout>;
}

interface AttachedRemoteAudio {
  element: HTMLAudioElement;
  onPlaying: () => void;
  onError: () => void;
}

function getMicrophoneErrorMessage(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Microphone permission was denied. Allow microphone access for this site and reconnect.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone was found. Connect a microphone and try again.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'The microphone is unavailable or in use by another application.';
  }
  return 'Could not access or publish the microphone. Check browser permission and your input device.';
}

export const LiveKitVoicePanel: React.FC<LiveKitVoicePanelProps> = ({ call }) => {
  const [role, setRole] = useState<VoiceRole>('caller');
  const [accessCode, setAccessCode] = useState('');
  const [room, setRoom] = useState<Room | null>(null);
  const [connectionState, setConnectionState] = useState('disconnected');
  const [microphoneEnabled, setMicrophoneEnabled] = useState(false);
  const [agentSpeaking, setAgentSpeaking] = useState(false);
  const [audioPlaybackBlocked, setAudioPlaybackBlocked] = useState(false);
  const [nurseControlActive, setNurseControlActive] = useState(false);
  const [safetyHold, setSafetyHold] = useState(
    call.safetyStatus === 'red_flag' || call.agentStateLabel === 'Voice Safety Hold'
  );
  const [pendingControl, setPendingControl] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const audioContainerRef = useRef<HTMLDivElement | null>(null);
  const remoteAudioElements = useRef(new Map<RemoteTrack, AttachedRemoteAudio>());
  const pendingControlAck = useRef<PendingNurseControlAck | null>(null);
  const connectionAttemptInProgress = useRef(false);

  useEffect(() => {
    setAgentSpeaking(call.aiSpeaking);
  }, [call.aiSpeaking]);

  useEffect(() => {
    setSafetyHold(
      call.safetyStatus === 'red_flag' || call.agentStateLabel === 'Voice Safety Hold'
    );
  }, [call.agentStateLabel, call.safetyStatus]);

  useEffect(() => {
    if (!room) return;

    const reportPlaybackFailure = (error: unknown) => {
      setAudioPlaybackBlocked(true);
      if (error instanceof DOMException && error.name === 'NotAllowedError') return;
      setErrorMessage('Remote voice audio could not start. Check audio output and try enabling audio.');
    };

    const attachAudioTrack = (track: RemoteTrack) => {
      if (track.kind !== Track.Kind.Audio) return;
      if (remoteAudioElements.current.has(track)) return;
      const audioElement = new Audio();
      audioElement.autoplay = true;
      audioElement.muted = false;
      audioElement.setAttribute('playsinline', 'true');
      const onPlaying = () => {
        setAudioPlaybackBlocked(false);
        setErrorMessage(null);
      };
      const onError = () => reportPlaybackFailure(audioElement.error);
      audioElement.addEventListener('playing', onPlaying);
      audioElement.addEventListener('error', onError);
      try {
        track.attach(audioElement);
        audioContainerRef.current?.appendChild(audioElement);
        remoteAudioElements.current.set(track, {
          element: audioElement,
          onPlaying,
          onError,
        });
        void audioElement.play().catch(reportPlaybackFailure);
      } catch (error) {
        audioElement.removeEventListener('playing', onPlaying);
        audioElement.removeEventListener('error', onError);
        audioElement.remove();
        reportPlaybackFailure(error);
      }
    };

    const detachAudioTrack = (track: RemoteTrack) => {
      if (track.kind !== Track.Kind.Audio) return;
      const attached = remoteAudioElements.current.get(track);
      if (!attached) return;
      track.detach(attached.element);
      attached.element.removeEventListener('playing', attached.onPlaying);
      attached.element.removeEventListener('error', attached.onError);
      attached.element.pause();
      attached.element.srcObject = null;
      attached.element.remove();
      remoteAudioElements.current.delete(track);
    };

    const onTrackSubscribed = (track: RemoteTrack) => attachAudioTrack(track);
    const onTrackUnsubscribed = (track: RemoteTrack) => detachAudioTrack(track);
    const onTrackPublished = (publication: RemoteTrackPublication) => {
      if (publication.kind === Track.Kind.Audio && publication.track) {
        attachAudioTrack(publication.track);
      }
    };
    const onTrackSubscriptionFailed = () => {
      setErrorMessage('Could not receive remote voice audio. Reconnect to the call and try again.');
    };
    const syncMicrophoneState = () => {
      const publication = room.localParticipant.getTrackPublication(Track.Source.Microphone);
      setMicrophoneEnabled(Boolean(publication?.track && !publication.isMuted));
    };
    const onLocalTrackPublished = () => syncMicrophoneState();
    const onLocalTrackUnpublished = () => syncMicrophoneState();
    const onTrackMuted = (_publication: unknown, participant: { identity: string }) => {
      if (participant.identity === room.localParticipant.identity) syncMicrophoneState();
    };
    const onTrackUnmuted = (_publication: unknown, participant: { identity: string }) => {
      if (participant.identity === room.localParticipant.identity) syncMicrophoneState();
    };
    const onConnectionStateChanged = (state: string) => {
      setConnectionState(state);
      if (state === 'disconnected') {
        setMicrophoneEnabled(false);
        setAudioPlaybackBlocked(false);
        setRoom((currentRoom) => (currentRoom === room ? null : currentRoom));
      }
    };
    const onDataReceived = (
      payload: Uint8Array,
      participant?: RemoteParticipant,
      _kind?: unknown,
      topic?: string
    ) => {
      if (participant?.kind !== ParticipantKind.AGENT) return;
      try {
        const message = JSON.parse(new TextDecoder().decode(payload)) as Record<string, unknown>;
        if (topic === 'caredesk-control-ack' && message.type === 'nurse-control-ack') {
          const pending = pendingControlAck.current;
          const action = message.action;
          if (
            pending &&
            (action === 'takeover' || action === 'return_to_ai') &&
            action === pending.action &&
            typeof message.accepted === 'boolean' &&
            typeof message.humanTakeover === 'boolean' &&
            typeof message.safetyHold === 'boolean' &&
            typeof message.canSpeak === 'boolean'
          ) {
            clearTimeout(pending.timeout);
            pendingControlAck.current = null;
            pending.resolve({
              action,
              accepted: message.accepted,
              humanTakeover: message.humanTakeover,
              safetyHold: message.safetyHold,
              canSpeak: message.canSpeak,
              ...(typeof message.reason === 'string' ? { reason: message.reason } : {}),
            });
          }
          return;
        }
        if (topic !== 'caredesk-agent-status' || message.type !== 'agent-state') return;
        setAgentSpeaking(message.status === 'speaking');
        if (typeof message.safetyHold === 'boolean') setSafetyHold(message.safetyHold);
      } catch {
        setErrorMessage('Received an unreadable voice status update.');
      }
    };

    room.on(RoomEvent.TrackSubscribed, onTrackSubscribed);
    room.on(RoomEvent.TrackUnsubscribed, onTrackUnsubscribed);
    room.on(RoomEvent.TrackPublished, onTrackPublished);
    room.on(RoomEvent.TrackSubscriptionFailed, onTrackSubscriptionFailed);
    room.on(RoomEvent.LocalTrackPublished, onLocalTrackPublished);
    room.on(RoomEvent.LocalTrackUnpublished, onLocalTrackUnpublished);
    room.on(RoomEvent.TrackMuted, onTrackMuted);
    room.on(RoomEvent.TrackUnmuted, onTrackUnmuted);
    room.on(RoomEvent.Reconnected, syncMicrophoneState);
    room.on(RoomEvent.ConnectionStateChanged, onConnectionStateChanged);
    room.on(RoomEvent.DataReceived, onDataReceived);

    for (const participant of room.remoteParticipants.values()) {
      for (const publication of participant.trackPublications.values()) {
        if (publication.track) attachAudioTrack(publication.track);
      }
    }

    return () => {
      room.off(RoomEvent.TrackSubscribed, onTrackSubscribed);
      room.off(RoomEvent.TrackUnsubscribed, onTrackUnsubscribed);
      room.off(RoomEvent.TrackPublished, onTrackPublished);
      room.off(RoomEvent.TrackSubscriptionFailed, onTrackSubscriptionFailed);
      room.off(RoomEvent.LocalTrackPublished, onLocalTrackPublished);
      room.off(RoomEvent.LocalTrackUnpublished, onLocalTrackUnpublished);
      room.off(RoomEvent.TrackMuted, onTrackMuted);
      room.off(RoomEvent.TrackUnmuted, onTrackUnmuted);
      room.off(RoomEvent.Reconnected, syncMicrophoneState);
      room.off(RoomEvent.ConnectionStateChanged, onConnectionStateChanged);
      room.off(RoomEvent.DataReceived, onDataReceived);
      if (pendingControlAck.current) {
        clearTimeout(pendingControlAck.current.timeout);
        pendingControlAck.current.resolve(null);
        pendingControlAck.current = null;
      }
      remoteAudioElements.current.forEach((attached, track) => {
        track.detach(attached.element);
        attached.element.removeEventListener('playing', attached.onPlaying);
        attached.element.removeEventListener('error', attached.onError);
        attached.element.pause();
        attached.element.srcObject = null;
        attached.element.remove();
      });
      remoteAudioElements.current.clear();
    };
  }, [room]);

  useEffect(
    () => () => {
      void room?.disconnect();
    },
    [room]
  );

  const setParticipantMicrophone = async (targetRoom: Room, enabled: boolean): Promise<boolean> => {
    const publication = await targetRoom.localParticipant.setMicrophoneEnabled(enabled);
    const actualEnabled = Boolean(publication?.track && !publication.isMuted);
    setMicrophoneEnabled(actualEnabled);
    if (enabled && !actualEnabled) {
      throw new Error(
        getMicrophoneErrorMessage(targetRoom.localParticipant.lastMicrophoneError)
      );
    }
    return actualEnabled;
  };

  const connect = async () => {
    if (connectionAttemptInProgress.current) return;
    const normalizedAccessCode = accessCode.trim();
    if (!normalizedAccessCode) {
      setErrorMessage('Enter the voice access code configured by the CareDesk operator.');
      return;
    }

    connectionAttemptInProgress.current = true;
    setErrorMessage(null);
    setConnectionState('connecting');
    let nextRoom: Room | null = null;
    let microphoneRequested = false;
    try {
      const tokenResponse = await fetch('/api/voice/token', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${normalizedAccessCode}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ callId: call.id, role }),
      });
      const tokenData = (await tokenResponse.json()) as
        | VoiceTokenResponse
        | { error?: string };
      if (!tokenResponse.ok || !('participant_token' in tokenData)) {
        throw new Error(
          'error' in tokenData
            ? tokenData.error || 'Could not authorize the voice session.'
            : 'Could not authorize the voice session.'
        );
      }

      nextRoom = new Room({
        adaptiveStream: true,
        dynacast: true,
        audioCaptureDefaults:
          role === 'caller'
            ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
            : undefined,
      });
      setRoom(nextRoom);
      await nextRoom.connect(tokenData.server_url, tokenData.participant_token);
      const publishMicrophone = role === 'caller';
      microphoneRequested = publishMicrophone;
      await setParticipantMicrophone(nextRoom, publishMicrophone);
      setNurseControlActive(false);
      setConnectionState('connected');
      setAccessCode('');
    } catch (error) {
      await nextRoom?.disconnect();
      setRoom(null);
      setMicrophoneEnabled(false);
      setConnectionState('disconnected');
      setErrorMessage(
        role === 'caller' && microphoneRequested && nextRoom
          ? getMicrophoneErrorMessage(
              nextRoom.localParticipant.lastMicrophoneError ?? error
            )
          : error instanceof Error
          ? error.message
          : 'Unable to connect to the LiveKit voice room.'
      );
    } finally {
      connectionAttemptInProgress.current = false;
    }
  };

  const disconnect = async () => {
    await room?.disconnect();
    setRoom(null);
    setMicrophoneEnabled(false);
    setNurseControlActive(false);
    setConnectionState('disconnected');
  };

  const enableAudioPlayback = () => {
    const playbackAttempts = [...remoteAudioElements.current.values()].map(({ element }) =>
      element.play()
    );
    void Promise.all(playbackAttempts).then(
      () => {
        setAudioPlaybackBlocked(false);
        setErrorMessage(null);
      },
      () => {
        setAudioPlaybackBlocked(true);
        setErrorMessage('Remote audio is still blocked. Check your browser audio permissions.');
      }
    );
  };

  const toggleMicrophone = async () => {
    if (!room) return;
    if (role === 'nurse' && !nurseControlActive) return;
    try {
      await setParticipantMicrophone(room, !microphoneEnabled);
      setErrorMessage(null);
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : getMicrophoneErrorMessage(room.localParticipant.lastMicrophoneError)
      );
    }
  };

  const sendNurseControl = async () => {
    if (!room || role !== 'nurse' || pendingControl) return;
    const action = nurseControlActive ? 'return_to_ai' : 'takeover';
    setPendingControl(true);
    setErrorMessage(null);
    let resolveAck: ((ack: NurseControlAck | null) => void) | null = null;
    const ackPromise = new Promise<NurseControlAck | null>((resolve) => {
      resolveAck = resolve;
    });
    const timeout = setTimeout(() => {
      if (pendingControlAck.current?.action === action) {
        pendingControlAck.current = null;
        resolveAck?.(null);
      }
    }, 5000);
    pendingControlAck.current = {
      action,
      resolve: (ack) => resolveAck?.(ack),
      timeout,
    };

    try {
      if (action === 'return_to_ai') {
        await setParticipantMicrophone(room, false);
      }
      await room.localParticipant.publishData(
        new TextEncoder().encode(JSON.stringify({ type: 'nurse-control', action })),
        { reliable: true, topic: 'caredesk-control' }
      );
      const ack = await ackPromise;
      if (!ack) {
        throw new Error('The LiveKit agent did not confirm nurse control. Microphone remains muted.');
      }
      setSafetyHold(ack.safetyHold);
      if (!ack.accepted) {
        if (action === 'return_to_ai' && ack.reason === 'safety_hold' && ack.canSpeak) {
          await setParticipantMicrophone(room, true);
          setNurseControlActive(true);
          setErrorMessage('Emergency safety hold is active; AI control cannot be resumed.');
          return;
        }
        throw new Error('Nurse control was not accepted. The microphone remains muted.');
      }
      if (action === 'takeover') {
        await setParticipantMicrophone(room, true);
        setNurseControlActive(true);
      } else {
        setNurseControlActive(false);
      }
    } catch (error) {
      try {
        await setParticipantMicrophone(room, false);
      } catch (muteError) {
        console.error(
          'Could not mute nurse microphone after control failure:',
          muteError instanceof Error ? muteError.message : 'Unknown error'
        );
        const publication = room.localParticipant.getTrackPublication(Track.Source.Microphone);
        setMicrophoneEnabled(Boolean(publication?.track && !publication.isMuted));
      }
      setNurseControlActive(false);
      setErrorMessage(
        error instanceof Error ? error.message : 'Nurse control could not reach the LiveKit agent.'
      );
    } finally {
      if (pendingControlAck.current?.action === action) {
        clearTimeout(pendingControlAck.current.timeout);
        pendingControlAck.current = null;
      }
      setPendingControl(false);
    }
  };

  const connected = connectionState === 'connected';

  return (
    <section className="rounded-xl bg-[#111720] border border-[#1E293B] p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F1F5F9]">
            <Phone className="w-4 h-4 text-[#5EEAD4]" />
            LiveKit real-time voice
          </div>
          <p className="mt-1 text-xs text-[#94A3B8]">
            WebRTC audio with Gemini Live. Nurse and caller join the same call room.
          </p>
        </div>
        <span className="flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0C1118] px-2.5 py-1.5 text-xs text-[#CBD5E1]">
          <ShieldCheck className="h-3.5 w-3.5 text-[#5EEAD4]" />
          Mutations disabled in realtime voice
        </span>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-[#94A3B8]">
          Join as
          <select
            value={role}
            disabled={connected}
            onChange={(event) => {
              setRole(event.target.value as VoiceRole);
              setAccessCode('');
            }}
            className="h-9 rounded-lg border border-[#263244] bg-[#0C1118] px-3 text-[#E2E8F0] disabled:opacity-60"
          >
            <option value="caller">Caller</option>
            <option value="nurse">Nurse</option>
          </select>
        </label>
        {!connected && (
          <label className="flex min-w-56 flex-1 flex-col gap-1 text-xs text-[#94A3B8]">
            {role === 'nurse' ? 'Nurse access code' : 'Caller access code'}
            <input
              type="password"
              autoComplete="off"
              value={accessCode}
              onChange={(event) => setAccessCode(event.target.value)}
              className="h-9 rounded-lg border border-[#263244] bg-[#0C1118] px-3 text-[#E2E8F0]"
              placeholder="Provided by the CareDesk operator"
            />
          </label>
        )}
        {connected ? (
          <>
            <button
              type="button"
              disabled={role === 'nurse' && !nurseControlActive}
              onClick={() => void toggleMicrophone()}
              className="flex h-9 items-center gap-2 rounded-lg border border-[#263244] bg-[#17212D] px-3 text-xs font-medium text-[#E2E8F0] hover:border-[#5EEAD4]/50 disabled:opacity-50"
            >
              {microphoneEnabled ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
              {microphoneEnabled ? 'Mute microphone' : 'Unmute microphone'}
            </button>
            {role === 'nurse' && (
              <button
                type="button"
                disabled={
                  pendingControl ||
                  (safetyHold && nurseControlActive)
                }
                onClick={() => void sendNurseControl()}
                className="h-9 rounded-lg border border-[#14B8A6]/40 bg-[#0F292E] px-3 text-xs font-semibold text-[#5EEAD4] disabled:opacity-50"
              >
                {safetyHold && nurseControlActive
                  ? 'Emergency hold active'
                  : nurseControlActive
                  ? 'Return control to AI'
                  : 'Take over AI audio'}
              </button>
            )}
            <button
              type="button"
              onClick={() => void disconnect()}
              className="flex h-9 items-center gap-2 rounded-lg bg-[#3A171B] px-3 text-xs font-semibold text-[#FCA5A5] hover:bg-[#4A1A20]"
            >
              <PhoneOff className="h-4 w-4" />
              Leave room
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={connectionState === 'connecting'}
            onClick={() => void connect()}
            className="flex h-9 items-center gap-2 rounded-lg bg-[#0F766E] px-3 text-xs font-semibold text-white hover:bg-[#0D9488] disabled:opacity-50"
          >
            <Phone className="h-4 w-4" />
            {connectionState === 'connecting'
              ? 'Connecting…'
              : role === 'nurse'
              ? 'Join as nurse'
              : 'Connect caller audio'}
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[#1E293B] pt-3 text-xs">
        <span className={connected ? 'text-[#34D399]' : 'text-[#94A3B8]'}>
          Connection: {connectionState}
        </span>
        <span className={microphoneEnabled ? 'text-[#5EEAD4]' : 'text-[#94A3B8]'}>
          Microphone: {microphoneEnabled ? 'on' : 'muted'}
        </span>
        <span className={agentSpeaking ? 'text-[#5EEAD4]' : 'text-[#94A3B8]'}>
          AI: {safetyHold
            ? 'safety hold'
            : nurseControlActive
            ? 'nurse control'
            : agentSpeaking
            ? 'speaking'
            : 'listening'}
        </span>
        {call.voiceRoomName && (
          <span className="font-mono text-[#64748B]">Call room associated</span>
        )}
      </div>

      {audioPlaybackBlocked && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-950/20 px-3 py-2 text-xs text-amber-200"
        >
          <span>Browser audio playback needs permission.</span>
          <button
            type="button"
            onClick={enableAudioPlayback}
            className="rounded-md border border-amber-400/40 px-3 py-1.5 font-semibold hover:bg-amber-400/10"
          >
            Enable audio
          </button>
        </div>
      )}

      <p className="text-[11px] leading-relaxed text-[#64748B]">
        Use the nurse-specific access code and same call ID in a second browser. A nurse joins muted
        and must take over before speaking. This starts a LiveKit browser voice session; it does not
        connect an inbound phone number or SIP trunk.
      </p>

      {errorMessage && (
        <p role="alert" className="rounded-lg border border-[#7F1D1D] bg-[#2A1215] px-3 py-2 text-xs text-[#FCA5A5]">
          {errorMessage}
        </p>
      )}
      <div ref={audioContainerRef} className="hidden" />
    </section>
  );
};
