import { useEffect, useRef } from 'react';
import { handleStaticRequest, subscribeStaticEvents } from './demoStore';

let resolvedMode = null; // 'server' | 'static'
let modeProbePromise = null;

const TOKEN_KEY = 'smartqr_staff_token';
const ROLE_KEY = 'smartqr_staff_role';
const API_BASE_KEY = 'smartqr_api_base';
const authListeners = new Set();

function normalizeBase(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

export function getConfiguredApiBase() {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    const qp = params.get('api');
    if (qp !== null) {
      if (qp === '' || qp === 'clear' || qp === 'none') {
        localStorage.removeItem(API_BASE_KEY);
        return '';
      }
      const clean = normalizeBase(qp);
      localStorage.setItem(API_BASE_KEY, clean);
      return clean;
    }
    return normalizeBase(localStorage.getItem(API_BASE_KEY) || '');
  } catch {
    return '';
  }
}

export function setConfiguredApiBase(url) {
  const clean = normalizeBase(url);
  try {
    if (clean) localStorage.setItem(API_BASE_KEY, clean);
    else localStorage.removeItem(API_BASE_KEY);
  } catch {
    // ignore
  }
  resolvedMode = null;
  modeProbePromise = null;
}

function apiUrl(pathUrl) {
  const base = getConfiguredApiBase();
  return base ? `${base}${pathUrl}` : pathUrl;
}

export function buildTableQrUrl(code, serverProvidedQrUrl) {
  if (typeof window === 'undefined') return serverProvidedQrUrl || '';
  const apiBase = getConfiguredApiBase();
  if (apiBase) {
    const cleanPath = window.location.pathname
      .replace(/\/index\.html$/i, '')
      .replace(/\/$/, '');
    return `${window.location.origin}${cleanPath}/?api=${encodeURIComponent(apiBase)}#/table/${code}`;
  }
  return serverProvidedQrUrl || `${window.location.origin}/table/${code}`;
}

export function getStaffSession() {
  try {
    const token = sessionStorage.getItem(TOKEN_KEY) || '';
    const role = sessionStorage.getItem(ROLE_KEY) || '';
    return token && role ? { token, role } : null;
  } catch {
    return null;
  }
}

export function setStaffSession(token, role) {
  try {
    sessionStorage.setItem(TOKEN_KEY, token);
    sessionStorage.setItem(ROLE_KEY, role);
  } catch {
    // ignore
  }
  for (const fn of authListeners) fn({ token, role });
}

export function clearStaffSession() {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(ROLE_KEY);
  } catch {
    // ignore
  }
  for (const fn of authListeners) fn(null);
}

export function subscribeStaffSession(fn) {
  authListeners.add(fn);
  return () => authListeners.delete(fn);
}

export function isStaticHostHint() {
  if (typeof window === 'undefined') return false;
  if (getConfiguredApiBase()) return false;
  const host = window.location.hostname || '';
  return (
    window.location.protocol === 'file:' ||
    host.endsWith('github.io') ||
    window.location.hash.startsWith('#/')
  );
}

export async function detectRuntimeMode() {
  if (resolvedMode) return resolvedMode;
  const apiBase = getConfiguredApiBase();
  if (!apiBase && typeof window !== 'undefined' && (window.location.protocol === 'file:' || window.location.hostname.endsWith('github.io'))) {
    resolvedMode = 'static';
    return resolvedMode;
  }
  if (!modeProbePromise) {
    modeProbePromise = fetch(apiUrl('/api/settings'))
      .then((res) => {
        const ct = res.headers.get('content-type') || '';
        resolvedMode = res.ok && ct.includes('application/json') ? 'server' : 'static';
        return resolvedMode;
      })
      .catch(() => {
        resolvedMode = 'static';
        return resolvedMode;
      });
  }
  return modeProbePromise;
}

export function getCachedRuntimeMode() {
  return resolvedMode || (isStaticHostHint() ? 'static' : 'server');
}

async function request(method, url, body) {
  const mode = await detectRuntimeMode();
  const session = getStaffSession();
  const headers = {};
  if (session?.token) {
    headers['x-staff-token'] = session.token;
  }

  if (mode === 'static') {
    try {
      return await handleStaticRequest(method, url, body, headers);
    } catch (err) {
      if (err.status === 401) clearStaffSession();
      throw err;
    }
  }

  const opts = { method, headers };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(apiUrl(url), opts);
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    resolvedMode = 'static';
    return handleStaticRequest(method, url, body, headers);
  }
  if (!res.ok) {
    if (res.status === 401) clearStaffSession();
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || 'Request failed');
  }
  return res.json();
}

export async function verifyStaffPin(role, pin) {
  const res = await request('POST', '/api/auth/verify', { role, pin });
  if (!res?.token || !res?.role || res.role !== role) {
    throw new Error(role === 'kitchen' ? 'Incorrect Kitchen PIN.' : 'Incorrect Owner PIN.');
  }
  setStaffSession(res.token, res.role);
  return res;
}

export function apiGet(url) {
  return request('GET', url);
}

export function apiPost(url, body = {}) {
  return request('POST', url, body);
}

export function apiPatch(url, body = {}) {
  return request('PATCH', url, body);
}

export function apiDelete(url) {
  return request('DELETE', url);
}

export function formatMoney(amount, currency = 'Rs') {
  const num = Math.round(Number(amount) || 0);
  const formatted = num.toLocaleString('en-IN');
  return currency === '₹' ? `₹${formatted}` : `${currency} ${formatted}`;
}

export function formatDurationMMSS(isoStart, nowMs = Date.now()) {
  if (!isoStart) return '00:00';
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(isoStart).getTime()) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function getElapsedMinutes(isoStart, nowMs = Date.now()) {
  if (!isoStart) return 0;
  return Math.max(0, Math.floor((nowMs - new Date(isoStart).getTime()) / 60000));
}

export function useLiveStream(onEvent, tableCode = null) {
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;

  useEffect(() => {
    let cleanupStream = () => {};
    let unsubAuth = () => {};
    let cancelled = false;

    const triggerSync = () => {
      handlerRef.current?.('poll_sync', {});
    };

    const connect = async () => {
      cleanupStream();
      const mode = await detectRuntimeMode();
      if (cancelled) return;

      if (mode === 'static') {
        const unsub = subscribeStaticEvents((evName, payload) => {
          handlerRef.current?.(evName, payload);
        });
        const pollTimer = setInterval(triggerSync, 4000);
        const onVis = () => {
          if (document.visibilityState === 'visible') triggerSync();
        };
        document.addEventListener('visibilitychange', onVis);
        cleanupStream = () => {
          unsub();
          clearInterval(pollTimer);
          document.removeEventListener('visibilitychange', onVis);
        };
        return;
      }

      const session = getStaffSession();
      const params = new URLSearchParams();
      if (tableCode) params.set('table', tableCode);
      if (session?.token) params.set('token', session.token);
      const qs = params.toString();
      const source = new EventSource(apiUrl(`/api/stream${qs ? `?${qs}` : ''}`));
      const events = [
        'order_created',
        'order_updated',
        'waiter_call',
        'menu_updated',
        'payment_updated',
        'settings_updated',
        'table_updated',
        'whatsapp_alert',
        'review_added',
      ];

      const listeners = events.map((evName) => {
        const fn = (e) => {
          try {
            const parsed = JSON.parse(e.data);
            handlerRef.current?.(evName, parsed.payload);
          } catch {
            handlerRef.current?.(evName, {});
          }
        };
        source.addEventListener(evName, fn);
        return [evName, fn];
      });

      const pollTimer = setInterval(triggerSync, 4000);
      const onVis = () => {
        if (document.visibilityState === 'visible') triggerSync();
      };
      document.addEventListener('visibilitychange', onVis);
      window.addEventListener('focus', triggerSync);

      cleanupStream = () => {
        clearInterval(pollTimer);
        document.removeEventListener('visibilitychange', onVis);
        window.removeEventListener('focus', triggerSync);
        for (const [evName, fn] of listeners) {
          source.removeEventListener(evName, fn);
        }
        source.close();
      };
    };

    connect();
    unsubAuth = subscribeStaffSession(() => {
      connect();
    });

    return () => {
      cancelled = true;
      unsubAuth();
      cleanupStream();
    };
  }, [tableCode]);
}
