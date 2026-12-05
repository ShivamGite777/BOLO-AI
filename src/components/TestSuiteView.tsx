import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Play,
  RotateCcw,
  ShieldAlert,
  Square,
  User,
  Volume2,
  VolumeX,
  XCircle,
  Zap,
} from 'lucide-react';
import { authHeaders } from '../lib/api.ts';
import type { TestScenarioResult, TestScenarioSpec, TranscriptTurn } from '../../shared/types.ts';

interface TestSuiteViewProps {
  authToken: string;
  scenarios: TestScenarioSpec[];
  onDataMutated: () => void;
}

type DemoPhase =
  | 'idle'
  | 'caller_speaking'
  | 'agent_thinking'
  | 'agent_speaking'
  | 'evaluating'
  | 'replaying'
  | 'completed';

interface DemoTurn extends TranscriptTurn {
  audioWavBase64?: string | null;
}

interface QueuedAudioItem {
  turnId: string;
  role: 'caller' | 'agent' | 'system';
  text: string;
  audioWavBase64?: string | null;
  bargeIn?: boolean;
}

export const TestSuiteView: React.FC<TestSuiteViewProps> = ({ authToken, scenarios, onDataMutated }) => {
  const [selectedId, setSelectedId] = useState<string>(scenarios[2]?.id ?? scenarios[0]?.id ?? 'sc-01');
  const [results, setResults] = useState<Record<string, TestScenarioResult>>({});
  const [turnAudioByScenario, setTurnAudioByScenario] = useState<Record<string, Record<string, string>>>({});
  const [runningId, setRunningId] = useState<string | null>(null);
  const [runningAll, setRunningAll] = useState(false);
  const [runningIndex, setRunningIndex] = useState<number>(0);
  const [suiteError, setSuiteError] = useState<string | null>(null);

  // Live 2-Way Call Demo Stage state
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [demoPhase, setDemoPhase] = useState<DemoPhase>('idle');
  const [liveTranscript, setLiveTranscript] = useState<DemoTurn[]>([]);
  const [audioSpeaking, setAudioSpeaking] = useState(false);
  const [speakingTurnId, setSpeakingTurnId] = useState<string | null>(null);
  const [activeSpeakerRole, setActiveSpeakerRole] = useState<'caller' | 'agent' | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioResolveRef = useRef<(() => void) | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const replayCancelRef = useRef<boolean>(false);
  const demoPhaseRef = useRef<DemoPhase>('idle');
  const audioSpeakingRef = useRef<boolean>(false);
  const activeSpeakerRef = useRef<'caller' | 'agent' | null>(null);
  const audioQueuePromiseRef = useRef<Promise<void>>(Promise.resolve());
  const voiceEnabledRef = useRef<boolean>(true);

  useEffect(() => {
    demoPhaseRef.current = demoPhase;
  }, [demoPhase]);

  useEffect(() => {
    audioSpeakingRef.current = audioSpeaking;
  }, [audioSpeaking]);

  useEffect(() => {
    activeSpeakerRef.current = activeSpeakerRole;
  }, [activeSpeakerRole]);

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
  }, [voiceEnabled]);

  const stopAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (audioResolveRef.current) {
      const resolve = audioResolveRef.current;
      audioResolveRef.current = null;
      resolve();
    }
    setAudioSpeaking(false);
    setSpeakingTurnId(null);
    setActiveSpeakerRole(null);
  };

  useEffect(() => {
    return () => {
      replayCancelRef.current = true;
      stopAudio();
    };
  }, []);

  // Waveform animation reflecting active speaker color (User = sky blue, BOLO AI = cyan-teal, Thinking = amber)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let tick = 0;

    const render = () => {
      tick += 0.09;
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w > 0 && h > 0) {
        if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
          canvas.width = w * dpr;
          canvas.height = h * dpr;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);

        const bars = 40;
        const gap = 4;
        const barW = Math.max(2, (w - gap * (bars - 1)) / bars);
        const phase = demoPhaseRef.current;
        const isSpeaking = audioSpeakingRef.current;
        const speakerRole = activeSpeakerRef.current;
        const isActive =
          isSpeaking ||
          phase === 'caller_speaking' ||
          phase === 'agent_thinking' ||
          phase === 'agent_speaking' ||
          phase === 'evaluating' ||
          phase === 'replaying';

        for (let i = 0; i < bars; i++) {
          const norm = i / bars;
          const centerWeight = 1 - Math.abs(norm - 0.5) * 1.45;
          let amp = 0.08;
          if (isActive && !prefersReducedMotion) {
            const freq = isSpeaking || phase === 'agent_speaking' ? 0.55 : 0.36;
            const wave =
              Math.sin(tick * 2.1 + i * freq) * 0.45 +
              Math.cos(tick * 1.3 - i * 0.28) * 0.35 +
              0.3;
            amp = Math.max(0.14, Math.min(0.95, wave * (0.45 + Math.max(0.15, centerWeight))));
          } else if (isActive) {
            amp = 0.45;
          }

          const barH = Math.max(3, amp * (h - 6));
          const x = i * (barW + gap);
          const y = (h - barH) / 2;

          const isCallerActive =
            speakerRole === 'caller' || (!isSpeaking && phase === 'caller_speaking');
          const isAgentActive =
            speakerRole === 'agent' || (!isSpeaking && phase === 'agent_speaking');

          ctx.fillStyle = isCallerActive
            ? '#38bdf8'
            : isAgentActive
              ? '#14f1d9'
              : phase === 'agent_thinking' || phase === 'evaluating'
                ? '#f59e0b'
                : '#1e3a52';
          ctx.beginPath();
          ctx.roundRect(x, y, barW, barH, 2);
          ctx.fill();
        }
      }
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const speakWithBrowserFallback = (
    text: string,
    turnId: string,
    role: 'caller' | 'agent',
  ): Promise<void> => {
    return new Promise((resolve) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        resolve();
        return;
      }
      stopAudio();
      const utter = new SpeechSynthesisUtterance(text);
      const voices = window.speechSynthesis.getVoices();
      const englishVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
      if (englishVoices.length >= 2) {
        utter.voice = role === 'caller' ? englishVoices[0] : englishVoices[1];
      } else if (englishVoices.length === 1) {
        utter.voice = englishVoices[0];
      }
      utter.pitch = role === 'caller' ? 0.88 : 1.14;
      utter.rate = role === 'caller' ? 1.02 : 0.99;

      audioResolveRef.current = resolve;
      setAudioSpeaking(true);
      setSpeakingTurnId(turnId);
      setActiveSpeakerRole(role);

      const finish = () => {
        if (audioResolveRef.current === resolve) {
          audioResolveRef.current = null;
        }
        setAudioSpeaking(false);
        setSpeakingTurnId(null);
        setActiveSpeakerRole(null);
        resolve();
      };

      utter.onend = finish;
      utter.onerror = finish;
      try {
        window.speechSynthesis.speak(utter);
      } catch {
        finish();
      }
    });
  };

  const playWavBase64AndWait = (
    base64Wav: string,
    turnId: string,
    role: 'caller' | 'agent',
  ): Promise<void> => {
    return new Promise((resolve) => {
      stopAudio();
      const audio = new Audio(`data:audio/wav;base64,${base64Wav}`);
      audioRef.current = audio;
      audioResolveRef.current = resolve;
      setAudioSpeaking(true);
      setSpeakingTurnId(turnId);
      setActiveSpeakerRole(role);

      const finish = () => {
        if (audioRef.current === audio) {
          audioRef.current = null;
        }
        if (audioResolveRef.current === resolve) {
          audioResolveRef.current = null;
        }
        setAudioSpeaking(false);
        setSpeakingTurnId(null);
        setActiveSpeakerRole(null);
        resolve();
      };

      audio.onended = finish;
      audio.onerror = finish;
      void audio.play().catch(finish);
    });
  };

  const fetchTtsForTurn = async (
    text: string,
    role: 'caller' | 'agent',
  ): Promise<string | null> => {
    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: authHeaders(authToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ text, role }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { audioWavBase64?: string | null };
      return data.audioWavBase64 ?? null;
    } catch {
      return null;
    }
  };

  const enqueueAudioTurn = (item: QueuedAudioItem) => {
    if (!voiceEnabledRef.current || item.role === 'system') return;

    // On caller barge-in interruption, immediately stop any currently playing agent audio
    if (item.bargeIn) {
      stopAudio();
    }

    const task = async () => {
      if (replayCancelRef.current || !voiceEnabledRef.current) return;
      const role = item.role === 'caller' ? 'caller' : 'agent';
      const wav = item.audioWavBase64 ?? (await fetchTtsForTurn(item.text, role));
      if (replayCancelRef.current || !voiceEnabledRef.current) return;
      if (wav) {
        await playWavBase64AndWait(wav, item.turnId, role);
      } else {
        await speakWithBrowserFallback(item.text, item.turnId, role);
      }
      await new Promise((r) => setTimeout(r, 180));
    };

    audioQueuePromiseRef.current = audioQueuePromiseRef.current.then(task, task);
  };

  const speakTurnText = async (
    text: string,
    turnId: string,
    role: 'caller' | 'agent',
    cachedWav?: string | null,
  ) => {
    if (speakingTurnId === turnId && audioSpeaking) {
      stopAudio();
      return;
    }
    const wav = cachedWav || (await fetchTtsForTurn(text, role));
    if (wav) {
      await playWavBase64AndWait(wav, turnId, role);
    } else {
      await speakWithBrowserFallback(text, turnId, role);
    }
  };

  const selectedScenario =
    scenarios.find((s) => s.id === selectedId) ?? scenarios[0];
  const selectedResult = selectedScenario ? results[selectedScenario.id] : undefined;

  const hydrateTurnsWithAudio = (
    scenarioId: string,
    turns: TranscriptTurn[],
  ): DemoTurn[] => {
    const cached = turnAudioByScenario[scenarioId] ?? {};
    return turns.map((t) => ({
      ...t,
      audioWavBase64: cached[t.id] ?? null,
    }));
  };

  const selectScenario = (id: string) => {
    if (runningId !== null || runningAll) return;
    replayCancelRef.current = true;
    stopAudio();
    setSelectedId(id);
    const existing = results[id];
    if (existing) {
      setLiveTranscript(hydrateTurnsWithAudio(id, existing.transcript));
      setDemoPhase('completed');
    } else {
      setLiveTranscript([]);
      setDemoPhase('idle');
    }
  };

  const runScenario = async (id: string, speakReply: boolean) => {
    replayCancelRef.current = false;
    stopAudio();
    audioQueuePromiseRef.current = Promise.resolve();
    setSelectedId(id);
    setRunningId(id);
    setSuiteError(null);
    setLiveTranscript([]);
    setDemoPhase('caller_speaking');

    const collectedAudio: Record<string, string> = {};

    try {
      const res = await fetch(`/api/tests/stream/${id}`, {
        method: 'POST',
        headers: authHeaders(authToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ withAudio: speakReply }),
      });

      if (!res.ok || !res.body) {
        const fallback = await fetch(`/api/tests/run/${id}`, {
          method: 'POST',
          headers: authHeaders(authToken),
        });
        const data = await fallback.json();
        if (!fallback.ok) throw new Error(data.error ?? 'Test failed');
        const result = data.result as TestScenarioResult;
        setResults((prev) => ({ ...prev, [id]: result }));
        setLiveTranscript(result.transcript);
        setDemoPhase('completed');
        onDataMutated();
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const raw of lines) {
          const trimmed = raw.trim();
          if (!trimmed) continue;
          const ev = JSON.parse(trimmed) as {
            type: string;
            turn?: TranscriptTurn;
            result?: TestScenarioResult;
            audioWavBase64?: string | null;
            error?: string;
          };

          if (ev.type === 'caller_turn' && ev.turn) {
            const demoTurn: DemoTurn = { ...ev.turn, audioWavBase64: ev.audioWavBase64 };
            if (ev.audioWavBase64) {
              collectedAudio[ev.turn.id] = ev.audioWavBase64;
            }
            setDemoPhase('caller_speaking');
            setLiveTranscript((prev) => [...prev, demoTurn]);
            if (speakReply) {
              enqueueAudioTurn({
                turnId: ev.turn.id,
                role: 'caller',
                text: ev.turn.text,
                audioWavBase64: ev.audioWavBase64,
                bargeIn: ev.turn.bargeIn,
              });
            }
          } else if (ev.type === 'agent_thinking') {
            setDemoPhase('agent_thinking');
          } else if (ev.type === 'agent_turn' && ev.turn) {
            const demoTurn: DemoTurn = { ...ev.turn, audioWavBase64: ev.audioWavBase64 };
            if (ev.audioWavBase64) {
              collectedAudio[ev.turn.id] = ev.audioWavBase64;
            }
            setDemoPhase('agent_speaking');
            setLiveTranscript((prev) => [...prev, demoTurn]);
            if (speakReply) {
              enqueueAudioTurn({
                turnId: ev.turn.id,
                role: 'agent',
                text: ev.turn.text,
                audioWavBase64: ev.audioWavBase64,
              });
            }
          } else if (ev.type === 'evaluating') {
            setDemoPhase('evaluating');
          } else if (ev.type === 'complete' && ev.result) {
            setTurnAudioByScenario((prev) => ({
              ...prev,
              [id]: { ...(prev[id] ?? {}), ...collectedAudio },
            }));
            setResults((prev) => ({ ...prev, [id]: ev.result! }));
            setLiveTranscript(
              ev.result.transcript.map((t) => ({
                ...t,
                audioWavBase64: collectedAudio[t.id] ?? null,
              })),
            );
            setDemoPhase('completed');
            onDataMutated();
          } else if (ev.type === 'error') {
            throw new Error(ev.error ?? 'Scenario execution error');
          }
        }
      }
    } catch (err) {
      setSuiteError(err instanceof Error ? err.message : 'Test execution error');
      setDemoPhase('idle');
    } finally {
      setRunningId(null);
    }
  };

  const runAllScenarios = async () => {
    if (runningAll || runningId !== null) return;
    setRunningAll(true);
    setSuiteError(null);
    for (let i = 0; i < scenarios.length; i++) {
      setRunningIndex(i + 1);
      await runScenario(scenarios[i].id, false);
    }
    setRunningIndex(0);
    setRunningAll(false);
  };

  const replayScenarioDemo = async () => {
    if (!selectedResult || runningId !== null || runningAll) return;
    replayCancelRef.current = false;
    stopAudio();
    setLiveTranscript([]);
    setDemoPhase('replaying');

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const silentDelayMs = prefersReducedMotion ? 120 : 750;
    const cachedMap = { ...(turnAudioByScenario[selectedResult.scenarioId] ?? {}) };

    for (const turn of selectedResult.transcript) {
      if (replayCancelRef.current) return;
      const role = turn.role === 'caller' ? 'caller' : 'agent';
      setDemoPhase(role === 'caller' ? 'caller_speaking' : 'agent_speaking');
      setLiveTranscript((prev) => [
        ...prev,
        { ...turn, audioWavBase64: cachedMap[turn.id] ?? null },
      ]);

      if (voiceEnabledRef.current) {
        let wav: string | null = cachedMap[turn.id] ?? null;
        if (!wav) {
          wav = await fetchTtsForTurn(turn.text, role);
          if (wav) {
            cachedMap[turn.id] = wav;
            setTurnAudioByScenario((prev) => ({
              ...prev,
              [selectedResult.scenarioId]: {
                ...(prev[selectedResult.scenarioId] ?? {}),
                [turn.id]: wav!,
              },
            }));
          }
        }
        if (replayCancelRef.current) return;
        if (wav) {
          await playWavBase64AndWait(wav, turn.id, role);
        } else {
          await speakWithBrowserFallback(turn.text, turn.id, role);
        }
        await new Promise((r) => setTimeout(r, 200));
      } else {
        await new Promise((r) => setTimeout(r, silentDelayMs));
      }
    }

    if (replayCancelRef.current) return;
    setDemoPhase('completed');
  };

  const executedList = Object.values(results);
  const passedCount = executedList.filter((r) => r.passed).length;
  const falseBookings = executedList.reduce((sum, r) => sum + (r.falseBookingDetected ? 1 : 0), 0);
  const totalCost = executedList.reduce((sum, r) => sum + r.costUsd, 0);
  const maxLatency =
    executedList.length > 0 ? Math.max(...executedList.map((r) => r.latencyMs)) : 0;

  const displayTranscript: DemoTurn[] =
    runningId === selectedScenario?.id || demoPhase === 'replaying' || liveTranscript.length > 0
      ? liveTranscript
      : selectedResult
        ? hydrateTurnsWithAudio(selectedResult.scenarioId, selectedResult.transcript)
        : [];

  const isCallerSpeakingLive =
    activeSpeakerRole === 'caller' || (!audioSpeaking && demoPhase === 'caller_speaking');
  const isAgentSpeakingLive =
    activeSpeakerRole === 'agent' || (!audioSpeaking && demoPhase === 'agent_speaking');
  const isAgentThinkingLive = demoPhase === 'agent_thinking' || demoPhase === 'evaluating';

  const getPhaseLabel = () => {
    if (audioSpeaking && activeSpeakerRole === 'caller') {
      return 'User speaking in demo call (Voice: Puck)';
    }
    if (audioSpeaking && activeSpeakerRole === 'agent') {
      return 'BOLO AI replying in demo call (Voice: Zephyr)';
    }
    switch (demoPhase) {
      case 'caller_speaking':
        return 'User speaking to BOLO AI';
      case 'agent_thinking':
        return 'BOLO AI verifying workspace & safety rules';
      case 'agent_speaking':
        return 'BOLO AI reply ready';
      case 'evaluating':
        return 'Verifying deterministic safety assertions';
      case 'replaying':
        return 'Replaying 2-way conversation walkthrough';
      case 'completed':
        return selectedResult?.passed
          ? '2-way live demo verified and passed'
          : selectedResult
            ? 'Live demo completed with failures'
            : 'Ready to run 2-way live demo';
      default:
        return 'Ready to demonstrate User ↔ BOLO AI call';
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#142d42] bg-[#071320] p-5">
        <div>
          <h2 className="text-lg font-semibold text-white">
            10-Scenario Verification & 2-Way Live Demo
          </h2>
          <p className="mt-0.5 text-sm text-slate-400">
            Watch and hear both how the User speaks and how BOLO AI verifies tools and replies in real time.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {audioSpeaking && (
            <button
              type="button"
              onClick={() => {
                replayCancelRef.current = true;
                stopAudio();
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-950/40 px-3.5 py-2 text-xs font-medium text-amber-200 hover:bg-amber-950/70 whitespace-nowrap shrink-0"
            >
              <Square className="h-3 w-3 fill-current" />
              Stop Audio
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              const next = !voiceEnabled;
              setVoiceEnabled(next);
              if (!next) {
                replayCancelRef.current = true;
                stopAudio();
              }
            }}
            className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              voiceEnabled
                ? 'border-[#14f1d9]/40 bg-[#0b2730] text-[#14f1d9]'
                : 'border-[#18334b] bg-[#0a1827] text-slate-300 hover:text-white'
            }`}
          >
            {voiceEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            2-Way Audio: {voiceEnabled ? 'On' : 'Off'}
          </button>

          <button
            type="button"
            onClick={() => void runAllScenarios()}
            disabled={runningAll || runningId !== null}
            className="inline-flex items-center gap-2 rounded-full bg-[#14f1d9] px-5 py-2 text-xs font-bold text-[#031819] transition-colors hover:bg-[#4df7e4] disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <Play className="h-3.5 w-3.5" />
            {runningAll
              ? `Running Demo ${runningIndex} of ${scenarios.length}...`
              : 'Run & Verify All 10'}
          </button>
        </div>
      </div>

      {suiteError && (
        <div className="rounded-xl border border-red-500/40 bg-red-950/50 px-4 py-3 text-xs text-red-200">
          {suiteError}
        </div>
      )}

      {/* 4-column Suite KPI Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#142d42] bg-[#071320] p-4">
          <p className="text-xs text-slate-400">Scenarios Verified</p>
          <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-white">
            {passedCount} / {scenarios.length}
          </p>
          <p className="mt-1 text-xs text-slate-400">{executedList.length} executed this run</p>
        </div>
        <div className="rounded-2xl border border-[#142d42] bg-[#071320] p-4">
          <p className="text-xs text-slate-400">False Booking Confirmations</p>
          <p
            className={`mt-1 font-mono tabular-nums text-2xl font-semibold ${
              falseBookings === 0 ? 'text-[#14f1d9]' : 'text-red-400'
            }`}
          >
            {falseBookings}
          </p>
          <p className="mt-1 text-xs text-slate-400">Target: strictly 0</p>
        </div>
        <div className="rounded-2xl border border-[#142d42] bg-[#071320] p-4">
          <p className="text-xs text-slate-400">Suite Max Turn Latency</p>
          <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-white">
            {maxLatency > 0 ? `${maxLatency} ms` : '—'}
          </p>
          <p className="mt-1 text-xs text-slate-400">Target: under 2,000 ms</p>
        </div>
        <div className="rounded-2xl border border-[#142d42] bg-[#071320] p-4">
          <p className="text-xs text-slate-400">Cumulative Suite Cost</p>
          <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-white">
            ${totalCost.toFixed(5)}
          </p>
          <p className="mt-1 text-xs text-slate-400">Real token & routing spend</p>
        </div>
      </div>

      {/* 2-Column Split: Scenario Selector + Live Interactive 2-Way Call Demo Stage */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-stretch">
        {/* Left: 10 Challenge Scenarios */}
        <div className="lg:col-span-5 rounded-2xl border border-[#142d42] bg-[#071320] overflow-hidden flex flex-col">
          <div className="border-b border-[#12263a] px-5 py-3.5 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-white">Challenge Scenarios</h3>
              <p className="text-xs text-slate-400">Click any row to preview or run its 2-way demo</p>
            </div>
            <span className="font-mono tabular-nums text-xs text-slate-400">
              {scenarios.length} total
            </span>
          </div>

          <div className="divide-y divide-[#12263a] flex-1">
            {scenarios.map((sc) => {
              const res = results[sc.id];
              const isSelected = selectedScenario?.id === sc.id;
              const isRunning = runningId === sc.id;

              return (
                <div
                  key={sc.id}
                  onClick={() => selectScenario(sc.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      selectScenario(sc.id);
                    }
                  }}
                  className={`flex items-center justify-between gap-3 px-4 py-3 cursor-pointer transition-colors ${
                    isSelected ? 'bg-[#0c2235]' : 'hover:bg-[#0a1a29]'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <span
                      className={`mt-0.5 font-mono tabular-nums text-xs font-semibold shrink-0 ${
                        isSelected ? 'text-[#14f1d9]' : 'text-slate-500'
                      }`}
                    >
                      {sc.number}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">{sc.title}</p>
                      <p className="text-xs text-slate-400 truncate">
                        {sc.category}
                        {sc.requiresChaos ? ' · Fault injection' : ''}
                        {sc.testBargeIn ? ' · Barge-in' : ''}
                        {res ? ` · ${res.latencyMs} ms` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    {res && !isRunning && (
                      res.passed ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#14f1d9]">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Passed
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-400">
                          <XCircle className="h-3.5 w-3.5" />
                          Failed
                        </span>
                      )
                    )}

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void runScenario(sc.id, voiceEnabled);
                      }}
                      disabled={isRunning || runningAll}
                      className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        isSelected
                          ? 'bg-[#14f1d9] text-[#031819] hover:bg-[#4df7e4] disabled:opacity-60'
                          : 'border border-[#18334b] bg-[#0a1827] text-slate-200 hover:border-[#14f1d9]/50 disabled:opacity-50'
                      }`}
                    >
                      {isRunning ? 'Running...' : res ? 'Re-run' : 'Run Demo'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Live 2-Way Interactive Call Stage */}
        {selectedScenario && (
          <div className="lg:col-span-7 rounded-2xl border border-[#142d42] bg-[#071320] overflow-hidden flex flex-col">
            <div className="bg-[#040c14] border-b border-[#12263a] p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-xs text-slate-400">
                    Scenario {selectedScenario.number} · {selectedScenario.category}
                    {selectedScenario.requiresChaos ? ' · Chaos Simulation' : ''}
                    {selectedScenario.testBargeIn ? ' · Live Barge-In Interruption' : ''}
                  </p>
                  <h3 className="mt-1 text-base font-semibold text-white">
                    {selectedScenario.title}
                  </h3>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {selectedResult && runningId === null && !runningAll && (
                    <button
                      type="button"
                      onClick={() => void replayScenarioDemo()}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#18334b] bg-[#0a1827] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-[#14f1d9]/50 whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Replay 2-Way Demo
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void runScenario(selectedScenario.id, voiceEnabled)}
                    disabled={runningId !== null || runningAll}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#14f1d9] px-4 py-2 text-xs font-bold text-[#031819] transition-colors hover:bg-[#4df7e4] disabled:opacity-60 whitespace-nowrap shrink-0"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {runningId === selectedScenario.id
                      ? 'Executing Live Demo...'
                      : selectedResult
                        ? 'Re-run Live Demo'
                        : 'Run Live Demo'}
                  </button>
                </div>
              </div>

              {/* 2-Participant Live Speaker Stage: User (Caller) vs BOLO AI (Agent) */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {/* User / Caller Card */}
                <div
                  className={`rounded-xl border px-3.5 py-2.5 transition-all flex items-center justify-between gap-3 ${
                    isCallerSpeakingLive
                      ? 'border-sky-400 bg-sky-950/40 shadow-[0_0_24px_rgba(56,189,248,0.22)]'
                      : 'border-[#142d42] bg-[#071320]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`flex h-9 w-9 items-center justify-center rounded-full border shrink-0 ${
                        isCallerSpeakingLive
                          ? 'border-sky-400 bg-sky-500/20 text-sky-300'
                          : 'border-[#1b3a54] bg-[#0a1827] text-slate-400'
                      }`}
                    >
                      <User className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-white truncate">User (Caller)</p>
                      <p
                        className={`text-[11px] truncate ${
                          isCallerSpeakingLive ? 'font-medium text-sky-300' : 'text-slate-400'
                        }`}
                      >
                        {isCallerSpeakingLive ? 'Speaking now · Puck' : 'Caller voice · Puck'}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                      isCallerSpeakingLive ? 'bg-sky-400 animate-pulse' : 'bg-[#1c3850]'
                    }`}
                  />
                </div>

                {/* BOLO AI Agent Card */}
                <div
                  className={`rounded-xl border px-3.5 py-2.5 transition-all flex items-center justify-between gap-3 ${
                    isAgentSpeakingLive
                      ? 'border-[#14f1d9] bg-[#08262e] shadow-[0_0_24px_rgba(20,241,217,0.24)]'
                      : isAgentThinkingLive
                        ? 'border-amber-400/70 bg-amber-950/30'
                        : 'border-[#142d42] bg-[#071320]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`flex h-9 w-9 items-center justify-center rounded-full border shrink-0 ${
                        isAgentSpeakingLive
                          ? 'border-[#14f1d9] bg-[#14f1d9]/20 text-[#14f1d9]'
                          : isAgentThinkingLive
                            ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                            : 'border-[#1b3a54] bg-[#0a1827] text-slate-400'
                      }`}
                    >
                      <Bot className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-white truncate">BOLO AI (Agent)</p>
                      <p
                        className={`text-[11px] truncate ${
                          isAgentSpeakingLive
                            ? 'font-medium text-[#14f1d9]'
                            : isAgentThinkingLive
                              ? 'font-medium text-amber-300'
                              : 'text-slate-400'
                        }`}
                      >
                        {isAgentSpeakingLive
                          ? 'Replying now · Zephyr'
                          : isAgentThinkingLive
                            ? 'Verifying tools & KB...'
                            : 'Agent voice · Zephyr'}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                      isAgentSpeakingLive
                        ? 'bg-[#14f1d9] animate-pulse'
                        : isAgentThinkingLive
                          ? 'bg-amber-400 animate-pulse'
                          : 'bg-[#1c3850]'
                    }`}
                  />
                </div>
              </div>

              {/* Live Status + Acoustic Waveform Strip */}
              <div className="rounded-xl border border-[#122a40] bg-[#071320] px-4 py-3 flex items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-slate-200 truncate">
                    {getPhaseLabel()}
                  </p>
                  <p className="mt-0.5 font-mono tabular-nums text-xs text-slate-400">
                    {selectedResult && runningId !== selectedScenario.id
                      ? `Latency ${selectedResult.latencyMs} ms · Spend $${selectedResult.costUsd.toFixed(5)} · False bookings ${selectedResult.falseBookingDetected ? 1 : 0}`
                      : `${selectedScenario.callerTurns.length} caller turn${selectedScenario.callerTurns.length > 1 ? 's' : ''} · Real Gemini + backend execution`}
                  </p>
                </div>
                <canvas
                  ref={canvasRef}
                  className="h-9 w-44 shrink-0"
                  aria-hidden="true"
                />
              </div>
            </div>

            {/* Conversation Stream Body */}
            <div className="flex-1 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-slate-300">
                  {displayTranscript.length > 0
                    ? '2-Way Conversation (User Speaking ↔ BOLO AI Replying)'
                    : 'Planned Conversation Walkthrough'}
                </h4>
                {displayTranscript.length === 0 && (
                  <span className="text-xs text-slate-400">
                    Click Run Live Demo to hear both User & BOLO AI
                  </span>
                )}
              </div>

              {displayTranscript.length > 0 ? (
                <div className="space-y-3">
                  {displayTranscript.map((turn, idx) => {
                    const isCaller = turn.role === 'caller';
                    const isThisSpeaking = audioSpeaking && speakingTurnId === turn.id;
                    const turnNumber = Math.floor(idx / 2) + 1;

                    return (
                      <div key={turn.id} className="space-y-2">
                        {isCaller && turn.bargeIn && (
                          <div className="flex items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-1.5 text-[11px] font-medium text-amber-200">
                            <Zap className="h-3.5 w-3.5 text-amber-400" />
                            <span>
                              Caller Barged In Mid-Reply — BOLO AI dropped previous topic and pivoted live
                            </span>
                          </div>
                        )}

                        <div
                          className={`rounded-2xl border px-4 py-3 text-sm transition-all ${
                            isCaller
                              ? isThisSpeaking
                                ? 'border-sky-400 bg-sky-950/45 text-white ml-6 shadow-[0_0_20px_rgba(56,189,248,0.2)]'
                                : 'border-sky-500/30 bg-[#0b2033] text-white ml-6'
                              : isThisSpeaking
                                ? 'border-[#14f1d9] bg-[#0a2930] text-slate-50 mr-6 shadow-[0_0_20px_rgba(20,241,217,0.2)]'
                                : 'border-[#152d42] bg-[#091826] text-slate-100 mr-6'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs text-slate-400 mb-1.5">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`inline-flex items-center gap-1.5 font-semibold ${
                                  isCaller ? 'text-sky-300' : 'text-[#14f1d9]'
                                }`}
                              >
                                {isCaller ? (
                                  <User className="h-3.5 w-3.5" />
                                ) : (
                                  <Bot className="h-3.5 w-3.5" />
                                )}
                                {isCaller
                                  ? `User Speaking (Turn ${turnNumber})`
                                  : `BOLO AI Replying (Turn ${turnNumber})`}
                              </span>
                              {isThisSpeaking && (
                                <span
                                  className={`font-mono text-[10px] font-semibold ${
                                    isCaller ? 'text-sky-300' : 'text-[#14f1d9]'
                                  }`}
                                >
                                  · Playing audio
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-3 shrink-0">
                              {turn.latencyMs !== undefined && (
                                <span className="font-mono tabular-nums text-[11px] text-slate-400">
                                  {turn.latencyMs} ms
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  void speakTurnText(
                                    turn.text,
                                    turn.id,
                                    isCaller ? 'caller' : 'agent',
                                    turn.audioWavBase64,
                                  )
                                }
                                className={`inline-flex items-center gap-1 font-medium hover:underline whitespace-nowrap ${
                                  isCaller ? 'text-sky-300' : 'text-[#14f1d9]'
                                }`}
                              >
                                <Volume2 className="h-3.5 w-3.5" />
                                {isThisSpeaking
                                  ? 'Stop'
                                  : isCaller
                                    ? 'Hear User'
                                    : 'Hear BOLO AI'}
                              </button>
                            </div>
                          </div>
                          <p className="leading-relaxed text-slate-100">{turn.text}</p>
                        </div>
                      </div>
                    );
                  })}

                  {(demoPhase === 'agent_thinking' || demoPhase === 'evaluating') && (
                    <div className="rounded-xl border border-amber-500/40 bg-amber-950/40 px-4 py-3 text-xs font-medium text-amber-200 mr-6">
                      {demoPhase === 'agent_thinking'
                        ? 'BOLO AI is listening, querying knowledge & calendar tools, and verifying guards...'
                        : 'Evaluating automated safety & accuracy assertions...'}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {selectedScenario.callerTurns.map((promptText, idx) => (
                    <div key={idx} className="space-y-2">
                      <div className="rounded-2xl border border-sky-500/30 bg-[#0b2033]/80 px-4 py-3 text-sm ml-6">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-300">
                            <User className="h-3.5 w-3.5" />
                            User Turn {idx + 1}
                            {selectedScenario.testBargeIn && idx > 0
                              ? ' · Interrupts BOLO AI mid-reply'
                              : ''}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void speakTurnText(
                                promptText,
                                `preview-c-${selectedScenario.id}-${idx}`,
                                'caller',
                              )
                            }
                            className="inline-flex items-center gap-1 text-xs font-medium text-sky-300 hover:underline whitespace-nowrap"
                          >
                            <Volume2 className="h-3.5 w-3.5" />
                            {audioSpeaking &&
                            speakingTurnId === `preview-c-${selectedScenario.id}-${idx}`
                              ? 'Stop'
                              : 'Preview User Voice'}
                          </button>
                        </div>
                        <p className="text-slate-100 leading-relaxed">“{promptText}”</p>
                      </div>

                      <div className="rounded-2xl border border-dashed border-[#1e405d] bg-[#06111c] px-4 py-2.5 text-xs text-slate-400 mr-6 flex items-center gap-2">
                        <Bot className="h-3.5 w-3.5 text-[#14f1d9] shrink-0" />
                        <span>
                          BOLO AI will speak & verify a live grounded reply for Turn {idx + 1} when you run the demo.
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="border-t border-[#12263a] bg-[#040c14] p-5 space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-slate-300">
                  {selectedResult && runningId !== selectedScenario.id
                    ? 'Verified Outcome Checks'
                    : 'Checks Tested During This Demo'}
                </h4>
                {selectedResult && runningId !== selectedScenario.id && (
                  <span
                    className={`text-xs font-semibold ${
                      selectedResult.passed ? 'text-[#14f1d9]' : 'text-red-400'
                    }`}
                  >
                    {selectedResult.passed ? 'All checks passed' : 'Check failed'}
                  </span>
                )}
              </div>

              {selectedResult && runningId !== selectedScenario.id ? (
                <ul className="space-y-2 text-xs">
                  {selectedResult.assertions.map((a, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2 rounded-xl border border-[#142d42] bg-[#071320] px-3 py-2 text-slate-300"
                    >
                      {a.passed ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#14f1d9]" />
                      ) : (
                        <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" />
                      )}
                      <span>
                        <strong className="font-medium text-white">{a.label}:</strong>{' '}
                        {a.detail}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <ul className="space-y-1.5 text-xs text-slate-400">
                  {selectedScenario.expectedAssertions.map((exp, idx) => (
                    <li key={idx} className="flex items-center gap-2">
                      <span className="text-[#14f1d9]" aria-hidden="true">·</span>
                      <span>{exp}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
