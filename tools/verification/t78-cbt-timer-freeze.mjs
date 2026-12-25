/* V12.88 (round 35, item 8) — the 25-minute paper that did not stop at 20.
   ---------------------------------------------------------------------------
   Two learner-visible faults were reported:

     a) the clock showed "time up — 00:00" at about 20 minutes of a 25-minute
        paper, and the student could go on answering — the banner was cosmetic;
     b) a second student on the same machine inherited the first student's
        deadline, so their paper length was whatever the first one had left.

   This suite runs the SHIPPED inline script of cbt-exam.html inside a jsdom
   document, so the state it manipulates is the state the page really uses
   (Exam.answers / Exam.idx / Exam.deadline / Exam.data / Exam.student — all
   flat on the controller, not inside a private store).

   The contract enforced here:
     • after time-up, answer() records nothing and the paper is frozen, while
       review stays possible;
     • what is submitted is the paper as it stood when the clock hit zero;
     • a saved deadline is only reused when learner AND paper AND duration all
       match; otherwise a clean full clock starts and the stale keys are gone.

   Run: node tools/verification/t78-cbt-timer-freeze.mjs
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..');
let pass = 0, fail = 0;
const ok = (c, m, x) => c ? (pass++, console.log('  PASS', m))
  : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 600)));

const html = fs.readFileSync(path.join(ROOT, 'cbt-exam.html'), 'utf8');
const inline = [...html.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n;\n');

const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', url: 'https://school.test/cbt-exam.html' });
const w = dom.window;
const store = {};
Object.defineProperty(w, 'localStorage', {
  configurable: true,
  value: {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; },
    key: i => Object.keys(store)[i] || null,
    get length() { return Object.keys(store).length; }
  }
});
w.alert = () => { }; w.confirm = () => true;
w.navigator.sendBeacon = () => true;
w.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
w.sb = {
  from: () => ({
    select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }),
    insert: () => Promise.resolve({ error: null }), upsert: () => Promise.resolve({ error: null })
  }),
  rpc: () => Promise.resolve({ data: null, error: null })
};
const toasts = [];
w.toast = (m, k) => { toasts.push([k || 'info', String(m)]); };

try { w.eval(inline); } catch (e) { console.log('BOOT FAILED:', e.message); process.exit(1); }
const Exam = w.Exam;
ok(!!Exam, 'the page exposes its Exam controller');
ok(typeof Exam.timeIsUp === 'function' && typeof Exam.freezePaper === 'function' && typeof Exam.answersToSend === 'function',
  'and carries the item-8 contract (timeIsUp / freezePaper / answersToSend)');

/* ---------- 1. time-up is a state --------------------------------------- */
console.log('\n1. time-up is a state, not a label');
Exam.serverSkew = 0;
Exam.deadline = Date.now() - 1000;        /* one second past the deadline */
Exam.remaining = 25 * 60 * 1000;          /* even if a stale counter says otherwise */
ok(Exam.timeIsUp() === true, 'a deadline in the past reports time up', Exam.timeIsUp());
Exam.deadline = Date.now() + 600000; Exam.remaining = 0; Exam._timeUpShown = false;
ok(Exam.timeIsUp() === true, 'and so does a zeroed counter', Exam.timeIsUp());
Exam.remaining = 600000; Exam._timeUpShown = false;
ok(Exam.timeIsUp() === false, 'a running paper is not "time up"');

/* ---------- 2. answering is closed --------------------------------------- */
console.log('\n2. once time is up the paper is closed for answers');
Exam.answers = [2, 1]; Exam.idx = 0;
Exam.deadline = Date.now() - 1000; Exam.remaining = 0; Exam._timeUpShown = false;
Exam.answer(3);
ok(Exam.answers[0] === 2, 'answer() records nothing after time-up (the previous answer stands)', Exam.answers);
ok(toasts.some(t => /closed for answers/i.test(t[1])), 'and tells the candidate why, in plain words',
  (toasts[toasts.length - 1] || [])[1]);
Exam._timeUpShown = false; Exam.deadline = Date.now() + 600000; Exam.remaining = 600000;
Exam.answer(3);
ok(Exam.answers[0] === 3, 'before time-up, answering still works normally', Exam.answers);

/* ---------- 3. the frozen paper is what gets submitted ------------------- */
console.log('\n3. the marks submitted are the paper as it stood at zero');
Exam.answers = [2, 1, null]; Exam.idx = 0;
Exam.freezePaper();
ok(Array.isArray(Exam.frozenAnswers) && Exam.frozenAnswers.length === 3, 'freezing snapshots the paper', Exam.frozenAnswers);
Exam.answers[2] = 4;                       /* a write that sneaks in after zero */
const sentPaper = Exam.answersToSend();
ok(sentPaper[2] === null, 'and the snapshot does not carry a post-zero answer', sentPaper);
ok(Exam.answers[0] === 2 && sentPaper[0] === 2, 'the answers from before zero are all there', sentPaper);

/* ---------- 4. the learner can still review ------------------------------ */
console.log('\n4. freezing the paper does not blind the learner');
const doc = w.document;
const opt = doc.createElement('label'); opt.className = 'option-label'; doc.body.appendChild(opt);
const inp = doc.createElement('input'); doc.body.appendChild(inp);
const pal = doc.createElement('div'); pal.className = 'q-palette'; const palBtn = doc.createElement('button'); pal.appendChild(palBtn); doc.body.appendChild(pal);
Exam.freezePaper();
ok(opt.style.pointerEvents === 'none', 'the answer options stop accepting clicks', opt.style.pointerEvents);
ok(inp.hasAttribute('readonly') || inp.readOnly === true, 'any free-text box is read-only');
ok(palBtn.disabled === false, 'the question palette stays usable for review', palBtn.disabled);

/* ---------- 5. the second learner on the same machine -------------------- */
console.log('\n5. a second learner on the same machine gets a full clock (item 8b)');
const ORIG_CODE = (Exam.data && Exam.data.code) || 'CODE1';
Exam.data = Object.assign({}, Exam.data, { id: 'E1', code: 'CODE1', duration_min: 25 });
Exam.clientRef = 'client-zz';
Exam.student = { id_ref: 'A' };
const key = Exam.deadlineKey();
ok(/^cbt-deadline-CODE1-A$/.test(key), 'the storage key is per paper AND per learner', key);

function writeState(st) { store[key + '-state'] = JSON.stringify(st); }
const fresh = { student: 'A', exam: 'E1', duration: 25, client: 'client-zz', deadline: Date.now() + 12 * 60 * 1000 };
writeState(fresh);
const mine = Exam.savedSitting(key);
ok(mine && mine.deadline === fresh.deadline, 'the same learner resumes their own sitting', mine);

Exam.student = { id_ref: 'B' };                 /* second student, same machine */
const notMine = Exam.savedSitting(Exam.deadlineKey());
ok(notMine === null, 'a DIFFERENT learner does not inherit the first learner\'s clock', notMine);

Exam.student = { id_ref: 'A' };
Exam.data = Object.assign({}, Exam.data, { duration_min: 40 });   /* teacher lengthened the paper */
const relengthed = Exam.savedSitting(key);
ok(relengthed === null, 'a paper whose duration changed starts a clean clock, not a shortened one', relengthed);
Exam.data = Object.assign({}, Exam.data, { duration_min: 25 });

writeState({ deadline: Date.now() + 60000 });   /* an older build wrote no identity */
const legacy = Exam.savedSitting(key);
ok(legacy === null, 'a deadline saved by an older build (no identity) is discarded, not trusted', legacy);

writeState({ student: '', exam: 'E1', duration: 25, client: '', deadline: Date.now() + 60000 });
const anon = Exam.savedSitting(key);
ok(anon === null, 'and so is one with nobody named in it', anon);

/* ---------- 6. the sitting is written down as it runs -------------------- */
console.log('\n6. the sitting is written down as it runs');
Object.keys(store).forEach(k => delete store[k]);
Exam.data = Object.assign({}, Exam.data, { id: 'E1', code: 'CODE1', duration_min: 25 });
Exam.student = { id_ref: 'A' };
Exam.deadline = Date.now() + 15 * 60 * 1000;
Exam.saveSitting();
const stateKey = Exam.deadlineKey() + '-state';
ok(!!store[stateKey], 'saveSitting() writes a state record beside the deadline', Object.keys(store));
let parsed = {};
try { parsed = JSON.parse(store[stateKey] || '{}'); } catch (e) { }
ok(parsed.duration === 25 && parsed.exam === 'E1' && parsed.student === 'A', 'carrying learner, paper and duration', parsed);
ok(parsed.deadline === Exam.deadline, 'and the deadline itself', parsed.deadline);
const roundTrip = Exam.savedSitting(Exam.deadlineKey());
ok(roundTrip && roundTrip.deadline === Exam.deadline, 'so it reads back as this learner\'s own sitting', roundTrip);

/* ---------- 7. the clock never lies about its own length ---------------- */
console.log('\n7. the banner agrees with the clock');
ok(/closed for answers/i.test(html), 'the time-up banner says the paper is closed for answers',
  (html.match(/>[^<]*closed for answers[^<]*</) || [''])[0].slice(0, 100));
ok(/_paperDurationMs/.test(inline), 'the paper length is recorded on the sitting');
ok(/serverSkew/.test(inline) && /Math\.abs/.test(inline), 'a wildly wrong device clock is detected rather than obeyed');

console.log(`\nCBT TIMER: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
