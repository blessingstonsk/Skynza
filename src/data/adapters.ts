import type { DB, Settings, TableName } from '../lib/types';
import { emptyDB } from '../lib/defaults';
import { normalizeDB } from './schema';

/** Storage backend. Google Apps Script (your Google Sheet) in production; browser storage for local dev. */
export interface Adapter {
  readonly kind: 'sheets' | 'local';
  readonly label: string;
  load(): Promise<DB>;
  upsert(table: TableName, records: object[]): Promise<void>;
  remove(table: TableName, ids: string[]): Promise<void>;
  saveSettings(s: Settings): Promise<void>;
  replaceAll(db: DB): Promise<void>;
  wipe(): Promise<void>;
  uploadReceipt(name: string, mime: string, base64: string): Promise<string>;
  setEmailReminders(enabled: boolean): Promise<void>;
  sheetUrl(): Promise<string>;
  /** Skynza AI mode (Claude through Apps Script). */
  aiStatus(): Promise<boolean>;
  aiSetKey(key: string): Promise<boolean>;
  aiChat(messages: { role: 'user' | 'assistant'; content: string }[], context: string, ids: AiIds): Promise<AiResult>;
}

export interface AiIds { categories: string[]; accounts: string[] }
/** Claude's reply: text plus any actions it proposes (each shown to the user as a card to confirm). */
export interface AiResult { text: string; actions: { name: string; input: Record<string, unknown> }[] }

// ------------------------------------------------------------------ Google Apps Script

declare const google: {
  script: { run: Record<string, (...args: unknown[]) => void> & { withSuccessHandler(fn: (v: unknown) => void): any } };
};

export const hasAppsScript = () => typeof google !== 'undefined' && !!google?.script?.run;

/** Calls a function in apps-script/Code.js. */
export function gas<T = unknown>(fn: string, ...args: unknown[]): Promise<T> {
  return new Promise((resolve, reject) => {
    google.script.run
      .withSuccessHandler((v: unknown) => resolve(v as T))
      .withFailureHandler((e: Error) => reject(new Error(e?.message || String(e))))
      [fn](...args);
  });
}

export class SheetsAdapter implements Adapter {
  readonly kind = 'sheets' as const;
  readonly label = 'Google Sheet';
  async load() {
    // index.html asked for the data while the app was still loading: use that answer (once).
    const w = window as unknown as { __skyEarly?: Promise<string> };
    const early = w.__skyEarly;
    w.__skyEarly = undefined;
    let raw: string;
    try {
      raw = early ? await early : await gas<string>('api_loadAll');
    } catch (e) {
      if (!early) throw e;
      raw = await gas<string>('api_loadAll'); // the early request failed: ask again the normal way
    }
    const data = JSON.parse(raw);
    if (data.fresh) {
      // First run: seed default categories/accounts into the sheet.
      const db = emptyDB();
      await gas('api_replaceAll', JSON.stringify(db));
      return db;
    }
    return normalizeDB(data);
  }
  upsert(table: TableName, records: object[]) { return gas<void>('api_upsert', table, JSON.stringify(records)); }
  remove(table: TableName, ids: string[]) { return gas<void>('api_remove', table, JSON.stringify(ids)); }
  saveSettings(s: Settings) { return gas<void>('api_saveSettings', JSON.stringify(s)); }
  replaceAll(db: DB) { return gas<void>('api_replaceAll', JSON.stringify(db)); }
  wipe() { return gas<void>('api_wipe'); }
  uploadReceipt(name: string, mime: string, base64: string) { return gas<string>('api_uploadReceipt', name, mime, base64); }
  setEmailReminders(enabled: boolean) { return gas<void>('api_setEmailReminders', enabled); }
  sheetUrl() { return gas<string>('api_sheetUrl'); }
  aiStatus() { return gas<boolean>('api_aiStatus'); }
  aiSetKey(key: string) { return gas<boolean>('api_aiSetKey', key); }
  async aiChat(messages: { role: 'user' | 'assistant'; content: string }[], context: string, ids: AiIds): Promise<AiResult> {
    const raw = await gas<string>('api_aiChat', JSON.stringify({ messages, context, ids }));
    try {
      const r = JSON.parse(raw);
      return { text: String(r.text ?? ''), actions: Array.isArray(r.actions) ? r.actions : [] };
    } catch { return { text: raw, actions: [] }; } // older backend: plain text
  }
}

// ------------------------------------------------------------------ Local (dev / offline demo)

const KEY = 'expense-tracker-db-v1';
export class LocalAdapter implements Adapter {
  readonly kind = 'local' as const;
  readonly label = 'This browser (local mode)';
  private db: DB | null = null;
  private read(): DB {
    if (this.db) return this.db;
    try {
      const s = localStorage.getItem(KEY);
      this.db = s ? normalizeDB(JSON.parse(s)) : emptyDB();
    } catch {
      this.db = emptyDB();
    }
    return this.db;
  }
  private write() {
    try { localStorage.setItem(KEY, JSON.stringify(this.db)); } catch (e) { throw new Error('Browser storage is full or blocked: ' + (e as Error).message); }
  }
  async load() { return structuredClone(this.read()); }
  async upsert(table: TableName, records: object[]) {
    const db = this.read();
    const list = db[table] as unknown as { id: string }[];
    const pos = new Map(list.map((r, i) => [r.id, i]));
    for (const r of records as { id: string }[]) {
      const i = pos.get(r.id);
      if (i === undefined) { pos.set(r.id, list.length); list.push(structuredClone(r)); } else list[i] = structuredClone(r);
    }
    this.write();
  }
  async remove(table: TableName, ids: string[]) {
    const db = this.read();
    const set = new Set(ids);
    (db as unknown as Record<string, { id: string }[]>)[table] = (db[table] as unknown as { id: string }[]).filter((r) => !set.has(r.id));
    this.write();
  }
  async saveSettings(s: Settings) { this.read().settings = structuredClone(s); this.write(); }
  async replaceAll(db: DB) { this.db = structuredClone(db); this.write(); }
  async wipe() { this.db = emptyDB(); this.write(); }
  async uploadReceipt(_name: string, mime: string, base64: string) {
    if (base64.length > 700_000) throw new Error('In local mode receipts must be under ~500 KB.');
    return `data:${mime};base64,${base64}`;
  }
  async setEmailReminders() { /* only available with Google Sheets */ }
  async sheetUrl() { return ''; }
  async aiStatus() { return false; }
  async aiSetKey(): Promise<boolean> { throw new Error('AI mode works in the Google Sheet version of Skynza.'); }
  async aiChat(): Promise<AiResult> { throw new Error('AI mode works in the Google Sheet version of Skynza.'); }
}

export const createAdapter = (): Adapter => (hasAppsScript() ? new SheetsAdapter() : new LocalAdapter());
