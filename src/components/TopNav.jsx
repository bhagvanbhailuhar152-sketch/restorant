import React, { useEffect, useState } from 'react';
import { QrCode, UtensilsCrossed, Flame, LayoutDashboard, Lock, Download } from 'lucide-react';
import { clearStaffSession, getStaffSession, subscribeStaffSession } from '../utils/api';
import { getPwaState, promptPwaInstall, subscribePwaState } from '../utils/pwa';
import gustoLogo from '../assets/gusto-logo.jpg';

export default function TopNav({ currentPath, navigate }) {
  const [session, setSession] = useState(getStaffSession);
  const [pwaState, setPwaState] = useState(getPwaState);
  useEffect(() => subscribeStaffSession(setSession), []);
  useEffect(() => subscribePwaState(setPwaState), []);

  const links = [
    { label: 'System Hub', shortLabel: 'Hub', path: '/', icon: QrCode },
    { label: 'Table T05 Menu', shortLabel: 'Menu', path: '/table/T05', icon: UtensilsCrossed },
    { label: 'Kitchen Display', shortLabel: 'Kitchen', path: '/kitchen', icon: Flame, locked: !session },
    ...(session?.role === 'owner'
      ? [{ label: 'Owner Dashboard', shortLabel: 'Owner', path: '/owner', icon: LayoutDashboard, locked: false }]
      : []),
  ];

  const isActive = (path) => {
    if (path === '/') return currentPath === '/';
    if (path.startsWith('/table')) return currentPath.startsWith('/table');
    return currentPath.startsWith(path);
  };

  return (
    <header className="no-print sticky top-0 z-40 border-b border-slate-200 bg-white/95 shadow-xs backdrop-blur-md">
      <div className="mx-auto max-w-7xl px-3 py-2 sm:px-4 sm:py-2.5">
        <div className="flex items-center justify-between gap-2">
          <button
            onClick={() => navigate('/')}
            className="flex items-center gap-2.5 text-left transition hover:opacity-90"
          >
            <img
              src={gustoLogo}
              alt="Gusto Logo"
              className="h-9 w-9 shrink-0 rounded-xl border border-blue-200 object-cover shadow-xs"
            />
            <div className="leading-tight">
              <div className="text-sm font-extrabold tracking-tight text-slate-900">
                Gusto <span className="text-blue-600">Bistro</span>
              </div>
              <div className="text-[11px] font-medium text-slate-500">Fine Dining · QR Suite</div>
            </div>
          </button>

          {/* Desktop / Tablet single-row nav */}
          <nav className="no-scrollbar hidden items-center gap-1.5 sm:flex">
            {links.map((item) => {
              const Icon = item.icon;
              const active = isActive(item.path);
              return (
                <button
                  key={item.path}
                  onClick={() => navigate(item.path)}
                  className={`flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                    active
                      ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/25'
                      : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                  {item.locked && <Lock className="h-3 w-3 opacity-60" />}
                </button>
              );
            })}
            {pwaState.canInstall && (
              <button
                type="button"
                onClick={() => promptPwaInstall()}
                title="Install Gusto App"
                className="flex shrink-0 items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Install App</span>
              </button>
            )}
            {session && (
              <button
                onClick={() => clearStaffSession()}
                title="Lock Staff / Owner Panels"
                className="flex shrink-0 items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-700 hover:bg-blue-100"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>Lock</span>
              </button>
            )}
          </nav>

          {/* Compact status / Lock button on mobile top-right */}
          <div className="flex items-center gap-1.5 sm:hidden">
            {pwaState.canInstall && (
              <button
                type="button"
                onClick={() => promptPwaInstall()}
                className="flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[10px] font-bold text-emerald-700"
              >
                <Download className="h-3 w-3" /> App
              </button>
            )}
            {session && (
              <button
                onClick={() => clearStaffSession()}
                className="flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-[10px] font-bold text-blue-700"
              >
                <Lock className="h-3 w-3" /> Lock
              </button>
            )}
            <span className="flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[10px] font-extrabold text-emerald-700">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
              LIVE
            </span>
          </div>
        </div>

        {/* Mobile 4-column visible navigation bar */}
        <nav className="mt-2 grid grid-cols-4 gap-1 sm:hidden">
          {links.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.path);
            return (
              <button
                key={item.path}
                onClick={() => navigate(item.path)}
                className={`flex items-center justify-center gap-1 rounded-xl px-1.5 py-2 text-[11px] font-bold transition ${
                  active
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'border border-slate-200 bg-slate-50 text-slate-700'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{item.shortLabel}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
