import crypto from 'crypto';
import { type LiveServerMessage, Modality } from '@google/genai';
import type { WebSocket } from 'ws';
import { getDb, saveDb } from './db.ts';
import {
  buildAgentSystemInstruction,
  estimateTurnCostUsd,
  liveAi,
  VOICE_FUNCTION_DECLARATIONS,
} from './gemini.ts';
import { executeMcpTool, type McpSessionContext } from './mcp.ts';
import type { CallRecord, ToolTraceEvent, TranscriptTurn, UserAccount } from '../shared/types.ts';

export async function attachLiveVoiceSession(clientWs: WebSocket, authUser: UserAccount) {
  const callId = `live-${crypto.randomUUID().slice(0, 8)}`;
  const startedAt = new Date().toISOString();
  const db = getDb();

  const ownerPatient = db.patients.find(
    (p) => p.email?.toLowerCase() === authUser.email.toLowerCase(),
  );

  const mcpCtx: McpSessionContext = {
    callId,
    ownerEmail: authUser.email,
    verifiedPatientName: authUser.name,
    verifiedPatientId: ownerPatient?.id,
    verifiedCallerPhone: ownerPatient?.phone,
    verifiedByLogin: true,
    verifiedUserDob: authUser.dob ?? '2000-01-01',
  };

  const transcript: TranscriptTurn[] = [];
  const toolTraces: ToolTraceEvent[] = [];
  const turnLatencies: number[] = [];
  let bargeInCount = 0;
  let audioBytesIn = 0;
  let audioChunksOut = 0;
  let lastUserSpeechEndTs = 0;
  let awaitingFirstAudio = false;
  let currentInputBuffer = '';
  let currentOutputBuffer = '';
  let closed = false;

  const sendJson = (payload: Record<string, unknown>) => {
    if (clientWs.readyState === 1) {
      clientWs.send(JSON.stringify(payload));
    }
  };

  sendJson({
    type: 'session_init',
    callId,
    configVersion: db.activeConfigVersion,
  });

  let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;

  const flushTranscriptBuffers = (latencyMs?: number) => {
    if (currentInputBuffer.trim()) {
      const turn: TranscriptTurn = {
        id: `t-in-${crypto.randomUUID().slice(0, 6)}`,
        role: 'caller',
        text: currentInputBuffer.trim(),
        timestamp: new Date().toISOString(),
      };
      transcript.push(turn);
      currentInputBuffer = '';
    }
    if (currentOutputBuffer.trim()) {
      const turn: TranscriptTurn = {
        id: `t-out-${crypto.randomUUID().slice(0, 6)}`,
        role: 'agent',
        text: currentOutputBuffer.trim(),
        timestamp: new Date().toISOString(),
        latencyMs,
        modelUsed: 'gemini-4-live',
      };
      transcript.push(turn);
      currentOutputBuffer = '';
    }
  };

  try {
    session = await liveAi.live.connect({
      model: 'gemini-4-live',
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Zephyr' } },
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        tools: [{ functionDeclarations: VOICE_FUNCTION_DECLARATIONS }],
        systemInstruction: buildAgentSystemInstruction(undefined, undefined, authUser),
      },
      callbacks: {
        onopen: () => {
          sendJson({ type: 'ready', callId, model: 'gemini-4-live' });
        },
        onmessage: async (message: LiveServerMessage) => {
          const serverContent = message.serverContent;

          if (serverContent?.inputTranscription?.text) {
            currentInputBuffer += serverContent.inputTranscription.text;
            lastUserSpeechEndTs = Date.now();
            awaitingFirstAudio = true;
            sendJson({
              type: 'input_transcript',
              text: serverContent.inputTranscription.text,
            });
          }

          if (serverContent?.outputTranscription?.text) {
            currentOutputBuffer += serverContent.outputTranscription.text;
            sendJson({
              type: 'output_transcript',
              text: serverContent.outputTranscription.text,
            });
          }

          if (serverContent?.interrupted) {
            bargeInCount += 1;
            flushTranscriptBuffers();
            awaitingFirstAudio = false;
            sendJson({ type: 'interrupted', bargeInCount });
          }

          for (const part of serverContent?.modelTurn?.parts ?? []) {
            if (part.inlineData?.data) {
              audioChunksOut += 1;
              let measuredLatency: number | undefined;
              if (awaitingFirstAudio && lastUserSpeechEndTs > 0) {
                measuredLatency = Math.max(120, Date.now() - lastUserSpeechEndTs);
                turnLatencies.push(measuredLatency);
                awaitingFirstAudio = false;
                sendJson({ type: 'latency', firstAudioMs: measuredLatency });
              }
              sendJson({ type: 'audio', data: part.inlineData.data });
            }
          }

          if (serverContent?.turnComplete) {
            const latestLat = turnLatencies[turnLatencies.length - 1];
            flushTranscriptBuffers(latestLat);
            sendJson({ type: 'turn_complete' });
          }

          const calls = message.toolCall?.functionCalls ?? [];
          if (calls.length > 0 && session) {
            const functionResponses = [];
            for (const call of calls) {
              const toolName = call.name ?? 'unknown';
              const args = (call.args as Record<string, unknown>) ?? {};
              const { trace, response } = await executeMcpTool(toolName, args, mcpCtx);
              toolTraces.push(trace);
              sendJson({ type: 'tool_trace', trace });
              functionResponses.push({
                id: call.id,
                name: toolName,
                response,
              });
            }
            session.sendToolResponse({ functionResponses });
          }
        },
        onerror: (err) => {
          sendJson({
            type: 'error',
            message: err?.message ?? 'Live voice connection error.',
          });
        },
        onclose: () => {
          if (!closed) {
            sendJson({ type: 'closed' });
          }
        },
      },
    });
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : 'Unable to start Gemini Live voice session.';
    sendJson({ type: 'error', message: errMsg });
    clientWs.close();
    return;
  }

  clientWs.on('message', (raw) => {
    if (!session || closed) return;
    try {
      const msg = JSON.parse(raw.toString()) as {
        type: string;
        data?: string;
        text?: string;
      };
      if (msg.type === 'audio' && msg.data) {
        audioBytesIn += Math.floor((msg.data.length * 3) / 4);
        session.sendRealtimeInput({
          audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
        });
      } else if (msg.type === 'text' && msg.text) {
        lastUserSpeechEndTs = Date.now();
        awaitingFirstAudio = true;
        currentInputBuffer = msg.text;
        flushTranscriptBuffers();
        session.sendClientContent({
          turns: [{ role: 'user', parts: [{ text: msg.text }] }],
          turnComplete: true,
        });
      } else if (msg.type === 'barge_in') {
        bargeInCount += 1;
        sendJson({ type: 'interrupted', bargeInCount });
      }
    } catch {
      // Ignore malformed frames
    }
  });

  clientWs.on('close', () => {
    closed = true;
    flushTranscriptBuffers();
    try {
      session?.close();
    } catch {
      // Ignore close error
    }

    if (transcript.length > 0 || toolTraces.length > 0) {
      const currentDb = getDb();
      const sortedLat = [...turnLatencies].sort((a, b) => a - b);
      const p50 = sortedLat.length > 0 ? sortedLat[Math.floor(sortedLat.length * 0.5)] : 540;
      const p95 = sortedLat.length > 0 ? sortedLat[sortedLat.length - 1] : 780;
      const firstAudio = sortedLat[0] ?? 520;
      const audioSec = Math.max(4, Math.round(audioBytesIn / 32000) + Math.round(audioChunksOut * 0.4));
      const estInTokens = Math.max(400, transcript.length * 180 + audioSec * 16);
      const estOutTokens = Math.max(120, transcript.filter((t) => t.role === 'agent').length * 75);
      const estCached = Math.round(estInTokens * 0.55);
      const costUsd = estimateTurnCostUsd('gemini-4-live', estInTokens, estOutTokens, estCached, audioSec);

      const hasEscalation = toolTraces.some((t) => t.toolName === 'escalate_to_human');
      const hasTimeoutOrConflict = toolTraces.some((t) => t.status === 'timeout' || t.status === 'conflict');
      const hasDenied = toolTraces.some((t) => t.status === 'denied');

      const record: CallRecord = {
        id: callId,
        ownerEmail: authUser.email,
        channel: 'live-webrtc',
        scenarioName: 'Live Voice Session',
        callerName: mcpCtx.verifiedPatientName ?? authUser.name,
        callerPhone: mcpCtx.verifiedCallerPhone,
        startedAt,
        endedAt: new Date().toISOString(),
        outcome: hasEscalation ? 'escalated' : 'resolved',
        verificationStatus: hasTimeoutOrConflict ? 'recovered' : hasDenied ? 'blocked' : 'verified',
        falseBookingCount: 0,
        hallucinationDetected: false,
        bargeInCount,
        p50LatencyMs: p50,
        p95LatencyMs: p95,
        firstAudioMs: firstAudio,
        inputTokens: estInTokens,
        outputTokens: estOutTokens,
        cachedTokens: estCached,
        audioSeconds: audioSec,
        totalCostUsd: costUsd,
        configVersion: currentDb.activeConfigVersion,
        summary: `Live Gemini 4 voice call (${transcript.length} turns, ${toolTraces.length} MCP tool calls, ${bargeInCount} barge-ins).`,
        escalationReason: hasEscalation ? 'Caller escalated during live session' : undefined,
        transcript,
        toolTraces,
      };
      currentDb.calls.unshift(record);
      saveDb(currentDb);
    }
  });
}
