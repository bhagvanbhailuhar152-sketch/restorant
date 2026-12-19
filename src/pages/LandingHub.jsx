import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  CreditCard,
  Flame,
  LayoutDashboard,
  QrCode,
  Star,
  UtensilsCrossed,
} from 'lucide-react';
import { apiGet, formatMoney, useLiveStream } from '../utils/api';
import QrImage from '../components/QrImage';

export default function LandingHub({ navigate, runtimeMode }) {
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
  }, [load]);

  useLiveStream(() => {
    load();
  });

  const currency = settings.currency || 'Rs';

  const systemModules = [
    {
      title: 'QR Code',
      desc: 'Unique QR per table',
      icon: QrCode,
      color: 'text-[#F5EFE6]',
      onClick: () => document.getElementById('table-qr-grid')?.scrollIntoView({ behavior: 'smooth' }),
    },
    {
      title: 'Website Menu',
      desc: 'Live menu & cart',
      icon: UtensilsCrossed,
      color: 'text-[#60A5FA]',
      onClick: () => navigate('/table/T05'),
    },
    {
      title: 'Kitchen Display',
      desc: 'New · Cooking · Ready',
      icon: Flame,
      color: 'text-[#F47238]',
      onClick: () => navigate('/kitchen'),
    },
    {
      title: 'Owner Dashboard',
      desc: 'Stock & WhatsApp reports',
      icon: LayoutDashboard,
      color: 'text-[#2EC492]',
      onClick: () => navigate('/owner'),
    },
    {
      title: 'Payments',
      desc: 'Owner QR & Cash',
      icon: CreditCard,
      color: 'text-[#F5A623]',
      onClick: () => navigate('/table/T05'),
    },
    {
      title: 'Reviews',
      desc: 'Google meal feedback',
      icon: Star,
      color: 'text-[#FACC15]',
      onClick: () => navigate('/table/T05'),
    },
  ];

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 space-y-12">
      {/* Hero Ecosystem Card matching Screenshot 15 */}
      <section className="rounded-3xl border border-[#2E2923] bg-[#1A1714]/80 p-6 sm:p-10 shadow-2xl">
        <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
          <div className="max-w-xl">
            <div className="inline-flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-[#F5A623]/40 bg-[#F5A623]/10 px-3 py-1 text-[11px] font-bold tracking-wider text-[#F5A623]">
                09 · THE SYSTEM
              </span>
              {runtimeMode === 'static' && (
                <span className="rounded-full border border-[#2EC492]/40 bg-[#12261F] px-3 py-1 text-[11px] font-bold text-[#2EC492]">
                  Static Browser Mode (Same-Device Sync)
                </span>
              )}
            </div>
            <h1 className="mt-3 text-3xl font-black tracking-tight text-white sm:text-5xl">
              Smart QR{' '}
              <span className="text-[#F5A623]">ordering system.</span>
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-[#B5ABA0]">
              {settings.restaurant_name || 'Amber Hearth Kitchen'} — Scan any table QR code to browse the live menu, place direct orders straight to the kitchen display, track prep live, call a waiter, pay via Owner UPI QR or cash, and share Google reviews.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <button
                onClick={() => navigate('/table/T05')}
                className="flex items-center gap-2 rounded-full bg-[#F5A623] px-5 py-3 text-xs font-extrabold text-[#141210] shadow-lg shadow-[#F5A623]/25 hover:bg-[#FFB636]"
              >
                Open Table 05 Customer App <ArrowRight className="h-4 w-4" />
              </button>
              <button
                onClick={() => navigate('/kitchen')}
                className="flex items-center gap-2 rounded-full border border-[#2E2923] bg-[#13110E] px-5 py-3 text-xs font-bold text-[#F5EFE6] hover:border-[#F47238]/60"
              >
                <Flame className="h-4 w-4 text-[#F47238]" /> Kitchen Display
              </button>
              <button
                onClick={() => navigate('/owner')}
                className="flex items-center gap-2 rounded-full border border-[#2E2923] bg-[#13110E] px-5 py-3 text-xs font-bold text-[#F5EFE6] hover:border-[#2EC492]/60"
              >
                <LayoutDashboard className="h-4 w-4 text-[#2EC492]" /> Owner Dashboard
              </button>
            </div>
          </div>

          <div className="grid w-full max-w-md grid-cols-2 gap-3">
            {systemModules.map((mod) => {
              const Icon = mod.icon;
              return (
                <button
                  key={mod.title}
                  onClick={mod.onClick}
                  className="flex items-center gap-3 rounded-2xl border border-[#2E2923] bg-[#141210] p-3.5 text-left transition hover:border-[#F5A623]/60 hover:bg-[#1E1A16]"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#24201B]">
                    <Icon className={`h-5 w-5 ${mod.color}`} />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-extrabold text-white">{mod.title}</div>
                    <div className="truncate text-[10px] text-[#9E9589]">{mod.desc}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Every table. One QR. matching Screenshot 1 */}
      <section id="table-qr-grid" className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="inline-block rounded-full border border-[#F5A623]/40 bg-[#F5A623]/10 px-3 py-1 text-[11px] font-bold tracking-wider text-[#F5A623]">
              01 · SCAN
            </div>
            <h2 className="mt-2 text-2xl font-black tracking-tight text-white sm:text-4xl">
              Every table. <span className="text-[#F5A623]">One QR.</span>
            </h2>
            <p className="mt-1 text-xs text-[#9E9589]">
              Click any table below to open its unique guest QR menu, or scan with your phone camera.
            </p>
          </div>
          <button
            onClick={() => navigate('/owner')}
            className="text-xs font-bold text-[#F5A623] hover:underline"
          >
            Manage / Print Table QRs in Owner Dashboard →
          </button>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-[#9E9589]">Loading tables...</div>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {tables.map((t) => (
              <button
                key={t.code}
                onClick={() => navigate(`/table/${t.code}`)}
                className="group flex flex-col items-center rounded-3xl border border-[#2E2923] bg-[#1A1714] p-4 text-center transition hover:border-[#F5A623] hover:bg-[#221D18]"
              >
                <div className="flex w-full items-center justify-between">
                  <span className="rounded-full border border-[#F5A623]/50 bg-[#F5A623]/10 px-2.5 py-0.5 text-xs font-extrabold text-[#F5A623]">
                    {t.code}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                      t.allPaid
                        ? 'bg-[#2EC492]/20 text-[#2EC492]'
                        : t.activeOrdersCount > 0
                        ? 'bg-[#F5A623]/20 text-[#F5A623]'
                        : 'bg-[#24201B] text-[#8D8478]'
                    }`}
                  >
                    {t.allPaid ? 'Paid' : t.latestStatus}
                  </span>
                </div>

                {/* Table Visual + Center QR Code */}
                <div className="my-3 rounded-2xl bg-[#FFFDF8] p-2.5 shadow-md transition group-hover:scale-105">
                  <QrImage
                    value={t.qrUrl || `${window.location.origin}/table/${t.code}`}
                    alt={`QR ${t.code}`}
                    className="h-28 w-28 sm:h-32 sm:w-32"
                  />
                </div>

                <div className="text-sm font-extrabold text-white">{t.label}</div>
                <div className="mt-0.5 text-[11px] text-[#9E9589]">
                  {t.totalSessionBill > 0
                    ? `Active Bill: ${formatMoney(t.totalSessionBill, currency)}`
                    : `${t.zone} · Tap to Scan`}
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
