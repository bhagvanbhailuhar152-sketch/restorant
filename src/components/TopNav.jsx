import React, { useEffect, useState } from 'react';
import { QrCode, UtensilsCrossed, Flame, LayoutDashboard, Lock } from 'lucide-react';
import { clearStaffSession, getStaffSession, subscribeStaffSession } from '../utils/api';
import gustoLogo from '../assets/gusto-logo.jpg';

export default function TopNav({ currentPath, navigate }) {
  const [session, setSession] = useState(getStaffSession);
  useEffect(() => subscribeStaffSession(setSession), []);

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
    <header className="no-print sticky top-0 z-40 border-b border-[#2E2923] bg-[#0F0D0B]/95 backdrop-blur-md">
      <div className="mx-auto max-w-7xl px-3 py-2 sm:px-4 sm:py-2.5">
        <div className="flex items-center justify-between gap-2">
          <button
            onClick={() => navigate('/')}
            className="flex items-center gap-2.5 text-left transition hover:opacity-90"
          >
            <img
              src={gustoLogo}
              alt="Gusto Logo"
              className="h-9 w-9 shrink-0 rounded-xl border border-[#F5A623]/50 object-cover shadow-sm shadow-[#F5A623]/25"
            />
            <div className="leading-tight">
              <div className="text-sm font-bold tracking-tight text-[#F5EFE6]">
                Gusto <span className="text-[#F5A623]">Bistro</span>
              </div>
              <div className="text-[11px] text-[#9E9589]">Fine Dining · QR Suite</div>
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
                  className={`flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'bg-[#F5A623] text-[#141210] shadow-sm shadow-[#F5A623]/25'
                      : 'border border-[#2E2923] bg-[#1A1714] text-[#C9C0B5] hover:border-[#F5A623]/50 hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                  {item.locked && <Lock className="h-3 w-3 opacity-60" />}
                </button>
              );
            })}
            {session && (
              <button
                onClick={() => clearStaffSession()}
                title="Lock Staff / Owner Panels"
                className="flex shrink-0 items-center gap-1 rounded-full border border-[#2E2923] bg-[#1A1714] px-3 py-1.5 text-xs font-semibold text-[#F5A623] hover:border-[#F5A623]/60"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>Lock</span>
              </button>
            )}
          </nav>

          {/* Compact status / Lock button on mobile top-right */}
          <div className="flex items-center gap-1.5 sm:hidden">
            {session && (
              <button
                onClick={() => clearStaffSession()}
                className="flex items-center gap-1 rounded-full border border-[#F5A623]/40 bg-[#251E14] px-2.5 py-1 text-[10px] font-bold text-[#F5A623]"
              >
                <Lock className="h-3 w-3" /> Lock
              </button>
            )}
            <span className="flex items-center gap-1 rounded-full border border-[#2EC492]/30 bg-[#12261F] px-2.5 py-1 text-[10px] font-extrabold text-[#2EC492]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#2EC492]" />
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
                    ? 'bg-[#F5A623] text-[#141210] shadow-sm'
                    : 'border border-[#2E2923] bg-[#1A1714] text-[#C9C0B5]'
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
