import { randomUUID } from 'node:crypto';
import type { CareDeskStore } from './store.ts';
import { store } from './store.ts';
import {
  bookVoiceAppointment,
  getAvailableVoiceAppointmentSlots,
  processLiveCallTurn,
} from './geminiService.ts';
import { runDeterministicGuardrail } from './guardrails.ts';
import type { CallLanguage, LiveCall, TranscriptMessage } from '../src/types/caredesk.ts';

export class VoiceCallNotFoundError extends Error {
  constructor(callId: string) {
    super(`Call ${callId} not found`);
    this.name = 'VoiceCallNotFoundError';
  }
}

export interface VoiceTurnResult {
  emergency: boolean;
  humanTakeover: boolean;
  response?: string;
}

export interface VoiceReceptionTurnResult {
  response: string;
  bookingFlowActive: boolean;
  bookingCompleted: boolean;
}

interface PendingVoiceBooking {
  slotId?: string;
  department: string;
  expiresAt: number;
  awaitingDepartmentChoice?: boolean;
}

const pendingBookingsByStore = new WeakMap<CareDeskStore, Map<string, PendingVoiceBooking>>();
const PENDING_BOOKING_TTL_MS = 5 * 60_000;

function pendingBookings(activeStore: CareDeskStore): Map<string, PendingVoiceBooking> {
  let pending = pendingBookingsByStore.get(activeStore);
  if (!pending) {
    pending = new Map();
    pendingBookingsByStore.set(activeStore, pending);
  }
  const now = Date.now();
  for (const [callId, booking] of pending) {
    if (booking.expiresAt <= now) pending.delete(callId);
  }
  return pending;
}

const DEPARTMENT_ALIASES: Array<{ department: string; patterns: RegExp[] }> = [
  { department: 'Cardiology', patterns: [/\bcardiology\b/i, /\bcardiac\b/i, /\bheart\b/i] },
  { department: 'Endocrinology', patterns: [/\bendocrinology\b/i, /\bdiabetes\b/i, /\bthyroid\b/i] },
  { department: 'Orthopedics', patterns: [/\borthop(?:edic|edics|aedic|aedics)\b/i, /\bbone\b/i, /\bjoint\b/i] },
  { department: 'Ophthalmology', patterns: [/\bophthalmology\b/i, /\beye\b/i, /\bvision\b/i] },
  { department: 'General Medicine', patterns: [/\bgeneral medicine\b/i, /\bgeneral physician\b/i, /\bprimary care\b/i] },
];

function departmentFromText(text: string): string | undefined {
  return DEPARTMENT_ALIASES.find(({ patterns }) => patterns.some((pattern) => pattern.test(text)))
    ?.department;
}

function departmentFromCall(callDepartment: string, activeStore: CareDeskStore): string | undefined {
  const normalized = callDepartment.toLowerCase().replace(/\s+opd\b/g, '').trim();
  return activeStore
    .getSlots()
    .find((slot) => normalized.includes(slot.department.toLowerCase()))?.department;
}

function isConfirmation(text: string): boolean {
  const normalized = text
    .trim()
    .toLowerCase()
    .replace(/[.!?,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return /^(?:yes|yeah|yep|sure|okay|ok|confirm|confirmed|go ahead|please do|book it|reserve it|that works|haan|haan ji|theek hai)(?: please)?$/.test(
    normalized
  );
}

function isCancellation(text: string): boolean {
  return /\b(?:cancel|stop booking|don't book|do not book|not now|no thanks|never mind)\b/i.test(
    text
  );
}

function isRejection(text: string): boolean {
  return /^(?:no|nope|not that|different time|another time)[.! ]*$/i.test(text.trim());
}

function chooseVoiceSlot(
  slots: ReturnType<typeof getAvailableVoiceAppointmentSlots>,
  utterance: string
) {
  const normalizedUtterance = utterance.toLowerCase().replace(/[^a-z0-9]/g, '');
  const preferred = slots.find((slot) => {
    const doctorTokens = slot.doctorName
      .replace(/\bdr\.?\s*/i, '')
      .split(/\s+/)
      .filter((token) => token.length > 2);
    const doctorRequested = doctorTokens.some((token) => utterance.toLowerCase().includes(token.toLowerCase()));
    const timeRequested = normalizedUtterance.includes(
      slot.timeLabel.toLowerCase().replace(/[^a-z0-9]/g, '')
    );
    return doctorRequested || timeRequested;
  });
  return preferred ?? slots[0];
}

function voiceBookingText(
  language: CallLanguage,
  kind:
    | 'ask-department'
    | 'ask-other-department'
    | 'offer'
    | 'no-slots'
    | 'booked'
    | 'rejected'
    | 'cancelled'
    | 'confirm-again',
  details: { department?: string; doctor?: string; time?: string; token?: string } = {}
): string {
  const { department = 'the requested department', doctor = 'the doctor', time = 'the offered time', token = '' } = details;
  const responses: Record<CallLanguage, Record<typeof kind, string>> = {
    English: {
      'ask-department': 'Certainly. Which department or doctor would you like an appointment with?',
      'ask-other-department': 'Sure. Which other department or doctor would you like me to check?',
      offer: `I can book a ${department} appointment with ${doctor} at ${time}. Would you like me to reserve this slot?`,
      'no-slots': `I do not have an available ${department} appointment slot right now. Would you like me to check another department?`,
      booked: `Your appointment with ${doctor} in ${department} is booked for ${time}${token ? `. Your token is ${token}` : ''}.`,
      rejected: 'Of course. Which department or time would you prefer instead?',
      cancelled: 'Understood. I have not booked an appointment. You can ask me to check another time whenever you are ready.',
      'confirm-again': `Would you like me to reserve the ${department} appointment with ${doctor} at ${time}? Please say yes to book it, or tell me another time.`,
    },
    Hinglish: {
      'ask-department': 'Zaroor. Aap kis department ya doctor ke saath appointment chahenge?',
      'ask-other-department': 'Zaroor. Main kaunsa doosra department ya doctor check karoon?',
      offer: `${department} mein ${doctor} ke saath ${time} ka slot available hai. Kya main ise reserve kar doon?`,
      'no-slots': `${department} mein abhi koi appointment slot available nahi hai. Kya main doosra department check karoon?`,
      booked: `${department} mein ${doctor} ke saath ${time} ki appointment book ho gayi hai${token ? `. Aapka token ${token} hai` : ''}.`,
      rejected: 'Theek hai. Aap doosra kaunsa department ya time chahenge?',
      cancelled: 'Theek hai, appointment book nahi ki hai. Jab chahein doosra time check karwa sakte hain.',
      'confirm-again': `${department} mein ${doctor} ke saath ${time} ka slot reserve kar doon? Book karne ke liye haan kahiye, ya doosra time batayein.`,
    },
    Hindi: {
      'ask-department': 'ज़रूर। आप किस विभाग या डॉक्टर के साथ अपॉइंटमेंट चाहते हैं?',
      'ask-other-department': 'ज़रूर। मैं कौन सा दूसरा विभाग या डॉक्टर देखूँ?',
      offer: `${department} में ${doctor} के साथ ${time} का समय उपलब्ध है। क्या मैं इसे बुक कर दूँ?`,
      'no-slots': `${department} में अभी कोई अपॉइंटमेंट समय उपलब्ध नहीं है। क्या मैं कोई दूसरा विभाग देखूँ?`,
      booked: `${department} में ${doctor} के साथ ${time} की अपॉइंटमेंट बुक हो गई है${token ? `. आपका टोकन ${token} है` : ''}।`,
      rejected: 'ठीक है। आप कौन सा दूसरा विभाग या समय चाहेंगे?',
      cancelled: 'ठीक है, अपॉइंटमेंट बुक नहीं की गई है। आप बाद में दूसरा समय पूछ सकते हैं।',
      'confirm-again': `${department} में ${doctor} के साथ ${time} का समय बुक कर दूँ? बुक करने के लिए हाँ कहें या दूसरा समय बताएं।`,
    },
    Kannada: {
      'ask-department': 'ಖಂಡಿತ. ಯಾವ ವಿಭಾಗ ಅಥವಾ ವೈದ್ಯರ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಬೇಕು?',
      'ask-other-department': 'ಖಂಡಿತ. ಬೇರೆ ಯಾವ ವಿಭಾಗ ಅಥವಾ ವೈದ್ಯರನ್ನು ಪರಿಶೀಲಿಸಲಿ?',
      offer: `${department} ವಿಭಾಗದಲ್ಲಿ ${doctor} ಅವರ ${time} ಸಮಯ ಲಭ್ಯವಿದೆ. ಈ ಸಮಯವನ್ನು ಕಾಯ್ದಿರಿಸಬೇಕೇ?`,
      'no-slots': `${department} ವಿಭಾಗದಲ್ಲಿ ಈಗ ಲಭ್ಯವಿರುವ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಸಮಯವಿಲ್ಲ. ಬೇರೆ ವಿಭಾಗವನ್ನು ಪರಿಶೀಲಿಸಬೇಕೇ?`,
      booked: `${department} ವಿಭಾಗದಲ್ಲಿ ${doctor} ಅವರ ${time} ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಬುಕ್ ಆಗಿದೆ${token ? `. ನಿಮ್ಮ ಟೋಕನ್ ${token}` : ''}.`,
      rejected: 'ಸರಿ. ಬೇರೆ ಯಾವ ವಿಭಾಗ ಅಥವಾ ಸಮಯ ಬೇಕು?',
      cancelled: 'ಸರಿ, ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಬುಕ್ ಮಾಡಿಲ್ಲ. ಬೇಕಾದಾಗ ಬೇರೆ ಸಮಯವನ್ನು ಪರಿಶೀಲಿಸಬಹುದು.',
      'confirm-again': `${department} ವಿಭಾಗದಲ್ಲಿ ${doctor} ಅವರ ${time} ಸಮಯವನ್ನು ಕಾಯ್ದಿರಿಸಬೇಕೇ? ಬುಕ್ ಮಾಡಲು ಹೌದು ಎಂದು ಹೇಳಿ ಅಥವಾ ಬೇರೆ ಸಮಯ ತಿಳಿಸಿ.`,
    },
  };
  return responses[language][kind];
}

function formatNowTime(): string {
  return new Date().toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function findCall(activeStore: CareDeskStore, callId: string): LiveCall {
  const call = activeStore.getState().calls.find((candidate) => candidate.id === callId);
  if (!call) {
    throw new VoiceCallNotFoundError(callId);
  }
  return call;
}

export async function screenVoiceTurn(
  callId: string,
  utterance: string,
  activeStore: CareDeskStore = store
): Promise<VoiceTurnResult> {
  const currentCall = findCall(activeStore, callId);
  if (currentCall.voiceHumanTakeover) {
    pendingBookings(activeStore).delete(callId);
    return { emergency: false, humanTakeover: true };
  }

  const guardrail = runDeterministicGuardrail(utterance);
  if (guardrail.category === 'red_flag') {
    pendingBookings(activeStore).delete(callId);
    const result = await processLiveCallTurn(callId, utterance, {
      store: activeStore,
      languageOverride: currentCall.language,
    });
    return {
      emergency: true,
      humanTakeover: false,
      response: result.response,
    };
  }

  const version = activeStore.getVersion();
  const state = structuredClone(activeStore.getState());
  const call = state.calls.find((candidate) => candidate.id === callId);
  if (!call) throw new VoiceCallNotFoundError(callId);
  call.transcript.push({
    id: `voice-${randomUUID()}`,
    speaker: 'patient',
    speakerName: call.patientName,
    timestamp: formatNowTime(),
    textOriginal: utterance,
    textEnglish: utterance,
  });
  activeStore.commitSnapshot(
    state,
    structuredClone(activeStore.getSlots()),
    'state_updated',
    state,
    version
  );
  return { emergency: false, humanTakeover: false };
}

export async function processVoiceReceptionTurn(
  callId: string,
  utterance: string,
  activeStore: CareDeskStore = store
): Promise<VoiceReceptionTurnResult> {
  const currentCall = findCall(activeStore, callId);
  const pending = pendingBookings(activeStore);
  const pendingBooking = pending.get(callId);

  if (pendingBooking && isCancellation(utterance)) {
    pending.delete(callId);
    return {
      response: voiceBookingText(currentCall.language, 'cancelled'),
      bookingFlowActive: false,
      bookingCompleted: false,
    };
  }

  if (pendingBooking?.awaitingDepartmentChoice && isConfirmation(utterance)) {
    return {
      response: voiceBookingText(currentCall.language, 'ask-other-department'),
      bookingFlowActive: true,
      bookingCompleted: false,
    };
  }

  if (pendingBooking?.awaitingDepartmentChoice && isRejection(utterance)) {
    pending.delete(callId);
    return {
      response: voiceBookingText(currentCall.language, 'cancelled'),
      bookingFlowActive: false,
      bookingCompleted: false,
    };
  }

  if (pendingBooking?.slotId && isConfirmation(utterance)) {
    const booking = bookVoiceAppointment(callId, pendingBooking.slotId, activeStore);
    if (booking.booked) {
      pending.delete(callId);
      return {
        response: voiceBookingText(currentCall.language, 'booked', {
          doctor: booking.doctorName,
          department: booking.department,
          time: booking.dateTimeLabel,
          token: booking.token,
        }),
        bookingFlowActive: false,
        bookingCompleted: true,
      };
    }
    pending.set(callId, {
      department: pendingBooking.department,
      awaitingDepartmentChoice: true,
      expiresAt: Date.now() + PENDING_BOOKING_TTL_MS,
    });
    return {
      response: voiceBookingText(currentCall.language, 'no-slots', {
        department: pendingBooking.department,
      }),
      bookingFlowActive: true,
      bookingCompleted: false,
    };
  }

  if (pendingBooking?.slotId && isRejection(utterance)) {
    pending.delete(callId);
    return {
      response: voiceBookingText(currentCall.language, 'rejected'),
      bookingFlowActive: true,
      bookingCompleted: false,
    };
  }

  const requestedDepartment = departmentFromText(utterance);
  if (pendingBooking?.awaitingDepartmentChoice && !requestedDepartment) {
    return {
      response: voiceBookingText(currentCall.language, 'ask-other-department'),
      bookingFlowActive: true,
      bookingCompleted: false,
    };
  }

  if (pendingBooking?.slotId && !requestedDepartment) {
    return {
      response: voiceBookingText(currentCall.language, 'confirm-again', {
        department: pendingBooking.department,
        doctor: activeStore
          .getSlots()
          .find((slot) => slot.id === pendingBooking.slotId)?.doctorName,
        time: activeStore
          .getSlots()
          .find((slot) => slot.id === pendingBooking.slotId)?.timeLabel,
      }),
      bookingFlowActive: true,
      bookingCompleted: false,
    };
  }

  const department = requestedDepartment ?? departmentFromCall(currentCall.departmentTag, activeStore);
  if (!department) {
    return {
      response: voiceBookingText(currentCall.language, 'ask-department'),
      bookingFlowActive: true,
      bookingCompleted: false,
    };
  }

  const availableSlots = getAvailableVoiceAppointmentSlots(department, activeStore);
  if (availableSlots.length === 0) {
    pending.set(callId, {
      department,
      awaitingDepartmentChoice: true,
      expiresAt: Date.now() + PENDING_BOOKING_TTL_MS,
    });
    return {
      response: voiceBookingText(currentCall.language, 'no-slots', { department }),
      bookingFlowActive: true,
      bookingCompleted: false,
    };
  }

  const selectedSlot = chooseVoiceSlot(availableSlots, utterance);
  if (!selectedSlot) {
    pending.set(callId, {
      department,
      awaitingDepartmentChoice: true,
      expiresAt: Date.now() + PENDING_BOOKING_TTL_MS,
    });
    return {
      response: voiceBookingText(currentCall.language, 'no-slots', { department }),
      bookingFlowActive: true,
      bookingCompleted: false,
    };
  }

  pending.set(callId, {
    slotId: selectedSlot.id,
    department: selectedSlot.department,
    expiresAt: Date.now() + PENDING_BOOKING_TTL_MS,
  });
  return {
    response: voiceBookingText(currentCall.language, 'offer', {
      department: selectedSlot.department,
      doctor: selectedSlot.doctorName,
      time: selectedSlot.timeLabel,
    }),
    bookingFlowActive: true,
    bookingCompleted: false,
  };
}

export function appendVoiceAssistantTranscript(
  callId: string,
  messageId: string,
  text: string,
  activeStore: CareDeskStore = store
): void {
  const version = activeStore.getVersion();
  const state = structuredClone(activeStore.getState());
  const call = state.calls.find((candidate) => candidate.id === callId);
  if (!call) {
    throw new VoiceCallNotFoundError(callId);
  }

  const id = `voice-ai-${messageId}`;
  if (
    call.transcript.some((message) => message.id === id) ||
    (call.safetyStatus === 'red_flag' &&
      call.transcript.some(
        (message) => message.speaker === 'ai' && message.textOriginal === text
      ))
  ) {
    return;
  }

  const transcriptMessage: TranscriptMessage = {
    id,
    speaker: 'ai',
    speakerName: 'CareDesk AI',
    timestamp: formatNowTime(),
    textOriginal: text,
    textEnglish: text,
  };
  call.transcript.push(transcriptMessage);
  activeStore.commitSnapshot(
    state,
    structuredClone(activeStore.getSlots()),
    'state_updated',
    state,
    version
  );
}

export function broadcastVoiceTranscriptPreview(
  callId: string,
  itemId: string | null,
  text: string,
  createdAt: number,
  activeStore: CareDeskStore = store
): void {
  findCall(activeStore, callId);
  activeStore.broadcast('voice_transcript_preview', {
    callId,
    itemId,
    text,
    createdAt,
  });
}

export function updateVoiceCallStatus(
  callId: string,
  status: 'listening' | 'thinking' | 'speaking' | 'error',
  humanTakeover?: boolean,
  activeStore: CareDeskStore = store
): void {
  const version = activeStore.getVersion();
  const state = structuredClone(activeStore.getState());
  const call = state.calls.find((candidate) => candidate.id === callId);
  if (!call) {
    throw new VoiceCallNotFoundError(callId);
  }

  if (humanTakeover !== undefined) {
    const takeoverChanged = call.voiceHumanTakeover !== humanTakeover;
    call.takenOverByHuman = humanTakeover;
    call.voiceHumanTakeover = humanTakeover;
    if (takeoverChanged) {
      const controlMessage = humanTakeover
        ? 'A nurse joined the LiveKit room and took control of the AI audio.'
        : 'The nurse returned voice control to the CareDesk AI.';
      call.transcript.push({
        id: `voice-control-${randomUUID()}`,
        speaker: 'system',
        speakerName: 'LiveKit Nurse Control',
        timestamp: formatNowTime(),
        textOriginal: controlMessage,
        textEnglish: controlMessage,
      });
    }
  }
  call.aiSpeaking = status === 'speaking' && !call.voiceHumanTakeover;
  call.agentStateLabel = call.voiceHumanTakeover
    ? 'Human Desk Control'
    : status === 'error'
    ? 'Voice Safety Hold'
    : status === 'speaking'
    ? 'AI Speaking'
    : status === 'thinking'
    ? 'Processing'
    : 'Listening';

  activeStore.commitSnapshot(
    state,
    structuredClone(activeStore.getSlots()),
    'state_updated',
    state,
    version
  );
}

export function markVoiceGreetingDelivered(
  callId: string,
  activeStore: CareDeskStore = store
): void {
  const version = activeStore.getVersion();
  const state = structuredClone(activeStore.getState());
  const call = state.calls.find((candidate) => candidate.id === callId);
  if (!call) {
    throw new VoiceCallNotFoundError(callId);
  }
  if (call.voiceGreetingDelivered) return;

  call.voiceGreetingDelivered = true;
  activeStore.commitSnapshot(
    state,
    structuredClone(activeStore.getSlots()),
    'state_updated',
    state,
    version
  );
}

export function getVoiceCallContext(
  callId: string,
  activeStore: CareDeskStore = store
): {
  callId: string;
  patientName: string;
  language: CallLanguage;
  department: string;
  approvedSop: string;
  humanTakeover: boolean;
  emergencyHold: boolean;
  voiceGreetingDelivered: boolean;
  transcript: Array<{ speaker: string; text: string }>;
} {
  const call = findCall(activeStore, callId);
  return {
    callId,
    patientName: call.patientName,
    language: call.language,
    department: call.departmentTag,
    approvedSop: [call.approvedSopTitle, call.approvedSopBody].filter(Boolean).join('\n'),
    humanTakeover: call.voiceHumanTakeover === true,
    emergencyHold: call.safetyStatus === 'red_flag',
    voiceGreetingDelivered: call.voiceGreetingDelivered === true,
    transcript: call.transcript.slice(-8).map((message) => ({
      speaker: message.speakerName,
      text: message.textOriginal.slice(0, 500),
    })),
  };
}
