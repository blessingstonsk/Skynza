import type { DB, Transaction } from './types';
import { loadLib } from './lazy';
import { indexDB, type Index } from './calc';

export function download(filename: string, data: BlobPart, mime: string) {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function txnRows(db: DB, txns: Transaction[], idx: Index = indexDB(db)) {
  const name = (id: string) => (id ? idx.cat.get(id)?.name ?? '' : '');
  const acc = (id: string) => (id ? idx.acc.get(id)?.name ?? '' : '');
  return [...txns]
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))
    .map((t) => ({
      Date: t.date,
      Type: t.type[0].toUpperCase() + t.type.slice(1),
      Category: name(t.categoryId),
      Subcategory: name(t.subcategoryId),
      Description: t.description,
      Amount: t.amount,
      'Payment Method': t.paymentMethod,
      Account: acc(t.accountId),
      'To Account': acc(t.toAccountId),
      Recurring: t.recurring ? 'Yes' : 'No',
      Frequency: t.frequency,
      Notes: t.notes,
      Receipt: t.receiptUrl.startsWith('data:') ? '(attached)' : t.receiptUrl,
    }));
}

const csvCell = (v: unknown) => {
  const s = String(v ?? '');
  // Guard against spreadsheet formula injection, then quote.
  const safe = /^[=+\-@]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export function toCSV(rows: Record<string, unknown>[]): string {
  if (!rows.length) return '';
  const head = Object.keys(rows[0]);
  return '﻿' + [head.join(','), ...rows.map((r) => head.map((h) => csvCell(r[h])).join(','))].join('\r\n');
}

export function exportCSV(filename: string, rows: Record<string, unknown>[]) {
  download(filename, toCSV(rows), 'text/csv;charset=utf-8');
}

/** Excel export. The Excel tool is fetched the first time (see lazy.ts); false if it couldn't be. */
export async function exportXLSX(filename: string, sheets: Record<string, Record<string, unknown>[]>): Promise<boolean> {
  let XLSX;
  try { XLSX = await loadLib('xlsx'); } catch { return false; } // the loader has already said what went wrong
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ '': 'No data' }]);
    const keys = Object.keys(rows[0] ?? {});
    ws['!cols'] = keys.map((k) => ({ wch: Math.min(40, Math.max(k.length, ...rows.slice(0, 200).map((r) => String(r[k] ?? '').length)) + 2) }));
    XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
  }
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  download(filename, out, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return true;
}

export function exportAllXLSX(db: DB) {
  const idx = indexDB(db);
  return exportXLSX(`expense-tracker-${new Date().toISOString().slice(0, 10)}.xlsx`, {
    Transactions: txnRows(db, db.transactions, idx),
    Categories: db.categories.map((c) => ({ Name: c.name, Type: c.type, Parent: c.parentId ? idx.cat.get(c.parentId)?.name : '', Nature: c.nature, Group: c.group, Archived: c.archived ? 'Yes' : '' })),
    Accounts: db.accounts.map((a) => ({ Name: a.name, Type: a.type, 'Opening Balance': a.openingBalance, 'Credit Limit': a.creditLimit || '', 'Due Day': a.dueDay || '' })),
    Budgets: db.budgets.map((b) => ({ Category: idx.cat.get(b.categoryId)?.name, Month: b.month, Amount: b.amount })),
    Recurring: db.recurring.map((r) => ({ Name: r.name, Type: r.type, Amount: r.amount, Category: idx.cat.get(r.categoryId)?.name, Frequency: r.frequency, 'Next Due': r.nextDue, Active: r.active ? 'Yes' : 'No' })),
    Goals: db.goals.map((g) => ({ Name: g.name, Target: g.target, Current: g.current, 'Target Date': g.targetDate, 'Monthly Contribution': g.monthlyContribution })),
    Debts: db.debts.map((d) => ({ Name: d.name, Lender: d.lender, Total: d.totalAmount, Outstanding: d.outstanding, EMI: d.emi, 'Interest %': d.interestRate, 'Due Day': d.dueDay, 'Remaining EMIs': d.remainingPayments })),
    People: db.people.map((p) => ({ Name: p.name, 'Full name': p.fullName, Group: p.group, Phone: p.phone, Note: p.note })),
    'Lend & Borrow': db.ious.map((o) => ({ Person: o.person, Type: o.direction === 'lent' ? 'Lent (they owe me)' : 'Borrowed (I owe)', Amount: o.amount, Repaid: o.repaid, Left: Math.max(0, o.amount - o.repaid), Date: o.date, 'Due Date': o.dueDate, Settled: o.settled ? 'Yes' : 'No', Note: o.note })),
  });
}

export function exportJSON(db: DB) {
  const payload = { app: 'expense-tracker', version: 1, exportedAt: new Date().toISOString(), data: db };
  download(`expense-tracker-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(payload, null, 2), 'application/json');
}

/** Plain-text PDF report. Amounts use "Rs." because the built-in PDF fonts have no ₹ glyph. */
export interface PdfSection { title: string; rows?: [string, string][]; table?: { head: string[]; body: (string | number)[][] } }
export async function exportPDF(filename: string, title: string, subtitle: string, sections: PdfSection[]): Promise<boolean> {
  let pdf;
  try { pdf = await loadLib('pdf'); } catch { return false; } // the loader has already said what went wrong
  const { jsPDF, autoTable } = pdf;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(title, 40, 50);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(100);
  doc.text(subtitle, 40, 68);
  doc.setTextColor(0);
  let y = 92;
  for (const s of sections) {
    if (y > 740) { doc.addPage(); y = 50; }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text(s.title, 40, y);
    y += 8;
    const head = s.table ? [s.table.head] : [['', '']];
    const body = s.table ? s.table.body : (s.rows ?? []);
    autoTable(doc, {
      startY: y,
      head: s.table ? head : undefined,
      body: body as (string | number)[][],
      margin: { left: 40, right: 40 },
      styles: { fontSize: 9, cellPadding: 4 },
      headStyles: { fillColor: [15, 118, 110] },
      columnStyles: s.table ? {} : { 1: { halign: 'right', fontStyle: 'bold' } },
      tableWidth: s.table ? 'auto' : Math.min(360, W - 80),
      theme: s.table ? 'striped' : 'plain',
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 26;
  }
  doc.save(filename);
  return true;
}

export const pdfMoney = (n: number) => `Rs. ${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(n)}`;
