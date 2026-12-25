/* ============================================================================
   report-canon.js — ONE REPORT CARD, THE ONE THE ADMIN DESIGNED  (V12.96)

   THE FAULTS THIS FILE EXISTS FOR (all visible on the uploaded sheets)
   ------------------------------------------------------------------------
   1. THE CARD SHOWED COLUMNS NOBODY DESIGNED.
      `Report card — Abdulahi Wahab` printed `CBT / Online Exam (10)` and
      `TOTAL / ACTIVE MAX` beside the admin's own headings. Both are software
      inventions: the first is the fallback `report_column` a CBT push writes
      when the exam names none, the second is a computed total rendered as if it
      were a column. A school must see exactly the headings it created.

   2. THE SAME CLASS SHOWED DIFFERENT COLUMNS ON DIFFERENT SUBJECTS.
      `Termly Report Card — Abioye Oreoluwa` printed Assignment / C/A 2 / Paper
      Exam / CBT-Online for one subject and Assignment / C/A 1 / C/A 2 / CBT EXAM
      for another, because the layout was built from whichever marks happened to
      exist for that subject. The admin designs ONE card: every subject row must
      carry the SAME headings and the SAME maxima, and print a dash where a mark
      is absent.

   3. THE ATTENDANCE COLUMN DID NOT MATCH ITS OWN MAXIMUM.
      The card printed the register's DAY count (15) in a column whose admin
      maximum was 65, so "15 / 65" read as a failing score. Attendance is pushed
      as a SCORE into the attendance column the admin created; the raw register
      figure (sessions = days × 2) belongs in the card header, not in a score
      cell.

   4. A PUSH INVENTED A DESTINATION.
      Wherever the admin has no heading for a purpose (CBT, assignment,
      attendance, exam) the software made one up instead of refusing. Nothing in
      this system may create a report-card column on its own.

   THE MODEL
   ---------
   Every heading the admin creates maps to one ROLE:

       attendance · assignment · ca1 · ca2 · cbt · exam

   `roleOf('C/A 1')`, `roleOf('CA1')`, `roleOf('Continuous Assessment 1')` all
   answer 'ca1'. A heading that maps to no role is still the admin's column and
   is printed (in position order, after the canonical six) — the school is free
   to add `Project` or `Midterm Test`. What is NEVER printed is a machine column:
   `NAME.CODE(10)` (the old auto-created shape) or a name that is one of the
   software's own fallbacks (`CBT / Online Exam`, `TOTAL / ACTIVE MAX`,
   `ATTENDANCE (sessions)`).

   Pure functions, no DOM, no network: proven in tools/verification/t-canon.mjs
   and used by report-engine.js, report-cards.html, cbt.html, assignments.html
   and attendance.html.
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SCCanon = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SESSIONS_PER_DAY = 2;

  function norm(v) {
    return String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function key(v) { return norm(v).replace(/ /g, ''); }

  /* ------------------------------------------------------------------ roles */
  var ROLES = ['attendance', 'assignment', 'ca1', 'ca2', 'cbt', 'exam'];

  /* the words a school actually types for each role */
  var ALIASES = {
    attendance: ['attendance', 'attendance score', 'att', 'present', 'punctuality', 'school attendance'],
    assignment: ['assignment', 'assignments', 'assignment score', 'project', 'projects',
                 'class work', 'classwork', 'home work', 'homework', 'portfolio'],
    ca1: ['ca1', 'ca 1', 'c a 1', 'c/a 1', 'c/a1', 'continuous assessment 1', 'continuous assessment one',
          'test 1', 'first test', 'first ca', 'ca one', 'assessment 1', 'assignment 1'],
    ca2: ['ca2', 'ca 2', 'c a 2', 'c/a 2', 'c/a2', 'continuous assessment 2', 'continuous assessment two',
          'test 2', 'second test', 'second ca', 'ca two', 'assessment 2', 'assignment 2'],
    cbt: ['cbt', 'cbt exam', 'cbt examination', 'cbt online exam', 'cbt/online exam', 'online exam',
          'computer based test', 'computer based examination', 'objective', 'objective test',
          'midterm', 'mid term', 'mid term test', 'midterm test', 'midterm exam', 'mid term exam'],
    exam: ['exam', 'exams', 'examination', 'paper', 'paper exam', 'written exam', 'written examination',
           'theory', 'theory exam', 'final exam', 'terminal exam', 'terminal examination', 'essay']
  };

  function roleOf(name) {
    var n = norm(name);
    if (!n) return '';
    /* the exact alias first, then a tolerant word test so "CBT EXAM (20)" and
       "Second Term Exam" also land on the right role */
    for (var i = 0; i < ROLES.length; i++) {
      var list = ALIASES[ROLES[i]];
      for (var j = 0; j < list.length; j++) if (n === list[j]) return ROLES[i];
    }
    if (/^(cbt|computer based)/.test(n)) return 'cbt';
    if (/^(ca|continuous assessment|c ?a) ?1\b/.test(n) || /\bca ?1\b/.test(n)) return 'ca1';
    if (/^(ca|continuous assessment|c ?a) ?2\b/.test(n) || /\bca ?2\b/.test(n)) return 'ca2';
    if (/\battendance\b/.test(n)) return 'attendance';
    if (/\bassignment\b/.test(n)) return 'assignment';
    if (/\b(midterm|mid term)\b/.test(n)) return 'cbt';
    if (/\b(exam|examination|paper)\b/.test(n) && !/^(cbt|computer)/.test(n)) return 'exam';
    return '';
  }

  function roleLabel(role) {
    return { attendance: 'Attendance', assignment: 'Assignment', ca1: 'C/A 1', ca2: 'C/A 2', cbt: 'CBT exam', exam: 'Paper exam' }[role] || role;
  }

  /* ------------------------------------------------- what the SYSTEM invented */
  /* the software's own fallback headings — never a design, always a bug */
  var INVENTED = ['cbt online exam', 'cbt/online exam', 'cbt / online exam', 'online exam',
                  'total active max', 'total / active max', 'attendance sessions',
                  'attendance (sessions)', 'cbt exam auto', 'auto column'];

  function inventedName(name) {
    var n = norm(name);
    if (!n) return false;
    if (INVENTED.indexOf(n) !== -1) return true;
    /* NAME.CODE(10) — the shape the old auto-creator produced */
    if (/\.[a-z0-9]{4,}\s*\(\s*\d+(\.\d+)?\s*\)$/.test(String(name || '').toLowerCase())) return true;
    /* "Assignment · 7THGR8" — a per-exam clone of a heading the admin already has */
    if (/·/.test(String(name || '')) && roleOf(String(name).split('·')[0])) return true;
    return false;
  }

  function machineMade(col) {
    if (!col) return false;
    if (inventedName(col.name)) return true;
    var src = norm(col.source);
    if (/(^| )(auto|system|generated|cbt auto)$/.test(src) && !/manual/.test(src)) {
      /* a column the software created for a push: keep it only if the admin has
         adopted it (an admin-adopted column is edited by hand and carries a
         real maximum of its own — we cannot know that here, so only the
         unmistakably automatic sources count) */
      if (/auto|system|generated/.test(src)) return true;
    }
    return false;
  }

  /* ------------------------------------------------------------- the layout */
  /*  every admin heading for this class and period, ONE per canonical role,
   *  canonical roles first in the order a Nigerian report card prints them,
   *  then any other heading the admin designed, in its own position order.
   *  Machine columns are dropped and named in `dropped`.
   */
  function layout(columns, ctx) {
    ctx = ctx || {};
    var list = (columns || []).filter(Boolean);
    var dropped = [], byRole = {}, others = [];

    list.forEach(function (c) {
      if (machineMade(c)) { dropped.push({ name: c.name, why: 'the software created this heading' }); return; }
      var role = roleOf(c.name);
      if (!role) { others.push(c); return; }
      var cur = byRole[role];
      if (!cur) { byRole[role] = c; return; }
      /* two headings for one role ("CA1" and "C/A 1"): keep the one with the
         larger maximum — it is the one carrying the marks — and name the other */
      var keepNew = Number(c.max_mark || 0) > Number(cur.max_mark || 0);
      dropped.push({ name: keepNew ? cur.name : c.name, why: 'a second heading for ' + roleLabel(role) });
      byRole[role] = keepNew ? c : cur;
    });

    var out = [];
    ROLES.forEach(function (role) {
      var c = byRole[role];
      if (c) out.push({ role: role, id: c.id, name: c.name, max_mark: Number(c.max_mark || 0), position: Number(c.position == null ? 99 : c.position), source: c.source || '', column: c });
    });
    others.sort(function (a, b) { return Number(a.position == null ? 999 : a.position) - Number(b.position == null ? 999 : b.position); })
      .forEach(function (c) {
        out.push({ role: '', id: c.id, name: c.name, max_mark: Number(c.max_mark || 0), position: Number(c.position == null ? 999 : c.position), source: c.source || '', column: c });
      });
    return { columns: out, dropped: dropped };
  }

  /* the total a subject row can reach on this design */
  function layoutMax(layoutCols) {
    return (layoutCols || []).reduce(function (a, c) { return a + Number(c.max_mark || 0); }, 0);
  }

  /* the admin column a push must land in, by role. NULL when the school has not
     designed one — the caller must refuse and say so, never invent a heading. */
  function resolve(columns, ctx, role) {
    var want = roleOf(role) || String(role || '').toLowerCase();
    var best = null;
    (columns || []).forEach(function (c) {
      if (!c || machineMade(c)) return;
      if (roleOf(c.name) !== want) return;
      if (!best) { best = c; return; }
      var cb = Number(best.max_mark || 0), cc = Number(c.max_mark || 0);
      /* prefer the school-wide heading (`subject = '*'`) and the bigger maximum */
      var bs = String(best.subject || '').trim() === '*' ? 1 : 0;
      var cs = String(c.subject || '').trim() === '*' ? 1 : 0;
      if (cs > bs || (cs === bs && cc > cb)) best = c;
    });
    return best;
  }

  /* an exam/assignment/attendance purpose → the role whose column it belongs in */
  function roleForPurpose(purpose) {
    var p = norm(purpose);
    if (!p) return 'cbt';
    if (/attend/.test(p)) return 'attendance';
    if (/assign|project|homework|class ?work/.test(p)) return 'assignment';
    if (/midterm|mid term|ca ?1|first ?ca|test ?1/.test(p)) return 'ca1';
    if (/ca ?2|second ?ca|test ?2/.test(p)) return 'ca2';
    if (/exam|paper|theory|terminal/.test(p)) return 'exam';
    if (/cbt|objective|online/.test(p)) return 'cbt';
    return 'cbt';
  }

  /* ---------------------------------------------------------- attendance maths */
  /* the register figures a card header prints, in SESSIONS and in days. */
  function attendanceFigures(present, total, opts) {
    opts = opts || {};
    var perDay = Number(opts.sessionsPerDay || SESSIONS_PER_DAY) || 2;
    var p = Number(present || 0), t = Number(total || 0);
    if (opts.sessions === false) { p = p * perDay; t = t * perDay; }
    return {
      presentSessions: p, totalSessions: t,
      presentDays: Math.round(p / perDay), totalDays: Math.round(t / perDay),
      percent: t ? Math.round(p / t * 1000) / 10 : null,
      label: t ? (p + ' / ' + t + ' sessions (' + Math.round(p / perDay) + ' / ' + Math.round(t / perDay) + ' days)') : ''
    };
  }

  /* the score an attendance figure becomes for a column of `max` marks.
     Rounded to one decimal so 76/124 out of 10 prints 6.1, never 6.129032. */
  function attendanceScore(presentSessions, possibleSessions, max) {
    var m = Number(max || 0);
    var p = Number(presentSessions || 0), t = Number(possibleSessions || 0);
    if (!(m > 0) || !(t > 0)) return null;
    return Math.round(Math.min(1, Math.max(0, p / t)) * m * 10) / 10;
  }

  return {
    SESSIONS_PER_DAY: SESSIONS_PER_DAY,
    ROLES: ROLES,
    roleOf: roleOf,
    roleLabel: roleLabel,
    roleForPurpose: roleForPurpose,
    inventedName: inventedName,
    machineMade: machineMade,
    layout: layout,
    layoutMax: layoutMax,
    resolve: resolve,
    attendanceFigures: attendanceFigures,
    attendanceScore: attendanceScore,
    norm: norm,
    key: key
  };
});
