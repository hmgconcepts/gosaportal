/* ============================================================================
   column-scope.js — WHO OWNS THE ADMIN'S REPORT-CARD COLUMNS (V12.94, round 56)

   THE BUG THIS FILE EXISTS TO KILL
   The admin designs ONE report card for the school. Every class renders it.
   But every page that read `assessment_columns` asked the database for
   `class = <the class on screen>`:

       .eq('class', this.ctx.class)          (report-card score grid)
       .eq('class', c.class)                 (score audit / generation)
       .eq('class', cls)                     (CBT column picker)

   A column designed school-wide (`class = '*'`) or on another class was therefore
   NEVER returned. The grid showed no such column, so the tutor could not type into
   it and a mark pushed into it appeared nowhere — "the popup said success but the
   report card shows nothing". The push itself had the mirror-image bug (fixed in
   round 54/55 on the server).

   THE RULE (identical on the server and here)
     1. the column for THIS class,
     2. else the school-wide column (`'*'` or an empty class),
     3. else the same heading on any class.
   A mark still carries its own class, so nothing ever mixes two classes.

   Pure functions, no DOM, no network: testable in Node (tools/verification/t95).
   ========================================================================== */
(function (root) {
  'use strict';

  function norm(x) {
    return String(x == null ? '' : x).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function sameText(a, b) { return norm(a) === norm(b); }

  /* ============================================================================
     ROUND 84 (V13.8) — "1st Term" IS "First Term". THIS FUNCTION SAID IT WAS NOT.
     ----------------------------------------------------------------------------
     The comment here used to promise tolerance and deliver case-folding only. Every
     page that reads the admin's columns goes through THIS function — the score grid,
     the assignment push, the CBT column picker, the attendance pipe — so a column
     stamped by the page that created it ("1st Term · 2026-2027") was invisible to a
     page set to "First Term · 2026/2027". The push then wrote nothing (or created a
     second container), the grid showed an empty table, and the card had nothing to
     print. A term is identified by its ORDINAL and a session by its YEARS; the
     spelling in between is noise.
     ============================================================================ */
  function periodKey(v) {
    var s = norm(v);
    var n = 0;
    if (/(^|\s)(first|1st|1|one)(\s|$)/.test(s)) n = 1;
    else if (/(^|\s)(second|2nd|2|two)(\s|$)/.test(s)) n = 2;
    else if (/(^|\s)(third|3rd|3|three)(\s|$)/.test(s)) n = 3;
    var years = (s.match(/\d{4}/g) || []).join('/');
    return { n: n, years: years, raw: s };
  }
  function periodSame(a, b) {
    var A = periodKey(a), B = periodKey(b);
    if (!A.raw || !B.raw) return true;          /* blank = unknown = matches */
    if (A.raw === B.raw) return true;
    if (A.n && B.n && A.n !== B.n) return false;     /* a different term is different */
    if (A.years && B.years && A.years !== B.years) return false; /* so is a different session */
    return true;                                 /* same term, same session, different spelling */
  }
  function periodOk(col, ctx) {
    if (!periodSame(col && col.term, ctx && ctx.term)) return false;
    if (!periodSame(col && col.session, ctx && ctx.session)) return false;
    return true;
  }

  /* 0 = this class, 1 = school-wide, 2 = another class, 3 = no class at all
     (treated like school-wide, it is the legacy spelling of it). */
  function classRank(col, ctx) {
    var c = norm(col && col.class);
    if (!c || c === '*' || c === 'all classes' || c === 'all') return 1;
    if (sameText(c, ctx && ctx.class)) return 0;
    return 2;
  }

  /* 0 = the subject on screen, 1 = school-wide ('*' / empty), 2 = another subject */
  function subjectRank(col, ctx) {
    var s = norm(col && col.subject);
    if (!s || s === '*' || s === 'all subjects') return 1;
    if (sameText(s, ctx && ctx.subject)) return 0;
    return 2;
  }

  function headingKey(col) { return norm(col && col.name); }

  /* ============================================================================
     ROUND 90 (V14.5) — TWO COLUMNS THE SCHOOL SEES AS ONE.
     ----------------------------------------------------------------------------
     "When I load JSS 1, C/A 1 appears TWICE — one filled, one blank — and C/A 2
      does not appear at all."  (items 6, 7, 9, 10 of the round-90 report)

     `pick()` folded a heading by NAME **and SUBJECT**:

         headingKey(c) + '|' + norm(c.subject)

     so the school-wide `C/A 1` (`subject = '*'`) and the Mathematics `C/A 1`
     (`subject = 'Mathematics'`) were two different headings and BOTH were handed
     to the grid — one carrying the marks, one blank. And a heading that existed
     only on another class was filtered out (`classRank === 2`), so the admin's
     `C/A 2` was not merely empty on the screen, it was invisible.

     A report card prints ONE heading per meaning per subject, and the admin
     designs it once for the school. So a heading is identified by its MEANING
     (`SCCanon.roleOf`: ca1, ca2, assignment, cbt, exam, attendance) and NOT by
     the subject a copy of it happens to carry. Non-role headings the school
     invents itself (`Project work`, `Midterm`) keep their subject in the key, so
     two genuinely different columns are still two columns.
     ========================================================================== */
  function headingIdentity(col) {
    var C = root.SCCanon;
    var role = '';
    try { role = (C && C.roleOf) ? (C.roleOf(col && col.name) || '') : ''; } catch (_) { role = ''; }
    if (role) return 'r:' + role;
    return 'n:' + norm(col && col.name);
  }

  /**
   * fold(columns, ctx, opts) — ONE ROW PER HEADING THE SCHOOL SEES.
   *   returns { columns:[keeper…], copies:{ <keeperId>: [every row of that heading] } }
   * The keeper is chosen so the screen shows (and writes into) the row that
   * belongs to this class and this subject first, then the school-wide row, then
   * any copy; an admin-designed row beats one the software created; the bigger
   * maximum wins last. Nothing is deleted here — the copies are named.
   */
  function fold(columns, ctx, opts) {
    opts = opts || {}; ctx = ctx || {};
    var rows = (columns || []).filter(function (c) {
      if (!c) return false;
      if (opts.strictPeriod !== false && !periodOk(c, ctx)) return false;
      var sr = subjectRank(c, ctx);
      if (sr === 2 && !opts.keepOtherSubjects && headingIdentity(c).indexOf('r:') !== 0) return false;
      if (!opts.allowOtherClass && classRank(c, ctx) === 2) return false;
      return true;
    });
    var groups = Object.create(null), order = [];
    rows.forEach(function (c) {
      var k = headingIdentity(c);
      if (!groups[k]) { groups[k] = []; order.push(k); }
      groups[k].push(c);
    });
    var srcRank = function (c) {
      var src = norm(c && c.source);
      return (!src || src === 'manual' || src === 'admin' || src === 'template' || src === 'design') ? 0 : 1;
    };
    /* fullness: how many marks each row already carries. When the caller knows
       (the score grid does), the row that holds the marks is the one the school
       sees — otherwise the screen would show an empty copy beside a full one,
       which is exactly item 7 of the round-90 report. */
    var full = opts.fullness || null;
    var nFull = function (c) { return full ? Number(full[String(c.id)] || 0) : 0; };
    var columns = [], copies = {};
    order.forEach(function (k) {
      var list = groups[k].slice().sort(function (a, b) {
        return (classRank(a, ctx) - classRank(b, ctx))
          || (subjectRank(a, ctx) - subjectRank(b, ctx))
          || (srcRank(a) - srcRank(b))
          || (nFull(b) - nFull(a))
          || (Number(b.max_mark || 0) - Number(a.max_mark || 0))
          || String(a.id).localeCompare(String(b.id));
      });
      var keeper = list[0];
      if (list.length > 1) {
        /* the row the CALLER writes into is the first — mark it, never guess later */
        keeper = Object.assign({}, keeper);
      }
      copies[String(keeper.id)] = list;
      columns.push(keeper);
    });
    /* keep the sheet's own order: the subject's own columns, then the school's */
    columns.sort(function (a, b) {
      var sa = subjectRank(a, ctx), sb = subjectRank(b, ctx);
      if (sa !== sb) return sa - sb;
      var pa = Number(a.position == null ? 9999 : a.position);
      var pb = Number(b.position == null ? 9999 : b.position);
      if (pa !== pb) return pa - pb;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
    return { columns: columns, copies: copies };
  }

  /**
   * pick(allColumns, ctx, opts)
   *   allColumns : rows from assessment_columns (any class/term/session)
   *   ctx        : { class, subject, term, session }
   *   opts.strictPeriod (default true)  — drop columns from another term/session
   *   opts.keepOtherSubjects (default false) — keep other subjects' columns
   *
   * Returns ONE row per heading: the best-ranked one, ordering the subject's own
   * columns before the school-wide ones, then by position, then by name.
   */
  function pick(allColumns, ctx, opts) {
    opts = opts || {};
    var rows = (allColumns || []).filter(function (c) {
      if (!c) return false;
      if (opts.strictPeriod !== false && !periodOk(c, ctx)) return false;
      var sr = subjectRank(c, ctx);
      if (sr === 1 && !opts.keepOtherSubjects) { /* school-wide is always kept */ }
      else if (sr === 2 && !opts.keepOtherSubjects) return false;
      /* ROUND 84 — ANOTHER CLASS'S COLUMN IS NOT THIS CLASS'S COLUMN.
         Rule 3 ("else the same heading on any class") made the grid offer SSS 2's
         CBT column to a JSS 1 tutor: the mark was typed or pushed into a container
         that belongs to another class, and only that class's sheet showed it — the
         school's exact report. A display caller that genuinely wants the fallback
         passes `allowOtherClass`; a write never does. */
      if (!opts.allowOtherClass && classRank(c, ctx) === 2) return false;
      return true;
    });
    /* ROUND 90 — ONE ROW PER MEANING. `fold` decides; `pick` returns the rows. */
    var res = fold(rows, ctx, { allowOtherClass: !!opts.allowOtherClass, keepOtherSubjects: !!opts.keepOtherSubjects, strictPeriod: false });
    pick.lastCopies = res.copies;
    return res.columns;
  }

  /* ============================================================================
     ROUND 84 — A MARK IS WRITTEN INTO THIS CLASS'S COLUMN OR THE SCHOOL-WIDE ONE.
     NOT INTO ANOTHER CLASS'S.
     ----------------------------------------------------------------------------
     `pick()` deliberately falls back to "the same heading on any class" so a sheet
     can still DISPLAY a mark that was filed oddly. Used for a WRITE that fallback is
     a bug: a push that does not know the class writes every class's C/A 2 into the
     one container that happens to sort first — which is exactly the school's report,
     "only C/A 2 for SSS 3 and CBT exam for SSS 2 are reflecting". `writeTarget()`
     has two rules and a refusal:

        1. the column for THIS class (tolerant spelling),
        2. else the school-wide column ('*' or blank),
        3. else NULL — the caller must say "the admin has not made this heading for
           this class" instead of filing the mark somewhere it does not belong.
     ============================================================================ */
  function writeTarget(allColumns, ctx) {
    var rows = (allColumns || []).filter(function (c) {
      if (!c) return false;
      if (!periodOk(c, ctx)) return false;
      var sr = subjectRank(c, ctx);
      return sr === 0 || sr === 1;            /* this subject, or school-wide */
    });
    if (!rows.length) return null;
    var own = rows.filter(function (c) { return classRank(c, ctx) === 0; });
    var any = rows.filter(function (c) { return classRank(c, ctx) === 1; });
    var list = own.length ? own : any;
    if (!list.length) return null;            /* only another class's column exists */
    list.sort(function (a, b) {
      return (Number(a.position == null ? 9999 : a.position) - Number(b.position == null ? 9999 : b.position))
        || String(a.name || '').localeCompare(String(b.name || ''));
    });
    return list[0];
  }

  /** Why a column is on this sheet — used for the badge the tutor sees. */
  function scopeOf(col, ctx) {
    var cr = classRank(col, ctx);
    if (cr === 0) return 'class';
    if (cr === 1) return 'school';
    return 'other-class';
  }

  /* ==================================================================
     ROUND 87 (V14.1) — THE COLUMN TABLE WAS READ THROUGH A CEILING.
     ------------------------------------------------------------------
     "Each class shows a different set of columns under School-wide assessment
      columns; some classes have one, another two, another three."

     Every read of `assessment_columns` on the card's path was a single request
     with a ceiling — `.limit(4000)` on the sheet, `.limit(2000)` on the push
     lookup, `.limit(5000)` in the audits — and the engine sorted by `position`,
     which is 0 for almost every column: PostgREST returned an ARBITRARY prefix
     of the table. So one page got JSS 3's Paper Exam column and the next page did
     not, which is exactly "the paper exam and C/A 1 of other classes do not
     reflect" and "each class has a different set of columns". `readAll` asks for
     an ORDERED window and keeps asking until the table is exhausted.
     ================================================================== */
  function readAll(db, opts) {
    opts = opts || {};
    var sb = db || (typeof window !== 'undefined' ? window.sb : null);
    if (!sb) return Promise.resolve([]);
    /* ROUND 100 (item 2) — ONE READER, IN PARALLEL.
       The loop below asks for one window, waits for it, then asks for the next. On a
       school with 40,000 marks that is forty sequential round trips per call, and
       several repairs call it more than once. The data plane asks for four windows at
       a time, sizes the read with a count first, caches the answer for the rest of the
       run, and reports progress. The loop stays underneath as the fallback for a
       client that cannot page. */
    if (root.SCData && typeof root.SCData.read === 'function') {
      var _o = { select: opts.select || '*', order: opts.order || 'id', eq: opts.eq || null,
        page: opts.page || 1000, max: opts.cap || 400000, onProgress: opts.onProgress || null,
        reuse: opts.reuse !== false };
      return root.SCData.read(sb, opts.table || 'assessment_columns', _o).catch(function () {
        return _readAllSequential(sb, opts);
      });
    }
    return _readAllSequential(sb, opts);
  }

  function _readAllSequential(sb, opts) {
    opts = opts || {};
    var sel = opts.select || '*';
    var page = Math.max(200, Number(opts.page) || 1000);
    var cap = Math.max(page, Number(opts.cap) || 200000);
    var order = opts.order || 'id';
    var out = [], from = 0, ranged = false, guard = 0;
    function step() {
      if (guard++ > Math.ceil(cap / page) + 2) return Promise.resolve(out);
      var q;
      try {
        q = sb.from(opts.table || 'assessment_columns').select(sel);
        if (opts.eq) Object.keys(opts.eq).forEach(function (k) { q = q.eq(k, opts.eq[k]); });
        if (typeof q.order === 'function') q = q.order(order, { ascending: true });
      } catch (e) { return Promise.resolve(out); }
      var req;
      try {
        req = (typeof q.range === 'function' && (ranged || from === 0))
          ? q.range(from, from + page - 1) : q.limit(cap);
      } catch (e) { req = q.limit(cap); }
      return Promise.resolve(req).then(function (r) {
        var rows = (r && r.data) || [];
        if (!rows.length) return out;
        out = out.concat(rows);
        if (out.length >= cap) return out;
        var canPage = (typeof q.range === 'function');
        if (!canPage || rows.length < page) return out;
        ranged = true; from += page;
        return step();
      }, function () { return out; });
    }
    return step();
  }

  /* ==================================================================
     ROUND 87 — ONE TEMPLATE FOR THE WHOLE SCHOOL.
     ------------------------------------------------------------------
     The school's rule is "each class has the same columns". This plans the
     repair: take the union of every heading of the period (by heading name and
     subject, with the school's own maximum — an admin column beats a leftover,
     a school-wide beats a class copy), and say which (class × heading) pairs are
     missing. Pure: it plans, it changes nothing.
     ================================================================== */
  /* ============================================================================
     ROUND 90 (item 1) — THE CEILING, ONE LAST TIME.
     ----------------------------------------------------------------------------
     `readAll` was written in round 87 because a single request with a ceiling
     returns an ARBITRARY prefix of `assessment_columns`. Twenty call sites on the
     report-card and attendance pages still asked for `.order('id').limit(4000)`.
     Ordered, that is no longer random — it is a hard stop at 4,000 rows, and a
     school with more headings than that silently loses the rest on those screens.
     `all()` is the shape those call sites already expect (`{ data, error }`) and it
     pages the table properly, so the fix is one word per site and no new behaviour.
     ========================================================================== */
  function all(db, opts) {
    opts = opts || {};
    return readAll(db, { select: opts.select || '*', page: opts.page || 1000 }).then(
      function (rows) { return { data: rows || [], error: null }; },
      function (e) { return { data: [], error: e }; });
  }

  function planUniformHeadings(columns, ctx) {
    ctx = ctx || {};
    var classes = (ctx.classes || []).filter(Boolean);
    var rows = (columns || []).filter(function (c) { return c && periodOk(c, ctx); });
    var keyOf = function (c) { return norm(headingOf(c)) + '|' + (String(c.subject || '').trim() === '*' ? '*' : norm(c.subject)); };
    var best = Object.create(null), order = [];
    rows.forEach(function (c) {
      var k = keyOf(c);
      var src = String(c.source || '').trim().toLowerCase();
      var admin = (!src || src === 'manual' || src === 'admin' || src === 'template' || src === 'design') ? 0 : 1;
      var wide = classRank(c, { class: ctx.class || '' }) === 1 ? 0 : 1;
      var score = admin * 10 + wide;
      if (!best[k] || score < best[k].score) { best[k] = { score: score, col: c }; order.push(k); }
    });
    /* ROUND 87 — a heading the school's own record holds but NO class owns yet
       (the classic case: C/A 1 exists in `results`, no class has the column) is
       part of the template too. `ctx.ensure` names them; `ctx.ensureMax` gives
       their maxima. They are added to the union and therefore to every class. */
    (ctx.ensure || []).forEach(function (e, i) {
      var nm = String((e && e.name) || e || '').trim();
      if (!nm) return;
      var k = norm(nm) + '|*';
      if (best[k]) return;
      best[k] = { score: 99, col: { name: nm, subject: '*', max_mark: (e && e.max_mark != null ? e.max_mark : ((ctx.ensureMax || {})[nm] != null ? ctx.ensureMax[nm] : 10)),
        position: 100 + i, source: 'restored' } };
      order.push(k);
    });
    var headings = order.map(function (k) {
      var c = best[k].col;
      return { key: k, name: String(c.name || '').trim(), subject: String(c.subject || '').trim() || '*', max_mark: c.max_mark, position: Number(c.position || 0), source: c.source || '' };
    }).sort(function (a, b) { return (a.position - b.position) || String(a.name).localeCompare(b.name); });
    var have = Object.create(null);
    var isWide = function (c) {
      var v = String(c && c.class == null ? '' : (c && c.class)).trim().toLowerCase();
      return !v || v === '*' || v === 'all' || v === 'all classes' || v === 'school';
    };
    rows.forEach(function (c) {
      /* a school-wide column already serves EVERY class — it is not "missing" */
      if (isWide(c)) classes.forEach(function (cls) { have[norm(cls) + '#' + keyOf(c)] = true; });
      else have[norm(c.class) + '#' + keyOf(c)] = true;
    });
    var missing = [];
    classes.forEach(function (cls) {
      headings.forEach(function (h) {
        if (!have[norm(cls) + '#' + h.key]) missing.push({ class: cls, name: h.name, subject: h.subject, max_mark: h.max_mark, position: h.position });
      });
    });
    var perClass = {};
    classes.forEach(function (cls) {
      perClass[cls] = headings.filter(function (h) { return have[norm(cls) + '#' + h.key]; }).length;
    });
    return { headings: headings, classes: classes.slice(), missing: missing, perClass: perClass,
      uniform: missing.length === 0, message: headings.length
        ? (missing.length ? missing.length + ' heading(s) missing across ' + classes.length + ' class(es).'
            : 'Every class already carries all ' + headings.length + ' heading(s).')
        : 'No column exists for this period yet.' };
  }

  function headingOf(c) { return String((c && c.name) || '').trim(); }

  var api = { pick: pick, fold: fold, all: all, headingIdentity: headingIdentity, scopeOf: scopeOf, classRank: classRank, subjectRank: subjectRank, periodOk: periodOk,
    periodSame: periodSame, periodKey: periodKey, writeTarget: writeTarget, norm: norm, sameText: sameText,
    readAll: readAll, planUniformHeadings: planUniformHeadings };
  root.SCCols = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
