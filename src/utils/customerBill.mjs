function formatMoneyText(amount, currency = 'Rs') {
  const num = Math.round(Number(amount) || 0);
  const formatted = num.toLocaleString('en-IN');
  return currency === '₹' ? `₹${formatted}` : `${currency} ${formatted}`;
}

/**
 * Normalize customer phone numbers to WhatsApp-compatible international digits.
 * Defaults 10-digit Indian numbers to country code 91.
 */
export function normalizeCustomerWaDigits(phone) {
  const digits = String(phone || '').replace(/[^\d]/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return '';
}

export function formatWaPhoneDisplay(phone) {
  const digits = normalizeCustomerWaDigits(phone);
  if (!digits) return String(phone || '').trim();
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+91 ${digits.slice(2)}`;
  }
  return `+${digits}`;
}

export function buildCustomerBillText({
  restaurantName = 'Gusto Fine Dining & Bistro',
  restaurantAddress = '',
  tableLabel = '',
  customerName = '',
  customerPhone = '',
  orderNumbers = [],
  items = [],
  subtotal = 0,
  taxRate = 5,
  taxAmount = 0,
  totalAmount = 0,
  paymentStatus = 'unpaid',
  paymentMethod = '',
  currency = 'Rs',
}) {
  const header = [`🍽️ *${restaurantName}*`];
  if (restaurantAddress) header.push(`📍 ${restaurantAddress}`);

  const meta = [`🧾 *Customer E-Bill*${orderNumbers.length ? ` (${orderNumbers.join(', ')})` : ''}`];
  if (customerName) {
    const phoneLabel = customerPhone ? ` (${formatWaPhoneDisplay(customerPhone)})` : '';
    meta.push(`👤 Guest: *${customerName}*${phoneLabel}`);
  }
  if (tableLabel) meta.push(`🪑 Table: ${tableLabel}`);

  const lines = (items || []).map(
    (it) => `• ${it.quantity}× ${it.item_name} — ${formatMoneyText(it.line_total, currency)}`
  );

  const statusText =
    paymentStatus === 'paid'
      ? `PAID (${String(paymentMethod || 'PAID').toUpperCase()}) ✅`
      : paymentStatus === 'pending_verification'
      ? `ONLINE PAYMENT SUBMITTED ⏳`
      : paymentStatus === 'requested_cash'
      ? `CASH / COUNTER REQUESTED ⏳`
      : `UNPAID`;

  return [
    ...header,
    '──────────────────────',
    ...meta,
    '──────────────────────',
    ...(lines.length ? lines : ['• Restaurant Order']),
    '──────────────────────',
    `Subtotal: ${formatMoneyText(subtotal, currency)}`,
    `Tax (${taxRate}%): ${formatMoneyText(taxAmount, currency)}`,
    `*GRAND TOTAL: ${formatMoneyText(totalAmount, currency)}*`,
    `💳 Status: ${statusText}`,
    '──────────────────────',
    '🙏 Thank you for dining with us!',
  ].join('\n');
}

export function buildCustomerBillWaUrl(phone, billText) {
  const waDigits = normalizeCustomerWaDigits(phone);
  if (!waDigits || !billText) return '';
  return `https://wa.me/${waDigits}?text=${encodeURIComponent(billText)}`;
}
