/* ============================================================================
   subject-scope.js — WHO STUDIES WHAT (V12.94 round 61)

   THE FAULTS THIS FILE EXISTS FOR
   1. A JSS 1 broadsheet printed students from other classes. Every column the
      admin designs is school-wide now, so report_scores fetched *by column* drags
      in the rows of every class. A mark is only this class's business if the
      LEARNER is in this class. `gateToRoster()` is that rule.
   2. Junior classes were shown senior subjects and vice versa, and an SSS student
      was shown subjects from departments he does not read. The Subjects page already
      records `level` and `department`; nothing used them.
   3. A learner who should sit a subject but missed the paper vanished from the
      sheet entirely, instead of appearing with no mark.

   THE MODEL (Nigerian senior secondary practice, and the same shape everywhere):
      · Junior (JSS) classes take the JUNIOR subjects.
      · Senior (SSS) classes take the SENIOR GENERAL subjects plus the subjects of
        their own DEPARTMENT (Science / Arts / Commercial).
      · `levels`/`departments` left blank on the Subjects page mean "everyone", so an
        install that never filled them behaves exactly as before.

   Pure functions, no DOM, no network — proven in tools/verification/t99.
   ========================================================================== */
(function (root) {
  'use strict';
  var norm = function (s) { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); };
  var key = function (s) { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, ''); };

  /* JSS / SSS / (blank when the class name says neither) */
  function levelOf(className) {
    var c = norm(className);
    if (/(^|\s)(jss|js|junior|basic\s*[1-9]?)(\s|$)/.test(c)) return 'JSS';
    if (/(^|\s)(sss|ss|senior|high)(\s|$)/.test(c)) return 'SSS';
    return '';
  }
  /* V12.96 — WHEN THE LEVEL IS BLANK, THE NAME STILL KNOWS.
     The uploaded JSS sheet carried SENIOR CRS / SENIOR ENGLISH LANGUAGE while a
     SSS sheet carried JUNIOR MATHEMATICS / JUNIOR CIVIC EDUCATION / JUNIOR YORUBA.
     The Subjects page held those subjects with an empty `level`, and a blank
     level meant "everyone", so the wrong ones crossed over. The school spells the
     level into the name; read it there. A subject that neither field marks stays
     GENERAL and is offered everywhere — that is what a general subject is. */
  function levelOfSubject(level, name) {
    var l = norm(level);
    if (l) {
      if (/(jss|junior|basic)/.test(l)) return 'JSS';
      if (/(sss|senior|high)/.test(l)) return 'SSS';
    }
    var n = norm(name);
    if (/(^|\s)(junior|jss)(\s|$)/.test(n) || /^junior\b/.test(n) || /^basic\b/.test(n)) return 'JSS';
    if (/(^|\s)(senior|sss)(\s|$)/.test(n) || /^senior\b/.test(n)) return 'SSS';
    return '';
  }
  var GENERAL = ['', 'general', 'all', 'common', 'core', 'none'];

  /* ==================================================================
     V13.0 (items 1 / 25) — THE SUBJECTS PAGE IS THE SOURCE OF TRUTH.
     ------------------------------------------------------------------
     The school maps subjects to classes on `subjects.html` ("Classes taking it"),
     and that mapping is stored in `subjects.classes`. Nothing read it: the card
     was built from `level` and `department` alone, so a subject the school had
     deliberately ticked for JSS 1 only appeared on JSS 2's cards, and a subject
     it had NOT ticked appeared everywhere its level matched. The mapping is now
     the first thing consulted, exactly as the school expects:

       · `classes` empty  -> the school has not mapped this subject; fall back to
                             level + department (a general subject really is
                             offered everywhere).
       · `classes` filled -> the subject appears ONLY for those classes. Nothing
                             else can put it on a card.

     Arm tolerance: the mapping usually says "JSS 1" while the roster says
     "JSS 1A", so both sides are reduced to their base ("JSS 1") before comparing.
     ================================================================== */
  function classBase(name) {
    var n = norm(name);
    if (!n) return '';
    /* "jss 1a" -> "jss 1", "sss 2b" -> "sss 2"; a name without a trailing arm keeps its shape */
    /* "jss 1a" -> "jss 1" (the arm letters sit right after the digit); a name with no
       digit before the letters keeps its shape ("primary blue" is a class, not an arm). */
    /* V13.1 (item 19) — a school writes arms many ways: "SSS 2A", "SSS 2A (Blue)",
       "SSS 2 - Blue", "SSS 2A/Science". The mapping is stored against "SSS 2A", so the
       base has to see through all of them or a correctly mapped class looks unmapped and
       the subject dropdown empties. */
    /* norm() has already flattened the punctuation, so "(Blue)" arrives as "blue" and
       "- Science" as "science". The honest base is the level and the number; anything
       after it is an arm, a colour, a stream or a department, and the school's mapping
       is stored against the level and the number. */
    var m = n.match(/^([a-z]+)\s*(\d+)/);
    if (m) return (m[1] + ' ' + m[2]).trim();
    return n.replace(/(\d)\s*[a-z]{1,3}$/, '$1').trim();
  }
  function mappedClasses(s) {
    var c = s && s.classes;
    if (c == null) return [];
    var list = Array.isArray(c) ? c : String(c).replace(/[{}"]/g, '').split(',');
    return list.map(function (x) { return String(x == null ? '' : x).trim(); }).filter(Boolean);
  }
  /* true / false when the school has mapped this subject; null when it has not */
  function mappingSays(s, className) {
    var mapped = mappedClasses(s);
    if (!mapped.length) return null;
    var k = key(className), b = key(classBase(className));
    /* exact first, then arm-insensitive on BOTH sides: the mapping may say "JSS 1" while
       the roster says "JSS 1A", or the mapping may say "SSS 2A (Blue)" while the roster
       says "SSS 2A". Either way the same class must answer yes — this is the check that
       decides whether a subject exists for a class at all. */
    var hit = mapped.some(function (m) {
      var km = key(m);
      if (!km) return false;
      if (km === k || km === b) return true;
      var mb = key(classBase(m));
      return !!mb && (mb === k || mb === b);
    });
    return hit;
  }

  /* What ONE learner offers. */
  function offerings(subjects, ctx) {
    ctx = ctx || {};
    var lvl = levelOf(ctx.className || ctx.class);
    var dept = norm(ctx.department);
    var out = [];
    (subjects || []).forEach(function (s) {
      var name = String((s && s.name) || '').trim();
      if (!name) return;
      var sl = levelOfSubject(s && s.level, name);
      if (lvl && sl && sl !== lvl) return;                       /* wrong level */
      /* ==================================================================
         V13.1 (round 74, items 6 / 19) — A DEPARTMENT MAY NARROW. IT MAY NOT ERASE.
         ------------------------------------------------------------------
         "The subject dropdown shows only Coding & Robotics, although subjects.html maps
          nine subjects to that class."

         Two lines caused it, and both were wrong in the same way:

           if (!general && lvl === 'SSS') { if (!dept || sd !== dept) return; }
           if (!general && lvl === 'JSS') return;

         The first threw away every departmental subject whenever the caller did not know
         the learner's department — which is every caller that does not read the students
         table first. The second threw away every departmental subject for JUNIOR classes,
         where the comment itself says a department is irrelevant. The only thing that
         survived was the one subject with a blank department: "Coding & Robotics".

         The rule now: an explicit class mapping on subjects.html decides which subjects a
         class takes. A department is only used to narrow that set once we actually know
         the learner's department, and a junior class has no departments to narrow by.
         ================================================================== */
      var sd = norm(s && s.department);
      var general = GENERAL.indexOf(sd) !== -1;
      if (!general && lvl === 'SSS' && dept && sd && sd !== dept) return;   /* we know ours, and it is another */
      /* V13.0 — the Subjects page decides. A mapped subject that does not list this
         class is not offered here, whatever its level or department says. */
      if (mappingSays(s, ctx.className || ctx.class) === false) return;
      out.push(name);
    });
    return out;
  }

  /* What the CLASS as a whole can be shown: general + every department present. */
  function forClass(subjects, ctx, departments) {
    ctx = ctx || {};
    var lvl = levelOf(ctx.className || ctx.class);
    var depts = (departments || []).filter(Boolean);
    if (!depts.length) depts = [''];
    var seen = {}, out = [];
    depts.forEach(function (d) {
      offerings(subjects, { className: cx(), department: d }).forEach(function (n) {
        var k = key(n);
        if (!seen[k]) { seen[k] = 1; out.push(n); }
      });
    });
    function cx() { return ctx.className || ctx.class; }
    return out.sort();
  }

  function offered(name, list) {
    if (!list || !list.length) return true;                       /* unknown = allow */
    var k = key(name);
    return list.some(function (x) { return key(x) === k; });
  }

  /* THE CLASS GATE — a row belongs to this sheet only if its learner does. */
  function gateToRoster(rows, roster, ctx) {
    ctx = ctx || {};
    var ids = {}, refs = {}, names = {};
    (roster || []).forEach(function (s) {
      if (s.id) ids[String(s.id)] = 1;
      var r = norm(s.admission_no); if (r) refs[r] = 1;
      var n = norm(s.full_name); if (n) names[n] = 1;
    });
    var empty = !(Object.keys(ids).length || Object.keys(refs).length || Object.keys(names).length);
    if (empty) return (rows || []).slice();                       /* no roster = cannot judge */
    return (rows || []).filter(function (r) {
      if (r.student_id && ids[String(r.student_id)]) return true;
      var ref = norm(r.student_id_ref || r.admission_no); if (ref && refs[ref]) return true;
      var nm = norm(r.student_name || r.full_name); if (nm && names[nm]) return true;
      return false;
    });
  }

  /* Columns the system created for itself: machine names like
     "assignment.BSVRWT(5)" or "CBT/Online Exam.7USMVG(10)". The school asked that
     these be found and removed, keeping only what an admin designed. */
  function machineMade(col) {
    if (!col) return false;
    var name = String(col.name || '');
    if (/\.[A-Za-z0-9]{4,}\s*\(\s*\d+(\.\d+)?\s*\)\s*$/.test(name)) return true;  /* X.CODE(10) */
    if (/\b(code|auto)\b/i.test(String(col.source || '')) && /\(\s*\d+\s*\)/.test(name)) return true;
    return false;
  }
  function purgePlan(columns, opts) {
    opts = opts || {};
    var keepAdmins = opts.keepAdminNames || [];
    var victims = (columns || []).filter(function (c) {
      if (!machineMade(c)) return false;
      return !keepAdmins.some(function (n) { return norm(n) === norm(c.name); });
    });
  

  return {
      delete: victims,
      count: victims.length,
      headings: victims.map(function (c) { return c.name; })
    };
  }

  /* ------------------------------------------------------------------
     V12.94 (round 63) — TWO MORE FAULTS THE BROADSHEET SHOWED.
     ------------------------------------------------------------------
     (a) A subject that is not on the Subjects page appeared on the sheet.
         A mark row carries a subject as TEXT; nothing checked that the school
         ever registered it. Typed or renamed spellings therefore became
         phantom subjects ("Mathematics " / "MATHEMATICS" / "Further Maths"
         on a school that offers none of it). Once the register is non-empty it
         is the authority. An empty register still means "no list yet", and
         everything is allowed — an install that never filled the page must not
         lose its marks.
     (b) A column with no mark for anyone in the class printed as an empty
         strip down every learner — it looked like a missing score when it was
         an unused heading. It is now dropped from the sheet and named, so the
         admin can see it exists instead of hunting a "blank".
  ------------------------------------------------------------------ */
  function key(v) { return String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]+/g, ''); }

  function registered(register, name) {
    const k = key(name);
    if (!k) return false;
    return (register || []).some(r => key(r && (r.name || r)) === k);
  }

  /* keep only subjects the school actually registered; if it registered none,
     keep everything (no list yet is not the same as "offers nothing") */
  function filterRegistered(names, register) {
    const list = (register || []).filter(Boolean);
    if (!list.length) return (names || []).slice();
    return (names || []).filter(n => registered(list, n));
  }

  /* which columns nobody in this class/period has a mark for */
  function dropEmptyColumns(columns, scores, opts) {
    opts = opts || {};
    const rows = scores || [];
    const seen = new Set(rows.map(r => String(r && r.column_id)));
    const kept = [], dropped = [];
    (columns || []).forEach(c => {
      const has = seen.has(String(c && c.id));
      /* a column deliberately marked "print even if empty" is never dropped */
      if (has || opts.keepEmpty === true || c && (c.keep_empty === true || c.print_empty === true)) kept.push(c);
      else dropped.push(c);
    });
    return { kept, dropped };
  }

  /* the same for subjects: a subject with no column and no mark at all */
  function dropEmptySubjects(subjects, columns, scores) {
    const rows = scores || [];
    const named = new Set(rows.map(r => key(r && r.subject)).filter(Boolean));
    const withCol = new Set((columns || []).map(c => key(c && c.subject)).filter(Boolean));
    const kept = [], dropped = [];
    (subjects || []).forEach(s => {
      const k = key(s && (s.name || s));
      if (!k || named.has(k) || withCol.has(k)) kept.push(s); else dropped.push(s);
    });
    return { kept, dropped };
  }


  /* ------------------------------------------------------------------
     V12.94 (round 68) — THE SAME SUBJECT, SPELLED TWO WAYS.
     ------------------------------------------------------------------
     The uploaded sheets print `BASIC SCIENCE` beside `Basic Science`,
     `Mathematics` beside `JUNIOR MATHEMATICS`, `English Language` beside
     `JUNIOR ENGLISH LANGUAGE`, `PHE` beside `Phe`, `CRSjunior` beside
     `junior crs`, `CHEMISTRY` beside `chemistry`. Two columns, half the marks in
     each — which is also why scores looked "omitted".

     The cause is that subject identity was compared by raw text. Case, spacing and
     the school's own level prefix ("JUNIOR", "SENIOR") are not part of a subject's
     identity. canonical() removes them; mergeSubjects() folds the spellings into one
     column and keeps every alias so a mark can still be found under any of them.
  ------------------------------------------------------------------ */
  var LEVEL_WORD = /^(?:junior|senior|jss|sss|primary|basic|preparatory|nursery)/;
  function canonical(name) {
    var k = key(name);
    if (!k) return '';
    var before = k;
    k = k.replace(LEVEL_WORD, '');
    k = k.replace(/(?:junior|senior|jss|sss)$/, '');
    if (!k) k = before;
    /* the school's own short forms */
    if (k === 'phe' || k === 'physicalandhealtheducation' || k === 'physicalhealtheducation') k = 'phe';
    if (k === 'crs' || k === 'christianreligionsstudies' || k === 'christianreligiousstudies' || k === 'crk') k = 'crs';
    if (k === 'irs' || k === 'islamicreligiousstudies') k = 'irs';
    if (k === 'english' || k === 'englishlanguage' || k === 'englishstudies') k = 'englishlanguage';
    if (k === 'mathematics' || k === 'maths' || k === 'math') k = 'mathematics';
    return k;
  }

  /* fold a list of names into one entry per real subject */
  function mergeSubjects(names) {
    var out = [], seen = {};
    (names || []).forEach(function (n) {
      var v = String(n == null ? '' : n).trim();
      if (!v) return;
      var c = canonical(v);
      if (!c) return;
      if (!seen[c]) { seen[c] = { name: v, key: c, aliases: [v], count: 1 }; out.push(seen[c]); return; }
      var e = seen[c];
      if (e.aliases.indexOf(v) < 0) e.aliases.push(v);
      e.count++;
      /* prefer the spelled-out registered style: longer, mixed case, no shouting */
      var shout = /^[A-Z0-9\s.&/'-]+$/.test(e.name);
      var nicer = (!shout || /^[A-Z0-9\s.&/'-]+$/.test(v)) ? e.name : v;
      if (shout && !/^[A-Z0-9\s.&/'-]+$/.test(v)) nicer = v;
      e.name = nicer;
    });
    return out;
  }

  /* which registered subject does this spelling belong to? */
  function resolveSubject(name, register) {
    var c = canonical(name);
    if (!c) return null;
    var list = register || [];
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      var rn = String((r && (r.name || r)) || '');
      if (canonical(rn) === c) return rn;
    }
    return null;
  }


  /* ------------------------------------------------------------------
     V12.94 (round 70, item 1) — WHO OFFERS WHAT IN A SENIOR CLASS.
     ------------------------------------------------------------------
     A senior learner is examined in the GENERAL subjects plus the subjects of HIS
     department. Three things break that in real data, and all three are handled here:

       1. the department is written differently on the learner and on the subject
          ("science", "SCIENCE", "Science & Technical", "Science/Technical");
       2. the learner's department was never filled in at all;
       3. a departmental subject carries no department on the Subjects page, so it
          would either vanish for everyone or appear for everyone.

     Rule: normalise the words; if the learner's department is unknown, INFER it from
     the subjects he already has marks in (a learner's marks are evidence); a subject
     with no department is general only when it is registered as general — otherwise it
     stays available to the departments it names.
  ------------------------------------------------------------------ */
  var GENERAL_WORDS = ['', 'general', 'all', 'common', 'core', 'none', 'allclasses', 'artsciences'];
  function deptTokens(v) {
    return String(v == null ? '' : v)
      .toLowerCase()
      .split(/[,/&+]|\band\b|\s{2,}/)
      .map(function (x) { return x.replace(/[^a-z0-9]+/g, ''); })
      .filter(Boolean);
  }
  function isGeneralDept(v) {
    var t = deptTokens(v);
    if (!t.length) return true;
    return t.every(function (x) { return GENERAL_WORDS.indexOf(x) >= 0; });
  }
  /* the department a learner *behaves* like, from the subjects he already sat */
  function inferDepartment(register, rows, learner) {
    var list = register || [];
    var mine = (rows || []).filter(function (r) {
      if (!learner) return true;
      var k = key(learner.id), ref = key(learner.admission_no), nm = key(learner.full_name);
      return key(r.student_id) === k || key(r.student_id_ref) === ref || key(r.student_name) === nm;
    });
    var votes = {};
    mine.forEach(function (r) {
      var c = canonical(r.subject);
      if (!c) return;
      list.forEach(function (s) {
        if (canonical(s && s.name) !== c) return;
        deptTokens(s && s.department).forEach(function (d) {
          if (isGeneralDept(d)) return;
          votes[d] = (votes[d] || 0) + 1;
        });
      });
    });
    var best = '', n = 0;
    Object.keys(votes).forEach(function (d) { if (votes[d] > n) { n = votes[d]; best = d; } });
    return n > 0 ? best : '';
  }
  /* does the learner's department satisfy the subject's department? */
  function deptOffers(subjectDepartment, learnerDepartment) {
    if (isGeneralDept(subjectDepartment)) return true;              // a general subject
    var want = deptTokens(subjectDepartment);
    var has = deptTokens(learnerDepartment);
    if (!has.length) return true;                                   // unknown learner department: never hide
    return has.some(function (d) { return want.indexOf(d) >= 0; }) ||
           want.some(function (w) { return has.some(function (d) { return d === w || d.indexOf(w) === 0 || w.indexOf(d) === 0; }); });
  }

  var api = { levelOf: levelOf, levelOfSubject: levelOfSubject, offerings: offerings, forClass: forClass,
              classBase: classBase, mappedClasses: mappedClasses, mappingSays: mappingSays,
              offered: offered, gateToRoster: gateToRoster, machineMade: machineMade, purgePlan: purgePlan, norm: norm, key: key,
              canonical: canonical, mergeSubjects: mergeSubjects, resolveSubject: resolveSubject,
              deptTokens: deptTokens, isGeneralDept: isGeneralDept, inferDepartment: inferDepartment, deptOffers: deptOffers,
              registered: registered, filterRegistered: filterRegistered, dropEmptyColumns: dropEmptyColumns, dropEmptySubjects: dropEmptySubjects };
  root.SCSubjects = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
