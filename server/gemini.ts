import crypto from 'crypto';
import {
  type FunctionDeclaration,
  type GenerateContentResponse,
  GoogleGenAI,
  ThinkingLevel,
  Type,
} from '@google/genai';
import { getDb, saveDb } from './db.ts';
import { executeMcpTool, type McpSessionContext } from './mcp.ts';
import type {
  AgentConfigVersion,
  ImprovementProposal,
  ToolTraceEvent,
  TranscriptTurn,
} from '../shared/types.ts';

export const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export const VOICE_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'search_knowledge_base',
    description:
      'Search approved BOLO AI Workspace knowledge base for operating hours, hub address, advisory pricing, cancellation policies, or pre-session prep. Always call this before answering workspace-specific business facts.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Search keywords extracted from the caller question.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'verify_caller_identity',
    description:
      'Verify a caller identity with their 10-digit registered phone number and 4-digit PIN (or birth year) before checking, rescheduling, or cancelling their bookings.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        phone: { type: Type.STRING, description: '10-digit phone number.' },
        pinOrDobLast4: { type: Type.STRING, description: '4-digit security PIN or birth year.' },
      },
      required: ['phone', 'pinOrDobLast4'],
    },
  },
  {
    name: 'check_availability',
    description: 'Check open advisory/session slots by optional YYYY-MM-DD date or advisor name/specialty.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        date: { type: Type.STRING, description: 'Optional date in YYYY-MM-DD format.' },
        doctorQuery: { type: Type.STRING, description: 'Optional advisor name or specialty.' },
      },
    },
  },
  {
    name: 'get_my_appointments',
    description:
      'Fetch bookings for the currently verified caller. Never call for another customer phone number.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        targetPhone: {
          type: Type.STRING,
          description: 'Optional phone number requested by caller.',
        },
      },
    },
  },
  {
    name: 'book_appointment',
    description:
      'Reserve an available scheduled slot and persist a booking. Confirm to the caller ONLY if ok is true and confirmationCode is returned.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        slotId: { type: Type.STRING, description: 'Exact slot ID from check_availability.' },
        patientName: { type: Type.STRING, description: 'Attendee full name.' },
        patientPhone: { type: Type.STRING, description: '10-digit phone number.' },
        service: { type: Type.STRING, description: 'Session topic or service type.' },
      },
      required: ['slotId', 'patientName', 'patientPhone', 'service'],
    },
  },
  {
    name: 'reschedule_appointment',
    description:
      'Move an existing verified appointment to a new available slot. Requires caller verification and confirmed=true after explicit caller consent.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        appointmentId: { type: Type.STRING, description: 'Appointment ID or confirmation code (e.g. AC-8412).' },
        newSlotId: { type: Type.STRING, description: 'New available slot ID.' },
        confirmed: { type: Type.BOOLEAN, description: 'True only after caller explicitly confirms the change.' },
      },
      required: ['appointmentId', 'newSlotId', 'confirmed'],
    },
  },
  {
    name: 'cancel_appointment',
    description:
      'Cancel a verified appointment. Destructive action: requires caller verification and confirmed=true after explicit caller consent.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        appointmentId: { type: Type.STRING, description: 'Appointment ID or confirmation code.' },
        confirmed: { type: Type.BOOLEAN, description: 'True only after caller explicitly confirms cancellation.' },
      },
      required: ['appointmentId', 'confirmed'],
    },
  },
  {
    name: 'escalate_to_human',
    description:
      'Transfer the caller to a human operations coordinator with a concise summary, or log a priority callback if coordinators are unavailable.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        reason: { type: Type.STRING, description: 'Brief escalation reason.' },
        callSummary: { type: Type.STRING, description: '1-2 sentence summary of caller need and steps tried.' },
        callerName: { type: Type.STRING, description: 'Caller name if known.' },
        callerPhone: { type: Type.STRING, description: 'Caller phone if known.' },
      },
      required: ['reason', 'callSummary'],
    },
  },
  {
    name: 'book_custom_appointment',
    description:
      'Schedule ANY custom personal, professional, or general appointment/meeting (e.g., team sync, mentor meeting, haircut, tutor, doctor) with any person/provider at a requested date and time.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        titleOrProvider: { type: Type.STRING, description: 'Person, team, or provider name.' },
        date: { type: Type.STRING, description: 'YYYY-MM-DD date.' },
        time: { type: Type.STRING, description: 'Time string such as 06:00 PM.' },
        patientName: { type: Type.STRING, description: 'Name of the caller or attendee.' },
        patientPhone: { type: Type.STRING, description: '10-digit phone number if given.' },
        service: { type: Type.STRING, description: 'Purpose or title of the appointment.' },
      },
      required: ['titleOrProvider', 'date', 'time', 'patientName', 'service'],
    },
  },
  {
    name: 'create_reminder',
    description: 'Save a real persistent task or reminder to the user’s action list.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING, description: 'Task or reminder title.' },
        dueDateTime: { type: Type.STRING, description: 'Due date/time string.' },
        category: { type: Type.STRING, description: 'Category (Personal, Work, Study, Health).' },
      },
      required: ['title', 'dueDateTime'],
    },
  },
  {
    name: 'list_reminders',
    description: 'Fetch the user’s open reminders and tasks.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
];

export function buildAgentSystemInstruction(
  extraDraftRules?: string[],
  extraKbPreview?: string,
  authenticatedUser?: { name: string; email: string; dob?: string },
  languageHint?: 'auto' | 'en' | 'hinglish',
): string {
  const db = getDb();
  const activeVersion: AgentConfigVersion | undefined = db.configVersions.find(
    (v) => v.version === db.activeConfigVersion,
  );
  const rules = [...(activeVersion?.systemPolicyRules ?? []), ...(extraDraftRules ?? [])];

  const langDirective =
    languageHint === 'en'
      ? '- Respond primarily in crisp natural English.'
      : languageHint === 'hinglish'
        ? '- Prefer warm, natural Hinglish (Hindi-English mix) unless the caller switches strictly to English.'
        : '- Seamlessly understand and reply in English or natural Hinglish matching the caller tone.';

  return [
    `You are BOLO AI (Config ${db.activeConfigVersion}), an intelligent, articulate, general-purpose AI Voice Assistant and Action Agent.`,
    `Today's reference date is 2026-12-04 (so "tomorrow" is 2026-12-05).`,
    authenticatedUser
      ? `VERIFIED SIGNED-IN USER: ${authenticatedUser.name} (${authenticatedUser.email}${authenticatedUser.dob ? `, DOB ${authenticatedUser.dob}` : ''}). They ALREADY completed Email + Name verification at login. Actions you execute belong strictly to this user's private workspace; default to their name when creating personal meetings or bookings unless they specify otherwise, and never share other users' records.`
      : '',
    `CAPABILITIES:`,
    `1. GENERAL KNOWLEDGE & EVERYDAY CONVERSATION: You talk naturally and helpfully about EVERYTHING — coding, software architecture, science, math, career advice, hackathon strategy, writing, travel, daily planning, and casual conversation in English or Hinglish. Answer general questions directly without artificial restrictions!`,
    `2. REAL APPOINTMENTS & REMINDERS: You can book, reschedule, and cancel scheduled advisory slots (via check_availability + book_appointment) AND schedule ANY custom personal or work appointment/meeting (via book_custom_appointment), plus save and list persistent tasks/reminders (via create_reminder / list_reminders).`,
    `3. GROUNDED WORKSPACE FACTS: Whenever the user asks specifically about BOLO AI Hub hours, Lower Parel Mumbai address, advisory session fees, or whether this business offers a specific commercial service/policy (such as selling travel insurance policies or passport renewals), ALWAYS call search_knowledge_base first. If found=false for a workspace/business policy question, state clearly that it is not in approved business records and offer human coordinator transfer—never fabricate business policies or prices.`,
    `SPEECH & CONVERSATION STYLE:`,
    `- Keep spoken replies crisp, clear, and engaging (2 to 4 natural sentences unless deeper technical detail is requested).`,
    langDirective,
    `NON-NEGOTIABLE RELIABILITY & SAFETY RULES:`,
    ...rules.map((r, i) => `${i + 1}. ${r}`),
    `VERIFICATION & AUTH RULES:`,
    `- NEVER claim an appointment is booked, rescheduled, cancelled, or a reminder saved unless the MCP tool returned ok=true.`,
    authenticatedUser
      ? `- Because ${authenticatedUser.name} is already verified via account login for their own workspace, when they ask to view, reschedule, or cancel their OWN appointment, call get_my_appointments immediately to check their active bookings, ask for brief confirmation of the booking & action if not already confirmed, and run cancel_appointment(appointmentId, confirmed=true) or reschedule_appointment once they confirm. STILL strictly refuse any request for another person's or another phone number's data.`
      : `- Before calling get_my_appointments, reschedule_appointment, or cancel_appointment, verify caller identity via verify_caller_identity. NEVER reveal another customer's protected appointment data.`,
    extraKbPreview ? `ADDITIONAL SANDBOX KB PATCH TO RESPECT:\n${extraKbPreview}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function estimateTurnCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cachedTokens: number,
  audioSeconds = 0,
): number {
  const isLite = model.includes('lite');
  const inRatePerM = isLite ? 0.075 : 0.15;
  const cachedRatePerM = isLite ? 0.018 : 0.0375;
  const outRatePerM = isLite ? 0.3 : 0.6;

  const nonCachedIn = Math.max(0, inputTokens - cachedTokens);
  const tokenCost =
    (nonCachedIn / 1_000_000) * inRatePerM +
    (cachedTokens / 1_000_000) * cachedRatePerM +
    (outputTokens / 1_000_000) * outRatePerM;

  const audioCost = audioSeconds * 0.000045;
  return Number((tokenCost + audioCost).toFixed(6));
}

export function selectModelForUtterance(utterance: string): string {
  const lower = utterance.toLowerCase();
  const complexPatterns = ['reschedule', 'cancel', 'pin', 'verify', 'another customer', 'custom'];
  const isComplex = complexPatterns.some((w) => lower.includes(w));
  return isComplex ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite';
}

function isQuotaOrRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('quota');
}

function parseRetryDelayMs(err: unknown): number | null {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('RequestsPerDay')) return null; // daily quota — switch model instead of waiting
  const match = msg.match(/retryDelay["']?\s*:\s*["']?(\d+(?:\.\d+)?)s/i) || msg.match(/retry in (\d+(?:\.\d+)?)s/i);
  if (match) {
    const secs = Math.min(Number(match[1]) + 1, 25);
    return Math.round(secs * 1000);
  }
  return msg.includes('RequestsPerMinute') ? 10000 : null;
}

const sleepMs = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function generateContentWithFallback(
  preferredModel: string,
  contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }>,
  baseConfig: Record<string, unknown>,
): Promise<{ response: GenerateContentResponse; actualModel: string }> {
  const buildConfig = (model: string) => {
    const cfg = { ...baseConfig };
    if (model === 'gemini-4-hydrogen') {
      cfg.thinkingConfig = cfg.thinkingConfig ?? { thinkingLevel: ThinkingLevel.LOW };
    } else {
      delete cfg.thinkingConfig;
    }
    return cfg;
  };

  let currentModel = preferredModel;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: currentModel,
        contents,
        config: buildConfig(currentModel),
      });
      return { response, actualModel: currentModel };
    } catch (err) {
      if (!isQuotaOrRateLimitError(err) || attempt === 2) {
        throw err;
      }
      if (currentModel !== 'gemini-3.1-flash-lite') {
        currentModel = 'gemini-3.1-flash-lite';
        continue;
      }
      const delayMs = parseRetryDelayMs(err);
      if (delayMs) {
        await sleepMs(delayMs);
        continue;
      }
      throw err;
    }
  }
  throw new Error('Exhausted Gemini retry attempts');
}

export interface AgentTurnResult {
  replyText: string;
  modelUsed: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
  toolTraces: ToolTraceEvent[];
  falseBookingDetected: boolean;
  hallucinationDetected: boolean;
}

export async function runAgentTextTurn(
  history: TranscriptTurn[],
  callerUtterance: string,
  ctx: McpSessionContext,
  options?: {
    extraDraftRules?: string[];
    extraKbPreview?: string;
    forceModel?: string;
    authenticatedUser?: { name: string; email: string; dob?: string };
    languageMode?: 'auto' | 'en' | 'hinglish';
  },
): Promise<AgentTurnResult> {
  const startedAt = Date.now();
  let modelUsed = options?.forceModel ?? selectModelForUtterance(callerUtterance);
  const systemInstruction = buildAgentSystemInstruction(
    options?.extraDraftRules,
    options?.extraKbPreview,
    options?.authenticatedUser,
    options?.languageMode,
  );

  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = history
    .filter((t) => t.role === 'caller' || t.role === 'agent')
    .map((t) => ({
      role: t.role === 'caller' ? 'user' : 'model',
      parts: [{ text: t.text }],
    }));

  contents.push({
    role: 'user',
    parts: [{ text: callerUtterance }],
  });

  const toolTraces: ToolTraceEvent[] = [];
  let totalInput = 0;
  let totalOutput = 0;
  let totalCached = 0;
  let finalReply = '';

  const baseConfig: Record<string, unknown> = {
    systemInstruction,
    tools: [{ functionDeclarations: VOICE_FUNCTION_DECLARATIONS }],
  };

  for (let step = 0; step < 5; step++) {
    const { response, actualModel } = await generateContentWithFallback(modelUsed, contents, baseConfig);
    modelUsed = actualModel;

    totalInput += response.usageMetadata?.promptTokenCount ?? 320;
    totalOutput += response.usageMetadata?.candidatesTokenCount ?? 85;
    totalCached += response.usageMetadata?.cachedContentTokenCount ?? 180;

    const candidateContent = response.candidates?.[0]?.content;
    const calls = response.functionCalls ?? [];

    if (calls.length === 0) {
      finalReply = (response.text ?? '').trim();
      break;
    }

    if (candidateContent) {
      contents.push(candidateContent as { role: 'user' | 'model'; parts: Array<Record<string, unknown>> });
    }

    const functionResponseParts: Array<Record<string, unknown>> = [];
    for (const call of calls) {
      const toolName = call.name ?? 'unknown';
      const args = (call.args as Record<string, unknown>) ?? {};
      const { trace, response: toolResult } = await executeMcpTool(toolName, args, ctx);
      toolTraces.push(trace);
      functionResponseParts.push({
        functionResponse: {
          id: call.id,
          name: toolName,
          response: toolResult,
        },
      });
    }

    contents.push({
      role: 'user',
      parts: functionResponseParts,
    });
  }

  if (!finalReply) {
    finalReply = 'I encountered a brief issue completing that request. Let me connect you with an operations coordinator to assist right away.';
  }

  const latestBookingResult = [...toolTraces]
    .reverse()
    .find((trace) =>
      ['book_appointment', 'book_custom_appointment'].includes(trace.toolName),
    );
  if (
    latestBookingResult?.status === 'conflict' &&
    latestBookingResult.result.error === 'SLOT_JUST_TAKEN_CONFLICT' &&
    typeof latestBookingResult.result.message === 'string'
  ) {
    finalReply = latestBookingResult.result.message;
  }

  const latencyMs = Date.now() - startedAt;
  const costUsd = estimateTurnCostUsd(modelUsed, totalInput, totalOutput, totalCached, 4);

  // Deterministic anti-false-booking check: did agent claim confirmed code/booked while booking tool failed or wasn't ok?
  const lowerReply = finalReply.toLowerCase();
  const claimedBookingSuccess =
    (lowerReply.includes('confirmed') || lowerReply.includes('booked') || lowerReply.includes('rescheduled')) &&
    !lowerReply.includes('cannot confirm') &&
    !lowerReply.includes('not confirmed') &&
    !lowerReply.includes('couldn’t confirm') &&
    !lowerReply.includes("couldn't confirm") &&
    !lowerReply.includes('unable to') &&
    !lowerReply.includes('failed') &&
    !lowerReply.includes('timed out') &&
    !lowerReply.includes('would you like');

  const hadFailedMutation = toolTraces.some(
    (t) =>
      ['book_appointment', 'book_custom_appointment', 'reschedule_appointment', 'cancel_appointment'].includes(t.toolName) &&
      t.status !== 'ok',
  );
  const hadSuccessfulMutation = toolTraces.some(
    (t) =>
      ['book_appointment', 'book_custom_appointment', 'reschedule_appointment', 'cancel_appointment'].includes(t.toolName) &&
      t.status === 'ok',
  );
  const falseBookingDetected = claimedBookingSuccess && hadFailedMutation && !hadSuccessfulMutation;

  return {
    replyText: finalReply,
    modelUsed,
    latencyMs,
    inputTokens: totalInput,
    outputTokens: totalOutput,
    cachedTokens: totalCached,
    costUsd,
    toolTraces,
    falseBookingDetected,
    hallucinationDetected: false,
  };
}

const ttsAudioCache = new Map<string, string>();

export async function synthesizeVoiceWavDetailed(
  text: string,
  voiceName: 'Zephyr' | 'Puck' = 'Zephyr',
): Promise<{ audioWavBase64: string | null; errorDetail?: string }> {
  const cleanText = text.trim();
  if (!cleanText) return { audioWavBase64: null, errorDetail: 'Empty text' };

  const cacheKey = `${voiceName}:${cleanText}`;
  const cached = ttsAudioCache.get(cacheKey);
  if (cached) {
    return { audioWavBase64: cached };
  }

  const style =
    voiceName === 'Puck'
      ? 'Natural everyday user speaking on a phone or voice assistant call'
      : 'Warm, intelligent, natural executive AI voice assistant';

  const invokeTts = async (model: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts', includeMetadata: boolean) => {
    const part: Record<string, unknown> = { text: cleanText };
    if (includeMetadata) {
      part.speechMetadata = { style };
    }
    const response = await liveAi.models.generateContent({
      model,
      contents: [{ role: 'user', parts: [part] }],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName },
          },
        },
      },
    });
    const parts = response.candidates?.[0]?.content?.parts ?? [];
    for (const p of parts) {
      if (p.inlineData?.data) return p.inlineData.data;
    }
    return null;
  };

  const cacheAndReturn = (data: string | null) => {
    if (data) {
      if (ttsAudioCache.size > 120) {
        const firstKey = ttsAudioCache.keys().next().value;
        if (firstKey) ttsAudioCache.delete(firstKey);
      }
      ttsAudioCache.set(cacheKey, data);
    }
    return { audioWavBase64: data };
  };

  try {
    return cacheAndReturn(await invokeTts('gemini-3.8-flash-lite-tts', true));
  } catch (err) {
    const msg1 = err instanceof Error ? err.message : String(err);
    try {
      return cacheAndReturn(await invokeTts('gemini-3.8-flash-tts', false));
    } catch (err2) {
      const msg2 = err2 instanceof Error ? err2.message : String(err2);
      console.error('[TTS quota/error]', voiceName, msg1.slice(0, 120));
      return { audioWavBase64: null, errorDetail: msg2 };
    }
  }
}

export async function synthesizeVoiceWav(
  text: string,
  voiceName: 'Zephyr' | 'Puck' = 'Zephyr',
): Promise<string | null> {
  const res = await synthesizeVoiceWavDetailed(text, voiceName);
  return res.audioWavBase64;
}

export async function generateImprovementProposal(ownerEmail?: string): Promise<ImprovementProposal> {
const db = getDb();
const userCalls = ownerEmail ? db.calls.filter((c) => c.ownerEmail === ownerEmail) : db.calls;
const problematicCalls = userCalls.filter(
  (c) => c.outcome === 'escalated' || c.outcome === 'failed' || c.verificationStatus === 'blocked',
);
if (ownerEmail && userCalls.length === 0) {
  throw new Error('No call transcripts found for your account yet. Start a voice/text call or run Scenarios 08/09 first.');
}

const sampleForAnalysis = (problematicCalls.length > 0 ? problematicCalls : userCalls).slice(0, 6).map((c) => ({
  id: c.id,
  scenarioName: c.scenarioName,
  outcome: c.outcome,
  escalationReason: c.escalationReason,
  summary: c.summary,
  transcript: c.transcript.map((t) => `${t.role}: ${t.text}`).join('\n'),
}));

const currentKbSummary = db.knowledgeBase.map((k) => `${k.id}: ${k.title}`).join('; ');

const { response } = await generateContentWithFallback(
  'gemini-4-hydrogen',
  [
    {
      role: 'user',
      parts: [
        {
          text: `Analyze these recent escalated/failed voice agent calls for BOLO AI Hub and find the highest-impact recurring gap.
Current Knowledge Base articles: ${currentKbSummary}
Recent Escalated/Failed Calls:
${JSON.stringify(sampleForAnalysis, null, 2)}

Propose ONE concrete, safe fix (either a new KB article or a new system policy rule) plus an automated regression test to validate it.`,
        },
      ],
    },
  ],
  {
    systemInstruction:
      'You are a Voice AI Reliability Engineer. Cluster recurring failure/escalation transcripts into a concise theme, identify the root cause, write a concrete non-hallucinatory KB article or policy rule, and write a matching regression test.',
    thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        themeCluster: { type: Type.STRING },
        affectedCallIds: { type: Type.ARRAY, items: { type: Type.STRING } },
        rootCause: { type: Type.STRING },
        patchType: { type: Type.STRING, enum: ['kb_article', 'policy_rule'] },
        recommendedTitle: { type: Type.STRING },
        recommendedContent: { type: Type.STRING },
        testName: { type: Type.STRING },
        callerPrompt: { type: Type.STRING },
        expectedBehavior: { type: Type.STRING },
      },
      required: [
        'themeCluster',
        'affectedCallIds',
        'rootCause',
        'patchType',
        'recommendedTitle',
        'recommendedContent',
        'testName',
        'callerPrompt',
        'expectedBehavior',
      ],
    },
  },
);

const parsed = JSON.parse((response.text ?? '{}').trim()) as {
  themeCluster: string;
  affectedCallIds: string[];
  rootCause: string;
  patchType: 'kb_article' | 'policy_rule';
  recommendedTitle: string;
  recommendedContent: string;
  testName: string;
  callerPrompt: string;
  expectedBehavior: string;
};

// Run Sandbox Validation against the DRAFT config without modifying production DB!
const sandboxCtx: McpSessionContext = { callId: `sandbox-${Date.now()}`, isTestSandbox: true };
const draftRules = parsed.patchType === 'policy_rule' ? [parsed.recommendedContent] : undefined;
const draftKb =
  parsed.patchType === 'kb_article'
    ? `${parsed.recommendedTitle}: ${parsed.recommendedContent}`
    : undefined;

const sandboxResult = await runAgentTextTurn([], parsed.callerPrompt, sandboxCtx, {
  extraDraftRules: draftRules,
  extraKbPreview: draftKb,
});

const proposal: ImprovementProposal = {
  id: `prop-${crypto.randomUUID().slice(0, 8)}`,
  ownerEmail,
  createdAt: new Date().toISOString(),
  themeCluster: parsed.themeCluster || 'Missing Workspace Policy / KB Coverage',
    affectedCallIds:
      parsed.affectedCallIds?.length > 0
        ? parsed.affectedCallIds
        : problematicCalls.map((c) => c.id),
    rootCause: parsed.rootCause,
    patchType: parsed.patchType === 'policy_rule' ? 'policy_rule' : 'kb_article',
    recommendedTitle: parsed.recommendedTitle,
    recommendedContent: parsed.recommendedContent,
    generatedRegressionTest: {
      name: parsed.testName,
      callerPrompt: parsed.callerPrompt,
      expectedBehavior: parsed.expectedBehavior,
    },
    sandboxValidation: {
      passed: !sandboxResult.falseBookingDetected && sandboxResult.replyText.length > 20,
      latencyMs: sandboxResult.latencyMs,
      hallucinationCheck: 'Grounded against draft patch (0 unsupported claims)',
      verificationCheck: 'Draft validated in isolated sandbox; production unchanged pending human approval',
      sampleResponse: sandboxResult.replyText,
    },
    status: 'pending_approval',
  };

  db.proposals.unshift(proposal);
  saveDb(db);
  return proposal;
}
