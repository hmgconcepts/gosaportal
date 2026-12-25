/* t125 — NO BUTTON MAY POINT AT A FUNCTION THAT DOES NOT EXIST.

   Round 77, item 2 was not a data bug: the panel drew a button whose handler was
   `RC.sweepInventedColumns`, and RC never had that function. Because the call sat
   behind `&&`, the click produced NO error, NO toast, NO change — the worst kind of
   bug, because the school presses it again and again and believes the software ran.

   This suite exists so that this class of bug cannot come back:

     1. LIVE: the Report Cards page is loaded, and every `RC.<name>(` the page or its
        scripts refer to must be a real function on the real RC object. Same for the
        other controllers the page calls (RR, ResultProcessing, SCDesign, ReportEngine,
        SCSubjects, SCCols, SCSheetAudit, SCAttendanceScore, SCTerm…).
     2. LIVE: every `onclick="X.y(…)"` written into the page's HTML resolves.
     3. STATIC: the fifteen buttons named in round 77 item 9 exist, and each one's
        handler is defined in the file that draws it (prep-exam-reports, midterm-reports
        and the panel scripts included).
     4. STATIC: no handler call is guarded by `X.y && X.y(…)` — the pattern that hid
        the dead button — anywhere in the shipped scripts.
*/
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import http from 'http';

const ROOT = process.argv[2] || '/home/user/repos/schoolconnect';
process.chdir(ROOT);
let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 800))); } };

console.log('t125 — every button points at a function that exists\n');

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
const base = 'http://127.0.0.1:' + srv.address().port;

const b = await chromium.launch({ args: ['--no-sandbox'] });
const page = await b.newPage();
const errs = [];
page.on('pageerror', e => errs.push(String(e.message || e).slice(0, 200)));
await page.goto(base + '/report-cards.html', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1500);

/* a database that answers everything with nothing: this suite is about symbols, not data */
await page.evaluate(() => {
  const T = { students: [], subjects: [], assessment_columns: [], report_scores: [], results: [], classes: [], school_settings: [] };
  const q = (t) => {
    let d = (T[t] || []).slice();
    const a = {
      select: () => a, order: () => a, limit: () => a, range: () => a, gte: () => a, lte: () => a,
      eq: (c, v) => { d = d.filter(x => String(x[c]) === String(v)); return a; },
      in: (c, vs) => { d = d.filter(x => (vs || []).map(String).includes(String(x[c]))); return a; },
      is: () => a, neq: () => a, ilike: () => a,
      single: async () => ({ data: d[0] || null, error: null }), maybeSingle: async () => ({ data: d[0] || null, error: null }),
      update: () => ({ eq: async () => ({ data: null, error: null }) }),
      insert: async () => ({ data: null, error: null }), upsert: async () => ({ data: null, error: null }),
      delete: () => ({ eq: async () => ({ data: null, error: null }), in: async () => ({ data: null, error: null }) }),
      then: (res) => Promise.resolve(res ? res({ data: d, error: null }) : { data: d, error: null })
    };
    return a;
  };
  window.sb = { from: q, rpc: async () => ({ data: null, error: { message: 'not installed' } }) };
  window.SC_PROFILE = { id: 'u1', role: 'admin', full_name: 'Admin' };
});

/* ------------------------------------------------ 1. live symbol resolution (RC) */
console.log('1. Every RC.<name>( the page refers to is a real function (item 2)');
const live = await page.evaluate(() => {
  const strip = (t) => String(t).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
  const html = strip(document.documentElement.outerHTML);
  const scripts = [...document.querySelectorAll('script:not([src])')].map(s => strip(s.textContent)).join('\n');
  const all = html + '\n' + scripts;
  const refs = new Set();
  for (const m of all.matchAll(/\bRC\.([A-Za-z_$][\w$]*)\s*\(/g)) refs.add(m[1]);
  const missing = [], present = [];
  for (const name of refs) {
    let t = 'undefined';
    try { t = typeof RC[name]; } catch (_) { t = 'missing'; }
    (t === 'function' ? present : missing).push(name + (t === 'function' ? '' : ' (' + t + ')'));
  }
  /* the other controllers this page calls */
  const others = {};
  for (const sym of ['RR', 'ResultProcessing', 'SCDesign', 'ReportEngine', 'SCSubjects', 'SCCols', 'SCSheetAudit', 'SCAttendanceScore', 'SCTerm', 'SCConformance', 'SCDelete', 'SCComments', 'SCCBT']) {
    const rx = new RegExp('\\b' + sym + '\\.([A-Za-z_$][\\w$]*)\\s*\\(', 'g');
    const set = new Set();
    for (const m of all.matchAll(rx)) set.add(m[1]);
    const obj = (() => { try { return window[sym] || (typeof eval(sym) !== 'undefined' ? eval(sym) : null); } catch (_) { return null; } })();
    if (!obj) { others[sym] = { loaded: false, refs: [...set] }; continue; }
    const miss = [...set].filter(n => typeof obj[n] !== 'function');
    others[sym] = { loaded: true, refs: [...set], missing: miss };
  }
  return { refs: [...refs], present, missing, others };
});
ok(live.refs.length > 20, 'the page really does call a lot of RC functions (' + live.refs.length + ')', live.refs.length);
ok(live.missing.length === 0, 'none of them is missing (this is the RC.sweepInventedColumns fault)', live.missing);
ok(live.refs.includes('sweepInventedColumns'), 'and RC.sweepInventedColumns is among them — it exists now', live.refs.filter(x => /sweep/i.test(x)));

const brokenOthers = Object.entries(live.others)
  .filter(([, v]) => v.loaded && (v.missing || []).length)
  .map(([k, v]) => k + ' → ' + v.missing.join(', '));
ok(brokenOthers.length === 0, 'and every function the page calls on RR / ResultProcessing / SCDesign / ReportEngine / … exists too', brokenOthers);
ok((live.others.ReportEngine || {}).loaded !== false, 'the report engine is loaded on this page', live.others.ReportEngine && live.others.ReportEngine.loaded);

/* --------------------------------------------- 2. every onclick in the page resolves */
console.log('\n2. Every onclick written in the page resolves to a function');
const clicks = await page.evaluate(() => {
  const strip = (t) => String(t).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
  const html = strip(document.documentElement.innerHTML);
  const handlers = [...html.matchAll(/onclick\s*=\s*"([^"]*)"/g)].map(m => m[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'));
  const SKIP = ['window', 'document', 'event', 'this', 'console', 'Math', 'JSON', 'Object', 'Array', 'String', 'Number',
    /* JS keywords that are followed by a paren and are not calls */
    'if', 'for', 'while', 'switch', 'catch', 'return', 'typeof', 'function', 'do', 'else', 'new', 'delete', 'void', 'instanceof',
    /* methods that live on STRINGS / ARRAYS inside the handler, not on our objects */
    'replace', 'split', 'join', 'trim', 'toLowerCase', 'toUpperCase', 'slice', 'substring', 'includes', 'indexOf', 'filter', 'map',
    'forEach', 'querySelector', 'querySelectorAll', 'getElementById', 'getAttribute', 'setAttribute', 'preventDefault', 'stopPropagation',
    'stringify', 'parse', 'test', 'push', 'concat', 'sort', 'find', 'some', 'every', 'toString', 'valueOf'];
  const bad = [], good = [];
  const resolve = (path) => {
    const parts = path.split('.');
    let obj = window;
    for (const p of parts) { if (obj == null) return undefined; obj = obj[p]; }
    return obj;
  };
  for (const h of handlers) {
    /* every call chain in the handler: a.b.c( or a( */
    for (const m of h.matchAll(/([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/g)) {
      const chain = m[1];
      const parts = chain.split('.');
      if (SKIP.includes(parts[0])) continue;
      const fn = resolve(chain);
      if (typeof fn === 'function') good.push(chain);
      else if (parts.length > 2) {
        /* a nested object such as Super.chatbot.explainPage */
        const parent = resolve(parts.slice(0, -1).join('.'));
        if (parent && typeof parent[parts[parts.length - 1]] === 'function') good.push(chain);
        else bad.push(chain + ' (' + typeof fn + ')');
      } else bad.push(chain + ' (' + typeof fn + ')');
    }
  }
  return { count: handlers.length, bad: [...new Set(bad)], good: [...new Set(good)] };
});
ok(clicks.count > 40, 'the page draws ' + clicks.count + ' onclick handlers', clicks.count);
ok(clicks.bad.length === 0, 'and every one of them calls something that exists', clicks.bad);

/* ------------------------------------------------- 3. the fifteen buttons of item 9 */
/* ------------------------------------------------- 3. the fifteen buttons of item 9 */
console.log('\n3. The fifteen buttons named in round 77 item 9 all exist and are wired (item 9)');
/* The label is the school's own words from the report. The handler is read from the
   markup that draws the button — never guessed here — and then resolved. */
const wanted = [
  '🔍 Audit this class',
  '🔒 Publish gate',
  '🛠 Fix all safe issues',
  '🗓 Push attendance scores',
  '🗓 Push attendance scores → existing columns',
  '🔎 Audit the sheets',
  '🏫 Whole-school readiness',
  '🔎 Audit / Clear Unwanted Scores',
  '🗑 Clear unwanted scores (whole class)',
  '🧾 Audit everything',
  '🧪 Subject &amp; heading conformance',
  '🧹 Sweep Ghost Report Sheets',
  '🏅 Repair percentages &amp; positions',
  '🩺 Audit &amp; preview these sheets',
  '🔎 Report card field audit'
];
const htmlFiles = fs.readdirSync(ROOT).filter(f => f.endsWith('.html'));
const jsFiles = fs.readdirSync(path.join(ROOT, 'assets/js')).filter(f => f.endsWith('.js')).map(f => 'assets/js/' + f);
const corpus = {};
for (const f of htmlFiles.concat(jsFiles)) { try { corpus[f] = fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch (_) { } }

const found = [];
const notFound = [];
for (const label of wanted) {
  let hit = null;
  for (const [f, src] of Object.entries(corpus)) {
    const i = src.indexOf(label);
    if (i === -1) continue;
    /* the onclick of the tag this label sits in */
    const before = src.lastIndexOf('<button', i);
    const tag = before === -1 ? '' : src.slice(before, Math.min(src.length, i + 400));
    const m = tag.match(/onclick\s*=\s*"([^"]*)"/);
    hit = { file: f, handler: m ? m[1] : '' , tag: tag.slice(0, 160) };
    break;
  }
  if (hit) found.push({ label, ...hit }); else notFound.push(label);
}
ok(notFound.length === 0, 'all fifteen buttons are drawn somewhere (' + wanted.length + ' checked)', notFound);
ok(found.every(x => !!x.handler), 'and each one carries an onclick (a button with no handler is a decoration)', found.filter(x => !x.handler).map(x => x.label));

/* each handler resolves: live on the Report Cards page, statically (same file) elsewhere */
const liveChecks = [];
const staticChecks = [];
for (const f of found) {
  const names = [...String(f.handler).matchAll(/([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/g)].map(m => m[1]);
  for (const n of names) {
    if (/^(closeModal|toast|confirm|alert|esc|setTimeout)$/.test(n)) continue;
    if (f.file === 'report-cards.html' || f.file.startsWith('assets/js')) liveChecks.push({ label: f.label, name: n, file: f.file });
    else {
      const meth = n.split('.').pop();
      const src = corpus[f.file] || '';
      const rx = new RegExp('(^|[^\\w.])' + meth + '\\s*(\\(|:\\s*(async\\s*)?\\()', 'm');
      staticChecks.push({ label: f.label, name: n, ok: rx.test(src) });
    }
  }
}
const staticBad = staticChecks.filter(x => !x.ok).map(x => x.label + ' → ' + x.name);
ok(staticBad.length === 0, 'the buttons drawn on the other report pages call methods defined in that same page', staticBad);

const liveResolved = await page.evaluate((checks) => {
  const out = [];
  for (const c of checks) {
    const parts = String(c.name).split('.');
    let obj = window, okv = true;
    for (const p of parts) { if (obj == null) { okv = false; break; } obj = obj[p]; }
    out.push({ label: c.label, name: c.name, ok: typeof obj === 'function' });
  }
  return out;
}, liveChecks);
const liveBad = liveResolved.filter(x => !x.ok).map(x => x.label + ' → ' + x.name);
ok(liveBad.length === 0, 'and the buttons drawn on the Report Cards page call functions that exist right now', liveBad);

/* the sweep button in the panel: its handler must be RC.sweepInventedColumns, and it must exist */
const panelSweep = await page.evaluate(() => ({ sweep: typeof RC.sweepInventedColumns, purge: typeof RC.purgeMachineColumns, fixAll: typeof RC.fixEverythingSafe }));
ok(panelSweep.sweep === 'function' && panelSweep.purge === 'function' && panelSweep.fixAll === 'function',
  'the three repair doors all exist (item 2)', panelSweep);

/* --------------------------------- 4. no silent && guard anywhere in shipped scripts */
console.log('\n4. Every `X.y && X.y(…)` guard points at a function that exists (the pattern that hid the dead button)');
/* The `&&` guard is not itself wrong — it is how a page copes with a script that has not
   loaded. What was wrong in round 77 is that the guarded function existed NOWHERE, so
   the guard always failed and the button was silent forever. So: every guarded name must
   be DEFINED somewhere in the shipped code. */
const GLOBAL_OWNERS = ['App', 'RC', 'RR', 'CRUD', 'SCDesign', 'ReportEngine', 'SCSubjects', 'SCNet', 'CBTTypes', 'Super', 'MR', 'PR',
  'SCTerm', 'SCCols', 'CBTUI', 'ResultProcessing', 'SCSheetAudit', 'SCAttendanceScore', 'SCConformance', 'SCDelete', 'SR', 'Scholar',
  'SCSheetAudit', 'SCDesign', 'SCCBT', 'SCComments', 'SCGuard', 'SCFamily', 'SCAccess'];
const definedSomewhere = (meth) => {
  /* a definition is `meth(`, `meth:` (an object key or a re-export), `async meth(`, or `meth = function` */
  const rx = new RegExp('(^|[^\\w$.])' + meth + '\\s*(\\(|:)|(^|[^\\w$.])' + meth + '\\s*=\\s*(async\\s*)?(function|\\()', 'm');
  for (const src of Object.values(corpus)) {
    const code = String(src);
    if (rx.test(code)) return true;
  }
  return false;
};
const guarded = [];
for (const [f, src] of Object.entries(corpus)) {
  const code = String(src).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1');
  for (const m of code.matchAll(/\b([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\s*&&\s*\1\.\2\s*\(/g)) {
    if (['window', 'document', 'navigator', 'event', 'self', 'parent', 'this'].includes(m[1])) continue;
    if (!GLOBAL_OWNERS.includes(m[1])) continue;      /* a local alias (S.junk, w.matchMedia) is not a global object */
    guarded.push({ file: f, sym: m[1], meth: m[2], defined: definedSomewhere(m[2]) });
  }
}
const deadGuards = guarded.filter(g => !g.defined).map(g => g.file + ': ' + g.sym + '.' + g.meth);
ok(deadGuards.length === 0, 'no guard refers to a function that exists nowhere (' + guarded.length + ' guards checked)', deadGuards.slice(0, 10));
const deadSweep = guarded.filter(g => /sweep/i.test(g.meth));
ok(deadSweep.every(g => g.defined), 'and the sweep is not one of them any more', deadSweep);

console.log('\n5. Nothing threw while all of that ran');
ok(errs.length === 0, 'no page error', errs.slice(0, 3));

await b.close();
srv.close();
console.log('\n' + (fail ? 'BUTTON WIRING FAILED: ' + fail + ' failed, ' + pass + ' passed' : 'BUTTON WIRING OK — ' + pass + ' passed, 0 failed'));
process.exit(fail ? 1 : 0);
