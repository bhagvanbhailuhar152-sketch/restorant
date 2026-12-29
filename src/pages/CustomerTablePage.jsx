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
  MessageCircle,
  Minus,
  Phone,
  Plus,
  QrCode,
  Receipt,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Store,
  User,
  Utensils,
  Wallet,
  Wifi,
  ArrowRight,
  X,
} from 'lucide-react';
import { apiGet, apiPost, formatMoney, getElapsedMinutes, useLiveStream } from '../utils/api';
import { formatDistance, getBrowserLocation, haversineMeters } from '../utils/geo';
import { resolveGoogleReviewTarget } from '../utils/reviewUrl';
import { formatWaPhoneDisplay } from '../utils/customerBill.mjs';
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
  const [showOrderConfirm, setShowOrderConfirm] = useState(false);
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
  const [settledReceipt, setSettledReceipt] = useState(null);

  // Review state
  const [rating, setRating] = useState(5);
  const [selectedTags, setSelectedTags] = useState(['Tasty food', 'Fast service']);
  const [reviewComment, setReviewComment] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  // Guest Check-In (Full Name & Phone Number) state — stored per table session & sent only to backend Owner Directory
  const [guestNameInput, setGuestNameInput] = useState('');
  const [guestPhoneInput, setGuestPhoneInput] = useState('');
  const [checkingIn, setCheckingIn] = useState(false);
  const [checkInError, setCheckInError] = useState('');
  const [checkedInSession, setCheckedInSession] = useState(null); // { customerId, fullName, sessionId }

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
    setSettledReceipt(null);
    setGuestNameInput('');
    setGuestPhoneInput('');
    setCheckInError('');
    setActiveTab('menu');
    setLoading(true);
    fetchState();
  }, [fetchState]);

  useLiveStream((event, payload) => {
    if (event === 'payment_updated' && payload?.status === 'paid' && String(payload?.tableCode || '').toUpperCase() === tableCode.toUpperCase()) {
      setSettledReceipt((prev) => (prev ? { ...prev, paymentStatus: 'paid', allPaid: true } : prev));
    }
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
  const activeSessionId = state?.table?.active_session_id || 'default';
  const guestStorageKey = `gusto_guest_${String(tableCode || '').toUpperCase()}_${activeSessionId}`;

  // Sync checked-in guest for this table sitting from localStorage
  useEffect(() => {
    if (!state?.table) return;
    try {
      const saved = localStorage.getItem(guestStorageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed?.customerId && parsed?.fullName && parsed?.sessionId === activeSessionId) {
          setCheckedInSession(parsed);
          return;
        }
      }
    } catch {
      // ignore storage errors
    }
    setCheckedInSession(null);
  }, [state?.table, guestStorageKey, activeSessionId]);

  const handleGuestCheckIn = async (e) => {
    e.preventDefault();
    if (checkingIn) return;
    setCheckInError('');
    const cleanName = guestNameInput.trim().replace(/\s+/g, ' ');
    const cleanPhone = guestPhoneInput.trim();
    const nameWords = cleanName ? cleanName.split(' ').filter(Boolean) : [];
    if (!cleanName || /\d/.test(cleanName) || !/^[\p{L}\s]+$/u.test(cleanName)) {
      setCheckInError('Full name must contain letters only (no numbers or symbols).');
      return;
    }
    if (nameWords.length < 2) {
      setCheckInError('Please enter your complete full name (first & last name, not half name).');
      return;
    }
    if (!/^\d{10}$/.test(cleanPhone)) {
      setCheckInError('Mobile number must be exactly 10 digits (numbers only, no characters).');
      return;
    }
    setCheckingIn(true);
    try {
      const res = await apiPost('/api/customers/checkin', {
        tableCode: state.table.code,
        fullName: cleanName,
        phone: cleanPhone,
      });
      const profile = {
        customerId: res.customerId,
        fullName: res.fullName,
        phone: cleanPhone,
        sessionId: res.sessionId || activeSessionId,
      };
      try {
        localStorage.setItem(guestStorageKey, JSON.stringify(profile));
      } catch {
        // ignore storage errors
      }
      setCheckedInSession(profile);
      showToast(`Welcome, ${profile.fullName}!`);
    } catch (err) {
      setCheckInError(err.message || 'Could not save details. Please try again.');
    } finally {
      setCheckingIn(false);
    }
  };

  const geofenceActive =
    settings.geofence_enabled !== '0' &&
    settings.restaurant_lat !== '' &&
    settings.restaurant_lng !== '' &&
    Number.isFinite(Number(settings.restaurant_lat)) &&
    Number.isFinite(Number(settings.restaurant_lng));
  const maxRangeMeters = Math.max(10, Number(settings.geofence_radius_m || 400));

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

  // Re-evaluate cached GPS status immediately if Owner updates restaurant range or coordinates
  useEffect(() => {
    if (!geofenceActive || !geoState.loc) return;
    const dist = Math.round(
      haversineMeters(
        Number(settings.restaurant_lat),
        Number(settings.restaurant_lng),
        geoState.loc.lat,
        geoState.loc.lng
      )
    );
    setGeoState((prev) => {
      if (!prev.loc) return prev;
      if (dist > maxRangeMeters) {
        return {
          ...prev,
          status: 'out_of_range',
          distanceMeters: dist,
          error: `You are ${formatDistance(dist)} away. Orders are allowed only within ${maxRangeMeters}m.`,
        };
      }
      return { ...prev, status: 'ok', distanceMeters: dist, error: '' };
    });
  }, [geofenceActive, geoState.loc, settings.restaurant_lat, settings.restaurant_lng, maxRangeMeters]);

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
    let maxPrep = 10;
    const list = [];
    for (const [idStr, qty] of Object.entries(cart)) {
      if (qty <= 0) continue;
      const item = menu.find((m) => m.id === Number(idStr));
      if (!item || !item.in_stock) continue;
      totalCount += qty;
      totalPrice += Number(item.price) * qty;
      if (Number(item.prep_minutes) > maxPrep) maxPrep = Number(item.prep_minutes);
      list.push({ item, qty });
    }
    const taxRate = Number(settings.tax_rate || 5);
    const taxAmount = Math.round((totalPrice * taxRate) / 100);
    return {
      totalCount,
      totalPrice,
      taxRate,
      taxAmount,
      grandTotal: totalPrice + taxAmount,
      maxPrep,
      list,
    };
  }, [cart, menu, settings.tax_rate]);

  useEffect(() => {
    if (cartSummary.totalCount === 0 && showOrderConfirm) {
      setShowOrderConfirm(false);
    }
  }, [cartSummary.totalCount, showOrderConfirm]);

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
        customerId: checkedInSession?.customerId || null,
        notes: orderNotes,
        customerLocation,
        items: cartSummary.list.map(({ item, qty }) => ({
          menuItemId: item.id,
          quantity: qty,
        })),
      };
      const created = await apiPost('/api/orders', payload);
      if (created.session_id && created.session_id !== activeSessionId && checkedInSession) {
        const nextSessionKey = `gusto_guest_${String(tableCode || '').toUpperCase()}_${created.session_id}`;
        const migratedProfile = {
          customerId: created.customer_id || checkedInSession.customerId,
          fullName: checkedInSession.fullName,
          sessionId: created.session_id,
        };
        try {
          localStorage.setItem(nextSessionKey, JSON.stringify(migratedProfile));
        } catch {
          // ignore
        }
        setCheckedInSession(migratedProfile);
      }
      setCart({});
      setOrderNotes('');
      setSelectedPayMethod(null);
      setPaymentRef('');
      setShowOrderConfirm(false);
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
    const snapshot = {
      orderNumbers: bill.orderNumbers || [],
      items: bill.items || [],
      subtotal: bill.subtotal || 0,
      taxRate: bill.taxRate || Number(settings.tax_rate || 5),
      taxAmount: bill.taxAmount || 0,
      totalAmount: bill.totalAmount || 0,
      paymentMethod: method,
      paymentStatus: method === 'online' ? 'pending_verification' : 'requested_cash',
      allPaid: false,
      paymentRef: ref,
      reviewed: state.reviewed,
      reviewRating: state.review?.rating || rating,
      customerName: checkedInSession?.fullName || '',
      customerPhone: checkedInSession?.phone || '',
    };
    try {
      await apiPost(`/api/tables/${encodeURIComponent(state.table.code)}/pay`, {
        method,
        ref,
      }).then((payRes) => {
        snapshot.billDeliveryStatus = payRes?.customerBillStatus || '';
      });
      setSettledReceipt(snapshot);
      setSelectedPayMethod(null);
      setPaymentRef('');
      await fetchState();
      if (method === 'online') {
        showToast('Online payment submitted! Direct WhatsApp E-Bill triggered.');
      } else if (method === 'cash') {
        showToast('Cash payment requested! Waiter notified — Owner will confirm & send bill.');
      } else {
        showToast('Counter payment selected! Owner will confirm & send bill at reception.');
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
    const targetUrl = resolveGoogleReviewTarget(settings.google_review_url, settings.restaurant_name);
    let googleWin = null;
    if (openGoogle) {
      try {
        googleWin = window.open(targetUrl, '_blank', 'noopener,noreferrer');
      } catch {
        googleWin = null;
      }
    }
    try {
      await apiPost('/api/reviews', {
        tableCode: state.table.code,
        rating,
        tags: selectedTags,
        comment: reviewComment,
        source: 'table',
        clickedGoogle: openGoogle,
      });
      setSettledReceipt((prev) => (prev ? { ...prev, reviewed: true, reviewRating: rating } : prev));
      await fetchState();
      showToast(
        openGoogle && !googleWin
          ? 'Feedback saved! Tap "Open Google Reviews" below.'
          : 'Thank you for your feedback!'
      );
    } catch (e) {
      if (googleWin) {
        try {
          googleWin.close();
        } catch {
          // ignore
        }
      }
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
          <div className="mx-auto mb-3 h-10 w-10 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
          <p className="text-sm text-slate-500">Loading {tableCode} menu...</p>
        </div>
      </div>
    );
  }

  if (error || !state) {
    return (
      <div className="mx-auto max-w-md p-6 text-center">
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-md">
          <h2 className="text-lg font-bold text-slate-900">Table Not Found</h2>
          <p className="mt-2 text-sm text-slate-500">
            {error || 'Please scan a valid QR code on your dining table.'}
          </p>
        </div>
      </div>
    );
  }

  // Ask customer for basic information (Full Name & Phone Number) right after scanning QR
  const needsGuestCheckIn = !settledReceipt && (!checkedInSession || checkedInSession.sessionId !== activeSessionId);
  const displayBill = bill.hasOrders ? bill : settledReceipt || bill;
  const hasReceiptToShow = Boolean(bill.hasOrders || settledReceipt);
  if (needsGuestCheckIn) {
    return (
      <div className="mx-auto flex min-h-[82vh] max-w-md items-center justify-center px-4 py-8">
        <div className="w-full rounded-3xl border border-slate-200 bg-white p-6 shadow-xl shadow-slate-200/70">
          <div className="flex flex-col items-center text-center">
            <img
              src={gustoLogo}
              alt="Gusto Fine Dining & Bistro"
              className="h-16 w-16 rounded-2xl border-2 border-blue-200 object-cover shadow-md"
            />
            <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-[11px] font-bold text-blue-700">
              <span>{state.table.code} · {state.table.label}</span>
              <span>·</span>
              <span>{state.table.zone}</span>
            </div>
            <h1 className="mt-3 text-xl font-extrabold tracking-tight text-slate-900">
              {settings.restaurant_name || 'Gusto Fine Dining & Bistro'}
            </h1>
            <p className="mt-1 text-xs text-slate-500">
              Please enter your basic details to open the live menu and place your order.
            </p>
          </div>

          <form onSubmit={handleGuestCheckIn} className="mt-5 space-y-3.5">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700">
                Full Name <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  required
                  autoComplete="name"
                  placeholder="First & last name (e.g. Rahul Patel)"
                  value={guestNameInput}
                  onChange={(e) => {
                    const lettersOnly = e.target.value.replace(/[^\p{L}\s]/gu, '');
                    setGuestNameInput(lettersOnly);
                    if (checkInError) setCheckInError('');
                  }}
                  className="w-full rounded-2xl border border-slate-200 bg-slate-50 py-3 pl-10 pr-4 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                />
              </div>
              <p className="mt-1 text-[11px] text-slate-400">
                Enter full name (first + last name), letters only, no numbers
              </p>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="block text-xs font-bold text-slate-700">
                  Mobile Number <span className="text-red-500">*</span>
                </label>
                <span
                  className={`font-mono text-[11px] font-bold ${
                    guestPhoneInput.length === 10 ? 'text-emerald-600' : 'text-slate-400'
                  }`}
                >
                  {guestPhoneInput.length}/10 digits
                </span>
              </div>
              <div className="relative">
                <Phone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="tel"
                  required
                  inputMode="numeric"
                  maxLength={10}
                  pattern="[0-9]{10}"
                  autoComplete="tel-national"
                  placeholder="10-digit mobile number (numbers only)"
                  value={guestPhoneInput}
                  onChange={(e) => {
                    const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 10);
                    setGuestPhoneInput(digitsOnly);
                    if (checkInError) setCheckInError('');
                  }}
                  className="w-full rounded-2xl border border-slate-200 bg-slate-50 py-3 pl-10 pr-4 font-mono text-sm tracking-wider text-slate-900 placeholder-slate-400 placeholder:font-sans placeholder:tracking-normal focus:border-blue-500 focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            {checkInError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                {checkInError}
              </div>
            )}

            <button
              type="submit"
              disabled={checkingIn}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-blue-600 py-3.5 text-sm font-extrabold text-white shadow-md shadow-blue-600/20 transition hover:bg-blue-700 disabled:opacity-60"
            >
              <span>{checkingIn ? 'Opening Menu...' : 'Continue to Menu'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="mt-4 flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
            <ShieldCheck className="h-3.5 w-3.5 text-blue-500" />
            <span>Private check-in · Only visible to restaurant management</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md pb-32 pt-3 px-3 sm:px-0">
      {/* Toast Notification */}
      {toast && (
        <div className="pointer-events-none fixed bottom-24 left-1/2 z-50 w-[90%] max-w-sm -translate-x-1/2 rounded-2xl border border-blue-500/30 bg-blue-600/95 px-4 py-2.5 text-center text-xs font-semibold text-white shadow-2xl backdrop-blur-md">
          {toast}
        </div>
      )}

      {/* Restaurant & Table Header Card */}
      <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-md shadow-slate-200/70">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <img
              src={gustoLogo}
              alt="Gusto Fine Dining & Bistro"
              className="h-14 w-14 shrink-0 rounded-2xl border-2 border-blue-200 object-cover shadow-sm"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[10px] font-bold tracking-wide text-blue-700">
                  {state.table.code} · {state.table.label}
                </span>
                <span className="flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                  LIVE
                </span>
              </div>
              <h1 className="mt-1.5 truncate text-lg font-extrabold tracking-tight text-slate-900">
                {settings.restaurant_name || 'Gusto Fine Dining & Bistro'}
              </h1>
              <p className="truncate text-[11px] text-slate-500">
                {settings.tagline || 'Est. 2026 · Scan · Order · Enjoy'} · {state.table.zone}
              </p>
            </div>
          </div>
          <button
            onClick={() => handleCallWaiter('Waiter assistance')}
            className={`flex shrink-0 flex-col items-center justify-center rounded-2xl border px-3 py-2 text-xs font-bold transition ${
              state.pendingWaiterCall
                ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                : 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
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
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : geoState.status === 'out_of_range'
                ? 'border-red-200 bg-red-50 text-red-700'
                : 'border-blue-200 bg-blue-50 text-blue-800'
            }`}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              {geoState.status === 'out_of_range' ? (
                <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-red-600" />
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
                  : `Allow GPS to verify ${maxRangeMeters}m dining range`}
              </span>
            </span>
            <button
              type="button"
              onClick={checkCustomerRange}
              className="flex shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-extrabold text-slate-800 shadow-xs hover:bg-slate-50"
            >
              <RefreshCw className={`h-3 w-3 ${geoState.status === 'checking' ? 'animate-spin' : ''}`} />
              {geoState.status === 'ok' ? 'Re-check' : 'Verify GPS'}
            </button>
          </div>
        )}

        {/* 4 Mobile Section Tabs */}
        <div className="mt-4 grid grid-cols-4 gap-1.5 rounded-2xl bg-slate-100 p-1">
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
                    ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/25'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
                {tab.badge ? (
                  <span
                    className={`absolute right-1.5 top-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-extrabold ${
                      active ? 'bg-white text-blue-700' : 'bg-blue-600 text-white'
                    }`}
                  >
                    {tab.badge}
                  </span>
                ) : null}
                {tab.dot ? (
                  <span className="absolute right-2 top-1.5 h-2 w-2 rounded-full bg-emerald-500" />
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
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search dishes, drinks..."
                className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-10 pr-3 text-sm text-slate-900 placeholder-slate-400 shadow-xs focus:border-blue-500 focus:outline-none"
              />
            </div>
            <button
              onClick={() => setVegOnly((v) => !v)}
              className={`flex shrink-0 items-center gap-1.5 rounded-2xl border px-3 py-2.5 text-xs font-bold shadow-xs transition ${
                vegOnly
                  ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-blue-300'
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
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
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'border border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:text-blue-700'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          {/* Menu Items List */}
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
                      ? 'border-slate-200 bg-slate-50 opacity-55'
                      : selected
                      ? 'border-blue-500 bg-blue-50/60 shadow-md shadow-blue-600/10'
                      : 'border-slate-200 bg-white shadow-xs hover:border-blue-300'
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-2xl">
                      {item.emoji}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          title={item.is_veg ? 'Veg' : 'Non-Veg'}
                          className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${
                            item.is_veg ? 'bg-emerald-500' : 'bg-orange-500'
                          }`}
                        />
                        <h3 className="truncate text-sm font-bold text-slate-900">
                          {item.name}
                        </h3>
                      </div>
                      <p className="mt-0.5 line-clamp-1 text-xs text-slate-500">
                        {item.description}
                      </p>
                      <div className="mt-1 flex items-center gap-2 text-[10px] font-semibold">
                        <span className="text-slate-400">~{item.prep_minutes} min</span>
                        {outOfStock && (
                          <span className="rounded bg-red-50 px-1.5 py-0.5 text-red-600">
                            Out of stock
                          </span>
                        )}
                        {lowStock && (
                          <span className="rounded bg-blue-50 px-1.5 py-0.5 text-blue-700">
                            Only {item.stock_count} left
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Price & Selection Controls */}
                  <div className="flex shrink-0 items-center gap-2.5">
                    <div className="text-right">
                      <div className="text-sm font-extrabold text-slate-900">
                        {formatMoney(item.price, currency)}
                      </div>
                    </div>

                    {outOfStock ? (
                      <button
                        disabled
                        className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-slate-100 text-xs text-slate-400"
                      >
                        —
                      </button>
                    ) : !selected ? (
                      <button
                        onClick={() => updateCart(item.id, 1)}
                        aria-label={`Add ${item.name}`}
                        className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-600 text-white shadow-sm shadow-blue-600/25 transition hover:bg-blue-700 active:scale-95"
                      >
                        <Plus className="h-5 w-5 stroke-[2.6]" />
                      </button>
                    ) : (
                      <div className="flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 p-1">
                        <button
                          onClick={() => updateCart(item.id, -1)}
                          aria-label={`Decrease ${item.name}`}
                          className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-blue-700 shadow-xs hover:bg-blue-100"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="min-w-5 text-center text-xs font-extrabold text-blue-700">
                          {qty}
                        </span>
                        <button
                          onClick={() => updateCart(item.id, 1)}
                          aria-label={`Increase ${item.name}`}
                          className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-600 text-white hover:bg-blue-700"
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
            <div className="rounded-3xl border border-slate-200 bg-white p-7 text-center shadow-sm">
              <ChefHat className="mx-auto h-10 w-10 text-blue-600" />
              <h3 className="mt-3 text-base font-bold text-slate-900">No active orders yet</h3>
              <p className="mt-1 text-xs text-slate-500">
                Pick your dishes from the menu and tap &ldquo;Send order&rdquo; to track live kitchen prep.
              </p>
              <button
                onClick={() => setActiveTab('menu')}
                className="mt-4 rounded-full bg-blue-600 px-5 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-blue-700"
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
                  className="rounded-3xl border border-slate-200 bg-white p-5 shadow-md shadow-slate-200/70"
                >
                  <div className="flex flex-col items-center text-center">
                    <div
                      className={`flex h-12 w-12 items-center justify-center rounded-full ${
                        ord.status === 'preparing'
                          ? 'bg-blue-100 text-blue-600'
                          : 'bg-emerald-600 text-white'
                      }`}
                    >
                      {ord.status === 'preparing' ? (
                        <ChefHat className="h-6 w-6 animate-pulse" />
                      ) : (
                        <Check className="h-6 w-6 stroke-[3]" />
                      )}
                    </div>
                    <h2 className="mt-3 text-xl font-extrabold text-slate-900">{headline}</h2>
                    <p className="mt-0.5 text-xs font-semibold text-slate-500">
                      #{ord.order_number} · {state.table.label}
                    </p>
                  </div>

                  {/* Estimated Wait Time + Progress Bar */}
                  <div className="mt-5 border-t border-slate-200 pt-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500">Estimated wait time</span>
                      <span className="font-extrabold text-blue-600">
                        {ord.status === 'served'
                          ? 'Completed ✓'
                          : ord.status === 'ready'
                          ? 'Ready now!'
                          : `${remainingMin}–${remainingMin + 4} min`}
                      </span>
                    </div>
                    <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          ord.status === 'ready' || ord.status === 'served'
                            ? 'bg-emerald-500'
                            : 'bg-blue-600'
                        }`}
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>

                  {/* 5-Stage Tracker: Place Order -> Received -> Preparing -> Ready -> Served */}
                  <div className="mt-6">
                    <div className="relative flex items-start justify-between">
                      <div className="absolute left-4 right-4 top-3 h-0.5 bg-slate-200" />
                      {ORDER_STEPS.map((st, idx) => {
                        const isCompleted = idx < stepIdx || (idx === stepIdx && (st.key === 'placed' || st.key === 'received' || st.key === 'ready' || st.key === 'served'));
                        const isCurrent = idx === stepIdx && st.key === 'preparing';
                        return (
                          <div key={st.key} className="relative z-10 flex w-1/5 flex-col items-center text-center">
                            <div
                              className={`flex h-6 w-6 items-center justify-center rounded-full border-2 text-[10px] font-bold transition ${
                                isCurrent
                                  ? 'border-blue-600 bg-blue-600 text-white shadow-md shadow-blue-600/30'
                                  : isCompleted
                                  ? 'border-emerald-500 bg-emerald-500 text-white'
                                  : 'border-slate-300 bg-white text-slate-400'
                              }`}
                            >
                              {isCompleted ? '✓' : idx + 1}
                            </div>
                            <span
                              className={`mt-2 text-[10px] font-semibold leading-tight ${
                                isCurrent
                                  ? 'text-blue-700'
                                  : isCompleted
                                  ? 'text-slate-900'
                                  : 'text-slate-400'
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
                  <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                    <div className="mb-2 flex items-center justify-between text-[11px] font-bold text-slate-500">
                      <span>ORDER ITEMS</span>
                      <span className="text-slate-900">{formatMoney(ord.total_amount, currency)}</span>
                    </div>
                    <div className="space-y-1.5 text-xs">
                      {ord.items.map((it) => (
                        <div key={it.id} className="flex justify-between text-slate-800">
                          <span>
                            <span className="font-bold text-blue-600">{it.quantity}×</span> {it.item_name}
                          </span>
                          <span className="text-slate-500">{formatMoney(it.line_total, currency)}</span>
                        </div>
                      ))}
                    </div>
                    {ord.notes && (
                      <div className="mt-2 rounded-xl border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-[11px] font-medium text-blue-800">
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
                className="rounded-2xl border border-slate-200 bg-white py-3 text-xs font-bold text-slate-800 shadow-xs hover:border-blue-400"
              >
                + Order More Items
              </button>
              <button
                onClick={() => setActiveTab('bill')}
                className="rounded-2xl bg-blue-600 py-3 text-xs font-extrabold text-white shadow-sm hover:bg-blue-700"
              >
                View Bill &amp; Pay →
              </button>
            </div>
          )}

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
              onOpenFullPage={() => navigate(`/review/${state.table.code}`)}
            />
          )}
        </div>
      )}

      {/* ================= TAB 3: SERVICES (CALL WAITER + WIFI) ================= */}
      {activeTab === 'services' && (
        <div className="mt-4 space-y-4">
          {/* Call a Waiter Card */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-50 text-2xl">
                  🛎️
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-slate-900">Call a waiter</h2>
                  <p className="text-xs text-slate-500">No more waving hands</p>
                </div>
              </div>
              <button
                onClick={() => handleCallWaiter()}
                disabled={callingWaiter}
                className={`rounded-full px-4 py-2 text-xs font-extrabold transition ${
                  state.pendingWaiterCall
                    ? 'bg-emerald-600 text-white'
                    : 'bg-blue-600 text-white hover:bg-blue-700'
                }`}
              >
                {state.pendingWaiterCall ? 'Sent ✓' : callingWaiter ? 'Sending...' : 'Call Now'}
              </button>
            </div>

            {state.pendingWaiterCall && (
              <div className="mt-3 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-center text-xs font-semibold text-emerald-700">
                Waiter notified · {state.table.label} ({state.pendingWaiterCall.reason})
              </div>
            )}

            <div className="mt-4">
              <p className="mb-2 text-[11px] font-semibold text-slate-500">Quick request:</p>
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
                        ? 'border-blue-500 bg-blue-50 text-blue-700'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-blue-300'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Free WiFi Card */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-50 text-blue-600">
                <Wifi className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-base font-extrabold text-slate-900">Free WiFi</h2>
                <p className="text-xs text-slate-500">
                  Network: <span className="font-semibold text-slate-900">{settings.wifi_ssid || 'Guest_Dining'}</span>
                </p>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 p-2.5 pl-4">
              <div className="text-xs">
                <span className="text-slate-500">Password: </span>
                <span className="font-mono font-bold text-slate-900">
                  {settings.wifi_password || 'welcome2table'}
                </span>
              </div>
              <button
                onClick={() => copyText(settings.wifi_password || 'welcome2table', setWifiCopied)}
                className="flex items-center gap-1 rounded-full bg-blue-600 px-4 py-1.5 text-xs font-extrabold text-white hover:bg-blue-700"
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
              onOpenFullPage={() => navigate(`/review/${state.table.code}`)}
            />
          ) : (
            <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-5 text-center">
              <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600" />
              <p className="mt-2 text-sm font-bold text-slate-900">Thank you for rating us {state.review?.rating}★!</p>
              <a
                href={resolveGoogleReviewTarget(settings.google_review_url, settings.restaurant_name)}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-blue-600 px-4 py-2 text-xs font-extrabold text-white"
              >
                Open Google Reviews <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          )}
        </div>
      )}

      {/* ================= TAB 4: BILL & PAY + REVIEW ================= */}
      {activeTab === 'bill' && (
        <div className="mt-4 space-y-5">
          {!hasReceiptToShow ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-7 text-center shadow-sm">
              <Receipt className="mx-auto h-10 w-10 text-blue-600" />
              <h3 className="mt-3 text-base font-bold text-slate-900">Your bill is empty</h3>
              <p className="mt-1 text-xs text-slate-500">
                Once you place an order, your live itemized bill and Online/Cash payment options appear right here.
              </p>
              <button
                onClick={() => setActiveTab('menu')}
                className="mt-4 rounded-full bg-blue-600 px-5 py-2.5 text-xs font-extrabold text-white"
              >
                Order Food
              </button>
            </div>
          ) : (
            <>
              {/* Receipt Card */}
              <div className="px-2 py-3">
                <div className="receipt-paper receipt-sawtooth-both mx-auto max-w-sm px-6 py-6 shadow-xl shadow-slate-200/80">
                  <div className="text-center">
                    <img
                      src={gustoLogo}
                      alt="Gusto"
                      className="mx-auto mb-2 h-11 w-11 rounded-xl border border-slate-200 object-cover shadow-sm"
                    />
                    <div className="text-xs font-bold uppercase tracking-widest text-slate-500">
                      {settings.restaurant_name}
                    </div>
                    <h2 className="mt-1 text-lg font-extrabold tracking-tight text-slate-900">
                      YOUR BILL
                    </h2>
                    <p className="text-xs font-semibold text-slate-500">
                      {state.table.label} · {(displayBill.orderNumbers || []).join(', ')}
                    </p>
                  </div>

                  <div className="my-4 border-t-2 border-dashed border-slate-200" />

                  <div className="space-y-2.5 text-sm">
                    {(displayBill.items || []).map((it, idx) => (
                      <div key={idx} className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-800">
                          <span className="font-bold text-blue-600">{it.quantity}×</span> {it.item_name}
                        </span>
                        <span className="font-mono font-bold text-slate-900">
                          {Math.round(it.line_total).toLocaleString('en-IN')}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="my-4 border-t-2 border-dashed border-slate-200" />

                  <div className="space-y-1.5 text-xs text-slate-500">
                    <div className="flex justify-between">
                      <span>Subtotal</span>
                      <span className="font-mono font-semibold text-slate-900">
                        {Math.round(displayBill.subtotal).toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Tax ({displayBill.taxRate}%)</span>
                      <span className="font-mono font-semibold text-slate-900">
                        {Math.round(displayBill.taxAmount).toLocaleString('en-IN')}
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-slate-200 pt-3">
                    <span className="text-base font-extrabold tracking-tight text-slate-900">
                      TOTAL
                    </span>
                    <span className="text-xl font-extrabold text-blue-700">
                      {formatMoney(displayBill.totalAmount, currency)}
                    </span>
                  </div>

                  {/* Payment Status Badge on Receipt */}
                  {displayBill.paymentStatus !== 'unpaid' && (
                    <div
                      className={`mt-4 rounded-xl px-3 py-2 text-center text-xs font-extrabold ${
                        displayBill.allPaid
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-blue-50 text-blue-700'
                      }`}
                    >
                      {displayBill.allPaid
                        ? `PAID IN FULL (${String(displayBill.paymentMethod || 'PAID').toUpperCase()}) ✓`
                        : displayBill.paymentStatus === 'pending_verification'
                        ? 'ONLINE PAYMENT SUBMITTED · VERIFYING...'
                        : `CASH / COUNTER REQUESTED · STAFF NOTIFIED`}
                    </div>
                  )}

                  {/* Automatic Direct WhatsApp E-Bill Delivery Status (no manual Send button) */}
                  {(() => {
                    const custPhone =
                      displayBill.customerPhone || checkedInSession?.phone || '';
                    if (!custPhone || displayBill.paymentStatus === 'unpaid') return null;
                    const phoneDisplay = formatWaPhoneDisplay(custPhone);
                    const isCashOrCounter =
                      displayBill.paymentStatus === 'requested_cash' ||
                      displayBill.paymentMethod === 'cash' ||
                      displayBill.paymentMethod === 'counter';
                    if (isCashOrCounter && !displayBill.allPaid) {
                      return (
                        <div className="mt-4 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] font-semibold text-amber-900">
                          <MessageCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                          <span>
                            Cash / Counter selected — Only Owner can confirm cash and send the E-Bill to{' '}
                            <span className="font-extrabold">{phoneDisplay}</span>.
                          </span>
                        </div>
                      );
                    }
                    return (
                      <div className="mt-4 flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-[11px] font-semibold text-emerald-800">
                        <MessageCircle className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                        <span>
                          Direct E-Bill{' '}
                          {displayBill.billDeliveryStatus === 'auto_sent' || displayBill.allPaid
                            ? `sent automatically to your WhatsApp (${phoneDisplay}) ✓`
                            : `queued for your WhatsApp (${phoneDisplay})`}
                          .
                        </span>
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* Payment Mode Buttons: Online / Cash / Counter */}
              {displayBill.allPaid || settledReceipt ? (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-center">
                  <div className="text-xs font-extrabold text-emerald-800">
                    {displayBill.allPaid ? 'This bill is paid in full!' : 'Payment submitted!'}
                  </div>
                  <p className="mt-1 text-[11px] text-emerald-700">
                    Scanning the table QR code again will start a fresh check-in and ordering process.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSettledReceipt(null);
                      setGuestNameInput('');
                      setGuestPhoneInput('');
                      setCheckInError('');
                      setActiveTab('menu');
                    }}
                    className="mt-2.5 rounded-full bg-blue-600 px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-blue-700"
                  >
                    Start Fresh QR Check-In →
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      onClick={() => setSelectedPayMethod('online')}
                      className={`flex items-center justify-center gap-1.5 rounded-full border py-3 text-xs font-bold transition ${
                        selectedPayMethod === 'online'
                          ? 'border-blue-600 bg-blue-600 text-white shadow-sm'
                          : 'border-slate-200 bg-white text-slate-800 hover:border-blue-400'
                      }`}
                    >
                      <CreditCard className={`h-4 w-4 ${selectedPayMethod === 'online' ? 'text-white' : 'text-blue-600'}`} />
                      Online
                    </button>
                    <button
                      onClick={() => {
                        setSelectedPayMethod('cash');
                        handlePay('cash');
                      }}
                      className={`flex items-center justify-center gap-1.5 rounded-full border py-3 text-xs font-bold transition ${
                        selectedPayMethod === 'cash' || bill.paymentMethod === 'cash'
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-700'
                          : 'border-slate-200 bg-white text-slate-800 hover:border-emerald-400'
                      }`}
                    >
                      <Wallet className="h-4 w-4 text-emerald-600" />
                      Cash
                    </button>
                    <button
                      onClick={() => {
                        setSelectedPayMethod('counter');
                        handlePay('counter');
                      }}
                      className={`flex items-center justify-center gap-1.5 rounded-full border py-3 text-xs font-bold transition ${
                        selectedPayMethod === 'counter' || bill.paymentMethod === 'counter'
                          ? 'border-blue-600 bg-blue-50 text-blue-700'
                          : 'border-slate-200 bg-white text-slate-800 hover:border-blue-400'
                      }`}
                    >
                      <Store className="h-4 w-4 text-blue-600" />
                      Counter
                    </button>
                  </div>

                  {/* Owner QR Code Panel when Online is Selected */}
                  {selectedPayMethod === 'online' && (
                    <div className="rounded-3xl border border-blue-200 bg-white p-5 text-center shadow-lg">
                      <div className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-[11px] font-bold text-blue-700">
                        <QrCode className="h-3.5 w-3.5" />
                        Owner Payment QR Code
                      </div>
                      <h3 className="mt-2 text-base font-extrabold text-slate-900">
                        Scan &amp; Pay {formatMoney(bill.totalAmount, currency)}
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Pay with GPay, PhonePe, Paytm, or any UPI app
                      </p>

                      {/* Display Owner Custom QR Image if uploaded, or Dynamic UPI QR */}
                      <div className="mx-auto mt-4 flex w-fit flex-col items-center rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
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
                          <div className="flex h-52 w-52 items-center justify-center text-xs text-slate-400">
                            Generating QR...
                          </div>
                        )}
                      </div>

                      {settings.owner_upi_id && (
                        <div className="mx-auto mt-3 flex max-w-xs items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                          <span className="truncate font-mono text-slate-800">
                            {settings.owner_upi_id}
                          </span>
                          <button
                            onClick={() => copyText(settings.owner_upi_id, setUpiCopied)}
                            className="ml-2 shrink-0 font-bold text-blue-600"
                          >
                            {upiCopied ? 'Copied ✓' : 'Copy UPI'}
                          </button>
                        </div>
                      )}

                      {upiUri && (
                        <a
                          href={upiUri}
                          className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl border border-blue-200 bg-blue-50 py-2.5 text-xs font-bold text-blue-700 hover:bg-blue-100"
                        >
                          Open UPI App Directly <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}

                      <div className="mt-4 space-y-2 border-t border-slate-200 pt-4 text-left">
                        <label className="block text-[11px] font-semibold text-slate-600">
                          Optional UPI Transaction / UTR Last 4 Digits
                        </label>
                        <input
                          type="text"
                          value={paymentRef}
                          onChange={(e) => setPaymentRef(e.target.value)}
                          placeholder="e.g. 4829"
                          className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                        />
                        <button
                          onClick={() => handlePay('online', paymentRef)}
                          disabled={submittingPayment}
                          className="w-full rounded-full bg-emerald-600 py-3 text-xs font-extrabold text-white shadow-md transition hover:bg-emerald-700"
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

              {/* Post-meal Google Review Card ("How was your meal?") */}
              {!(settledReceipt ? settledReceipt.reviewed : state.reviewed) ? (
                <ReviewCard
                  rating={rating}
                  setRating={setRating}
                  selectedTags={selectedTags}
                  toggleReviewTag={toggleReviewTag}
                  reviewComment={reviewComment}
                  setReviewComment={setReviewComment}
                  submitting={submittingReview}
                  onSubmit={handleSubmitReview}
                  onOpenFullPage={() => navigate(`/review/${state.table.code}`)}
                />
              ) : (
                <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-5 text-center">
                  <Sparkles className="mx-auto h-7 w-7 text-blue-600" />
                  <h3 className="mt-2 text-sm font-extrabold text-slate-900">
                    Thank you for your {settledReceipt ? settledReceipt.reviewRating : state.review?.rating}-Star review!
                  </h3>
                  <a
                    href={resolveGoogleReviewTarget(settings.google_review_url, settings.restaurant_name)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-3 inline-flex items-center gap-2 rounded-full bg-blue-600 px-5 py-2.5 text-xs font-extrabold text-white"
                  >
                    Review us on Google <ArrowRight className="h-3.5 w-3.5" />
                  </a>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Sticky Bottom Cart Bar */}
      {activeTab === 'menu' && cartSummary.totalCount > 0 && !showOrderConfirm && (
        <div className="fixed bottom-3 left-1/2 z-40 w-[94%] max-w-md -translate-x-1/2">
          <div
            className={`flex items-center justify-between rounded-full p-1.5 pl-5 shadow-2xl ${
              geofenceActive && geoState.status === 'out_of_range'
                ? 'bg-red-600 text-white'
                : 'bg-blue-600 text-white shadow-blue-900/25'
            }`}
          >
            <div className="text-sm font-extrabold text-white">
              {cartSummary.totalCount} {cartSummary.totalCount === 1 ? 'item' : 'items'} ·{' '}
              {formatMoney(cartSummary.totalPrice, currency)}
            </div>
            <button
              type="button"
              onClick={() => setShowOrderConfirm(true)}
              disabled={geofenceActive && geoState.status === 'out_of_range'}
              className="flex items-center gap-1.5 rounded-full bg-white px-5 py-2.5 text-xs font-extrabold text-blue-700 shadow-sm transition hover:bg-blue-50 active:scale-95 disabled:opacity-60"
            >
              {geofenceActive && geoState.status === 'out_of_range'
                ? `Outside ${maxRangeMeters}m`
                : 'Review & Order'}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Order Confirmation Summary Modal (Shows all selected items & bill before placing order) */}
      {showOrderConfirm && cartSummary.totalCount > 0 && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/60 p-3 backdrop-blur-xs sm:items-center">
          <div className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-blue-50/70 px-5 py-4">
              <div>
                <div className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-white px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-blue-700">
                  <span>{state.table.code} · {state.table.label}</span>
                  {checkedInSession?.fullName && <span>· {checkedInSession.fullName}</span>}
                </div>
                <h3 className="mt-1.5 text-lg font-extrabold text-slate-900">
                  Confirm Your Order
                </h3>
                <p className="text-xs text-slate-500">
                  Please check your selected dishes and total before sending to the kitchen.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOrderConfirm(false)}
                aria-label="Close order confirmation"
                className="rounded-full border border-slate-200 bg-white p-1.5 text-slate-500 hover:text-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Selected Items Review List */}
            <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
              <div className="space-y-2.5">
                {cartSummary.list.map(({ item, qty }) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span className="text-xl">{item.emoji}</span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              item.is_veg ? 'bg-emerald-500' : 'bg-red-500'
                            }`}
                          />
                          <span className="truncate text-sm font-bold text-slate-900">
                            {item.name}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {formatMoney(item.price, currency)} × {qty}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <div className="flex items-center gap-1 rounded-full border border-slate-200 bg-white p-0.5">
                        <button
                          type="button"
                          onClick={() => updateCart(item.id, -1)}
                          className="flex h-6 w-6 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="min-w-5 text-center text-xs font-extrabold text-slate-900">
                          {qty}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateCart(item.id, 1)}
                          className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-600 text-white"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                      <span className="min-w-16 text-right font-mono text-xs font-extrabold text-slate-900">
                        {formatMoney(Number(item.price) * qty, currency)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Kitchen Note */}
              <div>
                <label className="mb-1 block text-[11px] font-bold text-slate-600">
                  Kitchen Note (Optional)
                </label>
                <input
                  type="text"
                  value={orderNotes}
                  onChange={(e) => setOrderNotes(e.target.value)}
                  placeholder="e.g. less spicy, extra chutney, no onion..."
                  className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                />
              </div>

              {/* Bill Summary Breakdown */}
              <div className="rounded-2xl border border-blue-200 bg-blue-50/60 p-3.5 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Items Subtotal ({cartSummary.totalCount} items)</span>
                  <span className="font-mono font-bold text-slate-900">
                    {formatMoney(cartSummary.totalPrice, currency)}
                  </span>
                </div>
                <div className="mt-1 flex justify-between text-slate-600">
                  <span>GST / Tax ({cartSummary.taxRate}%)</span>
                  <span className="font-mono font-bold text-slate-900">
                    {formatMoney(cartSummary.taxAmount, currency)}
                  </span>
                </div>
                <div className="mt-1 flex justify-between text-slate-600">
                  <span>Estimated Prep Time</span>
                  <span className="font-bold text-blue-700">~{cartSummary.maxPrep}–{cartSummary.maxPrep + 5} min</span>
                </div>
                <div className="mt-2.5 flex items-center justify-between border-t border-blue-200 pt-2.5">
                  <span className="text-sm font-extrabold text-slate-900">Total Payable</span>
                  <span className="text-lg font-black text-blue-700">
                    {formatMoney(cartSummary.grandTotal, currency)}
                  </span>
                </div>
              </div>
            </div>

            {/* Footer Confirm Buttons */}
            <div className="flex items-center gap-2.5 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
              <button
                type="button"
                onClick={() => setShowOrderConfirm(false)}
                disabled={placingOrder}
                className="flex-1 rounded-full border border-slate-200 bg-white py-3 text-xs font-extrabold text-slate-700 hover:bg-slate-100"
              >
                ← Edit Menu
              </button>
              <button
                type="button"
                onClick={handlePlaceOrder}
                disabled={placingOrder || (geofenceActive && geoState.status === 'out_of_range')}
                className="flex flex-[1.5] items-center justify-center gap-1.5 rounded-full bg-blue-600 py-3 text-xs font-extrabold text-white shadow-md shadow-blue-600/20 hover:bg-blue-700 disabled:opacity-60"
              >
                <CheckCircle2 className="h-4 w-4" />
                {placingOrder ? 'Sending Order...' : 'Confirm & Place Order'}
              </button>
            </div>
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
  onOpenFullPage,
}) {
  return (
    <div className="rounded-3xl border border-slate-200 bg-white p-5 text-center shadow-md">
      <div className="inline-block rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-blue-700">
        Post-Meal Feedback
      </div>
      <h3 className="mt-2 text-lg font-extrabold text-slate-900">How was your meal?</h3>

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
                  ? 'fill-amber-400 text-amber-400'
                  : 'fill-transparent text-slate-300'
              }`}
            />
          </button>
        ))}
      </div>

      <div className="mt-3 inline-block rounded-full border border-blue-200 bg-blue-50 px-4 py-1 text-xs font-bold text-blue-700">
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
                  ? 'border-blue-500 bg-blue-50 text-blue-700'
                  : 'border-slate-200 bg-slate-50 text-slate-600'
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
        className="mt-3 w-full rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
      />

      {/* Google Review Pill Button */}
      <button
        type="button"
        disabled={submitting}
        onClick={() => onSubmit(true)}
        className="mt-3 flex w-full items-center justify-between rounded-full bg-blue-600 px-4 py-3 text-sm font-extrabold text-white shadow-md shadow-blue-600/20 transition hover:bg-blue-700 active:scale-[0.99]"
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
        className="mt-2 text-xs font-semibold text-slate-500 underline-offset-2 hover:text-blue-600 hover:underline"
      >
        Submit feedback directly
      </button>
      {onOpenFullPage && (
        <div className="mt-2.5 border-t border-slate-100 pt-2.5">
          <button
            type="button"
            onClick={onOpenFullPage}
            className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:underline"
          >
            Open Full Google Review Page <ExternalLink className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>
  );
}
