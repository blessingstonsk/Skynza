import * as XLSX from 'xlsx';
import { readFileSync, existsSync } from 'node:fs';
import { parseWorkbook } from '../src/lib/importer';
import { emptyDB } from '../src/lib/defaults';

const file = 'Expense.xlsx';
describe.skipIf(!existsSync(file))('import original workbook', () => {
  it('parses day blocks from every month tab', () => {
    const wb = XLSX.read(readFileSync(file), { type: 'buffer', cellDates: false });
    const db = emptyDB();
    const res = parseWorkbook(wb, db, 'acc-bank', XLSX);
    expect(res.rows.length).toBeGreaterThan(300);
    expect(res.rows.every((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date))).toBe(true);
    expect(new Set(res.rows.map((r) => r.importKey)).size).toBe(res.rows.length);
    const again = parseWorkbook(wb, { ...db, transactions: res.rows.map((r) => ({ importKey: r.importKey } as any)) }, 'acc-bank', XLSX);
    expect(again.rows.every((r) => r.duplicate === 'exact' && !r.include)).toBe(true);
  });
});
