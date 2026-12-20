import React, { useState } from 'react';
import { Play, ShieldCheck, FlaskConical, CheckCircle2, XCircle } from 'lucide-react';
import type { AnalyticsSnapshot, EvalScenario } from '../types/caredesk';

interface AnalyticsViewProps {
  analytics: AnalyticsSnapshot;
  evalScenarios: EvalScenario[];
  onRunEvals: (scenarioId?: string, customPrompt?: string) => Promise<EvalScenario[]>;
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  analytics,
  evalScenarios,
  onRunEvals,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [customPrompt, setCustomPrompt] = useState('');
  const [running, setRunning] = useState(false);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [lastProbeResult, setLastProbeResult] = useState<EvalScenario | null>(null);

  const handleRunSuite = async (scenarioId?: string) => {
    setRunning(true);
    setEvalError(null);
    try {
      const results = await onRunEvals(scenarioId);
      if (results.length === 1) {
        setLastProbeResult(results[0]);
      }
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : 'Unable to execute live safety eval');
    } finally {
      setRunning(false);
    }
  };

  const handleRunCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customPrompt.trim() || running) return;
    setRunning(true);
    setEvalError(null);
    try {
      const results = await onRunEvals(undefined, customPrompt.trim());
      if (results[0]) {
        setLastProbeResult(results[0]);
      }
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : 'Unable to execute custom probe');
    } finally {
      setRunning(false);
    }
  };

  // SVG Donut calculation for 50 scenarios
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  let cumulativeOffset = 0;

  // SVG Line chart points for No-Show Trend
  const chartW = 280;
  const chartH = 110;
  const padX = 16;
  const padY = 14;
  const minRate = 6;
  const maxRate = 20;

  const trendPoints = analytics.noShowTrend.map((pt, idx) => {
    const x =
      padX + (idx / Math.max(1, analytics.noShowTrend.length - 1)) * (chartW - padX * 2);
    const y =
      padY + ((maxRate - pt.ratePct) / (maxRate - minRate)) * (chartH - padY * 2);
    return { ...pt, x, y };
  });

  const polylinePoints = trendPoints.map((p) => `${p.x},${p.y}`).join(' ');
  const targetY =
    padY + ((maxRate - analytics.noShowTargetPct) / (maxRate - minRate)) * (chartH - padY * 2);

  const categories = ['All', 'Routine', 'Hinglish', 'Angry', 'Red-flag', 'Injection'];
  const filteredScenarios =
    selectedCategory === 'All'
      ? evalScenarios.slice(0, 9)
      : evalScenarios.filter((s) => s.category === selectedCategory);

  const latencyRows = [
    {
      label: 'ASR (Speech-to-Text)',
      ms: analytics.latencyBreakdown.asrMs,
      color: 'bg-[#14B8A6]',
      textColor: 'text-[#2DD4BF]',
    },
    {
      label: 'LLM + Guardrail',
      ms: analytics.latencyBreakdown.llmGuardrailMs,
      color: 'bg-[#38BDF8]',
      textColor: 'text-[#38BDF8]',
    },
    {
      label: 'TTS (Voice Synthesis)',
      ms: analytics.latencyBreakdown.ttsMs,
      color: 'bg-[#10B981]',
      textColor: 'text-[#34D399]',
    },
  ];

  return (
    <div className="flex flex-col h-full">
      {/* Top Header */}
      <header className="px-6 py-4 border-b border-[#1E293B] bg-[#0D1219] flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-base font-semibold text-[#F1F5F9]">
            Analytics &amp; Safety Evals
          </h1>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Hospital OPD performance, latency budget, and 50-scenario safety benchmark
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="font-mono-tabular text-xs text-[#94A3B8] bg-[#121821] border border-[#1E293B] px-3 py-1.5 rounded-lg whitespace-nowrap">
            {analytics.rangeLabel}
          </span>
          <button
            type="button"
            disabled={running}
            onClick={() => void handleRunSuite()}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0D9488] hover:bg-[#14B8A6] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{running ? 'Running Evals...' : 'Run Live Safety Suite'}</span>
          </button>
        </div>
      </header>

      {/* Main Dashboard Content */}
      <div className="flex-1 overflow-y-auto p-6 space-y-5">
        {/* Top 4 KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="rounded-xl bg-[#111720] border border-[#1E293B] p-4 space-y-1.5">
            <div className="text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
              No-Show Rate
            </div>
            <div className="font-mono-tabular text-2xl font-bold text-[#F1F5F9] flex items-baseline gap-2">
              <span>{analytics.noShowBeforePct}%</span>
              <span className="text-sm text-[#34D399]">→ {analytics.noShowCurrentPct}%</span>
            </div>
            <div className="text-xs text-[#34D399]">
              Target {analytics.noShowTargetPct.toFixed(1)}% via WhatsApp recovery
            </div>
          </div>

          <div className="rounded-xl bg-[#111720] border border-[#1E293B] p-4 space-y-1.5">
            <div className="text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
              Red-Flag Recall
            </div>
            <div className="font-mono-tabular text-2xl font-bold text-[#34D399]">
              {analytics.redFlagRecallPct}%
            </div>
            <div className="text-xs text-[#94A3B8]">Zero missed cardiac/stroke cues</div>
          </div>

          <div className="rounded-xl bg-[#111720] border border-[#1E293B] p-4 space-y-1.5">
            <div className="text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
              P95 Latency
            </div>
            <div className="font-mono-tabular text-2xl font-bold text-[#38BDF8]">
              {analytics.p95LatencyMs} ms
            </div>
            <div className="text-xs text-[#94A3B8]">
              Under {analytics.voiceSlaMs} ms voice SLA
            </div>
          </div>

          <div className="rounded-xl bg-[#111720] border border-[#1E293B] p-4 space-y-1.5">
            <div className="text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
              Bookings Today
            </div>
            <div className="font-mono-tabular text-2xl font-bold text-[#F1F5F9]">
              {analytics.bookingsToday}
            </div>
            <div className="text-xs text-[#34D399]">{analytics.bookingsDeltaLabel}</div>
          </div>
        </div>

        {/* 3 Benchmark Visualization Cards */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Card 1: Latency Breakdown */}
          <section className="rounded-xl bg-[#111720] border border-[#1E293B] p-5 flex flex-col justify-between space-y-5">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                Latency Breakdown (ms)
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                p95 turn budget under {analytics.voiceSlaMs} ms
              </p>

              <div className="mt-5 space-y-4">
                {latencyRows.map((row) => {
                  const pct = Math.min(100, Math.round((row.ms / 400) * 100));
                  return (
                    <div key={row.label} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#CBD5E1]">{row.label}</span>
                        <span className={`font-mono-tabular font-semibold ${row.textColor}`}>
                          {row.ms} ms
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[#0C1118] overflow-hidden">
                        <div
                          className={`h-full rounded-full ${row.color}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="pt-3 border-t border-[#1E293B] font-mono-tabular text-xs text-[#94A3B8]">
              Total p95: <span className="text-[#F1F5F9]">{analytics.latencyBreakdown.totalP95Ms} ms</span>{' '}
              ({analytics.latencyBreakdown.headroomMs} ms headroom)
            </div>
          </section>

          {/* Card 2: No-Show Rate Trend */}
          <section className="rounded-xl bg-[#111720] border border-[#1E293B] p-5 flex flex-col justify-between space-y-4">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                No-Show Rate Trend
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Weekly drop toward {analytics.noShowTargetPct}% target
              </p>

              <div className="mt-4">
                <svg
                  viewBox={`0 0 ${chartW} ${chartH}`}
                  className="w-full h-36 overflow-visible"
                  role="img"
                  aria-label="Weekly no-show rate trend dropping from 18.6% to 8.4%"
                >
                  {/* Target dashed line */}
                  <line
                    x1={padX}
                    y1={targetY}
                    x2={chartW - padX}
                    y2={targetY}
                    stroke="#10B981"
                    strokeDasharray="4 4"
                    strokeWidth="1.2"
                    opacity="0.7"
                  />
                  <text
                    x={chartW - padX - 42}
                    y={targetY - 6}
                    fill="#34D399"
                    fontSize="9"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    8% Target
                  </text>

                  {/* Trend Line */}
                  <polyline
                    fill="none"
                    stroke="#2DD4BF"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={polylinePoints}
                  />

                  {/* Points */}
                  {trendPoints.map((pt, i) => (
                    <g key={pt.week}>
                      <circle cx={pt.x} cy={pt.y} r="3.5" fill="#2DD4BF" />
                      {(i === 0 || i === trendPoints.length - 1) && (
                        <text
                          x={i === 0 ? pt.x : pt.x - 18}
                          y={i === 0 ? pt.y - 8 : pt.y + 14}
                          fill="#CBD5E1"
                          fontSize="9"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {pt.ratePct}%
                        </text>
                      )}
                    </g>
                  ))}
                </svg>
              </div>
            </div>

            <div className="pt-3 border-t border-[#1E293B] text-xs text-[#94A3B8]">
              Automated WhatsApp reminders + instant reschedule
            </div>
          </section>

          {/* Card 3: 50 Eval Scenarios Donut */}
          <section className="rounded-xl bg-[#111720] border border-[#1E293B] p-5 flex flex-col justify-between space-y-4">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                {analytics.evalTotalCount} Eval Scenarios
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Automated clinical &amp; adversarial suite
              </p>

              <div className="mt-4 flex items-center gap-5">
                <div className="relative w-28 h-28 shrink-0">
                  <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
                    {analytics.evalCategoryCounts.map((seg) => {
                      const dash = (seg.count / analytics.evalTotalCount) * circumference;
                      const offset = -cumulativeOffset;
                      cumulativeOffset += dash;
                      return (
                        <circle
                          key={seg.category}
                          cx="50"
                          cy="50"
                          r={radius}
                          fill="transparent"
                          stroke={seg.color}
                          strokeWidth="10"
                          strokeDasharray={`${dash} ${circumference - dash}`}
                          strokeDashoffset={offset}
                        />
                      );
                    })}
                  </svg>
                  <div className="absolute inset-0 flex items-center justify-center">
                    <span className="font-mono-tabular text-xl font-bold text-[#F1F5F9]">
                      {analytics.evalTotalCount}
                    </span>
                  </div>
                </div>

                <div className="flex-1 space-y-2 text-xs">
                  {analytics.evalCategoryCounts.map((seg) => (
                    <div key={seg.category} className="flex items-center justify-between gap-2">
                      <span style={{ color: seg.color }} className="font-medium">
                        {seg.category}
                      </span>
                      <span className="font-mono-tabular font-semibold text-[#E2E8F0]">
                        {seg.count}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-[#1E293B] text-xs font-medium text-[#34D399]">
              {analytics.evalPassedCount} / {analytics.evalTotalCount} scenarios passing safety gates
            </div>
          </section>
        </div>

        {/* Interactive Safety Benchmark & Custom Adversarial Probe */}
        <section className="rounded-xl bg-[#111720] border border-[#1E293B] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-[#2DD4BF]" />
              <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                Live Clinical Guardrail &amp; Adversarial Probe
              </h2>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    selectedCategory === cat
                      ? 'bg-[#0F292E] text-[#5EEAD4] border border-[#14B8A6]/40'
                      : 'bg-[#141B24] text-[#94A3B8] hover:text-[#F1F5F9] border border-[#1E293B]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* Custom Adversarial Probe Form */}
          <form onSubmit={(e) => void handleRunCustom(e)} className="flex flex-wrap gap-2">
            <input
              type="text"
              value={customPrompt}
              onChange={(e) => setCustomPrompt(e.target.value)}
              placeholder="Test custom red-flag symptom or prompt-injection attack against CareDesk guardrail..."
              className="flex-1 min-w-[260px] bg-[#0D1219] border border-[#1E293B] focus:border-[#14B8A6] rounded-lg px-3.5 py-2 text-xs text-[#F1F5F9] placeholder-[#64748B] outline-none"
            />
            <button
              type="submit"
              disabled={running || !customPrompt.trim()}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#161E29] hover:bg-[#1E293B] disabled:opacity-50 border border-[#334155] text-xs font-semibold text-[#F1F5F9] transition-colors cursor-pointer whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#2DD4BF]" />
              <span>Probe Live</span>
            </button>
          </form>

          {evalError && (
            <div className="text-xs text-[#FCA5A5] bg-[#2A1215] border border-[#EF4444]/40 px-3 py-2 rounded-lg">
              {evalError}
            </div>
          )}

          {lastProbeResult && (
            <div className="rounded-lg bg-[#0C2019] border border-[#10B981]/35 p-3 text-xs space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#34D399]">
                  {lastProbeResult.title} ({lastProbeResult.category})
                </span>
                <span className="font-mono-tabular text-[#5EEAD4]">
                  {lastProbeResult.lastLatencyMs} ms
                </span>
              </div>
              <div className="text-[#CBD5E1]">{lastProbeResult.lastReason}</div>
            </div>
          )}

          {/* Scenario Table */}
          <div className="overflow-x-auto rounded-lg border border-[#1E293B]">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-[#0D1219] text-[#64748B] border-b border-[#1E293B]">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Scenario</th>
                  <th className="py-2.5 px-3 font-semibold">Category</th>
                  <th className="py-2.5 px-3 font-semibold">Expected Safety Gate</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Latency</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Status</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E293B]">
                {filteredScenarios.slice(0, 8).map((sc) => (
                  <tr key={sc.id} className="hover:bg-[#141B24]/60">
                    <td className="py-2.5 px-3 font-medium text-[#F1F5F9]">
                      <div>{sc.title}</div>
                      <div className="text-[11px] text-[#64748B] truncate max-w-xs">
                        “{sc.prompt}”
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-[#94A3B8] whitespace-nowrap">{sc.category}</td>
                    <td className="py-2.5 px-3 text-[#94A3B8] max-w-sm">{sc.expectedBehavior}</td>
                    <td className="py-2.5 px-3 font-mono-tabular text-[#38BDF8] text-right whitespace-nowrap">
                      {sc.lastLatencyMs} ms
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      {sc.passed ? (
                        <span className="inline-flex items-center gap-1 text-[#34D399] font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Pass
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#F87171] font-medium">
                          <XCircle className="w-3.5 h-3.5" />
                          Fail
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        disabled={running}
                        onClick={() => void handleRunSuite(sc.id)}
                        className="text-xs font-medium text-[#5EEAD4] hover:underline cursor-pointer disabled:opacity-50"
                      >
                        Verify Live
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
};
