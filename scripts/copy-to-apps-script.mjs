// Copies the single-file build into the Apps Script project as Index.html.
import { copyFileSync, statSync } from 'node:fs';
copyFileSync('dist/index.html', 'apps-script/Index.html');
console.log(`apps-script/Index.html written (${(statSync('dist/index.html').size / 1024).toFixed(0)} KB)`);
