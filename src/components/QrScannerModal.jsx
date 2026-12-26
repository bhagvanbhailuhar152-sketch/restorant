import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, ImageUp, QrCode, RefreshCw, Sparkles, X } from 'lucide-react';
import { parseScannedQrRoute } from '../utils/qrRouteParser.mjs';

export { parseScannedQrRoute };

export default function QrScannerModal({ open, onClose, navigate }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const timerRef = useRef(null);
  const detectorRef = useRef(null);
  const completedRef = useRef(false);

  const [status, setStatus] = useState('starting'); // starting | scanning | error
  const [errorMsg, setErrorMsg] = useState('');
  const [warningMsg, setWarningMsg] = useState('');
  const [retryCount, setRetryCount] = useState(0);

  const stopCamera = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const handleDecodedText = useCallback(
    (rawText) => {
      if (completedRef.current) return false;
      const route = parseScannedQrRoute(rawText);
      if (!route) {
        setWarningMsg('Not a Gusto table QR code. Point at a Table QR (T01-T08).');
        return false;
      }
      completedRef.current = true;
      try {
        navigator.vibrate?.(70);
      } catch {
        // ignore vibration permission errors
      }
      stopCamera();
      onClose?.();
      navigate(route);
      return true;
    },
    [navigate, onClose, stopCamera]
  );

  useEffect(() => {
    if (!open) {
      stopCamera();
      return;
    }

    let cancelled = false;
    completedRef.current = false;
    setStatus('starting');
    setErrorMsg('');
    setWarningMsg('');

    async function decodeVideoFrame() {
      if (cancelled || completedRef.current) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        timerRef.current = setTimeout(decodeVideoFrame, 150);
        return;
      }

      try {
        // Fast native BarcodeDetector when browser supports it
        if (!detectorRef.current && typeof window !== 'undefined' && 'BarcodeDetector' in window) {
          try {
            detectorRef.current = new window.BarcodeDetector({ formats: ['qr_code'] });
          } catch {
            detectorRef.current = null;
          }
        }
        if (detectorRef.current) {
          const barcodes = await detectorRef.current.detect(video);
          for (const item of barcodes || []) {
            if (item?.rawValue && handleDecodedText(item.rawValue)) return;
          }
        }

        // Universal canvas + jsQR fallback (works on iOS Safari, Firefox, desktop, Android)
        const canvas = canvasRef.current || document.createElement('canvas');
        canvasRef.current = canvas;
        const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
        const targetW = Math.max(1, Math.round(video.videoWidth * scale));
        const targetH = Math.max(1, Math.round(video.videoHeight * scale));
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(video, 0, 0, targetW, targetH);
          const imageData = ctx.getImageData(0, 0, targetW, targetH);
          const code = jsQR(imageData.data, targetW, targetH, {
            inversionAttempts: 'attemptBoth',
          });
          if (code?.data && handleDecodedText(code.data)) return;
        }
      } catch {
        // Keep scanning on transient frame read errors
      }

      if (!cancelled && !completedRef.current) {
        timerRef.current = setTimeout(decodeVideoFrame, 160);
      }
    }

    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('error');
        setErrorMsg(
          'Live camera is unavailable in this browser context. Open over HTTPS or upload a QR photo below.'
        );
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setStatus('scanning');
        decodeVideoFrame();
      } catch (err) {
        if (cancelled) return;
        setStatus('error');
        if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
          setErrorMsg('Camera permission was blocked. Allow camera access or upload a QR photo below.');
        } else if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') {
          setErrorMsg('No camera detected on this device. Upload a QR photo below instead.');
        } else {
          setErrorMsg(err?.message || 'Unable to start camera. You can upload a QR photo below.');
        }
      }
    }

    startCamera();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, retryCount, handleDecodedText, stopCamera]);

  const handleImageUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setWarningMsg('');

    const objectUrl = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = objectUrl;
      });
      const canvas = document.createElement('canvas');
      const maxDim = 1024;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imageData.data, canvas.width, canvas.height, {
        inversionAttempts: 'attemptBoth',
      });
      if (code?.data) {
        handleDecodedText(code.data);
      } else {
        setWarningMsg('No readable QR code found in that image. Try a clearer photo.');
      }
    } catch {
      setWarningMsg('Could not read that image file.');
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Direct QR Scanner"
    >
      <div className="w-full max-w-md overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 bg-blue-50/70 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
              <QrCode className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">Direct QR Scan</h3>
              <p className="text-[11px] font-medium text-blue-700">
                Opens table menu instantly — no link popup
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close scanner"
            className="rounded-xl border border-slate-200 bg-white p-2 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5">
          <div className="relative aspect-square w-full overflow-hidden rounded-2xl border-2 border-blue-200 bg-slate-950">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="h-full w-full object-cover"
            />

            {status === 'scanning' && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="relative h-56 w-56 rounded-2xl border-2 border-white/40 shadow-[0_0_0_9999px_rgba(15,23,42,0.45)]">
                  <span className="absolute -left-0.5 -top-0.5 h-7 w-7 rounded-tl-xl border-l-4 border-t-4 border-blue-400" />
                  <span className="absolute -right-0.5 -top-0.5 h-7 w-7 rounded-tr-xl border-r-4 border-t-4 border-blue-400" />
                  <span className="absolute -bottom-0.5 -left-0.5 h-7 w-7 rounded-bl-xl border-b-4 border-l-4 border-blue-400" />
                  <span className="absolute -bottom-0.5 -right-0.5 h-7 w-7 rounded-br-xl border-b-4 border-r-4 border-blue-400" />
                </div>
              </div>
            )}

            {status === 'starting' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/90 text-white">
                <Camera className="h-8 w-8 animate-pulse text-blue-400" />
                <p className="text-xs font-semibold">Starting camera…</p>
              </div>
            )}

            {status === 'error' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-50 p-6 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-100 text-blue-600">
                  <Camera className="h-6 w-6" />
                </div>
                <p className="text-xs font-semibold text-slate-700">{errorMsg}</p>
                <button
                  type="button"
                  onClick={() => setRetryCount((c) => c + 1)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Retry Camera
                </button>
              </div>
            )}
          </div>

          {warningMsg && (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-center text-xs font-semibold text-amber-800">
              {warningMsg}
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
              <Sparkles className="h-3.5 w-3.5" />
              {status === 'scanning' ? 'Auto-redirect ready on detection' : 'Scan or choose QR image'}
            </span>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3.5 py-1.5 text-xs font-bold text-blue-700 hover:bg-blue-100">
              <ImageUp className="h-3.5 w-3.5" />
              Scan from Photo
              <input
                type="file"
                accept="image/*"
                onChange={handleImageUpload}
                className="hidden"
              />
            </label>
          </div>

          <p className="mt-3 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-500">
            Note: Phone Google Lens / stock camera shows a floating link banner for OS security. Scanning here opens your table menu straight away.
          </p>
        </div>
      </div>
    </div>
  );
}
