/* V12.90 (round 36, item 2) — ONE CLOCK, NEVER SHORTENED, NEVER SHARED.
   ---------------------------------------------------------------------------
   The school reported, in order:
     · a 25-minute paper showed 0:00 at about 20 minutes, blinking, while the
       candidate could still work;
     · then 0:00 with the paper dead, although their time was not finished;
     · then a candidate who sat down at a machine another candidate had used
       could do nothing at all.

   All three are the same object: the deadline. This suite executes the SHIPPED
   arithmetic — extracted from assets/templates/pages/cbt-exam.html, not retyped
   — and proves the invariants that make those reports impossible:

     1. the length comes from the paper, and a multi-subject paper sums its
        per-subject minutes so EVERY subject gets its own time;
     2. the clock is one number, decided once, and it can never move backwards;
     3. a resync — which runs on every online event and every return to the tab —
        may not shorten the sitting, and a derived window close may not end it;
     4. only a closing time the SCHOOL typed can stop a sitting early;
     5. two learners on one device never share a key, a draft or a paper;
     6. a paper that finds itself at 0:00 with time left is RELEASED, and the
        database now lets a candidate start until a full paper-length after the
        derived window, so the next learner on a used machine can begin.

   Run: node tools/verification/t85-cbt-clock.mjs
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..');
const PAGE = path.join(ROOT, 'assets/templates/pages/cbt-exam.html');
const src = fs.readFileSync(PAGE, 'utf8');
const schema = fs.readFileSync(path.join(ROOT, 'database/complete-schema.sql'), 'utf8');

let pass = 0, fail = 0;
const ok = (c, m, x) => c ? (pass++, console.log('  PASS', m))
  : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 300)));

/* ---- pull one `Exam.name = function ... }` out of the shipped page ---------- */
function fnBody(name) {
  const at = src.search(new RegExp('Exam\\.' + name + ' = (async )?function'));
  if (at < 0) return null;
  const open = src.indexOf('{', at);
  let depth = 0, i = open;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (!depth) break; }
  }
  return src.slice(at, i + 1);
}

/* ---- a sandbox that runs those snippets as the page runs them --------------- */
function makeExam({ now = Date.now(), store = {}, offline = false } = {}) {
  const mem = { ...store };
  const localStorage = {
    getItem: k => (k in mem ? mem[k] : null),
    setItem: (k, v) => { mem[k] = String(v); },
    removeItem: k => { delete mem[k]; }
  };
  const doc = {
    hidden: false,
    getElementById: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    createElement: () => ({ style: {}, addEventListener: () => {}, remove: () => {} }),
    body: { appendChild: () => {} }
  };
  const ctx = {
    localStorage, document: doc, console, JSON, Math, Number, String, Date, Object, Array,
    navigator: { onLine: !offline },
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    toast: () => {}, alert: () => {},
    __toasts: []
  };
  ctx.window = ctx;
  ctx.window.addEventListener = () => {};
  vm.createContext(ctx);
  const wanted = ['identityRef', 'durationMs', 'hardCloseAt', 'creditCapMs', 'remainingMs',
    'writeDeadline', 'shiftDeadline', 'claimClock', 'clockNote', 'subjectList', 'recoverClock',
    'deadlineKey', 'lockKey', 'resyncClock'];
  const code = 'var Exam = {};\n' + wanted.map(n => {
    const b = fnBody(n);
    if (!b) throw new Error('missing Exam.' + n + ' in the shipped page');
    return b + ';';
  }).join('\n');
  vm.runInContext(code, ctx, { filename: 'cbt-exam-clock.js' });
  const Exam = ctx.Exam;
  let clock = now;
  Exam.now = () => clock + (Number(Exam.serverSkew) || 0);   /* the page's own clock, driven here */
  Exam.advance = ms => { clock += ms; };
  Exam.data = { id: 'ex1', code: 'MATH-26', duration_min: 25, questions: [] };
  Exam.student = { id_ref: 'ADM1', name: 'ADEBAYO RUKAYAT' };
  Exam.qs = () => [{ section: 'Maths' }, { section: 'English' }];
  Exam.tick = () => { Exam.__ticks = (Exam.__ticks || 0) + 1; };
  Exam.netState = () => ({ online: !offline });
  Exam.netBanner = (kind, text) => { Exam.__banner = { kind, text }; };
  Exam.__closed = 0;
  Exam.timeUp = reason => { Exam.__closed++; Exam.__reason = reason; };
  Exam.saveSitting = () => {};
  Exam.savedSitting = () => Exam.__saved || null;
  Exam.root = () => null;
  /* the shipped body reads `window.sb.rpc`; inside the sandbox `window` is ctx */
  ctx.sb = { rpc: async () => ({ data: null }) };
  ctx.SCNet = null;
  Exam.__replies = 0;
  Exam.connect = reply => { ctx.sb = { rpc: async () => { Exam.__replies++; return reply; } }; return Exam; };
  return { Exam, ctx, mem };
}

console.log('\n1. the length of the paper comes from the paper');
{
  const { Exam } = makeExam();
  ok(Exam.durationMs() === 25 * 60000, 'a 25-minute paper is 25 minutes', Exam.durationMs());

  Exam.data.duration_min = 0; Exam.data.duration = 45;
  ok(Exam.durationMs() === 45 * 60000, 'the old duration column is still honoured');

  Exam.data = { code: 'X', subject_minutes: { Maths: 25, English: 20, Civic: 15 } };
  ok(Exam.durationMs() === 60 * 60000,
    'a multi-subject paper sums its subjects, so every subject gets its own time',
    Exam.durationMs() / 60000);

  Exam.data = { code: 'X', sections: [{ minutes: 10 }, { minutes: 20 }] };
  ok(Exam.durationMs() === 30 * 60000, 'and a sectioned paper sums its sections');

  Exam.data = { code: 'X', duration_min: 1500 };
  ok(Exam.durationMs() === 25 * 60000, 'a duration typed in seconds is read as minutes', Exam.durationMs() / 60000);

  Exam.data = { code: 'X' };
  ok(Exam.durationMs() === 45 * 60000, 'and with nothing at all it is 45 minutes, never 0');
  Exam.data = { code: 'X', duration_min: 25 };
  ok(/ends \d\d:\d\d/.test(Exam.clockNote()),
    'the header states the length, the start and the end even before the clock is claimed',
    Exam.clockNote());
  Exam.claimClock();
  ok(/one clock/.test(Exam.clockNote()) && /started \d\d:\d\d/.test(Exam.clockNote()),
    'and once it is claimed it names the start and the end', Exam.clockNote());
}

console.log('\n2. the clock is one number, and it never goes backwards');
{
  const { Exam } = makeExam();
  const t0 = Exam.now();
  const claim = Exam.claimClock();
  ok(claim.deadline === t0 + 25 * 60000, 'a fresh sitting gets the full duration from now');
  ok(Exam.remainingMs() === 25 * 60000, 'and the time left is the whole paper');

  Exam.advance(10 * 60000);
  const before = Exam.remainingMs();
  ok(Exam.shiftDeadline(2 * 60000) === 2 * 60000, 'a credit moves the deadline forward by exactly that much');
  ok(Exam.remainingMs() === before + 2 * 60000, 'so the learner gains the minute, not the wall clock');

  const saved = Exam.deadline;
  const again = Exam.claimClock();                  /* a reload, same learner */
  ok(again.deadline >= saved, 'reloading never brings the end closer', { saved, now: again.deadline });

  /* the device was shortened by the old bug: earned time wins over the stored end */
  Exam.__saved = { student: 'ADM1', code: 'MATH-26', deadline: t0 + 60000, started_at: t0, credits: 0, duration_ms: 25 * 60000 };
  const healed = Exam.claimClock();
  ok(healed.deadline === t0 + 25 * 60000,
    'a sitting shortened by the old bug is healed back to what the learner had earned', healed.deadline - t0);

  /* and the mirror rule: a sitting whose time ran out is NOT a free paper */
  const late = makeExam({ now: t0 + 90 * 60000 }).Exam;
  late.__saved = { student: 'ADM1', code: 'MATH-26', deadline: t0 + 25 * 60000, started_at: t0, credits: 0, duration_ms: 25 * 60000 };
  late.savedSitting = () => late.__saved;
  const back = late.claimClock();
  ok(back.deadline === t0 + 25 * 60000,
    'reloading an hour after the paper ended gives no free minutes', (back.deadline - late.now()) / 60000);
  ok(late.remainingMs() === 0, 'the clock reads 00:00, as it should');
}

console.log('\n3. a resync may not shorten a sitting');
{
  const { Exam } = makeExam();
  Exam.claimClock();
  Exam.advance(20 * 60000);                       /* the reported 20-minute mark */
  const before = Exam.remainingMs();

  await Exam.connect({ data: { state: 'open', seconds_left: null, server_now: new Date(Exam.now()).toISOString() } }).resyncClock();
  ok(Exam.__replies === 1, 'the resync really asked the server (it is not a no-op test)');
  ok(Math.abs(Exam.remainingMs() - before) <= 1200,
    'seconds_left: null (a paper with no closing time) no longer collapses the clock to zero',
    Math.round(Exam.remainingMs() / 1000));

  await Exam.connect({ data: { state: 'open', seconds_left: 20, server_now: new Date(Exam.now()).toISOString() } }).resyncClock();
  ok(Math.abs(Exam.remainingMs() - before) <= 1200,
    'a window that is mostly spent (seconds_left: 20) does not become the candidate clock',
    Math.round(Exam.remainingMs() / 1000));

  for (let i = 0; i < 10; i++) await Exam.connect({ data: { state: 'open', server_now: new Date(Exam.now()).toISOString() } }).resyncClock();
  ok(Math.abs(Exam.remainingMs() - before) <= 1200,
    'ten look-aways and ten resyncs later the clock is unchanged', Math.round(Exam.remainingMs() / 1000));

  /* a server whose clock is a minute ahead shifts the end by exactly a minute */
  const moved = Exam.remainingMs();
  await Exam.connect({ data: { state: 'open', server_now: new Date(Exam.now() + 60000).toISOString() } }).resyncClock();
  ok(Math.abs(Exam.remainingMs() - moved) <= 1200,
    'a skew correction moves the deadline with the clock, so no minute is lost or gained',
    Math.round(Exam.remainingMs() / 1000));
}

console.log('\n4. a derived close may not end a sitting; a typed close may');
{
  const iso = r => new Date(r).toISOString();

  const { Exam } = makeExam();
  Exam.claimClock();
  Exam.advance(22 * 60000);
  await Exam.connect({ data: { state: 'expired', close_at: null, closes_at: iso(Exam.now()), server_now: iso(Exam.now()) } }).resyncClock();
  ok(Exam.__replies === 1, 'the resync reached the server');
  ok(Exam.__closed === 0, 'a window the server merely derived does not close the paper');
  ok(Exam.remainingMs() > 60000, 'the candidate keeps the minutes they have left',
    Math.round(Exam.remainingMs() / 1000));

  const { Exam: E2 } = makeExam();
  E2.claimClock();
  await E2.connect({ data: { state: 'expired', close_at: iso(E2.now()), closes_at: iso(E2.now()), server_now: iso(E2.now()) } }).resyncClock();
  ok(E2.__replies === 1, 'the resync reached the server (typed close)');
  ok(E2.__closed === 1 && E2.__reason === 'server_closed',
    'a closing time the SCHOOL typed does close it', E2.__reason);

  const { Exam: E3 } = makeExam();
  E3.claimClock();
  E3.data.close_at = iso(E3.now() + 5 * 60000);
  E3.advance(6 * 60000);
  await E3.connect({ data: { state: 'open', server_now: iso(E3.now()) } }).resyncClock();
  ok(E3.__closed === 1 && E3.__reason === 'server_closed',
    'and a typed closing time is enforced even while the window state still says open');

  const { Exam: E4 } = makeExam();
  E4.claimClock();
  await E4.connect({ data: { state: 'archived', server_now: iso(E4.now()) } }).resyncClock();
  ok(E4.__closed === 1, 'an archived paper does close the sitting');
}

console.log('\n5. the clock is keyed on the learner, never on "anon"');
{
  const a = makeExam().Exam, b = makeExam().Exam;
  a.student = { id_ref: 'ADM1' }; b.student = { id_ref: 'ADM2' };
  a.data = b.data = { code: 'MATH-26', duration_min: 25 };
  ok(a.deadlineKey() !== b.deadlineKey(), 'two learners on one device have two clocks',
    [a.deadlineKey(), b.deadlineKey()]);
  ok(a.lockKey() !== b.lockKey(), 'and two device locks — the second learner is not "already sitting"');
  const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');
  ok(!/\|\|\s*'anon'/.test(codeOnly), 'the "anon" fallback is gone from every key that used it');
  ok(/return 'cbt-deadline-' \+ c \+ '-' \+ this\.identityRef\(\)/.test(codeOnly),
    'and it always carries the learner');

  const open = makeExam().Exam;
  open.student = { name: 'CHIDI OKAFOR' };
  const open2 = makeExam().Exam;
  open2.student = { name: 'CHIDI OKAFOR' };
  const open3 = makeExam().Exam;
  open3.student = { name: 'BLESSING EZE' };
  ok(open.deadlineKey() !== open3.deadlineKey(),
    'an open paper keyed on the typed name still separates two candidates', open.deadlineKey());
  ok(open.deadlineKey() === open2.deadlineKey(), 'and the same candidate is recognised on reload');
}

console.log('\n6. a wrong 0:00 is reversible');
{
  const { Exam } = makeExam();
  const t0 = Exam.now();
  Exam.claimClock();
  /* the old bug: the deadline was rebased to now */
  Exam.deadline = Exam.now();
  Exam._timeUpShown = true;
  Exam.remaining = 0;
  const released = Exam.recoverClock('tick');
  ok(released === true, 'the paper is released rather than closed');
  ok(Exam._timeUpShown === false, 'the frozen banner is lifted');
  ok(Exam.remainingMs() > 20 * 60000, 'and the time that was there is still there',
    Math.round(Exam.remainingMs() / 60000));
  ok((Exam.interruptLog || []).some(e => e.why === 'clock_recovered'),
    'the correction is logged for the tutor');

  const { Exam: E2 } = makeExam();
  E2.claimClock();
  E2.advance(25 * 60000 + 1000);
  ok(E2.recoverClock('tick') === false, 'but a page genuinely out of time is not released');
  ok(/recoverClock\('tick'\)/.test(src), 'the tick asks before it closes the paper');
  ok(/reason !== 'server_closed' && this\.recoverClock/.test(src),
    'and timeUp refuses to close a paper with time left');
}

console.log('\n7. the database lets the next learner on a used machine start');
{
  ok(/create or replace function public\.sc_cbt_entry_close/.test(schema),
    'sc_cbt_entry_close() exists');
  ok(/then p_close\n\s*else public\.sc_cbt_close\(p_start, null, p_min, p_dur\)/.test(schema.replace(/\r/g, '')),
    'a typed closing time is a hard stop; a derived one is not');
  const getter = schema.slice(schema.indexOf('create or replace function public.cbt_get_public_exam_v5'), schema.indexOf('create or replace function public.cbt_get_public_exam_v5') + 20000);
  ok(/sc_cbt_entry_close\(e\.start_at,e\.close_at,e\.duration_min,e\.duration\)/.test(getter),
    'the public getter refuses a START, not a sitting');
  const win = schema.slice(schema.indexOf('function public.sc_cbt_window_state'), schema.indexOf('function public.sc_cbt_window_state') + 4000);
  ok(/v_entry := public\.sc_cbt_entry_close/.test(win), 'the window state computes the entry instant');
  ok(/'entry_ends',v_entry/.test(win.replace(/\s+/g, '')), 'and reports it to the page');
  ok(/'close_at',e\.close_at/.test(win.replace(/\s+/g, '')), 'while still naming the closing time the school typed');
}

console.log('\n8. the page and the template are the same page');
{
  const root = fs.readFileSync(path.join(ROOT, 'cbt-exam.html'), 'utf8');
  ok(root === src, 'the root page and assets/templates/pages/cbt-exam.html are byte-identical');
}

console.log('\n' + (fail ? 'FAILED — ' + fail + ' check(s)' : 'CBT-CLOCK OK') + ' — ' + pass + ' passed, ' + fail + ' failed · one clock, assigned once, never shortened, never shared.\n');
process.exit(fail ? 1 : 0);
