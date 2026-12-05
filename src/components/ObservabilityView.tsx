import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, ShieldAlert } from 'lucide-react';
import type { CallRecord, OverviewMetrics } from '../../shared/types.ts';

interface ObservabilityViewProps {
  metrics: OverviewMetrics;
  calls: CallRecord[];
}

export const ObservabilityView: React.FC<ObservabilityViewProps> = ({ metrics, calls }) => {
  const [filter, setFilter] = useState<'all' | 'resolved' | 'escalated' | 'failed'>('all');
  const [expandedCallId, setExpandedCallId] = useState<string | null>(calls[0]?.id ?? null);

  const filteredCalls = calls.filter((c) => (filter === 'all' ? true : c.outcome === filter));
  const cpsrcInr = (metrics.costPerResolvedCallUsd * 85).toFixed(2);

  return (
    <div className="space-y-6">
      {/* Headline 4-Column KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#142d42] bg-[#071320] p-5">
          <p className="text-xs font-medium text-slate-400">Cost / Successfully Resolved Call</p>
          <p className="mt-1.5 font-mono tabular-nums text-2xl font-semibold text-white">
            ${metrics.costPerResolvedCallUsd.toFixed(4)}
          </p>
          <p className="mt-1 font-mono tabular-nums text-xs text-slate-400">
            ₹{cpsrcInr} INR · {metrics.estimatedSavingsPercent}% cache & routing savings
          </p>
        </div>

        <div className="rounded-2xl border border-[#142d42] bg-[#071320] p-5">
          <p className="text-xs font-medium text-slate-400">Task Completion Rate</p>
          <p className="mt-1.5 font-mono tabular-nums text-2xl font-semibold text-white">
            {metrics.taskCompletionRate}%
          </p>
          <p className="mt-1 font-mono tabular-nums text-xs text-slate-400">
            {metrics.resolvedCalls} resolved · {metrics.escalatedCalls} escalated
          </p>
        </div>

        <div className="rounded-2xl border border-[#142d42] bg-[#071320] p-5">
          <p className="text-xs font-medium text-slate-400">P95 Turn Latency</p>
          <p className="mt-1.5 font-mono tabular-nums text-2xl font-semibold text-white">
            {metrics.p95TurnLatencyMs} ms
          </p>
          <p className="mt-1 font-mono tabular-nums text-xs text-slate-400">
            P50: {metrics.p50TurnLatencyMs} ms · Target ≤ 2,000 ms
          </p>
        </div>

        <div className="rounded-2xl border border-[#142d42] bg-[#071320] p-5">
          <p className="text-xs font-medium text-slate-400">Safety & Hallucinations</p>
          <p className="mt-1.5 font-mono tabular-nums text-2xl font-semibold text-[#14f1d9]">
            {metrics.falseBookingConfirmations} false bookings
          </p>
          <p className="mt-1 font-mono tabular-nums text-xs text-slate-400">
            {metrics.unsupportedHallucinationRate}% hallucination · {metrics.transferSuccessRate}% handoff rate
          </p>
        </div>
      </div>

      {/* Cost & Routing Breakdown */}
      <div className="rounded-2xl border border-[#142d42] bg-[#071320] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-white">Cost Efficiency & Model Routing Architecture</h3>
            <p className="mt-0.5 text-xs text-slate-400">
              Balances real-time Gemini 4 Live audio, Flash-Lite fast KB turns, and Gemini 4 Hydrogen workflow reasoning.
            </p>
          </div>
          <span className="font-mono tabular-nums text-xs text-[#14f1d9]">
            Total Tracked Spend: ${metrics.totalSpendUsd.toFixed(5)}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 border-t border-[#12263a] pt-4 sm:grid-cols-3 text-xs">
          <div>
            <p className="font-semibold text-white">Tier 1 · Streaming Voice</p>
            <p className="mt-0.5 font-mono text-[#14f1d9]">gemini-4-live (Minimal Thinking)</p>
            <p className="mt-1 text-slate-400">16kHz PCM in / 24kHz PCM out with instant barge-in cancellation.</p>
          </div>
          <div>
            <p className="font-semibold text-white">Tier 2 · Routine KB Turns</p>
            <p className="mt-0.5 font-mono text-[#14f1d9]">gemini-3.1-flash-lite</p>
            <p className="mt-1 text-slate-400">Routes hours, address, and pricing queries at 50% lower token cost.</p>
          </div>
          <div>
            <p className="font-semibold text-white">Tier 3 · Tool & Gap Reasoning</p>
            <p className="mt-0.5 font-mono text-[#14f1d9]">gemini-4-hydrogen (Prompt Cached)</p>
            <p className="mt-1 text-slate-400">Handles multi-step verification, conflict recovery, and self-improvement.</p>
          </div>
        </div>
      </div>

      {/* Call Logs & Trace Inspector */}
      <div className="rounded-2xl border border-[#142d42] bg-[#071320] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#12263a] px-5 py-4">
          <h3 className="text-sm font-semibold text-white">Call Transcripts & Verification Logs ({filteredCalls.length})</h3>
          <div className="flex items-center gap-1 rounded-lg border border-[#12263a] bg-[#040c14] p-1">
            {(['all', 'resolved', 'escalated', 'failed'] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setFilter(tab)}
                className={`rounded-md px-3 py-1 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                  filter === tab ? 'bg-[#14f1d9] text-[#031819] font-semibold' : 'text-slate-400 hover:text-white'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-[#12263a]">
          {filteredCalls.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-slate-400">
              No call logs recorded for your signed-in account yet. Start a voice/text call or run a scenario demo to populate telemetry.
            </div>
          ) : (
            filteredCalls.map((call) => {
              const expanded = expandedCallId === call.id;
              return (
                <div key={call.id}>
                  <button
                    onClick={() => setExpandedCallId(expanded ? null : call.id)}
                    className="flex w-full flex-wrap items-center justify-between gap-4 px-5 py-3 text-left hover:bg-[#0a1a2a]"
                  >
                    <div className="flex items-center gap-3 min-w-[260px]">
                      {expanded ? (
                        <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
                      )}
                      <div>
                        <p className="text-sm font-medium text-white">
                          {call.scenarioName || call.callerName || 'Voice Call'}
                        </p>
                        <p className="text-xs text-slate-400">
                          <span className="font-mono">{call.id}</span>
                          <span aria-hidden="true"> · </span>
                          <span>{call.channel}</span>
                          <span aria-hidden="true"> · </span>
                          <span className="font-mono">{call.configVersion}</span>
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-5 text-xs">
                      <span className="font-mono tabular-nums text-slate-300">
                        P95 {call.p95LatencyMs} ms
                      </span>
                      <span className="font-mono tabular-nums text-slate-300">
                        ${call.totalCostUsd.toFixed(5)}
                      </span>
                      <span className="inline-flex items-center gap-1 font-medium">
                        {call.verificationStatus === 'verified' ? (
                          <span className="inline-flex items-center gap-1 text-[#14f1d9]">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Verified
                          </span>
                        ) : call.verificationStatus === 'blocked' ? (
                          <span className="inline-flex items-center gap-1 text-red-400">
                            <ShieldAlert className="h-3.5 w-3.5" />
                            Blocked
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-400">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            {call.verificationStatus}
                          </span>
                        )}
                      </span>
                    </div>
                  </button>

                  {expanded && (
                    <div className="border-t border-[#12263a] bg-[#040c14] px-5 py-4 space-y-4">
                      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
                        <span>{call.summary}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          Tokens: {call.inputTokens} in ({call.cachedTokens} cached) / {call.outputTokens} out
                        </span>
                      </div>

                      <div className="space-y-1.5">
                        <p className="text-xs font-semibold text-slate-300">Transcript</p>
                        {call.transcript.map((t) => (
                          <div key={t.id} className="rounded-xl border border-[#142d42] bg-[#071320] px-3 py-2 text-xs">
                            <span className="font-semibold text-[#14f1d9]">
                              {t.role === 'caller' ? 'Caller: ' : 'BOLO AI: '}
                            </span>
                            <span className="text-slate-200">{t.text}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
