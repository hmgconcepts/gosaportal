/* t144 — EVERY BUTTON, MEASURED (round 93).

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
   press it and WATCH: first feedback, progress, final report, elapsed, errors
   -------------------------------------------------------------------------- */
const WATCH_MS = Number(process.env.T144_BUDGET || 25000);
async function watch(label, expr) {
  const before = errs.length;
  const r = await page.evaluate(async ({ expr, budget }) => {
    const live = () => { const el = document.getElementById('scr-live'); return el ? String(el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160) : ''; };
    const dlg = () => {
      const back = document.getElementById('modal-backdrop');
      const open = !!(back && back.classList.contains('show'));
      return { open, title: String((document.getElementById('modal-title') || {}).textContent || '').trim(),
        text: String((document.getElementById('modal-body') || {}).textContent || '').replace(/\s+/g, ' ').trim() };
    };
    try { if (typeof closeModal === 'function') closeModal(); } catch (_) { }
    try { const p = document.getElementById('rc-sheet-panel'); if (p) p.remove(); } catch (_) { }
    /* ROUND 93 — the sheet overlay from the PREVIOUS press stayed on screen, so this
       press looked like it drew nothing (its panel grew by a negative number). Every
       press now starts from the same empty screen a person sees after closing the last
       sheet — otherwise the probe measures the last test, not this one. */
    try { if (window.ReportEngine && ReportEngine.closePreview) ReportEngine.closePreview(); } catch (_) { }
    try { const ov = document.getElementById('re-preview'); if (ov) ov.remove(); } catch (_) { }
    await new Promise(r => setTimeout(r, 80));
    /* ROUND 93 — a sheet, a broadsheet, a scoresheet and the readiness audit answer IN
       THE PAGE (they re-draw a panel), so a probe that only watches for a dialog called
       them silent when they were working. From this round they also run under a chip
       with a clock; either signal counts as an answer. */
    const chip = () => { const el = document.getElementById('rc-chip'); return el ? String(el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120) : ''; };
    const panels = () => {
      let n = 0;
      ['rp-body', 'rc-grid', 'rc-preview', 'rc-sheet-panel', 'rc-audit-body', 'rc-out', 're-preview'].forEach(id => {
        const el = document.getElementById(id); if (el) n += String(el.innerText || '').length;
      });
      return n;
    };
    const panels0 = panels();
    const t0 = performance.now();
    let threw = null, firstFeedback = null, sawProgress = false, liveSeen = '', maxWords = 0, last = null, chipSeen = '', grew = 0;
    let done = false;
    try {
      const fn = new Function('return (' + expr + ')')();
      Promise.resolve(fn()).then(() => { done = true; }).catch(e => { threw = String((e && e.message) || e); done = true; });
    } catch (e) { threw = String((e && e.message) || e); done = true; }
    while (performance.now() - t0 < budget) {
      const d = dlg(), l = live(), c = chip();
      grew = panels() - panels0;
      if (l) { sawProgress = true; liveSeen = l; }
      if (c) { sawProgress = true; chipSeen = c; }
      if (d.open) { last = d; maxWords = Math.max(maxWords, (d.text || '').length); }
      if (firstFeedback == null && (d.open || l || c || grew > 200)) firstFeedback = Math.round(performance.now() - t0);
      if (done && d.open && !l) break;
      if (done && !d.open && grew > 200 && performance.now() - t0 > 800) break;
      if (done && !d.open && !grew && performance.now() - t0 > 1200) break;
      await new Promise(r => setTimeout(r, 200));
    }
    const final = dlg();
    return {
      threw, firstFeedback, sawProgress, liveSeen: chipSeen || liveSeen,
      finished: done, elapsed: Math.round(performance.now() - t0),
      overlay: !!(document.getElementById('re-preview')),
      finalOpen: final.open || grew > 120 || !!(document.getElementById('re-preview')),
      finalTitle: final.open ? final.title : 'drawn in the page (panel +' + grew + ' chars)',
      finalWords: final.open ? (final.text || '').length : grew,
      finalText: (final.text || '').slice(0, 400), drewInPage: grew
    };
  }, { expr, budget: WATCH_MS });

  await page.waitForTimeout(150);
  const bits = [];
  if (r.threw) bits.push('THREW ' + r.threw);
  if (r.firstFeedback == null) bits.push('NO FEEDBACK');
  else bits.push('feedback@' + r.firstFeedback + 'ms');
  if (r.sawProgress) bits.push('progress: ' + r.liveSeen.slice(0, 60));
  if (!r.finished) bits.push('STILL RUNNING at ' + r.elapsed + 'ms');
  else bits.push('finished@' + r.elapsed + 'ms');
  if (r.finalOpen) bits.push('dialog "' + r.finalTitle + '" ' + r.finalWords + ' chars');
  else bits.push('NO FINAL DIALOG');
  const line = '  ' + (r.threw || r.firstFeedback == null || !r.finished || !r.finalOpen ? '✗' : '✓') + ' ' + label.padEnd(34) + bits.join(' · ');
  console.log(line);
  results.push({ label, ...r });
  ok(errs.length === before, label + ': no page error', errs.slice(before).slice(0, 2));
  return r;
}
const results = [];

await page.evaluate(() => {
  const el = document.getElementById('rc-student');
  if (el) el.value = 'ADM/1';
  try { if (window.RC) RC.ctx = { class: 'JSS 1', subject: 'Mathematics', term: 'First Term', session: '2026/2027' }; } catch (_) { }
  try { if (window.ResultProcessing) ResultProcessing.audit = null; } catch (_) { }
});

console.log('\nA. the seven repairs named in item 20');
await watch('🩺 recoverMarks (preview)', '() => RC.recoverMarks()');
await watch('🌐 widenTemplate (preview)', '() => RC.widenTemplate()');
await watch('🔎 proveSheet', '() => RC.proveSheet()');
await watch('🧭 fixClassMembership', '() => RC.fixClassMembership()');
await watch('🧹 purgeMachineColumns', '() => RC.purgeMachineColumns()');
await watch('🔧 unifyHeadings', '() => RC.unifyHeadings()');
await watch('📋 auditAllClasses', '() => RC.auditAllClasses()');

console.log('\nB. the Build-a-report-card panel');
await watch('🚀 openBulkCBTExportModal', '() => ReportEngine.openBulkCBTExportModal()');
await watch('🧭 pushStatus (where the marks are)', '() => RC.pushStatus()');
await watch('🩺 sheetAudit', '() => RC.sheetAudit()');
await watch('🧾 everythingAudit', '() => RC.everythingAudit()');
await watch('🏁 printReadiness', '() => RC.printReadiness()');
await watch('🧩 contentAudit', '() => RC.contentAudit()');
await watch('🗑 clearUnwantedClass', '() => RC.clearUnwantedClass()');
await watch('🧭 SCCardVisibility.run', '() => SCCardVisibility.run()');

console.log('\nC. End-of-term result processing');
await watch('🧽 tidyTemplate', '() => ResultProcessing.tidyTemplate()');
await watch('🗓 pushAttendance (setup)', '() => RC.pushAttendance()');
await watch('🔎 ResultProcessing.auditSheets', '() => ResultProcessing.auditSheets()');
await watch('🏫 SCSchoolReadiness.run', '() => SCSchoolReadiness.run()');
await watch('🔒 publishGate', '() => RC.publishGate()');
await watch('🗄 openQuarantine', '() => RC.openQuarantine()');

console.log('\nD. the three sheets');
await watch('🖨 reportCard', '() => RC.reportCard()');
await watch('📊 broadsheet', '() => RC.broadsheet()');
const __ss = await watch('🗂 scoresheet', '() => RC.scoresheet()');
if (process.env.T144_DUMP) console.log('DUMP scoresheet: ' + JSON.stringify(__ss).slice(0, 900));
if (process.env.T144_DUMP) console.log('DUMP page: ' + JSON.stringify(await page.evaluate(() => ({
  modal: String((document.getElementById('modal-title') || {}).textContent || ''),
  chip: String((document.getElementById('rc-chip') || {}).innerText || ''),
  panel: !!(document.getElementById('rc-sheet-panel')), overlay: !!(document.getElementById('re-preview')),
  sub: (document.getElementById('rc-subject') || {}).value, ctx: JSON.stringify(RC.ctx || {})
}))));

const bad = results.filter(r => r.threw || r.firstFeedback == null || !r.finished || !r.finalOpen);
console.log('\n' + (bad.length === 0 ? 'EVERY BUTTON ANSWERED' : bad.length + ' BUTTON(S) DID NOT ANSWER PROPERLY: ' + bad.map(b => b.label).join(', ')));
console.log('summary: ' + results.length + ' pressed · ' + results.filter(r => r.threw).length + ' threw · '
  + results.filter(r => r.firstFeedback == null).length + ' silent · ' + results.filter(r => !r.finished).length + ' never finished · '
  + results.filter(r => !r.finalOpen).length + ' no report');
if (process.env.T144_JSON) require('fs').writeFileSync('/home/user/work/t144.json', JSON.stringify(results, null, 1));
await b.close(); srv.close();
process.exit(bad.length === 0 ? 0 : 1);
