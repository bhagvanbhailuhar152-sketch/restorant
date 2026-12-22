import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  Flame,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  apiGet,
  apiPatch,
  formatDurationMMSS,
  getCachedRuntimeMode,
  getElapsedMinutes,
  useLiveStream,
} from '../utils/api';
import { playChime } from '../utils/sound';
import gustoLogo from '../assets/gusto-logo.jpg';

export default function KitchenDisplayPage() {
  const [orders, setOrders] = useState([]);
  const [waiterCalls, setWaiterCalls] = useState([]);
  const [loading, setLoading] = useState(true);
  const [soundOn, setSoundOn] = useState(true);
  const [updatingId, setUpdatingId] = useState(null);
  const [nowMs, setNowMs] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const loadData = useCallback(async () => {
    try {
      const [ordData, callsData] = await Promise.all([
        apiGet('/api/orders?scope=kitchen'),
        apiGet('/api/waiter-calls'),
      ]);
      setOrders(ordData);
      setWaiterCalls(callsData.filter((c) => c.status === 'pending'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useLiveStream((event) => {
    if (event === 'order_created') {
      if (soundOn) playChime('order');
      loadData();
    } else if (event === 'waiter_call') {
      if (soundOn) playChime('waiter');
      loadData();
    } else if (event === 'order_updated' || event === 'table_updated' || event === 'poll_sync') {
      loadData();
    }
  });

  const advanceOrder = async (orderId, nextStatus) => {
    setUpdatingId(orderId);
    try {
      await apiPatch(`/api/orders/${orderId}/status`, { status: nextStatus });
      await loadData();
    } finally {
      setUpdatingId(null);
    }
  };

  const attendWaiterCall = async (callId) => {
    await apiPatch(`/api/waiter-calls/${callId}/attend`, {});
    await loadData();
  };

  const columns = useMemo(() => {
    const newOrders = orders.filter((o) => o.status === 'placed' || o.status === 'received');
    const cookingOrders = orders.filter((o) => o.status === 'preparing');
    const readyOrders = orders.filter((o) => o.status === 'ready');
    return { newOrders, cookingOrders, readyOrders };
  }, [orders]);

  const columnDefs = [
    {
      key: 'new',
      title: 'NEW',
      icon: Sparkles,
      pillClass: 'bg-[#F5A623] text-[#141210]',
      accentTop: 'border-t-4 border-t-[#F5A623]',
      items: columns.newOrders,
      nextStatus: 'preparing',
      btnLabel: 'Start Cooking',
      btnClass: 'bg-[#F47238] text-white hover:bg-[#ff834d]',
    },
    {
      key: 'cooking',
      title: 'COOKING',
      icon: Flame,
      pillClass: 'bg-[#F47238] text-white',
      accentTop: 'border-t-4 border-t-[#F47238]',
      items: columns.cookingOrders,
      nextStatus: 'ready',
      btnLabel: 'Mark Ready',
      btnClass: 'bg-[#2EC492] text-[#0E1713] hover:bg-[#41D4A2]',
    },
    {
      key: 'ready',
      title: 'READY',
      icon: CheckCircle2,
      pillClass: 'bg-[#2EC492] text-[#0E1713]',
      accentTop: 'border-t-4 border-t-[#2EC492]',
      items: columns.readyOrders,
      nextStatus: 'served',
      btnLabel: 'Mark Served',
      btnClass: 'bg-[#1E1915] text-[#FAF4E8] hover:bg-[#312A24]',
    },
  ];

  return (
    <div className="mx-auto max-w-7xl overflow-x-hidden px-3 py-4 sm:px-4 sm:py-6">
      {/* KDS Top Header */}
      <div className="rounded-2xl border border-[#2E2923] bg-[#1A1714] p-3.5 shadow-xl sm:rounded-3xl sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-4">
          <div className="flex items-center gap-3">
            <img
              src={gustoLogo}
              alt="Gusto"
              className="h-12 w-12 shrink-0 rounded-2xl border border-[#F5A623]/45 object-cover shadow-md sm:h-14 sm:w-14"
            />
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-[#F5A623]/40 bg-[#F5A623]/10 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-[#F5A623] sm:px-3 sm:text-[11px]">
                05 · KITCHEN DISPLAY SYSTEM
              </div>
              <h1 className="mt-1.5 text-xl font-extrabold tracking-tight text-white sm:text-3xl">
                Kitchen display{' '}
                <span className="block text-sm font-bold text-[#F5A623] sm:inline sm:text-3xl sm:font-extrabold">
                  · Straight to the kitchen.
                </span>
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end sm:gap-3">
            <div className="flex items-center gap-2 rounded-2xl border border-[#2E2923] bg-[#13110E] px-3 py-1.5 text-[11px] font-bold sm:gap-3 sm:px-4 sm:py-2 sm:text-xs">
              <span className="text-[#F5A623]">{columns.newOrders.length} New</span>
              <span className="text-[#3E372F]">•</span>
              <span className="text-[#F47238]">{columns.cookingOrders.length} Cooking</span>
              <span className="text-[#3E372F]">•</span>
              <span className="text-[#2EC492]">{columns.readyOrders.length} Ready</span>
            </div>

            <button
              onClick={() => setSoundOn((s) => !s)}
              className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-bold transition sm:px-3.5 sm:py-2 sm:text-xs ${
                soundOn
                  ? 'border-[#F5A623]/40 bg-[#F5A623]/10 text-[#F5A623]'
                  : 'border-[#2E2923] bg-[#13110E] text-[#7D7469]'
              }`}
            >
              {soundOn ? <Volume2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" /> : <VolumeX className="h-3.5 w-3.5 sm:h-4 sm:w-4" />}
              <span>{soundOn ? 'Sound On' : 'Muted'}</span>
            </button>

            <div className="hidden items-center gap-1.5 rounded-full border border-[#2EC492]/30 bg-[#12261F] px-3.5 py-2 text-xs font-extrabold text-[#2EC492] sm:flex">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[#2EC492]" />
              LIVE
            </div>
          </div>
        </div>

        {/* Live Waiter Call Banner if any tables called waiter */}
        {getCachedRuntimeMode() === 'static' && (
          <div className="mt-3 rounded-2xl border border-[#F5A623]/40 bg-[#241D13] px-3.5 py-2.5 text-xs text-[#F5A623]">
            <strong>Static Browser Mode:</strong> Orders only sync within this browser. To receive live orders from customer phones on any device, open this app from your live Node/Render server URL or set <strong>Live Sync Backend URL</strong> in Owner Settings.
          </div>
        )}
        {waiterCalls.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#2E2923] pt-3">
            <span className="flex items-center gap-1.5 text-xs font-extrabold text-[#F5A623]">
              <BellRing className="h-4 w-4 animate-bounce" />
              WAITER CALLS:
            </span>
            {waiterCalls.map((call) => (
              <div
                key={call.id}
                className="flex items-center gap-2 rounded-full border border-[#F5A623]/50 bg-[#251E14] px-3 py-1 text-xs font-bold text-[#F5EFE6]"
              >
                <span>
                  {call.table_code} · {call.reason}
                </span>
                <button
                  onClick={() => attendWaiterCall(call.id)}
                  className="rounded-full bg-[#2EC492] px-2.5 py-0.5 text-[11px] font-extrabold text-[#0E1713]"
                >
                  Attend ✓
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Three-Column Kitchen Board: NEW | COOKING | READY */}
      {loading ? (
        <div className="py-16 text-center text-sm text-[#9E9589]">Loading live kitchen tickets...</div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-3">
          {columnDefs.map((col) => {
            const Icon = col.icon;
            return (
              <section
                key={col.key}
                className="flex min-h-[160px] flex-col rounded-2xl border border-[#2E2923] bg-[#161411] p-3.5 sm:rounded-3xl sm:p-4 lg:min-h-[460px]"
              >
                {/* Column Header Pill with Icon */}
                <div className="mb-4 flex items-center justify-between gap-2">
                  <div
                    className={`flex flex-1 items-center justify-center gap-2 rounded-full py-2.5 text-sm font-extrabold tracking-wide shadow-md ${col.pillClass}`}
                  >
                    <Icon className="h-4 w-4 stroke-[2.5]" />
                    <span>{col.title}</span>
                    <span className="ml-1 rounded-full bg-black/20 px-2 py-0.5 text-xs">
                      {col.items.length}
                    </span>
                  </div>
                </div>

                {/* Tickets */}
                {col.items.length === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-[#2E2923] p-8 text-center">
                    <Icon className="mb-2 h-7 w-7 text-[#463F36]" />
                    <p className="text-sm font-semibold text-[#7D7469]">
                      Waiting for next order
                    </p>
                  </div>
                ) : (
                  <div className="space-y-6">
                    {col.items.map((order) => {
                      const waitMins = getElapsedMinutes(order.created_at, nowMs);
                      const timerStr = formatDurationMMSS(order.created_at, nowMs);
                      const delayed = waitMins >= order.estimated_minutes && col.key !== 'ready';

                      return (
                        <div
                          key={order.id}
                          className={`receipt-paper receipt-sawtooth-bottom rounded-t-xl p-4 shadow-xl transition ${col.accentTop}`}
                        >
                          {/* Ticket Header: #Order + Table Badge + Ready Checkmark */}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-xl font-black tracking-tight text-[#1E1915]">
                                #{order.order_number}
                              </span>
                              {col.key === 'ready' && (
                                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#2EC492] text-[#0E1713]">
                                  <Check className="h-3.5 w-3.5 stroke-[3]" />
                                </span>
                              )}
                            </div>
                            <span className="rounded-lg bg-[#1E1915] px-2.5 py-1 text-xs font-extrabold text-[#FAF4E8]">
                              {order.table_code}
                            </span>
                          </div>

                          <div className="my-3 border-t-2 border-dashed border-[#D3C9BA]" />

                          {/* Items List */}
                          <ul className="space-y-1.5 text-sm font-semibold text-[#2A231E]">
                            {order.items.map((it) => (
                              <li key={it.id} className="flex items-start gap-2">
                                <span className="font-black text-[#B86E00]">{it.quantity}×</span>
                                <span>{it.item_name}</span>
                              </li>
                            ))}
                          </ul>

                          {order.notes && (
                            <div className="mt-3 rounded-lg border border-[#E5B869] bg-[#FFF4DF] px-2.5 py-1.5 text-xs font-bold text-[#7A4B00]">
                              Note: {order.notes}
                            </div>
                          )}

                          {/* Waiting Minutes & Live Timer */}
                          <div className="mt-4 flex items-center justify-between text-xs font-bold">
                            <span
                              className={`flex items-center gap-1 ${
                                delayed ? 'text-red-600' : 'text-[#6A6055]'
                              }`}
                            >
                              <Clock className="h-3.5 w-3.5" />
                              {waitMins} min waiting · Est {order.estimated_minutes}m
                            </span>
                            <span
                              className={`font-mono text-sm font-extrabold ${
                                delayed ? 'text-red-600' : 'text-[#1E1915]'
                              }`}
                            >
                              {timerStr}
                            </span>
                          </div>

                          {/* 1-Tap Kitchen Transition Action */}
                          <button
                            onClick={() => advanceOrder(order.id, col.nextStatus)}
                            disabled={updatingId === order.id}
                            className={`mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-extrabold shadow-sm transition active:scale-[0.98] ${col.btnClass}`}
                          >
                            <span>
                              {updatingId === order.id ? 'Updating...' : col.btnLabel}
                            </span>
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
