import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Hand,
  Keyboard,
  Mic,
  MicOff,
  PanelRightOpen,
  PhoneOff,
  Play,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type { LanguageMode } from '../App.tsx';
import { authHeaders, downloadAuthenticatedIcs } from '../lib/api.ts';
import { AudioPlaybackQueue, float32ToPcm16Base64 } from '../lib/audio.ts';
import type {
  ActionReceipt,
  Appointment,
  CallRecord,
  ChaosConfig,
  OverviewMetrics,
  TaskReminder,
  TimeSlot,
  ToolTraceEvent,
  TranscriptTurn,
  UserAccount,
} from '../../shared/types.ts';

interface LiveVoiceStudioProps {
  authToken: string;
  currentUser: UserAccount;
  activeConfigVersion: string;
  metrics: OverviewMetrics;
  chaos: ChaosConfig;
  appointments: Appointment[];
  reminders: TaskReminder[];
  slots: TimeSlot[];
  actionReceipts: ActionReceipt[];
  onToggleChaos: (key: keyof ChaosConfig) => Promise<void>;
  onDataMutated: () => void;
  newChatTrigger: number;
  replayedCall: CallRecord | null;
  languageMode: LanguageMode;
  speakTts: boolean;
  onToggleSpeakTts: () => void;
}

interface ChatTurnWithProof extends TranscriptTurn {
  audioWavBase64?: string | null;
}

export const LiveVoiceStudio: React.FC<LiveVoiceStudioProps> = ({
  authToken,
  currentUser,
  activeConfigVersion,
  metrics,
  chaos,
  appointments,
  reminders,
  slots,
  actionReceipts,
  onToggleChaos,
  onDataMutated,
  newChatTrigger,
  replayedCall,
  languageMode,
  speakTts,
}) => {
  const tryAskingPrompts = [
    {
      label: 'Study / Plan banao',
      text: 'Yaar kal subah mera demo hai, 2 quick confidence tips do aur subah 8 AM "Final Demo Rehearsal" ka reminder save kar do.',
    },
    {
      label: 'Book custom meeting',
      text: `Schedule a custom project review meeting with Mentor Rohan on 2026-12-06 at 06:00 PM for ${currentUser.name}.`,
    },
    {
      label: 'Cancel appointment',
      text: 'Show my active bookings and help me cancel my upcoming appointment.',
    },
    {
      label: 'Coding help',
      text: 'Explain how WebSockets enable real-time voice AI in 2 crisp sentences, and give one tip for reliable tool execution.',
    },
  ];

  const [voiceConnected, setVoiceConnected] = useState(false);
  const [voiceConnecting, setVoiceConnecting] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [agentSpeaking, setAgentSpeaking] = useState(false);
  const [helperSamplePlaying, setHelperSamplePlaying] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [bargeInCount, setBargeInCount] = useState(0);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);

  const [transcript, setTranscript] = useState<ChatTurnWithProof[]>([]);
  const [streamingCaller, setStreamingCaller] = useState('');
  const [streamingAgent, setStreamingAgent] = useState('');

  const [textInput, setTextInput] = useState('');
  const [sendingText, setSendingText] = useState(false);
  const [simSessionId, setSimSessionId] = useState<string>(() => `call-${Date.now()}`);
  const [panelOpen, setPanelOpen] = useState(true);
  const [panelTab, setPanelTab] = useState<'helper' | 'actions' | 'schedule' | 'tasks'>('helper');
  const [showFaultControls, setShowFaultControls] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const playbackRef = useRef<AudioPlaybackQueue | null>(null);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);
  const micMutedRef = useRef(false);
  const agentSpeakingRef = useRef(false);
  const inputLevelRef = useRef(0);
  const outputLevelRef = useRef(0);
  const wingCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    micMutedRef.current = micMuted;
  }, [micMuted]);

  // Reset conversation when sidebar "+ New Conversation" or Reset is triggered
  useEffect(() => {
    if (newChatTrigger > 0) {
      stopTtsAudio();
      setTranscript([]);
      setStreamingCaller('');
      setStreamingAgent('');
      setLastLatencyMs(null);
      setBargeInCount(0);
      setSimSessionId(`call-${Date.now()}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newChatTrigger]);

  // Load selected historical call from sidebar "Recent Chats" (no auto-scroll!)
  useEffect(() => {
    if (replayedCall) {
      stopTtsAudio();
      setTranscript(replayedCall.transcript);
      setStreamingCaller('');
      setStreamingAgent('');
      setLastLatencyMs(replayedCall.p95LatencyMs);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayedCall]);

  // Dual-wing glowing cyan acoustic wave animation around the center orb
  useEffect(() => {
    let animId = 0;
    const render = () => {
      const canvas = wingCanvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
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

            const isTts = Boolean(ttsAudioRef.current && !ttsAudioRef.current.paused);
            const activity = Math.max(
              inputLevelRef.current,
              outputLevelRef.current,
              isTts ? 0.62 : 0,
              voiceConnected ? 0.28 : 0.12,
            );
            const t = Date.now() * 0.0024;
            const centerY = h / 2;

            for (let strand = 0; strand < 4; strand++) {
              ctx.beginPath();
              const ampBase = (10 + strand * 7) * (0.45 + activity * 1.45);
              const phaseShift = strand * 0.85;
              const freq = 0.015 + strand * 0.003;

              for (let x = 0; x <= w; x += 4) {
                const normX = x / w;
                const envelope = Math.sin(normX * Math.PI);
                const y =
                  centerY +
                  Math.sin(x * freq + t * (1 + strand * 0.15) + phaseShift) * ampBase * envelope +
                  Math.cos(x * 0.009 - t + strand) * (ampBase * 0.35) * envelope;
                if (x === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }

              const grad = ctx.createLinearGradient(0, 0, w, 0);
              grad.addColorStop(0, 'rgba(20, 241, 217, 0)');
              grad.addColorStop(0.25, strand % 2 === 0 ? 'rgba(20, 241, 217, 0.38)' : 'rgba(56, 189, 248, 0.28)');
              grad.addColorStop(0.5, strand === 0 ? 'rgba(20, 241, 217, 0.75)' : 'rgba(34, 211, 238, 0.45)');
              grad.addColorStop(0.75, strand % 2 === 0 ? 'rgba(20, 241, 217, 0.38)' : 'rgba(56, 189, 248, 0.28)');
              grad.addColorStop(1, 'rgba(20, 241, 217, 0)');

              ctx.strokeStyle = grad;
              ctx.lineWidth = strand === 0 ? 2 : 1.15;
              ctx.stroke();
            }
          }
        }
      }
      animId = requestAnimationFrame(render);
    };
    animId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animId);
  }, [voiceConnected]);

  const stopTtsAudio = () => {
    if (ttsAudioRef.current) {
      ttsAudioRef.current.pause();
      ttsAudioRef.current.currentTime = 0;
      ttsAudioRef.current = null;
    }
    setHelperSamplePlaying(false);
    if (!voiceConnected) {
      setAgentSpeaking(false);
    }
  };

  const playWavBase64 = (base64Wav: string, isSample = false) => {
    stopTtsAudio();
    const audio = new Audio(`data:audio/wav;base64,${base64Wav}`);
    ttsAudioRef.current = audio;
    setAgentSpeaking(true);
    if (isSample) setHelperSamplePlaying(true);
    audio.onended = () => {
      setAgentSpeaking(false);
      setHelperSamplePlaying(false);
      ttsAudioRef.current = null;
    };
    audio.onerror = () => {
      setAgentSpeaking(false);
      setHelperSamplePlaying(false);
      ttsAudioRef.current = null;
    };
    void audio.play().catch(() => {
      setAgentSpeaking(false);
      setHelperSamplePlaying(false);
    });
  };

  const playHelperGreetingAudio = async () => {
    if (helperSamplePlaying) {
      stopTtsAudio();
      return;
    }
    const lastAgentMsg = [...transcript].reverse().find((t) => t.role === 'agent');
    const textToSpeak = lastAgentMsg?.text ?? 'Haan, bilkul. Batao, kis cheez mein help chahiye?';
    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: authHeaders(authToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ text: textToSpeak }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { audioWavBase64?: string | null };
      if (data.audioWavBase64) {
        playWavBase64(data.audioWavBase64, true);
      }
    } catch {
      // Ignore playback error gracefully
    }
  };

  const stopLiveCall = () => {
    stopTtsAudio();
    try {
      processorRef.current?.disconnect();
    } catch {
      // Ignore
    }
    processorRef.current = null;

    if (inputAudioCtxRef.current && inputAudioCtxRef.current.state !== 'closed') {
      void inputAudioCtxRef.current.close();
    }
    inputAudioCtxRef.current = null;

    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;

    playbackRef.current?.close();
    playbackRef.current = null;

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.close();
    }
    wsRef.current = null;

    inputLevelRef.current = 0;
    outputLevelRef.current = 0;
    agentSpeakingRef.current = false;
    setAgentSpeaking(false);
    setVoiceConnected(false);
    setVoiceConnecting(false);
    onDataMutated();
  };

  useEffect(() => {
    return () => {
      stopLiveCall();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startLiveCall = async () => {
    if (voiceConnected || voiceConnecting) return;
    stopTtsAudio();
    setLiveError(null);
    setVoiceConnecting(true);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      const playback = new AudioPlaybackQueue();
      playback.onOutputLevel = (lvl) => {
        outputLevelRef.current = lvl;
        const speaking = lvl > 0.03;
        agentSpeakingRef.current = speaking;
        setAgentSpeaking(speaking);
      };
      playbackRef.current = playback;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(
        `${proto}//${window.location.host}/ws/live-voice?token=${encodeURIComponent(authToken)}`,
      );
      wsRef.current = ws;

      let pendingIn = '';
      let pendingOut = '';

      ws.onmessage = (event) => {
        const msg = JSON.parse(event.data as string) as {
          type: string;
          data?: string;
          text?: string;
          firstAudioMs?: number;
          bargeInCount?: number;
          trace?: ToolTraceEvent;
          message?: string;
        };

        if (msg.type === 'ready') {
          setVoiceConnecting(false);
          setVoiceConnected(true);
        } else if (msg.type === 'audio' && msg.data) {
          playback.enqueueBase64Pcm24(msg.data);
        } else if (msg.type === 'latency' && typeof msg.firstAudioMs === 'number') {
          setLastLatencyMs(msg.firstAudioMs);
        } else if (msg.type === 'input_transcript' && msg.text) {
          pendingIn += msg.text;
          setStreamingCaller(pendingIn);
        } else if (msg.type === 'output_transcript' && msg.text) {
          pendingOut += msg.text;
          setStreamingAgent(pendingOut);
        } else if (msg.type === 'interrupted') {
          playback.interrupt();
          agentSpeakingRef.current = false;
          setAgentSpeaking(false);
          setBargeInCount((c) => msg.bargeInCount ?? c + 1);
          if (pendingOut.trim()) {
            setTranscript((prev) => [
              ...prev,
              {
                id: `t-${Date.now()}-out`,
                role: 'agent',
                text: `${pendingOut.trim()} [interrupted]`,
                timestamp: new Date().toISOString(),
                modelUsed: 'gemini-4-live',
                bargeIn: true,
              },
            ]);
            pendingOut = '';
            setStreamingAgent('');
          }
        } else if (msg.type === 'turn_complete') {
          const added: ChatTurnWithProof[] = [];
          if (pendingIn.trim()) {
            added.push({
              id: `t-${Date.now()}-in`,
              role: 'caller',
              text: pendingIn.trim(),
              timestamp: new Date().toISOString(),
            });
            pendingIn = '';
            setStreamingCaller('');
          }
          if (pendingOut.trim()) {
            added.push({
              id: `t-${Date.now()}-out`,
              role: 'agent',
              text: pendingOut.trim(),
              timestamp: new Date().toISOString(),
              modelUsed: 'gemini-4-live',
            });
            pendingOut = '';
            setStreamingAgent('');
          }
          if (added.length > 0) {
            setTranscript((prev) => [...prev, ...added]);
          }
        } else if (msg.type === 'tool_trace' && msg.trace) {
          onDataMutated();
        } else if (msg.type === 'error') {
          setLiveError(msg.message ?? 'Live voice session encountered an error.');
          stopLiveCall();
        }
      };

      ws.onopen = () => {
        const inputCtx = new AudioContext({ sampleRate: 16000 });
        console.log("Actual mic sample rate:", inputCtx.sampleRate);
        inputAudioCtxRef.current = inputCtx;
        const source = inputCtx.createMediaStreamSource(stream);
        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        processorRef.current = processor;

        processor.onaudioprocess = (e) => {
          if (micMutedRef.current || ws.readyState !== WebSocket.OPEN) {
            inputLevelRef.current = 0;
            return;
          }
          const samples = e.inputBuffer.getChannelData(0);
          let sum = 0;
          for (let i = 0; i < samples.length; i += 16) {
            sum += samples[i] * samples[i];
          }
          const rms = Math.sqrt(sum / (samples.length / 16));
          inputLevelRef.current = Math.min(1, rms * 5);

          if (agentSpeakingRef.current && rms > 0.065) {
            playback.interrupt();
          }

          const base64 = float32ToPcm16Base64(samples);
          ws.send(JSON.stringify({ type: 'audio', data: base64 }));
        };

        source.connect(processor);
        processor.connect(inputCtx.destination);
      };

      ws.onclose = () => {
        setVoiceConnected(false);
        setVoiceConnecting(false);
      };
    } catch (err) {
      setLiveError(
        err instanceof Error
          ? `${err.message}. You can continue chatting below with Gemini TTS voice playback.`
          : 'Microphone unavailable. Typed turns still speak aloud via Gemini TTS.',
      );
      setVoiceConnecting(false);
    }
  };

  const triggerManualBargeIn = () => {
    playbackRef.current?.interrupt();
    stopTtsAudio();
    setAgentSpeaking(false);
    setBargeInCount((c) => c + 1);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'barge_in' }));
    }
  };

  const handleSendText = async (overrideText?: string) => {
    const content = (overrideText ?? textInput).trim();
    if (!content || sendingText) return;
    if (!overrideText) setTextInput('');

    if (agentSpeaking) {
      triggerManualBargeIn();
    }

    if (voiceConnected && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      playbackRef.current?.interrupt();
      setTranscript((prev) => [
        ...prev,
        {
          id: `t-${Date.now()}-c`,
          role: 'caller',
          text: content,
          timestamp: new Date().toISOString(),
        },
      ]);
      wsRef.current.send(JSON.stringify({ type: 'text', text: content }));
      return;
    }

    setSendingText(true);
    setLiveError(null);
    const optimisticTurn: ChatTurnWithProof = {
      id: `t-${Date.now()}-c`,
      role: 'caller',
      text: content,
      timestamp: new Date().toISOString(),
    };
    setTranscript((prev) => [...prev, optimisticTurn]);

    try {
      const res = await fetch('/api/agent/turn', {
        method: 'POST',
        headers: authHeaders(authToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          sessionId: simSessionId,
          message: content,
          speakAudio: speakTts,
          languageMode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error ?? 'Failed to process agent turn');
      }

      setLastLatencyMs(data.latencyMs);
      if (speakTts && data.audioWavBase64) {
        playWavBase64(data.audioWavBase64);
      }

      const turnTraces = Array.isArray(data.toolTraces) ? (data.toolTraces as ToolTraceEvent[]) : [];
      setTranscript((prev) => [
        ...prev,
        {
          id: `t-${Date.now()}-a`,
          role: 'agent',
          text: data.replyText,
          audioWavBase64: data.audioWavBase64,
          timestamp: new Date().toISOString(),
          latencyMs: data.latencyMs,
          modelUsed: data.modelUsed,
        },
      ]);

      if (turnTraces.length > 0) {
        if (turnTraces.some((t) => t.toolName === 'create_reminder')) {
          setPanelTab('tasks');
        } else if (
          turnTraces.some((t) =>
            ['book_appointment', 'book_custom_appointment', 'reschedule_appointment', 'cancel_appointment'].includes(
              t.toolName,
            ),
          )
        ) {
          setPanelTab('actions');
        }
      }
      onDataMutated();
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setSendingText(false);
    }
  };

  const handleCancelAppointment = async (aptId: string) => {
    await fetch(`/api/appointments/${aptId}/cancel`, {
      method: 'POST',
      headers: authHeaders(authToken),
    });
    onDataMutated();
  };

  const handleToggleReminder = async (remId: string) => {
    await fetch(`/api/reminders/${remId}/toggle`, {
      method: 'POST',
      headers: authHeaders(authToken),
    });
    onDataMutated();
  };

  const handleDeleteReminder = async (remId: string) => {
    await fetch(`/api/reminders/${remId}`, {
      method: 'DELETE',
      headers: authHeaders(authToken),
    });
    onDataMutated();
  };

  const activeAppointments = appointments.filter((a) => a.status !== 'cancelled');
  const openSlotCount = slots.filter((s) => s.status === 'available').length;
  const openRemindersCount = reminders.filter((r) => r.status === 'open').length;
  const activeFaultCount = [
    chaos.simulateApiTimeout,
    chaos.simulateSlotRaceCondition,
    chaos.simulateHumanUnavailable,
  ].filter(Boolean).length;
  const hasConversation = transcript.length > 0 || Boolean(streamingCaller) || Boolean(streamingAgent);
  const latestAgentReply = [...transcript].reverse().find((t) => t.role === 'agent')?.text;

  return (
    <div className="flex flex-col justify-between min-h-[calc(100vh-5.5rem)] space-y-5">
      {liveError && (
        <div className="flex items-start justify-between gap-4 rounded-xl border border-amber-500/40 bg-amber-950/50 px-4 py-3 text-xs text-amber-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>{liveError}</span>
          </div>
          <button
            onClick={() => setLiveError(null)}
            className="text-xs font-medium text-amber-300 hover:underline whitespace-nowrap shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Stage Row: Center Hero / Conversation + Right Helper & Actions Panel */}
      <div className="flex flex-1 flex-col lg:flex-row items-stretch gap-6">
        {/* Center Acoustic Orb Stage & Manual-Scroll Transcript */}
        <div className="flex-1 flex flex-col justify-between min-w-0">
          {!hasConversation ? (
            <div className="flex flex-1 flex-col items-center justify-center py-4 text-center relative">
              {!panelOpen && (
                <button
                  type="button"
                  onClick={() => setPanelOpen(true)}
                  className="absolute right-0 top-0 inline-flex items-center gap-1.5 rounded-full border border-[#18334b] bg-[#07131f] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-[#14f1d9]/50"
                >
                  <PanelRightOpen className="h-3.5 w-3.5 text-[#14f1d9]" />
                  Open Assistant Panel
                </button>
              )}

              {/* Display Headline matching reference */}
              <div className="max-w-2xl space-y-2.5 px-2">
                <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-white leading-[1.12] [text-wrap:balance]">
                  Hey there.
                  <br />
                  What’s on <span className="text-[#14f1d9]">your mind?</span>
                </h1>
                <div className="inline-flex flex-col items-center">
                  <p className="text-base sm:text-lg text-slate-200 font-medium">
                    Talk naturally. Get things done.
                  </p>
                  <svg width="160" height="10" viewBox="0 0 160 10" fill="none" className="mt-0.5" aria-hidden="true">
                    <path
                      d="M4 7C42 2.5 108 1.5 156 6.5"
                      stroke="#14f1d9"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                    />
                  </svg>
                </div>
              </div>

              {/* Luminous Cyan Acoustic Orb + Flowing Soundwave Canvas */}
              <div className="relative my-6 w-full max-w-2xl flex items-center justify-center h-52">
                <canvas
                  ref={wingCanvasRef}
                  className="pointer-events-none absolute inset-0 h-full w-full"
                  aria-hidden="true"
                />

                {/* Outer subtle sonic concentric rings */}
                <div className="pointer-events-none absolute h-52 w-52 rounded-full border border-[#14f1d9]/10" />
                <div className="pointer-events-none absolute h-44 w-44 rounded-full border border-[#14f1d9]/20" />

                {/* Interactive Central Glowing Orb */}
                <button
                  type="button"
                  onClick={() => (voiceConnected ? stopLiveCall() : void startLiveCall())}
                  disabled={voiceConnecting}
                  aria-label={voiceConnected ? 'End live voice call' : 'Tap to speak with BOLO AI'}
                  className={`orb-breathe relative z-10 flex h-36 w-36 items-center justify-center rounded-full border transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#14f1d9] ${
                    voiceConnected
                      ? 'border-[#14f1d9] shadow-[0_0_55px_rgba(20,241,217,0.65)]'
                      : 'border-[#22d3ee]/60 shadow-[0_0_45px_rgba(20,241,217,0.42)]'
                  }`}
                  style={{
                    background:
                      'radial-gradient(circle at 32% 28%, rgba(165, 243, 252, 0.9), rgba(20, 241, 217, 0.52) 32%, rgba(8, 52, 92, 0.85) 68%, rgba(4, 18, 36, 0.96) 100%)',
                  }}
                >
                  <svg width="54" height="38" viewBox="0 0 54 38" fill="none" aria-hidden="true">
                    <rect x="4" y="14" width="4" height="10" rx="2" fill="#e0f2fe" opacity="0.7" />
                    <rect x="12" y="9" width="4.5" height="20" rx="2.25" fill="#67e8f9" opacity="0.9" />
                    <rect x="20.5" y="4" width="5" height="30" rx="2.5" fill="#ffffff" />
                    <rect x="29.5" y="7" width="4.5" height="24" rx="2.25" fill="#14f1d9" />
                    <rect x="38" y="11" width="4.5" height="16" rx="2.25" fill="#67e8f9" opacity="0.9" />
                    <rect x="46" y="15" width="4" height="8" rx="2" fill="#e0f2fe" opacity="0.7" />
                  </svg>
                </button>
              </div>

              {/* Status Line + Tap to speak CTA */}
              <div className="space-y-3">
                <div className="inline-flex items-center gap-2 text-xs font-medium text-slate-200">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      agentSpeaking
                        ? 'bg-sky-400'
                        : voiceConnected
                          ? 'bg-[#14f1d9]'
                          : 'bg-emerald-400'
                    }`}
                  />
                  <span>
                    {voiceConnecting
                      ? 'Connecting live audio...'
                      : agentSpeaking
                        ? 'BOLO AI speaking...'
                        : voiceConnected
                          ? 'Listening live · 16kHz'
                          : 'Ready when you are'}
                  </span>
                  {lastLatencyMs !== null && (
                    <span className="font-mono tabular-nums text-slate-400">· {lastLatencyMs} ms</span>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  {!voiceConnected ? (
                    <button
                      type="button"
                      onClick={() => void startLiveCall()}
                      disabled={voiceConnecting}
                      className="inline-flex items-center gap-2.5 rounded-full border border-[#14f1d9]/75 bg-[#061822]/90 px-7 py-3 text-sm font-semibold text-white shadow-[0_0_26px_rgba(20,241,217,0.28)] transition-all hover:bg-[#0b2733] hover:shadow-[0_0_32px_rgba(20,241,217,0.45)] disabled:opacity-60 whitespace-nowrap"
                    >
                      <Mic className="h-4 w-4 text-[#14f1d9]" />
                      {voiceConnecting ? 'Connecting...' : 'Tap to speak'}
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setMicMuted((m) => !m)}
                        className={`inline-flex items-center gap-2 rounded-full border px-5 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                          micMuted
                            ? 'border-amber-400/70 bg-amber-950/60 text-amber-200'
                            : 'border-[#193852] bg-[#071522] text-slate-200 hover:border-[#14f1d9]/50'
                        }`}
                      >
                        {micMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4 text-[#14f1d9]" />}
                        {micMuted ? 'Unmute Mic' : 'Mute Mic'}
                      </button>

                      <button
                        type="button"
                        onClick={stopLiveCall}
                        className="inline-flex items-center gap-2 rounded-full bg-red-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-red-500 whitespace-nowrap"
                      >
                        <PhoneOff className="h-4 w-4" />
                        End Call
                      </button>
                    </>
                  )}

                  {agentSpeaking && (
                    <button
                      type="button"
                      onClick={triggerManualBargeIn}
                      className="inline-flex items-center gap-2 rounded-full bg-amber-400 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-amber-300 whitespace-nowrap"
                    >
                      <Hand className="h-3.5 w-3.5" />
                      Interrupt
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            /* Active Conversation Stage — Compact Orb Bar + Manual-Scroll Transcript (AUTO-SCROLL OFF) */
            <div className="flex-1 flex flex-col rounded-2xl border border-[#142d42] bg-[#06111c]/90 overflow-hidden mb-4">
              {/* Compact Acoustic Control Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#12263a] bg-[#040c14] px-5 py-3">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => (voiceConnected ? stopLiveCall() : void startLiveCall())}
                    className={`flex h-9 w-9 items-center justify-center rounded-full border shrink-0 transition-colors ${
                      voiceConnected
                        ? 'border-[#14f1d9] bg-[#0a2b35] text-[#14f1d9]'
                        : 'border-[#1b3a54] bg-[#081726] text-[#14f1d9] hover:border-[#14f1d9]'
                    }`}
                    title={voiceConnected ? 'End live call' : 'Start live mic call'}
                  >
                    <Mic className="h-4 w-4" />
                  </button>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">
                      BOLO AI Conversation · {currentUser.name}
                    </p>
                    <p className="font-mono tabular-nums text-[11px] text-slate-400 truncate">
                      {voiceConnected ? 'Listening 16kHz' : 'Ready'}
                      {lastLatencyMs !== null ? ` · ${lastLatencyMs} ms` : ''}
                      {bargeInCount > 0 ? ` · ${bargeInCount} barge-ins` : ''}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {voiceConnected && (
                    <>
                      <button
                        type="button"
                        onClick={() => setMicMuted((m) => !m)}
                        className="rounded-full border border-[#193852] bg-[#071522] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-[#14f1d9]/50"
                      >
                        {micMuted ? 'Unmute' : 'Mute'}
                      </button>
                      <button
                        type="button"
                        onClick={stopLiveCall}
                        className="rounded-full bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500"
                      >
                        End Call
                      </button>
                    </>
                  )}
                  {agentSpeaking && (
                    <button
                      type="button"
                      onClick={triggerManualBargeIn}
                      className="rounded-full bg-amber-400 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-300"
                    >
                      Interrupt
                    </button>
                  )}
                  {!panelOpen && (
                    <button
                      type="button"
                      onClick={() => setPanelOpen(true)}
                      className="inline-flex items-center gap-1 rounded-full border border-[#18334b] bg-[#07131f] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-[#14f1d9]/50"
                    >
                      <PanelRightOpen className="h-3.5 w-3.5 text-[#14f1d9]" />
                      Helper
                    </button>
                  )}
                </div>
              </div>

              {/* Manual Scroll Transcript Box (NO auto-scroll!) */}
              <div className="h-[390px] overflow-y-auto px-5 py-4 space-y-4">
                {transcript.map((turn) => (
                  <div
                    key={turn.id}
                    className={`flex flex-col ${turn.role === 'caller' ? 'items-end' : 'items-start'}`}
                  >
                    <div className="mb-1 flex items-center gap-2 text-[11px] text-slate-400">
                      <span className="font-medium text-slate-300">
                        {turn.role === 'caller' ? 'You' : 'BOLO AI'}
                      </span>
                      {turn.latencyMs !== undefined && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{turn.latencyMs} ms</span>
                        </>
                      )}
                      {turn.bargeIn && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-400">Interrupted</span>
                        </>
                      )}
                      {turn.audioWavBase64 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <button
                            type="button"
                            onClick={() => playWavBase64(turn.audioWavBase64!)}
                            className="inline-flex items-center gap-1 font-medium text-[#14f1d9] hover:underline"
                          >
                            <Volume2 className="h-3 w-3" />
                            Replay Voice
                          </button>
                        </>
                      )}
                    </div>
                    <div
                      className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                        turn.role === 'caller'
                          ? 'bg-[#0e2d3a] border border-[#14f1d9]/30 text-white'
                          : 'bg-[#091726] border border-[#152d42] text-slate-100'
                      }`}
                    >
                      {turn.text}
                    </div>
                  </div>
                ))}

                {streamingCaller && (
                  <div className="flex flex-col items-end">
                    <span className="mb-1 text-[11px] text-slate-400">You (speaking)</span>
                    <div className="max-w-[85%] rounded-2xl bg-[#0e2d3a]/80 border border-[#14f1d9]/25 px-4 py-2.5 text-sm text-slate-100">
                      {streamingCaller}
                    </div>
                  </div>
                )}

                {streamingAgent && (
                  <div className="flex flex-col items-start">
                    <span className="mb-1 text-[11px] text-[#14f1d9]">BOLO AI (speaking)</span>
                    <div className="max-w-[85%] rounded-2xl border border-[#14f1d9]/40 bg-[#081b2a] px-4 py-2.5 text-sm text-slate-100">
                      {streamingAgent}
                    </div>
                  </div>
                )}

                {sendingText && (
                  <div className="flex flex-col items-start">
                    <div className="rounded-2xl border border-[#16334a] bg-[#081523] px-4 py-2.5 text-xs text-[#14f1d9]">
                      BOLO AI is thinking and running verified workspace checks...
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Bottom Full-Width Message Bar (mirrors screenshot) */}
          <div className="space-y-3 pt-1">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSendText();
              }}
              className="flex items-center gap-3 rounded-full border border-[#18344c] bg-[#081523]/95 px-4 py-2 shadow-[0_8px_32px_rgba(0,0,0,0.45)] focus-within:border-[#14f1d9]/60 transition-colors"
            >
              <Keyboard className="h-4 w-4 text-slate-400 shrink-0 ml-1" />
              <input
                type="text"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder={
                  voiceConnected
                    ? 'Type into live Gemini 4 voice call...'
                    : 'Or type your message...'
                }
                className="flex-1 bg-transparent py-1.5 text-sm text-white placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={sendingText || !textInput.trim()}
                aria-label="Send message"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#14f1d9] text-[#031819] transition-colors hover:bg-[#4df7e4] disabled:opacity-45 shrink-0"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>

            {/* Footer Privacy & Verification Line */}
            <div className="flex items-center justify-center gap-4 text-[11px] text-slate-400">
              <div className="h-px flex-1 bg-[#12263a]" />
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <ShieldCheck className="h-3.5 w-3.5 text-[#14f1d9]" />
                Your conversations stay yours · {activeAppointments.length} active bookings · {openRemindersCount} reminders
              </span>
              <div className="h-px flex-1 bg-[#12263a]" />
            </div>
          </div>
        </div>

        {/* Right Floating Glass Panel ("A little help, instantly" + Live Actions / Schedule / Tasks) */}
        {panelOpen && (
          <aside className="w-full lg:w-[340px] shrink-0 rounded-2xl border border-[#16334a] bg-[#071320]/95 backdrop-blur-xl flex flex-col overflow-hidden">
            {/* Panel Header */}
            <div className="flex items-center justify-between border-b border-[#12263a] px-4 py-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Sparkles className="h-4 w-4 text-amber-300" />
                <span>A little help, instantly</span>
              </div>
              <button
                type="button"
                onClick={() => setPanelOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-[#0d2133] hover:text-white"
                aria-label="Close helper panel"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Clean Single-Line Segmented Tabs */}
            <div className="flex items-center gap-1 border-b border-[#12263a] bg-[#050e17] px-3 py-2">
              {(
                [
                  { id: 'helper', label: 'Helper' },
                  { id: 'actions', label: `Actions (${actionReceipts.length})` },
                  { id: 'schedule', label: `Bookings (${activeAppointments.length})` },
                  { id: 'tasks', label: `Tasks (${openRemindersCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPanelTab(tab.id)}
                  className={`flex-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    panelTab === tab.id
                      ? 'bg-[#0e2438] text-[#14f1d9] border border-[#14f1d9]/30'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Panel Body */}
            <div className="flex-1 overflow-y-auto p-4 max-h-[470px]">
              {panelTab === 'helper' && (
                <div className="space-y-4">
                  {/* Sleek Inline SVG Holographic Voice Companion */}
                  <div className="flex flex-col items-center pt-1">
                    <div className="relative flex items-center justify-center">
                      <div className="absolute h-20 w-20 rounded-full bg-[#14f1d9]/15 blur-xl" />
                      <svg width="88" height="84" viewBox="0 0 88 84" fill="none" aria-hidden="true">
                        <rect x="20" y="14" width="48" height="38" rx="16" fill="#0d2336" stroke="#22d3ee" strokeWidth="1.5" />
                        <rect x="13" y="25" width="7" height="16" rx="3.5" fill="#14f1d9" />
                        <rect x="68" y="25" width="7" height="16" rx="3.5" fill="#14f1d9" />
                        <rect x="27" y="21" width="34" height="24" rx="10" fill="#04101b" />
                        <path d="M33 32C34 29.5 37.5 29.5 38.5 32" stroke="#14f1d9" strokeWidth="2.5" strokeLinecap="round" />
                        <path d="M49.5 32C50.5 29.5 54 29.5 55 32" stroke="#14f1d9" strokeWidth="2.5" strokeLinecap="round" />
                        <path d="M39 38.5C41.5 40.5 46.5 40.5 49 38.5" stroke="#67e8f9" strokeWidth="2" strokeLinecap="round" />
                        <path d="M29 56C29 51.5 34 49 44 49C54 49 59 51.5 59 56V69C59 72 56 75 44 75C32 75 29 72 29 69V56Z" fill="#0c2032" stroke="#1b3f5e" strokeWidth="1.5" />
                        <circle cx="44" cy="61" r="4.5" fill="#14f1d9" opacity="0.85" />
                      </svg>
                    </div>

                    {/* Speech Bubble */}
                    <div className="mt-2 w-full rounded-xl border border-[#193852] bg-[#0a1b2c] px-3.5 py-3 text-xs leading-relaxed text-slate-100">
                      {latestAgentReply
                        ? latestAgentReply.slice(0, 145) + (latestAgentReply.length > 145 ? '...' : '')
                        : '“Haan, bilkul. Batao, kis cheez mein help chahiye?”'}
                    </div>

                    {/* Interactive Play Waveform Bar */}
                    <div className="mt-3 flex w-full items-center gap-3 rounded-xl border border-[#122a40] bg-[#05101b] px-3 py-2">
                      <button
                        type="button"
                        onClick={() => void playHelperGreetingAudio()}
                        aria-label={helperSamplePlaying ? 'Stop voice sample' : 'Play voice sample'}
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-[#14f1d9] text-[#031819] hover:bg-[#4df7e4] shrink-0 transition-colors"
                      >
                        {helperSamplePlaying ? <Square className="h-3.5 w-3.5 fill-current" /> : <Play className="h-3.5 w-3.5 fill-current ml-0.5" />}
                      </button>

                      <div className="flex flex-1 items-center gap-1 h-6" aria-hidden="true">
                        {[5, 9, 14, 20, 12, 18, 22, 15, 10, 17, 21, 13, 8, 16, 11, 7, 13, 9].map((barH, i) => (
                          <span
                            key={i}
                            className={`flex-1 rounded-full transition-colors ${
                              helperSamplePlaying ? 'bg-[#14f1d9]' : 'bg-[#1c5266]'
                            }`}
                            style={{ height: `${barH}px` }}
                          />
                        ))}
                      </div>

                      <span className="font-mono tabular-nums text-[11px] text-slate-400">
                        {lastLatencyMs ? `${lastLatencyMs}ms` : '0:04'}
                      </span>
                    </div>
                  </div>

                  {/* Try asking buttons */}
                  <div className="space-y-2 pt-1">
                    <p className="text-[11px] font-medium text-slate-400">Try asking:</p>
                    <div className="grid grid-cols-2 gap-2">
                      {tryAskingPrompts.map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          disabled={sendingText}
                          onClick={() => void handleSendText(p.text)}
                          className="rounded-xl border border-[#18334b] bg-[#0a1827] px-2.5 py-2 text-left text-[11px] font-medium text-slate-200 hover:border-[#14f1d9]/60 hover:text-[#14f1d9] disabled:opacity-50 transition-colors truncate"
                          title={p.text}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Quick Summary Line */}
                  <div className="border-t border-[#12263a] pt-3 flex items-center justify-between text-[11px] text-slate-400 font-mono tabular-nums">
                    <span>{openSlotCount} slots open</span>
                    <span>${metrics.costPerResolvedCallUsd.toFixed(4)} / call</span>
                  </div>
                </div>
              )}

              {panelTab === 'actions' && (
                <div className="divide-y divide-[#12263a]">
                  {actionReceipts.length === 0 ? (
                    <div className="py-12 text-center text-xs text-slate-400 leading-relaxed">
                      Verified bookings, cancellations, reminders, and webhooks for {currentUser.name} will appear here.
                    </div>
                  ) : (
                    actionReceipts.slice(0, 15).map((act) => (
                      <div key={act.id} className="py-3 flex items-start justify-between gap-2.5">
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#14f1d9]" />
                            <span className="truncate">{act.title}</span>
                          </div>
                          <p className="text-[11px] text-slate-300 leading-relaxed">{act.detail}</p>
                          <p className="font-mono tabular-nums text-[10px] text-slate-500">
                            {new Date(act.timestamp).toLocaleTimeString()}
                          </p>
                        </div>
                        {act.appointmentId && act.actionType !== 'booking_cancelled' && (
                          <button
                            type="button"
                            onClick={() =>
                              void downloadAuthenticatedIcs(
                                act.appointmentId!,
                                act.confirmationCode ?? 'invite',
                                authToken,
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-[#18334b] bg-[#0a1827] px-2 py-1 text-[10px] font-medium text-slate-200 hover:border-[#14f1d9]/50 whitespace-nowrap shrink-0"
                          >
                            <Download className="h-3 w-3" />
                            .ics
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}

              {panelTab === 'schedule' && (
                <div className="divide-y divide-[#12263a]">
                  {activeAppointments.length === 0 ? (
                    <div className="py-12 text-center text-xs text-slate-400 leading-relaxed">
                      No active bookings for {currentUser.name}. Ask BOLO AI to schedule any meeting or advisory slot.
                    </div>
                  ) : (
                    activeAppointments.map((apt) => (
                      <div key={apt.id} className="py-3 space-y-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-medium text-white truncate">
                            <span className="font-mono font-semibold text-[#14f1d9]">{apt.confirmationCode}</span>
                            <span aria-hidden="true"> · </span>
                            {apt.service}
                          </p>
                          <p className="font-mono tabular-nums text-[11px] text-slate-400 truncate">
                            {apt.date} {apt.time} · {apt.doctorName}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              void downloadAuthenticatedIcs(apt.id, apt.confirmationCode, authToken)
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-[#18334b] bg-[#0a1827] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-[#14f1d9]/50"
                          >
                            <Download className="h-3 w-3" />
                            Export .ics
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCancelAppointment(apt.id)}
                            className="rounded-lg border border-red-500/30 bg-red-950/30 px-2.5 py-1 text-[11px] font-medium text-red-300 hover:bg-red-950/60"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {panelTab === 'tasks' && (
                <div className="divide-y divide-[#12263a]">
                  {reminders.length === 0 ? (
                    <div className="py-12 text-center text-xs text-slate-400 leading-relaxed">
                      No reminders yet. Tell BOLO AI to save any reminder or follow-up task.
                    </div>
                  ) : (
                    reminders.map((rem) => (
                      <div key={rem.id} className="py-3 flex items-center justify-between gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => void handleToggleReminder(rem.id)}
                          className="flex items-start gap-2.5 text-left min-w-0 flex-1"
                        >
                          <input
                            type="checkbox"
                            checked={rem.status === 'completed'}
                            readOnly
                            className="mt-0.5 h-3.5 w-3.5 rounded border-[#224663] bg-[#0a1827] accent-[#14f1d9]"
                          />
                          <div className="min-w-0">
                            <p
                              className={`font-medium truncate ${
                                rem.status === 'completed' ? 'line-through text-slate-500' : 'text-white'
                              }`}
                            >
                              {rem.title}
                            </p>
                            <p className="font-mono text-[10px] text-slate-400">
                              {rem.dueDateTime} · {rem.category}
                            </p>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteReminder(rem.id)}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-red-950/40 hover:text-red-300 shrink-0"
                          title="Delete reminder"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Compact Collapsible Fault Injection Footer */}
            <div className="border-t border-[#12263a] bg-[#050e17]">
              <button
                type="button"
                onClick={() => setShowFaultControls((v) => !v)}
                className="flex w-full items-center justify-between px-4 py-2.5 text-[11px] font-medium text-slate-300 hover:text-white"
              >
                <span className="inline-flex items-center gap-1.5">
                  <CalendarCheck className="h-3.5 w-3.5 text-[#14f1d9]" />
                  Resilience Fault Simulation
                  {activeFaultCount > 0 && (
                    <span className="font-mono text-amber-400">· {activeFaultCount} active</span>
                  )}
                </span>
                {showFaultControls ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              </button>

              {showFaultControls && (
                <div className="border-t border-[#12263a] px-4 py-3 space-y-2">
                  {(
                    [
                      { key: 'simulateApiTimeout', label: 'Calendar Timeout (3000ms)' },
                      { key: 'simulateSlotRaceCondition', label: 'Slot Taken Race Condition' },
                      { key: 'simulateHumanUnavailable', label: 'Human Desk Offline' },
                    ] as const
                  ).map((item) => {
                    const active = chaos[item.key];
                    return (
                      <div key={item.key} className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-300">{item.label}</span>
                        <button
                          type="button"
                          onClick={() => void onToggleChaos(item.key)}
                          className={`rounded-md border px-2 py-0.5 font-semibold whitespace-nowrap ${
                            active
                              ? 'border-red-500/50 bg-red-950/50 text-red-300'
                              : 'border-[#18334b] bg-[#0a1827] text-slate-400 hover:text-white'
                          }`}
                        >
                          {active ? 'Active' : 'Nominal'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
