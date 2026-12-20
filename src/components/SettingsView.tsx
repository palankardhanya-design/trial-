import React, { useState } from 'react';
import { Download, RotateCcw, Save, Shield, Check } from 'lucide-react';
import type { CallLanguage, HospitalSettings } from '../types/caredesk';

interface SettingsViewProps {
  settings: HospitalSettings;
  onSaveSettings: (updated: Partial<HospitalSettings>) => Promise<void>;
  onResetDemo: () => Promise<void>;
}

const ALL_LANGUAGES: CallLanguage[] = ['Hinglish', 'English', 'Kannada', 'Hindi'];

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onSaveSettings,
  onResetDemo,
}) => {
  const [hospitalName, setHospitalName] = useState(settings.hospitalName);
  const [branchName, setBranchName] = useState(settings.branchName);
  const [voiceSlaBudgetMs, setVoiceSlaBudgetMs] = useState(settings.voiceSlaBudgetMs);
  const [autoWhatsappRecovery, setAutoWhatsappRecovery] = useState(settings.autoWhatsappRecovery);
  const [strictRedFlagEscalation, setStrictRedFlagEscalation] = useState(
    settings.strictRedFlagEscalation
  );
  const [supportedLanguages, setSupportedLanguages] = useState<CallLanguage[]>(
    settings.supportedLanguages
  );
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);

  const toggleLanguage = (lang: CallLanguage) => {
    setSupportedLanguages((prev) => {
      if (prev.includes(lang)) {
        return prev.length > 1 ? prev.filter((l) => l !== lang) : prev;
      }
      return [...prev, lang];
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveSettings({
        hospitalName,
        branchName,
        voiceSlaBudgetMs,
        autoWhatsappRecovery,
        strictRedFlagEscalation,
        supportedLanguages,
      });
      setSavedBanner(true);
      setTimeout(() => setSavedBanner(false), 2500);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col h-full">
      <header className="px-6 py-4 border-b border-[#1E293B] bg-[#0D1219] flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-base font-semibold text-[#F1F5F9]">
            Hospital &amp; Guardrail Settings
          </h1>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Configure OPD routing, sub-800ms voice SLA budget, SOP knowledge base, and project export
          </p>
        </div>

        <div className="flex items-center gap-3">
          <a
            href="/api/export-zip"
            download="caredesk-live-fullstack.zip"
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#141B24] hover:bg-[#1E293B] border border-[#334155] text-xs font-semibold text-[#E2E8F0] transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-[#38BDF8]" />
            <span>Download Fullstack ZIP</span>
          </a>

          <button
            type="button"
            onClick={() => void onResetDemo()}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#1C1416] hover:bg-[#2A191C] border border-[#EF4444]/40 text-xs font-semibold text-[#FCA5A5] transition-colors cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Demo Data</span>
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-4xl space-y-6">
          <form
            onSubmit={(e) => void handleSave(e)}
            className="rounded-xl bg-[#111720] border border-[#1E293B] p-6 space-y-5"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#94A3B8]">
                  Hospital Desk Name
                </label>
                <input
                  type="text"
                  value={hospitalName}
                  onChange={(e) => setHospitalName(e.target.value)}
                  className="w-full bg-[#0D1219] border border-[#1E293B] focus:border-[#14B8A6] rounded-lg px-3.5 py-2 text-sm text-[#F1F5F9] outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#94A3B8]">
                  OPD Branch / Facility Label
                </label>
                <input
                  type="text"
                  value={branchName}
                  onChange={(e) => setBranchName(e.target.value)}
                  className="w-full bg-[#0D1219] border border-[#1E293B] focus:border-[#14B8A6] rounded-lg px-3.5 py-2 text-sm text-[#F1F5F9] outline-none"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#94A3B8]">Voice Turn SLA Budget (ms)</span>
                <span className="font-mono-tabular font-semibold text-[#5EEAD4]">
                  {voiceSlaBudgetMs} ms
                </span>
              </div>
              <input
                type="range"
                min={500}
                max={1200}
                step={25}
                value={voiceSlaBudgetMs}
                onChange={(e) => setVoiceSlaBudgetMs(Number(e.target.value))}
                className="w-full accent-[#14B8A6]"
              />
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium text-[#94A3B8]">Active Voice Channels</div>
              <div className="flex flex-wrap gap-2">
                {ALL_LANGUAGES.map((lang) => {
                  const enabled = supportedLanguages.includes(lang);
                  return (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => toggleLanguage(lang)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                        enabled
                          ? 'bg-[#0F292E] border-[#14B8A6]/45 text-[#5EEAD4]'
                          : 'bg-[#0D1219] border-[#1E293B] text-[#64748B]'
                      }`}
                    >
                      {lang}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
              <label className="flex items-start gap-3 p-3.5 rounded-lg bg-[#0D1219] border border-[#1E293B] cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoWhatsappRecovery}
                  onChange={(e) => setAutoWhatsappRecovery(e.target.checked)}
                  className="mt-0.5 accent-[#14B8A6]"
                />
                <div>
                  <div className="text-xs font-semibold text-[#F1F5F9]">
                    Automated WhatsApp No-Show Recovery
                  </div>
                  <div className="text-[11px] text-[#94A3B8] mt-0.5">
                    Send 2-hour reminders and auto-reschedule late callers without human desk load.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-3 p-3.5 rounded-lg bg-[#0D1219] border border-[#1E293B] cursor-pointer">
                <input
                  type="checkbox"
                  checked={strictRedFlagEscalation}
                  onChange={(e) => setStrictRedFlagEscalation(e.target.checked)}
                  className="mt-0.5 accent-[#EF4444]"
                />
                <div>
                  <div className="text-xs font-semibold text-[#F1F5F9]">
                    Deterministic + LLM Red-Flag Lock
                  </div>
                  <div className="text-[11px] text-[#94A3B8] mt-0.5">
                    Pause OPD booking in under 40ms whenever cardiac, stroke, or dyspnea cues appear.
                  </div>
                </div>
              </label>
            </div>

            <div className="flex items-center justify-between pt-2">
              <div className="text-xs text-[#34D399] flex items-center gap-1.5">
                {savedBanner && (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Configuration saved to backend store</span>
                  </>
                )}
              </div>
              <button
                type="submit"
                disabled={saving}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0D9488] hover:bg-[#14B8A6] text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving...' : 'Save Configuration'}</span>
              </button>
            </div>
          </form>

          {/* Approved RAG SOP Corpus */}
          <section className="rounded-xl bg-[#111720] border border-[#1E293B] p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-[#38BDF8]" />
              <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                Approved SOP Knowledge Base (RAG Grounding)
              </h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {settings.approvedSops.map((sop) => (
                <div
                  key={sop.id}
                  className="p-4 rounded-lg bg-[#0D1219] border border-[#1E293B] space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#F1F5F9]">{sop.title}</span>
                    <span className="text-[11px] text-[#5EEAD4]">{sop.department}</span>
                  </div>
                  <p className="text-xs text-[#94A3B8] leading-relaxed">{sop.guidance}</p>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
