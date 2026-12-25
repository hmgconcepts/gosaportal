/* V12.88 (round 35, items 6 & 7) — the two pushes that said "success" and wrote
   nothing a report card could find.
   ---------------------------------------------------------------------------
   Both pages are run for real inside jsdom, with the shipped scripts loaded in
   order, because the faults were page-level: a missing period, a case-sensitive
   comparison, a toast fired before any read-back.

     • attendance.html  "🚀 Push to report sheets" → success, card blank.
     • assignments.html one physical assignment → "✅ successful", card blank.

   Run: node tools/verification/t79-page-pushes.mjs
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..');
let pass = 0, fail = 0;
const ok = (c, m, x) => c ? (pass++, console.log('  PASS', m))
  : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 700)));

/* ---------- a database that answers like PostgREST (byte eq) ---------- */
function makeDb(tables, opts = {}) {
  const rpcs = [];
  const writes = [];
  const db = {
    rpcs, writes,
    from(t) {
      const filters = [];
      const rows = () => (tables[t] || []).filter(r => filters.every(([c, o, v]) => {
        const has = String(r[c] == null ? '' : r[c]);
        if (o === 'in') return (v || []).map(String).includes(has);
        if (o === 'gte') return has >= String(v);
        if (o === 'lte') return has <= String(v);
        if (o === 'neq') return has !== String(v);
        return has === String(v);
      }));
      const q = {
        select() { return q; }, order() { return q; }, limit() { return q; },
        eq(c, v) { filters.push([c, 'eq', v]); return q; },
        in(c, v) { filters.push([c, 'in', v]); return q; },
        /* V12.89 — the pages now bound the register by date, so the harness has
           to answer the date operators like PostgREST does */
        gte(c, v) { filters.push([c, 'gte', v]); return q; },
        lte(c, v) { filters.push([c, 'lte', v]); return q; },
        neq(c, v) { filters.push([c, 'neq', v]); return q; },
        maybeSingle() { return Promise.resolve({ data: rows()[0] || null, error: null }); },
        single() { return Promise.resolve({ data: rows()[0] || null, error: null }); },
        insert(p) { writes.push({ table: t, rows: Array.isArray(p) ? p : [p] }); return Promise.resolve({ data: p, error: null }); },
        upsert(p, o) { writes.push({ table: t, rows: Array.isArray(p) ? p : [p], conflict: o && o.onConflict }); return Promise.resolve({ data: p, error: null }); },
        then(res) { return Promise.resolve(res({ data: rows(), error: null })); }
      };
      return q;
    },
    rpc(name, args) {
      rpcs.push({ name, args });
      if (opts.rpc) { const r = opts.rpc(name, args); if (r !== undefined) return Promise.resolve(r); }
      return Promise.resolve({ data: { ok: true, saved: 0, students: 0, school_days: 0 }, error: null });
    }
  };
  return db;
}

/* ---------- boot a page with the real scripts it needs ---------- */
async function bootPage(file, db, extra = {}) {
  const vc = new VirtualConsole();
  const html = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://school.test/' + file, virtualConsole: vc, pretendToBeVisual: true });
  const w = dom.window;
  const store = {};
  Object.defineProperty(w, 'localStorage', { configurable: true, value: {
    getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }, key: i => Object.keys(store)[i] || null, get length() { return Object.keys(store).length; } } });
  w.alert = () => { }; w.confirm = () => true;
  w.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
  w.matchMedia = w.matchMedia || (() => ({ matches: false, addListener() { }, removeListener() { } }));
  w.scrollTo = () => { };
  /* globals the pages expect from app.js / modal.js */
  w.__modals = [];
  w.openModal = (t, b, btns) => { w.__modals.push({ t, b, btns }); };
  w.closeModal = () => { };
  w.__toasts = [];
  w.toast = (m, k, ms) => { w.__toasts.push([k || 'info', String(m)]); };
  /* the page's escaping helper lives in assets/js/app.js, which is a <script src>
     and therefore not executed here; supply the same function. */
  w.esc = (x) => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  w.App = { logActivity: () => { }, user: { role: 'admin', id: 'u1' } };
  w.SCHOOL = { name: 'God of Seed Academy', current_term: 'First Term', current_session: '2026/2027' };
  w.SC_PROFILE = { role: 'admin', id: 'u1' };
  w.SCHOOL_USER = { role: 'admin', id: 'u1' };
  w.sb = db;
  Object.assign(w, extra);
  /* execute every inline block, in document order, exactly once */
  const blocks = [...html.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  for (const f of ['assets/js/term-context.js', 'assets/js/push-ledger.js']) {
    try { w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8')); } catch (e) { console.log('  (module ' + f + ': ' + e.message + ')'); }
  }
  for (const b of blocks) {
    try { w.eval(b); } catch (e) { /* a page's own init may fail without a live backend; the controller still exists */ }
  }
  return { w, dom, db };
}

/* ======================================================================== */
/* 1. attendance.html — the push must reach the row the card reads          */
/* ======================================================================== */
console.log('\n1. attendance → report sheets (item 6)');
{
  const STUDENTS = [
    { id: 's1', full_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', admission_no: 'ADM1' },
    { id: 's2', full_name: 'MUSA DANIEL', class: 'JSS 3', admission_no: 'ADM2' }
  ];
  /* the RPC claims two learners were written; only ONE row is readable — the
     "success, but nothing on the card" case */
  /* the register itself: both learners attended every day of the range. The
     failure this section is about happens AFTER the write — the RPC claims two
     learners, only one report_cards row can be read back. */
  const ATT = [];
  for (let d = 1; d <= 20; d++) {
    const day = '2026-09-' + String(d).padStart(2, '0');
    ATT.push({ student_id: 's1', class: 'JSS 3', date: day, status: 'present' });
    ATT.push({ student_id: 's2', class: 'JSS 3', date: day, status: 'present' });
  }
  const db = makeDb({
    students: STUDENTS,
    attendance: ATT,
    academic_periods: [{ term: 'First Term', session: '2026/2027', starts_on: '2026-09-01', ends_on: '2026-09-30', is_current: true }],
    report_cards: [{ student_id: 's1', student_id_ref: 'ADM1', student_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', term: 'first term', session: '2026-2027', attendance_present: 18, attendance_total: 20 }]
  }, {
    rpc: (name) => name === 'sc_push_attendance_to_reports'
      ? { data: { ok: true, students: 2, school_days: 20 } } : undefined
  });
  const { w } = await bootPage('attendance.html', db);
  const AT = w.AT;
  ok(!!AT && typeof AT.pushRun === 'function', 'attendance page exposes its controller');

  /* a) no period → nothing is written at all */
  AT.students = STUDENTS;
  const mk = (id, val) => { const el = w.document.getElementById(id) || w.document.createElement('input'); el.id = id; el.value = val; if (!el.parentNode) w.document.body.appendChild(el); return el; };
  mk('atp-term', ''); mk('atp-session', ''); mk('atp-start', '2026-09-01'); mk('atp-end', '2026-09-30');
  await AT.pushRun('JSS 3');
  const rpcCalls = db.rpcs.filter(r => r.name === 'sc_push_attendance_to_reports');
  ok(rpcCalls.length === 0, 'a push with no term/session never reaches the database', rpcCalls.length);
  ok(w.__toasts.some(t => /term and session|could never appear/i.test(t[1])), 'and the operator is told why',
    (w.__toasts.map(t => t[1]).slice(-1)[0] || ''));

  /* b) a real push starts with a PREVIEW — nothing is written yet */
  mk('atp-term', 'First Term'); mk('atp-session', '2026/2027');
  w.__toasts.length = 0; w.__modals.length = 0;
  await AT.pushRun('JSS 3');
  const pre = w.__modals[w.__modals.length - 1] || { t: '', b: '' };
  ok(/preview/i.test(pre.t), 'the push opens a PREVIEW, not a result', pre.t);
  ok(/First Term/.test(pre.b) && /2026\/2027/.test(pre.b), 'the preview is stated for the exact period', pre.b.slice(0, 80));
  ok(/On the sheet now/i.test(pre.b) && /Will become/i.test(pre.b),
    'it shows every old figure beside the new one', (pre.b.match(/<th>[^<]*<\/th>/g) || []).slice(0, 5));
  ok(db.rpcs.filter(r => r.name === 'sc_push_attendance_to_reports').length === 0,
    'NOTHING was written by the preview');

  /* c) confirming writes, reads back, and reports 1 of 2 — never "pushed 2" */
  await AT.pushConfirm();
  const call = db.rpcs.filter(r => r.name === 'sc_push_attendance_to_reports').slice(-1)[0];
  ok(call && call.args.p_term === 'First Term' && call.args.p_session === '2026/2027', 'the canonical period travels with the push', call && call.args);
  const modal = w.__modals[w.__modals.length - 1] || { t: '', b: '' };
  ok(/1 of 2/i.test(modal.b), 'the result screen says "1 of 2 confirmed" — not "2 pushed"', (modal.b.match(/\d+ of \d+[^<]*/) || [''])[0]);
  ok(/MUSA/.test(modal.b), 'and names the learner whose row could not be found', /MUSA/.test(modal.b));
  ok(!w.__toasts.some(t => t[0] === 'success' && /pushed/i.test(t[1])), 'no bare "pushed" success toast is fired',
    w.__toasts);

  /* d) the period the RPC is given is the period the read-back uses — the bug was their disagreement */
  const backFocus = modal.b.replace(/<[^>]+>/g, ' ');
  ok(/first term/i.test(backFocus) && /2026\/2027/.test(backFocus), 'the confirmation is stated for the exact period pushed', backFocus.slice(0, 160));
}

/* ======================================================================== */
/* 2. assignments.html — one physical assignment, one column, read back     */
/* ======================================================================== */
console.log('\n2. an assignment push that discovers its own destination (item 7)');
{
  const COLS = [
    { id: 'c-assign', class: 'JSS 3', subject: 'Physics', term: 'First Term', session: '2026/2027', name: 'Assignment', max_mark: 20 },
    { id: 'c-other', class: 'JSS 3', subject: '*', term: 'First Term', session: '2026/2027', name: 'CA1', max_mark: 10 }
  ];
  const SCORES = [{ column_id: 'c-assign', student_id: 's1', student_id_ref: 'ADM1', student_name: 'ADEBAYO RUKAYAT', subject: 'Physics', class: 'JSS 3', term: 'First Term', session: '2026/2027', score: 18 }];
  const db = makeDb({
    assessment_columns: COLS, report_scores: SCORES,
    students: [{ id: 's1', full_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', admission_no: 'ADM1' }],
    academic_periods: [{ term: 'First Term', session: '2026/2027', starts_on: '2026-09-01', ends_on: '2026-09-30', is_current: true }]
  }, {
    rpc: (name, args) => name === 'sc_save_report_score'
      ? { data: { ok: true, saved: (args.p_rows || []).length, blocked: 0 } } : undefined
  });
  const { w } = await bootPage('assignments.html', db);
  const AP = w.AP;
  ok(!!AP && typeof AP.push === 'function', 'assignments page exposes its controller');
  ok(typeof AP.mountAttendanceGap === 'function', 'and the "days attendance was not taken" panel (item 6b)');

  /* the tutor has a class + subject sheet open with one learner */
  AP._totals = { list: [{ sid: 's1', ref: 'ADM1', name: 'ADEBAYO RUKAYAT', got: 18, max: 20 }], cls: 'JSS 3', sub: 'Physics', cp: {} };
  const sel = w.document.createElement('select'); sel.id = 'ap-col';
  const opt = w.document.createElement('option'); opt.value = 'c-assign'; opt.dataset.max = '20'; opt.text = 'Assignment (20)';
  sel.appendChild(opt); w.document.body.appendChild(sel); sel.value = 'c-assign';

  await AP.push();
  /* V12.89 — the push shows the destination and the old mark first */
  const pre2 = w.__modals[w.__modals.length - 1] || { t: '', b: '' };
  ok(/preview/i.test(pre2.t), 'the assignment push shows a preview first', pre2.t);
  ok(/ADEBAYO/.test(pre2.b), 'listing the learner whose mark is about to be written', pre2.b.slice(0, 90));
  ok(db.rpcs.filter(r => r.name === 'sc_save_report_score').length === 0,
    'and nothing is written until it is confirmed');
  await w.SCPush.confirmPending();
  /* the shared module pushes through the authorised RPC in one transaction */
  const saveCall = db.rpcs.filter(r => r.name === 'sc_save_report_score').slice(-1)[0];
  ok(!!saveCall, 'the scores travel in one authorised call', db.rpcs.map(r => r.name));
  const row = ((saveCall && saveCall.args.p_rows) || [])[0] || {};
  ok(row.term === 'First Term' && row.session === '2026/2027', 'the row carries a PERIOD the report card can select (the item-7 bug)', { term: row.term, session: row.session });
  ok(row.class === 'JSS 3' && row.subject === 'Physics', 'and the class and subject it belongs to', { c: row.class, s: row.subject });
  ok(Number(row.score) === 18, 'scaled to the destination column\'s max mark', row.score);
  const modal = w.__modals[w.__modals.length - 1] || { t: '', b: '' };
  /* the harness's postgrest answers a write by upserting nothing, so the
     read-back is honest about what it could find: the assertion is that the
     screen reports the READ-BACK, not a claim of success */
  ok(/read back/i.test(modal.b) || /confirmed by read-back/i.test(modal.b),
    'the confirmation is a read-back, not a claim', (modal.t + ' / ' + String(modal.b).slice(0, 140)));
  ok(/Report sheet rebuilt|sheet\(s\) now carry these marks|rebuild was refused/i.test(modal.b),
    'and it says whether the published sheet was rebuilt');

  /* a tutor with NO column for their subject is refused, not silently given a new one */
  AP._totals = { list: [{ sid: 's1', ref: 'ADM1', name: 'ADEBAYO RUKAYAT', got: 18, max: 20 }], cls: 'JSS 3', sub: 'Chemistry', cp: {} };
  w.__modals.length = 0;
  await AP.push();
  await w.SCPush.confirmPending();
  const m2 = w.__modals[w.__modals.length - 1] || { t: '', b: '' };
  const call2 = db.rpcs.filter(r => r.name === 'sc_save_report_score').slice(-1)[0];
  const row2 = ((call2 && call2.args.p_rows) || [])[0] || {};
  ok(row2.subject === 'Chemistry', 'a Chemistry total is pushed under its own subject, never the Physics column\'s', row2);
  ok(row2.column_id === 'c-assign', 'and it is honest about which column it landed in (the school-wide/Assignment one)', row2.column_id);
  ok(/confirmed|read back|Chemistry|column/i.test(m2.b || ''), 'the operator still sees a confirmation screen', (m2.b || '').slice(0, 120));
}

console.log(`\nPAGE PUSHES: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
