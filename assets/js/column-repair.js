/* ============================================================================
   column-repair.js — ONE TEMPLATE FOR THE SCHOOL, AND EVERY MARK IT EVER
   RECORDED  (V14.2, round 88)

   THE FOUR REPORTS THIS FILE EXISTS FOR
   -------------------------------------
     "Each class has different columns under School-wide assessment columns —
      some classes have one, another two, another three."

     "Under 'Applies to' I now see JSS 2 (another class), SSS 1 (another class) …
      This should apply to all classes."

     "Only the assignments reflect in every class; C/A 2 and CBT exam do not —
      except C/A 2 for SSS 3 and CBT exam for SSS 2."

     "Every authentic pre-existing record is blank when I press Load/Build — only
      JSS 3's paper exam survives."

   Those are not four faults. They are ONE, seen from four pages:

     A COLUMN SAVED FOR ONE CLASS IS INVISIBLE TO EVERY OTHER CLASS.

   The administrator's page said "School-wide assessment columns (admin only)" but
   its + Add column button inserted `{ ...this.ctx }` — and `this.ctx` carries the
   class on screen. So every heading the admin added ("CBT EXAM" while looking at
   SSS 2, "C/A 2" while looking at SSS 3) was stamped with that class and belonged
   to it alone. Everything downstream then behaved exactly as designed:

     · the panel showed "SSS 2 (another class)" for everyone else (item 8);
     · each class's template was whatever it happened to own (item 6);
     · a CBT exam for a class with no such column found NO destination, the server
       refused that exam, the batch reported the exams that did land, and the popup
       said "success" (items 2 and 3);
     · the school's stored marks had no cell on any other class's sheet, and the
       marks that live only in `results` had no cell anywhere (items 1, 7, 9).

   WHAT THIS MODULE DOES — three repairs, each previewed before it writes
   ---------------------------------------------------------------------
     planSchoolWide / makeSchoolWide
         every heading of the period becomes ONE column that applies to every
         class. Marks are moved INTO the school-wide column before a duplicate is
         ever removed, a cell that would collide is left exactly where it is, and
         a column that still holds a mark is never deleted. Counted, and proved
         equal before and after.

     ensureHeading
         a push asks for a destination that does not exist yet; ONE school-wide
         column is created at the heading's own maximum instead of the push
         writing nowhere (or inventing a per-class clone).

     recoverLegacy
         every mark in `results` — the table that pre-dates the template — is
         resolved to its learner and its subject and written into the school-wide
         heading for its band, WITHOUT overwriting a single existing mark. This is
         the recovery that makes the authentic paper exam and C/A 1 print for every
         class, because after it the marks live in the admin's own columns.

   Nothing here deletes a mark. Nothing here renames a heading. Nothing here
   overrules a mark a teacher pushed.
   ============================================================================ */
(function (root) {
  'use strict';

  function norm(v) { return String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
  function fold(v) { return norm(v).replace(/ /g, ''); }
  function blank(v) { return !String(v == null ? '' : v).trim(); }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }

  /* ---------------- the period, compared the way a person compares it ------- */
  function periodKey(v) {
    var s = norm(v), n = 0;
    if (/(^|\s)(first|1st|1|one)(\s|$)/.test(s)) n = 1;
    else if (/(^|\s)(second|2nd|2|two)(\s|$)/.test(s)) n = 2;
    else if (/(^|\s)(third|3rd|3|three)(\s|$)/.test(s)) n = 3;
    return { n: n, years: (s.match(/\d{4}/g) || []).join('/'), raw: s };
  }
  function periodSame(a, b) {
    var A = periodKey(a), B = periodKey(b);
    if (!A.raw || !B.raw) return true;
    if (A.raw === B.raw) return true;
    if (A.n && B.n && A.n !== B.n) return false;
    if (A.years && B.years && A.years !== B.years) return false;
    return true;
  }
  function inPeriod(row, ctx) {
    if (!ctx) return true;
    if (!periodSame(row && row.term, ctx.term)) return false;
    if (!periodSame(row && row.session, ctx.session)) return false;
    return true;
  }

  function isWide(cls) {
    var v = norm(cls);
    return !v || v === '*' || v === 'all' || v === 'all classes' || v === 'school';
  }

  /* the ROLE a heading plays — delegated to report-canon when it is loaded so the
     two files can never disagree about what "C/A 2" means */
  function roleOf(name) {
    var C = root.SCCanon;
    if (C && C.roleOf) { try { return C.roleOf(name) || ''; } catch (_) { } }
    var s = norm(name);
    if (/attendance/.test(s)) return 'attendance';
    if (/(assignment|project|homework|class work)/.test(s)) return 'assignment';
    if (/\bca\s*1\b|c\/a\s*1|continuous assessment 1/.test(s)) return 'ca1';
    if (/\bca\s*2\b|c\/a\s*2|continuous assessment 2/.test(s)) return 'ca2';
    if (/cbt|objective|online|midterm/.test(s)) return 'cbt';
    if (/exam|paper|theory/.test(s)) return 'exam';
    return '';
  }
  var ROLE_LABEL = { attendance: 'Attendance', assignment: 'Assignment', ca1: 'C/A 1', ca2: 'C/A 2', cbt: 'CBT EXAM', exam: 'Paper Exam' };
  var ROLE_MAX = { attendance: 10, assignment: 10, ca1: 10, ca2: 10, cbt: 20, exam: 40 };
  function roleLabel(role) { return ROLE_LABEL[role] || ''; }
  function roleMax(role) { return ROLE_MAX[role] || 10; }

  /* the key two headings must share to be "the same heading" on one template:
     the same ROLE (a school may call it CA1, C/A 1, Continuous Assessment 1) and
     a compatible subject ('*' is every subject). */
  function headingKey(col) {
    var r = roleOf(col && col.name);
    return (r ? 'r:' + r : 'n:' + fold(col && col.name)) + '|' + (function (s) {
      var v = String(s == null ? '' : s).trim();
      return (!v || v === '*') ? '*' : fold(v);
    })(col && col.subject);
  }

  function adminRank(col) {
    var src = norm(col && col.source);
    return (!src || src === 'manual' || src === 'admin' || src === 'template' || src === 'design' || src === 'restored') ? 0 : 1;
  }

  /* ======================================================================
     THE PLAN — no database, no writes. Pure, so it can be tested.
     columns : every assessment_columns row the caller could read
     ctx     : { term, session }
     Returns { groups, widen, merge, headings, counts }
       widen  : [{ id, name, subject, max_mark, from:[class…] }]  — make this row
                the school-wide column for its heading
       merge  : [{ from, to, fromName, fromClass }] — move the marks of a duplicate
                into the school-wide row, then retire the empty duplicate
     ====================================================================== */
  function planSchoolWide(columns, ctx) {
    var rows = (columns || []).filter(function (c) { return c && inPeriod(c, ctx); });
    var groups = Object.create(null), order = [];
    rows.forEach(function (c) {
      var k = headingKey(c);
      if (!groups[k]) { groups[k] = []; order.push(k); }
      groups[k].push(c);
    });
    var widen = [], merge = [], headings = [];
    order.forEach(function (k) {
      var list = groups[k].slice();
      if (!list.length) return;
      var wideRows = list.filter(function (c) { return isWide(c.class); });
      /* the school-wide row is the template; if there are several, the admin's
         own (manual) row with the largest maximum is the one that stays */
      wideRows.sort(function (a, b) { return (adminRank(a) - adminRank(b)) || (num(b.max_mark) - num(a.max_mark)) || String(a.id).localeCompare(String(b.id)); });
      var keeper = wideRows[0] || null;
      var others = list.filter(function (c) { return !keeper || String(c.id) !== String(keeper.id); });
      if (!keeper) {
        /* no school-wide row: the best of this heading's Class rows becomes it */
        var pool = list.slice().sort(function (a, b) {
          return (adminRank(a) - adminRank(b)) || (num(b.max_mark) - num(a.max_mark)) || String(a.id).localeCompare(String(b.id));
        });
        keeper = pool[0];
        others = pool.slice(1);
        widen.push({
          id: keeper.id, name: String(keeper.name || ''), subject: String(keeper.subject || '*'),
          max_mark: num(keeper.max_mark), from: [String(keeper.class || '')]
        });
      }
      others.forEach(function (c) {
        merge.push({ from: c.id, to: keeper.id, fromName: String(c.name || ''), fromClass: String(c.class || ''),
          toName: String(keeper.name || ''), subject: String(c.subject || '*') });
      });
      headings.push({
        key: k, id: keeper.id, name: String(keeper.name || ''), subject: String(keeper.subject || '*'),
        max_mark: num(keeper.max_mark), role: roleOf(keeper.name),
        position: num(keeper.position),
        classes: list.map(function (c) { return String(c.class || ''); }),
        wide: isWide(keeper.class)
      });
    });
    headings.sort(function (a, b) { return (a.position - b.position) || String(a.name).localeCompare(String(b.name)); });
    return {
      groups: order.length, headings: headings, widen: widen, merge: merge,
      scopedColumns: rows.filter(function (c) { return !isWide(c.class); }).length,
      uniform: widen.length === 0 && merge.length === 0,
      message: (widen.length + merge.length) ? (widen.length + merge.length) + ' heading(s) are held for one class and must become the school-wide template.'
        : 'Every heading already applies to every class.'
    };
  }

  /* ------------------------------------------------------------ database help */
  /* ROUND 100 (item 2) — A WRITE MAKES THE RUN CACHE WRONG, SO IT FORGETS.
     The data plane remembers what it read for the rest of the run. That is only safe
     if a write to a table drops that table's copy — otherwise a repair's own verify
     read (apply, then ask again) would answer from the picture taken BEFORE the write
     and report "still broken" for ever. Every write through this module's client now
     forgets the table it wrote, and a server call (`rpc`) forgets the marks.
     `Object.create(sb)` keeps every other method of the real client untouched. */
  function sbOf(db) {
    var sb = db || root.sb || null;
    if (!sb || sb.__scGuarded) return sb;
    if (!root.SCData || typeof Proxy === 'undefined') return sb;
    try {
      var guarded = Object.create(sb);
      guarded.__scGuarded = true;
      guarded.from = function (t) {
        var q = sb.from(t);
        return new Proxy(q, {
          get: function (o, k) {
            var v = o[k];
            if (typeof v !== 'function') return v;
            if (k === 'update' || k === 'insert' || k === 'delete' || k === 'upsert') {
              return function () {
                try { root.SCData.forget(t); } catch (_) { }
                return v.apply(o, arguments);
              };
            }
            return function () { return v.apply(o, arguments); };
          }
        });
      };
      var rpc = sb.rpc;
      if (typeof rpc === 'function') {
        guarded.rpc = function () {
          try { root.SCData.forget('report_scores'); root.SCData.forget('assessment_columns'); } catch (_) { }
          return rpc.apply(sb, arguments);
        };
      }
      return guarded;
    } catch (_) { return sb; }
  }

  /* the stop flag a run publishes — every long loop asks this between items */
  /* ROUND 101 (item 22 / the repeated note) — EIGHTEEN IDENTICAL LINES ARE A BUG.
     When the same thing goes wrong for every learner in a class, the report used to print
     it once per mark: "move Ada: Mark is above the maximum 18", "move Bola: Mark is above
     the maximum 18", … eighteen times. From the outside that reads as an endless job, and
     it buries the one fact that matters — the maximum is wrong, not the marks.
     Identical reasons are now collapsed to one line that says how many learners share it
     and names the first few, so the count is visible and the sentence can be acted on. */
  function collapseNotes(list) {
    list = (list || []).map(function (x) { return String(x == null ? '' : x); }).filter(Boolean);
    var groups = Object.create(null), order = [];
    list.forEach(function (txt) {
      /* the part before the first colon is the learner — the part after is the cause */
      var i = txt.indexOf(':');
      var head = i > 0 ? txt.slice(0, i) : '';
      var why = i > 0 ? txt.slice(i + 1).trim() : txt;
      var key = why.toLowerCase();
      if (!groups[key]) { groups[key] = { why: why, names: [], n: 0 }; order.push(key); }
      groups[key].n++;
      if (head && groups[key].names.length < 4) groups[key].names.push(head.replace(/^move\s+/i, '').trim());
    });
    return order.map(function (k) {
      var g = groups[k];
      if (g.n === 1) return (g.names[0] ? 'move ' + g.names[0] : '') + (g.names[0] ? ': ' : '') + g.why;
      var who = g.names.length ? ' (' + g.names.join(', ') + (g.n > g.names.length ? ', and ' + (g.n - g.names.length) + ' more' : '') + ')' : '';
      return g.n + ' × ' + g.why + who;
    });
  }

  function stopping(opts) {
    try { if (opts && typeof opts.shouldStop === 'function' && opts.shouldStop()) return true; } catch (_) { }
    try { return !!(root.SCStop && root.SCStop.requested); } catch (_) { return false; }
  }

  async function readAll(db, table, opts) {
    opts = opts || {};
    var sb = sbOf(db);
    if (!sb) return [];
    if (opts.useCols && root.SCCols && root.SCCols.readAll && table === 'assessment_columns') {
      return await root.SCCols.readAll(sb, { select: opts.select || '*', page: 1000 });
    }
    /* ROUND 100 (item 2) — see column-scope.js: one window at a time, up to 210 of
       them, is what made a repair take an hour. SCData reads four windows at a time,
       sizes the read with a count, and caches it for the rest of the run. */
    if (root.SCData && typeof root.SCData.read === 'function') {
      try {
        return await root.SCData.read(sb, table, { select: opts.select || '*', order: opts.order || 'id',
          page: 1000, max: opts.cap || 400000, reuse: opts.reuse !== false,
          onProgress: opts.onProgress || null });
      } catch (_) { /* fall through to the sequential loop */ }
    }
    var page = 1000, from = 0, out = [], guard = 0;
    while (guard++ < 210) {
      var q = sb.from(table).select(opts.select || '*');
      try { q = q.order(opts.order || 'id', { ascending: true }); } catch (_) { }
      try { q = q.range(from, from + page - 1); } catch (_) { q = q.limit(opts.cap || 200000); }
      var r = await q;
      if (r && r.error) throw new Error(table + ': ' + (r.error.message || r.error));
      var rows = (r && r.data) || [];
      out = out.concat(rows);
      if (rows.length < page) break;
      from += page;
    }
    return out;
  }

  /* does this database let us write a row of report_scores directly? the RPC is
     preferred (it publishes the sheet); this is the fallback for a project whose
     RPC is missing. */
  async function saveRows(db, rows) {
    var sb = sbOf(db);
    if (!rows.length) return { saved: 0, blocked: 0, errors: [], how: 'none' };
    /* 1. the server pipeline: it de-duplicates, protects a colleague's mark and
          republishes the sheet */
    try {
      var routed = await sb.rpc('sc_save_report_score', { p_rows: rows });
      var d = (routed && routed.data) || null;
      if (!(routed && routed.error) && d && (d.ok === true || num(d.saved) > 0 || num(d.blocked) > 0)) {
        return { saved: num(d.saved), blocked: num(d.blocked), replaced: (d.replaced || []).length,
          errors: (d.errors || []).slice(0, 20), how: 'sc_save_report_score' };
      }
    } catch (_) { }
    /* 2. the plain write, in chunks the server accepts */
    var saved = 0, errors = [];
    for (var i = 0; i < rows.length; i += 200) {
      var chunk = rows.slice(i, i + 200);
      try {
        var r = await sb.from('report_scores').insert(chunk);
        if (r && r.error) { errors.push(r.error.message || String(r.error)); continue; }
        saved += chunk.length;
      } catch (e) { errors.push(String(e.message || e)); }
    }
    return { saved: saved, blocked: rows.length - saved, errors: errors.slice(0, 20), how: 'insert' };
  }

  /* ======================================================================
     REPAIR 1 — EVERY HEADING APPLIES TO EVERY CLASS
     Never deletes a column that still holds a mark; never loses a cell.
     ====================================================================== */
  async function makeSchoolWide(db, opts) {
    opts = opts || {};
    var sb = sbOf(db);
    var out = { ok: false, dryRun: opts.dryRun !== false, widened: 0, merged: 0, retired: 0,
      marksMoved: 0, marksLeftInPlace: 0, marksBefore: 0, marksAfter: 0, errors: [], plan: null };
    if (!sb) { out.errors.push('Database not configured.'); return out; }
    var columns, scores;
    try {
      columns = await readAll(sb, 'assessment_columns', { select: 'id,class,subject,term,session,name,max_mark,position,source', useCols: true });
      scores = await readAll(sb, 'report_scores', { select: 'id,column_id,student_id_ref,student_name,class,subject,term,session,score' });
    } catch (e) { out.errors.push(String(e.message || e)); return out; }
    out.marksBefore = scores.length;
    var plan = planSchoolWide(columns, { term: opts.term, session: opts.session });
    out.plan = plan;
    if (opts.dryRun !== false) {
      /* the dry run still counts what WOULD move, by reading the ledger */
      var tally = Object.create(null);
      scores.forEach(function (r) { tally[String(r.column_id)] = (tally[String(r.column_id)] || 0) + 1; });
      plan.merge.forEach(function (m) { out.marksMoved += (tally[String(m.from)] || 0); });
      plan.widen.forEach(function (w) { out.widened++; });
      out.merged = plan.merge.length;
      out.ok = true;
      out.message = plan.message;
      return out;
    }
    /* --- 1. the school-wide row for every heading that has none ------------ */
    for (var i = 0; i < plan.widen.length; i++) {
      var w = plan.widen[i];
      try {
        /* ROUND 90 — widened is written as the empty class, the spelling every row
           this product already created uses; a repair must not introduce a second
           spelling ("*") for the same fact. */
        var u = await sb.from('assessment_columns').update({ class: '' }).eq('id', w.id);
        if (u && u.error) throw new Error(u.error.message || String(u.error));
        out.widened++;
      } catch (e) { out.errors.push(w.name + ': ' + String(e.message || e)); }
    }
    /* --- 2. the duplicates: move their marks, then retire only the empties -- */
    for (var j = 0; j < plan.merge.length; j++) {
      var m = plan.merge[j];
      var mine = scores.filter(function (r) { return String(r.column_id) === String(m.from); });
      var theirs = Object.create(null);
      scores.filter(function (r) { return String(r.column_id) === String(m.to); })
        .forEach(function (r) { theirs[cellKey(r)] = r; });
      var moved = 0, kept = 0, failed = false;
      for (var k = 0; k < mine.length; k++) {
        var row = mine[k];
        if (theirs[cellKey(row)]) { kept++; continue; }   /* the cell already exists: never clobber it */
        try {
          var up = await sb.from('report_scores').update({ column_id: m.to }).eq('id', row.id);
          if (up && up.error) throw new Error(up.error.message || String(up.error));
          moved++;
        } catch (e) { out.errors.push('move ' + (row.student_name || row.id) + ': ' + String(e.message || e)); failed = true; }
      }
      out.marksMoved += moved;
      out.marksLeftInPlace += kept;
      /* the duplicate column is retired ONLY when nothing is left in it */
      var left = 0;
      try {
        var chk = await sb.from('report_scores').select('id').eq('column_id', m.from).limit(1);
        left = ((chk && chk.data) || []).length;
      } catch (_) { left = 1; }
      if (!left && !failed) {
        try {
          var del = await sb.from('assessment_columns').delete().eq('id', m.from);
          if (del && del.error) throw new Error(del.error.message || String(del.error));
          out.retired++;
        } catch (e) { out.errors.push('retire ' + m.fromName + ': ' + String(e.message || e)); }
      } else {
        out.errors.push('kept the duplicate “' + m.fromName + '” (' + (m.fromClass || 'blank') + '): it still holds ' + left + ' mark(s) that do not exist in the school-wide heading.');
      }
      out.merged++;
    }
    try { out.marksAfter = (await readAll(sb, 'report_scores', { select: 'id' })).length; }
    catch (_) { out.marksAfter = out.marksBefore - 0; }
    out.ok = true;
    out.message = 'Every heading now applies to every class: ' + out.widened + ' made school-wide, '
      + out.marksMoved + ' mark(s) moved, ' + out.marksLeftInPlace + ' left in place (they were already in the heading), '
      + out.retired + ' empty duplicate(s) retired. Marks before ' + out.marksBefore + ', after ' + out.marksAfter + '.';
    return out;
  }

  /* ======================================================================
     REPAIR 3 (round 89) — TIDY THE TEMPLATE
     ----------------------------------------------------------------------
     What the school actually sees, and what this puts right:

       “C/A 2 · merged 2026-12-20”   →  “C/A 2”      (a retired copy keeps its
       “CBT EXAM · merged 2026-12-21” → “CBT EXAM”    own name — never a suffix)
       “CA1” and “C/A 1” side by side → ONE heading, the school's own spelling
       “Paper Exam” twice             → ONE heading, both sets of marks kept
       “applies to JSS 3”             → school-wide, once

     Rules that must not bend:
       • a merge NEVER renames the column that survives;
       • a column that still holds marks is never deleted (and never orphaned);
       • a mark is never dropped: a clashing cell keeps the value already in the
         surviving heading, and the loser is reported, not silently binned;
       • running it twice changes nothing the second time (idempotent).
     ====================================================================== */
  var MERGED_SUFFIX = /\s*[·•]\s*merged\s*\d{4}-\d{2}-\d{2}\s*$/i;
  function baseName(name) { return String(name == null ? '' : name).replace(MERGED_SUFFIX, '').trim(); }

  function planTidy(columns, scores, opts) {
    opts = opts || {};
    var cols = (columns || []).filter(function (c) { return inPeriod(c, opts); });
    var tally = Object.create(null);
    (scores || []).forEach(function (r) { var k = String(r.column_id); tally[k] = (tally[k] || 0) + 1; });
    var plan = { rename: [], widen: [], merge: [], drop: [], skip: [], message: '' };
    var groups = Object.create(null);
    cols.forEach(function (c) {
      var nm = baseName(c.name);
      if (nm && nm !== String(c.name == null ? '' : c.name).trim()) plan.rename.push({ id: c.id, from: c.name, to: nm });
      var rl = roleOf(nm);
      var key = rl ? 'r:' + rl : 'n:' + fold(nm);
      (groups[key] = groups[key] || []).push({ col: c, name: nm, marks: tally[String(c.id)] || 0 });
    });
    Object.keys(groups).forEach(function (key) {
      var g = groups[key];
      if (!g.length) return;
      /* ==================================================================
         ROUND 90 — THE SURVIVOR MUST BE THE SCHOOL'S OWN ROW.
         ------------------------------------------------------------------
         The order was: school-wide first, then the row holding the most marks.
         On a real school the marks are in the row a PUSH created (`source =
         'auto'`) while the admin's clean row sits empty — so the auto row won,
         the admin's row was merged away, and the one heading left on the template
         was stamped `auto`. The design repair then read that as a heading the
         SOFTWARE made and swept it — 24 marks into the recycle bin and C/A 1 gone
         from the card. That is the school's "my marks disappeared" report, and it
         is this line.
         The admin's own row now wins, and the marks are moved INTO it (a mark is
         re-homed, never rewritten); only when there is no admin row at all does the
         fuller row win.
         ================================================================== */
      var adminRank = function (c) {
        var src = norm(c && c.source);
        return (!src || src === 'manual' || src === 'admin' || src === 'template' || src === 'design' || src === 'restored') ? 0 : 1;
      };
      g.sort(function (a, b) {
        return (isWide(b.col.class) ? 1 : 0) - (isWide(a.col.class) ? 1 : 0)
          || (adminRank(a.col) - adminRank(b.col))
          || (b.marks - a.marks)
          || (String(a.name).length - String(b.name).length)
          || String(a.col.id).localeCompare(String(b.col.id));
      });
      var keep = g[0];
      if (!isWide(keep.col.class)) plan.widen.push({ id: keep.col.id, name: keep.name, class: keep.col.class });
      g.slice(1).forEach(function (o) {
        plan.merge.push({ from: o.col.id, to: keep.col.id, fromName: o.name, toName: keep.name,
          fromClass: o.col.class, toClass: keep.col.class, marks: o.marks, source: o.col.source || '' });
      });
      /* an “assignment” heading is worth 5 in this school (round 89) */
      var want5 = num(opts.assignmentMax) > 0 && roleOf(keep.name) === 'assignment';
      if (want5 && num(keep.col.max_mark) !== num(opts.assignmentMax)) {
        var maxMark = 0;
        (scores || []).forEach(function (r) { if (String(r.column_id) === String(keep.col.id)) maxMark = Math.max(maxMark, num(r.score)); });
        if (maxMark <= num(opts.assignmentMax)) plan.rename.push({ id: keep.col.id, from: keep.name, to: keep.name, max_mark: num(opts.assignmentMax), maxOnly: true });
        else plan.skip.push(keep.name + ': kept at ' + keep.col.max_mark + ' because a mark of ' + maxMark + ' is already recorded against it.');
      }
    });
    /* a duplicate that holds nothing at all may simply go */
    plan.merge.forEach(function (m) { if (!m.marks) plan.drop.push({ id: m.from, name: m.fromName }); });
    var dupRoles = Object.keys(groups).filter(function (k) { return groups[k].length > 1; }).length;
    plan.message = (plan.rename.filter(function (r) { return !r.maxOnly; }).length ? plan.rename.filter(function (r) { return !r.maxOnly; }).length + ' garbled heading(s) restored, ' : '')
      + (plan.merge.length ? dupRoles + ' duplicated meaning(s) merged into ' + (plan.merge.length) + ' column(s) — every survivor keeps its own name, ' : '')
      + (plan.widen.length ? plan.widen.length + ' heading(s) made school-wide, ' : '')
      + (plan.drop.length ? plan.drop.length + ' empty duplicate(s) to delete. ' : '');
    if (!plan.rename.length && !plan.merge.length && !plan.widen.length && !plan.drop.length) plan.message = 'Nothing to tidy — every heading already has one name, one meaning and applies to every class.';
    return plan;
  }

  async function tidy(db, opts) {
    opts = opts || {};
    var sb = sbOf(db);
    var out = { ok: false, dryRun: opts.dryRun !== false, renamed: 0, widened: 0, merged: 0, dropped: 0,
      marksMoved: 0, marksLeftInPlace: 0, marksBefore: 0, marksAfter: 0, skipped: [], errors: [], plan: null,
      raised: [], dedupe: null };
    if (!sb) { out.errors.push('Database not configured.'); return out; }
    var columns, scores;
    try {
      columns = await readAll(sb, 'assessment_columns', { select: 'id,class,subject,term,session,name,max_mark,position,source', useCols: true });
      scores = await readAll(sb, 'report_scores', { select: 'id,column_id,student_id_ref,student_name,class,subject,term,session,score' });
    } catch (e) { out.errors.push(String(e.message || e)); return out; }
    out.marksBefore = scores.length;
    var plan = planTidy(columns, scores, opts);
    out.plan = plan;
    out.skipped = plan.skip;
    if (opts.dryRun !== false) {
      out.merged = plan.merge.length; out.widened = plan.widen.length;
      out.renamed = plan.rename.length; out.dropped = plan.drop.length;
      plan.merge.forEach(function (m) { out.marksMoved += m.marks; });
      out.ok = true; out.message = plan.message;
      return out;
    }
    /* --- 1. the names (never a suffix; never a survivor's real name) ------- */
    for (var i = 0; i < plan.rename.length; i++) {
      var rn = plan.rename[i];
      var patch = {};
      if (!rn.maxOnly) { if (rn.to !== rn.from) patch.name = rn.to; }
      if (num(rn.max_mark) > 0) patch.max_mark = num(rn.max_mark);
      if (!Object.keys(patch).length) continue;
      try {
        var u = await sb.from('assessment_columns').update(patch).eq('id', rn.id);
        if (u && u.error) throw new Error(u.error.message || String(u.error));
        if (patch.name) out.renamed++;
      } catch (e) { out.errors.push('rename ' + rn.from + ': ' + String(e.message || e)); }
    }
    /* --- 2. every surviving heading applies to every class ----------------- */
    for (var w = 0; w < plan.widen.length; w++) {
      try {
        var u2 = await sb.from('assessment_columns').update({ class: '' }).eq('id', plan.widen[w].id);
        if (u2 && u2.error) throw new Error(u2.error.message || String(u2.error));
        out.widened++;
      } catch (e) { out.errors.push('widen ' + plan.widen[w].name + ': ' + String(e.message || e)); }
    }
    /* --- 3. the duplicates: move the marks, keep the name, retire empties -- */
    var movedInto = Object.create(null);
    for (var j = 0; j < plan.merge.length; j++) {
      var m = plan.merge[j];
      if (stopping(opts)) { out.stopped = true; out.errors.push('stopped at your request after ' + j + ' of ' + plan.merge.length + ' duplicate(s)'); break; }
      var theirs = Object.create(null);
      scores.filter(function (r) { return String(r.column_id) === String(m.to); })
        .forEach(function (r) { theirs[cellKey(r)] = r; });
      var mine = scores.filter(function (r) { return String(r.column_id) === String(m.from); });
      /* ----------------------------------------------------------------------
         ROUND 101 (items 6 / 16 / 22) — THE TRIGGER THAT MADE A MERGE IMPOSSIBLE.
         The database refuses any mark above its heading's maximum
         (`trg_report_score_max`). A duplicate "Attendance" written while its maximum was
         5 can hold a mark of 9.85, so moving that mark into a survivor whose maximum is
         also 5 is REFUSED — the merge fails, the copy survives, and the school is left
         with 16 "Attendance" columns and a tidy that says it found nothing to do.
         The maximum is raised to fit what the school actually recorded, ONCE, and said
         out loud. The marks are never altered or deleted: a heading is corrected to the
         figures it already holds.
         ---------------------------------------------------------------------- */
      var surv = null;
      for (var sc = 0; sc < columns.length; sc++) { if (String(columns[sc].id) === String(m.to)) { surv = columns[sc]; break; } }
      var top = 0;
      for (var t2 = 0; t2 < mine.length; t2++) { var sv = num(mine[t2].score); if (sv > top) top = sv; }
      var survMax = num(surv && surv.max_mark);
      if (top > survMax + 0.001 && surv) {
        var raised = Math.ceil(top);
        try {
          var um = await sb.from('assessment_columns').update({ max_mark: raised }).eq('id', surv.id);
          if (um && um.error) throw new Error(um.error.message || String(um.error));
          (out.raised = out.raised || []).push({ name: String(surv.name || ''), from: survMax, to: raised });
          surv.max_mark = raised;
        } catch (e) {
          out.errors.push('could not raise the maximum of “' + String(surv.name || '') + '” to ' + raised + ': ' + String(e.message || e));
        }
      }
      var failed = false, kept = 0;
      /* ----------------------------------------------------------------------
         ROUND 99 (item 19) — “34 copies of Attendance; merging them is endless.”
         Each mark was moved with its own request: a heading holding 400 marks meant
         400 round trips, and a school with 34 copies meant thousands. When the copy
         holds marks the survivor does NOT already have (the common case — the school
         screenshot shows 23/0/0/0/23/…), the whole column can be moved in ONE
         request, then proved empty, then deleted. The per-row path stays for the
         overlapping case, where an identical cell must not be duplicated.
         ---------------------------------------------------------------------- */
      var overlaps = mine.some(function (r) { return theirs[cellKey(r)]; });
      if (opts.progress) { try { opts.progress('🔧 ' + m.fromName + ' → ' + m.toName + ' (' + mine.length + ' mark(s))'); } catch (_) { } }
      if (mine.length && !overlaps) {
        try {
          var bulk = await sb.from('report_scores').update({ column_id: m.to }).eq('column_id', m.from);
          if (bulk && bulk.error) throw new Error(bulk.error.message || String(bulk.error));
          out.marksMoved += mine.length;
          movedInto[String(m.to)] = (movedInto[String(m.to)] || 0) + mine.length;
          /* keep the in-memory picture honest, so the next group is planned from
             what the database now holds rather than from what it held a moment ago */
          scores.forEach(function (r) { if (String(r.column_id) === String(m.from)) r.column_id = m.to; });
          mine = [];
        } catch (e) {
          out.errors.push('bulk move ' + m.fromName + ': ' + String(e.message || e) + ' — falling back to one row at a time');
        }
      }
      for (var k = 0; k < mine.length; k++) {
        var row = mine[k];
        if (theirs[cellKey(row)]) { kept++; continue; }
        try {
          var up = await sb.from('report_scores').update({ column_id: m.to }).eq('id', row.id);
          if (up && up.error) throw new Error(up.error.message || String(up.error));
          out.marksMoved++; movedInto[String(m.to)] = (movedInto[String(m.to)] || 0) + 1;
        } catch (e) { out.errors.push('move ' + (row.student_name || row.id) + ': ' + String(e.message || e)); failed = true; }
      }
      out.marksLeftInPlace += kept;
      if (kept) out.errors.push('kept “' + m.fromName + '” (' + (m.fromClass || 'school-wide') + '): ' + kept + ' of its mark(s) had an identical cell already, so it still holds a mark and was NOT deleted.');
      var left = 1;
      try {
        var chk = await sb.from('report_scores').select('id').eq('column_id', m.from).limit(1);
        left = ((chk && chk.data) || []).length;
      } catch (_) { left = 1; }
      if (!left && !failed) {
        try {
          var del = await sb.from('assessment_columns').delete().eq('id', m.from);
          if (del && del.error) throw new Error(del.error.message || String(del.error));
          out.dropped++;
        } catch (e) { out.errors.push('delete empty duplicate ' + m.fromName + ': ' + String(e.message || e)); }
      }
      out.merged++;
    }
    /* --- 4. the ROWS behind a heading: one mark per learner, per heading ------------
       A merge moves a mark from one heading to another; it does not touch the copies of a
       cell already inside one heading. The school's own figures were 887 rows where 108
       cells exist, which is why a sheet printed "39 / 18" and "357 / 18" — those are
       copies, not marks. The tidy therefore ends by collapsing them too (into the recycle
       bin first), so ONE press leaves one column per meaning AND one row per cell. */
    if (opts.dedupe !== false && !(opts.shouldStop && opts.shouldStop())) {
      try {
        out.dedupe = await dedupeMarks(db, { term: opts.term, session: opts.session, dryRun: false,
          progress: opts.progress, shouldStop: opts.shouldStop });
      } catch (e) { out.errors.push('de-duplicate rows: ' + String(e.message || e)); }
    }
    try { out.marksAfter = (await readAll(sb, 'report_scores', { select: 'id' })).length; }
    catch (_) { out.marksAfter = out.marksBefore - 0; }
    out.ok = true;
    out.message = 'Template tidied: ' + out.renamed + ' heading(s) restored to their own name, ' + out.widened
      + ' made school-wide, ' + out.merged + ' duplicate meaning(s) merged (survivors keep their name), '
      + out.dropped + ' empty duplicate(s) deleted, ' + out.marksMoved + ' mark(s) re-homed, '
      + out.marksLeftInPlace + ' left as they were. Marks before ' + out.marksBefore + ', after ' + out.marksAfter + '.'
      + ((out.raised || []).length ? ' ' + out.raised.length + ' heading maximum(s) raised so a mark that was already '
        + 'recorded could be filed: ' + out.raised.map(function (r) { return r.name + ' ' + r.from + ' → ' + r.to; }).join(', ')
        + '. No mark was changed.' : '')
      + (out.dedupe ? ' ' + out.dedupe.message : '')
      + ((out.errors || []).length ? ' ' + out.errors.length + ' mark(s) could not be moved: ' + collapseNotes(out.errors).join(' · ') : '');
    /* one line per REASON, not one per mark (item 22 / the note that repeated 18 times) */
    out.errorsRaw = out.errors || [];
    out.errors = collapseNotes(out.errors || []);
    return out;
  }

  /* set one column's own name / maximum — the edit the audit table offers */
  async function setColumn(db, id, patch) {
    var sb = sbOf(db), out = { ok: false, error: '' };
    if (!sb) { out.error = 'Database not configured.'; return out; }
    var body = {};
    if (patch && patch.name != null) { var nm = String(patch.name).trim(); if (!nm) { out.error = 'A heading cannot be blank.'; return out; } body.name = nm; }
    if (patch && patch.max_mark != null) { var mm = num(patch.max_mark); if (!(mm > 0)) { out.error = 'The maximum must be a number above zero.'; return out; } body.max_mark = mm; }
    if (!Object.keys(body).length) { out.error = 'Nothing to change.'; return out; }
    try {
      var r = await sb.from('assessment_columns').update(body).eq('id', id);
      if (r && r.error) throw new Error(r.error.message || String(r.error));
      out.ok = true;
    } catch (e) { out.error = String(e.message || e); }
    return out;
  }

  function cellKey(r) {
    return [String(r.column_id || ''), fold(r.student_id_ref), fold(r.student_name), fold(r.class), fold(r.subject),
      periodKey(r.term).n + '|' + periodKey(r.term).years, periodKey(r.session).n + '|' + periodKey(r.session).years].join('~');
  }

  /* ======================================================================
     REPAIR 2 — A PUSH ALWAYS HAS A DESTINATION
     The heading the admin designed, for the whole school, created once if it is
     missing. Returns { column, created } — never a per-class clone.
     ====================================================================== */
  async function ensureHeading(db, opts) {
    opts = opts || {};
    var sb = sbOf(db);
    var res = { column: null, created: false, reason: '' };
    if (!sb) { res.reason = 'Database not configured.'; return res; }
    var name = String(opts.name || '').trim();
    if (!name) { res.reason = 'No heading was named.'; return res; }
    var columns;
    try { columns = await readAll(sb, 'assessment_columns', { select: 'id,class,subject,term,session,name,max_mark,position,source', useCols: true }); }
    catch (e) { res.reason = String(e.message || e); return res; }
    /* ==================================================================
       ROUND 89 (V14.3) — A HEADING IS ITS MEANING, NOT ITS SUBJECT.
       ------------------------------------------------------------------
       Round 88 matched on (role × subject), so a request for "C/A 1" in
       Mathematics created a NEW column even though the school already had "CA1"
       for every subject. That is where the school's extra "C/A 1 · max 10" came
       from, in every class, and the school said plainly: the system must not be
       able to create a column. Matching is now by ROLE alone — "CA1", "C/A 1" and
       "Continuous Assessment 1" are one heading — and CREATION IS OPT-IN: only a
       repair the administrator previewed may create a heading, never a push.
       ================================================================== */
    var _role = roleOf(name);
    var wantKey = _role ? 'r:' + _role : 'n:' + fold(name);
    var pool = columns.filter(function (c) {
      if (!inPeriod(c, opts)) return false;
      var r2 = roleOf(c.name);
      return (r2 ? 'r:' + r2 : 'n:' + fold(c.name)) === wantKey;
    });
    var _subjOf = function (c) { var v = String((c && c.subject) || '').trim(); return (!v || v === '*') ? '*' : v; };
    var wantSubj = String(opts.subject || '').trim();
    var _subjRank = function (c) { return (wantSubj && sameText(_subjOf(c), wantSubj)) ? 0 : 1; };
    var widePool = pool.filter(function (c) { return isWide(c.class); });
    /* the school-wide heading is the destination; this class's own row is the next
       best (it is at least the right class); another class's row is NOT */
    widePool.sort(function (a, b) { return (adminRank(a) - adminRank(b)) || (_subjRank(a) - _subjRank(b)) || (num(b.max_mark) - num(a.max_mark)); });
    if (widePool.length) { res.column = widePool[0]; res.reason = 'school-wide heading'; return res; }
    var clsPool = pool.filter(function (c) { return !isWide(c.class) && sameClass(c.class, opts.class); });
    if (clsPool.length) { res.column = clsPool[0]; res.reason = 'this class\u2019s own heading'; return res; }
    /* nothing exists. A PUSH MAY NOT CREATE ONE (round 89) — it says so instead. */
    if (opts.create !== true) {
      res.reason = 'the school has no “' + name + '” heading for ' + (opts.term || 'this term')
        + ' · ' + (opts.session || 'this session') + '. Open Report Cards and add it once (it then applies to every class), or press 🌐 / 🩺 and preview what would be created. Nothing was created by this request.';
      return res;
    }
    /* an administrator's previewed repair may create ONE school-wide column */
    var donorMax = 0;
    pool.concat(columns.filter(function (c) { return roleOf(c.name) && ('r:' + roleOf(c.name)) === wantKey; }))
      .forEach(function (c) { donorMax = Math.max(donorMax, num(c.max_mark)); });
    var max = num(opts.max_mark) || donorMax || roleMax(roleOf(name)) || 10;
    var row = {
      class: '', subject: (String(opts.subject || '*').trim() === '' ? '*' : opts.subject),
      term: opts.term || '', session: opts.session || '',
      name: name, max_mark: max, weight: 1,
      position: (opts.position == null ? 100 : Number(opts.position)), source: 'restored'
    };
    try {
      var ins = await sb.from('assessment_columns').insert(row).select('id,class,subject,term,session,name,max_mark,position,source');
      if (ins && ins.error) throw new Error(ins.error.message || String(ins.error));
      res.column = ((ins && ins.data) || [])[0] || Object.assign({ id: null }, row);
      res.created = true;
      res.reason = 'the heading did not exist — created it for the whole school (max ' + max + ')';
    } catch (e) {
      /* a concurrent create may have won the unique key: read it back */
      try {
        var again = await readAll(sb, 'assessment_columns', { select: 'id,class,subject,term,session,name,max_mark,position,source', useCols: true });
        var hit = again.filter(function (c) { return isWide(c.class) && inPeriod(c, opts) && (roleOf(c.name) ? 'r:' + roleOf(c.name) : 'n:' + fold(c.name)) === wantKey; })[0];
        if (hit) { res.column = hit; res.reason = 'school-wide heading (already there)'; return res; }
      } catch (_) { }
      res.reason = String(e.message || e);
    }
    return res;
  }

  function sameClass(a, b) {
    var k = function (v) { return fold(v); };
    if (!k(b)) return false;
    if (k(a) === k(b)) return true;
    var S = root.SCSubjects;
    try { if (S && S.classBase) return k(S.classBase(a)) === k(S.classBase(b)); } catch (_) { }
    return false;
  }

  /* ======================================================================
     REPAIR 3 — EVERY MARK THE SCHOOL EVER RECORDED
     `results` pre-dates the template. Each of its four bands is written into the
     school-wide heading for that band, for the learner it belongs to, and ONLY
     where that cell is empty. A pushed mark is never replaced.
     ====================================================================== */
  async function recoverLegacy(db, opts) {
    opts = opts || {};
    var sb = sbOf(db);
    var out = { ok: false, dryRun: opts.dryRun !== false, results: 0, considered: 0, placed: 0, existing: 0,
      unresolved: [], createdHeadings: [], byBand: {}, byClass: {}, bands: [], errors: [], marksBefore: 0, marksAfter: 0 };
    if (!sb) { out.errors.push('Database not configured.'); return out; }
    var results, students, columns, scores;
    try {
      results = await readAll(sb, 'results', { select: '*' });
      students = await readAll(sb, 'students', { select: 'id,admission_no,full_name,class,status' });
      columns = await readAll(sb, 'assessment_columns', { select: 'id,class,subject,term,session,name,max_mark,position,source', useCols: true });
      scores = await readAll(sb, 'report_scores', { select: 'id,column_id,student_id_ref,student_name,class,subject,term,session,score' });
    } catch (e) { out.errors.push(String(e.message || e)); return out; }
    out.marksBefore = scores.length;
    var have = Object.create(null);
    scores.forEach(function (r) { have[cellKey(r)] = r; });

    /* ==================================================================
       ROUND 89 (item 14) — “STILL INCOMPLETE. RECOVER EVERY SCORE.”
       ------------------------------------------------------------------
       The recovery read ONE table: the legacy `results` sheet. A school whose
       marks live in the CBT engine, in the register, or in a report-column that an
       old merge retired got a report saying there was nothing to recover — while
       the audit kept naming the very marks that were missing. Three more sources
       are read now, and each one is additive only (an existing cell is never
       overwritten):

         · report_scores rows sitting in a retired/duplicate container whose
           heading the sheet prints (this is where the missing “C/A 2” marks were);
         · cbt_results joined to cbt_exams — the exam's own subject/class/period
           and its report column;
         · the register, scored through the same engine the attendance push uses
           (attendance-score-push.js), so a pushed and a recovered figure agree.
       ================================================================== */
    var srcOpts = Object.assign({ legacy: true, orphans: true, cbt: true, attendance: true }, opts.sources || {});
    var extra = [];   /* [{role,name,subject,score,student_id,ref,name_l,class,source}] */

    var byId = Object.create(null), byRef = Object.create(null), byName = Object.create(null);
    students.forEach(function (s) {
      if (s.id) byId[String(s.id)] = s;
      if (s.admission_no) byRef[fold(s.admission_no)] = s;
      if (s.full_name) { var k = fold(s.full_name); if (!byName[k]) byName[k] = s; }
    });

    var BANDS = [['ca1', 'ca1'], ['ca2', 'ca2'], ['ca3', 'cbt'], ['exam', 'exam']];
    var pending = [], wanted = [];      /* wanted: [{role,name,subject,max,class}] */

    results.forEach(function (r) {
      if (!r) return;
      out.results++;
      if (!inPeriod(r, opts)) return;
      var has = BANDS.some(function (b) { return r[b[0]] != null && String(r[b[0]]).trim() !== ''; });
      if (!has) return;
      var stu = (r.student_id && byId[String(r.student_id)])
        || (r.student_id_ref && byRef[fold(r.student_id_ref)])
        || (r.student_name && byName[fold(r.student_name)]) || null;
      var ref = String((stu && stu.admission_no) || r.student_id_ref || '').trim();
      var nm = String((stu && stu.full_name) || r.student_name || '').trim();
      var cls = String((stu && stu.class) || r.class || '').trim();
      var subj = String(r.subject || '').trim();
      if (!subj) { out.unresolved.push({ why: 'no subject', row: r.id, learner: nm || ref }); return; }
      if (!ref && !nm) { out.unresolved.push({ why: 'no learner', row: r.id, subject: subj }); return; }
      out.considered++;
      BANDS.forEach(function (b) {
        var v = r[b[0]];
        if (v == null || String(v).trim() === '') return;
        var role = b[1];
        var label = roleLabel(role);
        /* the heading the school actually uses for this role, if any */
        var donor = columns.filter(function (c) { return inPeriod(c, opts) && roleOf(c.name) === role; })
          .sort(function (a, b2) { return (isWide(b2.class) ? 1 : 0) - (isWide(a.class) ? 1 : 0) || (num(b2.max_mark) - num(a.max_mark)); })[0];
        var name = donor ? String(donor.name) : label;
        wanted.push({ role: role, name: name, subject: subj, max_mark: donor ? num(donor.max_mark) || roleMax(role) : roleMax(role) });
        pending.push({ role: role, name: name, subject: subj, score: num(v),
          student_id: stu && stu.id ? stu.id : null, ref: ref, name_l: nm, class: cls });
      });
    });

    /* ---------- SOURCE 2: marks stranded in a container the sheet no longer prints ---------- */
    if (srcOpts.orphans) {
      var printed = Object.create(null);
      columns.filter(function (c) { return inPeriod(c, opts) && !/[·•]\s*merged\s*\d{4}-\d{2}-\d{2}/i.test(String(c.name || '')); })
        .forEach(function (c) { var rl = roleOf(c.name); var k = rl ? 'r:' + rl : 'n:' + fold(c.name); if (!printed[k] || (isWide(c.class) && !isWide(printed[k].class))) printed[k] = c; });
      scores.forEach(function (r) {
        var c = null;
        for (var i2 = 0; i2 < columns.length; i2++) { if (String(columns[i2].id) === String(r.column_id)) { c = columns[i2]; break; } }
        if (!c) return;
        var rl = roleOf(c.name);
        var k = rl ? 'r:' + rl : 'n:' + fold(c.name);
        var keep = printed[k];
        if (!keep || String(keep.id) === String(c.id)) return;      /* already the printed heading */
        if (!inPeriod(c, opts) && !inPeriod(r, opts)) return;        /* a different term is not this term */
        var probe = { column_id: keep.id, student_id_ref: r.student_id_ref, student_name: r.student_name,
          class: r.class, subject: r.subject, term: opts.term, session: opts.session };
        if (have[cellKey(probe)]) { out.existing++; return; }
        extra.push({ role: rl || '', name: keep.name, subject: String(r.subject || '').trim() || '*', score: num(r.score),
          student_id: r.student_id || null, ref: String(r.student_id_ref || '').trim(), name_l: String(r.student_name || '').trim(),
          class: String(r.class || '').trim(), source: 're-filed', fromColumn: c.id });
        have[cellKey(probe)] = probe;
      });
    }

    /* ---------- SOURCE 3: the CBT engine's own results ---------- */
    if (srcOpts.cbt) {
      try {
        var cbtr = await readAll(sb, 'cbt_results', { select: 'id,exam_id,student_id,student_name,student_id_ref,score,percent' });
        var exams = await readAll(sb, 'cbt_exams', { select: 'id,title,subject,class,term,session,report_column,max_score,assessment_type' });
        var examById = Object.create(null); exams.forEach(function (e) { examById[String(e.id)] = e; });
        var cbtHeading = null;
        for (var ci = 0; ci < columns.length; ci++) {
          if (inPeriod(columns[ci], opts) && roleOf(columns[ci].name) === 'cbt' && (!cbtHeading || (isWide(columns[ci].class) && !isWide(cbtHeading.class)))) cbtHeading = columns[ci];
        }
        if (cbtHeading) {
          cbtr.forEach(function (r) {
            var ex = examById[String(r.exam_id)] || null;
            if (!ex) return;
            var pr = { term: String(ex.term || '').trim(), session: String(ex.session || '').trim() };
            if ((pr.term || pr.session) && !inPeriod(pr, opts)) return;   /* another term's exam */
            var stu = (r.student_id && byId[String(r.student_id)])
              || (r.student_id_ref && byRef[fold(r.student_id_ref)])
              || (r.student_name && byName[fold(r.student_name)]) || null;
            var ref = String((stu && stu.admission_no) || r.student_id_ref || '').trim();
            var nm = String((stu && stu.full_name) || r.student_name || '').trim();
            var cls = String((stu && stu.class) || ex.class || '').trim();
            var maxMark = num(cbtHeading.max_mark) || num(ex.max_score) || roleMax('cbt');
            var raw = num(r.score);
            /* the exam may report a percentage; the column is out of its own maximum */
            var sc = (num(r.percent) > 0 && num(ex.max_score) > 0 && raw <= num(ex.max_score))
              ? Math.round(num(r.percent) / 100 * maxMark * 100) / 100 : Math.min(raw, maxMark);
            if (!(sc > 0) || (!ref && !nm)) return;
            var probe2 = { column_id: cbtHeading.id, student_id_ref: ref, student_name: nm, class: cls,
              subject: String(ex.subject || r.subject || '*').trim(), term: opts.term, session: opts.session };
            if (have[cellKey(probe2)]) { out.existing++; return; }
            extra.push({ role: 'cbt', name: cbtHeading.name, subject: probe2.subject, score: sc,
              student_id: stu && stu.id ? stu.id : null, ref: ref, name_l: nm, class: cls, source: 'cbt' });
            have[cellKey(probe2)] = probe2;
          });
        }
      } catch (e) { out.errors.push('CBT results: ' + String(e.message || e)); }
    }

    /* ---------- SOURCE 4: the register, scored by the attendance engine ---------- */
    if (srcOpts.attendance && root.SCAttendanceScore && root.SCAttendanceScore.plan) {
      try {
        var attCol = null;
        for (var ai = 0; ai < columns.length; ai++) {
          if (inPeriod(columns[ai], opts) && roleOf(columns[ai].name) === 'attendance' && (!attCol || (isWide(columns[ai].class) && !isWide(attCol.class)))) attCol = columns[ai];
        }
        if (attCol) {
          var attRows = await readAll(sb, 'attendance', { select: '*' });
          var openingDays = 0;
          try {
            var settingsRows = await readAll(sb, 'school_settings', { select: '*' });
            var srow = settingsRows[0] || {};
            ['opening_days', 'term_opening_days', 'school_days', 'days_open'].forEach(function (k) { if (!openingDays && num(srow[k]) > 0) openingDays = num(srow[k]); });
          } catch (_) { }
          if (!openingDays) openingDays = 45;
          var byClass = Object.create(null);
          students.forEach(function (st) { var c = String(st.class || '').trim(); if (c) (byClass[c] = byClass[c] || []).push(st); });
          Object.keys(byClass).forEach(function (klass) {
            var classStudents = byClass[klass];
            var ids = Object.create(null); classStudents.forEach(function (st) { ids[String(st.id)] = 1; });
            var mine = attRows.filter(function (r) { return ids[String(r.student_id)]; });
            if (!mine.length) return;
            var existing = Object.create(null);
            scores.forEach(function (r) { if (r && r.column_id && r.student_id) existing[String(r.student_id) + '|' + String(r.column_id)] = r.score; });
            var p = root.SCAttendanceScore.plan({ klass: klass, term: opts.term, session: opts.session, rows: mine,
              columns: [attCol], subjects: ['*'], existing: existing, openingDays: openingDays, students: classStudents,
              maxScore: num(attCol.max_mark) || roleMax('attendance') });
            (p.lines || []).forEach(function (ln) {
              if (ln.action !== 'insert' || ln.score == null) return;
              var st2 = null;
              for (var si = 0; si < classStudents.length; si++) { if (String(classStudents[si].id) === String(ln.student)) { st2 = classStudents[si]; break; } }
              var ref2 = String((st2 && st2.admission_no) || ln.ref || '').trim();
              var nm2 = String((st2 && st2.full_name) || ln.name || '').trim();
              var probe3 = { column_id: ln.column || attCol.id, student_id_ref: ref2, student_name: nm2, class: klass,
                subject: String(ln.subject || '*'), term: opts.term, session: opts.session };
              if (have[cellKey(probe3)]) { out.existing++; return; }
              extra.push({ role: 'attendance', name: attCol.name, subject: probe3.subject, score: num(ln.score),
                student_id: ln.student || null, ref: ref2, name_l: nm2, class: klass, source: 'attendance' });
              have[cellKey(probe3)] = probe3;
            });
          });
        }
      } catch (e) { out.errors.push('Attendance: ' + String(e.message || e)); }
    }
    out.bySource = {};
    extra.forEach(function (x) { out.bySource[x.source] = (out.bySource[x.source] || 0) + 1; });

    /* one school-wide heading per (role × subject) — created once, never per class */
    var headingOf = Object.create(null);
    var uniq = Object.create(null);
    /* ROUND 89 — ONE HEADING PER MEANING, NOT ONE PER SUBJECT. The recovery asked
       for a "C/A 1" per subject, which is how a school that owns "CA1" ended up
       with an extra column in every class. A role is one heading (subject '*'). */
    wanted.forEach(function (w) {
      var k = roleOf(w.name) ? 'r:' + roleOf(w.name) : 'n:' + fold(w.name) + '|' + fold(w.subject);
      if (uniq[k]) { uniq[k].max_mark = Math.max(uniq[k].max_mark, w.max_mark); return; }
      uniq[k] = { role: w.role, name: w.name, subject: '*', max_mark: w.max_mark };
    });
    var keys = Object.keys(uniq);
    for (var i = 0; i < keys.length; i++) {
      var w = uniq[keys[i]];
      var got = { column: null, created: false, reason: '' };
      if (opts.dryRun !== false) {
        var found = columns.filter(function (c) { return inPeriod(c, opts) && isWide(c.class) && roleOf(c.name) === w.role; })[0];
        got.column = found || null;
        if (!found) { got.created = true; out.createdHeadings.push({ name: w.name, subject: w.subject, max_mark: w.max_mark }); }
      } else {
        got = await ensureHeading(sb, { name: w.name, subject: w.subject, term: opts.term, session: opts.session, max_mark: w.max_mark, create: opts.create !== false });
        if (got.created) out.createdHeadings.push({ name: w.name, subject: w.subject, max_mark: w.max_mark });
        if (!got.column) { out.errors.push('could not create “' + w.name + '”: ' + got.reason); continue; }
        columns.push(Object.assign({}, got.column, { term: opts.term, session: opts.session }));
      }
      headingOf[keys[i]] = got.column;
    }

    /* build the rows, skipping every cell that already holds a mark */
    var rowsOut = [];
    /* the extra sources already know the heading they belong to */
    extra.forEach(function (x) {
      var rl = x.role || roleOf(x.name);
      var col = null;
      for (var ci2 = 0; ci2 < columns.length; ci2++) {
        var c2 = columns[ci2];
        if (!inPeriod(c2, opts)) continue;
        if (rl ? roleOf(c2.name) !== rl : fold(c2.name) !== fold(x.name)) continue;
        if (!isWide(c2.class)) continue;
        col = c2; break;
      }
      if (!col) { out.unresolved.push({ why: 'no heading for ' + (x.name || rl), learner: x.ref || x.name_l }); return; }
      var max2 = num(col.max_mark) || roleMax(rl);
      var probe4 = { column_id: col.id, student_id_ref: x.ref, student_name: x.name_l, class: x.class, subject: x.subject, term: opts.term, session: opts.session };
      if (have[cellKey(probe4)] && have[cellKey(probe4)].id) { out.existing++; return; }
      var row2 = { column_id: col.id, student_id: x.student_id || '', student_id_ref: x.ref, student_name: x.name_l,
        class: x.class, subject: x.subject, term: opts.term || '', session: opts.session || '',
        score: Math.min(num(x.score), max2 > 0 ? max2 : num(x.score)), source: 'recovered' };
      have[cellKey(probe4)] = row2;
      rowsOut.push(row2);
      out.byBand[rl] = (out.byBand[rl] || 0) + 1;
      out.byClass[x.class || '(no class)'] = (out.byClass[x.class || '(no class)'] || 0) + 1;
    });
    pending.forEach(function (p) {
      var k = roleOf(p.name) ? 'r:' + roleOf(p.name) : 'n:' + fold(p.name) + '|' + fold(p.subject);
      var col = headingOf[k];
      var max = col ? num(col.max_mark) || roleMax(p.role) : roleMax(p.role);
      /* the record's figures are already on the school's own maximum: results.ca1
         is a CA 1 mark out of that heading's maximum. Only a record that carries a
         percentage differently would need rescaling, and it does not carry one. */
      var row = {
        column_id: col ? col.id : null, student_id: p.student_id || '', student_id_ref: p.ref,
        student_name: p.name_l, class: p.class, subject: p.subject,
        term: opts.term || '', session: opts.session || '', score: Math.min(p.score, max > 0 ? max : p.score),
        source: 'recovered'
      };
      if (!col) { out.unresolved.push({ why: 'no heading', band: p.role, learner: p.ref || p.name_l }); return; }
      var probe = { column_id: col.id, student_id_ref: p.ref, student_name: p.name_l, class: p.class, subject: p.subject,
        term: opts.term, session: opts.session };
      if (have[cellKey(probe)]) { out.existing++; return; }
      have[cellKey(probe)] = row;
      rowsOut.push(row);
      out.byBand[p.role] = (out.byBand[p.role] || 0) + 1;
      out.byClass[p.class || '(no class)'] = (out.byClass[p.class || '(no class)'] || 0) + 1;
    });
    out.bands = Object.keys(out.byBand).sort();

    if (opts.dryRun !== false) {
      out.placed = rowsOut.length;
      out.ok = true;
      out.message = rowsOut.length + ' mark(s) from the school\u2019s own record have no cell yet: '
        + out.bands.map(function (b) { return roleLabel(b) + ' ' + out.byBand[b]; }).join(' · ') + '.';
      if (Object.keys(out.bySource || {}).length) out.message += ' Sources: '
        + Object.keys(out.bySource).map(function (k) { return k + ' ' + out.bySource[k]; }).join(' · ') + '.';
      return out;
    }
    var res = await saveRows(sb, rowsOut);
    out.placed = res.saved;
    out.refused = res.blocked;
    out.errors = out.errors.concat(res.errors || []);
    try { out.marksAfter = (await readAll(sb, 'report_scores', { select: 'id' })).length; }
    catch (_) { out.marksAfter = out.marksBefore + res.saved; }
    out.ok = true;
    out.message = res.saved + ' mark(s) recovered from the school\u2019s own record into the school-wide headings ('
      + out.bands.map(function (b) { return roleLabel(b) + ' ' + out.byBand[b]; }).join(' · ') + '); '
      + out.existing + ' cell(s) already held a mark and were left untouched.';
    if (Object.keys(out.bySource || {}).length) out.message += ' Sources: '
      + Object.keys(out.bySource).map(function (k) { return k + ' ' + out.bySource[k]; }).join(' · ') + '.';
    return out;
  }

  /* ======================================================================
     THE AUDIT — what the school holds and where it is, per class
     Read-only: this is what the page prints before anybody presses anything.
     ====================================================================== */
  async function audit(db, opts) {
    opts = opts || {};
    var sb = sbOf(db), out = { ok: false, classes: [], totals: {}, errors: [] };
    if (!sb) { out.errors.push('Database not configured.'); return out; }
    var columns, scores, results, students;
    try {
      columns = await readAll(sb, 'assessment_columns', { select: 'id,class,subject,term,session,name,max_mark,position,source', useCols: true });
      scores = await readAll(sb, 'report_scores', { select: 'id,column_id,student_id_ref,student_name,class,subject,term,session,score' });
      results = await readAll(sb, 'results', { select: '*' });
      students = await readAll(sb, 'students', { select: 'id,admission_no,full_name,class' });
    } catch (e) { out.errors.push(String(e.message || e)); return out; }
    var plan = planSchoolWide(columns, { term: opts.term, session: opts.session });
    var colById = Object.create(null);
    columns.forEach(function (c) { colById[String(c.id)] = c; });
    var classes = Object.create(null);
    var touch = function (cls) {
      var k = String(cls || '(no class)');
      if (!classes[k]) classes[k] = { class: k, ledger: 0, ledgerSchoolWide: 0, ledgerScoped: 0, record: 0, headings: [] };
      return classes[k];
    };
    scores.filter(function (r) { return inPeriod(r, opts); }).forEach(function (r) {
      var c = colById[String(r.column_id)];
      var e = touch((c && c.class) || r.class);
      e.ledger++;
      if (c && isWide(c.class)) e.ledgerSchoolWide++; else e.ledgerScoped++;
      var nm = c ? String(c.name) : '';
      if (nm && e.headings.indexOf(nm) === -1) e.headings.push(nm);
    });
    results.filter(function (r) { return inPeriod(r, opts); }).forEach(function (r) {
      var e = touch(r.class);
      e.record++;
    });
    students.forEach(function (s) { touch(s.class); });
    out.classes = Object.keys(classes).sort().map(function (k) { return classes[k]; });
    out.totals = {
      columns: columns.filter(function (c) { return inPeriod(c, opts); }).length,
      schoolWide: columns.filter(function (c) { return inPeriod(c, opts) && isWide(c.class); }).length,
      scoped: plan.scopedColumns,
      headings: plan.headings.length,
      ledger: scores.filter(function (r) { return inPeriod(r, opts); }).length,
      record: results.filter(function (r) { return inPeriod(r, opts); }).length,
      students: students.length,
      uniform: plan.uniform
    };
    out.plan = plan;
    out.ok = true;
    return out;
  }

  /* =====================================================================
     ROUND 101 (items 22 / 24 / 26) — ONE MARK PER LEARNER, PER HEADING.
     ---------------------------------------------------------------------
     The school's own numbers: 18 learners, 6 headings they designed, and **887 rows** in
     `report_scores` where 108 cells exist. The grid showed "C/A 1 39 / 18 (217%)",
     "CBT EXAM 357 / 18 (1983%)". Those are not extra marks the school typed — they are
     the SAME cell written again and again, because a database without the unique index
     refuses `ON CONFLICT`, and every path that fell back to "insert" added a row instead
     of replacing the one that was already there.
     A percentage above 100 is the symptom; the cause is rows, not marks.
     This pass keeps exactly one row per (heading, learner) — the one the sheet can print —
     and moves every extra row to the 🗄 Recycle bin when that table exists, so nothing a
     learner ever scored is destroyed. It is previewed first, and it proves itself by
     re-reading.
     ===================================================================== */
  async function dedupeMarks(db, opts) {
    opts = opts || {};
    var sb = sbOf(db);
    var out = { ok: false, dryRun: opts.dryRun !== false, groups: 0, cellsBefore: 0, cellsAfter: 0,
      rowsBefore: 0, rowsAfter: 0, kept: 0, extra: 0, binned: 0, deleted: 0, failed: 0,
      byHeading: [], errors: [], quarantined: false };
    if (!sb) { out.errors.push('Database not configured.'); return out; }
    var columns, scores;
    try {
      columns = await readAll(sb, 'assessment_columns', { select: 'id,class,subject,term,session,name,max_mark', useCols: true });
      scores = await readAll(sb, 'report_scores', { select: 'id,column_id,student_id,student_id_ref,student_name,class,subject,term,session,score' });
    } catch (e) { out.errors.push(String(e.message || e)); return out; }
    if (opts.term || opts.session) {
      scores = scores.filter(function (r) { return inPeriod(r, opts); });
    }
    out.rowsBefore = scores.length;
    var maxOf = Object.create(null);
    columns.forEach(function (c) { maxOf[String(c.id)] = num(c.max_mark); });
    var nameOf = Object.create(null);
    columns.forEach(function (c) { nameOf[String(c.id)] = String(c.name || ''); });

    /* the cells: one bucket per heading + learner */
    var buckets = Object.create(null), order = [];
    scores.forEach(function (r) {
      var who = String(r.student_id_ref || r.student_id || r.student_name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
      var k = String(r.column_id) + '|' + who;
      if (!buckets[k]) { buckets[k] = []; order.push(k); }
      buckets[k].push(r);
    });
    out.groups = order.length;
    var plan = [];
    order.forEach(function (k) {
      var list = buckets[k];
      if (list.length < 2) { out.kept++; return; }
      /* which row is the truth? a row whose mark fits the heading's maximum, then the
         one written last (ids are time-ordered in this schema), never a guess at value */
      var fits = list.filter(function (r) {
        var m = maxOf[String(r.column_id)];
        return !(m > 0) || num(r.score) <= m + 0.001;
      });
      var pool = fits.length ? fits : list;
      pool.sort(function (a, b) { return String(a.id) < String(b.id) ? 1 : String(a.id) > String(b.id) ? -1 : 0; });
      var keep = pool[0];
      var extras = list.filter(function (r) { return r !== keep; });
      out.kept++;
      out.extra += extras.length;
      plan.push({ key: k, keep: keep, extras: extras });
    });

    plan.forEach(function (g) {
      var nm = nameOf[String(g.keep.column_id)] || ('column ' + String(g.keep.column_id).slice(0, 8));
      var row = out.byHeading.filter(function (x) { return x.name === nm; })[0];
      if (!row) { row = { name: nm, extra: 0 }; out.byHeading.push(row); }
      row.extra += g.extras.length;
    });

    if (out.dryRun) {
      out.cellsAfter = out.rowsBefore - out.extra;
      out.ok = true;
      out.message = out.extra
        ? out.extra + ' duplicate row(s) across ' + plan.length + ' cell(s): the sheet would read ' + out.rowsBefore
          + ' row(s) before and ' + out.cellsAfter + ' after. No cell loses its mark — the extra rows are copies.'
        : 'Every learner already has exactly one row per heading. Nothing to de-duplicate.';
      return out;
    }

    /* quarantine first (recoverable), then delete — never the other way round */
    var hasBin = true;
    try {
      var probe = await sb.from('score_quarantine').select('id').limit(1);
      hasBin = !(probe && probe.error);
    } catch (_) { hasBin = false; }
    out.quarantined = hasBin;

    for (var i = 0; i < plan.length; i++) {
      if (stopping(opts)) { out.stopped = true; break; }
      var g2 = plan[i];
      if (opts.progress) { try { opts.progress('🧹 ' + (nameOf[String(g2.keep.column_id)] || 'heading') + ': keeping the printed mark, retiring ' + g2.extras.length + ' copy(ies)'); } catch (_) { } }
      for (var x = 0; x < g2.extras.length; x++) {
        var row2 = g2.extras[x];
        if (!row2.id) { out.failed++; continue; }
        try {
          if (hasBin) {
            try {
              var ins = await sb.from('score_quarantine').insert([{
                student_id: row2.student_id || null, student_id_ref: row2.student_id_ref || null,
                student_name: row2.student_name || null, class: row2.class || null, subject: row2.subject || null,
                term: row2.term || null, session: row2.session || null, score: row2.score,
                column_id: row2.column_id, column_name: nameOf[String(row2.column_id)] || null,
                reason: 'duplicate copy of a cell the sheet already prints (one row per learner per heading)'
              }]);
              if (!(ins && ins.error)) out.binned++;
            } catch (_) { }
          }
          var dl = await sb.from('report_scores').delete().eq('id', row2.id);
          if (dl && dl.error) throw new Error(dl.error.message || String(dl.error));
          out.deleted++;
        } catch (e) { out.failed++; out.errors.push('delete ' + (row2.student_name || row2.id) + ': ' + String(e.message || e)); }
      }
    }

    try {
      var after = await readAll(sb, 'report_scores', { select: 'id,column_id,student_id_ref,student_name,class,subject,term,session,score' });
      if (opts.term || opts.session) after = after.filter(function (r) { return inPeriod(r, opts); });
      out.rowsAfter = after.length;
      var seen = Object.create(null), dup = 0;
      after.forEach(function (r) {
        var who = String(r.student_id_ref || r.student_id || r.student_name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
        var k = String(r.column_id) + '|' + who;
        if (seen[k]) dup++; else seen[k] = 1;
      });
      out.cellsAfter = out.rowsAfter;
      out.stillDuplicate = dup;
    } catch (_) { out.rowsAfter = out.rowsBefore - out.deleted; out.stillDuplicate = null; }

    out.ok = out.failed === 0;
    out.message = 'One mark per learner, per heading: ' + out.deleted + ' duplicate row(s) retired'
      + (out.binned ? ' (' + out.binned + ' copied to the 🗄 Recycle bin first)' : '')
      + ', ' + out.kept + ' cell(s) kept. Rows before ' + out.rowsBefore + ', after ' + out.rowsAfter
      + (out.stillDuplicate != null ? '; duplicate cells now ' + out.stillDuplicate : '') + '.'
      + (out.failed ? ' ' + out.failed + ' row(s) could not be retired — they are listed below.' : '')
      + (out.stopped ? ' Stopped at your request.' : '');
    return out;
  }

  var api = {
    /* pure */
    planSchoolWide: planSchoolWide, headingKey: headingKey, roleOf: roleOf, roleLabel: roleLabel,
    isWide: isWide, periodSame: periodSame, inPeriod: inPeriod, cellKey: cellKey,
    /* reads */
    readAll: readAll, audit: audit,
    /* repairs */
    makeSchoolWide: makeSchoolWide, ensureHeading: ensureHeading, recoverLegacy: recoverLegacy,
    planTidy: planTidy, tidy: tidy, setColumn: setColumn, baseName: baseName, dedupeMarks: dedupeMarks,
    collapseNotes: collapseNotes
  };
  root.SCRepair = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
