// Creates an Apps Script project bound to your Google Sheet without letting clasp overwrite
// apps-script/ with its blank template: clasp writes into a temp folder, then .clasp.json is
// pointed at apps-script/.
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const SHEET_ID = '1ysmZYYazvNjl7VHR58aGSaSmJROEoFQ2cj8bfqRuaXs';
if (existsSync('.clasp.json')) {
  console.log('.clasp.json already exists — project already created. Run: npm run gas:push');
  process.exit(0);
}
rmSync('.clasp-tmp', { recursive: true, force: true });
execSync(`npx clasp create --parentId ${SHEET_ID} --title "Expense Tracker" --rootDir .clasp-tmp`, { stdio: 'inherit' });
const cfg = JSON.parse(readFileSync('.clasp.json', 'utf8'));
cfg.rootDir = 'apps-script';
writeFileSync('.clasp.json', JSON.stringify(cfg, null, 2));
rmSync('.clasp-tmp', { recursive: true, force: true });
console.log('\nLinked to your sheet. Next: npm run gas:push');
