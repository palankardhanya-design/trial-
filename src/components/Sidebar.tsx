import React from 'react';
import {
  PhoneCall,
  Users,
  Sparkles,
  BarChart3,
  Settings,
  Plus,
  Stethoscope,
} from 'lucide-react';
import type { LiveCall, NavTab, PatientRecord, TriageHandoff } from '../types/caredesk';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  calls: LiveCall[];
  selectedCallId: string;
  onSelectCall: (callId: string) => void;
  patients: PatientRecord[];
  selectedPatientId: string;
  onSelectPatient: (patientId: string) => void;
  handoffs: TriageHandoff[];
  onOpenNewCallModal: () => void;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60)
    .toString()
    .padStart(2, '0');
  const s = (sec % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  calls,
  selectedCallId,
  onSelectCall,
  patients,
  selectedPatientId,
  onSelectPatient,
  handoffs,
  onOpenNewCallModal,
}) => {
  const pendingHandoffs = handoffs.filter((h) => h.status === 'pending');
  const selectedPatient = patients.find((p) => p.id === selectedPatientId) ?? patients[0];

  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'live_calls', label: 'Live Calls', icon: <PhoneCall className="w-4 h-4" /> },
    { id: 'patients', label: 'Patients', icon: <Users className="w-4 h-4" /> },
    {
      id: 'handoffs',
      label: 'Handoffs',
      icon: <Sparkles className="w-4 h-4" />,
      badge: pendingHandoffs.length > 0 ? pendingHandoffs.length : undefined,
    },
    { id: 'analytics', label: 'Analytics', icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4" /> },
  ];

  // On Handoffs tab, highlight red-flag calls at top like screenshot 5
  const displayedCalls =
    activeTab === 'handoffs'
      ? [...calls].sort((a, b) => (a.safetyStatus === 'red_flag' ? -1 : b.safetyStatus === 'red_flag' ? 1 : 0))
      : calls;

  return (
    <aside className="w-64 shrink-0 bg-[#0D1219] border-r border-[#1E293B] flex flex-col h-full select-none">
      {/* Brand Lockup */}
      <div className="px-4 py-4 border-b border-[#1E293B] flex items-center gap-3">
        <div className="w-9 h-9 rounded-lg bg-[#0D2E30] border border-[#14B8A6]/40 flex items-center justify-center text-[#2DD4BF] shrink-0">
          <Stethoscope className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <div className="font-display text-sm font-semibold text-[#F1F5F9] leading-tight truncate">
            CareDesk Live
          </div>
          <div className="text-xs text-[#94A3B8] truncate">AI Receptionist</div>
        </div>
      </div>

      {/* Primary Navigation */}
      <nav className="p-3 space-y-1 border-b border-[#1E293B]" aria-label="Main navigation">
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? item.id === 'handoffs' && pendingHandoffs.length > 0
                    ? 'bg-[#2A1215] text-[#FCA5A5] border border-[#EF4444]/40'
                    : 'bg-[#0F292E] text-[#5EEAD4] border border-[#14B8A6]/35'
                  : 'text-[#94A3B8] hover:text-[#E2E8F0] hover:bg-[#141B24] border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5">
                {item.icon}
                <span>{item.label}</span>
              </span>
              {item.badge !== undefined && (
                <span className="font-mono-tabular text-[11px] font-semibold text-[#FCA5A5] bg-[#EF4444]/20 px-1.5 py-0.5 rounded">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Contextual Lower Sidebar */}
      <div className="flex-1 overflow-y-auto p-3">
        {activeTab === 'patients' ? (
          <div className="space-y-3">
            <div className="px-1 text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
              Selected Patient
            </div>
            {selectedPatient && (
              <div className="p-3 rounded-lg bg-[#121821] border border-[#1E293B] space-y-1.5">
                <div className="font-display text-sm font-semibold text-[#F1F5F9]">
                  {selectedPatient.name}
                </div>
                <div className="font-mono-tabular text-xs text-[#94A3B8]">
                  UHID: {selectedPatient.uhid} · {selectedPatient.age} yrs
                </div>
                <div className="pt-1 text-xs font-medium text-[#34D399]">
                  {selectedPatient.journeyStatusLabel}
                </div>
              </div>
            )}

            <div className="pt-2 px-1 text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
              All Patient Journeys
            </div>
            <div className="space-y-1.5">
              {patients.map((pat) => {
                const isSelected = pat.id === selectedPatient?.id;
                return (
                  <button
                    key={pat.id}
                    type="button"
                    onClick={() => onSelectPatient(pat.id)}
                    className={`w-full text-left px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#141D28] border-[#14B8A6]/40 text-[#F1F5F9]'
                        : 'bg-transparent border-transparent hover:bg-[#121821] text-[#94A3B8]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium truncate">{pat.name}</span>
                      <span className="font-mono-tabular text-[11px] text-[#64748B]">{pat.uhid}</span>
                    </div>
                    <div className="text-[11px] text-[#64748B] truncate mt-0.5">
                      {pat.languageBadge} · {pat.journeyStatusLabel}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="px-1 flex items-center justify-between">
              <span className="text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
                Active Calls
              </span>
              <div className="flex items-center gap-2">
                {pendingHandoffs.length > 0 && activeTab === 'handoffs' ? (
                  <span className="text-[11px] font-medium text-[#FCA5A5]">
                    {pendingHandoffs.length} Alert
                  </span>
                ) : (
                  <span className="font-mono-tabular text-[11px] text-[#5EEAD4]">
                    {calls.length}
                  </span>
                )}
                <button
                  type="button"
                  onClick={onOpenNewCallModal}
                  title="Simulate new inbound patient call"
                  className="p-1 rounded bg-[#141D28] hover:bg-[#1E293B] text-[#94A3B8] hover:text-[#F1F5F9] border border-[#1E293B] transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              {displayedCalls.map((call) => {
                const isSelected = call.id === selectedCallId;
                const isRedFlag = call.safetyStatus === 'red_flag';
                return (
                  <button
                    key={call.id}
                    type="button"
                    onClick={() => {
                      onSelectCall(call.id);
                      if (activeTab !== 'live_calls' && activeTab !== 'handoffs') {
                        onSelectTab(isRedFlag ? 'handoffs' : 'live_calls');
                      }
                    }}
                    className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                      isRedFlag
                        ? isSelected
                          ? 'bg-[#2A1215] border-[#EF4444]/60'
                          : 'bg-[#1D1114] border-[#EF4444]/30 hover:border-[#EF4444]/50'
                        : isSelected
                        ? 'bg-[#13222B] border-[#14B8A6]/45'
                        : 'bg-[#10161E] border-[#1E293B] hover:border-[#334155]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#F1F5F9] truncate">
                        {call.patientName}
                      </span>
                      <span
                        className={`font-mono-tabular text-[11px] shrink-0 ${
                          isRedFlag ? 'text-[#FCA5A5]' : 'text-[#5EEAD4]'
                        }`}
                      >
                        {formatDuration(call.durationSec)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-1 text-[11px]">
                      <span className="text-[#94A3B8]">{call.language}</span>
                      <span
                        className={`truncate font-medium ${
                          isRedFlag
                            ? 'text-[#F87171]'
                            : call.statusTag === 'Booked'
                            ? 'text-[#34D399]'
                            : 'text-[#94A3B8]'
                        }`}
                      >
                        {call.departmentTag}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
