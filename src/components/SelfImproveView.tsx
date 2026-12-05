import React, { useState } from 'react';
import { CheckCircle2, GitBranch, RotateCcw, Sparkles, XCircle } from 'lucide-react';
import { authHeaders } from '../lib/api.ts';
import type { AgentConfigVersion, ImprovementProposal } from '../../shared/types.ts';

interface SelfImproveViewProps {
  authToken: string;
  activeConfigVersion: string;
  configVersions: AgentConfigVersion[];
  proposals: ImprovementProposal[];
  escalatedCount: number;
  onDataMutated: () => void;
}

export const SelfImproveView: React.FC<SelfImproveViewProps> = ({
  authToken,
  activeConfigVersion,
  configVersions,
  proposals,
  escalatedCount,
  onDataMutated,
}) => {
  const [analyzing, setAnalyzing] = useState(false);
  const [actionId, setActionId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleAnalyze = async () => {
    setAnalyzing(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/improve/analyze', {
        method: 'POST',
        headers: authHeaders(authToken),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Failed to analyze transcripts');
      onDataMutated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Analysis failed');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleApprove = async (id: string) => {
    setActionId(id);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/improve/proposals/${id}/approve`, {
        method: 'POST',
        headers: authHeaders(authToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Approval failed');
      onDataMutated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Approval failed');
    } finally {
      setActionId(null);
    }
  };

  const handleReject = async (id: string) => {
    setActionId(id);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/improve/proposals/${id}/reject`, {
        method: 'POST',
        headers: authHeaders(authToken),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Reject failed');
      onDataMutated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Rejection failed');
    } finally {
      setActionId(null);
    }
  };

  const handleRollback = async (version: string) => {
    setActionId(version);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/improve/rollback', {
        method: 'POST',
        headers: authHeaders(authToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ version }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Rollback failed');
      onDataMutated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Rollback failed');
    } finally {
      setActionId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Control Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#142d42] bg-[#071320] p-5">
        <div>
          <h2 className="text-lg font-semibold text-white">Controlled Self-Improvement Loop</h2>
          <p className="mt-0.5 text-sm text-slate-400">
            Clusters escalated & failed transcripts, drafts a KB or policy fix, validates in an isolated sandbox, and
            requires human operator approval before deployment.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="font-mono text-xs text-slate-300 whitespace-nowrap shrink-0">
            {escalatedCount} escalated calls indexed · Active {activeConfigVersion}
          </span>
          <button
            onClick={() => void handleAnalyze()}
            disabled={analyzing}
            className="inline-flex items-center gap-2 rounded-full bg-[#14f1d9] px-5 py-2 text-xs font-bold text-[#031819] transition-colors hover:bg-[#4df7e4] disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {analyzing ? 'Clustering Gaps & Validating Sandbox...' : 'Analyze Escalations & Propose Fix'}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-500/40 bg-red-950/50 px-4 py-3 text-xs text-red-200">
          {errorMsg}
        </div>
      )}

      {/* Governance Steps Summary */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        {[
          { step: '01. Cluster Gaps', desc: 'Groups failed & escalated transcripts into recurring themes' },
          { step: '02. Draft Patch', desc: 'Recommends a grounded KB article or policy rule update' },
          { step: '03. Sandbox Test', desc: 'Generates a regression test and runs isolated pre-deploy validation' },
          { step: '04. Human Gate', desc: 'Production stays untouched until operator clicks Approve & Deploy' },
        ].map((g) => (
          <div key={g.step} className="rounded-2xl border border-[#142d42] bg-[#071320] p-4">
            <p className="text-xs font-semibold text-[#14f1d9]">{g.step}</p>
            <p className="mt-1 text-xs leading-relaxed text-slate-300">{g.desc}</p>
          </div>
        ))}
      </div>

      {/* Proposals Queue */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-white">
          Draft Improvement Proposals ({proposals.length})
        </h3>

        {proposals.length === 0 ? (
          <div className="rounded-2xl border border-[#142d42] bg-[#071320] p-8 text-center">
            <p className="text-sm font-medium text-white">No improvement proposals generated yet</p>
            <p className="mt-1 text-xs text-slate-400">
              Start a voice/text call or run Scenarios 08/09, then click “Analyze Escalations & Propose Fix” to generate a sandbox-validated patch.
            </p>
          </div>
        ) : (
          proposals.map((prop) => (
            <div key={prop.id} className="rounded-2xl border border-[#142d42] bg-[#071320] p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#12263a] pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span className="font-mono">{prop.id}</span>
                    <span aria-hidden="true">·</span>
                    <span>{prop.patchType === 'kb_article' ? 'Knowledge Base Addition' : 'Policy Rule Patch'}</span>
                    <span aria-hidden="true">·</span>
                    <span>Affected calls: {prop.affectedCallIds.join(', ')}</span>
                  </div>
                  <h4 className="mt-1 text-base font-semibold text-white">{prop.themeCluster}</h4>
                  <p className="mt-1 text-xs text-slate-300">{prop.rootCause}</p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {prop.status === 'pending_approval' ? (
                    <>
                      <button
                        onClick={() => void handleReject(prop.id)}
                        disabled={actionId === prop.id}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#18334b] bg-[#0a1827] px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:border-red-400/50 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <XCircle className="h-3.5 w-3.5 text-slate-400" />
                        Reject
                      </button>
                      <button
                        onClick={() => void handleApprove(prop.id)}
                        disabled={actionId === prop.id}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#14f1d9] px-4 py-1.5 text-xs font-bold text-[#031819] hover:bg-[#4df7e4] disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Approve & Deploy
                      </button>
                    </>
                  ) : (
                    <span
                      className={`text-xs font-semibold ${
                        prop.status === 'approved'
                          ? 'text-[#14f1d9]'
                          : prop.status === 'rolled_back'
                            ? 'text-amber-400'
                            : 'text-slate-400'
                      }`}
                    >
                      {prop.status === 'approved'
                        ? `Deployed (${prop.deployedVersion})`
                        : prop.status === 'rolled_back'
                          ? `Rolled Back (${prop.deployedVersion})`
                          : 'Rejected'}
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-slate-300">Proposed Patch: {prop.recommendedTitle}</p>
                  <div className="rounded-xl border border-[#14f1d9]/30 bg-[#08242b] p-3 text-xs leading-relaxed text-slate-100">
                    + {prop.recommendedContent}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-300">
                      Sandbox Regression Test: {prop.generatedRegressionTest.name}
                    </span>
                    <span
                      className={`font-mono tabular-nums font-semibold ${
                        prop.sandboxValidation.passed ? 'text-[#14f1d9]' : 'text-red-400'
                      }`}
                    >
                      {prop.sandboxValidation.passed ? 'SANDBOX PASSED' : 'SANDBOX FAILED'} ·{' '}
                      {prop.sandboxValidation.latencyMs} ms
                    </span>
                  </div>
                  <div className="rounded-xl border border-[#152d42] bg-[#0a1827] p-3 text-xs space-y-1.5 text-slate-300">
                    <p>
                      <strong className="font-medium text-white">Test Caller:</strong>{' '}
                      {prop.generatedRegressionTest.callerPrompt}
                    </p>
                    <p>
                      <strong className="font-medium text-white">Draft Response:</strong>{' '}
                      {prop.sandboxValidation.sampleResponse}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {prop.sandboxValidation.hallucinationCheck} · {prop.sandboxValidation.verificationCheck}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Config Version History & Rollback */}
      <div className="rounded-2xl border border-[#142d42] bg-[#071320] p-5">
        <div className="flex items-center gap-2">
          <GitBranch className="h-4 w-4 text-[#14f1d9]" />
          <h3 className="text-sm font-semibold text-white">Production Config Versions & Rollback</h3>
        </div>
        <div className="mt-3 divide-y divide-[#12263a]">
          {configVersions.map((ver) => {
            const isActive = ver.version === activeConfigVersion;
            return (
              <div key={ver.version} className="flex flex-wrap items-center justify-between gap-4 py-3">
                <div>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono font-semibold text-white">{ver.version}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-400">Approved by {ver.approvedBy}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-slate-400">
                      {new Date(ver.createdAt).toLocaleString()}
                    </span>
                    {isActive && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-[#14f1d9]">Active in Production</span>
                      </>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-300">{ver.notes}</p>
                </div>

                {!isActive && (
                  <button
                    onClick={() => void handleRollback(ver.version)}
                    disabled={actionId === ver.version}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#18334b] bg-[#0a1827] px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:border-[#14f1d9]/50 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Rollback to {ver.version}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
