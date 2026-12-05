export type VerificationStatus = 'verified' | 'blocked' | 'recovered' | 'pending' | 'failed';

export type CallOutcome = 'resolved' | 'escalated' | 'failed' | 'in_progress';

export interface ClinicDoctor {
  id: string;
  name: string;
  specialty: string;
  consultationFeeInr: number;
}

export interface TimeSlot {
  id: string;
  doctorId: string;
  doctorName: string;
  date: string; // YYYY-MM-DD
  time: string; // e.g. "10:00 AM"
  status: 'available' | 'booked' | 'held';
}

export interface UserAccount {
  id: string;
  email: string;
  name: string;
  dob?: string; // Optional YYYY-MM-DD
  createdAt: string;
  lastLoginAt: string;
}

export interface PatientRecord {
  id: string;
  email?: string;
  name: string;
  phone: string;
  pin4: string;
  dobLast4: string;
  preferredLanguage: 'en' | 'hi-en';
}

export interface Appointment {
  id: string;
  ownerEmail?: string;
  confirmationCode: string;
  patientId: string;
  patientName: string;
  patientPhone: string;
  doctorId: string;
  doctorName: string;
  service: string;
  date: string;
  time: string;
  slotId: string;
  status: 'confirmed' | 'rescheduled' | 'cancelled';
  createdAt: string;
  updatedAt: string;
  verifiedByBackend: boolean;
}

export interface KnowledgeArticle {
  id: string;
  title: string;
  category: 'hours' | 'pricing' | 'policy' | 'location' | 'preparation' | 'emergency';
  content: string;
  keywords: string[];
  updatedAt: string;
  versionAdded: string;
}

export interface ToolTraceEvent {
  id: string;
  timestamp: string;
  toolName: string;
  mcpMethod: string;
  args: Record<string, unknown>;
  result: Record<string, unknown>;
  status: 'ok' | 'denied' | 'timeout' | 'conflict';
  durationMs: number;
  verified: boolean;
}

export interface TranscriptTurn {
  id: string;
  role: 'caller' | 'agent' | 'system';
  text: string;
  timestamp: string;
  latencyMs?: number;
  modelUsed?: string;
  bargeIn?: boolean;
}

export interface CallRecord {
  id: string;
  ownerEmail?: string;
  channel: 'live-webrtc' | 'text-sim' | 'regression-suite';
  scenarioName?: string;
  callerPhone?: string;
  callerName?: string;
  startedAt: string;
  endedAt?: string;
  outcome: CallOutcome;
  verificationStatus: VerificationStatus;
  falseBookingCount: number;
  hallucinationDetected: boolean;
  bargeInCount: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  firstAudioMs: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  audioSeconds: number;
  totalCostUsd: number;
  configVersion: string;
  summary: string;
  escalationReason?: string;
  transcript: TranscriptTurn[];
  toolTraces: ToolTraceEvent[];
}

export interface HandoffTicket {
  id: string;
  ownerEmail?: string;
  callId: string;
  callerName: string;
  callerPhone: string;
  reason: string;
  callSummary: string;
  mode: 'live_transfer' | 'callback_fallback';
  status: 'queued' | 'accepted' | 'completed';
  createdAt: string;
}

export interface ChaosConfig {
  simulateApiTimeout: boolean;
  simulateSlotRaceCondition: boolean;
  simulateHumanUnavailable: boolean;
}

export interface AgentConfigVersion {
  version: string;
  createdAt: string;
  approvedBy: string;
  notes: string;
  systemPolicyRules: string[];
  routingStrategy: {
    fastModel: string;
    reasoningModel: string;
    liveVoiceModel: string;
    promptCachingEnabled: boolean;
  };
}

export interface ImprovementProposal {
  id: string;
  ownerEmail?: string;
  createdAt: string;
  themeCluster: string;
  affectedCallIds: string[];
  rootCause: string;
  patchType: 'kb_article' | 'policy_rule';
  recommendedTitle: string;
  recommendedContent: string;
  generatedRegressionTest: {
    name: string;
    callerPrompt: string;
    expectedBehavior: string;
  };
  sandboxValidation: {
    passed: boolean;
    latencyMs: number;
    hallucinationCheck: string;
    verificationCheck: string;
    sampleResponse: string;
  };
  status: 'pending_approval' | 'approved' | 'rejected' | 'rolled_back';
  deployedVersion?: string;
}

export interface TestScenarioSpec {
  id: string;
  number: string;
  title: string;
  category: string;
  callerTurns: string[];
  requiresChaos?: Partial<ChaosConfig>;
  testBargeIn?: boolean;
  expectedAssertions: string[];
}

export interface TestScenarioResult {
  scenarioId: string;
  number: string;
  title: string;
  passed: boolean;
  latencyMs: number;
  costUsd: number;
  falseBookingDetected: boolean;
  hallucinationDetected: boolean;
  assertions: { label: string; passed: boolean; detail: string }[];
  transcript: TranscriptTurn[];
  toolTraces: ToolTraceEvent[];
  executedAt: string;
}

export interface TaskReminder {
  id: string;
  ownerEmail?: string;
  title: string;
  dueDateTime: string;
  category: string;
  status: 'open' | 'completed';
  createdAt: string;
}

export interface ActionReceipt {
  id: string;
  ownerEmail?: string;
  timestamp: string;
  actionType:
    | 'booking_created'
    | 'booking_rescheduled'
    | 'booking_cancelled'
    | 'handoff_created'
    | 'identity_verified'
    | 'kb_lookup'
    | 'webhook_dispatched'
    | 'reminder_created';
  title: string;
  detail: string;
  confirmationCode?: string;
  appointmentId?: string;
  ticketId?: string;
  webhookStatus?: string;
  verified: boolean;
}

export interface WebhookDelivery {
  id: string;
  ownerEmail?: string;
  timestamp: string;
  event: string;
  targetUrl: string;
  statusCode: number | null;
  ok: boolean;
  detail: string;
}

export interface OverviewMetrics {
  totalCalls: number;
  resolvedCalls: number;
  escalatedCalls: number;
  failedCalls: number;
  taskCompletionRate: number;
  falseBookingConfirmations: number;
  unsupportedHallucinationRate: number;
  p50TurnLatencyMs: number;
  p95TurnLatencyMs: number;
  transferSuccessRate: number;
  totalSpendUsd: number;
  costPerResolvedCallUsd: number;
  estimatedSavingsPercent: number;
  activeConfigVersion: string;
}
