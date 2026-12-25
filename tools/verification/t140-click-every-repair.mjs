/* t140 — THE BUTTONS THAT "DO NOTHING" (round 91, items 1/3/4/6/8/10/12/13).

   The school's report is always the same sentence: "I press it and nothing happens."
   A button that does nothing is never a mystery — it is either (a) a function that
   throws before it can open anything, (b) a function that opens nothing at all, or
   (c) a function whose result is invisible.

   This suite does what the school does: it opens the real report-card page against a
   real (in-memory) school, presses every button named in the report, and records
   exactly three things for each one — did the page throw, did a dialog appear inside
   4 seconds, and does the dialog SAY what happened. Nothing is asserted by reading
   the source; every line below is a fact about the running page.

   Run: node tools/verification/t140-click-every-repair.mjs
*/
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import http from 'http';

const ROOT = process.argv[2] || '/home/user/repos/schoolconnect';
process.chdir(ROOT);
let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 500))); } };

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
page.on('pageerror', e => errs.push(String(e.message || e).slice(0, 240)));
await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1200);

/* ---------------------------------------------------------------------------
   THE SCHOOL: a class with the exact faults the report names — a duplicate
   heading, a heading created by the software, an Assignment maximum of 20 where
   the school said 5, a heading stuck on another class, and a stranded mark.
   -------------------------------------------------------------------------- */
const TERM = 'First Term', SESS = '2026/2027';
const seeded = await page.evaluate(({ TERM, SESS }) => {
  const mk = (id, tag) => { let el = document.getElementById(id); if (!el) { el = document.createElement(tag); el.id = id; document.body.appendChild(el); } return el; };
  ['rc-class', 'rc-subject', 'rc-term', 'rc-session', 'rc-student', 'rc-out-class', 'rc-out-term', 'rc-out-session'].forEach(i => mk(i, i === 'rc-student' ? 'input' : 'select'));
  mk('rc-cols', 'div'); mk('rc-grid', 'div'); mk('rc-subject-note', 'small'); mk('rp-body', 'div'); mk('rp-class', 'select'); mk('rp-term', 'select'); mk('rp-session', 'select');
  const fill = (id, vals, sel) => { const el = document.getElementById(id); el.innerHTML = vals.map(v => '<option value="' + v + '">' + v + '</option>').join(''); if (sel) el.value = sel; };
  const CLASSES = ['JSS 1', 'JSS 2', 'SSS 2'];
  fill('rc-class', CLASSES, 'JSS 1'); fill('rc-term', [TERM], TERM); fill('rc-session', [SESS], SESS);
  fill('rp-class', CLASSES, 'JSS 1'); fill('rp-term', [TERM], TERM); fill('rp-session', [SESS], SESS);
  fill('rc-out-class', ['', ...CLASSES], ''); fill('rc-out-term', ['', TERM], ''); fill('rc-out-session', ['', SESS], '');
  const students = [];
  for (let i = 1; i <= 6; i++) students.push({ id: 'st' + i, full_name: 'Learner ' + i, admission_no: 'ADM/' + i, class: 'JSS 1', status: 'active', department: '' });
  const columns = [
    { id: 'k1', name: 'C/A 1', class: '', subject: '*', term: TERM, session: SESS, max_mark: 10, position: 0, source: 'manual' },
    { id: 'k2', name: 'C/A 1', class: '', subject: 'Mathematics', term: TERM, session: SESS, max_mark: 10, position: 0, source: 'auto' },
    { id: 'k3', name: 'Assignment', class: '', subject: '*', term: TERM, session: SESS, max_mark: 20, position: 1, source: 'manual' },
    { id: 'k4', name: 'C/A 2', class: 'SSS 2', subject: '*', term: TERM, session: SESS, max_mark: 10, position: 2, source: 'manual' },
    { id: 'k5', name: 'EXAM', class: '', subject: '*', term: TERM, session: SESS, max_mark: 40, position: 3, source: 'manual' },
    { id: 'k6', name: 'Assignment · 7TGR8(10)', class: '', subject: '*', term: TERM, session: SESS, max_mark: 10, position: 9, source: 'auto' }
  ];
  const scores = [];
  let n = 0;
  students.forEach((st, i) => ['C/A 1', 'Assignment', 'EXAM'].forEach((nm, j) => {
    const col = nm === 'C/A 1' ? 'k2' : nm === 'Assignment' ? 'k3' : 'k5';
    n++;
    scores.push({ id: 'r' + n, column_id: col, student_id: st.id, student_id_ref: st.admission_no, student_name: st.full_name,
      class: 'JSS 1', subject: 'Mathematics', term: TERM, session: SESS, score: j === 0 ? 7 + i : j === 1 ? 4 : 30 });
  }));
  scores.push({ id: 'stray', column_id: 'k4', student_id: 'st1', student_id_ref: 'ADM/1', student_name: 'Learner 1',
    class: 'JSS 1', subject: 'Mathematics', term: TERM, session: SESS, score: 9 });

  window.__DB = { students, assessment_columns: columns, report_scores: scores, classes: CLASSES.map(c => ({ name: c })),
    subjects: [{ name: 'Mathematics' }, { name: 'English Language' }, { name: 'Basic Science' }],
    school_settings: [{ id: 1 }], report_cards: [], report_comments: [], attendance: [], affective_traits: [], psychomotor_traits: [],
    student_term_metrics: [], results: [], score_quarantine: [], assignments: [], cbt_exams: [], cbt_results: [], academic_periods: [],
    class_teachers: [], departments: [], fee_payments: [], subject_classes: [], timetable: [] };
  window.__log = [];
  window.sb = {
    from(table) {
      if (!window.__DB[table]) window.__DB[table] = [];
      let rows = window.__DB[table].map(x => Object.assign({}, x));
      let op = null, payload = null, ins = null, f = () => true;
      const chain = {
        select() { return chain; }, order() { return chain; }, limit() { return chain; },
        range() { return chain; }, gte() { return chain; }, lte() { return chain; }, or() { return chain; },
        eq(c, v) { f = ((g) => x => g(x) && String(x[c]) === String(v))(f); return chain; },
        neq(c, v) { f = ((g) => x => g(x) && String(x[c]) !== String(v))(f); return chain; },
        is(c, v) { f = ((g) => x => g(x) && (v === null ? x[c] == null : x[c] === v))(f); return chain; },
        in(c, vs) { const s = new Set((vs || []).map(String)); f = ((g) => x => g(x) && s.has(String(x[c])))(f); return chain; },
        ilike(c, v) { const s = String(v).replace(/%/g, '').toLowerCase(); f = ((g) => x => g(x) && String(x[c] || '').toLowerCase().includes(s))(f); return chain; },
        single: async () => ({ data: rows.filter(f)[0] || null, error: null }),
        maybeSingle: async () => ({ data: rows.filter(f)[0] || null, error: null }),
        insert(v) { ins = v; op = 'insert'; return chain; },
        upsert(v) { ins = v; op = 'upsert'; return chain; },
        update(v) { payload = v; op = 'update'; return chain; },
        delete() { op = 'delete'; return chain; },
        then(res) {
          const fin = () => {
            if (op === 'delete') { const vic = new Set(rows.filter(f).map(x => x.id)); window.__DB[table] = window.__DB[table].filter(x => !vic.has(x.id)); window.__log.push('del ' + table + ' ' + vic.size); return { data: null, error: null }; }
            if (op === 'insert' || op === 'upsert') { const l = Array.isArray(ins) ? ins : [ins]; l.forEach(x => window.__DB[table].push(Object.assign({ id: x.id || (table + '-' + (window.__DB[table].length + 1)) }, x))); window.__log.push(op + ' ' + table + ' ' + l.length); return { data: null, error: null }; }
            if (op === 'update') { const vic = new Set(rows.filter(f).map(x => x.id)); window.__DB[table].forEach(x => { if (vic.has(x.id)) Object.assign(x, payload); }); window.__log.push('upd ' + table + ' ' + vic.size); return { data: null, error: null }; }
            return { data: rows.filter(f), error: null };
          };
          return Promise.resolve(res ? res(fin()) : fin());
        }
      };
      return chain;
    },
    rpc: async (name) => { window.__log.push('rpc ' + name);
      /* the fixture has no server-side purge, so the CLIENT repair path runs —
         that is the path an operator on an older schema depends on */
      if (name === 'sc_purge_machine_columns') return { data: null, error: { message: 'fixture: server function not installed' } };
      return { data: { ok: true, preview: [], saved: 0 }, error: null }; }
  };
  /* the school's own session: an administrator, signed in */
  window.SC_PROFILE = { id: 'u1', full_name: 'Admin', role: 'admin', status: 'approved' };
  try { if (window.App) App.profile = window.SC_PROFILE; } catch (_) { }
  try { if (window.RC) { RC._role = 'admin'; RC.ctx = { class: 'JSS 1', subject: 'Mathematics', term: TERM, session: SESS }; } } catch (_) { }
  return { columns: columns.length, scores: scores.length };
}, { TERM, SESS });
ok(seeded.columns === 6 && seeded.scores === 19, 'the school is seeded with the faults the report names', seeded);

/* ---------------------------------------------------------------------------
   press it, and say what happened
   -------------------------------------------------------------------------- */
const SHOW = !!process.env.T140_SHOW;
async function press(label, expr, waitMs = 4500) {
  const before = errs.length;
  const out = await page.evaluate(async ({ expr }) => {
    const readDialog = () => {
      const back = document.getElementById('modal-backdrop');
      const open = !!(back && back.classList.contains('show'));
      const body = document.getElementById('modal-body');
      const title = document.getElementById('modal-title');
      return { open, title: title ? String(title.textContent || '').trim() : '', text: body ? String(body.textContent || '').replace(/\s+/g, ' ').trim() : '' };
    };
    /* A modal left open by the previous press must never be mistaken for this
       press's own answer — close it and remember its title. */
    const prevTitle = readDialog().title;
    try { if (document.getElementById('modal-backdrop')) document.getElementById('modal-backdrop').classList.remove('show'); } catch (_) { }
    try { if (typeof closeModal === 'function') closeModal(); } catch (_) { }
    await new Promise(r => setTimeout(r, 60));
    /* Some panels answer IN THE PAGE rather than in a dialog (the audit writes
       into #rp-body, a sheet into #re-preview). Either answer counts, so measure
       the page's own words before and after as well. */
    const words0 = String(document.body.innerText || '').length;
    let threw = null, ret = null;
    try {
      const fn = new Function('return (' + expr + ')')();
      ret = await fn();
    } catch (e) { threw = String((e && e.message) || e); }
    await new Promise(r => setTimeout(r, 400));
    const first = readDialog();
    /* give a live progress dialog time to paint its first line */
    await new Promise(r => setTimeout(r, 1500));
    const later = readDialog();
    return { threw, ret: ret === undefined ? 'undefined' : (typeof ret === 'object' ? (ret === null ? 'null' : Object.keys(ret).slice(0, 6).join(',')) : String(ret).slice(0, 40)),
      prevTitle: prevTitle, grew: String(document.body.innerText || '').length - words0,
      first: first, later: later, progress: !!document.getElementById('scr-live'), live: !!document.querySelector('#scr-live') };
  }, { expr });
  await page.waitForTimeout(200);
  if (SHOW) console.log('    [' + label + '] ' + (out.later.title || out.first.title || '(no title)') + ' :: ' + String(out.later.text || out.first.text || '').slice(0, 320));
  /* "something appeared" means something NEW appeared — a dialog left over from an
     earlier press is not an answer to this one. */
  const fresh = (d) => !!d.open;   /* we closed the previous dialog BEFORE pressing */
  const shown = fresh(out.first) || fresh(out.later) || out.progress || out.grew > 120;
  const words = (out.later.text || out.first.text || '');
  ok(!out.threw, label + ': it does not throw', out.threw);
  ok(shown, label + ': something appears on the screen (a dialog or a progress report)',
    { first: out.first.open, later: out.later.open, progress: out.progress, grew: out.grew, threw: out.threw });
  ok(words.length > 25, label + ': and it says what is happening or has happened, in words', words.slice(0, 160));
  ok(errs.length === before, label + ': no page error was raised', errs.slice(before));
  return { out, words };
}

console.log('\n1. 🧹 Remove columns the system created for itself');
await press('purgeMachineColumns', '() => RC.purgeMachineColumns()');

console.log('\n2. 🛠 Fix all safe issues (the publish gate\'s button)');
const fix = await press('fixEverythingSafe', '() => RC.fixEverythingSafe()', 8000);
ok(/Repair|safe|touch|item/i.test(fix.words), 'the preview counts what a repair would touch', fix.words.slice(0, 200));

console.log('\n3. 🔒 Publish gate — all classes');
await press('publishGate', '() => RC.publishGate()', 9000);

console.log('\n4. 🏫 Whole-school readiness → 🔧 Repair everything that can be repaired');
await press('SCSchoolReadiness.run', '() => (window.SCSchoolReadiness ? SCSchoolReadiness.run() : "not loaded")', 9000);
await press('SCSchoolReadiness.fixAll', '() => (window.SCSchoolReadiness ? SCSchoolReadiness.fixAll() : "not loaded")', 12000);

console.log('\n5. 🔎 Audit the sheets');
await press('auditSheets', '() => (window.ResultProcessing ? ResultProcessing.auditSheets() : "not loaded")', 12000);

console.log('\n6. 🧽 Tidy the template');
await press('tidyTemplate', '() => (window.ResultProcessing ? ResultProcessing.tidyTemplate() : "not loaded")', 9000);

console.log('\n7. 🔧 Merge each pair into one column');
/* the button the school presses is "🔧 Merge each pair into one column", and it is
   wired to ResultProcessing.mergeDuplicates — the old probe guessed a name that
   does not exist and was measuring an empty string */
await press('mergeDuplicates', '() => ResultProcessing.mergeDuplicates()', 12000);

console.log('\n8. 🩺 Recover every recorded mark');
await press('recoverMarks', '() => RC.recoverMarks()', 12000);

console.log('\n9. 🗓 Push attendance scores → existing columns');
await press('pushAttendance', '() => RC.pushAttendance()', 8000);

console.log('\n10. 📋 Whole-school readiness audit · 🔎 Prove what the card prints · 🌐 One template for every class');
await press('auditAllClasses', '() => RC.auditAllClasses()', 12000);
await press('proveSheet', '() => RC.proveSheet()', 9000);
await press('widenTemplate', '() => RC.widenTemplate()', 9000);

/* the three sheets themselves are measured in t141-generate-three-sheets.mjs,
   which reads the sheet that lands in the preview instead of looking for a dialog */

console.log('\n11. the three sheets themselves');
const sheets = await page.evaluate(async () => {
  const out = {};
  try { if (window.ReportEngine) { ReportEngine.init(window.sb); } } catch (e) { out.init = String(e.message || e); }
  try {
    const st = window.__DB.students[0];
    const pack = await ReportEngine.loadAssessmentRows({ class: 'JSS 1', subject: 'Mathematics', term: 'First Term', session: '2026/2027', student: '' }, window.__DB.students, null);
    out.cols = (pack.columns || []).length; out.rows = (pack.rows || []).length;
  } catch (e) { out.card = String(e.message || e); }
  return out;
});
ok(!sheets.card && sheets.cols > 0, 'the report card renders a column set and its rows', sheets);

console.log('\n' + (fail ? 'CLICK PROBE FAILED — ' + fail + ' failed, ' + pass + ' passed' : 'CLICK PROBE OK — ' + pass + ' passed, 0 failed'));
if (errs.length) console.log('page errors: ' + JSON.stringify(errs.slice(0, 6)));
await b.close(); srv.close();
process.exit(fail ? 1 : 0);
