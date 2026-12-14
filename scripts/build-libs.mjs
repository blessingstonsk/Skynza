// Builds the Excel and PDF tools as their own files for the Apps Script project
// (apps-script/LibXlsx.html and LibPdf.html). They are left out of the app file so it opens
// faster; the app fetches them through api_lib() the first time you import or export.
import { writeFileSync } from 'node:fs';
import { build } from 'vite';

const LIBS = { xlsx: 'LibXlsx', pdf: 'LibPdf' };

for (const [name, file] of Object.entries(LIBS)) {
  const res = await build({
    configFile: false,
    logLevel: 'warn',
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      write: false,
      minify: true,
      lib: { entry: `src/libs/${name}.ts`, formats: ['iife'], name: `skynzaLib_${name}` },
      // jsPDF only loads these for doc.html(), which the app never uses.
      rollupOptions: { external: ['html2canvas', 'dompurify', 'canvg'], output: { inlineDynamicImports: true } },
    },
  });
  const outputs = (Array.isArray(res) ? res : [res]).flatMap((r) => r.output);
  const code = outputs.find((o) => o.type === 'chunk')?.code;
  if (!code) throw new Error(`No code built for ${name}`);
  writeFileSync(`apps-script/${file}.html`, code);
  console.log(`apps-script/${file}.html written (${(code.length / 1024).toFixed(0)} KB)`);
}
