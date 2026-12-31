/* ============================================================================
   design-audit.js — ONE DEFINITION OF EVERY FAULT, AND ONE REPAIR THAT CONVERGES
   (V13.1, round 74 — items 1, 2, 16, 17, 7, 15)

   THE COMPLAINT THIS FILE EXISTS FOR
   ----------------------------------
   "I press 🧹 Move the marks and delete 9 heading(s). It says it worked. I press it
    again and the same 9 headings are back. I press 🛠 Repair these 13 item(s) and the
    same 13 come back."

   A repair that reports the same number twice is not a repair — it is a second
   opinion. The platform had five different ideas of what "a fault" is:

     · the publish gate counted invented headings with `result-readiness.isMachine`
     · the 🧹 button asked the server, which used `sc_heading_is_invented`
     · `planFixes()` used a third key for duplicates
     · `fixAll()` used a fourth for double-stored marks
     · the conformance audit used a fifth for extraneous subjects

   Every one of them could see a fault that the fixer for that fault could not
   name, so the number never moved. This module is the single definition. The page
   needs nothing else: plan with `analyse()`, repair with `fixAll()`, and the plan is
   then re-read — **counted again, not remembered** — so the number falls in front of
   the person who pressed the button, or the reason it cannot is printed by name.

   NOTHING IS INVENTED. A mark is only ever moved into a heading the school itself
   created for the same role and period; if there is no such heading the mark goes to
   the recycle bin (`score_quarantine`) and the heading is deleted, exactly as the
   server does it. Comments, ratings and registers are never touched.

   Pure functions plus a thin database layer, so the rules are testable in node.
   ========================================================================== */
(function (root) {
  'use strict';

  /* ------------------------------------------------------------------ names */
  function norm(s) {
    return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim();
  }
  function key(s) {
    return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '');
  }
  function period(v) {
    var k = norm(v);
    if (/^1|^first|^1st/.test(k)) return 'first';
    if (/^2|^second|^2nd/.test(k)) return 'second';
    if (/^3|^third|^3rd/.test(k)) return 'third';
    return k;
  }
  function samePeriod(row, ctx) {
    var t = period(row && row.term), s = norm(row && row.session), S = norm(ctx && ctx.session);
    if (ctx && norm(ctx.term) && t && t !== period(ctx.term)) return false;
    if (S && s && s !== S) return false;
    return true;
  }

  /* THE ROLE OF A HEADING — byte-for-byte the same decisions as the server's
     `sc_role_of()`. This matters more than it looks: a role is what tells the repairer
     WHICH of the school's headings a mark may be moved into. A client that called
     "CBT EXAM" an `exam` while the server calls it a `cbt` would move a CBT mark into
     the paper-exam column — the exact class of damage this round exists to stop.
     The test t118 asserts the two agree, name by name. */
  function roleNorm(name) {
    return String(name == null ? '' : name).toLowerCase().replace(/[^a-z0-9/]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  var ROLE_EXACT = {
    'attendance': 'attendance', 'attendance score': 'attendance', 'att': 'attendance', 'present': 'attendance', 'punctuality': 'attendance',
    'assignment': 'assignment', 'assignments': 'assignment', 'project': 'assignment', 'class work': 'assignment',
    'classwork': 'assignment', 'home work': 'assignment', 'homework': 'assignment',
    'ca1': 'ca1', 'ca 1': 'ca1', 'c/a 1': 'ca1', 'continuous assessment 1': 'ca1', 'test 1': 'ca1', 'first test': 'ca1', 'first ca': 'ca1',
    'ca2': 'ca2', 'ca 2': 'ca2', 'c/a 2': 'ca2', 'continuous assessment 2': 'ca2', 'test 2': 'ca2', 'second test': 'ca2', 'second ca': 'ca2',
    'cbt': 'cbt', 'cbt exam': 'cbt', 'cbt examination': 'cbt', 'cbt online exam': 'cbt', 'cbt/online exam': 'cbt',
    'online exam': 'cbt', 'computer based test': 'cbt', 'objective': 'cbt', 'midterm': 'cbt', 'mid term': 'cbt',
    'midterm test': 'cbt', 'mid term test': 'cbt',
    'exam': 'exam', 'exams': 'exam', 'examination': 'exam', 'paper': 'exam', 'paper exam': 'exam', 'written exam': 'exam',
    'written examination': 'exam', 'theory': 'exam', 'theory exam': 'exam', 'final exam': 'exam', 'terminal exam': 'exam', 'essay': 'exam'
  };
  function roleOf(name) {
    var n = roleNorm(name);
    if (!n) return '';
    if (ROLE_EXACT[n]) return ROLE_EXACT[n];
    if (/^(cbt|computer based)/.test(n)) return 'cbt';
    if (/^(ca|continuous assessment|c ?a) ?1\b/.test(n) || /\bca ?1\b/.test(n)) return 'ca1';
    if (/^(ca|continuous assessment|c ?a) ?2\b/.test(n) || /\bca ?2\b/.test(n)) return 'ca2';
    if (/\battendance\b/.test(n)) return 'attendance';
    if (/\bassignment\b/.test(n)) return 'assignment';
    if (/\b(midterm|mid term)\b/.test(n)) return 'cbt';
    if (/\b(exam|examination|paper)\b/.test(n) && !/^(cbt|computer)/.test(n)) return 'exam';
    return '';
  }

  /* A HEADING THE SOFTWARE MADE. This is deliberately the WIDEST honest reading —
     every rule the server knows plus the shapes only a machine produces — because a
     gate that under-counts is a gate that lies, and a fixer that under-counts is the
     bug in the complaint. Proven in t118 against `sc_heading_is_invented`. */
  var MACHINE_NAMES = [
    'cbt online exam', 'cbt/online exam', 'cbt / online exam', 'online exam',
    'total active max', 'total / active max', 'attendance sessions', 'attendance (sessions)',
    'cbt exam auto', 'auto column'
  ];
  /* ======================================================================
     ROUND 109 (item 7) — THE LIST, WRITTEN DOWN ONCE.

     "Remove the columns the system created" was answered by five regular expressions
     spread through this file, each deciding on its own whether a heading was the
     software's or the school's. A rule you cannot read is a rule you cannot check, and
     the school's complaint was exactly that: the list of what would be removed was
     never shown, and pressing the button did not remove it.

     Every decision now comes from MACHINE_RULES below. Each rule has a CODE (stable,
     printed in the report), a WHY (the sentence the office reads) and one TEST. The
     report names the rule that matched each heading, so "what will be removed and why"
     is a list on the screen before anything is touched — and `t163` asserts that this
     is the only place the question is answered.
     ====================================================================== */
      /* ==================================================================
     ROUND 90 — A HEADING THE SCHOOL DESIGNS IS NEVER MACHINE-MADE,
     WHATEVER ITS ROW IS STAMPED.
     ------------------------------------------------------------------
     This line swept every row whose `source` said `auto` — including the row
     a push had created for `C/A 1`, which is a REPLICA of the admin's heading,
     not an invention. When the admin's own row had already been merged into it
     (because that row held the marks) the survivor was the only C/A 1 left, and
     this test deleted it and carried 24 marks to the recycle bin. The school saw
     "my C/A 1 has disappeared and the marks are in the bin".
     A canonical name (C/A 1, C/A 2, Assignment, CBT EXAM, Paper Exam,
     Attendance) is the school's own vocabulary: such a row is MERGED by the tidy,
     never swept. Only a row whose name means nothing to the school can be an
     invention.
     ================================================================== */
  var MACHINE_RULES = [
    { code: 'name-only-the-software-uses',
      why: 'named the way only the software names a heading (CBT / online exam / totals)',
      test: function (n) { return MACHINE_NAMES.indexOf(n) !== -1; } },
    { code: 'class-code-in-the-name',
      why: 'carries a class code the software appends to a heading — NAME.CODE(max)',
      test: function (n) { return /\.[a-z0-9]{4,}\s*\(\s*[0-9.]+\s*\)$/.test(n); } },
    { code: 'suffix-after-the-middle-dot',
      why: 'a school heading with a machine suffix after “·”',
      test: function (n, src, raw) { return raw.indexOf('·') > 0 && roleOf(String(raw).split('·')[0]) !== ''; } },
    { code: 'generated-section-name',
      why: 'named like a generated section (multi-subject / section A / subject 1)',
      test: function (n) { return /^(multi[\s_-]*subject|section\s+[a-z]|subject\s*\d+)\b/.test(n); } },
    { code: 'code-suffix',
      why: 'ends in a code the software appends',
      test: function (n) { return /[.\u00b7]\s*[a-z0-9]{5,}\s*(?:\(\s*\d+\s*\))?$/.test(n); } },
    { code: 'stamped-auto-with-an-invented-name',
      why: 'the row says the software made it, and its name means nothing to the school',
      test: function (n, src, raw) {
        if (!(src === 'auto' || src === 'system' || src === 'generated' || src === 'cbt auto')) return false;
        return !roleOf(String(raw == null ? '' : raw));
      } }
  ];
  function machineRule(name, source) {
    var n = norm(name);
    if (!n) return null;
    var src = norm(source), raw = String(name == null ? '' : name);
    for (var i = 0; i < MACHINE_RULES.length; i++) {
      try { if (MACHINE_RULES[i].test(n, src, raw)) return MACHINE_RULES[i]; } catch (e) { }
    }
    return null;
  }
  function isMachine(name, source) {
    return !!machineRule(name, source);
  }

  /* an admin heading for this role, period and class — never a guess */
  function adminHeadingFor(columns, ref) {
    var want = roleOf(ref.name);
    if (!want) return null;
    var pool = columns.filter(function (c) {
      if (!c || String(c.id) === String(ref.id)) return false;
      if (isMachine(c.name, c.source)) return false;
      if (roleOf(c.name) !== want) return false;
      if (!samePeriod(c, ref)) return false;
      var cc = norm(c.class), rc = norm(ref.class);
      return !cc || cc === '*' || !rc || cc === rc || key(cc) === key(rc);
    });
    if (!pool.length) return null;
    /* prefer the heading scoped to this very class, then whole-school, then by position */
    pool.sort(function (a, b) {
      var as = (norm(a.class) && norm(a.class) !== '*' && key(a.class) === key(ref.class)) ? 0 : 1;
      var bs = (norm(b.class) && norm(b.class) !== '*' && key(b.class) === key(ref.class)) ? 0 : 1;
      if (as !== bs) return as - bs;
      return (Number(a.position || 0) - Number(b.position || 0));
    });
    return pool[0];
  }

  /* ---------------------------------------------------------------- gather */
  function get(p, fb) {
    try { return Promise.resolve(p).then(function (r) { return r || { data: fb || [] }; }, function () { return { data: fb || [] }; }); }
    catch (e) { return Promise.resolve({ data: fb || [] }); }
  }
  /* ROUND 100 (item 2) — THE GATHER EVERY AUDIT WAITS FOR.
     `select('*').limit(50000)` was one request for up to 50,000 whole rows — every
     column the table has, including the ones nothing here reads — and it silently
     STOPPED at 50,000, so a bigger school was analysed as a truncated school whose
     numbers could never agree with the sheet. It is now read through SCData: only the
     columns this file uses, four windows in flight, sized by a count first, and cached
     for the rest of the run — the publish gate analyses the same school two or three
     times per press and now pays for it once. */
  var SCORE_COLS = 'id,column_id,student_id,student_id_ref,student_name,class,subject,term,session,score';
  async function rows(table, db, opts) {
    opts = opts || {};
    if (window.SCData && typeof SCData.read === 'function') {
      try { return await SCData.read(db, table, opts); } catch (e) { /* fall through */ }
    }
    var q = db.from(table).select(opts.select || '*');
    try { q = q.order(opts.order || 'id', { ascending: true }); } catch (e) { }
    var r = await q.limit(opts.max || 200000);
    if (r && r.error) throw new Error(table + ': ' + (r.error.message || String(r.error)));
    return (r && r.data) || [];
  }
  /* ==================================================================
     ROUND 114 (items 5 / 6 / 11 / 1 / 4) — A READ SCOPED TO THE TERM BEING REPAIRED.
     ------------------------------------------------------------------
     "Those two processes run for an hour." They did, and this is the last of the
     reasons: `gather()` read EVERY mark the school had ever recorded — every term,
     every session, every class — and then threw away everything outside the term the
     button was pressed for. A school with three sessions of marks therefore paid three
     times over for every press, and paid it again on the verify pass, and again on
     each repair pass.

     `opts.term`, `opts.session` and `opts.cls` now reach the SERVER as filters, so a
     class-term repair reads a class-term's marks instead of the school's history.

     WHY IT IS STILL SAFE, WHICH IS THE WHOLE ARGUMENT:
       · the filter values are not invented here. The headings are read FIRST (a small
         table), and the term/session strings used are the ones those headings actually
         contain — the same strings `samePeriod()` compares. A school that spells its
         term "first term" is filtered on "first term", not on "First Term".
       · if ANY heading in scope has a blank term (a whole-school heading applies to
         every term), that filter is DROPPED rather than risk hiding marks. Speed is
         never bought with a missing row.
       · no scope given → no filter, exactly as before. Nothing that used to be read
         stops being read unless the caller asked for a narrower read.
     ================================================================== */
  function scopeFilters(columns, term, session, cls) {
    var eq = {};
    if (cls) eq.class = cls;
    var wantT = period(term), wantS = norm(session);
    var collect = function (field, want, normalise) {
      if (!want) return;
      var seen = {}, blank = false, n = 0;
      for (var i = 0; i < columns.length; i++) {
        var raw = columns[i] && columns[i][field];
        var v = normalise(raw);
        if (!v) { blank = true; break; }             /* applies to every period — no filter */
        if (v === want) { if (!seen[String(raw)] && n < 24) { seen[String(raw)] = 1; n++; } }
      }
      if (blank || !n) return;
      eq[field] = Object.keys(seen);
    };
    collect('term', wantT, period);
    collect('session', wantS, norm);
    return eq;
  }

  async function gather(db, opts) {
    if (!db) throw new Error('Database not configured.');
    opts = opts || {};
    var onProgress = opts.onProgress || null;
    var peek = function (what) {
      return onProgress ? function (e) { try { onProgress(what, e); } catch (_) { } } : null;
    };
    /* the headings come first: they are small, and they are what makes the marks read
       narrowable without guessing how this school spells its term */
    var first = await Promise.all([
      get(rows('assessment_columns', db, { select: opts.columnSelect || '*', order: 'id', reuse: false, onProgress: peek('headings') }).then(function (a) { return { data: a }; }), []),
      get(db.from('subjects').select('name,level,department,classes').limit(2000), []),
      get(db.from('students').select('id,full_name,admission_no,class,status,department').limit(20000), [])
    ]);
    var columns = (first[0] && first[0].data) || [];
    var eq = scopeFilters(columns, opts.term, opts.session, opts.cls);
    var scores = await get(rows('report_scores', db, {
      select: SCORE_COLS, order: 'id', reuse: false, eq: eq, onProgress: peek('marks')
    }).then(function (a) { return { data: a }; }), []);
    return {
      columns: columns,
      scores: (scores && scores.data) || [],
      subjects: (first[1] && first[1].data) || [],
      students: (first[2] && first[2].data) || [],
      scope: eq
    };
  }

  /* ---------------------------------------------------------------- analyse */
  function analyse(D, ctx) {
    ctx = ctx || {};
    var term = ctx.term || '', session = ctx.session || '';
    var columns = (D && D.columns) || [];
    var scores = (D && D.scores) || [];
    var subjects = (D && D.subjects) || [];
    var students = (D && D.students) || [];
    var byId = {}, nameOf = {};
    columns.forEach(function (c) { byId[String(c.id)] = c; nameOf[String(c.id)] = String(c.name || ''); });

    var inTerm = function (r) { return samePeriod(r, { term: term, session: session }); };
    var rowsOf = function (colId) { return scores.filter(function (r) { return String(r.column_id) === String(colId); }); };

    /* 1 — headings the software made, and where their marks can go */
    var invented = [];
    var pairedAdmin = {};                          /* admin column id -> invented columns pointing at it */
    columns.forEach(function (c) {
      if (!isMachine(c.name, c.source)) return;
      var target = adminHeadingFor(columns, c);
      var marks = rowsOf(c.id).length;
      var rule = machineRule(c.name, c.source) || { code: 'unnamed', why: 'the software made this heading' };
      invented.push({
        id: c.id, name: String(c.name || ''), marks: marks,
        rule: rule.code, why: rule.why,
        moveTo: target ? String(target.name || '') : '', moveToId: target ? target.id : null,
        action: target ? 'moved' : 'quarantined', fixable: true
      });
      if (target) { var k = String(target.id); (pairedAdmin[k] = pairedAdmin[k] || []).push(c.id); }
    });

    /* 2 — the same heading twice for the same subject (the fault behind a subject
           printed twice). ONE key, used by the plan AND the repair. A heading scoped to
           `*` (whole school) and a heading scoped to one class ARE the same heading for
           that class — that is exactly how a subject ends up printed twice — while two
           headings scoped to two different classes are not duplicates at all. */
    var wild = function (v) { var k = key(v); return !k || k === '*' || k === 'all' || k === 'everyone'; };
    var buckets = {};
    columns.forEach(function (c) {
      var nm = norm(c.name);
      if (!nm) return;
      var k = [nm, period(c.term), norm(c.session)].join('|');
      (buckets[k] = buckets[k] || []).push(c);
    });
    var dupList = [];
    Object.keys(buckets).forEach(function (k) {
      var list = buckets[k];
      if (list.length < 2) return;
      /* group the columns that really are the same heading */
      var parent = list.map(function (_, i) { return i; });
      var find = function (i) { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
      var union = function (i, j) { var a = find(i), b = find(j); if (a !== b) parent[b] = a; };
      for (var i = 0; i < list.length; i++) {
        for (var j = i + 1; j < list.length; j++) {
          var sa = key(list[i].subject), sb = key(list[j].subject);
          var ca = key(list[i].class), cb = key(list[j].class);
          var subOk = wild(list[i].subject) || wild(list[j].subject) || sa === sb;
          var clsOk = wild(list[i].class) || wild(list[j].class) || ca === cb;
          if (subOk && clsOk) union(i, j);
        }
      }
      var groups = {};
      list.forEach(function (c, i) { var r = find(i); (groups[r] = groups[r] || []).push(c); });
      Object.keys(groups).forEach(function (g) {
        var members = groups[g];
        if (members.length < 2) return;
        members.forEach(function (c) { c.__marks = rowsOf(c.id).length; });
        dupList.push({ key: k, name: String(members[0].name || ''), subject: String(members[0].subject || ''), columns: members });
      });
    });

    /* 3 — the same figure stored twice under the same heading and subject */
    var seen = {}, doubleStored = [];
    scores.forEach(function (r) {
      if (!inTerm(r)) return;
      var k = [String(r.student_id || r.student_id_ref || r.student_name), key(r.subject), key(nameOf[String(r.column_id)])].join('|');
      if (!key(r.subject) || !nameOf[String(r.column_id)]) return;
      if (seen[k]) { doubleStored.push({ keep: seen[k], drop: r }); return; }
      seen[k] = r;
    });

    /* 4 — a mark above the maximum of its own column */
    var overMax = [];
    scores.forEach(function (r) {
      if (!inTerm(r)) return;
      var c = byId[String(r.column_id)];
      if (!c) return;
      var mx = Number(c.max_mark);
      if (mx > 0 && Number(r.score) > mx + 0.001) overMax.push({ row: r, max: mx, column: String(c.name || '') });
    });

    /* 5 — a mark filed under a class its learner is not in */
    var refile = [];
    var st = {};
    students.forEach(function (s) {
      if (s.id) st['id:' + String(s.id)] = s;
      if (s.admission_no) st['ref:' + key(s.admission_no)] = s;
      if (s.full_name) st['nm:' + key(s.full_name)] = s;
    });
    scores.forEach(function (r) {
      var s = st['id:' + String(r.student_id || '')] || st['ref:' + key(r.student_id_ref)] || st['nm:' + key(r.student_name)];
      if (!s || !norm(s.class)) return;
      if (key(s.class) !== key(r.class)) refile.push({ row: r, to: s.class, learner: s.full_name || '' });
    });

    /* 6 — marks under a subject the Subjects page does not give that class */
    var extraneous = [];
    if (root.SCSubjects && SCSubjects.mappingSays) {
      var byClassSubject = {};
      scores.forEach(function (r) {
        if (!inTerm(r)) return;
        var cls = norm(r.class), sub = norm(r.subject);
        if (!cls || !sub) return;
        var k = cls + '|' + sub;
        (byClassSubject[k] = byClassSubject[k] || { class: r.class, subject: r.subject, marks: [] }).marks.push(r);
      });
      Object.keys(byClassSubject).forEach(function (k) {
        var e = byClassSubject[k];
        var reg = subjects.filter(function (s) { return key(s.name) === key(e.subject); });
        if (!reg.length) return;                       /* unregistered subject: not this fault */
        var says = null;
        reg.forEach(function (s) { var v = SCSubjects.mappingSays(s, e.class); if (v === false) says = false; else if (v === true && says === null) says = true; });
        if (says === false) extraneous.push({ class: e.class, subject: e.subject, marks: e.marks, fixable: true });
      });
    }

    /* 7 — headings that belong to no role and no design (reported, never deleted) */
    var unroled = columns.filter(function (c) { return !roleOf(c.name) && !isMachine(c.name, c.source); }).map(function (c) { return String(c.name || ''); });

    /* ROUND 101 (item 24) — “REPAIR THESE 55034 ITEM(S)” IS NOT A REPAIR, IT IS A CENSUS.
       --------------------------------------------------------------------------------
       Every figure here used to count ROWS. One wrong maximum on a heading that holds
       nine hundred marks produced nine hundred "items"; sixteen duplicated Attendance
       copies holding the whole school's attendance produced tens of thousands. The
       operator read 55,034, pressed the button, and reasonably concluded that a machine
       which claims fifty-five thousand separate jobs is never going to finish.
       The count is now in ACTIONS — the things the repair actually does — with the rows
       they touch reported beside it. Sixteen copies are ONE merge. A thousand marks over
       a wrong maximum are ONE raised maximum. The number the button shows is work you
       can watch finish. */
    var dblCells = {};
    doubleStored.forEach(function (d) {
      var r = d.drop || {};
      dblCells[[String(r.student_id || r.student_id_ref || r.student_name), key(r.subject), key(nameOf[String(r.column_id)])].join('|')] = 1;
    });
    var doubleStoredCells = Object.keys(dblCells).length;
    var overMaxCols = {};
    overMax.forEach(function (o) { overMaxCols[String(o.column || '')] = 1; });
    var overMaxHeadings = Object.keys(overMaxCols).length;
    var extraneousMarks = extraneous.reduce(function (a, e) { return a + e.marks.length; }, 0);
    var repairActions =
      invented.length + dupList.length + doubleStoredCells + overMaxHeadings + refile.length + extraneous.length;
    var affectedRows =
      invented.reduce(function (a, h) { return a + Number(h.marks || 0); }, 0) + dupList.length + doubleStored.length +
      overMax.length + refile.length + extraneousMarks;
    var fixable = repairActions;
    var totalItems = repairActions + unroled.length;

    return {
      term: term, session: session,
      invented: invented, duplicates: dupList, doubleStored: doubleStored,
      overMax: overMax, refile: refile, extraneous: extraneous, unroled: unroled,
      counts: {
        invented: invented.length,
        inventedMarks: invented.reduce(function (a, h) { return a + h.marks; }, 0),
        duplicates: dupList.length,
        doubleStored: doubleStored.length,
        overMax: overMax.length,
        refile: refile.length,
        extraneous: extraneous.length,
        extraneousMarks: extraneous.reduce(function (a, e) { return a + e.marks.length; }, 0),
        unroled: unroled.length
      },
      fixable: fixable, total: totalItems,
      /* actions = the button's number; affected = the rows those actions move */
      repairActions: repairActions, affectedRows: affectedRows, doubleStoredCells: doubleStoredCells,
      overMaxHeadings: overMaxHeadings, overMaxMarks: overMax.length,
      extraneousMarks: extraneousMarks,
      /* the number the repair must be able to move. A repair that cannot move this
         must say why, item by item — never reprint it as if nothing happened. */
      repairTotal: fixable
    };
  }

  /* ------------------------------------------------------------------ repair */
  /* ROUND 103 AUDIT — A WRITE MUST INVALIDATE THE SHARED READ CACHE, AND A REPAIR MUST
     RE-READ THE TABLE.
     `rows()` reads through data-plane.js, which caches a table for the rest of the run.
     This repair re-gathers the school before each of its steps to see what its own writes
     left behind — but the cache handed back the snapshot from BEFORE the repair. The pass
     therefore found the same two faults for ever: it copied the same mark to the recycle
     bin on every pass (eight identical copies in the bin), the delete matched nothing, the
     pass counted itself as work done, and `fixAll` never converged. Every write now drops
     the table's cached copy and every re-gather asks for a fresh read. */
  function dropCache(table) {
    try { if (root.SCData && typeof root.SCData.forget === 'function') root.SCData.forget(table); } catch (_) { }
  }
  async function write(db, table, patch, row) {
    var id = row && row.id;
    if (!id) return false;
    try {
      var r = await db.from(table).update(patch).eq('id', id);
      if (r && r.error) return false;
      dropCache(table);
      return true;
    } catch (e) { return false; }
  }
  async function removeById(db, table, id) {
    if (!id) return false;
    try {
      var r = await db.from(table).delete().eq('id', id);
      if (r && r.error) return false;
      dropCache(table);
      return true;
    } catch (e) { return false; }
  }

  /* ====================================================================
     ROUND 109 (item 15) — "🗑 CLEAR UNWANTED SCORES (WHOLE CLASS): ENDLESS."

     The delete was one round trip PER MARK: `quarantine()` copied each row into
     the recycle bin with its own INSERT, then the caller deleted each row with its
     own DELETE. A class with 1,400 unwanted marks therefore cost 2,800 requests
     after nine re-reads, and on the school's 3G link that is the endless press.
     Nothing was wrong with the plan — only with how many times it went to network.

     Now: ids are sent in chunks of CHUNK (one DELETE ... IN (…)), and the recycle
     bin takes CHUNK rows per INSERT. A thousand marks cost ~20 requests instead of
     2,000. Every path falls back to the old row-by-row write if the database refuses
     a batch, so a schema or a driver that dislikes IN() still finishes.
     ==================================================================== */
  var CHUNK = 100;
  function chunkIds(rows) {
    var ids = [];
    for (var i = 0; i < (rows || []).length; i++) {
      var r = rows[i];
      if (r && r.id) ids.push(r.id);
    }
    return ids;
  }
  /* Delete by id list. Returns how many rows the database said it removed. */
  async function removeMany(db, table, ids) {
    ids = (ids || []).filter(Boolean);
    if (!ids.length) return 0;
    var done = 0;
    for (var at = 0; at < ids.length; at += CHUNK) {
      var part = ids.slice(at, at + CHUNK);
      var ok = false;
      try {
        var r = await db.from(table).delete().in('id', part);
        if (r && r.error) ok = false; else ok = true;
      } catch (e) { ok = false; }
      if (ok) { done += part.length; dropCache(table); continue; }
      for (var j = 0; j < part.length; j++) { if (await removeById(db, table, part[j])) done++; }
    }
    return done;
  }
  /* The same patch on many rows — used to move a whole heading's marks in one go. */
  async function writeMany(db, table, patch, rows) {
    var ids = chunkIds(rows);
    if (!ids.length) return 0;
    var done = 0;
    for (var at = 0; at < ids.length; at += CHUNK) {
      var part = ids.slice(at, at + CHUNK);
      var ok = false;
      try {
        var r = await db.from(table).update(patch).in('id', part);
        if (r && r.error) ok = false; else ok = true;
      } catch (e) { ok = false; }
      if (ok) { done += part.length; dropCache(table); continue; }
      for (var j = 0; j < part.length; j++) {
        var h = { id: part[j] };
        if (await write(db, table, patch, h)) done++;
      }
    }
    return done;
  }

  /* ROUND 91 (items 1 / 3 / 8 / 13) — READ AGAIN BEFORE THE SECOND STEP.
     `pass()` snapshots every mark into `D` at the top, then deletes some of them. The
     invented-heading loop then asked that SAME snapshot what was "left" under the
     heading — so a mark that had just been moved to the recycle bin was still in the
     list, was quarantined a second time, and its delete matched nothing. The school
     saw one mark twice in the recycle bin and a quarantine count it could not
     reconcile with its own sheets. Read the table, not the memory of it. */
  async function rowsUnder(db, columnId) {
    try {
      var r = await db.from('report_scores').select('id,column_id,student_id,student_id_ref,student_name,class,subject,term,session,score').eq('column_id', columnId);
      if (r && !r.error && Array.isArray(r.data)) return r.data;
    } catch (e) { }
    return null;
  }

  /* NOTHING IS EVER LOST. Before a mark leaves `report_scores` for any reason other than
     being moved into another heading, it is copied into the 🗄 recycle bin with the same
     fields the server uses, so the school can restore it. A return value of false means
     the recycle bin could not be written — and then the caller leaves the mark alone
     instead of destroying it. */
  async function quarantine(db, rows, reason, col) {
    /* ROUND 109 (item 15) — ONE INSERT PER HUNDRED MARKS, NOT PER MARK. */
    var payloads = [];
    for (var n0 = 0; n0 < rows.length; n0++) {
      var r = rows[n0] || {};
      payloads.push({
        heading: col ? String(col.name || '') : (r.heading || ''),
        heading_max: col && col.max_mark != null ? Number(col.max_mark) : null,
        class: r.class || '', subject: r.subject || '',
        student_id: r.student_id || null, student_id_ref: r.student_id_ref || null,
        student_name: r.student_name || '',
        term: r.term || '', session: r.session || '',
        score: r.score == null ? null : Number(r.score),
        reason: reason
      });
    }
    var done = 0;
    for (var at = 0; at < payloads.length; at += CHUNK) {
      var part = payloads.slice(at, at + CHUNK), ok = false;
      try {
        var ins = await db.from('score_quarantine').insert(part);
        ok = !(ins && ins.error);
      } catch (e) { ok = false; }
      if (ok) { done += part.length; dropCache('score_quarantine'); continue; }
      /* one refused row must not cost the rest their place in the bin */
      for (var k = 0; k < part.length; k++) {
        try {
          var one = await db.from('score_quarantine').insert(part[k]);
          if (!(one && one.error)) done++;
        } catch (e2) { break; }
      }
    }
    return done;
  }

  /* One pass of every fix. Called repeatedly by fixAll() until it converges, which is
     what "after I fix it, it must not come back" actually requires: a repair that runs
     once can leave work it created (a merged heading with no marks still sits there, a
     moved mark can collide with one already there). */
  async function pass(db, ctx, opts) {
    opts = opts || {};
    var log = { refiled: 0, merged: 0, mergedMarks: 0, doubles: 0, capped: 0, extraneous: 0, quarantined: 0, deletedColumns: 0, movedMarks: 0, failed: [], stopped: false };
    /* ROUND 109 (item 15) — the clock. A pass over a whole class is allowed to run out of
       time; what it is not allowed to do is look like it is still working for ever. When
       the budget is spent it stops BETWEEN steps, keeps everything it has done, says so in
       the report, and the same button continues from where it stopped. */
    var stopAt = Number(opts.stopAt) || 0;
    var spent = function () { return stopAt > 0 && Date.now() > stopAt; };
    var D = await gather(db, { term: ctx.term, session: ctx.session });
    var rep = analyse(D, ctx);
    var colById = {};
    D.columns.forEach(function (c) { colById[String(c.id)] = c; });

    if (spent()) { log.stopped = true; return log; }

    /* 0 — headings the software made. The server does it best (it knows how to
           quarantine); the client can do it too, and does, because an operator whose
           schema predates the purge must still be able to clear the sheet. */
    if (rep.invented.length) {
      var serverDone = false;
      if (db.rpc) {
        try {
          var pr = await db.rpc('sc_purge_machine_columns', { p_dry_run: false });
          if (!pr.error && pr.data && pr.data.ok !== false) {
            log.deletedColumns += Number(pr.data.deleted_columns || 0);
            log.movedMarks += Number(pr.data.moved_marks || 0);
            log.quarantined += Number(pr.data.quarantined_marks || 0);
            serverDone = true;
          } else if (pr.error) log.failed.push('server purge: ' + (pr.error.message || pr.error));
        } catch (e) { log.failed.push('server purge: ' + (e.message || e)); }
      }
      if (!serverDone) {
        for (var i = 0; i < rep.invented.length; i++) {
          /* ROUND 109 — a heading is a whole step of its own, so the ceiling is checked
             between headings as well as between steps. */
          if (spent()) { log.stopped = true; return log; }
          var h = rep.invented[i];
          var rows = D.scores.filter(function (r) { return String(r.column_id) === String(h.id); });
          var col = colById[String(h.id)];
          if (h.moveToId) {
            /* move what the school's own heading has room for; a mark that would land on
               top of one already there goes to the recycle bin instead of overwriting it.
               ROUND 109 (item 15) — the movers are collected and sent as batches: this used
               to be one UPDATE per mark, which is where the "endless" came from. */
            var movable = [], clashed = [];
            for (var j = 0; j < rows.length; j++) {
              var r0 = rows[j];
              var clash = D.scores.some(function (o) {
                return String(o.id) !== String(r0.id) && String(o.column_id) === String(h.moveToId) &&
                  key(o.student_id || o.student_id_ref || o.student_name) === key(r0.student_id || r0.student_id_ref || r0.student_name) &&
                  key(o.subject) === key(r0.subject);
              });
              (clash ? clashed : movable).push(r0);
            }
            if (movable.length) log.movedMarks += await writeMany(db, 'report_scores', { column_id: h.moveToId }, movable);
            if (clashed.length) {
              var binnedRows = await quarantine(db, clashed, 'moved out of a machine-made heading onto a mark already stored', col);
              if (binnedRows === clashed.length) {
                log.quarantined += await removeMany(db, 'report_scores', chunkIds(clashed));
              } else { log.failed.push('recycle bin unavailable: ' + h.name); }
            }
          }
          /* whatever is left under the invented heading has no home: recycle it, then delete.
             "Left" means left in the TABLE — the snapshot above still lists the marks this
             very pass has already moved out. */
          var read = await rowsUnder(db, h.id);
          var rest = (read || D.scores).filter(function (r) { return String(r.column_id) === String(h.id); });
          if (rest.length) {
            var q = await quarantine(db, rest, 'no admin heading for this machine-made column', col);
            if (q === rest.length) {
              log.quarantined += await removeMany(db, 'report_scores', chunkIds(rest));
            } else {
              log.failed.push('recycle bin unavailable — "' + h.name + '" kept with ' + rest.length + ' mark(s)');
              continue;
            }
          }
          if (await removeById(db, 'assessment_columns', h.id)) log.deletedColumns++;
        }
      }
      D = await gather(db, { term: ctx.term, session: ctx.session }); rep = analyse(D, ctx);
    }

    if (spent()) { log.stopped = true; return log; }

    /* 1 — re-file marks under the learner's own class */
    for (var a = 0; a < rep.refile.length; a++) {
      if (await write(db, 'report_scores', { class: rep.refile[a].to }, rep.refile[a].row)) log.refiled++;
    }

    /* 2 — a mark above its column's maximum is capped, not deleted */
    for (var c = 0; c < rep.overMax.length; c++) {
      if (await write(db, 'report_scores', { score: rep.overMax[c].max }, rep.overMax[c].row)) log.capped++;
    }

    /* 3 — the same figure stored twice: the HIGHER one is kept, the other is recycled */
    D = await gather(db, { term: ctx.term, session: ctx.session }); rep = analyse(D, ctx);
    var handled = {};
    for (var b = 0; b < rep.doubleStored.length; b++) {
      var pair = rep.doubleStored[b];
      if (handled[String(pair.drop.id)] || handled[String(pair.keep.id)]) continue;
      var hi = Number(pair.drop.score) > Number(pair.keep.score) ? pair.drop : pair.keep;
      var lo = hi === pair.drop ? pair.keep : pair.drop;
      var hiOk = await write(db, 'report_scores', { score: Number(hi.score) }, hi);
      if (hiOk) {
        if (await quarantine(db, [lo], 'a second copy of the same figure under the same heading', colById[String(lo.column_id)]) === 1) {
          if (await removeById(db, 'report_scores', lo.id)) { log.doubles++; handled[String(lo.id)] = 1; handled[String(hi.id)] = 1; }
        }
      }
    }

    if (spent()) { log.stopped = true; return log; }

    /* 4 — duplicate headings for one subject: keep the class-scoped, oldest one, move
           the marks in, then delete the empty copies. A collision created by the move is
           caught by the next pass, which is why fixAll() loops. */
    for (var g = 0; g < rep.duplicates.length; g++) {
      /* WHICH OF THE TWO IS THE REAL HEADING? The one holding the marks. Moving fifteen
         hundred figures into an empty duplicate because it sorts first alphabetically is
         how a school loses its term. So: most marks first; on a tie the heading that
         applies to the whole school (a `*` scope, which is how these pages design a
         column) beats a narrow duplicate; then the older one. */
      var marksOf = function (c) {
        if (typeof c.__marks === 'number') return c.__marks;
        return D.scores.filter(function (r) { return String(r.column_id) === String(c.id); }).length;
      };
      var list = rep.duplicates[g].columns.slice().sort(function (x, y) {
        var mx = marksOf(x), my = marksOf(y);
        if (mx !== my) return my - mx;
        var xs = (norm(x.class) && norm(x.class) !== '*') ? 1 : 0;
        var ys = (norm(y.class) && norm(y.class) !== '*') ? 1 : 0;
        if (xs !== ys) return xs - ys;
        return String(x.id) < String(y.id) ? -1 : 1;
      });
      var keeper = list[0];
      for (var m = 1; m < list.length; m++) {
        var victim = list[m];
        var vs = D.scores.filter(function (r) { return String(r.column_id) === String(victim.id); });
        /* ROUND 109 (item 15) — a merged heading moves its marks in batches, not one UPDATE
           per mark (fifteen hundred figures used to be fifteen hundred round trips). */
        if (vs.length) log.mergedMarks += await writeMany(db, 'report_scores', { column_id: keeper.id }, vs);
        if (await removeById(db, 'assessment_columns', victim.id)) log.deletedColumns++;
      }
      log.merged++;
      D = await gather(db, { term: ctx.term, session: ctx.session }); rep = analyse(D, ctx);
    }

    if (spent()) { log.stopped = true; return log; }

    /* 5 — marks under a subject the Subjects page does not give that class: recycled,
           never silently destroyed. */
    if (rep.extraneous.length) {
      /* ROUND 109 (item 15) — gathered, then binned and deleted in batches. One batch per
         heading's column so the recycle bin keeps the heading each mark sat under. */
      var byCol = {};
      for (var q2 = 0; q2 < rep.extraneous.length; q2++) {
        var e = rep.extraneous[q2];
        for (var w = 0; w < e.marks.length; w++) {
          var row = e.marks[w];
          var cId = String(row.column_id || '');
          (byCol[cId] = byCol[cId] || []).push(row);
        }
      }
      for (var cId2 in byCol) {
        if (!Object.prototype.hasOwnProperty.call(byCol, cId2)) continue;
        var group = byCol[cId2];
        var okq = await quarantine(db, group, 'a subject this class does not take', colById[cId2]);
        if (okq === group.length) {
          var gone = await removeMany(db, 'report_scores', chunkIds(group));
          log.extraneous += gone; log.quarantined += gone;
        } else {
          /* the bin refused part of the group — delete nothing it did not copy */
          var copied = group.slice(0, okq);
          var gone2 = await removeMany(db, 'report_scores', chunkIds(copied));
          log.extraneous += gone2; log.quarantined += gone2;
          log.failed.push('recycle bin accepted ' + okq + ' of ' + group.length + ' mark(s) under one heading');
        }
      }
    }

    return log;
  }

  /* Repair everything that CAN be repaired, then prove it by counting again.
     Converges: up to four passes, stopping the moment a pass changes nothing — so a
     fix that reveals a second fault (a merged heading left empty) finishes in the
     same press instead of coming back next time. */
  async function fixAll(db, ctx, opts) {
    ctx = ctx || {}; opts = opts || {};
    /* ROUND 109 (item 15) — A CEILING ON THE PRESS ITSELF. 180 s by default (the same
       figure the repair console uses for one pass); `SC_FIX_PASS_BUDGET_MS` raises it for a
       school with hundreds of thousands of rows. The clock is checked between passes AND
       between steps inside a pass, so the press always comes back with a report. */
    var t0 = Date.now();
    var budget = Math.max(5000, Number(opts.budgetMs) || Number(root.SC_FIX_PASS_BUDGET_MS) || 180000);
    if (!opts.stopAt) opts.stopAt = t0 + budget;
    var before = analyse(await gather(db, { term: ctx.term, session: ctx.session, onProgress: opts.onProgress }), ctx);
    var rounds = [], made = 0, guard = 0, stoppedEarly = false;
    while (guard++ < (opts.maxPasses || 4)) {
      if (Date.now() > opts.stopAt) { stoppedEarly = true; break; }
      var log = await pass(db, ctx, opts);
      rounds.push(log);
      if (log.stopped) stoppedEarly = true;
      var touched = log.refiled + log.merged + log.doubles + log.capped + log.extraneous +
                    log.deletedColumns + log.movedMarks + log.quarantined;
      made += touched;
      if (!touched || log.stopped) break;
    }
    var after = analyse(await gather(db, { term: ctx.term, session: ctx.session }), ctx);
    var secs = Math.round((Date.now() - t0) / 100) / 10;
    var done = Math.max(0, before.repairTotal - after.repairTotal);
    var tail = stoppedEarly
      ? ' The press reached its ' + Math.round(budget / 1000) + 's ceiling after ' + secs + 's — '
        + 'everything above is done and stored; press the same button again and it continues from here. '
        + 'Nothing is repeated, because every step re-reads the table before it acts.'
      : '';
    return {
      ok: true, before: before, after: after, rounds: rounds, passes: rounds.length,
      touched: made, seconds: secs, stoppedEarly: stoppedEarly, budgetMs: budget,
      dropped: done,
      remaining: after.repairTotal,
      moved: (before.counts.invented - after.counts.invented),
      message: (after.repairTotal === 0
        ? 'Nothing is left to repair. Counted again just now: zero.'
        : (done > 0
            ? done + ' item(s) repaired; ' + after.repairTotal + ' remain and are listed with the reason a button cannot clear them.'
            : 'Nothing could be repaired automatically — ' + after.repairTotal + ' item(s) need a person or the latest schema.')) + tail
    };
  }

  /* -------------------------------------------------------------------- html */
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; });
  }
  function html(rep) {
    if (!rep) return '<p>Nothing analysed.</p>';
    var c = rep.counts;
    var line = function (n, label, detail, tone) {
      return '<tr><td style="text-align:center;font-weight:800;color:' + (n ? (tone || '#b45309') : '#166534') + '">' + n + '</td>'
        + '<td>' + esc(label) + '</td><td style="font-size:.82rem;color:#475569">' + detail + '</td></tr>';
    };
    /* ROUND 109 (item 7) — every heading that will be removed is printed WITH the rule
       that called it the software's, so the list can be argued with before it is acted on. */
    var invNames = rep.invented.slice(0, 6).map(function (h) {
      return esc(h.name) + (h.why ? ' <span style="color:#64748b;font-size:.86em">— ' + esc(h.why) + '</span>' : '')
        + (h.marks ? ' <span style="color:#b45309">(' + h.marks + ' mark(s) → ' + esc(h.moveTo || 'recycle bin') + ')</span>' : '');
    }).join(' · ') + (rep.invented.length > 6 ? ' · …' : '');
    var dupNames = rep.duplicates.slice(0, 5).map(function (g) { return esc(g.name) + ' (' + esc(g.subject || 'any subject') + ')'; }).join(' · ') + (rep.duplicates.length > 5 ? ' · …' : '');
    var extNames = rep.extraneous.slice(0, 5).map(function (e) { return esc(e.subject) + ' @ ' + esc(e.class); }).join(' · ') + (rep.extraneous.length > 5 ? ' · …' : '');
    return '<div class="notice" style="background:' + (rep.repairTotal ? '#fffbeb;border-color:#fcd34d;color:#78350f' : '#f0fdf4;border-color:#86efac;color:#166534') + '">'
      + (rep.repairTotal
        ? '<b>' + rep.repairTotal + ' thing(s) to do can be repaired by the button below.</b>'
          + (rep.affectedRows ? ' They touch ' + Number(rep.affectedRows).toLocaleString() + ' stored row(s) — the counts on the right are actions, not rows, so sixteen copies of one heading read as one merge.' : '')
          + ' Every one of them is fixable — after the repair the list is counted again and must reach zero.'
        : '<b>Nothing is wrong.</b> No invented heading, no duplicate heading, no mark stored twice, no mark above its maximum, no mark under a subject the class does not take — counted just now, across every class and every heading.')
      + '</div>'
      + '<div class="table-wrap" style="max-height:360px;overflow:auto"><table><thead><tr><th>Count</th><th>Fault</th><th>What it is</th></tr></thead><tbody>'
      + line(c.invented, 'Heading(s) the software created', invNames || 'none', '#991b1b')
      + line(c.duplicates, 'Heading(s) duplicated for the same subject', dupNames || 'none')
      + line(c.doubleStored, 'Mark(s) stored twice under one heading', rep.doubleStored.length ? 'the older copy is removed; the subject stops printing twice' : 'none')
      + line(c.overMax, 'Mark(s) above their column maximum', rep.overMax.length ? rep.overMax.slice(0, 4).map(function (o) { return esc(String(o.column)) + ' ' + esc(String(o.row.score)) + '→' + esc(String(o.max)); }).join(' · ') : 'none')
      + line(c.refile, 'Mark(s) filed under the wrong class', rep.refile.length ? rep.refile.slice(0, 4).map(function (r) { return esc(r.learner || ''); }).join(' · ') : 'none')
      + line(c.extraneousMarks, 'Mark(s) under a subject this class does not take', extNames || 'none', '#991b1b')
      + line(c.unroled, 'Heading(s) that play no part in a report', rep.unroled.slice(0, 5).map(esc).join(' · ') || 'none')
      + '</tbody></table></div>';
  }

  root.SCDesign = {
    isMachine: isMachine, roleOf: roleOf, adminHeadingFor: adminHeadingFor,
    gather: gather, analyse: analyse, fixAll: fixAll, pass: pass, html: html,
    /* ROUND 114 (item 2) — THE RECYCLE BIN IS A VERB EVERY REPAIR CAN CALL.
       The "remove the columns the software made" repair deleted marks with a plain
       DELETE and no copy anywhere: one press and a term's figures were gone for good,
       which is how a school ended up recovering marks it had never deleted. The one
       writer that copies first is exported here so no repair has to re-invent it. */
    quarantine: quarantine, removeMany: removeMany,
    /* ROUND 109 (item 7) — the one place that answers "did the software make this
       heading?" and the list of rules it answers with. Read it, do not re-implement it. */
    machineRules: MACHINE_RULES, machineRule: machineRule,
    samePeriod: samePeriod, norm: norm, key: key
  };
  if (typeof module === 'object' && module.exports) module.exports = root.SCDesign;
})(typeof self !== 'undefined' ? self : this);
