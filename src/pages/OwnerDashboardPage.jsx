import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  MapPin,
  MessageCircle,
  Phone,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Save,
  Search,
  Settings,
  ShieldCheck,
  Star,
  Store,
  Trash2,
  TrendingUp,
  Upload,
  Users,
  Utensils,
  X,
} from 'lucide-react';
import {
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  buildTableQrUrl,
  formatMoney,
  getCachedRuntimeMode,
  getConfiguredApiBase,
  setConfiguredApiBase,
  useLiveStream,
} from '../utils/api';
import { getBrowserLocation } from '../utils/geo';
import {
  buildReviewPageUrl,
  isPlaceholderGoogleUrl,
  resolveGoogleReviewTarget,
} from '../utils/reviewUrl';
import { playChime } from '../utils/sound';
import { downloadDailySalesInvoicePdf } from '../utils/invoicePdf.mjs';
import { parseLocationInput } from '../utils/locationParser.mjs';
import { formatWaPhoneDisplay } from '../utils/customerBill.mjs';
import QrImage, { downloadQrPng } from '../components/QrImage';
import gustoLogo from '../assets/gusto-logo.jpg';

const TABS = [
  { id: 'overview', label: 'Overview & WhatsApp' },
  { id: 'customers', label: 'Customer Details' },
  { id: 'menu', label: 'Live Menu & Stock' },
  { id: 'tables', label: 'Tables & QR Codes' },
  { id: 'orders', label: 'Orders & Reviews' },
  { id: 'settings', label: 'Payment QR & Settings' },
];

const CUSTOMER_ARCHIVE_KEY = 'gusto_owner_customers_archive_v1';
const SIX_MONTHS_MS = 180 * 86400000;

function custSignature(c) {
  return `${String(c?.phone || '').replace(/[^\d]/g, '').slice(-10)}::${String(c?.session_id || String(c?.created_at || '').slice(0, 19))}`;
}

export default function OwnerDashboardPage({ navigate }) {
  const [tab, setTab] = useState('overview');
  const [overview, setOverview] = useState(null);
  const [menu, setMenu] = useState([]);
  const [tables, setTables] = useState([]);
  const [orders, setOrders] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerTableFilter, setCustomerTableFilter] = useState('ALL');
  const [customerPeriodDays, setCustomerPeriodDays] = useState('180');
  const archiveSyncedRef = useRef(false);
  const settingsDirtyRef = useRef(false);
  const [settingsForm, setSettingsForm] = useState({});

  const updateSettingField = (key, value) => {
    settingsDirtyRef.current = true;
    setSettingsForm((s) => ({ ...s, [key]: value }));
  };
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState('');
  const [copiedReport, setCopiedReport] = useState(false);
  const [showDailyInvoice, setShowDailyInvoice] = useState(false);
  const [apiBaseInput, setApiBaseInput] = useState(getConfiguredApiBase);
  const [capturingGps, setCapturingGps] = useState(false);
  const [locationQuery, setLocationQuery] = useState('');
  const [resolvingLocation, setResolvingLocation] = useState(false);
  const [locationMatches, setLocationMatches] = useState([]);
  const [readyCustomerBill, setReadyCustomerBill] = useState(null);
  const [sendingBillId, setSendingBillId] = useState(null);
  const [testingWaApi, setTestingWaApi] = useState(false);
  const [reviewQrTable, setReviewQrTable] = useState('GENERAL');
  const [copiedReviewUrl, setCopiedReviewUrl] = useState(false);

  // New Menu Item form
  const [newDish, setNewDish] = useState({
    name: '',
    description: '',
    category: 'Mains & Curries',
    price: '',
    emoji: '🍲',
    is_veg: true,
    prep_minutes: '15',
    stock_count: '20',
  });

  // New Table form
  const [newTable, setNewTable] = useState({
    code: '',
    label: '',
    seats: '4',
    zone: 'Main Hall',
  });

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  const loadAll = useCallback(async () => {
    try {
      const [ov, mn, tb, ords, custs] = await Promise.all([
        apiGet('/api/owner/overview'),
        apiGet('/api/menu'),
        apiGet('/api/tables'),
        apiGet('/api/orders?scope=today'),
        apiGet('/api/owner/customers?days=180'),
      ]);
      setOverview(ov);
      setMenu(mn);
      setTables(tb);
      setOrders(ords);
      if (!settingsDirtyRef.current) {
        setSettingsForm(ov.settings || {});
      }

      // Keep 6-month (180-day) Owner-device backup archive & auto-restore missing rows if server restarted
      let nextCustomers = Array.isArray(custs) ? custs : [];
      try {
        const cutoff = Date.now() - SIX_MONTHS_MS;
        const rawArch = localStorage.getItem(CUSTOMER_ARCHIVE_KEY);
        const archived = (rawArch ? JSON.parse(rawArch) : []).filter(
          (c) => Date.parse(c?.last_visited_at || c?.created_at || '') >= cutoff
        );

        if (!archiveSyncedRef.current && archived.length > 0) {
          archiveSyncedRef.current = true;
          const serverSigs = new Set(nextCustomers.map(custSignature));
          const missingFromServer = archived.filter((a) => !serverSigs.has(custSignature(a)));
          if (missingFromServer.length > 0) {
            await apiPost('/api/owner/customers/import', { customers: missingFromServer });
            nextCustomers = await apiGet('/api/owner/customers?days=180');
          }
        }

        const mergedMap = new Map();
        for (const item of [...archived, ...nextCustomers]) {
          if (Date.parse(item?.last_visited_at || item?.created_at || '') < cutoff) continue;
          const sig = custSignature(item);
          const prev = mergedMap.get(sig);
          if (!prev || Date.parse(item.last_visited_at) >= Date.parse(prev.last_visited_at)) {
            mergedMap.set(sig, item);
          }
        }
        const mergedList = Array.from(mergedMap.values()).sort(
          (a, b) => Date.parse(b.last_visited_at) - Date.parse(a.last_visited_at)
        );
        localStorage.setItem(CUSTOMER_ARCHIVE_KEY, JSON.stringify(mergedList));
      } catch {
        // ignore storage quota errors
      }
      setCustomers(nextCustomers);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useLiveStream((event) => {
    if (event === 'order_created' || event === 'waiter_call') {
      playChime(event === 'waiter_call' ? 'waiter' : 'order');
    }
    loadAll();
  });

  const handleToggleStock = async (item) => {
    await apiPatch(`/api/menu/${item.id}`, { in_stock: item.in_stock ? 0 : 1 });
    await loadAll();
    showToast(`${item.name} marked ${item.in_stock ? 'Out of stock' : 'In stock'}`);
  };

  const handleStockAdjust = async (item, delta) => {
    const nextCount = Math.max(0, Number(item.stock_count) + delta);
    await apiPatch(`/api/menu/${item.id}`, {
      stock_count: nextCount,
      in_stock: nextCount === 0 ? 0 : 1,
    });
    await loadAll();
  };

  const handlePriceUpdate = async (item, newPrice) => {
    const parsed = Number(newPrice);
    if (!parsed || parsed <= 0 || parsed === item.price) return;
    await apiPatch(`/api/menu/${item.id}`, { price: parsed });
    await loadAll();
    showToast(`Updated ${item.name} price`);
  };

  const handleAddDish = async (e) => {
    e.preventDefault();
    if (!newDish.name.trim() || !newDish.price) return;
    try {
      await apiPost('/api/menu', {
        ...newDish,
        price: Number(newDish.price),
        prep_minutes: Number(newDish.prep_minutes) || 15,
        stock_count: Number(newDish.stock_count) || 20,
        is_veg: newDish.is_veg ? 1 : 0,
      });
      setNewDish({
        name: '',
        description: '',
        category: 'Mains & Curries',
        price: '',
        emoji: '🍲',
        is_veg: true,
        prep_minutes: '15',
        stock_count: '20',
      });
      await loadAll();
      showToast('New menu item added live!');
    } catch (err) {
      showToast(err.message);
    }
  };

  const handleDeleteDish = async (item) => {
    await apiDelete(`/api/menu/${item.id}`);
    await loadAll();
    showToast(`Removed ${item.name}`);
  };

  const handleAddTable = async (e) => {
    e.preventDefault();
    if (!newTable.code.trim()) return;
    try {
      await apiPost('/api/tables', {
        code: newTable.code,
        label: newTable.label || undefined,
        seats: Number(newTable.seats) || 4,
        zone: newTable.zone || 'Main Hall',
      });
      setNewTable({ code: '', label: '', seats: '4', zone: 'Main Hall' });
      await loadAll();
      showToast('Table & Unique QR Code created!');
    } catch (err) {
      showToast(err.message);
    }
  };

  const handleDeleteTable = async (code) => {
    await apiDelete(`/api/tables/${encodeURIComponent(code)}`);
    await loadAll();
    showToast(`Table ${code} removed`);
  };

  const handleClearTable = async (code) => {
    await apiPost(`/api/tables/${encodeURIComponent(code)}/clear`, {});
    await loadAll();
    showToast(`${code} cleared & ready for next guests`);
  };

  const handleConfirmPayment = async (code) => {
    try {
      const res = await apiPost(`/api/tables/${encodeURIComponent(code)}/confirm-payment`, {});
      await loadAll();
      if (res?.customerPhone) {
        setReadyCustomerBill({
          tableCode: code,
          customerName: res.customerName || 'Guest',
          customerPhone: res.customerPhone || '',
          totalAmount: res.totalPaid || 0,
          deliveryStatus: res.deliveryStatus || 'api_not_configured',
          deliveryDetail: res.deliveryDetail || '',
          autoSendConfigured: Boolean(res.autoSendConfigured),
          billText: res.customerBillText || '',
          whatsappUrl: res.customerBillWhatsappUrl || '',
        });
        if (res.deliveryStatus === 'auto_sent') {
          showToast(`Payment confirmed! E-Bill auto-sent to ${res.customerName || res.customerPhone} ✓`);
        } else {
          showToast(`Payment confirmed for ${code}. Configure Auto-Send API in Settings for zero-click WhatsApp.`);
        }
      } else {
        showToast(`Payment confirmed for ${code}`);
      }
    } catch (err) {
      showToast(err.message || 'Could not confirm payment');
    }
  };

  const handleSendCustomerBill = async (cust) => {
    if (sendingBillId) return;
    setSendingBillId(cust.id);
    try {
      const res = await apiPost(`/api/owner/customers/${cust.id}/send-bill`, {});
      await loadAll();
      setReadyCustomerBill({
        tableCode: res.tableCode || cust.table_code,
        customerName: res.customerName || cust.full_name,
        customerPhone: res.customerPhone || cust.phone,
        totalAmount: res.totalAmount ?? cust.total_spent,
        deliveryStatus: res.deliveryStatus || 'api_not_configured',
        deliveryDetail: res.deliveryDetail || '',
        autoSendConfigured: Boolean(res.autoSendConfigured),
        billText: res.billText || '',
        whatsappUrl: res.whatsappUrl || '',
      });
      if (res.deliveryStatus === 'auto_sent') {
        showToast(`E-Bill auto-sent to ${cust.full_name} (${formatWaPhoneDisplay(cust.phone)}) ✓`);
      } else {
        showToast(res.deliveryDetail || 'Auto-Send API not configured — check Payment QR & Settings.');
      }
    } catch (err) {
      showToast(err.message || 'Could not send customer bill');
    } finally {
      setSendingBillId(null);
    }
  };

  const handleTestWhatsAppApi = async () => {
    if (testingWaApi) return;
    setTestingWaApi(true);
    try {
      const payload = {
        ...settingsForm,
        geofence_radius_m: String(Math.max(10, Math.round(Number(settingsForm.geofence_radius_m) || 400))),
      };
      await apiPatch('/api/settings', payload);
      settingsDirtyRef.current = false;
      const testRes = await apiPost('/api/owner/test-whatsapp-api', {});
      await loadAll();
      showToast(`✅ ${testRes.detail || 'WhatsApp Auto-Send API test succeeded!'}`);
    } catch (err) {
      showToast(err.message || 'WhatsApp API test failed');
    } finally {
      setTestingWaApi(false);
    }
  };

  const handleAttendWaiter = async (id) => {
    await apiPatch(`/api/waiter-calls/${id}/attend`, {});
    await loadAll();
  };

  const handleSendDailyReport = async (openWhatsApp = true) => {
    const res = await apiPost('/api/owner/send-daily-report', {});
    await loadAll();
    showToast('Daily sales report generated & logged!');
    if (openWhatsApp && res.whatsappUrl) {
      window.open(res.whatsappUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    try {
      setConfiguredApiBase(apiBaseInput);
      const rawRadius = Number(settingsForm.geofence_radius_m);
      const cleanRadius =
        Number.isFinite(rawRadius) && rawRadius >= 10
          ? String(Math.round(rawRadius))
          : '400';
      const payload = {
        ...settingsForm,
        geofence_radius_m: cleanRadius,
        restaurant_address: String(settingsForm.restaurant_address ?? '').trim(),
        restaurant_lat: String(settingsForm.restaurant_lat ?? '').trim(),
        restaurant_lng: String(settingsForm.restaurant_lng ?? '').trim(),
      };
      await apiPatch('/api/settings', payload);
      settingsDirtyRef.current = false;
      setLocationMatches([]);
      await loadAll();
      showToast(`Settings saved live! Range: ${cleanRadius}m`);
    } catch (err) {
      showToast(err.message || 'Could not save settings');
    }
  };

  const handleSaveGeofence = async () => {
    try {
      const rawRadius = Number(settingsForm.geofence_radius_m);
      if (!Number.isFinite(rawRadius) || rawRadius < 10) {
        showToast('Please enter a valid range of at least 10 meters.');
        return;
      }
      const latStr = String(settingsForm.restaurant_lat ?? '').trim();
      const lngStr = String(settingsForm.restaurant_lng ?? '').trim();
      const enabled = settingsForm.geofence_enabled !== '0' ? '1' : '0';
      if (
        enabled === '1' &&
        (!latStr ||
          !lngStr ||
          !Number.isFinite(Number(latStr)) ||
          !Number.isFinite(Number(lngStr)))
      ) {
        showToast('Enter valid restaurant Latitude & Longitude or search location above.');
        return;
      }
      const cleanRadius = String(Math.round(rawRadius));
      const payload = {
        geofence_enabled: enabled,
        geofence_radius_m: cleanRadius,
        restaurant_address: String(settingsForm.restaurant_address ?? '').trim(),
        restaurant_lat: latStr,
        restaurant_lng: lngStr,
      };
      await apiPatch('/api/settings', payload);
      settingsDirtyRef.current = false;
      setLocationMatches([]);
      await loadAll();
      showToast(
        payload.geofence_enabled === '1'
          ? `Restaurant location & ${cleanRadius}m range saved!`
          : 'Range lock disabled!'
      );
    } catch (err) {
      showToast(err.message || 'Could not update location & range');
    }
  };

  const applyLocationMatch = (match) => {
    settingsDirtyRef.current = true;
    setSettingsForm((s) => ({
      ...s,
      geofence_enabled: '1',
      restaurant_lat: match.lat,
      restaurant_lng: match.lng,
      restaurant_address: match.label || s.restaurant_address || '',
    }));
    setLocationMatches([]);
    showToast('Location applied! Click "Save Location & Range" to confirm.');
  };

  const handleResolveLocation = async () => {
    const q = locationQuery.trim();
    if (!q) {
      showToast('Paste a Google/Bing Maps link, area name, or lat, lng coordinates.');
      return;
    }
    const localHit = parseLocationInput(q);
    if (localHit) {
      applyLocationMatch(localHit);
      return;
    }
    setResolvingLocation(true);
    setLocationMatches([]);
    try {
      const res = await apiPost('/api/owner/resolve-location', { input: q });
      if (res?.resolved) {
        applyLocationMatch(res.resolved);
      } else if (Array.isArray(res?.results) && res.results.length === 1) {
        applyLocationMatch(res.results[0]);
      } else if (Array.isArray(res?.results) && res.results.length > 0) {
        setLocationMatches(res.results);
        showToast('Select your exact restaurant location from the list below.');
      } else {
        showToast('Location not found. Try pasting a Google Maps URL or lat, lng.');
      }
    } catch (err) {
      showToast(err.message || 'Could not resolve location');
    } finally {
      setResolvingLocation(false);
    }
  };

  const handleSetCurrentLocation = async () => {
    if (capturingGps) return;
    setCapturingGps(true);
    try {
      const loc = await getBrowserLocation();
      const rawRadius = Number(settingsForm.geofence_radius_m);
      const cleanRadius =
        Number.isFinite(rawRadius) && rawRadius >= 10 ? String(Math.round(rawRadius)) : '400';
      const next = {
        ...settingsForm,
        geofence_enabled: '1',
        geofence_radius_m: cleanRadius,
        restaurant_lat: String(loc.lat.toFixed(6)),
        restaurant_lng: String(loc.lng.toFixed(6)),
      };
      setSettingsForm(next);
      await apiPatch('/api/settings', {
        geofence_enabled: '1',
        geofence_radius_m: next.geofence_radius_m,
        restaurant_lat: next.restaurant_lat,
        restaurant_lng: next.restaurant_lng,
      });
      settingsDirtyRef.current = false;
      await loadAll();
      showToast(`Restaurant GPS set! Orders locked within ${next.geofence_radius_m}m.`);
    } catch (err) {
      showToast(err.message || 'Could not capture GPS location');
    } finally {
      setCapturingGps(false);
    }
  };

  const handleQrImageUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1.8 * 1024 * 1024) {
      showToast('Please select an image smaller than 1.8 MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setSettingsForm((prev) => ({ ...prev, owner_qr_image: reader.result }));
    };
    reader.readAsDataURL(file);
  };

  if (loading || !overview) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-16 text-center text-sm text-slate-500">
        Loading Owner Dashboard...
      </div>
    );
  }

  const { kpis, sales, pendingWaiterCalls, whatsappLogs, recentReviews } = overview;
  const currency = settingsForm.currency || overview.settings?.currency || 'Rs';
  const maxDaySales = Math.max(1, ...sales.sevenDaySales.map((d) => d.total));
  const pendingPaymentTables = tables.filter((t) => t.hasPendingPay);

  return (
    <div className="mx-auto max-w-7xl overflow-x-hidden px-3 py-4 sm:px-4 sm:py-6">
      {toast && (
        <div className="no-print pointer-events-none fixed bottom-4 left-1/2 z-50 w-[90%] max-w-sm -translate-x-1/2 rounded-2xl border border-emerald-200 bg-emerald-600 px-4 py-2.5 text-center text-xs font-bold text-white shadow-xl backdrop-blur-md sm:bottom-auto sm:left-auto sm:right-4 sm:top-16 sm:w-auto sm:translate-x-0">
          {toast}
        </div>
      )}

      {/* Owner Header */}
      <div className="no-print rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:rounded-3xl sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <img
              src={gustoLogo}
              alt="Gusto"
              className="h-12 w-12 shrink-0 rounded-2xl border border-blue-200 object-cover shadow-md sm:h-14 sm:w-14"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-blue-700 sm:px-3 sm:text-[11px]">
                  07 · OWNER COMMAND CENTER
                </div>
                <button
                  onClick={loadAll}
                  className="flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:border-blue-300 sm:hidden"
                >
                  <RefreshCw className="h-3 w-3" /> Sync
                </button>
              </div>
              <h1 className="mt-2 text-xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
                Owner dashboard{' '}
                <span className="block text-sm font-bold text-blue-600 sm:inline sm:text-3xl sm:font-extrabold">
                  · You run it from one screen.
                </span>
              </h1>
            </div>
          </div>

          <div className="hidden items-center gap-2.5 sm:flex">
            <button
              onClick={loadAll}
              className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700 hover:border-blue-300 hover:bg-blue-50"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
            <div className="flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-extrabold text-emerald-700">
              <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
              LIVE
            </div>
          </div>
        </div>

        {/* Sub-Navigation Pills (wrap cleanly on mobile so all 5 tabs are visible) */}
        <div className="mt-3.5 flex flex-wrap gap-1.5 sm:mt-4 sm:gap-2">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-full px-3 py-1.5 text-[11px] font-bold transition sm:px-4 sm:py-2 sm:text-xs ${
                tab === t.id
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'border border-slate-200 bg-slate-50 text-slate-600 hover:border-blue-300 hover:text-blue-600'
              }`}
            >
              {t.label}
              {t.id === 'customers' && customers.length > 0 && (
                <span
                  className={`ml-1.5 inline-flex items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-extrabold ${
                    tab === t.id ? 'bg-white text-blue-700' : 'bg-blue-100 text-blue-700'
                  }`}
                >
                  {customers.length}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Customer Direct WhatsApp Auto-Send Status Banner */}
      {readyCustomerBill && (() => {
        const autoSent = readyCustomerBill.deliveryStatus === 'auto_sent';
        return (
          <div
            className={`no-print mt-4 rounded-2xl border p-4 shadow-sm ${
              autoSent ? 'border-emerald-300 bg-emerald-50' : 'border-amber-300 bg-amber-50'
            }`}
          >
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div className="flex items-start gap-3">
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-xs ${
                    autoSent ? 'bg-[#25D366]' : 'bg-amber-500'
                  }`}
                >
                  <MessageCircle className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <div className={`text-xs font-extrabold ${autoSent ? 'text-emerald-900' : 'text-amber-900'}`}>
                    {autoSent
                      ? `E-Bill Auto-Sent to ${readyCustomerBill.customerName} (${formatWaPhoneDisplay(readyCustomerBill.customerPhone)}) ✓`
                      : `Bill Ready · ${readyCustomerBill.customerName} (${formatWaPhoneDisplay(readyCustomerBill.customerPhone)})`}
                  </div>
                  <div className={`mt-0.5 text-[11px] ${autoSent ? 'text-emerald-800' : 'text-amber-800'}`}>
                    {autoSent
                      ? `Table ${readyCustomerBill.tableCode} · Total ${formatMoney(readyCustomerBill.totalAmount, currency)} delivered directly via WhatsApp API.`
                      : readyCustomerBill.deliveryDetail ||
                        'Add Meta Cloud API / UltraMsg / Webhook in Settings for zero-click sending.'}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!autoSent && (
                  <button
                    type="button"
                    onClick={() => {
                      setTab('settings');
                      setReadyCustomerBill(null);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full bg-blue-600 px-3.5 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-blue-700"
                  >
                    <Settings className="h-3.5 w-3.5" /> Setup Auto-Send API
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setReadyCustomerBill((prev) =>
                      prev ? { ...prev, showPreview: !prev.showPreview } : prev
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
                >
                  <FileText className="h-3.5 w-3.5" />
                  {readyCustomerBill.showPreview ? 'Hide Receipt' : 'View E-Receipt'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(readyCustomerBill.billText).catch(() => {});
                    showToast('Customer E-Bill copied!');
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
                >
                  <Copy className="h-3.5 w-3.5" /> Copy
                </button>
                <button
                  type="button"
                  onClick={() => setReadyCustomerBill(null)}
                  aria-label="Dismiss customer bill banner"
                  className="rounded-full border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            {readyCustomerBill.showPreview && readyCustomerBill.billText && (
              <pre className="mt-3 max-h-80 overflow-auto rounded-xl border border-slate-200 bg-white p-3.5 font-mono text-[11px] leading-relaxed text-slate-900 shadow-inner">
                {readyCustomerBill.billText}
              </pre>
            )}
          </div>
        );
      })()}

      {/* Live Action Alerts: Waiter Calls + Payment Verification */}
      {(pendingWaiterCalls.length > 0 || pendingPaymentTables.length > 0) && (
        <div className="no-print mt-5 grid grid-cols-1 gap-3 lg:grid-cols-2">
          {pendingWaiterCalls.length > 0 && (
            <div className="rounded-2xl border border-blue-200 bg-blue-50/90 p-4 shadow-sm">
              <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-blue-700">
                <BellRing className="h-4 w-4 animate-bounce" />
                Live Waiter Calls ({pendingWaiterCalls.length})
              </div>
              <div className="mt-2.5 space-y-2">
                {pendingWaiterCalls.map((call) => (
                  <div
                    key={call.id}
                    className="flex flex-col gap-2 rounded-xl border border-blue-100 bg-white px-3 py-2.5 text-xs shadow-xs sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <span className="font-extrabold text-slate-900">{call.table_code}</span>
                      <span className="mx-2 text-slate-400">·</span>
                      <span className="text-slate-700">{call.reason}</span>
                    </div>
                    <button
                      onClick={() => handleAttendWaiter(call.id)}
                      className="w-full shrink-0 rounded-full bg-emerald-600 px-3 py-1.5 font-extrabold text-white hover:bg-emerald-700 sm:w-auto sm:py-1"
                    >
                      Mark Attended ✓
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {pendingPaymentTables.length > 0 && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/90 p-4 shadow-sm">
              <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-emerald-700">
                <CheckCircle2 className="h-4 w-4" />
                Pending Bill Confirmations ({pendingPaymentTables.length})
              </div>
              <div className="mt-2.5 space-y-2">
                {pendingPaymentTables.map((tb) => (
                  <div
                    key={tb.code}
                    className="flex flex-col gap-2 rounded-xl border border-emerald-100 bg-white px-3 py-2.5 text-xs shadow-xs sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <span className="font-extrabold text-slate-900">{tb.label}</span>
                      <span className="mx-2 text-slate-400">·</span>
                      <span className="font-bold text-blue-600">
                        {formatMoney(tb.unpaidTotal, currency)}
                      </span>
                      <span className="ml-2 uppercase text-slate-500">
                        ({tb.paymentMethod || 'bill'})
                      </span>
                    </div>
                    <button
                      onClick={() => handleConfirmPayment(tb.code)}
                      className="w-full shrink-0 rounded-full bg-emerald-600 px-3 py-1.5 font-extrabold text-white hover:bg-emerald-700 sm:w-auto sm:py-1"
                    >
                      Confirm Paid ✓
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================= TAB 1: OVERVIEW & WHATSAPP ================= */}
      {tab === 'overview' && (
        <div className={`mt-6 space-y-6 ${showDailyInvoice ? 'no-print' : ''}`}>
          {getCachedRuntimeMode() === 'static' && (
            <div className="flex flex-col justify-between gap-2 rounded-2xl border border-blue-200 bg-blue-50 p-4 text-xs shadow-sm sm:flex-row sm:items-center">
              <div className="text-slate-700">
                <span className="font-extrabold text-blue-700">Static Browser Mode (GitHub Pages):</span>{' '}
                Cross-device Phone ↔ Kitchen live tracking requires a live backend server (e.g. Render).
              </div>
              <button
                type="button"
                onClick={() => setTab('settings')}
                className="shrink-0 rounded-full bg-blue-600 px-3.5 py-1.5 font-extrabold text-white hover:bg-blue-700"
              >
                Connect Backend URL →
              </button>
            </div>
          )}

          {(!settingsForm.restaurant_lat || !settingsForm.restaurant_lng) && (
            <div className="flex flex-col justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50 p-4 shadow-sm sm:flex-row sm:items-center">
              <div className="flex items-start gap-3">
                <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-blue-600" />
                <div>
                  <div className="text-xs font-extrabold text-slate-900">
                    Activate 400m Order Range Lock (Geofencing)
                  </div>
                  <div className="text-[11px] text-slate-600">
                    Set your restaurant&apos;s GPS coordinates so customers outside 400m cannot place orders.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={handleSetCurrentLocation}
                disabled={capturingGps}
                className="w-full shrink-0 rounded-full bg-blue-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-blue-700 sm:w-auto"
              >
                {capturingGps ? 'Capturing GPS...' : '📍 Set My Restaurant Location'}
              </button>
            </div>
          )}

          {/* Signature 4 KPI Cards */}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:rounded-3xl sm:p-5">
              <div className="text-2xl font-black text-blue-600 sm:text-4xl">{kpis.ordersToday}</div>
              <div className="mt-1 text-xs font-semibold text-slate-500 sm:mt-2 sm:text-sm">Orders today</div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:rounded-3xl sm:p-5">
              <div className="text-2xl font-black text-slate-900 sm:text-4xl">{kpis.tablesBusy}</div>
              <div className="mt-1 text-xs font-semibold text-slate-500 sm:mt-2 sm:text-sm">Tables busy</div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:rounded-3xl sm:p-5">
              <div className="text-2xl font-black text-slate-900 sm:text-4xl">{kpis.staffOnShift}</div>
              <div className="mt-1 text-xs font-semibold text-slate-500 sm:mt-2 sm:text-sm">Staff on shift</div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:rounded-3xl sm:p-5">
              <div className="text-2xl font-black text-slate-900 sm:text-4xl">{kpis.menuItemsCount}</div>
              <div className="mt-1 text-xs font-semibold text-slate-500 sm:mt-2 sm:text-sm">Menu items</div>
            </div>
          </div>

          {/* Revenue Breakdown Strip */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-4">
            <div className="col-span-2 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:col-span-1 sm:p-4">
              <div className="text-[11px] font-semibold text-slate-500 sm:text-xs">Today&apos;s Total Sales</div>
              <div className="mt-1 text-xl font-black text-emerald-600 sm:text-2xl">
                {formatMoney(kpis.todayRevenue, currency)}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:p-4">
              <div className="text-[11px] font-semibold text-slate-500 sm:text-xs">Online / Cash Paid</div>
              <div className="mt-1 text-sm font-extrabold text-slate-900 sm:text-lg">
                {formatMoney(kpis.onlineRevenue, currency)}{' '}
                <span className="text-xs text-slate-400">/</span>{' '}
                {formatMoney(kpis.cashRevenue, currency)}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:p-4">
              <div className="text-[11px] font-semibold text-slate-500 sm:text-xs">Avg Order Value</div>
              <div className="mt-1 text-lg font-black text-blue-600 sm:text-2xl">
                {formatMoney(kpis.avgOrder, currency)}
              </div>
            </div>
          </div>

          {/* Customer Details Quick Access Card */}
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50/70 p-4 shadow-sm sm:flex-row sm:items-center">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
                <Users className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-extrabold text-slate-900">Customer Details</span>
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-extrabold text-blue-700 ring-1 ring-blue-200">
                    {customers.length} {customers.length === 1 ? 'guest' : 'guests'}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-xs text-slate-600">
                  {customers.length > 0
                    ? `Latest: ${customers
                        .slice(0, 2)
                        .map((c) => `${c.full_name} (${c.phone} · ${c.table_code})`)
                        .join(' | ')}`
                    : 'Names & phone numbers entered by guests on QR scan appear here (Owner only).'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setTab('customers')}
              className="w-full shrink-0 rounded-full bg-blue-600 px-4 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-blue-700 sm:w-auto"
            >
              View Customer Details →
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-2">
            {/* WhatsApp Alerts & Daily Sales Report */}
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:rounded-3xl sm:p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <h2 className="text-base font-extrabold text-slate-900">WhatsApp alerts</h2>
                  <p className="truncate text-xs text-slate-500">
                    Live orders, stock &amp; daily report → {settingsForm.owner_whatsapp}
                  </p>
                </div>
                <button
                  onClick={() => handleSendDailyReport(true)}
                  className="flex w-full shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#25D366] px-4 py-2.5 text-xs font-extrabold text-white shadow-md transition hover:bg-[#1EBE5D] sm:w-auto sm:py-2"
                >
                  <MessageCircle className="h-4 w-4" />
                  Send Daily Report
                </button>
              </div>

              {/* Daily Sales Report Card with 7-day chart */}
              <div className="mt-4 rounded-2xl border border-blue-200 bg-blue-50/50 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
                      <TrendingUp className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="text-sm font-extrabold text-slate-900">Daily sales report</div>
                      <div className="text-xs text-slate-500">
                        {kpis.ordersToday} orders today · Ready for WhatsApp
                      </div>
                    </div>
                  </div>
                  <div className="text-right text-lg font-black text-blue-600">
                    {formatMoney(kpis.todayRevenue, currency)}
                  </div>
                </div>

                {/* 7-day bar chart */}
                <div className="mt-4 grid grid-cols-7 items-end gap-2 pt-2">
                  {sales.sevenDaySales.map((day) => {
                    const heightPct = day.total > 0 ? Math.max(22, Math.round((day.total / maxDaySales) * 100)) : 16;
                    return (
                      <div key={day.date} className="flex flex-col items-center gap-1">
                        <div className="flex h-14 w-full items-end">
                          <div
                            title={`${day.label}: ${formatMoney(day.total, currency)} (${day.orders} orders)`}
                            className={`w-full rounded-md transition-all ${
                              day.isToday ? 'bg-blue-600' : 'bg-slate-200'
                            }`}
                            style={{ height: `${heightPct}%` }}
                          />
                        </div>
                        <span className="text-[10px] font-semibold text-slate-500">{day.label}</span>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-blue-100 pt-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(sales.dailyReportText).catch(() => {});
                        setCopiedReport(true);
                        setTimeout(() => setCopiedReport(false), 2000);
                      }}
                      className="flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-slate-900"
                    >
                      {copiedReport ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedReport ? 'Copied Text' : 'Copy Text'}
                    </button>
                    <a
                      href={sales.whatsappUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-bold text-emerald-600 hover:underline"
                    >
                      Open WhatsApp <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowDailyInvoice(true)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-white px-3 py-1.5 text-xs font-extrabold text-blue-700 shadow-xs hover:bg-blue-50"
                    >
                      <FileText className="h-3.5 w-3.5" /> Invoice Page
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        downloadDailySalesInvoicePdf({ settings: settingsForm, sales, orders });
                        showToast('Daily Sales Invoice PDF downloaded!');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full bg-blue-600 px-3 py-1.5 text-xs font-extrabold text-white shadow-xs hover:bg-blue-700"
                    >
                      <Download className="h-3.5 w-3.5" /> PDF
                    </button>
                  </div>
                </div>
              </div>

              {/* Live Alert Feed */}
              <div className="mt-4 space-y-2.5 lg:max-h-72 lg:overflow-y-auto lg:pr-1">
                {whatsappLogs.map((log) => (
                  <div
                    key={log.id}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
                        <MessageCircle className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-xs font-extrabold text-slate-900">{log.title}</span>
                          {log.event_type === 'customer_bill' && (
                            <span
                              className={`rounded-full px-2 py-0.5 text-[9px] font-extrabold uppercase ${
                                log.delivery_status === 'auto_sent'
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : log.delivery_status === 'api_error'
                                  ? 'bg-red-100 text-red-700'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {log.delivery_status === 'auto_sent'
                                ? 'Auto-Sent ✓'
                                : log.delivery_status === 'api_error'
                                ? 'API Error'
                                : 'Setup API'}
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[11px] text-slate-500">{log.subtitle}</div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {log.amount_text && (
                        <span
                          className={`text-xs font-extrabold ${
                            log.event_type === 'low_stock' ? 'text-amber-600' : 'text-emerald-600'
                          }`}
                        >
                          {log.amount_text}
                        </span>
                      )}
                      <a
                        href={
                          log.whatsapp_url ||
                          `https://wa.me/${String(settingsForm.owner_whatsapp || '').replace(/[^\d]/g, '')}?text=${encodeURIComponent(log.message_body)}`
                        }
                        target="_blank"
                        rel="noreferrer"
                        title={log.event_type === 'customer_bill' ? 'Send E-Bill to Customer WhatsApp' : 'Send this alert on WhatsApp'}
                        className="rounded-full border border-slate-200 bg-white p-1.5 text-emerald-600 hover:border-emerald-300"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Quick Menu & Stock Control Preview */}
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:rounded-3xl sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-base font-extrabold text-slate-900">Menu &amp; stock control</h2>
                  <p className="text-xs text-slate-500">
                    Instant live toggle syncs with customer menus
                  </p>
                </div>
                <button
                  onClick={() => setTab('menu')}
                  className="shrink-0 text-xs font-bold text-blue-600 hover:underline"
                >
                  Manage All →
                </button>
              </div>

              <div className="mt-4 space-y-2.5 lg:max-h-[430px] lg:overflow-y-auto lg:pr-1">
                {menu.slice(0, 8).map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="text-2xl">{item.emoji}</span>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-slate-900">{item.name}</div>
                        <div className="flex items-center gap-2 text-xs">
                          <span
                            className={`font-semibold ${
                              item.in_stock ? 'text-emerald-600' : 'text-red-600'
                            }`}
                          >
                            {item.in_stock ? 'In stock' : 'Out of stock'}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span
                            className={
                              item.stock_count <= Number(settingsForm.low_stock_threshold || 5)
                                ? 'font-bold text-amber-600'
                                : 'text-slate-500'
                            }
                          >
                            {item.stock_count} left
                          </span>
                        </div>
                      </div>
                    </div>

                    <button
                      onClick={() => handleToggleStock(item)}
                      aria-label={`Toggle stock for ${item.name}`}
                      className={`relative h-7 w-13 shrink-0 rounded-full transition-colors ${
                        item.in_stock ? 'bg-emerald-500' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow-sm transition-all ${
                          item.in_stock ? 'left-7' : 'left-1'
                        }`}
                      />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 2: LIVE MENU & STOCK CONTROL ================= */}
      {tab === 'menu' && (
        <div className="mt-6 space-y-6">
          {/* Add New Dish Form */}
          <form
            onSubmit={handleAddDish}
            className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
              <Plus className="h-4 w-4 text-blue-600" /> Add New Menu Item (Updates Customer Menu Live)
            </h2>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <input
                type="text"
                required
                placeholder="Dish name (e.g. Paneer Tikka)"
                value={newDish.name}
                onChange={(e) => setNewDish((d) => ({ ...d, name: e.target.value }))}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
              />
              <input
                type="text"
                placeholder="Short description"
                value={newDish.description}
                onChange={(e) => setNewDish((d) => ({ ...d, description: e.target.value }))}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
              />
              <input
                type="text"
                placeholder="Category (e.g. Starters)"
                value={newDish.category}
                onChange={(e) => setNewDish((d) => ({ ...d, category: e.target.value }))}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
              />
              <div className="flex gap-2">
                <input
                  type="number"
                  required
                  min="1"
                  placeholder={`Price (${currency})`}
                  value={newDish.price}
                  onChange={(e) => setNewDish((d) => ({ ...d, price: e.target.value }))}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                />
                <input
                  type="text"
                  placeholder="Emoji"
                  value={newDish.emoji}
                  onChange={(e) => setNewDish((d) => ({ ...d, emoji: e.target.value }))}
                  className="w-16 rounded-xl border border-slate-200 bg-slate-50 px-2 py-2 text-center text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <input
                type="number"
                min="1"
                placeholder="Prep min"
                value={newDish.prep_minutes}
                onChange={(e) => setNewDish((d) => ({ ...d, prep_minutes: e.target.value }))}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              />
              <input
                type="number"
                min="0"
                placeholder="Initial Stock Qty"
                value={newDish.stock_count}
                onChange={(e) => setNewDish((d) => ({ ...d, stock_count: e.target.value }))}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              />
              <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800">
                <input
                  type="checkbox"
                  checked={newDish.is_veg}
                  onChange={(e) => setNewDish((d) => ({ ...d, is_veg: e.target.checked }))}
                  className="accent-emerald-600"
                />
                Pure Veg Item
              </label>
              <button
                type="submit"
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-blue-700"
              >
                + Add Dish to Live Menu
              </button>
            </div>
          </form>

          {/* Menu Inventory Table */}
          <div className="space-y-2.5">
            {menu.map((item) => {
              const low = item.stock_count <= Number(settingsForm.low_stock_threshold || 5);
              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-4"
                >
                  <div className="flex items-center justify-between gap-3 sm:flex-1">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xl sm:h-11 sm:w-11 sm:text-2xl">
                        {item.emoji}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                              item.is_veg ? 'bg-emerald-500' : 'bg-red-500'
                            }`}
                          />
                          <span className="truncate text-sm font-extrabold text-slate-900">{item.name}</span>
                          <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
                            {item.category}
                          </span>
                        </div>
                        <p className="mt-0.5 line-clamp-1 text-xs text-slate-500">{item.description}</p>
                      </div>
                    </div>

                    {/* In Stock Switch visible top-right on mobile */}
                    <button
                      onClick={() => handleToggleStock(item)}
                      aria-label={`Toggle stock for ${item.name}`}
                      className={`relative h-7 w-13 shrink-0 rounded-full transition-colors sm:hidden ${
                        item.in_stock ? 'bg-emerald-500' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow-sm transition-all ${
                          item.in_stock ? 'left-7' : 'left-1'
                        }`}
                      />
                    </button>
                  </div>

                  {/* Bottom controls row on mobile, inline on desktop */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-100 pt-2.5 sm:border-0 sm:pt-0">
                    {/* Price Editor */}
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-slate-500">{currency}</span>
                      <input
                        type="number"
                        defaultValue={item.price}
                        onBlur={(e) => handlePriceUpdate(item, e.target.value)}
                        className="w-20 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-bold text-slate-900 focus:border-blue-500 focus:outline-none"
                      />
                    </div>

                    {/* Stock Counter Controls */}
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-xs font-bold ${
                          item.stock_count === 0
                            ? 'text-red-600'
                            : low
                            ? 'text-amber-600'
                            : 'text-slate-500'
                        }`}
                      >
                        {low && <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />}
                        Stock:
                      </span>
                      <button
                        onClick={() => handleStockAdjust(item, -1)}
                        className="h-7 w-7 rounded-lg border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 hover:border-blue-400"
                      >
                        -
                      </button>
                      <span className="min-w-7 text-center font-mono text-xs font-extrabold text-slate-900">
                        {item.stock_count}
                      </span>
                      <button
                        onClick={() => handleStockAdjust(item, 1)}
                        className="h-7 w-7 rounded-lg border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 hover:border-blue-400"
                      >
                        +
                      </button>
                    </div>

                    {/* In Stock Switch (desktop) + Delete */}
                    <div className="flex items-center gap-2.5">
                      <button
                        onClick={() => handleToggleStock(item)}
                        aria-label={`Toggle stock for ${item.name}`}
                        className={`relative hidden h-7 w-13 rounded-full transition-colors sm:block ${
                          item.in_stock ? 'bg-emerald-500' : 'bg-slate-300'
                        }`}
                      >
                        <span
                          className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow-sm transition-all ${
                            item.in_stock ? 'left-7' : 'left-1'
                          }`}
                        />
                      </button>
                      <button
                        onClick={() => handleDeleteDish(item)}
                        title="Delete item"
                        className="rounded-xl border border-slate-200 p-2 text-slate-400 hover:border-red-300 hover:text-red-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ================= TAB 3: TABLES & UNIQUE QR CODES ================= */}
      {tab === 'tables' && (
        <div className="mt-6 space-y-6">
          <div className="no-print flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:rounded-3xl sm:p-5">
            <form onSubmit={handleAddTable} className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
              <input
                type="text"
                required
                placeholder="Code (e.g. T09)"
                value={newTable.code}
                onChange={(e) => setNewTable((t) => ({ ...t, code: e.target.value }))}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none sm:w-28"
              />
              <input
                type="text"
                placeholder="Label (Table 09)"
                value={newTable.label}
                onChange={(e) => setNewTable((t) => ({ ...t, label: e.target.value }))}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none sm:w-36"
              />
              <input
                type="text"
                placeholder="Zone (Patio)"
                value={newTable.zone}
                onChange={(e) => setNewTable((t) => ({ ...t, zone: e.target.value }))}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none sm:w-32"
              />
              <button
                type="submit"
                className="w-full rounded-xl bg-blue-600 px-4 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-blue-700 sm:w-auto"
              >
                + Add Table QR
              </button>
            </form>

            <button
              onClick={() => window.print()}
              className="flex w-full items-center justify-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs font-bold text-blue-700 hover:bg-blue-100 sm:w-auto sm:py-2"
            >
              <Printer className="h-4 w-4" /> Print All Table QR Cards
            </button>
          </div>

          {/* Permanent Google Review Page QR Standee Card */}
          {(() => {
            const googleReviewLink = settingsForm.google_review_url || overview?.settings?.google_review_url || '';
            const permanentReviewUrl = buildReviewPageUrl({
              tableCode: reviewQrTable === 'GENERAL' ? '' : reviewQrTable,
              googleReviewUrl: googleReviewLink,
            });
            return (
              <div className="rounded-3xl border border-blue-200 bg-gradient-to-br from-blue-50/80 via-white to-amber-50/50 p-5 shadow-sm">
                <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="max-w-xl space-y-2.5">
                    <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-emerald-700">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      Permanent Live · Google Review QR Standee
                    </div>
                    <h3 className="text-lg font-black text-slate-900">
                      Dedicated Google Review Page QR
                    </h3>
                    <p className="text-xs leading-relaxed text-slate-600">
                      Place this QR on your reception desk, bill folders, or table tents. Scanning opens your dedicated 5-star Google Review portal directly.
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <select
                        value={reviewQrTable}
                        onChange={(e) => setReviewQrTable(e.target.value)}
                        className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 focus:border-blue-500 focus:outline-none"
                      >
                        <option value="GENERAL">Counter / Reception Standee (All Tables)</option>
                        {tables.map((t) => (
                          <option key={t.code} value={t.code}>
                            {t.code} · {t.label} Review QR
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => navigate(reviewQrTable === 'GENERAL' ? '/review' : `/review/${reviewQrTable}`)}
                        className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-blue-700"
                      >
                        <Star className="h-3.5 w-3.5 fill-amber-300 text-amber-300" /> Open Review Page
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(permanentReviewUrl);
                          setCopiedReviewUrl(true);
                          setTimeout(() => setCopiedReviewUrl(false), 2000);
                          showToast('Permanent Google Review link copied!');
                        }}
                        className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:border-blue-300"
                      >
                        {copiedReviewUrl ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedReviewUrl ? 'Copied' : 'Copy Live URL'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          downloadQrPng(
                            permanentReviewUrl,
                            reviewQrTable === 'GENERAL'
                              ? 'Google-Review-QR.png'
                              : `Google-Review-QR-${reviewQrTable}.png`
                          )
                        }
                        className="flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-bold text-blue-700 hover:bg-blue-100"
                      >
                        <Download className="h-3.5 w-3.5" /> PNG QR
                      </button>
                    </div>
                    <div className="truncate font-mono text-[10px] text-slate-500">
                      {permanentReviewUrl}
                    </div>
                  </div>

                  <div className="mx-auto shrink-0 rounded-2xl border border-slate-200 bg-white p-3 text-center shadow-sm sm:mx-0">
                    <QrImage
                      value={permanentReviewUrl}
                      alt="Permanent Google Review QR"
                      className="h-36 w-36"
                    />
                    <div className="mt-1.5 text-[10px] font-extrabold uppercase tracking-wider text-blue-700">
                      Scan to Review ★
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {tables.map((t) => (
              <div
                key={t.code}
                className="flex flex-col justify-between rounded-3xl border border-slate-200 bg-white p-4 text-center shadow-sm"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-extrabold text-blue-700">
                      {t.code}
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                        t.allPaid
                          ? 'border border-emerald-200 bg-emerald-50 text-emerald-700'
                          : t.activeOrdersCount > 0
                          ? 'border border-blue-200 bg-blue-50 text-blue-700'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {t.allPaid ? 'Paid' : t.latestStatus}
                    </span>
                  </div>

                  <h3 className="mt-2 text-base font-extrabold text-slate-900">{t.label}</h3>
                  <p className="text-[11px] text-slate-500">
                    {t.zone} · {t.seats} seats
                  </p>

                  {/* Scannable Unique Table QR Code */}
                  <div className="mx-auto mt-3 w-fit rounded-2xl border border-slate-200 bg-white p-2.5 shadow-sm">
                    <QrImage
                      value={buildTableQrUrl(t.code, t.qrUrl)}
                      alt={`QR code for ${t.label}`}
                      className="h-36 w-36"
                    />
                  </div>
                  <div className="mt-2 truncate font-mono text-[10px] text-slate-500">
                    {buildTableQrUrl(t.code, t.qrUrl)}
                  </div>
                </div>

                {/* Live Table Session Summary & Controls */}
                <div className="no-print mt-3 space-y-2 border-t border-slate-200 pt-3">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-500">Session Bill</span>
                    <span className="font-extrabold text-slate-900">
                      {formatMoney(t.totalSessionBill, currency)}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      onClick={() => navigate(`/table/${t.code}`)}
                      className="flex items-center justify-center gap-1 rounded-xl bg-blue-600 py-2 text-[11px] font-extrabold text-white hover:bg-blue-700"
                    >
                      <Utensils className="h-3 w-3" /> Open Menu
                    </button>
                    <button
                      onClick={() =>
                        downloadQrPng(
                          buildTableQrUrl(t.code, t.qrUrl),
                          `QR-${t.code}.png`
                        )
                      }
                      className="flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 py-2 text-[11px] font-bold text-slate-700 hover:border-blue-300"
                    >
                      <Download className="h-3 w-3" /> PNG QR
                    </button>
                  </div>

                  {t.hasPendingPay && (
                    <button
                      onClick={() => handleConfirmPayment(t.code)}
                      className="w-full rounded-xl bg-emerald-600 py-1.5 text-[11px] font-extrabold text-white hover:bg-emerald-700"
                    >
                      Confirm Bill Paid ✓
                    </button>
                  )}

                  <div className="flex gap-1.5">
                    <button
                      onClick={() => handleClearTable(t.code)}
                      className="flex-1 rounded-xl border border-slate-200 bg-slate-50 py-1.5 text-[11px] font-bold text-slate-700 hover:border-emerald-400"
                    >
                      Reset / Next Guest
                    </button>
                    <button
                      onClick={() => handleDeleteTable(t.code)}
                      title="Delete table"
                      className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-slate-400 hover:border-red-300 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ================= TAB 4: ORDERS & GUEST REVIEWS ================= */}
      {tab === 'orders' && (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="space-y-3 lg:col-span-2">
            <h2 className="text-base font-extrabold text-slate-900">Recent Orders Today</h2>
            {orders.map((ord) => (
              <div
                key={ord.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-black text-slate-900">#{ord.order_number}</span>
                    <span className="rounded-md bg-blue-50 px-2 py-0.5 text-xs font-bold text-blue-700">
                      {ord.table_code}
                    </span>
                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold uppercase text-emerald-700">
                      {ord.status}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                      {ord.payment_status}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    {ord.items.map((i) => `${i.quantity}× ${i.item_name}`).join(', ')}
                  </p>
                </div>
                <div className="text-right">
                  <div className="text-sm font-black text-slate-900">
                    {formatMoney(ord.total_amount, currency)}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {new Date(ord.created_at).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-extrabold text-slate-900">Guest Reviews</h2>
              <button
                type="button"
                onClick={() => navigate('/review')}
                className="text-xs font-bold text-blue-600 hover:underline"
              >
                Open Live Review Page →
              </button>
            </div>
            {recentReviews.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 text-center text-xs text-slate-500 shadow-sm">
                No guest reviews submitted yet today.
              </div>
            ) : (
              recentReviews.map((rev) => (
                <div
                  key={rev.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-md bg-blue-50 px-2 py-0.5 text-xs font-bold text-blue-700">
                        {rev.table_code}
                      </span>
                      {rev.reviewer_name && (
                        <span className="text-xs font-extrabold text-slate-900">
                          {rev.reviewer_name}
                        </span>
                      )}
                      {rev.source === 'review_page' && (
                        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700">
                          Review Page
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-0.5">
                      {Array.from({ length: rev.rating }).map((_, i) => (
                        <Star key={i} className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                      ))}
                    </div>
                  </div>
                  {rev.tags?.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {rev.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                  {rev.comment && (
                    <p className="mt-2 text-xs text-slate-600">&ldquo;{rev.comment}&rdquo;</p>
                  )}
                  {rev.clicked_google ? (
                    <div className="mt-2 text-[10px] font-bold text-emerald-600">
                      ✓ Clicked Google Review Link
                    </div>
                  ) : null}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ================= TAB: CUSTOMER DETAILS (OWNER ONLY · 6-MONTH RETENTION) ================= */}
      {tab === 'customers' && (() => {
        const periodDaysNum = Number(customerPeriodDays || 180);
        const periodCutoffMs = Date.now() - periodDaysNum * 86400000;
        const filteredCustomers = customers.filter((c) => {
          const visitMs = Date.parse(c.last_visited_at || c.created_at || '');
          if (Number.isFinite(visitMs) && visitMs < periodCutoffMs) return false;
          if (customerTableFilter !== 'ALL' && c.table_code !== customerTableFilter) return false;
          if (!customerSearch.trim()) return true;
          const q = customerSearch.toLowerCase();
          return (
            String(c.full_name || '').toLowerCase().includes(q) ||
            String(c.phone || '').toLowerCase().includes(q) ||
            String(c.table_code || '').toLowerCase().includes(q)
          );
        });
        const repeatGuests = filteredCustomers.filter((c) => c.total_visits > 1).length;
        const totalGuestRevenue = filteredCustomers.reduce((s, c) => s + Number(c.total_spent || 0), 0);

        const exportCustomersCsv = () => {
          const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
          const header = ['Full Name', 'Phone Number', 'Table', 'Visits', 'Orders', 'Total Spent', 'Last Visit', 'Saved Until (6M)'];
          const rows = filteredCustomers.map((c) => [
            c.full_name,
            c.phone,
            c.table_code,
            c.total_visits,
            c.orders_count,
            c.total_spent,
            c.last_visited_at,
            c.retained_until || '',
          ]);
          const csv = [header, ...rows].map((r) => r.map(esc).join(',')).join('\n');
          const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `gusto-customers-6months-${new Date().toISOString().slice(0, 10)}.csv`;
          a.click();
          URL.revokeObjectURL(url);
        };

        const exportBackupJson = () => {
          const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), retentionDays: 180, customers }, null, 2)], {
            type: 'application/json',
          });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `gusto-customers-backup-6m-${new Date().toISOString().slice(0, 10)}.json`;
          a.click();
          URL.revokeObjectURL(url);
          showToast('6-Month Customer JSON backup downloaded!');
        };

        const handleImportJsonBackup = (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = async () => {
            try {
              const parsed = JSON.parse(String(reader.result || '{}'));
              const list = Array.isArray(parsed) ? parsed : parsed.customers || [];
              const res = await apiPost('/api/owner/customers/import', { customers: list });
              await loadAll();
              showToast(`Restored ${res.imported} customer record(s) from backup!`);
            } catch {
              showToast('Could not read customer backup JSON file.');
            }
          };
          reader.readAsText(file);
          e.target.value = '';
        };

        return (
          <div className="mt-6 space-y-5">
            {/* Filter & Export Header */}
            <div className="flex flex-col gap-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-5">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
                    <Users className="h-4 w-4 text-blue-600" /> Customer Details Directory
                  </h2>
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-700">
                    <ShieldCheck className="h-3 w-3" /> 6 Months (180 Days) Saved
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  Private guest names &amp; phone numbers retained for 6 months (visible to Owner only · auto-backed up)
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={exportCustomersCsv}
                  disabled={filteredCustomers.length === 0}
                  className="flex items-center justify-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-extrabold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" /> Export CSV
                </button>
                <button
                  type="button"
                  onClick={exportBackupJson}
                  disabled={customers.length === 0}
                  className="flex items-center justify-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700 hover:border-blue-300 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" /> Backup JSON
                </button>
                <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:border-blue-300">
                  <Upload className="h-3.5 w-3.5" /> Restore
                  <input type="file" accept=".json,application/json" onChange={handleImportJsonBackup} className="hidden" />
                </label>
              </div>
            </div>

            {/* 6-Month Period Selector Pills */}
            <div className="flex flex-wrap items-center gap-2">
              {[
                { id: '180', label: 'Last 6 Months (180d)' },
                { id: '30', label: 'Last 30 Days' },
                { id: '7', label: 'Last 7 Days' },
                { id: '1', label: 'Today' },
              ].map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setCustomerPeriodDays(p.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                    customerPeriodDays === p.id
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'border border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:text-blue-600'
                  }`}
                >
                  <Clock className="h-3 w-3" />
                  {p.label}
                </button>
              ))}
            </div>

            {/* Summary KPIs */}
            <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
              <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:p-4">
                <div className="text-xl font-black text-blue-600 sm:text-3xl">{filteredCustomers.length}</div>
                <div className="mt-0.5 text-[11px] font-semibold text-slate-500 sm:text-xs">Customers ({periodDaysNum}d)</div>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:p-4">
                <div className="text-xl font-black text-slate-900 sm:text-3xl">{repeatGuests}</div>
                <div className="mt-0.5 text-[11px] font-semibold text-slate-500 sm:text-xs">Repeat Visits</div>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:p-4">
                <div className="text-xl font-black text-emerald-600 sm:text-3xl">
                  {formatMoney(totalGuestRevenue, currency)}
                </div>
                <div className="mt-0.5 text-[11px] font-semibold text-slate-500 sm:text-xs">Guest Revenue</div>
              </div>
            </div>

            {/* Search & Table Filter */}
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search by customer name, phone number or table..."
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-xs font-medium text-slate-900 placeholder-slate-400 shadow-xs focus:border-blue-500 focus:outline-none"
                />
              </div>
              <select
                value={customerTableFilter}
                onChange={(e) => setCustomerTableFilter(e.target.value)}
                className="rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-700 shadow-xs focus:border-blue-500 focus:outline-none"
              >
                <option value="ALL">All Tables</option>
                {tables.map((t) => (
                  <option key={t.code} value={t.code}>
                    {t.code} · {t.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Empty State or Customer Table / Mobile Cards */}
            {filteredCustomers.length === 0 ? (
              <div className="rounded-3xl border border-slate-200 bg-white p-10 text-center shadow-sm">
                <Users className="mx-auto h-8 w-8 text-blue-400" />
                <div className="mt-2 text-sm font-extrabold text-slate-900">
                  No customer details recorded yet
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  When a guest scans any Table QR code and enters their Full Name &amp; Phone Number, their details appear here in real time.
                </p>
              </div>
            ) : (
              <>
                {/* Desktop Table */}
                <div className="hidden overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm md:block">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="px-5 py-3.5">Customer Name</th>
                          <th className="px-4 py-3.5">Phone Number</th>
                          <th className="px-4 py-3.5">Table</th>
                          <th className="px-4 py-3.5">Orders &amp; Spend</th>
                          <th className="px-4 py-3.5">Check-In Time</th>
                          <th className="px-5 py-3.5 text-right">Quick Contact</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredCustomers.map((c) => {
                          const waDigits = String(c.phone || '').replace(/[^\d]/g, '');
                          const initial = String(c.full_name || '?').trim().charAt(0).toUpperCase();
                          return (
                            <tr key={c.id} className="transition hover:bg-blue-50/40">
                              <td className="px-5 py-3.5">
                                <div className="flex items-center gap-3">
                                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xs font-black text-blue-700">
                                    {initial}
                                  </div>
                                  <div>
                                    <div className="flex items-center gap-2 font-extrabold text-slate-900">
                                      <span>{c.full_name}</span>
                                      {c.is_active_session && (
                                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200">
                                          Seated
                                        </span>
                                      )}
                                      {c.total_visits > 1 && (
                                        <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700">
                                          {c.total_visits}× visits
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-slate-400">ID #{c.id}</div>
                                  </div>
                                </div>
                              </td>
                              <td className="px-4 py-3.5 font-mono text-xs font-bold text-slate-800">
                                {c.phone}
                              </td>
                              <td className="px-4 py-3.5">
                                <span className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-extrabold text-blue-700">
                                  {c.table_code}
                                </span>
                              </td>
                              <td className="px-4 py-3.5">
                                <div className="font-extrabold text-slate-900">
                                  {formatMoney(c.total_spent, currency)}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {c.orders_count} {c.orders_count === 1 ? 'order' : 'orders'} ·{' '}
                                  <span className="uppercase">{c.latest_order_status}</span>
                                </div>
                              </td>
                              <td className="px-4 py-3.5 text-slate-600">
                                <div>{new Date(c.last_visited_at).toLocaleDateString()}</div>
                                <div className="text-[11px] text-slate-400">
                                  {new Date(c.last_visited_at).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </div>
                              </td>
                              <td className="px-5 py-3.5 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  {c.orders_count > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => handleSendCustomerBill(c)}
                                      disabled={sendingBillId === c.id}
                                      className="inline-flex items-center gap-1 rounded-full bg-[#25D366] px-2.5 py-1 text-[11px] font-extrabold text-white shadow-xs hover:bg-[#1EBE5D] disabled:opacity-60"
                                    >
                                      <MessageCircle className="h-3 w-3" />
                                      {sendingBillId === c.id ? 'Sending...' : 'Auto-Send Bill'}
                                    </button>
                                  )}
                                  <a
                                    href={`tel:${c.phone}`}
                                    className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:border-blue-300 hover:text-blue-600"
                                  >
                                    <Phone className="h-3 w-3" /> Call
                                  </a>
                                  {waDigits && (
                                    <a
                                      href={`https://wa.me/${waDigits.length === 10 ? `91${waDigits}` : waDigits}`}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100"
                                    >
                                      <MessageCircle className="h-3 w-3" /> Chat
                                    </a>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Mobile Customer Cards */}
                <div className="space-y-3 md:hidden">
                  {filteredCustomers.map((c) => {
                    const waDigits = String(c.phone || '').replace(/[^\d]/g, '');
                    return (
                      <div
                        key={c.id}
                        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-extrabold text-slate-900">{c.full_name}</span>
                              <span className="rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-extrabold text-blue-700">
                                {c.table_code}
                              </span>
                              {c.is_active_session && (
                                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                                  Seated
                                </span>
                              )}
                            </div>
                            <div className="mt-1 font-mono text-xs font-bold text-blue-600">{c.phone}</div>
                          </div>
                          <div className="text-right">
                            <div className="text-sm font-black text-slate-900">
                              {formatMoney(c.total_spent, currency)}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {c.orders_count} orders
                            </div>
                          </div>
                        </div>

                        <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[11px]">
                          <span className="text-slate-500">
                            {new Date(c.last_visited_at).toLocaleString([], {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {c.orders_count > 0 && (
                              <button
                                type="button"
                                onClick={() => handleSendCustomerBill(c)}
                                disabled={sendingBillId === c.id}
                                className="inline-flex items-center gap-1 rounded-full bg-[#25D366] px-2.5 py-1 font-extrabold text-white shadow-xs hover:bg-[#1EBE5D]"
                              >
                                <MessageCircle className="h-3 w-3" /> Bill
                              </button>
                            )}
                            <a
                              href={`tel:${c.phone}`}
                              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-bold text-slate-700"
                            >
                              <Phone className="h-3 w-3" /> Call
                            </a>
                            {waDigits && (
                              <a
                                href={`https://wa.me/${waDigits.length === 10 ? `91${waDigits}` : waDigits}`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 font-bold text-emerald-700"
                              >
                                <MessageCircle className="h-3 w-3" /> Chat
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        );
      })()}

      {/* ================= TAB 5: PAYMENT QR & SETTINGS ================= */}
      {tab === 'settings' && (
        <form onSubmit={handleSaveSettings} className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
              <Store className="h-4 w-4 text-blue-600" /> Restaurant &amp; Operations
            </h2>

            <Field
              label="Restaurant Name"
              value={settingsForm.restaurant_name ?? ''}
              onChange={(v) => updateSettingField('restaurant_name', v)}
            />
            <Field
              label="Tagline"
              value={settingsForm.tagline ?? ''}
              onChange={(v) => updateSettingField('tagline', v)}
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">Currency</label>
                <select
                  value={settingsForm.currency || 'Rs'}
                  onChange={(e) => updateSettingField('currency', e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                >
                  <option value="Rs">Rs</option>
                  <option value="₹">₹ (INR)</option>
                </select>
              </div>
              <Field
                label="Tax / GST (%)"
                type="number"
                min={0}
                placeholder="5"
                value={settingsForm.tax_rate ?? ''}
                onChange={(v) => updateSettingField('tax_rate', v)}
              />
              <Field
                label="Staff On Shift"
                type="number"
                min={0}
                placeholder="12"
                value={settingsForm.staff_on_shift ?? ''}
                onChange={(v) => updateSettingField('staff_on_shift', v)}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field
                label="Guest WiFi Network"
                value={settingsForm.wifi_ssid ?? ''}
                onChange={(v) => updateSettingField('wifi_ssid', v)}
              />
              <Field
                label="Guest WiFi Password"
                value={settingsForm.wifi_password ?? ''}
                onChange={(v) => updateSettingField('wifi_password', v)}
              />
            </div>

            <div className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5">
              <Field
                label="Google Review Link (e.g. https://g.page/r/YOUR_ID/review)"
                value={settingsForm.google_review_url ?? ''}
                onChange={(v) => updateSettingField('google_review_url', v)}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span
                  className={`font-semibold ${
                    isPlaceholderGoogleUrl(settingsForm.google_review_url)
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                  }`}
                >
                  {isPlaceholderGoogleUrl(settingsForm.google_review_url)
                    ? 'Using automatic Google Maps restaurant search fallback until you paste your direct g.page review URL.'
                    : '✓ Custom Google Review URL active'}
                </span>
                <div className="flex items-center gap-2">
                  <a
                    href={resolveGoogleReviewTarget(
                      settingsForm.google_review_url,
                      settingsForm.restaurant_name
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-bold text-blue-600 hover:underline"
                  >
                    Test Google Link <ExternalLink className="h-3 w-3" />
                  </a>
                  <button
                    type="button"
                    onClick={() => navigate('/review')}
                    className="font-bold text-blue-600 hover:underline"
                  >
                    Open Review Page →
                  </button>
                </div>
              </div>
            </div>

            {/* Restaurant Location & Order Range Lock (Geofencing) */}
            <div className="space-y-3 rounded-2xl border border-blue-200 bg-blue-50/60 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-blue-700">
                  <MapPin className="h-4 w-4" />
                  Restaurant Location &amp; {settingsForm.geofence_radius_m || '400'}m Range Lock
                </div>
                <label className="flex items-center gap-2 text-xs font-bold text-slate-800">
                  <input
                    type="checkbox"
                    checked={settingsForm.geofence_enabled !== '0'}
                    onChange={(e) => updateSettingField('geofence_enabled', e.target.checked ? '1' : '0')}
                    className="accent-blue-600"
                  />
                  Enforce Range
                </label>
              </div>

              <Field
                label="Restaurant Location / Address"
                placeholder="e.g. A-6, Mayur Restaurant, Ahmedabad"
                value={settingsForm.restaurant_address ?? ''}
                onChange={(v) => updateSettingField('restaurant_address', v)}
              />

              {/* Paste Map Link, Place Name, or Coordinates */}
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  Set Location via Map Link, Restaurant Name, or Lat/Lng
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={locationQuery}
                    onChange={(e) => setLocationQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleResolveLocation();
                      }
                    }}
                    placeholder="Paste Google/Bing Maps link, area name, or 23.083374, 72.657089"
                    className="min-w-0 flex-1 rounded-xl border border-blue-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleResolveLocation}
                    disabled={resolvingLocation}
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-blue-700 disabled:opacity-60"
                  >
                    <Search className="h-3.5 w-3.5" />
                    {resolvingLocation ? 'Finding...' : 'Apply'}
                  </button>
                </div>
                {locationMatches.length > 0 && (
                  <div className="mt-2 space-y-1.5 rounded-xl border border-blue-200 bg-white p-2.5">
                    <div className="text-[11px] font-bold text-slate-700">
                      Select matching location:
                    </div>
                    {locationMatches.map((m, idx) => (
                      <button
                        key={`${m.lat}-${m.lng}-${idx}`}
                        type="button"
                        onClick={() => applyLocationMatch(m)}
                        className="flex w-full items-start justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-left text-[11px] hover:border-blue-400 hover:bg-blue-50"
                      >
                        <span className="font-semibold text-slate-800">{m.label}</span>
                        <span className="shrink-0 font-mono text-[10px] text-blue-700">
                          {m.lat}, {m.lng}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSetCurrentLocation}
                  disabled={capturingGps}
                  className="flex-1 rounded-xl border border-blue-300 bg-white py-2 px-3 text-xs font-extrabold text-blue-700 shadow-xs hover:bg-blue-50"
                >
                  {capturingGps ? 'Detecting GPS...' : '📍 Use My Current Location'}
                </button>
                {settingsForm.restaurant_lat && settingsForm.restaurant_lng && (
                  <a
                    href={`https://www.google.com/maps?q=${encodeURIComponent(
                      `${settingsForm.restaurant_lat},${settingsForm.restaurant_lng}`
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:border-blue-400 hover:text-blue-700"
                  >
                    View on Map <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <Field
                  label="Latitude"
                  value={settingsForm.restaurant_lat ?? ''}
                  onChange={(v) => updateSettingField('restaurant_lat', v)}
                  placeholder="23.083374"
                />
                <Field
                  label="Longitude"
                  value={settingsForm.restaurant_lng ?? ''}
                  onChange={(v) => updateSettingField('restaurant_lng', v)}
                  placeholder="72.657089"
                />
                <Field
                  label="Radius (meters)"
                  type="number"
                  min={10}
                  max={50000}
                  step={10}
                  placeholder="400"
                  value={settingsForm.geofence_radius_m ?? ''}
                  onChange={(v) => updateSettingField('geofence_radius_m', v)}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-600">Quick range:</span>
                  {['100', '200', '400', '1000'].map((preset) => {
                    const active = String(settingsForm.geofence_radius_m || '') === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => updateSettingField('geofence_radius_m', preset)}
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition ${
                          active
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-blue-200 bg-white text-blue-700 hover:bg-blue-50'
                        }`}
                      >
                        {preset === '1000' ? '1km' : `${preset}m`}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={handleSaveGeofence}
                  className="rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-extrabold text-white shadow-xs hover:bg-slate-800"
                >
                  Save Location &amp; Range
                </button>
              </div>
            </div>

            <Field
              label="Live Sync Backend URL (optional, for cross-device tracking on GitHub Pages)"
              value={apiBaseInput}
              onChange={setApiBaseInput}
            />
          </div>

          <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
              <QrCode className="h-4 w-4 text-blue-600" /> Owner Payment QR &amp; WhatsApp
            </h2>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field
                label="Owner UPI ID (for dynamic bill QR)"
                value={settingsForm.owner_upi_id ?? ''}
                onChange={(v) => updateSettingField('owner_upi_id', v)}
              />
              <Field
                label="UPI Payee Name"
                value={settingsForm.owner_upi_name ?? ''}
                onChange={(v) => updateSettingField('owner_upi_name', v)}
              />
            </div>

            {/* Optional Custom Payment QR Code Image Upload */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="text-xs font-bold text-slate-900">
                    Custom Owner Payment QR Image (Optional)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Upload your GPay/PhonePe/Paytm QR photo, or leave blank to auto-generate exact-bill UPI QR.
                  </div>
                </div>
                <label className="flex w-fit cursor-pointer items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-bold text-blue-700 hover:bg-blue-100">
                  <Upload className="h-3.5 w-3.5" />
                  Upload QR
                  <input type="file" accept="image/*" onChange={handleQrImageUpload} className="hidden" />
                </label>
              </div>
              {settingsForm.owner_qr_image && (
                <div className="mt-3 flex items-center gap-3">
                  <img
                    src={settingsForm.owner_qr_image}
                    alt="Uploaded Owner QR"
                    className="h-20 w-20 rounded-xl border border-slate-200 bg-white p-1 object-contain"
                  />
                  <button
                    type="button"
                    onClick={() => setSettingsForm((s) => ({ ...s, owner_qr_image: '' }))}
                    className="text-xs font-bold text-red-600 hover:underline"
                  >
                    Remove Custom QR (Use Dynamic UPI QR)
                  </button>
                </div>
              )}
            </div>

            <Field
              label="Owner WhatsApp Number (with country code, e.g. +918160987756)"
              value={settingsForm.owner_whatsapp ?? ''}
              onChange={(v) => updateSettingField('owner_whatsapp', v)}
            />
            <Field
              label="Low Stock Alert Threshold (portions)"
              type="number"
              min={1}
              placeholder="5"
              value={settingsForm.low_stock_threshold ?? ''}
              onChange={(v) => updateSettingField('low_stock_threshold', v)}
            />
            {/* Direct Customer WhatsApp Auto-Send Gateway (Zero-Click Delivery) */}
            <div className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-emerald-800">
                  <MessageCircle className="h-4 w-4 text-[#25D366]" />
                  Direct WhatsApp Auto-Send API (Zero-Click)
                </div>
                <span className="rounded-full bg-white px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-700 ring-1 ring-emerald-200">
                  {settingsForm.wa_provider && settingsForm.wa_provider !== 'none'
                    ? settingsForm.wa_provider.toUpperCase()
                    : 'Not Connected'}
                </span>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-600">
                Connect UltraMsg, Meta WhatsApp Cloud API, or Webhook so customer bills deliver directly to WhatsApp without clicking Send (for Cash orders, only Owner confirms &amp; triggers delivery).
              </p>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  Auto-Send Provider
                </label>
                <select
                  value={settingsForm.wa_provider || 'none'}
                  onChange={(e) => updateSettingField('wa_provider', e.target.value)}
                  className="w-full rounded-xl border border-emerald-200 bg-white px-3 py-2 text-xs font-bold text-slate-900 focus:border-blue-500 focus:outline-none"
                >
                  <option value="none">Disabled (Setup required for zero-click sending)</option>
                  <option value="ultramsg">UltraMsg (WhatsApp QR Gateway)</option>
                  <option value="meta_cloud">Meta WhatsApp Cloud API (Official Free Tier)</option>
                  <option value="webhook">Custom Webhook (WATI / Interakt / n8n / Make)</option>
                </select>
              </div>

              {settingsForm.wa_provider === 'ultramsg' && (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <Field
                    label="UltraMsg Instance ID"
                    placeholder="e.g. instance12345"
                    value={settingsForm.wa_ultramsg_instance_id ?? ''}
                    onChange={(v) => updateSettingField('wa_ultramsg_instance_id', v)}
                  />
                  <Field
                    label="UltraMsg Token"
                    type="password"
                    placeholder="UltraMsg API Token"
                    value={settingsForm.wa_ultramsg_token ?? ''}
                    onChange={(v) => updateSettingField('wa_ultramsg_token', v)}
                  />
                </div>
              )}

              {settingsForm.wa_provider === 'meta_cloud' && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <Field
                      label="Meta Phone Number ID"
                      placeholder="e.g. 123456789012345"
                      value={settingsForm.wa_meta_phone_number_id ?? ''}
                      onChange={(v) => updateSettingField('wa_meta_phone_number_id', v)}
                    />
                    <Field
                      label="Meta Template Name (Optional)"
                      placeholder="Leave blank for freeform bill text"
                      value={settingsForm.wa_meta_template_name ?? ''}
                      onChange={(v) => updateSettingField('wa_meta_template_name', v)}
                    />
                  </div>
                  <Field
                    label="Meta Cloud Access Token"
                    type="password"
                    placeholder="EAAG..."
                    value={settingsForm.wa_meta_access_token ?? ''}
                    onChange={(v) => updateSettingField('wa_meta_access_token', v)}
                  />
                </div>
              )}

              {(settingsForm.wa_provider === 'webhook' || !settingsForm.wa_provider || settingsForm.wa_provider === 'none') && (
                <Field
                  label="WhatsApp Webhook URL (WATI / Interakt / Zapier / n8n)"
                  placeholder="https://..."
                  value={settingsForm.whatsapp_webhook_url ?? ''}
                  onChange={(v) => updateSettingField('whatsapp_webhook_url', v)}
                />
              )}

              <button
                type="button"
                onClick={handleTestWhatsAppApi}
                disabled={testingWaApi}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-white py-2 text-xs font-extrabold text-emerald-700 shadow-xs hover:bg-emerald-100 disabled:opacity-60"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                {testingWaApi ? 'Testing Auto-Send...' : 'Save & Test Auto-Send to Owner WhatsApp'}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-3 sm:grid-cols-2">
              <Field
                label="Owner Dashboard PIN (4+ digits)"
                value={settingsForm.owner_pin ?? ''}
                onChange={(v) => updateSettingField('owner_pin', v)}
              />
              <Field
                label="Kitchen Display PIN (4+ digits)"
                value={settingsForm.kitchen_pin ?? ''}
                onChange={(v) => updateSettingField('kitchen_pin', v)}
              />
            </div>

            <button
              type="submit"
              className="flex w-full items-center justify-center gap-2 rounded-full bg-blue-600 py-3 text-xs font-extrabold text-white shadow-md hover:bg-blue-700"
            >
              <Save className="h-4 w-4" /> Save All Restaurant Settings
            </button>
          </div>
        </form>
      )}

      {/* ================= DAILY SALES REPORT INVOICE / PDF MODAL PAGE ================= */}
      {showDailyInvoice && (() => {
        const reportDate = sales.reportDate || new Date().toISOString().slice(0, 10);
        const invoiceNo = `INV-GUSTO-${reportDate.replace(/-/g, '')}`;
        const todayOrderList =
          Array.isArray(sales.todayOrdersList) && sales.todayOrdersList.length
            ? sales.todayOrdersList
            : orders.filter((o) => String(o.created_at || '').slice(0, 10) === reportDate && o.status !== 'cancelled');
        const subtotal =
          sales.todaySubtotal !== undefined
            ? sales.todaySubtotal
            : todayOrderList.reduce((s, o) => s + Number(o.subtotal || 0), 0);
        const taxTotal =
          sales.todayTax !== undefined
            ? sales.todayTax
            : todayOrderList.reduce((s, o) => s + Number(o.tax_amount || 0), 0);
        const unpaidTotal =
          sales.unpaidRevenue !== undefined
            ? sales.unpaidRevenue
            : todayOrderList
                .filter((o) => o.payment_status !== 'paid')
                .reduce((s, o) => s + Number(o.total_amount || 0), 0);

        return (
          <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 p-3 backdrop-blur-xs sm:p-6 print:static print:inset-auto print:overflow-visible print:bg-white print:p-0">
            {/* Modal Action Bar (hidden when printing) */}
            <div className="no-print mx-auto mb-3 flex max-w-3xl flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-lg">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-blue-600" />
                <span className="text-xs font-extrabold text-slate-900 sm:text-sm">
                  Daily Sales Report Invoice
                </span>
                <span className="rounded-full bg-blue-50 px-2.5 py-0.5 font-mono text-[10px] font-bold text-blue-700">
                  {invoiceNo}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    downloadDailySalesInvoicePdf({ settings: settingsForm, sales, orders: todayOrderList });
                    showToast('Daily Sales Invoice PDF downloaded!');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-blue-600 px-3.5 py-1.5 text-xs font-extrabold text-white shadow-sm hover:bg-blue-700"
                >
                  <Download className="h-3.5 w-3.5" /> Download PDF
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-bold text-slate-700 hover:border-blue-300"
                >
                  <Printer className="h-3.5 w-3.5" /> Print / Save PDF
                </button>
                <button
                  type="button"
                  onClick={() => setShowDailyInvoice(false)}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100"
                >
                  <X className="h-3.5 w-3.5" /> Close
                </button>
              </div>
            </div>

            {/* Printable A4 Invoice Document */}
            <div className="mx-auto max-w-3xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl print:max-w-none print:rounded-none print:border-0 print:shadow-none">
              {/* Royal Blue Invoice Header */}
              <div className="flex flex-col justify-between gap-4 bg-blue-600 p-6 text-white sm:flex-row sm:items-center">
                <div className="flex items-center gap-3.5">
                  <img
                    src={gustoLogo}
                    alt="Gusto"
                    className="h-14 w-14 rounded-2xl border-2 border-white/40 object-cover shadow-md"
                  />
                  <div>
                    <h2 className="text-xl font-black tracking-tight">
                      {settingsForm.restaurant_name || 'Gusto Fine Dining & Bistro'}
                    </h2>
                    <p className="text-xs text-blue-100">
                      {settingsForm.tagline || 'Est. 2026 · Scan · Order · Enjoy'}
                    </p>
                    <p className="mt-0.5 text-[11px] text-blue-100">
                      WhatsApp: {settingsForm.owner_whatsapp || '+918160987756'} · UPI:{' '}
                      {settingsForm.owner_upi_id || '-'}
                    </p>
                  </div>
                </div>
                <div className="sm:text-right">
                  <div className="text-xs font-black uppercase tracking-widest text-blue-100">
                    Daily Sales Invoice
                  </div>
                  <div className="mt-1 font-mono text-sm font-extrabold">{invoiceNo}</div>
                  <div className="text-xs text-blue-100">Date: {reportDate}</div>
                  <div className="text-[11px] text-blue-100">
                    Tax / GST Rate: {settingsForm.tax_rate || 5}%
                  </div>
                </div>
              </div>

              <div className="space-y-5 p-5 sm:p-6">
                {/* Summary KPI Strip */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Orders Today
                    </div>
                    <div className="mt-1 text-2xl font-black text-blue-600">{kpis.ordersToday}</div>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Subtotal
                    </div>
                    <div className="mt-1 text-xl font-black text-slate-900">
                      {formatMoney(subtotal, currency)}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      GST / Tax ({settingsForm.tax_rate || 5}%)
                    </div>
                    <div className="mt-1 text-xl font-black text-slate-900">
                      {formatMoney(taxTotal, currency)}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                      Gross Sales
                    </div>
                    <div className="mt-1 text-xl font-black text-emerald-700">
                      {formatMoney(kpis.todayRevenue, currency)}
                    </div>
                  </div>
                </div>

                {/* Payment Method Breakdown */}
                <div className="grid grid-cols-2 gap-3 rounded-2xl border border-blue-200 bg-blue-50/60 p-4 text-xs sm:grid-cols-4">
                  <div>
                    <div className="text-[11px] font-semibold text-slate-500">Online UPI Paid</div>
                    <div className="mt-0.5 font-extrabold text-slate-900">
                      {formatMoney(kpis.onlineRevenue, currency)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-slate-500">Cash / Counter Paid</div>
                    <div className="mt-0.5 font-extrabold text-slate-900">
                      {formatMoney(kpis.cashRevenue, currency)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-slate-500">Unpaid / Pending</div>
                    <div className="mt-0.5 font-extrabold text-amber-700">
                      {formatMoney(unpaidTotal, currency)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-slate-500">Avg Order Value</div>
                    <div className="mt-0.5 font-extrabold text-blue-700">
                      {formatMoney(kpis.avgOrder, currency)}
                    </div>
                  </div>
                </div>

                {/* Top Selling Items */}
                <div>
                  <h3 className="mb-2 text-xs font-extrabold uppercase tracking-wider text-blue-700">
                    Top Selling Items Today
                  </h3>
                  <div className="overflow-hidden rounded-2xl border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[11px] font-bold text-slate-500">
                        <tr>
                          <th className="px-4 py-2.5">Dish Name</th>
                          <th className="px-4 py-2.5 text-center">Qty Sold</th>
                          <th className="px-4 py-2.5 text-right">Revenue</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(sales.topItems || []).length === 0 ? (
                          <tr>
                            <td colSpan={3} className="px-4 py-3 text-center text-slate-500">
                              No items sold yet today.
                            </td>
                          </tr>
                        ) : (
                          sales.topItems.map((it, idx) => (
                            <tr key={it.item_name}>
                              <td className="px-4 py-2 font-bold text-slate-900">
                                {idx + 1}. {it.item_name}
                              </td>
                              <td className="px-4 py-2 text-center font-semibold text-slate-700">
                                {it.qty}×
                              </td>
                              <td className="px-4 py-2 text-right font-extrabold text-slate-900">
                                {formatMoney(it.revenue, currency)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Itemized Today's Orders Invoice Table */}
                <div>
                  <h3 className="mb-2 text-xs font-extrabold uppercase tracking-wider text-blue-700">
                    Itemized Daily Orders Ledger ({todayOrderList.length})
                  </h3>
                  <div className="overflow-x-auto rounded-2xl border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-blue-600 text-[11px] font-bold text-white">
                        <tr>
                          <th className="px-3 py-2.5">Order</th>
                          <th className="px-3 py-2.5">Table</th>
                          <th className="px-3 py-2.5">Time</th>
                          <th className="px-3 py-2.5">Items</th>
                          <th className="px-3 py-2.5">Payment</th>
                          <th className="px-3 py-2.5 text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {todayOrderList.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="px-4 py-4 text-center text-slate-500">
                              No orders recorded today.
                            </td>
                          </tr>
                        ) : (
                          todayOrderList.map((ord) => (
                            <tr key={ord.id}>
                              <td className="px-3 py-2 font-black text-slate-900">
                                #{ord.order_number}
                              </td>
                              <td className="px-3 py-2 font-bold text-blue-700">{ord.table_code}</td>
                              <td className="px-3 py-2 text-slate-500">
                                {new Date(ord.created_at).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </td>
                              <td className="px-3 py-2 text-slate-700">
                                {(ord.items || []).map((i) => `${i.quantity}× ${i.item_name}`).join(', ')}
                              </td>
                              <td className="px-3 py-2">
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                    ord.payment_status === 'paid'
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : 'bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  {(ord.payment_method || 'pending').toUpperCase()} · {ord.payment_status}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-right font-extrabold text-slate-900">
                                {formatMoney(ord.total_amount, currency)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                      <tfoot className="border-t-2 border-blue-200 bg-blue-50/70">
                        <tr>
                          <td colSpan={5} className="px-3 py-3 text-xs font-extrabold text-blue-900">
                            GRAND TOTAL ({todayOrderList.length} ORDERS · SUBTOTAL{' '}
                            {formatMoney(subtotal, currency)} + TAX {formatMoney(taxTotal, currency)})
                          </td>
                          <td className="px-3 py-3 text-right text-sm font-black text-blue-700">
                            {formatMoney(kpis.todayRevenue, currency)}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>

                {/* Authorized Invoice Footer */}
                <div className="flex flex-col justify-between gap-2 border-t border-slate-200 pt-4 text-[11px] text-slate-500 sm:flex-row sm:items-center">
                  <span>
                    System Verified Daily Report · {settingsForm.restaurant_name || 'Gusto Fine Dining & Bistro'}
                  </span>
                  <span>Generated: {new Date().toLocaleString()}</span>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

function Field({ label, value, onChange, type = 'text', placeholder = '', min, max, step }) {
  return (
    <div>
      <label className="mb-1 block text-xs font-semibold text-slate-600">{label}</label>
      <input
        type={type}
        value={value}
        min={min}
        max={max}
        step={step}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
      />
    </div>
  );
}
