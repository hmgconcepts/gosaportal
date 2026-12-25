/* t143 — EVERY PAGE OPENS WITHOUT AN UNCAUGHT ERROR (round 91, items 2 / 14).

   The expert pass the school asked for, made mechanical: open every page in the
   school's own folder in a real browser, let it run, and record every uncaught
   exception. An exception on load is a pending bug by definition — it is the class
   of fault that later shows up as "the button does nothing".

   Deliberately narrow: this suite judges PAGES, not data. A page with no network is
   expected to show "could not load" notices; it is not expected to throw. Each
   page's exceptions are printed with the message and the file that raised them, so
   a failure here is a lead, not a number.

   Run: node tools/verification/t143-pages-clean.mjs
*/
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import http from 'http';

const ROOT = process.argv[2] || '/home/user/repos/schoolconnect';
process.chdir(ROOT);
let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 400))); } };

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
const srv = http.createServer((q, r) => {
  let p = decodeURIComponent(String(q.url || '/').split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = path.join(ROOT, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end('nope'); }
  r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
await new Promise(r => srv.listen(0, '0.0.0.0', r));
const base = 'http://127.0.0.1:' + srv.address().port + '/';

/* pages that need a signed-in account, a camera, a printer dialog or a huge download
   are still opened — the only thing skipped is the developer tools page, which is
   not a page a school user ever opens */
const SKIP = new Set(['404.html']);
const pages = fs.readdirSync(ROOT).filter(f => f.endsWith('.html') && !SKIP.has(f)).sort();

const b = await chromium.launch({ args: ['--no-sandbox'] });
console.log('\nopening ' + pages.length + ' page(s) — every uncaught exception is a finding\n');
const findings = [];
for (const f of pages) {
  const page = await b.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String((e && e.message) || e).split('\n')[0].slice(0, 220) + ' @ ' + (() => { try { return String(e.stack || '').split('\n')[1].trim().replace(base, '').slice(0, 120); } catch (_) { return ''; } })()));
  try {
    await page.goto(base + f, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForTimeout(650);
  } catch (e) {
    errs.push('did not load: ' + String((e && e.message) || e).slice(0, 160));
  }
  await page.close();
  if (errs.length) { findings.push({ page: f, errs: errs.slice(0, 3) }); console.log('  ✗ ' + f + ' — ' + errs.length + ' exception(s)'); errs.slice(0, 3).forEach(x => console.log('      ' + x)); }
}
ok(pages.length > 100, 'the sweep really opened the whole school (' + pages.length + ' pages)', pages.length);
ok(findings.length === 0, 'no page throws an uncaught exception when it opens', findings.map(x => x.page + ': ' + x.errs[0]).slice(0, 6));

console.log('\n' + (fail === 0 ? 'PAGES OK — ' : 'PAGES HAVE FINDINGS — ') + pass + ' passed, ' + fail + ' failed' + (findings.length ? ', ' + findings.length + ' page(s) with exceptions' : ''));
if (findings.length) fs.writeFileSync('/home/user/work/t143-findings.json', JSON.stringify(findings, null, 1));
await b.close(); srv.close();
process.exit(fail === 0 ? 0 : 1);
