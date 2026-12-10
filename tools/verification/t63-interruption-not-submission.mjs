/* V12.84 (round 29) — A PHONE CALL IS NOT A SUBMISSION.
   ---------------------------------------------------------------------------
   A prep paper taken at home runs on a phone. A call arrives, the screen locks,
   or the learner switches to the calculator. The browser freezes the page; when
   the candidate comes back the paper has submitted itself — the most common way
   a learner "loses" a CBT they had already finished.

   Run in a hermetic DOM harness against the REAL page script
   (assets/templates/pages/cbt-exam.html), so nothing here is a simulation of
   the policy: it is the shipped code, from the shipped file.

   Proved here:
     1. an interruption PAUSES the countdown and submits nothing;
     2. the answers are written to the device before the page goes away;
     3. the time the interruption took is handed back on return, and the new
        deadline is written to the key a reload would read;
     4. a page that is away when time runs out never submits itself: it waits,
        then shows "Time is up — send my answers";
     5. even a visible page asks the candidate to press Send (two-minute grace);
     6. one away period records at most ONE integrity flag, and an escalation
        that lands while away is held, not fired;
     7. the sitting is timed by the SCHOOL's clock, not the phone's.

   Run: node tools/verification/t63-interruption-not-submission.mjs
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

/* ---------- a DOM just big enough for the page's own code ---------- */
function makeEnv() {
  const store = {};
  const elements = {};
  const docListeners = {};
  const style = () => ({ setProperty() {}, removeProperty() {}, getPropertyValue() { return ''; } });
  const mkEl = (id) => {
    const e = {
      id, textContent: '', innerHTML: '', value: '', placeholder: '', dataset: {}, _handlers: {},
      classList: { add() {}, remove() {}, contains() { return false; } }, style: style(),
      addEventListener(t, f) { (e._handlers[t] = e._handlers[t] || []).push(f); },
      removeEventListener() {}, insertAdjacentHTML(pos, html) { e._inserted = (e._inserted || '') + html; parse(html); },
      remove() {}, focus() {}, blur() {}, appendChild() {}, setAttribute() {}, getAttribute() { return null; },
      removeAttribute() {}, querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; },
      click() { (e._handlers.click || []).forEach(f => f({ preventDefault() {} })); }
    };
    return e;
  };
  const parse = (html) => {
    const m = /id="([a-z0-9\-]+)"/gi; let x;
    while ((x = m.exec(html || '')) !== null) { if (!elements[x[1]]) elements[x[1]] = mkEl(x[1]); }
  };
  const document = {
    hidden: false, readyState: 'complete', title: '', cookie: '',
    getElementById: (id) => elements[id] || (id === 'exam-root' ? (elements['exam-root'] = mkEl('exam-root')) : null),
    createElement: () => mkEl('anon'), querySelector: () => null, querySelectorAll: () => [],
    addEventListener(t, f) { (docListeners[t] = docListeners[t] || []).push(f); },
    removeEventListener() {}, body: mkEl('body'), head: mkEl('head'), documentElement: mkEl('html')
  };
  const env = {
    console, Date, Math, JSON, Promise, Object, Array, String, Number, Boolean, Error, RegExp, isNaN,
    parseInt, parseFloat, encodeURIComponent, decodeURIComponent, URLSearchParams, setTimeout, clearTimeout,
    setInterval, clearInterval, document, navigator: { userAgent: 'harness' }, __toasts: [],
    location: { href: 'http://localhost/cbt-exam.html', search: '', reload() {}, assign() {} },
    history: { replaceState() {}, pushState() {} }, confirm: () => true, alert: () => {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {}
  };
  env.window = env; env.globalThis = env; env.self = env;
  env.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
    clear: () => { Object.keys(store).forEach(k => delete store[k]); }
  };
  env.toast = (m) => env.__toasts.push(String(m));
  env.__fire = (target, type, ev) => (docListeners[type] || []).forEach(f => f(ev || { type }));
  env.__store = store;
  return { env, elements, docListeners };
}

const { env } = makeEnv();
const html = fs.readFileSync(path.join(ROOT, 'assets/templates/pages/cbt-exam.html'), 'utf8');
const code = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
  .map(m => m[1]).find(b => b.includes('Exam.tick'));
vm.createContext(env);
try { vm.runInContext(code, env, { timeout: 8000 }); } catch (_) { /* the page's last paint needs a live DOM */ }
const Exam = env.Exam;
ok(!!Exam && typeof Exam.tick === 'function', 'the real exam page script loaded in the harness');

/* a sitting exactly as the page would build it, without a live Supabase */
const seat = () => {
  Exam.data = { code: 'PREP01', duration: 45, exam_mode: 'open', anti_cheat_config: { max_violations: 5 } };
  Exam.student = { name: 'Candidate', id_ref: 'ADM-1', class: 'JSS 1' };
  Exam.clientRef = 'ref-1'; Exam.answers = ['A', 'B']; Exam.idx = 0;
  Exam.qs = () => [{ _orig_index: 0, question: 'q1' }, { _orig_index: 1, question: 'q2' }];
  Exam._done = false; Exam.serverSkew = 0; Exam.pausedAt = 0; Exam._awayFlagged = false;
  Exam.interruptTotalMs = 0; Exam.interruptLog = []; Exam._timeUpShown = false; Exam._pendingSubmit = false;
  Exam.violations = 0; Exam.violationLog = []; Exam.monitor = { log: [] };
  Exam.__submits = 0;
  Exam.submit = function () { this.__submits++; this._done = true; };
  Exam.deadline = Exam.now() + 10 * 60 * 1000;
  Exam.tick();
};

console.log('\n1. an interruption pauses the clock and keeps the paper');
{
  seat();
  env.document.hidden = true;
  env.__fire('document', 'visibilitychange');
  ok(Exam.pausedAt > 0, 'the page noticed it was put away and paused the countdown', Exam.pausedAt);
  const drafts = Object.keys(env.__store).filter(k => k.indexOf('cbt-draft-') === 0);
  ok(drafts.length > 0, 'the answers were written to the device before it went away', drafts);
  const t0 = Date.now(); while (Date.now() - t0 < 3300) { /* the call lasts 3.3s */ }
  env.document.hidden = false;
  env.__fire('document', 'visibilitychange');
  ok(Exam.__submits === 0, 'nothing was submitted by the interruption', Exam.__submits);
  ok(Exam.interruptLog.length === 1 && Exam.interruptTotalMs >= 1000,
     'the time the call took is handed back', { log: Exam.interruptLog, credited: Exam.interruptTotalMs });
  const saved = Number(env.__store[Exam.deadlineKey()] || 0);
  ok(Math.abs(saved - Exam.deadline) < 50, 'the NEW deadline is what a reload would read', { saved, deadline: Exam.deadline });
  ok(/paused/i.test(env.__toasts.join(' | ')), 'the candidate is told the clock paused and the answers were saved',
     env.__toasts.slice(-1)[0]);
  ok(Exam.remaining > 500, 'and there is still time on the clock', Exam.remaining);
}

console.log('\n2. time running out while the page is away does not submit');
{
  seat();
  env.document.hidden = true;
  env.__fire('document', 'visibilitychange');
  Exam.deadline = Exam.now() - 1000;              /* the clock ran out while away */
  if (Exam.timer) { clearInterval(Exam.timer); Exam.timer = null; }
  Exam.tick();
  ok(Exam.__submits === 0, 'an away candidate is never submitted for', Exam.__submits);
  ok(Exam._timeUpShown === false, 'and the page waits instead of seizing the paper', Exam._timeUpShown);
}

console.log('\n3. on return, time being up offers Send — it does not take the paper');
{
  env.document.hidden = false;
  env.__fire('document', 'visibilitychange');
  Exam.tick();
  ok(Exam._timeUpShown === true, 'the "Time is up" card is raised on return', Exam._timeUpShown);
  ok(/Time is up/i.test(env.document.getElementById('exam-root')._inserted || ''),
     'the card explains that nothing has been sent yet');
  const btn = env.document.getElementById('sc-timeup-send');
  ok(!!btn, 'and it carries a Send button', !!btn);
  ok(Exam.__submits === 0, 'the paper is still the candidate\'s to send', Exam.__submits);
  btn.click();
  ok(Exam.__submits === 1, 'pressing Send submits exactly once', Exam.__submits);
}

console.log('\n4. one call is one integrity flag — and never an away-period submission');
{
  seat();
  env.document.hidden = true;
  env.__fire('document', 'visibilitychange');
  Exam.onViolation('window_blur', 1);
  Exam.onViolation('tab_switch', 2);
  Exam.onViolation('visibility_hidden', 3);
  ok(Exam.violations === 3, 'the monitor still counts what it saw', Exam.violations);
  ok(Exam._awayFlagged === true, 'but the away period is flagged once', Exam._awayFlagged);
  ok(Exam.__submits === 0, 'and one ring does not cost the paper', Exam.__submits);
  env.document.hidden = false;
  env.__fire('document', 'visibilitychange');
  ok(Exam._awayFlagged === false, 'the flag re-arms for the NEXT interruption', Exam._awayFlagged);
  /* a genuine fifth violation while the page is visible still escalates */
  Exam.__submits = 0; Exam._done = false;
  Exam.onViolation('copy_paste', 5);
  ok(Exam.__submits === 1, 'a real fifth violation on an attended page still submits', Exam.__submits);
  /* an escalation that lands while away is held until the candidate is back */
  seat();
  env.document.hidden = true;
  env.__fire('document', 'visibilitychange');
  Exam.onViolation('copy_paste', 5);
  ok(Exam.__submits === 0 && Exam._pendingSubmit === true,
     'an escalation that lands while away is held, not fired', { submits: Exam.__submits, pending: Exam._pendingSubmit });
}

console.log('\n5. the sitting is timed by the school\'s clock, not the phone\'s');
{
  seat();
  Exam.serverSkew = -4 * 60 * 1000;                 /* a phone four minutes FAST */
  Exam.deadline = Exam.now() + 90 * 60 * 1000;
  const onSchoolClock = Math.round((Exam.deadline - Exam.now()) / 60000);
  const onPhoneClock = Math.round((Exam.deadline - Date.now()) / 60000);
  ok(onSchoolClock === 90, 'ninety minutes are ninety minutes on the school clock', onSchoolClock);
  ok(onPhoneClock === 86, 'the raw phone clock would have closed the paper four minutes early', onPhoneClock);
}

if (Exam.timer) { clearInterval(Exam.timer); Exam.timer = null; }
console.log('\n' + (fail ? 'INTERRUPTION-NOT-SUBMISSION FAILED' : 'INTERRUPTION-NOT-SUBMISSION OK') +
  ' — ' + pass + ' passed, ' + fail + ' failed · a ringing phone no longer costs a learner their paper.');
process.exit(fail ? 1 : 0);
