/**
 * Extract geographic coordinates { lat, lng, label? } from Google Maps links,
 * Bing Maps links, Apple Maps links, or plain "lat, lng" coordinate strings.
 */
function isValidCoordPair(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

function formatPair(lat, lng, label = '') {
  return {
    lat: Number(lat).toFixed(6),
    lng: Number(lng).toFixed(6),
    ...(label ? { label } : {}),
  };
}

export function extractPlaceLabel(input) {
  if (typeof input !== 'string') return '';
  const placeMatch = input.match(/\/maps\/place\/([^/@?#]+)/i);
  if (placeMatch) {
    try {
      return decodeURIComponent(placeMatch[1].replace(/\+/g, ' ')).trim().slice(0, 140);
    } catch {
      return '';
    }
  }
  const bingMatch = input.match(/pos\.-?\d+(?:\.\d+)?_-?\d+(?:\.\d+)?_([^~&]+)/i);
  if (bingMatch) {
    try {
      return decodeURIComponent(bingMatch[1].replace(/\+/g, ' ')).replace(/_/g, ' ').trim().slice(0, 140);
    } catch {
      return '';
    }
  }
  return '';
}

export function parseLocationInput(rawInput) {
  if (typeof rawInput !== 'string') return null;
  const text = rawInput.trim();
  if (!text) return null;

  const label = extractPlaceLabel(text);

  // 1. Exact Google Maps pin syntax (!3dLAT!4dLNG) - use last match (destination pin)
  const bangMatches = Array.from(text.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g));
  for (let i = bangMatches.length - 1; i >= 0; i -= 1) {
    const lat = Number(bangMatches[i][1]);
    const lng = Number(bangMatches[i][2]);
    if (isValidCoordPair(lat, lng)) return formatPair(lat, lng, label);
  }

  // 2. Bing Maps pos.LAT_LNG - use last match (destination restaurant in directions URLs)
  const bingPosMatches = Array.from(text.matchAll(/pos\.(-?\d+(?:\.\d+)?)_(-?\d+(?:\.\d+)?)/gi));
  for (let i = bingPosMatches.length - 1; i >= 0; i -= 1) {
    const lat = Number(bingPosMatches[i][1]);
    const lng = Number(bingPosMatches[i][2]);
    if (isValidCoordPair(lat, lng)) return formatPair(lat, lng, label);
  }

  // 3. Query string parameters: q=LAT,LNG, query=LAT,LNG, ll=LAT,LNG, sll=LAT,LNG, center=LAT,LNG
  const paramHit = text.match(
    /[?&](?:q|query|ll|sll|center)=(-?\d+(?:\.\d+)?)(?:%2C|,|\s)+(-?\d+(?:\.\d+)?)/i
  );
  if (paramHit) {
    const lat = Number(paramHit[1]);
    const lng = Number(paramHit[2]);
    if (isValidCoordPair(lat, lng)) return formatPair(lat, lng, label);
  }

  // 4. Bing cp=LAT~LNG
  const bingCpHit = text.match(/[?&]cp=(-?\d+(?:\.\d+)?)(?:~|%7E)(-?\d+(?:\.\d+)?)/i);
  if (bingCpHit) {
    const lat = Number(bingCpHit[1]);
    const lng = Number(bingCpHit[2]);
    if (isValidCoordPair(lat, lng)) return formatPair(lat, lng, label);
  }

  // 5. Google Maps @LAT,LNG or /dir//LAT,LNG or #map=zoom/LAT/LNG
  const atHit = text.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (atHit) {
    const lat = Number(atHit[1]);
    const lng = Number(atHit[2]);
    if (isValidCoordPair(lat, lng)) return formatPair(lat, lng, label);
  }

  const dirHit = text.match(/\/dir\/[^/]*\/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/i);
  if (dirHit) {
    const lat = Number(dirHit[1]);
    const lng = Number(dirHit[2]);
    if (isValidCoordPair(lat, lng)) return formatPair(lat, lng, label);
  }

  const osmHit = text.match(/#map=\d+\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/i);
  if (osmHit) {
    const lat = Number(osmHit[1]);
    const lng = Number(osmHit[2]);
    if (isValidCoordPair(lat, lng)) return formatPair(lat, lng, label);
  }

  // 6. Plain coordinates ("23.083374, 72.657089" or "23.083374 72.657089")
  const plainHit = text.match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
  if (plainHit) {
    const lat = Number(plainHit[1]);
    const lng = Number(plainHit[2]);
    if (isValidCoordPair(lat, lng)) return formatPair(lat, lng, label);
  }

  return null;
}
