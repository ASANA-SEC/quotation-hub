// Quotation documents: the Commercial Proposal (prices) and the Technical Proposal (same, prices shown as QUOTED),
// as PDF (jsPDF + AutoTable), Excel (ExcelJS, with formulas) and the on-screen preview (HTML).
(function () {
  'use strict';
  const CFG = window.APP_CONFIG || {};
  const CO = CFG.COMPANY || {};

  const LIBS = {
    pdf: ['https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js', 'https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js'],
    excel: ['https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js'],
  };
  const loaded = {};
  function loadScript(src) {
    if (!loaded[src]) {
      loaded[src] = new Promise((resolve, reject) => {
        const el = document.createElement('script');
        el.src = src;
        el.onload = resolve;
        el.onerror = () => { delete loaded[src]; reject(new Error('Could not load the document tool. Check your internet connection and try again.')); };
        document.head.appendChild(el);
      });
    }
    return loaded[src];
  }
  async function need(kind) { for (const src of LIBS[kind]) await loadScript(src); }

  let logoPromise;
  function logoData() {
    if (!logoPromise) {
      // Flatten the transparent logo onto white: jsPDF turns PNG transparency into a black box.
      logoPromise = new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas');
          c.width = img.naturalWidth; c.height = img.naturalHeight;
          const g = c.getContext('2d');
          g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
          g.drawImage(img, 0, 0);
          resolve(c.toDataURL('image/png'));
        };
        img.onerror = () => resolve(null);
        img.src = 'assets/logo.png';
      });
    }
    return logoPromise;
  }

  // ------------------------------------------------------------ the document model

  const nf2 = new Intl.NumberFormat('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const nfq = new Intl.NumberFormat('en-MY', { maximumFractionDigits: 4 });
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function longDate(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    if (!m) return '';
    const d = +m[3];
    const suf = d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th';
    return d + suf + ' ' + MONTHS[+m[2] - 1] + ' ' + m[1];
  }
  const blank = (v) => v === '' || v === null || v === undefined;
  const qtyText = (x) => (blank(x.qty) ? '' : nfq.format(x.qty)) + (x.uom ? (blank(x.qty) ? '' : ' ') + x.uom : '');
  const money = (n) => nf2.format(Number(n) || 0);

  const FX_1 = 'In the event that the exchange rate on the day of payment for the materials/goods increases or decreases not exceeding 2.5% from the Exchange Rate, the parties shall allow and agree for such fluctuation. for the avoidance of doubt, in the event of any payment is made after the due date of payment, the exchange rate which is applicable shall be the exchange rate on the last date where such payment is due.';
  const FX_2 = 'In the event that the exchange rate on the day of payment for the materials/goods increases or decreases by more than 2.5% from the Exchange Rate ("Differential Sum"), the rate of exchange to be used shall be the prevailing exchange rate on the day of payment of telegraphic transfer published in the opening of business rate sheet by Malayan Banking Berhad Kuala Lumpur and the party so affected by such increase or decrease shall reimburse the other party on the Differential Sum by issuing invoice to the other party. If such day falls on a day where the rate is not available, the exchange rate quoted immediately before such day shall be used.';
  const CLOSING = 'We appreciate your kind interest in our company\'s product and service offering. We hope that our quotation meets your technical and commercial requirement. For further queries, please do not hesitate to contact us and we look forward to hearing from your kind self again soon with a favorable response.';

  /** The standard terms and conditions with this quotation's values, then the user's extra remarks. */
  function terms(d) {
    const cur = Core.currencyOf(d);
    const t = [
      { text: 'Prices quoted are in ' + Core.CURRENCIES[cur].label },
      { text: 'Payment terms : ' + d.paymentTerms },
    ];
    if (d.paymentMilestone) t.push({ text: 'Payment Milestone: ' + d.paymentMilestone });
    t.push(
      { text: 'Delivery Terms: ' + d.deliveryTerms },
      { text: 'Delivery Time : ' + d.deliveryTime },
      { text: 'Validity of quotation : ' + d.validity },
      { text: 'We reserve the right to re-quote in the event the specification, work scope or quantity deviate.' },
      { text: 'We reserve the right to add, vary or amend the SST rate or sum in accordance with the applicable SST legislation as set out by the Royal Malaysian Custom Department.' },
      { text: 'All Site manday Claim base on Timesheet and the stated rate in this quotation.' },
    );
    // Ties Ringgit prices to the USD rate, so only for Ringgit quotations.
    if (d.exchangeRate && cur === 'MYR') t.push({ text: 'The prices quoted herein relation to the materials/Goods supplied shall be base on the exchange rate of ' + d.exchangeRate + ' against to the USD (The exchange rate).', paras: [FX_1, FX_2] });
    t.push({ text: 'Warranty: 12 Months from the date of site installation and commissioning or 12 months from the delivery date whichever is earlier.' });
    String(d.remarks || '').split('\n').map((x) => x.trim()).filter(Boolean).forEach((x) => t.push({ text: x, remark: true }));
    return t.map((x, i) => Object.assign({ n: i + 1 }, x));
  }

  /**
   * kind: 'cp' (Commercial Proposal) or 'tp' (Technical Proposal).
   * src: the quotation, or one of its kept revisions from the history.
   */
  function model(src, kind) {
    const d = src.data || {};
    let no = 0;
    const rows = (d.items || []).map((it) => {
      if (it.type === 'heading') return { t: 'heading', text: it.text };
      no++;
      const subs = (it.subs || []).map((s, i) => ({ n: i + 1, desc: s.desc, qty: s.qty, uom: s.uom, price: s.price, total: Core.lineTotal(s) }));
      return { t: 'item', no, desc: it.desc, qty: it.qty, uom: it.uom, price: it.price, total: subs.length ? '' : Core.lineTotal(it), subs, note: it.note };
    });
    const tp = kind === 'tp';
    const label = tp ? 'Technical Proposal' : 'Commercial Proposal';
    const subj = String(d.subject || '').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 50).trim();
    // Column and total labels as in the sample: "Unit Price (MYR)", "Total Price (MYR )", "TOTAL (RM) =".
    const cur = Core.CURRENCIES[Core.currencyOf(d)];
    return {
      kind, tp, label, title: tp ? 'TECHNICAL' : 'COMMERCIAL', quoteNo: src.quoteNo, draft: src.status !== 'approved',
      cur, unitHead: 'Unit Price\n(' + cur.code + ')', totalHead: 'Total Price\n(' + cur.code + ' )', totalLabel: 'TOTAL (' + cur.short + ') =',
      d, rows, total: Core.grandTotal(d), terms: terms(d), date: longDate(d.date),
      fileName: label + '_' + String(src.quoteNo || '').replace(/\//g, '_') + (subj ? ' - ' + subj : ''),
    };
  }

  // jsPDF's built-in fonts cover Western European text only; swap the usual look-alikes.
  function san(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/[“”„″]/g, '"').replace(/[‘’′]/g, "'").replace(/[–—−]/g, '-')
      .replace(/…/g, '...').replace(/•/g, '-').replace(/\t/g, ' ').replace(/[^\n\x20-\x7E -ÿ]/g, '?');
  }

  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  // ------------------------------------------------------------ PDF

  async function pdf(m, opts) {
    await need('pdf');
    const logo = await logoData();
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
    const L = 12, R = 198, PW = 210, PH = 297, BOTTOM = 16;
    const d = m.d;
    const LH = (pt) => pt * 1.18 / 2.835; // line height in mm for a font size in pt

    // ---- page header (logo, company, title, quotation details, subject); returns where the table starts
    function header() {
      if (logo) doc.addImage(logo, 'PNG', L + 1, 8, 40, 17.2);
      doc.setTextColor(0);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(15);
      const name = san(CO.name || '');
      doc.text(name, 57, 14);
      const nw = doc.getTextWidth(name);
      doc.setFontSize(7);
      doc.text(san(CO.regNo || ''), 57 + nw + 1.5, 14);
      doc.setFontSize(6.8);
      const cx = 57 + nw / 2;
      let ay = 18;
      (CO.address || []).concat([CO.contact || '', CO.email || '']).filter(Boolean).forEach((line) => { doc.text(san(line), cx, ay, { align: 'center' }); ay += 3.1; });
      doc.setFontSize(13);
      doc.text(m.title, 150, 24);
      doc.text('PROPOSAL', 150, 29.5);

      // Quotation details
      doc.setFontSize(7.6);
      const lh = LH(7.6);
      const lx = L + 2, cl = L + 18, vx = L + 21, vw = 118 - vx;
      let y = 38;
      const left = (label, value, bold) => {
        doc.setFont('helvetica', 'normal');
        if (label) { doc.text(label, lx, y); doc.text(':', cl, y); }
        doc.setFont('helvetica', bold ? 'bold' : 'normal');
        const lines = doc.splitTextToSize(san(value), vw);
        doc.text(lines, vx, y);
        y += lines.length * lh;
      };
      left('Company', d.company, true);
      String(d.address || '').split('\n').forEach((a) => { doc.setFont('helvetica', 'normal'); const ls = doc.splitTextToSize(san(a), vw); doc.text(ls, vx, y); y += ls.length * lh; });
      left('Attention', d.attention, true);
      left('Tel', d.tel);
      left('Fax', d.fax);

      let ry = 38;
      const rl = 159, rv = 161;
      [['Account Manager', d.accountManager], ['H/P No.', d.hp], ['Date', m.date], ['Quote no', m.quoteNo], ['Your Ref', d.yourRef]].forEach(([k, v]) => {
        doc.setFont('helvetica', 'normal');
        doc.text(k, rl - 1.5, ry, { align: 'right' });
        doc.text(':', rl, ry);
        const ls = doc.splitTextToSize(san(v), R - rv);
        doc.text(ls, rv, ry);
        ry += ls.length * lh;
      });
      y = Math.max(y, ry) + 2.5;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.text('Subject', lx, y);
      doc.text(':', cl, y);
      const sl = doc.splitTextToSize(san(d.subject), R - vx);
      doc.text(sl, vx, y);
      y += sl.length * LH(8) + 2;
      return y;
    }

    const top = header();
    const H = (s) => ({ content: s, styles: { fontStyle: 'bold', halign: 'center', valign: 'middle' } });
    const body = [];
    const tagged = []; // per body row: what to draw by hand (underline, boxes)
    const price = (v) => (m.tp ? 'QUOTED' : blank(v) ? '' : money(v));
    const tot = (v, x) => (m.tp ? 'QUOTED' : (blank(x.qty) || blank(x.price)) ? '' : money(v));
    m.rows.forEach((r) => {
      if (r.t === 'heading') {
        body.push(['', { content: san(r.text), styles: { fontStyle: 'bold' } }, '', '', '']);
        tagged.push({ underline: true });
        return;
      }
      const last = !r.subs.length && !r.note;
      const gap = (isLast) => ({ cellPadding: { top: 1, bottom: isLast ? 5 : 0.6, left: 1.5, right: 1.5 } });
      if (r.subs.length) {
        body.push([{ content: String(r.no), styles: gap(false) }, { content: san(r.desc), styles: gap(false) }, '', '', '']);
        tagged.push({});
        r.subs.forEach((s, i) => {
          const isLast = i === r.subs.length - 1 && !r.note;
          body.push(['', { content: '   ' + s.n + '   ' + san(s.desc), styles: gap(isLast) }, { content: qtyText(s), styles: gap(isLast) }, { content: price(s.price), styles: gap(isLast) }, { content: tot(s.total, s), styles: gap(isLast) }]);
          tagged.push({});
        });
        if (r.note) { body.push(['', { content: san(r.note), styles: gap(true) }, '', '', '']); tagged.push({}); }
      } else {
        const st = gap(true);
        body.push([{ content: String(r.no), styles: st }, { content: san(r.desc) + (r.note ? '\n' + san(r.note) : ''), styles: st }, { content: qtyText(r), styles: st }, { content: price(r.price), styles: st }, { content: tot(r.total, r), styles: st }]);
        tagged.push({});
      }
      void last;
    });
    body.push([{ content: m.totalLabel, colSpan: 4, styles: { halign: 'right', fontStyle: 'bold' } }, { content: m.tp ? 'QUOTED' : money(m.total), styles: { fontStyle: 'bold' } }]);
    tagged.push({ total: true });

    doc.setLineWidth(0.3);
    doc.setDrawColor(0);
    let pageFresh = false;
    doc.autoTable({
      startY: top,
      margin: { top, left: L, right: PW - R, bottom: BOTTOM },
      head: [[H('Item No'), H('Description'), H('Qty'), H(m.unitHead), H(m.totalHead)]],
      body,
      theme: 'plain',
      rowPageBreak: 'avoid',
      styles: { font: 'helvetica', fontSize: 7.4, textColor: 20, valign: 'top', overflow: 'linebreak', cellPadding: { top: 1, bottom: 1, left: 1.5, right: 1.5 } },
      headStyles: { lineWidth: 0.3, lineColor: 0, fontSize: 7.2, cellPadding: 1 },
      columnStyles: { 0: { cellWidth: 16, halign: 'center' }, 1: { cellWidth: 106 }, 2: { cellWidth: 22, halign: 'right' }, 3: { cellWidth: 21, halign: 'right' }, 4: { cellWidth: 21, halign: 'right' } },
      didDrawPage: () => { if (pageFresh) header(); pageFresh = true; },
      didDrawCell: (c) => {
        if (c.section !== 'body') return;
        const tag = tagged[c.row.index] || {};
        doc.setLineWidth(0.3);
        if (tag.total) {
          doc.rect(c.cell.x, c.cell.y, c.cell.width, c.cell.height);
          return;
        }
        doc.line(c.cell.x, c.cell.y, c.cell.x, c.cell.y + c.cell.height);
        if (c.column.index === 4) doc.line(c.cell.x + c.cell.width, c.cell.y, c.cell.x + c.cell.width, c.cell.y + c.cell.height);
        if (tag.underline && c.column.index === 1) {
          const lines = Array.isArray(c.cell.text) ? c.cell.text : [c.cell.text];
          const fs = c.cell.styles.fontSize;
          lines.forEach((ln, i) => {
            const yy = c.cell.y + 1 + (i + 1) * LH(fs) - 0.4;
            doc.setLineWidth(0.15);
            doc.line(c.cell.x + 1.5, yy, c.cell.x + 1.5 + doc.getTextWidth(ln), yy);
          });
        }
      },
    });

    // ---- terms and conditions, closing note, signatures
    let y = doc.lastAutoTable.finalY;
    if (PH - BOTTOM - y < 75) { doc.addPage(); y = header(); } else y += 5;
    const tb = [[{ content: 'TERMS AND CONDITIONS', colSpan: 2, styles: { fontStyle: 'bold', halign: 'left', cellPadding: { top: 1.5, bottom: 0.8, left: 15.5, right: 2 } } }]];
    const tt = [{ underline: true }];
    m.terms.forEach((t) => {
      tb.push([String(t.n), san(t.text)]);
      tt.push({});
      (t.paras || []).forEach((p) => { tb.push(['', san(p)]); tt.push({}); });
    });
    tb.push([{ content: san(CLOSING), colSpan: 2, styles: { halign: 'center', cellPadding: { top: 3, bottom: 3, left: 6, right: 6 } } }]);
    tt.push({ closing: true });
    pageFresh = false;
    doc.autoTable({
      startY: y,
      margin: { top, left: L, right: PW - R, bottom: BOTTOM },
      body: tb,
      theme: 'plain',
      rowPageBreak: 'avoid',
      styles: { font: 'helvetica', fontSize: 7.4, textColor: 20, valign: 'top', overflow: 'linebreak', cellPadding: { top: 0.6, bottom: 0.6, left: 1.5, right: 2 } },
      columnStyles: { 0: { cellWidth: 14, halign: 'center' }, 1: { cellWidth: 172 } },
      didDrawPage: () => { if (pageFresh) header(); pageFresh = true; },
      didDrawCell: (c) => {
        const tag = tt[c.row.index] || {};
        const x2 = c.cell.x + c.cell.width, y2 = c.cell.y + c.cell.height;
        doc.setLineWidth(0.3);
        if (tag.closing) { doc.rect(c.cell.x, c.cell.y, c.cell.width, c.cell.height); return; }
        if (c.column.index === 0) doc.line(c.cell.x, c.cell.y, c.cell.x, y2);
        if (c.column.index === 1 || c.cell.colSpan === 2) doc.line(x2, c.cell.y, x2, y2);
        if (c.row.index === 0) doc.line(c.cell.x, c.cell.y, x2, c.cell.y);
        if (tag.underline) {
          const ln = Array.isArray(c.cell.text) ? c.cell.text[0] : c.cell.text;
          const yy = c.cell.y + 1.5 + LH(c.cell.styles.fontSize) - 0.4;
          doc.setLineWidth(0.15);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(c.cell.styles.fontSize);
          doc.line(c.cell.x + 15.5, yy, c.cell.x + 15.5 + doc.getTextWidth(ln), yy);
        }
      },
    });
    y = doc.lastAutoTable.finalY + 9;
    if (y > PH - BOTTOM - 14) { doc.addPage(); y = header() + 6; }
    doc.setFontSize(7.6);
    doc.setFont('helvetica', 'normal');
    doc.text('Prepared by,', L + 2, y);
    doc.text('Approved by,', 140, y);
    doc.setLineWidth(0.2);
    doc.line(140, y + 0.6, 182, y + 0.6);
    doc.setFont('helvetica', 'bold');
    doc.text('(' + san(d.preparedBy) + ')', L + 2, y + 4);
    doc.text(san(d.approvedBy), 140, y + 4);

    // ---- page numbers and the DRAFT mark
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      doc.setPage(i);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(0);
      doc.text('Page ' + i + ' of ' + n, PW / 2, PH - 8, { align: 'center' });
      if (m.draft) {
        doc.saveGraphicsState();
        doc.setGState(new doc.GState({ opacity: 0.13 }));
        doc.setTextColor(200, 0, 0);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(110);
        doc.text('DRAFT', 48, 225, { angle: 40 });
        doc.restoreGraphicsState();
        doc.setTextColor(0);
      }
    }
    if (opts && opts.blob) return doc.output('blob');
    doc.save(m.fileName + '.pdf');
    return null;
  }

  // ------------------------------------------------------------ Excel

  function lineCount(text, perLine) {
    return String(text || '').split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0);
  }

  async function xlsx(m, opts) {
    await need('excel');
    const logo = await logoData();
    const d = m.d;
    const wb = new window.ExcelJS.Workbook();
    wb.creator = 'Quotation Hub';
    wb.created = new Date();
    const ws = wb.addWorksheet(m.label, {
      views: [{ showGridLines: false }],
      pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true, margins: { left: 0.35, right: 0.35, top: 0.45, bottom: 0.6, header: 0.25, footer: 0.3 } },
    });
    ws.columns = [{ width: 8 }, { width: 60 }, { width: 8 }, { width: 9 }, { width: 14 }, { width: 16 }];
    const font = (o) => Object.assign({ name: 'Arial', size: 9 }, o || {});
    const thin = { style: 'thin', color: { argb: 'FF000000' } };
    const med = { style: 'medium', color: { argb: 'FF000000' } };
    let r = 1;
    const cell = (ref) => ws.getCell(ref);
    const put = (ref, value, f, align) => { const c = cell(ref); c.value = value; c.font = font(f); c.alignment = Object.assign({ vertical: 'top', wrapText: true }, align || {}); return c; };

    // ---- letterhead
    if (logo) {
      const id = wb.addImage({ base64: logo, extension: 'png' });
      ws.addImage(id, { tl: { col: 0.15, row: 0.2 }, ext: { width: 150, height: 65 } });
    }
    ws.mergeCells('B1:F1');
    put('B1', { richText: [{ text: (CO.name || '') + ' ', font: font({ bold: true, size: 15 }) }, { text: CO.regNo || '', font: font({ bold: true, size: 8 }) }] }, null, { horizontal: 'center', vertical: 'middle', wrapText: false });
    ws.getRow(1).height = 24;
    const lh = (CO.address || []).concat([CO.contact || '', CO.email || '']).filter(Boolean);
    lh.forEach((line, i) => {
      const rr = 2 + i;
      ws.mergeCells(`B${rr}:D${rr}`);
      put(`B${rr}`, line, { bold: true, size: 7.5 }, { horizontal: 'center', vertical: 'middle', wrapText: false });
      ws.getRow(rr).height = 11;
    });
    ws.mergeCells(`E2:F${Math.max(3, 1 + lh.length)}`);
    put('E2', m.title + ' PROPOSAL', { bold: true, size: 13 }, { horizontal: 'left', vertical: 'middle' });
    r = 2 + lh.length;
    if (m.draft) {
      ws.mergeCells(`A${r}:F${r}`);
      put(`A${r}`, 'DRAFT — NOT APPROVED. Do not send to the client.', { bold: true, size: 10, color: { argb: 'FFC00000' } }, { horizontal: 'center', vertical: 'middle' });
    }
    ws.getRow(r).height = 16;
    r++;

    // ---- quotation details
    const left = [['Company', d.company, true]];
    String(d.address || '').split('\n').forEach((a) => left.push(['', a, false]));
    left.push(['Attention', d.attention, true], ['Tel', d.tel, false], ['Fax', d.fax, false]);
    const right = [['Account Manager', d.accountManager], ['H/P No.', d.hp], ['Date', m.date], ['Quote no', m.quoteNo], ['Your Ref', d.yourRef]];
    const rows = Math.max(left.length, right.length);
    for (let i = 0; i < rows; i++) {
      const rr = r + i;
      const lf = left[i];
      if (lf) {
        if (lf[0]) put(`A${rr}`, lf[0], { size: 8.5 });
        put(`B${rr}`, (lf[0] ? ': ' : '  ') + (lf[1] || ''), { size: 8.5, bold: lf[2] }, { wrapText: false });
      }
      const rt = right[i];
      if (rt) {
        ws.mergeCells(`C${rr}:D${rr}`);
        put(`C${rr}`, rt[0] + ' :', { size: 8.5 }, { horizontal: 'right', wrapText: false });
        ws.mergeCells(`E${rr}:F${rr}`);
        put(`E${rr}`, rt[1] || '', { size: 8.5 }, { wrapText: false });
      }
      ws.getRow(rr).height = 12;
    }
    r += rows + 1;
    put(`A${r}`, 'Subject', { bold: true, size: 9 });
    ws.mergeCells(`B${r}:F${r}`);
    put(`B${r}`, ': ' + d.subject, { bold: true, size: 9 });
    ws.getRow(r).height = Math.max(13, lineCount(d.subject, 100) * 12 + 2);
    r += 2;

    // ---- line items
    const hr = r;
    ['Item No', 'Description', 'Qty', '', m.unitHead, m.totalHead].forEach((t, i) => {
      const c = ws.getRow(hr).getCell(i + 1);
      c.value = t;
      c.font = font({ bold: true, size: 8.5 });
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      c.border = { top: med, bottom: med, left: i === 3 ? undefined : thin, right: i === 2 ? undefined : thin };
    });
    ws.mergeCells(`C${hr}:D${hr}`);
    ws.getRow(hr).height = 26;
    ws.pageSetup.printTitlesRow = `1:${hr}`;
    r++;
    const first = r;
    const sides = (rr) => {
      const row = ws.getRow(rr);
      [1, 2, 4, 5, 6].forEach((col) => { row.getCell(col).border = Object.assign({}, row.getCell(col).border, { right: thin }); });
      row.getCell(1).border = Object.assign({}, row.getCell(1).border, { left: thin });
    };
    const money2 = '#,##0.00';
    const line = (x, descText, no) => {
      const row = ws.getRow(r);
      if (no !== undefined && no !== '') { row.getCell(1).value = no; row.getCell(1).alignment = { horizontal: 'center', vertical: 'top' }; }
      row.getCell(2).value = descText;
      row.getCell(2).alignment = { vertical: 'top', wrapText: true };
      if (x) {
        if (!blank(x.qty)) row.getCell(3).value = Number(x.qty);
        row.getCell(3).alignment = { horizontal: 'right', vertical: 'top' };
        row.getCell(4).value = x.uom || '';
        row.getCell(4).alignment = { horizontal: 'left', vertical: 'top' };
        if (m.tp) {
          row.getCell(5).value = 'QUOTED';
          row.getCell(6).value = 'QUOTED';
          row.getCell(5).alignment = row.getCell(6).alignment = { horizontal: 'center', vertical: 'top' };
        } else {
          if (!blank(x.price)) row.getCell(5).value = Number(x.price);
          row.getCell(5).numFmt = money2;
          row.getCell(5).alignment = { horizontal: 'right', vertical: 'top' };
          row.getCell(6).value = { formula: `IF(OR(C${r}="",E${r}=""),"",C${r}*E${r})`, result: (blank(x.qty) || blank(x.price)) ? '' : Core.lineTotal(x) };
          row.getCell(6).numFmt = money2;
          row.getCell(6).alignment = { horizontal: 'right', vertical: 'top' };
        }
      }
      for (let c = 1; c <= 6; c++) row.getCell(c).font = row.getCell(c).font && row.getCell(c).font.bold ? row.getCell(c).font : font();
      row.height = Math.max(12.5, lineCount(descText && descText.richText ? descText.richText.map((t) => t.text).join('') : descText, 66) * 11.5 + 2);
      sides(r);
      r++;
    };
    const spacer = () => { ws.getRow(r).height = 9; sides(r); r++; };
    m.rows.forEach((x) => {
      if (x.t === 'heading') {
        line(null, x.text);
        ws.getRow(r - 1).getCell(2).font = font({ bold: true, underline: true });
        return;
      }
      if (x.subs.length) {
        line(null, x.desc, x.no);
        x.subs.forEach((s) => line(s, '      ' + s.n + '   ' + s.desc));
        if (x.note) line(null, x.note);
      } else {
        line(x, x.desc + (x.note ? '\n' + x.note : ''), x.no);
      }
      spacer();
    });
    const last = r - 1;
    ws.mergeCells(`A${r}:E${r}`);
    put(`A${r}`, m.totalLabel, { bold: true }, { horizontal: 'right', vertical: 'middle' });
    const tc = cell(`F${r}`);
    tc.value = m.tp ? 'QUOTED' : { formula: `SUM(F${first}:F${last})`, result: m.total };
    tc.numFmt = money2;
    tc.font = font({ bold: true });
    tc.alignment = { horizontal: m.tp ? 'center' : 'right', vertical: 'middle' };
    for (let c = 1; c <= 6; c++) ws.getRow(r).getCell(c).border = { top: med, bottom: med, left: c === 1 || c === 6 ? thin : undefined, right: c >= 5 ? thin : undefined };
    ws.getRow(r).height = 16;
    r += 2;

    // ---- terms and conditions
    const tStart = r;
    const box = (rr, isTop) => {
      const row = ws.getRow(rr);
      row.getCell(1).border = Object.assign({ left: thin }, isTop ? { top: thin } : {});
      for (let c = 2; c <= 6; c++) row.getCell(c).border = Object.assign(c === 6 ? { right: thin } : {}, isTop ? { top: thin } : {});
    };
    ws.mergeCells(`B${r}:F${r}`);
    put(`B${r}`, 'TERMS AND CONDITIONS', { bold: true, underline: true });
    box(r, true);
    ws.getRow(r).height = 14;
    r++;
    const termRow = (n, text) => {
      if (n) put(`A${r}`, n, {}, { horizontal: 'center' });
      ws.mergeCells(`B${r}:F${r}`);
      put(`B${r}`, text);
      ws.getRow(r).height = Math.max(12.5, lineCount(text, 105) * 11.5 + 2);
      box(r, false);
      r++;
    };
    m.terms.forEach((t) => { termRow(t.n, t.text); (t.paras || []).forEach((p) => termRow('', p)); });
    ws.mergeCells(`A${r}:F${r}`);
    put(`A${r}`, CLOSING, {}, { horizontal: 'center', vertical: 'middle' });
    for (let c = 1; c <= 6; c++) ws.getRow(r).getCell(c).border = { top: thin, bottom: thin, left: c === 1 ? thin : undefined, right: c === 6 ? thin : undefined };
    ws.getRow(r).height = lineCount(CLOSING, 115) * 11.5 + 8;
    void tStart;
    r += 3;
    put(`A${r}`, 'Prepared by,', {}, { wrapText: false });
    ws.mergeCells(`E${r}:F${r}`);
    put(`E${r}`, 'Approved by, ____________', {}, { wrapText: false });
    r++;
    put(`A${r}`, '(' + d.preparedBy + ')', { bold: true }, { wrapText: false });
    ws.mergeCells(`E${r}:F${r}`);
    put(`E${r}`, d.approvedBy, { bold: true }, { wrapText: false });

    ws.headerFooter.oddFooter = '&C&8Page &P of &N';
    if (m.draft) ws.headerFooter.oddHeader = '&C&"Arial,Bold"&12&KC00000DRAFT — NOT APPROVED';
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    if (opts && opts.blob) return blob;
    saveBlob(blob, m.fileName + '.xlsx');
  }

  // ------------------------------------------------------------ on-screen preview

  function esc(v) {
    return String(v === null || v === undefined ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  const br = (v) => esc(v).replace(/\n/g, '<br>');
  function html(m) {
    const d = m.d;
    const price = (v) => (m.tp ? 'QUOTED' : blank(v) ? '' : money(v));
    const tot = (x) => (m.tp ? 'QUOTED' : (blank(x.qty) || blank(x.price)) ? '' : money(Core.lineTotal(x)));
    const rows = m.rows.map((r) => {
      if (r.t === 'heading') return `<tr><td></td><td><b><u>${br(r.text)}</u></b></td><td></td><td></td><td></td></tr>`;
      if (r.subs.length) {
        return `<tr><td class="c">${r.no}</td><td>${br(r.desc)}</td><td></td><td></td><td></td></tr>`
          + r.subs.map((s) => `<tr class="sub"><td></td><td><span class="sn">${s.n}</span>${br(s.desc)}</td><td class="r">${esc(qtyText(s))}</td><td class="r">${price(s.price)}</td><td class="r">${tot(s)}</td></tr>`).join('')
          + (r.note ? `<tr><td></td><td>${br(r.note)}</td><td></td><td></td><td></td></tr>` : '') + '<tr class="gap"><td></td><td></td><td></td><td></td><td></td></tr>';
      }
      return `<tr><td class="c">${r.no}</td><td>${br(r.desc)}${r.note ? '<br>' + br(r.note) : ''}</td><td class="r">${esc(qtyText(r))}</td><td class="r">${price(r.price)}</td><td class="r">${tot(r)}</td></tr><tr class="gap"><td></td><td></td><td></td><td></td><td></td></tr>`;
    }).join('');
    return `<div class="paper${m.draft ? ' is-draft' : ''}">
      ${m.draft ? '<div class="wm" aria-hidden="true">DRAFT</div>' : ''}
      <div class="lh"><img src="assets/logo.png" alt=""><div class="co"><b class="nm">${esc(CO.name)}</b> <small>${esc(CO.regNo)}</small>
        <div class="ad">${(CO.address || []).concat([CO.contact || '', CO.email || '']).filter(Boolean).map(esc).join('<br>')}</div></div>
        <div class="ttl">${m.title}<br>PROPOSAL</div></div>
      <div class="det"><table class="kv"><tbody>
          <tr><td>Company</td><td>:</td><td><b>${esc(d.company)}</b><br>${br(d.address)}</td></tr>
          <tr><td>Attention</td><td>:</td><td><b>${esc(d.attention)}</b></td></tr>
          <tr><td>Tel</td><td>:</td><td>${esc(d.tel)}</td></tr>
          <tr><td>Fax</td><td>:</td><td>${esc(d.fax)}</td></tr></tbody></table>
        <table class="kv r"><tbody>
          <tr><td>Account Manager</td><td>:</td><td>${esc(d.accountManager)}</td></tr>
          <tr><td>H/P No.</td><td>:</td><td>${esc(d.hp)}</td></tr>
          <tr><td>Date</td><td>:</td><td>${esc(m.date)}</td></tr>
          <tr><td>Quote no</td><td>:</td><td><b>${esc(m.quoteNo)}</b></td></tr>
          <tr><td>Your Ref</td><td>:</td><td>${esc(d.yourRef)}</td></tr></tbody></table></div>
      <div class="subj"><b>Subject</b><b>:</b><b>${br(d.subject)}</b></div>
      <table class="lines"><thead><tr><th>Item No</th><th>Description</th><th>Qty</th><th>${br(m.unitHead)}</th><th>${br(m.totalHead)}</th></tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><td colspan="4" class="r"><b>${esc(m.totalLabel)}</b></td><td class="r"><b>${m.tp ? 'QUOTED' : money(m.total)}</b></td></tr></tfoot></table>
      <table class="tc"><tbody><tr><td></td><td><b><u>TERMS AND CONDITIONS</u></b></td></tr>
        ${m.terms.map((t) => `<tr${t.remark ? ' class="rmk"' : ''}><td>${t.n}</td><td>${esc(t.text)}${(t.paras || []).map((p) => `<p>${esc(p)}</p>`).join('')}</td></tr>`).join('')}
        <tr><td colspan="2" class="closing">${esc(CLOSING)}</td></tr></tbody></table>
      <div class="sig"><div>Prepared by,<br><b>(${esc(d.preparedBy)})</b></div><div>Approved by, <u>&emsp;&emsp;&emsp;&emsp;</u><br><b>${esc(d.approvedBy)}</b></div></div>
    </div>`;
  }

  window.Docs = { model, pdf, xlsx, html, longDate, need, saveBlob, money, qtyText };
})();
