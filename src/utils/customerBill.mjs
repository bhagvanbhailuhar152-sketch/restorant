const RULE_HEAVY = '━━━━━━━━━━━━━━━━━━━━━━━━━━━━';
const RULE_LIGHT = '────────────────────────────';
const RECEIPT_WIDTH = 31;

function formatReceiptMoney(amount, currency = '₹') {
  const num = Math.round(Number(amount) || 0);
  const formatted = num.toLocaleString('en-IN');
  const sym = !currency || currency === 'Rs' || currency === '₹' ? '₹' : `${currency} `;
  return `${sym}${formatted}`;
}

function centerText(text, width = 28) {
  const s = String(text || '').trim();
  if (!s) return '';
  if (s.length >= width) return s;
  const pad = Math.floor((width - s.length) / 2);
  return `${' '.repeat(pad)}${s}`;
}

function formatTwoCol(leftText, rightText, width = RECEIPT_WIDTH) {
  const left = String(leftText || '').trim();
  const right = String(rightText || '').trim();
  const gap = Math.max(2, width - left.length - right.length);
  return `${left}${' '.repeat(gap)}${right}`;
}

function formatTableNo(tableLabel) {
  const raw = String(tableLabel || '').trim();
  if (!raw) return '—';
  const cleaned = raw.replace(/^(?:table\s*|t)/i, '').trim();
  return cleaned || raw;
}

function splitAddressLines(address) {
  const raw = String(address || '').trim();
  if (!raw) return [];
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length <= 1) return parts;
  if (parts.length === 2) return parts;
  // Combine last two parts (e.g. "Mayur Restaurant & Banquet", "Ahmedabad, GJ")
  return [parts.slice(0, -2).join(', '), parts.slice(-2).join(', ')].filter(Boolean);
}

function wrapCenteredWords(text, maxChars = 22, centerWidth = 28) {
  const words = String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) {
      cur = w;
    } else if (cur.length + 1 + w.length <= maxChars) {
      cur = `${cur} ${w}`;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.map((line) => centerText(line, centerWidth));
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
  currency = '₹',
}) {
  const cleanName = String(restaurantName || 'Gusto Fine Dining & Bistro').trim();
  const addressLines = splitAddressLines(restaurantAddress).map((line) => centerText(line, 29));

  const billNoVal = orderNumbers.length ? orderNumbers.join(' / ') : '—';
  const metaLines = [`${'Bill No.'.padEnd(15)}${billNoVal}`];
  if (customerName) {
    metaLines.push(`${'Guest Name'.padEnd(15)}${String(customerName).trim()}`);
  }
  if (customerPhone) {
    metaLines.push(`${'Mobile'.padEnd(15)}${formatWaPhoneDisplay(customerPhone)}`);
  }
  if (tableLabel) {
    metaLines.push(`${'Table No.'.padEnd(15)}${formatTableNo(tableLabel)}`);
  }

  const itemLines = (items || []).length
    ? items.map((it) =>
        formatTwoCol(
          `${it.quantity} × ${it.item_name}`,
          formatReceiptMoney(it.line_total, currency),
          RECEIPT_WIDTH
        )
      )
    : [formatTwoCol('1 × Restaurant Order', formatReceiptMoney(totalAmount, currency), RECEIPT_WIDTH)];

  const methodUpper = String(paymentMethod || 'PENDING').trim().toUpperCase() || 'PENDING';
  const statusDisplay =
    paymentStatus === 'paid'
      ? '✅ PAID'
      : paymentStatus === 'pending_verification'
      ? '⏳ VERIFYING ONLINE'
      : paymentStatus === 'requested_cash'
      ? '⏳ PENDING CASH'
      : 'UNPAID';

  const footerGreeting = wrapCenteredWords(`Thank you for dining with ${cleanName}!`, 24, 29);

  return [
    centerText(`🍽️ ${cleanName.toUpperCase()}`, 30),
    ...addressLines,
    '',
    RULE_HEAVY,
    centerText('CUSTOMER E-RECEIPT', 28),
    RULE_HEAVY,
    '',
    ...metaLines,
    '',
    RULE_HEAVY,
    centerText('ORDER DETAILS', 28),
    RULE_HEAVY,
    '',
    ...itemLines,
    '',
    RULE_LIGHT,
    formatTwoCol('Subtotal', formatReceiptMoney(subtotal, currency), RECEIPT_WIDTH),
    formatTwoCol(`Tax (${taxRate}%, rounded)`, formatReceiptMoney(taxAmount, currency), RECEIPT_WIDTH),
    RULE_HEAVY,
    formatTwoCol('GRAND TOTAL', formatReceiptMoney(totalAmount, currency), RECEIPT_WIDTH),
    RULE_HEAVY,
    '',
    `${'Payment Method'.padEnd(19)}${methodUpper}`,
    `${'Payment Status'.padEnd(19)}${statusDisplay}`,
    '',
    RULE_HEAVY,
    '',
    ...footerGreeting,
    '',
    centerText('We look forward to', 28),
    centerText('welcoming you again.', 28),
    '',
    RULE_HEAVY,
  ].join('\n');
}

export function buildCustomerBillWaUrl(phone, billText) {
  const waDigits = normalizeCustomerWaDigits(phone);
  if (!waDigits || !billText) return '';
  return `https://wa.me/${waDigits}?text=${encodeURIComponent(billText)}`;
}
