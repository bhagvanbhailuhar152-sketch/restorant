// Pure zero-dependency A4 PDF 1.4 invoice builder for Daily Sales Reports

function sanitizePdfText(value) {
  return String(value ?? '')
    .replace(/₹/g, 'INR ')
    .replace(/×/g, 'x')
    .replace(/·/g, '|')
    .replace(/[–—]/g, '-')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapePdfString(value) {
  return sanitizePdfText(value)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function pdfMoney(amount, currency = 'Rs') {
  const num = Math.round(Number(amount) || 0);
  const cur = currency === '₹' ? 'INR ' : `${sanitizePdfText(currency || 'Rs')} `;
  return `${cur}${num.toLocaleString('en-US')}`;
}

function truncate(str, maxLen) {
  const clean = sanitizePdfText(str);
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 3))}...`;
}

function estimateTextWidth(str, size, bold) {
  let units = 0;
  for (const ch of sanitizePdfText(str)) {
    if ("ilI1.,:;|!' ".includes(ch)) units += 0.28;
    else if ('MW@#%&'.includes(ch)) units += 0.84;
    else if (ch >= 'A' && ch <= 'Z') units += 0.66;
    else if (ch >= '0' && ch <= '9') units += 0.56;
    else units += 0.50;
  }
  return units * size * (bold ? 1.05 : 1.0);
}

/**
 * Generates an A4 multi-page PDF 1.4 binary Uint8Array for the Daily Sales Report Invoice.
 */
export function buildDailySalesInvoicePdfBytes({ settings = {}, sales = {}, orders = [] }) {
  const W = 595.28;
  const H = 841.89;
  const M = 36;
  const contentW = W - M * 2;
  const currency = settings.currency || 'Rs';
  const reportDate = sales.reportDate || new Date().toISOString().slice(0, 10);
  const invoiceNo = `INV-${reportDate.replace(/-/g, '')}`;
  const orderList = Array.isArray(sales.todayOrdersList) && sales.todayOrdersList.length
    ? sales.todayOrdersList
    : orders;

  const subtotal =
    sales.todaySubtotal !== undefined
      ? sales.todaySubtotal
      : orderList.reduce((s, o) => s + Number(o.subtotal || 0), 0);
  const taxTotal =
    sales.todayTax !== undefined
      ? sales.todayTax
      : orderList.reduce((s, o) => s + Number(o.tax_amount || 0), 0);
  const grandTotal = Number(sales.todayRevenue || 0);
  const unpaidTotal =
    sales.unpaidRevenue !== undefined
      ? sales.unpaidRevenue
      : orderList
          .filter((o) => o.payment_status !== 'paid')
          .reduce((s, o) => s + Number(o.total_amount || 0), 0);

  const pages = [];
  let ops = [];

  const text = (x, y, str, { size = 10, bold = false, color = '0.059 0.090 0.165', align = 'left' } = {}) => {
    const clean = escapePdfString(str);
    const font = bold ? 'F2' : 'F1';
    let tx = x;
    if (align === 'right') {
      tx = x - estimateTextWidth(str, size, bold);
    }
    ops.push(`BT /${font} ${size} Tf ${color} rg 1 0 0 1 ${tx.toFixed(2)} ${y.toFixed(2)} Tm (${clean}) Tj ET`);
  };

  const rect = (x, y, w, h, { fill, stroke, lineWidth = 0.75 } = {}) => {
    if (fill) {
      ops.push(`${fill} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
    }
    if (stroke) {
      ops.push(`${lineWidth} w ${stroke} RG ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`);
    }
  };

  const hLine = (x1, x2, y, color = '0.886 0.910 0.941', width = 0.75) => {
    ops.push(`${width} w ${color} RG ${x1.toFixed(2)} ${y.toFixed(2)} m ${x2.toFixed(2)} ${y.toFixed(2)} l S`);
  };

  const finishPage = (pageIndex) => {
    hLine(M, W - M, 38, '0.886 0.910 0.941', 0.75);
    text(M, 24, `${settings.restaurant_name || 'Gusto Fine Dining & Bistro'} · System Verified Daily Report`, {
      size: 8,
      color: '0.392 0.455 0.545',
    });
    text(W - M, 24, `Page ${pageIndex}`, { size: 8, bold: true, color: '0.145 0.388 0.922', align: 'right' });
    pages.push(ops.join('\n'));
    ops = [];
  };

  // --- PAGE 1 HEADER BAND (Royal Blue & White) ---
  rect(M, H - 104, contentW, 74, { fill: '0.145 0.388 0.922' });
  text(M + 16, H - 54, settings.restaurant_name || 'Gusto Fine Dining & Bistro', {
    size: 17,
    bold: true,
    color: '1 1 1',
  });
  text(M + 16, H - 72, `${settings.tagline || 'Fine Dining & Bistro'} | WhatsApp: ${settings.owner_whatsapp || ''}`, {
    size: 8.5,
    color: '0.859 0.918 0.996',
  });
  text(M + 16, H - 86, `UPI: ${settings.owner_upi_id || '-'} | GST/Tax: ${settings.tax_rate || 5}%`, {
    size: 8.5,
    color: '0.859 0.918 0.996',
  });

  text(W - M - 16, H - 54, 'DAILY SALES INVOICE', { size: 13, bold: true, color: '1 1 1', align: 'right' });
  text(W - M - 16, H - 72, `Invoice #: ${invoiceNo}`, { size: 9, color: '0.859 0.918 0.996', align: 'right' });
  text(W - M - 16, H - 86, `Report Date: ${reportDate}`, { size: 9, color: '0.859 0.918 0.996', align: 'right' });

  let y = H - 122;

  // --- 4 KPI SUMMARY BOXES ---
  const boxGap = 10;
  const boxW = (contentW - boxGap * 3) / 4;
  const boxH = 48;
  const kpis = [
    ['TOTAL ORDERS', String(sales.ordersToday || 0), '0.145 0.388 0.922'],
    ['SUBTOTAL', pdfMoney(subtotal, currency), '0.059 0.090 0.165'],
    [`TAX (${settings.tax_rate || 5}%)`, pdfMoney(taxTotal, currency), '0.059 0.090 0.165'],
    ['GROSS SALES', pdfMoney(grandTotal, currency), '0.020 0.588 0.412'],
  ];
  kpis.forEach(([label, val, valColor], idx) => {
    const bx = M + idx * (boxW + boxGap);
    rect(bx, y - boxH, boxW, boxH, { fill: '0.973 0.980 0.988', stroke: '0.886 0.910 0.941' });
    text(bx + 10, y - 16, label, { size: 7.5, bold: true, color: '0.392 0.455 0.545' });
    text(bx + 10, y - 35, val, { size: 12, bold: true, color: valColor });
  });
  y -= boxH + 14;

  // --- PAYMENT COLLECTION STRIP ---
  rect(M, y - 34, contentW, 34, { fill: '0.937 0.965 1', stroke: '0.749 0.859 0.996' });
  text(M + 12, y - 14, 'PAYMENT COLLECTION BREAKDOWN', { size: 7.5, bold: true, color: '0.145 0.388 0.922' });
  text(
    M + 12,
    y - 26,
    `Online UPI Paid: ${pdfMoney(sales.onlineRevenue, currency)}   |   Cash / Counter Paid: ${pdfMoney(
      sales.cashRevenue,
      currency
    )}   |   Pending: ${pdfMoney(unpaidTotal, currency)}   |   Avg Order: ${pdfMoney(sales.avgOrder, currency)}`,
    { size: 8.5, bold: true, color: '0.059 0.090 0.165' }
  );
  y -= 54;

  // --- TOP SELLING ITEMS ---
  text(M, y, 'TOP SELLING ITEMS TODAY', { size: 9.5, bold: true, color: '0.145 0.388 0.922' });
  y -= 10;
  rect(M, y - 20, contentW, 20, { fill: '0.945 0.961 0.976', stroke: '0.886 0.910 0.941' });
  text(M + 10, y - 13, 'DISH NAME', { size: 8, bold: true, color: '0.278 0.333 0.412' });
  text(M + 340, y - 13, 'QTY SOLD', { size: 8, bold: true, color: '0.278 0.333 0.412' });
  text(W - M - 10, y - 13, 'REVENUE', { size: 8, bold: true, color: '0.278 0.333 0.412', align: 'right' });
  y -= 20;

  const topList = sales.topItems || [];
  if (topList.length === 0) {
    rect(M, y - 22, contentW, 22, { fill: '1 1 1', stroke: '0.925 0.941 0.961' });
    text(M + 10, y - 14, 'No items sold yet today.', { size: 8.5, color: '0.392 0.455 0.545' });
    y -= 22;
  } else {
    topList.forEach((item, i) => {
      rect(M, y - 20, contentW, 20, {
        fill: i % 2 === 0 ? '1 1 1' : '0.973 0.980 0.988',
        stroke: '0.925 0.941 0.961',
      });
      text(M + 10, y - 13, `${i + 1}. ${truncate(item.item_name, 45)}`, { size: 8.5 });
      text(M + 340, y - 13, `${item.qty} pcs`, { size: 8.5, bold: true });
      text(W - M - 10, y - 13, pdfMoney(item.revenue, currency), { size: 8.5, bold: true, align: 'right' });
      y -= 20;
    });
  }
  y -= 22;

  // --- ITEMIZED ORDERS TABLE ---
  const drawOrdersHeader = () => {
    text(M, y, "ITEMIZED TODAY'S ORDERS LEDGER", { size: 9.5, bold: true, color: '0.145 0.388 0.922' });
    y -= 10;
    rect(M, y - 22, contentW, 22, { fill: '0.145 0.388 0.922' });
    text(M + 8, y - 14, 'ORDER', { size: 8, bold: true, color: '1 1 1' });
    text(M + 58, y - 14, 'TABLE', { size: 8, bold: true, color: '1 1 1' });
    text(M + 102, y - 14, 'TIME', { size: 8, bold: true, color: '1 1 1' });
    text(M + 152, y - 14, 'ITEMS', { size: 8, bold: true, color: '1 1 1' });
    text(M + 372, y - 14, 'PAYMENT', { size: 8, bold: true, color: '1 1 1' });
    text(W - M - 8, y - 14, 'TOTAL', { size: 8, bold: true, color: '1 1 1', align: 'right' });
    y -= 22;
  };

  drawOrdersHeader();

  if (orderList.length === 0) {
    rect(M, y - 24, contentW, 24, { fill: '1 1 1', stroke: '0.886 0.910 0.941' });
    text(M + 10, y - 15, 'No active or completed orders recorded today.', { size: 8.5, color: '0.392 0.455 0.545' });
    y -= 24;
  } else {
    orderList.forEach((ord, idx) => {
      if (y < 92) {
        finishPage(pages.length + 1);
        y = H - 56;
        drawOrdersHeader();
      }
      const rowH = 22;
      rect(M, y - rowH, contentW, rowH, {
        fill: idx % 2 === 0 ? '1 1 1' : '0.973 0.980 0.988',
        stroke: '0.925 0.941 0.961',
      });
      const timeLabel = new Date(ord.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
      const itemsText = (ord.items || []).map((i) => `${i.quantity}x ${i.item_name}`).join(', ');
      const payLabel = `${(ord.payment_method || 'pending').toUpperCase()} / ${(ord.payment_status || 'unpaid').toUpperCase()}`;

      text(M + 8, y - 14, `#${ord.order_number}`, { size: 8.5, bold: true });
      text(M + 58, y - 14, ord.table_code || '-', { size: 8.5, bold: true, color: '0.145 0.388 0.922' });
      text(M + 102, y - 14, timeLabel, { size: 8, color: '0.392 0.455 0.545' });
      text(M + 152, y - 14, truncate(itemsText, 38), { size: 8 });
      text(M + 372, y - 14, truncate(payLabel, 18), { size: 7.5, color: '0.278 0.333 0.412' });
      text(W - M - 8, y - 14, pdfMoney(ord.total_amount, currency), { size: 8.5, bold: true, align: 'right' });
      y -= rowH;
    });
  }

  // Grand total footer bar inside invoice
  if (y < 84) {
    finishPage(pages.length + 1);
    y = H - 56;
  }
  rect(M, y - 28, contentW, 28, { fill: '0.937 0.965 1', stroke: '0.145 0.388 0.922' });
  text(M + 10, y - 17, `GRAND TOTAL (${orderList.length} ORDERS | SUBTOTAL ${pdfMoney(subtotal, currency)} + TAX ${pdfMoney(taxTotal, currency)})`, {
    size: 8.5,
    bold: true,
    color: '0.118 0.251 0.686',
  });
  text(W - M - 10, y - 17, pdfMoney(grandTotal, currency), {
    size: 11,
    bold: true,
    color: '0.145 0.388 0.922',
    align: 'right',
  });

  finishPage(pages.length + 1);

  // Assemble valid PDF 1.4 binary object table with accurate byte xref
  // Objects:
  // 1: Catalog -> 2
  // 2: Pages -> kids [...]
  // 3: Font F1 (Helvetica)
  // 4: Font F2 (Helvetica-Bold)
  // For each page i: pageObj (5 + i*2), contentObj (6 + i*2)
  const objects = [];
  const pageObjNums = pages.map((_, idx) => 5 + idx * 2);

  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>';

  const encoder = new TextEncoder();
  pages.forEach((streamStr, idx) => {
    const pNum = 5 + idx * 2;
    const cNum = 6 + idx * 2;
    const streamBytes = encoder.encode(streamStr).length;
    objects[pNum] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cNum} 0 R >>`;
    objects[cNum] = `<< /Length ${streamBytes} >>\nstream\n${streamStr}\nendstream`;
  });

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 1; i < objects.length; i++) {
    offsets[i] = encoder.encode(pdf).length;
    pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }

  const xrefOffset = encoder.encode(pdf).length;
  pdf += `xref\n0 ${objects.length}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return encoder.encode(pdf);
}

export function downloadDailySalesInvoicePdf({ settings, sales, orders }) {
  const bytes = buildDailySalesInvoicePdfBytes({ settings, sales, orders });
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const reportDate = sales?.reportDate || new Date().toISOString().slice(0, 10);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Gusto-Daily-Invoice-${reportDate}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
