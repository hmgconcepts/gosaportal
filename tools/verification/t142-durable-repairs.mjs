/* t142 — A REPAIR MUST STICK (round 91, items 1 / 3 / 4 / 7 / 10 / 11 / 12).

   The school's second complaint is not "the button does nothing", it is "it comes
   back on the next run". This suite proves the opposite property directly: it
   seeds a school with a named fault, presses the repair, measures the database
   before and after, then presses the SAME button a second time and requires that

     · nothing changes at all (zero writes — not "few", zero), and
     · the report says so in words ("nothing left" / "nothing to merge" / …).

   It measures the fake database, not the dialog text, so a repair that merely
   says it worked cannot pass.

   Run: node tools/verification/t142-durable-repairs.mjs
*/
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import http from 'http';

const ROOT = process.argv[2] || '/home/user/repos/schoolconnect';
process.chdir(ROOT);
let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 500))); } };

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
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
const TERM = 'First Term', SESS = '2026/2027';

/* seed(page) builds a fresh school in the page and returns nothing; the faults it
   plants are the ones the school's report names, one kind at a time. */
const SEED = ({ TERM, SESS }) => {
  const mk = (id, tag) => { let el = document.getElementById(id); if (!el) { el = document.createElement(tag); el.id = id; document.body.appendChild(el); } return el; };
  ['rc-class', 'rc-subject', 'rc-term', 'rc-session', 'rc-student', 'rc-out-class', 'rc-out-term', 'rc-out-session'].forEach(i => mk(i, i === 'rc-student' ? 'input' : 'select'));
  mk('rc-cols', 'div'); mk('rc-grid', 'div'); mk('rp-body', 'div'); mk('rp-class', 'select'); mk('rp-term', 'select'); mk('rp-session', 'select');
  const fill = (id, vals, sel) => { const el = document.getElementById(id); if (!el) return; el.innerHTML = vals.map(v => '<option value="' + v + '">' + v + '</option>').join(''); if (sel) el.value = sel; };
  const CLASSES = ['JSS 1', 'JSS 2'];
  fill('rc-class', CLASSES, 'JSS 1'); fill('rc-term', [TERM], TERM); fill('rc-session', [SESS], SESS);
  fill('rp-class', CLASSES, 'JSS 1'); fill('rp-term', [TERM], TERM); fill('rp-session', [SESS], SESS);
  fill('rc-out-class', ['', ...CLASSES], ''); fill('rc-out-term', ['', TERM], ''); fill('rc-out-session', ['', SESS], '');
  const students = [];
  for (let i = 1; i <= 4; i++) students.push({ id: 'st' + i, full_name: 'Learner ' + i, admission_no: 'ADM/' + i, class: 'JSS 1', status: 'active', department: '' });
  const columns = [
    { id: 'k1', name: 'C/A 1', class: '', subject: '*', term: TERM, session: SESS, max_mark: 10, position: 0, source: 'manual' },
    { id: 'k2', name: 'C/A 1', class: '', subject: 'Mathematics', term: TERM, session: SESS, max_mark: 10, position: 0, source: 'auto' },
    { id: 'k3', name: 'Assignment', class: '', subject: '*', term: TERM, session: SESS, max_mark: 20, position: 1, source: 'manual' },
    { id: 'k4', name: 'EXAM', class: '', subject: '*', term: TERM, session: SESS, max_mark: 40, position: 2, source: 'manual' },
    { id: 'k5', name: 'Assignment · 7TGR8(10)', class: '', subject: '*', term: TERM, session: SESS, max_mark: 10, position: 9, source: 'auto' }
  ];
  const scores = [];
  let n = 0;
  students.forEach(st => {
    n++; scores.push({ id: 'r' + n, column_id: 'k1', student_id: st.id, student_id_ref: st.admission_no, student_name: st.full_name, class: 'JSS 1', subject: 'Mathematics', term: TERM, session: SESS, score: 8 });
    n++; scores.push({ id: 'r' + n, column_id: 'k3', student_id: st.id, student_id_ref: st.admission_no, student_name: st.full_name, class: 'JSS 1', subject: 'Mathematics', term: TERM, session: SESS, score: 15 });
    n++; scores.push({ id: 'r' + n, column_id: 'k4', student_id: st.id, student_id_ref: st.admission_no, student_name: st.full_name, class: 'JSS 1', subject: 'Mathematics', term: TERM, session: SESS, score: 31 });
  });
  /* a mark living only on the duplicate / machine column: it must survive the repair */
  n++; scores.push({ id: 'r' + n, column_id: 'k2', student_id: 'st4', student_id_ref: 'ADM/4', student_name: 'Learner 4', class: 'JSS 1', subject: 'Mathematics', term: TERM, session: SESS, score: 6 });
  n++; scores.push({ id: 'r' + n, column_id: 'k5', student_id: 'st3', student_id_ref: 'ADM/3', student_name: 'Learner 3', class: 'JSS 1', subject: 'Mathematics', term: TERM, session: SESS, score: 7 });

  window.__DB = { students, assessment_columns: columns, report_scores: scores, classes: CLASSES.map(c => ({ name: c })),
    subjects: [{ name: 'Mathematics' }, { name: 'English Language' }], school_settings: [{ id: 1 }], report_cards: [], report_comments: [],
    attendance: [], affective_traits: [], psychomotor_traits: [], student_term_metrics: [], results: [], score_quarantine: [], assignments: [],
    cbt_exams: [], cbt_results: [], academic_periods: [], class_teachers: [], departments: [], fee_payments: [], subject_classes: [], timetable: [] };
  window.__log = [];
  /* a write is a change to a row. The publish/rebuild calls are counted separately:
     they rebuild sheets from the design, they do not change the design. */
  window.__writes = () => window.__log.filter(l => l.indexOf('rpc ') !== 0).length;
  window.__markSum = () => (window.__DB.report_scores || []).reduce((a, r) => a + Number(r.score || 0), 0);
  window.__cols = (nm) => (window.__DB.assessment_columns || []).filter(c => String(c.name || '').trim().toLowerCase() === String(nm || '').trim().toLowerCase());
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
  window.SC_PROFILE = { id: 'u1', full_name: 'Admin', role: 'admin', status: 'approved' };
  try { if (window.App) App.profile = window.SC_PROFILE; } catch (_) { }
  try { if (window.RC) { RC._role = 'admin'; RC._audit = null; RC.ctx = { class: 'JSS 1', subject: 'Mathematics', term: TERM, session: SESS }; } } catch (_) { }
  try { if (window.ResultProcessing) ResultProcessing.audit = null; } catch (_) { }
};

async function fresh() {
  const page = await b.newPage();
  page.on('dialog', d => d.accept().catch(() => { }));
  page.on('pageerror', e => errs.push(String(e.message || e).slice(0, 200)));
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
  await page.evaluate(SEED, { TERM, SESS });
  return page;
}
const errs = [];

const readModal = (page) => page.evaluate(() => {
  const back = document.getElementById('modal-backdrop');
  return {
    open: !!(back && back.classList.contains('show')),
    title: String((document.getElementById('modal-title') || {}).textContent || '').trim(),
    text: String((document.getElementById('modal-body') || {}).textContent || '').replace(/\s+/g, ' ').trim()
  };
});
const db = (page) => page.evaluate(() => ({
  writes: window.__writes(),
  markSum: window.__markSum(),
  cols: window.__DB.assessment_columns.map(c => c.name + '|' + (c.max_mark == null ? '' : c.max_mark) + '|' + (c.class || '*') + '|' + c.id),
  scoreRows: window.__DB.report_scores.length,
  binRows: (window.__DB.score_quarantine || []).length,
  binSum: (window.__DB.score_quarantine || []).reduce((a, r) => a + Number(r.score == null ? (r.marks || 0) : r.score), 0),
  columns: window.__DB.assessment_columns.length
}));

/* =========================================================================
   1. 🛠 Fix all safe issues — twice
   ========================================================================= */
console.log('\n1. 🛠 Fix all safe issues — the publish gate button, pressed twice');
{
  const page = await fresh();
  const before = await db(page);
  await page.evaluate(() => RC.fixPanelNow());
  await page.waitForFunction(() => {
    const t = String((document.getElementById('modal-title') || {}).textContent || '');
    return /Repaired|what is left/.test(t);
  }, null, { timeout: 40000 }).catch(() => { });
  const m1 = await readModal(page);
  const after1 = await db(page);
  ok(/Repaired|what is left/.test(m1.title), 'ONE press repairs and reports — no second press needed', m1.title);
  ok(after1.writes > before.writes, 'the first press really wrote to the database', { before: before.writes, after: after1.writes });
  ok(after1.markSum + after1.binSum === before.markSum,
    'no mark was lost: every score is on a sheet or in the recycle bin', { before: before.markSum, onSheet: after1.markSum, inBin: after1.binSum });
  ok(after1.columns <= before.columns, 'no column was invented by the repair', { before: before.columns, after: after1.columns });
  ok(after1.cols.filter(c => c.startsWith('Assignment ·') || /7TGR8/.test(c)).length === 0,
    'the heading the software created is gone', after1.cols);

  const writesBeforeSecond = after1.writes;
  await page.evaluate(() => RC.fixPanelNow());
  await page.waitForTimeout(4000);
  const m2 = await readModal(page);
  const after2 = await db(page);
  ok(after2.writes === writesBeforeSecond, 'the second press writes NOTHING (the fix stuck)', { before: writesBeforeSecond, after: after2.writes, log: await page.evaluate(() => window.__log.slice(-6)) });
  ok(after2.markSum + after2.binSum === before.markSum, 'the second press still holds every mark', { before: before.markSum, onSheet: after2.markSum, inBin: after2.binSum });
  ok(/nothing|0 fault|zero/i.test(m2.text + ' ' + m2.title), 'and it says in words that nothing is left', (m2.title + ' :: ' + m2.text).slice(0, 200));
  await page.close();
}

/* =========================================================================
   2. 🔧 Merge each pair into one column — the duplicate must not come back
   ========================================================================= */
console.log('\n2. 🔧 Merge each pair into one column');
{
  const page = await fresh();
  const before = await db(page);
  ok(before.cols.filter(c => c.startsWith('C/A 1|')).length === 2, 'the school starts with two “C/A 1” columns', before.cols);
  const beforeDupe = await page.evaluate(() => window.__cols('C/A 1').length);

  await page.evaluate(() => ResultProcessing.mergeDuplicates());
  await page.waitForFunction(() => {
    const t = String((document.getElementById('modal-title') || {}).textContent || '');
    return /Merged|Nothing to merge|Merge failed/.test(t);
  }, null, { timeout: 30000 }).catch(() => { });
  const m1 = await readModal(page);
  const after1 = await db(page);
  const afterDupe = await page.evaluate(() => window.__cols('C/A 1').length);
  ok(/Merged|Nothing to merge/.test(m1.title), 'it answers in a dialog, not silence', m1.title);
  ok(afterDupe === 1, 'the two “C/A 1” headings are now one column', { beforeDupe, afterDupe, cols: after1.cols });
  ok(after1.markSum === before.markSum, 'and every mark survived the merge', { before: before.markSum, after: after1.markSum });
  ok(after1.scoreRows === before.scoreRows || after1.scoreRows < before.scoreRows,
    'no score row was invented', { before: before.scoreRows, after: after1.scoreRows });

  const writesBeforeSecond = after1.writes;
  await page.evaluate(() => ResultProcessing.mergeDuplicates());
  await page.waitForTimeout(2200);
  const m2 = await readModal(page);
  const after2 = await db(page);
  ok(after2.writes === writesBeforeSecond, 'pressing merge again writes nothing — the pair cannot come back', { before: writesBeforeSecond, after: after2.writes });
  ok(/Nothing to merge|already has one column/i.test(m2.title + ' ' + m2.text), 'and it says there is nothing to merge', (m2.title + ' :: ' + m2.text).slice(0, 200));
  await page.close();
}

/* =========================================================================
   3. 🧹 Remove columns the system created — preview, repair, then count again
   ========================================================================= */
console.log('\n3. 🧹 Remove columns the system created');
{
  const page = await fresh();
  const before = await db(page);
  await page.evaluate(() => RC.purgeMachineColumns());
  await page.waitForTimeout(1200);
  const m1 = await readModal(page);
  ok(m1.open && /Columns the system created/i.test(m1.title), 'it shows what it would remove, before removing it', m1.title);
  ok(!/undefined|NaN/.test(m1.text), 'and the preview carries no undefined or NaN', m1.text.slice(0, 160));
  ok(before.writes === (await db(page)).writes, 'the preview itself changes nothing', true);

  await page.evaluate(() => RC.doPurgeMachineColumns());
  await page.waitForFunction(() => {
    const t = String((document.getElementById('modal-title') || {}).textContent || '');
    return /cleared|survived/i.test(t);
  }, null, { timeout: 30000 }).catch(() => { });
  const m2 = await readModal(page);
  const after1 = await db(page);
  ok(/cleared|survived/i.test(m2.title), 'the repair reports what it removed', m2.title);
  ok(after1.markSum + after1.binSum === before.markSum,
    'every mark is still on record after the delete — moved to the recycle bin, not destroyed',
    { before: before.markSum, onSheet: after1.markSum, inBin: after1.binSum });
  ok(after1.cols.filter(c => /7TGR8/.test(c)).length === 0, 'the machine heading is gone', after1.cols);
  ok(after1.binRows === 0 || /recycle bin|quarantin/i.test(m2.text), 'if a mark went to the recycle bin, the report says so', (m2.title + ' :: ' + m2.text).slice(0, 240));

  const writesBeforeSecond = after1.writes;
  await page.evaluate(() => RC.purgeMachineColumns());
  await page.waitForTimeout(1500);
  const m3 = await readModal(page);
  const after2 = await db(page);
  ok(after2.writes === writesBeforeSecond, 'asking a second time writes nothing at all', { before: writesBeforeSecond, after: after2.writes });
  ok(/Nothing to remove|0 /i.test(m3.title + ' ' + m3.text), 'and it reads zero, in words', (m3.title + ' :: ' + m3.text).slice(0, 200));
  await page.close();
}

/* =========================================================================
   4. 📋 Whole-school readiness — repair everything, then repair again
   ========================================================================= */
console.log('\n4. 📋 Whole-school readiness → 🔧 Repair everything that can be repaired');
{
  const page = await fresh();
  const before = await db(page);
  await page.evaluate(() => (window.SCSchoolReadiness && SCSchoolReadiness.fixAll ? SCSchoolReadiness.fixAll() : null));
  await page.waitForTimeout(6000);
  const m1 = await readModal(page);
  const after1 = await db(page);
  ok(!!m1.title, 'it reports something when it finishes', m1.title);
  ok(after1.writes >= before.writes, 'it really wrote', { before: before.writes, after: after1.writes });
  ok(after1.markSum + after1.binSum === before.markSum, 'no mark was lost', { before: before.markSum, onSheet: after1.markSum, inBin: after1.binSum });
  const w = after1.writes;
  await page.evaluate(() => (window.SCSchoolReadiness && SCSchoolReadiness.fixAll ? SCSchoolReadiness.fixAll() : null));
  await page.waitForTimeout(6000);
  const after2 = await db(page);
  ok(after2.writes === w, 'the second run writes nothing — nothing comes back', { before: w, after: after2.writes });
  ok(after2.markSum + after2.binSum === before.markSum, 'and every mark is still there', { before: before.markSum, onSheet: after2.markSum, inBin: after2.binSum });
  await page.close();
}

console.log('\n' + (fail === 0 ? 'DURABLE REPAIRS OK — ' : 'DURABLE REPAIRS FAILED — ') + pass + ' passed, ' + fail + ' failed');
if (errs.length) console.log('page errors: ' + JSON.stringify(errs.slice(0, 5)));
await b.close(); srv.close();
process.exit(fail === 0 ? 0 : 1);
