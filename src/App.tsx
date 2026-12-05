import { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  CalendarDays,
  CheckSquare,
  Globe,
  History,
  LogOut,
  Menu,
  MessageSquare,
  Mic,
  Plus,
  RotateCcw,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { ClinicWorkspaceView } from './components/ClinicWorkspaceView.tsx';
import { LiveVoiceStudio } from './components/LiveVoiceStudio.tsx';
import { LoginScreen } from './components/LoginScreen.tsx';
import { ObservabilityView } from './components/ObservabilityView.tsx';
import { SelfImproveView } from './components/SelfImproveView.tsx';
import { TestSuiteView } from './components/TestSuiteView.tsx';
import { authHeaders } from './lib/api.ts';
import type {
  ActionReceipt,
  AgentConfigVersion,
  Appointment,
  CallRecord,
  ChaosConfig,
  HandoffTicket,
  ImprovementProposal,
  KnowledgeArticle,
  OverviewMetrics,
  TaskReminder,
  TestScenarioSpec,
  TimeSlot,
  UserAccount,
  WebhookDelivery,
} from '../shared/types.ts';

type ActiveSection = 'voice' | 'tests' | 'improve' | 'observability' | 'clinic';
export type LanguageMode = 'auto' | 'en' | 'hinglish';

interface OverviewPayload {
  user: UserAccount;
  metrics: OverviewMetrics;
  chaos: ChaosConfig;
  activeConfigVersion: string;
  configVersions: AgentConfigVersion[];
  appointments: Appointment[];
  reminders: TaskReminder[];
  slots: TimeSlot[];
  knowledgeBase: KnowledgeArticle[];
  handoffs: HandoffTicket[];
  actionReceipts: ActionReceipt[];
  webhookUrl: string;
  webhookDeliveries: WebhookDelivery[];
  calls: CallRecord[];
  proposals: ImprovementProposal[];
  scenarios: TestScenarioSpec[];
}

const NAV_ITEMS: { id: ActiveSection; label: string; icon: typeof Mic }[] = [
  { id: 'voice', label: 'Voice Studio', icon: Mic },
  { id: 'clinic', label: 'Workspace & MCP', icon: CalendarDays },
  { id: 'tests', label: '10-Scenario Suite', icon: CheckSquare },
  { id: 'improve', label: 'Self-Improve Loop', icon: Sparkles },
  { id: 'observability', label: 'Cost & Telemetry', icon: BarChart3 },
];

const LANGUAGE_LABELS: Record<LanguageMode, string> = {
  auto: 'English · हिंदी · Hinglish',
  en: 'English (Focused)',
  hinglish: 'Hinglish · हिंदी',
};

export default function App() {
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);
  const [section, setSection] = useState<ActiveSection>('voice');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [newChatTrigger, setNewChatTrigger] = useState(0);
  const [selectedCallReplay, setSelectedCallReplay] = useState<CallRecord | null>(null);
  const [languageMode, setLanguageMode] = useState<LanguageMode>('auto');
  const [speakTts, setSpeakTts] = useState(true);

  const handleSignOut = useCallback(async () => {
    const tok = authToken;
    setAuthToken(null);
    setCurrentUser(null);
    setData(null);
    setLoadError(null);
    setSelectedCallReplay(null);
    setSection('voice');
    if (tok) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: authHeaders(tok),
        });
      } catch {
        // Ignore network errors on sign out
      }
    }
  }, [authToken]);

  const fetchOverview = useCallback(
    async (tokenOverride?: string) => {
      const tok = tokenOverride ?? authToken;
      if (!tok) return;
      try {
        const res = await fetch('/api/overview', {
          headers: authHeaders(tok),
        });
        if (res.status === 401) {
          setAuthToken(null);
          setCurrentUser(null);
          setData(null);
          return;
        }
        if (!res.ok) throw new Error('Unable to load BOLO AI backend state');
        const json = (await res.json()) as OverviewPayload;
        setData(json);
        setCurrentUser(json.user);
        setLoadError(null);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Connection error');
      } finally {
        setLoading(false);
      }
    },
    [authToken],
  );

  useEffect(() => {
    if (authToken) {
      setLoading(true);
      void fetchOverview(authToken);
    }
  }, [authToken, fetchOverview]);

  if (!authToken || !currentUser) {
    return (
      <LoginScreen
        onAuthenticated={(token, user) => {
          setData(null);
          setSelectedCallReplay(null);
          setLoading(true);
          setAuthToken(token);
          setCurrentUser(user);
        }}
      />
    );
  }

  const handleToggleChaos = async (key: keyof ChaosConfig) => {
    if (!data) return;
    const nextVal = !data.chaos[key];
    const res = await fetch('/api/chaos', {
      method: 'POST',
      headers: authHeaders(authToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ [key]: nextVal }),
    });
    if (res.ok) {
      await fetchOverview();
    }
  };

  const handleResetDemo = async () => {
    await fetch('/api/reset-demo', {
      method: 'POST',
      headers: authHeaders(authToken),
    });
    setSelectedCallReplay(null);
    setNewChatTrigger((n) => n + 1);
    await fetchOverview();
  };

  const cycleLanguage = () => {
    setLanguageMode((prev) => (prev === 'auto' ? 'hinglish' : prev === 'hinglish' ? 'en' : 'auto'));
  };

  const currentNav = NAV_ITEMS.find((n) => n.id === section) ?? NAV_ITEMS[0];
  const escalatedCount =
    data?.calls.filter((c) => c.outcome === 'escalated' || c.outcome === 'failed').length ?? 0;
  const recentChats = data?.calls.slice(0, 3) ?? [];
  const userInitial = currentUser.name.trim().charAt(0).toUpperCase() || 'U';

  const startNewConversation = () => {
    setSelectedCallReplay(null);
    setSection('voice');
    setNewChatTrigger((n) => n + 1);
    setMobileMenuOpen(false);
  };

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between">
      <div className="space-y-5 px-4 pt-5">
        {/* Brand Header */}
        <div className="flex flex-col items-center text-center">
          <svg width="36" height="24" viewBox="0 0 36 24" fill="none" aria-hidden="true">
            <rect x="2" y="9" width="3" height="6" rx="1.5" fill="#14f1d9" opacity="0.55" />
            <rect x="8" y="5" width="3" height="14" rx="1.5" fill="#14f1d9" opacity="0.85" />
            <rect x="14" y="2" width="3.5" height="20" rx="1.75" fill="#14f1d9" />
            <rect x="20.5" y="5" width="3" height="14" rx="1.5" fill="#22d3ee" opacity="0.9" />
            <rect x="26.5" y="7" width="3" height="10" rx="1.5" fill="#22d3ee" opacity="0.7" />
            <rect x="32" y="10" width="2.5" height="4" rx="1.25" fill="#22d3ee" opacity="0.45" />
          </svg>
          <span className="mt-2 font-display text-lg font-bold tracking-tight text-white">
            BOLO <span className="text-[#14f1d9]">AI</span>
          </span>
          <p className="text-[11px] text-slate-400">Talk. Explore. Achieve.</p>
        </div>

        {/* + New Conversation CTA */}
        <button
          type="button"
          onClick={startNewConversation}
          className="flex w-full items-center justify-center gap-2 rounded-full bg-[#14f1d9] px-4 py-2.5 text-xs font-bold text-[#031819] shadow-[0_0_24px_rgba(20,241,217,0.3)] transition-colors hover:bg-[#4df7e4] whitespace-nowrap"
        >
          <Plus className="h-4 w-4 stroke-[2.5]" />
          New Conversation
        </button>

        {/* Primary Navigation */}
        <nav aria-label="Primary" className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setSection(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#0e2236] text-[#14f1d9] border border-[#14f1d9]/25'
                    : 'text-slate-300 hover:bg-[#0a1827] hover:text-white border border-transparent'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#14f1d9]' : 'text-slate-400'}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Recent Chats (Strictly Logged-in User's Calls) */}
        <div className="border-t border-[#12263a] pt-4 space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
              <History className="h-3.5 w-3.5" />
              Recent Chats
            </span>
            <button
              type="button"
              onClick={() => {
                setSection('observability');
                setMobileMenuOpen(false);
              }}
              className="text-[11px] font-medium text-[#14f1d9] hover:underline whitespace-nowrap"
            >
              See all →
            </button>
          </div>

          {recentChats.length === 0 ? (
            <div className="rounded-xl border border-[#12263a] bg-[#07111c]/80 px-3 py-3 text-[11px] text-slate-400 leading-relaxed">
              Your private voice & text calls will appear here.
            </div>
          ) : (
            <div className="space-y-2">
              {recentChats.map((c) => {
                const title =
                  c.transcript.find((t) => t.role === 'caller')?.text ??
                  c.scenarioName ??
                  'Voice Session';
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setSelectedCallReplay(c);
                      setSection('voice');
                      setMobileMenuOpen(false);
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-xl border border-[#12263a] bg-[#081523]/90 px-3 py-2 text-left hover:border-[#14f1d9]/40 transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <MessageSquare className="h-3.5 w-3.5 shrink-0 text-[#14f1d9]" />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-slate-100">{title}</p>
                        <p className="font-mono tabular-nums text-[10px] text-slate-400">
                          {new Date(c.startedAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}{' '}
                          · {c.transcript.length} turns
                        </p>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Verified Account Card */}
      <div className="p-4">
        <div className="rounded-2xl border border-[#14f1d9]/25 bg-gradient-to-br from-[#08242e] via-[#071726] to-[#06111c] p-3.5 space-y-3">
          <div className="space-y-0.5 text-xs">
            <p className="font-semibold text-white truncate">{currentUser.name}</p>
            <p className="text-[11px] text-slate-300 truncate">{currentUser.email}</p>
            <p className="font-mono tabular-nums text-[10px] text-[#14f1d9]">
              Verified · DOB {currentUser.dob}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleResetDemo()}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-[#183852] bg-[#071320] px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:border-[#14f1d9]/40 hover:text-white whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-[#183852] bg-[#071320] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:border-red-400/50 hover:text-red-200 whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3 w-3" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#030911] text-slate-100 flex relative">
      {/* Subtle Ambient Radial Glow */}
      <div
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          background:
            'radial-gradient(ellipse 65% 50% at 54% 42%, rgba(16, 185, 177, 0.10), rgba(7, 22, 36, 0.35) 55%, transparent 80%)',
        }}
      />

      {/* Desktop Left Sidebar (248px) */}
      <aside className="hidden lg:flex lg:w-[248px] lg:flex-col lg:fixed lg:inset-y-0 z-30 border-r border-[#112438] bg-[#040c14]/95 backdrop-blur-xl">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/70" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative z-50 flex w-68 flex-col bg-[#040c14] border-r border-[#112438]">
            <button
              onClick={() => setMobileMenuOpen(false)}
              className="absolute right-3 top-3 rounded-lg p-1.5 text-slate-400 hover:text-white"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="relative z-10 flex flex-1 flex-col lg:pl-[248px] min-w-0">
        {/* Top Utility Bar */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-[#112438]/70 bg-[#030911]/80 backdrop-blur-md px-5 lg:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg p-1.5 text-slate-300 hover:bg-[#0b1b2b] lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            {section !== 'voice' ? (
              <div className="flex items-center gap-2 text-xs truncate">
                <span className="text-slate-400 whitespace-nowrap">BOLO AI</span>
                <span className="text-slate-600" aria-hidden="true">/</span>
                <span className="font-semibold text-white truncate">{currentNav.label}</span>
              </div>
            ) : (
              <span className="text-xs font-medium text-slate-400 hidden sm:inline">
                Private Workspace · {data?.activeConfigVersion ?? 'v1.0.0'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={cycleLanguage}
              title="Switch response language mode"
              className="inline-flex items-center gap-2 rounded-full border border-[#18334b] bg-[#07131f] px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:border-[#14f1d9]/50 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Globe className="h-3.5 w-3.5 text-[#14f1d9]" />
              <span>{LANGUAGE_LABELS[languageMode]}</span>
            </button>

            <button
              type="button"
              onClick={() => setSpeakTts((v) => !v)}
              title="Toggle spoken voice replies"
              className="inline-flex items-center justify-center rounded-full border border-[#18334b] bg-[#07131f] h-8 w-8 text-slate-200 hover:border-[#14f1d9]/50 hover:text-[#14f1d9] transition-colors shrink-0"
            >
              {speakTts ? <Volume2 className="h-4 w-4 text-[#14f1d9]" /> : <VolumeX className="h-4 w-4 text-slate-400" />}
            </button>

            <button
              type="button"
              onClick={() => void handleSignOut()}
              title={`Signed in as ${currentUser.name} (${currentUser.email}) — Click to sign out`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#14f1d9]/40 bg-[#0b2730] text-xs font-bold text-[#14f1d9] hover:bg-[#14f1d9] hover:text-[#031819] transition-colors shrink-0"
            >
              {userInitial}
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1340px] flex-1 px-4 py-5 lg:px-8">
          {loading ? (
            <div className="space-y-4">
              <div className="h-24 rounded-2xl border border-[#12263a] bg-[#07111c] animate-pulse" />
              <div className="h-96 rounded-2xl border border-[#12263a] bg-[#07111c] animate-pulse" />
            </div>
          ) : loadError || !data ? (
            <div className="rounded-xl border border-red-500/40 bg-red-950/40 p-6 text-sm text-red-200">
              {loadError ?? 'Unable to load workspace state.'}
            </div>
          ) : (
            <>
              {section === 'voice' && (
                <LiveVoiceStudio
                  authToken={authToken}
                  currentUser={currentUser}
                  activeConfigVersion={data.activeConfigVersion}
                  metrics={data.metrics}
                  chaos={data.chaos}
                  appointments={data.appointments}
                  reminders={data.reminders}
                  slots={data.slots}
                  actionReceipts={data.actionReceipts}
                  onToggleChaos={handleToggleChaos}
                  onDataMutated={() => void fetchOverview()}
                  newChatTrigger={newChatTrigger}
                  replayedCall={selectedCallReplay}
                  languageMode={languageMode}
                  speakTts={speakTts}
                  onToggleSpeakTts={() => setSpeakTts((v) => !v)}
                />
              )}
              {section === 'tests' && (
                <TestSuiteView
                  authToken={authToken}
                  scenarios={data.scenarios}
                  onDataMutated={() => void fetchOverview()}
                />
              )}
              {section === 'improve' && (
                <SelfImproveView
                  authToken={authToken}
                  activeConfigVersion={data.activeConfigVersion}
                  configVersions={data.configVersions}
                  proposals={data.proposals}
                  escalatedCount={escalatedCount}
                  onDataMutated={() => void fetchOverview()}
                />
              )}
              {section === 'observability' && (
                <ObservabilityView metrics={data.metrics} calls={data.calls} />
              )}
              {section === 'clinic' && (
                <ClinicWorkspaceView
                  authToken={authToken}
                  currentUser={currentUser}
                  appointments={data.appointments}
                  slots={data.slots}
                  handoffs={data.handoffs}
                  knowledgeBase={data.knowledgeBase}
                  webhookUrl={data.webhookUrl}
                  webhookDeliveries={data.webhookDeliveries}
                  onDataMutated={() => void fetchOverview()}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
