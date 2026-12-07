/**
 * Quotation Hub — Google Apps Script backend
 *
 * The Apps Script project has TWO files:
 *   Code.gs  — this file: Google Sheets storage and the sign-in check
 *   Core.gs  — a copy of assets/core.js: who may see and change what
 *
 * Setup (see README.md):
 *   1. Check CLIENT_ID below (the same Google sign-in client as Project Hub).
 *   2. Run setup() once from the editor and approve the permissions.
 *   3. Deploy > New deployment > Web app: Execute as "Me", access "Anyone".
 *
 * Super admins are fixed in Core.gs (SUPER_ADMINS) and cannot be removed.
 */

const CLIENT_ID = '565076969693-m0aeshobnlvb0p542p3flt0g6cudjopi.apps.googleusercontent.com';

// A Google Sheets cell holds at most 50,000 characters. A quotation with many long line items can be
// bigger than that, so its "data" is split over several columns (data, data_2, data_3 …).
const CHUNK = 45000;
const DATA_PARTS = ['data', 'data_2', 'data_3', 'data_4', 'data_5', 'data_6'];

const TABLES = {
  users: ['id', 'name', 'active', 'createdBy', 'createdAt', 'updatedAt', 'color'],
  access: ['id', 'dept', 'userId', 'level', 'createdBy', 'createdAt', 'updatedAt'],
  quotes: ['id', 'quoteNo', 'baseNo', 'rev', 'dept', 'status', 'total', 'editors', 'shared', 'createdBy', 'createdAt', 'updatedBy', 'updatedAt', 'approvedBy', 'approvedAt'].concat(DATA_PARTS),
  history: ['id', 'quoteId', 'kind', 'rev', 'quoteNo', 'text', 'total', 'status', 'by', 'at', 'approvedBy', 'approvedAt'].concat(DATA_PARTS),
  clients: ['id', 'name', 'address', 'tel', 'fax', 'deliveryTerms', 'createdBy', 'createdAt', 'updatedAt'],
  lists: ['id', 'kind', 'value', 'extra', 'createdBy', 'createdAt', 'updatedAt'],
  counters: ['id', 'last'],
};
const JSON_COLS = ['editors', 'shared'];
const BOOL_COLS = ['active'];
const NUM_COLS = ['rev', 'total', 'last'];
const READ_ONLY_ACTIONS = ['bootstrap', 'quote.history'];

// After Google sign-in the app gets its own signed pass, valid this long, so people sign in once a day.
const SESSION_HOURS = 24;

// ---------------------------------------------------------------- setup

/** Run once from the editor. Safe to run again: it only adds what is missing. */
function setup() {
  const props = PropertiesService.getScriptProperties();
  let ss;
  const sheetId = props.getProperty('SHEET_ID');
  if (sheetId) {
    ss = SpreadsheetApp.openById(sheetId);
  } else {
    ss = SpreadsheetApp.create('Quotation Hub — Data');
    props.setProperty('SHEET_ID', ss.getId());
  }

  Object.keys(TABLES).forEach(function (name) {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    const cols = TABLES[name];
    sh.getRange(1, 1, 1, cols.length).setValues([cols]);
    try {
      sh.getRange(1, 1, 1, cols.length).setFontWeight('bold');
      sh.setFrozenRows(1);
      // Keep dates, phone numbers and quotation numbers as typed text; numbers are coerced on read.
      sh.getRange(1, 1, sh.getMaxRows(), cols.length).setNumberFormat('@');
    } catch (e) {
      // A Google Sheets "Table" with typed columns refuses formatting and may reject the app's data.
      Logger.log('WARNING: tab "' + name + '" is a Google Sheets Table (' + e.message + '). Convert it back to a normal range.');
    }
  });
  const blank = ss.getSheetByName('Sheet1');
  if (blank && ss.getSheets().length > 1) ss.deleteSheet(blank);

  // Super admins' account rows, and the starting drop-down lists.
  const store = sheetStore_();
  Core.SUPER_ADMINS.forEach(function (email) { Core.identify(store, email, ''); });
  const added = Core.seedLists(store, 'system');

  Logger.log('Sheet: ' + ss.getUrl());
  Logger.log('Drop-down entries added: ' + added);
  Logger.log('Super admins: ' + Core.SUPER_ADMINS.join(', '));
}

// ---------------------------------------------------------------- HTTP

function doGet() {
  return json_({ ok: true, app: 'quotation-hub' });
}

function doPost(e) {
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    // Asked every few seconds by every open page: answer from the cache, without opening the Sheet.
    if (req.action === 'sync.rev') {
      verifySession_(req.token);
      return json_({ ok: true, data: { rev: rev_() } });
    }
    if (req.action === 'auth.session') {
      const g = verifyGoogle_(req.token);
      const me0 = Core.identify(sheetStore_(), g.email, g.name);
      return json_({ ok: true, data: makeSession_(me0) });
    }
    const ident = verifyAuth_(req.token);
    const run = function () {
      const store = sheetStore_();
      const me = Core.identify(store, ident.email, ident.name);
      const revBefore = rev_(); // read first, so a change made while loading is never missed
      const result = Core.handle(store, me, req.action, req.payload || {});
      if (req.action === 'bootstrap') result.rev = revBefore;
      return result;
    };
    const readOnly = READ_ONLY_ACTIONS.indexOf(req.action) >= 0;
    // Writes run one at a time, so two people never get the same running number.
    const data = readOnly ? run() : withLock_(function () { const r = run(); bumpRev_(); return r; });
    return json_({ ok: true, data: data });
  } catch (err) {
    return json_({ ok: false, code: err.code || 'ERROR', error: String(err.message || err) });
  }
}

// ---------------------------------------------------------------- Google sign-in check

function verifyGoogle_(token) {
  if (!token) throw Core.fail('AUTH_REQUIRED', 'Please sign in.');
  const cache = CacheService.getScriptCache();
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token);
  const key = 'tok_' + Utilities.base64EncodeWebSafe(digest).slice(0, 43);
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);

  const res = UrlFetchApp.fetch(
    'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token),
    { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw Core.fail('AUTH_INVALID', 'Your sign-in has expired. Please sign in again.');
  const info = JSON.parse(res.getContentText());
  const now = Math.floor(Date.now() / 1000);
  if (info.aud !== CLIENT_ID) throw Core.fail('AUTH_INVALID', 'This sign-in belongs to a different app.');
  if (String(info.email_verified) !== 'true') throw Core.fail('AUTH_INVALID', 'Your Google email is not verified.');
  if (Number(info.exp) <= now) throw Core.fail('AUTH_EXPIRED', 'Your sign-in has expired. Please sign in again.');

  const ident = { email: String(info.email).toLowerCase(), name: info.name || '' };
  cache.put(key, JSON.stringify(ident), Math.max(30, Math.min(600, Number(info.exp) - now - 30)));
  return ident;
}

// ---------------------------------------------------------------- 24-hour sessions
// A session is "qh1.<payload>.<signature>": payload = { e: email, n: name, x: expiry ms }, signed with
// HMAC-SHA256 and a random secret kept in Script Properties. Nobody can make one without the secret.
// Every call still checks the account (Core.identify), so switching a user off takes effect at once.

function sessionSecret_() {
  const cache = CacheService.getScriptCache();
  let s = cache.get('SESSION_SECRET');
  if (s) return s;
  const props = PropertiesService.getScriptProperties();
  s = props.getProperty('SESSION_SECRET');
  if (!s) {
    s = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('SESSION_SECRET', s);
  }
  cache.put('SESSION_SECRET', s, 21600);
  return s;
}

function sign_(text) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text, sessionSecret_())).replace(/=+$/, '');
}

function makeSession_(me) {
  const exp = Date.now() + SESSION_HOURS * 3600 * 1000;
  const body = 'qh1.' + Utilities.base64EncodeWebSafe(JSON.stringify({ e: me.id, n: me.name || '', x: exp }), Utilities.Charset.UTF_8).replace(/=+$/, '');
  return { session: body + '.' + sign_(body), expiresAt: new Date(exp).toISOString() };
}

function verifySession_(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || parts[0] !== 'qh1') throw Core.fail('AUTH_REQUIRED', 'Please sign in.');
  const body = parts[0] + '.' + parts[1];
  if (sign_(body) !== parts[2]) throw Core.fail('AUTH_INVALID', 'Your sign-in is not valid. Please sign in again.');
  let p;
  try {
    p = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[1] + '==='.slice((parts[1].length + 3) % 4))).getDataAsString());
  } catch (err) {
    throw Core.fail('AUTH_INVALID', 'Your sign-in is not valid. Please sign in again.');
  }
  if (!p.x || p.x < Date.now()) throw Core.fail('AUTH_EXPIRED', 'Your 24-hour sign-in has ended. Please sign in again.');
  return { email: String(p.e || '').toLowerCase(), name: p.n || '' };
}

function verifyAuth_(token) {
  return String(token || '').indexOf('qh1.') === 0 ? verifySession_(token) : verifyGoogle_(token);
}

// ---------------------------------------------------------------- change counter for the 5-second sync

function rev_() {
  const cache = CacheService.getScriptCache();
  let r = cache.get('REV');
  if (!r) {
    r = PropertiesService.getScriptProperties().getProperty('REV') || '0';
    cache.put('REV', r, 21600);
  }
  return r;
}

function bumpRev_() {
  const r = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  PropertiesService.getScriptProperties().setProperty('REV', r);
  CacheService.getScriptCache().put('REV', r, 21600);
}

// ---------------------------------------------------------------- Sheets store used by Core

function sheetStore_() {
  const cache = {};
  function rows(t) {
    if (!cache[t]) cache[t] = load_(t);
    return cache[t];
  }
  function copy(o) { return JSON.parse(JSON.stringify(o)); }
  return {
    all: function (t) { return rows(t).map(function (x) { return copy(x.rec); }); },
    insert: function (t, rec) {
      sheet_(t).appendRow(toRow_(t, rec));
      delete cache[t];
    },
    save: function (t, rec) {
      const x = rows(t).filter(function (r) { return r.rec.id === rec.id; })[0];
      if (!x) throw Core.fail('NOT_FOUND', 'This record was deleted by someone else.');
      const row = toRow_(t, rec);
      sheet_(t).getRange(x.row, 1, 1, row.length).setValues([row]);
      x.rec = copy(rec);
    },
    del: function (t, id) {
      const x = rows(t).filter(function (r) { return r.rec.id === id; })[0];
      if (x) sheet_(t).deleteRow(x.row);
      delete cache[t];
    },
    delWhere: function (t, fn) {
      const hits = rows(t).filter(function (r) { return fn(r.rec); });
      hits.sort(function (a, b) { return b.row - a.row; }).forEach(function (x) { sheet_(t).deleteRow(x.row); });
      delete cache[t];
    },
    now: function () { return new Date().toISOString(); },
    uid: function () { return Utilities.getUuid().replace(/-/g, '').slice(0, 16); },
  };
}

function sheet_(name) {
  const sh = SpreadsheetApp.openById(prop_('SHEET_ID')).getSheetByName(name);
  if (!sh) throw Core.fail('SETUP', 'Run setup() in the Apps Script editor first.');
  return sh;
}

function load_(name) {
  const sh = sheet_(name);
  const last = sh.getLastRow();
  if (last < 2) return [];
  const cols = TABLES[name];
  return sh.getRange(2, 1, last - 1, cols.length).getValues()
    .map(function (r, i) { return { rec: fromRow_(name, r), row: i + 2 }; })
    .filter(function (x) { return x.rec.id; });
}

function fromRow_(name, row) {
  const rec = {};
  let dataText = '';
  TABLES[name].forEach(function (c, i) {
    let v = row[i];
    if (v instanceof Date) v = Utilities.formatDate(v, Session.getScriptTimeZone(), "yyyy-MM-dd'T'HH:mm");
    if (DATA_PARTS.indexOf(c) >= 0) { dataText += v === null || v === undefined ? '' : String(v); return; }
    if (JSON_COLS.indexOf(c) >= 0) {
      try { v = v ? JSON.parse(v) : []; } catch (e) { v = []; }
    } else if (BOOL_COLS.indexOf(c) >= 0) {
      v = v === true || String(v).toLowerCase() === 'true';
    } else if (NUM_COLS.indexOf(c) >= 0) {
      v = v === '' || v === null ? '' : Number(v) || 0;
    } else {
      v = v === null || v === undefined ? '' : String(v);
    }
    rec[c] = v;
  });
  if (TABLES[name].indexOf('data') >= 0) {
    try { rec.data = dataText ? JSON.parse(dataText) : {}; } catch (e) { rec.data = {}; }
  }
  return rec;
}

function toRow_(name, rec) {
  let parts = [];
  if (TABLES[name].indexOf('data') >= 0) {
    const text = JSON.stringify(rec.data || {});
    for (let i = 0; i < text.length; i += CHUNK) parts.push(text.slice(i, i + CHUNK));
    if (parts.length > DATA_PARTS.length) throw Core.fail('BAD_REQUEST', 'This quotation is too long to save. Split it into two quotations.');
  }
  return TABLES[name].map(function (c) {
    const di = DATA_PARTS.indexOf(c);
    if (di >= 0) return parts[di] || '';
    const v = rec[c];
    if (v === undefined || v === null) return '';
    if (JSON_COLS.indexOf(c) >= 0) return JSON.stringify(v);
    if (typeof v === 'string' && /^[=+]/.test(v)) return "'" + v; // never run as a formula
    return v;
  });
}

// ---------------------------------------------------------------- misc

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function prop_(key) {
  const v = PropertiesService.getScriptProperties().getProperty(key);
  if (!v) throw Core.fail('SETUP', 'Run setup() in the Apps Script editor first.');
  return v;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
