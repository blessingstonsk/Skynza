// The PDF tool, built as its own file by scripts/build-libs.mjs (it is not part of the app file).
// The app fetches it the first time you export a PDF: see src/lib/lazy.ts.
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

const w = window as unknown as { __skyLibs?: Record<string, unknown> };
(w.__skyLibs ??= {}).pdf = { jsPDF, autoTable };
