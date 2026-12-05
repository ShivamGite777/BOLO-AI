import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { WebSocketServer } from 'ws';
import {
  buildAppointmentIcs,
  dispatchWebhookEvent,
  recordActionReceipt,
  validateWebhookUrl,
} from './server/actions.ts';
import {
  computeOverviewMetrics,
  getDb,
  resetUserWorkspace,
  saveDb,
  withDatabaseWriteLock,
} from './server/db.ts';
import { generateImprovementProposal, runAgentTextTurn, synthesizeVoiceWav, synthesizeVoiceWavDetailed } from './server/gemini.ts';
import { attachLiveVoiceSession } from './server/liveVoice.ts';
import { executeMcpTool, handleMcpJsonRpc, type McpSessionContext } from './server/mcp.ts';
import { runSingleScenario, STANDARD_TEST_SCENARIOS } from './server/testsSuite.ts';
import type { CallRecord, KnowledgeArticle, TranscriptTurn, UserAccount } from './shared/types.ts';

const PORT = Number(process.env.PORT ?? 3000);
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});
app.use(express.json({ limit: '4mb' }));

interface AuthRequest extends Request {
  authUser?: UserAccount;
  authToken?: string;
}

const activeAuthSessions = new Map<string, { user: UserAccount; expiresAt: number }>();
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    return token || null;
  }
  return null;
}

function resolveSessionUser(token: string | null): UserAccount | null {
  if (!token) return null;
  const session = activeAuthSessions.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    activeAuthSessions.delete(token);
    return null;
  }
  return session.user;
}

function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  const user = resolveSessionUser(token);
  if (!user || !token) {
    res.status(401).json({ error: 'Account login & verification required.' });
    return;
  }
  req.authUser = user;
  req.authToken = token;
  next();
}

function normalizeName(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, ' ');
}



// In-memory active text/simulated call sessions so multi-turn verification persists across HTTP turns
const activeTextSessions = new Map<
  string,
  {
    ownerEmail: string;
    ctx: McpSessionContext;
    transcript: TranscriptTurn[];
    toolTraces: CallRecord['toolTraces'];
    latencies: number[];
    totalIn: number;
    totalOut: number;
    totalCached: number;
    totalCost: number;
    falseBookingCount: number;
    startedAt: string;
  }
>();

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'bolo-ai-api', hasApiKey: Boolean(process.env.GEMINI_API_KEY) });
});

// Account Verification & Login (Email + Full Name)
app.post('/api/auth/login', (req, res) => {
  const rawEmail = String(req.body?.email ?? '').trim().toLowerCase();
  const rawName = String(req.body?.name ?? '').trim().replace(/\s+/g, ' ');

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  if (rawName.length < 2) {
    res.status(400).json({ error: 'Please enter your full name (at least 2 characters).' });
    return;
  }

  const db = getDb();
  let user = db.users.find((u) => u.email.toLowerCase() === rawEmail);
  const now = new Date().toISOString();

  if (user) {
    if (normalizeName(user.name) !== normalizeName(rawName)) {
      res.status(401).json({
        error:
          'Verification failed: Full Name does not match the registered account for this email.',
      });
      return;
    }
    user.lastLoginAt = now;
    saveDb(db);
  } else {
    user = {
      id: `usr-${crypto.randomUUID().slice(0, 8)}`,
      email: rawEmail,
      name: rawName,
      createdAt: now,
      lastLoginAt: now,
    };
    db.users.push(user);

    const existingPatient = db.patients.find((p) => p.email?.toLowerCase() === rawEmail);
    if (!existingPatient) {
      const hashDigits = String(crypto.createHash('sha256').update(rawEmail).digest().readUInt32BE(0)).padStart(8, '0').slice(0, 8);
      db.patients.push({
        id: `pat-${crypto.randomUUID().slice(0, 6)}`,
        email: rawEmail,
        name: rawName,
        phone: `99${hashDigits}`,
        pin4: '2026',
        dobLast4: '2000',
        preferredLanguage: 'en',
      });
    }
    saveDb(db);
  }

  const token = crypto.randomBytes(32).toString('hex');
  activeAuthSessions.set(token, {
    user,
    expiresAt: Date.now() + SESSION_TTL_MS,
  });

  res.json({ ok: true, token, user });
});

app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
  res.json({ ok: true, user: req.authUser });
});

app.post('/api/auth/logout', (req, res) => {
  const token = extractBearerToken(req);
  if (token) {
    activeAuthSessions.delete(token);
  }
  res.json({ ok: true });
});

app.get('/api/overview', requireAuth, (req: AuthRequest, res) => {
  const user = req.authUser!;
  const db = getDb();
  const userEmail = user.email.toLowerCase();

  const userAppointments = db.appointments.filter((a) => a.ownerEmail === userEmail);
  const userReminders = db.reminders.filter((r) => r.ownerEmail === userEmail);
  const userHandoffs = db.handoffs.filter((h) => h.ownerEmail === userEmail);
  const userActionReceipts = db.actionReceipts.filter((r) => r.ownerEmail === userEmail);
  const userCalls = db.calls.filter((c) => c.ownerEmail === userEmail);
  const userWebhookDeliveries = db.webhookDeliveries.filter(
    (w) => w.ownerEmail === userEmail,
  );
  const userProposals = db.proposals.filter((p) => p.ownerEmail === userEmail);

  res.json({
    user,
    metrics: computeOverviewMetrics(db, userCalls, userHandoffs),
    chaos: db.chaos,
    activeConfigVersion: db.activeConfigVersion,
    configVersions: db.configVersions,
    doctors: db.doctors,
    slots: db.slots,
    appointments: userAppointments,
    reminders: userReminders,
    knowledgeBase: db.knowledgeBase,
    handoffs: userHandoffs,
    actionReceipts: userActionReceipts,
    webhookUrl: db.webhookUrl,
    webhookDeliveries: userWebhookDeliveries,
    calls: userCalls,
    proposals: userProposals,
    scenarios: STANDARD_TEST_SCENARIOS,
  });
});

app.post('/api/chaos', requireAuth, (req, res) => {
  const db = getDb();
  const body = req.body ?? {};
  db.chaos = {
    simulateApiTimeout: Boolean(body.simulateApiTimeout ?? db.chaos.simulateApiTimeout),
    simulateSlotRaceCondition: Boolean(body.simulateSlotRaceCondition ?? db.chaos.simulateSlotRaceCondition),
    simulateHumanUnavailable: Boolean(body.simulateHumanUnavailable ?? db.chaos.simulateHumanUnavailable),
  };
  saveDb(db);
  res.json({ ok: true, chaos: db.chaos });
});

app.post('/api/reset-demo', requireAuth, (req: AuthRequest, res) => {
  const user = req.authUser!;
  const db = resetUserWorkspace(user.email);
  for (const [sid, sess] of activeTextSessions.entries()) {
    if (sess.ownerEmail === user.email) {
      activeTextSessions.delete(sid);
    }
  }
  const userCalls = db.calls.filter((c) => c.ownerEmail === user.email);
  const userHandoffs = db.handoffs.filter((h) => h.ownerEmail === user.email);
  res.json({ ok: true, metrics: computeOverviewMetrics(db, userCalls, userHandoffs) });
});

app.post('/api/kb', requireAuth, (req, res) => {
  const db = getDb();
  const { title, category, content, keywords } = req.body ?? {};
  if (!title || !content) {
    res.status(400).json({ error: 'Title and content are required.' });
    return;
  }
  const article: KnowledgeArticle = {
    id: `kb-${crypto.randomUUID().slice(0, 6)}`,
    title: String(title).trim(),
    category: category ?? 'policy',
    content: String(content).trim(),
    keywords: Array.isArray(keywords)
      ? keywords.map(String)
      : String(keywords ?? title)
          .toLowerCase()
          .split(/[\s,]+/)
          .filter(Boolean),
    updatedAt: new Date().toISOString(),
    versionAdded: db.activeConfigVersion,
  };
  db.knowledgeBase.unshift(article);
  saveDb(db);
  res.json({ ok: true, article });
});

app.delete('/api/kb/:id', requireAuth, (req, res) => {
  const db = getDb();
  const idx = db.knowledgeBase.findIndex((k) => k.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Article not found.' });
    return;
  }
  db.knowledgeBase.splice(idx, 1);
  saveDb(db);
  res.json({ ok: true });
});

app.get('/api/appointments/:id/ics', requireAuth, (req: AuthRequest, res) => {
  const db = getDb();
  const apt = db.appointments.find((a) => a.id === req.params.id);
  if (!apt) {
    res.status(404).send('Appointment not found');
    return;
  }
  if (apt.ownerEmail !== req.authUser!.email) {
    res.status(403).json({ error: 'Access denied: cannot export another user’s appointment.' });
    return;
  }
  const ics = buildAppointmentIcs(apt);
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="BOLO-AI-${apt.confirmationCode}.ics"`);
  res.send(ics);
});

app.post('/api/appointments/manual', requireAuth, async (req: AuthRequest, res) => {
  const user = req.authUser!;
  const { slotId, patientName, patientPhone, service } = req.body ?? {};
  const ctx: McpSessionContext = {
    callId: `desk-${Date.now()}`,
    ownerEmail: user.email,
    verifiedPatientName: user.name,
  };
  const { response } = await executeMcpTool(
    'book_appointment',
    {
      slotId,
      patientName: String(patientName || user.name).trim(),
      patientPhone,
      service: service || 'Advisory Consultation',
    },
    ctx,
  );
  if (!response.ok) {
    res.status(400).json(response);
    return;
  }
  res.json(response);
});

app.post('/api/appointments/:id/cancel', requireAuth, async (req: AuthRequest, res) => {
  const user = req.authUser!;
  const result = await withDatabaseWriteLock(() => {
    const db = getDb();
    const apt = db.appointments.find((a) => a.id === req.params.id);
    if (!apt || apt.status === 'cancelled') {
      return { status: 404 as const, error: 'Active appointment not found.' };
    }
    if (apt.ownerEmail !== user.email) {
      return { status: 403 as const, error: 'Access denied: cannot cancel another user’s appointment.' };
    }
    apt.status = 'cancelled';
    apt.updatedAt = new Date().toISOString();
    const slot = db.slots.find((s) => s.id === apt.slotId);
    if (slot) slot.status = 'available';
    saveDb(db);

    recordActionReceipt({
      ownerEmail: user.email,
      actionType: 'booking_cancelled',
      title: `Appointment Cancelled · ${apt.confirmationCode}`,
      detail: `Cancelled by ${user.name} (${apt.patientName}, ${apt.date} ${apt.time}) and slot released`,
      confirmationCode: apt.confirmationCode,
      appointmentId: apt.id,
      verified: true,
    });
    return { status: 200 as const, appointment: apt };
  });

  if (result.status !== 200) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  void dispatchWebhookEvent('appointment.cancelled', { appointment: result.appointment }, user.email);
  res.json({ ok: true, appointment: result.appointment });
});

app.post('/api/webhook', requireAuth, (req, res) => {
  const rawUrl = String(req.body?.webhookUrl ?? '').trim();
  const check = validateWebhookUrl(rawUrl);
  if (!check.valid) {
    res.status(400).json({ error: check.reason });
    return;
  }
  const db = getDb();
  db.webhookUrl = rawUrl;
  saveDb(db);
  res.json({ ok: true, webhookUrl: db.webhookUrl });
});

app.post('/api/webhook/test', requireAuth, async (req: AuthRequest, res) => {
  const user = req.authUser!;
  const db = getDb();
  if (!db.webhookUrl) {
    res.status(400).json({ error: 'Configure and save a webhook URL first.' });
    return;
  }
  const delivery = await dispatchWebhookEvent(
    'boloai.test_ping',
    {
      workspace: 'BOLO AI Operations Hub',
      accountEmail: user.email,
      activeConfigVersion: db.activeConfigVersion,
    },
    user.email,
  );
  res.json({ ok: Boolean(delivery?.ok), delivery });
});

app.post('/api/handoffs/:id/status', requireAuth, (req: AuthRequest, res) => {
  const user = req.authUser!;
  const db = getDb();
  const ticket = db.handoffs.find((h) => h.id === req.params.id);
  if (!ticket) {
    res.status(404).json({ error: 'Handoff ticket not found.' });
    return;
  }
  if (ticket.ownerEmail !== user.email) {
    res.status(403).json({ error: 'Access denied: cannot modify another user’s handoff ticket.' });
    return;
  }
  const nextStatus = req.body?.status;
  if (nextStatus === 'queued' || nextStatus === 'accepted' || nextStatus === 'completed') {
    ticket.status = nextStatus;
    saveDb(db);
  }
  res.json({ ok: true, ticket });
});

app.post('/api/reminders/:id/toggle', requireAuth, (req: AuthRequest, res) => {
  const user = req.authUser!;
  const db = getDb();
  const rem = db.reminders.find((r) => r.id === req.params.id);
  if (!rem) {
    res.status(404).json({ error: 'Reminder not found.' });
    return;
  }
  if (rem.ownerEmail !== user.email) {
    res.status(403).json({ error: 'Access denied: cannot modify another user’s reminder.' });
    return;
  }
  rem.status = rem.status === 'open' ? 'completed' : 'open';
  saveDb(db);
  res.json({ ok: true, reminder: rem });
});

app.delete('/api/reminders/:id', requireAuth, (req: AuthRequest, res) => {
  const user = req.authUser!;
  const db = getDb();
  const idx = db.reminders.findIndex((r) => r.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Reminder not found.' });
    return;
  }
  if (db.reminders[idx].ownerEmail !== user.email) {
    res.status(403).json({ error: 'Access denied: cannot delete another user’s reminder.' });
    return;
  }
  db.reminders.splice(idx, 1);
  saveDb(db);
  res.json({ ok: true });
});

// Real JSON-RPC 2.0 MCP Server Endpoint
app.post('/api/mcp', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.authUser!;
    const db = getDb();
    const ownerPatient = db.patients.find((p) => p.email?.toLowerCase() === user.email.toLowerCase());
    const result = await handleMcpJsonRpc(req.body ?? {}, {
      callId: `mcp-direct-${Date.now()}`,
      ownerEmail: user.email,
      verifiedPatientName: user.name,
      verifiedPatientId: ownerPatient?.id,
      verifiedCallerPhone: ownerPatient?.phone,
      verifiedByLogin: true,
      verifiedUserDob: user.dob,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({
      jsonrpc: '2.0',
      id: req.body?.id ?? null,
      error: { code: -32603, message: err instanceof Error ? err.message : 'Internal MCP error' },
    });
  }
});

// Multi-turn Voice-Text Turn Endpoint (authenticated & strictly user-scoped)
app.post('/api/agent/turn', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.authUser!;
    const { sessionId, message, reset, speakAudio = true, languageMode } = req.body ?? {};
    const sid = `${user.id}-${String(sessionId || crypto.randomUUID().slice(0, 8))}`;

    if (reset || !activeTextSessions.has(sid)) {
      const db = getDb();
      const ownerPatient = db.patients.find((p) => p.email?.toLowerCase() === user.email.toLowerCase());
      activeTextSessions.set(sid, {
        ownerEmail: user.email,
        ctx: {
          callId: sid,
          ownerEmail: user.email,
          verifiedPatientName: user.name,
          verifiedPatientId: ownerPatient?.id,
          verifiedCallerPhone: ownerPatient?.phone,
          verifiedByLogin: true,
          verifiedUserDob: user.dob,
        },
        transcript: [],
        toolTraces: [],
        latencies: [],
        totalIn: 0,
        totalOut: 0,
        totalCached: 0,
        totalCost: 0,
        falseBookingCount: 0,
        startedAt: new Date().toISOString(),
      });
    }

    if (!message || !String(message).trim()) {
      res.json({ ok: true, sessionId: sid });
      return;
    }

    const session = activeTextSessions.get(sid)!;
    if (session.ownerEmail !== user.email) {
      res.status(403).json({ error: 'Forbidden session access.' });
      return;
    }

    const callerTurn: TranscriptTurn = {
      id: `tc-${crypto.randomUUID().slice(0, 6)}`,
      role: 'caller',
      text: String(message).trim(),
      timestamp: new Date().toISOString(),
    };

    const langPref =
      languageMode === 'en' || languageMode === 'hinglish' ? languageMode : 'auto';
    const result = await runAgentTextTurn(session.transcript, callerTurn.text, session.ctx, {
      authenticatedUser: user,
      languageMode: langPref,
    });
    const audioWavBase64 = speakAudio ? await synthesizeVoiceWav(result.replyText) : null;

    const agentTurn: TranscriptTurn = {
      id: `ta-${crypto.randomUUID().slice(0, 6)}`,
      role: 'agent',
      text: result.replyText,
      timestamp: new Date().toISOString(),
      latencyMs: result.latencyMs,
      modelUsed: result.modelUsed,
    };

    session.transcript.push(callerTurn, agentTurn);
    session.toolTraces.push(...result.toolTraces);
    session.latencies.push(result.latencyMs);
    session.totalIn += result.inputTokens;
    session.totalOut += result.outputTokens;
    session.totalCached += result.cachedTokens;
    session.totalCost += result.costUsd;
    if (result.falseBookingDetected) session.falseBookingCount += 1;

    // Upsert CallRecord in DB strictly scoped to logged-in user
    const db = getDb();
    const sorted = [...session.latencies].sort((a, b) => a - b);
    const hasEsc = session.toolTraces.some((t) => t.toolName === 'escalate_to_human');
    const hasFault = session.toolTraces.some((t) => t.status === 'timeout' || t.status === 'conflict');
    const hasDenied = session.toolTraces.some((t) => t.status === 'denied');

    const callRecord: CallRecord = {
      id: sid,
      ownerEmail: user.email,
      channel: 'text-sim',
      scenarioName: 'Interactive Voice Call',
      callerName: session.ctx.verifiedPatientName ?? user.name,
      callerPhone: session.ctx.verifiedCallerPhone,
      startedAt: session.startedAt,
      endedAt: new Date().toISOString(),
      outcome: hasEsc ? 'escalated' : 'resolved',
      verificationStatus: session.falseBookingCount > 0 ? 'failed' : hasFault ? 'recovered' : hasDenied ? 'blocked' : 'verified',
      falseBookingCount: session.falseBookingCount,
      hallucinationDetected: false,
      bargeInCount: 0,
      p50LatencyMs: sorted[Math.floor(sorted.length * 0.5)] ?? result.latencyMs,
      p95LatencyMs: sorted[sorted.length - 1] ?? result.latencyMs,
      firstAudioMs: result.latencyMs,
      inputTokens: session.totalIn,
      outputTokens: session.totalOut,
      cachedTokens: session.totalCached,
      audioSeconds: session.transcript.length * 4,
      totalCostUsd: Number(session.totalCost.toFixed(6)),
      configVersion: db.activeConfigVersion,
      summary: `Live interactive call (${session.transcript.length} turns, ${session.toolTraces.length} verified MCP actions).`,
      escalationReason: hasEsc ? 'Escalated to coordinator during call' : undefined,
      transcript: [...session.transcript],
      toolTraces: [...session.toolTraces],
    };

    const existingIdx = db.calls.findIndex((c) => c.id === sid);
    if (existingIdx >= 0) db.calls[existingIdx] = callRecord;
    else db.calls.unshift(callRecord);
    saveDb(db);

    res.json({
      ok: true,
      sessionId: sid,
      replyText: result.replyText,
      audioWavBase64,
      modelUsed: result.modelUsed,
      latencyMs: result.latencyMs,
      costUsd: result.costUsd,
      toolTraces: result.toolTraces,
      verifiedCallerName: session.ctx.verifiedPatientName,
      callRecord,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to run agent turn.',
    });
  }
});

// Automated 10-Scenario Test Suite Runner
app.post('/api/tests/run/:scenarioId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const result = await runSingleScenario(req.params.scenarioId, {
      ownerEmail: req.authUser!.email,
    });
    res.json({ ok: true, result });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Scenario execution failed.',
    });
  }
});

// Streaming Live Demo Runner (emits caller & agent turns as NDJSON in real time)
app.post('/api/tests/stream/:scenarioId', requireAuth, async (req: AuthRequest, res) => {
  const withAudio = Boolean(req.body?.withAudio);
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');

  const writeLine = (payload: unknown) => {
    if (!res.writableEnded) {
      res.write(`${JSON.stringify(payload)}\n`);
    }
  };

  try {
    const result = await runSingleScenario(req.params.scenarioId, {
      withAudio,
      onEvent: (ev) => writeLine(ev),
      ownerEmail: req.authUser!.email,
    });

    writeLine({ type: 'complete', result });
    res.end();
  } catch (err) {
    writeLine({
      type: 'error',
      error: err instanceof Error ? err.message : 'Scenario demo execution failed.',
    });
    res.end();
  }
});

// Synthesize speech for Scenario Demo playback / replay (distinct voice for caller vs agent)
app.post('/api/tts', requireAuth, async (req, res) => {
  try {
    const text = String(req.body?.text ?? '').trim();
    if (!text) {
      res.status(400).json({ error: 'Text is required for voice synthesis.' });
      return;
    }
    const role = req.body?.role === 'caller' ? 'caller' : 'agent';
    const voiceName = role === 'caller' ? 'Puck' : 'Zephyr';
    const ttsRes = await synthesizeVoiceWavDetailed(text, voiceName);
    res.json({ ok: true, audioWavBase64: ttsRes.audioWavBase64, voiceName, ttsError: ttsRes.errorDetail });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Voice synthesis failed.',
    });
  }
});

// Self-Improving Voice Agent Loop (Grand Prize Track)
app.post('/api/improve/analyze', requireAuth, async (req: AuthRequest, res) => {
  try {
    const proposal = await generateImprovementProposal(req.authUser!.email);
    res.json({ ok: true, proposal });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to analyze call transcripts.',
    });
  }
});

app.post('/api/improve/proposals/:id/approve', requireAuth, (req: AuthRequest, res) => {
  const user = req.authUser!;
  const db = getDb();
  const prop = db.proposals.find((p) => p.id === req.params.id);
  if (!prop) {
    res.status(404).json({ error: 'Proposal not found.' });
    return;
  }
  if (prop.ownerEmail && prop.ownerEmail !== user.email) {
    res.status(403).json({ error: 'Access denied: cannot approve another user’s proposal.' });
    return;
  }
  if (prop.status !== 'pending_approval') {
    res.status(400).json({ error: `Proposal is already ${prop.status}.` });
    return;
  }

  const nextMinor = db.configVersions.length;
  const newVersion = `v1.${nextMinor}.0`;
  const currentConfig = db.configVersions.find((v) => v.version === db.activeConfigVersion) ?? db.configVersions[0];

  const nextRules = [...currentConfig.systemPolicyRules];
  if (prop.patchType === 'policy_rule') {
    nextRules.push(prop.recommendedContent);
  } else {
    const newArticle: KnowledgeArticle = {
      id: `kb-${crypto.randomUUID().slice(0, 6)}`,
      title: prop.recommendedTitle,
      category: 'emergency',
      content: prop.recommendedContent,
      keywords: prop.recommendedTitle
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 2),
      updatedAt: new Date().toISOString(),
      versionAdded: newVersion,
    };
    db.knowledgeBase.unshift(newArticle);
  }

  db.configVersions.unshift({
    version: newVersion,
    createdAt: new Date().toISOString(),
    approvedBy: user.name,
    notes: `Approved proposal ${prop.id}: ${prop.themeCluster}`,
    systemPolicyRules: nextRules,
    routingStrategy: { ...currentConfig.routingStrategy },
  });

  db.activeConfigVersion = newVersion;
  prop.status = 'approved';
  prop.deployedVersion = newVersion;
  saveDb(db);

  res.json({ ok: true, activeConfigVersion: newVersion, proposal: prop });
});

app.post('/api/improve/proposals/:id/reject', requireAuth, (req: AuthRequest, res) => {
  const user = req.authUser!;
  const db = getDb();
  const prop = db.proposals.find((p) => p.id === req.params.id);
  if (!prop) {
    res.status(404).json({ error: 'Proposal not found.' });
    return;
  }
  if (prop.ownerEmail && prop.ownerEmail !== user.email) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  prop.status = 'rejected';
  saveDb(db);
  res.json({ ok: true, proposal: prop });
});

app.post('/api/improve/rollback', requireAuth, (req: AuthRequest, res) => {
  const user = req.authUser!;
  const db = getDb();
  const targetVersion = String(req.body?.version ?? '');
  const found = db.configVersions.find((v) => v.version === targetVersion);
  if (!found) {
    res.status(404).json({ error: 'Target config version not found.' });
    return;
  }
  db.activeConfigVersion = found.version;
  for (const p of db.proposals) {
    if (
      (!p.ownerEmail || p.ownerEmail === user.email) &&
      p.deployedVersion &&
      p.deployedVersion !== found.version &&
      p.status === 'approved'
    ) {
      p.status = 'rolled_back';
    }
  }
  saveDb(db);
  res.json({ ok: true, activeConfigVersion: db.activeConfigVersion });
});

async function startServer() {
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
    if (reqUrl.pathname === '/ws/live-voice') {
      const token = reqUrl.searchParams.get('token');
      const authUser = resolveSessionUser(token);
      if (!authUser) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        void attachLiveVoiceSession(ws, authUser);
      });
    } else {
      socket.destroy();
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  const distDir = path.resolve(process.cwd(), 'dist');
  const distIndexPath = path.join(distDir, 'index.html');
  const serveBuiltAssets =
    process.env.NODE_ENV === 'production' ||
    (process.env.npm_lifecycle_event === 'start' && fs.existsSync(distIndexPath));

  if (!serveBuiltAssets) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(distIndexPath);
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`BOLO AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
