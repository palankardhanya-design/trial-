import React from 'react';
import {
  PhoneCall,
  MessageSquare,
  Bell,
  RefreshCw,
  CheckCircle2,
} from 'lucide-react';
import type { JourneyStep, PatientRecord } from '../types/caredesk';
import { WhatsAppDeskCard } from './WhatsAppDeskCard';

interface PatientsViewProps {
  patient: PatientRecord;
  onWhatsappAction: (
    patientId: string,
    action: 'confirm' | 'reschedule' | 'running_late'
  ) => Promise<void>;
}

function StepIcon({ type, tone }: { type: JourneyStep['iconType']; tone: JourneyStep['tone'] }) {
  const toneStyles: Record<JourneyStep['tone'], string> = {
    teal: 'bg-[#0F292E] border-[#14B8A6]/45 text-[#2DD4BF]',
    emerald: 'bg-[#0C261D] border-[#10B981]/45 text-[#34D399]',
    amber: 'bg-[#291E0E] border-[#F59E0B]/45 text-[#FBBF24]',
    sky: 'bg-[#0E2436] border-[#38BDF8]/45 text-[#38BDF8]',
  };

  const icon =
    type === 'voice' ? (
      <PhoneCall className="w-4 h-4" />
    ) : type === 'whatsapp' ? (
      <MessageSquare className="w-4 h-4" />
    ) : type === 'reminder' ? (
      <Bell className="w-4 h-4" />
    ) : type === 'recovery' ? (
      <RefreshCw className="w-4 h-4" />
    ) : (
      <CheckCircle2 className="w-4 h-4" />
    );

  return (
    <div
      className={`w-9 h-9 rounded-full border flex items-center justify-center shrink-0 ${toneStyles[tone]}`}
    >
      {icon}
    </div>
  );
}

export const PatientsView: React.FC<PatientsViewProps> = ({ patient, onWhatsappAction }) => {
  return (
    <div className="flex flex-col h-full">
      {/* Top Header */}
      <header className="px-6 py-4 border-b border-[#1E293B] bg-[#0D1219] flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-base font-semibold text-[#F1F5F9]">
            Patient Journey
          </h1>
          <p className="text-xs text-[#94A3B8] mt-0.5">{patient.subtitle}</p>
        </div>

        <div className="flex items-center gap-2.5 text-xs">
          <span className="font-medium text-[#5EEAD4] bg-[#0F292E] border border-[#14B8A6]/35 px-3 py-1 rounded-md whitespace-nowrap">
            {patient.languageBadge}
          </span>
          <span className="font-medium text-[#34D399] bg-[#0C261D] border border-[#10B981]/35 px-3 py-1 rounded-md whitespace-nowrap">
            {patient.journeyOutcomeBadge}
          </span>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-6xl mx-auto grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Timeline Column */}
          <div className={`${patient.activeWhatsappCard ? 'xl:col-span-7' : 'xl:col-span-12'} space-y-3`}>
            {patient.steps.map((step, index) => (
              <div key={step.stepNumber} className="relative flex items-start gap-4">
                {/* Vertical connector line */}
                {index < patient.steps.length - 1 && (
                  <div
                    aria-hidden="true"
                    className="absolute left-[18px] top-10 bottom-[-14px] w-px bg-[#1E293B]"
                  />
                )}

                <div className="pt-1 z-10">
                  <StepIcon type={step.iconType} tone={step.tone} />
                </div>

                <div
                  className={`flex-1 rounded-xl border p-4 space-y-1.5 ${
                    step.tone === 'amber'
                      ? 'bg-[#17130D] border-[#F59E0B]/35'
                      : 'bg-[#111720] border-[#1E293B]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                      {step.title}
                    </h2>
                    <span className="font-mono-tabular text-xs text-[#64748B]">
                      {step.timestamp}
                    </span>
                  </div>
                  <p className="text-xs text-[#94A3B8] leading-relaxed">{step.description}</p>
                </div>
              </div>
            ))}
          </div>

          {/* Interactive WhatsApp Continuity Card */}
          {patient.activeWhatsappCard && (
            <div className="xl:col-span-5">
              <div className="mb-3 text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
                Live WhatsApp Continuity Channel
              </div>
              <WhatsAppDeskCard
                card={patient.activeWhatsappCard}
                onAction={onWhatsappAction}
                showLateSimulation={true}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
