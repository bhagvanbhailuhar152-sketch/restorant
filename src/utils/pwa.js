let deferredInstallPrompt = null;
const listeners = new Set();

function detectStandalone() {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.navigator?.standalone === true
  );
}

function detectIosSafari() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(ua);
  const isWebKit = /WebKit/.test(ua);
  const isOtherIosBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
  return isIos && isWebKit && !isOtherIosBrowser;
}

export function getPwaState() {
  return {
    canInstall: Boolean(deferredInstallPrompt) && !detectStandalone(),
    isInstalled: detectStandalone(),
    isIosInstallHint: detectIosSafari() && !detectStandalone(),
  };
}

function emitState() {
  const snapshot = getPwaState();
  listeners.forEach((cb) => {
    try {
      cb(snapshot);
    } catch {
      // ignore subscriber errors
    }
  });
}

export function subscribePwaState(cb) {
  listeners.add(cb);
  cb(getPwaState());
  return () => listeners.delete(cb);
}

export async function promptPwaInstall() {
  if (!deferredInstallPrompt) return { outcome: 'unavailable' };
  const promptEvent = deferredInstallPrompt;
  deferredInstallPrompt = null;
  emitState();
  await promptEvent.prompt();
  const choice = await promptEvent.userChoice;
  emitState();
  return choice || { outcome: 'dismissed' };
}

export function initPwa() {
  if (typeof window === 'undefined') return;

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    emitState();
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    emitState();
  });

  if ('serviceWorker' in navigator) {
    const registerSw = () => {
      const base = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/';
      const swPath = base.startsWith('/') ? `${base}sw.js` : './sw.js';
      const scope = base.startsWith('/') ? base : './';
      navigator.serviceWorker
        .register(swPath, { scope })
        .catch(() => {
          // Non-fatal in insecure dev origins or disabled browser policies
        });
    };
    if (document.readyState === 'complete') {
      registerSw();
    } else {
      window.addEventListener('load', registerSw, { once: true });
    }
  }
}
