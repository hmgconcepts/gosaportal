/* V12.89 (round 35, item 6) — a poor network must never submit a paper.
   ---------------------------------------------------------------------------
   The complaint was exact: "poor network caused automatic submission mid-CBT".
   Three faults produced it:

     a) the time-up grace timer trusted `navigator.onLine`, which is TRUE on a
        connected Wi-Fi with no internet — so it sent into a dead network;
     b) `submit()` marked the paper done before it tried to send, so a failed
        send left a finished-looking paper with nothing delivered;
     c) an outage ate the learner's minutes, so the clock submitted for them.

   The paper now has a delivery state machine. This suite lifts the shipped code
   out of cbt-exam.html and drives it:

     1. with no connection, a send is QUEUED — submit() is not even called;
     2. the frozen paper is in a durable outbox, keyed to this sitting;
     3. when the connection returns the outbox is flushed and only a server
        acknowledgement is allowed to say "delivered";
     4. a queued paper survives a reload and re-sends itself;
     5. time lost to an outage is credited back — bounded, and logged;
     6. every path that used to call submit() now goes through sendPaper().

   Run: node tools/verification/t83-cbt-network.mjs
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..');
const FILE = path.join(ROOT, 'cbt-exam.html');
const SRC = fs.readFileSync(FILE, 'utf8');
let pass = 0, fail = 0;
const ok = (c, m, x) => c ? (pass++, console.log('  PASS', m))
  : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 700)));

/* ---------- lift the delivery machine out of the page --------------------- */
const start = SRC.indexOf('  Exam.delivery = {');
const endMark = '  Exam.tick = function(){';
const end = SRC.indexOf(endMark);
ok(start > 0 && end > start, 'the delivery machine is in the page');

function makeExam({ online = true, submitResult = 'confirmed' } = {}) {
  const listeners = {};
  const store = {};
  const ctx = {
    console, Date, Math, JSON, Number, String, Object, Array, Promise, isNaN, parseInt, parseFloat, RegExp, Set, Map,
    setTimeout, clearTimeout, setInterval, clearInterval,
    localStorage: {
      getItem: k => (store[k] === undefined ? null : store[k]),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; }
    },
    navigator: { onLine: online },
    document: {
      hidden: false,
      getElementById: () => null,
      createElement: () => ({ style: {}, setAttribute() {}, innerHTML: '' }),
      addEventListener: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); }
    },
    addEventListener: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
    toast: () => {},
    __submits: 0
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext('var Exam = { _done:false };\n' + SRC.slice(start, end), ctx, { filename: 'cbt-exam-delivery.js' });
  const Exam = ctx.Exam;
  Exam.data = { id: 'ex1', code: 'MATH-26', duration_min: 60, exam_mode: 'open', questions: [] };
  Exam.student = { id: 's1', name: 'ADEBAYO RUKAYAT', class: 'JSS 3', id_ref: 'ADM1' };
  Exam.clientRef = 'ref-abc';
  Exam.answers = [1, 2, 3];
  Exam.frozenAnswers = null;
  Exam.qs = () => [{ section: 'Maths' }, { section: 'Maths' }, { section: 'Maths' }];
  Exam.answersToSend = () => Exam.frozenAnswers || Exam.answers;
  Exam.now = () => Date.now();
  Exam.deadlineKey = () => 'cbt-deadline-MATHADM1';
  Exam.deadline = Date.now() + 30 * 60 * 1000;
  Exam.interruptLog = [];
  Exam.interruptTotalMs = 0;
  Exam.root = () => null;
  Exam.submit = async () => {
    ctx.__submits++;
    if (submitResult === 'confirmed') { Exam.delivery.state = 'delivered'; Exam.markDelivered('RES-1'); return; }
    Exam.delivery.state = 'queued';
  };
  return { Exam, ctx, store, listeners };
}

console.log('\n1. with no connection, nothing is submitted');
{
  const { Exam, ctx } = makeExam({ online: false });
  ok(Exam.isOffline() === true, 'the paper knows it is offline');
  const r = await Exam.sendPaper();
  ok(r && r.queued === true, 'the send is queued, not attempted', r);
  ok(ctx.__submits === 0, 'submit() was never called — no paper was sent', ctx.__submits);
  ok(Exam.delivery.state === 'queued', 'the state says queued, not delivered');
}

console.log('\n2. the frozen paper is on the device');
{
  const { Exam, store } = makeExam({ online: false });
  Exam.freeze ? Exam.freeze() : (Exam.frozenAnswers = Exam.answers.slice());
  await Exam.sendPaper();
  const rec = JSON.parse(store[Exam.outboxKey()] || 'null');
  ok(!!rec, 'an outbox record exists for this sitting');
  ok(rec && rec.code === 'MATH-26', 'it is keyed to the exam');
  ok(rec && rec.student === 'ADM1', 'and to the learner');
  ok(rec && rec.answers.length === 3, 'and it holds every answer', rec && rec.answers.length);
  ok(rec && rec.client_ref === 'ref-abc', 'with the client reference, so a resend is idempotent');
  const q = JSON.parse(store['cbt-pending-queue'] || '[]');
  ok(q.length === 1, 'the payload is also in the existing retry queue', q.length);
}

console.log('\n3. delivery is only ever a server acknowledgement');
{
  const { Exam } = makeExam({ online: true, submitResult: 'confirmed' });
  await Exam.sendPaper();
  ok(Exam.delivery.state === 'delivered', 'a confirmed send is delivered');
  ok(Exam.delivery.ref === 'RES-1', 'with the server reference kept as proof', Exam.delivery.ref);
  const { Exam: E2 } = makeExam({ online: true, submitResult: 'no-ack' });
  await E2.sendPaper();
  ok(E2.delivery.state === 'queued', 'a send with no acknowledgement is NOT called delivered', E2.delivery.state);
}

console.log('\n4. a queued paper sends itself when the network returns');
{
  const { Exam, listeners, ctx } = makeExam({ online: false });
  await Exam.sendPaper();
  ok(ctx.__submits === 0, 'still nothing sent');
  ctx.navigator.onLine = true;
  Exam.submit = async () => { ctx.__submits++; Exam.markDelivered('RES-2'); };
  (listeners.online || []).forEach(fn => fn());
  await new Promise(r => setTimeout(r, 20));
  ok(ctx.__submits === 1, 'the outbox flushed on the online event', ctx.__submits);
  ok(Exam.delivery.state === 'delivered', 'and the paper is delivered');
}

console.log('\n5. an outage does not eat the paper');
{
  const { Exam } = makeExam({ online: true });
  const before = Exam.deadline;
  const credited = Exam.creditOutage(4 * 60 * 1000);
  ok(credited === 4 * 60 * 1000, 'four lost minutes are given back', credited);
  ok(Exam.deadline === before + credited, 'the deadline moved by exactly that');
  ok(Exam.interruptLog.length === 1 && Exam.interruptLog[0].why === 'network_outage', 'the outage is logged');
  const huge = Exam.creditOutage(4 * 60 * 60 * 1000);
  ok(huge === 10 * 60 * 1000, 'a single outage can credit at most ten minutes', huge);
  const more = Exam.creditOutage(60 * 60 * 1000);
  ok(more <= 30 * 60 * 1000 - (4 * 60 * 1000 + 10 * 60 * 1000), 'and the sitting total is capped at thirty', more);
}

console.log('\n6. every send path goes through the machine');
const sends = (SRC.match(/this\.submit\(\)/g) || []).length;
ok(sends === 1, 'only sendPaper() calls submit() directly (the single call site)', sends);
ok((SRC.match(/this\.sendPaper\(\)/g) || []).length >= 4, 'every user and timer path calls sendPaper()',
  (SRC.match(/this\.sendPaper\(\)/g) || []).length);
ok(/if \(document\.hidden \|\| navigator\.onLine === false \|\| \(this\.isOffline && this\.isOffline\(\)\)\) return;/.test(SRC), 'the grace timer checks the real connection, not onLine alone');
ok(/window\.addEventListener\('offline'/.test(SRC), 'an offline event is noticed immediately');
ok(/window\.addEventListener\('online'/.test(SRC), 'and so is the return of the connection');
ok(/document\.addEventListener\('visibilitychange'/.test(SRC), 'coming back to the tab retries the outbox');
ok(/if \(rec && rec\.code === \(this\.data && this\.data\.code\)\)/.test(SRC), 'a queued paper resumes on the next boot');

console.log('\n7. the candidate is told the truth');
ok(/Your answers are saved on this device/.test(SRC), 'queued says the answers are safe on this device');
ok(/Do not close this page/.test(SRC), 'and asks them to stay');
ok(/Delivered\.<\/b> The school has your paper/.test(SRC), 'delivered says the school has it');
ok(/the school refused this paper/i.test(SRC), 'a refusal is named as a refusal');
const say = SRC.indexOf('Exam.sayDelivery = function');
const banner = SRC.slice(say, say + 1400);
ok(/sc-delivery/.test(banner), 'the notice has its own banner');
ok(/parentNode\.insertBefore/.test(banner), 'mounted beside the paper so render() cannot wipe it');

console.log('\n' + (fail ? 'FAILED ' + fail + ' of ' + (pass + fail) : 'ALL PASS (' + pass + ' checks)'));
process.exit(fail ? 1 : 0);
