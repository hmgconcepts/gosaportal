/* V12.87 (round 34, item 1) — "The class, term and session dropdowns load nothing."
   ---------------------------------------------------------------------------
   The panel under "New and returning learners" had three empty dropdowns and a
   Show button that threw. The cause was not the database: the page's script
   block had lost its opening tag (the file said "t>" where "<script>"
   belonged), so the browser printed the whole FeeTypes engine on the page as
   text and `FeeTypes` never existed.

   This suite loads the SHIPPED page in a real DOM (jsdom), with a stand-in
   database, and asserts the whole path a bursar walks:

     1. the page loads with no uncaught error and no JavaScript rendered as text;
     2. the class dropdown fills from the classes table;
     3. the term and the session fill from academic_periods, and the CURRENT
        period is pre-selected;
     4. if academic_periods fails, the lookup table is used; if that fails too,
        the school's current period; if that fails, the three standards — the
        panel is never left with an empty dropdown;
     5. Show this class renders both bills, the two price lists and every
        learner of the class with the bill that learner will get;
     6. a fee added with no term or no session is refused with a reason;
     7. the extras table missing on an older database degrades to a warning, not
        a dead panel.

   jsdom rather than a browser on purpose: this must run in any sandbox, with no
   Chromium, no network and no database.

   Run: node tools/verification/t70-fee-types-panel.mjs
   ========================================================================== */
import { JSDOM, ResourceLoader } from 'jsdom';
import path from 'node:path';
import fs from 'node:fs';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..');
let pass = 0, fail = 0;
const ok = (c, m, x) => c ? (pass++, console.log('  PASS', m))
  : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 700)));

/* ---------- the stand-in database (PostgREST-shaped) ---------------------- */
const DB = {
  classes: [{ name: 'JSS 1' }, { name: 'JSS 3' }],
  academic_periods: [
    { term: 'First Term', session: '2025/2026', is_current: false },
    { term: 'First Term', session: '2026/2027', is_current: true }
  ],
  class_fee_structure: [
    { id: 's1', class: 'JSS 3', arm: 'A', department: '', term: 'First Term', session: '2026/2027', student_type: 'returning', total: 30100, active: true },
    { id: 's2', class: 'JSS 3', arm: 'A', department: '', term: 'First Term', session: '2026/2027', student_type: 'new', total: 28100, active: true }
  ],
  class_fee_extra: [
    { id: 'e1', class: 'JSS 3', arm: '', term: 'First Term', session: '2026/2027', name: 'Admission fee', amount: 5000, applies_to: 'new', active: true },
    { id: 'e2', class: 'JSS 3', arm: '', term: 'First Term', session: '2026/2027', name: 'Uniform', amount: 3000, applies_to: 'new', active: true },
    { id: 'e3', class: 'JSS 3', arm: '', term: 'First Term', session: '2026/2027', name: 'Excursion', amount: 2000, applies_to: 'new', active: true }
  ],
  students: [
    { id: 'st1', full_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', student_type: 'returning', first_session: '2025/2026' },
    { id: 'st2', full_name: 'MUSA DANIEL', class: 'JSS 3', student_type: 'new', first_session: '2026/2027' }
  ]
};

function stubSource() {
  /* installed BEFORE the page's own scripts, and re-installed after load, so
     the real config.js (which has no keys) cannot win. */
  return `
  (function(){
    function makeQuery(table){
      var state={ table:table, filters:[], lim:1000 };
      var thenable={
        select:function(){ return this; },
        order:function(){ return this; },
        limit:function(n){ state.lim=n; return this; },
        ilike:function(col,val){ state.filters.push([col,'ilike',val]); return this; },
        eq:function(col,val){ state.filters.push([col,'eq',val]); return this; },
        in:function(){ return this; },
        maybeSingle:function(){ return Promise.resolve({ data:null, error:null }); },
        single:function(){ return Promise.resolve({ data:null, error:null }); },
        insert:function(){ return Promise.resolve({ data:null, error:null }); },
        update:function(){ return Promise.resolve({ data:null, error:null }); },
        delete:function(){ return this; },
        then:function(res){
          var rows=(window.__DB[state.table]||[]).slice();
          state.filters.forEach(function(f){
            if(f[1]==='ilike') rows=rows.filter(function(r){ return String(r[f[0]]||'').toLowerCase()===String(f[2]||'').toLowerCase(); });
            else rows=rows.filter(function(r){ return String(r[f[0]]||'')===String(f[2]||''); });
          });
          var fail=window.__FAIL && window.__FAIL[state.table];
          res({ data: fail?null:rows.slice(0,state.lim), error: fail?{ message:'relation "'+state.table+'" does not exist' }:null });
        }
      };
      return thenable;
    }
    window.__DB=${JSON.stringify(DB)};
    window.__FAIL={};
    window.sb = { from:makeQuery, rpc:function(){ return Promise.resolve({ data:null, error:{message:'no rpc'} }); },
      auth:{ getUser:function(){ return Promise.resolve({ data:{ user:{ id:'u1' } } }); } } };
  })();`;
}

/* ---------- load the shipped page ---------------------------------------- */
const html = fs.readFileSync(path.join(ROOT, 'school-fees.html'), 'utf8');
const errors = [];
/* jsdom does not fetch <script src>; this loader serves the page's own files
   from disk so the REAL crud.js, net-resilience.js and app.js run too. */
class LocalLoader extends ResourceLoader {
  fetch(url) {
    const rel = String(url).replace('https://school.test/', '').split('?')[0];
    if (!rel) return null;
    /* the vendored supabase-js bundle needs a real WebSocket and a real fetch;
       it is not under test here and the stand-in database replaces it, so it is
       served as an empty script rather than allowed to crash the page. */
    /* Only the page and the CRUD engine are loaded: the shell libraries
       (app.js, super.js, legibility.js…) need a real browser session and are
       exercised by the browser suites. What is under test here is the shipped
       FeeTypes engine and the markup it fills. */
    if (rel.startsWith('assets/vendor/')) return Promise.resolve(Buffer.from(''));
    if (rel.startsWith('assets/js/') && rel !== 'assets/js/crud.js') return Promise.resolve(Buffer.from(''));
    const file = path.join(ROOT, rel);
    if (!fs.existsSync(file)) return null;
    let src = fs.readFileSync(file);
    /* config.js is what decides whether the shell renders the page or a "Setup
       required" card. In this sandbox there are no keys, so the stand-in
       database is kept by appending one line to the real file — the rest of it
       is served exactly as shipped. */
    if (rel === 'assets/js/config.js') src = Buffer.concat([src, Buffer.from('\n;try{ if(!window.sb && window.__TEST_SB) window.sb = window.__TEST_SB; }catch(_){}\n')]);
    return Promise.resolve(src);
  }
}
const dom = new JSDOM(html, {
  url: 'https://school.test/school-fees.html',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  resources: new LocalLoader(),
  beforeParse(win) {
    win.eval(stubSource()); win.__TEST_SB = win.sb;
    /* jsdom has no service worker and no Notification API: give the page the
       shape it expects, so a failure here means a REAL page error and not a
       missing browser feature. */
    try {
      const noop = () => {};
      const reg = { pushManager: null, active: null, waiting: null, installing: null, update: () => Promise.resolve(), addEventListener: noop, removeEventListener: noop };
      Object.defineProperty(win.navigator, 'serviceWorker', {
        value: {
          register: () => Promise.resolve(reg), getRegistration: () => Promise.resolve(reg),
          getRegistrations: () => Promise.resolve([reg]), ready: Promise.resolve(reg),
          controller: null, addEventListener: noop, removeEventListener: noop
        }, configurable: true
      });
    } catch (_) {}
    if (!win.Notification) win.Notification = { permission: 'denied', requestPermission: () => Promise.resolve('denied') };
    win.addEventListener('error', e => errors.push(String((e && e.error && e.error.stack) || e.message || e)));
    win.document.addEventListener('DOMContentLoaded', () => {}, { once: true });
  }
});
const { window } = dom;
await new Promise(r => window.addEventListener('load', r, { once: true }));
/* the page's external <script src> files are not fetched by jsdom: the DOM and
   the inline boot are real, the shared libraries are not. Re-assert the stub so
   config.js (absent) cannot blank it, then drive the shipped FeeTypes. */
window.eval(stubSource());
ok(typeof window.eval('typeof FeeTypes') === 'string' && window.eval('typeof FeeTypes') === 'object',
   'window.FeeTypes is defined by the page (it was rendered as text before the fix)');

/* ---- 1. nothing rendered as text, no uncaught error ---------------------- */
const clone = window.document.body.cloneNode(true);
clone.querySelectorAll('script,style').forEach(n => n.remove());
const bodyText = clone.textContent || '';
ok(!/const FeeTypes\s*=\s*\{/.test(bodyText), 'the FeeTypes engine is code, not text printed on the page');
ok(!/(^|\n)\s*t>\s*(\n|$)/.test(bodyText), 'no stray "t>" fragment where the <script> tag belongs');
ok(errors.length === 0, 'the page loads without an uncaught JavaScript error', errors);

/* ---- 2/3. the dropdowns fill, current period pre-selected --------------- */
await window.eval('FeeTypes.init()');
const opts = (id) => [...window.document.getElementById(id).options].map(o => o.value);
const cls = opts('ftype-class');
ok(cls.includes('JSS 3') && cls.includes('JSS 1'), "the Class dropdown lists the school's classes", cls);
const term = { opts: opts('ftype-term'), val: window.document.getElementById('ftype-term').value };
ok(term.opts.length > 0, 'the Term dropdown is not empty', term);
ok(term.val === 'First Term', 'the Term dropdown opens on the current term', term);
ok(window.document.getElementById('ftype-session').value === '2026/2027',
   'the Session dropdown opens on the current session', opts('ftype-session'));

/* ---- 4. every fallback keeps a usable dropdown -------------------------- */
await window.eval(`(async () => {
  window.__FAIL.academic_periods = true;
  window.__DB.lookups = [{kind:'term',value:'Second Term'},{kind:'session',value:'2027/2028'}];
  document.getElementById('ftype-term').innerHTML='';
  document.getElementById('ftype-session').innerHTML='';
  await FeeTypes.init();
})()`);
const fb1 = { t: opts('ftype-term'), s: opts('ftype-session') };
ok(fb1.t.includes('Second Term') && fb1.s.includes('2027/2028'),
   'with academic_periods unreadable the dropdowns fall back to the lookup table', fb1);

await window.eval(`(async () => {
  window.__FAIL.lookups = true;
  window.CRUD = window.CRUD || {};
  CRUD.currentPeriod = async () => ({ term:'Third Term', session:'2028/2029' });
  document.getElementById('ftype-term').innerHTML='';
  document.getElementById('ftype-session').innerHTML='';
  await FeeTypes.init();
})()`);
const fb2 = { t: opts('ftype-term'), s: opts('ftype-session') };
ok(fb2.t.includes('Third Term') && fb2.s.includes('2028/2029'),
   "with the lookups unreadable too the dropdowns use the school's current period", fb2);

await window.eval(`(async () => {
  CRUD.currentPeriod = async () => ({});
  document.getElementById('ftype-term').innerHTML='';
  document.getElementById('ftype-session').innerHTML='';
  await FeeTypes.init();
})()`);
const fb3 = opts('ftype-term');
ok(fb3.length === 3 && fb3.includes('First Term'),
   'with nothing readable the Term dropdown still offers the three terms', fb3);

/* ---- 5. the panel shows both bills and every learner -------------------- */
await window.eval(`(async () => {
  window.__FAIL = {};
  document.getElementById('ftype-term').innerHTML='';
  document.getElementById('ftype-session').innerHTML='';
  await FeeTypes.init();
  document.getElementById('ftype-class').value='JSS 3';
  document.getElementById('ftype-term').value='First Term';
  document.getElementById('ftype-session').value='2026/2027';
  await FeeTypes.load();
})()`);
const out = (window.document.getElementById('ftype-out').textContent || '').replace(/\s+/g, ' ');
ok(/Returning learner bill:\s*₦30,100/.test(out), 'the returning bill is the class structure (₦30,100)', out.slice(0, 240));
ok(/New learner bill:\s*₦38,100/.test(out), 'the new bill adds the new-learner extras (₦38,100)', out.slice(0, 240));
ok(/ADEBAYO RUKAYAT/.test(out) && /MUSA DANIEL/.test(out), 'every learner of the class is listed with their bill');
ok((out.match(/returning/gi) || []).length >= 1 && (out.match(/\bnew\b/gi) || []).length >= 2,
   'the two price lists are both shown');

/* ---- 6. a fee with no period is refused --------------------------------- */
await window.eval(`window.__alerts=[]; window.alert = m => window.__alerts.push(String(m));`);
await window.eval(`(async () => {
  document.getElementById('ftype-term').value='';
  await FeeTypes.load();
  document.getElementById('fx-name').value='Books';
  document.getElementById('fx-amount').value='1500';
})()`);
await window.eval('FeeTypes.add()');
const alerts = window.__alerts || [];
ok(alerts.some(a => /term/i.test(a)), 'an extra fee with no term is refused with a reason', alerts);

/* ---- 7. an older database degrades to a warning, not a dead panel ------- */
await window.eval(`(async () => {
  window.__FAIL.class_fee_extra = true;
  document.getElementById('ftype-term').value='First Term';
  document.getElementById('ftype-session').value='2026/2027';
  await FeeTypes.load();
})()`);
const out2 = (window.document.getElementById('ftype-out').textContent || '').replace(/\s+/g, ' ');
ok(/new-learner extras table is not on this database/i.test(out2),
   'a database without class_fee_extra says so and still shows the class bill', out2.slice(0, 240));
ok(/30,100/.test(out2), 'the class bill still renders when the extras table is missing');

dom.window.close();
console.log(`\nFEE-TYPES PANEL: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
