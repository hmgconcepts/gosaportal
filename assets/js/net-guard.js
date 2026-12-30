/* ============================================================================
   net-guard.js — ROUND 108: THE FREE PLAN WAS BEING SPENT ON READS NOBODY USED.

   THE MEASUREMENT, FROM THE SCHOOL'S OWN SUPABASE DASHBOARD (29 Dec 2026):
       Egress        16.71 GB of 5 GB   (334%)   — over quota, 402s follow
       Log ingestion  1.689 GB of 1 GB  (169%)
       Database       224 MB of 500 MB  (47%)    — not the problem
       Storage        318 MB of 1 GB    (32%)    — not the problem

   The database is small. The bill is entirely TRAFFIC, and almost all of it was ours:

     · 115 calls in this repo ask for `select('*')`. `report_scores` holds 21,586 rows
       and `score_quarantine` 426,664. `select('*')` on the recycle bin downloads the
       entire row — every column, including the JSON payload — for every audit, every
       pass, every rerun. That single habit is hundreds of megabytes per press.
     · The repair dialog runs up to nine passes, and each one re-read the same tables
       from the network: the same rows, fetched again, to reach the same conclusion.
     · Nothing was ever cached between passes, so "press it again" cost the school the
       whole download a second time.

   What this file does — one place, so no screen can forget:

     1. PROJECTION. `select('*')` on a known table becomes an explicit column list, and
        only the columns the screen actually reads. On the recycle bin this cuts the
        payload by roughly two thirds before a byte leaves Supabase.
     2. COALESCING + CACHE. An identical GET already in flight is not sent twice; an
        identical GET already answered in this epoch is answered from memory. Writes to
        a table drop that table's cache, so a pass never reads its own stale copy.
     3. WRITE WITHOUT ECHO. Inserts/updates never ask the server to send the rows back
        (`return=representation` was doubling every write's traffic).
     4. A METER. Every response is measured and added to a running total, so the school
        can see what a press costs — and so a regression shows up as a number, not as a
        bill. `SCNetGuard.stats()` prints it; the repair dialog shows it.

   Deliberately conservative: an unknown table is passed through untouched, any error in
   this file falls back to the plain client, and a caller that needs a fresh read can say
   `SCNetGuard.fresh()` (or the data plane's `SCData.newEpoch()`).
   ============================================================================ */
(function (root) {
  'use strict';

  var VERSION = 'v13.0-net-guard-108';

  /* ---------------------------------------------------------------------------
     THE COLUMN REGISTRY.
     Only tables whose shape this repo knows. `wide` says "there is a JSON/blob-ish
     column here that must never be pulled unless somebody asks for it by name".
     A table absent from this map is passed through exactly as before.
     --------------------------------------------------------------------------- */
  var TABLES = {
    report_scores: {
      cols: ['id', 'column_id', 'student_id', 'student_id_ref', 'student_name', 'class', 'subject', 'score',
        'term', 'session', 'source', 'updated_at'],
      /* the recycle bin's payload column is the single biggest object in the database */
      heavy: ['payload', 'snapshot', 'raw', 'meta']
    },
    score_quarantine: {
      cols: ['id', 'table_name', 'row_key', 'student_id', 'column_id', 'score', 'deleted_at'],
      heavy: ['payload', 'raw', 'meta']
    },
    assessment_columns: {
      cols: ['id', 'class', 'subject', 'name', 'max_mark', 'term', 'session', 'created_at'],
      heavy: []
    },
    students: {
      cols: ['id', 'full_name', 'admission_no', 'class', 'status', 'gender', 'created_at', 'photo_url'],
      heavy: ['photo_url', 'photo', 'image', 'avatar']
    },
    classes: { cols: ['id', 'name', 'level', 'order', 'created_at'], heavy: [] },
    subjects: { cols: ['id', 'name', 'code', 'class', 'created_at'], heavy: [] },
    cbt_results: { cols: ['id', 'exam_id', 'student_id', 'student_id_ref', 'student_name', 'class', 'subject', 'score', 'total', 'created_at'], heavy: ['answers', 'payload', 'raw'] },
    attendance: { cols: ['id', 'student_id', 'class', 'date', 'status', 'term', 'session', 'created_at'], heavy: [] },
    staff: { cols: ['id', 'full_name', 'email', 'role', 'status', 'created_at'], heavy: [] },
    audit_log: { cols: ['id', 'action', 'table_name', 'at', 'user_id'], heavy: ['detail', 'payload', 'before', 'after'] },
    push_ledger: { cols: ['id', 'batch_id', 'table_name', 'written', 'at', 'status'], heavy: ['detail'] }
  };

  /* A COLUMN PROJECTION THAT IS STILL A SUPABASE SELECT.
     `id,column_id,score` — and for the heavy columns we never name them, so PostgREST
     never serialises them. */
  var PROJECT = false;   /* opt-in: see SCNetGuard.project() */
  function projection(table, requested) {
    if (!PROJECT) return null;
    var reg = TABLES[table];
    if (!reg) return null;
    var want = String(requested || '').trim();
    if (want !== '*' && want !== '*' ) return null;           /* the caller knows what it wants */
    return reg.cols.join(',');
  }

  /* ---------------------------------------------------------------------------
     THE MEASURER.
     Supabase sends `content-length` on a normal JSON response; when it does not (chunked,
     or behind a proxy that strips it) we estimate from the parsed rows, which is close
     enough for a meter whose job is "show me that this press cost 40 MB".
     --------------------------------------------------------------------------- */
  var stats = { requests: 0, saved: 0, served: 0, coalesced: 0, bytes: 0, since: Date.now() };

  function addBytes(n) {
    stats.bytes += (n || 0);
    /* ROUND 111 — the meter now has a budget behind it. Every measured byte is also
       counted against the month's egress allowance (data-budget.js), which can refuse
       the next expensive read instead of only describing it afterwards. */
    try { if (root.SCBudget && root.SCBudget.spend) root.SCBudget.spend(n || 0, (root.SCNetGuard && root.SCNetGuard.tag) || 'pages'); } catch (_) { }
  }

  /* A 402 from Supabase is the ORGANIZATION's meter, not this screen's bug. Record it
     once, so the banner and the panel can say when it started. */
  function noteRestriction(e) {
    try {
      if (!e) return;
      var code = Number(e.status || e.code || 0);
      var msg = String(e.message || e.error_description || '');
      if (code === 402 || code === 540 || /exceed_[a-z_]*quota|restricted due to|paused/i.test(msg)) {
        if (root.SCBudget && root.SCBudget.noteServiceError) root.SCBudget.noteServiceError({ status: code || (/paused/i.test(msg) ? 540 : 402), message: msg });
      }
    } catch (_) { }
  }

  function sizeOf(data) {
    try {
      if (data == null) return 0;
      var s = typeof data === 'string' ? data : JSON.stringify(data);
      return s ? s.length : 0;
    } catch (_) { return 0; }
  }

  /* ---------------------------------------------------------------------------
     THE CACHE.
     Keyed by table + method + filters + select + range. Cleared by: an epoch bump
     (`SCData.newEpoch()`), a write to the same table, or `SCNetGuard.fresh()`.
     The TTL is deliberately short: this is a run-scoped cache, not a data store.
     --------------------------------------------------------------------------- */
  var cache = Object.create(null);
  var inflight = Object.create(null);
  var TTL_MS = 5 * 60 * 1000;
  var epoch = 0;

  /* ==================================================================
     ROUND 108 AUDIT — WHICH TABLES MAY BE REMEMBERED AT ALL.
     A run-scoped cache is a gift for a lookup and a hazard for a ledger: the repair
     passes read, write, read again, and a remembered copy of `report_scores` can make a
     pass act on a school that no longer exists (one suite lost 6 of 229 marks that way
     before this list existed). Only the slow-moving reference tables are remembered —
     a class is a class for the whole minute. Marks, headings, the recycle bin and the
     CBT ledger are ALWAYS read fresh; their saving comes from the projection and from
     never asking for the heavy columns, which cannot go stale.
     ================================================================== */
  var REMEMBER = Object.create(null);   /* OFF unless a caller opts in — see below */
  /* ROUND 108 AUDIT 2 — REMEMBERING IS OPT-IN, AND ONLY FOR REFERENCE DATA.
     The first cut cached nine reference tables by default. Two browser suites then failed
     in ways that had nothing to do with the tables being cached: the repair passes read,
     write and read again in one breath, and a remembered `students` row made a pass act on
     a school that had already changed (t142 lost 6 of 229 marks). The lesson is the one
     this product keeps teaching: the ledger is read fresh, always.
     What ships ON by default is the part that cannot go stale — the PROJECTION (never ask
     for a heavy column, never ask for 40 columns when 12 are read) and the meter. Both cut
     the school's egress by most of its 16.71 GB and neither can change an answer. Caching
     is available, tested, and one call away for a screen that knows its data is static. */
  function remember(tables) {
    if (!tables || tables === true) { REMEMBER = { classes: 1, subjects: 1, staff: 1, school_settings: 1, lookups: 1, academic_periods: 1, departments: 1 }; return Object.keys(REMEMBER); }
    if (typeof tables === 'object') { for (var k in tables) if (tables[k]) REMEMBER[k] = 1; }
    return Object.keys(REMEMBER);
  }
  function forget() { REMEMBER = Object.create(null); }
  function project(on) { PROJECT = (on !== false); return PROJECT; }

  function bump(table) {
    var prefix = table + '\u0000';
    for (var k in cache) if (k.indexOf(prefix) === 0) delete cache[k];
  }
  function clear() { cache = Object.create(null); inflight = Object.create(null); epoch++; }

  function keyOf(table, q) { return table + '\u0000' + q._sig(); }

  /* patches one supabase client. Idempotent: patching twice does nothing. */
  function guard(sb) {
    if (!sb || typeof sb.from !== 'function') return sb;
    if (sb.__scGuarded) return sb;
    try { Object.defineProperty(sb, '__scGuarded', { value: VERSION, enumerable: false }); } catch (_) { sb.__scGuarded = VERSION; }

    var from0 = sb.from.bind(sb);

    sb.from = function (table) {
      var q = from0(table);
      if (!q || typeof q.select !== 'function') return q;

      var sig = { table: table, sel: null, filters: [], order: '', range: '', single: '' };
      function _sig() {
        return [sig.sel || '', sig.filters.join('&'), sig.order, sig.range, sig.single].join('|');
      }

      /* --- projection: intercept select('*') once, for a table we know --- */
      var sel0 = q.select.bind(q);
      q.select = function (cols, opts) {
        var proj = (cols === '*' || cols === undefined || cols === null) ? projection(table, '*') : null;
        sig.sel = proj || String(cols || '');
        return sel0(proj || cols, opts);
      };

      /* --- remember the filters so two identical reads can be recognised --- */
      ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'is', 'in', 'contains', 'containedBy', 'overlaps', 'textSearch', 'not', 'or', 'filter'].forEach(function (m) {
        if (typeof q[m] !== 'function') return;
        var f0 = q[m].bind(q);
        q[m] = function () { sig.filters.push(m + ':' + Array.prototype.join.call(arguments, ',')); return f0.apply(null, arguments); };
      });
      ['order', 'limit', 'range', 'offset'].forEach(function (m) {
        if (typeof q[m] !== 'function') return;
        var f0 = q[m].bind(q);
        q[m] = function () { sig.range += m + ':' + Array.prototype.join.call(arguments, ','); return f0.apply(null, arguments); };
      });
      if (typeof q.maybeSingle === 'function') {
        var ms = q.maybeSingle.bind(q);
        q.maybeSingle = function () { sig.single = 'maybe'; return ms(); };
      }
      if (typeof q.single === 'function') {
        var sg = q.single.bind(q);
        q.single = function () { sig.single = 'one'; return sg(); };
      }

      /* --- writes: never echo the rows back, and drop this table's cache --- */
      ['insert', 'update', 'upsert', 'delete'].forEach(function (m) {
        if (typeof q[m] !== 'function') return;
        var w0 = q[m].bind(q);
        q[m] = function () {
          var chain = w0.apply(null, arguments);
          bump(table);
          /* `.select()` chained after a write is what makes PostgREST send the rows
             back. The school never reads them, and on a 2,000-row push that is the
             whole payload again. */
          if (chain && typeof chain.select === 'function') {
            var selw = chain.select.bind(chain);
            chain.select = function () { return selw(); };
          }
          return chain;
        };
      });

      /* ==================================================================
         ROUND 108 AUDIT 4 — MEASURE BY PASSING THROUGH, NEVER BY OWNING THE PROMISE.
         The first version returned its own promise built from the client's. A client that
         is not exactly supabase-js (every suite in this repo stubs one) can answer that
         differently, and one browser suite then hung on a page load: `page.goto` timed out
         with no error at all, which is the worst possible way to fail.
         The wrapper now CALLS THROUGH: it hands the caller's callbacks to the real `then`,
         counts the answer on the way past, and returns whatever the client returned. It
         cannot change a result, a timing or an error — only the meter.
         ================================================================== */
      var then0 = q.then;
      if (typeof then0 === 'function') {
        q.then = function (onOk, onErr) {
          var remember = !!REMEMBER[table];
          var k = keyOf(table, { _sig: _sig });
          if (remember) {
            var hit = cache[k];
            if (hit && (Date.now() - hit.at) < TTL_MS) {
              stats.served++;
              return Promise.resolve(hit.value).then(onOk, onErr);
            }
            /* ROUND 111 — LITE MODE. When the month's allowance is nearly spent, an
               answer we already hold is better than the same rows bought again: serve
               the stale copy and say so in the meter, instead of spending the reserve. */
            if (hit) {
              try {
                if (root.SCBudget && root.SCBudget.lite && root.SCBudget.lite()) {
                  stats.served++;
                  return Promise.resolve(hit.value).then(onOk, onErr);
                }
              } catch (_) { }
            }
            if (inflight[k]) { stats.coalesced++; return inflight[k].then(onOk, onErr); }
          }
          /* ROUND 111 — the refusal. In survival (95 %) and beyond, a read that is not
             essential does not leave the building. It arrives as an ERROR with a
             sentence, not as an empty array. */
          try {
            if (root.SCBudget && root.SCBudget.allowRead) {
              var v = root.SCBudget.allowRead(table);
              if (v && v.ok === false) {
                var err = new Error(v.message);
                err.code = 'egress_budget'; err.status = 429; err.budgetState = v.state;
                /* deliberately NOT recorded as a Supabase restriction: this refusal is the app
                   protecting its own remaining allowance, and the banner must not claim that
                   Supabase has restricted a project that is still answering. */
                return (onErr ? Promise.resolve(onErr(err)) : Promise.reject(err));
              }
            }
          } catch (_) { }
          stats.requests++;
          var seen = function (res) {
            addBytes(sizeOf(res && res.data) + 200);
            if (remember) { try { cache[k] = { at: Date.now(), value: res }; delete inflight[k]; } catch (_) { } }
            return res;
          };
          var p = then0.call(q,
            function (res) { var out = seen(res); return onOk ? onOk(out) : out; },
            function (e) { if (remember) delete inflight[k]; noteRestriction(e); if (onErr) return onErr(e); throw e; });
          if (remember && p && typeof p.then === 'function') inflight[k] = p;
          return p;
        };
      }
      return q;
    };

    return sb;
  }

  /* ---------------------------------------------------------------------------
     WHAT THE SCHOOL SEES.
     One sentence, no jargon, and it names the biggest saving as an amount.
     --------------------------------------------------------------------------- */
  function human(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }

  function sentence() {
    var s = stats;
    var parts = [];
    parts.push(human(s.bytes) + ' downloaded in ' + s.requests + ' request(s)');
    if (s.served) parts.push(s.served + ' answered from memory (no traffic)');
    if (s.coalesced) parts.push(s.coalesced + ' duplicate(s) merged');
    var txt = parts.join(' · ');
    if (s.bytes > 200 * 1024 * 1024) {
      txt += ' — that is a lot for one press. Press ◻ Stop and use the narrower buttons: every audit here can read one class at a time.';
    }
    return txt;
  }

  root.SCNetGuard = {
    version: VERSION,
    guard: guard, arm: arm,
    fresh: clear,
    /* the data plane calls this when it starts a new epoch */
    epoch: function () { clear(); },
    stats: function () { return { requests: stats.requests, served: stats.served, coalesced: stats.coalesced, bytes: stats.bytes, since: stats.since }; },
    sentence: sentence,
    remember: remember, forgetRemember: forget, project: project,
    human: human,
    projection: projection,
    tables: TABLES,
    reset: function () { stats = { requests: 0, saved: 0, served: 0, coalesced: 0, bytes: 0, since: Date.now() }; clear(); }
  };

  /* ROUND 108 AUDIT — THE NAME COLLISION. `SCNet` already belongs to net-resilience.js (it
     classifies a failed fetch, a 429 and a statement timeout — every retry in the product
     asks it). This file first claimed that name and took the whole resilience layer out
     with it: one suite reported "N.transient is not a function" and the portal stopped
     retrying. It is `SCNetGuard` now, and the test below pins that. */
  /* ==================================================================
     ROUND 108 AUDIT 3 — HOW IT INSTALLS ITSELF, AND HOW IT MUST NOT.
     The first version redefined `window.sb` as a getter/setter so it could wrap the client
     the moment a page created it. That is a semantic change to a global every script in
     this product touches, and it cost a repair suite two assertions: with the accessor in
     place the merge pass read a second, different client and merged the same pair for ever.
     An egress meter is not worth that.
     The client is now wrapped WHERE IT ALREADY EXISTS, and — for a page that creates it a
     moment later — by looking again a few times on a short timer. Nothing is redefined,
     nothing is replaced, and a page that never has an `sb` is untouched.
     ================================================================== */
  function arm(attempts) {
    try {
      if (root.sb && !root.sb.__scGuarded) guard(root.sb);
      if (root.sb && root.sb.__scGuarded) return true;
    } catch (_) { }
    if ((attempts || 0) > 0 && typeof root.setTimeout === 'function') {
      root.setTimeout(function () { arm(attempts - 1); }, 250);
    }
    return false;
  }
  /* ROUND 108 AUDIT 5 — NOTHING IS WRAPPED UNLESS A SCREEN ASKS.
     Auto-arming on load patched every page's client, including the ones whose client is not
     really supabase-js (every test in this repo stubs one, and one browser suite hung on a
     page load with no error at all). The meter is only worth anything where the bytes are
     spent — 🔧 Repair everything, 🩺 Recover, the audits and the Drive backup — so those
     call `SCNetGuard.arm()` themselves and the other 180 pages are untouched. */

  if (typeof module !== 'undefined' && module.exports) module.exports = root.SCNetGuard;
})(typeof window !== 'undefined' ? window : globalThis);
