import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Bell,
  Camera,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Flame,
  LayoutDashboard,
  Lock,
  QrCode,
  Smartphone,
  Star,
  UtensilsCrossed,
} from 'lucide-react';
import { apiGet, buildTableQrUrl, formatMoney, useLiveStream } from '../utils/api';
import { getPwaState, promptPwaInstall, subscribePwaState } from '../utils/pwa';
import QrImage from '../components/QrImage';
import QrScannerModal from '../components/QrScannerModal';
import gustoLogo from '../assets/gusto-logo.jpg';

export default function LandingHub({ navigate, runtimeMode, staffSession }) {
  const [tables, setTables] = useState([]);
  const [scannerOpen, setScannerOpen] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('scan') === '1';
    } catch {
      return false;
    }
  });
  const [settings, setSettings] = useState({});
  const [loading, setLoading] = useState(true);
  const [pwaState, setPwaState] = useState(getPwaState);
  const [iosInstallOpen, setIosInstallOpen] = useState(false);

  useEffect(() => subscribePwaState(setPwaState), []);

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
      color: 'text-blue-600',
      onClick: () => document.getElementById('table-qr-grid')?.scrollIntoView({ behavior: 'smooth' }),
    },
    {
      title: 'Food Menu',
      desc: 'Live menu & cart',
      icon: UtensilsCrossed,
      color: 'text-sky-600',
      onClick: () => navigate('/table/T05'),
    },
    {
      title: 'Live Tracking',
      desc: 'Order status & ETA',
      icon: Clock,
      color: 'text-emerald-600',
      onClick: () => navigate('/table/T05'),
    },
    {
      title: 'Call Waiter',
      desc: 'One-tap table help',
      icon: Bell,
      color: 'text-indigo-600',
      onClick: () => navigate('/table/T05'),
    },
    {
      title: 'Payments',
      desc: 'Online QR & Cash',
      icon: CreditCard,
      color: 'text-blue-700',
      onClick: () => navigate('/table/T05'),
    },
    {
      title: 'Reviews',
      desc: 'Google feedback',
      icon: Star,
      color: 'text-amber-500',
      onClick: () => navigate('/review'),
    },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-8 overflow-x-hidden px-3 py-5 sm:space-y-12 sm:px-4 sm:py-8">
      {/* Customer-Facing Restaurant Portal Header */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xl shadow-slate-200/70 sm:rounded-3xl sm:p-10">
        <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
          <div className="max-w-xl">
            <div className="flex items-center gap-3.5">
              <img
                src={gustoLogo}
                alt="Gusto Fine Dining & Bistro"
                className="h-16 w-16 shrink-0 rounded-2xl border-2 border-blue-200 object-cover shadow-md sm:h-20 sm:w-20"
              />
              <div>
                <div className="inline-flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-blue-200 bg-blue-50 px-3 py-0.5 text-[11px] font-bold tracking-wider text-blue-700">
                    {settings.restaurant_name || 'Gusto Fine Dining & Bistro'}
                  </span>
                  {runtimeMode === 'static' && (
                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-0.5 text-[11px] font-bold text-emerald-700">
                      Static Browser Mode
                    </span>
                  )}
                  {pwaState.isInstalled && (
                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-0.5 text-[11px] font-bold text-emerald-700">
                      Installed App
                    </span>
                  )}
                </div>
                <h1 className="mt-2 text-2xl font-black tracking-tight text-slate-900 sm:text-4xl">
                  Smart QR{' '}
                  <span className="text-blue-600">dining menu.</span>
                </h1>
              </div>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-slate-600">
              Scan the QR code on your dining table to open the live menu with prices, place your order directly, track preparation live, call a waiter, pay via UPI QR or cash, and share your meal review.
            </p>
            <div className="mt-5 flex flex-col gap-2.5 sm:mt-6 sm:flex-row sm:flex-wrap sm:gap-3">
              <button
                onClick={() => setScannerOpen(true)}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-blue-600 px-5 py-3 text-xs font-extrabold text-white shadow-lg shadow-blue-600/25 hover:bg-blue-700 sm:w-auto"
              >
                <Camera className="h-4 w-4" /> Direct Scan QR
              </button>
              <button
                onClick={() => document.getElementById('table-qr-grid')?.scrollIntoView({ behavior: 'smooth' })}
                className="flex w-full items-center justify-center gap-2 rounded-full border border-blue-200 bg-white px-5 py-3 text-xs font-extrabold text-blue-700 shadow-xs hover:bg-blue-50 sm:w-auto"
              >
                Select Your Table <ArrowRight className="h-4 w-4" />
              </button>
              <button
                onClick={() => navigate('/review')}
                className="flex w-full items-center justify-center gap-2 rounded-full border border-amber-300 bg-amber-50 px-5 py-3 text-xs font-extrabold text-amber-800 shadow-xs hover:bg-amber-100 sm:w-auto"
              >
                <Star className="h-4 w-4 fill-amber-400 text-amber-500" /> Leave Google Review
              </button>
              {pwaState.canInstall && (
                <button
                  type="button"
                  onClick={() => promptPwaInstall()}
                  className="flex w-full items-center justify-center gap-2 rounded-full border border-emerald-300 bg-emerald-50 px-5 py-3 text-xs font-extrabold text-emerald-800 shadow-xs hover:bg-emerald-100 sm:w-auto"
                >
                  <Download className="h-4 w-4 text-emerald-600" /> Install App
                </button>
              )}
              {!pwaState.canInstall && pwaState.isIosInstallHint && (
                <button
                  type="button"
                  onClick={() => setIosInstallOpen((v) => !v)}
                  className="flex w-full items-center justify-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-5 py-3 text-xs font-extrabold text-slate-700 hover:bg-slate-100 sm:w-auto"
                >
                  <Smartphone className="h-4 w-4 text-blue-600" /> Install App
                </button>
              )}

              {isStaffLoggedIn && (
                <div className="grid grid-cols-2 gap-2.5 sm:flex sm:gap-3">
                  <button
                    onClick={() => navigate('/kitchen')}
                    className="flex items-center justify-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-bold text-slate-800 hover:border-blue-400 hover:bg-blue-50 sm:px-5 sm:py-3"
                  >
                    <Flame className="h-4 w-4 text-orange-500" /> Kitchen Display
                  </button>
                  {isOwnerLoggedIn && (
                    <button
                      onClick={() => navigate('/owner')}
                      className="flex items-center justify-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-bold text-slate-800 hover:border-blue-400 hover:bg-blue-50 sm:px-5 sm:py-3"
                    >
                      <LayoutDashboard className="h-4 w-4 text-blue-600" /> Owner Dashboard
                    </button>
                  )}
                </div>
              )}
            </div>
            {iosInstallOpen && (
              <div className="mt-3 rounded-2xl border border-blue-200 bg-blue-50/80 px-3.5 py-2.5 text-xs text-slate-700">
                Tap Safari&apos;s <span className="font-bold text-blue-700">Share</span> button and choose{' '}
                <span className="font-bold text-blue-700">Add to Home Screen</span> to install Gusto QR as an app.
              </div>
            )}
          </div>

          <div className="grid w-full max-w-md grid-cols-2 gap-2.5 sm:gap-3">
            {customerFeatures.map((mod) => {
              const Icon = mod.icon;
              return (
                <button
                  key={mod.title}
                  onClick={mod.onClick}
                  className="flex items-center gap-2.5 rounded-2xl border border-slate-200 bg-slate-50/80 p-2.5 text-left transition hover:border-blue-300 hover:bg-blue-50/70 sm:gap-3 sm:p-3.5"
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white shadow-xs sm:h-10 sm:w-10">
                    <Icon className={`h-4 w-4 sm:h-5 sm:w-5 ${mod.color}`} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-extrabold leading-tight text-slate-900 sm:text-xs">{mod.title}</div>
                    <div className="text-[10px] leading-tight text-slate-500">{mod.desc}</div>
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
            <div className="inline-block rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-[11px] font-bold tracking-wider text-blue-700">
              01 · SCAN YOUR TABLE
            </div>
            <h2 className="mt-2 text-2xl font-black tracking-tight text-slate-900 sm:text-4xl">
              Every table. <span className="text-blue-600">One QR.</span>
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Use Direct Scan QR to open the menu instantly without any link popup, or tap your table below.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-blue-600 px-4 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-blue-700"
            >
              <Camera className="h-3.5 w-3.5" /> Scan QR Direct
            </button>
            {isOwnerLoggedIn && (
              <button
                onClick={() => navigate('/owner')}
                className="text-xs font-bold text-blue-600 hover:underline"
              >
                Manage / Print Table QRs →
              </button>
            )}
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Loading tables...</div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
            {tables.map((t) => (
              <button
                key={t.code}
                onClick={() => navigate(`/table/${t.code}`)}
                className="group flex flex-col items-center rounded-2xl border border-slate-200 bg-white p-3 text-center shadow-sm transition hover:border-blue-500 hover:shadow-md sm:rounded-3xl sm:p-4"
              >
                <div className="flex w-full items-center justify-between">
                  <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-extrabold text-blue-700 sm:px-2.5 sm:text-xs">
                    {t.code}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[9px] font-bold uppercase sm:text-[10px] ${
                      t.allPaid
                        ? 'bg-emerald-50 text-emerald-700'
                        : t.activeOrdersCount > 0
                        ? 'bg-blue-50 text-blue-700'
                        : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {t.latestStatus ? (t.allPaid ? 'Paid' : t.latestStatus) : `${t.seats} Seats`}
                  </span>
                </div>

                {/* Table Visual + Center QR Code */}
                <div className="my-2.5 rounded-2xl border border-slate-200 bg-white p-2 shadow-xs transition group-hover:scale-105 sm:my-3 sm:p-2.5">
                  <QrImage
                    value={buildTableQrUrl(t.code, t.qrUrl)}
                    alt={`QR ${t.code}`}
                    className="h-24 w-24 sm:h-32 sm:w-32"
                  />
                </div>

                <div className="text-sm font-extrabold text-slate-900">{t.label}</div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  {isStaffLoggedIn && t.totalSessionBill > 0
                    ? `Active Bill: ${formatMoney(t.totalSessionBill, currency)}`
                    : `${t.zone} · Tap to Order`}
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Discreet Staff Access Footer */}
      <footer className="flex items-center justify-between border-t border-slate-200 pt-5 text-[11px] text-slate-500">
        <span className="flex items-center gap-1.5 font-medium">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
          {settings.restaurant_name || 'Gusto Fine Dining & Bistro'}
        </span>
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate('/kitchen')}
            className="inline-flex items-center gap-1 text-slate-500 hover:text-blue-600"
          >
            <Lock className="h-3 w-3" /> Staff Portal
          </button>
          <button
            onClick={() => navigate('/owner')}
            className="inline-flex items-center gap-1 text-slate-500 hover:text-blue-600"
          >
            <Lock className="h-3 w-3" /> Admin
          </button>
        </div>
      </footer>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        navigate={navigate}
      />
    </div>
  );
}
