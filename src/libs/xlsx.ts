// The Excel tool, built as its own file by scripts/build-libs.mjs (it is not part of the app file).
// The app fetches it the first time you import or export Excel: see src/lib/lazy.ts.
import * as XLSX from 'xlsx';

const w = window as unknown as { __skyLibs?: Record<string, unknown> };
(w.__skyLibs ??= {}).xlsx = XLSX;
