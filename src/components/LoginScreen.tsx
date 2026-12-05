import React, { useState } from 'react';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import type { UserAccount } from '../../shared/types.ts';
import { safeFetch } from '../lib/api.ts';

interface LoginScreenProps {
  onAuthenticated: (token: string, user: UserAccount) => void;
}

const DEMO_PROFILES = [
  { name: 'Aarav Mehta', email: 'aarav.mehta@verivoice.demo' },
  { name: 'Priya Patil', email: 'priya.patil@verivoice.demo' },
  { name: 'Rahul Sharma', email: 'rahul.sharma@verivoice.demo' },
];

export const LoginScreen: React.FC<LoginScreenProps> = ({ onAuthenticated }) => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await safeFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error ?? 'Account verification failed.');
      }
      const token = data.token as string;
      const user = data.user as UserAccount;
      onAuthenticated(token, user);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to verify account.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#030911] text-slate-100 flex items-center justify-center p-5 lg:p-8 relative overflow-hidden">
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 35%, rgba(20, 241, 217, 0.10), rgba(6, 20, 34, 0.45) 45%, transparent 75%)',
        }}
      />

      <div className="relative z-10 w-full max-w-4xl rounded-2xl border border-[#152d42] bg-[#07111c]/95 backdrop-blur-xl overflow-hidden grid grid-cols-1 md:grid-cols-12 items-stretch shadow-2xl">
        {/* Left Acoustic Identity Guarantee Panel */}
        <div className="md:col-span-5 bg-[#040c14] border-b md:border-b-0 md:border-r border-[#12263a] p-8 flex flex-col justify-between gap-8">
          <div className="space-y-6">
            <div className="flex items-center gap-3">
              <svg width="32" height="24" viewBox="0 0 32 24" fill="none" aria-hidden="true">
                <rect x="2" y="9" width="3" height="6" rx="1.5" fill="#14f1d9" opacity="0.6" />
                <rect x="8" y="5" width="3" height="14" rx="1.5" fill="#14f1d9" opacity="0.85" />
                <rect x="14" y="2" width="4" height="20" rx="2" fill="#14f1d9" />
                <rect x="21" y="6" width="3" height="12" rx="1.5" fill="#22d3ee" opacity="0.85" />
                <rect x="27" y="9" width="3" height="6" rx="1.5" fill="#22d3ee" opacity="0.6" />
              </svg>
              <div>
                <span className="font-display text-xl font-bold tracking-tight text-white">
                  BOLO <span className="text-[#14f1d9]">AI</span>
                </span>
                <p className="text-[11px] text-slate-400">Talk. Explore. Achieve.</p>
              </div>
            </div>

            <div className="space-y-3">
              <h1 className="text-2xl font-bold leading-snug text-white [text-wrap:balance]">
                Sign in to your <span className="text-[#14f1d9]">private voice</span> workspace
              </h1>
              <p className="text-xs leading-relaxed text-slate-300">
                Verify your identity with your email and full name. Your bookings, reminders, call transcripts, and actions stay strictly isolated to your account.
              </p>
            </div>
          </div>

          <div className="border-t border-[#12263a] pt-5 space-y-2.5 text-xs text-slate-300">
            <div className="flex items-center gap-2 text-[#14f1d9]">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <span className="font-medium">Email & Full Name verification</span>
            </div>
            <p className="text-slate-400 leading-relaxed">
              Your conversations stay yours. Returning accounts verify against registered records, while new emails start cleanly.
            </p>
          </div>
        </div>

        {/* Right Verification Form */}
        <div className="md:col-span-7 p-8 flex flex-col justify-center">
          <div>
            <h2 className="text-lg font-semibold text-white">Account Verification</h2>
            <p className="mt-1 text-xs text-slate-400">
              Enter your details to verify an existing account or start a private voice session.
            </p>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-4">
            <div>
              <label htmlFor="login-name" className="block text-xs font-medium text-slate-300">
                Full Name
              </label>
              <input
                id="login-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Rutuja Kadam"
                className="mt-1.5 w-full rounded-xl border border-[#173249] bg-[#0a1827] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-[#14f1d9] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="login-email" className="block text-xs font-medium text-slate-300">
                Email Address
              </label>
              <input
                id="login-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="e.g. name@example.com"
                className="mt-1.5 w-full rounded-xl border border-[#173249] bg-[#0a1827] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-[#14f1d9] focus:outline-none"
              />
            </div>

            {errorMsg && (
              <div className="rounded-xl border border-red-500/40 bg-red-950/50 px-3.5 py-2.5 text-xs text-red-200">
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !name.trim() || !email.trim()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#14f1d9] px-4 py-2.5 text-sm font-semibold text-[#031819] transition-colors hover:bg-[#3df7e2] disabled:opacity-50"
            >
              <span>{submitting ? 'Verifying Identity...' : 'Verify & Enter Workspace'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="mt-6 border-t border-[#12263a] pt-4">
            <p className="text-[11px] font-medium text-slate-400">
              Quick-fill verified sample profiles (to compare per-user isolation)
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {DEMO_PROFILES.map((p) => (
                <button
                  key={p.email}
                  type="button"
                  onClick={() => {
                    setName(p.name);
                    setEmail(p.email);
                    setErrorMsg(null);
                  }}
                  className="rounded-lg border border-[#173249] bg-[#0a1827] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-[#14f1d9]/60 hover:text-[#14f1d9] whitespace-nowrap shrink-0 transition-colors"
                >
                  {p.name}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
