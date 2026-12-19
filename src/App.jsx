import React, { useCallback, useEffect, useState } from 'react';
import TopNav from './components/TopNav';
import LandingHub from './pages/LandingHub';
import CustomerTablePage from './pages/CustomerTablePage';
import KitchenDisplayPage from './pages/KitchenDisplayPage';
import OwnerDashboardPage from './pages/OwnerDashboardPage';
import { detectRuntimeMode, getCachedRuntimeMode } from './utils/api';

function resolveRoute() {
  const hash = window.location.hash || '';
  if (hash.startsWith('#/')) {
    return hash.slice(1);
  }
  const path = window.location.pathname || '/';
  // Support subpath hosting like /returant/ -> /
  if (path.endsWith('/kitchen') || path === '/kitchen') return '/kitchen';
  if (path.endsWith('/owner') || path === '/owner') return '/owner';
  const tableHit = path.match(/\/table\/([^/]+)\/?$/i);
  if (tableHit) return `/table/${tableHit[1]}`;
  return '/';
}

export default function App() {
  const [path, setPath] = useState(resolveRoute);
  const [runtimeMode, setRuntimeMode] = useState(getCachedRuntimeMode);

  useEffect(() => {
    detectRuntimeMode().then(setRuntimeMode);
    const onChange = () => setPath(resolveRoute());
    window.addEventListener('popstate', onChange);
    window.addEventListener('hashchange', onChange);
    return () => {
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
  const isKitchen = path.startsWith('/kitchen');
  const isOwner = path.startsWith('/owner');

  return (
    <div className="min-h-screen bg-[#0F0D0B] text-[#F5EFE6]">
      <TopNav currentPath={path} navigate={navigate} />
      <main>
        {tableMatch ? (
          <CustomerTablePage tableCode={decodeURIComponent(tableMatch[1])} navigate={navigate} />
        ) : isKitchen ? (
          <KitchenDisplayPage navigate={navigate} />
        ) : isOwner ? (
          <OwnerDashboardPage navigate={navigate} />
        ) : (
          <LandingHub navigate={navigate} runtimeMode={runtimeMode} />
        )}
      </main>
    </div>
  );
}
