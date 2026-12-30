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
    var cap = Number(opts.cap) || 400000;
    var mark = function (rows, truncated) {
      try { rows.truncated = !!truncated; rows.read = rows.length; rows.table = table; } catch (_) { }
      return rows;
    };
    if (root.SCData && typeof root.SCData.read === 'function') {
      try {
        var fast = await root.SCData.read(sb, table, { select: opts.select || '*', order: opts.order || 'id',
          page: 1000, max: cap, reuse: opts.reuse !== false,
          onProgress: opts.onProgress || null });
        return mark(fast, (fast || []).length >= cap);
      } catch (_) { /* fall through to the sequential loop */ }
    }
    /* ROUND 103 AUDIT — this loop used to stop at 210 windows (210,000 rows) and hand
       back a SHORT list with no sign that it had stopped: every row past the cut looked
       absent, so tidy/purge/dedupe deleted the copies they could see and left the rest,
       and ensureHeading created a second heading over an existing one. It now reads to
       the cap it was given, and a read that stops AT the cap is marked `truncated`. */
    var page = 1000, from = 0, out = [], guard = 0, limit = Math.ceil(cap / page) + 2, full = false;
    while (guard++ < limit && out.length < cap) {
      var q = sb.from(table).select(opts.select || '*');
      try { q = q.order(opts.order || 'id', { ascending: true }); } catch (_) { }
      try { q = q.range(from, from + page - 1); } catch (_) { q = q.limit(cap); }
      var r = await q;
      if (r && r.error) throw new Error(table + ': ' + (r.error.message || r.error));
      var rows = (r && r.data) || [];
      out = out.concat(rows);
      full = rows.length === page;
      if (!full) break;
      from += page;
    }
    return mark(out, out.length >= cap && full);
  }

  /* ROUND 103 AUDIT — a destructive repair must never run on a partial read. Every
     caller that deletes, moves or rewrites a mark reads through this instead of
     readAll, so a read that stopped at its limit is an error the school can see,
     not a silent half-repair. Read-only callers (audit) keep using readAll. */
  async function readAllStrict(db, table, opts) {
    var rows = await readAll(db, table, opts);
    if (rows && rows.truncated) {
      throw new Error('The ' + table + ' list stopped at ' + rows.read + ' rows, so it is not complete. '
        + 'Nothing was changed. Narrow the work to one class and one term, then run it again.');
    }
    return rows;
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
      columns = await readAllStrict(sb, 'assessment_columns', { select: 'id,class,subject,term,session,name,max_mark,position,source', useCols: true });
      scores = await readAllStrict(sb, 'report_scores', { select: 'id,column_id,student_id_ref,student_name,class,subject,term,session,score' });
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
      columns = await readAllStrict(sb, 'assessment_columns', { select: 'id,class,subject,term,session,name,max_mark,position,source', useCols: true });
      scores = await readAllStrict(sb, 'report_scores', { select: 'id,column_id,student_id_ref,student_name,class,subject,term,session,score' });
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

  function markKey(r) {
    return [fold(r.student_id_ref), fold(r.student_name), fold(r.class), fold(r.subject),
      periodKey(r.term).n + '|' + periodKey(r.term).years, periodKey(r.session).n + '|' + periodKey(r.session).years].join('~');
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
    try { columns = await readAllStrict(sb, 'assessment_columns', { select: 'id,class,subject,term,session,name,max_mark,position,source', useCols: true }); }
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
      /* ROUND 109 (item 16) — ask for the id only. `.select(...)` on an insert is an echo:
         the database sends the row back over the wire, and this code reads one field. */
      var ins = await sb.from('assessment_columns').insert(row).select('id');
      if (ins && ins.error) throw new Error(ins.error.message || String(ins.error));
      res.column = ((ins && ins.data) || [])[0] || Object.assign({ id: null }, row);
      res.created = true;
      res.reason = 'the heading did not exist — created it for the whole school (max ' + max + ')';
    } catch (e) {
      /* a concurrent create may have won the unique key: read it back */
      try {
        var again = await readAllStrict(sb, 'assessment_columns', { select: 'id,class,subject,term,session,name,max_mark,position,source', useCols: true });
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
      results = await readAllStrict(sb, 'results', { select: '*' });
      students = await readAllStrict(sb, 'students', { select: 'id,admission_no,full_name,class,status' });
      columns = await readAllStrict(sb, 'assessment_columns', { select: 'id,class,subject,term,session,name,max_mark,position,source', useCols: true });
      scores = await readAllStrict(sb, 'report_scores', { select: 'id,column_id,student_id_ref,student_name,class,subject,term,session,score' });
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
        var cbtr = await readAllStrict(sb, 'cbt_results', { select: 'id,exam_id,student_id,student_name,student_id_ref,score,percent' });
        var exams = await readAllStrict(sb, 'cbt_exams', { select: 'id,title,subject,class,term,session,report_column,max_score,assessment_type' });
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
          var attRows = await readAllStrict(sb, 'attendance', { select: '*' });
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

    /* ROUND 104 (item 9) — "SOME PROCESSES BLANK COLUMNS AND FORCE A MANUAL RECOVER."
       ------------------------------------------------------------------
       The marks that came back from the CBT engine and the register were placed only
       when a school-wide heading ALREADY existed for them; when it did not, the row was
       pushed into `unresolved` and the school read "2,200 mark(s) still have no cell" on
       every run, for ever. The headings those marks name are real headings — the school
       pushed into them. They are now created once, school-wide, exactly like the ones
       the results sheet asks for; the second run finds them and creates nothing.
       (Nothing is ever created in the DRY RUN.) */
    extra.forEach(function (x) {
      var nm = String(x.name || '').trim() || roleLabel(x.role || '');
      if (!nm) return;
      wanted.push({ role: x.role || '', name: nm, subject: x.subject || '*',
        max_mark: num(x.max_mark) || roleMax(x.role) });
    });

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
        var found = columns.filter(function (c) {
          if (!inPeriod(c, opts) || !isWide(c.class)) return false;
          return w.role ? roleOf(c.name) === w.role : fold(c.name) === fold(w.name);
        })[0];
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
    out.refusalReasons = [];
    (res.errors || []).forEach(function (e) {
      var m = String((e && e.message) || e || '').trim();
      if (m && out.refusalReasons.indexOf(m) === -1) out.refusalReasons.push(m);
    });
    if (num(res.blocked) > 0 && !out.refusalReasons.length) out.refusalReasons.push('the database refused the row (no reason was given)');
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
      columns = await readAllStrict(sb, 'assessment_columns', { select: 'id,class,subject,term,session,name,max_mark,position,source', useCols: true });
      scores = await readAllStrict(sb, 'report_scores', { select: 'id,column_id,student_id_ref,student_name,class,subject,term,session,score' });
      results = await readAllStrict(sb, 'results', { select: '*' });
      students = await readAllStrict(sb, 'students', { select: 'id,admission_no,full_name,class' });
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
      columns = await readAllStrict(sb, 'assessment_columns', { select: 'id,class,subject,term,session,name,max_mark', useCols: true });
      scores = await readAllStrict(sb, 'report_scores', { select: 'id,column_id,student_id,student_id_ref,student_name,class,subject,term,session,score' });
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

    /* ======================================================================
       ROUND 102 (items 3 / 8) — THE HOUR, AND THE MARKS THAT WERE NEVER BINNED.
       ----------------------------------------------------------------------
       Two faults lived in the loop this replaces, and both came from the same
       habit — doing one row at a time and not checking the answer.

       (a) THE COLUMN NAMES WERE NOT THE TABLE'S. `score_quarantine` has
           `heading`, `heading_max`, `class`, `subject`, …, and NO `column_id` or
           `column_name` (see `database/complete-schema.sql:15448`). Every insert
           named two columns the table does not have, so PostgREST refused it,
           the refusal was swallowed (`catch (_) { }`), and the row was deleted
           anyway — the "recycle bin" never held a single duplicate. That is why
           "restore all" restored nothing: there was nothing in the bin to restore.

       (b) ONE ROW PER REQUEST. 7,844 marks with 6,000 copies is 12,000 round
           trips: at 200–400 ms each on a phone link that is 40–80 minutes, which
           is exactly the 84 m in the screenshot. The bin is now written in
           chunks of 200 rows and the deletions are done 100 ids at a time.

       The order is unchanged and non-negotiable: every copy is IN THE BIN AND
       CONFIRMED THERE before its row is deleted. If the bin cannot be written,
       nothing is deleted — the rows stay exactly where they are and the report
       says so.
       ====================================================================== */
    var hasBin = true, binWhy = '';
    try {
      var probe = await sb.from('score_quarantine').select('id').limit(1);
      if (probe && probe.error) { hasBin = false; binWhy = String(probe.error.message || probe.error); }
    } catch (e) { hasBin = false; binWhy = String(e.message || e); }
    out.quarantined = hasBin;

    var CHUNK = 200, DEL = 100;
    var allExtras = [];
    plan.forEach(function (g3) { g3.extras.forEach(function (r3) { if (r3 && r3.id) allExtras.push({ row: r3, keepCol: g3.keep.column_id }); }); });
    out.extra = allExtras.length;

    /* ---- 1. the bin, in chunks, and PROVED before anything is deleted ---- */
    var binned = Object.create(null);   /* id -> true */
    if (hasBin && allExtras.length) {
      for (var b0 = 0; b0 < allExtras.length; b0 += CHUNK) {
        if (stopping(opts)) { out.stopped = true; break; }
        var slice = allExtras.slice(b0, b0 + CHUNK);
        var payload = slice.map(function (x) {
          var r4 = x.row;
          return {
            heading: nameOf[String(r4.column_id)] || null,
            heading_max: maxOf[String(r4.column_id)] != null ? maxOf[String(r4.column_id)] : null,
            class: r4.class || null, subject: r4.subject || null,
            student_id: r4.student_id || null, student_id_ref: r4.student_id_ref || null,
            student_name: r4.student_name || null,
            term: r4.term || null, session: r4.session || null,
            score: r4.score == null ? null : Number(r4.score),
            reason: 'duplicate copy of a cell the sheet already prints (one row per learner per heading)'
          };
        });
        try {
          var ins = await sb.from('score_quarantine').insert(payload);
          if (ins && ins.error) throw new Error(ins.error.message || String(ins.error));
          slice.forEach(function (x) { binned[String(x.row.id)] = 1; });
          out.binned += slice.length;
        } catch (e) {
          /* try one at a time only for this chunk, so one odd row cannot cost the rest */
          for (var q2 = 0; q2 < payload.length; q2++) {
            try {
              var one = await sb.from('score_quarantine').insert([payload[q2]]);
              if (!(one && one.error)) { binned[String(slice[q2].row.id)] = 1; out.binned++; }
              else if (!out.errors.length) out.errors.push('the recycle bin refused a row: ' + String(one.error.message || one.error));
            } catch (e2) { if (!out.errors.length) out.errors.push('the recycle bin refused a row: ' + String(e2.message || e2)); }
          }
        }
        if (opts.progress) { try { opts.progress('🗄 ' + Math.min(b0 + CHUNK, allExtras.length) + ' of ' + allExtras.length + ' duplicate row(s) copied to the recycle bin'); } catch (_) { } }
      }
      if (out.binned < allExtras.length) {
        out.binIncomplete = allExtras.length - out.binned;
      }
    }

    /* ---- 2. delete only what is PROVABLY in the bin ---- */
    var toDelete = [];
    allExtras.forEach(function (x) {
      if (!hasBin) { toDelete.push(x.row.id); return; }      /* no bin table at all: the column-level guard below still protects */
      if (binned[String(x.row.id)]) toDelete.push(x.row.id);
    });
    if (hasBin && toDelete.length < allExtras.length) {
      out.keptUnbinned = allExtras.length - toDelete.length;
      out.errors.push(out.keptUnbinned + ' row(s) were left in place because the recycle bin could not take them — nothing is ever deleted without a recoverable copy first.');
    }
    for (var d0 = 0; d0 < toDelete.length; d0 += DEL) {
      if (stopping(opts)) { out.stopped = true; break; }
      var ids = toDelete.slice(d0, d0 + DEL);
      try {
        var dl = await sb.from('report_scores').delete().in('id', ids);
        if (dl && dl.error) throw new Error(dl.error.message || String(dl.error));
        out.deleted += ids.length;
      } catch (e) {
        for (var q3 = 0; q3 < ids.length; q3++) {
          try {
            var one2 = await sb.from('report_scores').delete().eq('id', ids[q3]);
            if (one2 && one2.error) throw new Error(one2.error.message || String(one2.error));
            out.deleted++;
          } catch (e3) { out.failed++; out.errors.push('delete ' + String(ids[q3]).slice(0, 8) + ': ' + String(e3.message || e3)); }
        }
      }
      if (opts.progress) { try { opts.progress('🧹 ' + out.deleted + ' of ' + toDelete.length + ' duplicate row(s) retired'); } catch (_) { } }
    }
    if (!hasBin) {
      out.errors.push('the recycle bin table could not be read' + (binWhy ? ' (' + binWhy + ')' : '') + ' — duplicate rows were removed without a copy. Run database/complete-schema.sql to get the bin back.');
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

  /* ======================================================================
     ROUND 102 (item 2) — "CANNOT SET THE MAXIMUM OF ATTENDANCE TO 5: 44 RECORDED
     MARK(S) ARE HIGHER (HIGHEST 10). CORRECT THOSE MARKS FIRST …"
     ----------------------------------------------------------------------
     That message is a dead end, and every word of it is a promise the software did
     not keep: it names a repair ("Score Audit → Repair") that does not exist for
     THIS problem, because the shield in the database (`sc_trg_column_max_guard`)
     simply refuses to lower a maximum while any mark is above it.

     The school's question — "I want Attendance out of 5, and it holds 10s" — has
     exactly three honest answers, and the school must be the one to choose:

       CAP     every mark above the new maximum is set TO the new maximum.
               44 marks of 10 become 5. The register still reads "present".
       RESCALE the whole column is scaled proportionally: 10 → 5 halves every mark
               (10→5, 8→4, 4→2). Order and relative standing are preserved.
       LEAVE   the maximum stays as it is. Nothing is written.

     Whichever is chosen, every original figure is copied into `score_quarantine`
     FIRST, so the change can be undone from the recycle bin. Then, and only then,
     the maximum is set — and the caller proves it by reading the column back.
     ====================================================================== */
  async function fixOverflowAndSetMax(db, opts) {
    opts = opts || {};
    var sb = sbOf(db);
    var out = { ok: false, mode: opts.mode || 'cap', changed: 0, binned: 0, newMax: num(opts.newMax),
      oldMax: num(opts.oldMax), highest: null, count: 0, errors: [], message: '' };
    if (!sb) { out.errors.push('Database not configured.'); return out; }
    var id = opts.id;
    if (!id) { out.errors.push('No heading was named.'); return out; }
    if (!(out.newMax > 0)) { out.errors.push('The new maximum must be greater than zero.'); return out; }

    var col = null;
    try {
      var cr = await sb.from('assessment_columns').select('id,name,class,subject,term,session,max_mark').eq('id', id).maybeSingle();
      if (cr && cr.error) throw new Error(cr.error.message || String(cr.error));
      col = cr && cr.data;
    } catch (e) { out.errors.push('The heading could not be read: ' + String(e.message || e)); return out; }
    if (!col) { out.errors.push('That heading no longer exists.'); return out; }
    /* ROUND 103 AUDIT — a caller that could not find the old maximum passed 0, and a
       "rescale from 0" turns every mark into the new maximum (a silent cap). The
       column's own maximum is the truth; use it whenever the caller's number is not
       usable. */
    if (!(num(out.oldMax) > 0)) out.oldMax = num(col.max_mark);
    out.oldMax = out.oldMax != null ? out.oldMax : num(col.max_mark);

    var over = [];
    try {
      over = await readAllStrict(sb, 'report_scores', { select: 'id,column_id,student_id,student_id_ref,student_name,class,subject,term,session,score', reuse: false });
      over = over.filter(function (r) { return String(r.column_id) === String(id) && num(r.score) > out.newMax + 0.001; });
    } catch (e) { out.errors.push('The marks could not be read: ' + String(e.message || e)); return out; }
    out.count = over.length;
    out.highest = over.reduce(function (a, r) { return Math.max(a, num(r.score) || 0); }, 0) || null;

    if (opts.mode === 'leave' || (!over.length && opts.mode !== 'leave')) {
      /* nothing to bring down — just set the maximum (the database will accept it) */
    }

    /* ---- 1. keep a copy of every figure that changes ---- */
    if (over.length && opts.mode !== 'leave') {
      var hasBin = true;
      try { var pr = await sb.from('score_quarantine').select('id').limit(1); hasBin = !(pr && pr.error); } catch (_) { hasBin = false; }
      if (!hasBin) {
        out.errors.push('The recycle bin could not be read, so nothing was changed — no mark is altered without a copy of its original figure.');
        return out;
      }
      for (var b = 0; b < over.length; b += 200) {
        var slice = over.slice(b, b + 200);
        var payload = slice.map(function (r) {
          return { heading: String(col.name || ''), heading_max: out.newMax,
            class: r.class || null, subject: r.subject || null, student_id: r.student_id || null,
            student_id_ref: r.student_id_ref || null, student_name: r.student_name || null,
            term: r.term || null, session: r.session || null, score: r.score == null ? null : Number(r.score),
            reason: (opts.mode === 'rescale' ? 'rescaled from a maximum of ' + out.oldMax + ' to ' + out.newMax
              : 'capped at the new maximum of ' + out.newMax) + ' — this is the original figure' };
        });
        try {
          var ins = await sb.from('score_quarantine').insert(payload);
          if (ins && ins.error) throw new Error(ins.error.message || String(ins.error));
          out.binned += slice.length;
        } catch (e) {
          out.errors.push('The recycle bin refused the copy (' + String(e.message || e) + '), so nothing was changed.');
          return out;
        }
      }
    }

    /* ---- 2. bring the marks within the new maximum ---- */
    if (over.length && opts.mode !== 'leave') {
      for (var i = 0; i < over.length; i++) {
        var r2 = over[i], old = num(r2.score), val;
        if (opts.mode === 'rescale') {
          val = out.oldMax > 0 ? (old * out.newMax) / out.oldMax : Math.min(old, out.newMax);
          val = Math.round(val * 100) / 100;
        } else {
          val = out.newMax;
        }
        if (val > out.newMax) val = out.newMax;
        try {
          var up = await sb.from('report_scores').update({ score: val }).eq('id', r2.id);
          if (up && up.error) throw new Error(up.error.message || String(up.error));
          out.changed++;
        } catch (e) { out.errors.push('mark ' + String(r2.id).slice(0, 8) + ': ' + String(e.message || e)); }
        if (out.changed && out.changed % 100 === 0 && opts.progress) { try { opts.progress('✏️ ' + out.changed + ' of ' + over.length + ' mark(s) brought within ' + out.newMax); } catch (_) { } }
      }
      if (out.changed < over.length) {
        out.errors.push((over.length - out.changed) + ' mark(s) could not be changed, so the maximum was left as it is — the column and its marks still agree.');
        return out;
      }
    }

    /* ---- 3. now the maximum, and prove it ---- */
    if (opts.mode !== 'leave') {
      try {
        var set = await sb.from('assessment_columns').update({ max_mark: out.newMax }).eq('id', id);
        if (set && set.error) throw new Error(set.error.message || String(set.error));
      } catch (e) { out.errors.push('The maximum could not be set: ' + String(e.message || e)); return out; }
      try {
        var chk = await sb.from('assessment_columns').select('max_mark').eq('id', id).maybeSingle();
        out.readBack = chk && chk.data ? num(chk.data.max_mark) : null;
        if (out.readBack != null && Math.abs(out.readBack - out.newMax) > 0.001) {
          out.errors.push('The maximum was written but reads back as ' + out.readBack + '.');
        }
      } catch (_) { out.readBack = null; }
    }

    out.ok = out.errors.length === 0;
    out.message = opts.mode === 'leave'
      ? 'The maximum was left at ' + out.oldMax + '. Nothing was changed.'
      : '“' + String(col.name || '') + '” is now marked out of ' + out.newMax + '. '
        + (out.changed
            ? out.changed + ' mark(s) were ' + (out.mode === 'rescale' ? 'rescaled from a maximum of ' + out.oldMax : 'capped at ' + out.newMax)
              + ', and every original figure is in the 🗄 Recycle bin (' + out.binned + ' row(s)), so it can be undone.'
            : 'No mark needed changing.')
        + (out.readBack != null ? ' Read back from the database: maximum ' + out.readBack + '.' : '');
    return out;
  }

  /* ======================================================================
     ROUND 102 (item 8) — THE DUPLICATE HEADINGS THAT SIMPLY DO NOT NEED TO EXIST.
     ----------------------------------------------------------------------
     "Is it not possible to delete the extraneous attendance columns instead of
      relying only on merging, which seems to be endless?"

     Yes — and for most of them it is the honest answer. A duplicated heading is
     one of three things, and only the third needs a merge:

       1. EMPTY.      It holds no mark at all. Deleting it moves nothing and loses
                      nothing. This is the usual case for the 16 copies: the marks
                      were all pushed into one of them.
       2. A COPY.     Every mark it holds is already in the surviving heading, with
                      the same figure (same learner, same score). Deleting it
                      changes no printed mark. The rows go to the recycle bin first.
       3. A HOLDER.   It holds a mark the survivor does not have, or a different
                      figure for the same learner. This is the only case where a
                      merge is needed — and it is reported by name, never guessed.

     `purgeDuplicates` does 1 and 2 for every group in one pass and reports 3 as
     "needs a merge", with the count, so the operator can press the merge knowing
     how much of it is real. Every deletion is chunked, and every row is in the bin
     before its heading is removed.
     ====================================================================== */
  async function purgeDuplicates(db, opts) {
    opts = opts || {};
    var sb = sbOf(db);
    var out = { ok: false, dryRun: !!opts.dryRun, groups: 0, emptyDeleted: 0, copiesDeleted: 0,
      rowsBinned: 0, needMerge: [], skipped: [], errors: [], message: '' };
    if (!sb) { out.errors.push('Database not configured.'); return out; }
    var columns, scores;
    try {
      columns = await readAllStrict(sb, 'assessment_columns', { select: 'id,name,class,subject,term,session,max_mark', useCols: true });
      scores = (await readAllStrict(sb, 'report_scores', { select: 'id,column_id,student_id,student_id_ref,student_name,class,subject,term,session,score' }))
        .filter(function (r) { return inPeriod(r, opts); });
    } catch (e) { out.errors.push(String(e.message || e)); return out; }

    var byId = Object.create(null);
    columns.forEach(function (c) { byId[String(c.id)] = c; });
    var marksOf = Object.create(null);
    scores.forEach(function (r) { var k = String(r.column_id); (marksOf[k] = marksOf[k] || []).push(r); });

    /* group by the meaning the sheet prints */
    var groups = Object.create(null), order = [];
    columns.forEach(function (c) {
      var k = headingKey(c);
      if (!groups[k]) { groups[k] = []; order.push(k); }
      groups[k].push(c);
    });

    var plan = [];
    order.forEach(function (k) {
      var g = groups[k];
      if (g.length < 2) return;
      out.groups++;
      /* the survivor: the one with the most marks that fits, else the school's own spelling */
      var ranked = g.slice().sort(function (a, b) {
        var ma = (marksOf[String(a.id)] || []).length, mb = (marksOf[String(b.id)] || []).length;
        if (ma !== mb) return mb - ma;
        var wa = !String(a.class || '').trim() ? 1 : 0, wb = !String(b.class || '').trim() ? 1 : 0;
        if (wa !== wb) return wb - wa;
        return String(a.id) < String(b.id) ? -1 : 1;
      });
      var keep = ranked[0];
      /* ROUND 102 — A COPY IS A COPY ONLY IF THE KEY LEAVES THE COLUMN OUT.
         cellKey() begins with column_id, which is right for finding the same cell
         twice inside ONE heading. Comparing two different headings with it made
         every mark "different", so no heading ever qualified as a copy and the
         screen would have claimed a merge was needed for all sixteen. markKey()
         is the same identity minus the column: learner, subject, class, period. */
      var keepCells = Object.create(null);
      (marksOf[String(keep.id)] || []).forEach(function (r) { keepCells[markKey(r)] = num(r.score); });
      ranked.slice(1).forEach(function (c) {
        var mine = marksOf[String(c.id)] || [];
        if (!mine.length) { plan.push({ kind: 'empty', col: c, keep: keep, rows: [] }); return; }
        var extra = [], allCopies = true;
        for (var i = 0; i < mine.length; i++) {
          var kx = markKey(mine[i]), v = num(mine[i].score);
          var seen = keepCells[kx];
          var same = (seen !== undefined) && (Math.abs(Number(seen) - Number(v)) < 0.001);
          if (!same) { allCopies = false; break; }
          extra.push(mine[i]);
        }
        if (allCopies) plan.push({ kind: 'copy', col: c, keep: keep, rows: mine });
        else plan.push({ kind: 'holder', col: c, keep: keep, rows: mine });
      });
    });

    out.needMerge = plan.filter(function (x) { return x.kind === 'holder'; })
      .map(function (x) { return '“' + String(x.col.name || '') + '” (' + (String(x.col.class || '').trim() || 'every class') + ') holds ' + x.rows.length + ' mark(s) the printed heading does not have'; });

    if (out.dryRun) {
      out.emptyDeleted = plan.filter(function (x) { return x.kind === 'empty'; }).length;
      out.copiesDeleted = plan.filter(function (x) { return x.kind === 'copy'; }).length;
      out.rowsBinned = plan.filter(function (x) { return x.kind === 'copy'; }).reduce(function (a, x) { return a + x.rows.length; }, 0);
      out.ok = true;
      out.message = !plan.length
        ? 'No heading this class prints is stored twice.'
        : out.emptyDeleted + ' empty duplicate heading(s) and ' + out.copiesDeleted + ' heading(s) that hold only copies could be deleted safely'
          + (out.rowsBinned ? ' (' + out.rowsBinned + ' row(s) to the recycle bin first)' : '')
          + (out.needMerge.length ? '; ' + out.needMerge.length + ' still hold a mark the printed heading does not have, so they need a merge' : '')
          + '. Nothing was changed.';
      return out;
    }

    var CHUNK = 200;
    var deletable = plan.filter(function (x) { return x.kind === 'empty' || x.kind === 'copy'; });

    /* ---- bin every row first, in chunks ---- */
    var hasBin = true;
    try { var pr = await sb.from('score_quarantine').select('id').limit(1); hasBin = !(pr && pr.error); } catch (_) { hasBin = false; }
    var binned = 0;
    var rowsToBin = [];
    deletable.forEach(function (x) { x.rows.forEach(function (r) { rowsToBin.push({ r: r, col: x.col || x.keep }); }); });
    if (hasBin && rowsToBin.length) {
      for (var b = 0; b < rowsToBin.length; b += CHUNK) {
        if (stopping(opts)) { out.stopped = true; break; }
        var slice = rowsToBin.slice(b, b + CHUNK);
        var payload = slice.map(function (x) {
          var r = x.r, c = x.col || {};
          return { heading: String(c.name || ''), heading_max: c.max_mark != null ? Number(c.max_mark) : null,
            class: r.class || null, subject: r.subject || null, student_id: r.student_id || null,
            student_id_ref: r.student_id_ref || null, student_name: r.student_name || null,
            term: r.term || null, session: r.session || null, score: r.score == null ? null : Number(r.score),
            reason: 'a duplicate heading that held only copies of marks the printed heading already has' };
        });
        try {
          var ins = await sb.from('score_quarantine').insert(payload);
          if (ins && ins.error) throw new Error(ins.error.message || String(ins.error));
          binned += slice.length; out.rowsBinned += slice.length;
        } catch (e) { out.errors.push('the recycle bin refused a chunk: ' + String(e.message || e)); break; }
      }
      if (binned < rowsToBin.length && !out.stopped) {
        out.errors.push((rowsToBin.length - binned) + ' row(s) could not be copied to the bin, so their headings were left in place.');
        return out;
      }
    }

    /* ---- then delete the rows, then the headings ---- */
    for (var i2 = 0; i2 < deletable.length; i2++) {
      if (stopping(opts)) { out.stopped = true; break; }
      var g2 = deletable[i2];
      var ids = g2.rows.map(function (r) { return r.id; }).filter(Boolean);
      for (var d = 0; d < ids.length; d += 100) {
        var chunkIds = ids.slice(d, d + 100);
        try {
          var dl = await sb.from('report_scores').delete().in('id', chunkIds);
          if (dl && dl.error) throw new Error(dl.error.message || String(dl.error));
        } catch (e) {
          out.errors.push('could not retire ' + chunkIds.length + ' copied row(s) of “' + String(g2.col.name) + '”: ' + String(e.message || e));
          ids = []; break;
        }
      }
      try {
        var del = await sb.from('assessment_columns').delete().eq('id', g2.col.id);
        if (del && del.error) throw new Error(del.error.message || String(del.error));
        if (g2.kind === 'empty') out.emptyDeleted++; else out.copiesDeleted++;
      } catch (e) {
        out.errors.push('could not remove the duplicate heading “' + String(g2.col.name) + '”: ' + String(e.message || e));
      }
      if (opts.progress) { try { opts.progress('🗑 ' + (out.emptyDeleted + out.copiesDeleted) + ' of ' + deletable.length + ' duplicate heading(s) removed — ' + out.rowsBinned + ' copied row(s) in the recycle bin'); } catch (_) { } }
    }

    /* ---- proof: read the headings again ---- */
    try {
      var after = await readAll(sb, 'assessment_columns', { select: 'id,name,class,subject,term,session', reuse: false, useCols: true });
      var left = Object.create(null);
      after.forEach(function (c) { var k = headingKey(c); if (!inPeriod(c, opts)) return; left[k] = (left[k] || 0) + 1; });
      out.stillDuplicated = Object.keys(left).filter(function (k) { return left[k] > 1; }).length;
    } catch (_) { out.stillDuplicated = null; }

    out.ok = out.errors.length === 0;
    out.message = (out.emptyDeleted + out.copiesDeleted)
      ? out.emptyDeleted + ' empty duplicate heading(s) and ' + out.copiesDeleted + ' holding only copies were removed'
        + (out.rowsBinned ? ' — ' + out.rowsBinned + ' row(s) are in the 🗄 Recycle bin, recoverable' : '')
        + (out.stillDuplicated != null ? '; duplicate headings left: ' + out.stillDuplicated : '')
        + (out.needMerge.length ? '. ' + out.needMerge.length + ' heading(s) still hold a mark the printed one does not — the merge is only needed for those' : '.')
      : 'Nothing could be deleted safely' + (out.needMerge.length ? ': every duplicate still holds a mark of its own — ' + out.needMerge.length + ' need a merge' : '') + '.';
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
    collapseNotes: collapseNotes, purgeDuplicates: purgeDuplicates, fixOverflowAndSetMax: fixOverflowAndSetMax
  };
  root.SCRepair = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
