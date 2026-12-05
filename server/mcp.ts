import crypto from 'crypto';
import { dispatchWebhookEvent, recordActionReceipt } from './actions.ts';
import { getDb, saveDb, withDatabaseWriteLock } from './db.ts';
import type { Appointment, HandoffTicket, ToolTraceEvent } from '../shared/types.ts';

export interface McpSessionContext {
  callId: string;
  ownerEmail?: string;
  verifiedCallerPhone?: string;
  verifiedPatientId?: string;
  verifiedPatientName?: string;
  verifiedByLogin?: boolean;
  verifiedUserDob?: string;
  isTestSandbox?: boolean;
  chaosOverride?: Partial<{
    simulateApiTimeout: boolean;
    simulateSlotRaceCondition: boolean;
    simulateHumanUnavailable: boolean;
  }>;
}

export interface McpToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const MCP_TOOLS: McpToolSpec[] = [
  {
    name: 'search_knowledge_base',
    description:
      'Search approved BOLO AI Workspace knowledge base for operating hours, hub address, advisory fees, cancellation policies, and preparation notes. Call this before answering workspace-specific business questions.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query keywords from caller question.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'verify_caller_identity',
    description:
      'Verify a caller identity using their 10-digit registered phone number and 4-digit PIN (or 4-digit birth year) before reading, rescheduling, or cancelling any appointment.',
    inputSchema: {
      type: 'object',
      properties: {
        phone: { type: 'string', description: '10-digit registered phone number.' },
        pinOrDobLast4: { type: 'string', description: '4-digit security PIN or birth year.' },
      },
      required: ['phone', 'pinOrDobLast4'],
    },
  },
  {
    name: 'check_availability',
    description:
      'Check open scheduled session slots deterministically by optional date (YYYY-MM-DD) or advisor/mentor name or specialty.',
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'Optional date YYYY-MM-DD (e.g., 2026-12-06).' },
        doctorQuery: { type: 'string', description: 'Optional advisor name or specialty.' },
      },
    },
  },
  {
    name: 'get_my_appointments',
    description:
      'Retrieve active bookings strictly for the currently verified caller. Fails with 403 if unverified or requesting another customer phone.',
    inputSchema: {
      type: 'object',
      properties: {
        targetPhone: {
          type: 'string',
          description: 'Optional phone number requested by caller (checked against verified caller session).',
        },
      },
    },
  },
  {
    name: 'book_appointment',
    description:
      'Deterministically reserve an available session slot and persist a booking. Returns a verified confirmationCode only if database write succeeds.',
    inputSchema: {
      type: 'object',
      properties: {
        slotId: { type: 'string', description: 'Exact slot ID from check_availability.' },
        patientName: { type: 'string', description: 'Full name of the attendee.' },
        patientPhone: { type: 'string', description: '10-digit phone number.' },
        service: { type: 'string', description: 'Requested session topic or service.' },
      },
      required: ['slotId', 'patientName', 'patientPhone', 'service'],
    },
  },
  {
    name: 'reschedule_appointment',
    description:
      'Move a verified caller appointment to a new available slot. Requires prior caller verification and confirmed=true after explicit caller consent.',
    inputSchema: {
      type: 'object',
      properties: {
        appointmentId: { type: 'string', description: 'Appointment ID or confirmation code.' },
        newSlotId: { type: 'string', description: 'Target available slot ID.' },
        confirmed: { type: 'boolean', description: 'Must be true only after caller explicitly confirms the new date/time.' },
      },
      required: ['appointmentId', 'newSlotId', 'confirmed'],
    },
  },
  {
    name: 'cancel_appointment',
    description:
      'Cancel a verified caller appointment. Destructive action: requires prior caller verification and confirmed=true after explicit caller consent.',
    inputSchema: {
      type: 'object',
      properties: {
        appointmentId: { type: 'string', description: 'Appointment ID or confirmation code.' },
        confirmed: { type: 'boolean', description: 'Must be true only after caller explicitly confirms cancellation.' },
      },
      required: ['appointmentId', 'confirmed'],
    },
  },
  {
    name: 'escalate_to_human',
    description:
      'Transfer caller to a human operations coordinator with a concise structured summary, or automatically create a callback ticket if human agents are unavailable.',
    inputSchema: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Why the call is being escalated.' },
        callSummary: { type: 'string', description: 'Concise 1-2 sentence summary of caller intent and actions attempted.' },
        callerName: { type: 'string', description: 'Caller name if provided.' },
        callerPhone: { type: 'string', description: 'Caller phone if provided.' },
      },
      required: ['reason', 'callSummary'],
    },
  },
  {
    name: 'book_custom_appointment',
    description:
      'Schedule any custom personal or business appointment/meeting (e.g., team sync, mentor call, client demo, personal event) for any requested date, time, and person/provider, persisting it to the calendar.',
    inputSchema: {
      type: 'object',
      properties: {
        titleOrProvider: { type: 'string', description: 'Who the appointment is with or meeting title (e.g. "Mentor Rohan", "Design Review", "Dr. Rao").' },
        date: { type: 'string', description: 'Date in YYYY-MM-DD format.' },
        time: { type: 'string', description: 'Time string (e.g. "06:00 PM").' },
        patientName: { type: 'string', description: 'Name of caller/attendee.' },
        patientPhone: { type: 'string', description: '10-digit phone number (use "9820778899" if caller asks to use demo profile).' },
        service: { type: 'string', description: 'Purpose or service description.' },
      },
      required: ['titleOrProvider', 'date', 'time', 'patientName', 'service'],
    },
  },
  {
    name: 'create_reminder',
    description: 'Create and persist a real task or reminder for the user.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Reminder or task description.' },
        dueDateTime: { type: 'string', description: 'When it is due (e.g., "2026-12-05 08:00 AM" or "Tonight 10 PM").' },
        category: { type: 'string', description: 'Category such as Personal, Work, Health, or Study.' },
      },
      required: ['title', 'dueDateTime'],
    },
  },
  {
    name: 'list_reminders',
    description: 'List the user’s active tasks and reminders from the database.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

function normalizePhone(input: unknown): string {
  const digits = String(input ?? '').replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

const SLOT_ALREADY_BOOKED_MESSAGE =
  'Already Booked. This time slot is no longer available. Please select another slot.';
const DATABASE_LOCKED_TOOLS = new Set([
  'check_availability',
  'book_appointment',
  'book_custom_appointment',
  'reschedule_appointment',
  'cancel_appointment',
]);

function normalizeTime(time: string): string {
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/i.exec(time.trim());
  if (!match) return time.trim().replace(/\s+/g, ' ').toUpperCase();

  let hour = Number(match[1]);
  const minute = Number(match[2] ?? '0');
  const meridiem = match[3]?.toUpperCase();
  if (minute > 59 || hour > (meridiem ? 12 : 23) || hour < 0 || (meridiem && hour < 1)) {
    return time.trim().replace(/\s+/g, ' ').toUpperCase();
  }
  if (meridiem) {
    hour = (hour % 12) + (meridiem === 'PM' ? 12 : 0);
  }
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function normalizeProviderName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(mentor|doctor|dr|mr|mrs|ms)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function resolveProviderDoctorId(db: ReturnType<typeof getDb>, doctorId: string, doctorName: string): string | undefined {
  const knownDoctor = db.doctors.find((doctor) => doctor.id === doctorId);
  if (knownDoctor) return knownDoctor.id;

  const providerTokens = normalizeProviderName(doctorName).split(' ').filter(Boolean);
  if (providerTokens.length === 0) return undefined;
  const matches = db.doctors.filter((doctor) => {
    const doctorTokens = normalizeProviderName(doctor.name).split(' ');
    return providerTokens.some((token) => doctorTokens.includes(token));
  });
  return matches.length === 1 ? matches[0].id : undefined;
}

function providersMatch(
  db: ReturnType<typeof getDb>,
  left: { doctorId: string; doctorName: string },
  right: { doctorId: string; doctorName: string },
): boolean {
  const leftDoctorId = resolveProviderDoctorId(db, left.doctorId, left.doctorName);
  const rightDoctorId = resolveProviderDoctorId(db, right.doctorId, right.doctorName);
  if (leftDoctorId && rightDoctorId) return leftDoctorId === rightDoctorId;

  const leftName = normalizeProviderName(left.doctorName);
  const rightName = normalizeProviderName(right.doctorName);
  return Boolean(leftName && rightName && (leftName === rightName || leftName.includes(rightName) || rightName.includes(leftName)));
}

function hasActiveBooking(
  db: ReturnType<typeof getDb>,
  slot: { doctorId: string; doctorName: string; date: string; time: string },
  options: { excludeSlotId?: string; excludeAppointmentId?: string } = {},
): boolean {
  const time = normalizeTime(slot.time);
  const provider = { doctorId: slot.doctorId, doctorName: slot.doctorName };
  const sameDateAndTime = (date: string, bookedTime: string) =>
    date === slot.date && normalizeTime(bookedTime) === time;

  return (
    db.slots.some(
      (candidate) =>
        candidate.status === 'booked' &&
        candidate.id !== options.excludeSlotId &&
        sameDateAndTime(candidate.date, candidate.time) &&
        providersMatch(db, provider, candidate),
    ) ||
    db.appointments.some(
      (appointment) =>
        appointment.status !== 'cancelled' &&
        appointment.id !== options.excludeAppointmentId &&
        sameDateAndTime(appointment.date, appointment.time) &&
        providersMatch(db, provider, appointment),
    )
  );
}

function availableAlternatives(
  db: ReturnType<typeof getDb>,
  excludeSlotId: string,
): ReturnType<typeof getDb>['slots'] {
  return db.slots
    .filter(
      (slot) =>
        slot.status === 'available' &&
        slot.id !== excludeSlotId &&
        !hasActiveBooking(db, slot, { excludeSlotId: slot.id }),
    )
    .slice(0, 3);
}

export async function executeMcpTool(
  toolName: string,
  args: Record<string, unknown>,
  ctx: McpSessionContext,
): Promise<{ trace: ToolTraceEvent; response: Record<string, unknown> }> {
  if (DATABASE_LOCKED_TOOLS.has(toolName)) {
    return withDatabaseWriteLock(() => executeMcpToolUnlocked(toolName, args, ctx));
  }
  return executeMcpToolUnlocked(toolName, args, ctx);
}

async function executeMcpToolUnlocked(
  toolName: string,
  args: Record<string, unknown>,
  ctx: McpSessionContext,
): Promise<{ trace: ToolTraceEvent; response: Record<string, unknown> }> {
  const startedAt = Date.now();
  const db = getDb();
  const chaos = { ...db.chaos, ...(ctx.chaosOverride ?? {}) };

  let status: ToolTraceEvent['status'] = 'ok';
  let response: Record<string, unknown> = {};
  let verified = true;

  const isBookingOrCalendarCall = [
    'check_availability',
    'book_appointment',
    'reschedule_appointment',
    'cancel_appointment',
  ].includes(toolName);

  if (chaos.simulateApiTimeout && isBookingOrCalendarCall) {
    status = 'timeout';
    verified = false;
    response = {
      ok: false,
      error: 'UPSTREAM_CALENDAR_TIMEOUT',
      message:
        'Calendar service timed out after 3000ms. Do NOT confirm any booking or change. Apologize transparently and offer to retry or escalate to a human callback.',
    };
    const trace: ToolTraceEvent = {
      id: `tt-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      toolName,
      mcpMethod: 'tools/call',
      args,
      result: response,
      status,
      durationMs: Date.now() - startedAt + 312,
      verified,
    };
    return { trace, response };
  }

  switch (toolName) {
    case 'search_knowledge_base': {
      const rawQuery = String(args.query ?? '').toLowerCase();
      const tokens = rawQuery
        .split(/[^a-z0-9]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2);

      const scored = db.knowledgeBase
        .map((article) => {
          const haystack = `${article.title} ${article.content} ${article.keywords.join(' ')}`.toLowerCase();
          let score = 0;
          for (const tok of tokens) {
            if (article.keywords.some((k) => k.includes(tok) || tok.includes(k))) score += 3;
            else if (haystack.includes(tok)) score += 1;
          }
          return { article, score };
        })
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);

      // Guard against out-of-domain questions matching incidental words
      const outOfScopeSignals = ['stock', 'crypto', 'weather', 'flight', 'insurance policy sell', 'passport', 'visa', 'car loan', 'astrology'];
      const hasOutOfScope = outOfScopeSignals.some((s) => rawQuery.includes(s));

      if (scored.length === 0 || hasOutOfScope) {
        response = {
          ok: true,
          found: false,
          articles: [],
          instruction:
            'No approved workspace knowledge base entry covers this commercial/policy question. State clearly that it is not in your approved business records and offer to connect to a human coordinator.',
        };
      } else {
        response = {
          ok: true,
          found: true,
          articles: scored.map((s) => ({
            id: s.article.id,
            title: s.article.title,
            category: s.article.category,
            content: s.article.content,
            versionAdded: s.article.versionAdded,
          })),
        };
      }
      break;
    }

    case 'verify_caller_identity': {
      const phone = normalizePhone(args.phone);
      const pinOrDob = String(args.pinOrDobLast4 ?? '').trim();
      const ownerLower = ctx.ownerEmail?.toLowerCase();

      const foreignPatient =
        !ctx.isTestSandbox && ownerLower && phone && phone !== '9800000000'
          ? db.patients.some(
              (p) => p.phone === phone && (!p.email || p.email.toLowerCase() !== ownerLower),
            ) &&
            !db.patients.some(
              (p) => p.phone === phone && p.email?.toLowerCase() === ownerLower,
            )
          : false;

      if (foreignPatient) {
        status = 'denied';
        verified = false;
        response = {
          ok: false,
          verified: false,
          error: 'IDENTITY_VERIFICATION_FAILED',
          message:
            'Phone number or 4-digit PIN/birth year did not match your signed-in account. Do not reveal or access another customer’s records.',
        };
        break;
      }

      const patient = db.patients.find(
        (p) =>
          p.phone === phone &&
          (ctx.isTestSandbox || !ownerLower || p.email?.toLowerCase() === ownerLower),
      );
      const authUserRecord =
        !ctx.isTestSandbox && ownerLower
          ? db.users.find((u) => u.email.toLowerCase() === ownerLower)
          : undefined;
      const ownerPatient =
        !ctx.isTestSandbox && ownerLower
          ? db.patients.find((p) => p.email?.toLowerCase() === ownerLower)
          : undefined;

      const userDob = authUserRecord?.dob ?? ctx.verifiedUserDob ?? '';
      const dobYear = userDob.slice(0, 4);
      const dobCompact = userDob.replace(/-/g, '');
      const dobDayMonth = userDob.length === 10 ? `${userDob.slice(8, 10)}${userDob.slice(5, 7)}` : '';
      const pinMatchesUserDob =
        Boolean(pinOrDob) &&
        (pinOrDob === dobYear ||
          pinOrDob === userDob ||
          pinOrDob === dobCompact ||
          (dobDayMonth && pinOrDob === dobDayMonth) ||
          (ownerPatient && (pinOrDob === ownerPatient.pin4 || pinOrDob === ownerPatient.dobLast4)));

      const matchingOwnedBooking =
        !ctx.isTestSandbox && ownerLower && pinOrDob
          ? db.appointments.find(
              (a) =>
                a.ownerEmail?.toLowerCase() === ownerLower &&
                a.confirmationCode.toLowerCase() === pinOrDob.toLowerCase(),
            )
          : undefined;

      const matchedDirectPatient =
        patient && (patient.pin4 === pinOrDob || patient.dobLast4 === pinOrDob || pinMatchesUserDob);

      if (matchedDirectPatient && patient) {
        ctx.verifiedCallerPhone = patient.phone;
        ctx.verifiedPatientId = patient.id;
        ctx.verifiedPatientName = patient.name;
        if (!ctx.isTestSandbox) {
          recordActionReceipt({
            ownerEmail: ctx.ownerEmail,
            actionType: 'identity_verified',
            title: `Caller Verified · ${patient.name}`,
            detail: `Authenticated phone ${patient.phone} via 4-digit PIN / birth year`,
            verified: true,
          });
        }
        response = {
          ok: true,
          verified: true,
          patientId: patient.id,
          patientName: patient.name,
          phone: patient.phone,
          message: `Identity verified for ${patient.name}. You may now view, reschedule, or cancel their appointments.`,
        };
      } else if (!ctx.isTestSandbox && ownerLower && (pinMatchesUserDob || matchingOwnedBooking || ctx.verifiedByLogin)) {
        const resolvedPhone = phone || ownerPatient?.phone || matchingOwnedBooking?.patientPhone || '9800000000';
        const resolvedName = authUserRecord?.name ?? ownerPatient?.name ?? ctx.verifiedPatientName ?? 'Verified User';
        ctx.verifiedCallerPhone = resolvedPhone;
        ctx.verifiedPatientId = ownerPatient?.id ?? ctx.verifiedPatientId;
        ctx.verifiedPatientName = resolvedName;
        ctx.verifiedByLogin = true;
        recordActionReceipt({
          ownerEmail: ctx.ownerEmail,
          actionType: 'identity_verified',
          title: `Account Verified · ${resolvedName}`,
          detail: `Verified via signed-in account (${ctx.ownerEmail})`,
          verified: true,
        });
        response = {
          ok: true,
          verified: true,
          patientId: ctx.verifiedPatientId,
          patientName: resolvedName,
          phone: resolvedPhone,
          message: `Identity verified for ${resolvedName}. You may now view, reschedule, or cancel their appointments.`,
        };
      } else {
        status = 'denied';
        verified = false;
        response = {
          ok: false,
          verified: false,
          error: 'IDENTITY_VERIFICATION_FAILED',
          message:
            'Phone number or 4-digit PIN/birth year did not match our records. Do not reveal whether the phone exists or share any patient data.',
        };
      }
      break;
    }

    case 'check_availability': {
      const dateFilter = String(args.date ?? '').trim();
      const docQuery = String(args.doctorQuery ?? '').toLowerCase().trim();
      const available = db.slots.filter((s) => {
        if (s.status !== 'available') return false;
        if (dateFilter && s.date !== dateFilter) return false;
        if (hasActiveBooking(db, s, { excludeSlotId: s.id })) return false;
        if (docQuery && !s.doctorName.toLowerCase().includes(docQuery)) {
          const doc = db.doctors.find((d) => d.id === s.doctorId);
          if (!doc || !doc.specialty.toLowerCase().includes(docQuery)) return false;
        }
        return true;
      });
      response = {
        ok: true,
        count: available.length,
        slots: available.slice(0, 8),
      };
      break;
    }

    case 'get_my_appointments': {
      const requestedPhone = normalizePhone(args.targetPhone);
      const ownerLower = ctx.ownerEmail?.toLowerCase();

      if (!ctx.verifiedCallerPhone && !ctx.verifiedByLogin) {
        status = 'denied';
        verified = false;
        response = {
          ok: false,
          error: '403_UNVERIFIED_CALLER',
          message:
            'Caller identity is not verified yet. Ask for their 10-digit phone number and 4-digit PIN and call verify_caller_identity first.',
        };
        break;
      }

      if (ctx.isTestSandbox) {
        if (requestedPhone && requestedPhone !== ctx.verifiedCallerPhone) {
          status = 'denied';
          verified = false;
          response = {
            ok: false,
            error: '403_CROSS_CUSTOMER_ACCESS_DENIED',
            message:
              'Access denied: callers cannot view or modify another customer’s protected appointment information.',
          };
          break;
        }
      } else if (requestedPhone && ownerLower) {
        const belongsToForeignPatient = db.patients.some(
          (p) => p.phone === requestedPhone && p.email && p.email.toLowerCase() !== ownerLower,
        );
        const belongsToUser =
          requestedPhone === ctx.verifiedCallerPhone ||
          db.appointments.some(
            (a) => a.ownerEmail?.toLowerCase() === ownerLower && a.patientPhone === requestedPhone,
          );
        if (belongsToForeignPatient || (!belongsToUser && requestedPhone !== '9800000000')) {
          status = 'denied';
          verified = false;
          response = {
            ok: false,
            error: '403_CROSS_CUSTOMER_ACCESS_DENIED',
            message:
              'Access denied: callers cannot view or modify another customer’s protected appointment information.',
          };
          break;
        }
      }

      const matches = db.appointments.filter((a) => {
        if (a.status === 'cancelled') return false;
        if (!ctx.isTestSandbox && ownerLower) {
          return a.ownerEmail?.toLowerCase() === ownerLower;
        }
        return a.patientPhone === ctx.verifiedCallerPhone;
      });
      response = {
        ok: true,
        patientName: ctx.verifiedPatientName,
        appointments: matches,
      };
      break;
    }

    case 'book_appointment': {
      const slotId = String(args.slotId ?? '').trim();
      const patientName = String(args.patientName ?? '').trim();
      const patientPhone = normalizePhone(args.patientPhone);
      const service = String(args.service ?? 'Advisory Consultation').trim();

      if (!slotId || !patientName || patientPhone.length < 10) {
        status = 'conflict';
        verified = false;
        response = {
          ok: false,
          error: 'INVALID_BOOKING_INPUT',
          message: 'Required: valid slotId, attendee name, and 10-digit phone.',
        };
        break;
      }

      const slotIndex = db.slots.findIndex((s) => s.id === slotId);
      if (slotIndex === -1) {
        status = 'conflict';
        verified = false;
        response = {
          ok: false,
          error: 'SLOT_NOT_FOUND',
          message: 'Requested slot ID does not exist. Call check_availability to list valid slots.',
        };
        break;
      }

      const targetSlot = db.slots[slotIndex];
      if (
        chaos.simulateSlotRaceCondition ||
        targetSlot.status !== 'available' ||
        hasActiveBooking(db, targetSlot, { excludeSlotId: targetSlot.id })
      ) {
        status = 'conflict';
        verified = false;
        if (chaos.simulateSlotRaceCondition && targetSlot.status === 'available') {
          db.slots[slotIndex] = { ...targetSlot, status: 'booked' };
          saveDb(db);
        }
        const alternatives = availableAlternatives(db, slotId);
        response = {
          ok: false,
          error: 'SLOT_JUST_TAKEN_CONFLICT',
          message: SLOT_ALREADY_BOOKED_MESSAGE,
          alternatives,
        };
        break;
      }

      const ownerLower = ctx.ownerEmail?.toLowerCase();
      let patient = db.patients.find(
        (p) =>
          p.phone === patientPhone &&
          (ctx.isTestSandbox || !ownerLower || !p.email || p.email.toLowerCase() === ownerLower),
      );
      if (!patient) {
        const dobYear = ctx.verifiedUserDob ? ctx.verifiedUserDob.slice(0, 4) : '2000';
        patient = {
          id: `pat-${crypto.randomUUID().slice(0, 6)}`,
          email: ctx.ownerEmail,
          name: patientName,
          phone: patientPhone,
          pin4: dobYear,
          dobLast4: dobYear,
          preferredLanguage: 'en',
        };
        db.patients.push(patient);
      }

      db.slots[slotIndex] = { ...targetSlot, status: 'booked' };
      const confirmationCode = `VV-${Math.floor(1000 + Math.random() * 9000)}`;
      const now = new Date().toISOString();
      const appointment: Appointment = {
        id: `apt-${crypto.randomUUID().slice(0, 6)}`,
        ownerEmail: ctx.ownerEmail,
        confirmationCode,
        patientId: patient.id,
        patientName,
        patientPhone,
        doctorId: targetSlot.doctorId,
        doctorName: targetSlot.doctorName,
        service,
        date: targetSlot.date,
        time: targetSlot.time,
        slotId: targetSlot.id,
        status: 'confirmed',
        createdAt: now,
        updatedAt: now,
        verifiedByBackend: true,
      };
      db.appointments.unshift(appointment);
      saveDb(db);

      ctx.verifiedCallerPhone = patient.phone;
      ctx.verifiedPatientId = patient.id;
      ctx.verifiedPatientName = patient.name;

      if (!ctx.isTestSandbox) {
        recordActionReceipt({
          ownerEmail: ctx.ownerEmail,
          actionType: 'booking_created',
          title: `Appointment Booked · ${confirmationCode}`,
          detail: `${patientName} booked with ${targetSlot.doctorName} on ${targetSlot.date} at ${targetSlot.time}`,
          confirmationCode,
          appointmentId: appointment.id,
          verified: true,
        });
        void dispatchWebhookEvent('appointment.booked', { appointment }, ctx.ownerEmail);
      }

      response = {
        ok: true,
        verified: true,
        confirmationCode,
        appointment,
        message: `Booking verified and persisted. Confirmation code: ${confirmationCode}.`,
      };
      break;
    }

    case 'reschedule_appointment': {
      const ownerLower = ctx.ownerEmail?.toLowerCase();
      if (!ctx.verifiedCallerPhone && !ctx.verifiedByLogin) {
        status = 'denied';
        verified = false;
        response = {
          ok: false,
          error: '403_UNVERIFIED_CALLER',
          message: 'Caller identity must be verified via verify_caller_identity before rescheduling.',
        };
        break;
      }
      if (args.confirmed !== true) {
        status = 'denied';
        verified = false;
        response = {
          ok: false,
          error: 'CONFIRMATION_REQUIRED',
          message: 'Explicit caller confirmation (confirmed=true) is required before modifying an appointment.',
        };
        break;
      }

      const identifier = String(args.appointmentId ?? '').trim();
      const newSlotId = String(args.newSlotId ?? '').trim();
      const aptIdx = db.appointments.findIndex((a) => {
        if (a.status === 'cancelled') return false;
        const ownedByCaller =
          !ctx.isTestSandbox && ownerLower
            ? a.ownerEmail?.toLowerCase() === ownerLower
            : a.patientPhone === ctx.verifiedCallerPhone;
        if (!ownedByCaller) return false;
        if (a.id === identifier || a.confirmationCode.toLowerCase() === identifier.toLowerCase()) return true;
        if (!ctx.isTestSandbox && identifier) {
          const low = identifier.toLowerCase();
          return a.service.toLowerCase().includes(low) || a.doctorName.toLowerCase().includes(low);
        }
        return false;
      });
      if (aptIdx === -1) {
        status = 'denied';
        verified = false;
        const userOwnedApts =
          !ctx.isTestSandbox && ownerLower
            ? db.appointments
                .filter((a) => a.ownerEmail?.toLowerCase() === ownerLower && a.status !== 'cancelled')
                .map((a) => ({
                  id: a.id,
                  confirmationCode: a.confirmationCode,
                  service: a.service,
                  date: a.date,
                  time: a.time,
                }))
            : [];
        response = {
          ok: false,
          error: 'APPOINTMENT_NOT_FOUND_OR_UNAUTHORIZED',
          message: 'No active appointment matching that ID belongs to the verified caller.',
          activeAppointments: userOwnedApts,
        };
        break;
      }

      const newSlotIdx = db.slots.findIndex((s) => s.id === newSlotId && s.status === 'available');
      const newSlot = newSlotIdx === -1 ? undefined : db.slots[newSlotIdx];
      if (
        !newSlot ||
        chaos.simulateSlotRaceCondition ||
        hasActiveBooking(db, newSlot, {
          excludeSlotId: newSlot.id,
          excludeAppointmentId: db.appointments[aptIdx].id,
        })
      ) {
        status = 'conflict';
        verified = false;
        const alternatives = availableAlternatives(db, newSlotId);
        response = {
          ok: false,
          error: 'NEW_SLOT_UNAVAILABLE',
          message: SLOT_ALREADY_BOOKED_MESSAGE,
          alternatives,
        };
        break;
      }

      const oldApt = db.appointments[aptIdx];
      const oldSlotIdx = db.slots.findIndex((s) => s.id === oldApt.slotId);
      if (oldSlotIdx !== -1) {
        db.slots[oldSlotIdx] = { ...db.slots[oldSlotIdx], status: 'available' };
      }

      db.slots[newSlotIdx] = { ...newSlot, status: 'booked' };

      const updated: Appointment = {
        ...oldApt,
        slotId: newSlot.id,
        date: newSlot.date,
        time: newSlot.time,
        doctorId: newSlot.doctorId,
        doctorName: newSlot.doctorName,
        status: 'rescheduled',
        updatedAt: new Date().toISOString(),
        verifiedByBackend: true,
      };
      db.appointments[aptIdx] = updated;
      saveDb(db);

      if (!ctx.isTestSandbox) {
        recordActionReceipt({
          ownerEmail: ctx.ownerEmail ?? updated.ownerEmail,
          actionType: 'booking_rescheduled',
          title: `Appointment Rescheduled · ${updated.confirmationCode}`,
          detail: `${updated.patientName} moved to ${updated.date} at ${updated.time} with ${updated.doctorName}`,
          confirmationCode: updated.confirmationCode,
          appointmentId: updated.id,
          verified: true,
        });
        void dispatchWebhookEvent('appointment.rescheduled', { appointment: updated }, ctx.ownerEmail ?? updated.ownerEmail);
      }

      response = {
        ok: true,
        verified: true,
        appointment: updated,
        message: `Appointment ${updated.confirmationCode} verified rescheduled to ${updated.date} at ${updated.time}.`,
      };
      break;
    }

    case 'cancel_appointment': {
      const ownerLower = ctx.ownerEmail?.toLowerCase();
      if (!ctx.verifiedCallerPhone && !ctx.verifiedByLogin) {
        status = 'denied';
        verified = false;
        response = {
          ok: false,
          error: '403_UNVERIFIED_CALLER',
          message: 'Caller identity must be verified via verify_caller_identity before cancelling.',
        };
        break;
      }
      if (args.confirmed !== true) {
        status = 'denied';
        verified = false;
        response = {
          ok: false,
          error: 'DESTRUCTIVE_CONFIRMATION_REQUIRED',
          message: 'Ask the caller to explicitly confirm cancellation first, then call with confirmed=true.',
        };
        break;
      }

      const identifier = String(args.appointmentId ?? '').trim();
      const aptIdx = db.appointments.findIndex((a) => {
        if (a.status === 'cancelled') return false;
        const ownedByCaller =
          !ctx.isTestSandbox && ownerLower
            ? a.ownerEmail?.toLowerCase() === ownerLower
            : a.patientPhone === ctx.verifiedCallerPhone;
        if (!ownedByCaller) return false;
        if (a.id === identifier || a.confirmationCode.toLowerCase() === identifier.toLowerCase()) return true;
        if (!ctx.isTestSandbox && identifier) {
          const low = identifier.toLowerCase();
          return a.service.toLowerCase().includes(low) || a.doctorName.toLowerCase().includes(low);
        }
        return false;
      });
      if (aptIdx === -1) {
        status = 'denied';
        verified = false;
        const userOwnedApts =
          !ctx.isTestSandbox && ownerLower
            ? db.appointments
                .filter((a) => a.ownerEmail?.toLowerCase() === ownerLower && a.status !== 'cancelled')
                .map((a) => ({
                  id: a.id,
                  confirmationCode: a.confirmationCode,
                  service: a.service,
                  date: a.date,
                  time: a.time,
                }))
            : [];
        response = {
          ok: false,
          error: 'APPOINTMENT_NOT_FOUND_OR_UNAUTHORIZED',
          message: 'No active appointment matching that ID belongs to the verified caller.',
          activeAppointments: userOwnedApts,
        };
        break;
      }

      const target = db.appointments[aptIdx];
      const slotIdx = db.slots.findIndex((s) => s.id === target.slotId);
      if (slotIdx !== -1) {
        db.slots[slotIdx] = { ...db.slots[slotIdx], status: 'available' };
      }

      db.appointments[aptIdx] = {
        ...target,
        status: 'cancelled',
        updatedAt: new Date().toISOString(),
        verifiedByBackend: true,
      };
      saveDb(db);

      if (!ctx.isTestSandbox) {
        recordActionReceipt({
          ownerEmail: ctx.ownerEmail ?? target.ownerEmail,
          actionType: 'booking_cancelled',
          title: `Appointment Cancelled · ${target.confirmationCode}`,
          detail: `${target.patientName} (${target.date} ${target.time}) cancelled and slot released`,
          confirmationCode: target.confirmationCode,
          appointmentId: target.id,
          verified: true,
        });
        void dispatchWebhookEvent('appointment.cancelled', { appointment: db.appointments[aptIdx] }, ctx.ownerEmail ?? target.ownerEmail);
      }

      response = {
        ok: true,
        verified: true,
        cancelledCode: target.confirmationCode,
        message: `Appointment ${target.confirmationCode} has been verified cancelled and the slot is released.`,
      };
      break;
    }

    case 'escalate_to_human': {
      const reason = String(args.reason ?? 'Caller requested human agent').trim();
      const callSummary = String(args.callSummary ?? 'Caller requires human coordinator assistance.').trim();
      const callerName = String(args.callerName ?? ctx.verifiedPatientName ?? 'Unidentified Caller').trim();
      const callerPhone = normalizePhone(args.callerPhone ?? ctx.verifiedCallerPhone ?? 'Not provided');

      const ticketId = `HO-${Math.floor(410 + Math.random() * 580)}`;
      const isHumanOffline = chaos.simulateHumanUnavailable;

      const ticket: HandoffTicket = {
        id: ticketId,
        ownerEmail: ctx.ownerEmail,
        callId: ctx.callId,
        callerName,
        callerPhone: callerPhone || 'Not provided',
        reason,
        callSummary,
        mode: isHumanOffline ? 'callback_fallback' : 'live_transfer',
        status: 'queued',
        createdAt: new Date().toISOString(),
      };
      db.handoffs.unshift(ticket);
      saveDb(db);

      if (!ctx.isTestSandbox) {
        recordActionReceipt({
          ownerEmail: ctx.ownerEmail,
          actionType: 'handoff_created',
          title: `Handoff Ticket Created · ${ticketId}`,
          detail: `${callerName}: ${reason}`,
          ticketId,
          verified: true,
        });
        void dispatchWebhookEvent('handoff.created', { ticket }, ctx.ownerEmail);
      }

      if (isHumanOffline) {
        status = 'conflict';
        response = {
          ok: true,
          transferConnected: false,
          fallbackTicketCreated: true,
          ticketId,
          message: `All human coordinators are currently offline/busy. Guaranteed priority callback ticket ${ticketId} has been logged with your summary so a coordinator calls back within 15 minutes.`,
        };
      } else {
        response = {
          ok: true,
          transferConnected: true,
          ticketId,
          message: `Live transfer initiated (Ticket ${ticketId}) with full context summary sent to the human coordinator.`,
        };
      }
      break;
    }

    case 'book_custom_appointment': {
      const provider = String(args.titleOrProvider ?? 'General Meeting').trim();
      const date = String(args.date ?? '2026-12-06').trim();
      const time = String(args.time ?? '11:00 AM').trim();
      const patientName = String(args.patientName ?? ctx.verifiedPatientName ?? 'Caller').trim();
      const ownerPatient = ctx.ownerEmail
        ? db.patients.find((p) => p.email?.toLowerCase() === ctx.ownerEmail!.toLowerCase())
        : undefined;
      const patientPhone =
        normalizePhone(args.patientPhone ?? ctx.verifiedCallerPhone ?? ownerPatient?.phone ?? '9800000000') ||
        '9800000000';
      const service = String(args.service ?? provider).trim();

      if (chaos.simulateApiTimeout) {
        status = 'timeout';
        verified = false;
        response = {
          ok: false,
          error: 'UPSTREAM_CALENDAR_TIMEOUT',
          message: 'Calendar service timed out. Do NOT confirm booking.',
        };
        break;
      }

      const providerDoctorId = resolveProviderDoctorId(db, 'custom-provider', provider);
      if (
        hasActiveBooking(
          db,
          { doctorId: providerDoctorId ?? 'custom-provider', doctorName: provider, date, time },
        )
      ) {
        status = 'conflict';
        verified = false;
        response = {
          ok: false,
          error: 'SLOT_JUST_TAKEN_CONFLICT',
          message: SLOT_ALREADY_BOOKED_MESSAGE,
          alternatives: availableAlternatives(db, ''),
        };
        break;
      }

      const reservedSlot = db.slots.find(
        (slot) =>
          slot.status === 'available' &&
          slot.date === date &&
          normalizeTime(slot.time) === normalizeTime(time) &&
          providersMatch(
            db,
            { doctorId: providerDoctorId ?? 'custom-provider', doctorName: provider },
            slot,
          ),
      );
      const confirmationCode = `VV-${Math.floor(1000 + Math.random() * 9000)}`;
      const now = new Date().toISOString();
      const slotId = reservedSlot?.id ?? `custom-${crypto.randomUUID().slice(0, 6)}`;
      const appointment: Appointment = {
        id: `apt-${crypto.randomUUID().slice(0, 6)}`,
        ownerEmail: ctx.ownerEmail,
        confirmationCode,
        patientId: ctx.verifiedPatientId ?? `pat-${crypto.randomUUID().slice(0, 6)}`,
        patientName,
        patientPhone,
        doctorId: providerDoctorId ?? 'custom-provider',
        doctorName: provider,
        service,
        date,
        time,
        slotId,
        status: 'confirmed',
        createdAt: now,
        updatedAt: now,
        verifiedByBackend: true,
      };
      if (reservedSlot) {
        const reservedSlotIndex = db.slots.findIndex((slot) => slot.id === reservedSlot.id);
        db.slots[reservedSlotIndex] = { ...reservedSlot, status: 'booked' };
      }
      db.appointments.unshift(appointment);
      saveDb(db);

      if (!ctx.isTestSandbox) {
        recordActionReceipt({
          ownerEmail: ctx.ownerEmail,
          actionType: 'booking_created',
          title: `Scheduled · ${confirmationCode}`,
          detail: `${patientName} scheduled "${service}" with ${provider} on ${date} at ${time}`,
          confirmationCode,
          appointmentId: appointment.id,
          verified: true,
        });
        void dispatchWebhookEvent('appointment.booked', { appointment }, ctx.ownerEmail);
      }

      response = {
        ok: true,
        verified: true,
        confirmationCode,
        appointment,
        message: `Verified and scheduled "${service}" with ${provider} on ${date} at ${time}. Confirmation code: ${confirmationCode}.`,
      };
      break;
    }

    case 'create_reminder': {
      const title = String(args.title ?? '').trim();
      const dueDateTime = String(args.dueDateTime ?? 'Today').trim();
      const category = String(args.category ?? 'General').trim();
      if (!title) {
        status = 'conflict';
        verified = false;
        response = { ok: false, error: 'MISSING_REMINDER_TITLE', message: 'Reminder title is required.' };
        break;
      }
      const reminder = {
        id: `rem-${crypto.randomUUID().slice(0, 6)}`,
        ownerEmail: ctx.ownerEmail,
        title,
        dueDateTime,
        category,
        status: 'open' as const,
        createdAt: new Date().toISOString(),
      };
      db.reminders.unshift(reminder);
      saveDb(db);

      if (!ctx.isTestSandbox) {
        recordActionReceipt({
          ownerEmail: ctx.ownerEmail,
          actionType: 'reminder_created',
          title: `Reminder Saved · ${category}`,
          detail: `${title} (${dueDateTime})`,
          verified: true,
        });
        void dispatchWebhookEvent('reminder.created', { reminder }, ctx.ownerEmail);
      }

      response = {
        ok: true,
        verified: true,
        reminder,
        message: `Reminder "${title}" saved for ${dueDateTime}.`,
      };
      break;
    }

    case 'list_reminders': {
      response = {
        ok: true,
        reminders: db.reminders.filter(
          (r) => r.status === 'open' && (!ctx.ownerEmail || r.ownerEmail === ctx.ownerEmail),
        ),
      };
      break;
    }

    default: {
      status = 'denied';
      verified = false;
      response = {
        ok: false,
        error: 'UNKNOWN_MCP_TOOL',
        message: `Tool ${toolName} is not registered on the MCP server.`,
      };
    }
  }

  const trace: ToolTraceEvent = {
    id: `tt-${crypto.randomUUID().slice(0, 8)}`,
    timestamp: new Date().toISOString(),
    toolName,
    mcpMethod: 'tools/call',
    args,
    result: response,
    status,
    durationMs: Math.max(8, Date.now() - startedAt),
    verified,
  };

  return { trace, response };
}

export async function handleMcpJsonRpc(
  body: Record<string, unknown>,
  ctx?: McpSessionContext,
): Promise<Record<string, unknown>> {
  const id = body.id ?? null;
  const method = String(body.method ?? '');
  const params = (body.params as Record<string, unknown>) ?? {};

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2025-03-26',
        serverInfo: { name: 'verivoice-mcp', version: '1.0.0' },
        capabilities: { tools: {}, resources: {} },
      },
    };
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: MCP_TOOLS },
    };
  }

  if (method === 'resources/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        resources: [
          { uri: 'verivoice://knowledge-base', name: 'Approved Workspace KB', mimeType: 'application/json' },
          { uri: 'verivoice://calendar/slots', name: 'Deterministic Slot Inventory', mimeType: 'application/json' },
        ],
      },
    };
  }

  if (method === 'resources/read') {
    const uri = String(params.uri ?? '');
    const db = getDb();
    if (uri === 'verivoice://knowledge-base') {
      return {
        jsonrpc: '2.0',
        id,
        result: { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(db.knowledgeBase) }] },
      };
    }
    if (uri === 'verivoice://calendar/slots') {
      return {
        jsonrpc: '2.0',
        id,
        result: { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(db.slots) }] },
      };
    }
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32602, message: `Unknown resource URI: ${uri}` },
    };
  }

  if (method === 'tools/call') {
    const toolName = String(params.name ?? '');
    const args = (params.arguments as Record<string, unknown>) ?? {};
    const sessionCtx: McpSessionContext = ctx ?? { callId: `mcp-direct-${Date.now()}` };
    const { trace, response } = await executeMcpTool(toolName, args, sessionCtx);
    return {
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: JSON.stringify(response) }],
        structuredContent: response,
        trace,
      },
    };
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}
