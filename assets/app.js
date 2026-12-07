// Quotation Hub — single-page app. Every permission check here mirrors core.js, which the server enforces.
(function () {
  'use strict';

  const CFG = window.APP_CONFIG || {};
  const API = window.API;
  const can = Core.can;
  const APP = 'Quotation Hub';

  const LEVEL_LABEL = { none: 'No access', viewer: 'Viewer', contributor: 'Contributor', editor: 'Editor', manager: 'Manager' };
  const LEVEL_HELP = {
    viewer: 'sees every quotation of the department and can download it',
    contributor: 'creates quotations and edits the ones they created',
    editor: 'edits and deletes any quotation of the department',
    manager: 'everything an editor can do, plus changes and deletes drop-down entries and saved companies',
  };
  const UOMS = ['PCS', 'LENGTH', 'METER', 'LOT', 'SET', 'UNIT', 'EA', 'NOS', 'PAIR', 'ROLL', 'BOX', 'KG', 'LS', 'JOB', 'DAY', 'MONTH'];
  const STATUS = { draft: { label: 'Draft', cls: 'c-amber' }, approved: { label: 'Approved', cls: 'c-green' } };

  // ------------------------------------------------------------ state

  const S = {
    me: null, users: [], depts: [], quotes: [], clients: [], lists: [], access: [],
    loaded: false, drawer: null, form: null, hist: {}, preview: 'cp',
    f: { q: '', dept: 'all', status: 'all', month: 'all', currency: 'all', company: '', prepared: 'all', approver: 'all', sort: 'new' },
    listTab: 'clients', listQ: '',
  };
  try { Object.assign(S.f, JSON.parse(localStorage.getItem('quotationhub_filters') || '{}') || {}); S.f.q = ''; } catch (e) { /* storage blocked */ }
  function saveF() { try { localStorage.setItem('quotationhub_filters', JSON.stringify(S.f)); } catch (e) { /* blocked */ } }

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => [...(root || document).querySelectorAll(sel)];
  const app = $('#app');
  const drawerEl = $('#drawer');
  const toastEl = $('#toast');

  // ------------------------------------------------------------ helpers

  function esc(v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  const nf2 = new Intl.NumberFormat('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = (n) => nf2.format(Number(n) || 0);
  const blank = (v) => v === '' || v === null || v === undefined;
  const num = (v) => { if (blank(v)) return ''; const n = Number(String(v).replace(/,/g, '')); return isFinite(n) ? n : ''; };
  function pad(n) { return String(n).padStart(2, '0'); }
  function today() { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtDate(s) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? +m[3] + ' ' + MON[+m[2] - 1] + ' ' + m[1] : '—'; }
  function fmtDT(iso) {
    const d = iso ? new Date(iso) : null;
    if (!d || isNaN(d)) return '—';
    return d.getDate() + ' ' + MON[d.getMonth()] + ' ' + d.getFullYear() + ', ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function ago(iso) {
    const s = (Date.now() - (Date.parse(iso) || Date.now())) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    if (s < 86400 * 7) return Math.floor(s / 86400) + ' d ago';
    return fmtDT(iso);
  }
  const monthLabel = (yymm) => MON[+yymm.slice(2) - 1] + ' 20' + yymm.slice(0, 2);
  const monthOf = (q) => (/^Q\/(\d{4})-/.exec(q.baseNo || '') || [])[1] || '';

  const ctx = () => ({ me: S.me, access: S.access, lists: S.lists });
  const quote = (id) => S.quotes.find((q) => q.id === id);
  const deptName = (id) => (Core.deptOf(id) || {}).name || id;
  const myLevel = (dept) => Core.level(ctx(), dept);
  const createDepts = () => Core.DEPTS.filter((d) => can.create(ctx(), d.id));
  function user(id) { return S.users.find((u) => u.id === id); }
  function userName(id) { if (!id) return '—'; const u = user(id); return (u && u.name) || id; }
  function hue(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
  const USER_COLORS = ['#c0392b', '#d35400', '#b7950b', '#2e7d32', '#00897b', '#0277bd', '#283593', '#6a1b9a', '#ad1457', '#5d4037', '#455a64', '#212121'];
  function userColor(id) { const u = user(id); return (u && u.color) || `hsl(${hue(id)} 42% 40%)`; }
  function inkOn(color) {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color || '');
    if (!m) return '#fff';
    const [r, g, b] = m.slice(1).map((x) => parseInt(x, 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.36 ? '#18222a' : '#fff';
  }
  function initials(id) {
    const parts = userName(id).replace(/\(.*?\)/g, '').trim().split(/[\s@._-]+/).filter(Boolean);
    return ((parts[0] || '?')[0] + (parts[1] ? parts[1][0] : '')).toUpperCase();
  }
  function avatar(id, lg) {
    if (!id) return '';
    const c = userColor(id);
    return `<span class="av${lg ? ' lg' : ''}" style="background:${c};color:${inkOn(c)}" title="${esc(userName(id))}">${esc(initials(id))}</span>`;
  }
  const listOf = (kind) => S.lists.filter((o) => o.kind === kind);
  const statusChip = (s) => `<span class="chip ${STATUS[s] ? STATUS[s].cls : ''}">${esc(STATUS[s] ? STATUS[s].label : s)}</span>`;
  const deptChip = (id) => `<span class="chip dept d-${esc(id)}">${esc(deptName(id))}</span>`;
  const waitingMine = () => S.quotes.filter((q) => q.status === 'draft' && Core.isApprover(ctx(), q));

  let toastTimer;
  function toast(msg, isErr) {
    toastEl.textContent = msg;
    toastEl.className = 'toast' + (isErr ? ' err' : '');
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, isErr ? 6500 : 2800);
  }
  const AUTH_CODES = ['AUTH_REQUIRED', 'AUTH_INVALID', 'AUTH_EXPIRED', 'NOT_INVITED'];
  function handleError(e) {
    if (e && AUTH_CODES.includes(e.code)) { closeDrawer(); S.form = null; signOut(e.message); return; }
    toast((e && e.message) || 'Something went wrong. Try again.', true);
  }
  async function busy(btn, label, fn) {
    const old = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.textContent = label; }
    try { return await fn(); } finally { if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = old; } }
  }

  // ------------------------------------------------------------ sign-in (same as Project Hub)

  const SESSION_COOKIE = 'quotationhub_session';
  function cookiePath() { return location.pathname.replace(/[^/]*$/, '') || '/'; }
  function getSession() {
    const m = document.cookie.match(new RegExp('(?:^|; )' + SESSION_COOKIE + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : '';
  }
  function setSession(v) {
    const tail = '; path=' + cookiePath() + '; SameSite=Strict' + (location.protocol === 'https:' ? '; Secure' : '');
    document.cookie = SESSION_COOKIE + '=' + (v ? encodeURIComponent(v) + tail : tail + '; max-age=0');
  }
  function sessionExpired(t) {
    try {
      const p = JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      return !p.x || p.x < Date.now() + 60000;
    } catch (e) { return true; }
  }

  async function boot() {
    if (API.mode === 'remote') {
      if (!CFG.GOOGLE_CLIENT_ID) { app.innerHTML = '<div class="boot">GOOGLE_CLIENT_ID is missing in config.js. See README.md.</div>'; return; }
      const t = getSession();
      if (t && !sessionExpired(t)) { API.token = t; await loadData(); } else showLogin();
    } else if (API.restore()) {
      await loadData();
    } else {
      showLogin();
    }
  }

  let gisLoading;
  function loadGis() {
    if (window.google && google.accounts) return Promise.resolve();
    if (!gisLoading) {
      gisLoading = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'https://accounts.google.com/gsi/client';
        s.async = true;
        s.onload = resolve;
        s.onerror = () => { gisLoading = null; reject(new Error('Could not load Google Sign-In. Check your connection.')); };
        document.head.appendChild(s);
      });
    }
    return gisLoading;
  }

  function showLogin(message) {
    S.loaded = false;
    document.title = 'Sign in · ' + APP;
    const demo = API.mode === 'demo';
    if (demo) S.users = API.accounts();
    app.innerHTML = `
      <div class="signin"><div class="box">
        <div class="brand"><span class="mark">QH</span><div><b style="color:var(--ink)">${esc(APP)}</b><small style="color:var(--ink-3)">${esc((CFG.COMPANY || {}).name || '')}</small></div></div>
        <div><h1>Sign in</h1><p>For authorised users only. Accounts are created by the super admin.</p></div>
        ${message ? `<div class="err">${esc(message)}</div>` : ''}
        ${demo ? `
          <div class="demo-note"><b>Demo mode.</b> Google sign-in starts working once the Google setup in README.md is done. Until then, pick an example account to see what each access level can do.</div>
          <div class="acct-list">${API.accounts().map((a) => `
            <button type="button" class="acct" data-act="demo-login" data-id="${esc(a.id)}">${avatar(a.id, true)}
              <span><b>${esc(a.name || a.id)}</b><small>${esc(a.note)}</small></span></button>`).join('')}</div>
          <button type="button" class="linkbtn" data-act="reset-demo">Reset example data</button>`
        : '<div id="gbtn"></div><p class="muted" style="font-size:12.5px">Use the Google account your super admin added.</p>'}
      </div></div>`;
    if (demo) return;
    loadGis().then(() => {
      google.accounts.id.initialize({
        client_id: CFG.GOOGLE_CLIENT_ID,
        callback: async (resp) => {
          try {
            const r = await API.startSession(resp.credential);
            API.token = r.session;
            setSession(r.session);
            loadData();
          } catch (e) {
            API.token = null;
            showLogin(e.message || 'Sign-in failed. Try again.');
          }
        },
        auto_select: !message,
      });
      const el = $('#gbtn');
      if (el) google.accounts.id.renderButton(el, { theme: 'outline', size: 'large', text: 'signin_with', width: 300 });
      if (!message) google.accounts.id.prompt();
    }).catch((e) => toast(e.message, true));
  }

  function signOut(message) {
    if (API.mode === 'remote') {
      setSession(null);
      API.token = null;
      if (window.google && google.accounts) google.accounts.id.disableAutoSelect();
    } else {
      API.logout();
    }
    S.form = null;
    showLogin(message);
  }

  function absorb(res) {
    if (res.lists) S.lists = res.lists;
    if (res.clients) S.clients = res.clients;
    if (res.quote) {
      const i = S.quotes.findIndex((x) => x.id === res.quote.id);
      if (i >= 0) S.quotes[i] = res.quote; else S.quotes.push(res.quote);
      delete S.hist[res.quote.id];
    }
  }

  async function loadData(silent) {
    try {
      const res = await API.call('bootstrap');
      S.me = res.me;
      S.users = res.users || [];
      S.depts = res.depts || [];
      S.quotes = res.quotes || [];
      S.clients = res.clients || [];
      S.lists = res.lists || [];
      S.access = res.access || [];
      S.rev = res.rev;
      S.hist = {};
      if (!S.loaded) { S.loaded = true; renderShell(); }
      // Never redraw the editor under someone typing a quotation.
      if (S.form && silent) renderNav(); else render();
    } catch (e) {
      if (!silent || (e && AUTH_CODES.includes(e.code))) handleError(e);
    }
  }

  // Every 5 s, ask the server whether anything changed (a tiny call), and reload only if it did.
  let syncing = false;
  async function syncTick() {
    if (!S.loaded || syncing || document.visibilityState !== 'visible') return;
    syncing = true;
    try {
      const r = await API.call('sync.rev');
      const a = document.activeElement;
      const typing = a && a.closest && a.closest('#main') && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
      if (r.rev !== S.rev && !typing && !S.drawer) await loadData(true);
    } catch (e) {
      if (e && AUTH_CODES.includes(e.code)) handleError(e);
    } finally { syncing = false; }
  }

  // ------------------------------------------------------------ shell

  const ICON = {
    quotes: '<path d="M7 3h8l4 4v14H7z"/><path d="M15 3v4h4M10 12h6M10 16h6"/>',
    approve: '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    lists: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    team: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>',
  };
  const svg = (k) => `<svg viewBox="0 0 24 24">${ICON[k]}</svg>`;

  function renderShell() {
    app.innerHTML = `
      <div class="shell">
        <aside class="side">
          <div class="brand"><span class="mark">QH</span><div><b>${esc(APP)}</b><small>${esc((CFG.COMPANY || {}).short || '')}</small></div></div>
          <button type="button" class="gs-btn" data-act="search-open" aria-label="Search quotations"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><span class="lbl">Search</span><kbd>Ctrl K</kbd></button>
          <nav class="nav" id="nav"></nav>
          <div class="side-foot">
            <div class="me">${avatar(S.me.id, true)}<div class="who"><b>${esc(S.me.name || S.me.id)}</b><small>${S.me.isSuper ? 'Super admin' : esc(S.me.id)}</small></div></div>
            <div class="links"><button type="button" data-act="refresh">Refresh</button><button type="button" data-act="signout">Sign out</button></div>
          </div>
        </aside>
        <main class="main" id="main"></main>
      </div>`;
  }

  function renderNav() {
    const r = route();
    const active = r.view === 'q' || r.view === 'edit' ? 'quotes' : r.view;
    const link = (href, key, label, icon, count) => `<a href="${href}" data-nav="${key}">${icon}<span class="lbl">${label}</span>${count ? `<span class="count">${count}</span>` : ''}</a>`;
    let html = link('#quotes', 'quotes', 'Quotations', svg('quotes'))
      + link('#approvals', 'approvals', 'Waiting for my approval', svg('approve'), waitingMine().length);
    if (can.createAny(ctx())) html += link('#new', 'new', 'New quotation', svg('plus'));
    html += link('#lists', 'lists', 'Companies &amp; lists', svg('lists'));
    if (S.me.isSuper) html += '<div class="nav-h">Super admin</div>' + link('#team', 'team', 'Users &amp; access', svg('team'));
    const nav = $('#nav');
    if (!nav) return;
    nav.innerHTML = html;
    nav.querySelectorAll('a').forEach((a) => a.classList.toggle('on', a.dataset.nav === active));
  }

  function demoBanner() {
    if (API.mode !== 'demo') return '';
    return `<div class="banner"><b>Demo mode</b><span>Signed in as ${esc(S.me.name)} with example data saved in this browser only.</span><button type="button" data-act="signout">Switch account</button></div>`;
  }

  function route() {
    const parts = decodeURIComponent((location.hash || '#quotes').slice(1)).split('/');
    return { view: parts[0] || 'quotes', id: parts[1], sub: parts[2], sub2: parts[3] };
  }

  function render() {
    if (!S.loaded) return;
    const main = $('#main');
    if (!main) return;
    const r = route();
    let html = '';
    let title = 'Quotations';
    if (r.view === 'q' && r.id) { html = viewQuote(r.id, r.sub === 'v' ? r.sub2 : null); title = (quote(r.id) || {}).quoteNo || 'Quotation'; }
    else if (r.view === 'new') { html = viewEditor(null); title = 'New quotation'; }
    else if (r.view === 'edit' && r.id) { html = viewEditor(r.id); title = 'Edit ' + ((quote(r.id) || {}).quoteNo || ''); }
    else if (r.view === 'approvals') { html = viewApprovals(); title = 'Waiting for my approval'; }
    else if (r.view === 'lists') { html = viewLists(); title = 'Companies & lists'; }
    else if (r.view === 'team') { html = viewTeam(); title = 'Users & access'; }
    else { html = viewRegister(); }
    if (r.view !== 'new' && r.view !== 'edit') S.form = null;
    renderNav();
    const keepTop = window.scrollY;
    main.innerHTML = demoBanner() + html;
    if (S._last === location.hash) window.scrollTo(0, keepTop); else window.scrollTo(0, 0);
    S._last = location.hash;
    document.title = title + ' · ' + APP;
    if ((r.view === 'new' || r.view === 'edit') && S.form) afterEditorRender();
    if (r.view === 'q' && r.id && quote(r.id)) loadHistory(r.id);
  }

  // ------------------------------------------------------------ register: search, filter, list

  function hay(q) {
    const d = q.data || {};
    const parts = [q.quoteNo, q.baseNo, deptName(q.dept), (STATUS[q.status] || {}).label, Core.CURRENCIES[Core.currencyOf(d)].label, d.company, d.address, d.attention, d.yourRef, d.subject,
      d.accountManager, d.preparedBy, d.approvedBy, d.paymentTerms, d.deliveryTerms, d.deliveryTime, d.remarks, fmtDate(d.date),
      userName(q.updatedBy), userName(q.createdBy)];
    (d.items || []).forEach((it) => {
      if (it.type === 'heading') parts.push(it.text);
      else { parts.push(it.desc, it.note); (it.subs || []).forEach((s) => parts.push(s.desc)); }
    });
    return parts.filter(Boolean).join('\n').toLowerCase();
  }

  function filtered() {
    const f = S.f;
    const terms = f.q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = S.quotes.filter((q) => {
      const d = q.data || {};
      if (f.dept !== 'all' && q.dept !== f.dept) return false;
      if (f.status !== 'all' && q.status !== f.status) return false;
      if (f.month !== 'all' && monthOf(q) !== f.month) return false;
      if (f.currency !== 'all' && Core.currencyOf(d) !== f.currency) return false;
      if (f.company && Core.norm(d.company) !== Core.norm(f.company)) return false;
      if (f.prepared !== 'all' && Core.norm(d.preparedBy) !== Core.norm(f.prepared)) return false;
      if (f.approver !== 'all' && Core.norm(d.approvedBy) !== Core.norm(f.approver)) return false;
      if (terms.length) { const h = hay(q); if (!terms.every((t) => h.includes(t))) return false; }
      return true;
    });
    const by = {
      new: (a, b) => (b.baseNo || '').localeCompare(a.baseNo || '') || b.rev - a.rev,
      old: (a, b) => (a.baseNo || '').localeCompare(b.baseNo || ''),
      date: (a, b) => (b.data.date || '').localeCompare(a.data.date || '') || (b.baseNo || '').localeCompare(a.baseNo || ''),
      // Ringgit and US Dollar totals are not comparable: Ringgit first, then US Dollar, highest first within each.
      total: (a, b) => Core.currencyOf(a.data).localeCompare(Core.currencyOf(b.data)) || (Number(b.total) || 0) - (Number(a.total) || 0),
      modified: (a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''),
      company: (a, b) => (a.data.company || '').localeCompare(b.data.company || ''),
    }[f.sort] || ((a, b) => 0);
    return list.sort(by);
  }

  // "RM 1,000.00" for one quotation.
  function curMoney(q) { return Core.CURRENCIES[Core.currencyOf(q.data)].short + ' ' + money(q.total); }
  // Totals kept apart per currency: "RM 28,420.00 · USD 950.00".
  function sumByCur(list) {
    const sums = {};
    list.forEach((q) => { const c = Core.currencyOf(q.data); sums[c] = (sums[c] || 0) + (Number(q.total) || 0); });
    const parts = Object.keys(Core.CURRENCIES).filter((c) => c in sums).map((c) => Core.CURRENCIES[c].short + ' ' + money(sums[c]));
    return parts.length ? parts.join(' · ') : 'RM ' + money(0);
  }

  function kpi(value, label, sub, cls, act) {
    return `<${act ? `button type="button" data-act="${act}"` : 'div'} class="kpi ${cls || ''}"><b>${value}</b><span>${label}</span>${sub ? `<small>${sub}</small>` : ''}</${act ? 'button' : 'div'}>`;
  }

  function viewRegister() {
    const f = S.f;
    const list = filtered();
    const ym = Core.yymm(today());
    const thisMonth = S.quotes.filter((q) => monthOf(q) === ym);
    const drafts = S.quotes.filter((q) => q.status === 'draft');
    const mine = waitingMine();
    const months = [...new Set(S.quotes.map(monthOf).filter(Boolean))].sort().reverse();
    const uniq = (arr) => [...new Set(arr.filter(Boolean).map((x) => x.trim()))].sort((a, b) => a.localeCompare(b));
    const prepared = uniq(S.quotes.map((q) => q.data.preparedBy).concat(listOf('preparedBy').map((o) => o.value)));
    const approvers = uniq(S.quotes.map((q) => q.data.approvedBy).concat(listOf('approvedBy').map((o) => o.value)));
    const companies = uniq(S.quotes.map((q) => q.data.company));
    const opt = (v, label, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;
    const active = f.q || f.dept !== 'all' || f.status !== 'all' || f.month !== 'all' || f.currency !== 'all' || f.company || f.prepared !== 'all' || f.approver !== 'all';
    return `
      <div class="head"><div><h1>Quotations</h1><div class="sub">Every Commercial Proposal you can open. Numbers run Q/YYMM-001 across the whole company and restart each month.</div></div>
        <div class="actions">${can.createAny(ctx()) ? '<a class="btn primary" href="#new">+ New quotation</a>' : ''}
          <button class="btn" data-act="register-export" title="Download the list below as Excel">Export list</button></div></div>
      <div class="kpis">
        ${kpi(thisMonth.length, 'This month', sumByCur(thisMonth), '', 'kpi-month')}
        ${kpi(drafts.length, 'Drafts', 'not yet approved', drafts.length ? 'warn' : '', 'kpi-drafts')}
        ${kpi(mine.length, 'Waiting for my approval', mine.length ? 'click to review' : 'nothing waiting', mine.length ? 'crit' : '', 'kpi-mine')}
        ${kpi(S.quotes.filter((q) => q.status === 'approved').length, 'Approved', 'all time', 'ok', 'kpi-approved')}
      </div>
      <div class="filters">
        <label class="search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
          <input id="qSearch" type="search" placeholder="Search number, company, subject, ref, item description, people…" value="${esc(f.q)}" data-f="q" autocomplete="off"></label>
        <select data-f="dept" aria-label="Department">${opt('all', 'All departments', f.dept)}${Core.DEPTS.map((d) => opt(d.id, d.name, f.dept)).join('')}</select>
        <select data-f="status" aria-label="Status">${opt('all', 'Any status', f.status)}${opt('draft', 'Draft', f.status)}${opt('approved', 'Approved', f.status)}</select>
        <select data-f="month" aria-label="Month">${opt('all', 'Any month', f.month)}${months.map((m) => opt(m, monthLabel(m) + ' (' + m + ')', f.month)).join('')}</select>
        <select data-f="currency" aria-label="Currency">${opt('all', 'Any currency', f.currency)}${Object.keys(Core.CURRENCIES).map((c) => opt(c, Core.CURRENCIES[c].label, f.currency)).join('')}</select>
        <select data-f="company" aria-label="Company" class="wide">${opt('', 'Any company', f.company)}${companies.map((c) => opt(c, c, f.company)).join('')}</select>
        <select data-f="prepared" aria-label="Prepared by">${opt('all', 'Prepared by: anyone', f.prepared)}${prepared.map((c) => opt(c, 'Prepared by ' + c, f.prepared)).join('')}</select>
        <select data-f="approver" aria-label="Approver">${opt('all', 'Approver: anyone', f.approver)}${approvers.map((c) => opt(c, 'Approver ' + c, f.approver)).join('')}</select>
        <select data-f="sort" aria-label="Sort">${[['new', 'Newest number first'], ['old', 'Oldest number first'], ['date', 'Quotation date'], ['modified', 'Last modified'], ['total', 'Highest total'], ['company', 'Company A–Z']].map(([v, l]) => opt(v, 'Sort: ' + l, f.sort)).join('')}</select>
        ${active ? '<button class="btn ghost" data-act="f-clear">Clear</button>' : ''}
      </div>
      <div class="count-line">${list.length} of ${S.quotes.length} quotation${S.quotes.length === 1 ? '' : 's'}${list.length ? ' · total ' + sumByCur(list) : ''}</div>
      ${list.length ? quoteTable(list) : `<div class="empty-state"><b>${S.quotes.length ? 'No quotation matches these filters' : 'No quotations yet'}</b><span>${S.quotes.length ? 'Change the search or clear the filters.' : can.createAny(ctx()) ? 'Start with “New quotation”.' : 'Quotations of your departments will show here.'}</span></div>`}`;
  }

  function quoteTable(list) {
    return `<div class="tablewrap"><table class="t qt"><thead><tr>
        <th>Quote no</th><th>Date</th><th>Dept</th><th>Company</th><th>Subject</th><th>Your Ref</th><th class="r">Total</th><th>Status</th><th>Prepared / Approver</th><th>Last modified</th></tr></thead>
      <tbody>${list.map((q) => {
        const d = q.data || {};
        return `<tr data-act="open" data-id="${esc(q.id)}" tabindex="0">
          <td class="nw mono"><b>${esc(q.quoteNo)}</b></td>
          <td class="nw">${esc(fmtDate(d.date))}</td>
          <td>${deptChip(q.dept)}</td>
          <td class="co">${esc(d.company)}</td>
          <td class="subj">${esc(d.subject)}</td>
          <td class="nw">${esc(d.yourRef)}</td>
          <td class="r nw mono">${esc(curMoney(q))}</td>
          <td>${statusChip(q.status)}</td>
          <td class="nw small">${esc(d.preparedBy)}<br><span class="muted">→ ${esc(d.approvedBy)}</span></td>
          <td class="nw small">${esc(userName(q.updatedBy))}<br><span class="muted" title="${esc(fmtDT(q.updatedAt))}">${esc(fmtDT(q.updatedAt))}</span></td></tr>`;
      }).join('')}</tbody></table></div>`;
  }

  function viewApprovals() {
    const mine = waitingMine().sort((a, b) => (a.updatedAt || '').localeCompare(b.updatedAt || ''));
    const linked = listOf('approvedBy').filter((o) => o.extra === S.me.id).map((o) => o.value);
    const allDrafts = S.me.isSuper ? S.quotes.filter((q) => q.status === 'draft' && !Core.isApprover(ctx(), q)) : [];
    return `
      <div class="head"><div><h1>Waiting for my approval</h1><div class="sub">${linked.length ? 'Draft quotations whose “Approved by” is <b>' + linked.map(esc).join('</b> or <b>') + '</b> — that name is linked to your account.' : 'Your account is not linked to any “Approved by” name yet. A super admin links approvers under Companies &amp; lists → Approved by.'}</div></div></div>
      ${mine.length ? quoteTable(mine) : '<div class="empty-state"><b>Nothing waiting for you</b><span>New drafts naming you as approver will show here.</span></div>'}
      ${allDrafts.length ? `<h2 class="h2">Other drafts (you can approve these as super admin)</h2>${quoteTable(allDrafts)}` : ''}`;
  }

  async function exportRegister(btn) {
    const list = filtered();
    await busy(btn, 'Preparing…', async () => {
      await Docs.need('excel');
      const wb = new window.ExcelJS.Workbook();
      const ws = wb.addWorksheet('Quotations', { views: [{ state: 'frozen', ySplit: 1 }] });
      ws.columns = [
        { header: 'Quote no', key: 'no', width: 18 }, { header: 'Date', key: 'date', width: 12 }, { header: 'Department', key: 'dept', width: 12 },
        { header: 'Company', key: 'co', width: 40 }, { header: 'Attention', key: 'att', width: 18 }, { header: 'Subject', key: 'subj', width: 50 },
        { header: 'Your Ref', key: 'ref', width: 16 }, { header: 'Currency', key: 'cur', width: 10 }, { header: 'Total', key: 'tot', width: 15, style: { numFmt: '#,##0.00' } },
        { header: 'Status', key: 'st', width: 10 }, { header: 'Prepared by', key: 'pb', width: 14 }, { header: 'Approved by', key: 'ab', width: 14 },
        { header: 'Payment terms', key: 'pt', width: 24 }, { header: 'Validity', key: 'va', width: 10 }, { header: 'Created by', key: 'cb', width: 16 },
        { header: 'Last modified by', key: 'ub', width: 16 }, { header: 'Last modified', key: 'ua', width: 18 },
      ];
      list.forEach((q) => {
        const d = q.data || {};
        ws.addRow({ no: q.quoteNo, date: d.date ? new Date(d.date + 'T00:00:00') : '', dept: deptName(q.dept), co: d.company, att: d.attention, subj: d.subject, ref: d.yourRef,
          cur: Core.currencyOf(d), tot: Number(q.total) || 0, st: (STATUS[q.status] || {}).label, pb: d.preparedBy, ab: d.approvedBy, pt: d.paymentTerms, va: d.validity,
          cb: userName(q.createdBy), ub: userName(q.updatedBy), ua: fmtDT(q.updatedAt) });
      });
      ws.getColumn('date').numFmt = 'd mmm yyyy';
      ws.getRow(1).font = { bold: true };
      ws.autoFilter = { from: 'A1', to: 'P1' };
      const n = list.length + 1;
      ws.addRow([]);
      const tr = ws.addRow({ subj: 'Total', tot: { formula: `SUBTOTAL(9,H2:H${n})`, result: list.reduce((t, q) => t + (Number(q.total) || 0), 0) } });
      tr.font = { bold: true };
      const buf = await wb.xlsx.writeBuffer();
      Docs.saveBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'Quotation register ' + today() + '.xlsx');
    });
  }

  // ------------------------------------------------------------ one quotation

  async function loadHistory(id, force) {
    if (S.hist[id] && !force) return;
    S.hist[id] = { loading: true, list: [] };
    try {
      const res = await API.call('quote.history', { id });
      S.hist[id] = { list: res.history || [] };
    } catch (e) {
      S.hist[id] = { list: [], error: e.message };
    }
    const r = route();
    if (r.view === 'q' && r.id === id) {
      const box = $('#histBox');
      if (box) box.innerHTML = historyHtml(quote(id), r.sub === 'v' ? r.sub2 : null);
      if (r.sub === 'v' && !S._versionShown) render();
    }
  }

  function historyHtml(q, vid) {
    const h = S.hist[q.id];
    if (!h || h.loading) return '<div class="muted small">Loading history…</div>';
    if (h.error) return `<div class="muted small">${esc(h.error)}</div>`;
    const list = h.list.slice().sort((a, b) => (b.at || '').localeCompare(a.at || ''));
    const versions = list.filter((x) => x.kind === 'version');
    return `
      <div class="hist-cur${vid ? '' : ' on'}"><a href="#q/${esc(q.id)}"><b class="mono">${esc(q.quoteNo)}</b> <span>current</span></a>
        <small>Last modified by ${esc(userName(q.updatedBy))} · ${esc(fmtDT(q.updatedAt))}</small></div>
      ${versions.map((v) => `<div class="hist-cur${vid === v.id ? ' on' : ''}"><a href="#q/${esc(q.id)}/v/${esc(v.id)}"><b class="mono">${esc(v.quoteNo)}</b> <span>${v.approvedBy ? 'approved · ' : ''}kept</span></a>
        <small>Last modified by ${esc(userName(v.by))} · ${esc(fmtDT(v.at))}</small></div>`).join('')}
      <div class="log">${list.filter((x) => x.kind === 'log').map((x) => `<div class="log-row">${avatar(x.by)}<div><b>${esc(userName(x.by))}</b> ${esc(x.text)}<small>${esc(fmtDT(x.at))}</small></div></div>`).join('') || '<div class="muted small">No activity yet.</div>'}</div>`;
  }

  function viewQuote(id, vid) {
    const q = quote(id);
    if (!q) {
      return `<div class="empty-state"><b>This quotation is not available</b><span>It was deleted, or you do not have access to it. Ask a colleague with access to share it with you.</span><a class="btn" href="#quotes">Back to quotations</a></div>`;
    }
    let src = q;
    let ver = null;
    S._versionShown = false;
    if (vid) {
      const h = S.hist[id];
      ver = h && h.list ? h.list.find((x) => x.id === vid) : null;
      if (!ver) {
        if (!h || h.loading) return '<div class="boot">Loading revision…</div>';
        return `<div class="empty-state"><b>This revision is no longer in the history</b><a class="btn" href="#q/${esc(id)}">Back to ${esc(q.quoteNo)}</a></div>`;
      }
      S._versionShown = true;
      src = { quoteNo: ver.quoteNo, status: ver.approvedBy ? 'approved' : 'draft', data: ver.data };
    }
    const c = ctx();
    const d = q.data || {};
    const m = Docs.model(src, S.preview);
    const approverMail = Core.approverEmail(c, d.approvedBy);
    const dl = (kind, fmt, label) => `<button type="button" class="menu-i" data-act="dl" data-kind="${kind}" data-fmt="${fmt}"${vid ? ` data-v="${esc(vid)}"` : ''}><b>${label}</b></button>`;
    const shared = (q.shared || []).map(userName);
    return `
      <div class="crumbs"><a href="#quotes">Quotations</a> / <span class="mono">${esc(q.baseNo)}</span></div>
      <div class="head"><div><h1 class="mono">${esc(src.quoteNo)} ${vid ? '<span class="chip c-gray">Earlier revision</span>' : statusChip(q.status)} ${deptChip(q.dept)}</h1>
          <div class="sub">${esc(d.company)} — ${esc(d.subject)}</div></div>
        <div class="actions">
          ${!vid && can.edit(c, q) ? `<a class="btn primary" href="#edit/${esc(q.id)}">Edit</a>` : ''}
          ${!vid && can.approve(c, q) ? `<button class="btn ok" data-act="approve">Approve</button>` : ''}
          ${!vid && can.reopen(c, q) ? `<button class="btn" data-act="reopen">Take back approval</button>` : ''}
          <details class="menu"><summary class="btn">Download ▾</summary><div class="menu-p">
            ${dl('cp', 'pdf', 'Commercial Proposal — PDF')}${dl('cp', 'xlsx', 'Commercial Proposal — Excel')}
            ${dl('tp', 'pdf', 'Technical Proposal — PDF')}${dl('tp', 'xlsx', 'Technical Proposal — Excel')}</div></details>
          ${vid ? '' : `<button class="btn" data-act="copy-link" title="Only people allowed to see this quotation can open the link">Copy link</button>`}
          ${!vid && can.edit(c, q) ? '<button class="btn" data-act="share">Share…</button>' : ''}
          ${can.createAny(c) ? `<button class="btn" data-act="duplicate"${vid ? ` data-v="${esc(vid)}"` : ''}>Copy as new</button>` : ''}
          ${!vid && can.remove(c, q) ? `<button class="btn danger${S.armDelete === q.id ? ' armed' : ''}" data-act="q-delete">${S.armDelete === q.id ? 'Click again to delete' : 'Delete'}</button>` : ''}
        </div></div>
      ${vid ? `<div class="banner"><span>You are looking at <b>${esc(ver.quoteNo)}</b> as it was last saved by ${esc(userName(ver.by))} on ${esc(fmtDT(ver.at))}${ver.approvedBy ? ' (approved by ' + esc(userName(ver.approvedBy)) + ')' : ''}. It is read-only; you can still download it.</span><a class="btn" href="#q/${esc(id)}">Back to current ${esc(q.quoteNo)}</a></div>`
        : q.status === 'draft' ? `<div class="banner warn"><span><b>Draft.</b> Downloads carry a DRAFT mark until <b>${esc(d.approvedBy)}</b> approves it${approverMail ? '' : ' — <b>' + esc(d.approvedBy) + '</b> is not linked to an account yet, so only a super admin can approve it (link it under Companies &amp; lists → Approved by)'}.</span></div>`
          : `<div class="banner okb"><span><b>Approved</b> by ${esc(userName(q.approvedBy))} on ${esc(fmtDT(q.approvedAt))}. Editing it again sends it back to draft.</span></div>`}
      <div class="qview">
        <div class="qdoc">
          <div class="seg" role="tablist"><button type="button" class="${S.preview === 'cp' ? 'on' : ''}" data-act="preview" data-k="cp">Commercial Proposal</button><button type="button" class="${S.preview === 'tp' ? 'on' : ''}" data-act="preview" data-k="tp">Technical Proposal</button></div>
          <div class="paper-wrap">${Docs.html(m)}</div>
        </div>
        <aside class="qside">
          <div class="card-b"><h3>Record</h3>
            <dl class="facts">
              <dt>Department</dt><dd>${esc(deptName(q.dept))}</dd>
              <dt>Total</dt><dd class="mono">${esc(curMoney(q))}</dd>
              <dt>Created</dt><dd>${esc(userName(q.createdBy))}<br><small>${esc(fmtDT(q.createdAt))}</small></dd>
              <dt>Last modified</dt><dd>${esc(userName(q.updatedBy))}<br><small>${esc(fmtDT(q.updatedAt))}</small></dd>
              ${q.status === 'approved' ? `<dt>Approved</dt><dd>${esc(userName(q.approvedBy))}<br><small>${esc(fmtDT(q.approvedAt))}</small></dd>` : ''}
              <dt>Can edit</dt><dd>${(q.editors || []).map(userName).map(esc).join(', ') || '—'} <small>plus department editors and managers</small></dd>
              <dt>Shared with</dt><dd>${shared.length ? shared.map(esc).join(', ') : '<span class="muted">nobody extra</span>'}</dd>
            </dl></div>
          <div class="card-b"><h3>Revisions &amp; activity</h3><div id="histBox">${historyHtml(q, vid)}</div></div>
        </aside>
      </div>`;
  }

  async function download(kind, fmt, vid, btn) {
    const r = route();
    const q = quote(r.id);
    if (!q) return;
    let src = q;
    if (vid) {
      const v = (S.hist[q.id] && S.hist[q.id].list || []).find((x) => x.id === vid);
      if (!v) return;
      src = { quoteNo: v.quoteNo, status: v.approvedBy ? 'approved' : 'draft', data: v.data };
    }
    const m = Docs.model(src, kind);
    await busy(btn, 'Preparing…', async () => {
      try {
        if (fmt === 'pdf') await Docs.pdf(m); else await Docs.xlsx(m);
        toast(m.label + (fmt === 'pdf' ? ' PDF' : ' Excel') + ' downloaded' + (m.draft ? ' (marked DRAFT)' : ''));
      } catch (e) { handleError(e); }
    });
    const menu = btn && btn.closest('details');
    if (menu) menu.open = false;
  }

  async function copyLink(btn) {
    const q = quote(route().id);
    const url = location.origin + location.pathname + '#q/' + encodeURIComponent(q.id);
    try { await navigator.clipboard.writeText(url); toast('Link copied. Only people allowed to see ' + q.quoteNo + ' can open it.'); }
    catch (e) { window.prompt('Copy this link:', url); }
    void btn;
  }

  async function approve(btn) {
    const q = quote(route().id);
    await busy(btn, 'Approving…', async () => {
      try { absorb(await API.call('quote.approve', { id: q.id })); toast(q.quoteNo + ' approved'); render(); } catch (e) { handleError(e); }
    });
  }
  async function reopen(btn) {
    const q = quote(route().id);
    const note = window.prompt('Take back the approval of ' + q.quoteNo + '? It goes back to draft. Optional note:', '');
    if (note === null) return;
    await busy(btn, 'Saving…', async () => {
      try { absorb(await API.call('quote.reopen', { id: q.id, note })); toast(q.quoteNo + ' is a draft again'); render(); } catch (e) { handleError(e); }
    });
  }
  async function deleteQuote() {
    const q = quote(route().id);
    if (S.armDelete !== q.id) { S.armDelete = q.id; render(); setTimeout(() => { if (S.armDelete === q.id) { S.armDelete = null; render(); } }, 5000); return; }
    S.armDelete = null;
    try {
      await API.call('quote.remove', { id: q.id });
      S.quotes = S.quotes.filter((x) => x.id !== q.id);
      toast(q.quoteNo + ' deleted');
      location.hash = '#quotes';
    } catch (e) { handleError(e); }
  }

  function openShare() {
    const q = quote(route().id);
    S.drawer = { kind: 'share', id: q.id };
    const others = S.users.filter((u) => u.active && !Core.isSuperId(u.id)).sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id));
    const row = (u) => {
      const ed = (q.editors || []).includes(u.id);
      const sh = (q.shared || []).includes(u.id);
      return `<tr><td>${avatar(u.id)} ${esc(u.name || u.id)}<br><small class="muted">${esc(u.id)}</small></td>
        <td><select name="role_${esc(u.id)}"><option value="">—</option><option value="view"${sh ? ' selected' : ''}>Can view</option><option value="edit"${ed ? ' selected' : ''}>Can edit</option></select></td></tr>`;
    };
    drawerEl.innerHTML = `
      <div class="scrim" data-act="close-drawer"></div>
      <div class="pane" role="dialog" aria-modal="true" aria-labelledby="paneTitle">
        <div class="pane-h"><div><div class="k">Share</div><h2 id="paneTitle">${esc(q.quoteNo)}</h2></div><button type="button" class="x" data-act="close-drawer" aria-label="Close">×</button></div>
        <div class="pane-b"><form class="form" id="shareForm" novalidate>
          <p class="muted wide">Everyone with access to the <b>${esc(deptName(q.dept))}</b> department already sees this quotation. Add people outside it here, then send them the link (“Copy link”). Super admins see everything.</p>
          <div class="tablewrap wide"><table class="t"><thead><tr><th>Person</th><th>Access to this quotation</th></tr></thead><tbody>${others.map(row).join('')}</tbody></table></div>
          <div class="form-actions"><button type="submit" class="btn primary" id="saveBtn">Save</button><button type="button" class="btn" data-act="close-drawer">Cancel</button></div>
        </form></div></div>`;
    openDrawer();
  }
  async function saveShare(form) {
    const q = quote(S.drawer.id);
    const editors = [], shared = [];
    S.users.forEach((u) => {
      const sel = form.elements['role_' + u.id];
      if (!sel) { if ((q.editors || []).includes(u.id)) editors.push(u.id); return; }
      if (sel.value === 'edit') editors.push(u.id);
      if (sel.value === 'view') shared.push(u.id);
    });
    await busy($('#saveBtn'), 'Saving…', async () => {
      try { absorb(await API.call('quote.share', { id: q.id, editors, shared })); closeDrawer(); toast('Sharing saved'); render(); } catch (e) { handleError(e); }
    });
  }

  // ------------------------------------------------------------ editor

  const LINE = () => ({ type: 'item', desc: '', qty: '', uom: '', price: '', subs: [], note: '' });
  const SUB = () => ({ desc: '', qty: '', uom: '', price: '' });

  function startForm(id) {
    const q = id ? quote(id) : null;
    let data;
    if (q) { data = JSON.parse(JSON.stringify(q.data)); data.currency = Core.currencyOf(data); }
    else if (S.copyFrom) { data = JSON.parse(JSON.stringify(S.copyFrom.data)); data.date = today(); data.currency = Core.currencyOf(data); }
    else {
      const am = listOf('accountManager')[0];
      data = {
        company: '', address: '', attention: '', tel: '', fax: '', accountManager: am ? am.value : '', hp: am ? am.extra : '', date: today(), yourRef: '', subject: '',
        // No currency by default: it is a required choice on every new quotation.
        currency: '', items: [LINE()], remarks: '', paymentTerms: '', paymentMilestone: '', deliveryTerms: '', deliveryTime: '', validity: '', exchangeRate: '4.2', preparedBy: '', approvedBy: '',
      };
    }
    data.items = (data.items || []).map((it) => (it.type === 'heading' ? { type: 'heading', text: it.text || '' } : Object.assign(LINE(), it, { subs: (it.subs || []).map((s) => Object.assign(SUB(), s)) })));
    if (!data.items.length) data.items.push(LINE());
    const depts = createDepts();
    S.form = {
      id: id || null, data, dept: q ? q.dept : (S.copyFrom && can.create(ctx(), S.copyFrom.dept) ? S.copyFrom.dept : (depts[0] || {}).id),
      copiedFrom: !q && S.copyFrom ? S.copyFrom.quoteNo : '', dirty: false, baseUpdatedAt: q ? q.updatedAt : '', missing: [], updateClient: false,
    };
    // The company already on the quotation: do not overwrite its details unless a different company is chosen.
    const c0 = data.company && findClient(data.company);
    S.form._lastClient = c0 ? c0.id : null;
    S.copyFrom = null;
  }

  // " (RM)" / " (USD)" after a price label; empty until a currency is chosen.
  function curText(d) { const c = Core.CURRENCIES[d && d.currency]; return c ? ' (' + c.short + ')' : ''; }
  function curTag(d) { return `<span class="cur-tag">${esc(curText(d))}</span>`; }

  function dl(id, values) { return `<datalist id="${id}">${values.map((v) => `<option value="${esc(v)}"></option>`).join('')}</datalist>`; }

  function viewEditor(id) {
    const q = id ? quote(id) : null;
    if (id && !q) return '<div class="empty-state"><b>This quotation is not available</b><a class="btn" href="#quotes">Back to quotations</a></div>';
    if (id && !can.edit(ctx(), q)) return `<div class="empty-state"><b>You can view this quotation but not change it</b><a class="btn" href="#q/${esc(id)}">Open it</a></div>`;
    if (!id && !can.createAny(ctx())) return '<div class="empty-state"><b>You cannot create quotations</b><span>Ask a super admin for Contributor access to your department.</span></div>';
    if (!S.form || S.form.id !== (id || null)) startForm(id);
    const F = S.form;
    const d = F.data;
    const miss = (k) => (F.missing.includes(k) ? ' miss' : '');
    const field = (k, label, inner, cls) => `<label class="fld${cls ? ' ' + cls : ''}${miss(k)}"><span>${label}</span>${inner}</label>`;
    const input = (k, attrs) => `<input type="text" data-k="${k}" value="${esc(d[k])}" ${attrs || ''}>`;
    const req = ' <i class="req">*</i>';
    const pick = (k, listId, ph) => input(k, `list="${listId}" autocomplete="off" placeholder="${esc(ph || 'Choose from the list or type')}"`);
    return `
      ${dl('dl-clients', S.clients.map((c) => c.name).sort((a, b) => a.localeCompare(b)))}
      ${Object.keys(Core.LIST_KINDS).map((k) => dl('dl-' + k, listOf(k).map((o) => o.value))).join('')}
      ${dl('dl-uom', UOMS)}
      <div class="crumbs"><a href="#quotes">Quotations</a> / ${q ? `<a href="#q/${esc(q.id)}" class="mono">${esc(q.quoteNo)}</a> / Edit` : 'New quotation'}</div>
      <div class="head"><div><h1>${q ? 'Edit <span class="mono">' + esc(q.quoteNo) + '</span>' : 'New quotation'}</h1>
        <div class="sub">${q ? 'When you save, you choose whether the number gets the next revision (-R' + ((Number(q.rev) || 0) + 1) + ').' : 'The number (Q/' + Core.yymm(d.date || today()) + '-…) is assigned when you save.'}${F.copiedFrom ? ' Copied from ' + esc(F.copiedFrom) + '.' : ''} Fields marked <i class="req">*</i> are required.</div></div></div>
      ${q && q.status === 'approved' ? '<div class="banner warn"><span>This quotation is <b>approved</b>. Saving changes sends it back to draft for approval again (the approved version is kept in the history).</span></div>' : ''}
      <form id="quoteForm" class="qform" novalidate autocomplete="off">
        <section class="card-b"><h3>Customer</h3><div class="grid2">
          ${q ? field('', 'Department', `<input type="text" value="${esc(deptName(q.dept))}" disabled>`) : field('dept', 'Department' + req, `<select data-k="_dept">${createDepts().map((x) => `<option value="${x.id}"${F.dept === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`)}
          ${field('date', 'Date' + req, `<input type="date" data-k="date" value="${esc(d.date)}">`)}
          ${field('company', 'Company' + req, pick('company', 'dl-clients', 'Choose a saved company or type a new one'), 'wide')}
          ${field('address', 'Company address' + req, `<textarea data-k="address" rows="4" placeholder="Filled in when you choose a saved company">${esc(d.address)}</textarea>`, 'wide')}
          <div id="clientNote" class="wide"></div>
          ${field('attention', 'Attention' + req, pick('attention', 'dl-attention'))}
          ${field('yourRef', 'Your Ref' + req, input('yourRef', 'placeholder="Customer’s reference / RFQ no."'))}
          ${field('tel', 'Tel', input('tel', 'placeholder="Saved with the company the first time"'))}
          ${field('fax', 'Fax', input('fax'))}
          ${field('accountManager', 'Account Manager' + req, pick('accountManager', 'dl-accountManager'))}
          ${field('hp', 'H/P No.' + req, input('hp'))}
          ${field('subject', 'Subject' + req, `<textarea data-k="subject" rows="2">${esc(d.subject)}</textarea>`, 'wide')}
        </div></section>

        <section class="card-b"><div class="sec-h"><h3>Line items</h3><span class="muted small">Qty × Unit price = Total. An item with sub-items (1, 2, 3 …) takes its totals from them.</span></div>
          <div class="fld cur-fld${miss('currency')}"><span>Currency${req} <small>(used for the prices, totals and terms of this quotation)</small></span>
            <div class="cur-pick" role="radiogroup" aria-label="Currency">${Object.keys(Core.CURRENCIES).map((c) => `<label><input type="radio" name="currency" data-k="currency" value="${c}"${d.currency === c ? ' checked' : ''}> ${esc(Core.CURRENCIES[c].label)}</label>`).join('')}</div></div>
          <div class="li-head"><span>No</span><span>Description</span><span>Qty</span><span>UOM</span><span>Unit price${curTag(d)}</span><span class="r">Total${curTag(d)}</span><span></span></div>
          <div id="itemsBox" class="${miss('items').trim()}">${itemsHtml()}</div>
          <div class="li-add"><button type="button" class="btn" data-act="li-add">+ Item</button><button type="button" class="btn" data-act="li-head">+ Heading</button><button type="button" class="btn ghost" data-act="li-paste">Paste rows from Excel…</button>
            <span class="sp"></span><span class="gt">TOTAL${curTag(d)} = <b id="grandTotal" class="mono">${money(Core.grandTotal(d))}</b></span></div>
        </section>

        <section class="card-b"><h3>Terms</h3><div class="grid2">
          ${field('paymentTerms', 'Payment terms' + req, pick('paymentTerms', 'dl-paymentTerms'))}
          ${field('paymentMilestone', 'Payment milestone <small>(optional — printed as its own line)</small>', input('paymentMilestone', 'placeholder="e.g. 50% downpayment upon PO, balance upon job completion."'))}
          ${field('deliveryTerms', 'Delivery terms' + req, input('deliveryTerms', 'placeholder="Saved with the company the first time, e.g. DDP SITE"'))}
          ${field('deliveryTime', 'Delivery time' + req, input('deliveryTime', 'placeholder="e.g. 2 WEEKS"'))}
          ${field('validity', 'Validity' + req, pick('validity', 'dl-validity'))}
          <label class="fld" id="fxFld"${d.currency === 'USD' ? ' hidden' : ''}><span>Exchange rate (RM per USD) <small>(Ringgit quotations only — leave empty to leave out the exchange-rate clause)</small></span>${input('exchangeRate', 'inputmode="decimal"')}</label>
          ${field('remarks', 'Remarks <small>(optional — each line is added as an extra numbered term after the standard terms)</small>', `<textarea data-k="remarks" rows="3">${esc(d.remarks)}</textarea>`, 'wide')}
        </div></section>

        <section class="card-b"><h3>Sign-off</h3><div class="grid2">
          ${field('preparedBy', 'Prepared by' + req, pick('preparedBy', 'dl-preparedBy'))}
          ${field('approvedBy', 'Approved by' + req, pick('approvedBy', 'dl-approvedBy'))}
          <div class="wide muted small" id="approverNote"></div>
        </div></section>

        <div class="savebar"><span class="gt">TOTAL${curTag(d)} = <b id="grandTotal2" class="mono">${money(Core.grandTotal(d))}</b></span><span class="sp"></span>
          <a class="btn" href="${q ? '#q/' + esc(q.id) : '#quotes'}" data-act="cancel-edit">Cancel</a>
          <button type="submit" class="btn primary" id="saveQuote">${q ? 'Save…' : 'Save draft &amp; get number'}</button></div>
      </form>`;
  }

  function actsHtml(i, isItem) {
    return `<button type="button" class="ib" data-act="li-up" data-i="${i}" title="Move up" aria-label="Move up">↑</button>`
      + `<button type="button" class="ib" data-act="li-down" data-i="${i}" title="Move down" aria-label="Move down">↓</button>`
      + (isItem ? `<button type="button" class="ib" data-act="li-dup" data-i="${i}" title="Duplicate" aria-label="Duplicate">⧉</button>` : '')
      + `<button type="button" class="ib x" data-act="li-del" data-i="${i}" title="Delete" aria-label="Delete">×</button>`;
  }
  function numIn(i, j, k, v) {
    return `<input type="text" inputmode="decimal" class="li-n" data-i="${i}"${j !== null ? ` data-j="${j}"` : ''} data-k="${k}" value="${esc(v)}" aria-label="${k}">`;
  }
  function lineTot(x) { const q = num(x.qty), p = num(x.price); return q === '' || p === '' ? '' : money(q * p); }
  function itemsHtml() {
    let no = 0;
    return S.form.data.items.map((it, i) => {
      if (it.type === 'heading') {
        return `<div class="li heading"><div class="li-row"><span class="li-no">H</span>
          <textarea class="li-desc" rows="1" data-i="${i}" data-k="text" placeholder="Heading (printed bold and underlined, no number)">${esc(it.text)}</textarea>
          <span class="li-span"></span><span class="li-acts">${actsHtml(i, false)}</span></div></div>`;
      }
      no++;
      const subs = it.subs || [];
      return `<div class="li${subs.length ? ' has-subs' : ''}"><div class="li-row"><span class="li-no">${no}</span>
          <textarea class="li-desc" rows="2" data-i="${i}" data-k="desc" placeholder="Description (Enter for a new line)">${esc(it.desc)}</textarea>
          ${subs.length ? '<span class="li-span muted small">from sub-items ↓</span>' : `${numIn(i, null, 'qty', it.qty)}<input type="text" class="li-u" list="dl-uom" data-i="${i}" data-k="uom" value="${esc(it.uom)}" aria-label="UOM">${numIn(i, null, 'price', it.price)}<span class="li-t mono" id="t-${i}">${lineTot(it)}</span>`}
          <span class="li-acts">${actsHtml(i, true)}</span></div>
        ${subs.map((s, j) => `<div class="li-row sub"><span class="li-no">${j + 1}</span>
          <textarea class="li-desc" rows="1" data-i="${i}" data-j="${j}" data-k="desc" placeholder="Sub-item description">${esc(s.desc)}</textarea>
          ${numIn(i, j, 'qty', s.qty)}<input type="text" class="li-u" list="dl-uom" data-i="${i}" data-j="${j}" data-k="uom" value="${esc(s.uom)}" aria-label="UOM">${numIn(i, j, 'price', s.price)}<span class="li-t mono" id="t-${i}-${j}">${lineTot(s)}</span>
          <span class="li-acts"><button type="button" class="ib x" data-act="sub-del" data-i="${i}" data-j="${j}" title="Delete sub-item" aria-label="Delete sub-item">×</button></span></div>`).join('')}
        ${subs.length ? `<div class="li-row sub note"><span class="li-no"></span><textarea class="li-desc" rows="1" data-i="${i}" data-k="note" placeholder="Text after the sub-items (optional, e.g. delivery lead time)">${esc(it.note)}</textarea></div>` : ''}
        <div class="li-sub-add"><button type="button" class="linkbtn" data-act="sub-add" data-i="${i}">+ Sub-item${subs.length ? '' : ' (1, 2, 3 … under this item)'}</button></div>
      </div>`;
    }).join('');
  }
  function autosize(ta) { ta.style.height = 'auto'; ta.style.height = (ta.scrollHeight + 2) + 'px'; }
  function rerenderItems(focusSel) {
    const box = $('#itemsBox');
    if (!box) return;
    box.innerHTML = itemsHtml();
    $$('textarea', box).forEach(autosize);
    updateTotals();
    if (focusSel) { const el = $(focusSel); if (el) el.focus(); }
  }
  function updateTotals() {
    const t = money(Core.grandTotal(cleanItemsForTotal()));
    ['#grandTotal', '#grandTotal2'].forEach((s) => { const el = $(s); if (el) el.textContent = t; });
  }
  function cleanItemsForTotal() {
    return { items: S.form.data.items.map((it) => (it.type === 'heading' ? it : Object.assign({}, it, { qty: num(it.qty), price: num(it.price), subs: (it.subs || []).map((s) => Object.assign({}, s, { qty: num(s.qty), price: num(s.price) })) }))) };
  }
  function afterEditorRender() {
    $$('#quoteForm textarea').forEach(autosize);
    clientNote();
    approverNote();
  }
  const findClient = (name) => S.clients.find((c) => Core.norm(c.name) === Core.norm(name));
  function clientNote() {
    const el = $('#clientNote');
    if (!el) return;
    const d = S.form.data;
    const c = d.company && findClient(d.company);
    if (!d.company) { el.innerHTML = ''; return; }
    if (!c) { el.innerHTML = '<div class="hint">New company — it will be added to the company list with this address, Tel, Fax and delivery terms when you save.</div>'; return; }
    const diff = ['address', 'tel', 'fax', 'deliveryTerms'].filter((k) => d[k] && c[k] && d[k].trim() !== String(c[k]).trim());
    el.innerHTML = diff.length
      ? `<label class="hint chk"><input type="checkbox" data-k="_updateClient"${S.form.updateClient ? ' checked' : ''}> Also update the saved company details (${diff.map((k) => ({ address: 'address', tel: 'Tel', fax: 'Fax', deliveryTerms: 'delivery terms' }[k])).join(', ')} differ). Otherwise the change is for this quotation only.</label>`
      : (['tel', 'fax', 'deliveryTerms'].some((k) => d[k] && !c[k]) ? '<div class="hint">Saved company — the Tel / Fax / delivery terms you enter will be saved with it for next time.</div>' : '<div class="hint">Saved company — details filled in from the company list. You can change them for this quotation.</div>');
  }
  function approverNote() {
    const el = $('#approverNote');
    if (!el) return;
    const v = S.form.data.approvedBy;
    if (!v) { el.textContent = ''; return; }
    const mail = Core.approverEmail(ctx(), v);
    const who = userName(mail);
    el.innerHTML = mail ? `${esc(v)}${Core.norm(who) === Core.norm(v) ? '' : ` (${esc(who)})`} approves this in Quotation Hub. Until then, downloads carry a DRAFT mark.`
      : `“${esc(v)}” is not linked to an account, so only a super admin can approve it. Super admins link approvers under Companies &amp; lists → Approved by.`;
  }

  function onEditorInput(t) {
    const F = S.form;
    if (!F) return;
    const k = t.dataset.k;
    if (!k) return;
    F.dirty = true;
    if (k === '_dept') { F.dept = t.value; return; }
    if (k === '_updateClient') { F.updateClient = t.checked; return; }
    if (t.dataset.i !== undefined) {
      const it = F.data.items[Number(t.dataset.i)];
      if (!it) return;
      const target = t.dataset.j !== undefined ? it.subs[Number(t.dataset.j)] : it;
      target[k] = t.value;
      if (t.tagName === 'TEXTAREA') autosize(t);
      if (k === 'qty' || k === 'price') {
        const el = $(t.dataset.j !== undefined ? `#t-${t.dataset.i}-${t.dataset.j}` : `#t-${t.dataset.i}`);
        if (el) el.textContent = lineTot(target);
        updateTotals();
      }
      return;
    }
    F.data[k] = t.value;
    if (t.tagName === 'TEXTAREA') autosize(t);
    if (F.missing.includes(k) && t.value.trim()) { F.missing = F.missing.filter((x) => x !== k); const l = t.closest('.fld'); if (l) l.classList.remove('miss'); }
    if (k === 'company') fillFromClient();
    if (k === 'currency') {
      $$('#quoteForm .cur-tag').forEach((el) => { el.textContent = curText(F.data); });
      const fx = $('#fxFld');
      if (fx) fx.hidden = F.data.currency === 'USD';
    }
    if (k === 'accountManager') {
      const o = listOf('accountManager').find((x) => Core.norm(x.value) === Core.norm(t.value));
      if (o && o.extra) setField('hp', o.extra);
    }
    if (k === 'approvedBy') approverNote();
    if (['address', 'tel', 'fax', 'deliveryTerms'].includes(k)) clientNote();
  }
  function setField(k, v) {
    S.form.data[k] = v;
    const el = $(`#quoteForm [data-k="${k}"]`);
    if (el) { el.value = v; if (el.tagName === 'TEXTAREA') autosize(el); const l = el.closest('.fld'); if (l && v) l.classList.remove('miss'); }
    S.form.missing = S.form.missing.filter((x) => !(x === k && v));
  }
  /** Choosing a saved company fills in its address, Tel, Fax and delivery terms (they can still be changed). */
  function fillFromClient() {
    const F = S.form;
    const c = findClient(F.data.company);
    if (c && F._lastClient !== c.id) {
      F._lastClient = c.id;
      setField('address', c.address || '');
      setField('tel', c.tel || '');
      setField('fax', c.fax || '');
      setField('deliveryTerms', c.deliveryTerms || '');
      F.updateClient = false;
    } else if (!c) F._lastClient = null;
    clientNote();
  }

  function editorAction(act, d) {
    const items = S.form.data.items;
    const i = Number(d.i);
    S.form.dirty = true;
    switch (act) {
      case 'li-add': items.push(LINE()); rerenderItems(`#itemsBox textarea[data-i="${items.length - 1}"][data-k="desc"]`); break;
      case 'li-head': items.push({ type: 'heading', text: '' }); rerenderItems(`#itemsBox textarea[data-i="${items.length - 1}"]`); break;
      case 'li-up': if (i > 0) { [items[i - 1], items[i]] = [items[i], items[i - 1]]; rerenderItems(); } break;
      case 'li-down': if (i < items.length - 1) { [items[i + 1], items[i]] = [items[i], items[i + 1]]; rerenderItems(); } break;
      case 'li-dup': items.splice(i + 1, 0, JSON.parse(JSON.stringify(items[i]))); rerenderItems(); break;
      case 'li-del': items.splice(i, 1); if (!items.length) items.push(LINE()); rerenderItems(); break;
      case 'sub-add': {
        const it = items[i];
        if (!it.subs.length && (it.qty !== '' || it.price !== '')) it.subs.push({ desc: '', qty: it.qty, uom: it.uom, price: it.price });
        it.subs.push(SUB());
        it.qty = ''; it.uom = ''; it.price = '';
        rerenderItems(`#itemsBox textarea[data-i="${i}"][data-j="${it.subs.length - 1}"]`);
        break;
      }
      case 'sub-del': items[i].subs.splice(Number(d.j), 1); rerenderItems(); break;
    }
  }

  // ---- paste rows copied from Excel: Description | Qty | UOM | Unit price (an Item No column first is skipped)
  function parseTSV(text) {
    const rows = [];
    let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
      } else if (ch === '"' && cell === '') q = true;
      else if (ch === '\t') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((c) => c.trim()));
  }
  function pastedItems(text) {
    return parseTSV(text).map((r) => {
      let c = r.map((x) => x.trim());
      if (c.length >= 5 && /^\d+$/.test(c[0])) c = c.slice(1);
      let qty = c[1] || '', uom = c[2] || '';
      const m = /^([\d.,]+)\s*([A-Za-z].*)$/.exec(qty);
      if (m && !uom) { qty = m[1]; uom = m[2]; }
      if (m && uom && c.length === 3) { qty = m[1]; uom = m[2]; c[3] = c[2]; }
      return Object.assign(LINE(), { desc: c[0] || '', qty: num(qty) === '' ? '' : String(num(qty)), uom: uom.toUpperCase().slice(0, 20), price: num(c[3]) === '' ? '' : String(num(c[3])) });
    }).filter((x) => x.desc || x.qty || x.price);
  }
  function openPaste() {
    S.drawer = { kind: 'paste' };
    drawerEl.innerHTML = `
      <div class="scrim" data-act="close-drawer"></div>
      <div class="pane" role="dialog" aria-modal="true" aria-labelledby="paneTitle">
        <div class="pane-h"><div><div class="k">Line items</div><h2 id="paneTitle">Paste rows from Excel</h2></div><button type="button" class="x" data-act="close-drawer" aria-label="Close">×</button></div>
        <div class="pane-b"><form class="form" id="pasteForm" novalidate>
          <p class="muted wide">In Excel, select the rows with these columns in this order and copy (Ctrl + C): <b>Description · Qty · UOM · Unit price</b>. A first column with the item number is skipped. Qty and UOM may also be in one cell (e.g. “22 LENGTH”).</p>
          <label class="fld wide"><span>Paste here (Ctrl + V)</span><textarea name="paste" id="pasteText" rows="10"></textarea></label>
          <div class="wide muted small" id="pasteInfo">Nothing pasted yet.</div>
          <label class="fld chk wide"><input type="checkbox" name="replace"><span>Replace the current line items (otherwise they are added at the end)</span></label>
          <div class="form-actions"><button type="submit" class="btn primary">Add items</button><button type="button" class="btn" data-act="close-drawer">Cancel</button></div>
        </form></div></div>`;
    openDrawer('#pasteText');
  }
  function addPasted(form) {
    const list = pastedItems(form.elements.paste.value);
    if (!list.length) { toast('Nothing to add — paste rows copied from Excel first.', true); return; }
    const items = S.form.data.items;
    const empty = items.length === 1 && items[0].type === 'item' && !items[0].desc && items[0].qty === '' && items[0].price === '';
    if (form.elements.replace.checked || empty) items.splice(0, items.length);
    items.push(...list);
    S.form.dirty = true;
    closeDrawer();
    rerenderItems();
    toast(list.length + ' item' + (list.length === 1 ? '' : 's') + ' added');
  }

  function validate() {
    const d = S.form.data;
    const missing = Core.REQUIRED.filter(([k]) => !String(d[k] || '').trim()).map(([k]) => k);
    const hasItem = d.items.some((it) => it.type === 'item' && (it.desc.trim() || (it.subs || []).length));
    if (!hasItem) missing.push('items');
    S.form.missing = missing;
    $$('#quoteForm .fld').forEach((l) => l.classList.remove('miss'));
    missing.forEach((k) => { const el = $(`#quoteForm [data-k="${k}"]`); if (el && el.closest('.fld')) el.closest('.fld').classList.add('miss'); });
    const box = $('#itemsBox');
    if (box) box.classList.toggle('miss', !hasItem);
    if (missing.length) {
      const labels = Core.REQUIRED.filter(([k]) => missing.includes(k)).map(([, l]) => l).concat(hasItem ? [] : ['at least one line item']);
      toast('Please fill in: ' + labels.join(', ') + '.', true);
      const first = $('#quoteForm .miss input, #quoteForm .miss textarea, #itemsBox.miss textarea');
      if (first) { first.focus(); first.scrollIntoView({ block: 'center' }); }
      return false;
    }
    return true;
  }

  function payloadData() {
    const d = JSON.parse(JSON.stringify(S.form.data));
    d.items = d.items.map((it) => (it.type === 'heading' ? it : Object.assign(it, { qty: num(it.qty), price: num(it.price), subs: (it.subs || []).map((s) => Object.assign(s, { qty: num(s.qty), price: num(s.price) })) })));
    return d;
  }

  async function submitQuote() {
    if (!validate()) return;
    const F = S.form;
    if (!F.id) {
      await busy($('#saveQuote'), 'Saving…', async () => {
        try {
          const res = await API.call('quote.create', { dept: F.dept, data: payloadData(), updateClient: F.updateClient, copiedFrom: F.copiedFrom });
          absorb(res);
          S.form = null;
          toast('Saved as ' + res.quote.quoteNo + ' (draft)');
          location.hash = '#q/' + res.quote.id;
        } catch (e) { handleError(e); }
      });
      return;
    }
    openRevisionDialog();
  }

  function openRevisionDialog() {
    const q = quote(S.form.id);
    const next = Core.quoteNo(q.baseNo, (Number(q.rev) || 0) + 1);
    S.drawer = { kind: 'revision' };
    drawerEl.innerHTML = `
      <div class="scrim" data-act="close-drawer"></div>
      <div class="pane narrow" role="dialog" aria-modal="true" aria-labelledby="paneTitle">
        <div class="pane-h"><div><div class="k">Save changes</div><h2 id="paneTitle">Update the running number?</h2></div><button type="button" class="x" data-act="close-drawer" aria-label="Close">×</button></div>
        <div class="pane-b">
          <p>Do you want to save this as a new revision <b class="mono">${esc(next)}</b>?</p>
          <ul class="muted small"><li><b>Yes</b> — the number becomes <span class="mono">${esc(next)}</span>. <span class="mono">${esc(q.quoteNo)}</span> stays in the history exactly as it is now, and can still be opened and downloaded.</li>
            <li><b>No</b> — keep <span class="mono">${esc(q.quoteNo)}</span> and overwrite it (use this for corrections before it was sent).</li></ul>
          ${q.status === 'approved' ? '<p class="banner warn"><span>It is approved now; either way it goes back to draft for approval again.</span></p>' : ''}
          <div class="form-actions col">
            <button type="button" class="btn primary" data-act="save-rev" data-rev="1">Yes — save as ${esc(next)}</button>
            <button type="button" class="btn" data-act="save-rev" data-rev="0">No — keep ${esc(q.quoteNo)}</button>
            <button type="button" class="btn ghost" data-act="close-drawer">Cancel — keep editing</button></div>
        </div></div>`;
    openDrawer('[data-rev="1"]');
  }
  async function saveRevision(newRevision, btn) {
    const F = S.form;
    await busy(btn, 'Saving…', async () => {
      try {
        const res = await API.call('quote.update', { id: F.id, data: payloadData(), newRevision, updateClient: F.updateClient, baseUpdatedAt: F.baseUpdatedAt });
        absorb(res);
        closeDrawer();
        S.form = null;
        toast('Saved as ' + res.quote.quoteNo + ' (draft)');
        location.hash = '#q/' + res.quote.id;
      } catch (e) { closeDrawer(); handleError(e); }
    });
  }

  // ------------------------------------------------------------ companies & drop-down lists

  const TABS = [['clients', 'Companies']].concat(Object.keys(Core.LIST_KINDS).map((k) => [k, Core.LIST_KINDS[k]]));
  function viewLists() {
    const r = route();
    if (r.id && TABS.some((t) => t[0] === r.id)) S.listTab = r.id;
    const tab = S.listTab;
    const manage = can.manageLists(ctx());
    const add = can.createAny(ctx());
    let body;
    if (tab === 'clients') {
      const terms = S.listQ.toLowerCase().split(/\s+/).filter(Boolean);
      const list = S.clients.filter((c) => { const h = [c.name, c.address, c.tel, c.fax, c.deliveryTerms].join(' ').toLowerCase(); return terms.every((t) => h.includes(t)); })
        .sort((a, b) => a.name.localeCompare(b.name));
      body = `
        <div class="filters"><label class="search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input id="listSearch" type="search" placeholder="Search companies, addresses, Tel…" value="${esc(S.listQ)}" autocomplete="off"></label>
          <span class="sp"></span>${add ? '<button class="btn primary" data-act="client-new">+ Add company</button>' : ''}</div>
        <div class="count-line">${list.length} of ${S.clients.length} companies</div>
        <div class="tablewrap"><table class="t"><thead><tr><th>Company</th><th>Address</th><th>Tel</th><th>Fax</th><th>Delivery terms</th><th></th></tr></thead><tbody>
          ${list.map((c) => `<tr><td><b>${esc(c.name)}</b></td><td class="small pre">${esc(c.address)}</td><td class="nw">${esc(c.tel) || '<span class="muted">—</span>'}</td><td class="nw">${esc(c.fax) || '<span class="muted">—</span>'}</td><td class="small">${esc(c.deliveryTerms) || '<span class="muted">—</span>'}</td>
            <td class="nw">${manage ? `<button class="btn sm" data-act="client-edit" data-id="${esc(c.id)}">Edit</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No companies yet. A super admin can import the company list from Excel.</td></tr>'}
        </tbody></table></div>`;
    } else {
      const list = listOf(tab);
      const extraLabel = tab === 'accountManager' ? 'H/P No.' : tab === 'approvedBy' ? 'Linked account (can approve)' : '';
      body = `
        <div class="filters"><span class="muted small">${tab === 'approvedBy' ? 'Only the linked account (or a super admin) can approve a quotation that names this approver. Super admins set the link.' : 'Values typed by hand on a quotation are added here automatically.'}</span><span class="sp"></span>
          ${add ? `<button class="btn primary" data-act="list-new" data-kind="${tab}">+ Add</button>` : ''}</div>
        <div class="tablewrap"><table class="t"><thead><tr><th>${esc(Core.LIST_KINDS[tab])}</th>${extraLabel ? `<th>${extraLabel}</th>` : ''}<th>Added by</th><th></th></tr></thead><tbody>
          ${list.map((o) => `<tr><td><b>${esc(o.value)}</b></td>${extraLabel ? `<td>${tab === 'approvedBy' ? (o.extra ? esc(userName(o.extra)) + ' <small class="muted">' + esc(o.extra) + '</small>' : '<span class="chip c-amber">not linked</span>') : esc(o.extra) || '<span class="muted">—</span>'}</td>` : ''}
            <td class="small">${esc(o.createdBy === 'system' ? 'Starting list' : userName(o.createdBy))}</td>
            <td class="nw">${manage ? `<button class="btn sm" data-act="list-edit" data-id="${esc(o.id)}">Edit</button>` : ''}</td></tr>`).join('') || `<tr><td colspan="4" class="muted">Empty.</td></tr>`}
        </tbody></table></div>`;
    }
    return `
      <div class="head"><div><h1>Companies &amp; lists</h1><div class="sub">The drop-down choices on a quotation. Anything typed by hand is added automatically for next time.${manage ? '' : ' Super admins and department managers can change or delete entries.'}</div></div>
        <div class="actions">${S.me.isSuper ? '<button class="btn" data-act="import-open">Import from Excel…</button>' : ''}<button class="btn" data-act="lists-export">Export to Excel</button></div></div>
      <div class="tabs">${TABS.map(([k, l]) => `<a href="#lists/${k}" class="${tab === k ? 'on' : ''}">${esc(l)} <small>${k === 'clients' ? S.clients.length : listOf(k).length}</small></a>`).join('')}</div>
      ${body}`;
  }

  function openClient(id, armed) {
    const c = id ? S.clients.find((x) => x.id === id) : { name: '', address: '', tel: '', fax: '', deliveryTerms: '' };
    if (!c) return;
    S.drawer = { kind: 'client', id: id || null, armed: !!armed };
    drawerEl.innerHTML = `
      <div class="scrim" data-act="close-drawer"></div>
      <div class="pane" role="dialog" aria-modal="true" aria-labelledby="paneTitle">
        <div class="pane-h"><div><div class="k">Company</div><h2 id="paneTitle">${id ? esc(c.name) : 'Add company'}</h2></div><button type="button" class="x" data-act="close-drawer" aria-label="Close">×</button></div>
        <div class="pane-b"><form class="form" id="clientForm" novalidate>
          <label class="fld wide"><span>Company name *</span><input type="text" name="cname" value="${esc(c.name)}" required></label>
          <label class="fld wide"><span>Address</span><textarea name="address" rows="5">${esc(c.address)}</textarea></label>
          <label class="fld"><span>Tel</span><input type="text" name="tel" value="${esc(c.tel)}"></label>
          <label class="fld"><span>Fax</span><input type="text" name="fax" value="${esc(c.fax)}"></label>
          <label class="fld wide"><span>Delivery terms</span><input type="text" name="deliveryTerms" value="${esc(c.deliveryTerms)}" placeholder="Filled in on new quotations for this company"></label>
          <div class="form-actions"><button type="submit" class="btn primary" id="saveBtn">${id ? 'Save changes' : 'Add company'}</button><button type="button" class="btn" data-act="close-drawer">Cancel</button><span class="sp"></span>
            ${id ? `<button type="button" class="btn danger${armed ? ' armed' : ''}" data-act="client-delete">${armed ? 'Click again to delete' : 'Delete'}</button>` : ''}</div>
        </form></div></div>`;
    openDrawer('input[name=cname]');
  }
  async function saveClient(form) {
    const p = { id: S.drawer.id || undefined, name: form.elements.cname.value, address: form.elements.address.value, tel: form.elements.tel.value, fax: form.elements.fax.value, deliveryTerms: form.elements.deliveryTerms.value };
    await busy($('#saveBtn'), 'Saving…', async () => {
      try {
        const res = await API.call('client.save', p);
        const i = S.clients.findIndex((x) => x.id === res.client.id);
        if (i >= 0) S.clients[i] = res.client; else S.clients.push(res.client);
        closeDrawer(); toast('Company saved'); render();
      } catch (e) { handleError(e); }
    });
  }

  function openListItem(kind, id, armed) {
    const o = id ? S.lists.find((x) => x.id === id) : { kind, value: '', extra: '' };
    if (!o) return;
    kind = o.kind;
    S.drawer = { kind: 'listItem', listKind: kind, id: id || null, armed: !!armed };
    const extra = kind === 'accountManager'
      ? `<label class="fld wide"><span>H/P No.</span><input type="text" name="extra" value="${esc(o.extra)}"></label>`
      : kind === 'approvedBy'
        ? `<label class="fld wide"><span>Linked account — the person who can approve</span><select name="extra"${S.me.isSuper ? '' : ' disabled'}><option value="">— not linked (only super admins can approve) —</option>${S.users.filter((u) => u.active).map((u) => `<option value="${esc(u.id)}"${o.extra === u.id ? ' selected' : ''}>${esc(u.name || u.id)} — ${esc(u.id)}</option>`).join('')}${o.extra && !user(o.extra) ? `<option value="${esc(o.extra)}" selected>${esc(o.extra)} (no account yet)</option>` : ''}</select>${S.me.isSuper ? '' : '<small class="muted">Only a super admin can change the link.</small>'}</label>`
        : '';
    drawerEl.innerHTML = `
      <div class="scrim" data-act="close-drawer"></div>
      <div class="pane narrow" role="dialog" aria-modal="true" aria-labelledby="paneTitle">
        <div class="pane-h"><div><div class="k">${esc(Core.LIST_KINDS[kind])}</div><h2 id="paneTitle">${id ? esc(o.value) : 'Add entry'}</h2></div><button type="button" class="x" data-act="close-drawer" aria-label="Close">×</button></div>
        <div class="pane-b"><form class="form" id="listForm" novalidate>
          <label class="fld wide"><span>${esc(Core.LIST_KINDS[kind])} *</span><input type="text" name="lvalue" value="${esc(o.value)}" required></label>
          ${extra}
          <div class="form-actions"><button type="submit" class="btn primary" id="saveBtn">${id ? 'Save' : 'Add'}</button><button type="button" class="btn" data-act="close-drawer">Cancel</button><span class="sp"></span>
            ${id ? `<button type="button" class="btn danger${armed ? ' armed' : ''}" data-act="list-delete">${armed ? 'Click again to delete' : 'Delete'}</button>` : ''}</div>
        </form></div></div>`;
    openDrawer('input[name=lvalue]');
  }
  async function saveListItem(form) {
    const dr = S.drawer;
    const ex = form.elements.extra;
    const p = { id: dr.id || undefined, kind: dr.listKind, value: form.elements.lvalue.value, extra: ex && !ex.disabled ? ex.value : (dr.id ? (S.lists.find((x) => x.id === dr.id) || {}).extra : '') };
    await busy($('#saveBtn'), 'Saving…', async () => {
      try {
        const res = await API.call('list.save', p);
        const i = S.lists.findIndex((x) => x.id === res.item.id);
        if (i >= 0) S.lists[i] = res.item; else S.lists.push(res.item);
        closeDrawer(); toast('Saved'); render();
      } catch (e) { handleError(e); }
    });
  }

  // ---- Excel import / export of the company list and drop-down lists
  const KIND_BY_LABEL = {};
  Object.keys(Core.LIST_KINDS).forEach((k) => { KIND_BY_LABEL[Core.norm(Core.LIST_KINDS[k])] = k; KIND_BY_LABEL[k.toLowerCase()] = k; });
  function cellText(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'object') {
      if (v.richText) return v.richText.map((t) => t.text).join('');
      if (v.text !== undefined) return String(v.text);
      if (v.result !== undefined) return String(v.result);
      if (v instanceof Date) return v.toISOString().slice(0, 10);
      return '';
    }
    return String(v);
  }
  const cleanLine = (s) => String(s || '').replace(/\t/g, ' ').replace(/[  ]+/g, ' ').trim();
  const cleanBlock = (s) => String(s || '').replace(/\r\n?/g, '\n').split('\n').map(cleanLine).filter(Boolean).join('\n');

  async function readImport(file) {
    await Docs.need('excel');
    const wb = new window.ExcelJS.Workbook();
    await wb.xlsx.load(await file.arrayBuffer());
    const clients = [], lists = [];
    wb.eachSheet((ws) => {
      let hdr = 0, cols = null;
      for (let r = 1; r <= Math.min(8, ws.rowCount); r++) {
        const vals = [];
        ws.getRow(r).eachCell({ includeEmpty: true }, (c, n) => { vals[n] = Core.norm(cellText(c.value)); });
        const find = (...names) => vals.findIndex((v) => v && names.includes(v));
        if (find('company') > 0) { hdr = r; cols = { kind: 'clients', name: find('company'), address: find('client address', 'address'), tel: find('tel', 'tel no', 'telephone'), fax: find('fax', 'fax no'), terms: find('delivery terms') }; break; }
        if (find('list') > 0 && find('value') > 0) { hdr = r; cols = { kind: 'lists', list: find('list'), value: find('value'), extra: find('extra', 'h/p no.', 'linked account') }; break; }
      }
      if (!cols) return;
      for (let r = hdr + 1; r <= ws.rowCount; r++) {
        const row = ws.getRow(r);
        const g = (n) => (n > 0 ? cellText(row.getCell(n).value) : '');
        if (cols.kind === 'clients') {
          const name = cleanLine(g(cols.name));
          if (name) clients.push({ name, address: cleanBlock(g(cols.address)), tel: cleanLine(g(cols.tel)), fax: cleanLine(g(cols.fax)), deliveryTerms: cleanLine(g(cols.terms)) });
        } else {
          const kind = KIND_BY_LABEL[Core.norm(g(cols.list))];
          const value = cleanLine(g(cols.value));
          if (kind && value) lists.push({ kind, value, extra: cleanLine(g(cols.extra)) });
        }
      }
    });
    return { clients, lists };
  }
  function openImport() {
    S.drawer = { kind: 'import', data: null };
    drawerEl.innerHTML = `
      <div class="scrim" data-act="close-drawer"></div>
      <div class="pane" role="dialog" aria-modal="true" aria-labelledby="paneTitle">
        <div class="pane-h"><div><div class="k">Companies &amp; lists</div><h2 id="paneTitle">Import from Excel</h2></div><button type="button" class="x" data-act="close-drawer" aria-label="Close">×</button></div>
        <div class="pane-b"><form class="form" id="importForm" novalidate>
          <div class="wide muted"><p>Choose an Excel file (.xlsx) such as <b>OPTION LIST FOR COMPANY AND CLIENT ADDRESS.xlsx</b>:</p>
            <ul><li>A sheet with a header row <b>COMPANY · CLIENT ADDRESS</b> (optional <b>TEL · FAX · DELIVERY TERMS</b>) adds companies. A company already in the list is matched by name and its details are updated.</li>
              <li>A sheet with <b>LIST · VALUE · EXTRA</b> adds drop-down entries (LIST = Attention, Account manager, Payment terms, Validity, Prepared by or Approved by; EXTRA = H/P No. or the approver’s Google email).</li>
              <li>“Export to Excel” gives a file in exactly this layout.</li></ul></div>
          <label class="fld wide"><span>Excel file</span><input type="file" id="importFile" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label>
          <div class="wide" id="importInfo"></div>
          <div class="form-actions"><button type="submit" class="btn primary" id="saveBtn" disabled>Import</button><button type="button" class="btn" data-act="close-drawer">Cancel</button></div>
        </form></div></div>`;
    openDrawer();
  }
  async function previewImport(file) {
    const info = $('#importInfo');
    info.innerHTML = '<span class="muted">Reading…</span>';
    try {
      const data = await readImport(file);
      S.drawer.data = data;
      const known = data.clients.filter((c) => S.clients.some((x) => Core.norm(x.name) === Core.norm(c.name))).length;
      const names = new Set(data.clients.map((c) => Core.norm(c.name)));
      info.innerHTML = data.clients.length || data.lists.length
        ? `<div class="banner okb"><span>Found <b>${data.clients.length}</b> compan${data.clients.length === 1 ? 'y' : 'ies'} (${names.size} different names; ${known} already in the list) and <b>${data.lists.length}</b> drop-down entr${data.lists.length === 1 ? 'y' : 'ies'}.</span></div>`
        : '<div class="banner warn"><span>No COMPANY or LIST column found in this file.</span></div>';
      $('#saveBtn').disabled = !(data.clients.length || data.lists.length);
    } catch (e) {
      info.innerHTML = `<div class="banner warn"><span>${esc(e.message || 'Could not read this file. Save it as .xlsx and try again.')}</span></div>`;
    }
  }
  async function runImport() {
    const data = S.drawer.data;
    if (!data) return;
    await busy($('#saveBtn'), 'Importing…', async () => {
      try {
        const res = await API.call('lists.import', data);
        absorb(res);
        closeDrawer();
        toast(`Imported: ${res.added} new compan${res.added === 1 ? 'y' : 'ies'}, ${res.updated} updated, ${res.listAdded} new drop-down entr${res.listAdded === 1 ? 'y' : 'ies'}${res.listUpdated ? `, ${res.listUpdated} updated` : ''}`);
        render();
      } catch (e) { handleError(e); }
    });
  }
  async function exportLists(btn) {
    await busy(btn, 'Preparing…', async () => {
      await Docs.need('excel');
      const wb = new window.ExcelJS.Workbook();
      const ws = wb.addWorksheet('Sheet1');
      ws.columns = [{ header: 'OPTION', width: 9 }, { header: 'COMPANY', width: 48 }, { header: 'CLIENT ADDRESS', width: 52 }, { header: 'TEL', width: 18 }, { header: 'FAX', width: 18 }, { header: 'DELIVERY TERMS', width: 32 }];
      S.clients.slice().sort((a, b) => a.name.localeCompare(b.name)).forEach((c, i) => {
        const row = ws.addRow([i + 1, c.name, c.address, c.tel, c.fax, c.deliveryTerms]);
        row.alignment = { vertical: 'top', wrapText: true };
      });
      ws.getRow(1).font = { bold: true };
      const ls = wb.addWorksheet('LISTS');
      ls.columns = [{ header: 'LIST', width: 18 }, { header: 'VALUE', width: 36 }, { header: 'EXTRA', width: 32 }];
      S.lists.forEach((o) => ls.addRow([Core.LIST_KINDS[o.kind], o.value, o.extra]));
      ls.getRow(1).font = { bold: true };
      const buf = await wb.xlsx.writeBuffer();
      Docs.saveBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'OPTION LIST FOR COMPANY AND CLIENT ADDRESS.xlsx');
    });
  }

  // ------------------------------------------------------------ super admin: users & access

  function viewTeam() {
    if (!S.me.isSuper) return '<div class="empty-state"><b>Super admin only</b></div>';
    const depts = Core.DEPTS;
    const people = S.users.slice().sort((a, b) => (Core.isSuperId(b.id) - Core.isSuperId(a.id)) || (a.name || a.id).localeCompare(b.name || b.id));
    const lvl = (dept, uid) => { const a = S.access.find((x) => x.dept === dept && x.userId === uid); return a ? a.level : 'none'; };
    return `
      <div class="head"><div><h1>Users &amp; access</h1><div class="sub">Only accounts listed here can sign in. Set each person’s access per department — the same levels as Project Hub.</div></div>
        <button class="btn primary" data-act="user-new">+ Add user</button></div>
      <div class="legend-box">${['viewer', 'contributor', 'editor', 'manager'].map((l) => `<span><b>${LEVEL_LABEL[l]}</b> ${LEVEL_HELP[l]}</span>`).join('')}
        <span><b>—</b> no access to the department, but they still see quotations shared with them or waiting for their approval</span></div>
      <div class="tablewrap"><table class="t matrix"><thead><tr><th class="sticky">User</th><th>Status</th>${depts.map((d) => `<th>${esc(d.name)}</th>`).join('')}</tr></thead><tbody>
        ${people.map((u) => `<tr>
          <td class="nw sticky"><button class="linkrow" data-act="user-edit" data-id="${esc(u.id)}">${avatar(u.id)} <span><b>${esc(u.name || u.id)}</b><small>${esc(u.id)}</small></span></button></td>
          <td class="nw">${Core.isSuperId(u.id) ? '<span class="chip info">Super admin</span>' : u.active ? '<span class="chip ok">Active</span>' : '<span class="chip">Switched off</span>'}</td>
          ${depts.map((d) => Core.isSuperId(u.id) ? '<td class="nw muted">Full access</td>'
            : `<td><select class="lvl lvl-${lvl(d.id, u.id)}" data-access="${esc(d.id)}|${esc(u.id)}" aria-label="${esc((u.name || u.id) + ' — ' + d.name)}">${Core.LEVELS.map((l) => `<option value="${l}"${lvl(d.id, u.id) === l ? ' selected' : ''}>${l === 'none' ? '—' : LEVEL_LABEL[l]}</option>`).join('')}</select></td>`).join('')}
        </tr>`).join('')}</tbody></table></div>`;
  }

  function openUser(id, armed) {
    const u = id ? user(id) : { id: '', name: '', active: true };
    const isSuperRow = Core.isSuperId(u.id);
    S.drawer = { kind: 'user', id: id || null, armed: !!armed };
    const lvl = (dept) => { const a = S.access.find((x) => x.dept === dept && x.userId === u.id); return a ? a.level : 'none'; };
    drawerEl.innerHTML = `
      <div class="scrim" data-act="close-drawer"></div>
      <div class="pane" role="dialog" aria-modal="true" aria-labelledby="paneTitle">
        <div class="pane-h"><div><div class="k">User</div><h2 id="paneTitle">${id ? esc(u.name || u.id) : 'Add user'}</h2></div><button type="button" class="x" data-act="close-drawer" aria-label="Close">×</button></div>
        <div class="pane-b">
          <form class="form" id="userForm" novalidate>
            <label class="fld wide"><span>Google email *</span><input type="email" name="email" value="${esc(u.id)}" autocomplete="off"${id ? ' disabled' : ' required'}></label>
            <label class="fld wide"><span>Name</span><input type="text" name="uname" value="${esc(u.name)}" placeholder="Filled in from Google at first sign-in if left empty"></label>
            <div class="fld wide"><span>Colour</span><input type="hidden" name="color" value="${esc(u.color || '')}">
              <div class="ucolors"><button type="button" class="ucsw auto${!u.color ? ' on' : ''}" data-act="user-color" data-c="">Auto</button>
                ${USER_COLORS.map((c) => `<button type="button" class="ucsw${u.color === c ? ' on' : ''}" data-act="user-color" data-c="${c}" style="background:${c}" aria-label="Colour ${c}"></button>`).join('')}</div></div>
            <label class="fld chk wide"><input type="checkbox" name="active"${u.active !== false ? ' checked' : ''}${isSuperRow ? ' disabled' : ''}><span>Can sign in</span></label>
            ${!isSuperRow ? `<div class="fld wide"><span>Department access</span><div class="acc-list">${Core.DEPTS.map((d) => `<label class="acc"><span>${esc(d.name)}</span><select name="acc_${d.id}">${Core.LEVELS.map((l) => `<option value="${l}"${lvl(d.id) === l ? ' selected' : ''}>${l === 'none' ? 'No access' : LEVEL_LABEL[l]}</option>`).join('')}</select></label>`).join('')}</div></div>`
              : '<div class="banner wide"><span>Super admins always have full access and cannot be switched off.</span></div>'}
            <div class="form-actions">
              <button type="submit" class="btn primary" id="saveBtn">${id ? 'Save changes' : 'Add user'}</button><button type="button" class="btn" data-act="close-drawer">Cancel</button><span class="sp"></span>
              ${id && !isSuperRow ? `<button type="button" class="btn danger${armed ? ' armed' : ''}" data-act="user-delete">${armed ? 'Click again to delete' : 'Delete user'}</button>` : ''}
            </div>
          </form></div></div>`;
    openDrawer(id ? 'input[name=uname]' : 'input[name=email]');
  }
  async function saveUser(form) {
    const id = S.drawer.id;
    const email = id || form.elements.email.value.trim().toLowerCase();
    const name = form.elements.uname.value.trim();
    const color = form.elements.color.value;
    const active = form.elements.active.checked;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast('Enter a valid Google email.', true); return; }
    await busy($('#saveBtn'), 'Saving…', async () => {
      try {
        const res = id ? await API.call('user.update', { id, patch: { name, color, active: Core.isSuperId(email) ? true : active } })
          : await API.call('user.create', { id: email, name, color, active });
        const i = S.users.findIndex((u) => u.id === res.user.id);
        if (i >= 0) S.users[i] = res.user; else S.users.push(res.user);
        for (const d of Core.DEPTS) {
          const sel = form.elements['acc_' + d.id];
          if (!sel) continue;
          const cur = (S.access.find((a) => a.dept === d.id && a.userId === email) || {}).level || 'none';
          if (sel.value !== cur) await setAccess(d.id, email, sel.value, true);
        }
        closeDrawer(); toast(id ? 'User saved' : 'User added'); render();
      } catch (e) { handleError(e); }
    });
  }
  async function setAccess(dept, userId, level, quiet) {
    const res = await API.call('access.set', { dept, userId, level });
    S.access = S.access.filter((a) => !(a.dept === dept && a.userId === userId));
    if (res.access) S.access.push(res.access);
    if (!quiet) toast(userName(userId) + ': ' + LEVEL_LABEL[level] + ' on ' + deptName(dept));
  }

  // ------------------------------------------------------------ drawer

  function openDrawer(focusSel) {
    drawerEl.hidden = false;
    document.body.style.overflow = 'hidden';
    const first = focusSel ? drawerEl.querySelector(focusSel) : null;
    if (first) first.focus();
  }
  function closeDrawer() {
    S.drawer = null;
    drawerEl.hidden = true;
    drawerEl.innerHTML = '';
    document.body.style.overflow = '';
  }

  // ------------------------------------------------------------ events

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const d = el.dataset;
    if (el.tagName === 'TR' && e.target.closest('a,button')) return;
    switch (d.act) {
      case 'open': location.hash = '#q/' + d.id; break;
      case 'close-drawer': closeDrawer(); break;
      case 'refresh': loadData().then(() => toast('Up to date')); break;
      case 'signout': signOut(); break;
      case 'demo-login': try { API.login(d.id); loadData(); } catch (err) { showLogin(err.message); } break;
      case 'reset-demo': API.reset(); showLogin(); toast('Example data restored'); break;
      case 'search-open': openSearch(); break;
      case 'f-clear': Object.assign(S.f, { q: '', dept: 'all', status: 'all', month: 'all', currency: 'all', company: '', prepared: 'all', approver: 'all' }); saveF(); render(); break;
      case 'kpi-month': Object.assign(S.f, { month: Core.yymm(today()), status: 'all' }); saveF(); location.hash = '#quotes'; render(); break;
      case 'kpi-drafts': Object.assign(S.f, { status: 'draft', month: 'all' }); saveF(); location.hash = '#quotes'; render(); break;
      case 'kpi-approved': Object.assign(S.f, { status: 'approved', month: 'all' }); saveF(); location.hash = '#quotes'; render(); break;
      case 'kpi-mine': location.hash = '#approvals'; break;
      case 'register-export': exportRegister(el); break;
      case 'preview': S.preview = d.k; render(); break;
      case 'dl': download(d.kind, d.fmt, d.v, el); break;
      case 'copy-link': copyLink(el); break;
      case 'approve': approve(el); break;
      case 'reopen': reopen(el); break;
      case 'q-delete': deleteQuote(); break;
      case 'share': openShare(); break;
      case 'duplicate': {
        const q = quote(route().id);
        let src = q;
        if (d.v) { const v = (S.hist[q.id].list || []).find((x) => x.id === d.v); if (v) src = { dept: q.dept, quoteNo: v.quoteNo, data: v.data }; }
        S.copyFrom = { dept: q.dept, quoteNo: src.quoteNo, data: src.data };
        S.form = null;
        location.hash = '#new';
        break;
      }
      case 'li-add': case 'li-head': case 'li-up': case 'li-down': case 'li-dup': case 'li-del': case 'sub-add': case 'sub-del': editorAction(d.act, d); break;
      case 'li-paste': openPaste(); break;
      case 'save-rev': saveRevision(d.rev === '1', el); break;
      case 'cancel-edit': if (S.form && S.form.dirty && !confirm('Leave without saving your changes?')) e.preventDefault(); else if (S.form) S.form.dirty = false; break;
      case 'client-new': openClient(null); break;
      case 'client-edit': openClient(d.id); break;
      case 'client-delete':
        if (!S.drawer.armed) { openClient(S.drawer.id, true); break; }
        API.call('client.remove', { id: S.drawer.id }).then(() => { const gone = S.drawer.id; S.clients = S.clients.filter((c) => c.id !== gone); closeDrawer(); toast('Company deleted'); render(); }).catch(handleError);
        break;
      case 'list-new': openListItem(d.kind, null); break;
      case 'list-edit': openListItem(null, d.id); break;
      case 'list-delete':
        if (!S.drawer.armed) { openListItem(null, S.drawer.id, true); break; }
        API.call('list.remove', { id: S.drawer.id }).then(() => { const gone = S.drawer.id; S.lists = S.lists.filter((o) => o.id !== gone); closeDrawer(); toast('Entry deleted'); render(); }).catch(handleError);
        break;
      case 'import-open': openImport(); break;
      case 'lists-export': exportLists(el); break;
      case 'user-new': openUser(null); break;
      case 'user-edit': openUser(d.id); break;
      case 'user-color': {
        const form = $('#userForm');
        form.elements.color.value = d.c || '';
        $$('.ucsw', form).forEach((b) => b.classList.toggle('on', (b.dataset.c || '') === (d.c || '')));
        break;
      }
      case 'user-delete':
        if (!S.drawer.armed) { openUser(S.drawer.id, true); break; }
        API.call('user.remove', { id: S.drawer.id }).then(() => {
          const gone = S.drawer.id;
          S.users = S.users.filter((u) => u.id !== gone);
          S.access = S.access.filter((a) => a.userId !== gone);
          closeDrawer(); toast('User deleted'); render();
        }).catch(handleError);
        break;
    }
  });

  function openSearch() {
    if (route().view !== 'quotes') location.hash = '#quotes';
    setTimeout(() => { const i = $('#qSearch'); if (i) { i.focus(); i.select(); } }, 30);
  }

  let searchTimer;
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.closest('#quoteForm')) { onEditorInput(t); return; }
    if (t.id === 'qSearch') {
      S.f.q = t.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { render(); const i = $('#qSearch'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 180);
      return;
    }
    if (t.id === 'listSearch') {
      S.listQ = t.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { render(); const i = $('#listSearch'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 180);
      return;
    }
    if (t.id === 'pasteText') {
      const n = pastedItems(t.value).length;
      $('#pasteInfo').textContent = n ? n + ' item' + (n === 1 ? '' : 's') + ' found.' : 'No rows found yet.';
    }
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.closest('#quoteForm')) { onEditorInput(t); return; }
    if (t.dataset.f && t.dataset.f !== 'q') { S.f[t.dataset.f] = t.value; saveF(); render(); return; }
    if (t.id === 'importFile' && t.files[0]) { previewImport(t.files[0]); return; }
    if (t.dataset.access) {
      const [dept, userId] = t.dataset.access.split('|');
      t.className = 'lvl lvl-' + t.value;
      setAccess(dept, userId, t.value).catch((err) => { handleError(err); render(); });
    }
  });
  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    if (S.loaded && ((String(e.key).toLowerCase() === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing))) { e.preventDefault(); openSearch(); return; }
    if (e.key === 'Escape' && S.drawer) { closeDrawer(); return; }
    if (e.key === 'Enter' && e.target.matches('tr[data-act="open"]')) location.hash = '#q/' + e.target.dataset.id;
    // Enter in a one-line field of the quotation form must not submit it.
    if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.closest('#quoteForm')) e.preventDefault();
  });
  document.addEventListener('submit', (e) => {
    const id = e.target.getAttribute('id');
    if (!['quoteForm', 'userForm', 'clientForm', 'listForm', 'shareForm', 'pasteForm', 'importForm'].includes(id)) return;
    e.preventDefault();
    if (id === 'quoteForm') submitQuote();
    if (id === 'userForm') saveUser(e.target);
    if (id === 'clientForm') saveClient(e.target);
    if (id === 'listForm') saveListItem(e.target);
    if (id === 'shareForm') saveShare(e.target);
    if (id === 'pasteForm') addPasted(e.target);
    if (id === 'importForm') runImport();
  });

  // Unsaved quotation: ask before leaving the editor.
  let lastHash = location.hash;
  window.addEventListener('hashchange', () => {
    const leavingEditor = S.form && S.form.dirty && !/^#(new|edit\/)/.test(location.hash);
    if (leavingEditor && !confirm('Leave without saving your changes?')) { history.replaceState(null, '', lastHash); return; }
    if (leavingEditor) S.form = null;
    lastHash = location.hash;
    closeDrawer();
    render();
  });
  window.addEventListener('beforeunload', (e) => { if (S.form && S.form.dirty) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncTick(); });
  setInterval(syncTick, 5000);

  boot();
})();
