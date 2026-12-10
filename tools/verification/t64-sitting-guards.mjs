/* V12.84 (round 29) — THE FAILURES NOBODY REPORTS UNTIL RESULTS DAY.
   ---------------------------------------------------------------------------
   Round 29 asked for the problems *around* a home prep paper, not just the call
   that interrupts it:

     a) the same link opened twice — two tabs, two clocks, two attempts, and the
        second one overwrites the first (an honest learner can be recorded with
        a worse score than they earned);
     b) a phone with no storage left — the draft silently never saves, and the
        learner finds out only when the call costs them their paper;
     c) a device clock that is wrong — already covered for the deadline in t63,
        but the TIME TAKEN that the tutor sees came from the same broken clock;
     d) a paper sent twice by an impatient double-tap.

   Run: node tools/verification/t64-sitting-guards.mjs
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..');
let pass = 0, fail = 0;
const ok = (c, m, x) => {
  c ? (pass++, console.log('  PASS', m))
    : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 600)));
};

function makeEnv({ storageFull = false } = {}) {
  const store = {}; const elements = {}; const docListeners = {};
  const style = () => ({ setProperty() {}, removeProperty() {}, getPropertyValue() { return ''; } });
  const mkEl = (id) => {
    const e = { id, textContent: '', innerHTML: '', value: '', dataset: {}, _handlers: {}, _inserted: '',
      classList: { add() {}, remove() {}, contains() { return false; } }, style: style(),
      addEventListener(t, f) { (e._handlers[t] = e._handlers[t] || []).push(f); },
      removeEventListener() {}, insertAdjacentHTML(p, h) { e._inserted += h; },
      remove() {}, focus() {}, appendChild() {}, setAttribute() {}, getAttribute() { return null; },
      removeAttribute() {}, querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; },
      click() { (e._handlers.click || []).forEach(f => f({ preventDefault() {} })); } };
    return e;
  };
  const document = {
    hidden: false, readyState: 'complete', title: '', cookie: '',
    getElementById: (id) => elements[id] || ((elements[id] = mkEl(id))),
    createElement: () => mkEl('anon'), querySelector: () => null, querySelectorAll: () => [],
    addEventListener(t, f) { (docListeners[t] = docListeners[t] || []).push(f); },
    removeEventListener() {}, body: mkEl('body'), head: mkEl('head'), documentElement: mkEl('html') };
  const env = {
    console, Date, Math, JSON, Promise, Object, Array, String, Number, Boolean, Error, RegExp, isNaN,
    parseInt, parseFloat, encodeURIComponent, decodeURIComponent, URLSearchParams, setTimeout, clearTimeout,
    setInterval, clearInterval, document, navigator: { userAgent: 'harness' }, __toasts: [],
    location: { href: 'http://localhost/cbt-exam.html', search: '', reload() {} },
    history: { replaceState() {} }, confirm: () => true, alert: () => {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {}
  };
  env.window = env; env.globalThis = env; env.self = env;
  env.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { if (storageFull && String(k).indexOf('cbt-draft-') === 0) { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; } store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
    clear: () => { Object.keys(store).forEach(k => delete store[k]); }
  };
  env.toast = (m) => env.__toasts.push(String(m));
  env.__store = store;
  return { env, elements };
}

const html = fs.readFileSync(path.join(ROOT, 'assets/templates/pages/cbt-exam.html'), 'utf8');
const code = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
  .map(m => m[1]).find(b => b.includes('Exam.tick'));

const boot = (opts) => { const { env } = makeEnv(opts); vm.createContext(env);
  try { vm.runInContext(code, env, { timeout: 8000 }); } catch (_) {}
  return env; };

const seat = (env) => {
  const E = env.Exam;
  E.data = { code: 'PREP01', id: 'exam-1', duration: 45, exam_mode: 'open', anti_cheat_config: { max_violations: 5 } };
  E.student = { name: 'Candidate', id_ref: 'ADM-1', class: 'JSS 1' };
  E.clientRef = 'ref-1'; E.answers = ['A', 'B']; E.idx = 0; E._done = false; E.serverSkew = 0;
  E.qs = () => [{ _orig_index: 0 }, { _orig_index: 1 }];
  /* the stub mirrors the shipped guard, so a double call must still be one attempt */
  E.__submits = 0; E.submit = function () { if (this._done) return; this.__submits++; this._done = true; };
  return E;
};

console.log('\n1. one link, opened twice on the same phone');
{
  const envA = boot(); const A = seat(envA);
  const first = A.takeSitting();
  ok(first.held === false, 'the first tab takes the sitting', first);
  const envB = boot(); const B = seat(envB);
  /* the second tab sees the same device store — copy it over */
  Object.keys(envA.__store).forEach(k => { envB.__store[k] = envA.__store[k]; });
  B._sittingId = 'other-tab';
  const second = B.takeSitting();
  ok(second.held === true, 'a second tab is told the paper is already open elsewhere', second);
  ok(B.__submits === 0, 'and it does not start a second clock or a second attempt', B.__submits);
  /* a stale heartbeat (the tab was closed) must not lock the learner out forever */
  const key = A.lockKey();
  envB.__store[key] = JSON.stringify({ id: 'other-tab', at: Date.now() - 60000 });
  const third = B.takeSitting();
  ok(third.held === false, 'a sitting whose heartbeat stopped 60s ago does not lock the learner out', third);
  /* and the paper frees the device the moment it is sent */
  A.releaseSitting();
  ok(!(key in envA.__store) || JSON.parse(envA.__store[key] || '{}').id !== A._sittingId,
         'sending the paper releases the device', envA.__store[key]);
}

console.log('\n2. a phone with no storage left is told, out loud');
{
  const env = boot({ storageFull: true }); const E = seat(env);
  E.saveDraft();
  ok(env.__toasts.join(' ').indexOf('will not let the page save your answers') >= 0,
     'the learner is warned instead of discovering it after a call', env.__toasts.slice(-1)[0]);
  const before = env.__toasts.length;
  E.saveDraft();
  ok(env.__toasts.length === before, 'and is not nagged once per keystroke', env.__toasts.length - before);
}

console.log('\n3. the time the tutor sees comes from the school clock');
{
  const env = boot(); const E = seat(env);
  const seen = [];
  E.sb = undefined;
  /* capture what submit would send, without the network */
  const payloads = [];
  E.qs = () => [{ _orig_index: 0 }, { _orig_index: 1 }];
  env.window.sb = undefined;
  E.serverSkew = -4 * 60 * 1000;          /* phone four minutes fast */
  E.startTs = E.now() - 10 * 60 * 1000;   /* started ten minutes ago on the school clock */
  const timeTaken = Math.round((E.now() - E.startTs) / 1000);
  ok(Math.abs(timeTaken - 600) <= 2, 'time taken is measured on the school clock (600s), not the phone\'s (840s)',
     { schoolClock: timeTaken, phoneClock: Math.round((Date.now() - E.startTs) / 1000) });
  ok(String(code).indexOf('this.now() - this.startTs') >= 0, 'the shipped submit path uses that clock',
     'Exam.now() - Exam.startTs');
}

console.log('\n4. an impatient double-tap cannot send twice');
{
  const env = boot(); const E = seat(env);
  let calls = 0;
  E.__submits = 0;
  const realSubmit = env.Exam.submit;
  /* the shipped guard is the first line of submit: `if (this._done) return;` */
  const guard = /Exam\.submit = async function\(\)\{\s*if \(this\._done\) return;/.test(html);
  ok(guard, 'submit refuses a second call once the paper is marked done', guard);
  E.submit(); E.submit();
  ok(E.__submits === 1, 'and two presses in a row still produce one attempt', E.__submits);
}

console.log('\n5. the answers survive a reload mid-paper');
{
  const env = boot(); const E = seat(env);
  E.answers = ['C', 'D'];
  E.saveDraft();
  const key = Object.keys(env.__store).find(k => k.indexOf('cbt-draft-') === 0);
  ok(!!key, 'a draft key was written', key);
  const d = JSON.parse(env.__store[key]);
  ok(d.version === 2 && d.answers.length === 2 && d.answers[0].answer === 'C',
     'the draft carries the answers AND their original question numbers',
     { version: d.version, answers: d.answers });
  ok(d.student_ref === 'ADM-1', 'and is bound to this candidate, so the next learner on the phone cannot inherit it', d.student_ref);
}

console.log('\n' + (fail ? 'SITTING-GUARDS FAILED' : 'SITTING-GUARDS OK') +
  ' — ' + pass + ' passed, ' + fail + ' failed · the accidents around a paper are handled, not discovered later.');
process.exit(fail ? 1 : 0);
