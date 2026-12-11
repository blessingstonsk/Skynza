/**
 * Expense Tracker — Google Apps Script backend.
 *
 * Stores every table as a tab in the Google Sheet this script is attached to.
 * Deploy as a Web app with:  Execute as: Me   |   Who has access: Only myself
 * so that only your Google account can open the app or read/write the data.
 */

// Used only if the script is NOT attached (bound) to a sheet. Bound scripts use their own sheet.
var FALLBACK_SPREADSHEET_ID = '1ysmZYYazvNjl7VHR58aGSaSmJROEoFQ2cj8bfqRuaXs';

var SHEETS = {
  transactions: 'Transactions',
  categories: 'Categories',
  accounts: 'Accounts',
  budgets: 'Budgets',
  recurring: 'Recurring',
  goals: 'Goals',
  debts: 'Debts',
  ious: 'Lend & Borrow',
};
var SETTINGS_SHEET = 'Settings';

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Skynza — Track every rupee')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    // Lets the GitHub Pages site show the app inside a frame. Access is still "Only myself":
    // other people who load the frame get Google's sign-in / no-access page, never your data.
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// ----------------------------------------------------------------- helpers

function ss_() {
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID') || FALLBACK_SPREADSHEET_ID;
  return SpreadsheetApp.openById(id);
}

/** Defence in depth: only the owner (the account the script runs as) may call the API. */
function guard_() {
  var eff = Session.getEffectiveUser().getEmail();
  var act = Session.getActiveUser().getEmail();
  if (act && eff && act !== eff) throw new Error('Not authorised.');
}

function table_(name) {
  if (!SHEETS.hasOwnProperty(name)) throw new Error('Unknown table: ' + name);
  return SHEETS[name];
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return fn(); } finally { lock.releaseLock(); }
}

/** Returns the sheet, creating it and any missing header columns for the given sample records. */
function ensureSheet_(sheetName, records) {
  var ss = ss_();
  var sh = ss.getSheetByName(sheetName);
  if (!sh) {
    sh = ss.insertSheet(sheetName);
    sh.setFrozenRows(1);
  }
  var lastCol = sh.getLastColumn();
  var headers = lastCol ? sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String) : [];
  var missing = [];
  (records || []).forEach(function (r) {
    Object.keys(r).forEach(function (k) {
      if (headers.indexOf(k) < 0 && missing.indexOf(k) < 0) missing.push(k);
    });
  });
  if (missing.length) {
    var start = headers.length + 1;
    sh.getRange(1, start, 1, missing.length).setValues([missing]).setFontWeight('bold').setBackground('#e6f2f0');
    // Text columns are stored as plain text so Sheets never re-interprets dates/ids.
    var sample = records[0] || {};
    missing.forEach(function (k, i) {
      if (typeof sample[k] === 'string') sh.getRange(2, start + i, sh.getMaxRows() - 1, 1).setNumberFormat('@');
      else if (typeof sample[k] === 'number' && /amount|balance|target|current|emi|outstanding|limit|contribution|repaid/i.test(k))
        sh.getRange(2, start + i, sh.getMaxRows() - 1, 1).setNumberFormat('#,##,##0.00');
    });
    headers = headers.concat(missing);
  }
  return { sheet: sh, headers: headers };
}

function readTable_(sheetName) {
  var sh = ss_().getSheetByName(sheetName);
  if (!sh || sh.getLastRow() < 2) return [];
  var values = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  var headers = values[0].map(String);
  var out = [];
  for (var i = 1; i < values.length; i++) {
    var row = values[i];
    if (!row[0]) continue;
    var o = {};
    for (var j = 0; j < headers.length; j++) {
      var v = row[j];
      if (v instanceof Date) v = Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
      o[headers[j]] = v;
    }
    out.push(o);
  }
  return out;
}

function toRow_(headers, rec) {
  return headers.map(function (h) {
    var v = rec[h];
    return v === undefined || v === null ? '' : v;
  });
}

function writeAll_(sheetName, records) {
  var t = ensureSheet_(sheetName, records.length ? records : []);
  var sh = t.sheet;
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, Math.max(1, sh.getLastColumn())).clearContent();
  if (!records.length) return;
  var rows = records.map(function (r) { return toRow_(t.headers, r); });
  sh.getRange(2, 1, rows.length, t.headers.length).setValues(rows);
}

// ----------------------------------------------------------------- API (called from the web app)

function api_loadAll() {
  guard_();
  var ss = ss_();
  var data = {};
  var any = false;
  Object.keys(SHEETS).forEach(function (k) {
    if (ss.getSheetByName(SHEETS[k])) any = true;
    data[k] = readTable_(SHEETS[k]);
  });
  var settings = {};
  var sh = ss.getSheetByName(SETTINGS_SHEET);
  if (sh && sh.getLastRow() >= 2) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(function (r) { if (r[0]) settings[r[0]] = r[1]; });
  }
  data.settings = settings;
  data.fresh = !any;
  return JSON.stringify(data);
}

function api_upsert(table, json) {
  guard_();
  var records = JSON.parse(json);
  if (!records.length) return;
  return withLock_(function () {
    var t = ensureSheet_(table_(table), records);
    var sh = t.sheet, headers = t.headers;
    var last = sh.getLastRow();
    var ids = last >= 2 ? sh.getRange(2, 1, last - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
    var pos = {};
    ids.forEach(function (id, i) { pos[id] = i + 2; });
    var updates = [], appends = [];
    records.forEach(function (r) { (pos[r.id] ? updates : appends).push(r); });
    if (updates.length > 25) {
      // Many updates: rewrite the whole block in one call.
      var all = sh.getRange(2, 1, last - 1, headers.length).getValues();
      updates.forEach(function (r) { all[pos[r.id] - 2] = toRow_(headers, r); });
      sh.getRange(2, 1, all.length, headers.length).setValues(all);
    } else {
      updates.forEach(function (r) { sh.getRange(pos[r.id], 1, 1, headers.length).setValues([toRow_(headers, r)]); });
    }
    if (appends.length) {
      sh.getRange(sh.getLastRow() + 1, 1, appends.length, headers.length).setValues(appends.map(function (r) { return toRow_(headers, r); }));
    }
  });
}

function api_remove(table, json) {
  guard_();
  var ids = JSON.parse(json);
  return withLock_(function () {
    var sh = ss_().getSheetByName(table_(table));
    if (!sh || sh.getLastRow() < 2) return;
    var set = {};
    ids.forEach(function (id) { set[id] = true; });
    var values = sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues();
    if (ids.length > 10) {
      var keep = values.filter(function (r) { return !set[String(r[0])]; });
      sh.getRange(2, 1, values.length, values[0].length).clearContent();
      if (keep.length) sh.getRange(2, 1, keep.length, keep[0].length).setValues(keep);
    } else {
      for (var i = values.length - 1; i >= 0; i--) if (set[String(values[i][0])]) sh.deleteRow(i + 2);
    }
  });
}

function api_saveSettings(json) {
  guard_();
  var s = JSON.parse(json);
  return withLock_(function () {
    var ss = ss_();
    var sh = ss.getSheetByName(SETTINGS_SHEET) || ss.insertSheet(SETTINGS_SHEET);
    sh.clearContents();
    var rows = [['key', 'value']].concat(Object.keys(s).map(function (k) { return [k, s[k]]; }));
    sh.getRange(1, 1, rows.length, 2).setValues(rows);
    sh.getRange(1, 1, 1, 2).setFontWeight('bold');
  });
}

function api_replaceAll(json) {
  guard_();
  var db = JSON.parse(json);
  return withLock_(function () {
    Object.keys(SHEETS).forEach(function (k) { writeAll_(SHEETS[k], db[k] || []); });
    var ss = ss_();
    var sh = ss.getSheetByName(SETTINGS_SHEET) || ss.insertSheet(SETTINGS_SHEET);
    sh.clearContents();
    var s = db.settings || {};
    var rows = [['key', 'value']].concat(Object.keys(s).map(function (k) { return [k, s[k]]; }));
    sh.getRange(1, 1, rows.length, 2).setValues(rows);
    // Remove the default empty "Sheet1" if it is still there.
    var blank = ss.getSheetByName('Sheet1');
    if (blank && blank.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(blank);
  });
}

/** Deletes ALL app data (all tabs). The client asks for confirmation and offers a backup first. */
function api_wipe() {
  guard_();
  return withLock_(function () {
    var ss = ss_();
    Object.keys(SHEETS).map(function (k) { return SHEETS[k]; }).concat([SETTINGS_SHEET]).forEach(function (n) {
      var sh = ss.getSheetByName(n);
      if (sh) {
        if (ss.getSheets().length === 1) ss.insertSheet('Sheet1');
        ss.deleteSheet(sh);
      }
    });
  });
}

function api_uploadReceipt(name, mime, base64) {
  guard_();
  // drive.file scope: the app can only see files/folders it created itself.
  var props = PropertiesService.getScriptProperties();
  var folder = null;
  var folderId = props.getProperty('RECEIPT_FOLDER_ID');
  if (folderId) { try { folder = DriveApp.getFolderById(folderId); } catch (e) { folder = null; } }
  if (!folder) { folder = DriveApp.createFolder('Expense Tracker Receipts'); props.setProperty('RECEIPT_FOLDER_ID', folder.getId()); }
  var blob = Utilities.newBlob(Utilities.base64Decode(base64), mime, name);
  var file = folder.createFile(blob);
  return file.getUrl();
}

function api_sheetUrl() {
  guard_();
  return ss_().getUrl();
}

function api_setEmailReminders(enabled) {
  guard_();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'dailyReminder') ScriptApp.deleteTrigger(t);
  });
  if (enabled) ScriptApp.newTrigger('dailyReminder').timeBased().everyDays(1).atHour(8).create();
}

// ----------------------------------------------------------------- daily e-mail reminder (optional)

function dailyReminder() {
  var tz = Session.getScriptTimeZone();
  var today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  var soon = Utilities.formatDate(new Date(Date.now() + 3 * 86400000), tz, 'yyyy-MM-dd');
  var fmt = function (n) { return '₹' + Number(n).toLocaleString('en-IN'); };
  var lines = [];
  readTable_(SHEETS.recurring).forEach(function (r) {
    var active = r.active === true || r.active === 'TRUE';
    if (active && r.type !== 'income' && r.nextDue && r.nextDue <= soon)
      lines.push((r.nextDue < today ? 'OVERDUE ' : '') + r.name + ' — ' + fmt(r.amount) + ' (due ' + r.nextDue + ')');
  });
  var dom = Number(today.slice(8, 10));
  readTable_(SHEETS.debts).forEach(function (d) {
    var active = d.active === true || d.active === 'TRUE';
    if (active && Number(d.outstanding) > 0 && d.dueDay && d.dueDay >= dom && d.dueDay - dom <= 3)
      lines.push(d.name + ' EMI — ' + fmt(d.emi) + ' (due on ' + d.dueDay + ')');
  });
  readTable_(SHEETS.accounts).forEach(function (a) {
    if (a.type === 'credit_card' && a.dueDay && a.dueDay >= dom && a.dueDay - dom <= 3)
      lines.push(a.name + ' credit card bill due on ' + a.dueDay);
  });
  if (!lines.length) return;
  MailApp.sendEmail({
    to: Session.getEffectiveUser().getEmail(),
    subject: 'Skynza: ' + lines.length + ' payment' + (lines.length > 1 ? 's' : '') + ' coming up',
    body: 'Upcoming in the next 3 days:\n\n• ' + lines.join('\n• ') + '\n\nOpen your tracker: ' + ScriptApp.getService().getUrl(),
  });
}

// ----------------------------------------------------------------- Skynza AI mode (optional, Claude)
//
// Off until you save your own Anthropic API key in Settings → Skynza AI. The key is kept in this
// script's private Script Properties (never in the Sheet, never sent to the browser). Only a short
// money summary and the chat go to Anthropic's API, and only when AI mode is on.

var AI_KEY_PROP = 'ANTHROPIC_API_KEY';
var AI_MODEL = 'claude-opus-5-5';

function api_aiStatus() {
  guard_();
  return !!PropertiesService.getScriptProperties().getProperty(AI_KEY_PROP);
}

function api_aiSetKey(key) {
  guard_();
  key = String(key || '').trim();
  if (!key) { PropertiesService.getScriptProperties().deleteProperty(AI_KEY_PROP); return false; }
  if (!/^sk-ant-[A-Za-z0-9_\-]{20,}$/.test(key)) throw new Error('That does not look like an Anthropic API key (it starts with sk-ant-).');
  PropertiesService.getScriptProperties().setProperty(AI_KEY_PROP, key);
  return true;
}

/** json = { messages: [{role:'user'|'assistant', content:string}], context: string } → reply text */
function api_aiChat(json) {
  guard_();
  var key = PropertiesService.getScriptProperties().getProperty(AI_KEY_PROP);
  if (!key) throw new Error('AI mode is off. Add your Anthropic API key in Settings → Skynza AI.');
  var req = JSON.parse(json);
  var msgs = (req.messages || []).slice(-16).filter(function (m) {
    return (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim();
  }).map(function (m) { return { role: m.role, content: m.content.slice(0, 4000) }; });
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  if (!msgs.length) throw new Error('Nothing to send.');

  var system =
    'You are Skynza, a warm, upbeat personal money assistant inside the user\'s own expense-tracking app (also called Skynza). ' +
    'You talk like a friendly, sharp buddy: short replies (usually 2-5 sentences or a short list), simple words, a light emoji now and then. ' +
    'Use Indian rupees with Indian digit grouping (₹1,25,000). Base every number on the data below; never invent transactions or balances. ' +
    'If the data does not answer the question, say so plainly. You cannot change data yourself: if the user wants to add a transaction, ' +
    'tell them to type it like "spent 120 on lunch from cash" and the app will add it. Give practical, general budgeting help, ' +
    'but do not recommend specific stocks, funds or other investment products. Use **bold** for key numbers. End with a short question back to the user when it helps keep the chat going.\n\n' +
    'The user\'s money right now:\n' + String(req.context || '').slice(0, 12000);

  var res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    headers: {
      'x-api-key': key,
      'anthropic-version': '2026-10-21',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
    },
    payload: JSON.stringify({
      model: AI_MODEL,
      max_tokens: 8000,
      output_config: { effort: 'low' },
      fallbacks: 'default',
      system: system,
      messages: msgs,
    }),
  });
  var code = res.getResponseCode();
  var body = {};
  try { body = JSON.parse(res.getContentText()); } catch (e) { /* non-JSON error page */ }
  if (code === 401) throw new Error('Your Anthropic API key was rejected. Check it in Settings → Skynza AI.');
  if (code === 429) throw new Error('AI is busy (rate limit). Try again in a minute.');
  if (code >= 400) throw new Error('AI error ' + code + ': ' + ((body.error && body.error.message) || 'request failed'));
  if (body.stop_reason === 'refusal') return 'Sorry, I can\'t help with that one. Ask me anything about your money! 🙂';
  var text = (body.content || []).filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('\n').trim();
  return text || 'Hmm, I could not think of an answer. Try asking another way?';
}
