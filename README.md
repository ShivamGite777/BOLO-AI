# VeriVoice — Reliable AI Voice Agent & Observability Console

Built for the **GDG on Campus VCET · Dimensity Labs AI Voice Agent Challenge (PS-01)**.

## Architecture Overview

VeriVoice implements the 6-layer modular voice pipeline with deterministic verification and zero-hallucination guardrails:

1. **Caller Interface & Real-Time Audio (`/src/lib/audio.ts`, `/src/components/LiveVoiceStudio.tsx`)**: Captures 16kHz PCM microphone audio and plays back 24kHz PCM audio streams over WebSocket (`/ws/live-voice`) with instant client + server barge-in cancellation. Also includes a text-turn fallback inside the same session.
2. **Gemini Live & Model Routing (`/server/gemini.ts`, `/server/liveVoice.ts`)**:
   - **Live Streaming Voice**: `gemini-4-live` (`v1beta` Live API) with minimal thinking for low first-audio latency, live input/output transcription, and Hinglish/English fluency.
   - **Cost-Aware Text Routing**: Routes simple KB lookups to `gemini-3.1-flash-lite` and multi-step booking/recovery turns to `gemini-4-hydrogen` with `ThinkingLevel.LOW` and prompt caching.
3. **Model Context Protocol (MCP) Server (`/server/mcp.ts`)**: Exposes a real JSON-RPC 2.0 endpoint (`/api/mcp`) implementing `initialize`, `tools/list`, `resources/list`, `resources/read`, and `tools/call` for 11 deterministic tools (`search_knowledge_base`, `verify_caller_identity`, `check_availability`, `get_my_appointments`, `book_appointment`, `book_custom_appointment`, `reschedule_appointment`, `cancel_appointment`, `create_reminder`, `list_reminders`, `escalate_to_human`).
4. **Safety, Verification & Fault Recovery (`/server/db.ts`, `/server/mcp.ts`)**:
   - Persistent atomic workspace store (`/data/verivoice-db.json`); bookings are serialized and checked against active provider/date/time reservations before they are committed.
   - Strict 403 cross-customer access protection requiring verified phone + 4-digit PIN before viewing/rescheduling/cancelling appointments.
   - Live Fault & Recovery Simulator (`API Timeout`, `Slot Race Condition`, `Human Desk Offline` callback fallback) with zero false booking confirmations.
5. **10-Scenario Automated Regression Suite (`/server/testsSuite.ts`)**: Verifies all 10 challenge scenarios (business hours, out-of-KB anti-hallucination, booking, slot conflict, verified reschedule, barge-in, Hinglish, handoff fallback, timeout recovery, and cross-customer PII protection).
6. **Self-Improving Voice Agent Loop (`/server/gemini.ts`, `/src/components/SelfImproveView.tsx`)**: Clusters escalated/failed call transcripts, proposes a KB or policy fix with an auto-generated regression test, validates it in an isolated sandbox, and gates production deployment behind explicit human operator approval with one-click version rollback.

## Local Setup

```bash
npm install
# Set GEMINI_API_KEY in environment / Secrets
npm run dev
```

Open `http://localhost:3000`.
