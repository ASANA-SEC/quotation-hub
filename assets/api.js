// Data layer. Both backends answer the same actions through call(action, payload):
//   Remote — Google Apps Script web app (Google Sheets), used when API_URL is set
//   Demo   — this browser's localStorage with example data; runs the same rules (core.js)
(function () {
  'use strict';
  const CFG = window.APP_CONFIG || {};
  const DEMO_KEY = 'quotationhub_demo_v1';
  const DEMO_USER = 'quotationhub_demo_user';
  const DEMO_REV = 'quotationhub_demo_rev';
  const clone = (o) => JSON.parse(JSON.stringify(o));
  function demoRev() { try { return localStorage.getItem(DEMO_REV) || '0'; } catch (e) { return '0'; } }
  function ssGet(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  function ssSet(k, v) { try { if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (e) { /* blocked */ } }

  // ------------------------------------------------------------ Remote

  const Remote = {
    mode: 'remote',
    token: null,
    async call(action, payload) {
      let res;
      try {
        res = await fetch(CFG.API_URL, {
          method: 'POST',
          // text/plain keeps this a "simple" request, so Apps Script needs no CORS preflight
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ action, token: this.token, payload: payload || {} }),
        });
      } catch (e) {
        throw Object.assign(new Error('Cannot reach the server. Check your internet connection.'), { code: 'NETWORK' });
      }
      let out;
      try { out = await res.json(); } catch (e) {
        throw Object.assign(new Error('The server sent an unexpected reply. Check API_URL in config.js.'), { code: 'BAD_REPLY' });
      }
      if (!out.ok) throw Object.assign(new Error(out.error || 'Request failed'), { code: out.code });
      return out.data;
    },
    /** Trade the 1-hour Google sign-in for the app's own 24-hour session. */
    async startSession(googleToken) {
      this.token = googleToken;
      return this.call('auth.session');
    },
  };

  // ------------------------------------------------------------ Demo

  function day(offset) {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  const stamp = (offsetDays) => new Date(Date.now() + offsetDays * 864e5).toISOString();

  const DEMO_ACCOUNTS = {
    'sam.secov@gmail.com': 'Super admin — everything, including users, access and lists. Linked approver “Sam”',
    'walter@example.com': 'Project: Manager · Service: Editor. Linked approver “Walter”',
    'fittrie@example.com': 'SCM: Contributor · Project: Viewer',
    'alisa@example.com': 'SCM: Editor',
    'viewer@example.com': 'Contract: Viewer only',
  };

  function seed() {
    const SAM = 'sam.secov@gmail.com', W = 'walter@example.com', F = 'fittrie@example.com', A = 'alisa@example.com';
    const users = [
      [SAM, 'Sam'], ['szesian.mitosc@gmail.com', 'Sze Sian'], ['eileen.secov@gmail.com', 'Eileen'], [W, 'Walter'],
      [F, 'M. Fittrie'], [A, 'Alisa'], ['viewer@example.com', 'Viewer (example)'],
    ].map(([id, name]) => ({ id, name, active: true, createdBy: SAM, createdAt: stamp(-60), updatedAt: stamp(-60) }));
    const access = [
      [W, 'project', 'manager'], [W, 'service', 'editor'], [F, 'scm', 'contributor'], [F, 'project', 'viewer'],
      [A, 'scm', 'editor'], ['viewer@example.com', 'contract', 'viewer'],
    ].map(([userId, dept, level], i) => ({ id: 'a' + i, dept, userId, level, createdBy: SAM, createdAt: stamp(-60), updatedAt: stamp(-60) }));

    let n = 0;
    const lists = [];
    Object.keys(Core.DEFAULT_LISTS).forEach((kind) => Core.DEFAULT_LISTS[kind].forEach((value) => {
      let extra = '';
      if (kind === 'approvedBy') extra = value === 'Sam' ? SAM : value === 'Walter' ? W : '';
      lists.push({ id: 'l' + (n++), kind, value, extra, createdBy: SAM, createdAt: stamp(-60), updatedAt: stamp(-60) });
    }));
    lists.push({ id: 'l' + (n++), kind: 'accountManager', value: 'Sam Tan', extra: '012-000 0000 (example)', createdBy: SAM, createdAt: stamp(-60), updatedAt: stamp(-60) });

    const clients = [
      ['Example Power Sdn Bhd', 'KM 10, Jalan Contoh,\n89600 Papar,\nSabah, Malaysia.', '+60 88-000 000', '', 'DDP SITE, PAPAR, SABAH'],
      ['Example Petrochemical Sdn Bhd', 'Level 10, Menara Contoh,\n50088 Kuala Lumpur,\nMalaysia', '+60 3-0000 0000', '+60 3-0000 0001', 'DDP KERTEH, TERENGGANU'],
      ['Example Offshore Services Sdn Bhd', 'Lot 1, Kawasan Perindustrian Contoh,\n98000 Miri, Sarawak', '', '', ''],
    ].map(([name, address, tel, fax, deliveryTerms], i) => ({ id: 'c' + i, name, address, tel, fax, deliveryTerms, createdBy: SAM, createdAt: stamp(-60), updatedAt: stamp(-60) }));

    const ym = Core.yymm(day(0));
    const data = {
      company: clients[0].name, address: clients[0].address, attention: 'Procurement', tel: clients[0].tel, fax: '',
      accountManager: 'Sam Tan', hp: '012-000 0000 (example)', date: day(-2), yourRef: 'EX-REF-01',
      subject: 'SITE MATERIALS FOR GAS METERING SYSTEM (EXAMPLE)',
      items: [
        { type: 'heading', text: 'SITE MATERIALS FOR GAS METERING SYSTEM (EXAMPLE)' },
        { type: 'item', desc: 'SMLS TUBE, 316/316L, 1/2" O.D X 0.035" WT X 6 MTR\nCUT TO 3 MTR\nDELIVERY LEAD TIME: 4 - 5 DAYS', qty: 22, uom: 'LENGTH', price: 720, subs: [], note: '' },
        { type: 'item', desc: 'BALL VALVE, 1000 PSI, 1/2" NPTF, SS316\nDELIVERY LEAD TIME: 4 - 5 DAYS', qty: 2, uom: 'PCS', price: 340, subs: [], note: '' },
        { type: 'item', desc: 'Brass Nickel Plated Cable Gland', qty: '', uom: '', price: '', subs: [
          { desc: 'SIZE M20', qty: 6, uom: 'PCS', price: 200 }, { desc: 'SIZE M25', qty: 12, uom: 'PCS', price: 300 },
        ], note: 'DELIVERY LEAD TIME: 4 - 5 DAYS' },
        { type: 'item', desc: 'AIR FREIGHT KUL TO KOTA KINABALU\nFREIGHT / FUEL CHARGES / CUSTOM DOCKET FEE', qty: 1, uom: 'LOT', price: 2600, subs: [], note: '' },
      ],
      remarks: '', paymentTerms: '30 Days Upon Delivery', paymentMilestone: '', deliveryTerms: clients[0].deliveryTerms,
      deliveryTime: '2 WEEKS', validity: '30 Days', currency: 'MYR', exchangeRate: '4.2', preparedBy: 'M. Fittrie', approvedBy: 'Sam',
    };
    const q = (id, k, dept, status, d, by, ageDays) => {
      const baseNo = 'Q/' + ym + '-' + String(k).padStart(3, '0');
      return {
        id, dept, baseNo, rev: 0, quoteNo: baseNo, status, data: d, total: Core.grandTotal(d), editors: [by], shared: [],
        createdBy: by, createdAt: stamp(-ageDays), updatedBy: by, updatedAt: stamp(-ageDays),
        approvedBy: status === 'approved' ? SAM : '', approvedAt: status === 'approved' ? stamp(-ageDays + 0.5) : '',
      };
    };
    const d2 = Object.assign(clone(data), { company: clients[1].name, address: clients[1].address, tel: clients[1].tel, fax: clients[1].fax, deliveryTerms: clients[1].deliveryTerms, yourRef: 'EX-REF-02', subject: 'SUPPLY OF PRESSURE GAUGES (EXAMPLE)', preparedBy: 'Walter', approvedBy: 'Walter', date: day(-1), currency: 'USD', exchangeRate: '',
      items: [{ type: 'item', desc: 'PRESSURE GAUGE, 0-10 BAR, 4" DIAL, SS316', qty: 10, uom: 'PCS', price: 95, subs: [], note: '' }] });
    const quotes = [q('q1', 1, 'scm', 'approved', data, F, 2), q('q2', 2, 'project', 'draft', d2, W, 1)];
    const counters = [{ id: ym, last: 2 }];
    const history = quotes.map((x, i) => ({ id: 'h' + i, quoteId: x.id, kind: 'log', rev: 0, quoteNo: x.quoteNo, text: 'created this quotation', data: {}, total: '', status: 'draft', by: x.createdBy, at: x.createdAt }));
    history.push({ id: 'h9', quoteId: 'q1', kind: 'log', rev: 0, quoteNo: 'Q/' + ym + '-001', text: 'approved Q/' + ym + '-001', data: {}, total: '', status: 'approved', by: SAM, at: quotes[0].approvedAt });
    return { users, access, lists, clients, quotes, history, counters };
  }

  const TABLES = ['users', 'access', 'lists', 'clients', 'quotes', 'history', 'counters'];
  function demoStore() {
    let db = null;
    function load() {
      if (db) return db;
      try { db = JSON.parse(localStorage.getItem(DEMO_KEY) || 'null'); } catch (e) { db = null; }
      if (!db || !Array.isArray(db.quotes)) db = seed();
      TABLES.forEach((t) => { if (!Array.isArray(db[t])) db[t] = []; });
      persist();
      return db;
    }
    function persist() {
      try { localStorage.setItem(DEMO_KEY, JSON.stringify(db)); } catch (e) { throw Core.fail('DEMO', 'This browser has no room left for demo data. Reset the example data.'); }
    }
    return {
      all: (t) => clone(load()[t]),
      insert: (t, rec) => { load()[t].push(clone(rec)); persist(); },
      save: (t, rec) => {
        const rows = load()[t];
        const i = rows.findIndex((r) => r.id === rec.id);
        if (i < 0) throw Core.fail('NOT_FOUND', 'This record no longer exists.');
        rows[i] = clone(rec);
        persist();
      },
      del: (t, id) => { db[t] = load()[t].filter((r) => r.id !== id); persist(); },
      delWhere: (t, fn) => { db[t] = load()[t].filter((r) => !fn(r)); persist(); },
      now: () => new Date().toISOString(),
      uid: () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      reset: () => { try { localStorage.removeItem(DEMO_KEY); } catch (e) { /* blocked */ } db = null; },
      reload: () => { db = null; },
    };
  }

  const store = demoStore();

  const Demo = {
    mode: 'demo',
    me: null,
    restore() {
      const email = ssGet(DEMO_USER);
      if (!email) return false;
      try { this.me = Core.identify(store, email, ''); } catch (e) { this.me = null; ssSet(DEMO_USER, null); }
      return !!this.me;
    },
    login(email) {
      this.me = Core.identify(store, email, '');
      ssSet(DEMO_USER, email);
    },
    logout() { this.me = null; ssSet(DEMO_USER, null); },
    accounts() {
      return store.all('users').filter((u) => u.active !== false && (DEMO_ACCOUNTS[u.id] || !/secov|mitosc/.test(u.id)))
        .map((u) => ({ id: u.id, name: u.name, note: DEMO_ACCOUNTS[u.id] || 'Added in this demo' }));
    },
    async call(action, payload) {
      if (!this.me) throw Core.fail('AUTH_REQUIRED', 'Please sign in.');
      if (action === 'sync.rev') return { rev: demoRev() };
      const rev = demoRev();
      store.reload();
      this.me = Core.identify(store, this.me.id, '');
      const out = clone(Core.handle(store, this.me, action, payload || {}));
      if (action === 'bootstrap') out.rev = rev;
      else if (action !== 'quote.history') { try { localStorage.setItem(DEMO_REV, Date.now().toString(36)); } catch (e) { /* blocked */ } }
      return out;
    },
    reset() { store.reset(); this.logout(); },
  };

  // On this computer, http://localhost:8771/?demo forces demo mode for testing.
  // &reset starts from fresh example data; &as=<email> signs in as that example account.
  const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const params = new URLSearchParams(location.search);
  const forceDemo = local && params.has('demo');
  if (forceDemo && params.has('reset')) store.reset();
  if (forceDemo && params.get('as')) { try { Demo.login(params.get('as')); } catch (e) { /* unknown example account */ } }
  window.API = CFG.API_URL && !forceDemo ? Remote : Demo;
})();
