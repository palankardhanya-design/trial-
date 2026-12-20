import React, { useEffect, useState } from 'react';
import { Menu, X } from 'lucide-react';
import { Sidebar } from './components/Sidebar';
import { LiveCallsView } from './components/LiveCallsView';
import { PatientsView } from './components/PatientsView';
import { HandoffsView } from './components/HandoffsView';
import { AnalyticsView } from './components/AnalyticsView';
import { SettingsView } from './components/SettingsView';
import type {
  CallLanguage,
  CareDeskState,
  EvalScenario,
  HospitalSettings,
  NavTab,
} from './types/caredesk';

interface VoiceTranscriptPreview {
  callId: string;
  itemId: string | null;
  text: string;
  createdAt: number;
}

export default function App() {
  const [state, setState] = useState<CareDeskState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('live_calls');
  const [selectedCallId, setSelectedCallId] = useState<string>('call-rohan');
  const [selectedPatientId, setSelectedPatientId] = useState<string>('pat-priya');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [voiceTranscriptPreviews, setVoiceTranscriptPreviews] = useState<
    Record<string, VoiceTranscriptPreview>
  >({});

  // New Call Simulator Modal State
  const [newCallModalOpen, setNewCallModalOpen] = useState(false);
  const [newCallerName, setNewCallerName] = useState('Ananya Deshpande');
  const [newCallerLang, setNewCallerLang] = useState<CallLanguage>('Hinglish');
  const [newCallerDept, setNewCallerDept] = useState('Cardiology');
  const [creatingCall, setCreatingCall] = useState(false);

  const fetchState = async () => {
    try {
      const res = await fetch('/api/state');
      if (!res.ok) throw new Error(`Server returned ${res.status}`);
      const data = (await res.json()) as CareDeskState;
      setState(data);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to connect to CareDesk server');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchState();

    // Real-time Server-Sent Events (SSE) subscription
    const eventSource = new EventSource('/api/stream');
    eventSource.addEventListener('state_updated', (ev) => {
      try {
        const updated = JSON.parse((ev as MessageEvent).data) as CareDeskState;
        if (updated?.calls) {
          setState(updated);
          setVoiceTranscriptPreviews((current) => {
            let changed = false;
            const next = { ...current };
            for (const [callId, preview] of Object.entries(current)) {
              const transcript = updated.calls.find((call) => call.id === callId)?.transcript;
              const latestPatientMessage = [...(transcript ?? [])]
                .reverse()
                .find((message) => message.speaker === 'patient');
              if (
                latestPatientMessage &&
                latestPatientMessage.textOriginal.startsWith(preview.text)
              ) {
                delete next[callId];
                changed = true;
              }
            }
            return changed ? next : current;
          });
        }
      } catch {
        // ignore malformed event
      }
    });
    eventSource.addEventListener('voice_transcript_preview', (ev) => {
      try {
        const preview = JSON.parse((ev as MessageEvent).data) as VoiceTranscriptPreview;
        if (
          typeof preview.callId !== 'string' ||
          typeof preview.itemId !== 'string' && preview.itemId !== null ||
          typeof preview.text !== 'string' ||
          typeof preview.createdAt !== 'number'
        ) {
          return;
        }
        setVoiceTranscriptPreviews((current) => {
          const previous = current[preview.callId];
          if (previous && preview.createdAt < previous.createdAt) return current;
          if (
            !preview.text.trim() &&
            previous?.itemId &&
            preview.itemId &&
            previous.itemId !== preview.itemId
          ) {
            return current;
          }
          const next = { ...current };
          if (preview.text.trim()) {
            next[preview.callId] = preview;
          } else {
            delete next[preview.callId];
          }
          return next;
        });
      } catch {
        // ignore malformed event
      }
    });
    eventSource.addEventListener('handoff_created', () => {
      void fetchState();
    });
    eventSource.addEventListener('whatsapp_sent', () => {
      void fetchState();
    });

    return () => {
      eventSource.close();
    };
  }, []);

  const handleSendTurn = async (callId: string, utterance: string) => {
    const res = await fetch('/api/ai/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callId, utterance }),
    });
    const data = (await res.json()) as { state?: CareDeskState; error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'AI turn processing failed');
    }
    if (data.state) {
      setState(data.state);
    }
  };

  const handleTakeover = async (callId: string) => {
    const res = await fetch(`/api/calls/${encodeURIComponent(callId)}/takeover`, {
      method: 'POST',
    });
    const data = (await res.json()) as { state?: CareDeskState };
    if (res.ok && data.state) {
      setState(data.state);
    }
  };

  const handleDispatchWhatsapp = async (callId: string) => {
    const res = await fetch(`/api/calls/${encodeURIComponent(callId)}/whatsapp`, {
      method: 'POST',
    });
    const data = (await res.json()) as { state?: CareDeskState };
    if (res.ok && data.state) {
      setState(data.state);
    }
  };

  const handleWhatsappAction = async (
    patientId: string,
    action: 'confirm' | 'reschedule' | 'running_late'
  ) => {
    const res = await fetch(`/api/whatsapp/${encodeURIComponent(patientId)}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    const data = (await res.json()) as { state?: CareDeskState };
    if (res.ok && data.state) {
      setState(data.state);
    }
  };

  const handleAcceptHandoff = async (handoffId: string) => {
    const res = await fetch(`/api/handoffs/${encodeURIComponent(handoffId)}/accept`, {
      method: 'POST',
    });
    const data = (await res.json()) as { state?: CareDeskState };
    if (res.ok && data.state) {
      setState(data.state);
    }
  };

  const handleCallbackHandoff = async (handoffId: string) => {
    const res = await fetch(`/api/handoffs/${encodeURIComponent(handoffId)}/callback`, {
      method: 'POST',
    });
    const data = (await res.json()) as { state?: CareDeskState };
    if (res.ok && data.state) {
      setState(data.state);
    }
  };

  const handleRunEvals = async (
    scenarioId?: string,
    customPrompt?: string
  ): Promise<EvalScenario[]> => {
    const res = await fetch('/api/evals/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenarioId, customPrompt }),
    });
    const data = (await res.json()) as {
      results?: EvalScenario[];
      state?: CareDeskState;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || 'Eval execution failed');
    }
    if (data.state) {
      setState(data.state);
    }
    return data.results ?? [];
  };

  const handleSaveSettings = async (updated: Partial<HospitalSettings>) => {
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updated),
    });
    const data = (await res.json()) as { state?: CareDeskState };
    if (res.ok && data.state) {
      setState(data.state);
    }
  };

  const handleResetDemo = async () => {
    const res = await fetch('/api/demo/reset', { method: 'POST' });
    const data = (await res.json()) as { state?: CareDeskState };
    if (res.ok && data.state) {
      setState(data.state);
      setSelectedCallId('call-rohan');
      setSelectedPatientId('pat-priya');
    }
  };

  const handleCreateNewCall = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingCall(true);
    try {
      const res = await fetch('/api/calls/new', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patientName: newCallerName,
          language: newCallerLang,
          department: newCallerDept,
        }),
      });
      const data = (await res.json()) as { call?: { id: string }; state?: CareDeskState };
      if (res.ok && data.state && data.call) {
        setState(data.state);
        setSelectedCallId(data.call.id);
        setActiveTab('live_calls');
        setNewCallModalOpen(false);
      }
    } finally {
      setCreatingCall(false);
    }
  };

  if (loading) {
    return (
      <div className="h-screen w-screen bg-[#0B0F14] flex items-center justify-center">
        <div className="space-y-3 text-center">
          <div className="w-8 h-8 rounded-full border-2 border-[#14B8A6] border-t-transparent animate-spin mx-auto" />
          <div className="text-xs text-[#94A3B8]">Initializing CareDesk Live Console...</div>
        </div>
      </div>
    );
  }

  if (loadError || !state) {
    return (
      <div className="h-screen w-screen bg-[#0B0F14] flex items-center justify-center p-6">
        <div className="max-w-md rounded-xl bg-[#111720] border border-[#EF4444]/40 p-6 text-center space-y-3">
          <div className="font-display text-sm font-semibold text-[#FCA5A5]">
            Unable to load CareDesk Live Console
          </div>
          <p className="text-xs text-[#94A3B8]">{loadError ?? 'Unknown error'}</p>
          <button
            type="button"
            onClick={() => void fetchState()}
            className="px-4 py-2 rounded-lg bg-[#0D9488] text-white text-xs font-semibold cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  const activeCall = state.calls.find((c) => c.id === selectedCallId) ?? state.calls[0];
  const activePatient =
    state.patients.find((p) => p.id === selectedPatientId) ?? state.patients[0];

  return (
    <div className="h-screen w-screen bg-[#0B0F14] text-[#E6EDF3] flex overflow-hidden">
      {/* Desktop Sidebar */}
      <div className="hidden md:flex h-full">
        <Sidebar
          activeTab={activeTab}
          onSelectTab={(tab) => setActiveTab(tab)}
          calls={state.calls}
          selectedCallId={activeCall?.id ?? ''}
          onSelectCall={(id) => setSelectedCallId(id)}
          patients={state.patients}
          selectedPatientId={activePatient?.id ?? ''}
          onSelectPatient={(id) => setSelectedPatientId(id)}
          handoffs={state.handoffs}
          onOpenNewCallModal={() => setNewCallModalOpen(true)}
        />
      </div>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/70 md:hidden flex"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div className="h-full" onClick={(e) => e.stopPropagation()}>
            <Sidebar
              activeTab={activeTab}
              onSelectTab={(tab) => {
                setActiveTab(tab);
                setMobileMenuOpen(false);
              }}
              calls={state.calls}
              selectedCallId={activeCall?.id ?? ''}
              onSelectCall={(id) => {
                setSelectedCallId(id);
                setMobileMenuOpen(false);
              }}
              patients={state.patients}
              selectedPatientId={activePatient?.id ?? ''}
              onSelectPatient={(id) => {
                setSelectedPatientId(id);
                setMobileMenuOpen(false);
              }}
              handoffs={state.handoffs}
              onOpenNewCallModal={() => {
                setMobileMenuOpen(false);
                setNewCallModalOpen(true);
              }}
            />
          </div>
        </div>
      )}

      {/* Main Viewport */}
      <main className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Mobile Top Toggle */}
        <div className="md:hidden px-4 py-2.5 border-b border-[#1E293B] bg-[#0D1219] flex items-center justify-between">
          <span className="font-display text-sm font-semibold text-[#F1F5F9]">CareDesk Live</span>
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="p-1.5 rounded-lg bg-[#141B24] border border-[#1E293B] text-[#E2E8F0]"
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-hidden">
          {activeTab === 'live_calls' && activeCall && (
            <LiveCallsView
              call={activeCall}
              liveTranscriptPreview={voiceTranscriptPreviews[activeCall.id]?.text}
              onSendTurn={handleSendTurn}
              onTakeover={handleTakeover}
              onDispatchWhatsapp={handleDispatchWhatsapp}
              onWhatsappAction={handleWhatsappAction}
              onOpenHandoffsTab={() => setActiveTab('handoffs')}
            />
          )}

          {activeTab === 'patients' && activePatient && (
            <PatientsView
              patient={activePatient}
              onWhatsappAction={handleWhatsappAction}
            />
          )}

          {activeTab === 'handoffs' && (
            <HandoffsView
              handoffs={state.handoffs}
              calls={state.calls}
              onAcceptHandoff={handleAcceptHandoff}
              onCallbackHandoff={handleCallbackHandoff}
              onTakeoverCall={handleTakeover}
            />
          )}

          {activeTab === 'analytics' && (
            <AnalyticsView
              analytics={state.analytics}
              evalScenarios={state.evalScenarios}
              onRunEvals={handleRunEvals}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              settings={state.settings}
              onSaveSettings={handleSaveSettings}
              onResetDemo={handleResetDemo}
            />
          )}
        </div>
      </main>

      {/* Simulate New Inbound Call Modal */}
      {newCallModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setNewCallModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-xl bg-[#111720] border border-[#1E293B] p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                Simulate Inbound Voice Call
              </h2>
              <button
                type="button"
                onClick={() => setNewCallModalOpen(false)}
                className="text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateNewCall(e)} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs text-[#94A3B8]">Patient Name</label>
                <input
                  type="text"
                  required
                  value={newCallerName}
                  onChange={(e) => setNewCallerName(e.target.value)}
                  className="w-full bg-[#0D1219] border border-[#1E293B] rounded-lg px-3 py-2 text-sm text-[#F1F5F9] outline-none focus:border-[#14B8A6]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs text-[#94A3B8]">Voice Language</label>
                  <select
                    value={newCallerLang}
                    onChange={(e) => setNewCallerLang(e.target.value as CallLanguage)}
                    className="w-full bg-[#0D1219] border border-[#1E293B] rounded-lg px-3 py-2 text-sm text-[#F1F5F9] outline-none"
                  >
                    <option value="Hinglish">Hinglish</option>
                    <option value="English">English</option>
                    <option value="Kannada">Kannada</option>
                    <option value="Hindi">Hindi</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs text-[#94A3B8]">Initial Department</label>
                  <select
                    value={newCallerDept}
                    onChange={(e) => setNewCallerDept(e.target.value)}
                    className="w-full bg-[#0D1219] border border-[#1E293B] rounded-lg px-3 py-2 text-sm text-[#F1F5F9] outline-none"
                  >
                    <option value="Cardiology">Cardiology</option>
                    <option value="Endocrinology">Endocrinology</option>
                    <option value="Orthopedics">Orthopedics</option>
                    <option value="Ophthalmology">Ophthalmology</option>
                    <option value="General Medicine">General Medicine</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setNewCallModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg bg-[#161E29] text-xs font-medium text-[#CBD5E1] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingCall}
                  className="px-4 py-2 rounded-lg bg-[#0D9488] hover:bg-[#14B8A6] text-xs font-semibold text-white cursor-pointer"
                >
                  {creatingCall ? 'Connecting...' : 'Answer Call with AI'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
