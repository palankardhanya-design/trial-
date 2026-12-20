import 'dotenv/config';
import { TransformStream } from 'node:stream/web';
import { fileURLToPath } from 'node:url';
import type { ReadableStream } from 'node:stream/web';
import {
  AgentSessionEventTypes,
  cli,
  defineAgent,
  inference,
  ServerOptions,
  voice,
  type AgentSession,
  type ChatContext,
  type JobContext,
  type ModelSettings,
} from '@livekit/agents';
import { beta } from '@livekit/agents-plugin-google';
import { Modality } from '@google/genai';
import {
  RoomEvent,
  TrackKind,
  type AudioFrame,
  type LocalTrackPublication,
  type RemoteParticipant,
  type Room,
} from '@livekit/rtc-node';
import { RoomServiceClient } from 'livekit-server-sdk';
import type { ChatMessage } from '@livekit/agents';
import {
  setNurseAudioPublishing,
  VOICE_AGENT_NAME,
  isConfiguredSharedSecret,
} from './server/voiceSecurity.ts';
import {
  canReturnVoiceControlToAi,
  mergeVoiceScreenState,
  parseVoiceScreenResult,
  type VoiceScreenResult,
} from './server/voiceSafety.ts';

interface CallContext {
  callId: string;
  patientName: string;
  language: string;
  department: string;
  approvedSop: string;
  humanTakeover: boolean;
  emergencyHold: boolean;
  voiceGreetingDelivered: boolean;
  transcript: Array<{ speaker: string; text: string }>;
}

const API_URL = process.env.CAREDESK_API_URL || 'http://localhost:3000';
const AGENT_TOKEN = process.env.CAREDESK_AGENT_TOKEN;

function getLiveKitApiUrl(): string {
  const configuredUrl = process.env.LIVEKIT_URL;
  if (!configuredUrl) {
    throw new Error('LIVEKIT_URL must be configured.');
  }
  const parsedUrl = new URL(configuredUrl);
  if (!['https:', 'wss:', 'http:', 'ws:'].includes(parsedUrl.protocol)) {
    throw new Error('Unsupported LiveKit URL protocol.');
  }
  const protocol = parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'wss:' ? 'https:' : 'http:';
  const isLocalHost = ['localhost', '127.0.0.1', '[::1]'].includes(parsedUrl.hostname);
  if (protocol === 'http:' && !isLocalHost) {
    throw new Error('LiveKit URLs must use TLS except for local development.');
  }
  return `${protocol}//${parsedUrl.host}`;
}

function validateCareDeskApiUrl(): void {
  const parsedUrl = new URL(API_URL);
  const isLocalHost = ['localhost', '127.0.0.1', '[::1]'].includes(parsedUrl.hostname);
  if (parsedUrl.protocol !== 'https:' && !(parsedUrl.protocol === 'http:' && isLocalHost)) {
    throw new Error('CAREDESK_API_URL must use HTTPS except for local development.');
  }
}

async function postToCareDesk<T>(path: string, body: Record<string, unknown>): Promise<T> {
  if (!isConfiguredSharedSecret(AGENT_TOKEN)) {
    throw new Error('CAREDESK_AGENT_TOKEN must be configured with at least 32 characters.');
  }
  validateCareDeskApiUrl();

  const response = await fetch(new URL(path, API_URL), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${AGENT_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    throw new Error(`CareDesk API returned HTTP ${response.status}.`);
  }
  return (await response.json()) as T;
}

function getCallId(ctx: JobContext): string {
  const jobMetadata = ctx.job.metadata;
  if (typeof jobMetadata !== 'string' || !jobMetadata) {
    throw new Error('Agent dispatch is missing call metadata.');
  }

  const metadata = JSON.parse(jobMetadata) as { callId?: unknown };
  if (typeof metadata.callId !== 'string' || !metadata.callId) {
    throw new Error('Agent dispatch metadata has no valid callId.');
  }
  return metadata.callId;
}

function buildInstructions(context: CallContext): string {
  const recentTurns = context.transcript
    .map((message) => `${message.speaker}: ${message.text}`)
    .join('\n');

  return [
    'You are CareDesk Live, a warm and capable hospital receptionist and patient-support conversationalist, not a medical professional.',
    `Use ${context.language} as the required language for every reply. Never switch languages or code-switch based on caller speech.`,
    `The patient name already entered for this call is ${context.patientName}. Use this call's name only and do not ask for the full name again unless the caller corrects it. Never carry names or details across calls.`,
    'Act as a hospital receptionist. After greeting, understand the reason for the visit, ask about brief symptoms without diagnosing, clarify the department, ask whether the caller is a new or returning patient, and collect missing age and registration details one question at a time. Confirm the name only if it is not already known or the caller corrects it.',
    'For appointments, check real doctor availability, offer only available choices, and book only after the caller confirms the exact doctor and time. Never claim a booking or message was sent unless the scheduling workflow confirms it.',
    'Answer other hospital process questions directly when approved information is available. Ask one focused follow-up question when useful.',
    'You may discuss general hospital processes, visit preparation, and the caller’s concerns using the call context and approved SOP below. Do not invent hospital details; if verified information is unavailable, say so plainly and offer to connect the caller with staff.',
    'For health concerns, be empathetic, gather only brief relevant details for a nurse, and offer clinical staff support. Never diagnose, recommend treatment or medication, or present yourself as a clinician.',
    'Do not diagnose, recommend treatment or medication, or present yourself as a clinician. For urgent red-flag symptoms, stop booking and follow the human escalation flow.',
    'If the caller describes an emergency, stop normal receptionist conversation and keep the response limited to safe human escalation.',
    'Do not ask for full payment card details, passwords, API keys, or other credentials.',
    `Current call language: ${context.language}. Department: ${context.department}.`,
    `Approved hospital information for this call:\n${context.approvedSop || 'No approved SOP is available for this call.'}`,
    `Recent persisted conversation:\n${recentTurns || 'No earlier transcript.'}`,
  ].join('\n\n');
}

function buildInitialGreeting(context: CallContext): string {
  const firstName = context.patientName.trim().split(/\s+/)[0] || 'there';
  const greetings: Record<string, (name: string) => string> = {
    Hinglish: (name) =>
      `Namaste ${name} ji! Welcome to Apollo CareDesk. Batayein main aapki kya madad kar sakti hoon?`,
    Hindi: (name) =>
      `Namaste ${name} ji! Apollo CareDesk mein aapka swagat hai. Batayein kya sahayata karoon?`,
    Kannada: (name) =>
      `Namaskara ${name} avare! Apollo CareDesk ge swagata. Nimge hege sahaya madabeku?`,
    English: (name) =>
      `Hello ${name}! Welcome to Apollo CareDesk. How can I assist you today?`,
  };
  return greetings[context.language]?.(firstName) ??
    `Hello ${firstName}! Welcome to Apollo CareDesk. How can I help you today?`;
}

function getCallerTranscriptionLanguage(language: string): {
  language: string | null;
  languageCodes?: string[];
} {
  if (language === 'English') return { language: 'en-US' };
  if (language === 'Hindi') return { language: 'hi-IN' };
  if (language === 'Kannada') return { language: 'kn-IN' };
  return { language: null, languageCodes: ['en-US', 'hi-IN'] };
}

function needsReceptionScheduling(utterance: string): boolean {
  return /\b(?:appointment|book(?:ing)?|schedule|availability|available slots?|doctor.{0,20}\b(?:free|available)|(?:free|available).{0,20}\bdoctor|reserve|confirm.{0,20}\b(?:slot|appointment))\b/i.test(
    utterance
  );
}

function isCallerParticipant(participant: RemoteParticipant, callId: string): boolean {
  try {
    const metadata = JSON.parse(participant.metadata || '{}') as {
      callId?: unknown;
      role?: unknown;
    };
    return metadata.callId === callId && metadata.role === 'caller';
  } catch {
    return false;
  }
}

async function waitForCaller(ctx: JobContext, callId: string): Promise<RemoteParticipant> {
  const caller = () =>
    [...ctx.room.remoteParticipants.values()].find((participant) =>
      isCallerParticipant(participant, callId)
    );
  const connectedCaller = caller();
  if (connectedCaller) return connectedCaller;

  return await new Promise<RemoteParticipant>((resolve, reject) => {
    let timeout: ReturnType<typeof setTimeout>;
    const cleanup = () => {
      clearTimeout(timeout);
      ctx.room.off(RoomEvent.ParticipantConnected, onParticipantConnected);
      ctx.room.off(RoomEvent.Disconnected, onRoomDisconnected);
    };
    const onParticipantConnected = (participant: RemoteParticipant) => {
      if (!isCallerParticipant(participant, callId)) return;
      cleanup();
      resolve(participant);
    };
    const onRoomDisconnected = () => {
      cleanup();
      reject(new Error('LiveKit room disconnected before the caller joined.'));
    };

    timeout = setTimeout(() => {
      cleanup();
      reject(new Error('Timed out waiting for the caller to join the LiveKit room.'));
    }, 60_000);
    ctx.room.on(RoomEvent.ParticipantConnected, onParticipantConnected);
    ctx.room.on(RoomEvent.Disconnected, onRoomDisconnected);
    const callerAfterSubscribe = caller();
    if (callerAfterSubscribe) {
      cleanup();
      resolve(callerAfterSubscribe);
    }
  });
}

function waitForPublishedAgentAudio(room: Room): Promise<void> {
  const localParticipant = room.localParticipant;
  if (!localParticipant) {
    return Promise.reject(new Error('LiveKit agent is not connected to the room.'));
  }
  const hasAudioPublication = () =>
    [...localParticipant.trackPublications.values()].some(
      (publication) => publication.kind === TrackKind.KIND_AUDIO
    );
  if (hasAudioPublication()) {
    console.info('CareDesk initial greeting audio track already published.');
    return Promise.resolve();
  }

  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      room.off(RoomEvent.LocalTrackPublished, onTrackPublished);
    };
    const onTrackPublished = (publication: LocalTrackPublication) => {
      if (publication.kind !== TrackKind.KIND_AUDIO) return;
      console.info('CareDesk initial greeting audio track published.');
      cleanup();
      resolve();
    };
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error('Gemini audio was generated but the agent published no audio track.'));
    }, 30_000);
    room.on(RoomEvent.LocalTrackPublished, onTrackPublished);
    if (hasAudioPublication()) {
      cleanup();
      resolve();
    }
  });
}

function waitForGeminiAudioOutput(session: AgentSession): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      session.off(AgentSessionEventTypes.MetricsCollected, onMetrics);
    };
    const onMetrics = (event: { metrics: { type: string; outputTokenDetails?: { audioTokens: number } } }) => {
      const metrics = event.metrics;
      if (metrics.type !== 'realtime_model_metrics' || !metrics.outputTokenDetails) return;
      cleanup();
      if (metrics.outputTokenDetails.audioTokens <= 0) {
        reject(new Error('Gemini Live completed the greeting without returning audio tokens.'));
        return;
      }
      resolve(metrics.outputTokenDetails.audioTokens);
    };
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error('Timed out waiting for Gemini Live audio output metrics.'));
    }, 30_000);
    session.on(AgentSessionEventTypes.MetricsCollected, onMetrics);
  });
}

class CareDeskReceptionist extends voice.Agent {
  private emergencyHold: boolean;
  private humanTakeover: boolean;
  private initialGreetingComplete = false;
  private latestCallerTranscription = '';
  private callerTranscriptionWindowOpen = true;
  private readonly callerTranscriptionWaiters = new Set<(transcript: string) => void>();
  private noTranscriptPromptSent = false;
  private bookingFlowActive = false;
  private activeNurseIdentity: string | null = null;
  private nurseControlQueue: Promise<void> = Promise.resolve();
  private readonly callLanguage: string;

  constructor(
    private readonly callId: string,
    private readonly roomContext: JobContext,
    private readonly roomService: RoomServiceClient,
    private readonly roomName: string,
    context: CallContext
  ) {
    super({ instructions: buildInstructions(context) });
    this.callLanguage = context.language;
    this.emergencyHold = context.emergencyHold;
    this.humanTakeover = context.humanTakeover;
  }

  canAiSpeak(): boolean {
    return !this.humanTakeover && !this.emergencyHold;
  }

  get responseKind(): 'initial-greeting' | 'patient-response' {
    return this.initialGreetingComplete ? 'patient-response' : 'initial-greeting';
  }

  beginCallerSpeech(): void {
    this.latestCallerTranscription = '';
    this.callerTranscriptionWindowOpen = true;
  }

  recordCallerTranscription(transcript: string, isFinal: boolean): void {
    // Gemini's final transcription event is emitted after its reply has finished.
    // It can arrive after the turn hook cleared this buffer, so never carry that
    // late event forward as the next caller turn's fallback transcript.
    if (isFinal || !this.callerTranscriptionWindowOpen) return;
    const normalizedTranscript = transcript.trim();
    if (!normalizedTranscript) return;
    this.latestCallerTranscription = normalizedTranscript;
    for (const resolve of this.callerTranscriptionWaiters) resolve(normalizedTranscript);
    this.callerTranscriptionWaiters.clear();
  }

  private waitForCallerTranscription(timeoutMs: number): Promise<string> {
    if (this.latestCallerTranscription) {
      return Promise.resolve(this.latestCallerTranscription);
    }
    return new Promise((resolve) => {
      let timeout: ReturnType<typeof setTimeout>;
      const finish = (transcript: string) => {
        clearTimeout(timeout);
        this.callerTranscriptionWaiters.delete(finish);
        resolve(transcript);
      };
      timeout = setTimeout(() => finish(this.latestCallerTranscription), timeoutMs);
      this.callerTranscriptionWaiters.add(finish);
    });
  }

  async speakInitialGreeting(text: string): Promise<void> {
    if (!this.canAiSpeak()) return;
    try {
      const greeting = this.session.generateReply({
        instructions: `Say only this exact text, without adding anything: "${text}"`,
        inputModality: 'text',
        allowInterruptions: true,
      });
      await greeting.waitForPlayout();
      this.initialGreetingComplete = true;
    } catch (error) {
      await this.reportStatus('error');
      throw error;
    }
  }

  async realtimeAudioOutputNode(
    audio: ReadableStream<AudioFrame> | AsyncIterable<AudioFrame>,
    modelSettings: ModelSettings
  ): Promise<ReadableStream<AudioFrame> | null> {
    const output = await super.realtimeAudioOutputNode(audio, modelSettings);
    const responseKind = this.responseKind;
    if (!output) {
      console.info('CareDesk Gemini audio frames reached LiveKit output.', {
        responseKind,
        frameCount: 0,
        agentAudioTrackPublished: this.hasPublishedAudioTrack(),
      });
      return null;
    }

    let frameCount = 0;
    const receptionist = this;
    return output.pipeThrough(
      new TransformStream<AudioFrame, AudioFrame>({
        transform(frame, controller) {
          frameCount += 1;
          controller.enqueue(frame);
        },
        flush() {
          console.info('CareDesk Gemini audio frames reached LiveKit output.', {
            responseKind,
            frameCount,
            agentAudioTrackPublished: receptionist.hasPublishedAudioTrack(),
          });
        },
      })
    );
  }

  private hasPublishedAudioTrack(): boolean {
    return [...(this.roomContext.room.localParticipant?.trackPublications.values() ?? [])].some(
      (publication) => publication.kind === TrackKind.KIND_AUDIO
    );
  }

  async onUserTurnCompleted(_chatCtx: ChatContext, newMessage: ChatMessage): Promise<void> {
    const turnStartedAt = performance.now();
    console.info('CareDesk onUserTurnCompleted hook entered.');
    if (this.humanTakeover || this.emergencyHold) {
      throw new voice.StopResponse();
    }
    let utterance = newMessage.textContent?.trim() || this.latestCallerTranscription;
    if (!utterance) {
      console.info('CareDesk caller transcript is pending at turn completion.');
      utterance = await this.waitForCallerTranscription(800);
    }
    this.callerTranscriptionWindowOpen = false;
    this.latestCallerTranscription = '';
    console.info('CareDesk completed caller turn received.', {
      hasUtterance: Boolean(utterance),
    });
    if (!utterance) {
      if (!this.noTranscriptPromptSent) {
        this.noTranscriptPromptSent = true;
        this.scheduleFixedResponse('I am having trouble hearing you. Please repeat your last answer once.');
      } else {
        await this.reportStatus('error');
      }
      throw new voice.StopResponse();
    }
    this.noTranscriptPromptSent = false;
    void postToCareDesk('/api/voice/agent/transcript-preview', {
      callId: this.callId,
      itemId: newMessage.id,
      text: utterance,
      createdAt: Date.now(),
    }).catch((error: unknown) => {
      console.error(
        'Could not publish the completed caller transcript preview:',
        error instanceof Error ? error.name : 'Unknown error'
      );
    });

    let result: VoiceScreenResult;
    const screeningStartedAt = performance.now();
    try {
      result = parseVoiceScreenResult(
        await postToCareDesk<unknown>('/api/voice/agent/screen', {
          callId: this.callId,
          utterance,
        })
      );
      console.info('CareDesk voice safety screening completed.', {
        outcome: result.emergency ? 'emergency' : 'non-emergency',
        durationMs: Math.round(performance.now() - screeningStartedAt),
      });
    } catch (error) {
      console.info('CareDesk voice safety screening completed.', {
        outcome: 'unavailable',
        durationMs: Math.round(performance.now() - screeningStartedAt),
      });
      console.error(
        'Voice safety screening unavailable:',
        error instanceof Error ? error.message : 'Unknown error'
      );
      this.emergencyHold = true;
      const interrupted = await this.interruptForSafetyHold();
      await this.reportStatus('error');
      if (interrupted && !this.humanTakeover) {
        this.scheduleFixedResponse(
          'I cannot continue safely right now. Please stay on the line while a hospital staff member joins.'
        );
      }
      throw new voice.StopResponse();
    }

    const updatedSafetyState = mergeVoiceScreenState(
      { emergencyHold: this.emergencyHold, humanTakeover: this.humanTakeover },
      result
    );
    this.emergencyHold = updatedSafetyState.emergencyHold;
    this.humanTakeover = updatedSafetyState.humanTakeover;
    if (this.emergencyHold || this.humanTakeover) this.bookingFlowActive = false;

    if (this.humanTakeover || (this.emergencyHold && !result.emergency)) {
      await this.interruptForSafetyHold();
      throw new voice.StopResponse();
    }

    if (result.emergency) {
      this.emergencyHold = true;
      const interrupted = await this.interruptForSafetyHold();
      if (interrupted && !this.humanTakeover) {
        this.scheduleFixedResponse(
          result.response || 'I am alerting our triage nurse now. Please stay on the line.'
        );
      }
      throw new voice.StopResponse();
    }

    // Routine reception conversation can be handled immediately by Gemini Live.
    // Only scheduling requests need the additional server workflow and its tool checks.
    if (!this.bookingFlowActive && !needsReceptionScheduling(utterance)) {
      console.info('CareDesk routine turn handed directly to Gemini Live.', {
        screeningDurationMs: Math.round(performance.now() - turnStartedAt),
      });
      this.scheduleLiveReceptionReply();
      throw new voice.StopResponse();
    }

    const workflowStartedAt = performance.now();
    try {
      const receptionTurn = await postToCareDesk<{
        response?: unknown;
        bookingFlowActive?: unknown;
        bookingCompleted?: unknown;
      }>(
        '/api/voice/agent/reception-turn',
        { callId: this.callId, utterance }
      );
      this.bookingFlowActive = receptionTurn.bookingFlowActive === true;
      if (typeof receptionTurn.response === 'string' && receptionTurn.response.trim()) {
        console.info('CareDesk scheduling workflow completed.', {
          durationMs: Math.round(performance.now() - workflowStartedAt),
          bookingCompleted: receptionTurn.bookingCompleted === true,
        });
        this.scheduleFixedResponse(receptionTurn.response.trim());
        throw new voice.StopResponse();
      }
    } catch (error) {
      if (error instanceof voice.StopResponse) throw error;
      this.bookingFlowActive = false;
      console.error(
        'Voice receptionist workflow unavailable; falling back to Gemini Live conversation:',
        error instanceof Error ? error.name : 'Unknown error',
        { durationMs: Math.round(performance.now() - workflowStartedAt) }
      );
      this.scheduleLiveReceptionReply();
      throw new voice.StopResponse();
    }
  }

  enqueueNurseControl(
    action: 'takeover' | 'return_to_ai',
    nurseIdentity: string
  ): Promise<void> {
    const operation = this.nurseControlQueue.then(() =>
      this.applyNurseControl(action, nurseIdentity)
    );
    this.nurseControlQueue = operation.catch(() => undefined);
    return operation;
  }

  async applyNurseControl(
    action: 'takeover' | 'return_to_ai',
    nurseIdentity: string
  ): Promise<void> {
    if (
      action === 'return_to_ai' &&
      !canReturnVoiceControlToAi(
        this.emergencyHold,
        this.activeNurseIdentity,
        nurseIdentity
      )
    ) {
      const reason = this.emergencyHold ? 'safety_hold' : 'not_active_nurse';
      await this.publishNurseControlAck(nurseIdentity, action, false, reason);
      return;
    }

    try {
      if (action === 'takeover') {
        this.humanTakeover = true;
        await this.session.interrupt();
        if (this.activeNurseIdentity && this.activeNurseIdentity !== nurseIdentity) {
          await setNurseAudioPublishing(
            this.roomService,
            this.roomName,
            this.activeNurseIdentity,
            false
          );
        }
        await setNurseAudioPublishing(
          this.roomService,
          this.roomName,
          nurseIdentity,
          true
        );
        this.activeNurseIdentity = nurseIdentity;
      } else {
        await setNurseAudioPublishing(
          this.roomService,
          this.roomName,
          nurseIdentity,
          false
        );
        this.activeNurseIdentity = null;
        this.humanTakeover = false;
      }

      await this.reportStatus('listening', this.humanTakeover);
      await this.publishNurseControlAck(nurseIdentity, action, true);
    } catch (error) {
      this.humanTakeover = true;
      await this.interruptForSafetyHold();
      await this.reportStatus('error', true);
      await this.publishNurseControlAck(nurseIdentity, action, false, 'control_failed');
      throw error;
    }
  }

  async reportSessionFailure(error: unknown): Promise<void> {
    const envelope =
      typeof error === 'object' && error !== null
        ? (error as { recoverable?: unknown; error?: unknown })
        : {};
    const cause = envelope.error instanceof Error
      ? envelope.error
      : error instanceof Error
      ? error
      : undefined;
    const statusCode =
      cause && 'statusCode' in cause && typeof cause.statusCode === 'number'
        ? cause.statusCode
        : undefined;
    const recoverable = envelope.recoverable === true;

    console.error('CareDesk Gemini Live session error.', {
      errorName: cause?.name ?? 'UnknownError',
      recoverable,
      ...(statusCode === undefined ? {} : { statusCode }),
    });

    // Provider and transport failures are not patient emergencies. LiveKit's
    // realtime model retries recoverable failures; keep safety holds reserved
    // for the actual screening and nurse-control paths.
    if (recoverable) {
      await this.reportStatus('thinking', this.humanTakeover);
      return;
    }
    await this.reportStatus('error', this.humanTakeover);
  }

  async holdForNurseDisconnect(nurseIdentity: string): Promise<void> {
    if (this.activeNurseIdentity !== nurseIdentity) return;
    this.activeNurseIdentity = null;
    this.humanTakeover = true;
    await this.interruptForSafetyHold();
    await this.reportStatus('error', true);
  }

  private async interruptForSafetyHold(): Promise<boolean> {
    try {
      await this.session.interrupt();
      return true;
    } catch (error) {
      console.error(
        'Could not interrupt the voice session:',
        error instanceof Error ? error.message : 'Unknown error'
      );
      return false;
    }
  }

  private async publishNurseControlAck(
    identity: string,
    action: 'takeover' | 'return_to_ai',
    accepted: boolean,
    reason?: string
  ): Promise<void> {
    await this.roomContext.room.localParticipant?.publishData(
      new TextEncoder().encode(
        JSON.stringify({
          type: 'nurse-control-ack',
          action,
          accepted,
          humanTakeover: this.humanTakeover,
          safetyHold: this.emergencyHold,
          canSpeak: this.activeNurseIdentity === identity,
          reason,
        })
      ),
      {
        reliable: true,
        destination_identities: [identity],
        topic: 'caredesk-control-ack',
      }
    );
  }

  private scheduleFixedResponse(text: string): void {
    setTimeout(() => {
      if (this.humanTakeover) return;
      try {
        const speech = this.session.generateReply({
          instructions: `Say only this exact text, without adding advice or diagnosis: "${text}"`,
          inputModality: 'text',
          allowInterruptions: true,
        });
        void speech.waitForPlayout().catch((error: unknown) => {
          console.error(
            'Could not play the fixed voice response:',
            error instanceof Error ? error.message : 'Unknown error'
          );
          void this.reportStatus('error');
        });
      } catch (error) {
        console.error(
          'Could not start the fixed voice response:',
          error instanceof Error ? error.message : 'Unknown error'
        );
        void this.reportStatus('error');
      }
    }, 0);
  }

  async reportStatus(
    status: 'listening' | 'thinking' | 'speaking' | 'error',
    humanTakeover?: boolean
  ): Promise<void> {
    const payload = JSON.stringify({
      type: 'agent-state',
      status,
      humanTakeover,
      safetyHold: this.emergencyHold,
    });
    try {
      await postToCareDesk('/api/voice/agent/status', {
        callId: this.callId,
        status,
        ...(humanTakeover === undefined ? {} : { humanTakeover }),
      });
    } catch (error) {
      console.error(
        'Could not persist voice call status:',
        error instanceof Error ? error.message : 'Unknown error'
      );
    }

    try {
      const participant = this.roomContext.room.localParticipant;
      if (participant) {
        await participant.publishData(
          new TextEncoder().encode(payload),
          { reliable: true, topic: 'caredesk-agent-status' }
        );
      }
    } catch (error) {
      console.error(
        'Could not broadcast voice call status:',
        error instanceof Error ? error.message : 'Unknown error'
      );
    }
  }

  private scheduleLiveReceptionReply(): void {
    setTimeout(() => {
      if (!this.canAiSpeak()) return;
      try {
        const speech = this.session.generateReply({
          instructions: `Answer the caller's latest message as a hospital receptionist in ${this.callLanguage}. Keep the reply concise, use only approved hospital information, ask one focused follow-up question when needed, and never diagnose or recommend treatment.`,
          inputModality: 'text',
          allowInterruptions: true,
        });
        void speech.waitForPlayout().catch((error: unknown) => {
          console.error(
            'Could not play the Gemini Live receptionist reply:',
            error instanceof Error ? error.name : 'Unknown error'
          );
          void this.reportStatus('error');
        });
      } catch (error) {
        console.error(
          'Could not start the Gemini Live receptionist reply:',
          error instanceof Error ? error.name : 'Unknown error'
        );
        void this.reportStatus('error');
      }
    }, 0);
  }
}

async function entry(ctx: JobContext): Promise<void> {
  if (!isConfiguredSharedSecret(AGENT_TOKEN)) {
    throw new Error('CAREDESK_AGENT_TOKEN must be configured with at least 32 characters.');
  }

  const callId = getCallId(ctx);
  const context = await postToCareDesk<CallContext>('/api/voice/agent/context', { callId });
  await ctx.connect();

  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (!apiKey || !apiSecret) {
    throw new Error('LiveKit API credentials must be configured for nurse control.');
  }
  const roomName = ctx.room.name;
  if (!roomName) {
    throw new Error('LiveKit agent connected without a room name.');
  }
  const roomService = new RoomServiceClient(getLiveKitApiUrl(), apiKey, apiSecret);
  for (const participant of ctx.room.remoteParticipants.values()) {
    try {
      const metadata = JSON.parse(participant.metadata || '{}') as {
        callId?: unknown;
        role?: unknown;
      };
      if (metadata.callId === callId && metadata.role === 'nurse') {
        await setNurseAudioPublishing(roomService, roomName, participant.identity, false);
      }
    } catch (error) {
      console.error(
        'Could not enforce initial nurse mute:',
        error instanceof Error ? error.message : 'Unknown error'
      );
      throw error;
    }
  }

  const caller = await waitForCaller(ctx, callId);
  const receptionist = new CareDeskReceptionist(callId, ctx, roomService, roomName, context);
  const session = new voice.AgentSession({
    stt: new beta.GeminiSTT({
      model: 'gemini-transcribe-live-1',
      ...getCallerTranscriptionLanguage(context.language),
      mode: 'verbatim',
      apiKey: process.env.GOOGLE_API_KEY,
      vertexai:
        process.env.GOOGLE_GENAI_USE_VERTEXAI === 'true' ||
        process.env.GOOGLE_GENAI_USE_VERTEXAI === '1',
      project: process.env.GOOGLE_CLOUD_PROJECT,
      location: process.env.GOOGLE_CLOUD_LOCATION,
    }),
    llm: new beta.realtime.RealtimeModel({
      model: 'gemini-3.8-live',
      modalities: [Modality.AUDIO],
      inputAudioTranscription: null,
      outputAudioTranscription: {},
      realtimeInputConfig: {
        automaticActivityDetection: { disabled: true },
      },
    }),
    vad: new inference.VAD({ model: 'silero' }),
    turnHandling: {
      turnDetection: 'vad',
      endpointing: { minDelay: 300 },
      interruption: { enabled: true },
    },
  });

  let dispatchCleanupError: unknown;
  let resolveSessionClosed: (() => void) | undefined;
  const sessionClosed = new Promise<void>((resolve) => {
    resolveSessionClosed = resolve;
  });
  session.once(AgentSessionEventTypes.Close, (event) => {
    console.info('CareDesk Gemini session closed.', {
      reason: event.reason,
      hadError: event.error !== null,
    });
    void postToCareDesk('/api/voice/agent/dispatch-ended', {
      callId,
      dispatchId: ctx.job.dispatchId,
      closeReason: event.reason,
    })
      .then(() => {
        console.info('CareDesk agent dispatch retired after session close.');
      })
      .catch((error: unknown) => {
        dispatchCleanupError = error;
        console.error(
          'Could not retire the ended CareDesk agent dispatch:',
          error instanceof Error ? error.message : 'Unknown error'
        );
      })
      .finally(() => resolveSessionClosed?.());
  });

  session.on(AgentSessionEventTypes.AgentStateChanged, (event) => {
    const status =
      event.newState === 'speaking'
        ? 'speaking'
        : event.newState === 'thinking'
        ? 'thinking'
        : 'listening';
    void receptionist.reportStatus(status);
  });

  session.on(AgentSessionEventTypes.UserStateChanged, (event) => {
    if (event.newState === 'speaking') receptionist.beginCallerSpeech();
    console.info('CareDesk caller speech state changed.', {
      state: event.newState,
    });
  });

  session.on(AgentSessionEventTypes.SpeechCreated, (event) => {
    console.info('CareDesk Gemini response generation scheduled.', {
      responseKind: receptionist.responseKind,
      userInitiated: event.userInitiated,
    });
  });

  session.on(AgentSessionEventTypes.ConversationItemAdded, (event) => {
    const item = event.item;
    if (!('role' in item) || item.role !== 'assistant') return;
    const text = item.textContent?.trim();
    if (!text) return;
    void postToCareDesk('/api/voice/agent/transcript', {
      callId,
      messageId: item.id,
      text,
    }).catch((error: unknown) => {
      console.error(
        'Could not persist assistant voice transcript:',
        error instanceof Error ? error.message : 'Unknown error'
      );
    });
  });

  session.on(AgentSessionEventTypes.Error, (event) => {
    void receptionist.reportSessionFailure(event.error);
  });

  session.on(AgentSessionEventTypes.MetricsCollected, (event) => {
    if (event.metrics.type === 'eou_metrics') {
      console.info('CareDesk caller turn timing.', {
        endOfUtteranceDelayMs: event.metrics.endOfUtteranceDelayMs,
        transcriptionDelayMs: event.metrics.transcriptionDelayMs,
        hookDurationMs: event.metrics.onUserTurnCompletedDelayMs,
      });
      return;
    }
    if (event.metrics.type === 'realtime_model_metrics') {
      console.info('CareDesk Gemini Live audio metrics.', {
        responseKind: receptionist.responseKind,
        audioTokens: event.metrics.outputTokenDetails.audioTokens,
        timeToFirstTokenMs: event.metrics.ttftMs,
        responseDurationMs: event.metrics.durationMs,
      });
    }
  });

  session.on(AgentSessionEventTypes.UserTranscriptionTimeout, (event) => {
    console.info('CareDesk caller speech was detected without a transcript.', {
      speechDurationMs: event.speechDuration,
    });
  });

  session.on(AgentSessionEventTypes.UserInputTranscribed, (event) => {
    receptionist.recordCallerTranscription(event.transcript, event.isFinal);
    if (event.isFinal || event.transcript?.trim()) {
      void postToCareDesk('/api/voice/agent/transcript-preview', {
        callId,
        itemId: event.itemId,
        text: event.isFinal ? '' : event.transcript,
        createdAt: event.createdAt,
      }).catch((error: unknown) => {
        console.error(
          'Could not publish the live caller transcript preview:',
          error instanceof Error ? error.name : 'Unknown error'
        );
      });
    }
    console.info('CareDesk caller transcription event.', {
      isFinal: event.isFinal,
      isEmpty: !event.transcript?.trim(),
    });
  });

  ctx.room.on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
    if (!participant || topic !== 'caredesk-control') return;
    try {
      const participantMetadata = JSON.parse(participant.metadata || '{}') as {
        callId?: unknown;
        role?: unknown;
      };
      if (participantMetadata.callId !== callId || participantMetadata.role !== 'nurse') return;

      const message = JSON.parse(new TextDecoder().decode(payload)) as {
        type?: unknown;
        action?: unknown;
      };
      if (message.type !== 'nurse-control') return;
      if (message.action === 'takeover' || message.action === 'return_to_ai') {
        void receptionist.enqueueNurseControl(message.action, participant.identity).catch((error: unknown) => {
          console.error(
            'Could not apply nurse voice control:',
            error instanceof Error ? error.message : 'Unknown error'
          );
        });
      }
    } catch {
      console.warn('Ignored malformed LiveKit nurse-control data.');
    }
  });

  ctx.room.on(RoomEvent.ParticipantDisconnected, (participant) => {
    void receptionist.holdForNurseDisconnect(participant.identity).catch((error: unknown) => {
      console.error(
        'Could not hold voice after nurse disconnect:',
        error instanceof Error ? error.message : 'Unknown error'
      );
    });
  });

  try {
    await session.start({
      agent: receptionist,
      room: ctx.room,
      inputOptions: {
        participantIdentity: caller.identity,
        audioEnabled: true,
        closeOnDisconnect: true,
        deleteRoomOnClose: false,
      },
      outputOptions: {
        audioEnabled: true,
        transcriptionEnabled: true,
      },
    });
    await receptionist.reportStatus('listening');

    const audioTrackPublished = waitForPublishedAgentAudio(ctx.room);
    const geminiAudioOutput = waitForGeminiAudioOutput(session);
    await receptionist.speakInitialGreeting(buildInitialGreeting(context));
    const [audioTokens] = await Promise.all([geminiAudioOutput, audioTrackPublished]);
    await postToCareDesk('/api/voice/agent/greeting-delivered', { callId });
    console.info('CareDesk initial greeting audio published.', { audioTokens });

    await sessionClosed;
    if (dispatchCleanupError) throw dispatchCleanupError;
  } catch (error) {
    await session.close();
    await sessionClosed;
    if (dispatchCleanupError) {
      throw new AggregateError(
        [error, dispatchCleanupError],
        'Voice session failed and the agent dispatch could not be retired.'
      );
    }
    throw error;
  }
}

export default defineAgent({ entry });

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  cli.runApp(
    new ServerOptions({
      agent: fileURLToPath(import.meta.url),
      agentName: VOICE_AGENT_NAME,
    })
  );
}
