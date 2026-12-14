/**
 * The Excel and PDF tools are big (almost half of the app's size) and only needed when you
 * import or export. So they are not part of the app file, which makes the app open faster.
 * The first time one is needed, it is fetched from the Apps Script project (LibXlsx.html and
 * LibPdf.html, built by scripts/build-libs.mjs) and then kept for the rest of the visit.
 */
import type * as XlsxModule from 'xlsx';
import type { jsPDF } from 'jspdf';
import type autoTable from 'jspdf-autotable';
import { gas, hasAppsScript } from '../data/adapters';

export type Xlsx = typeof XlsxModule;
export interface Pdf { jsPDF: typeof jsPDF; autoTable: typeof autoTable }
interface Libs { xlsx: Xlsx; pdf: Pdf }
export type LibName = keyof Libs;

const LABEL: Record<LibName, string> = { xlsx: 'Excel', pdf: 'PDF' };
const pending = new Map<LibName, Promise<unknown>>();

const loaded = (name: LibName) => (window as unknown as { __skyLibs?: Partial<Libs> }).__skyLibs?.[name];

/** Shows a message at the bottom of the screen (the store listens for this). */
export function notify(text: string, tone: 'ok' | 'err' | 'info' = 'info') {
  window.dispatchEvent(new CustomEvent('skynza-toast', { detail: { text, tone } }));
}

/** The Excel or PDF tool, fetched the first time it is needed. */
export function loadLib<K extends LibName>(name: K): Promise<Libs[K]> {
  const have = loaded(name);
  if (have) return Promise.resolve(have as Libs[K]);
  let p = pending.get(name) as Promise<Libs[K]> | undefined;
  if (!p) {
    p = fetchLib(name) as Promise<Libs[K]>;
    pending.set(name, p);
    p.catch(() => pending.delete(name)); // so the next try starts afresh
  }
  return p;
}

async function fetchLib(name: LibName): Promise<unknown> {
  if (import.meta.env.DEV) return devLib(name); // the dev server serves them straight from node_modules
  if (!hasAppsScript()) {
    notify(`The ${LABEL[name]} tool works in the Google Sheet version of the app.`, 'err');
    throw new Error(`${LABEL[name]} tool not available here`);
  }
  const slow = setTimeout(() => notify(`Getting the ${LABEL[name]} tool ready…`), 600);
  try {
    runLib(await gas<string>('api_lib', name));
    const lib = loaded(name);
    if (!lib) throw new Error(`The ${LABEL[name]} tool did not start`);
    return lib;
  } catch (e) {
    notify(`Couldn't load the ${LABEL[name]} tool. Check your internet and try again.`, 'err');
    throw e;
  } finally {
    clearTimeout(slow);
  }
}

/** Runs a tool's code; it registers itself on window.__skyLibs. */
export function runLib(code: string) {
  const s = document.createElement('script');
  s.textContent = code;
  document.head.appendChild(s);
  s.remove();
}

async function devLib(name: LibName): Promise<unknown> {
  if (name === 'xlsx') return import('xlsx');
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  return { jsPDF, autoTable };
}
