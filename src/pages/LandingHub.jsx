import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Bell,
  CheckCircle2,
  Clock,
  CreditCard,
  Flame,
  LayoutDashboard,
  Lock,
  QrCode,
  Star,
  UtensilsCrossed,
} from 'lucide-react';
import { apiGet, formatMoney, useLiveStream } from '../utils/api';
import QrImage from '../components/QrImage';
import gustoLogo from '../assets/gusto-logo.jpg';

export default function LandingHub({ navigate, runtimeMode, staffSession }) {
  const [tables, setTables] = useState([]);
  const [settings, setSettings] = useState({});
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const [tb, st] = await Promise.all([apiGet('/api/tables'), apiGet('/api/settings')]);
      setTables(tb);
      setSettings(st);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, staffSession]);

  useLiveStream(() => {
    load();
  });

  const currency = settings.currency || 'Rs';
  const isOwnerLoggedIn = staffSession?.role === 'owner';
  const isStaffLoggedIn = Boolean(staffSession);

  // Public landing cards show ONLY customer dining features (never Kitchen Display or Owner Dashboard)
  const customerFeatures = [
    {
      title: 'QR Code',
      desc: 'Per table QR',
      icon: QrCode,
      color: 'text-[#F5EFE6]',
      onClick: () => document.getElementById('table-qr-grid')?.scrollIntoView({ behavior: 'smooth' }),
    },
    {
      title: 'Food Menu',
      desc: 'Live menu & cart',
      icon: UtensilsCrossed,
      color: 'text-[#60A5FA]',
      onClick: () => navigate('/table/T05'),
    },
    {
      title: 'Live Tracking',
      desc: 'Order status & ETA',
      icon: Clock,
      color: 'text-[#2EC492]',
      onClick: () => navigate('/table/T05'),
    },
    {
      title: 'Call Waiter',
      desc: 'One-tap table help',
      icon: Bell,
      color: 'text-[#F47238]',
      onClick: () => navigate('/table/T05'),
    },
    {
      title: 'Payments',
      desc: 'Online QR & Cash',
      icon: CreditCard,
      color: 'text-[#F5A623]',
      onClick: () => navigate('/table/T05'),
    },
    {
      title: 'Reviews',
      desc: 'Google feedback',
      icon: Star,
      color: 'text-[#FACC15]',
      onClick: () => navigate('/table/T05'),
    },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-8 overflow-x-hidden px-3 py-5 sm:space-y-12 sm:px-4 sm:py-8">
      {/* Customer-Facing Restaurant Portal Header (Kitchen/Owner completely hidden from customers) */}
      <section className="rounded-2xl border border-[#2E2923] bg-[#1A1714]/80 p-4 shadow-2xl sm:rounded-3xl sm:p-10">
        <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
          <div className="max-w-xl">
            <div className="flex items-center gap-3.5">
              <img
                src={gustoLogo}
                alt="Gusto Fine Dining & Bistro"
                className="h-16 w-16 shrink-0 rounded-2xl border-2 border-[#F5A623]/45 object-cover shadow-xl shadow-[#F5A623]/15 sm:h-20 sm:w-20"
              />
              <div>
                <div className="inline-flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-[#F5A623]/40 bg-[#F5A623]/10 px-3 py-0.5 text-[11px] font-bold tracking-wider text-[#F5A623]">
                    {settings.restaurant_name || 'Gusto Fine Dining & Bistro'}
                  </span>
                  {runtimeMode === 'static' && (
                    <span className="rounded-full border border-[#2EC492]/40 bg-[#12261F] px-3 py-0.5 text-[11px] font-bold text-[#2EC492]">
                      Static Browser Mode
                    </span>
                  )}
                </div>
                <h1 className="mt-2 text-2xl font-black tracking-tight text-white sm:text-4xl">
                  Smart QR{' '}
                  <span className="text-[#F5A623]">dining menu.</span>
                </h1>
              </div>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-[#B5ABA0]">
              Scan the QR code on your dining table to open the live menu with prices, place your order directly, track preparation live, call a waiter, pay via UPI QR or cash, and share your meal review.
            </p>
            <div className="mt-5 flex flex-col gap-2.5 sm:mt-6 sm:flex-row sm:flex-wrap sm:gap-3">
              <button
                onClick={() => document.getElementById('table-qr-grid')?.scrollIntoView({ behavior: 'smooth' })}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-[#F5A623] px-5 py-3 text-xs font-extrabold text-[#141210] shadow-lg shadow-[#F5A623]/25 hover:bg-[#FFB636] sm:w-auto"
              >
                Select Your Table <ArrowRight className="h-4 w-4" />
              </button>

              {isStaffLoggedIn && (
                <div className="grid grid-cols-2 gap-2.5 sm:flex sm:gap-3">
                  <button
                    onClick={() => navigate('/kitchen')}
                    className="flex items-center justify-center gap-2 rounded-full border border-[#2E2923] bg-[#13110E] px-4 py-2.5 text-xs font-bold text-[#F5EFE6] hover:border-[#F47238]/60 sm:px-5 sm:py-3"
                  >
                    <Flame className="h-4 w-4 text-[#F47238]" /> Kitchen Display
                  </button>
                  {isOwnerLoggedIn && (
                    <button
                      onClick={() => navigate('/owner')}
                      className="flex items-center justify-center gap-2 rounded-full border border-[#2E2923] bg-[#13110E] px-4 py-2.5 text-xs font-bold text-[#F5EFE6] hover:border-[#2EC492]/60 sm:px-5 sm:py-3"
                    >
                      <LayoutDashboard className="h-4 w-4 text-[#2EC492]" /> Owner Dashboard
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="grid w-full max-w-md grid-cols-2 gap-2.5 sm:gap-3">
            {customerFeatures.map((mod) => {
              const Icon = mod.icon;
              return (
                <button
                  key={mod.title}
                  onClick={mod.onClick}
                  className="flex items-center gap-2.5 rounded-2xl border border-[#2E2923] bg-[#141210] p-2.5 text-left transition hover:border-[#F5A623]/60 hover:bg-[#1E1A16] sm:gap-3 sm:p-3.5"
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#24201B] sm:h-10 sm:w-10">
                    <Icon className={`h-4 w-4 sm:h-5 sm:w-5 ${mod.color}`} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-extrabold leading-tight text-white sm:text-xs">{mod.title}</div>
                    <div className="text-[10px] leading-tight text-[#9E9589]">{mod.desc}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Every table. One QR. */}
      <section id="table-qr-grid" className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="inline-block rounded-full border border-[#F5A623]/40 bg-[#F5A623]/10 px-3 py-1 text-[11px] font-bold tracking-wider text-[#F5A623]">
              01 · SCAN YOUR TABLE
            </div>
            <h2 className="mt-2 text-2xl font-black tracking-tight text-white sm:text-4xl">
              Every table. <span className="text-[#F5A623]">One QR.</span>
            </h2>
            <p className="mt-1 text-xs text-[#9E9589]">
              Tap your table below or scan the table QR code with your phone camera to open the menu.
            </p>
          </div>
          {isOwnerLoggedIn && (
            <button
              onClick={() => navigate('/owner')}
              className="text-xs font-bold text-[#F5A623] hover:underline"
            >
              Manage / Print Table QRs →
            </button>
          )}
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-[#9E9589]">Loading tables...</div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
            {tables.map((t) => (
              <button
                key={t.code}
                onClick={() => navigate(`/table/${t.code}`)}
                className="group flex flex-col items-center rounded-2xl border border-[#2E2923] bg-[#1A1714] p-3 text-center transition hover:border-[#F5A623] hover:bg-[#221D18] sm:rounded-3xl sm:p-4"
              >
                <div className="flex w-full items-center justify-between">
                  <span className="rounded-full border border-[#F5A623]/50 bg-[#F5A623]/10 px-2 py-0.5 text-[11px] font-extrabold text-[#F5A623] sm:px-2.5 sm:text-xs">
                    {t.code}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[9px] font-bold uppercase sm:text-[10px] ${
                      t.allPaid
                        ? 'bg-[#2EC492]/20 text-[#2EC492]'
                        : t.activeOrdersCount > 0
                        ? 'bg-[#F5A623]/20 text-[#F5A623]'
                        : 'bg-[#24201B] text-[#8D8478]'
                    }`}
                  >
                    {t.latestStatus ? (t.allPaid ? 'Paid' : t.latestStatus) : `${t.seats} Seats`}
                  </span>
                </div>

                {/* Table Visual + Center QR Code */}
                <div className="my-2.5 rounded-2xl bg-[#FFFDF8] p-2 shadow-md transition group-hover:scale-105 sm:my-3 sm:p-2.5">
                  <QrImage
                    value={t.qrUrl || `${window.location.origin}/table/${t.code}`}
                    alt={`QR ${t.code}`}
                    className="h-24 w-24 sm:h-32 sm:w-32"
                  />
                </div>

                <div className="text-sm font-extrabold text-white">{t.label}</div>
                <div className="mt-0.5 text-[11px] text-[#9E9589]">
                  {isStaffLoggedIn && t.totalSessionBill > 0
                    ? `Active Bill: ${formatMoney(t.totalSessionBill, currency)}`
                    : `${t.zone} · Tap to Order`}
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Discreet Staff Access Footer (No Kitchen/Owner labels exposed to guests) */}
      <footer className="flex items-center justify-between border-t border-[#2E2923]/60 pt-5 text-[11px] text-[#6E655A]">
        <span className="flex items-center gap-1.5">
          <CheckCircle2 className="h-3.5 w-3.5 text-[#2EC492]/70" />
          {settings.restaurant_name || 'Gusto Fine Dining & Bistro'}
        </span>
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate('/kitchen')}
            className="inline-flex items-center gap-1 text-[#7D7469] hover:text-[#F5EFE6]"
          >
            <Lock className="h-3 w-3" /> Staff Portal
          </button>
          <button
            onClick={() => navigate('/owner')}
            className="inline-flex items-center gap-1 text-[#7D7469] hover:text-[#F5EFE6]"
          >
            <Lock className="h-3 w-3" /> Admin
          </button>
        </div>
      </footer>
    </div>
  );
}
