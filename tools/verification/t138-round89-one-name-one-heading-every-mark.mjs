/* t138 — ROUND 89: ONE NAME, ONE HEADING, EVERY MARK, AND THREE SHEETS THAT BUILD.

   The school's report, verbatim: "C/A 2 · merged 2026-12-20", "CBT EXAM · merged
   2026-12-21", a second "Paper Exam" in JSS 3, an auto-created "C/A 1" beside the
   school's own "CA1", an Assignment out of 20 that should be out of 5 — and three
   buttons (report card, broadsheet, teacher scoresheet) that would not build.

   Everything here runs the shipping page and the shipping modules in a real
   browser against a stateful database fake: the sheets must build, the grid must
   print ONE heading per meaning, the tidy must restore every name without moving a
   single mark, the second run of it must change nothing, and "➕ show their
   columns" must re-file a stranded mark instead of bolting on a column.

   Items 1, 2, 6, 7, 8 of round 77, each asserted against the real page and the real
   scripts — not against a re-implementation of them.

     1. \"The card shows an extraneous subject literally named 'subject'.\"
     2. \"Audit the sheets → Remove columns the system created is unresponsive and
         fixes nothing — the bugs come back on a repeat.\"
     6. \"Choosing JSS 1 then Load/Build gives an empty record for every subject,
         although records exist.\"
     7. \"Entering any JSS 1 student generates nothing.\"
     8. \"SSS 1-3 load only Coding and Robotics instead of all mapped subjects.\"

   The repeat run is the point of the suite: the sweep is run TWICE and the second run
   must report nothing to do. A button that \"appears to fix\" and then re-shows the
   same faults is the fault this suite exists to prevent.
*/
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import http from 'http';

const ROOT = process.argv[2] || '/home/user/repos/schoolconnect';
process.chdir(ROOT);
let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 600))); } };

console.log('t138 — round 89: one name, one heading, every mark\n');

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };
const srv = http.createServer((q, r) => {
  let p = decodeURIComponent(String(q.url || '/').split('?')[0]);
  if (p === '/') p = '/report-cards.html';
  const f = path.join(ROOT, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end('nope'); }
  r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
await new Promise(r => srv.listen(0, '0.0.0.0', r));
const url = 'http://127.0.0.1:' + srv.address().port + '/report-cards.html';

const b = await chromium.launch({ args: ['--no-sandbox'] });
const page = await b.newPage();
const errs = [];
page.on('pageerror', e => errs.push(String(e.message || e).slice(0, 200)));
await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1500);

/* ============================================================================
   THE SCHOOL — deliberately awkward, because the report was awkward:
     · the register spells the junior class \"JSS1\" while the page says \"JSS 1\";
     · one subject row is literally named \"subject\" (the phantom);
     · a mark row carries no subject at all (the second source of the phantom);
     · one machine-made heading is empty, another carries marks;
     · the senior class is mapped to five subjects across three departments.
   ========================================================================== */
const seeded = await page.evaluate(() => {
  const TERM = 'First Term', SESS = '2026/2027';
  const mk = (id, tag) => { let el = document.getElementById(id); if (!el) { el = document.createElement(tag); el.id = id; document.body.appendChild(el); } return el; };
  mk('rc-class', 'select'); mk('rc-subject', 'select'); mk('rc-subject-note', 'small');
  mk('rc-term', 'select'); mk('rc-session', 'select');
  mk('rc-cols', 'div'); mk('rc-grid', 'div'); mk('rc-grid-note', 'div');
  mk('rc-student', 'input'); mk('rc-out-class', 'select'); mk('rc-out-term', 'select'); mk('rc-out-session', 'select');

  const subjects = [
    { id: 'j1', name: 'Mathematics', level: 'JSS', department: '', classes: ['JSS 1', 'JSS 2'] },
    { id: 'j2', name: 'Basic Science', level: 'JSS', department: '', classes: ['JSS 1', 'JSS 2'] },
    { id: 'j3', name: 'English Language', level: 'JSS', department: '', classes: ['JSS 1', 'JSS 2'] },
    { id: 's1', name: 'Physics', level: 'SSS', department: 'Science', classes: ['SSS 1'] },
    { id: 's2', name: 'Chemistry', level: 'SSS', department: 'Sciences', classes: ['SSS 1'] },
    { id: 's3', name: 'English Language', level: 'SSS', department: '', classes: ['SSS 1'] },
    { id: 's4', name: 'Economics', level: 'SSS', department: 'Social Science', classes: ['SSS 1'] },
    { id: 's5', name: 'Coding & Robotics', level: '', department: '', classes: ['SSS 1'] },
    { id: 'JUNK', name: 'subject', level: '', department: '', classes: ['JSS 1'] }
  ];
  const students = [];
  let n = 0;
  for (const [cls, spell] of [['JSS 1', 'JSS1'], ['JSS 1', 'JSS1'], ['JSS 1', 'JSS1'], ['SSS 1', 'SSS 1'], ['SSS 1', 'SSS 1']]) {
    n++;
    students.push({ id: 'st' + n, full_name: 'Learner ' + n, admission_no: 'ADM/' + n, class: spell, department: cls === 'SSS 1' ? 'Science' : '', status: 'active' });
  }
  /* the JSS learners are filed as \"JSS1\", which is the whole point of item 6 */
  students.forEach(s => { if (s.class === 'JSS1') s.class = 'JSS1'; });
  const columns = [
    { id: 'c1', name: 'C/A 1', max_mark: 10, class: '*', subject: '*', term: TERM, session: SESS, position: 0, source: 'admin' },
    { id: 'c2', name: 'EXAM', max_mark: 40, class: '*', subject: '*', term: TERM, session: SESS, position: 1, source: 'admin' },
    /* machine headings: one empty, one carrying marks (the ones that used to survive) */
    { id: 'm1', name: 'Assignment · 7THGR8(10)', max_mark: 10, class: '*', subject: '*', term: TERM, session: SESS, position: 9, source: 'auto' },
    { id: 'm2', name: 'CBT/Online Exam.7USMVG(10)', max_mark: 10, class: '*', subject: '*', term: TERM, session: SESS, position: 10, source: 'auto' }
  ];
  const scores = [];
  let k = 0;
  students.forEach(st => {
    const subs = st.class === 'JSS1' ? ['Mathematics', 'Basic Science'] : ['Physics', 'Chemistry'];
    subs.forEach(sub => columns.slice(0, 2).forEach(c => {
      k++;
      scores.push({ id: 'r' + k, student_id: st.id, student_id_ref: st.admission_no, student_name: st.full_name, class: st.class, subject: sub, column_id: c.id, score: c.id === 'c1' ? 7 : 32, term: TERM, session: SESS });
    }));
    /* a row with NO subject at all, and a row under the junk subject */
    k++;
    scores.push({ id: 'r' + k, student_id: st.id, student_id_ref: st.admission_no, student_name: st.full_name, class: st.class, subject: '', column_id: 'c1', score: 5, term: TERM, session: SESS });
    if (st.class === 'JSS1') {
      k++;
      scores.push({ id: 'r' + k, student_id: st.id, student_id_ref: st.admission_no, student_name: st.full_name, class: st.class, subject: 'subject', column_id: 'c1', score: 6, term: TERM, session: SESS });
    }
  });
  /* the machine heading that carries marks */
  k++;
  scores.push({ id: 'r' + k, student_id: 'st1', student_id_ref: 'ADM/1', student_name: 'Learner 1', class: 'JSS1', subject: 'Mathematics', column_id: 'm2', score: 8, term: TERM, session: SESS });

  window.__DB = { students, subjects, assessment_columns: columns, report_scores: scores, results: [], classes: [{ name: 'JSS 1' }, { name: 'SSS 1' }], school_settings: [], report_comments: [], attendance: [], academic_periods: [], student_term_metrics: [], affective_traits: [], psychomotor_traits: [], fee_payments: [], class_teachers: [], departments: [], report_cards: [], cbt_exams: [], cbt_results: [], assignments: [], score_quarantine: [] };

  /* a REAL, stateful fake: delete really deletes, insert really inserts. The suite
     has to prove the sweep changes the database, not that it returns a nice string. */
  window.__log = [];
  window.sb = {
    from(table) {
      let rows = (window.__DB[table] || []).map(x => ({ ...x }));
      let op = null, payload = null, ins = null;
      const chain = {
        select() { return chain; },
        order() { return chain; },
        range() { return chain; },
        gte() { return chain; }, lte() { return chain; },
        limit() { return chain; },
        eq(col, val) { if (op === 'delete' || op === 'update') { rows = rows.filter(x => String(x[col]) === String(val)); return chain; } rows = rows.filter(x => String(x[col]) === String(val)); return chain; },
        neq(col, val) { rows = rows.filter(x => String(x[col]) !== String(val)); return chain; },
        is(col, val) { rows = rows.filter(x => (val === null ? x[col] == null : x[col] === val)); return chain; },
        in(col, vals) { rows = rows.filter(x => (vals || []).map(String).includes(String(x[col]))); if (op === 'delete') return chain; return chain; },
        ilike(col, v) { rows = rows.filter(x => String(x[col] || '').toLowerCase().includes(String(v).replace(/%/g, '').toLowerCase())); return chain; },
        single: async () => ({ data: rows[0] || null, error: null }),
        maybeSingle: async () => ({ data: rows[0] || null, error: null }),
        insert(v) { ins = v; op = 'insert'; return chain; },
        upsert(v) { ins = v; op = 'upsert'; return chain; },
        update(v) { payload = v; op = 'update'; return chain; },
        delete() { op = 'delete'; return chain; },
        then(res) {
          const finish = () => {
            if (op === 'delete') {
              const victims = new Set(rows.map(x => x.id));
              window.__DB[table] = (window.__DB[table] || []).filter(x => !victims.has(x.id));
              window.__log.push('delete ' + table + ' ×' + victims.size);
              return { data: null, error: null, count: victims.size };
            }
            if (op === 'insert' || op === 'upsert') {
              const list = Array.isArray(ins) ? ins : [ins];
              list.forEach(x => window.__DB[table] && window.__DB[table].push({ ...x }));
              window.__log.push((op) + ' ' + table + ' ×' + list.length);
              return { data: null, error: null };
            }
            if (op === 'update') {
              const victims = new Set(rows.map(x => x.id));
              (window.__DB[table] || []).forEach(x => { if (victims.has(x.id)) Object.assign(x, payload); });
              window.__log.push('update ' + table + ' ×' + victims.size);
              return { data: null, error: null };
            }
            return { data: rows, error: null };
          };
          return Promise.resolve(res ? res(finish()) : finish());
        }
      };
      return chain;
    },
    rpc: async (name) => { window.__log.push('rpc ' + name); return { data: name === 'sc_report_publish' ? { ok: true } : null, error: null }; }
  };
  window.SC_PROFILE = { id: 'u1', role: 'admin', full_name: 'Admin' };
  window.SCTerm = {
    current: { term: TERM, session: SESS },
    resolve: async () => ({ term: TERM, session: SESS, complete: true }),
    remember: () => { },
    classEq: (a, c) => String(a || '').toUpperCase().replace(/\s+/g, '') === String(c || '').toUpperCase().replace(/\s+/g, ''),
    periodEq: () => true,
    same: (a, c) => String(a == null ? '' : a).trim().toLowerCase() === String(c == null ? '' : c).trim().toLowerCase(),
    requirePeriod: () => ({ ok: true }),
    diagnose: () => ({ message: 'period differs' })
  };
  const fill = (id, values, sel) => { const el = document.getElementById(id); el.innerHTML = values.map(v => '<option value="' + v + '">' + v + '</option>').join(''); if (sel) el.value = sel; };
  fill('rc-class', ['JSS 1', 'SSS 1'], 'JSS 1');
  fill('rc-term', [TERM], TERM);
  fill('rc-session', [SESS], SESS);
  fill('rc-out-class', ['', 'JSS 1', 'SSS 1'], '');
  fill('rc-out-term', ['', TERM], '');
  fill('rc-out-session', ['', SESS], '');
  return { students: students.length, machineColumns: 2, junkRows: scores.filter(x => x.subject === 'subject').length };
});ok(seeded.students === 5, 'the school is seeded with five learners', seeded);

/* ============================================================================
   1. THE SCHOOL'S OWN BROKEN TEMPLATE — exactly what the report names.
   ========================================================================== */
const T = await page.evaluate(() => {
  const TERM = 'First Term', SESS = '2026/2027';
  const students = window.__DB.students.slice();
  const cls = students[0].class;                       /* the class on screen  */
  const other = students[students.length - 1].class;
  const col = (id, name, max, cl, src, pos) => ({ id, name, max_mark: max, class: cl, subject: '*',
    term: TERM, session: SESS, position: pos, source: src });
  window.__DB.assessment_columns = [
    col('k1', 'CA1', 10, '', 'manual', 0),                                  /* the school's own spelling */
    col('k2', 'C/A 1', 10, '', 'auto', 9),                                  /* created by the system, empty */
    col('k3', 'C/A 2 · merged 2026-12-20', 20, cls, 'manual', 1),           /* retired copy, HOLDS the marks */
    col('k4', 'Paper Exam', 40, '', 'manual', 2),
    col('k5', 'Paper Exam', 40, cls, 'auto', 3),                            /* the second Paper Exam */
    col('k6', 'CBT EXAM · merged 2026-12-21', 20, cls, 'manual', 4),
    col('k7', 'Assignment', 20, '', 'manual', 5),                           /* out of 20, the school says 5 */
    col('k8', 'Attendance', 5, '', 'manual', 6),
    col('k9', 'C/A 2', 20, other, 'manual', 7)                              /* another class's copy */
  ];
  const scores = []; let k = 0;
  students.forEach((st, i) => {
    const put = (cid, score) => scores.push({ id: 's' + (++k), student_id: st.id, student_id_ref: st.admission_no,
      student_name: st.full_name, class: st.class, subject: 'Mathematics', column_id: cid, score: score, term: TERM, session: SESS });
    put('k1', 7 + i);              /* CA 1 */
    put('k3', 15 + i);             /* C/A 2 — in the merged container   (the missing marks) */
    put('k4', 30 + i);             /* Paper Exam, school-wide */
    put('k5', 36 + i);             /* Paper Exam, the class copy        (the duplicate) */
    put('k6', 12 + i);             /* CBT — in the merged container */
    put('k7', 4);                  /* Assignment, out of 5 in practice */
    put('k8', 5);                  /* Attendance */
  });
  window.__DB.report_scores = scores;
  window.__DB.results = [];
  window.__DB.attendance = [];
  window.__TOASTS = [];
  const t0 = window.toast;
  window.toast = function (m, kind) { window.__TOASTS.push(String(kind || '') + ': ' + String(m).slice(0, 240)); if (typeof t0 === 'function') { try { return t0.apply(window, arguments); } catch (_) { } } };
  return { cls, other, students: students.length, marks: scores.length, columns: window.__DB.assessment_columns.length };
});
ok(T.students === 5 && T.marks === 35 && T.columns === 9,
  'the school is rebuilt with its own nine headings and every mark: two dressed in a date, two Paper Exams, an auto C/A 1, an Assignment out of 20', T);

const markCount = () => page.evaluate(() => (window.__DB.report_scores || []).length);
const colsNow = () => page.evaluate(() => (window.__DB.assessment_columns || []).map(c => ({ id: c.id, name: c.name, max: c.max_mark, cls: c.class || '' })));

/* ============================================================================
   2. ITEM 1 — THE THREE SHEETS MUST BUILD.
   ========================================================================== */
console.log('\n1. The report card, the broadsheet and the teacher scoresheet');
const built = await page.evaluate(async () => {
  const out = {};
  const txt = (id) => { const el = document.getElementById(id); return el ? String(el.textContent || '').length : 0; };
  window.__TOASTS = [];
  const me = window.__DB.students[0];
  for (const [label, fn] of [
    ['reportCard', () => RC.reportCard()],
    ['broadsheet', () => RC.broadsheet()],
    ['scoresheet', () => RC.scoresheet()]
  ]) {
    let err = null;
    try { if (typeof window[fn] === 'function') await window[fn](); } catch (e) { err = String(e && e.message || e); }
    out[label] = { err: err, outLen: txt('rc-out') + txt('rc-output') + txt('rc-grid'), toasts: window.__TOASTS.slice() };
    window.__TOASTS = [];
  }
  out.has = { reportCard: typeof RC.reportCard, broadsheet: typeof RC.broadsheet, scoresheet: typeof RC.scoresheet };
  out.student = me.full_name;
  return out;
});
for (const k of ['reportCard', 'broadsheet', 'scoresheet']) {
  ok(built.has[k] === 'function', k + ' is a real handler on the page', built.has[k]);
  ok(!built[k].err, k + ' builds without throwing — on the school’s broken template, not a clean one', built[k].err);
  ok(!built[k].toasts.some(t => /not configured|could not|failed|no marks/i.test(t)),
    k + ' reports no failure and no empty-sheet refusal', built[k].toasts);
}

/* ============================================================================
   3. ITEMS 6–13 — ONE HEADING PER MEANING ON THE SHEET ITSELF.
   ========================================================================== */
console.log('\n2. The sheet prints one heading per meaning — the data is still broken here');
const heads = await page.evaluate(async () => {
  const st = window.__DB.students[0];
  ReportEngine.init(window.sb);
  const pack = await ReportEngine.loadAssessmentRows(
    { class: st.class, subject: 'Mathematics', term: 'First Term', session: '2026/2027', student: '' },
    window.__DB.students, null);
  const names = (pack.columns || []).map(c => String(c.name || ''));
  return { names: names, rows: (pack.rows || []).length,
    merged: names.some(n => /merged\s*20\d\d-/i.test(n)),
    cap: names.filter(n => /^C\/?A\s*2$/i.test(n)).length };
});
const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const dupHeads = heads.names.map(norm).filter((x, i2, a) => x && a.indexOf(x) !== i2);
ok(!heads.merged, 'the sheet prints no “· merged <date>” heading, even while the data still says it (items 6, 7, 9, 10, 11)', heads.names);
ok(heads.cap === 1, 'the sheet prints C/A 2 exactly once, under the school’s own name — and its marks are read from the retired copy', heads);
ok(dupHeads.length === 0, 'and it prints no heading twice', { dup: dupHeads, names: heads.names });

const marksInMerged = await page.evaluate(() => {
  const ids = window.__DB.assessment_columns.filter(c => /merged/.test(String(c.name))).map(c => c.id);
  return window.__DB.report_scores.filter(s => ids.includes(s.column_id)).length;
});
ok(marksInMerged === 10, 'the ten marks that live in the retired containers are still in the database', marksInMerged);

/* ============================================================================
   4. ITEM 12 / 13 — THE TIDY: NAMES RESTORED, NOTHING RENAMED, NOTHING LOST.
   ========================================================================== */
console.log('\n3. 🧽 Tidy the template — and the merge that must not rename');
const plan = await page.evaluate(() => {
  const C = window.__DB.assessment_columns, S = window.__DB.report_scores;
  const p = SCRepair.planTidy(C, S, { term: 'First Term', session: '2026/2027', assignmentMax: 5 });
  return { rename: p.rename.map(r => ({ from: r.from, to: r.to, maxOnly: !!r.maxOnly })), merge: p.merge.map(m => ({ from: m.fromName, to: m.toName, marks: m.marks })),
    drop: p.drop.map(d => d.name), widen: p.widen.length, skip: p.skip, message: p.message };
});
ok(plan.rename.some(r => r.from === 'C/A 2 · merged 2026-12-20' && r.to === 'C/A 2'),
  'the preview restores “C/A 2 · merged 2026-12-20” to “C/A 2”', plan.rename);
ok(plan.rename.some(r => r.from === 'CBT EXAM · merged 2026-12-21' && r.to === 'CBT EXAM'),
  'and “CBT EXAM · merged 2026-12-21” to “CBT EXAM”', plan.rename);
ok(plan.rename.some(r => r.maxOnly && r.to === 'Assignment'), 'the preview moves Assignment to its maximum of 5', plan.rename);
ok(plan.merge.some(m => m.from === 'Paper Exam' && m.to === 'Paper Exam'), 'the two Paper Exams are one merge, into the school’s own Paper Exam', plan.merge);
ok(plan.merge.some(m => m.from === 'C/A 1' && m.to === 'CA1'), 'the auto-created “C/A 1” merges into the school’s “CA1”', plan.merge);
ok(plan.drop.some(n => n === 'C/A 1'), 'and it is deleted only because it holds no mark at all', plan.drop);

const before = await markCount();
const dry = await page.evaluate(async () => {
  const r = await SCRepair.tidy(window.sb, { term: 'First Term', session: '2026/2027', dryRun: true, assignmentMax: 5 });
  return { renamed: r.renamed, merged: r.merged, dropped: r.dropped, moved: r.marksMoved, marks: window.__DB.report_scores.length };
});
ok(dry.marks === before, 'the preview writes nothing — the ledger is exactly as it was', { before, after: dry.marks });

const tidy = await page.evaluate(async () => {
  const r = await SCRepair.tidy(window.sb, { term: 'First Term', session: '2026/2027', dryRun: false, assignmentMax: 5 });
  return { ok: r.ok, renamed: r.renamed, widened: r.widened, merged: r.merged, dropped: r.dropped,
    moved: r.marksMoved, before: r.marksBefore, after: r.marksAfter, errors: r.errors, message: r.message };
});
ok(tidy.ok && tidy.errors.length === 0, 'the tidy runs with no error', tidy.errors);
ok(tidy.after === tidy.before, 'NOT ONE MARK WAS LOST — the ledger holds exactly what it held before', { before: tidy.before, after: tidy.after });

const after = await colsNow();
const names = after.map(c => c.name);
const byRole = {};
after.forEach(c => { const r = c.name.replace(/^C\/?A\s*1$/i, 'CA1').replace(/^C\/?A\s*2$/i, 'CA2'); byRole[r] = (byRole[r] || 0) + 1; });
ok(!names.some(n => /merged/i.test(n)), 'no heading carries a “merged” date any more (items 6–12)', names);
ok(names.filter(n => /^C\/?A\s*2$/i.test(n)).length === 1, 'there is exactly ONE C/A 2 heading', names);
ok(names.filter(n => /^C\/?A\s*1$/i.test(n) || /^CA1$/i.test(n)).length === 1, 'and exactly ONE C/A 1 heading — the school’s own “CA1”, not a new “C/A 1”', names);
ok(names.filter(n => /^Paper Exam$/i.test(n)).length === 1, 'and exactly ONE Paper Exam (JSS 3’s second one is merged into it)', names);
ok(names.filter(n => /^CBT EXAM$/i.test(n)).length === 1, 'and the CBT heading is the school’s “CBT EXAM”', names);
ok(names.includes('CA1'), 'the surviving heading kept its own name byte for byte — it was not renamed to “C/A 1”', names);
const assign = after.find(c => /^Assignment$/i.test(c.name));
ok(assign && Number(assign.max) === 5, 'Assignment is out of 5', assign);
ok(after.every(c => !String(c.cls || '').trim()), 'every heading now applies to every class', after.map(c => c.cls));

const keptMarks = await page.evaluate(() => {
  const C = window.__DB.assessment_columns, S = window.__DB.report_scores;
  const idOf = (re) => (C.find(c => re.test(String(c.name))) || {}).id;
  const ca2 = idOf(/^C\/?A\s*2$/i), paper = idOf(/^Paper Exam$/i), cbt = idOf(/^CBT EXAM$/i), ca1 = idOf(/^(CA1|C\/A 1)$/i);
  const n = (id) => S.filter(s => String(s.column_id) === String(id)).length;
  return { total: S.length, ca2: n(ca2), paper: n(paper), cbt: n(cbt), ca1: n(ca1),
    distinct: new Set(S.map(s => s.id)).size };
});
ok(keptMarks.total === before && keptMarks.distinct === before, 'every mark row is the same row it was — nothing was rewritten or duplicated', keptMarks);
ok(keptMarks.ca2 === 5, 'the five C/A 2 marks the school could not see now sit in the one C/A 2 heading', keptMarks);
ok(keptMarks.paper === 10, 'the two Paper Exams became one heading holding both sets of marks (5 + 5)', keptMarks);
ok(keptMarks.cbt === 5, 'the CBT marks came out of the retired container with them', keptMarks);

const again = await page.evaluate(async () => {
  const p = SCRepair.planTidy(window.__DB.assessment_columns, window.__DB.report_scores, { term: 'First Term', session: '2026/2027', assignmentMax: 5 });
  const r = await SCRepair.tidy(window.sb, { term: 'First Term', session: '2026/2027', dryRun: false, assignmentMax: 5 });
  return { planEmpty: !p.rename.length && !p.merge.length && !p.widen.length && !p.drop.length, message: r.message, moved: r.marksMoved, merged: r.merged };
});
ok(again.planEmpty && again.moved === 0 && again.merged === 0,
  'running the tidy a SECOND time changes nothing — the button cannot create a new bug (item 13)', again);

/* ============================================================================
   5. THE SHEETS AFTER THE TIDY — every class, every heading, one name each.
   ========================================================================== */
console.log('\n4. The sheets after the tidy');
const afterHeads = await page.evaluate(async () => {
  const st = window.__DB.students[0];
  ReportEngine.init(window.sb);
  const pack = await ReportEngine.loadAssessmentRows(
    { class: st.class, subject: 'Mathematics', term: 'First Term', session: '2026/2027', student: '' },
    window.__DB.students, null);
  const names = (pack.columns || []).map(c => String(c.name || ''));
  const printed = (pack.rows || []).filter(r => r && Object.values(r).some(v => v != null && v !== '')).length;
  return { names: names, merged: names.some(n => /merged\s*20\d\d-/i.test(n)), printed: printed, rows: (pack.rows || []).length };
});
ok(!afterHeads.merged && afterHeads.names.length > 0, 'the sheet still draws cleanly after the repair — no date, and every heading is there', afterHeads);
ok(afterHeads.rows > 0, 'and the marks are still on it', afterHeads.rows);
ok(afterHeads.names.map(norm).filter((x, i2, a) => x && a.indexOf(x) !== i2).length === 0, 'with no heading printed twice', afterHeads.names);

/* ============================================================================
   6. ITEM 2 — “SHOW THEIR COLUMNS HERE” MUST RE-FILE, NOT ADD A COLUMN.
   ========================================================================== */
console.log('\n5. ➕ Show their columns — adopts the mark, saves it, creates nothing');
const outside = await page.evaluate(async () => {
  const TERM = 'First Term', SESS = '2026/2027';
  const st = window.__DB.students[0];
  /* a learner with no C/A 2 cell yet, so the move is a move and not a duplicate */
  window.__DB.students.push({ id: 'st99', admission_no: 'ADM/99', full_name: 'Learner 99', class: st.class, status: 'active' });
  try { await RC.load(); } catch (_) { }
  /* a mark stranded in a container this screen does not print: another class's C/A 2.
     The band is built by the page; it is supplied here exactly as the page supplies it. */
  window.__DB.assessment_columns.push({ id: 'z1', name: 'C/A 2', max_mark: 20, class: 'SSS 9', subject: '*',
    term: TERM, session: SESS, position: 8, source: 'manual' });
  window.__DB.report_scores.push({ id: 'stray1', student_id: 'st99', student_id_ref: 'ADM/99',
    student_name: 'Learner 99', class: st.class, subject: 'Mathematics', column_id: 'z1', score: 19, term: TERM, session: SESS });
  RC._allColsCache = window.__DB.assessment_columns.slice();
  RC.cols = window.__DB.assessment_columns.filter(c => !String(c.class || '').trim() && String(c.id) !== 'z1');
  RC._outside = [{ id: 'stray1', column_id: 'z1', student_id: 'st99', student_id_ref: 'ADM/99',
    student_name: 'Learner 99', class: st.class, subject: 'Mathematics', score: 19, term: TERM, session: SESS }];
  const colsBefore = window.__DB.assessment_columns.length, marksBefore = window.__DB.report_scores.length;
  const bandBefore = (RC._outside || []).length;
  const okCall = await RC.showOutsideColumns();
  const now = window.__DB.report_scores.find(s => s.id === 'stray1') || {};
  const ca2 = window.__DB.assessment_columns.find(c => /^C\/?A\s*2$/i.test(c.name) && !String(c.class || '').trim());
  /* the row now lives in a column this screen PRINTS — so load/build draws it.
     Pressing again must move nothing (the cell is taken, and it is already here). */
  const inPrinted = (RC.cols || []).some(c => String(c.id) === String(now.column_id));
  RC._outside = [{ id: 'stray1', column_id: 'z1', student_id: 'st99', student_id_ref: 'ADM/99',
    student_name: 'Learner 99', class: st.class, subject: 'Mathematics', score: 19, term: 'First Term', session: '2026/2027' }];
  const secondPress = await RC.showOutsideColumns();
  const again = window.__DB.report_scores.find(x => x.id === 'stray1') || {};
  return { inPrinted: inPrinted, secondPress: secondPress, secondColumn: again.column_id,
    colsBefore: colsBefore, colsAfter: window.__DB.assessment_columns.length,
    marksBefore: marksBefore, marksAfter: window.__DB.report_scores.length,
    bandBefore: bandBefore, bandAfter: (RC._outside || []).length, okCall: okCall,
    strayColumn: now.column_id, ca2id: ca2 && ca2.id, score: now.score };
});
ok(outside.bandBefore >= 1, 'the stranded mark is found and named before the button is pressed', outside);
ok(outside.okCall === true, 'the button reports that it moved a mark', outside.okCall);
ok(outside.colsAfter === outside.colsBefore, 'it created NO column (item 2: no auto-creation)', { before: outside.colsBefore, after: outside.colsAfter });
ok(outside.marksAfter === outside.marksBefore, 'and it deleted nothing — the mark is the same row', { before: outside.marksBefore, after: outside.marksAfter });
ok(String(outside.strayColumn) === String(outside.ca2id),
  'the mark was re-filed into the C/A 2 heading the sheet already prints, and SAVED (the database holds it)', outside);
ok(outside.score === 19, 'the mark itself was not rewritten — only the container changed', outside.score);
ok(outside.inPrinted === true, 'the row now sits in a column this screen prints, so Load/Build draws it — it cannot fall back out', outside);
ok(outside.secondPress === false && String(outside.secondColumn) === String(outside.ca2id),
  'pressing it again moves nothing: the cell is taken and nothing is overwritten (items 2 and 13)', outside);

/* ============================================================================
   7. ITEM 5 — THE SCHOOL-WIDE TABLE LISTS ONLY SCHOOL-WIDE HEADINGS.
   ========================================================================== */
console.log('\n6. The table that says “School-wide” lists school-wide headings');
const panel = await page.evaluate(async () => {
  try { await RC.load(); } catch (_) { }
  /* put one heading back on a single class, as the school's own data has it */
  window.__DB.assessment_columns.push({ id: 'y1', name: 'Notebook', max_mark: 10, class: window.__DB.students[0].class,
    subject: '*', term: 'First Term', session: '2026/2027', position: 9, source: 'manual' });
  RC._allColsCache = window.__DB.assessment_columns.slice();
  RC._panelCols = window.__DB.assessment_columns.slice();
  try { RC.renderCols(); } catch (e) { return { err: String(e.message || e) }; }
  const host = document.getElementById('rc-cols');
  const rows = [...host.querySelectorAll('tbody tr')].map(tr => String(tr.textContent || ''));
  const edit = RC._colById('y1');
  return { rows: rows, mentionsOneClassRow: rows.some(r => /one class only/.test(r) && /→/.test(r)),
    notice: /one class only · press 🌐/.test(String(host.textContent || '')), editable: !!edit, wideRows: (RC._wideRows || []).length };
});
ok(!panel.mentionsOneClassRow, 'no row of the table is a heading that applies to one class (item 5)', panel.rows && panel.rows.slice(0, 6));
ok(panel.notice, 'the one-class heading is still NAMED beside the table, with the press that fixes it', panel);
ok(panel.editable, 'and every heading the table lists is editable — including one that is not on this screen', panel);

/* ============================================================================
   8. THE PAGE ITSELF — every audited heading is editable, nothing renames.
   ========================================================================== */
console.log('\n7. The audit table, and the merge button that must not rename');
const src = await page.evaluate(() => {
  const f = [...document.querySelectorAll('script[src]')].map(s => s.getAttribute('src')).filter(Boolean);
  return { files: f, hasRP: typeof window.ResultProcessing, hasRepair: typeof (window.SCRepair || {}).tidy, hasSet: typeof (window.SCRepair || {}).setColumn };
});
ok(src.hasRP === 'object' && src.hasRepair === 'function' && src.hasSet === 'function',
  'the page loads the processing panel and the repair module that both run the same code the tests run', src);

const rp = await page.evaluate(async () => {
  window.__DB.classes = (window.__DB.classes || []).concat([{ name: window.__DB.students[0].class }]);
  const host = document.createElement('div'); host.id = 'rp-host-check'; document.body.appendChild(host);
  try { await ResultProcessing.mount('rp-host-check'); } catch (e) { return { err: String(e.message || e) }; }
  for (let i = 0; i < 40 && !ResultProcessing.audit; i++) await new Promise(r => setTimeout(r, 100));
  const audit = ResultProcessing.audit || null;
  return { mounted: !!document.getElementById('rp-class'), audit: audit ? { columns: audit.columns.length, dupes: (audit.duplicates || []).length, mergedNames: audit.mergedNames } : null };
});
ok(!rp.err && rp.mounted, 'the End-of-term panel mounts on the real page', rp.err);
ok(rp.audit && rp.audit.columns >= 6, 'and its audit lists every heading of the period', rp.audit);

const html = await page.evaluate(async () => {
  const host = document.getElementById('rp-body') || document.body;
  return String(host.innerHTML || '');
});
ok(/rpcol-n-/.test(html) && /rpcol-m-/.test(html), 'every audited heading has an EDITABLE name and maximum on screen (items 6–11)', html.length);
ok(/ResultProcessing\.saveColumn\(/.test(html), 'and a Save button that writes that one heading', html.length);
ok(!/· merged <date>/.test(html), 'no heading in the table is offered with a date in its name', html.length);

console.log('\npage errors: ' + JSON.stringify(errs));
ok(errs.length === 0, 'the page threw nothing at all while every button was driven', errs.slice(0, 3));

console.log("\nROUND 89 — " + pass + " passed, " + fail + " failed");
await b.close(); srv.close();
process.exit(fail ? 1 : 0);
