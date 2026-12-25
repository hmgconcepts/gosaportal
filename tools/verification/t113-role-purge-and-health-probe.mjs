/* t113 — THE LIVE ROLE PROBE (V12.97, complaint items 19 / 20.)

   The last two items were proved only as pure functions: the 🧹 purge plan and the
   🏫 school-readiness sheet were asserted in node, against fixtures, without a
   browser, without a role and without the page that hosts them. That is exactly the
   class of test that passes while the button does nothing.

   This runs the REAL report-cards.html in a REAL Chromium, with the page's own
   modules loaded, and drives it the way a signed-in person does:

   1. As an administrator, the 🧹 button asks the SERVER for a plan and prints it:
      every invented heading, the marks it holds, and the admin heading its marks
      will move into. The button that deletes is offered only when something can move.
   2. It never prints a plan as a success. A refused call is named with the fix.
   3. As a teacher / parent / student, the same press is refused by name — the modal
      never opens, so a non-administrator cannot delete a column.
   4. The 🏫 readiness sheet renders for the school: the verdict, the four buckets
      (done / undone / errors / adjustments) and every class named.
   5. No page error is thrown while any of it runs. */
import { chromium } from 'playwright-core';
import http from 'http'; import fs from 'fs'; import path from 'path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html';
  const f = path.join(ROOT, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end('x'); }
  r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
await new Promise(r => srv.listen(8189, '0.0.0.0', r));

let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 300))); } };

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage();
const errs = [];
page.on('pageerror', e => errs.push('PAGEERROR: ' + (e.message || e)));
page.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE: ' + m.text()); });
await page.goto('http://127.0.0.1:8189/report-cards.html', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);

console.log('t113 — the live role probe: the purge pop-up and the readiness sheet\n');

console.log('1. The page carries the modules this probe drives');
const mods = await page.evaluate(() => ({
  RC: typeof window.RC, RR: typeof window.RR, SR: typeof window.SCSchoolReadiness,
  canon: typeof window.SCCanon, subjects: typeof window.SCSubjects,
  purge: !!(window.RC && window.RC.purgeMachineColumns), doPurge: !!(window.RC && window.RC.doPurgeMachineColumns)
}));
ok(mods.RC === 'object', 'the report-card page is up');
ok(mods.purge && mods.doPurge, 'the 🧹 button and its delete step both exist');
ok(mods.RR === 'object', 'the publish gate is loaded');
ok(mods.SR === 'object', 'the school-readiness module is loaded');
ok(mods.canon === 'object' && mods.subjects === 'object', 'the canon and the subject scope are loaded before the engine');

console.log('\n2. An administrator sees every invented heading, and where its marks go');
const plan = {
  ok: true, headings: [
    { heading: 'CBT / Online Exam', marks: 42, action: 'moved', moved_to: 'CBT EXAM' },
    { heading: 'TOTAL / ACTIVE MAX', marks: 0, action: 'moved', moved_to: 'Paper Exam' },
    { heading: 'NAME.CODE(10)', marks: 3, action: 'kept', reason: 'no admin heading for this role' }
  ]
};
const admin = await page.evaluate(async (plan) => {
  window.SC_PROFILE = { id: 'u-admin', role: 'admin', full_name: 'Admin' };
  window.sb = { rpc: async () => ({ data: plan, error: null }), from: () => ({ select: () => ({ limit: async () => ({ data: [], error: null }) }) }) };
  const calls = [];
  window.sb.rpc = async (fn, args) => { calls.push([fn, args]); return { data: plan, error: null }; };
  window.RC.ctx = { class: 'JSS 2', term: 'First Term', session: '2026/2027' };
  await window.RC.purgeMachineColumns();
  const body = (document.getElementById('modal-body') || {}).innerHTML || '';
  const foot = (document.getElementById('modal-footer') || {}).innerHTML || '';
  return { body: body, foot: foot, calls: calls };
}, plan);
ok(/CBT \/ Online Exam/.test(admin.body), 'the invented heading is named');
ok(/42/.test(admin.body), 'the marks it holds are shown');
ok(/CBT EXAM/.test(admin.body), 'the admin heading its marks will move into is shown');
ok(/no admin heading for this role/.test(admin.body), 'a heading that cannot move says why, by name');
ok(/2 can be cleared/.test(admin.body), 'the count of headings that can be cleared is stated');
ok(/Move the marks and delete 2 heading\(s\)/.test(admin.foot), 'the delete button says exactly what it will do');
ok(admin.calls.some(c => c[0] === 'sc_purge_machine_columns' && c[1] && c[1].p_dry_run === true),
  'the plan was ASKED FOR as a rehearsal — nothing was deleted by looking');

console.log('\n3. A refused check is never dressed as a success');
const refused = await page.evaluate(async () => {
  window.SC_PROFILE = { id: 'u-admin', role: 'admin' };
  window.sb = { rpc: async () => ({ data: null, error: { message: 'function sc_purge_machine_columns does not exist' } }) };
  window.RC.ctx = { class: 'JSS 2', term: 'First Term', session: '2026/2027' };
  await window.RC.purgeMachineColumns();
  return { body: (document.getElementById('modal-body') || {}).innerHTML || '' };
});
ok(/could not run/i.test(refused.body), 'the pop-up says the check could not run');
ok(/complete-schema\.sql/.test(refused.body), 'and names the fix');
ok(!/Nothing to remove/.test(refused.body), 'and never pretends there was nothing to remove');

console.log('\n4. Nothing to remove is said plainly, and offers no delete');
const empty = await page.evaluate(async () => {
  window.SC_PROFILE = { id: 'u-admin', role: 'admin' };
  window.sb = { rpc: async () => ({ data: { ok: true, headings: [] }, error: null }) };
  window.RC.ctx = { class: 'JSS 2', term: 'First Term', session: '2026/2027' };
  await window.RC.purgeMachineColumns();
  return { body: (document.getElementById('modal-body') || {}).innerHTML || '', foot: (document.getElementById('modal-footer') || {}).innerHTML || '' };
});
ok(/Nothing to remove/.test(empty.body), 'the empty answer is a sentence, not silence');
ok(!/Move the marks and delete/.test(empty.foot), 'and no delete button is offered');

console.log('\n5. A teacher, a parent and a student cannot delete a column');
for (const role of ['teacher', 'parent', 'student']) {
  const r = await page.evaluate(async (role) => {
    window.SC_PROFILE = { id: 'u-' + role, role: role };
    let rpcCalled = 0;
    window.sb = { rpc: async () => { rpcCalled++; return { data: { ok: true, headings: [] }, error: null }; } };
    window.RC.ctx = { class: 'JSS 2', term: 'First Term', session: '2026/2027' };
    const before = (document.getElementById('modal-body') || {}).innerHTML || '';
    await window.RC.purgeMachineColumns();
    const after = (document.getElementById('modal-body') || {}).innerHTML || '';
    return { rpcCalled: rpcCalled, changed: before !== after, toast: (document.body.innerText || '').match(/Only an administrator[^\n]*/i) };
  }, role);
  ok(r.rpcCalled === 0, role + ': the server was never asked to delete anything');
  ok(r.changed === false, role + ': no pop-up was opened');
  ok(!!r.toast, role + ': and the refusal is said in words', r.toast);
}

console.log('\n6. The readiness sheet renders the school, not a blank card');
const roll = await page.evaluate(async () => {
  window.SC_PROFILE = { id: 'u-admin', role: 'admin' };
  const rows = {
    classes: [{ name: 'JSS 1', level: 'JSS', class_teacher: 'Mrs Ade' }, { name: 'JSS 2', level: 'JSS', class_teacher: 'Mr Bello' }],
    students: [
      { id: 'a', full_name: 'Ada Obi', class: 'JSS 1', department: 'Science', status: 'active' },
      { id: 'b', full_name: 'Bola Eze', class: 'JSS 2', department: 'Science', status: 'active' }
    ],
    subjects: [{ name: 'Basic Science', level: 'JSS', department: '' }],
    assessment_columns: [], report_scores: [], report_cards: [], school_settings: [], staff: []
  };
  /* the page finishes its own init while this runs, and a late assignment would
     clobber a plain `window.sb = fake`; define it so every read is ours */
  const fake = {
    from: (t) => { const q = { _eq: [], _in: [], _limit: 5000,
      select() { return q; }, order() { return q; }, limit(n) { q._limit = n; return q; },
      eq(k, v) { q._eq.push([k, v]); return q; }, in(k, v) { q._in.push([k, v]); return q; },
      maybeSingle() { return Promise.resolve({ data: (rows[t] || [])[0] || null, error: null }); },
      then(res) { let out = (rows[t] || []).slice(); for (const [k, v] of q._eq) out = out.filter(r => String(r[k]) === String(v)); return Promise.resolve({ data: out.slice(0, q._limit), error: null }).then(res); } };
      return q; },
    rpc: async () => ({ data: null, error: null })
  };
  Object.defineProperty(window, 'sb', { configurable: true, get: () => fake });
  window.SCTerm = { resolve: async () => ({ term: 'First Term', session: '2026/2027' }) };
  const host = document.createElement('div'); host.id = 'sr-host'; document.body.appendChild(host);
  let out = null;
  try { out = await window.SCSchoolReadiness.run(); } catch (e) { return { error: String(e.message || e) }; }
  return { out: out, html: host.innerHTML, headline: out && out.headline, totals: out && out.totals };
});
ok(!roll.error, 'the readiness sheet ran without throwing', roll.error);
ok(!!roll && /RESULTS/.test(String(roll.headline || '')), 'it states a verdict about the whole school', roll && roll.headline);
ok(roll.totals && roll.totals.classes === 2, 'it counted both classes', roll.totals);
ok(/JSS 2/.test(String(roll.html || '')), 'and names a class on the sheet');
['DONE', 'UNDONE', 'ERRORS', 'ADJUSTMENTS'].forEach(b => ok(new RegExp(b, 'i').test(String(roll.html || '')), 'the sheet carries the ' + b + ' bucket'));

console.log('\n7. Nothing threw a page error while all of that ran');
ok(errs.length === 0, 'no page error, no failed console error', errs.slice(0, 4));

console.log('\n' + (fail ? 'ROLE PROBE FAILED: ' : 'ROLE PROBE OK — ') + pass + ' passed, ' + fail + ' failed');
await browser.close(); srv.close();
process.exit(fail ? 1 : 0);
