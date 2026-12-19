import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export default function QrImage({ value, alt = 'QR Code', className = 'h-36 w-36', width = 420 }) {
  const [src, setSrc] = useState('');

  useEffect(() => {
    let active = true;
    if (!value) {
      setSrc('');
      return;
    }
    QRCode.toDataURL(value, {
      width,
      margin: 2,
      color: { dark: '#141210', light: '#FFFDF8' },
    })
      .then((url) => {
        if (active) setSrc(url);
      })
      .catch(() => {
        if (active) setSrc('');
      });
    return () => {
      active = false;
    };
  }, [value, width]);

  if (!src) {
    return (
      <div className={`flex items-center justify-center bg-[#FFFDF8] text-[10px] text-neutral-500 ${className}`}>
        QR...
      </div>
    );
  }

  return <img src={src} alt={alt} className={className} />;
}

export async function downloadQrPng(value, filename = 'QR.png') {
  const url = await QRCode.toDataURL(value, {
    width: 600,
    margin: 2,
    color: { dark: '#141210', light: '#FFFDF8' },
  });
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
