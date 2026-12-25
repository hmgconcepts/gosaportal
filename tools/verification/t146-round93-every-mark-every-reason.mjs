/* t146 — THE ITEMS ROUND 93 FINISHED AFTER THE DELIVERY.

   The report's first four items are the hardest to fake, because each of them is a claim
   about DATA: "every recorded mark", "one template for every class", "prove what the card
   prints", "learners filed in the wrong class". A screen can look right and be wrong.

   So this suite does not read the screen. It opens the real page, hands it a real
   (in-memory) school built to contain the exact faults, presses the button, and then
   reads the DATABASE to see whether the claim is true — and, for each repair, whether the
   same question asked a second time answers "nothing left".

   Run: node tools/verification/t146-round93-every-mark-every-reason.mjs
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
const base = 'http://127.0.0.1:' + srv.address().port;

const b = await chromium.launch({ args: ['--no-sandbox'] });
const page = await b.newPage();
const errs = [];
page.on('pageerror', e => errs.push(String(e.message || e).slice(0, 240)));
await page.goto(base + '/report-cards.html', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(900);

/* ---------------------------------------------------------------------------
   a school small enough to read, with the faults the report names
   -------------------------------------------------------------------------- */
await page.evaluate(() => {
  let n = 0; const id = () => 'id' + (++n);
  window.__db = {
    students: [
      { id: 'st1', full_name: 'Ada Obi', admission_no: 'ADM/1', class: 'JSS 1', status: 'active' },
      { id: 'st2', full_name: 'Bola Ade', admission_no: 'ADM/2', class: 'JSS 2', status: 'active' }
    ],
    assessment_columns: [
      { id: 'c1', name: 'C/A 1', max_mark: 10, class: '', subject: 'Mathematics', term: 'First Term', session: '2026/2027', position: 0 },
      { id: 'c2', name: 'C/A 1', max_mark: 10, class: 'JSS 1', subject: 'Mathematics', term: 'First Term', session: '2026/2027', position: 0 }
    ],
    // Ada is in JSS 1, but this mark says JSS 2 -> misfiled. It lives in `results`.
    results: [
      { id: 'r1', student_id: 'st1', student_name: 'Ada Obi', admission_no: 'ADM/1', class: 'JSS 2', subject: 'Mathematics', term: 'First Term', session: '2026/2027', total: 55 }
    ],
    report_scores: [
      { id: 's1', column_id: 'c1', student_id: 'st1', student_id_ref: 'ADM/1', student_name: 'Ada Obi', class: 'JSS 1', subject: 'Mathematics', term: 'First Term', session: '2026/2027', score: 7 },
      { id: 's2', column_id: 'c1', student_id: 'st2', student_id_ref: 'ADM/2', student_name: 'Bola Ade', class: 'JSS 2', subject: 'Mathematics', term: 'First Term', session: '2026/2027', score: 99 }
    ],
    score_quarantine: [], classes: [{ name: 'JSS 1' }, { name: 'JSS 2' }], academic_periods: [], school_settings: [{ id: 1 }]
  };
  const match = (row, q) => q.every(([k, op, v]) => op === 'eq' ? String(row[k] == null ? '' : row[k]) === String(v) : (op === 'in' ? (v || []).map(String).includes(String(row[k])) : true));
  const mk = (t) => {
    const st = { q: [], mode: 'select', patch: null };
    const api = {
      select() { st.mode = 'select'; return api; },
      insert(rows) { (rows || []).forEach(r => window.__db[t].push(Object.assign({ id: id() }, r))); return Promise.resolve({ data: rows, error: null }); },
      update(p) { st.mode = 'update'; st.patch = p; return api; },
      delete() { st.mode = 'delete'; return api; },
      eq(k, v) { st.q.push([k, 'eq', v]); return api; },
      in(k, v) { st.q.push([k, 'in', v]); return api; },
      order() { return api; }, limit() { return api; }, range() { return api; }, single() { return api; }, maybeSingle() { return api; },
      then(res) {
        const tbl = window.__db[t] || (window.__db[t] = []);
        if (st.mode === 'update') { const hit = tbl.filter(r => match(r, st.q)); hit.forEach(r => Object.assign(r, st.patch)); return res({ data: hit, error: null, count: hit.length }); }
        if (st.mode === 'delete') { window.__db[t] = tbl.filter(r => !match(r, st.q)); return res({ data: [], error: null }); }
        const rows = tbl.filter(r => match(r, st.q)).map(r => Object.assign({}, r));
        return res({ data: rows, error: null, count: rows.length });
      }
    };
    return api;
  };
  window.sb = { from: mk, rpc: async () => ({ data: { ok: true }, error: null }) };
  window.SCTerm = { periodEq: (a, c) => String(a.term) === String(c.term) && String(a.session) === String(c.session), classEq: (a, c) => String(a || '').trim().toLowerCase() === String(c || '').trim().toLowerCase() };
  ['rc-class', 'rc-term', 'rc-session', 'rc-subject', 'rc-student'].forEach((i, k) => {
    if (!document.getElementById(i)) { const el = document.createElement(k === 4 ? 'input' : 'select'); el.id = i; document.body.appendChild(el); }
  });
  const fill = (i, v, sel) => { const el = document.getElementById(i); el.innerHTML = v.map(x => '<option value="' + x + '">' + x + '</option>').join(''); el.value = sel; };
  fill('rc-class', ['JSS 1', 'JSS 2'], 'JSS 1'); fill('rc-term', ['First Term'], 'First Term'); fill('rc-session', ['2026/2027'], '2026/2027'); fill('rc-subject', ['Mathematics'], 'Mathematics');
  RC._role = 'admin'; RC._roleNow = () => 'admin'; RC._isAdminNow = () => true;
  RC.ctx = { class: 'JSS 1', subject: 'Mathematics', term: 'First Term', session: '2026/2027' };
  RC.load = async () => { };
});

/* ================== item 4: every table, and a proof ================== */
const t4 = await page.evaluate(async () => {
  const seen = [];
  const origEnd = RC._run.bind(RC);
  RC._run = (t, s) => { const r = origEnd(t, s); const oe = r.end.bind(r); r.end = (a, c, d) => { seen.push(String(a)); return oe(a, c, d); }; return r; };
  let threw = '';
  try { await RC.fixClassMembership(); } catch (e) { threw = String(e.message || e); }
  const report = seen.join(' ');
  // and the repair itself
  let refileThrew = '', refileReport = '';
  const seen2 = []; RC._run = (t, s) => { const r = origEnd(t, s); const oe = r.end.bind(r); r.end = (a, c, d) => { seen2.push(String(a)); return oe(a, c, d); }; return r; };
  try { await RC.doRefile(); } catch (e) { refileThrew = String(e.message || e); }
  refileReport = seen2.join(' ');
  RC._run = origEnd;
  return {
    threw, report, refileThrew, refileReport,
    misfiled: (RC._refile || []).length,
    fromResults: (RC._refile || []).filter(r => r._table === 'results').length,
    resultsClass: (window.__db.results[0] || {}).class,
    scoresClass: (window.__db.report_scores[0] || {}).class
  };
});
ok(t4.threw === '', 'item 4: the scan does not throw', t4.threw);
ok(t4.fromResults >= 1, 'item 4: it reads the school\'s own record, not just the report table', { misfiled: t4.misfiled, fromResults: t4.fromResults });
ok(/results/.test(t4.report), 'item 4: the report names the table each mis-filed mark lives in', t4.report.slice(0, 300));
ok(t4.refileThrew === '', 'item 4: the repair does not throw', t4.refileThrew);
ok(t4.resultsClass === 'JSS 1', 'item 4: the mis-filed row in `results` was moved to the learner\'s real class', t4.resultsClass);
ok(/Verified|still under the wrong class|fresh read/i.test(t4.refileReport), 'item 4: the repair proves itself with a fresh read', t4.refileReport.slice(-400));

/* ================== item 1: recovery verifies itself ================== */
const t1 = await page.evaluate(async () => {
  const calls = [];
  const real = window.SCRepair;
  window.SCRepair = {
    roleLabel: (r) => String(r || ''),
    recoverLegacy: async (db, opts) => {
      calls.push(!!opts.dryRun);
      return { placed: opts.dryRun ? 0 : 3, bySource: { results: 2, report_scores: 1 }, byBand: {}, byClass: {}, createdHeadings: [], unresolved: [], message: 'Recovered 3 mark(s).' };
    }
  };
  const seen = [];
  const origOpen = window.openModal;
  /* this screen reports in a dialog (the run panel is its progress), so the dialog is
     what the school reads — that is what must carry the proof */
  window.openModal = (t, h, f) => { seen.push(String(t) + ' ' + String(h)); return origOpen ? origOpen(t, h, f) : null; };
  let threw = '';
  try { await RC.recoverMarks(true); } catch (e) { threw = String(e.message || e); }
  window.openModal = origOpen;
  window.SCRepair = real;
  return { threw, calls, report: seen.join(' '), verify: RC._recoverVerify };
});
ok(t1.threw === '', 'item 1: the recovery does not throw', t1.threw);
ok(t1.calls.filter(Boolean).length >= 1, 'item 1: it verifies with a fresh dry read after it writes', t1.calls);
ok(t1.verify && t1.verify.left === 0, 'item 1: the verification says how many marks are left', t1.verify);
ok(/Verified: a fresh read/i.test(t1.report), 'item 1: the report states the proof, not a claim', t1.report.match(/Verified[^<]{0,120}/i) || t1.report.slice(0, 200));

/* ================== item 2: widen, then verify ================== */
const t2 = await page.evaluate(async () => {
  const real = window.SCRepair; const calls = [];
  window.SCRepair = Object.assign({}, real, {
    makeSchoolWide: async (db, opts) => { calls.push(!!opts.dryRun); return { plan: { widen: opts.dryRun ? [] : [{ name: 'C/A 1', max_mark: 10, from: ['JSS 1'] }], merge: [] }, message: 'one heading made school-wide' }; }
  });
  let threw = '';
  try { await RC.widenTemplate(true); } catch (e) { threw = String(e.message || e); }
  window.SCRepair = real;
  return { threw, calls, verify: RC._widenVerify };
});
ok(t2.threw === '', 'item 2: making the template school-wide does not throw', t2.threw);
ok(t2.calls.filter(Boolean).length === 1, 'item 2: after applying it reads the template AGAIN to prove it', t2.calls);
ok(t2.verify === 0, 'item 2: the proof is a number — 0 headings left class-scoped', t2.verify);

/* ================== item 3: the verdict on the card ================== */
const t3 = await page.evaluate(async () => {
  const real = window.ReportEngine.loadAssessmentRows;
  window.ReportEngine.loadAssessmentRows = async () => ({
    rows: [
      { full_name: 'Ada Obi', _assessmentCells: [{ name: 'C/A 1', max_mark: 10, present: true, value: 14 }] },
      { full_name: 'Bola Ade', _assessmentCells: [{ name: 'C/A 1', max_mark: 10, present: false }] }
    ],
    diagnostics: { fetched: 2, droppedPeriod: 0 }, legacyFill: 0
  });
  const seen = [];
  const origEnd = RC._run.bind(RC);
  RC._run = (t, s) => { const r = origEnd(t, s); const oe = r.end.bind(r); r.end = (a, c, d) => { seen.push(String(a)); return oe(a, c, d); }; return r; };
  let threw = '';
  try { await RC.proveSheet(); } catch (e) { threw = String(e.message || e); }
  RC._run = origEnd;
  window.ReportEngine.loadAssessmentRows = real;
  return { threw, report: seen.join(' ') };
});
ok(t3.threw === '', 'item 3: the proof does not throw', t3.threw);
ok(/have no mark at all/i.test(t3.report), 'item 3: it names the learners the card will print empty', t3.report.match(/[0-9]+ learner\(s\) have no mark at all/) || '');
ok(/above the heading|maximum/i.test(t3.report), 'item 3: it names a mark above its maximum — the card bug that looks like "wrong figures"', t3.report.match(/mark\(s\) are above[^<]{0,80}/) || '');

/* ================== items 21 / 23 / 28: the promise, in the source ================== */
const src = await page.evaluate(() => ({
  rp: String(window.ResultProcessing ? window.ResultProcessing.tidyTemplate : ''),
  rd: String(window.ResultProcessing ? window.ResultProcessing.applyTidy : ''),
  mg: String(window.ResultProcessing ? window.ResultProcessing.mergeDuplicates : ''),
  att: String(RC.pushAttendanceRun)
}));
ok(src.rp.length > 0 && /_run\(/.test(src.rp), 'item 21: 🧽 Tidy the template runs with a clock', src.rp.length);
ok(/Verified by a second read|_tidyVerify|_tidy\(true\)/.test(src.rd), 'item 21: after writing it reads the template back', src.rd.slice(0, 80));
ok(/Verified by a second read|_tidy\(true\)/.test(src.mg), 'item 28: the merge proves itself with a second read', src.mg.length);
ok(/of '\s*\+\s*classes\.length|chip\.step|_chip\(/.test(src.att), 'item 23: the bulk attendance push shows per-class progress', src.att.length);

ok(errs.length === 0, 'no page error during any of it', errs);

console.log('\n' + (fail ? '✗ FAILED' : 'ROUND 93 (cont.) — EVERY MARK, EVERY REASON OK') + ' — ' + pass + ' passed, ' + fail + ' failed');
await b.close(); srv.close();
process.exit(fail ? 1 : 0);
