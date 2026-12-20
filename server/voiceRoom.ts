import { randomUUID } from 'node:crypto';
import { VOICE_AGENT_NAME } from './voiceSecurity.ts';

interface VoiceRoomCreateOptions {
  name: string;
  emptyTimeout?: number;
  departureTimeout?: number;
  maxParticipants?: number;
  metadata?: string;
}

export interface VoiceRoomService {
  createRoom(options: VoiceRoomCreateOptions): Promise<unknown>;
  listRooms(names?: string[]): Promise<Array<{ name: string }>>;
  listParticipants(
    roomName: string
  ): Promise<Array<{ identity?: string; kind: number; tracks?: Array<{ type: number }> }>>;
}

interface AgentDispatchJob {
  createdAt?: bigint;
  state?: {
    status?: number;
    endedAt?: bigint;
    startedAt?: bigint;
    updatedAt?: bigint;
    participantIdentity?: string;
  };
}

interface AgentDispatch {
  id?: string;
  agentName: string;
  state?: {
    jobs?: AgentDispatchJob[];
    createdAt?: bigint;
    deletedAt?: bigint;
  };
}

export interface VoiceAgentDispatchService {
  createDispatch(
    roomName: string,
    agentName: string,
    options?: { metadata?: string }
  ): Promise<unknown>;
  listDispatch(roomName: string): Promise<AgentDispatch[]>;
  deleteDispatch(dispatchId: string, roomName: string): Promise<void>;
}

interface EnsureVoiceRoomInput {
  callId: string;
  existingRoomName?: string;
  recheckAfterPending?: boolean;
  roomService: VoiceRoomService;
  dispatchService: VoiceAgentDispatchService;
  persistRoomName: (roomName: string) => Promise<void>;
}

const pendingRoomEnsures = new Map<string, Promise<string>>();
const LIVEKIT_AGENT_PARTICIPANT_KIND = 4;
const LIVEKIT_AUDIO_TRACK_TYPE = 0;
const LIVEKIT_JOB_STATUS_SUCCESS = 2;
const LIVEKIT_JOB_STATUS_FAILED = 3;
const LIVEKIT_JOB_STATUS_CANCELLED = 4;
const STALE_AGENT_DISPATCH_GRACE_NS = 60n * 1_000_000_000n;

function getDispatchAgeNs(
  dispatch: AgentDispatch,
  job: AgentDispatchJob | undefined,
  nowNs: bigint
): bigint | undefined {
  const timestamp =
    job?.state?.updatedAt ||
    job?.state?.startedAt ||
    job?.createdAt ||
    dispatch.state?.createdAt;
  if (timestamp === undefined || timestamp <= 0n) return undefined;
  return nowNs > timestamp ? nowNs - timestamp : 0n;
}

function isTerminalAgentDispatch(
  dispatch: AgentDispatch,
  nowNs: bigint
): boolean {
  if (dispatch.state?.deletedAt !== undefined && dispatch.state.deletedAt > 0n) {
    return true;
  }

  const jobs = dispatch.state?.jobs;
  if (!jobs || jobs.length === 0) {
    const ageNs = getDispatchAgeNs(dispatch, undefined, nowNs);
    return ageNs !== undefined && ageNs > STALE_AGENT_DISPATCH_GRACE_NS;
  }

  return jobs.every((job) => {
    const state = job.state;
    if (!state) {
      const ageNs = getDispatchAgeNs(dispatch, job, nowNs);
      return ageNs !== undefined && ageNs > STALE_AGENT_DISPATCH_GRACE_NS;
    }
    if (state.endedAt !== undefined && state.endedAt > 0n) return true;
    if (
      state.status === LIVEKIT_JOB_STATUS_SUCCESS ||
      state.status === LIVEKIT_JOB_STATUS_FAILED ||
      state.status === LIVEKIT_JOB_STATUS_CANCELLED
    ) {
      return true;
    }

    const ageNs = getDispatchAgeNs(dispatch, job, nowNs);
    if (ageNs !== undefined && ageNs > STALE_AGENT_DISPATCH_GRACE_NS) {
      return true;
    }
    return false;
  });
}

function isStaleUnendedAgentDispatch(
  dispatch: AgentDispatch,
  nowNs: bigint
): boolean {
  if (dispatch.state?.deletedAt !== undefined && dispatch.state.deletedAt > 0n) {
    return false;
  }
  const jobs = dispatch.state?.jobs;
  if (!jobs || jobs.length === 0) {
    const ageNs = getDispatchAgeNs(dispatch, undefined, nowNs);
    return ageNs !== undefined && ageNs > STALE_AGENT_DISPATCH_GRACE_NS;
  }
  return jobs.some((job) => {
    const state = job.state;
    if (
      state?.endedAt !== undefined && state.endedAt > 0n ||
      state?.status === LIVEKIT_JOB_STATUS_SUCCESS ||
      state?.status === LIVEKIT_JOB_STATUS_FAILED ||
      state?.status === LIVEKIT_JOB_STATUS_CANCELLED
    ) {
      return false;
    }
    const ageNs = getDispatchAgeNs(dispatch, job, nowNs);
    return ageNs !== undefined && ageNs > STALE_AGENT_DISPATCH_GRACE_NS;
  });
}

function hasPendingOrRunningAgentDispatch(
  dispatches: AgentDispatch[],
  nowNs = BigInt(Date.now()) * 1_000_000n
): boolean {
  return dispatches.some((dispatch) => {
    if (dispatch.agentName !== VOICE_AGENT_NAME) return false;
    if (isTerminalAgentDispatch(dispatch, nowNs)) return false;

    const jobs = dispatch.state?.jobs;
    if (!jobs || jobs.length === 0) return true;
    return jobs.some((job) => {
      const state = job.state;
      if (!state) return true;
      if (state.endedAt !== undefined && state.endedAt > 0n) return false;
      return (
        state.status !== LIVEKIT_JOB_STATUS_SUCCESS &&
        state.status !== LIVEKIT_JOB_STATUS_FAILED &&
        state.status !== LIVEKIT_JOB_STATUS_CANCELLED
      );
    });
  });
}

async function ensureRoomAndAgent(input: EnsureVoiceRoomInput): Promise<string> {
  let roomName = input.existingRoomName;
  if (roomName) {
    const rooms = await input.roomService.listRooms([roomName]);
    if (!rooms.some((room) => room.name === roomName)) {
      roomName = undefined;
    }
  }

  if (!roomName) {
    roomName = `caredesk-${randomUUID()}`;
    await input.roomService.createRoom({
      name: roomName,
      emptyTimeout: 300,
      departureTimeout: 60,
      maxParticipants: 4,
      metadata: JSON.stringify({ callId: input.callId }),
    });
    await input.persistRoomName(roomName);
  }

  const [participants, dispatches] = await Promise.all([
    input.roomService.listParticipants(roomName),
    input.dispatchService.listDispatch(roomName),
  ]);
  const agentHasAudioTrack = participants.some(
    (participant) =>
      participant.kind === LIVEKIT_AGENT_PARTICIPANT_KIND &&
      participant.tracks?.some((track) => track.type === LIVEKIT_AUDIO_TRACK_TYPE)
  );
  const agentDispatches = dispatches.filter(
    (dispatch) => dispatch.agentName === VOICE_AGENT_NAME
  );
  const nowNs = BigInt(Date.now()) * 1_000_000n;
  const activeDispatch = hasPendingOrRunningAgentDispatch(agentDispatches, nowNs);
  const dispatchesAreTerminal =
    agentDispatches.length > 0 &&
    agentDispatches.every((dispatch) => isTerminalAgentDispatch(dispatch, nowNs));
  const untrackedAudioAgent = agentHasAudioTrack && agentDispatches.length === 0;

  if (!activeDispatch && !untrackedAudioAgent) {
    const staleDispatches = agentDispatches.filter(
      (dispatch) =>
        dispatch.id &&
        (dispatch.state?.deletedAt === undefined || dispatch.state.deletedAt === 0n) &&
        isStaleUnendedAgentDispatch(dispatch, nowNs)
    );
    await Promise.all(
      staleDispatches.map((dispatch) =>
        input.dispatchService.deleteDispatch(dispatch.id!, roomName)
      )
    );

    if (agentHasAudioTrack && !dispatchesAreTerminal) return roomName;
    await input.dispatchService.createDispatch(roomName, VOICE_AGENT_NAME, {
      metadata: JSON.stringify({ callId: input.callId }),
    });
  }

  return roomName;
}

export async function ensureVoiceRoom(input: EnsureVoiceRoomInput): Promise<string> {
  const pending = pendingRoomEnsures.get(input.callId);
  if (pending) {
    if (!input.recheckAfterPending) return pending;
    await pending;
    return ensureVoiceRoom({ ...input, recheckAfterPending: false });
  }

  const creation = ensureRoomAndAgent(input);
  pendingRoomEnsures.set(input.callId, creation);
  try {
    return await creation;
  } finally {
    if (pendingRoomEnsures.get(input.callId) === creation) {
      pendingRoomEnsures.delete(input.callId);
    }
  }
}
