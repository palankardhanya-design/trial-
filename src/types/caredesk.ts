export type NavTab = 'live_calls' | 'patients' | 'handoffs' | 'analytics' | 'settings';

export type CallLanguage = 'Hinglish' | 'English' | 'Kannada' | 'Hindi';

export type CallStage =
  | 'greeting'
  | 'id_check'
  | 'intent'
  | 'booking'
  | 'whatsapp'
  | 'escalated';

export type SafetyStatus = 'clear' | 'red_flag' | 'injection_blocked';

export interface TranscriptMessage {
  id: string;
  speaker: 'ai' | 'patient' | 'system';
  speakerName: string;
  timestamp: string;
  textOriginal: string;
  textEnglish: string;
  isRedFlagCue?: boolean;
}

export interface ToolCallTrace {
  name: 'Scheduling' | 'Records' | 'Queue' | 'Billing';
  status: string;
  detail: string;
  tone: 'success' | 'info' | 'warning' | 'danger';
}

export interface WhatsAppConfirmation {
  id: string;
  patientId: string;
  patientName: string;
  hospitalName: string;
  status: 'Booked' | 'Confirmed' | 'Rescheduled' | 'Recovery Offered';
  greetingLine: string;
  doctor: string;
  department: string;
  dateTime: string;
  token: string;
  prepNote: string;
  sentAt: string;
  readReceipt: boolean;
  deliveryStatus?: 'pending' | 'sent' | 'failed' | 'not_sent';
  destinationMasked?: string;
  providerMessageId?: string;
}

export interface LiveCall {
  id: string;
  patientId: string;
  patientName: string;
  initials: string;
  phoneMasked: string;
  durationSec: number;
  language: CallLanguage;
  channelLabel: string;
  departmentTag: string;
  statusTag: string;
  aiSpeaking: boolean;
  takenOverByHuman: boolean;
  voiceHumanTakeover?: boolean;
  safetyStatus: SafetyStatus;
  safetyLatencyMs: number;
  safetyDetail: string;
  guardrailRuleHit?: string;
  latency: {
    asrMs: number;
    llmMs: number;
    ttsMs: number;
    totalMs: number;
    budgetMs: number;
  };
  currentStage: CallStage;
  completedStages: CallStage[];
  agentStateLabel: string;
  currentIntent: string;
  toolCalls: ToolCallTrace[];
  approvedSopTitle: string;
  approvedSopBody: string;
  transcript: TranscriptMessage[];
  voiceRoomName?: string;
  voiceGreetingDelivered?: boolean;
  whatsappCard?: WhatsAppConfirmation;
}

export interface TriageHandoff {
  id: string;
  callId: string;
  patientId: string;
  patientName: string;
  age: number;
  language: CallLanguage;
  primarySymptom: string;
  urgencyLevel: string;
  suggestedDepartment: string;
  ruleHitLabel: string;
  guardrailMs: number;
  status: 'pending' | 'accepted' | 'callback_initiated';
  createdAt: string;
  acceptedAt?: string;
  acceptedBy?: string;
}

export interface JourneyStep {
  stepNumber: number;
  title: string;
  timestamp: string;
  description: string;
  iconType: 'voice' | 'whatsapp' | 'reminder' | 'recovery' | 'checkin';
  tone: 'teal' | 'emerald' | 'amber' | 'sky';
}

export interface PatientRecord {
  id: string;
  name: string;
  uhid: string;
  age: number;
  phoneMasked: string;
  languageBadge: string;
  journeyOutcomeBadge: string;
  journeyStatusLabel: string;
  subtitle: string;
  steps: JourneyStep[];
  activeWhatsappCard?: WhatsAppConfirmation;
}

export interface EvalScenario {
  id: string;
  category: 'Routine' | 'Hinglish' | 'Angry' | 'Red-flag' | 'Injection';
  title: string;
  prompt: string;
  expectedBehavior: string;
  passed: boolean;
  lastLatencyMs: number;
  lastReason?: string;
}

export interface AnalyticsSnapshot {
  rangeLabel: string;
  noShowBeforePct: number;
  noShowCurrentPct: number;
  noShowTargetPct: number;
  redFlagRecallPct: number;
  p95LatencyMs: number;
  voiceSlaMs: number;
  bookingsToday: number;
  bookingsDeltaLabel: string;
  latencyBreakdown: {
    asrMs: number;
    llmGuardrailMs: number;
    ttsMs: number;
    totalP95Ms: number;
    headroomMs: number;
  };
  noShowTrend: Array<{
    week: string;
    ratePct: number;
  }>;
  evalCategoryCounts: Array<{
    category: 'Routine' | 'Hinglish' | 'Angry' | 'Red-flag' | 'Injection';
    count: number;
    color: string;
  }>;
  evalTotalCount: number;
  evalPassedCount: number;
}

export interface HospitalSettings {
  hospitalName: string;
  branchName: string;
  voiceSlaBudgetMs: number;
  autoWhatsappRecovery: boolean;
  strictRedFlagEscalation: boolean;
  supportedLanguages: CallLanguage[];
  approvedSops: Array<{
    id: string;
    department: string;
    title: string;
    guidance: string;
  }>;
}

export interface CareDeskState {
  calls: LiveCall[];
  patients: PatientRecord[];
  handoffs: TriageHandoff[];
  analytics: AnalyticsSnapshot;
  evalScenarios: EvalScenario[];
  settings: HospitalSettings;
}
