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

  /* A period matches when both are blank, or when term AND session agree
     tolerantly ("Third Term" / "third  term" / "3rd Term" are the same term to a
     human; we only fold case, punctuation and spacing, never guess synonyms). */
  function periodOk(col, ctx) {
    var ct = norm(col && col.term), cs = norm(col && col.session);
    var qt = norm(ctx && ctx.term), qs = norm(ctx && ctx.session);
    if (qt && ct && ct !== qt) return false;
    if (qs && cs && cs !== qs) return false;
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
      return true;
    });
    var best = Object.create(null), order = [];
    rows.forEach(function (c) {
      var k = headingKey(c) + '|' + norm(c.subject);
      var cr = classRank(c, ctx);
      var cur = best[k];
      if (!cur) { best[k] = c; best['$r' + k] = cr; order.push(k); return; }
      var curR = best['$r' + k];
      /* exact class beats school-wide beats another class; on a tie keep the
         earlier position so the sheet's order is stable */
      if (cr < curR) { best[k] = c; best['$r' + k] = cr; }
    });
    var out = order.map(function (k) { return best[k]; });
    out.sort(function (a, b) {
      var sa = subjectRank(a, ctx), sb = subjectRank(b, ctx);
      if (sa !== sb) return sa - sb;
      var pa = Number(a.position == null ? 9999 : a.position);
      var pb = Number(b.position == null ? 9999 : b.position);
      if (pa !== pb) return pa - pb;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
    return out;
  }

  /** Why a column is on this sheet — used for the badge the tutor sees. */
  function scopeOf(col, ctx) {
    var cr = classRank(col, ctx);
    if (cr === 0) return 'class';
    if (cr === 1) return 'school';
    return 'other-class';
  }

  var api = { pick: pick, scopeOf: scopeOf, classRank: classRank, subjectRank: subjectRank, periodOk: periodOk, norm: norm, sameText: sameText };
  root.SCCols = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
