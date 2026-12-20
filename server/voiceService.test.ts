import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { TokenVerifier } from 'livekit-server-sdk';
import { CareDeskStore } from './store.ts';
import {
  appendVoiceAssistantTranscript,
  getVoiceCallContext,
  markVoiceGreetingDelivered,
  processVoiceReceptionTurn,
  screenVoiceTurn,
  updateVoiceCallStatus,
} from './voiceService.ts';
import {
  createVoiceParticipantToken,
  isBearerAuthorized,
  isVoiceAccessAuthorized,
  setNurseAudioPublishing,
  VOICE_AGENT_NAME,
  type VoiceRoomPermissionService,
} from './voiceSecurity.ts';
import {
  canReturnVoiceControlToAi,
  mergeVoiceScreenState,
  parseVoiceScreenResult,
} from './voiceSafety.ts';
import {
  ensureVoiceRoom,
  type VoiceAgentDispatchService,
  type VoiceRoomService,
} from './voiceRoom.ts';

async function withTestStore(
  callback: (store: CareDeskStore, callId: string) => Promise<void>
): Promise<void> {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'caredesk-voice-test-'));
  try {
    const isolatedStore = new CareDeskStore(dataDir);
    const state = isolatedStore.getState();
    state.handoffs = [];
    state.analytics.bookingsToday = 0;
    for (const call of state.calls) {
      call.safetyStatus = 'clear';
      call.takenOverByHuman = false;
      call.voiceHumanTakeover = false;
    }
    isolatedStore.commit();
    const callId = isolatedStore.getState().calls[0]?.id;
    assert.ok(callId);
    await callback(isolatedStore, callId);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
}

test('persisted simulated speaking flags are cleared on store load', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'caredesk-voice-status-test-'));
  try {
    const firstStore = new CareDeskStore(dataDir);
    const call = firstStore.getState().calls[0];
    assert.ok(call);
    call.aiSpeaking = true;
    call.agentStateLabel = 'AI Speaking';
    firstStore.commit();

    const reloadedStore = new CareDeskStore(dataDir);
    const reloadedCall = reloadedStore.getState().calls[0];
    assert.equal(reloadedCall?.aiSpeaking, false);
    assert.equal(reloadedCall?.agentStateLabel, 'Listening');
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('voice access authorization requires the exact configured bearer secret', () => {
  const secret = 'voice-access-test-secret-value-with-32-chars';
  assert.equal(isBearerAuthorized(`Bearer ${secret}`, secret), true);
  assert.equal(isBearerAuthorized('Bearer incorrect', secret), false);
  assert.equal(isBearerAuthorized(undefined, secret), false);
  assert.equal(isBearerAuthorized(`Bearer ${secret}`, 'short'), false);

  const callerSecret = 'caller-access-test-secret-value-with-32-chars';
  const nurseSecret = 'nurse-access-test-secret-value-with-32-chars';
  assert.equal(isVoiceAccessAuthorized('caller', `Bearer ${callerSecret}`, callerSecret, nurseSecret), true);
  assert.equal(isVoiceAccessAuthorized('nurse', `Bearer ${callerSecret}`, callerSecret, nurseSecret), false);
  assert.equal(isVoiceAccessAuthorized('nurse', `Bearer ${nurseSecret}`, callerSecret, nurseSecret), true);
  assert.equal(isVoiceAccessAuthorized('caller', `Bearer ${nurseSecret}`, callerSecret, nurseSecret), false);
  assert.equal(isVoiceAccessAuthorized('nurse', `Bearer ${callerSecret}`, callerSecret, callerSecret), false);
});

test('stale LiveKit rooms are replaced and active agent dispatches are reused', async () => {
  const events: string[] = [];
  const rooms = new Set<string>();
  const dispatches = new Map<
    string,
    Awaited<ReturnType<VoiceAgentDispatchService['listDispatch']>>
  >();
  const roomService: VoiceRoomService = {
    async createRoom(options) {
      events.push('create-room');
      rooms.add(options.name);
      return {};
    },
    async listRooms(names) {
      return [...rooms]
        .filter((name) => !names || names.includes(name))
        .map((name) => ({ name }));
    },
    async listParticipants() {
      return [];
    },
  };
  let dispatchCount = 0;
  const dispatchService: VoiceAgentDispatchService = {
    async listDispatch(roomName) {
      return dispatches.get(roomName) ?? [];
    },
    async createDispatch(roomName, agentName) {
      events.push('dispatch-agent');
      dispatchCount += 1;
      dispatches.set(roomName, [
        { agentName, state: { jobs: [{ state: { endedAt: 0n } }] } },
      ]);
      return {};
    },
    async deleteDispatch() {},
  };
  const existingRoomName = 'caredesk-expired-room';
  const callId = 'call-stale-room-test';
  const recoveredRoom = await ensureVoiceRoom({
    callId,
    existingRoomName,
    roomService,
    dispatchService,
    async persistRoomName(roomName) {
      events.push('persist-room');
      assert.equal(rooms.has(roomName), true);
    },
  });

  assert.notEqual(recoveredRoom, existingRoomName);
  assert.equal(rooms.has(recoveredRoom), true);
  assert.deepEqual(events, ['create-room', 'persist-room', 'dispatch-agent']);

  const reusedRoom = await ensureVoiceRoom({
    callId,
    existingRoomName: recoveredRoom,
    roomService,
    dispatchService,
    async persistRoomName() {
      assert.fail('an existing room must not be persisted again');
    },
  });
  assert.equal(reusedRoom, recoveredRoom);
  assert.equal(dispatchCount, 1);
});

test('trackless stale agent participants are redispatched', async () => {
  let dispatchCount = 0;
  const roomName = 'caredesk-trackless-agent-room';
  const roomService: VoiceRoomService = {
    async createRoom() {
      assert.fail('an existing room must not be recreated');
    },
    async listRooms() {
      return [{ name: roomName }];
    },
    async listParticipants() {
      return [{ kind: 4, tracks: [] }];
    },
  };
  const dispatchService: VoiceAgentDispatchService = {
    async listDispatch() {
      return [
        {
          agentName: VOICE_AGENT_NAME,
          state: { jobs: [{ state: { endedAt: 1n } }] },
        },
      ];
    },
    async createDispatch() {
      dispatchCount += 1;
    },
    async deleteDispatch() {},
  };

  const result = await ensureVoiceRoom({
    callId: 'call-trackless-agent-test',
    existingRoomName: roomName,
    roomService,
    dispatchService,
    async persistRoomName() {
      assert.fail('an existing room name must not be persisted again');
    },
  });

  assert.equal(result, roomName);
  assert.equal(dispatchCount, 1);
});

test('ended agent sessions retire stale dispatches before redispatch', async () => {
  const roomName = 'caredesk-ended-agent-session-room';
  const previousDispatch = {
    id: 'dispatch-ended',
    agentName: VOICE_AGENT_NAME,
    state: {
      createdAt: BigInt(Date.now() - 120_000) * 1_000_000n,
      deletedAt: 0n,
      jobs: [
        {
          createdAt: BigInt(Date.now() - 120_000) * 1_000_000n,
          state: {
            status: 1,
            startedAt: BigInt(Date.now() - 120_000) * 1_000_000n,
            updatedAt: BigInt(Date.now() - 120_000) * 1_000_000n,
            endedAt: 0n,
            participantIdentity: 'stale-agent',
          },
        },
      ],
    },
  };
  let dispatchCount = 0;
  const roomService: VoiceRoomService = {
    async createRoom() {
      assert.fail('an existing room must not be recreated');
    },
    async listRooms() {
      return [{ name: roomName }];
    },
    async listParticipants() {
      return [{ identity: 'stale-agent', kind: 4, tracks: [] }];
    },
  };
  const dispatchService: VoiceAgentDispatchService = {
    async listDispatch() {
      return [previousDispatch];
    },
    async deleteDispatch(dispatchId, actualRoomName) {
      assert.equal(dispatchId, 'dispatch-ended');
      assert.equal(actualRoomName, roomName);
      previousDispatch.state.deletedAt = BigInt(Date.now()) * 1_000_000n;
    },
    async createDispatch() {
      dispatchCount += 1;
    },
  };

  await ensureVoiceRoom({
    callId: 'call-ended-agent-session-test',
    existingRoomName: roomName,
    roomService,
    dispatchService,
    async persistRoomName() {
      assert.fail('an existing room name must not be persisted again');
    },
  });

  assert.equal(dispatchCount, 1);
  assert.ok(previousDispatch.state.deletedAt > 0n);
});

test('concurrent room requests create one room and one agent dispatch', async () => {
  let createRoomCount = 0;
  let createDispatchCount = 0;
  const rooms = new Set<string>();
  const roomService: VoiceRoomService = {
    async createRoom(options) {
      createRoomCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      rooms.add(options.name);
      return {};
    },
    async listRooms(names) {
      return [...rooms]
        .filter((name) => !names || names.includes(name))
        .map((name) => ({ name }));
    },
    async listParticipants() {
      return [];
    },
  };
  const dispatchService: VoiceAgentDispatchService = {
    async listDispatch() {
      return [];
    },
    async createDispatch() {
      createDispatchCount += 1;
      return {};
    },
    async deleteDispatch() {},
  };
  const input = {
    callId: 'call-concurrent-room-test',
    roomService,
    dispatchService,
    async persistRoomName() {},
  };
  const [firstRoom, secondRoom] = await Promise.all([
    ensureVoiceRoom(input),
    ensureVoiceRoom(input),
  ]);

  assert.equal(firstRoom, secondRoom);
  assert.equal(createRoomCount, 1);
  assert.equal(createDispatchCount, 1);
});

test('caller and nurse tokens are room-scoped with separate publishing permissions', async () => {
  const apiKey = 'test-livekit-key';
  const apiSecret = 'test-livekit-secret-value-for-token-signing';
  const token = await createVoiceParticipantToken({
    apiKey,
    apiSecret,
    roomName: 'caredesk-test-room',
    identity: 'nurse-test',
    name: 'CareDesk Nurse',
    callId: 'call-test',
    role: 'nurse',
  });

  const claims = await new TokenVerifier(apiKey, apiSecret).verify(token);
  const nowSeconds = Math.floor(Date.now() / 1000);
  assert.ok(typeof claims.exp === 'number');
  assert.ok(claims.exp - nowSeconds <= 300);
  assert.deepEqual(JSON.parse(claims.metadata ?? '{}'), {
    callId: 'call-test',
    role: 'nurse',
  });
  assert.equal(claims.sub, 'nurse-test');
  assert.equal(claims.video?.room, 'caredesk-test-room');
  assert.equal(claims.video?.roomJoin, true);
  assert.equal(claims.video?.canPublish, false);
  assert.equal(claims.video?.canSubscribe, true);
  assert.equal(claims.video?.canPublishData, true);
  assert.equal(claims.video?.agent, undefined);

  const callerToken = await createVoiceParticipantToken({
    apiKey,
    apiSecret,
    roomName: 'caredesk-test-room',
    identity: 'caller-test',
    name: 'Caller',
    callId: 'call-test',
    role: 'caller',
  });
  const callerClaims = await new TokenVerifier(apiKey, apiSecret).verify(callerToken);
  assert.equal(callerClaims.sub, 'caller-test');
  assert.equal(callerClaims.video?.room, 'caredesk-test-room');
  assert.equal(callerClaims.video?.canPublish, true);
  assert.equal(callerClaims.video?.agent, undefined);
});

test('nurse audio publishing is server-controlled and tracks are muted before AI resumes', async () => {
  const events: string[] = [];
  const roomService: VoiceRoomPermissionService = {
    async updateParticipant(_room, _identity, options) {
      events.push(`permission:${options.permission.canPublish}`);
      return {};
    },
    async getParticipant() {
      events.push('get-participant');
      return { tracks: [{ sid: 'mic-1' }, { sid: 'mic-2' }] };
    },
    async mutePublishedTrack(_room, _identity, trackSid, muted) {
      events.push(`mute:${trackSid}:${muted}`);
      return {};
    },
  };

  await setNurseAudioPublishing(roomService, 'room-1', 'nurse-1', false);
  assert.deepEqual(events, [
    'permission:false',
    'get-participant',
    'mute:mic-1:true',
    'mute:mic-2:true',
  ]);

  events.length = 0;
  await setNurseAudioPublishing(roomService, 'room-1', 'nurse-1', true);
  assert.deepEqual(events, ['permission:true']);
});

test('malformed safety-screen responses fail closed instead of authorizing a normal turn', () => {
  assert.deepEqual(parseVoiceScreenResult({ emergency: false, humanTakeover: false }), {
    emergency: false,
    humanTakeover: false,
  });
  assert.deepEqual(
    parseVoiceScreenResult({
      emergency: true,
      humanTakeover: false,
      response: 'Please stay on the line.',
    }),
    {
      emergency: true,
      humanTakeover: false,
      response: 'Please stay on the line.',
    }
  );
  assert.throws(() => parseVoiceScreenResult({ emergency: false }), /invalid result/i);
  assert.throws(
    () => parseVoiceScreenResult({ emergency: 'false', humanTakeover: false }),
    /invalid result/i
  );
  assert.throws(() => parseVoiceScreenResult(null), /invalid result/i);
});

test('emergency state survives a concurrent nurse-takeover result', () => {
  assert.deepEqual(
    mergeVoiceScreenState(
      { emergencyHold: false, humanTakeover: true },
      { emergency: true, humanTakeover: false }
    ),
    { emergencyHold: true, humanTakeover: true }
  );
});

test('emergency safety hold or a different nurse blocks return-to-AI', () => {
  assert.equal(canReturnVoiceControlToAi(true, 'nurse-1', 'nurse-1'), false);
  assert.equal(canReturnVoiceControlToAi(false, 'nurse-1', 'nurse-2'), false);
  assert.equal(canReturnVoiceControlToAi(false, 'nurse-1', 'nurse-1'), true);
});

test('voice red flag creates a persisted handoff without invoking normal AI processing', async () => {
  await withTestStore(async (isolatedStore, callId) => {
    const broadcastEvents: string[] = [];
    const broadcast = isolatedStore.broadcast.bind(isolatedStore);
    isolatedStore.broadcast = (event, data) => {
      broadcastEvents.push(event);
      broadcast(event, data);
    };
    const result = await screenVoiceTurn(callId, 'I have severe chest pain.', isolatedStore);

    assert.equal(result.emergency, true);
    assert.match(result.response ?? '', /triage nurse/i);
    assert.equal(
      isolatedStore.getState().handoffs.some(
        (handoff) => handoff.callId === callId && handoff.status === 'pending'
      ),
      true
    );
    assert.equal(broadcastEvents.includes('handoff_created'), true);
    assert.equal(isolatedStore.getState().analytics.bookingsToday, 0);

    const emergencyReply = isolatedStore
      .getState()
      .calls.find((candidate) => candidate.id === callId)
      ?.transcript.at(-1)?.textOriginal;
    assert.ok(emergencyReply);
    appendVoiceAssistantTranscript(callId, 'emergency-reply', emergencyReply, isolatedStore);
    assert.equal(
      isolatedStore
        .getState()
        .calls.find((candidate) => candidate.id === callId)
        ?.transcript.filter(
          (message) => message.speaker === 'ai' && message.textOriginal === emergencyReply
        ).length,
      1
    );
  });
});

test('safe voice turns are persisted, retain context, and do not execute hospital tools', async () => {
  await withTestStore(async (isolatedStore, callId) => {
    const initialCall = isolatedStore.getState().calls.find((candidate) => candidate.id === callId);
    assert.ok(initialCall);
    const initialToolCalls = structuredClone(initialCall.toolCalls);

    const result = await screenVoiceTurn(
      callId,
      'Can you tell me the hospital opening hours?',
      isolatedStore
    );

    assert.deepEqual(result, { emergency: false, humanTakeover: false });
    const call = isolatedStore.getState().calls.find((candidate) => candidate.id === callId);
    assert.equal(call?.transcript.at(-1)?.speaker, 'patient');
    assert.equal(call?.transcript.at(-1)?.textOriginal, 'Can you tell me the hospital opening hours?');
    assert.deepEqual(call?.toolCalls, initialToolCalls);
    assert.equal(isolatedStore.getState().analytics.bookingsToday, 0);

    assert.equal(getVoiceCallContext(callId, isolatedStore).voiceGreetingDelivered, false);
    appendVoiceAssistantTranscript(callId, 'model-item-1', 'A receptionist can help with that.', isolatedStore);
    appendVoiceAssistantTranscript(callId, 'model-item-1', 'A receptionist can help with that.', isolatedStore);
    const context = getVoiceCallContext(callId, isolatedStore);
    assert.equal(context.patientName, initialCall.patientName);
    assert.equal(context.voiceGreetingDelivered, false);
    assert.equal(context.transcript.at(-1)?.text, 'A receptionist can help with that.');
    markVoiceGreetingDelivered(callId, isolatedStore);
    assert.equal(getVoiceCallContext(callId, isolatedStore).voiceGreetingDelivered, true);
  });
});

test('voice receptionist offers a verified slot and books only after a clear confirmation', async () => {
  await withTestStore(async (isolatedStore, callId) => {
    const call = isolatedStore.getState().calls.find((candidate) => candidate.id === callId);
    assert.ok(call);
    call.language = 'English';
    isolatedStore.commit();
    const before = isolatedStore.getSlots().filter((slot) => slot.available).length;
    const offer = await processVoiceReceptionTurn(
      callId,
      'Please book a cardiology appointment.',
      isolatedStore
    );

    assert.equal(offer.bookingFlowActive, true);
    assert.equal(offer.bookingCompleted, false);
    assert.match(offer.response, /Would you like me to reserve this slot\?/i);

    const booked = await processVoiceReceptionTurn(callId, 'Yes, please.', isolatedStore);
    assert.equal(booked.bookingFlowActive, false);
    assert.equal(booked.bookingCompleted, true);
    assert.match(booked.response, /appointment .* is booked/i);
    assert.equal(isolatedStore.getSlots().filter((slot) => slot.available).length, before - 1);
    assert.equal(isolatedStore.getState().analytics.bookingsToday, 1);
  });
});

test('voice receptionist does not hand off or claim a booking when no department slot is available', async () => {
  await withTestStore(async (isolatedStore, callId) => {
    const call = isolatedStore.getState().calls.find((candidate) => candidate.id === callId);
    assert.ok(call);
    call.language = 'English';
    isolatedStore.commit();
    const result = await processVoiceReceptionTurn(
      callId,
      'Please book an orthopedics appointment.',
      isolatedStore
    );

    assert.match(result.response, /do not have an available/i);
    assert.doesNotMatch(result.response, /transfer|staff|booked/i);
    assert.equal(result.bookingCompleted, false);

    const followUp = await processVoiceReceptionTurn(callId, 'Yes', isolatedStore);
    assert.match(followUp.response, /Which other department or doctor/i);
    assert.doesNotMatch(followUp.response, /do not have an available/i);
    assert.equal(followUp.bookingFlowActive, true);
    assert.equal(isolatedStore.getState().analytics.bookingsToday, 0);
  });
});

test('voice appointment confirmation is isolated to its call', async () => {
  await withTestStore(async (isolatedStore, firstCallId) => {
    const secondCall = isolatedStore
      .getState()
      .calls.find((candidate) => candidate.id !== firstCallId);
    assert.ok(secondCall);

    await processVoiceReceptionTurn(
      firstCallId,
      'Please book a cardiology appointment.',
      isolatedStore
    );
    const otherCallReply = await processVoiceReceptionTurn(
      secondCall.id,
      'Yes',
      isolatedStore
    );

    assert.equal(otherCallReply.bookingCompleted, false);
    assert.equal(isolatedStore.getState().analytics.bookingsToday, 0);
  });
});

test('voice call contexts never include another call transcript', async () => {
  await withTestStore(async (isolatedStore, firstCallId) => {
    const secondCall = isolatedStore.getState().calls.find((call) => call.id !== firstCallId);
    assert.ok(secondCall);
    const isolatedUtterance = 'CARE_DESK_CALL_ISOLATION_TEST_SENTINEL';

    await screenVoiceTurn(firstCallId, isolatedUtterance, isolatedStore);

    const secondContext = getVoiceCallContext(secondCall.id, isolatedStore);
    assert.equal(secondContext.patientName, secondCall.patientName);
    assert.equal(secondContext.transcript.some((message) => message.text === isolatedUtterance), false);
  });
});

test('voice transcripts identify English, Hindi, Hinglish, and Kannada', async () => {
  const scenarios = [
    { utterance: 'Please tell me the clinic opening hours.', language: 'English' },
    { utterance: 'कृपया मुझे क्लिनिक का समय बताइए।', language: 'Hindi' },
    { utterance: 'Haan ji, doctor ka slot confirm kar dijiye.', language: 'Hinglish' },
    { utterance: 'ನಾಳೆ ಬೆಳಿಗ್ಗೆ ಕ್ಲಿನಿಕ್ ತೆರೆದಿದೆಯೇ?', language: 'Kannada' },
  ] as const;

  for (const { utterance, language } of scenarios) {
    await withTestStore(async (isolatedStore, callId) => {
      const call = isolatedStore.getState().calls.find((candidate) => candidate.id === callId);
      assert.ok(call);
      call.language = language;
      isolatedStore.commit();
      await screenVoiceTurn(callId, utterance, isolatedStore);
      assert.equal(
        isolatedStore.getState().calls.find((candidate) => candidate.id === callId)?.language,
        language
      );
    });
  }
});

test('voice screening stops when nurse control is active', async () => {
  await withTestStore(async (isolatedStore, callId) => {
    updateVoiceCallStatus(callId, 'listening', true, isolatedStore);
    const result = await screenVoiceTurn(callId, 'Please book an appointment.', isolatedStore);

    assert.deepEqual(result, { emergency: false, humanTakeover: true });
    const call = isolatedStore.getState().calls.find((candidate) => candidate.id === callId);
    assert.equal(call?.takenOverByHuman, true);
    assert.equal(call?.voiceHumanTakeover, true);
    assert.equal(call?.transcript.some((message) => message.textOriginal === 'Please book an appointment.'), false);
  });
});

test('AI speaking state follows agent events and is suppressed during nurse takeover', async () => {
  await withTestStore(async (isolatedStore, callId) => {
    updateVoiceCallStatus(callId, 'listening', undefined, isolatedStore);
    assert.equal(
      isolatedStore.getState().calls.find((candidate) => candidate.id === callId)?.aiSpeaking,
      false
    );

    updateVoiceCallStatus(callId, 'speaking', undefined, isolatedStore);
    assert.equal(
      isolatedStore.getState().calls.find((candidate) => candidate.id === callId)?.aiSpeaking,
      true
    );

    updateVoiceCallStatus(callId, 'speaking', true, isolatedStore);
    assert.equal(
      isolatedStore.getState().calls.find((candidate) => candidate.id === callId)?.aiSpeaking,
      false
    );
  });
});

test('legacy demo takeover status does not impersonate a LiveKit nurse', async () => {
  await withTestStore(async (isolatedStore, callId) => {
    const call = isolatedStore.getState().calls.find((candidate) => candidate.id === callId);
    assert.ok(call);
    call.takenOverByHuman = true;
    call.voiceHumanTakeover = false;
    isolatedStore.commit();

    const result = await screenVoiceTurn(callId, 'What time does the clinic open?', isolatedStore);

    assert.equal(result.emergency, false);
    assert.equal(result.humanTakeover, false);
    assert.equal(
      isolatedStore.getState().calls.find((candidate) => candidate.id === callId)?.transcript.at(-1)?.speaker,
      'patient'
    );
  });
});
