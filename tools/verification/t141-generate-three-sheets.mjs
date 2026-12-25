/* t141 — THE THREE SHEETS MUST ACTUALLY COME OUT (round 91, item 9).

   "Cannot generate student report cards, class broadsheets, teacher scoresheets."

   A sheet that "cannot be generated" is measurable: press the button against a
   seeded school and read what landed in the preview — how many learners, whose
   names, which headings, and whether the figures are numbers or the words NaN and
   undefined. This suite presses all three, then presses the class broadsheet again
   on a class with no marks, and reads every result out loud.

   Run: node tools/verification/t141-generate-three-sheets.mjs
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
    rpc: async (name) => { window.__log.push('rpc ' + name); return { data: name === 'sc_report_publish' ? { ok: true } : { ok: true, preview: [], saved: 0 }, error: null }; }
  };
  /* the school's own session: an administrator, signed in */
  window.SC_PROFILE = { id: 'u1', full_name: 'Admin', role: 'admin', status: 'approved' };
  try { if (window.App) App.profile = window.SC_PROFILE; } catch (_) { }
  try { if (window.RC) { RC._role = 'admin'; RC.ctx = { class: 'JSS 1', subject: 'Mathematics', term: TERM, session: SESS }; } } catch (_) { }
  return { columns: columns.length, scores: scores.length };
}, { TERM, SESS });
ok(seeded.columns === 6 && seeded.scores === 19, 'the school is seeded with the faults the report names', seeded);


/* ---------------------------------------------------------------------------
   press it, read the sheet
   -------------------------------------------------------------------------- */
const errsAtStart = () => errs.length;
async function sheet(label, expr, waitMs = 15000) {
  const before = errs.length;
  const out = await page.evaluate(async ({ expr }) => {
    try { if (typeof ReportEngine !== 'undefined' && ReportEngine.closePreview) ReportEngine.closePreview(); } catch (_) { }
    try { const p = document.getElementById('rc-sheet-panel'); if (p) p.remove(); } catch (_) { }
    try { if (typeof closeModal === 'function') closeModal(); } catch (_) { }
    let threw = null;
    try { const fn = new Function('return (' + expr + ')')(); await fn(); }
    catch (e) { threw = String((e && e.message) || e); }
    await new Promise(r => setTimeout(r, 700));
    const body = document.getElementById('re-preview-body');
    const panel = document.getElementById('rc-sheet-panel');
    const modalBody = document.getElementById('modal-body');
    const back = document.getElementById('modal-backdrop');
    const html = (body && body.innerHTML.length > 300) ? body.innerHTML
      : (panel && panel.innerHTML.length > 300) ? panel.innerHTML : '';
    /* the print CSS is part of the sheet but says nothing about the learners: drop it before reading */
    const text = html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return {
      threw: threw || null,
      title: (body && body.closest('#re-preview') ? document.getElementById('re-preview').dataset.title : '') || '',
      len: html.length,
      text: text.slice(0, 4000),
      modal: (back && back.classList.contains('show')) ? String((document.getElementById('modal-title') || {}).textContent || '') + ' :: '
        + String((modalBody || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 300) : '',
      rows: (html.match(/<tr/gi) || []).length
    };
  }, { expr });
  await page.waitForTimeout(Math.min(waitMs, 500));
  ok(!out.threw, label + ': it does not throw', out.threw);
  const anything = out.len > 1200 || !!out.modal;
  ok(anything, label + ': it produces a sheet, or a dialog that explains why not', { len: out.len, modal: out.modal.slice(0, 160) });
  if (out.len > 1200) {
    ok(!/\bNaN\b|\bundefined\b|null%/.test(out.text), label + ': every figure on it is a real figure (no NaN / undefined)', out.text.slice(0, 220));
    /* an empty class must say WHY in words, not quietly print a blank sheet —
       and a sheet that does hold learners must name them */
    const explains = /No sheet was produced|nothing to show|0 learner/i.test(out.text);
    ok(explains || /Learner\s*1/.test(out.text), label + ': the learners are on it by name (or the sheet says why there are none)', out.text.slice(0, 220));
    ok(out.rows >= 5, label + ': it has rows — headings and learners', { rows: out.rows });
  } else if (out.modal) {
    ok(!/❌|error|failed|cannot|not loaded/i.test(out.modal) || /nothing to show|no marks|no rows/i.test(out.modal),
      label + ': a refusal names a reason the school can act on', out.modal.slice(0, 240));
  }
  ok(errs.length === before, label + ': no page error was raised', errs.slice(before).slice(0, 2));
  if (process.env.T141_SHOW) console.log('    [' + label + '] len=' + out.len + ' rows=' + out.rows + ' title="' + out.title + '" :: ' + (out.modal || out.text).slice(0, 240));
  return out;
}

await page.evaluate(() => {
  const el = document.getElementById('rc-student');
  if (el) el.value = 'ADM/1';
  const c = document.getElementById('rc-class'); if (c) c.value = 'JSS 1';
  const s = document.getElementById('rc-subject'); if (s) { s.innerHTML = '<option>Mathematics</option>'; s.value = 'Mathematics'; }
  const oc = document.getElementById('rc-out-class'); if (oc) { oc.innerHTML = '<option>JSS 1</option>'; oc.value = 'JSS 1'; }
  const ot = document.getElementById('rc-out-term'); if (ot) ot.value = 'First Term';
  const os = document.getElementById('rc-out-session'); if (os) os.value = '2026/2027';
  try { if (window.RC) RC.ctx = { class: 'JSS 1', subject: 'Mathematics', term: 'First Term', session: '2026/2027' }; } catch (_) { }
});

console.log('\n1. 🖨 A student report card');
await sheet('student report card', '() => RC.reportCard()');

console.log('\n2. 📊 A class broadsheet');
await sheet('class broadsheet', '() => RC.broadsheet()');

console.log('\n3. 🗂 A teacher scoresheet (subject broadsheet)');
await sheet('teacher scoresheet', '() => RC.scoresheet()');

console.log('\n4. and the same three with a class that has no marks at all');
await page.evaluate(() => {
  const oc = document.getElementById('rc-out-class'); if (oc) { oc.innerHTML = '<option>SSS 2</option>'; oc.value = 'SSS 2'; }
  try { if (window.RC) RC.ctx = Object.assign({}, RC.ctx, { class: 'SSS 2' }); } catch (_) { }
});
await sheet('class broadsheet — empty class', '() => RC.broadsheet()');

console.log('\n' + (fail === 0 ? 'SHEET GENERATION OK — ' : 'SHEET GENERATION FAILED — ') + pass + ' passed, ' + fail + ' failed');
if (errs.length) console.log('page errors: ' + JSON.stringify(errs.slice(0, 4)));
await b.close(); srv.close();
process.exit(fail === 0 ? 0 : 1);
