import { useEffect, useRef } from 'react';
import { handleStaticRequest, subscribeStaticEvents } from './demoStore';

let resolvedMode = null; // 'server' | 'static'
let modeProbePromise = null;

export function isStaticHostHint() {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname || '';
  return (
    window.location.protocol === 'file:' ||
    host.endsWith('github.io') ||
    window.location.hash.startsWith('#/')
  );
}

export async function detectRuntimeMode() {
  if (resolvedMode) return resolvedMode;
  if (typeof window !== 'undefined' && (window.location.protocol === 'file:' || window.location.hostname.endsWith('github.io'))) {
    resolvedMode = 'static';
    return resolvedMode;
  }
  if (!modeProbePromise) {
    modeProbePromise = fetch('/api/settings')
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
  if (mode === 'static') {
    return handleStaticRequest(method, url, body);
  }

  const opts = { method };
  if (body !== undefined) {
    opts.headers = { 'Content-Type': 'application/json' };
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    resolvedMode = 'static';
    return handleStaticRequest(method, url, body);
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || 'Request failed');
  }
  return res.json();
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

export function useLiveStream(onEvent) {
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;

  useEffect(() => {
    let cleanup = () => {};
    let cancelled = false;

    detectRuntimeMode().then((mode) => {
      if (cancelled) return;
      if (mode === 'static') {
        cleanup = subscribeStaticEvents((evName, payload) => {
          handlerRef.current?.(evName, payload);
        });
        return;
      }

      const source = new EventSource('/api/stream');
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

      cleanup = () => {
        for (const [evName, fn] of listeners) {
          source.removeEventListener(evName, fn);
        }
        source.close();
      };
    });

    return () => {
      cancelled = true;
      cleanup();
    };
  }, []);
}
