# Expense Tracker

A personal finance app built from your monthly Excel sheet. Data is stored in **your own Google Sheet**; the app runs as a Google Apps Script web app that only your Google account can open.

## One-time setup (about 5 minutes)

You need Node.js (already installed) and the Google account that owns the sheet.

1. **Turn on the Apps Script API**: open https://script.google.com/home/usersettings and switch *Google Apps Script API* **On**.
2. **Log in** (opens your browser):
   ```powershell
   npm run gas:login
   ```
3. **Attach the app to your sheet** (creates an Apps Script project bound to your “Untitled” sheet):
   ```powershell
   npm run gas:create
   ```
4. **Upload the app**:
   ```powershell
   npm run gas:push
   ```
5. **Deploy as a web app**:
   ```powershell
   npm run gas:open
   ```
   In the script editor: **Deploy → New deployment → Select type: Web app**
   - *Execute as*: **Me**
   - *Who has access*: **Only myself**

   Click **Deploy**, approve the permissions Google asks for, and copy the **Web app URL**. Bookmark it / add it to your phone's home screen.

The first time you open the URL, the app creates its tabs in your sheet (Transactions, Categories, Accounts, Budgets, Recurring, Goals, Debts, Settings) with default categories.

### Your app link
https://script.google.com/macros/s/AKfycbxOhEu-ywaffmcbub5GY45oAtlul-LqdjtRMxcOb0SQCyngn_y5Vqx3W427Q49GJuNr/exec

Short link (GitHub Pages): https://blessingstonsk.github.io/Skynza/ (forwards to the link above; set up under repo **Settings → Pages → Deploy from a branch → `main` / `/docs`**).

### Updating after code changes
```powershell
npm run gas:update
```
This uploads the new code and updates the same deployment, so the link above keeps working.

### Permissions it asks for, and why
| Permission | Used for |
|---|---|
| Spreadsheets | Reading/writing your data in your sheet |
| Drive (files created by this app only) | Saving receipt attachments into an “Expense Tracker Receipts” folder |
| Send e-mail as you | Optional 8 AM bill reminder, sent to yourself |
| Triggers | Scheduling that optional reminder |

## First steps in the app
1. **Settings → Import** → choose `Expense.xlsx`. Review the preview (rows to check are highlighted), fix categories — changing one row updates every row with the same description — then **Import**. Re-importing the same file never creates duplicates.
2. **Accounts → Reconcile** on *Cash* and *Bank / GPay* and enter today's real balances. Monthly opening/closing balances then line up with reality.
3. **Budget** → set category budgets (or *Suggest from my spending*) and a monthly savings target.
4. **Recurring** → add rent, family transfers, recharge, subscriptions, EMIs so they appear as upcoming bills.

Day to day: press **＋** (or the **N** key) and type `Petrol 500`, `Swiggy 350` or `Lunch 110+120`, then Enter.

## Skynza login
The first time Skynza opens it asks you to create a password. After that it asks for the password **every time the page loads**, unless you tick **Remember this device** on the login screen. Devices that aren't remembered also lock after 5 minutes without use.

- Log out on a remembered device → that device is forgotten.
- Changing the password, or **Settings → Login & security → Forget all devices** → every device asks again.
- Only fingerprints are stored in the **Settings** tab of your Google Sheet: a salted PBKDF2-SHA256 hash of the password (`lockHash`) and SHA-256 fingerprints of remembered-device keys (`lockDevices`). Never the password or the device keys.
- Forgot the password? Open that sheet → Settings tab → clear the value next to `lockHash` → reload Skynza and create a new one.

## How the numbers work
- One transaction table for all months; pick any month/year at the top.
- **Opening + Income − Expenses = Closing**, and each month's closing is the next month's opening.
- **Transfers** (ATM withdrawal GPay → Cash, paying a credit card bill) are never income or expense.
- A **credit card** is an account that goes negative. The purchase is the expense; paying the bill is a transfer, so nothing is counted twice.
- All money maths is done in whole paise, so totals never drift.
- “Previous Balance” rows in the old sheet are skipped on import: the app carries balances forward itself.

## Developing locally
```powershell
npm run dev
```
Without Google Apps Script the app runs in **local mode** (data in browser storage), handy for trying things out.

```powershell
npm test
```
Runs the accuracy tests (reconciliation, transfers, credit-card payments, budgets, importer against `Expense.xlsx`).

## Project layout
- `src/lib/calc.ts`: every financial figure (balances, monthly summary, budgets, forecast)
- `src/lib/smart.ts`: auto-categorisation, duplicates, anomalies, insights, alerts
- `src/lib/importer.ts`: Excel/CSV import (your day-block layout and plain tables)
- `src/data/`: storage adapters (Google Sheet / local) and the optimistic-update store
- `src/pages/`: Dashboard, Transactions, Budget, Accounts, Recurring, Goals, Debt, Reports, Settings
- `apps-script/`: server code (`Code.js`), manifest, and the built single-file `Index.html`
