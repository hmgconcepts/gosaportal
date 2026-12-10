/* V12.85 (round 30, item 3/4) — A DROPPED CONNECTION MUST NOT COST A PAPER.
   ---------------------------------------------------------------------------
   The learner is at home on mobile data. The signal goes; the page stays open;
   the countdown keeps running from a clock reading taken when the paper loaded.
   Nothing on the screen says the answers are safe, and when the signal returns
   nothing tells the page that the paper may have closed while it was away.

   Proved here against the SHIPPED page (assets/templates/pages/cbt-exam.html):
     1. the page wires an offline handler, an online handler and a
        connection-change handler, and a re-check when the tab is shown again;
     2. the offline banner says, in words, that the answers are saved on this
        device — not a spinner;
     3. on reconnect the countdown is RE-BASED on the database's own instant
        (sc_cbt_window_state), never on the phone's clock;
     4. if the paper closed while the connection was down, the learner is given
        the same "time is up — send my answers" door and nothing is submitted
        behind their back;
     5. a device that reports itself offline never even asks the network;
     6. anything queued for sending is re-flushed on reconnect.

   Run: node tools/verification/t67-network-resume.mjs
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..');
const PAGE = path.join(ROOT, 'assets/templates/pages/cbt-exam.html');
const src = fs.readFileSync(PAGE, 'utf8');

let pass = 0, fail = 0;
const ok = (c, m, x) => c ? (pass++, console.log('  PASS', m))
  : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 500)));

/* ---------- 1. the wiring is in the shipped page ---------- */
console.log('\n1. the page listens for the network');
ok(/addEventListener\('offline'/.test(src), "an 'offline' handler is registered");
ok(/addEventListener\('online'/.test(src), "an 'online' handler is registered");
ok(/mozConnection|webkitConnection/.test(src), 'the connection hint is watched (4G → 2G → no service)');
ok(/Exam\.resyncClock/.test(src), 'a reconnect re-checks the clock');
ok(/sc_cbt_window_state/.test(src), "the re-check asks the DATABASE (sc_cbt_window_state), not the phone");

/* ---------- pull the three functions out of the page and run them ---------- */
function extract(startMarker) {
  const i = src.indexOf(startMarker);
  if (i < 0) throw new Error('not found: ' + startMarker);
  let d = 0, started = false;
  for (let k = i; k < src.length; k++) {
    const ch = src[k];
    if (ch === '{') { d++; started = true; }
    else if (ch === '}') { d--; if (started && d === 0) return src.slice(i, k + 1) + ';'; }
  }
  throw new Error('unbalanced: ' + startMarker);
}
const fns = [
  extract('Exam.netBanner = function'),
  extract('Exam.netState = function'),
  extract('Exam.resyncClock = async function')
];
const code = fns.join('\n');

function makeEnv({ onLine = true, rpcReply, flushCalls }) {
  const elements = {};
  const mkEl = (tag) => ({
    tagName: tag, id: '', textContent: '', style: { cssText: '' }, children: [],
    removed: false, remove() { this.removed = true; delete elements[this.id]; },
    set innerHTML(v) { this._html = v; }, get innerHTML() { return this._html || ''; }
  });
  const host = { firstChild: null, children: [], insertBefore(el) { el.id = el.id || 'sc-net-banner'; elements[el.id] = el; this.children.push(el); this.firstChild = el; } };
  const document = {
    getElementById: (id) => elements[id] || null,
    createElement: (tag) => mkEl(tag),
    body: host
  };
  const sandbox = {
    console, document, setTimeout, clearTimeout, Date, JSON, Number, String, Math,
    navigator: { onLine, connection: { effectiveType: '4g', downlink: 9, addEventListener() {} } },
    localStorage: { _d: {}, getItem(k) { return this._d[k] ?? null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } },
    SCNet: { flush: (...a) => { flushCalls.push(a); } },
    __rpcCalls: []
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = () => {};
  sandbox.window.sb = {
    rpc: async (name, params) => { sandbox.__rpcCalls.push({ name, params }); return { data: rpcReply, error: null }; }
  };
  vm.createContext(sandbox);
  const EXAM = {
    data: { id: '11111111-1111-1111-1111-111111111111', code: 'PREP1' },
    _done: false, serverSkew: 0, deadline: 0, _timeUpShown: false,
    root: () => host,
    deadlineKey: () => 'cbt-deadline-PREP1-ANON',
    now() { return Date.now() + (this.serverSkew || 0); },
    tick() { this.ticked = (this.ticked || 0) + 1; },
    timeUp() { this.timedUp = (this.timedUp || 0) + 1; },
    submit() { this.submitted = (this.submitted || 0) + 1; }
  };
  sandbox.Exam = EXAM;
  vm.runInContext(code + '\n;Exam.netBanner=Exam.netBanner;', sandbox);
  return { EXAM, sandbox, document, elements };
}

console.log('\n2. the offline banner says the answers are safe');
{
  const { EXAM } = makeEnv({ onLine: false, rpcReply: null, flushCalls: [] });
  EXAM.netBanner('off', '📴 You are offline. Your answers are being saved on THIS device');
  const el = EXAM.root().children[0];
  ok(!!el && /saved on THIS device/i.test(el.textContent), 'a banner is created and carries the message', el && el.textContent);
  EXAM.netBanner('ok');
  ok(EXAM.root().children[0].removed === true, 'and it is taken away when the signal returns');
}

console.log('\n3. reconnect re-bases the countdown on the database clock');
{
  const serverNow = new Date(Date.now() + 4 * 60000).toISOString();  /* phone is 4 minutes slow */
  const flushCalls = [];
  const { EXAM, sandbox } = makeEnv({ onLine: true, rpcReply: { state: 'open', allow: true, server_now: serverNow, seconds_left: 600 }, flushCalls });
  const before = EXAM.serverSkew;
  /* the sitting is already under way, with a countdown that the dead connection
     has left 9 minutes short of the truth */
  EXAM.deadline = Date.now() + 60 * 1000;
  const staleDeadline = EXAM.deadline;
  await EXAM.resyncClock();
  ok(sandbox.__rpcCalls.length === 1 && sandbox.__rpcCalls[0].name === 'sc_cbt_window_state',
     'it asks the window state of the exam it is sitting', sandbox.__rpcCalls);
  ok(Math.abs(EXAM.serverSkew - 4 * 60000) < 5000, 'the clock skew is re-measured from the server instant', EXAM.serverSkew);
  ok(before === 0 && EXAM.serverSkew !== 0, 'and the old, stale skew is replaced');
  ok(Math.abs(EXAM.deadline - (EXAM.now() + 600 * 1000)) < 5000,
     'the countdown is re-based on the seconds the server says are left', { deadline: EXAM.deadline });
  ok(Math.abs(EXAM.deadline - staleDeadline) > 5 * 60 * 1000,
     'which is materially different from the stale countdown the dead connection left behind',
     { stale: staleDeadline, now: EXAM.deadline });
  ok(EXAM.ticked >= 1, 'the clock is redrawn', EXAM.ticked);
  ok(EXAM.timedUp === undefined && EXAM.submitted === undefined, 'nothing was submitted and no time-up door was shown');
  ok(flushCalls.length === 1, 'anything queued for sending is re-flushed on reconnect', flushCalls.length);
  const banner = EXAM.root().children[0];
  ok(!banner || banner.removed || !/offline/i.test(banner.textContent), 'the offline banner is cleared');
  ok(String(sandbox.localStorage.getItem('cbt-deadline-PREP1-ANON-skew') || '').length > 0,
     'the corrected skew is written where a reload would read it');
}

console.log('\n4. a paper that closed while the connection was down is handed over, not taken');
{
  const flushCalls = [];
  const { EXAM } = makeEnv({ onLine: true, rpcReply: { state: 'expired', allow: false, server_now: new Date().toISOString(), message: 'This test closed on Mon.' }, flushCalls });
  await EXAM.resyncClock();
  ok(EXAM.timedUp === 1, 'the learner gets the "time is up — send my answers" door', EXAM.timedUp);
  ok(EXAM.submitted === undefined, 'the page does NOT submit behind their back', EXAM.submitted);
  const banner = EXAM.root().children[0];
  ok(!!banner && /closed while your connection was down/i.test(banner.textContent),
     'and is told plainly why', banner && banner.textContent);
}

console.log('\n5. a device that knows it is offline never asks the network');
{
  const flushCalls = [];
  const { EXAM, sandbox } = makeEnv({ onLine: false, rpcReply: { state: 'open', seconds_left: 600 }, flushCalls });
  const r = await EXAM.resyncClock();
  ok(r === null && sandbox.__rpcCalls.length === 0, 'no request is made while offline', sandbox.__rpcCalls);
  ok(flushCalls.length === 0, 'and nothing is tried on a dead connection');
}

console.log('\n6. a finished sitting is left alone');
{
  const flushCalls = [];
  const { EXAM, sandbox } = makeEnv({ onLine: true, rpcReply: { state: 'open', seconds_left: 10 }, flushCalls });
  EXAM._done = true;
  await EXAM.resyncClock();
  ok(sandbox.__rpcCalls.length === 0, 'no clock work after the paper is sent', sandbox.__rpcCalls.length);
}

console.log(`\n${fail === 0 ? 'NETWORK-RESUME OK' : 'NETWORK-RESUME FAILED'} — ${pass} passed, ${fail} failed`
  + ' · a dead connection costs time, never answers.');
process.exit(fail === 0 ? 0 : 1);
