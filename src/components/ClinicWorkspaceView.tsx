import React, { useState } from 'react';
import { BookOpen, Calendar, Download, Plus, Send, Server, Trash2, Users, Webhook } from 'lucide-react';
import { authHeaders, downloadAuthenticatedIcs } from '../lib/api.ts';
import type {
  Appointment,
  HandoffTicket,
  KnowledgeArticle,
  TimeSlot,
  UserAccount,
  WebhookDelivery,
} from '../../shared/types.ts';

interface ClinicWorkspaceViewProps {
  authToken: string;
  currentUser: UserAccount;
  appointments: Appointment[];
  slots: TimeSlot[];
  handoffs: HandoffTicket[];
  knowledgeBase: KnowledgeArticle[];
  webhookUrl: string;
  webhookDeliveries: WebhookDelivery[];
  onDataMutated: () => void;
}

export const ClinicWorkspaceView: React.FC<ClinicWorkspaceViewProps> = ({
  authToken,
  currentUser,
  appointments,
  slots,
  handoffs,
  knowledgeBase,
  webhookUrl,
  webhookDeliveries,
  onDataMutated,
}) => {
  const [subTab, setSubTab] = useState<'calendar' | 'handoffs' | 'kb' | 'webhooks' | 'mcp'>('calendar');

  const availableSlots = slots.filter((s) => s.status === 'available');
  const [bookSlotId, setBookSlotId] = useState(availableSlots[0]?.id ?? '');
  const [bookName, setBookName] = useState(currentUser.name);
  const [bookPhone, setBookPhone] = useState('');
  const [bookService, setBookService] = useState('Advisory Consultation');
  const [bookingMsg, setBookingMsg] = useState<string | null>(null);

  const [kbTitle, setKbTitle] = useState('');
  const [kbCategory, setKbCategory] = useState<KnowledgeArticle['category']>('policy');
  const [kbContent, setKbContent] = useState('');
  const [savingKb, setSavingKb] = useState(false);

  const [whInput, setWhInput] = useState(webhookUrl);
  const [whStatus, setWhStatus] = useState<string | null>(null);
  const [whBusy, setWhBusy] = useState(false);

  const [mcpMethod, setMcpMethod] = useState<'tools/list' | 'resources/list' | 'tools/call'>('tools/list');
  const [mcpToolName, setMcpToolName] = useState('check_availability');
  const [mcpArgsText, setMcpArgsText] = useState('{\n  "date": "2026-12-06"\n}');
  const [mcpResponse, setMcpResponse] = useState<string>('');
  const [mcpRunning, setMcpRunning] = useState(false);

  const handleManualBook = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetSlotId = bookSlotId || availableSlots[0]?.id;
    if (!targetSlotId || !bookName.trim() || !bookPhone.trim()) return;
    setBookingMsg(null);
    const res = await fetch('/api/appointments/manual', {
      method: 'POST',
      headers: authHeaders(authToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        slotId: targetSlotId,
        patientName: bookName,
        patientPhone: bookPhone,
        service: bookService,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setBookingMsg(`Confirmed booking ${data.confirmationCode}`);
      setBookPhone('');
      onDataMutated();
    } else {
      setBookingMsg(data.message ?? data.error ?? 'Booking failed');
    }
  };

  const handleCancelAppointment = async (id: string) => {
    await fetch(`/api/appointments/${id}/cancel`, {
      method: 'POST',
      headers: authHeaders(authToken),
    });
    onDataMutated();
  };

  const handleAddKb = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kbTitle.trim() || !kbContent.trim()) return;
    setSavingKb(true);
    try {
      const res = await fetch('/api/kb', {
        method: 'POST',
        headers: authHeaders(authToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ title: kbTitle, category: kbCategory, content: kbContent }),
      });
      if (res.ok) {
        setKbTitle('');
        setKbContent('');
        onDataMutated();
      }
    } finally {
      setSavingKb(false);
    }
  };

  const handleDeleteKb = async (id: string) => {
    await fetch(`/api/kb/${id}`, {
      method: 'DELETE',
      headers: authHeaders(authToken),
    });
    onDataMutated();
  };

  const handleUpdateHandoff = async (id: string, status: HandoffTicket['status']) => {
    await fetch(`/api/handoffs/${id}/status`, {
      method: 'POST',
      headers: authHeaders(authToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ status }),
    });
    onDataMutated();
  };

  const handleSaveWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setWhBusy(true);
    setWhStatus(null);
    try {
      const res = await fetch('/api/webhook', {
        method: 'POST',
        headers: authHeaders(authToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ webhookUrl: whInput }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Failed to save webhook');
      setWhStatus(data.webhookUrl ? 'Webhook saved and active for live calls.' : 'Webhook cleared.');
      onDataMutated();
    } catch (err) {
      setWhStatus(err instanceof Error ? err.message : 'Invalid URL');
    } finally {
      setWhBusy(false);
    }
  };

  const handleTestWebhook = async () => {
    setWhBusy(true);
    setWhStatus(null);
    try {
      const res = await fetch('/api/webhook/test', {
        method: 'POST',
        headers: authHeaders(authToken),
      });
      const data = await res.json();
      setWhStatus(data.delivery?.detail ?? data.error ?? 'Test ping sent');
      onDataMutated();
    } finally {
      setWhBusy(false);
    }
  };

  const handleRunMcp = async () => {
    setMcpRunning(true);
    try {
      const payload =
        mcpMethod === 'tools/call'
          ? {
              jsonrpc: '2.0',
              id: Date.now(),
              method: 'tools/call',
              params: {
                name: mcpToolName,
                arguments: JSON.parse(mcpArgsText || '{}'),
              },
            }
          : {
              jsonrpc: '2.0',
              id: Date.now(),
              method: mcpMethod,
              params: {},
            };
      const res = await fetch('/api/mcp', {
        method: 'POST',
        headers: authHeaders(authToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      setMcpResponse(JSON.stringify(json, null, 2));
    } catch (err) {
      setMcpResponse(err instanceof Error ? err.message : 'Invalid JSON arguments');
    } finally {
      setMcpRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[#142d42] bg-[#071320] p-1.5 w-fit">
        {(
          [
            { id: 'calendar', label: 'Appointments & Slots', icon: Calendar },
            { id: 'handoffs', label: `Human Handoffs (${handoffs.length})`, icon: Users },
            { id: 'kb', label: `Knowledge Base (${knowledgeBase.length})`, icon: BookOpen },
            { id: 'webhooks', label: 'Live Webhooks', icon: Webhook },
            { id: 'mcp', label: 'MCP JSON-RPC', icon: Server },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                active ? 'bg-[#14f1d9] text-[#031819] font-semibold' : 'text-slate-300 hover:bg-[#0b1d2e] hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {subTab === 'calendar' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          <div className="lg:col-span-7 rounded-2xl border border-[#142d42] bg-[#071320] p-5">
            <h3 className="text-sm font-semibold text-white">Bookings & Meetings Ledger</h3>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#12263a] text-slate-400">
                    <th className="pb-2 font-medium">Code</th>
                    <th className="pb-2 font-medium">Attendee</th>
                    <th className="pb-2 font-medium">Host & Time</th>
                    <th className="pb-2 font-medium">Status</th>
                    <th className="pb-2 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#12263a]">
                  {appointments.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-xs text-slate-400">
                        No bookings found for {currentUser.name}. Book a slot on the right or ask BOLO AI to schedule one.
                      </td>
                    </tr>
                  ) : (
                    appointments.map((apt) => (
                      <tr key={apt.id} className="hover:bg-[#0a1a2a]">
                        <td className="py-2.5 font-mono font-semibold text-[#14f1d9]">{apt.confirmationCode}</td>
                        <td className="py-2.5">
                          <p className="font-medium text-white">{apt.patientName}</p>
                          <p className="font-mono text-[11px] text-slate-400">{apt.patientPhone}</p>
                        </td>
                        <td className="py-2.5">
                          <p className="text-slate-200">{apt.doctorName}</p>
                          <p className="font-mono tabular-nums text-[11px] text-slate-400">
                            {apt.date} · {apt.time}
                          </p>
                        </td>
                        <td className="py-2.5 font-medium capitalize">
                          <span
                            className={
                              apt.status === 'cancelled'
                                ? 'text-slate-500'
                                : apt.status === 'rescheduled'
                                  ? 'text-sky-400'
                                  : 'text-[#14f1d9]'
                            }
                          >
                            {apt.status}
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          {apt.status !== 'cancelled' && (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  void downloadAuthenticatedIcs(apt.id, apt.confirmationCode, authToken)
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-[#18334b] bg-[#0a1827] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-[#14f1d9]/50"
                              >
                                <Download className="h-3 w-3" />
                                .ics
                              </button>
                              <button
                                onClick={() => void handleCancelAppointment(apt.id)}
                                className="rounded-lg border border-red-500/30 bg-red-950/30 px-2.5 py-1 text-[11px] font-medium text-red-300 hover:bg-red-950/60"
                              >
                                Cancel
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="lg:col-span-5 space-y-5">
            <form onSubmit={(e) => void handleManualBook(e)} className="rounded-2xl border border-[#142d42] bg-[#071320] p-5 space-y-3">
              <h3 className="text-sm font-semibold text-white">Book Scheduled Slot Directly</h3>
              <div>
                <label className="block text-xs font-medium text-slate-300">Available Slot</label>
                <select
                  value={bookSlotId || availableSlots[0]?.id || ''}
                  onChange={(e) => setBookSlotId(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[#18334b] bg-[#0a1827] px-3 py-2 text-xs text-white focus:border-[#14f1d9] focus:outline-none"
                >
                  {availableSlots.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.date} {s.time} · {s.doctorName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-300">Attendee Name</label>
                  <input
                    type="text"
                    value={bookName}
                    onChange={(e) => setBookName(e.target.value)}
                    placeholder="Full Name"
                    className="mt-1 w-full rounded-xl border border-[#18334b] bg-[#0a1827] px-3 py-2 text-xs text-white focus:border-[#14f1d9] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300">10-Digit Phone</label>
                  <input
                    type="text"
                    value={bookPhone}
                    onChange={(e) => setBookPhone(e.target.value)}
                    placeholder="9820xxxxxx"
                    className="mt-1 w-full rounded-xl border border-[#18334b] bg-[#0a1827] px-3 py-2 text-xs font-mono text-white focus:border-[#14f1d9] focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300">Service</label>
                <input
                  type="text"
                  value={bookService}
                  onChange={(e) => setBookService(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[#18334b] bg-[#0a1827] px-3 py-2 text-xs text-white focus:border-[#14f1d9] focus:outline-none"
                />
              </div>
              {bookingMsg && <p className="text-xs font-medium text-[#14f1d9]">{bookingMsg}</p>}
              <button
                type="submit"
                disabled={availableSlots.length === 0 || !bookName.trim() || !bookPhone.trim()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#14f1d9] px-5 py-2 text-xs font-bold text-[#031819] hover:bg-[#4df7e4] disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Confirm Booking
              </button>
            </form>

            <div className="rounded-2xl border border-[#142d42] bg-[#071320] p-5">
              <h3 className="text-sm font-semibold text-white">Deterministic Slot Inventory</h3>
              <div className="mt-3 max-h-64 overflow-y-auto divide-y divide-[#12263a]">
                {slots.map((slot) => (
                  <div key={slot.id} className="flex items-center justify-between py-2 text-xs">
                    <div>
                      <p className="font-mono tabular-nums font-medium text-white">
                        {slot.date} · {slot.time}
                      </p>
                      <p className="text-slate-400">{slot.doctorName}</p>
                    </div>
                    <span
                      className={`font-semibold capitalize ${
                        slot.status === 'available' ? 'text-[#14f1d9]' : 'text-slate-500'
                      }`}
                    >
                      {slot.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {subTab === 'handoffs' && (
        <div className="rounded-2xl border border-[#142d42] bg-[#071320] p-5">
          <h3 className="text-sm font-semibold text-white">Human Coordinator Handoff & Callback Desk</h3>
          <div className="mt-4 divide-y divide-[#12263a]">
            {handoffs.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-400">
                No coordinator handoff tickets logged for {currentUser.name}.
              </p>
            ) : (
              handoffs.map((h) => (
                <div key={h.id} className="flex flex-wrap items-start justify-between gap-4 py-4">
                  <div className="max-w-2xl space-y-1">
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      <span className="font-mono font-semibold text-[#14f1d9]">{h.id}</span>
                      <span aria-hidden="true">·</span>
                      <span>{h.mode === 'callback_fallback' ? 'Offline Callback Fallback' : 'Live Transfer'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{h.callerPhone}</span>
                    </div>
                    <p className="text-sm font-semibold text-white">
                      {h.callerName} — {h.reason}
                    </p>
                    <p className="text-xs leading-relaxed text-slate-300">{h.callSummary}</p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {(['queued', 'accepted', 'completed'] as const).map((st) => (
                      <button
                        key={st}
                        onClick={() => void handleUpdateHandoff(h.id, st)}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                          h.status === st
                            ? 'border-[#14f1d9] bg-[#0b2730] text-[#14f1d9]'
                            : 'border-[#18334b] bg-[#0a1827] text-slate-300 hover:text-white'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {subTab === 'kb' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          <div className="lg:col-span-7 rounded-2xl border border-[#142d42] bg-[#071320] p-5">
            <h3 className="text-sm font-semibold text-white">Approved Workspace Knowledge Base</h3>
            <div className="mt-3 divide-y divide-[#12263a]">
              {knowledgeBase.map((kb) => (
                <div key={kb.id} className="py-3.5 flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      <span className="font-mono">{kb.id}</span>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize">{kb.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">Added {kb.versionAdded}</span>
                    </div>
                    <p className="text-sm font-semibold text-white">{kb.title}</p>
                    <p className="text-xs leading-relaxed text-slate-300">{kb.content}</p>
                  </div>
                  <button
                    onClick={() => void handleDeleteKb(kb.id)}
                    className="rounded-lg p-1.5 text-slate-500 hover:bg-red-950/40 hover:text-red-300 shrink-0"
                    title="Delete article"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <form onSubmit={(e) => void handleAddKb(e)} className="lg:col-span-5 rounded-2xl border border-[#142d42] bg-[#071320] p-5 space-y-4">
            <h3 className="text-sm font-semibold text-white">Publish Approved KB Entry</h3>
            <div>
              <label className="block text-xs font-medium text-slate-300">Article Title</label>
              <input
                type="text"
                value={kbTitle}
                onChange={(e) => setKbTitle(e.target.value)}
                placeholder="e.g., Sunday After-Hours SLA Policy"
                className="mt-1 w-full rounded-xl border border-[#18334b] bg-[#0a1827] px-3 py-2 text-xs text-white focus:border-[#14f1d9] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300">Category</label>
              <select
                value={kbCategory}
                onChange={(e) => setKbCategory(e.target.value as KnowledgeArticle['category'])}
                className="mt-1 w-full rounded-xl border border-[#18334b] bg-[#0a1827] px-3 py-2 text-xs text-white focus:border-[#14f1d9] focus:outline-none"
              >
                <option value="hours">Hours</option>
                <option value="pricing">Pricing</option>
                <option value="policy">Policy</option>
                <option value="location">Location</option>
                <option value="preparation">Preparation</option>
                <option value="emergency">Emergency</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300">Verified Fact Content</label>
              <textarea
                rows={4}
                value={kbContent}
                onChange={(e) => setKbContent(e.target.value)}
                placeholder="Exact verified facts the voice agent is permitted to cite..."
                className="mt-1 w-full rounded-xl border border-[#18334b] bg-[#0a1827] px-3 py-2 text-xs text-white focus:border-[#14f1d9] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={savingKb || !kbTitle.trim() || !kbContent.trim()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#14f1d9] px-5 py-2 text-xs font-bold text-[#031819] hover:bg-[#4df7e4] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              {savingKb ? 'Saving...' : 'Add Verified Article'}
            </button>
          </form>
        </div>
      )}

      {subTab === 'webhooks' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          <form onSubmit={(e) => void handleSaveWebhook(e)} className="lg:col-span-5 rounded-2xl border border-[#142d42] bg-[#071320] p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-white">Real Outbound Webhook Dispatch</h3>
              <p className="mt-1 text-xs text-slate-400">
                Paste any external HTTPS webhook URL (Slack, Discord, Zapier, or webhook.site). Whenever BOLO AI books,
                reschedules, cancels, creates a reminder, or escalates a call, the server posts the event JSON in real time.
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300">Webhook Endpoint URL</label>
              <input
                type="url"
                value={whInput}
                onChange={(e) => setWhInput(e.target.value)}
                placeholder="https://webhook.site/your-endpoint"
                className="mt-1 w-full rounded-xl border border-[#18334b] bg-[#0a1827] px-3 py-2 font-mono text-xs text-white focus:border-[#14f1d9] focus:outline-none"
              />
            </div>
            {whStatus && <p className="text-xs font-medium text-[#14f1d9]">{whStatus}</p>}
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={whBusy}
                className="rounded-full bg-[#14f1d9] px-5 py-2 text-xs font-bold text-[#031819] hover:bg-[#4df7e4] disabled:opacity-50"
              >
                Save Endpoint
              </button>
              <button
                type="button"
                disabled={whBusy || !webhookUrl}
                onClick={() => void handleTestWebhook()}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#18334b] bg-[#0a1827] px-4 py-2 text-xs font-medium text-slate-200 hover:border-[#14f1d9]/50 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                Send Test Ping
              </button>
            </div>
          </form>

          <div className="lg:col-span-7 rounded-2xl border border-[#142d42] bg-[#071320] p-5">
            <h3 className="text-sm font-semibold text-white">Webhook Delivery Log ({webhookDeliveries.length})</h3>
            <div className="mt-3 divide-y divide-[#12263a]">
              {webhookDeliveries.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-400">
                  No outbound webhooks dispatched yet. Configure an HTTPS endpoint to stream live call events.
                </p>
              ) : (
                webhookDeliveries.map((d) => (
                  <div key={d.id} className="py-3 flex items-center justify-between gap-4 text-xs">
                    <div>
                      <p className="font-mono font-semibold text-white">{d.event}</p>
                      <p className="font-mono text-[11px] text-slate-400 truncate max-w-md">{d.targetUrl}</p>
                    </div>
                    <span className={`font-mono font-semibold ${d.ok ? 'text-[#14f1d9]' : 'text-red-400'}`}>
                      {d.detail}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {subTab === 'mcp' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-5 rounded-2xl border border-[#142d42] bg-[#071320] p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-white">Model Context Protocol (MCP) Bridge</h3>
              <p className="mt-0.5 text-xs text-slate-400">
                Execute JSON-RPC 2.0 requests directly against <span className="font-mono text-[#14f1d9]">/api/mcp</span>.
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300">JSON-RPC Method</label>
              <select
                value={mcpMethod}
                onChange={(e) => setMcpMethod(e.target.value as 'tools/list' | 'resources/list' | 'tools/call')}
                className="mt-1 w-full rounded-xl border border-[#18334b] bg-[#0a1827] px-3 py-2 font-mono text-xs text-white"
              >
                <option value="tools/list">tools/list</option>
                <option value="resources/list">resources/list</option>
                <option value="tools/call">tools/call</option>
              </select>
            </div>

            {mcpMethod === 'tools/call' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-300">Tool Name</label>
                  <select
                    value={mcpToolName}
                    onChange={(e) => setMcpToolName(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#18334b] bg-[#0a1827] px-3 py-2 font-mono text-xs text-white"
                  >
                    <option value="check_availability">check_availability</option>
                    <option value="search_knowledge_base">search_knowledge_base</option>
                    <option value="book_custom_appointment">book_custom_appointment</option>
                    <option value="create_reminder">create_reminder</option>
                    <option value="list_reminders">list_reminders</option>
                    <option value="verify_caller_identity">verify_caller_identity</option>
                    <option value="escalate_to_human">escalate_to_human</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300">Arguments (JSON)</label>
                  <textarea
                    rows={4}
                    value={mcpArgsText}
                    onChange={(e) => setMcpArgsText(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#18334b] bg-[#0a1827] p-2.5 font-mono text-xs text-white"
                  />
                </div>
              </>
            )}

            <button
              onClick={() => void handleRunMcp()}
              disabled={mcpRunning}
              className="rounded-full bg-[#14f1d9] px-5 py-2 text-xs font-bold text-[#031819] hover:bg-[#4df7e4] disabled:opacity-50"
            >
              {mcpRunning ? 'Sending JSON-RPC...' : 'Send MCP Request'}
            </button>
          </div>

          <div className="lg:col-span-7 rounded-2xl border border-[#142d42] bg-[#071320] p-5">
            <h3 className="text-sm font-semibold text-white">JSON-RPC 2.0 Response</h3>
            <pre className="mt-3 max-h-[420px] overflow-auto rounded-xl border border-[#12263a] bg-[#040c14] p-4 font-mono text-xs text-slate-200">
              {mcpResponse || 'Click "Send MCP Request" to inspect live protocol output.'}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
