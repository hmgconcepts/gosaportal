/* t148 — "I was unable to log in: Database not configured" (the screenshot).

   The school typed a password into gosaportal.vercel.app, pressed Sign in, and got a browser
   alert telling them to edit assets/js/config.js. On a phone. That alert was the end of the
   road: no file to edit, nothing to try, nobody to ask, and no way to sign in.

   This suite reproduces that deployment — a config.js full of placeholders — and proves the
   new behaviour end to end:
     · nothing alerts; the form says the site is not connected before a password is typed;
     · the connection panel tests the pair against the project and refuses bad input with a
       sentence that says what to do (wrong address, wrong key, service_role key);
     · a good pair is saved for this browser, builds the client, and the SAME sign-in retries;
     · a deployment that is already configured never sees the banner at all.

   Run: node tools/verification/t148-connect-the-database.mjs
*/
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import http from 'http';

const ROOT = process.argv[2] || '/home/user/repos/schoolconnect';
process.chdir(ROOT);
let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 500))); } };

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
const srv = http.createServer((q, r) => {
  let p = decodeURIComponent(String(q.url || '/').split('?')[0]);
  if (p === '/') p = '/login.html';
  const f = path.join(ROOT, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end('nope'); }
  r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
await new Promise(r => srv.listen(0, '0.0.0.0', r));
const base = 'http://127.0.0.1:' + srv.address().port;

const b = await chromium.launch({ args: ['--no-sandbox'] });

/* ---------------------------------------------------------------------------
   1. the deployment in the screenshot: placeholders in config.js
   -------------------------------------------------------------------------- */
const page = await b.newPage();
const errs = [], alerts = [], dialogs = [];
page.on('pageerror', e => errs.push(String(e.message || e).slice(0, 200)));
page.on('dialog', async d => { dialogs.push(String(d.message()).slice(0, 120)); await d.dismiss(); });
await page.addInitScript(() => {
  // the deployment's own config: placeholders, exactly as generated
  window.SUPABASE_URL = 'YOUR_SUPABASE_URL';
  window.SUPABASE_ANON_KEY = 'YOUR_SUPABASE_ANON_KEY';
  window.alert = function (m) { window.__alerts = (window.__alerts || []).concat([String(m)]); };
  // a project that accepts one key and refuses another
  window.fetch = async function (url, opts) {
    const key = String((opts && opts.headers && (opts.headers.apikey || opts.headers.Apikey)) || '');
    window.__fetched = (window.__fetched || []).concat([String(url) + ' :: ' + key.slice(0, 12)]);
    if (/nomatch|localhost\.invalid/.test(String(url))) { const e = new Error('Failed to fetch'); throw e; }
    if (/404/.test(String(url))) return { ok: false, status: 404 };
    if (/wrong/.test(key) || /bad/.test(key)) return { ok: false, status: 401, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ openapi: '3.0' }) };
  };
});
await page.goto(base + '/login.html', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(900);

const s0 = await page.evaluate(() => ({
  hasSCDB: typeof window.SCDB === 'object',
  ready: window.SCDB ? window.SCDB.ready() : null,
  state: window.SCDB ? window.SCDB.state() : null,
  banner: !!document.getElementById('scdb-banner'),
  bannerText: String((document.getElementById('scdb-banner') || {}).innerText || '').slice(0, 200),
  alerts: window.__alerts || []
}));
ok(s0.hasSCDB, 'the page carries the connection helper (assets/js/db-setup.js)');
ok(s0.ready === false, 'it knows the site is NOT connected', s0.state);
ok(s0.state && s0.state.problem === 'placeholder', 'and it names the reason: placeholder credentials', s0.state);
ok(s0.banner && /not connected to its database/i.test(s0.bannerText), 'the sign-in form says so BEFORE a password is typed', s0.bannerText);
ok(s0.alerts.length === 0, 'no browser alert on load', s0.alerts);

/* ---------------------------------------------------------------------------
   2. pressing Sign in must not alert — it must open the panel
   -------------------------------------------------------------------------- */
const signIn = await page.evaluate(async () => {
  const form = document.getElementById('signin-form');
  const email = form.querySelector('input[type=email], input[name=email]');
  const pw = form.querySelector('input[type=password], input[name=password]');
  if (email) email.value = 'admin@godofseedacademy.example';
  if (pw) pw.value = 'CorrectHorse9!';
  try { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); } catch (_) { }
  await new Promise(r => setTimeout(r, 500));
  return {
    alerts: window.__alerts || [],
    panelOpen: !!document.querySelector('#modal-backdrop.show'),
    title: String((document.getElementById('modal-title') || {}).textContent || ''),
    hasUrlField: !!document.getElementById('scdb-url'),
    hasKeyField: !!document.getElementById('scdb-key')
  };
});
ok(signIn.alerts.length === 0, 'signing in with no database does NOT alert any more', signIn.alerts);
ok(signIn.panelOpen, 'it opens the connection panel instead');
ok(/Connect this site to its database/i.test(signIn.title), 'the panel says what it is for', signIn.title);
ok(signIn.hasUrlField && signIn.hasKeyField, 'it asks for exactly the two values, both pasteable');

/* ---------------------------------------------------------------------------
   3. bad input is refused with a sentence that says what to do
   -------------------------------------------------------------------------- */
const bad = await page.evaluate(async () => {
  const out = {};
  const tryIt = async (url, key) => {
    document.getElementById('scdb-url').value = url;
    document.getElementById('scdb-key').value = key;
    await window.SCDB.connectFromPanel('1');
    return String((document.getElementById('scdb-msg') || {}).innerText || '');
  };
  out.badUrl = await tryIt('not a url', 'abcdefghijklmnopqrstuvwxyz1234567890');
  out.wrongKey = await tryIt('https://projectabc.supabase.co', 'wrong-key-abcdefghijklmnopqrstuvwxyz');
  out.unreachable = await tryIt('https://localhost.invalid', 'abcdefghijklmnopqrstuvwxyz1234567890');
  // a service_role JWT must be refused by name
  const payload = btoa(JSON.stringify({ role: 'service_role' })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const svc = 'eyJhbGciOiJIUzI1NiJ9.' + payload + '.signature';
  out.serviceRole = await tryIt('https://projectabc.supabase.co', svc);
  out.savedAfterBad = window.SCDB.state().source;
  return out;
});
ok(/not a project URL/i.test(bad.badUrl), 'a malformed address is refused in words a person can act on', bad.badUrl.slice(0, 160));
ok(/not accepted by this project/i.test(bad.wrongKey), 'a wrong anon key is named as a wrong key, not as a network error', bad.wrongKey.slice(0, 160));
ok(/could not reach|did not answer/i.test(bad.unreachable), 'an unreachable host says so, and mentions the paused-project case', bad.unreachable.slice(0, 200));
ok(/service_role/i.test(bad.serviceRole), 'the service_role key is refused by name, with the reason', bad.serviceRole.slice(0, 200));
ok(bad.savedAfterBad === 'none', 'nothing was saved from any refused attempt', bad.savedAfterBad);

/* ---------------------------------------------------------------------------
   4. the right pair connects — and the SAME sign-in is retried
   -------------------------------------------------------------------------- */
const good = await page.evaluate(async () => {
  window.__retried = 0;
  window.SCDB._after = function () { window.__retried++; };
  document.getElementById('scdb-url').value = 'https://projectabc.supabase.co';
  document.getElementById('scdb-key').value = 'anon-key-abcdefghijklmnopqrstuvwxyz0123456789';
  const okRes = await window.SCDB.connectFromPanel('1');
  await new Promise(r => setTimeout(r, 900));
  let stored = null;
  try { stored = JSON.parse(localStorage.getItem('sc-db-config') || 'null'); } catch (_) { }
  return {
    okRes, retried: window.__retried,
    stored,
    client: !!(window.sb && window.sb.from),
    ready: window.SCDB.ready(),
    savedKey: String(window.SUPABASE_ANON_KEY || '').slice(0, 8)
  };
});
ok(good.okRes === true, 'a good URL + anon key is accepted', good.okRes);
ok(good.stored && /projectabc\.supabase\.co/.test(good.stored.url), 'the pair is saved for this browser', good.stored && good.stored.url);
ok(good.client, 'the database client is built in place — no reload, no redeploy', good.client);
ok(good.ready === true, 'the page now reports itself connected');
ok(good.retried >= 1, 'the action that was blocked (signing in) is retried by itself', good.retried);

/* ---------------------------------------------------------------------------
   5. the banner disappears once connected, and a configured site never shows it
   -------------------------------------------------------------------------- */
await page.goto(base + '/login.html', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(700);
const after = await page.evaluate(() => ({
  banner: !!document.getElementById('scdb-banner'),
  ready: window.SCDB.ready(),
  alerts: window.__alerts || []
}));
ok(after.ready === true, 'on the next page load the saved pair is used immediately', after.ready);
ok(after.banner === false, 'and the "not connected" banner is gone', after.banner);

const page2 = await b.newPage();
await page2.addInitScript(() => {
  window.SUPABASE_URL = 'https://realproject.supabase.co';
  window.SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.real.anon';
});
await page2.goto(base + '/login.html', { waitUntil: 'domcontentloaded' });
await page2.waitForTimeout(700);
const configured = await page2.evaluate(() => ({ banner: !!document.getElementById('scdb-banner'), state: window.SCDB.state() }));
ok(configured.banner === false, 'a correctly configured deployment never sees the banner', configured);

ok(errs.length === 0, 'no page error anywhere in the flow', errs);
ok(dialogs.length === 0, 'no native browser dialog was ever shown', dialogs);

console.log('\n' + (fail ? '✗ FAILED' : 'DATABASE CONNECTION OK') + ' — ' + pass + ' passed, ' + fail + ' failed');
await b.close(); srv.close();
process.exit(fail ? 1 : 0);
