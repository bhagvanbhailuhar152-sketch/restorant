/**
 * Extract an internal Gusto app route from a scanned QR string or URL.
 * Supports full table URLs (/table/T01), hash URLs (#/table/T01),
 * review links (/review/T01), and bare table codes (T01, Table 01).
 */
export function parseScannedQrRoute(rawValue) {
  if (typeof rawValue !== 'string') return null;
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  // Bare table code like "T01" or "Table 02"
  const bareTable = trimmed.match(/^(?:table[-_\s]*)?T?(\d{1,2})$/i);
  if (bareTable && /^t|^table/i.test(trimmed)) {
    const padded = String(Number(bareTable[1])).padStart(2, '0');
    return `/table/T${padded}`;
  }

  const candidates = [];
  if (trimmed.startsWith('/')) {
    candidates.push(trimmed);
  } else if (trimmed.startsWith('#/')) {
    candidates.push(trimmed.slice(1));
  } else {
    try {
      const parsed = new URL(trimmed);
      if (parsed.hash && parsed.hash.startsWith('#/')) {
        candidates.push(parsed.hash.slice(1));
      }
      candidates.push(parsed.pathname);
    } catch {
      return null;
    }
  }

  for (const pathPart of candidates) {
    const clean = pathPart.split('?')[0];
    const tableHit = clean.match(/\/table\/([A-Za-z0-9_-]+)\/?$/i);
    if (tableHit) {
      return `/table/${decodeURIComponent(tableHit[1]).toUpperCase()}`;
    }
    const reviewHit = clean.match(/\/review(?:\/([A-Za-z0-9_-]+))?\/?$/i);
    if (reviewHit) {
      return reviewHit[1]
        ? `/review/${decodeURIComponent(reviewHit[1]).toUpperCase()}`
        : '/review';
    }
    if (/\/kitchen\/?$/i.test(clean)) return '/kitchen';
    if (/\/owner\/?$/i.test(clean)) return '/owner';
  }

  return null;
}
