import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  MessageSquareHeart,
  QrCode,
  Share2,
  Sparkles,
  Star,
  UtensilsCrossed,
} from 'lucide-react';
import { apiGet, apiPost, useLiveStream } from '../utils/api';
import {
  buildReviewDraftText,
  buildReviewPageUrl,
  isPlaceholderGoogleUrl,
  resolveGoogleReviewTarget,
} from '../utils/reviewUrl';
import QrImage, { downloadQrPng } from '../components/QrImage';
import gustoLogo from '../assets/gusto-logo.jpg';

const RATING_LABELS = {
  5: 'Excellent · Loved Everything!',
  4: 'Very Good · Happy Guest',
  3: 'Good · Room to Improve',
  2: 'Fair · Needs Attention',
  1: 'Needs Immediate Improvement',
};

const POSITIVE_TAGS = [
  'Tasty food',
  'Fast service',
  'Great ambience',
  'Friendly staff',
  'Clean dining',
  'Value for money',
];

const IMPROVE_TAGS = [
  'Food taste',
  'Wait time',
  'Service speed',
  'Order accuracy',
  'Cleanliness',
  'Portion size',
];

function readQueryParams() {
  if (typeof window === 'undefined') return new URLSearchParams();
  const merged = new URLSearchParams(window.location.search);
  const hash = window.location.hash || '';
  const qIdx = hash.indexOf('?');
  if (qIdx !== -1) {
    const hashParams = new URLSearchParams(hash.slice(qIdx + 1));
    for (const [k, v] of hashParams.entries()) {
      if (!merged.has(k)) merged.set(k, v);
    }
  }
  return merged;
}

export default function GoogleReviewPage({ tableCode = '', navigate }) {
  const initialQuery = useMemo(() => readQueryParams(), []);
  const initialTable = useMemo(() => {
    const raw = tableCode || initialQuery.get('table') || initialQuery.get('t') || '';
    const cleaned = String(raw)
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '');
    return cleaned || 'GENERAL';
  }, [tableCode, initialQuery]);
  const overrideGoogleUrl = useMemo(() => initialQuery.get('g') || '', [initialQuery]);

  const [settings, setSettings] = useState({});
  const [tables, setTables] = useState([]);
  const [summary, setSummary] = useState({
    totalReviews: 0,
    averageRating: 5.0,
    fiveStarCount: 0,
    googleClickCount: 0,
    topTags: [],
    recentHighlights: [],
  });
  const [loading, setLoading] = useState(true);

  const [selectedTable, setSelectedTable] = useState(initialTable);
  const [rating, setRating] = useState(5);
  const [selectedTags, setSelectedTags] = useState(['Tasty food', 'Fast service']);
  const [reviewerName, setReviewerName] = useState('');
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedReview, setSubmittedReview] = useState(null);
  const [copiedDraft, setCopiedDraft] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showQrShare, setShowQrShare] = useState(false);
  const [toast, setToast] = useState('');

  useEffect(() => {
    setSelectedTable(initialTable);
  }, [initialTable]);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  const loadData = useCallback(async () => {
    try {
      const [st, tb, sum] = await Promise.all([
        apiGet('/api/settings'),
        apiGet('/api/tables'),
        apiGet('/api/reviews/summary'),
      ]);
      setSettings(st || {});
      setTables(Array.isArray(tb) ? tb : []);
      if (sum) setSummary(sum);
    } catch {
      // keep existing state gracefully
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useLiveStream((event) => {
    if (event === 'review_added' || event === 'settings_updated' || event === 'table_updated') {
      loadData();
    }
  });

  const restaurantName = settings.restaurant_name || 'Gusto Fine Dining & Bistro';
  const googleTargetUrl = useMemo(
    () => resolveGoogleReviewTarget(settings.google_review_url, restaurantName, overrideGoogleUrl),
    [settings.google_review_url, restaurantName, overrideGoogleUrl]
  );
  const hasCustomGoogleUrl = useMemo(
    () =>
      !isPlaceholderGoogleUrl(overrideGoogleUrl) ||
      !isPlaceholderGoogleUrl(settings.google_review_url),
    [overrideGoogleUrl, settings.google_review_url]
  );

  const livePageUrl = useMemo(
    () =>
      buildReviewPageUrl({
        tableCode: selectedTable === 'GENERAL' ? '' : selectedTable,
        googleReviewUrl: overrideGoogleUrl || settings.google_review_url || '',
      }),
    [selectedTable, overrideGoogleUrl, settings.google_review_url]
  );

  const activeTagPool = rating >= 4 ? POSITIVE_TAGS : IMPROVE_TAGS;

  const handleRatingSelect = (nextStar) => {
    const prevWasPositive = rating >= 4;
    const nextIsPositive = nextStar >= 4;
    setRating(nextStar);
    if (prevWasPositive !== nextIsPositive) {
      setSelectedTags(nextIsPositive ? ['Tasty food', 'Fast service'] : ['Food taste']);
    }
  };

  const toggleTag = (tag) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const reviewDraft = useMemo(
    () =>
      buildReviewDraftText({
        restaurantName,
        rating,
        tags: selectedTags,
        comment,
      }),
    [restaurantName, rating, selectedTags, comment]
  );

  const copyTextToClipboard = async (text, onCopied) => {
    try {
      await navigator.clipboard.writeText(text);
      onCopied?.();
      return true;
    } catch {
      return false;
    }
  };

  const handleCopyDraft = async () => {
    const ok = await copyTextToClipboard(reviewDraft, () => {
      setCopiedDraft(true);
      setTimeout(() => setCopiedDraft(false), 2200);
    });
    showToast(ok ? 'Review text copied! Paste it on Google.' : 'Select and copy the text above.');
  };

  const handleCopyPageLink = async () => {
    const ok = await copyTextToClipboard(livePageUrl, () => {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2200);
    });
    showToast(ok ? 'Permanent live review link copied!' : 'Could not copy link automatically.');
  };

  const handleSubmit = async (openGoogle) => {
    if (submitting) return;
    setSubmitting(true);

    // Pre-open window synchronously on user tap to prevent mobile popup blockers
    let googleWin = null;
    if (openGoogle) {
      try {
        googleWin = window.open(googleTargetUrl, '_blank', 'noopener,noreferrer');
      } catch {
        googleWin = null;
      }
      await copyTextToClipboard(reviewDraft);
    }

    try {
      const saved = await apiPost('/api/reviews', {
        tableCode: selectedTable || 'GENERAL',
        reviewerName: reviewerName.trim(),
        source: 'review_page',
        rating,
        tags: selectedTags,
        comment: comment.trim(),
        clickedGoogle: Boolean(openGoogle),
      });
      setSubmittedReview(saved);
      await loadData();
      if (openGoogle) {
        if (!googleWin) {
          showToast('Tap "Open Google Review Now" below to finish posting on Google!');
        } else {
          showToast('Thank you! Draft copied — paste on Google if you like.');
        }
      } else {
        showToast('Thank you! Your feedback has been sent to our team.');
      }
    } catch (err) {
      if (googleWin) {
        try {
          googleWin.close();
        } catch {
          // ignore
        }
      }
      showToast(err.message || 'Could not submit review right now.');
    } finally {
      setSubmitting(false);
    }
  };

  const resetForm = () => {
    setSubmittedReview(null);
    setRating(5);
    setSelectedTags(['Tasty food', 'Fast service']);
    setComment('');
  };

  const selectedTableObj = tables.find((t) => t.code === selectedTable);

  return (
    <div className="mx-auto max-w-2xl space-y-5 px-3 py-5 pb-12 sm:px-5 sm:py-8">
      {toast && (
        <div className="fixed left-1/2 top-4 z-50 w-[92%] max-w-md -translate-x-1/2 rounded-2xl border border-blue-200 bg-slate-900 px-4 py-3 text-center text-xs font-bold text-white shadow-xl">
          {toast}
        </div>
      )}

      {/* Branded Google Review Header */}
      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xl shadow-slate-200/70 sm:p-7">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3.5">
            <img
              src={gustoLogo}
              alt={restaurantName}
              className="h-14 w-14 shrink-0 rounded-2xl border-2 border-blue-200 object-cover shadow-sm sm:h-16 sm:w-16"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-extrabold tracking-wider text-emerald-700">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                  LIVE GOOGLE REVIEW PAGE
                </span>
                {selectedTable !== 'GENERAL' && (
                  <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[10px] font-extrabold text-blue-700">
                    {selectedTableObj ? `${selectedTableObj.code} · ${selectedTableObj.label}` : selectedTable}
                  </span>
                )}
              </div>
              <h1 className="mt-1.5 truncate text-xl font-black tracking-tight text-slate-900 sm:text-2xl">
                {restaurantName}
              </h1>
              <p className="text-xs font-medium text-slate-500">
                {settings.tagline || 'Est. 2026 · Scan · Order · Enjoy'}
              </p>
            </div>
          </div>

          {/* Live Rating Pill */}
          <div className="flex shrink-0 items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-2.5 sm:flex-col sm:items-end sm:justify-center sm:gap-0.5">
            <div className="flex items-center gap-1.5">
              <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
              <span className="text-lg font-black text-slate-900">
                {Number(summary.averageRating || 5).toFixed(1)}
              </span>
            </div>
            <div className="text-[11px] font-bold text-amber-800">
              {summary.totalReviews > 0
                ? `${summary.totalReviews} verified ${summary.totalReviews === 1 ? 'review' : 'reviews'}`
                : 'Guest Satisfaction'}
            </div>
          </div>
        </div>

        {/* Optional Table Selector */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3.5">
          <label htmlFor="review-table-select" className="text-[11px] font-bold text-slate-500">
            Dining Table (optional):
          </label>
          <select
            id="review-table-select"
            value={selectedTable}
            onChange={(e) => setSelectedTable(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
          >
            <option value="GENERAL">Counter / Walk-In / General</option>
            {tables.map((t) => (
              <option key={t.code} value={t.code}>
                {t.code} · {t.label} ({t.zone})
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* Main Interactive Review Card OR Submitted Confirmation */}
      {loading ? (
        <div className="rounded-3xl border border-slate-200 bg-white p-10 text-center shadow-sm">
          <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
          <p className="text-xs font-semibold text-slate-500">Loading review portal...</p>
        </div>
      ) : submittedReview ? (
        <section className="rounded-3xl border border-emerald-200 bg-white p-6 text-center shadow-xl shadow-emerald-900/5 sm:p-8">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <div className="mt-3 inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-0.5 text-[11px] font-extrabold text-emerald-700">
            <Sparkles className="h-3.5 w-3.5" /> Thank You{submittedReview.reviewer_name ? `, ${submittedReview.reviewer_name}` : ''}!
          </div>
          <h2 className="mt-2 text-2xl font-black text-slate-900">
            We received your {submittedReview.rating}-Star feedback
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-600">
            {submittedReview.rating >= 4
              ? 'Your review helps other guests discover us on Google Maps! Tap below if Google Reviews did not open automatically.'
              : 'Our management team has received your feedback directly and will work right away to make your next visit better.'}
          </p>

          {/* Direct Google Link + Copyable Draft */}
          <div className="mt-5 space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-left">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                Your Ready-to-Paste Review
              </span>
              <button
                type="button"
                onClick={handleCopyDraft}
                className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-white px-3 py-1 text-[11px] font-bold text-blue-700 hover:bg-blue-50"
              >
                {copiedDraft ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copiedDraft ? 'Copied!' : 'Copy Text'}
              </button>
            </div>
            <p className="text-xs font-medium leading-relaxed text-slate-700">
              &ldquo;{reviewDraft}&rdquo;
            </p>
          </div>

          <div className="mt-5 flex flex-col gap-2.5 sm:flex-row">
            <a
              href={googleTargetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex flex-1 items-center justify-center gap-2 rounded-full bg-blue-600 px-5 py-3.5 text-sm font-extrabold text-white shadow-lg shadow-blue-600/25 transition hover:bg-blue-700"
            >
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white text-[11px] font-black text-[#4285F4]">
                G
              </span>
              <span>Open Google Review Now</span>
              <ExternalLink className="h-4 w-4" />
            </a>
            <button
              type="button"
              onClick={resetForm}
              className="rounded-full border border-slate-200 bg-slate-50 px-5 py-3.5 text-xs font-extrabold text-slate-700 hover:border-blue-300 hover:bg-blue-50"
            >
              Submit Another
            </button>
          </div>
        </section>
      ) : (
        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xl shadow-slate-200/70 sm:p-7">
          <div className="text-center">
            <span className="inline-block rounded-full border border-blue-200 bg-blue-50 px-3 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-blue-700">
              Share Your Experience
            </span>
            <h2 className="mt-2 text-xl font-black tracking-tight text-slate-900 sm:text-2xl">
              How was your visit today?
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Tap a star rating below — it takes less than 15 seconds.
            </p>

            {/* 5 Golden Stars */}
            <div className="mt-4 flex items-center justify-center gap-2.5 sm:gap-3">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  aria-label={`Rate ${star} stars`}
                  onClick={() => handleRatingSelect(star)}
                  className="rounded-2xl p-1 transition hover:scale-110 active:scale-95"
                >
                  <Star
                    className={`h-10 w-10 sm:h-11 sm:w-11 ${
                      star <= rating
                        ? 'fill-amber-400 text-amber-400 drop-shadow-xs'
                        : 'fill-transparent text-slate-300'
                    }`}
                  />
                </button>
              ))}
            </div>

            <div
              className={`mt-3 inline-block rounded-full border px-4 py-1 text-xs font-extrabold ${
                rating >= 4
                  ? 'border-blue-200 bg-blue-50 text-blue-700'
                  : 'border-amber-200 bg-amber-50 text-amber-800'
              }`}
            >
              {RATING_LABELS[rating]}
            </div>
          </div>

          {/* Quick Compliment / Feedback Chips */}
          <div className="mt-5">
            <div className="mb-2 text-center text-[11px] font-bold text-slate-500">
              {rating >= 4 ? 'What did you enjoy most?' : 'What could we do better?'}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {activeTagPool.map((tag) => {
                const active = selectedTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(tag)}
                    className={`rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${
                      active
                        ? 'border-blue-600 bg-blue-50 text-blue-700 shadow-xs'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-blue-300'
                    }`}
                  >
                    {active ? '✓ ' : ''}
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Name & Comment */}
          <div className="mt-5 space-y-3">
            <input
              type="text"
              value={reviewerName}
              onChange={(e) => setReviewerName(e.target.value)}
              maxLength={60}
              placeholder="Your name (optional)"
              className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
            <textarea
              rows={3}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              maxLength={600}
              placeholder={
                rating >= 4
                  ? 'Mention your favorite dish, server, or ambience (optional)...'
                  : 'Tell our manager what went wrong so we can fix it immediately...'
              }
              className="w-full rounded-2xl border border-slate-200 bg-slate-50 p-3.5 text-xs font-medium text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
          </div>

          {/* Ready-to-Paste Google Review Draft Preview (4-5 stars) */}
          {rating >= 4 && (
            <div className="mt-4 rounded-2xl border border-blue-100 bg-blue-50/60 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold text-blue-800">
                  Suggested Google Review Text (1-tap copy)
                </span>
                <button
                  type="button"
                  onClick={handleCopyDraft}
                  className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-bold text-blue-700 hover:bg-blue-50"
                >
                  {copiedDraft ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copiedDraft ? 'Copied' : 'Copy Text'}
                </button>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                &ldquo;{reviewDraft}&rdquo;
              </p>
            </div>
          )}

          {/* Action CTA Buttons */}
          {rating >= 4 ? (
            <div className="mt-5 space-y-2.5 text-center">
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleSubmit(true)}
                className="flex w-full items-center justify-between rounded-full bg-blue-600 px-5 py-3.5 text-sm font-extrabold text-white shadow-lg shadow-blue-600/25 transition hover:bg-blue-700 active:scale-[0.99] disabled:opacity-60"
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-xs font-black text-[#4285F4] shadow-xs">
                  G
                </span>
                <span>{submitting ? 'Opening Google...' : 'Copy Draft & Review us on Google'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleSubmit(false)}
                className="text-xs font-bold text-slate-500 underline-offset-2 hover:text-blue-600 hover:underline"
              >
                Submit feedback directly without Google
              </button>
              {!hasCustomGoogleUrl && (
                <p className="text-[10px] text-slate-400">
                  Opens Google Maps search for {restaurantName} (Owner can set direct g.page link in Settings).
                </p>
              )}
            </div>
          ) : (
            <div className="mt-5 space-y-2.5 text-center">
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleSubmit(false)}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-slate-900 px-5 py-3.5 text-sm font-extrabold text-white shadow-lg transition hover:bg-slate-800 disabled:opacity-60"
              >
                <MessageSquareHeart className="h-4 w-4 text-amber-400" />
                <span>{submitting ? 'Sending Feedback...' : 'Send Private Feedback to Management'}</span>
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleSubmit(true)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 underline-offset-2 hover:text-blue-600 hover:underline"
              >
                Or continue to Google Reviews <ExternalLink className="h-3 w-3" />
              </button>
            </div>
          )}
        </section>
      )}

      {/* Recent Guest Highlights */}
      {summary.recentHighlights?.length > 0 && (
        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-slate-900">Recent Guest Highlights</h3>
            <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[10px] font-bold text-blue-700">
              {summary.fiveStarCount} five-star ratings
            </span>
          </div>

          {summary.topTags?.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {summary.topTags.map((t) => (
                <span
                  key={t.tag}
                  className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-bold text-slate-700"
                >
                  {t.tag} · {t.count}
                </span>
              ))}
            </div>
          )}

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {summary.recentHighlights.slice(0, 4).map((hl) => (
              <div
                key={hl.id}
                className="rounded-2xl border border-slate-100 bg-slate-50/70 p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-extrabold text-slate-900">
                    {hl.reviewer_name || 'Verified Diner'}
                  </span>
                  <div className="flex shrink-0 items-center gap-0.5">
                    {Array.from({ length: hl.rating }).map((_, idx) => (
                      <Star key={idx} className="h-3 w-3 fill-amber-400 text-amber-400" />
                    ))}
                  </div>
                </div>
                {hl.comment && (
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                    &ldquo;{hl.comment}&rdquo;
                  </p>
                )}
                {hl.tags?.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {hl.tags.slice(0, 3).map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-blue-700 ring-1 ring-blue-100"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Share / Permanent Review QR Card */}
      <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <QrCode className="h-5 w-5" />
            </div>
            <div>
              <div className="text-xs font-extrabold text-slate-900">Permanent Google Review Link &amp; QR</div>
              <div className="text-[11px] text-slate-500">Share this page or scan from any phone</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyPageLink}
              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-bold text-slate-700 hover:border-blue-300 hover:bg-blue-50"
            >
              {copiedLink ? <Check className="h-3 w-3 text-emerald-600" /> : <Share2 className="h-3 w-3" />}
              {copiedLink ? 'Copied' : 'Copy Link'}
            </button>
            <button
              type="button"
              onClick={() => setShowQrShare((v) => !v)}
              className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-3 py-1.5 text-[11px] font-extrabold text-blue-700 hover:bg-blue-100"
            >
              <QrCode className="h-3 w-3" />
              {showQrShare ? 'Hide QR' : 'Show QR'}
            </button>
          </div>
        </div>

        {showQrShare && (
          <div className="mt-4 flex flex-col items-center border-t border-slate-100 pt-4 text-center">
            <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-xs">
              <QrImage value={livePageUrl} alt="Permanent Google Review QR" className="h-40 w-40" />
            </div>
            <p className="mt-2 max-w-full break-all font-mono text-[10px] text-slate-500">
              {livePageUrl}
            </p>
            <button
              type="button"
              onClick={() =>
                downloadQrPng(
                  livePageUrl,
                  selectedTable !== 'GENERAL'
                    ? `Google-Review-QR-${selectedTable}.png`
                    : 'Google-Review-QR.png'
                )
              }
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-blue-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-blue-700"
            >
              Download PNG QR
            </button>
          </div>
        )}
      </section>

      {/* Clean Customer Footer */}
      <footer className="flex flex-wrap items-center justify-between gap-3 px-1 text-[11px] text-slate-500">
        <button
          type="button"
          onClick={() => navigate(selectedTable !== 'GENERAL' ? `/table/${selectedTable}` : '/')}
          className="inline-flex items-center gap-1.5 font-bold text-blue-600 hover:underline"
        >
          <UtensilsCrossed className="h-3.5 w-3.5" />
          {selectedTable !== 'GENERAL' ? `Back to ${selectedTable} Menu` : 'Open Restaurant Menu Hub'}
        </button>
        <span>{restaurantName}</span>
      </footer>
    </div>
  );
}
