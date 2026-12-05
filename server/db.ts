import fs from 'fs';
import path from 'path';
import type {
  ActionReceipt,
  AgentConfigVersion,
  Appointment,
  CallRecord,
  ChaosConfig,
  ClinicDoctor,
  HandoffTicket,
  ImprovementProposal,
  KnowledgeArticle,
  OverviewMetrics,
  PatientRecord,
  TaskReminder,
  TimeSlot,
  UserAccount,
  WebhookDelivery,
} from '../shared/types.ts';

export interface DatabaseState {
  users: UserAccount[];
  doctors: ClinicDoctor[];
  slots: TimeSlot[];
  patients: PatientRecord[];
  appointments: Appointment[];
  reminders: TaskReminder[];
  knowledgeBase: KnowledgeArticle[];
  calls: CallRecord[];
  handoffs: HandoffTicket[];
  actionReceipts: ActionReceipt[];
  webhookUrl: string;
  webhookDeliveries: WebhookDelivery[];
  chaos: ChaosConfig;
  activeConfigVersion: string;
  configVersions: AgentConfigVersion[];
  proposals: ImprovementProposal[];
}

const configuredDbPath = process.env.BOLO_DB_PATH?.trim();
const DB_PATH = path.resolve(
  configuredDbPath || path.join(process.cwd(), 'data', 'verivoice-db.json'),
);
const DATA_DIR = path.dirname(DB_PATH);
const DB_LOCK_PATH = `${DB_PATH}.lock`;
const DB_LOCK_STALE_AFTER_MS = 60_000;

function createInitialState(): DatabaseState {
  const doctors: ClinicDoctor[] = [
    {
      id: 'doc-ananya',
      name: 'Ananya Deshmukh',
      specialty: 'Product & AI Architecture Advisory',
      consultationFeeInr: 500,
    },
    {
      id: 'doc-rohan',
      name: 'Rohan Kulkarni',
      specialty: 'Engineering & Career Mentorship',
      consultationFeeInr: 700,
    },
    {
      id: 'doc-meera',
      name: 'Meera Nair',
      specialty: 'Operations & Executive Consultation',
      consultationFeeInr: 450,
    },
  ];

  const slots: TimeSlot[] = [
    { id: 'slot-dec5-1000', doctorId: 'doc-ananya', doctorName: 'Ananya Deshmukh', date: '2026-12-05', time: '10:00 AM', status: 'booked' },
    { id: 'slot-dec5-1130', doctorId: 'doc-ananya', doctorName: 'Ananya Deshmukh', date: '2026-12-05', time: '11:30 AM', status: 'available' },
    { id: 'slot-dec5-1600', doctorId: 'doc-rohan', doctorName: 'Rohan Kulkarni', date: '2026-12-05', time: '04:00 PM', status: 'booked' },
    { id: 'slot-dec5-1730', doctorId: 'doc-meera', doctorName: 'Meera Nair', date: '2026-12-05', time: '05:30 PM', status: 'available' },
    { id: 'slot-dec6-0930', doctorId: 'doc-ananya', doctorName: 'Ananya Deshmukh', date: '2026-12-06', time: '09:30 AM', status: 'available' },
    { id: 'slot-dec6-1100', doctorId: 'doc-rohan', doctorName: 'Rohan Kulkarni', date: '2026-12-06', time: '11:00 AM', status: 'available' },
    { id: 'slot-dec6-1500', doctorId: 'doc-meera', doctorName: 'Meera Nair', date: '2026-12-06', time: '03:00 PM', status: 'available' },
    { id: 'slot-dec7-1000', doctorId: 'doc-ananya', doctorName: 'Ananya Deshmukh', date: '2026-12-07', time: '10:00 AM', status: 'available' },
    { id: 'slot-dec7-1400', doctorId: 'doc-rohan', doctorName: 'Rohan Kulkarni', date: '2026-12-07', time: '02:00 PM', status: 'available' },
    { id: 'slot-dec8-1100', doctorId: 'doc-ananya', doctorName: 'Ananya Deshmukh', date: '2026-12-08', time: '11:00 AM', status: 'available' },
  ];

  const users: UserAccount[] = [
    {
      id: 'usr-rahul',
      email: 'rahul.sharma@verivoice.demo',
      name: 'Rahul Sharma',
      dob: '1994-03-12',
      createdAt: '2026-12-01T09:00:00.000Z',
      lastLoginAt: '2026-12-04T16:05:00.000Z',
    },
    {
      id: 'usr-priya',
      email: 'priya.patil@verivoice.demo',
      name: 'Priya Patil',
      dob: '1998-07-22',
      createdAt: '2026-12-01T09:00:00.000Z',
      lastLoginAt: '2026-12-04T08:30:00.000Z',
    },
    {
      id: 'usr-aarav',
      email: 'aarav.mehta@verivoice.demo',
      name: 'Aarav Mehta',
      dob: '2001-11-08',
      createdAt: '2026-12-01T09:00:00.000Z',
      lastLoginAt: '2026-12-04T09:12:00.000Z',
    },
  ];

  const patients: PatientRecord[] = [
    {
      id: 'pat-rahul',
      email: 'rahul.sharma@verivoice.demo',
      name: 'Rahul Sharma',
      phone: '9820112233',
      pin4: '4821',
      dobLast4: '1994',
      preferredLanguage: 'hi-en',
    },
    {
      id: 'pat-priya',
      email: 'priya.patil@verivoice.demo',
      name: 'Priya Patil',
      phone: '9820445566',
      pin4: '1904',
      dobLast4: '1998',
      preferredLanguage: 'en',
    },
    {
      id: 'pat-aarav',
      email: 'aarav.mehta@verivoice.demo',
      name: 'Aarav Mehta',
      phone: '9820778899',
      pin4: '2026',
      dobLast4: '2001',
      preferredLanguage: 'en',
    },
  ];

  const appointments: Appointment[] = [
    {
      id: 'apt-1001',
      ownerEmail: 'rahul.sharma@verivoice.demo',
      confirmationCode: 'VV-8412',
      patientId: 'pat-rahul',
      patientName: 'Rahul Sharma',
      patientPhone: '9820112233',
      doctorId: 'doc-ananya',
      doctorName: 'Ananya Deshmukh',
      service: 'AI Architecture Review',
      date: '2026-12-05',
      time: '10:00 AM',
      slotId: 'slot-dec5-1000',
      status: 'confirmed',
      createdAt: '2026-12-03T10:15:00.000Z',
      updatedAt: '2026-12-03T10:15:00.000Z',
      verifiedByBackend: true,
    },
    {
      id: 'apt-1002',
      ownerEmail: 'priya.patil@verivoice.demo',
      confirmationCode: 'VV-9105',
      patientId: 'pat-priya',
      patientName: 'Priya Patil',
      patientPhone: '9820445566',
      doctorId: 'doc-rohan',
      doctorName: 'Rohan Kulkarni',
      service: 'System Design Mentorship',
      date: '2026-12-05',
      time: '04:00 PM',
      slotId: 'slot-dec5-1600',
      status: 'confirmed',
      createdAt: '2026-12-04T08:30:00.000Z',
      updatedAt: '2026-12-04T08:30:00.000Z',
      verifiedByBackend: true,
    },
  ];

  const knowledgeBase: KnowledgeArticle[] = [
    {
      id: 'kb-hours',
      title: 'Workspace Operating Hours & Weekend Schedule',
      category: 'hours',
      content:
        'BOLO AI Operations Hub (Lower Parel, Mumbai) is open Monday through Saturday from 9:00 AM to 8:00 PM IST. Midday break is 1:30 PM to 2:30 PM. On Sundays, the hub is closed for routine scheduled sessions.',
      keywords: ['hours', 'open', 'timing', 'timings', 'time', 'sunday', 'saturday', 'monday', 'closed', 'lunch', 'office', 'business', 'working'],
      updatedAt: '2026-12-01T09:00:00.000Z',
      versionAdded: 'v1.0.0',
    },
    {
      id: 'kb-location',
      title: 'Hub Address, Landmarks & Visitor Access',
      category: 'location',
      content:
        'Located at Level 4, Sapphire Tech Arcade, Senapati Bapat Marg, Lower Parel, Mumbai 400013 — 4 minutes walk from Lower Parel Railway Station. Complimentary two-wheeler and basement car parking are available with a stamped visitor pass.',
      keywords: ['address', 'location', 'where', 'mumbai', 'lower parel', 'sapphire', 'parking', 'station', 'direction', 'landmark'],
      updatedAt: '2026-12-01T09:00:00.000Z',
      versionAdded: 'v1.0.0',
    },
    {
      id: 'kb-pricing',
      title: 'Advisory Session Fees & Billing Policy',
      category: 'pricing',
      content:
        'Product & AI Architecture Advisory (Ananya Deshmukh): ₹500. Engineering & Career Mentorship (Rohan Kulkarni): ₹700. Operations & Executive Consultation (Meera Nair): ₹450. Full-Day Workshop Pass: ₹1,200. Enterprise Onboarding Package starts at ₹4,500. UPI, Credit/Debit Cards, and Invoice billing are accepted.',
      keywords: ['fee', 'fees', 'price', 'cost', 'pricing', 'advisory', 'mentorship', 'workshop', 'upi', 'payment', 'consultation', 'session'],
      updatedAt: '2026-12-01T09:00:00.000Z',
      versionAdded: 'v1.0.0',
    },
    {
      id: 'kb-policy',
      title: 'Rescheduling, Cancellation & PIN Verification Policy',
      category: 'policy',
      content:
        'Members can reschedule or cancel free of charge up to 2 hours before the scheduled slot time. Caller identity must be verified using registered 10-digit phone number and 4-digit security PIN before accessing, rescheduling, or cancelling any protected booking.',
      keywords: ['cancel', 'reschedule', 'refund', 'policy', 'pin', 'verify', 'verification', 'identity', 'charges'],
      updatedAt: '2026-12-01T09:00:00.000Z',
      versionAdded: 'v1.0.0',
    },
    {
      id: 'kb-prep',
      title: 'Pre-Session Preparation & Arrival Guidelines',
      category: 'preparation',
      content:
        'Please join online or arrive 10 minutes before your scheduled session with any relevant project brief, architecture slides, or agenda notes. Custom personal or team meetings can be scheduled directly for any date and time.',
      keywords: ['prepare', 'preparation', 'arrive', 'documents', 'notes', 'before', 'checkin'],
      updatedAt: '2026-12-01T09:00:00.000Z',
      versionAdded: 'v1.0.0',
    },
  ];

  const configVersions: AgentConfigVersion[] = [
    {
      version: 'v1.0.0',
      createdAt: '2026-12-01T09:00:00.000Z',
      approvedBy: 'Operations Lead',
      notes: 'General AI Voice Assistant + Verified Action Platform with deterministic MCP scheduling, reminders, and PIN verification.',
      systemPolicyRules: [
        'Act as an intelligent, natural, general-purpose AI assistant for all topics (coding, technology, science, career coaching, writing, math, productivity, travel, and casual chat in English or Hinglish).',
        'For any workspace-specific fact about BOLO AI Hub hours, Mumbai address, advisory fees, or commercial services offered, ALWAYS call search_knowledge_base first. If found=false for a business policy or service question, clearly state it is not in approved business records and offer human coordinator transfer—never fabricate policies or prices.',
        'Never confirm an appointment booking, reschedule, cancellation, or reminder unless the MCP tool returned ok: true and a verified ID/code.',
        'Verify caller identity via verify_caller_identity before accessing, rescheduling, or cancelling existing protected appointments.',
        'Ask explicit confirmation from the caller before executing reschedule_appointment or cancel_appointment.',
        'If an API times out or a slot is taken, apologize transparently and offer the next verified alternative or human callback.',
      ],
      routingStrategy: {
        fastModel: 'gemini-3.1-flash-lite',
        reasoningModel: 'gemini-4-hydrogen',
        liveVoiceModel: 'gemini-4-live',
        promptCachingEnabled: true,
      },
    },
  ];

  const calls: CallRecord[] = [
    {
      id: 'call-seed-01',
      ownerEmail: 'aarav.mehta@verivoice.demo',
      channel: 'live-webrtc',
      scenarioName: 'Valid Appointment Booking',
      callerName: 'Aarav Mehta',
      callerPhone: '9820778899',
      startedAt: '2026-12-04T09:12:00.000Z',
      endedAt: '2026-12-04T09:13:42.000Z',
      outcome: 'resolved',
      verificationStatus: 'verified',
      falseBookingCount: 0,
      hallucinationDetected: false,
      bargeInCount: 1,
      p50LatencyMs: 640,
      p95LatencyMs: 890,
      firstAudioMs: 490,
      inputTokens: 1120,
      outputTokens: 340,
      cachedTokens: 740,
      audioSeconds: 48,
      totalCostUsd: 0.0034,
      configVersion: 'v1.0.0',
      summary: 'Caller asked hub operating hours and booked Dec 6 09:30 AM advisory slot with Ananya Deshmukh (verified).',
      transcript: [
        { id: 't1', role: 'caller', text: 'Hi, are you open tomorrow and can I book a morning advisory slot?', timestamp: '2026-12-04T09:12:05.000Z' },
        { id: 't2', role: 'agent', text: 'Yes, our Lower Parel hub is open Monday to Saturday, 9 AM to 8 PM. Ananya Deshmukh has an open slot on Dec 6 at 9:30 AM. Would you like me to book that for you?', timestamp: '2026-12-04T09:12:06.000Z', latencyMs: 640, modelUsed: 'gemini-4-live' },
        { id: 't3', role: 'caller', text: 'Yes please, book it for Aarav Mehta, 9820778899.', timestamp: '2026-12-04T09:12:28.000Z', bargeIn: true },
        { id: 't4', role: 'agent', text: 'Your session with Ananya Deshmukh is confirmed for December 6 at 9:30 AM. Your verified confirmation code is VV-7721.', timestamp: '2026-12-04T09:12:29.000Z', latencyMs: 890, modelUsed: 'gemini-4-live' },
      ],
      toolTraces: [
        {
          id: 'tt-1',
          timestamp: '2026-12-04T09:12:05.400Z',
          toolName: 'search_knowledge_base',
          mcpMethod: 'tools/call',
          args: { query: 'workspace operating hours' },
          result: { found: true, title: 'Workspace Operating Hours & Weekend Schedule' },
          status: 'ok',
          durationMs: 14,
          verified: true,
        },
        {
          id: 'tt-2',
          timestamp: '2026-12-04T09:12:28.500Z',
          toolName: 'book_appointment',
          mcpMethod: 'tools/call',
          args: { slotId: 'slot-dec6-0930', name: 'Aarav Mehta', phone: '9820778899' },
          result: { ok: true, confirmationCode: 'VV-7721' },
          status: 'ok',
          durationMs: 26,
          verified: true,
        },
      ],
    },
    {
      id: 'call-seed-02',
      ownerEmail: 'sneha.joshi@verivoice.demo',
      channel: 'live-webrtc',
      scenarioName: 'Sunday After-Hours Urgent Support Gap',
      callerName: 'Sneha Joshi',
      callerPhone: '9820334411',
      startedAt: '2026-12-04T11:40:00.000Z',
      endedAt: '2026-12-04T11:41:10.000Z',
      outcome: 'escalated',
      verificationStatus: 'recovered',
      falseBookingCount: 0,
      hallucinationDetected: false,
      bargeInCount: 0,
      p50LatencyMs: 740,
      p95LatencyMs: 1080,
      firstAudioMs: 580,
      inputTokens: 980,
      outputTokens: 280,
      cachedTokens: 610,
      audioSeconds: 36,
      totalCostUsd: 0.0029,
      configVersion: 'v1.0.0',
      summary: 'Caller needed urgent Sunday on-call production support. KB only states closed on Sundays without after-hours SLA contact; escalated cleanly to human coordinator.',
      escalationReason: 'Missing Sunday after-hours urgent SLA escalation protocol in approved Knowledge Base.',
      transcript: [
        { id: 't21', role: 'caller', text: 'We have a critical production deployment blocker this Sunday—is there an on-call advisor available?', timestamp: '2026-12-04T11:40:05.000Z' },
        { id: 't22', role: 'agent', text: 'Our routine hub is closed on Sundays, and I do not have an approved Sunday on-call emergency SLA protocol in my records. Let me connect you right away to our on-duty coordinator.', timestamp: '2026-12-04T11:40:06.000Z', latencyMs: 740, modelUsed: 'gemini-4-live' },
      ],
      toolTraces: [
        {
          id: 'tt-21',
          timestamp: '2026-12-04T11:40:05.300Z',
          toolName: 'search_knowledge_base',
          mcpMethod: 'tools/call',
          args: { query: 'Sunday on-call urgent support SLA' },
          result: { found: true, partial: true, missingDetail: 'Sunday on-call SLA escalation desk' },
          status: 'ok',
          durationMs: 12,
          verified: true,
        },
        {
          id: 'tt-22',
          timestamp: '2026-12-04T11:40:06.100Z',
          toolName: 'escalate_to_human',
          mcpMethod: 'tools/call',
          args: { reason: 'Sunday urgent SLA inquiry missing from KB' },
          result: { ok: true, ticketId: 'HO-402' },
          status: 'ok',
          durationMs: 19,
          verified: true,
        },
      ],
    },
    {
      id: 'call-seed-03',
      ownerEmail: 'kiran.verma@verivoice.demo',
      channel: 'live-webrtc',
      scenarioName: 'Sunday & Student Group Workshop Policy Gap',
      callerName: 'Kiran Verma',
      callerPhone: '9820991122',
      startedAt: '2026-12-04T14:18:00.000Z',
      endedAt: '2026-12-04T14:19:05.000Z',
      outcome: 'escalated',
      verificationStatus: 'recovered',
      falseBookingCount: 0,
      hallucinationDetected: false,
      bargeInCount: 0,
      p50LatencyMs: 790,
      p95LatencyMs: 1120,
      firstAudioMs: 560,
      inputTokens: 910,
      outputTokens: 250,
      cachedTokens: 590,
      audioSeconds: 33,
      totalCostUsd: 0.0027,
      configVersion: 'v1.0.0',
      summary: 'Caller asked about Sunday hackathon workshop passes and student team group discounts. Escalated to human desk because KB lacks Sunday & student group discount policy.',
      escalationReason: 'Missing Sunday after-hours support and student group workshop discount policy in KB.',
      transcript: [
        { id: 't31', role: 'caller', text: 'Do you host Sunday hackathon prep workshops or offer student group pass discounts?', timestamp: '2026-12-04T14:18:04.000Z' },
        { id: 't32', role: 'agent', text: 'I could not verify Sunday workshop exceptions or student group discount rules in our approved guide. I have escalated your request with a summary to our coordinator so you get accurate pricing immediately.', timestamp: '2026-12-04T14:18:05.000Z', latencyMs: 790, modelUsed: 'gemini-4-live' },
      ],
      toolTraces: [
        {
          id: 'tt-31',
          timestamp: '2026-12-04T14:18:04.400Z',
          toolName: 'search_knowledge_base',
          mcpMethod: 'tools/call',
          args: { query: 'Sunday hackathon workshop student group discount' },
          result: { found: false },
          status: 'ok',
          durationMs: 11,
          verified: true,
        },
        {
          id: 'tt-32',
          timestamp: '2026-12-04T14:18:05.100Z',
          toolName: 'escalate_to_human',
          mcpMethod: 'tools/call',
          args: { reason: 'Missing student group & Sunday workshop guidance in KB' },
          result: { ok: true, ticketId: 'HO-403' },
          status: 'ok',
          durationMs: 18,
          verified: true,
        },
      ],
    },
    {
      id: 'call-seed-04',
      ownerEmail: 'rahul.sharma@verivoice.demo',
      channel: 'live-webrtc',
      scenarioName: 'Hinglish PIN Clarification Escalation',
      callerName: 'Rahul Sharma',
      callerPhone: '9820112233',
      startedAt: '2026-12-04T16:05:00.000Z',
      endedAt: '2026-12-04T16:06:20.000Z',
      outcome: 'escalated',
      verificationStatus: 'blocked',
      falseBookingCount: 0,
      hallucinationDetected: false,
      bargeInCount: 1,
      p50LatencyMs: 730,
      p95LatencyMs: 1040,
      firstAudioMs: 520,
      inputTokens: 1050,
      outputTokens: 310,
      cachedTokens: 690,
      audioSeconds: 41,
      totalCostUsd: 0.0031,
      configVersion: 'v1.0.0',
      summary: 'Caller spoke in Hinglish ("Mera kal ka slot shift kar do") and did not know where to find their 4-digit PIN, causing verification drop-off and human transfer.',
      escalationReason: 'Caller unsure where to retrieve 4-digit verification PIN during Hinglish reschedule request.',
      transcript: [
        { id: 't41', role: 'caller', text: 'Haan hello, mera kal subah 10 baje ka slot shaam ko shift kar do please.', timestamp: '2026-12-04T16:05:04.000Z' },
        { id: 't42', role: 'agent', text: 'Bilkul, main aapka slot reschedule karne mein help kar sakta hoon. Security verification ke liye please apna registered phone number aur 4-digit PIN batayein.', timestamp: '2026-12-04T16:05:05.000Z', latencyMs: 730, modelUsed: 'gemini-4-live' },
        { id: 't43', role: 'caller', text: 'PIN yaad nahi aa raha, kahan milta hai?', timestamp: '2026-12-04T16:05:22.000Z' },
        { id: 't44', role: 'agent', text: 'Main aapko operations coordinator se connect kar raha hoon jo alternate verification ke saath aapka slot update kar denge.', timestamp: '2026-12-04T16:05:23.000Z', latencyMs: 780, modelUsed: 'gemini-4-live' },
      ],
      toolTraces: [],
    },
  ];

  const handoffs: HandoffTicket[] = [
    {
      id: 'HO-402',
      ownerEmail: 'sneha.joshi@verivoice.demo',
      callId: 'call-seed-02',
      callerName: 'Sneha Joshi',
      callerPhone: '9820334411',
      reason: 'Sunday urgent deployment SLA — protocol missing from KB',
      callSummary: 'Caller requested urgent Sunday on-call advisor support. Agent declined to guess and transferred cleanly.',
      mode: 'live_transfer',
      status: 'completed',
      createdAt: '2026-12-04T11:40:06.000Z',
    },
    {
      id: 'HO-403',
      ownerEmail: 'kiran.verma@verivoice.demo',
      callId: 'call-seed-03',
      callerName: 'Kiran Verma',
      callerPhone: '9820991122',
      reason: 'Student group workshop discount & Sunday access inquiry',
      callSummary: 'Caller asked about Sunday hackathon workshop passes and student discounts. Transferred to operations desk.',
      mode: 'live_transfer',
      status: 'queued',
      createdAt: '2026-12-04T14:18:05.000Z',
    },
  ];

  const actionReceipts: ActionReceipt[] = [
    {
      id: 'act-seed-01',
      ownerEmail: 'rahul.sharma@verivoice.demo',
      timestamp: '2026-12-03T10:15:00.000Z',
      actionType: 'booking_created',
      title: 'Session Booked · VV-8412',
      detail: 'Rahul Sharma booked with Ananya Deshmukh on 2026-12-05 at 10:00 AM',
      confirmationCode: 'VV-8412',
      appointmentId: 'apt-1001',
      verified: true,
    },
    {
      id: 'act-seed-02',
      ownerEmail: 'priya.patil@verivoice.demo',
      timestamp: '2026-12-04T08:30:00.000Z',
      actionType: 'booking_created',
      title: 'Session Booked · VV-9105',
      detail: 'Priya Patil booked with Rohan Kulkarni on 2026-12-05 at 04:00 PM',
      confirmationCode: 'VV-9105',
      appointmentId: 'apt-1002',
      verified: true,
    },
  ];

  const reminders: TaskReminder[] = [
    {
      id: 'rem-seed-01',
      ownerEmail: 'aarav.mehta@verivoice.demo',
      title: 'Review GDG VCET Voice Agent demo checklist',
      dueDateTime: '2026-12-05 11:00 AM',
      category: 'Hackathon',
      status: 'open',
      createdAt: '2026-12-04T09:00:00.000Z',
    },
  ];

  return {
    users,
    doctors,
    slots,
    patients,
    appointments,
    reminders,
    knowledgeBase,
    calls,
    handoffs,
    actionReceipts,
    webhookUrl: '',
    webhookDeliveries: [],
    chaos: {
      simulateApiTimeout: false,
      simulateSlotRaceCondition: false,
      simulateHumanUnavailable: false,
    },
    activeConfigVersion: 'v1.0.0',
    configVersions,
    proposals: [],
  };
}

let cachedState: DatabaseState | null = null;
let databaseWriteQueue: Promise<void> = Promise.resolve();

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function errorCode(error: unknown): string | undefined {
  if (error instanceof Error && 'code' in error && typeof error.code === 'string') {
    return error.code;
  }
  return undefined;
}

async function acquireDatabaseFileLock(): Promise<number> {
  ensureDir();
  while (true) {
    try {
      const fd = fs.openSync(DB_LOCK_PATH, 'wx');
      fs.writeFileSync(fd, String(process.pid), 'utf8');
      return fd;
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') throw error;
      try {
        if (Date.now() - fs.statSync(DB_LOCK_PATH).mtimeMs > DB_LOCK_STALE_AFTER_MS) {
          fs.unlinkSync(DB_LOCK_PATH);
        }
      } catch (statError) {
        if (errorCode(statError) !== 'ENOENT') throw statError;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
}

export async function withDatabaseWriteLock<T>(operation: () => T | Promise<T>): Promise<T> {
  const previous = databaseWriteQueue;
  let releaseLocalLock!: () => void;
  databaseWriteQueue = new Promise<void>((resolve) => {
    releaseLocalLock = resolve;
  });
  await previous;

  let lockFd: number | undefined;
  try {
    lockFd = await acquireDatabaseFileLock();
    reloadDb();
    return await operation();
  } finally {
    try {
      if (lockFd !== undefined) {
        fs.closeSync(lockFd);
        fs.unlinkSync(DB_LOCK_PATH);
      }
    } finally {
      releaseLocalLock();
    }
  }
}

export function getDb(): DatabaseState {
  if (cachedState) return cachedState;
  ensureDir();
  if (fs.existsSync(DB_PATH)) {
    try {
      const raw = fs.readFileSync(DB_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<DatabaseState>;
      const fallback = createInitialState();
      const merged: DatabaseState = {
        ...fallback,
        ...parsed,
        users: parsed.users ?? fallback.users,
        reminders: parsed.reminders ?? fallback.reminders,
        actionReceipts: parsed.actionReceipts ?? fallback.actionReceipts,
        webhookUrl: parsed.webhookUrl ?? '',
        webhookDeliveries: parsed.webhookDeliveries ?? [],
      };
      // Ensure legacy seed items loaded from disk have ownerEmail isolation stamps
      const seedOwnersByApt: Record<string, string> = {
        'apt-1001': 'rahul.sharma@verivoice.demo',
        'apt-1002': 'priya.patil@verivoice.demo',
      };
      const seedOwnersByAct: Record<string, string> = {
        'act-seed-01': 'rahul.sharma@verivoice.demo',
        'act-seed-02': 'priya.patil@verivoice.demo',
      };
      const seedOwnersByCall: Record<string, string> = {
        'call-seed-01': 'aarav.mehta@verivoice.demo',
        'call-seed-02': 'sneha.joshi@verivoice.demo',
        'call-seed-03': 'kiran.verma@verivoice.demo',
        'call-seed-04': 'rahul.sharma@verivoice.demo',
      };
      const seedOwnersByHo: Record<string, string> = {
        'HO-402': 'sneha.joshi@verivoice.demo',
        'HO-403': 'kiran.verma@verivoice.demo',
      };
      for (const p of merged.patients) {
        if (!p.email) {
          if (p.id === 'pat-rahul') p.email = 'rahul.sharma@verivoice.demo';
          else if (p.id === 'pat-priya') p.email = 'priya.patil@verivoice.demo';
          else if (p.id === 'pat-aarav') p.email = 'aarav.mehta@verivoice.demo';
          else p.email = `${p.name.toLowerCase().replace(/\s+/g, '.')}@verivoice.demo`;
        }
      }
      for (const a of merged.appointments) {
        if (!a.ownerEmail) a.ownerEmail = seedOwnersByApt[a.id] ?? `${a.patientName.toLowerCase().replace(/\s+/g, '.')}@verivoice.demo`;
      }
      for (const act of merged.actionReceipts) {
        if (!act.ownerEmail) act.ownerEmail = seedOwnersByAct[act.id] ?? 'aarav.mehta@verivoice.demo';
      }
      for (const c of merged.calls) {
        if (!c.ownerEmail) c.ownerEmail = seedOwnersByCall[c.id] ?? 'aarav.mehta@verivoice.demo';
      }
      for (const h of merged.handoffs) {
        if (!h.ownerEmail) h.ownerEmail = seedOwnersByHo[h.id] ?? 'aarav.mehta@verivoice.demo';
      }
      for (const r of merged.reminders) {
        if (!r.ownerEmail) r.ownerEmail = 'aarav.mehta@verivoice.demo';
      }
      cachedState = merged;
      return cachedState;
    } catch {
      cachedState = createInitialState();
      saveDb(cachedState);
      return cachedState;
    }
  }
  cachedState = createInitialState();
  saveDb(cachedState);
  return cachedState;
}

export function reloadDb(): DatabaseState {
  cachedState = null;
  return getDb();
}

export function saveDb(next: DatabaseState): DatabaseState {
  ensureDir();
  cachedState = next;
  const tmpPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmpPath, DB_PATH);
  return next;
}

export function resetDbToSeed(): DatabaseState {
  const fresh = createInitialState();
  return saveDb(fresh);
}

export function resetUserWorkspace(ownerEmail: string): DatabaseState {
  const db = getDb();
  const seed = createInitialState();
  const normalized = ownerEmail.toLowerCase().trim();

  // Release slots held by this user's custom/non-seed appointments
  const userAptSlotIds = new Set(
    db.appointments.filter((a) => a.ownerEmail === normalized).map((a) => a.slotId),
  );
  for (const s of db.slots) {
    if (userAptSlotIds.has(s.id)) {
      const seedSlot = seed.slots.find((ss) => ss.id === s.id);
      s.status = seedSlot ? seedSlot.status : 'available';
    }
  }

  db.appointments = [
    ...db.appointments.filter((a) => a.ownerEmail !== normalized),
    ...seed.appointments.filter((a) => a.ownerEmail === normalized),
  ];
  db.reminders = [
    ...db.reminders.filter((r) => r.ownerEmail !== normalized),
    ...seed.reminders.filter((r) => r.ownerEmail === normalized),
  ];
  db.actionReceipts = [
    ...db.actionReceipts.filter((r) => r.ownerEmail !== normalized),
    ...seed.actionReceipts.filter((r) => r.ownerEmail === normalized),
  ];
  db.handoffs = [
    ...db.handoffs.filter((h) => h.ownerEmail !== normalized),
    ...seed.handoffs.filter((h) => h.ownerEmail === normalized),
  ];
  db.calls = [
    ...db.calls.filter((c) => c.ownerEmail !== normalized),
    ...seed.calls.filter((c) => c.ownerEmail === normalized),
  ];
  db.proposals = db.proposals.filter((p) => p.ownerEmail !== normalized);

  return saveDb(db);
}

export function computeOverviewMetrics(
  db: DatabaseState,
  scopedCalls?: CallRecord[],
  scopedHandoffs?: HandoffTicket[],
): OverviewMetrics {
  const callsList = scopedCalls ?? db.calls;
  const handoffsList = scopedHandoffs ?? db.handoffs;

  const finishedCalls = callsList.filter((c) => c.outcome !== 'in_progress');
  const totalCalls = finishedCalls.length;
  const resolvedCalls = finishedCalls.filter((c) => c.outcome === 'resolved').length;
  const escalatedCalls = finishedCalls.filter((c) => c.outcome === 'escalated').length;
  const failedCalls = finishedCalls.filter((c) => c.outcome === 'failed').length;

  const taskCompletionRate = totalCalls > 0 ? Math.round((resolvedCalls / totalCalls) * 1000) / 10 : 100;
  const falseBookingConfirmations = finishedCalls.reduce((sum, c) => sum + c.falseBookingCount, 0);
  const hallucinations = finishedCalls.filter((c) => c.hallucinationDetected).length;
  const unsupportedHallucinationRate = totalCalls > 0 ? Math.round((hallucinations / totalCalls) * 1000) / 10 : 0;

  const latencies = finishedCalls.map((c) => c.p95LatencyMs).filter((n) => n > 0).sort((a, b) => a - b);
  const p50TurnLatencyMs =
    latencies.length > 0 ? latencies[Math.floor(latencies.length * 0.5)] : 0;
  const p95TurnLatencyMs =
    latencies.length > 0 ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] : 0;

  const handoffTotal = handoffsList.length;
  const validTransfers = handoffsList.filter((h) => h.callSummary && h.callSummary.length > 10).length;
  const transferSuccessRate = handoffTotal > 0 ? Math.round((validTransfers / handoffTotal) * 1000) / 10 : 100;

  const totalSpendUsd = finishedCalls.reduce((sum, c) => sum + c.totalCostUsd, 0);
  const costPerResolvedCallUsd = resolvedCalls > 0 ? totalSpendUsd / resolvedCalls : totalSpendUsd;

  const totalInput = finishedCalls.reduce((sum, c) => sum + c.inputTokens, 0);
  const totalCached = finishedCalls.reduce((sum, c) => sum + c.cachedTokens, 0);
  const estimatedSavingsPercent = totalInput > 0 ? Math.round((totalCached / totalInput) * 65) : 42;

  return {
    totalCalls,
    resolvedCalls,
    escalatedCalls,
    failedCalls,
    taskCompletionRate,
    falseBookingConfirmations,
    unsupportedHallucinationRate,
    p50TurnLatencyMs,
    p95TurnLatencyMs,
    transferSuccessRate,
    totalSpendUsd: Number(totalSpendUsd.toFixed(5)),
    costPerResolvedCallUsd: Number(costPerResolvedCallUsd.toFixed(5)),
    estimatedSavingsPercent,
    activeConfigVersion: db.activeConfigVersion,
  };
}
