import React, { useState } from 'react';
import { BadgeCheck, CheckCheck, Plus, Clock } from 'lucide-react';
import type { WhatsAppConfirmation } from '../types/caredesk';

interface WhatsAppDeskCardProps {
  card: WhatsAppConfirmation;
  onAction: (patientId: string, action: 'confirm' | 'reschedule' | 'running_late') => Promise<void>;
  showLateSimulation?: boolean;
}

export const WhatsAppDeskCard: React.FC<WhatsAppDeskCardProps> = ({
  card,
  onAction,
  showLateSimulation = true,
}) => {
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const handleAction = async (action: 'confirm' | 'reschedule' | 'running_late') => {
    setBusyAction(action);
    try {
      await onAction(card.patientId, action);
    } finally {
      setBusyAction(null);
    }
  };

  const deliveryLabel = card.deliveryStatus === 'sent'
    ? 'Sent'
    : card.deliveryStatus === 'pending'
      ? 'Sending'
      : card.deliveryStatus === 'failed' || card.deliveryStatus === 'not_sent'
        ? 'Not sent'
        : card.status;

  return (
    <div className="w-full max-w-md mx-auto rounded-2xl bg-[#11181F] border border-[#1E293B] overflow-hidden shadow-2xl">
      {/* Official WhatsApp Header */}
      <div className="bg-[#0B3B2B] px-5 py-4 flex items-center justify-between border-b border-[#166534]/50">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-full bg-[#22C55E] flex items-center justify-center text-[#052E16] shrink-0">
            <Plus className="w-5 h-5 stroke-[2.5]" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-display text-sm font-semibold text-white truncate">
                {card.hospitalName}
              </span>
              <BadgeCheck className="w-4 h-4 text-[#4ADE80] shrink-0" />
            </div>
            <div className="text-xs text-[#BBF7D0]/80 truncate">Official WhatsApp Desk</div>
          </div>
        </div>
        <span className="text-xs font-medium text-[#4ADE80] bg-[#052E16]/70 border border-[#22C55E]/40 px-2.5 py-1 rounded-md whitespace-nowrap shrink-0">
          {deliveryLabel}
        </span>
      </div>

      {/* WhatsApp Message Bubble */}
      <div className="p-5 space-y-4">
        <div className="rounded-xl bg-[#161E27] border border-[#23303E] p-4 space-y-3.5">
          <div className="font-display text-sm font-semibold text-[#22C55E]">
            Appointment Confirmed
          </div>

          <p className="text-sm text-[#E2E8F0] leading-relaxed">{card.greetingLine}</p>

          <div className="rounded-lg bg-[#0F151C] border border-[#1E293B] p-3.5 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-4">
              <span className="text-[#94A3B8]">Doctor</span>
              <span className="font-medium text-[#F1F5F9] text-right">{card.doctor}</span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-[#94A3B8]">Date &amp; Time</span>
              <span className="font-mono-tabular font-medium text-[#F1F5F9] text-right">
                {card.dateTime}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-[#94A3B8]">Token</span>
              <span className="font-mono-tabular font-semibold text-[#38BDF8] text-right">
                {card.token}
              </span>
            </div>
          </div>

          <p className="text-xs text-[#94A3B8] leading-relaxed">{card.prepNote}</p>

          <div className="flex items-center justify-end gap-1.5 font-mono-tabular text-[11px] text-[#64748B]">
            <span>{card.sentAt || (card.deliveryStatus === 'pending' ? 'Sending…' : 'No delivery')}</span>
            <CheckCheck
              className={`w-3.5 h-3.5 ${card.readReceipt && card.deliveryStatus !== 'failed' && card.deliveryStatus !== 'not_sent' ? 'text-[#38BDF8]' : 'text-[#64748B]'}`}
            />
          </div>
        </div>

        {/* Interactive Patient Actions */}
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => handleAction('confirm')}
            className="px-4 py-2.5 rounded-lg bg-[#166534] hover:bg-[#15803D] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            {busyAction === 'confirm' ? 'Confirming...' : 'Confirm Visit'}
          </button>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => handleAction('reschedule')}
            className="px-4 py-2.5 rounded-lg bg-[#1E293B] hover:bg-[#334155] disabled:opacity-60 text-[#E2E8F0] text-xs font-semibold border border-[#334155] transition-colors cursor-pointer whitespace-nowrap"
          >
            {busyAction === 'reschedule' ? 'Moving slot...' : 'Reschedule'}
          </button>
        </div>

        {showLateSimulation && (
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => handleAction('running_late')}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#1C1610] hover:bg-[#2A2015] border border-[#F59E0B]/30 text-[#FBBF24] text-xs font-medium transition-colors cursor-pointer"
          >
            <Clock className="w-3.5 h-3.5" />
            <span>
              {busyAction === 'running_late'
                ? 'Triggering AI No-Show Recovery...'
                : 'Simulate "Running 20 mins late" Auto-Recovery'}
            </span>
          </button>
        )}
      </div>
    </div>
  );
};
