import React, { useEffect, useState } from 'react';
import { ArrowLeft, Delete, Flame, LayoutDashboard, Lock } from 'lucide-react';
import {
  apiGet,
  clearStaffSession,
  getStaffSession,
  subscribeStaffSession,
  verifyStaffPin,
} from '../utils/api';
import gustoLogo from '../assets/gusto-logo.jpg';

export default function StaffPinGate({ requiredRole = 'owner', navigate, children }) {
  const [session, setSession] = useState(getStaffSession);
  const [checking, setChecking] = useState(Boolean(getStaffSession()));
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const hasAccess =
    session &&
    (requiredRole === 'kitchen'
      ? session.role === 'kitchen' || session.role === 'owner'
      : session.role === 'owner');

  useEffect(() => {
    const unsub = subscribeStaffSession(setSession);
    return unsub;
  }, []);

  useEffect(() => {
    const current = getStaffSession();
    if (!current) {
      setChecking(false);
      return;
    }
    apiGet('/api/auth/check')
      .then((res) => {
        if (!res?.authenticated) clearStaffSession();
      })
      .catch(() => {
        clearStaffSession();
      })
      .finally(() => setChecking(false));
  }, [requiredRole]);

  const handleDigit = (d) => {
    if (pin.length >= 8) return;
    setError('');
    setPin((p) => p + d);
  };

  const handleBackspace = () => {
    setError('');
    setPin((p) => p.slice(0, -1));
  };

  const handleUnlock = async (e) => {
    e?.preventDefault();
    if (!pin.trim() || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      await verifyStaffPin(requiredRole, pin.trim());
      setPin('');
    } catch (err) {
      setError(err.message || 'Incorrect PIN');
      setPin('');
    } finally {
      setSubmitting(false);
    }
  };

  if (checking) {
    return (
      <div className="mx-auto flex min-h-[60vh] max-w-md items-center justify-center p-6 text-sm text-[#9E9589]">
        Verifying staff access...
      </div>
    );
  }

  if (hasAccess) {
    return children;
  }

  const isOwnerGate = requiredRole === 'owner';
  const Icon = isOwnerGate ? LayoutDashboard : Flame;

  return (
    <div className="mx-auto flex min-h-[75vh] max-w-md items-center justify-center px-4 py-8">
      <div className="w-full rounded-3xl border border-[#2E2923] bg-[#1A1714] p-6 text-center shadow-2xl">
        <div className="relative mx-auto w-fit">
          <img
            src={gustoLogo}
            alt="Gusto Fine Dining & Bistro"
            className="h-16 w-16 rounded-2xl border border-[#F5A623]/50 object-cover shadow-lg"
          />
          <span className="absolute -bottom-1.5 -right-1.5 flex h-6 w-6 items-center justify-center rounded-full border border-[#2E2923] bg-[#141210] text-[#F5A623]">
            <Lock className="h-3.5 w-3.5" />
          </span>
        </div>

        <div className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-[#2E2923] bg-[#13110E] px-3 py-1 text-[11px] font-bold text-[#9E9589]">
          <Icon className="h-3.5 w-3.5 text-[#F5A623]" />
          {isOwnerGate ? 'OWNER ONLY' : 'KITCHEN STAFF ONLY'}
        </div>

        <h1 className="mt-2.5 text-xl font-extrabold text-white">
          {isOwnerGate ? 'Owner Dashboard Locked' : 'Kitchen Display Locked'}
        </h1>
        <p className="mt-1 text-xs text-[#9E9589]">
          Customers cannot access this screen. Enter staff PIN to continue.
        </p>

        <form onSubmit={handleUnlock} className="mt-5 space-y-4">
          <input
            type="password"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={pin}
            onChange={(e) => {
              setError('');
              setPin(e.target.value.replace(/\s/g, ''));
            }}
            placeholder="••••"
            className="w-full rounded-2xl border border-[#2E2923] bg-[#12100E] py-3 text-center font-mono text-2xl font-extrabold tracking-[0.5em] text-white placeholder-[#50483F] focus:border-[#F5A623] focus:outline-none"
          />

          {error && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-bold text-red-400">
              {error}
            </div>
          )}

          {/* Touch-friendly 3x4 PIN Keypad for Phone/Tablet */}
          <div className="grid grid-cols-3 gap-2">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => handleDigit(digit)}
                className="rounded-2xl border border-[#2E2923] bg-[#13110E] py-3 text-lg font-extrabold text-white transition hover:border-[#F5A623]/50 active:scale-95"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPin('')}
              className="rounded-2xl border border-[#2E2923] bg-[#13110E] py-3 text-xs font-bold text-[#9E9589] hover:text-white"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => handleDigit('0')}
              className="rounded-2xl border border-[#2E2923] bg-[#13110E] py-3 text-lg font-extrabold text-white transition hover:border-[#F5A623]/50 active:scale-95"
            >
              0
            </button>
            <button
              type="button"
              onClick={handleBackspace}
              aria-label="Backspace"
              className="flex items-center justify-center rounded-2xl border border-[#2E2923] bg-[#13110E] py-3 text-[#9E9589] hover:text-white"
            >
              <Delete className="h-5 w-5" />
            </button>
          </div>

          <button
            type="submit"
            disabled={!pin || submitting}
            className="w-full rounded-full bg-[#F5A623] py-3 text-xs font-extrabold text-[#141210] shadow-lg transition hover:bg-[#FFB636] disabled:opacity-50"
          >
            {submitting ? 'Checking...' : isOwnerGate ? 'Unlock Owner Dashboard' : 'Unlock Kitchen Display'}
          </button>
        </form>

        <button
          type="button"
          onClick={() => navigate('/')}
          className="mt-4 inline-flex items-center gap-1.5 text-xs font-bold text-[#9E9589] hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Table Hub
        </button>
      </div>
    </div>
  );
}
