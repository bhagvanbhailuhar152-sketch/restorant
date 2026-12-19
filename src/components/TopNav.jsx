import React from 'react';
import { QrCode, UtensilsCrossed, Flame, LayoutDashboard } from 'lucide-react';

export default function TopNav({ currentPath, navigate }) {
  const activeTableMatch = currentPath.match(/^\/table\/([^/]+)\/?$/i);
  const activeTableCode = activeTableMatch ? decodeURIComponent(activeTableMatch[1]).toUpperCase() : null;

  const links = [
    { label: 'System Hub', path: '/', icon: QrCode },
    {
      label: activeTableCode ? `Table ${activeTableCode}` : 'Customer Menu',
      path: activeTableCode ? `/table/${activeTableCode}` : '/table/T05',
      icon: UtensilsCrossed,
    },
    { label: 'Kitchen Display', path: '/kitchen', icon: Flame },
    { label: 'Owner Dashboard', path: '/owner', icon: LayoutDashboard },
  ];

  const isActive = (path) => {
    if (path === '/') return currentPath === '/';
    if (path.startsWith('/table')) return currentPath.startsWith('/table');
    return currentPath.startsWith(path);
  };

  return (
    <header className="no-print sticky top-0 z-40 border-b border-[#2E2923] bg-[#0F0D0B]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2.5">
        <button
          onClick={() => navigate('/')}
          className="flex items-center gap-2.5 text-left transition hover:opacity-90"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#F5A623] text-sm font-extrabold text-[#141210] shadow-sm shadow-[#F5A623]/30">
            QR
          </span>
          <div className="leading-tight">
            <div className="text-sm font-bold tracking-tight text-[#F5EFE6]">
              Smart QR <span className="text-[#F5A623]">Dining</span>
            </div>
            <div className="text-[11px] text-[#9E9589]">Restaurant Suite</div>
          </div>
        </button>

        <nav className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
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
      </div>
    </header>
  );
}
