import React from 'react';
import { QrCode, UtensilsCrossed, Flame, LayoutDashboard } from 'lucide-react';

export default function TopNav({ currentPath, navigate }) {
  const activeTableMatch = currentPath.match(/^\/table\/([^/]+)\/?$/i);
  const activeTableCode = activeTableMatch ? decodeURIComponent(activeTableMatch[1]).toUpperCase() : null;

  const links = [
    { label: 'System Hub', shortLabel: 'Hub', path: '/', icon: QrCode },
    {
      label: activeTableCode ? `Table ${activeTableCode}` : 'Customer Menu',
      shortLabel: activeTableCode ? activeTableCode : 'Menu',
      path: activeTableCode ? `/table/${activeTableCode}` : '/table/T05',
      icon: UtensilsCrossed,
    },
    { label: 'Kitchen Display', shortLabel: 'Kitchen', path: '/kitchen', icon: Flame },
    { label: 'Owner Dashboard', shortLabel: 'Owner', path: '/owner', icon: LayoutDashboard },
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
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F5A623] text-sm font-extrabold text-[#141210] shadow-sm shadow-[#F5A623]/30">
              QR
            </span>
            <div className="leading-tight">
              <div className="text-sm font-bold tracking-tight text-[#F5EFE6]">
                Smart QR <span className="text-[#F5A623]">Dining</span>
              </div>
              <div className="text-[11px] text-[#9E9589]">Restaurant Suite</div>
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
                </button>
              );
            })}
          </nav>

          {/* Compact LIVE pill on mobile top-right */}
          <span className="flex items-center gap-1 rounded-full border border-[#2EC492]/30 bg-[#12261F] px-2.5 py-1 text-[10px] font-extrabold text-[#2EC492] sm:hidden">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#2EC492]" />
            LIVE
          </span>
        </div>

        {/* Mobile 4-column visible navigation bar (zero horizontal clipping) */}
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
