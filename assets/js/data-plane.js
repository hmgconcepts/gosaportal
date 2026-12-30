/* =====================================================================
   SCData — the read plane. ONE way to read a table, fast, and provably.

   WHY THIS FILE EXISTS (round 100, item 2)
   ----------------------------------------
   "Those processes seem endless; they actually take about an hour."

   They did, and this is the arithmetic. Every repair on the report-card page reads
   `report_scores` and `assessment_columns` in full. The reader asked the server for
   one page of 1,000 rows, WAITED for it, asked for the next, waited, and so on — up
   to 210 pages, one after another, each on a school's connection. A table with forty
   thousand marks is forty sequential round trips; two of them (a read, then a verify
   read) is eighty. At a second or two each that is not a slow button, it is an hour.
   And several of those functions read the same table twice in the same minute, so the
   school paid for the same bytes again.

   WHAT CHANGED
   ------------
   · PARALLEL PAGES — four windows are in flight at once, so the same table arrives in
     roughly a quarter of the wall-clock time. The batch is bounded, so a phone is not
     asked to hold a hundred open requests.
   · COUNT FIRST — one tiny `head` query says how many rows there are, so the reader
     asks for exactly the pages that exist instead of discovering the end by asking for
     one page past it.
   · NARROW SELECTS — callers pass the columns they actually use. `select *` on forty
     thousand rows is megabytes of JSON the page then throws away.
   · A RUN CACHE — the same query asked twice inside one run costs nothing the second
     time; a write to a table forgets that table, so nothing is ever answered from a
     stale copy.
   · A DEADLINE AND A RETRY, PER PAGE — a page that stalls is retried once and then
     named ("report_scores page 7 did not answer within 20 s"), so a slow school gets a
     sentence, not a spinner for ever.
   · PROGRESS — rows so far, pages so far, elapsed, and the rate, so every dialog that
     reads can say where it is.

   Nothing here decides what a mark means; it only reads, honestly and quickly, and
   reports what it did. `SCWrite` (safe-write.js) stays the only writer.
   ===================================================================== */
(function (root) {
  'use strict';

  var DEFAULT_PAGE = 1000;      // rows per window
  var DEFAULT_PAR = 4;          // windows in flight
  var DEFAULT_TIMEOUT = 20000;  // per page
  var HARD_MAX = 400000;        // never read more than this in one call

  var epoch = 0;
  /* whoever is on screen — a run dialog, the page's chip — can listen to every read */
  var reporter = null;
  /* ROUND 101 — A READ THAT IS CUT SHORT DOES NOT START AGAIN FROM ZERO.
     The whole-school read is the long one, and a 30 s deadline used to throw away every
     window it had already paid for; the retry re-fetched them all, which is how a school
     could sit in front of the same dialog for an hour. Each window that arrives is kept
     against its query, so the retry asks only for what is missing. */
  var partial = Object.create(null);
  var cache = Object.create(null);
  var stats = { reads: 0, requests: 0, rows: 0, hits: 0, ms: 0, failed: 0, last: null };

  function keyOf(table, opts) {
    return [table, opts.select || '*', JSON.stringify(opts.eq || {}), opts.order || 'id'].join('|');
  }

  function cloneRows(rows) {
    // callers are allowed to annotate a row; the cache keeps its own copy
    var out = new Array(rows.length);
    for (var i = 0; i < rows.length; i++) out[i] = Object.assign({}, rows[i]);
    return out;
  }

  function timeout(p, ms, what) {
    if (!ms) return p;
    return new Promise(function (resolve, reject) {
      var done = false;
      var t = setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error(what + ' did not answer within ' + Math.round(ms / 1000) + ' s'));
      }, ms);
      Promise.resolve(p).then(function (v) { if (!done) { done = true; clearTimeout(t); resolve(v); } },
        function (e) { if (!done) { done = true; clearTimeout(t); reject(e); } });
    });
  }

  function sbOf(db) {
    if (db && typeof db.from === 'function') return db;
    return (root && root.sb && typeof root.sb.from === 'function') ? root.sb : null;
  }

  /* one window of rows: [from, to] inclusive */
  function page(sb, table, opts, from, to) {
    var q = sb.from(table).select(opts.select || '*');
    var eq = opts.eq || {};
    Object.keys(eq).forEach(function (k) {
      var v = eq[k];
      if (v === undefined || v === null) return;
      /* ROUND 101 — an array means `.in(...)`: "every mark in these 22 headings" must be
         one filtered read, not the whole table filtered in the browser */
      if (Array.isArray(v)) { if (v.length && typeof q.in === 'function') q = q.in(k, v); return; }
      q = q.eq(k, v);
    });
    if (opts.ne) Object.keys(opts.ne).forEach(function (k) {
      if (typeof q.neq === 'function') q = q.neq(k, opts.ne[k]);
    });
    try { if (typeof q.order === 'function') q = q.order(opts.order || 'id', { ascending: opts.ascending !== false }); } catch (e) { }
    var req;
    try {
      if (typeof q.range === 'function') req = q.range(from, to);
      else req = q.limit(to - from + 1);
    } catch (e) { req = q.limit(to - from + 1); }
    return Promise.resolve(req).then(function (r) {
      if (r && r.error) throw new Error(table + ': ' + (r.error.message || String(r.error)));
      return (r && r.data) || [];
    });
  }

  function countOf(sb, table, opts) {
    var q;
    try { q = sb.from(table).select('id', { count: 'exact', head: true }); } catch (e) { return Promise.resolve(null); }
    if (!q || typeof q.then !== 'function') return Promise.resolve(null);
    var eq = opts.eq || {};
    try {
      Object.keys(eq).forEach(function (k) {
        var v = eq[k];
        if (v == null) return;
        if (Array.isArray(v)) { if (v.length && typeof q.in === 'function') q = q.in(k, v); return; }
        q = q.eq(k, v);
      });
    } catch (e) { }
    return Promise.resolve(q).then(function (r) {
      if (!r || r.error) return null;
      var n = (typeof r.count === 'number') ? r.count : null;
      return n;
    }, function () { return null; });
  }

  /* ------------------------------------------------------------------
     read(sb, table, opts) -> rows

     opts.select   'id,name,...'          (pass only what you use)
     opts.eq       {term: 'First'}        server-side filter
     opts.order    'id'                   the ordered window needs one
     opts.page     rows per window        default 1000
     opts.par      windows in flight      default 4
     opts.max      hard ceiling           default 400000
     opts.timeout  per window, ms         default 20000
     opts.reuse    use the run cache      default true
     opts.onProgress(evt)                 {rows, pages, total, ms}
     ------------------------------------------------------------------ */
  async function read(db, table, opts) {
    opts = opts || {};
    var sb = sbOf(db);
    if (!sb) throw new Error('Database not configured.');
    var pageSize = Math.max(50, Number(opts.page) || DEFAULT_PAGE);
    var par = Math.max(1, Math.min(8, Number(opts.par) || DEFAULT_PAR));
    var max = Math.min(HARD_MAX, Math.max(pageSize, Number(opts.max) || HARD_MAX));
    var t0 = Date.now();
    var ck = keyOf(table, opts) + '|' + pageSize + '|' + max;
    var part = partial[ck] || (partial[ck] = { pages: Object.create(null) });

    if (opts.reuse !== false && cache[ck] && cache[ck].epoch === epoch) {
      stats.hits++;
      var hit = cloneRows(cache[ck].rows);
      if (opts.onProgress) { try { opts.onProgress({ rows: hit.length, pages: 0, total: hit.length, ms: 0, cached: true }); } catch (e) { } }
      stats.last = { table: table, rows: hit.length, requests: 0, ms: 0, cached: true };
      return hit;
    }

    var total = await countOf(sb, table, opts);
    if (total != null && total > max) total = max;
    var want = (total == null) ? null : total;
    var rows = [];
    var pagesDone = 0, requests = 0;

    function report() {
      var evt = { table: table, rows: rows.length, pages: pagesDone, total: want, ms: Date.now() - t0,
        rate: rows.length ? Math.round(rows.length / Math.max(0.001, (Date.now() - t0) / 1000)) : 0 };
      try { if (opts.onProgress) opts.onProgress(evt); } catch (e) { }
      try { if (reporter) reporter(evt); } catch (e) { }
    }

    async function one(from, to) {
      if (part.pages[from]) { pagesDone++; return part.pages[from]; }
      var attempt = 0;
      for (;;) {
        attempt++;
        requests++;
        try {
          var got = await timeout(page(sb, table, opts, from, to), opts.timeout || DEFAULT_TIMEOUT,
            table + ' page ' + (Math.floor(from / pageSize) + 1));
          pagesDone++;
          part.pages[from] = got;
          return got;
        } catch (e) {
          if (attempt >= 2) throw e;
        }
      }
    }

    if (want != null) {
      // exactly the windows that exist, four at a time
      var starts = [];
      for (var f = 0; f < want; f += pageSize) starts.push(f);
      if (!starts.length) { stats.last = { table: table, rows: 0, requests: requests, ms: Date.now() - t0 }; return []; }
      var i = 0;
      async function worker() {
        for (;;) {
          var idx = i++;
          if (idx >= starts.length) return;
          var from = starts[idx];
          var got = await one(from, Math.min(from + pageSize - 1, max - 1));
          for (var k = 0; k < got.length; k++) rows.push(got[k]);
          report();
        }
      }
      var pool = [];
      for (var w = 0; w < Math.min(par, starts.length); w++) pool.push(worker());
      await Promise.all(pool);
    } else {
      // the server would not tell us how many rows: walk until a short window
      var f2 = 0, guard = 0;
      for (;;) {
        if (guard++ > Math.ceil(max / pageSize) + 2) break;
        var got2 = await one(f2, Math.min(f2 + pageSize - 1, max - 1));
        for (var k2 = 0; k2 < got2.length; k2++) rows.push(got2[k2]);
        report();
        if (got2.length < pageSize) break;
        f2 += pageSize;
      }
    }

    /* the server does not promise an order we control page by page when the table has
       duplicate ids; sort defensively so a caller that pages itself gets stable rows */
    if (rows.length > 1) {
      try { rows.sort(function (a, b) { return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0; }); } catch (e) { }
    }

    var ms = Date.now() - t0;
    stats.reads++; stats.requests += requests; stats.rows += rows.length; stats.ms += ms;
    stats.last = { table: table, rows: rows.length, requests: requests, ms: ms, total: want, cached: false };
    if (opts.reuse !== false) cache[ck] = { epoch: epoch, rows: cloneRows(rows) };
    delete partial[ck];
    report();
    return rows;
  }

  /* count without reading — for "how many are there?" answers */
  async function count(db, table, opts) {
    var sb = sbOf(db);
    if (!sb) return null;
    return countOf(sb, table, opts || {});
  }

  /* a write happened: this table's cached copy is no longer the truth */
  function forget(table) {
    Object.keys(cache).forEach(function (k) { if (!table || k.indexOf(table + '|') === 0) delete cache[k]; });
    Object.keys(partial).forEach(function (k) { if (!table || k.indexOf(table + '|') === 0) delete partial[k]; });
  }

  /* a new Load / Build: nothing may be answered from the previous one */
  function newEpoch() {
    epoch++; cache = Object.create(null); partial = Object.create(null);
    /* ROUND 108 — one epoch, one cache. The network guard keeps its own copy of every
       answered read (that is what stops nine passes downloading the same 21,586 rows
       nine times); a new epoch must clear BOTH, or a repair would read its own stale
       copy through the other door. */
    try { if (root.SCNetGuard && root.SCNetGuard.fresh) root.SCNet.fresh(); } catch (_) { }
  }

  function counters() { return Object.assign({}, stats, { epoch: epoch, cachedKeys: Object.keys(cache).length }); }

  /* a sentence for a report: "read 5,752 mark(s) in 6 request(s) in 1.2 s" */
  function sentence(evt) {
    evt = evt || stats.last || {};
    var n = function (v) { return Number(v || 0).toLocaleString(); };
    if (evt.cached) return n(evt.rows) + ' row(s) — already read a moment ago, no request needed';
    return n(evt.rows) + ' row(s) in ' + n(evt.requests) + ' request(s) in ' + ((evt.ms || 0) / 1000).toFixed(1) + ' s';
  }

  /* a run dialog registers itself here so that EVERY read announces itself, without
     every calling function having to thread a callback through */
  function setReporter(fn) { reporter = (typeof fn === 'function') ? fn : null; }

  function pending() { var n = 0; Object.keys(partial).forEach(function (k) { n += Object.keys(partial[k].pages).length; }); return n; }

  root.SCData = { read: read, setReporter: setReporter, pending: pending, count: count, forget: forget, newEpoch: newEpoch, stats: counters, sentence: sentence, DEFAULT_PAGE: DEFAULT_PAGE, DEFAULT_PAR: DEFAULT_PAR };
})(typeof window !== 'undefined' ? window : globalThis);
