import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Builds ONE self-contained index.html so it can be served by Google Apps Script HtmlService.
export default defineConfig({
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 4000,
    assetsInlineLimit: 100000000,
    // jsPDF lazily loads these only for doc.html(), which the app never uses.
    rollupOptions: { external: ['html2canvas', 'dompurify', 'canvg'] },
  },
  test: { globals: true, environment: 'node' },
} as any);
