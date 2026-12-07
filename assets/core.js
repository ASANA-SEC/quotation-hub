/**
 * Quotation Hub — shared rules.
 *
 * This one file runs in two places:
 *   - the browser (demo mode, and to decide which buttons to show)
 *   - Google Apps Script (paste it as Core.gs next to Code.gs), where it is the real gatekeeper
 *
 * It never touches Sheets or the page directly. It works through a small "store":
 *   all(table) · insert(table, rec) · save(table, rec) · del(table, id) · delWhere(table, fn) · now() · uid()
 *
 * Access works like Project Hub, with the four departments in place of sections:
 * every person has a level per department (none / viewer / contributor / editor / manager).
 */
var Core = (function () {
  'use strict';

  // Super admins have full access everywhere and cannot be switched off, deleted or given less access.
  var SUPER_ADMINS = ['sam.secov@gmail.com', 'szesian.mitosc@gmail.com', 'eileen.secov@gmail.com'];
  function isSuperId(id) { return SUPER_ADMINS.indexOf(String(id || '').toLowerCase()) >= 0; }
  var LEVELS = ['none', 'viewer', 'contributor', 'editor', 'manager'];
  var DEPTS = [
    { id: 'project', name: 'Project' },
    { id: 'service', name: 'Service' },
    { id: 'contract', name: 'Contract' },
    { id: 'scm', name: 'SCM' },
  ];
  // Drop-down lists. Values typed by hand on a quotation are added to the list automatically.
  var LIST_KINDS = {
    attention: 'Attention',
    accountManager: 'Account manager',
    paymentTerms: 'Payment terms',
    validity: 'Validity',
    preparedBy: 'Prepared by',
    approvedBy: 'Approved by',
  };
  // Starting values, added by setup() (and the demo) when a list is still empty.
  // Account managers and the company list are loaded with "Import lists" so phone numbers and
  // client details are not kept in this (public) code.
  var DEFAULT_LISTS = {
    attention: ['Tender Secretary', 'Bid Secretary', 'Group Procurement', 'Procurement'],
    paymentTerms: ['50% Downpayment, Balance COD', '30 Days Upon Delivery', '45 Days Upon Delivery', '60 Days Upon Delivery'],
    validity: ['30 Days', '60 Days', '90 Days', '120 Days'],
    preparedBy: ['Walter', 'Sam', 'M. Fittrie'],
    approvedBy: ['Walter', 'Sam'],
  };
  // Currencies a quotation can be priced in. `short` is used for totals (TOTAL (RM) = …).
  var CURRENCIES = {
    MYR: { code: 'MYR', short: 'RM', label: 'Ringgit Malaysia (MYR)' },
    USD: { code: 'USD', short: 'USD', label: 'US Dollar (USD)' },
  };
  // Quotations saved before the currency choice existed were all in Ringgit.
  function currencyOf(d) { var c = d && d.currency; return CURRENCIES[c] ? c : 'MYR'; }
  // Fields a quotation cannot be saved without.
  var REQUIRED = [
    ['company', 'Company'], ['address', 'Company address'], ['attention', 'Attention'], ['accountManager', 'Account Manager'],
    ['hp', 'H/P No.'], ['date', 'Date'], ['currency', 'Currency'], ['yourRef', 'Your Ref'], ['subject', 'Subject'], ['paymentTerms', 'Payment terms'],
    ['deliveryTerms', 'Delivery terms'], ['deliveryTime', 'Delivery time'], ['validity', 'Validity'],
    ['preparedBy', 'Prepared by'], ['approvedBy', 'Approved by'],
  ];
  var TEXT_FIELDS = ['company', 'address', 'attention', 'tel', 'fax', 'accountManager', 'hp', 'yourRef', 'subject', 'remarks',
    'paymentTerms', 'paymentMilestone', 'deliveryTerms', 'deliveryTime', 'validity', 'exchangeRate', 'preparedBy', 'approvedBy'];
  var MAX_TEXT = 5000;
  var MAX_ITEMS = 400;
  var EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

  function fail(code, message) {
    var e = new Error(message);
    e.code = code;
    return e;
  }
  function rank(l) { var i = LEVELS.indexOf(l || 'none'); return i < 0 ? 0 : i; }
  function arr(v) { return Array.isArray(v) ? v : []; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function str(v, max) { return String(v === null || v === undefined ? '' : v).replace(/\r\n?/g, '\n').trim().slice(0, max || 500); }
  function norm(v) { return String(v || '').replace(/\s+/g, ' ').trim().toLowerCase(); }
  function deptOf(id) { return DEPTS.filter(function (d) { return d.id === id; })[0] || null; }
  function pad3(n) { var s = String(n); while (s.length < 3) s = '0' + s; return s; }
  function num(v) {
    if (v === '' || v === null || v === undefined) return '';
    var n = Number(String(v).replace(/,/g, ''));
    return isFinite(n) ? Math.round(n * 10000) / 10000 : '';
  }
  function money2(n) { return Math.round((Number(n) || 0) * 100) / 100; }

  // ------------------------------------------------------------ numbers and totals

  /** "Q/2612-001" and, for revision 2, "Q/2612-001-R2". */
  function quoteNo(baseNo, rev) { return baseNo + (Number(rev) > 0 ? '-R' + Number(rev) : ''); }
  /** The YYMM of a quotation date ("2026-12-07" -> "2612"). */
  function yymm(date) {
    var m = /^(\d{4})-(\d{2})-\d{2}$/.exec(String(date || ''));
    if (!m) throw fail('BAD_REQUEST', 'The quotation date is not valid.');
    return m[1].slice(2) + m[2];
  }
  function lineTotal(x) { return (x.qty === '' || x.price === '') ? 0 : money2(Number(x.qty) * Number(x.price)); }
  function itemTotal(it) {
    if (it.type !== 'item') return 0;
    if (arr(it.subs).length) return arr(it.subs).reduce(function (t, s) { return t + lineTotal(s); }, 0);
    return lineTotal(it);
  }
  function grandTotal(data) { return money2(arr(data.items).reduce(function (t, it) { return t + itemTotal(it); }, 0)); }

  // ------------------------------------------------------------ permission rules

  function level(ctx, dept) {
    if (ctx.me.isSuper) return 'manager';
    for (var i = 0; i < ctx.access.length; i++) {
      var a = ctx.access[i];
      if (a.dept === dept && a.userId === ctx.me.id) return a.level;
    }
    return 'none';
  }
  function maxLevel(ctx) {
    var best = 0;
    DEPTS.forEach(function (d) { best = Math.max(best, rank(level(ctx, d.id))); });
    return best;
  }
  /** The Google account linked to an "Approved by" name (set by a super admin under Lists). */
  function approverEmail(ctx, name) {
    var n = norm(name);
    var o = arr(ctx.lists).filter(function (x) { return x.kind === 'approvedBy' && norm(x.value) === n; })[0];
    return o ? String(o.extra || '').toLowerCase() : '';
  }
  function isApprover(ctx, q) {
    var e = approverEmail(ctx, (q.data || {}).approvedBy);
    return !!e && e === ctx.me.id;
  }
  function named(ctx, q) { return arr(q.editors).indexOf(ctx.me.id) >= 0 || arr(q.shared).indexOf(ctx.me.id) >= 0; }

  var can = {
    seeDept: function (ctx, dept) { return ctx.me.isSuper || rank(level(ctx, dept)) >= 1; },
    see: function (ctx, q) { return ctx.me.isSuper || rank(level(ctx, q.dept)) >= 1 || named(ctx, q) || isApprover(ctx, q); },
    create: function (ctx, dept) { return ctx.me.isSuper || (!!deptOf(dept) && rank(level(ctx, dept)) >= 2); },
    createAny: function (ctx) { return ctx.me.isSuper || maxLevel(ctx) >= 2; },
    edit: function (ctx, q) { return ctx.me.isSuper || rank(level(ctx, q.dept)) >= 3 || arr(q.editors).indexOf(ctx.me.id) >= 0; },
    remove: function (ctx, q) { return ctx.me.isSuper || rank(level(ctx, q.dept)) >= 3; },
    /** Approve: the person linked to the quotation's "Approved by" name, or a super admin. */
    approve: function (ctx, q) { return q.status !== 'approved' && (ctx.me.isSuper || isApprover(ctx, q)); },
    reopen: function (ctx, q) { return q.status === 'approved' && (ctx.me.isSuper || isApprover(ctx, q)); },
    /** Change or delete drop-down entries and companies: super admins and department managers. */
    manageLists: function (ctx) { return ctx.me.isSuper || maxLevel(ctx) >= 4; },
  };

  // ------------------------------------------------------------ cleaning input

  function cleanLine(x) {
    return { desc: str(x.desc, MAX_TEXT), qty: num(x.qty), uom: str(x.uom, 20).toUpperCase(), price: num(x.price) };
  }
  function cleanItems(items) {
    var out = arr(items).slice(0, MAX_ITEMS).map(function (it) {
      if (it && it.type === 'heading') return { type: 'heading', text: str(it.text, 1000) };
      var l = cleanLine(it || {});
      var subs = arr(it && it.subs).slice(0, 50).map(cleanLine).filter(function (s) { return s.desc || s.qty !== '' || s.price !== ''; });
      return { type: 'item', desc: l.desc, qty: subs.length ? '' : l.qty, uom: subs.length ? '' : l.uom, price: subs.length ? '' : l.price, subs: subs, note: str(it && it.note, MAX_TEXT) };
    }).filter(function (it) { return it.type === 'heading' ? !!it.text : !!(it.desc || it.subs.length || it.qty !== '' || it.price !== ''); });
    if (!out.some(function (it) { return it.type === 'item'; })) throw fail('BAD_REQUEST', 'Add at least one line item.');
    return out;
  }
  function cleanData(d) {
    d = d || {};
    var out = {};
    TEXT_FIELDS.forEach(function (k) { out[k] = str(d[k], k === 'address' || k === 'remarks' || k === 'subject' ? MAX_TEXT : 500); });
    out.date = /^\d{4}-\d{2}-\d{2}$/.test(String(d.date || '')) ? String(d.date) : '';
    out.currency = CURRENCIES[d.currency] ? d.currency : '';
    // The exchange-rate clause ties Ringgit prices to the USD rate, so it does not apply to a USD quotation.
    if (out.currency === 'USD') out.exchangeRate = '';
    out.items = cleanItems(d.items);
    var missing = REQUIRED.filter(function (r) { return !out[r[0]]; }).map(function (r) { return r[1]; });
    if (missing.length) throw fail('BAD_REQUEST', 'Please fill in: ' + missing.join(', ') + '.');
    return out;
  }
  function people(list, userIds) {
    var seen = {};
    return arr(list).map(function (x) { return String(x || '').toLowerCase(); })
      .filter(function (x) { if (!userIds[x] || seen[x]) return false; seen[x] = true; return true; })
      .slice(0, 50);
  }
  function cleanColor(v) {
    var c = String(v || '').trim().toLowerCase();
    return /^#[0-9a-f]{6}$/.test(c) ? c : '';
  }

  // ------------------------------------------------------------ drop-down lists and companies

  /** Add any hand-typed value on a quotation to its drop-down list; fill blanks on existing entries. */
  function learnLists(store, me, data, now) {
    var lists = store.all('lists');
    Object.keys(LIST_KINDS).forEach(function (kind) {
      var v = data[kind];
      if (!v) return;
      var extra = kind === 'accountManager' ? data.hp : '';
      var hit = lists.filter(function (o) { return o.kind === kind && norm(o.value) === norm(v); })[0];
      if (!hit) {
        var rec = { id: store.uid(), kind: kind, value: v, extra: extra || '', createdBy: me.id, createdAt: now, updatedAt: now };
        store.insert('lists', rec);
        lists.push(rec);
      } else if (extra && !hit.extra) {
        hit.extra = extra;
        hit.updatedAt = now;
        store.save('lists', hit);
      }
    });
  }
  /**
   * Keep the company list up to date from a quotation: a new company is added with its address, Tel, Fax and
   * delivery terms; blanks on a known company are filled in; with "update" ticked, its details are replaced.
   */
  function learnClient(store, me, data, update, now) {
    var c = store.all('clients').filter(function (x) { return norm(x.name) === norm(data.company); })[0];
    var vals = { address: data.address, tel: data.tel, fax: data.fax, deliveryTerms: data.deliveryTerms };
    if (!c) {
      c = { id: store.uid(), name: data.company, createdBy: me.id, createdAt: now, updatedAt: now };
      Object.keys(vals).forEach(function (k) { c[k] = vals[k] || ''; });
      store.insert('clients', c);
      return c;
    }
    var changed = false;
    Object.keys(vals).forEach(function (k) {
      if (!vals[k] || vals[k] === c[k]) return;
      if (!c[k] || update) { c[k] = vals[k]; changed = true; }
    });
    if (changed) { c.updatedAt = now; store.save('clients', c); }
    return changed ? c : null;
  }
  function cleanClient(p) {
    var c = { name: str(p.name, 300), address: str(p.address, 2000), tel: str(p.tel, 100), fax: str(p.fax, 100), deliveryTerms: str(p.deliveryTerms, 500) };
    if (!c.name) throw fail('BAD_REQUEST', 'Enter the company name.');
    return c;
  }
  /** Fill each empty drop-down list with its starting values. Returns how many entries were added. */
  function seedLists(store, by) {
    var lists = store.all('lists');
    var now = store.now();
    var added = 0;
    Object.keys(DEFAULT_LISTS).forEach(function (kind) {
      if (lists.some(function (o) { return o.kind === kind; })) return;
      DEFAULT_LISTS[kind].forEach(function (v) {
        store.insert('lists', { id: store.uid(), kind: kind, value: v, extra: '', createdBy: by || 'system', createdAt: now, updatedAt: now });
        added++;
      });
    });
    return added;
  }

  // ------------------------------------------------------------ sign-in

  /** Turn a verified email into a Quotation Hub user, or refuse. */
  function identify(store, email, googleName) {
    email = String(email || '').toLowerCase();
    var isSuper = isSuperId(email);
    var u = store.all('users').filter(function (x) { return x.id === email; })[0];
    if (!u && isSuper) {
      u = { id: email, name: googleName || '', active: true, createdBy: 'system', createdAt: store.now(), updatedAt: store.now() };
      store.insert('users', u);
    }
    if (!u || (u.active === false && !isSuper)) {
      throw fail('NOT_INVITED', email + ' does not have access to Quotation Hub. Ask the super admin to add this Google account.');
    }
    if (!u.name && googleName) {
      u.name = googleName;
      u.updatedAt = store.now();
      store.save('users', u);
    }
    return { id: u.id, name: u.name || u.id, isSuper: isSuper };
  }

  // ------------------------------------------------------------ actions

  function handle(store, me, action, p) {
    p = p || {};
    var users = store.all('users');
    var access = store.all('access');
    var lists = store.all('lists');
    var ctx = { me: me, access: access, lists: lists };
    var userIds = {};
    users.forEach(function (u) { if (u.active !== false || isSuperId(u.id)) userIds[u.id] = true; });
    var now = store.now();

    function needSuper() { if (!me.isSuper) throw fail('FORBIDDEN', 'Only a super admin can do this.'); }
    function getQuote(id) {
      var q = store.all('quotes').filter(function (x) { return x.id === id; })[0];
      if (!q) throw fail('NOT_FOUND', 'This quotation no longer exists.');
      return q;
    }
    function log(q, text, extra) {
      var h = { id: store.uid(), quoteId: q.id, kind: 'log', rev: q.rev, quoteNo: q.quoteNo, text: text, data: {}, total: '', status: q.status, by: me.id, at: now };
      if (extra) Object.keys(extra).forEach(function (k) { h[k] = extra[k]; });
      store.insert('history', h);
      return h;
    }
    function changedLists() { return { lists: store.all('lists'), clients: store.all('clients') }; }

    switch (action) {
      case 'bootstrap': {
        return {
          me: me,
          users: users.map(function (u) { return { id: u.id, name: u.name || '', active: u.active !== false, color: cleanColor(u.color) }; }),
          depts: DEPTS.map(function (d) { return { id: d.id, name: d.name, myLevel: level(ctx, d.id) }; }),
          quotes: store.all('quotes').filter(function (q) { return can.see(ctx, q); }),
          clients: store.all('clients'),
          lists: lists,
          // Own rows, plus everyone's rows on departments this person manages.
          access: me.isSuper ? access : access.filter(function (a) { return a.userId === me.id || level(ctx, a.dept) === 'manager'; }),
        };
      }

      case 'quote.create': {
        if (!can.create(ctx, p.dept)) throw fail('FORBIDDEN', 'You cannot create quotations for ' + ((deptOf(p.dept) || {}).name || 'this department') + '.');
        var data = cleanData(p.data);
        var key = yymm(data.date);
        var counter = store.all('counters').filter(function (c) { return c.id === key; })[0];
        var next = (counter ? Number(counter.last) || 0 : 0) + 1;
        // Never hand out a number that is already used (for example after the counter row was edited by hand).
        var taken = {};
        store.all('quotes').forEach(function (q) { taken[q.baseNo] = true; });
        while (taken['Q/' + key + '-' + pad3(next)]) next++;
        if (counter) { counter.last = next; store.save('counters', counter); } else store.insert('counters', { id: key, last: next });
        var baseNo = 'Q/' + key + '-' + pad3(next);
        var editors = people(p.editors, userIds);
        if (editors.indexOf(me.id) < 0) editors.unshift(me.id);
        var q1 = {
          id: store.uid(), dept: p.dept, baseNo: baseNo, rev: 0, quoteNo: baseNo, status: 'draft', data: data, total: grandTotal(data),
          editors: editors, shared: people(p.shared, userIds).filter(function (x) { return editors.indexOf(x) < 0; }),
          createdBy: me.id, createdAt: now, updatedBy: me.id, updatedAt: now, approvedBy: '', approvedAt: '',
        };
        store.insert('quotes', q1);
        learnLists(store, me, data, now);
        learnClient(store, me, data, !!p.updateClient, now);
        log(q1, p.copiedFrom ? 'created this as a copy of ' + str(p.copiedFrom, 40) : 'created this quotation');
        var r1 = changedLists();
        r1.quote = q1;
        return r1;
      }

      case 'quote.update': {
        var q2 = getQuote(p.id);
        if (!can.edit(ctx, q2)) throw fail('FORBIDDEN', 'You can view this quotation but not change it.');
        if (p.baseUpdatedAt && p.baseUpdatedAt !== q2.updatedAt) {
          throw fail('CONFLICT', 'Someone else saved this quotation after you opened it. Close it, open it again and redo your change.');
        }
        var data2 = cleanData(p.data);
        var wasApproved = q2.status === 'approved';
        if (p.newRevision) {
          // Keep the outgoing revision exactly as it was, so it can be opened and exported later.
          log(q2, 'revision ' + q2.quoteNo + ' kept as history', { kind: 'version', data: q2.data, total: q2.total, by: q2.updatedBy, at: q2.updatedAt, approvedBy: q2.approvedBy || '', approvedAt: q2.approvedAt || '' });
          q2.rev = (Number(q2.rev) || 0) + 1;
          q2.quoteNo = quoteNo(q2.baseNo, q2.rev);
        } else if (wasApproved) {
          // Changing an approved quotation under the same number: keep the approved content too.
          log(q2, 'approved content of ' + q2.quoteNo + ' kept as history', { kind: 'version', data: q2.data, total: q2.total, by: q2.updatedBy, at: q2.updatedAt, approvedBy: q2.approvedBy || '', approvedAt: q2.approvedAt || '' });
        }
        q2.data = data2;
        q2.total = grandTotal(data2);
        if ('shared' in p) q2.shared = people(p.shared, userIds).filter(function (x) { return arr(q2.editors).indexOf(x) < 0; });
        q2.status = 'draft';
        q2.approvedBy = '';
        q2.approvedAt = '';
        q2.updatedBy = me.id;
        q2.updatedAt = now;
        store.save('quotes', q2);
        learnLists(store, me, data2, now);
        learnClient(store, me, data2, !!p.updateClient, now);
        log(q2, (p.newRevision ? 'saved as new revision ' + q2.quoteNo : 'saved changes') + (wasApproved ? ' (approval cleared — needs approving again)' : ''));
        var r2 = changedLists();
        r2.quote = q2;
        return r2;
      }

      case 'quote.share': {
        var q3 = getQuote(p.id);
        if (!can.edit(ctx, q3)) throw fail('FORBIDDEN', 'Only people who can edit this quotation can share it.');
        q3.shared = people(p.shared, userIds).filter(function (x) { return arr(q3.editors).indexOf(x) < 0; });
        if ('editors' in p) {
          q3.editors = people(p.editors, userIds);
          if (!q3.editors.length) q3.editors = [q3.createdBy];
          q3.shared = q3.shared.filter(function (x) { return q3.editors.indexOf(x) < 0; });
        }
        store.save('quotes', q3);
        log(q3, 'changed who it is shared with');
        return { quote: q3 };
      }

      case 'quote.approve': {
        var q4 = getQuote(p.id);
        if (!can.approve(ctx, q4)) throw fail('FORBIDDEN', 'Only ' + ((q4.data || {}).approvedBy || 'the approver') + ' (or a super admin) can approve this quotation.');
        q4.status = 'approved';
        q4.approvedBy = me.id;
        q4.approvedAt = now;
        store.save('quotes', q4);
        log(q4, 'approved ' + q4.quoteNo);
        return { quote: q4 };
      }

      case 'quote.reopen': {
        var q5 = getQuote(p.id);
        if (!can.reopen(ctx, q5)) throw fail('FORBIDDEN', 'Only the approver or a super admin can take back an approval.');
        q5.status = 'draft';
        q5.approvedBy = '';
        q5.approvedAt = '';
        store.save('quotes', q5);
        log(q5, 'took back the approval' + (p.note ? ': ' + str(p.note, 500) : ''));
        return { quote: q5 };
      }

      case 'quote.remove': {
        var q6 = getQuote(p.id);
        if (!can.remove(ctx, q6)) throw fail('FORBIDDEN', 'Only department editors and managers can delete quotations.');
        store.del('quotes', q6.id);
        store.delWhere('history', function (h) { return h.quoteId === q6.id; });
        return { id: q6.id };
      }

      case 'quote.history': {
        var q7 = getQuote(p.id);
        if (!can.see(ctx, q7)) throw fail('FORBIDDEN', 'You do not have access to this quotation.');
        return { history: store.all('history').filter(function (h) { return h.quoteId === q7.id; }) };
      }

      case 'client.save': {
        var cc = cleanClient(p);
        var clients = store.all('clients');
        var dup = clients.filter(function (x) { return norm(x.name) === norm(cc.name) && x.id !== p.id; })[0];
        if (dup) throw fail('BAD_REQUEST', '“' + cc.name + '” is already in the company list.');
        if (p.id) {
          if (!can.manageLists(ctx)) throw fail('FORBIDDEN', 'Only super admins and department managers can change saved companies.');
          var c0 = clients.filter(function (x) { return x.id === p.id; })[0];
          if (!c0) throw fail('NOT_FOUND', 'This company was deleted by someone else.');
          Object.keys(cc).forEach(function (k) { c0[k] = cc[k]; });
          c0.updatedAt = now;
          store.save('clients', c0);
          return { client: c0 };
        }
        if (!can.createAny(ctx)) throw fail('FORBIDDEN', 'You cannot add companies.');
        var c1 = { id: store.uid(), createdBy: me.id, createdAt: now, updatedAt: now };
        Object.keys(cc).forEach(function (k) { c1[k] = cc[k]; });
        store.insert('clients', c1);
        return { client: c1 };
      }

      case 'client.remove': {
        if (!can.manageLists(ctx)) throw fail('FORBIDDEN', 'Only super admins and department managers can delete saved companies.');
        store.del('clients', p.id);
        return { id: p.id };
      }

      case 'list.save': {
        if (!LIST_KINDS[p.kind]) throw fail('BAD_REQUEST', 'Unknown list.');
        var v = str(p.value, 300);
        if (!v) throw fail('BAD_REQUEST', 'Enter a value.');
        var extra = str(p.extra, 200);
        if (p.kind === 'approvedBy') {
          extra = extra.toLowerCase();
          if (extra && !userIds[extra]) throw fail('BAD_REQUEST', extra + ' is not a Quotation Hub user. Add the account under Users & access first.');
          if (extra && !me.isSuper) throw fail('FORBIDDEN', 'Only a super admin can link an approver to an account.');
        }
        var dupL = lists.filter(function (o) { return o.kind === p.kind && norm(o.value) === norm(v) && o.id !== p.id; })[0];
        if (dupL) throw fail('BAD_REQUEST', '“' + v + '” is already in the list.');
        if (p.id) {
          if (!can.manageLists(ctx)) throw fail('FORBIDDEN', 'Only super admins and department managers can change list entries.');
          var o0 = lists.filter(function (o) { return o.id === p.id; })[0];
          if (!o0) throw fail('NOT_FOUND', 'This entry was deleted by someone else.');
          if (o0.kind === 'approvedBy' && !me.isSuper && (o0.extra || '') !== extra) throw fail('FORBIDDEN', 'Only a super admin can link an approver to an account.');
          o0.value = v;
          o0.extra = extra;
          o0.updatedAt = now;
          store.save('lists', o0);
          return { item: o0 };
        }
        if (!can.createAny(ctx)) throw fail('FORBIDDEN', 'You cannot add list entries.');
        var o1 = { id: store.uid(), kind: p.kind, value: v, extra: extra, createdBy: me.id, createdAt: now, updatedAt: now };
        store.insert('lists', o1);
        return { item: o1 };
      }

      case 'list.remove': {
        if (!can.manageLists(ctx)) throw fail('FORBIDDEN', 'Only super admins and department managers can delete list entries.');
        store.del('lists', p.id);
        return { id: p.id };
      }

      case 'lists.import': {
        // Bulk load from an Excel file: companies (merged by name) and drop-down entries (merged by value).
        needSuper();
        var addC = 0, updC = 0, addL = 0, updL = 0;
        var existing = store.all('clients');
        var byName = {};
        existing.forEach(function (c) { byName[norm(c.name)] = c; });
        arr(p.clients).slice(0, 5000).forEach(function (row) {
          var c;
          try { c = cleanClient(row || {}); } catch (e) { return; }
          var hit = byName[norm(c.name)];
          if (!hit) {
            hit = { id: store.uid(), createdBy: me.id, createdAt: now, updatedAt: now };
            Object.keys(c).forEach(function (k) { hit[k] = c[k]; });
            store.insert('clients', hit);
            byName[norm(c.name)] = hit;
            addC++;
            return;
          }
          var ch = false;
          ['address', 'tel', 'fax', 'deliveryTerms'].forEach(function (k) { if (c[k] && c[k] !== hit[k]) { hit[k] = c[k]; ch = true; } });
          if (ch) { hit.updatedAt = now; store.save('clients', hit); updC++; }
        });
        arr(p.lists).slice(0, 2000).forEach(function (row) {
          if (!row || !LIST_KINDS[row.kind]) return;
          var val = str(row.value, 300);
          if (!val) return;
          var ex = str(row.extra, 200);
          // An approver may be linked before their account is added; they can approve once it exists.
          if (row.kind === 'approvedBy') ex = EMAIL_RE.test(ex) ? ex.toLowerCase() : '';
          var h = lists.filter(function (o) { return o.kind === row.kind && norm(o.value) === norm(val); })[0];
          if (h) {
            if (ex && h.extra !== ex) { h.extra = ex; h.updatedAt = now; store.save('lists', h); updL++; }
            return;
          }
          var rec = { id: store.uid(), kind: row.kind, value: val, extra: ex, createdBy: me.id, createdAt: now, updatedAt: now };
          store.insert('lists', rec);
          lists.push(rec);
          addL++;
        });
        var r3 = changedLists();
        r3.added = addC;
        r3.updated = updC;
        r3.listAdded = addL;
        r3.listUpdated = updL;
        return r3;
      }

      case 'user.create': {
        needSuper();
        var id = String(p.id || '').trim().toLowerCase();
        if (!EMAIL_RE.test(id)) throw fail('BAD_REQUEST', 'Enter a valid Google email.');
        if (users.some(function (u) { return u.id === id; })) throw fail('BAD_REQUEST', id + ' already has an account.');
        var u = { id: id, name: str(p.name, 80), active: p.active !== false, color: cleanColor(p.color), createdBy: me.id, createdAt: now, updatedAt: now };
        store.insert('users', u);
        return { user: { id: u.id, name: u.name, active: u.active, color: u.color } };
      }

      case 'user.update': {
        needSuper();
        var u2 = users.filter(function (x) { return x.id === p.id; })[0];
        if (!u2) throw fail('NOT_FOUND', 'This account no longer exists.');
        var up = p.patch || {};
        if ('name' in up) u2.name = str(up.name, 80);
        if ('color' in up) u2.color = cleanColor(up.color);
        if ('active' in up) {
          if (isSuperId(u2.id) && !up.active) throw fail('BAD_REQUEST', 'A super admin account cannot be switched off.');
          u2.active = !!up.active;
        }
        u2.updatedAt = now;
        store.save('users', u2);
        return { user: { id: u2.id, name: u2.name, active: u2.active !== false, color: cleanColor(u2.color) } };
      }

      case 'user.remove': {
        needSuper();
        if (isSuperId(p.id)) throw fail('BAD_REQUEST', 'A super admin account cannot be deleted.');
        store.del('users', p.id);
        store.delWhere('access', function (a) { return a.userId === p.id; });
        return { id: p.id };
      }

      case 'access.set': {
        needSuper();
        if (!deptOf(p.dept)) throw fail('NOT_FOUND', 'Unknown department.');
        if (!users.some(function (x) { return x.id === p.userId; })) throw fail('NOT_FOUND', 'This account no longer exists.');
        if (isSuperId(p.userId)) throw fail('BAD_REQUEST', 'Super admins already have full access everywhere.');
        var lv = LEVELS.indexOf(p.level) >= 0 ? p.level : 'none';
        var row = access.filter(function (a) { return a.dept === p.dept && a.userId === p.userId; })[0];
        if (lv === 'none') {
          if (row) store.del('access', row.id);
          return { access: null, dept: p.dept, userId: p.userId };
        }
        if (row) {
          row.level = lv;
          row.updatedAt = now;
          store.save('access', row);
        } else {
          row = { id: store.uid(), dept: p.dept, userId: p.userId, level: lv, createdBy: me.id, createdAt: now, updatedAt: now };
          store.insert('access', row);
        }
        return { access: row, dept: p.dept, userId: p.userId };
      }

      default:
        throw fail('BAD_REQUEST', 'Unknown action: ' + action);
    }
  }

  return {
    SUPER_ADMINS: SUPER_ADMINS, isSuperId: isSuperId, LEVELS: LEVELS, DEPTS: DEPTS, LIST_KINDS: LIST_KINDS, DEFAULT_LISTS: DEFAULT_LISTS, REQUIRED: REQUIRED, CURRENCIES: CURRENCIES, currencyOf: currencyOf,
    rank: rank, level: level, maxLevel: maxLevel, can: can, approverEmail: approverEmail, isApprover: isApprover, fail: fail, identify: identify, handle: handle,
    seedLists: seedLists, quoteNo: quoteNo, yymm: yymm, lineTotal: lineTotal, itemTotal: itemTotal, grandTotal: grandTotal, norm: norm, deptOf: deptOf,
  };
})();
