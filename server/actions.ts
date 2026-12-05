import crypto from 'crypto';
import net from 'net';
import { getDb, saveDb } from './db.ts';
import type { ActionReceipt, Appointment, WebhookDelivery } from '../shared/types.ts';

function isPrivateOrLocalHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '::' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const normalizedIp = lower.startsWith('::ffff:') ? lower.slice(7) : lower;
  if (net.isIPv4(normalizedIp)) {
    const parts = normalizedIp.split('.').map(Number);
    if (parts[0] === 0) return true;
    if (parts[0] === 10) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
  }
  if (net.isIPv6(lower)) {
    if (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe8') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb') ||
      lower.startsWith('::ffff:')
    ) {
      return true;
    }
  }
  return false;
}

export function validateWebhookUrl(rawUrl: string): { valid: boolean; reason?: string; parsed?: URL } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { valid: true };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Invalid URL format.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, reason: 'Only http:// and https:// webhook URLs are permitted.' };
  }
  if (isPrivateOrLocalHost(parsed.hostname)) {
    return { valid: false, reason: 'Private, loopback, and metadata hostnames are not permitted.' };
  }
  return { valid: true, parsed };
}

export function recordActionReceipt(receipt: Omit<ActionReceipt, 'id' | 'timestamp'>): ActionReceipt {
  const db = getDb();
  const full: ActionReceipt = {
    id: `act-${crypto.randomUUID().slice(0, 8)}`,
    timestamp: new Date().toISOString(),
    ...receipt,
  };
  db.actionReceipts.unshift(full);
  if (db.actionReceipts.length > 60) {
    db.actionReceipts = db.actionReceipts.slice(0, 60);
  }
  saveDb(db);
  return full;
}

export async function dispatchWebhookEvent(
  event: string,
  payload: Record<string, unknown>,
  ownerEmail?: string,
): Promise<WebhookDelivery | null> {
  const db = getDb();
  const targetUrl = db.webhookUrl?.trim();
  if (!targetUrl) return null;

  const check = validateWebhookUrl(targetUrl);
  if (!check.valid || !check.parsed) {
    const blocked: WebhookDelivery = {
      id: `wh-${crypto.randomUUID().slice(0, 8)}`,
      ownerEmail,
      timestamp: new Date().toISOString(),
      event,
      targetUrl,
      statusCode: null,
      ok: false,
      detail: check.reason ?? 'Blocked webhook URL',
    };
    db.webhookDeliveries.unshift(blocked);
    saveDb(db);
    return blocked;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const resp = await fetch(check.parsed.toString(), {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/json',
        'X-BoloAI-Event': event,
      },
      body: JSON.stringify({
        event,
        source: 'BOLO AI Platform',
        timestamp: new Date().toISOString(),
        data: payload,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    const delivery: WebhookDelivery = {
      id: `wh-${crypto.randomUUID().slice(0, 8)}`,
      ownerEmail,
      timestamp: new Date().toISOString(),
      event,
      targetUrl,
      statusCode: resp.status,
      ok: resp.ok,
      detail: resp.ok ? `HTTP ${resp.status} Delivered` : `HTTP ${resp.status} ${resp.statusText}`,
    };
    db.webhookDeliveries.unshift(delivery);
    db.actionReceipts.unshift({
      id: `act-${crypto.randomUUID().slice(0, 8)}`,
      ownerEmail,
      timestamp: new Date().toISOString(),
      actionType: 'webhook_dispatched',
      title: `Webhook Dispatched · ${event}`,
      detail: `${delivery.detail} → ${check.parsed.hostname}`,
      webhookStatus: delivery.detail,
      verified: resp.ok,
    });
    saveDb(db);
    return delivery;
  } catch (err) {
    const delivery: WebhookDelivery = {
      id: `wh-${crypto.randomUUID().slice(0, 8)}`,
      ownerEmail,
      timestamp: new Date().toISOString(),
      event,
      targetUrl,
      statusCode: null,
      ok: false,
      detail: err instanceof Error ? err.message : 'Network error',
    };
    db.webhookDeliveries.unshift(delivery);
    saveDb(db);
    return delivery;
  }
}

export function buildAppointmentIcs(apt: Appointment): string {
  const [y, m, d] = apt.date.split('-').map(Number);
  const match = /(\d{1,2}):(\d{2})\s*(AM|PM)/i.exec(apt.time);
  let hour = match ? Number(match[1]) : 10;
  const min = match ? Number(match[2]) : 0;
  const ampm = match ? match[3].toUpperCase() : 'AM';
  if (ampm === 'PM' && hour < 12) hour += 12;
  if (ampm === 'AM' && hour === 12) hour = 0;

  const pad = (n: number) => String(n).padStart(2, '0');
  const startLocal = `${y}${pad(m)}${pad(d)}T${pad(hour)}${pad(min)}00`;
  const endHour = hour + (min + 30 >= 60 ? 1 : 0);
  const endMin = (min + 30) % 60;
  const endLocal = `${y}${pad(m)}${pad(d)}T${pad(endHour)}${pad(endMin)}00`;

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//BOLO AI//Calendar//EN',
    'BEGIN:VEVENT',
    `UID:${apt.id}@boloai.app`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').split('.')[0]}Z`,
    `DTSTART:${startLocal}`,
    `DTEND:${endLocal}`,
    `SUMMARY:BOLO AI (${apt.confirmationCode}) - ${apt.service} with ${apt.doctorName}`,
    `DESCRIPTION:Attendee: ${apt.patientName}\\nSession: ${apt.service}\\nConfirmation: ${apt.confirmationCode}\\nStatus: ${apt.status}`,
    'LOCATION:BOLO AI Operations Hub · Level 4 Sapphire Tech Arcade, Lower Parel, Mumbai',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}
