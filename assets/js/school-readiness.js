/* ====================================================================
   school-readiness.js — round 70, item 12
   --------------------------------------------------------------------
   ONE SCREEN THAT ANSWERS, FOR THE WHOLE SCHOOL: can we generate results?
   --------------------------------------------------------------------
   The publish gate (result-readiness.js) answers it for ONE class. A head of
   school cannot press that button forty times and hold forty answers in their
   head. This module rolls the school up along the four axes the admin actually
   manages by:

       learners · classes · departments · teachers

   and splits the answer into the four things a person needs to act on:

       DONE         what is already in order (so nobody re-does it)
       UNDONE       what is still missing, named per class and per learner
       ERRORS       what will break generation if it is not fixed
       ADJUSTMENTS  what generation WILL change (positions, grades, publication)

   plus one verdict: RESULTS CAN / CANNOT BE GENERATED NOW.

   It never writes. Every number is derived from the rows it is given, so the
   same code is exercised by the node test with fixtures.
   ==================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SCSchoolReadiness = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var G = (typeof self !== 'undefined' && self) || (typeof globalThis !== 'undefined' && globalThis) || {};
  function k(v) { return String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]+/g, ''); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function deptOf(learner, subjectsFor) {
    var d = String((learner && (learner.department || learner.dept)) || '').trim();
    if (d) return d;
    if (G.SCSubjects && G.SCSubjects.inferDepartment && subjectsFor) {
      try { var inf = G.SCSubjects.inferDepartment(subjectsFor); if (inf) return inf; } catch (_) { }
    }
    return '(no department)';
  }
  function teacherOf(clsRow) {
    if (!clsRow) return '(unassigned)';
    var t = clsRow.class_teacher || clsRow.teacher_name || clsRow.teacher || clsRow.form_teacher || clsRow.class_teacher_name;
    if (t && typeof t === 'object') t = t.full_name || t.name || '';
    t = String(t || '').trim();
    return t || '(unassigned)';
  }

  /* ---- one class → the four buckets. Accepts RR's result shape, or a light shape ---- */
  function readClass(r, learners) {
    r = r || {};
    var blockers = (r.blockers || []).map(function (b) { return { code: b.code || 'blocker', text: b.text || String(b) }; });
    var warnings = (r.warnings || []).map(function (b) { return { code: b.code || 'warning', text: b.text || String(b) }; });
    return {
      class: r.class || '(no class)',
      term: r.term || '', session: r.session || '',
      roster: num(r.roster) || (learners || []).length,
      verdict: r.verdict || (blockers.length ? 'NOT READY' : (warnings.length ? 'READY (with warnings)' : 'READY')),
      score: r.score == null ? null : num(r.score),
      blockers: blockers, warnings: warnings,
      info: (r.info || []).map(function (i) { return i.text || String(i); }),
      error: r.verdict === 'ERROR' ? (r.blockers && r.blockers[0] && r.blockers[0].text) || 'audit threw' : ''
    };
  }

  /* ---- the roll-up ---- */
  function rollup(input) {
    input = input || {};
    var results = input.results || [];
    var learners = input.learners || input.students || [];
    var classRows = input.classes || [];
    var subjectRows = (input.subjects || []).map(function (s) { return typeof s === 'string' ? { name: s } : s; });

    var byClass = [], classMeta = {};
    classRows.forEach(function (c) {
      var n = typeof c === 'string' ? c : (c && (c.name || c.class)) || '';
      if (n) classMeta[k(n)] = (typeof c === 'string') ? { name: c } : c;
    });

    /* learners who are actually on a class roster (a leaver is not chased) */
    var active = learners.filter(function (s) {
      return String((s && s.status) || 'active').toLowerCase() !== 'left';
    });
    var learnersByClass = {};
    active.forEach(function (s) {
      var c = String((s && s.class) || '').trim() || '(no class)';
      (learnersByClass[k(c)] = learnersByClass[k(c)] || []).push(s);
    });

    var seenClasses = {};
    results.forEach(function (r) {
      var row = readClass(r, learnersByClass[k(r && r.class)] || []);
      if (!row.class) return;
      seenClasses[k(row.class)] = 1;
      var meta = classMeta[k(row.class)] || {};
      row.teacher = teacherOf(meta);
      row.learners = row.roster || (learnersByClass[k(row.class)] || []).length;
      byClass.push(row);
    });
    /* a class with learners but NO audit result is the worst case: it is silently
       absent from a per-class sweep, so it is reported as unaudited, not skipped */
    Object.keys(learnersByClass).forEach(function (K) {
      if (seenClasses[K]) return;
      var name = (learnersByClass[K][0] || {}).class || '(no class)';
      var meta = classMeta[K] || {};
      byClass.push({
        class: name, term: input.term || '', session: input.session || '', roster: learnersByClass[K].length,
        verdict: 'NOT AUDITED', score: null, learners: learnersByClass[K].length, teacher: teacherOf(meta),
        blockers: [{ code: 'not-audited', text: 'this class holds ' + learnersByClass[K].length + ' learner(s) but was never audited — run the gate for it' }],
        warnings: [], info: [], error: ''
      });
    });
    byClass.sort(function (a, b) { return String(a.class).localeCompare(String(b.class)); });

    /* ---- department axis ---- */
    var deptMap = {};
    active.forEach(function (s) {
      var marksSubjects = (input.subjectsByLearner && input.subjectsByLearner[String(s.id)]) || null;
      var d = deptOf(s, marksSubjects);
      deptMap[d] = deptMap[d] || { department: d, learners: 0, classes: {}, blockers: 0, warnings: 0, ready: 0, blocked: 0 };
      deptMap[d].learners++;
      if (s.class) deptMap[d].classes[String(s.class)] = 1;
    });
    var classByKey = {};
    byClass.forEach(function (c) { classByKey[k(c.class)] = c; });
    Object.keys(deptMap).forEach(function (d) {
      var row = deptMap[d];
      row.classes = Object.keys(row.classes).length;
      var names = Object.keys(deptMap[d].classList || {});
      /* attribute each class's findings to the departments present in it */
      byClass.forEach(function (c) {
        var inDept = active.filter(function (s) {
          return k(s.class) === k(c.class) &&
            deptOf(s, (input.subjectsByLearner && input.subjectsByLearner[String(s.id)]) || null) === d;
        });
        if (!inDept.length) return;
        row.blockers += c.blockers.length;
        row.warnings += c.warnings.length;
        if (/^READY/.test(c.verdict)) row.ready++; else row.blocked++;
      });
    });
    var byDepartment = Object.keys(deptMap).sort().map(function (d) {
      var r = deptMap[d];
      return {
        department: r.department, learners: r.learners, classes: r.classes,
        readyClasses: r.ready, blockedClasses: r.blocked,
        blockers: r.blockers, warnings: r.warnings,
        verdict: r.blocked ? 'NOT READY' : 'READY'
      };
    });

    /* ---- teacher axis ---- */
    var teacherMap = {};
    byClass.forEach(function (c) {
      var t = c.teacher || '(unassigned)';
      teacherMap[t] = teacherMap[t] || { teacher: t, classes: [], learners: 0, blockers: 0, warnings: 0, ready: 0, blocked: 0 };
      var row = teacherMap[t];
      row.classes.push(c.class);
      row.learners += c.learners || 0;
      row.blockers += c.blockers.length;
      row.warnings += c.warnings.length;
      if (/^READY/.test(c.verdict)) row.ready++; else row.blocked++;
    });
    var byTeacher = Object.keys(teacherMap).sort().map(function (t) {
      var r = teacherMap[t];
      return {
        teacher: r.teacher, classes: r.classes, classCount: r.classes.length, learners: r.learners,
        readyClasses: r.ready, blockedClasses: r.blocked, blockers: r.blockers, warnings: r.warnings,
        verdict: r.blocked ? 'NOT READY' : 'READY'
      };
    });

    /* ---- the four buckets ---- */
    var done = [], undone = [], errors = [], adjustments = [];
    var readyClasses = byClass.filter(function (c) { return /^READY/.test(c.verdict); });
    var blockedClasses = byClass.filter(function (c) { return !/^READY/.test(c.verdict); });
    done.push(readyClasses.length + ' of ' + byClass.length + ' class(es) pass every check');
    var totalLearners = byClass.reduce(function (a, c) { return a + (c.learners || 0); }, 0);
    done.push(totalLearners + ' learner(s) on an active roster');
    byClass.forEach(function (c) {
      c.warnings.forEach(function (w) { undone.push({ class: c.class, code: w.code, text: w.text, severity: 'warning' }); });
      c.blockers.forEach(function (b) {
        var item = { class: c.class, code: b.code, text: b.text, severity: 'blocker' };
        undone.push(item);
        if (/duplicate|not registered|machine|multi-?subject|out of range|over maximum|negative|period|term|session/i.test(b.text + ' ' + b.code)) errors.push(item);
      });
    });
    if (!byClass.length) errors.push({ class: '—', code: 'no-classes', text: 'no class was audited at all — nothing can be generated yet', severity: 'blocker' });
    var noLearners = byClass.filter(function (c) { return !c.learners; });
    if (noLearners.length) errors.push({ class: noLearners.map(function (c) { return c.class; }).join(', '), code: 'empty-class', text: 'class(es) with no learner on the roster', severity: 'warning' });

    /* adjustments = what pressing Generate will change */
    if (readyClasses.length) adjustments.push(readyClasses.length + ' class(es) will have positions recomputed and grades applied on generation');
    if (readyClasses.length) adjustments.push('attendance will be published to the sheet for ' + readyClasses.length + ' class(es) as sessions (each day counted twice)');
    var warned = byClass.filter(function (c) { return c.warnings.length; });
    if (warned.length) adjustments.push(warned.length + ' class(es) will generate with warnings — the figures will be right, the sheet will still be incomplete in a way a parent may notice');

    var canGenerate = blockedClasses.length === 0 && byClass.length > 0;
    var headline = !byClass.length
      ? 'Nothing audited yet — run the gate first.'
      : canGenerate
        ? 'RESULTS CAN BE GENERATED — all ' + byClass.length + ' class(es) pass'
        : 'RESULTS CANNOT BE GENERATED YET — ' + blockedClasses.length + ' of ' + byClass.length + ' class(es) have blockers';

    return {
      term: input.term || '', session: input.session || '',
      generatedAt: new Date().toISOString(),
      headline: headline, canGenerate: canGenerate,
      totals: {
        classes: byClass.length, ready: readyClasses.length, blocked: blockedClasses.length,
        learners: totalLearners, departments: byDepartment.length, teachers: byTeacher.length,
        blockers: byClass.reduce(function (a, c) { return a + c.blockers.length; }, 0),
        warnings: byClass.reduce(function (a, c) { return a + c.warnings.length; }, 0)
      },
      byClass: byClass, byDepartment: byDepartment, byTeacher: byTeacher,
      done: done, undone: undone, errors: errors, adjustments: adjustments
    };
  }

  /* ------------------------------- presentation ------------------------------- */
  function badge(v) {
    var s = String(v || '');
    var bg = /^READY(?!.*warn)/.test(s) ? '#f0fdf4;border-color:#86efac;color:#166534'
      : /^READY/.test(s) ? '#fffbeb;border-color:#fcd34d;color:#78350f'
        : '#fef2f2;border-color:#fca5a5;color:#991b1b';
    return '<span style="display:inline-block;padding:2px 9px;border-radius:999px;border:1px solid;font-weight:700;font-size:.74rem;background:' + bg + '">' + esc(s) + '</span>';
  }
  function html(roll) {
    if (!roll) return '<div class="card">No roll-up yet.</div>';
    var t = roll.totals;
    var ul = function (items, empty) {
      if (!items || !items.length) return '<p style="color:#64748b;font-size:.84rem">' + esc(empty) + '</p>';
      return '<ul style="margin:4px 0 0 18px;font-size:.85rem;line-height:1.6">' + items.map(function (x) {
        return '<li' + (x.severity === 'blocker' ? ' style="color:#991b1b"' : '') + '>' + (x.class && x.class !== '—' ? '<b>' + esc(x.class) + '</b> — ' : '') + esc(x.text) + '</li>';
      }).join('') + '</ul>';
    };
    return '<div class="card">'
      + '<h3 style="margin-top:0">🏫 Whole-school result readiness · ' + esc(roll.term) + ' ' + esc(roll.session) + '</h3>'
      + '<div style="font-size:1rem;font-weight:700;margin:6px 0;color:' + (roll.canGenerate ? '#166534' : '#991b1b') + '">' + esc(roll.headline) + '</div>'
      + '<p style="font-size:.84rem;color:#475569">' + t.classes + ' class(es) · ' + t.learners + ' learner(s) · ' + t.departments + ' department(s) · ' + t.teachers + ' teacher(s) · ' + t.blockers + ' blocker(s) · ' + t.warnings + ' warning(s)</p>'
      + '<h4 style="margin:12px 0 0;font-size:.9rem;color:#166534">✅ Done</h4>' + ul(roll.done.map(function (x) { return { text: x }; }), 'nothing yet')
      + '<h4 style="margin:12px 0 0;font-size:.9rem;color:#991b1b">⛔ Undone — what stops generation</h4>' + ul(roll.undone, 'nothing is missing')
      + '<h4 style="margin:12px 0 0;font-size:.9rem;color:#7c2d12">🛑 Errors — will break generation</h4>' + ul(roll.errors, 'no errors')
      + '<h4 style="margin:12px 0 0;font-size:.9rem;color:#1e3a8a">🔧 Adjustments generation will make</h4>' + ul(roll.adjustments.map(function (x) { return { text: x }; }), 'none')
      + '<h4 style="margin:14px 0 6px;font-size:.9rem">Per class</h4>'
      + '<div class="table-wrap"><table><thead><tr><th>Class</th><th>Teacher</th><th>Learners</th><th>Verdict</th><th>Blockers</th><th>Warnings</th></tr></thead><tbody>'
      + roll.byClass.map(function (c) {
        return '<tr><td><b>' + esc(c.class) + '</b></td><td>' + esc(c.teacher || '') + '</td><td>' + c.learners + '</td><td>' + badge(c.verdict) + '</td><td>' + c.blockers.length + '</td><td>' + c.warnings.length + '</td></tr>';
      }).join('') + '</tbody></table></div>'
      + '<h4 style="margin:14px 0 6px;font-size:.9rem">Per department</h4>'
      + '<div class="table-wrap"><table><thead><tr><th>Department</th><th>Learners</th><th>Classes</th><th>Verdict</th><th>Blockers</th></tr></thead><tbody>'
      + roll.byDepartment.map(function (d) {
        return '<tr><td><b>' + esc(d.department) + '</b></td><td>' + d.learners + '</td><td>' + d.classes + '</td><td>' + badge(d.verdict) + '</td><td>' + d.blockers + '</td></tr>';
      }).join('') + '</tbody></table></div>'
      + '<h4 style="margin:14px 0 6px;font-size:.9rem">Per teacher</h4>'
      + '<div class="table-wrap"><table><thead><tr><th>Teacher</th><th>Classes</th><th>Learners</th><th>Verdict</th><th>Blockers</th></tr></thead><tbody>'
      + roll.byTeacher.map(function (x) {
        return '<tr><td><b>' + esc(x.teacher) + '</b></td><td>' + esc(x.classes.join(', ')) + '</td><td>' + x.learners + '</td><td>' + badge(x.verdict) + '</td><td>' + x.blockers + '</td></tr>';
      }).join('') + '</tbody></table></div>'
      + '<p style="font-size:.78rem;color:#64748b;margin-top:10px">Read-only. Nothing was changed by this screen. Generated ' + esc(roll.generatedAt) + '.</p>'
      + '</div>';
  }

  function csv(roll) {
    if (!roll) return '';
    var lines = [];
    var q = function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; };
    lines.push(['axis', 'name', 'classes', 'learners', 'verdict', 'blockers', 'warnings'].join(','));
    roll.byClass.forEach(function (c) { lines.push(['class', c.class, 1, c.learners, c.verdict, c.blockers.length, c.warnings.length].map(q).join(',')); });
    roll.byDepartment.forEach(function (d) { lines.push(['department', d.department, d.classes, d.learners, d.verdict, d.blockers, d.warnings].map(q).join(',')); });
    roll.byTeacher.forEach(function (t) { lines.push(['teacher', t.teacher, t.classCount, t.learners, t.verdict, t.blockers, t.warnings].map(q).join(',')); });
    lines.push('');
    lines.push(['bucket', 'class', 'severity', 'finding'].join(','));
    [['undone', roll.undone], ['error', roll.errors]].forEach(function (pair) {
      pair[1].forEach(function (x) { lines.push([pair[0], x.class || '', x.severity || '', x.text || ''].map(q).join(',')); });
    });
    return lines.join('\n');
  }

  function reportText(roll) {
    if (!roll) return 'No roll-up was run.';
    var out = [roll.headline, '', roll.term + ' ' + roll.session, ''];
    out.push('DONE'); roll.done.forEach(function (d) { out.push('  · ' + d); });
    out.push(''); out.push('UNDONE (' + roll.undone.length + ')');
    roll.undone.slice(0, 200).forEach(function (u) { out.push('  · [' + u.class + '] ' + u.text); });
    out.push(''); out.push('ERRORS (' + roll.errors.length + ')');
    roll.errors.slice(0, 200).forEach(function (u) { out.push('  · [' + u.class + '] ' + u.text); });
    out.push(''); out.push('ADJUSTMENTS');
    roll.adjustments.forEach(function (a) { out.push('  · ' + a); });
    return out.join('\n');
  }

  /* ------------------------------- live gathering ------------------------------- */
  async function gather(opts) {
    opts = opts || {};
    var db = G.sb || null;
    if (!db) throw new Error('Database not configured.');
    var get = function (p, fb) { return p.then(function (r) { return r; }, function () { return { data: fb || [] }; }); };
    var out = await Promise.all([
      get(db.from('students').select('id,full_name,admission_no,class,status,department').limit(20000), []),
      get(db.from('classes').select('id,name,arm,level,class_teacher,capacity').limit(500), []),
      get(db.from('subjects').select('name,level,department,classes').limit(2000), [])
    ]);
    return {
      learners: out[0].data || [], classes: out[1].data || [], subjects: out[2].data || [],
      term: opts.term || '', session: opts.session || ''
    };
  }

  async function auditSchool(term, session, classes) {
    var D = await gather({ term: term, session: session });
    var results = [];
    var list = (classes && classes.length) ? classes : D.classes.map(function (c) { return c.name || c.class; }).filter(Boolean);
    var RR = G.RR;
    for (var i = 0; i < list.length; i++) {
      if (RR && RR.auditClass) {
        try { results.push(await RR.auditClass(list[i], term, session)); }
        catch (e) { results.push({ class: list[i], term: term, session: session, roster: 0, verdict: 'ERROR', blockers: [{ text: String((e && e.message) || e) }], warnings: [], info: [], score: 0 }); }
      } else {
        /* no publish gate on this page: say so instead of pretending the class is fine */
        results.push({ class: list[i], term: term, session: session, roster: 0, verdict: 'NOT AUDITED', blockers: [{ code: 'no-gate', text: 'the publish gate (result-readiness.js) is not loaded on this page' }], warnings: [], info: [], score: null });
      }
    }
    var roll = rollup({ results: results, learners: D.learners, classes: D.classes, subjects: D.subjects, term: term, session: session });
    return roll;
  }

  async function run() {
    var host = document.getElementById('sr-host') || document.getElementById('rp-body');
    var T = G.SCTerm, cur = { term: '', session: '' };
    try { if (T && T.resolve) cur = await T.resolve(G.sb); } catch (_) { }
    var term = (document.getElementById('rp-term') || {}).value || cur.term || '';
    var session = (document.getElementById('rp-session') || {}).value || cur.session || '';
    if (host) host.innerHTML = '<div class="card">Auditing every class…</div>';
    var roll;
    try { roll = await auditSchool(term, session); }
    catch (e) { if (host) host.innerHTML = '<div class="card"><b>Could not audit the school:</b> ' + esc((e && e.message) || e) + '</div>'; return null; }
    if (host) {
      host.innerHTML = html(roll)
        + '<div style="margin-top:8px"><button class="btn btn-primary" style="background:#b45309;border-color:#92400e" onclick="SCSchoolReadiness.fixAll()">🔧 Repair everything that can be repaired</button> '
        + '<button class="btn btn-outline" onclick="SCSchoolReadiness.exportCsv()">⬇ Export CSV</button> '
        + '<button class="btn btn-outline" onclick="SCSchoolReadiness.showText()">📄 Plain-text report</button></div>';
    }
    G._srLast = roll;
    return roll;
  }

  /* V13.0 (items 17/18) — "Audit this class" and "Whole-school readiness" must be
     INSTRUCTIVE and must FIX. The roll-up already says what is wrong, class by class;
     what was missing is the hand that does the work. This runs the publish gate's own
     repair for every class in the roll-up (one repair, not a second definition of one),
     then audits the school AGAIN and prints before → after, counted fresh — so the
     person who pressed the button sees the number move or sees the honest reason it
     cannot (a missing comment, an untaken register: things a button may not invent). */
  async function fixAll() {
    var roll = G._srLast;
    var T = G.SCTerm, cur = { term: '', session: '' };
    try { if (T && T.resolve) cur = await T.resolve(G.sb); } catch (_) { }
    var term = (roll && roll.term) || (document.getElementById('rp-term') || {}).value || cur.term || '';
    var session = (roll && roll.session) || (document.getElementById('rp-session') || {}).value || cur.session || '';
    var host = document.getElementById('sr-host') || document.getElementById('rp-body');
    var before = roll ? {
      undone: (roll.undone || []).length,
      errors: (roll.errors || []).length,
      classes: (roll.byClass || []).length,
      notReady: (roll.byClass || []).filter(function (r) { return /NOT READY/.test(String(r.verdict)); }).length
    } : null;
    if (host) host.innerHTML = '<div class="card"><span class="pulse">Repairing every class…</span></div>';
    /* ==================================================================
       ROUND 90 (item 13) — "🔧 Repair everything that can be repaired does nothing,
       and the same error is there on the next run."
       ------------------------------------------------------------------
       It ran `RR.fixAll` alone (the publish gate's repair) and re-audited a DIFFERENT
       model of the school, so the number it printed and the number the gate printed
       were never the same number. It now runs the one repair console
       (`SCRun` + `SCFix.run`: diagnose → repair → diagnose again), shows the same live
       progress dialog every other repair button shows, and prints the same report.
       ================================================================== */
    var RUN = G.SCRun, FIX = G.SCFix, done = [], after = null;
    if (RUN && FIX && G.sb) {
      var ui = new RUN('🔧 Repair the whole school — live', 'Every class, every heading, every mark…');
      try {
        /* ==================================================================
           ROUND 102 (item 7) — THE LIST ON THIS SCREEN IS NOT A HEADING LIST.
           ------------------------------------------------------------------
           `SCFix` repairs headings, maxima and marks. The fourteen blockers on the
           readiness screen are school-level: marks filed under the wrong class,
           subjects missing from the Subjects page, comments and ratings that do not
           exist yet, a register that was never taken. So the button ran, found
           nothing of its kind, and the same fourteen came back — which is exactly
           what "nothing was repaired" looks like from the outside.

           The school-level repairs now run FIRST, in this same dialog, and say what
           they did; then the heading repairs run; then the school is audited again.
           Whatever is left is named with the page that can do it.
           ================================================================== */
        var schoolRep = null;
        if (G.RR && typeof G.RR.repairSchool === 'function') {
          var sStep = ui.begin('🏫 Repairing what a button safely can: marks filed under the wrong class, subjects missing from the Subjects page');
          try {
            schoolRep = await G.RR.repairSchool(term, session, { progress: function (m) { try { sStep.note(m); } catch (_) { } } });
            sStep.end((schoolRep.refiled || 0) + ' mark(s) re-filed · ' + ((schoolRep.registered || []).length) + ' subject(s) registered'
              + ((schoolRep.errors || []).length ? ' · ' + schoolRep.errors.length + ' note(s)' : ''));
          } catch (e) {
            sStep.fail(String((e && e.message) || e));
          }
        }
        var rep = await FIX.run(G.sb, { run: ui, term: term, session: session, assignmentMax: 5 });
        ui.end((schoolRep ? '<div class="notice" style="background:#eff6ff;border-color:#bfdbfe;color:#1e40af"><b>🏫 What the school-level repair did</b><br>'
            + esc(schoolRep.message || '')
            + ((schoolRep.errors || []).length ? '<div style="font-size:.8rem;margin-top:4px">' + schoolRep.errors.slice(0, 6).map(function (e) { return '· ' + esc(e); }).join('<br>') + '</div>' : '')
            + ((schoolRep.remaining || []).length ? '<div style="font-size:.82rem;margin-top:6px"><b>Still needs a person:</b><ul style="margin:4px 0 0 18px">'
                + schoolRep.remaining.map(function (r) { return '<li><b>' + esc(r.label) + '</b> — ' + esc(r.why) + ' <a href="' + esc(r.href) + '" target="_blank">Open the page</a></li>'; }).join('')
                + '</ul></div>' : '')
            + '</div><h4 style="margin:12px 0 4px">Now the headings, maxima and marks</h4>' : '')
          + FIX.html(rep) + (host ? '<div id="sr-fix-report"></div>' : ''),
          '<button class="btn btn-primary" onclick="closeModal();SCSchoolReadiness.run()">↻ Audit the school again</button>'
          + '<button class="btn btn-outline" onclick="closeModal()">Close</button>',
          rep.after.total === 0 ? '✅ The whole school is clean — and counted again' : '🔧 Repaired — and what is left, by name');
        try { after = await auditSchool(term, session); } catch (_) { }
        var a0 = after ? {
          undone: (after.undone || []).length, errors: (after.errors || []).length,
          classes: (after.byClass || []).length,
          notReady: (after.byClass || []).filter(function (r) { return /NOT READY/.test(String(r.verdict)); }).length
        } : null;
        var moved0 = before && a0 ? (before.undone - a0.undone) : null;
        var body = '<div class="card"><h3 style="margin-top:0">🔧 Repair the whole school — done</h3>'
          + (before && a0 ? '<div class="notice" style="background:' + (a0.undone ? '#fffbeb;border-color:#fcd34d;color:#78350f' : '#f0fdf4;border-color:#86efac;color:#166534') + '">'
            + '<b>Before:</b> ' + before.undone + ' undone across ' + before.classes + ' class(es), ' + before.notReady + ' not ready · '
            + '<b>After:</b> ' + a0.undone + ' undone, ' + a0.notReady + ' not ready'
            + (moved0 != null ? ' — <b>' + (moved0 > 0 ? moved0 + ' item(s) cleared' : moved0 === 0 ? 'nothing could be cleared automatically' : 'the count went UP by ' + (-moved0) + ', which means new marks arrived while the repair ran') + '</b>' : '')
            + '<br><span style="font-size:.82rem">Counted again after the repair, not remembered. Anything still listed needs a person: a comment to write, a register to take, a mark to enter.</span></div>' : '')
          + '<div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap">'
          + '<button class="btn btn-primary" onclick="SCSchoolReadiness.run()">↻ Audit again</button>'
          + '<button class="btn btn-outline" onclick="SCSchoolReadiness.exportCsv()">⬇ Export CSV</button>'
          + '<button class="btn btn-outline" onclick="SCSchoolReadiness.showText()">📄 Plain-text report</button>'
          + '</div></div>';
        if (host) host.innerHTML = body;
        G._srLast = after || roll;
        return { before: before, after: a0, repair: rep };
      } catch (e) {
        ui.end('<div class="notice notice-error"><b>The repair stopped: ' + esc(String((e && e.message) || e)) + '</b><p>Nothing after that point was touched.</p></div>',
          '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
        return null;
      }
    }
    var RR = G.RR;
    if (!RR || !RR.fixAll) {
      if (host) host.innerHTML = '<div class="card"><b>The repair cannot run on this page.</b> The publish gate (result-readiness.js) is not loaded here — open Reports and run it there.</div>';
      return null;
    }
    try { var rep = await RR.fixAll(term, session); done.push(rep); } catch (e) { done.push({ html: '<div class="notice notice-error">' + esc(String((e && e.message) || e)) + '</div>' }); }
    try { after = await auditSchool(term, session); } catch (_) { }
    var a = after ? {
      undone: (after.undone || []).length, errors: (after.errors || []).length,
      classes: (after.byClass || []).length,
      notReady: (after.byClass || []).filter(function (r) { return /NOT READY/.test(String(r.verdict)); }).length
    } : null;
    var moved = before && a ? (before.undone - a.undone) : null;
    var htmlOut = '<div class="card"><h3 style="margin-top:0">🔧 Repair the whole school</h3>'
      + (before && a
        ? '<div class="notice" style="background:' + (a.undone ? '#fffbeb;border-color:#fcd34d;color:#78350f' : '#f0fdf4;border-color:#86efac;color:#166534') + '">'
          + '<b>Before:</b> ' + before.undone + ' undone item(s) across ' + before.classes + ' class(es), ' + before.notReady + ' class(es) not ready · '
          + '<b>After:</b> ' + a.undone + ' undone, ' + a.notReady + ' not ready'
          + (moved != null ? ' — <b>' + (moved > 0 ? moved + ' item(s) cleared' : moved === 0 ? 'nothing could be cleared automatically' : 'the count went UP by ' + (-moved) + ', which means new marks arrived while the repair ran') + '</b>' : '')
          + '<br><span style="font-size:.82rem">Counted again after the repair, not remembered. Anything still listed needs a person: a comment to write, a register to take, a mark to enter.</span></div>'
        : '')
      + done.map(function (d) { return (d && d.html) || ''; }).join('')
      + '<div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap">'
      + '<button class="btn btn-primary" onclick="SCSchoolReadiness.run()">↻ Audit again</button>'
      + '<button class="btn btn-outline" onclick="SCSchoolReadiness.exportCsv()">⬇ Export CSV</button>'
      + '<button class="btn btn-outline" onclick="SCSchoolReadiness.showText()">📄 Plain-text report</button>'
      + '</div></div>';
    if (host) host.innerHTML = htmlOut;
    G._srLast = after || roll;
    return { before: before, after: a, results: done };
  }

  function exportCsv() {
    var roll = G._srLast; if (!roll) return;
    var blob = new Blob([csv(roll)], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'school-readiness-' + String(roll.session || '').replace(/[^0-9a-z]+/gi, '-') + '.csv';
    a.click();
  }
  function showText() {
    var roll = G._srLast; if (!roll) return;
    var w = window.open('', '_blank');
    if (!w) return;
    w.document.write('<pre style="font:13px/1.5 ui-monospace,monospace;white-space:pre-wrap;padding:18px">' + esc(reportText(roll)) + '</pre>');
    w.document.close();
  }

  return {
    rollup: rollup, html: html, csv: csv, reportText: reportText,
    gather: gather, auditSchool: auditSchool, run: run, exportCsv: exportCsv, showText: showText,
    fixAll: fixAll,
    teacherOf: teacherOf, deptOf: deptOf
  };
});
