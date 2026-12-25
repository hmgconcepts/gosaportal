/* t147 — THE EXPERT PASS, MADE MECHANICAL: PRESS THE SAFE BUTTONS ON EVERY PAGE.

   t143 opens every page and proves none throws. That is the floor. This suite goes one
   step further: on every page it presses the buttons that only READ — Load, Show,
   Preview, Audit, Check, Open, View, Count, Diagnose — and records every uncaught
   exception. A handler that throws is a pending bug by definition, and it is exactly the
   class of fault the school describes as "I pressed it and nothing happened".

   Nothing destructive is ever pressed: the allowlist is a list of read verbs, and a label
   that contains delete / remove / purge / reset / clear / wipe / publish / push / approve /
   pay / send / merge / fix / repair / apply / save / submit is skipped even when it also
   contains a read verb. The suite runs against a browser with no database, so a read
   button can only fail — never change anything.

   Run: node tools/verification/t147-safe-buttons-on-every-page.mjs
*/
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import http from 'http';

const ROOT = process.argv[2] || '/home/user/repos/schoolconnect';
process.chdir(ROOT);
let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 500))); } };
const BUDGET = Number(process.env.T147_BUDGET || 6);          // buttons per page
const WAIT = Number(process.env.T147_WAIT || 220);            // ms after each press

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

const pages = fs.readdirSync('.').filter(f => f.endsWith('.html')).sort();
const SKIP = new Set(['404.html']);

const READ = /load|refresh|reload|show|preview|audit|check|open|view|count|diagnose|probe|list|details|search|filter|summary|report/i;
const WRITE = /delete|remove|purge|reset|drop|clear|wipe|publish|push|approve|reject|pay|send|email|sms|merge|fix|repair|apply|save|submit|restore|import|create|add\b|generate|print|download|export|logout|sign.?out/i;

const b = await chromium.launch({ args: ['--no-sandbox'] });
let pressed = 0;
const findings = [];

for (const pg of pages) {
  if (SKIP.has(pg)) continue;
  const page = await b.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e.message || e).slice(0, 200)));
  try {
    await page.goto(base + pg, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(250);
    let labels = [];
    try {
      labels = await page.evaluate(({ READ_SRC, WRITE_SRC, budget }) => {
        const READ = new RegExp(READ_SRC, 'i'), WRITE = new RegExp(WRITE_SRC, 'i');
        const out = [];
        document.querySelectorAll('button, a.btn, [role="button"]').forEach((el, i) => {
          const label = String(el.innerText || el.value || el.getAttribute('title') || '').trim().replace(/\s+/g, ' ').slice(0, 60);
          const oc = String(el.getAttribute('onclick') || '');
          const href = String(el.getAttribute('href') || '');
          if (!label) return;
          /* a read verb in the label, OR a handler that takes nothing at all — the
             second form is where "I pressed it and nothing happened" lives, because a
             zero-argument handler is almost always a reader */
          const pureCall = /^[A-Za-z_$][\w$]*(\.[\w$]+)*\(\)\s*;?$/.test(oc.trim());
          if (!(READ.test(label) || pureCall)) return;
          if (WRITE.test(label)) return;
          if (!oc && (!href || href === '#' || href.startsWith('javascript:'))) return;
          if (el.disabled) return;
          el.setAttribute('data-t147', String(out.length));
          out.push(label);
          if (out.length >= budget) return;
        });
        return out;
      }, { READ_SRC: READ.source, WRITE_SRC: WRITE.source, budget: BUDGET });
    } catch (_) { }
    for (let i = 0; i < labels.length; i++) {
      const before = errs.length;
      try {
        await page.evaluate((idx) => {
          const el = document.querySelector('[data-t147="' + idx + '"]');
          if (el) el.click();
        }, i);
      } catch (e) { errs.push('click failed: ' + String(e.message || e).slice(0, 160)); }
      await page.waitForTimeout(WAIT);
      pressed++;
      if (errs.length > before) findings.push({ page: pg, button: labels[i], err: errs.slice(before).slice(0, 2) });
    }
  } catch (e) {
    findings.push({ page: pg, button: '(page open)', err: [String(e.message || e).slice(0, 200)] });
  }
  await page.close();
}
await b.close(); srv.close();

console.log('\nopened ' + (pages.length - SKIP.size) + ' page(s) · pressed ' + pressed + ' read-only button(s)');
if (findings.length) {
  console.log('\nFINDINGS (a handler that throws is a pending bug):');
  findings.slice(0, 40).forEach(f => console.log('  ✗ ' + f.page + ' · "' + f.button + '" — ' + (f.err[0] || '')));
}
ok(pressed >= 40, 'the sweep really pressed buttons across the school', pressed);
ok(findings.length === 0, 'no safe button on any page throws an uncaught exception', findings.slice(0, 6));

console.log('\n' + (fail ? '✗ FAILED' : 'SAFE-BUTTON SWEEP OK') + ' — ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
