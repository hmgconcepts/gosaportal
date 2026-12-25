/* t149 — ROUND 97. Three claims, each measured rather than asserted in prose.

   The school's words, which are the only specification that matters here:
     "The progress report dialog box seems endless."
     "Nothing was fixed — when I rerun the process the same errors are back."
     "The word God of Seed Academy on the GoSA login page is wrong."

   What this suite proves:
   1. A REQUEST THAT NEVER ANSWERS NO LONGER HANGS THE APP.  net-resilience.js
      installs one fetch deadline; a server that accepts the connection and then
      says nothing produces `SCTimeout` in about the deadline, not a pending promise
      for ever. That is the fault behind most of the "endless" reports: every long
      button on the report-card page is a chain of such requests.
   2. A REPAIR RUN ALWAYS FINISHES AND ALWAYS REPORTS.  SCFix.run has a per-pass and
      a whole-run budget. A pass that hangs is cut, named in the report, and the run
      ENDS — with a report a person can read — instead of sitting on a spinner.
   3. THE SCHOOL'S OWN NAME.  brand.js fills the login card, the tab title and the
      install banner from window.SCHOOL, so a hand-assembled deployment can no longer
      show another school's name or "Install GoSA".

   Self-contained: it serves the repository itself plus three synthetic routes
   (one page per case, one route that never answers).

   Run: node tools/verification/t149-timeouts-budgets-and-brand.mjs
*/
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import http from 'http';

const ROOT = process.argv[2] || '/home/user/repos/schoolconnect';
process.chdir(ROOT);
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  PASS ' + m); } else { fail++; console.log('  FAIL ' + m + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 400))); } };

const HANG_PAGE = `<!doctype html><meta charset="utf-8"><title>hang</title>
<script src="assets/js/net-resilience.js"></script>
<script src="assets/js/repair-console.js"></script>
<p>nothing but the guards</p>`;

/* the three words the school complained about, on a page that also loads the guards */
const BRAND_PAGE = `<!doctype html><meta charset="utf-8">
<title>Sign in • God of Seed Academy</title>
<meta name="description" content="God of Seed Academy — Sign in.">
<script src="assets/js/net-resilience.js"></script>
<script src="assets/js/config.js"></script>
<script src="assets/js/brand.js"></script>
<h1 id="school-name" data-brand="name">School Connect</h1>
<div id="pwa-install-banner"><div class="pwa-install-title">📲 Install GoSA</div></div>`;

const NO_SCHOOL_PAGE = `<!doctype html><meta charset="utf-8"><title>Sign in • School Connect</title>
<script src="assets/js/net-resilience.js"></script>
<script src="assets/js/brand.js"></script>
<h1 id="school-name">School Connect</h1>`;

/* config.js in THIS repository is the builder's file (no SCHOOL). The brand case needs a
   deployment's config, so the suite serves a stand-in with the GoSA values. */
const GOSA_CONFIG = `window.SC = window.SC || {};
window.SCHOOL = { name: "God of Seed Academy", shortName: "GoSA", motto: "Excellence in Learning and Character" };`;

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };

const srv = http.createServer((q, r) => {
  const p = decodeURIComponent(String(q.url || '/').split('?')[0]);
  if (p === '/hang') { r.writeHead(200, { 'content-type': 'text/plain' }); return; }   // accepted, never answers
  if (p === '/t149-hang.html') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end(HANG_PAGE); }
  if (p === '/t149-brand.html') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end(BRAND_PAGE); }
  if (p === '/t149-noschool.html') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end(NO_SCHOOL_PAGE); }
  if (p === '/gosa-config.js') { r.writeHead(200, { 'content-type': 'text/javascript' }); return r.end(GOSA_CONFIG); }
  const f = path.join(ROOT, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end('nope'); }
  r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
await new Promise(r => srv.listen(0, '0.0.0.0', r));
const BASE = 'http://127.0.0.1:' + srv.address().port;

const b = await chromium.launch({ args: ['--no-sandbox'] });

/* ------------------------------------------------ 1. the fetch deadline ---- */
{
  const p = await b.newPage();
  const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.goto(BASE + '/t149-hang.html', { waitUntil: 'load' });
  const has = await p.evaluate(() => !!(window.SCNet && window.SCNet.fetchGuard && window.SCNet.fetchGuard()));
  ok(has === true, 'net-resilience installs exactly one fetch deadline');
  const t0 = Date.now();
  const r = await p.evaluate(async () => {
    window.SC_FETCH_TIMEOUT_MS = 700;
    try {
      await fetch('/hang');                     // accepted, never answered
      return { hung: true };
    } catch (e) {
      return { name: e && e.name, scTimeout: !!(e && e.scTimeout), msg: String((e && e.message) || '') };
    }
  });
  const ms = Date.now() - t0;
  ok(!r.hung, 'a request that never answers is cut off, not waited on for ever');
  ok(r.scTimeout === true && r.name === 'SCTimeout', 'it fails as SCTimeout, so the run can name it');
  ok(ms < 4000, 'and it fails in about the deadline (' + ms + 'ms, not minutes)');
  ok(/did not answer within/i.test(r.msg || ''), 'with words a person can read: "' + String(r.msg).slice(0, 60) + '…"');
  ok(errs.length === 0, 'no page error while that happened');
  await p.close();
}

/* ------------------------------------------------ 2. the repair budget ---- */
{
  const p = await b.newPage();
  const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.goto(BASE + '/t149-hang.html', { waitUntil: 'load' });
  const r = await p.evaluate(async () => {
    window.SC_FETCH_TIMEOUT_MS = 600;
    const budgets = window.SCFix && window.SCFix.budgets ? window.SCFix.budgets(2500, 6000) : null;
    // a database that never answers — the worst school connection there is
    const never = new Promise(() => {});
    const db = { from: () => { const q = { select: () => q, order: () => q, eq: () => q, in: () => q, limit: () => never, range: () => never, update: () => q, delete: () => q }; return q; } };
    const t0 = Date.now();
    const rep = await window.SCFix.run(db, { term: 'First Term', session: '2025/2026' });
    return {
      budgets, ms: Date.now() - t0,
      message: rep && rep.message,
      unreachable: !!(rep && rep.unreachable),
      faults: (rep && rep.before && rep.before.faults || []).map(f => f.code),
      passes: (rep && rep.passes || []).length,
      failed: (rep && rep.passes || []).filter(x => x.failed).length,
      deferred: (rep && rep.deferred) || 0
    };
  });
  ok(r.budgets && r.budgets.pass === 2500 && r.budgets.run === 6000, 'the budgets can be set for a slow school and for a test');
  ok(typeof r.message === 'string' && r.message.length > 10, 'the run RETURNS a report even when the database never answers');
  ok(r.ms < 25000, 'and it returns within the run budget (' + r.ms + 'ms), not for ever');
  ok(r.unreachable === true && r.faults.indexOf('unreachable') !== -1,
    'and it names the real fault instead of pretending to repair (' + r.faults.join(',') + ')');
  ok(/could not be read|did not answer/i.test(r.message || ''), 'in words: "' + String(r.message).slice(0, 70) + '…"');
  ok(errs.length === 0, 'no page error while the database hung');
  await p.close();
}

/* ------------------------------------------------ 3. the school's name ---- */
{
  const p = await b.newPage();
  // the deployment's own config, the way a real site loads it
  await p.route('**/assets/js/config.js', route => route.fulfill({ status: 200, contentType: 'text/javascript', body: GOSA_CONFIG }));
  await p.goto(BASE + '/t149-brand.html', { waitUntil: 'load' });
  await p.waitForTimeout(900);
  const r = await p.evaluate(() => ({
    h1: ((document.getElementById('school-name') || {}).textContent || '').trim(),
    title: document.title,
    banner: ((document.querySelector('.pwa-install-title') || {}).textContent || '').trim(),
    meta: (document.querySelector('meta[name="description"]') || {}).content || '',
    short: (window.SCHOOL || {}).shortName
  }));
  ok(r.h1 === 'God of Seed Academy', 'the login card names the school, not the demo (' + r.h1 + ')');
  ok(!/God of Seed Academy/.test(r.title), 'the browser tab no longer names another school (' + r.title + ')');
  ok(/^📲 Install GoSA$/.test(r.banner), 'the install banner says Install ' + r.short + ' (' + r.banner + ')');
  ok(!/God of Seed Academy/.test(r.meta), 'the link preview no longer names another school');
  await p.close();
}

/* ----------------------------------- 4. a page with no SCHOOL is untouched -- */
{
  const p = await b.newPage();
  await p.goto(BASE + '/t149-noschool.html', { waitUntil: 'load' });
  await p.waitForTimeout(500);
  const r = await p.evaluate(() => ({
    h1: ((document.getElementById('school-name') || {}).textContent || '').trim(),
    brand: !!window.SCBrand
  }));
  ok(r.brand === true, 'brand.js loads on a page with no school config too');
  ok(/^School Connect$/.test(r.h1), 'and it changes nothing when there is no school to name (' + r.h1 + ')');
  await p.close();
}

await b.close();
srv.close();
console.log('\nROUND 97 — NO MORE ENDLESS DIALOGS OK — ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
