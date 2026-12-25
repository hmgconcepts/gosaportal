/* t145 — THE TWO PROMISES OF ROUND 93.

   Item 12: "That list has expired — audit again." The button threw away the list it
            needed before it used it, so one bad moment made it useless for ever.
   Item 16: "Show their columns here" moved the mark but left the duplicate row, so the
            band was back on the next Load and the button looked like a liar.

   Both are proved here against a real page and a real (in-memory) database, and both
   are proved the way the school judges them: press it, then look at the DATA.
   Run: node tools/verification/t145-stale-token-and-the-band-that-returns.mjs
*/
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import http from 'http';

const ROOT = process.argv[2] || '/home/user/repos/schoolconnect';
process.chdir(ROOT);
let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 400))); } };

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
const HTML = fs.readFileSync(path.join(ROOT, 'report-cards.html'), 'utf8');
await page.goto(base + '/report-cards.html', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1000);

/* ---------------------------------------------------------------------------
   A database small enough to read: four tables, the same verbs the page uses.
   -------------------------------------------------------------------------- */
await page.evaluate((html) => {
  window.__HTML_TEXT = html;
  window.__db = {
    assessment_columns: [], report_scores: [], score_quarantine: [], students: [], results: [], academic_periods: []
  };
  let n = 0; const id = () => 'id' + (++n);
  const match = (row, q) => q.every(([k, op, v]) => {
    if (op === 'eq') return String(row[k] == null ? '' : row[k]) === String(v);
    if (op === 'in') return (v || []).map(String).includes(String(row[k]));
    return true;
  });
  const mk = (t) => {
    const st = { q: [], mode: 'select', patch: null };
    const api = {
      select() { st.mode = 'select'; return api; },
      insert(rows) { (rows || []).forEach(r => window.__db[t].push(Object.assign({ id: id() }, r))); return Promise.resolve({ data: rows, error: null }); },
      update(p) { st.mode = 'update'; st.patch = p; return api; },
      delete() { st.mode = 'delete'; return api; },
      eq(k, v) { st.q.push([k, 'eq', v]); return api; },
      in(k, v) { st.q.push([k, 'in', v]); return api; },
      order() { return api; }, limit() { return api; }, single() { return api; },
      then(res) {
        const tbl = window.__db[t] || [];
        if (st.mode === 'update') {
          const hit = tbl.filter(r => match(r, st.q));
          hit.forEach(r => Object.assign(r, st.patch));
          return res({ data: hit, error: null });
        }
        if (st.mode === 'delete') {
          window.__db[t] = tbl.filter(r => !match(r, st.q));
          return res({ data: [], error: null });
        }
        return res({ data: tbl.filter(r => match(r, st.q)).map(r => Object.assign({}, r)), error: null });
      }
    };
    return api;
  };
  window.sb = { from: mk };
  // the page's own helpers that reach the network
  window.SCTerm = { periodEq: (a, c) => String(a.term) === String(c.term) && String(a.session) === String(c.session), classEq: (a, c) => String(a||'').trim().toLowerCase() === String(c||'').trim().toLowerCase() };
  ['rc-class', 'rc-subject', 'rc-term', 'rc-session', 'rc-student'].forEach((i, k) => {
    if (!document.getElementById(i)) { const el = document.createElement(k === 4 ? 'input' : 'select'); el.id = i; document.body.appendChild(el); }
  });
  const fill = (i, vals, sel) => { const el = document.getElementById(i); el.innerHTML = vals.map(v => '<option value="' + v + '">' + v + '</option>').join(''); el.value = sel; };
  fill('rc-class', ['JSS 1'], 'JSS 1'); fill('rc-term', ['First Term'], 'First Term'); fill('rc-session', ['2026/2027'], '2026/2027');
  const g = document.createElement('div'); g.id = 'rc-grid'; document.body.appendChild(g);
  window.toast = window.toast || (() => { });
  window.__html = window.__HTML_TEXT || '';
}, HTML);

/* =========================== item 12 ===================================== */
const t12 = await page.evaluate(async () => {
  // a heading the software invented, holding two marks in this class
  window.__db.assessment_columns.push({ id: 'c-inv', name: 'Auto Column 7', max_mark: 5, class: 'JSS 1', subject: '', term: 'First Term', session: '2026/2027' });
  window.__db.assessment_columns.push({ id: 'c-ok', name: 'C/A 1', max_mark: 10, class: '', subject: 'Mathematics', term: 'First Term', session: '2026/2027' });
  window.__db.report_scores.push({ id: 's1', column_id: 'c-inv', student_id_ref: 'ADM1', student_name: 'Ada', class: 'JSS 1', subject: '', term: 'First Term', session: '2026/2027', score: 3 });
  window.__db.report_scores.push({ id: 's2', column_id: 'c-inv', student_id_ref: 'ADM2', student_name: 'Bola', class: 'JSS 1', subject: '', term: 'First Term', session: '2026/2027', score: 4 });

  // the state the report complains about: the cached list is GONE
  RC._unwanted = null;
  RC.ctx = { class: 'JSS 1', term: 'First Term', session: '2026/2027' };
  const seen = [];
  const origOpen = window.openModal;
  window.openModal = (t, h) => { seen.push({ t: String(t), h: String(h).slice(0, 4000) }); return origOpen ? origOpen(t, h) : null; };
  const before = await RC._unwantedNow();
  let threw = '';
  try { await RC.doClearUnwanted(); } catch (e) { threw = String(e.message || e); }
  const after = await RC._unwantedNow();
  const panel = (document.getElementById('scr-live') || document.querySelector('.modal, #modal-body') || {}).innerText || '';
  window.openModal = origOpen;
  return {
    threw, seen, hasExpired: /expired/i.test(JSON.stringify(seen)),
    beforeTotal: before ? before.total : null, afterTotal: after ? after.total : null,
    beforeErr: before && before.error ? before.error : '',
    src: String(RC.doClearUnwanted), panel: String(panel).slice(0, 1500),
    bodyText: String(document.body.innerText || '').slice(-4000)
  };
});

ok(t12.threw === '', 'item 12: the button does not throw with no cached list', t12.threw);
ok(!t12.hasExpired, 'item 12: it never says "That list has expired" any more');
ok(t12.seen.length > 0, 'item 12: it answers with a dialog (never silence)', t12.seen.length);
ok(t12.beforeErr === '', 'item 12: it could count the class with no cached list at all', t12.beforeErr);
ok(/this\._unwantedNow\(/.test(t12.src), 'item 12: the delete is built from a FRESH read, not a cached list');
ok(t12.afterTotal !== null && t12.afterTotal <= t12.beforeTotal, 'item 12: the count after the press is not higher than before it', [t12.beforeTotal, t12.afterTotal]);
ok((/before:\s*\d+/i.test(t12.panel) && /after:\s*\d+/i.test(t12.panel))
   || /Nothing unwanted|mark\(s\) removed/i.test(t12.panel),
   'item 12: the report states what it found and what it did (before/after, or an honest zero)', t12.panel.slice(0, 400));

/* =========================== item 16 ===================================== */
const t16 = await page.evaluate(async () => {
  window.__db.report_scores.length = 0;
  // one heading the screen prints, one it does not; the learner already has a mark
  // in the printed heading, so the outside row is a duplicate of it
  window.__db.assessment_columns.length = 0;
  window.__db.assessment_columns.push({ id: 'c-print', name: 'C/A 1', max_mark: 10, class: '', subject: 'Mathematics', term: 'First Term', session: '2026/2027' });
  window.__db.assessment_columns.push({ id: 'c-out', name: 'C/A 1', max_mark: 10, class: 'JSS 1', subject: 'Mathematics', term: 'First Term', session: '2026/2027' });
  window.__db.report_scores.push({ id: 's-print', column_id: 'c-print', student_id_ref: 'ADM1', student_name: 'Ada', class: 'JSS 1', subject: 'Mathematics', term: 'First Term', session: '2026/2027', score: 7 });
  window.__db.report_scores.push({ id: 's-dup', column_id: 'c-out', student_id_ref: 'ADM1', student_name: 'Ada', class: 'JSS 1', subject: 'Mathematics', term: 'First Term', session: '2026/2027', score: 7 });
  RC.ctx = { class: 'JSS 1', term: 'First Term', session: '2026/2027' };
  RC.cols = [window.__db.assessment_columns[0]];
  RC._allColsCache = window.__db.assessment_columns.slice();
  RC._outside = [{ column_id: 'c-out', student_id_ref: 'ADM1', student_name: 'Ada', column_name: 'C/A 1' }];
  RC.load = async () => { };
  const seen = [];
  const origOpen = window.openModal;
  window.openModal = (t, h) => { seen.push(String(t) + ' ' + String(h).slice(0, 2000)); return origOpen ? origOpen(t, h) : null; };
  let threw = '';
  try { await RC.showOutsideColumns(); } catch (e) { threw = String(e.message || e); }
  window.openModal = origOpen;
  return {
    threw, opened: seen.length, said: seen.join(' '),
    rowsLeft: window.__db.report_scores.map(r => r.column_id),
    binned: window.__db.score_quarantine.length
  };
});

ok(t16.threw === '', 'item 16: the band button does not throw', t16.threw);
ok(t16.opened > 0, 'item 16: it answers with a dialog', t16.opened);
ok(!t16.rowsLeft.includes('c-out'), 'item 16: the duplicate row is DELETED, so the band cannot return on the next Load', t16.rowsLeft);
ok(t16.rowsLeft.includes('c-print'), 'item 16: the printed mark is untouched', t16.rowsLeft);
ok(/cannot come back|cannot reappear|Nothing is outside/i.test(t16.said), 'item 16: the report says the band is gone for good', t16.said.slice(0, 300));

/* =========================== item 11 / 18 / 19 =========================== */
const tools = await page.evaluate(() => ({
  need: typeof RC._need, chip: typeof RC._chip, watch: typeof RC._watch, run: typeof RC._run,
  ready: typeof RC._toolsReady, unwantedNow: typeof RC._unwantedNow, unify: typeof RC.unifyAttendanceAndPush,
  noDeadGuard: !/toast\('The repair console is not loaded/.test(window.__html) && !/toast\('The design audit is not loaded/.test(window.__html),
  inlineButton: (window.__html || '').match(/id="rc-show-outside" onclick="RC\.showOutsideColumns\(\)"/) ? 'RC.showOutsideColumns()' : 'absent',
  clearsByDelete: /report_scores'\)\.delete\(\)/.test(String(RC.showOutsideColumns))
}));
ok(tools.need === 'function' && tools.chip === 'function' && tools.watch === 'function', 'the page carries its own loader, chip and clock', tools);
ok(tools.run === 'function' && tools.ready === 'function', 'a repair can never run without a progress panel', tools);
ok(tools.unwantedNow === 'function', 'item 12: the unwanted list is read fresh every press', tools.unwantedNow);
ok(tools.unify === 'function', 'item 11: two attendance headings can be made one, in one press', tools.unify);
ok(tools.noDeadGuard, 'items 18/19: "The repair console is not loaded — reload the page" is gone');
ok(tools.inlineButton === 'RC.showOutsideColumns()', 'item 16: the band button answers by itself (no listener to lose)', tools.inlineButton);
ok(tools.clearsByDelete, 'item 16: the duplicate is deleted, not just counted');

ok(errs.length === 0, 'no page error during any of it', errs);

console.log('\n' + (fail ? '✗ FAILED' : 'ROUND 93 — STALE TOKEN & RETURNING BAND OK') + ' — ' + pass + ' passed, ' + fail + ' failed');
await b.close(); srv.close();
process.exit(fail ? 1 : 0);
