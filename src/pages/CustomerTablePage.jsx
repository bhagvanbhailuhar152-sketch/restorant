import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Check,
  CheckCircle2,
  ChefHat,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  MapPin,
  Minus,
  Plus,
  QrCode,
  Receipt,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Star,
  Store,
  Utensils,
  Wallet,
  Wifi,
  ArrowRight,
} from 'lucide-react';
import { apiGet, apiPost, formatMoney, getElapsedMinutes, useLiveStream } from '../utils/api';
import { formatDistance, getBrowserLocation, haversineMeters } from '../utils/geo';
import { playChime } from '../utils/sound';
import gustoLogo from '../assets/gusto-logo.jpg';

const ORDER_STEPS = [
  { key: 'placed', label: 'Place Order' },
  { key: 'received', label: 'Received' },
  { key: 'preparing', label: 'Preparing' },
  { key: 'ready', label: 'Ready' },
  { key: 'served', label: 'Served' },
];

const STATUS_INDEX = {
  placed: 0,
  received: 1,
  preparing: 2,
  ready: 3,
  served: 4,
};

const RATING_LABELS = {
  5: 'Excellent',
  4: 'Very Good',
  3: 'Good',
  2: 'Fair',
  1: 'Needs Improvement',
};

const REVIEW_TAGS = ['Tasty food', 'Fast service', 'Great ambience', 'Friendly staff', 'Clean dining'];

export default function CustomerTablePage({ tableCode, navigate }) {
  const [state, setState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState('menu'); // 'menu' | 'track' | 'services' | 'bill'

  // Menu & Cart state
  const [category, setCategory] = useState('All');
  const [search, setSearch] = useState('');
  const [vegOnly, setVegOnly] = useState(false);
  const [cart, setCart] = useState({}); // { [menuItemId]: qty }
  const [orderNotes, setOrderNotes] = useState('');
  const [placingOrder, setPlacingOrder] = useState(false);
  const [toast, setToast] = useState('');

  // Services state
  const [waiterReason, setWaiterReason] = useState('Assistance requested');
  const [callingWaiter, setCallingWaiter] = useState(false);
  const [wifiCopied, setWifiCopied] = useState(false);

  // Payment state
  const [selectedPayMethod, setSelectedPayMethod] = useState(null);
  const [upiQrDataUrl, setUpiQrDataUrl] = useState('');
  const [upiCopied, setUpiCopied] = useState(false);
  const [paymentRef, setPaymentRef] = useState('');
  const [submittingPayment, setSubmittingPayment] = useState(false);

  // Review state
  const [rating, setRating] = useState(5);
  const [selectedTags, setSelectedTags] = useState(['Tasty food', 'Fast service']);
  const [reviewComment, setReviewComment] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  // 400m Geofence GPS state
  const [geoState, setGeoState] = useState({
    status: 'idle', // 'idle' | 'checking' | 'ok' | 'out_of_range' | 'denied'
    loc: null,
    distanceMeters: null,
    error: '',
  });
  const prevReadyIdsRef = React.useRef(new Set());

  // Live clock for countdown/elapsed minutes
  const [nowMs, setNowMs] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 15000);
    return () => clearInterval(t);
  }, []);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  const fetchState = useCallback(async () => {
    try {
      const data = await apiGet(`/api/tables/${encodeURIComponent(tableCode)}/state`);
      // Notify customer with chime if an order transitioned to ready during poll sync
      const readyNow = (data.orders || []).filter((o) => o.status === 'ready');
      for (const ord of readyNow) {
        if (prevReadyIdsRef.current.size > 0 && !prevReadyIdsRef.current.has(ord.id)) {
          playChime('ready');
          showToast(`Order #${ord.order_number} is READY!`);
        }
      }
      prevReadyIdsRef.current = new Set((data.orders || []).map((o) => (o.status === 'ready' ? o.id : -o.id)));
      setState(data);
      setError('');
    } catch (e) {
      setError(e.message || 'Could not load table menu');
    } finally {
      setLoading(false);
    }
  }, [tableCode]);

  useEffect(() => {
    setLoading(true);
    fetchState();
  }, [fetchState]);

  useLiveStream((event, payload) => {
    if (event === 'order_updated' && payload?.table_code === tableCode.toUpperCase()) {
      if (payload.status === 'ready') {
        playChime('ready');
        showToast(`Order #${payload.order_number} is READY!`);
      }
      fetchState();
      return;
    }
    if (
      event === 'poll_sync' ||
      event === 'menu_updated' ||
      event === 'settings_updated' ||
      event === 'order_created' ||
      event === 'waiter_call' ||
      event === 'payment_updated' ||
      event === 'table_updated' ||
      event === 'review_added'
    ) {
      fetchState();
    }
  }, tableCode);

  // Generate dynamic UPI QR when Online is selected or bill total changes
  const upiUri = state?.bill?.upiUri || '';
  useEffect(() => {
    if (selectedPayMethod === 'online' && upiUri) {
      apiGet(`/api/qr/generate?text=${encodeURIComponent(upiUri)}`)
        .then((res) => setUpiQrDataUrl(res.dataUrl))
        .catch(() => setUpiQrDataUrl(''));
    }
  }, [selectedPayMethod, upiUri]);

  const menu = state?.menu || [];
  const settings = state?.settings || {};
  const currency = settings.currency || 'Rs';
  const orders = state?.orders || [];
  const bill = state?.bill || {};

  const geofenceActive =
    settings.geofence_enabled !== '0' &&
    settings.restaurant_lat !== '' &&
    settings.restaurant_lng !== '' &&
    Number.isFinite(Number(settings.restaurant_lat)) &&
    Number.isFinite(Number(settings.restaurant_lng));
  const maxRangeMeters = Math.max(50, Number(settings.geofence_radius_m || 400));

  const checkCustomerRange = useCallback(async () => {
    if (!geofenceActive) return null;
    setGeoState((g) => ({ ...g, status: 'checking', error: '' }));
    try {
      const loc = await getBrowserLocation();
      const dist = Math.round(
        haversineMeters(Number(settings.restaurant_lat), Number(settings.restaurant_lng), loc.lat, loc.lng)
      );
      if (dist > maxRangeMeters) {
        setGeoState({
          status: 'out_of_range',
          loc,
          distanceMeters: dist,
          error: `You are ${formatDistance(dist)} away. Orders are allowed only within ${maxRangeMeters}m.`,
        });
        return { ok: false, loc, dist };
      }
      setGeoState({ status: 'ok', loc, distanceMeters: dist, error: '' });
      return { ok: true, loc, dist };
    } catch (err) {
      setGeoState({ status: 'denied', loc: null, distanceMeters: null, error: err.message });
      return { ok: false, loc: null, error: err.message };
    }
  }, [geofenceActive, settings.restaurant_lat, settings.restaurant_lng, maxRangeMeters]);

  useEffect(() => {
    if (geofenceActive && geoState.status === 'idle') {
      checkCustomerRange();
    }
  }, [geofenceActive, geoState.status, checkCustomerRange]);

  const categories = useMemo(() => {
    const cats = new Set(menu.map((m) => m.category));
    return ['All', ...Array.from(cats)];
  }, [menu]);

  const filteredMenu = useMemo(() => {
    return menu.filter((item) => {
      if (category !== 'All' && item.category !== category) return false;
      if (vegOnly && !item.is_veg) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        if (!item.name.toLowerCase().includes(q) && !item.description.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [menu, category, vegOnly, search]);

  const cartSummary = useMemo(() => {
    let totalCount = 0;
    let totalPrice = 0;
    const list = [];
    for (const [idStr, qty] of Object.entries(cart)) {
      if (qty <= 0) continue;
      const item = menu.find((m) => m.id === Number(idStr));
      if (!item || !item.in_stock) continue;
      totalCount += qty;
      totalPrice += Number(item.price) * qty;
      list.push({ item, qty });
    }
    return { totalCount, totalPrice, list };
  }, [cart, menu]);

  const updateCart = (itemId, delta) => {
    setCart((prev) => {
      const nextQty = Math.max(0, (prev[itemId] || 0) + delta);
      const copy = { ...prev };
      if (nextQty === 0) delete copy[itemId];
      else copy[itemId] = nextQty;
      return copy;
    });
  };

  const handlePlaceOrder = async () => {
    if (cartSummary.totalCount === 0 || placingOrder) return;
    setPlacingOrder(true);
    try {
      let customerLocation = geoState.loc;
      if (geofenceActive) {
        const rangeRes = await checkCustomerRange();
        if (!rangeRes?.ok) {
          showToast(rangeRes?.error || `Orders only allowed within ${maxRangeMeters}m of the restaurant.`);
          return;
        }
        customerLocation = rangeRes.loc;
      }

      const payload = {
        tableCode: state.table.code,
        notes: orderNotes,
        customerLocation,
        items: cartSummary.list.map(({ item, qty }) => ({
          menuItemId: item.id,
          quantity: qty,
        })),
      };
      const created = await apiPost('/api/orders', payload);
      setCart({});
      setOrderNotes('');
      await fetchState();
      setActiveTab('track');
      showToast(`Order #${created.order_number} sent straight to kitchen!`);
    } catch (e) {
      showToast(e.message || 'Failed to place order');
    } finally {
      setPlacingOrder(false);
    }
  };

  const handleCallWaiter = async (customReason) => {
    if (callingWaiter) return;
    setCallingWaiter(true);
    try {
      await apiPost('/api/waiter-calls', {
        tableCode: state.table.code,
        reason: customReason || waiterReason || 'Waiter assistance',
      });
      await fetchState();
      showToast(`Waiter notified for ${state.table.label}`);
    } catch (e) {
      showToast(e.message || 'Could not notify waiter');
    } finally {
      setCallingWaiter(false);
    }
  };

  const copyText = (val, setter) => {
    navigator.clipboard?.writeText(val).catch(() => {});
    setter(true);
    setTimeout(() => setter(false), 2000);
  };

  const handlePay = async (method, ref = '') => {
    if (submittingPayment) return;
    setSubmittingPayment(true);
    try {
      await apiPost(`/api/tables/${encodeURIComponent(state.table.code)}/pay`, {
        method,
        ref,
      });
      await fetchState();
      if (method === 'online') {
        showToast('Online payment submitted! Owner notified to verify.');
      } else if (method === 'cash') {
        showToast('Waiter notified to collect cash at your table.');
      } else {
        showToast('Counter payment selected. Please pay at reception.');
      }
    } catch (e) {
      showToast(e.message || 'Payment update failed');
    } finally {
      setSubmittingPayment(false);
    }
  };

  const toggleReviewTag = (tag) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleSubmitReview = async (openGoogle) => {
    if (submittingReview) return;
    setSubmittingReview(true);
    try {
      await apiPost('/api/reviews', {
        tableCode: state.table.code,
        rating,
        tags: selectedTags,
        comment: reviewComment,
        clickedGoogle: openGoogle,
      });
      await fetchState();
      showToast('Thank you for your feedback!');
      if (openGoogle && settings.google_review_url) {
        window.open(settings.google_review_url, '_blank', 'noopener,noreferrer');
      }
    } catch (e) {
      showToast(e.message || 'Could not submit review');
    } finally {
      setSubmittingReview(false);
    }
  };

  const mealReadyOrPaid = useMemo(() => {
    if (bill.allPaid) return true;
    return orders.some((o) => o.status === 'ready' || o.status === 'served');
  }, [bill.allPaid, orders]);

  if (loading) {
    return (
      <div className="mx-auto flex min-h-[70vh] max-w-md items-center justify-center p-6">
        <div className="text-center">
          <div className="mx-auto mb-3 h-10 w-10 animate-spin rounded-full border-2 border-[#F5A623] border-t-transparent" />
          <p className="text-sm text-[#9E9589]">Loading {tableCode} menu...</p>
        </div>
      </div>
    );
  }

  if (error || !state) {
    return (
      <div className="mx-auto max-w-md p-6 text-center">
        <div className="rounded-3xl border border-[#2E2923] bg-[#1A1714] p-6">
          <h2 className="text-lg font-bold text-white">Table Not Found</h2>
          <p className="mt-2 text-sm text-[#9E9589]">
            {error || 'Please scan a valid QR code on your dining table.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md pb-32 pt-3 px-3 sm:px-0">
      {/* Toast Notification */}
      {toast && (
        <div className="pointer-events-none fixed bottom-24 left-1/2 z-50 w-[90%] max-w-sm -translate-x-1/2 rounded-2xl border border-[#2EC492]/40 bg-[#15251E]/95 px-4 py-2.5 text-center text-xs font-semibold text-[#7CF2C6] shadow-2xl backdrop-blur-md">
          {toast}
        </div>
      )}

      {/* Restaurant & Table Header Card */}
      <div className="rounded-3xl border border-[#2E2923] bg-[#1A1714] p-4 shadow-lg">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <img
              src={gustoLogo}
              alt="Gusto Fine Dining & Bistro"
              className="h-14 w-14 shrink-0 rounded-2xl border border-[#F5A623]/45 object-cover shadow-md shadow-[#F5A623]/15"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-full border border-[#F5A623]/40 bg-[#F5A623]/10 px-2.5 py-0.5 text-[10px] font-bold tracking-wide text-[#F5A623]">
                  {state.table.code} · {state.table.label}
                </span>
                <span className="flex items-center gap-1 rounded-full bg-[#2EC492]/10 px-2 py-0.5 text-[10px] font-semibold text-[#2EC492]">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#2EC492]" />
                  LIVE
                </span>
              </div>
              <h1 className="mt-1.5 truncate text-lg font-extrabold tracking-tight text-[#F5EFE6]">
                {settings.restaurant_name || 'Gusto Fine Dining & Bistro'}
              </h1>
              <p className="truncate text-[11px] text-[#9E9589]">
                {settings.tagline || 'Est. 2026 · Scan · Order · Enjoy'} · {state.table.zone}
              </p>
            </div>
          </div>
          <button
            onClick={() => handleCallWaiter('Waiter assistance')}
            className={`flex shrink-0 flex-col items-center justify-center rounded-2xl border px-3 py-2 text-xs font-bold transition ${
              state.pendingWaiterCall
                ? 'border-[#2EC492]/50 bg-[#2EC492]/15 text-[#2EC492]'
                : 'border-[#2E2923] bg-[#24201B] text-[#F5A623] hover:border-[#F5A623]/50'
            }`}
          >
            <Bell className="h-4 w-4" />
            <span className="mt-1 text-[10px]">
              {state.pendingWaiterCall ? 'Sent ✓' : 'Call Waiter'}
            </span>
          </button>
        </div>

        {/* 400m Geofence Status Banner */}
        {geofenceActive && (
          <div
            className={`mt-3 flex items-center justify-between gap-2 rounded-2xl border px-3 py-2 text-[11px] font-semibold ${
              geoState.status === 'ok'
                ? 'border-[#2EC492]/30 bg-[#12261F] text-[#7CF2C6]'
                : geoState.status === 'out_of_range'
                ? 'border-red-500/40 bg-red-950/40 text-red-300'
                : 'border-[#F5A623]/30 bg-[#241D13] text-[#F5A623]'
            }`}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              {geoState.status === 'out_of_range' ? (
                <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-red-400" />
              ) : (
                <MapPin className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="truncate">
                {geoState.status === 'ok'
                  ? `Inside dining range (${formatDistance(geoState.distanceMeters)} · Max ${maxRangeMeters}m)`
                  : geoState.status === 'out_of_range'
                  ? `Outside ${maxRangeMeters}m range (${formatDistance(geoState.distanceMeters)} away)`
                  : geoState.status === 'checking'
                  ? 'Checking your distance from restaurant...'
                  : 'Allow GPS to verify 400m dining range'}
              </span>
            </span>
            <button
              type="button"
              onClick={checkCustomerRange}
              className="flex shrink-0 items-center gap-1 rounded-full bg-black/30 px-2.5 py-1 text-[10px] font-extrabold text-white hover:bg-black/50"
            >
              <RefreshCw className={`h-3 w-3 ${geoState.status === 'checking' ? 'animate-spin' : ''}`} />
              {geoState.status === 'ok' ? 'Re-check' : 'Verify GPS'}
            </button>
          </div>
        )}

        {/* 4 Mobile Section Tabs */}
        <div className="mt-4 grid grid-cols-4 gap-1.5 rounded-2xl bg-[#12100E] p-1">
          {[
            { id: 'menu', label: 'Menu', icon: Utensils },
            {
              id: 'track',
              label: 'Track',
              icon: Clock,
              badge: orders.filter((o) => o.status !== 'served').length,
            },
            {
              id: 'services',
              label: 'Services',
              icon: Wifi,
              dot: Boolean(state.pendingWaiterCall),
            },
            {
              id: 'bill',
              label: 'Bill',
              icon: Receipt,
              badge: bill.hasOrders && !bill.allPaid ? '!' : 0,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 rounded-xl py-2 text-[11px] font-bold transition ${
                  active
                    ? 'bg-[#F5A623] text-[#141210] shadow-sm'
                    : 'text-[#9E9589] hover:text-[#F5EFE6]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
                {tab.badge ? (
                  <span
                    className={`absolute right-1.5 top-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-extrabold ${
                      active ? 'bg-[#141210] text-[#F5A623]' : 'bg-[#2EC492] text-[#0E1713]'
                    }`}
                  >
                    {tab.badge}
                  </span>
                ) : null}
                {tab.dot ? (
                  <span className="absolute right-2 top-1.5 h-2 w-2 rounded-full bg-[#2EC492]" />
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {/* ================= TAB 1: MENU ================= */}
      {activeTab === 'menu' && (
        <div className="mt-4 space-y-3">
          {/* Search + Veg Filter */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7D7469]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search dishes, drinks..."
                className="w-full rounded-2xl border border-[#2E2923] bg-[#1A1714] py-2.5 pl-10 pr-3 text-sm text-[#F5EFE6] placeholder-[#7D7469] focus:border-[#F5A623] focus:outline-none"
              />
            </div>
            <button
              onClick={() => setVegOnly((v) => !v)}
              className={`flex shrink-0 items-center gap-1.5 rounded-2xl border px-3 py-2.5 text-xs font-bold transition ${
                vegOnly
                  ? 'border-[#2EC492] bg-[#2EC492]/15 text-[#2EC492]'
                  : 'border-[#2E2923] bg-[#1A1714] text-[#9E9589]'
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full bg-[#2EC492]" />
              Veg
            </button>
          </div>

          {/* Category Pills */}
          <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
            {categories.map((cat) => (
              <button
                key={cat}
                onClick={() => setCategory(cat)}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                  category === cat
                    ? 'bg-[#F5A623] text-[#141210]'
                    : 'border border-[#2E2923] bg-[#1A1714] text-[#BDB4A8] hover:border-[#F5A623]/40'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          {/* Menu Items List matching Screenshots 3 & 4 */}
          <div className="space-y-2.5">
            {filteredMenu.map((item) => {
              const qty = cart[item.id] || 0;
              const selected = qty > 0;
              const outOfStock = !item.in_stock;
              const lowStock = item.in_stock && item.stock_count > 0 && item.stock_count <= 5;

              return (
                <div
                  key={item.id}
                  className={`flex items-center justify-between gap-3 rounded-2xl border p-3.5 transition ${
                    outOfStock
                      ? 'border-[#24201B] bg-[#151311] opacity-55'
                      : selected
                      ? 'border-[#F5A623] bg-[#1F1B15] shadow-md shadow-[#F5A623]/10'
                      : 'border-[#2E2923] bg-[#1A1714] hover:border-[#3E372F]'
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[#2E2923] bg-[#25201A] text-2xl">
                      {item.emoji}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          title={item.is_veg ? 'Veg' : 'Non-Veg'}
                          className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${
                            item.is_veg ? 'bg-[#2EC492]' : 'bg-[#F47238]'
                          }`}
                        />
                        <h3 className="truncate text-sm font-bold text-[#F5EFE6]">
                          {item.name}
                        </h3>
                      </div>
                      <p className="mt-0.5 line-clamp-1 text-xs text-[#9E9589]">
                        {item.description}
                      </p>
                      <div className="mt-1 flex items-center gap-2 text-[10px] font-semibold">
                        <span className="text-[#7D7469]">~{item.prep_minutes} min</span>
                        {outOfStock && (
                          <span className="rounded bg-red-500/15 px-1.5 py-0.5 text-red-400">
                            Out of stock
                          </span>
                        )}
                        {lowStock && (
                          <span className="rounded bg-[#F5A623]/15 px-1.5 py-0.5 text-[#F5A623]">
                            Only {item.stock_count} left
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Price & Selection Controls */}
                  <div className="flex shrink-0 items-center gap-2.5">
                    <div className="text-right">
                      <div className="text-sm font-extrabold text-[#F5EFE6]">
                        {formatMoney(item.price, currency)}
                      </div>
                    </div>

                    {outOfStock ? (
                      <button
                        disabled
                        className="flex h-10 w-10 items-center justify-center rounded-full border border-[#2E2923] bg-[#1F1C18] text-xs text-[#6B6359]"
                      >
                        —
                      </button>
                    ) : !selected ? (
                      <button
                        onClick={() => updateCart(item.id, 1)}
                        aria-label={`Add ${item.name}`}
                        className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F5A623] text-[#141210] shadow-sm transition hover:bg-[#FFB636] active:scale-95"
                      >
                        <Plus className="h-5 w-5 stroke-[2.6]" />
                      </button>
                    ) : (
                      <div className="flex items-center gap-1 rounded-full border border-[#2EC492]/50 bg-[#142920] p-1">
                        <button
                          onClick={() => updateCart(item.id, -1)}
                          aria-label={`Decrease ${item.name}`}
                          className="flex h-7 w-7 items-center justify-center rounded-full bg-[#1E3B2F] text-[#7CF2C6] hover:bg-[#274B3C]"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="min-w-5 text-center text-xs font-extrabold text-[#2EC492]">
                          {qty}
                        </span>
                        <button
                          onClick={() => updateCart(item.id, 1)}
                          aria-label={`Increase ${item.name}`}
                          className="flex h-7 w-7 items-center justify-center rounded-full bg-[#2EC492] text-[#0E1713] hover:bg-[#41D4A2]"
                        >
                          <Plus className="h-3.5 w-3.5 stroke-[2.5]" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ================= TAB 2: LIVE ORDER TRACKING ================= */}
      {activeTab === 'track' && (
        <div className="mt-4 space-y-4">
          {orders.length === 0 ? (
            <div className="rounded-3xl border border-[#2E2923] bg-[#1A1714] p-7 text-center">
              <ChefHat className="mx-auto h-10 w-10 text-[#F5A623]" />
              <h3 className="mt-3 text-base font-bold text-white">No active orders yet</h3>
              <p className="mt-1 text-xs text-[#9E9589]">
                Pick your dishes from the menu and tap &ldquo;Send order&rdquo; to track live kitchen prep.
              </p>
              <button
                onClick={() => setActiveTab('menu')}
                className="mt-4 rounded-full bg-[#F5A623] px-5 py-2.5 text-xs font-extrabold text-[#141210]"
              >
                Browse Menu
              </button>
            </div>
          ) : (
            orders.map((ord) => {
              const stepIdx = STATUS_INDEX[ord.status] ?? 1;
              const elapsedMin = getElapsedMinutes(ord.created_at, nowMs);
              const remainingMin = Math.max(1, ord.estimated_minutes - elapsedMin);
              const progressPct =
                ord.status === 'served'
                  ? 100
                  : ord.status === 'ready'
                  ? 85
                  : ord.status === 'preparing'
                  ? Math.min(75, Math.max(40, Math.round((elapsedMin / Math.max(1, ord.estimated_minutes)) * 75)))
                  : 25;

              const headline =
                ord.status === 'served'
                  ? 'Served to your table'
                  : ord.status === 'ready'
                  ? 'Your food is ready!'
                  : ord.status === 'preparing'
                  ? 'Kitchen is preparing'
                  : 'Order confirmed';

              return (
                <div
                  key={ord.id}
                  className="rounded-3xl border border-[#2E2923] bg-[#1A1714] p-5 shadow-lg"
                >
                  <div className="flex flex-col items-center text-center">
                    <div
                      className={`flex h-12 w-12 items-center justify-center rounded-full ${
                        ord.status === 'preparing'
                          ? 'bg-[#F5A623]/20 text-[#F5A623]'
                          : 'bg-[#2EC492] text-[#0E1713]'
                      }`}
                    >
                      {ord.status === 'preparing' ? (
                        <ChefHat className="h-6 w-6 animate-pulse" />
                      ) : (
                        <Check className="h-6 w-6 stroke-[3]" />
                      )}
                    </div>
                    <h2 className="mt-3 text-xl font-extrabold text-white">{headline}</h2>
                    <p className="mt-0.5 text-xs font-semibold text-[#9E9589]">
                      #{ord.order_number} · {state.table.label}
                    </p>
                  </div>

                  {/* Estimated Wait Time + Progress Bar matching Screenshot 5 */}
                  <div className="mt-5 border-t border-[#2E2923] pt-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#9E9589]">Estimated wait time</span>
                      <span className="font-extrabold text-[#F5A623]">
                        {ord.status === 'served'
                          ? 'Completed ✓'
                          : ord.status === 'ready'
                          ? 'Ready now!'
                          : `${remainingMin}–${remainingMin + 4} min`}
                      </span>
                    </div>
                    <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-[#2A251F]">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          ord.status === 'ready' || ord.status === 'served'
                            ? 'bg-[#2EC492]'
                            : 'bg-[#F5A623]'
                        }`}
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>

                  {/* 5-Stage Tracker: Place Order -> Received -> Preparing -> Ready -> Served */}
                  <div className="mt-6">
                    <div className="relative flex items-start justify-between">
                      <div className="absolute left-4 right-4 top-3 h-0.5 bg-[#2E2923]" />
                      {ORDER_STEPS.map((st, idx) => {
                        const isCompleted = idx < stepIdx || (idx === stepIdx && (st.key === 'placed' || st.key === 'received' || st.key === 'ready' || st.key === 'served'));
                        const isCurrent = idx === stepIdx && st.key === 'preparing';
                        return (
                          <div key={st.key} className="relative z-10 flex w-1/5 flex-col items-center text-center">
                            <div
                              className={`flex h-6 w-6 items-center justify-center rounded-full border-2 text-[10px] font-bold transition ${
                                isCurrent
                                  ? 'border-[#F5A623] bg-[#F5A623] text-[#141210] shadow-md shadow-[#F5A623]/40'
                                  : isCompleted
                                  ? 'border-[#2EC492] bg-[#2EC492] text-[#0E1713]'
                                  : 'border-[#3D362E] bg-[#1A1714] text-[#7D7469]'
                              }`}
                            >
                              {isCompleted ? '✓' : idx + 1}
                            </div>
                            <span
                              className={`mt-2 text-[10px] font-semibold leading-tight ${
                                isCurrent
                                  ? 'text-[#F5A623]'
                                  : isCompleted
                                  ? 'text-[#F5EFE6]'
                                  : 'text-[#7D7469]'
                              }`}
                            >
                              {st.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Ordered Items */}
                  <div className="mt-5 rounded-2xl bg-[#13110E] p-3.5">
                    <div className="mb-2 flex items-center justify-between text-[11px] font-bold text-[#9E9589]">
                      <span>ORDER ITEMS</span>
                      <span>{formatMoney(ord.total_amount, currency)}</span>
                    </div>
                    <div className="space-y-1.5 text-xs">
                      {ord.items.map((it) => (
                        <div key={it.id} className="flex justify-between text-[#E6DFD5]">
                          <span>
                            <span className="font-bold text-[#F5A623]">{it.quantity}×</span> {it.item_name}
                          </span>
                          <span className="text-[#9E9589]">{formatMoney(it.line_total, currency)}</span>
                        </div>
                      ))}
                    </div>
                    {ord.notes && (
                      <div className="mt-2 rounded-xl bg-[#F5A623]/10 px-2.5 py-1.5 text-[11px] text-[#F5A623]">
                        Note: {ord.notes}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}

          {orders.length > 0 && (
            <div className="grid grid-cols-2 gap-2.5">
              <button
                onClick={() => setActiveTab('menu')}
                className="rounded-2xl border border-[#2E2923] bg-[#1A1714] py-3 text-xs font-bold text-[#F5EFE6] hover:border-[#F5A623]/50"
              >
                + Order More Items
              </button>
              <button
                onClick={() => setActiveTab('bill')}
                className="rounded-2xl bg-[#F5A623] py-3 text-xs font-extrabold text-[#141210]"
              >
                View Bill & Pay →
              </button>
            </div>
          )}

          {/* Show Post-Meal Google Review Card right here too if meal ready/served/paid */}
          {mealReadyOrPaid && !state.reviewed && (
            <ReviewCard
              rating={rating}
              setRating={setRating}
              selectedTags={selectedTags}
              toggleReviewTag={toggleReviewTag}
              reviewComment={reviewComment}
              setReviewComment={setReviewComment}
              submitting={submittingReview}
              onSubmit={handleSubmitReview}
            />
          )}
        </div>
      )}

      {/* ================= TAB 3: SERVICES (CALL WAITER + WIFI) ================= */}
      {activeTab === 'services' && (
        <div className="mt-4 space-y-4">
          {/* Call a Waiter Card matching Screenshot 6 */}
          <div className="rounded-3xl border border-[#2E2923] bg-[#1A1714] p-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#F5A623]/15 text-2xl">
                  🛎️
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-white">Call a waiter</h2>
                  <p className="text-xs text-[#9E9589]">No more waving hands</p>
                </div>
              </div>
              <button
                onClick={() => handleCallWaiter()}
                disabled={callingWaiter}
                className={`rounded-full px-4 py-2 text-xs font-extrabold transition ${
                  state.pendingWaiterCall
                    ? 'bg-[#2EC492] text-[#0E1713]'
                    : 'bg-[#F5A623] text-[#141210] hover:bg-[#FFB636]'
                }`}
              >
                {state.pendingWaiterCall ? 'Sent ✓' : callingWaiter ? 'Sending...' : 'Call Now'}
              </button>
            </div>

            {state.pendingWaiterCall && (
              <div className="mt-3 rounded-full border border-[#2EC492]/40 bg-[#12261F] px-3 py-1.5 text-center text-xs font-semibold text-[#7CF2C6]">
                Waiter notified · {state.table.label} ({state.pendingWaiterCall.reason})
              </div>
            )}

            <div className="mt-4">
              <p className="mb-2 text-[11px] font-semibold text-[#9E9589]">Quick request:</p>
              <div className="flex flex-wrap gap-1.5">
                {['Drinking Water', 'Cutlery & Napkins', 'Need Assistance', 'Bring Bill'].map((r) => (
                  <button
                    key={r}
                    onClick={() => {
                      setWaiterReason(r);
                      handleCallWaiter(r);
                    }}
                    className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                      waiterReason === r
                        ? 'border-[#F5A623] bg-[#F5A623]/15 text-[#F5A623]'
                        : 'border-[#2E2923] bg-[#13110E] text-[#BDB4A8] hover:border-[#F5A623]/40'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Free WiFi Card matching Screenshot 6 */}
          <div className="rounded-3xl border border-[#2E2923] bg-[#1A1714] p-5">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#F5A623]/15 text-[#F5A623]">
                <Wifi className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-base font-extrabold text-white">Free WiFi</h2>
                <p className="text-xs text-[#9E9589]">
                  Network: <span className="font-semibold text-[#E6DFD5]">{settings.wifi_ssid || 'Guest_Dining'}</span>
                </p>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between rounded-2xl border border-[#2E2923] bg-[#13110E] p-2.5 pl-4">
              <div className="text-xs">
                <span className="text-[#9E9589]">Password: </span>
                <span className="font-mono font-bold text-white">
                  {settings.wifi_password || 'welcome2table'}
                </span>
              </div>
              <button
                onClick={() => copyText(settings.wifi_password || 'welcome2table', setWifiCopied)}
                className="flex items-center gap-1 rounded-full bg-[#F5A623] px-4 py-1.5 text-xs font-extrabold text-[#141210]"
              >
                {wifiCopied ? (
                  <>
                    <Check className="h-3.5 w-3.5" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Copy
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Direct Google Review Shortcut */}
          {!state.reviewed ? (
            <ReviewCard
              rating={rating}
              setRating={setRating}
              selectedTags={selectedTags}
              toggleReviewTag={toggleReviewTag}
              reviewComment={reviewComment}
              setReviewComment={setReviewComment}
              submitting={submittingReview}
              onSubmit={handleSubmitReview}
            />
          ) : (
            <div className="rounded-3xl border border-[#2EC492]/40 bg-[#12241D] p-5 text-center">
              <CheckCircle2 className="mx-auto h-8 w-8 text-[#2EC492]" />
              <p className="mt-2 text-sm font-bold text-white">Thank you for rating us {state.review?.rating}★!</p>
              {settings.google_review_url && (
                <a
                  href={settings.google_review_url}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#FAF4E8] px-4 py-2 text-xs font-extrabold text-[#1E1915]"
                >
                  Open Google Reviews <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          )}
        </div>
      )}

      {/* ================= TAB 4: BILL & PAY + REVIEW ================= */}
      {activeTab === 'bill' && (
        <div className="mt-4 space-y-5">
          {!bill.hasOrders ? (
            <div className="rounded-3xl border border-[#2E2923] bg-[#1A1714] p-7 text-center">
              <Receipt className="mx-auto h-10 w-10 text-[#F5A623]" />
              <h3 className="mt-3 text-base font-bold text-white">Your bill is empty</h3>
              <p className="mt-1 text-xs text-[#9E9589]">
                Once you place an order, your live itemized bill and Online/Cash payment options appear right here.
              </p>
              <button
                onClick={() => setActiveTab('menu')}
                className="mt-4 rounded-full bg-[#F5A623] px-5 py-2.5 text-xs font-extrabold text-[#141210]"
              >
                Order Food
              </button>
            </div>
          ) : (
            <>
              {/* Receipt Card matching Screenshot 10 */}
              <div className="px-2 py-3">
                <div className="receipt-paper receipt-sawtooth-both mx-auto max-w-sm px-6 py-6 shadow-2xl">
                  <div className="text-center">
                    <img
                      src={gustoLogo}
                      alt="Gusto"
                      className="mx-auto mb-2 h-11 w-11 rounded-xl border border-[#D8CFC2] object-cover shadow-sm"
                    />
                    <div className="text-xs font-bold uppercase tracking-widest text-[#7A6F63]">
                      {settings.restaurant_name}
                    </div>
                    <h2 className="mt-1 text-lg font-extrabold tracking-tight text-[#1E1915]">
                      YOUR BILL
                    </h2>
                    <p className="text-xs font-semibold text-[#6F655B]">
                      {state.table.label} · {bill.orderNumbers.join(', ')}
                    </p>
                  </div>

                  <div className="my-4 border-t-2 border-dashed border-[#D8CFC2]" />

                  <div className="space-y-2.5 text-sm">
                    {bill.items.map((it, idx) => (
                      <div key={idx} className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[#2D2620]">
                          <span className="font-bold">{it.quantity}×</span> {it.item_name}
                        </span>
                        <span className="font-mono font-bold text-[#1E1915]">
                          {Math.round(it.line_total).toLocaleString('en-IN')}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="my-4 border-t-2 border-dashed border-[#D8CFC2]" />

                  <div className="space-y-1.5 text-xs text-[#6F655B]">
                    <div className="flex justify-between">
                      <span>Subtotal</span>
                      <span className="font-mono font-semibold text-[#1E1915]">
                        {Math.round(bill.subtotal).toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Tax ({bill.taxRate}%)</span>
                      <span className="font-mono font-semibold text-[#1E1915]">
                        {Math.round(bill.taxAmount).toLocaleString('en-IN')}
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-[#D8CFC2] pt-3">
                    <span className="text-base font-extrabold tracking-tight text-[#1E1915]">
                      TOTAL
                    </span>
                    <span className="text-xl font-extrabold text-[#1E1915]">
                      {formatMoney(bill.totalAmount, currency)}
                    </span>
                  </div>

                  {/* Payment Status Badge on Receipt */}
                  {bill.paymentStatus !== 'unpaid' && (
                    <div
                      className={`mt-4 rounded-xl px-3 py-2 text-center text-xs font-extrabold ${
                        bill.allPaid
                          ? 'bg-[#2EC492]/20 text-[#0F6E4E]'
                          : 'bg-[#F5A623]/25 text-[#8A5600]'
                      }`}
                    >
                      {bill.allPaid
                        ? `PAID IN FULL (${String(bill.paymentMethod || 'PAID').toUpperCase()}) ✓`
                        : bill.paymentStatus === 'pending_verification'
                        ? 'ONLINE PAYMENT SUBMITTED · VERIFYING...'
                        : `CASH / COUNTER REQUESTED · STAFF NOTIFIED`}
                    </div>
                  )}
                </div>
              </div>

              {/* Payment Mode Buttons: Online / Cash / Counter (matching Screenshot 10) */}
              {!bill.allPaid && (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      onClick={() => setSelectedPayMethod('online')}
                      className={`flex items-center justify-center gap-1.5 rounded-full border py-3 text-xs font-bold transition ${
                        selectedPayMethod === 'online'
                          ? 'border-[#F5A623] bg-[#F5A623]/15 text-[#F5A623]'
                          : 'border-[#2E2923] bg-[#1A1714] text-[#F5EFE6] hover:border-[#F5A623]/50'
                      }`}
                    >
                      <CreditCard className="h-4 w-4 text-[#F5A623]" />
                      Online
                    </button>
                    <button
                      onClick={() => {
                        setSelectedPayMethod('cash');
                        handlePay('cash');
                      }}
                      className={`flex items-center justify-center gap-1.5 rounded-full border py-3 text-xs font-bold transition ${
                        selectedPayMethod === 'cash' || bill.paymentMethod === 'cash'
                          ? 'border-[#2EC492] bg-[#2EC492]/15 text-[#2EC492]'
                          : 'border-[#2E2923] bg-[#1A1714] text-[#F5EFE6] hover:border-[#2EC492]/50'
                      }`}
                    >
                      <Wallet className="h-4 w-4 text-[#2EC492]" />
                      Cash
                    </button>
                    <button
                      onClick={() => {
                        setSelectedPayMethod('counter');
                        handlePay('counter');
                      }}
                      className={`flex items-center justify-center gap-1.5 rounded-full border py-3 text-xs font-bold transition ${
                        selectedPayMethod === 'counter' || bill.paymentMethod === 'counter'
                          ? 'border-[#F5A623] bg-[#F5A623]/15 text-[#F5A623]'
                          : 'border-[#2E2923] bg-[#1A1714] text-[#F5EFE6] hover:border-[#F5A623]/50'
                      }`}
                    >
                      <Store className="h-4 w-4 text-[#93C5FD]" />
                      Counter
                    </button>
                  </div>

                  {/* Owner QR Code Panel when Online is Selected */}
                  {selectedPayMethod === 'online' && (
                    <div className="rounded-3xl border border-[#F5A623]/50 bg-[#1A1714] p-5 text-center shadow-xl">
                      <div className="inline-flex items-center gap-1.5 rounded-full bg-[#F5A623]/15 px-3 py-1 text-[11px] font-bold text-[#F5A623]">
                        <QrCode className="h-3.5 w-3.5" />
                        Owner Payment QR Code
                      </div>
                      <h3 className="mt-2 text-base font-extrabold text-white">
                        Scan &amp; Pay {formatMoney(bill.totalAmount, currency)}
                      </h3>
                      <p className="mt-0.5 text-xs text-[#9E9589]">
                        Pay with GPay, PhonePe, Paytm, or any UPI app
                      </p>

                      {/* Display Owner Custom QR Image if uploaded, or Dynamic UPI QR */}
                      <div className="mx-auto mt-4 flex w-fit flex-col items-center rounded-2xl bg-white p-3 shadow-lg">
                        {settings.owner_qr_image ? (
                          <img
                            src={settings.owner_qr_image}
                            alt="Owner Payment QR Code"
                            className="h-52 w-52 rounded-lg object-contain"
                          />
                        ) : upiQrDataUrl ? (
                          <img
                            src={upiQrDataUrl}
                            alt="Owner UPI QR Code"
                            className="h-52 w-52 rounded-lg object-contain"
                          />
                        ) : (
                          <div className="flex h-52 w-52 items-center justify-center text-xs text-neutral-500">
                            Generating QR...
                          </div>
                        )}
                      </div>

                      {settings.owner_upi_id && (
                        <div className="mx-auto mt-3 flex max-w-xs items-center justify-between rounded-xl border border-[#2E2923] bg-[#13110E] px-3 py-2 text-xs">
                          <span className="truncate font-mono text-[#E6DFD5]">
                            {settings.owner_upi_id}
                          </span>
                          <button
                            onClick={() => copyText(settings.owner_upi_id, setUpiCopied)}
                            className="ml-2 shrink-0 font-bold text-[#F5A623]"
                          >
                            {upiCopied ? 'Copied ✓' : 'Copy UPI'}
                          </button>
                        </div>
                      )}

                      {upiUri && (
                        <a
                          href={upiUri}
                          className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl border border-[#F5A623]/40 bg-[#251F16] py-2.5 text-xs font-bold text-[#F5A623] hover:bg-[#31281B]"
                        >
                          Open UPI App Directly <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}

                      <div className="mt-4 space-y-2 border-t border-[#2E2923] pt-4 text-left">
                        <label className="block text-[11px] font-semibold text-[#9E9589]">
                          Optional UPI Transaction / UTR Last 4 Digits
                        </label>
                        <input
                          type="text"
                          value={paymentRef}
                          onChange={(e) => setPaymentRef(e.target.value)}
                          placeholder="e.g. 4829"
                          className="w-full rounded-xl border border-[#2E2923] bg-[#13110E] px-3 py-2 text-xs text-white placeholder-[#6E655A] focus:border-[#F5A623] focus:outline-none"
                        />
                        <button
                          onClick={() => handlePay('online', paymentRef)}
                          disabled={submittingPayment}
                          className="w-full rounded-full bg-[#2EC492] py-3 text-xs font-extrabold text-[#0E1713] shadow-lg transition hover:bg-[#41D4A2]"
                        >
                          {submittingPayment
                            ? 'Confirming...'
                            : 'I Have Completed Online Payment ✓'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Post-meal Google Review Card ("How was your meal?") matching Screenshot 14 */}
              {!state.reviewed ? (
                <ReviewCard
                  rating={rating}
                  setRating={setRating}
                  selectedTags={selectedTags}
                  toggleReviewTag={toggleReviewTag}
                  reviewComment={reviewComment}
                  setReviewComment={setReviewComment}
                  submitting={submittingReview}
                  onSubmit={handleSubmitReview}
                />
              ) : (
                <div className="rounded-3xl border border-[#2EC492]/40 bg-[#12241D] p-5 text-center">
                  <Sparkles className="mx-auto h-7 w-7 text-[#F5A623]" />
                  <h3 className="mt-2 text-sm font-extrabold text-white">
                    Thank you for your {state.review?.rating}-Star review!
                  </h3>
                  {settings.google_review_url && (
                    <a
                      href={settings.google_review_url}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-3 inline-flex items-center gap-2 rounded-full bg-[#FAF4E8] px-5 py-2.5 text-xs font-extrabold text-[#1E1915]"
                    >
                      Review us on Google <ArrowRight className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Sticky Bottom Cart Bar (Screenshot 4) */}
      {activeTab === 'menu' && cartSummary.totalCount > 0 && (
        <div className="fixed bottom-3 left-1/2 z-40 w-[94%] max-w-md -translate-x-1/2">
          <div className="mb-2 rounded-2xl border border-[#2E2923] bg-[#161310]/95 p-2 backdrop-blur-md">
            <input
              type="text"
              value={orderNotes}
              onChange={(e) => setOrderNotes(e.target.value)}
              placeholder="Kitchen note (optional, e.g. less spicy, extra chutney)..."
              className="w-full bg-transparent px-2 py-1 text-xs text-[#F5EFE6] placeholder-[#7D7469] focus:outline-none"
            />
          </div>
          <div
            className={`flex items-center justify-between rounded-full p-1.5 pl-5 shadow-2xl shadow-black/60 ${
              geofenceActive && geoState.status === 'out_of_range'
                ? 'bg-red-500/90'
                : 'bg-[#F5A623]'
            }`}
          >
            <div className="text-sm font-extrabold text-[#141210]">
              {cartSummary.totalCount} {cartSummary.totalCount === 1 ? 'item' : 'items'} ·{' '}
              {formatMoney(cartSummary.totalPrice, currency)}
            </div>
            <button
              onClick={handlePlaceOrder}
              disabled={placingOrder || (geofenceActive && geoState.status === 'out_of_range')}
              className="flex items-center gap-1.5 rounded-full bg-[#141210] px-5 py-2.5 text-xs font-extrabold text-[#F5EFE6] transition hover:bg-[#231F1B] active:scale-95 disabled:opacity-60"
            >
              {placingOrder
                ? 'Sending...'
                : geofenceActive && geoState.status === 'out_of_range'
                ? `Outside ${maxRangeMeters}m`
                : 'Send order'}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ReviewCard({
  rating,
  setRating,
  selectedTags,
  toggleReviewTag,
  reviewComment,
  setReviewComment,
  submitting,
  onSubmit,
}) {
  return (
    <div className="rounded-3xl border border-[#2E2923] bg-[#1A1714] p-5 text-center shadow-lg">
      <div className="inline-block rounded-full border border-[#F5A623]/40 bg-[#F5A623]/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#F5A623]">
        Post-Meal Feedback
      </div>
      <h3 className="mt-2 text-lg font-extrabold text-white">How was your meal?</h3>

      {/* 5 Golden Stars */}
      <div className="mt-3 flex items-center justify-center gap-2">
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            key={star}
            type="button"
            onClick={() => setRating(star)}
            className="transition hover:scale-110 active:scale-95"
          >
            <Star
              className={`h-8 w-8 ${
                star <= rating
                  ? 'fill-[#F5A623] text-[#F5A623]'
                  : 'fill-transparent text-[#463F36]'
              }`}
            />
          </button>
        ))}
      </div>

      <div className="mt-3 inline-block rounded-full border border-[#F5A623]/50 bg-[#251E14] px-4 py-1 text-xs font-bold text-[#F5A623]">
        {RATING_LABELS[rating]}
      </div>

      {/* Quick Compliment Chips */}
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        {REVIEW_TAGS.map((tag) => {
          const active = selectedTags.includes(tag);
          return (
            <button
              key={tag}
              type="button"
              onClick={() => toggleReviewTag(tag)}
              className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                active
                  ? 'border-[#F5A623] bg-[#F5A623]/15 text-[#F5A623]'
                  : 'border-[#2E2923] bg-[#13110E] text-[#BDB4A8]'
              }`}
            >
              {tag}
            </button>
          );
        })}
      </div>

      <textarea
        rows={2}
        value={reviewComment}
        onChange={(e) => setReviewComment(e.target.value)}
        placeholder="Any comment for the chef? (optional)"
        className="mt-3 w-full rounded-2xl border border-[#2E2923] bg-[#13110E] p-3 text-xs text-white placeholder-[#7D7469] focus:border-[#F5A623] focus:outline-none"
      />

      {/* Google Review Cream Pill Button matching Screenshot 14 */}
      <button
        type="button"
        disabled={submitting}
        onClick={() => onSubmit(true)}
        className="mt-3 flex w-full items-center justify-between rounded-full bg-[#FAF4E8] px-4 py-3 text-sm font-extrabold text-[#1E1915] shadow-md transition hover:bg-white active:scale-[0.99]"
      >
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white text-xs font-black text-[#4285F4] shadow-sm">
          G
        </span>
        <span>Review us on Google</span>
        <ArrowRight className="h-4 w-4" />
      </button>

      <button
        type="button"
        disabled={submitting}
        onClick={() => onSubmit(false)}
        className="mt-2 text-xs font-semibold text-[#9E9589] underline-offset-2 hover:text-white hover:underline"
      >
        Submit feedback directly
      </button>
    </div>
  );
}
