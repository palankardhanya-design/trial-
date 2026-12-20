import React, { useState } from 'react';
import {
  AlertTriangle,
  Phone,
  PhoneOff,
  CheckCircle2,
  ShieldAlert,
} from 'lucide-react';
import type { LiveCall, TriageHandoff } from '../types/caredesk';

interface HandoffsViewProps {
  handoffs: TriageHandoff[];
  calls: LiveCall[];
  onAcceptHandoff: (handoffId: string) => Promise<void>;
  onCallbackHandoff: (handoffId: string) => Promise<void>;
  onTakeoverCall: (callId: string) => Promise<void>;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60)
    .toString()
    .padStart(2, '0');
  const s = (sec % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

export const HandoffsView: React.FC<HandoffsViewProps> = ({
  handoffs,
  calls,
  onAcceptHandoff,
  onCallbackHandoff,
  onTakeoverCall,
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);
  const activeHandoff = handoffs[0];
  const matchedCall = calls.find((c) => c.id === activeHandoff?.callId) ?? calls.find((c) => c.safetyStatus === 'red_flag') ?? calls[0];

  if (!activeHandoff || !matchedCall) {
    return (
      <div className="flex flex-col h-full">
        <header className="px-6 py-4 border-b border-[#1E293B] bg-[#0D1219]">
          <h1 className="font-display text-base font-semibold text-[#F1F5F9]">
            Triage Escalation &amp; Handoffs
          </h1>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Real-time red-flag emergency handoffs from CareDesk AI to Nursing Desk
          </p>
        </header>
        <div className="flex-1 flex items-center justify-center p-8">
          <div className="max-w-md text-center space-y-2 rounded-xl bg-[#111720] border border-[#1E293B] p-6">
            <CheckCircle2 className="w-8 h-8 text-[#34D399] mx-auto" />
            <div className="font-display text-sm font-semibold text-[#F1F5F9]">
              All Triage Handoffs Cleared
            </div>
            <p className="text-xs text-[#94A3B8]">
              No pending ESI Level 1 escalations. Any red-flag cue detected on Live Calls will immediately appear here.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const handleAccept = async () => {
    setBusyId('accept');
    try {
      await onAcceptHandoff(activeHandoff.id);
    } finally {
      setBusyId(null);
    }
  };

  const handleCallback = async () => {
    setBusyId('callback');
    try {
      await onCallbackHandoff(activeHandoff.id);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex flex-col h-full">
      {/* Top Bar */}
      <header className="px-6 py-3.5 border-b border-[#1E293B] bg-[#0D1219] flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="font-display text-base font-semibold text-[#F1F5F9] whitespace-nowrap">
            Live Call Console
          </h1>
          <span className="text-[#475569]">·</span>
          <span className="text-xs font-medium text-[#FCA5A5] bg-[#2A1215] border border-[#EF4444]/40 px-2.5 py-1 rounded-md whitespace-nowrap">
            Triage Escalation
          </span>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="font-mono-tabular text-xs bg-[#161215] border border-[#EF4444]/35 px-3 py-1.5 rounded-lg text-[#CBD5E1]">
            Guardrail <span className="text-[#FCA5A5] font-semibold">Rule hit {activeHandoff.guardrailMs} ms</span>
          </div>
          <div className="font-mono-tabular text-xs text-[#E2E8F0] bg-[#121821] border border-[#1E293B] px-2.5 py-1.5 rounded-lg">
            {formatDuration(matchedCall.durationSec)}
          </div>
          <button
            type="button"
            onClick={() => void onTakeoverCall(matchedCall.id)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <PhoneOff className="w-3.5 h-3.5" />
            <span>{matchedCall.takenOverByHuman ? 'Handoff accepted' : 'Accept handoff'}</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-6 space-y-5">
        {/* Red Alert Bar */}
        <div className="px-4 py-3 rounded-xl bg-[#2A1114] border border-[#EF4444]/50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs font-semibold text-[#FCA5A5]">
            <AlertTriangle className="w-4 h-4 text-[#EF4444] shrink-0" />
            <span>{activeHandoff.ruleHitLabel}</span>
          </div>
          <div className="text-xs text-[#FDA4AF]">
            AI booking paused <span className="mx-1">·</span>{' '}
            {activeHandoff.status === 'accepted'
              ? `Picked up at ${activeHandoff.acceptedAt}`
              : 'Immediate escalation active'}
          </div>
        </div>

        {/* 2-Column Split: Live Transcript + Warm Handoff Card */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Live Transcript */}
          <section className="lg:col-span-6 rounded-xl bg-[#111720] border border-[#1E293B] flex flex-col">
            <div className="px-5 py-3.5 border-b border-[#1E293B] flex items-center justify-between gap-3">
              <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                Live Transcript — {matchedCall.patientName}
              </h2>
              <span className="text-xs font-semibold text-[#FCA5A5] bg-[#2A1215] border border-[#EF4444]/40 px-2.5 py-0.5 rounded-md">
                {matchedCall.statusTag}
              </span>
            </div>

            <div className="p-5 space-y-4">
              {matchedCall.transcript.map((msg) => {
                const isAi = msg.speaker === 'ai';
                const isSystem = msg.speaker === 'system';

                if (isSystem) {
                  return (
                    <div
                      key={msg.id}
                      className="text-xs text-[#34D399] bg-[#0C2019] border border-[#10B981]/35 rounded-lg px-3.5 py-2.5"
                    >
                      <span className="font-semibold">{msg.speakerName}</span> ·{' '}
                      <span className="font-mono-tabular">{msg.timestamp}</span> — {msg.textOriginal}
                    </div>
                  );
                }

                return (
                  <div key={msg.id} className="space-y-1">
                    <div
                      className={`text-[11px] flex items-center gap-1.5 ${
                        msg.isRedFlagCue
                          ? 'text-[#FCA5A5]'
                          : isAi
                          ? 'text-[#5EEAD4]'
                          : 'text-[#94A3B8]'
                      }`}
                    >
                      <span className="font-medium">{msg.speakerName}</span>
                      <span>·</span>
                      <span className="font-mono-tabular">{msg.timestamp}</span>
                      {msg.isRedFlagCue && <span>· Red-Flag Cue</span>}
                    </div>
                    <div
                      className={`rounded-xl px-4 py-3 text-sm leading-relaxed border ${
                        msg.isRedFlagCue
                          ? 'bg-[#331317] border-[#EF4444]/55 text-[#FEE2E2]'
                          : isAi
                          ? 'bg-[#0E292D] border-[#14B8A6]/35 text-[#E6FFFA]'
                          : 'bg-[#171F2A] border-[#263244] text-[#E2E8F0]'
                      }`}
                    >
                      {msg.textOriginal}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Right: Warm Handoff Clinical Summary */}
          <section className="lg:col-span-6 rounded-xl bg-[#191115] border border-[#EF4444]/45 p-5 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-[#2A1215] border border-[#EF4444]/45 flex items-center justify-center text-[#EF4444] shrink-0">
                  <ShieldAlert className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                    Warm Handoff to Triage Nurse
                  </h2>
                  <p className="text-xs text-[#94A3B8] mt-0.5">
                    Auto-generated clinical summary ready for immediate pickup
                  </p>
                </div>
              </div>
              <span className="font-mono-tabular text-[11px] font-semibold tracking-wider text-[#FCA5A5] bg-[#2A1215] border border-[#EF4444]/40 px-2 py-0.5 rounded uppercase shrink-0">
                {activeHandoff.status === 'accepted' ? 'ACCEPTED' : 'CRITICAL'}
              </span>
            </div>

            <div className="rounded-lg bg-[#10131A] border border-[#262936] p-4 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <div className="text-[11px] text-[#64748B]">Patient Name</div>
                  <div className="text-sm font-semibold text-[#F1F5F9] mt-0.5">
                    {activeHandoff.patientName}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#64748B]">Age</div>
                  <div className="font-mono-tabular text-sm font-semibold text-[#F1F5F9] mt-0.5">
                    {activeHandoff.age} yrs
                  </div>
                </div>
              </div>

              <div>
                <div className="text-[11px] text-[#64748B]">Primary Symptom</div>
                <div className="text-sm font-medium text-[#F1F5F9] mt-0.5">
                  {activeHandoff.primarySymptom}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <div className="text-[11px] text-[#64748B]">Urgency Level</div>
                  <div className="text-xs font-semibold text-[#F87171] mt-0.5">
                    {activeHandoff.urgencyLevel}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#64748B]">Language</div>
                  <div className="text-xs font-medium text-[#F1F5F9] mt-0.5">
                    {activeHandoff.language}
                  </div>
                </div>
              </div>

              <div>
                <div className="text-[11px] text-[#64748B]">Suggested Department</div>
                <div className="text-sm font-semibold text-[#38BDF8] mt-0.5">
                  {activeHandoff.suggestedDepartment}
                </div>
              </div>
            </div>

            {activeHandoff.status === 'accepted' ? (
              <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-lg bg-[#0C2019] border border-[#10B981]/40 text-xs text-[#34D399]">
                <span className="font-semibold">
                  Handoff accepted by {activeHandoff.acceptedBy}
                </span>
                <span className="font-mono-tabular">{activeHandoff.acceptedAt}</span>
              </div>
            ) : (
              <div className="flex items-center justify-end gap-3">
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => void handleCallback()}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#161E29] hover:bg-[#1E293B] border border-[#334155] text-xs font-semibold text-[#E2E8F0] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>
                    {activeHandoff.status === 'callback_initiated'
                      ? 'Callback Bridged'
                      : busyId === 'callback'
                      ? 'Bridging...'
                      : 'Call back patient'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => void handleAccept()}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{busyId === 'accept' ? 'Accepting...' : 'Accept handoff'}</span>
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
