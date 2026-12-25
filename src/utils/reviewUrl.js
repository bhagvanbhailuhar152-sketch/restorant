import { getConfiguredApiBase, isStaticHostHint } from './api';

const PLACEHOLDER_MAPS_RE = /^https?:\/\/(www\.)?google\.com\/maps\/?$/i;

export function sanitizeHttpUrl(raw) {
  const val = String(raw || '').trim();
  if (!val) return '';
  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function isPlaceholderGoogleUrl(raw) {
  const val = String(raw || '').trim();
  if (!val) return true;
  return PLACEHOLDER_MAPS_RE.test(val);
}

export function resolveGoogleReviewTarget(configuredUrl, restaurantName = 'Gusto Fine Dining & Bistro', overrideUrl = '') {
  const cleanOverride = sanitizeHttpUrl(overrideUrl);
  if (cleanOverride && !isPlaceholderGoogleUrl(cleanOverride)) {
    return cleanOverride;
  }
  const cleanConfigured = sanitizeHttpUrl(configuredUrl);
  if (cleanConfigured && !isPlaceholderGoogleUrl(cleanConfigured)) {
    return cleanConfigured;
  }
  const query = String(restaurantName || 'Gusto Fine Dining & Bistro').trim();
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

export function buildReviewPageUrl({ tableCode = '', googleReviewUrl = '' } = {}) {
  if (typeof window === 'undefined') return '/review';
  const cleanTable = String(tableCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  const routeSuffix = cleanTable && cleanTable !== 'GENERAL' ? `/review/${encodeURIComponent(cleanTable)}` : '/review';
  const cleanPath = window.location.pathname
    .replace(/\/index\.html$/i, '')
    .replace(/\/$/, '');

  const apiBase = getConfiguredApiBase();
  const params = new URLSearchParams();
  if (apiBase) {
    params.set('api', apiBase);
  } else {
    const cleanGoogle = sanitizeHttpUrl(googleReviewUrl);
    if (cleanGoogle && !isPlaceholderGoogleUrl(cleanGoogle)) {
      params.set('g', cleanGoogle);
    }
  }
  const qs = params.toString();

  if (isStaticHostHint() || window.location.hash.startsWith('#/') || apiBase) {
    return `${window.location.origin}${cleanPath}/${qs ? `?${qs}` : ''}#${routeSuffix}`;
  }
  return `${window.location.origin}${cleanPath}${routeSuffix}${qs ? `?${qs}` : ''}`;
}

export function buildReviewDraftText({
  restaurantName = 'Gusto Fine Dining & Bistro',
  rating = 5,
  tags = [],
  comment = '',
}) {
  const trimmedComment = String(comment || '').trim();
  const cleanTags = Array.isArray(tags) ? tags.filter(Boolean) : [];
  if (trimmedComment) {
    const tagLine = cleanTags.length ? ` (${cleanTags.slice(0, 3).join(', ')})` : '';
    return `${trimmedComment}${tagLine} — ${restaurantName}`;
  }
  if (rating >= 5) {
    const highlights = cleanTags.length ? cleanTags.join(', ').toLowerCase() : 'tasty food and warm hospitality';
    return `Amazing experience at ${restaurantName}! Loved the ${highlights}. Highly recommended!`;
  }
  if (rating === 4) {
    const highlights = cleanTags.length ? cleanTags.join(', ').toLowerCase() : 'food and service';
    return `Great dining experience at ${restaurantName}. Really enjoyed the ${highlights}!`;
  }
  return `Visited ${restaurantName}${cleanTags.length ? ` — feedback on ${cleanTags.join(', ').toLowerCase()}` : ''}.`;
}
