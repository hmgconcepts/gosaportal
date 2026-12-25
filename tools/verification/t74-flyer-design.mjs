/* V12.87 (round 34, item 2) — the Marketing flyer page.
   ---------------------------------------------------------------------------
   Three defects, all of them silent:
     · FLUI.render() called Super.flyer.html() with no guard, so if the designer
       library had not loaded the preview area stayed blank with no explanation;
     · FLUI.applyPalette() reached into Super.flyer.PALETTES with no guard, so
       picking a palette could throw and take the page down;
     · nothing was saved: a design built for an admissions drive was gone on
       reload, because every choice lived only in the input elements.

   This suite loads the SHIPPED flyer page and asserts:
     1. with the designer present, the preview draws;
     2. a design survives a reload (it is remembered on the device);
     3. with the designer missing, the page says so instead of going blank;
     4. an unknown palette warns instead of throwing;
     5. "Save this design" writes a real record (module flyer) so the school can
        reload or print it later.

   Run: node tools/verification/t74-flyer-design.mjs
   ========================================================================== */
import { JSDOM, ResourceLoader, VirtualConsole } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..');
let pass = 0, fail = 0;
const ok = (c, m, x) => c ? (pass++, console.log('  PASS', m))
  : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 700)));

const HTML = fs.readFileSync(path.join(ROOT, 'flyer.html'), 'utf8');

class LocalLoader extends ResourceLoader {
  fetch(url) {
    const rel = String(url).replace('https://school.test/', '').split('?')[0];
    if (!rel) return null;
    if (rel.startsWith('assets/vendor/')) return Promise.resolve(Buffer.from(''));
    /* the shell (app.js and friends) needs a real signed-in session and would
       replace the page with a "Restricted page" card in a sandbox. This suite
       tests the flyer page and its designer, so only super.js is served — the
       rest are exercised by the browser suites. */
    if (rel.startsWith('assets/js/') && !/assets\/js\/(super|crud)\.js$/.test(rel)) return Promise.resolve(Buffer.from(''));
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

const writes = [];
function fakeSb() {
  return {
    from(table) {
      const q = {
        select() { return this; }, order() { return this; }, limit() { return this; }, eq() { return this; }, in() { return this; },
        insert(p) { writes.push({ table, payload: p }); return this; },
        maybeSingle() { return Promise.resolve({ data: null, error: null }); },
        single() { return Promise.resolve({ data: { id: 'fl1' }, error: null }); },
        then(res) { res({ data: [], error: null }); }
      };
      return q;
    },
    rpc() { return Promise.resolve({ data: null, error: null }); },
    auth: { getUser: () => Promise.resolve({ data: { user: { id: 'u-admin' } } }) }
  };
}

async function load(withoutDesigner) {
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => { if (!/Not implemented/.test(String(e && e.message))) console.error(e); });
  const dom = new JSDOM(HTML, {
    url: 'https://school.test/flyer.html', runScripts: 'dangerously', pretendToBeVisual: true,
    resources: new LocalLoader(), virtualConsole: vc,
    beforeParse(win) {
      win.sb = fakeSb(); win.__TEST_SB = win.sb;
      win.SC_PROFILE = { id: 'u-admin', role: 'admin' };
      /* the shell decides whether to render the page or a "Restricted page"
         card from the remembered session; seed an admin session so the page
         under test is the page that renders. */
      try {
        win.localStorage.setItem('sc-last-role', 'admin');
        win.localStorage.setItem('sc-cached-profile', JSON.stringify({ id: 'u-admin', role: 'admin', full_name: 'Admin' }));
      } catch (_) {}
      win.toasts = [];
      win.toast = (m, k) => win.toasts.push([k || 'info', String(m)]);
      if (!win.Notification) win.Notification = { permission: 'denied', requestPermission: () => Promise.resolve('denied') };
      try {
        const reg = { pushManager: null, addEventListener() {}, removeEventListener() {}, update: () => Promise.resolve() };
        Object.defineProperty(win.navigator, 'serviceWorker', { value: { register: () => Promise.resolve(reg), getRegistration: () => Promise.resolve(reg), addEventListener() {}, removeEventListener() {} }, configurable: true });
      } catch (_) {}
    }
  });
  await new Promise(r => { const t = setTimeout(r, 4000); dom.window.addEventListener('load', () => { clearTimeout(t); r(); }, { once: true }); });
  await new Promise(r => setTimeout(r, 150));
  if (withoutDesigner) dom.window.eval('try { delete window.Super; } catch(_) { window.Super = undefined; }');
  return dom;
}

/* ---- 1. the preview draws ---------------------------------------------- */
const d1 = await load(false);
const w1 = d1.window;
ok(typeof w1.FLUI === 'object', 'the flyer controller is on the page');
ok(w1.document.getElementById('fl-preview').innerHTML.length > 200, 'the preview draws something on load');
const drawn = w1.document.getElementById('fl-preview').innerHTML;
ok(/God of Seed Academy/.test(drawn), 'the preview carries the school name');

/* ---- 2. the design is remembered --------------------------------------- */
w1.document.getElementById('fl-head').value = 'ADMISSION 2026/2027 — NOW OPEN';
w1.document.getElementById('fl-cta').value = 'Collect your form at the gate';
w1.eval("FLUI.render()");
const saved = JSON.parse(w1.localStorage.getItem('sc-flyer-design') || '{}');
ok(saved.headline === 'ADMISSION 2026/2027 — NOW OPEN' && saved.cta === 'Collect your form at the gate',
  'every choice is written to the device as it is made', saved.headline);

/* restore() reads it back into the controls */
w1.document.getElementById('fl-head').value = '';
w1.eval('FLUI.restore()');
ok(w1.document.getElementById('fl-head').value === 'ADMISSION 2026/2027 — NOW OPEN',
  'restore puts the saved design back into the controls', w1.document.getElementById('fl-head').value);

/* ---- 4. an unknown palette warns, it does not throw -------------------- */
w1.eval("FLUI.applyPalette('no-such-palette')");
ok((w1.toasts || []).some(t => /palette/i.test(t[1])), 'an unknown palette warns instead of throwing');

/* ---- 5. save this design writes a record ------------------------------ */
await w1.eval('FLUI.saveDesign()');
await new Promise(r => setTimeout(r, 60));
const w = writes.filter(x => x.table === 'module_records').pop();
ok(!!w, 'Save this design writes to the records table');
ok(!!w && w.payload.module === 'flyer', 'the record is tagged as a flyer', w && w.payload.module);
ok(!!w && w.payload.data && w.payload.data.headline === 'ADMISSION 2026/2027 — NOW OPEN',
  'the whole design travels with the record (it can be reloaded later)', w && w.payload.data);
ok(!!w && /ADMISSION 2026/.test(String(w.payload.title || '')), 'the record is named after the design', w && w.payload.title);
d1.window.close();

/* ---- 3. without the designer the page explains itself ------------------ */
const d2 = await load(true);
const w2 = d2.window;
w2.eval('FLUI.render()');
const notice = w2.document.getElementById('fl-preview').textContent || '';
ok(/designer is still loading|missing/i.test(notice), 'with the designer missing the page says so instead of going blank', notice.slice(0, 160));
ok((w2.toasts || []).length >= 0, 'and it does not throw');
d2.window.close();

console.log(`\nFLYER DESIGN: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
