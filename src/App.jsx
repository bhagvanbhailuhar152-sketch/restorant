import React, { useCallback, useEffect, useState } from 'react';
import TopNav from './components/TopNav';
import StaffPinGate from './components/StaffPinGate';
import LandingHub from './pages/LandingHub';
import CustomerTablePage from './pages/CustomerTablePage';
import KitchenDisplayPage from './pages/KitchenDisplayPage';
import OwnerDashboardPage from './pages/OwnerDashboardPage';
import {
  detectRuntimeMode,
  getCachedRuntimeMode,
  getStaffSession,
  subscribeStaffSession,
} from './utils/api';

function resolveRoute() {
  const hash = window.location.hash || '';
  if (hash.startsWith('#/')) {
    return hash.slice(1);
  }
  const path = window.location.pathname || '/';
  if (path.endsWith('/kitchen') || path === '/kitchen') return '/kitchen';
  if (path.endsWith('/owner') || path === '/owner') return '/owner';
  const tableHit = path.match(/\/table\/([^/]+)\/?$/i);
  if (tableHit) return `/table/${tableHit[1]}`;
  return '/';
}

export default function App() {
  const [path, setPath] = useState(resolveRoute);
  const [runtimeMode, setRuntimeMode] = useState(getCachedRuntimeMode);
  const [staffSession, setStaffSession] = useState(getStaffSession);

  useEffect(() => {
    detectRuntimeMode().then(setRuntimeMode);
    const unsubAuth = subscribeStaffSession(setStaffSession);
    const onChange = () => setPath(resolveRoute());
    window.addEventListener('popstate', onChange);
    window.addEventListener('hashchange', onChange);
    return () => {
      unsubAuth();
      window.removeEventListener('popstate', onChange);
      window.removeEventListener('hashchange', onChange);
    };
  }, []);

  const navigate = useCallback(
    (nextPath) => {
      const normalized = nextPath.startsWith('/') ? nextPath : `/${nextPath}`;
      if (runtimeMode === 'static' || window.location.hash.startsWith('#/')) {
        window.location.hash = `#${normalized}`;
        setPath(normalized);
      } else if (normalized !== window.location.pathname) {
        window.history.pushState({}, '', normalized);
        setPath(normalized);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [runtimeMode]
  );

  const tableMatch = path.match(/^\/table\/([^/]+)\/?$/i);
  const isCustomerTableView = Boolean(tableMatch);
  const isKitchen = path.startsWith('/kitchen');
  const isOwner = path.startsWith('/owner');

  // Show staff TopNav ONLY when staff/owner is authenticated and NOT on a customer QR table screen
  const showStaffNav = Boolean(staffSession) && !isCustomerTableView;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      {showStaffNav && <TopNav currentPath={path} navigate={navigate} />}
      <main>
        {isCustomerTableView ? (
          <CustomerTablePage tableCode={decodeURIComponent(tableMatch[1])} navigate={navigate} />
        ) : isKitchen ? (
          <StaffPinGate requiredRole="kitchen" navigate={navigate}>
            <KitchenDisplayPage navigate={navigate} />
          </StaffPinGate>
        ) : isOwner ? (
          <StaffPinGate requiredRole="owner" navigate={navigate}>
            <OwnerDashboardPage navigate={navigate} />
          </StaffPinGate>
        ) : (
          <LandingHub navigate={navigate} runtimeMode={runtimeMode} staffSession={staffSession} />
        )}
      </main>
    </div>
  );
}
