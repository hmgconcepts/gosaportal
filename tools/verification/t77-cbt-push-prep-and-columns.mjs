/* V12.88 (round 35, items 4 & 5) — the "Bulk push not committed" dialog.
   ---------------------------------------------------------------------------
   The screenshot said:

       ❌ Bulk push not committed
       This is a prep (rehearsal) assessment and may never be written to a
       report card. Its scores belong on the prep report.

   Two separate faults produced it, and this suite proves both are gone:

     5. ONE rehearsal exam in the selection killed the whole batch, with a
        message that named neither the exam nor the way forward. Prep exams are
        now separated in the preview, refused by name, and offered the one click
        that sends them to the prep report — where they belong.
     4. A tutor pushing his own exam created a NEW column beside his dedicated
        one, because the preview (and the server lookup) only ever matched
        subject='*' columns. A subject's own column is now resolved first.

   Run: node tools/verification/t77-cbt-push-prep-and-columns.mjs
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..');
let pass = 0, fail = 0;
const ok = (c, m, x) => c ? (pass++, console.log('  PASS', m))
  : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 600)));

/* ---------- DOM + storage stand-ins ---------- */
const els = {};
function el(id, extra) { return Object.assign({ id, value: '', checked: false, textContent: '', innerHTML: '', style: {}, dataset: {}, selectedOptions: [{ dataset: {}, text: 'Exam' }], classList: { add() { }, remove() { }, contains: () => false } }, extra || {}); }

function makeCtx(tables) {
  const ctx = {
    console, Date, Math, JSON, Number, String, Object, Array, Promise, parseInt, parseFloat, isNaN, RegExp, Set, Map,
    setTimeout, clearTimeout, alert: () => { }, confirm: () => true
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  ctx.localStorage = { _d: {}, getItem(k) { return this._d[k] == null ? null : this._d[k]; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
  ctx.document = {
    getElementById: (id) => els[id] || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() { },
    createElement: () => el('x')
  };
  ctx.__modals = [];
  ctx.openModal = (t, b, btns) => { ctx.__modals.push({ t, b, btns }); };
  ctx.closeModal = () => { };
  ctx.toasts = [];
  ctx.toast = (m, k) => { ctx.toasts.push([k || 'info', String(m)]); };
  ctx.__rpcs = [];
  const db = {
    from(t) {
      /* filters are honoured: a read-back that ignores eq() would confirm rows
         that are not in the destination, which is the bug we are testing. */
      const filters = [];
      const rows = () => (tables[t] || []).filter(r => filters.every(([c, o, v]) =>
        o === 'in' ? (v || []).map(String).includes(String(r[c])) : String(r[c] == null ? '' : r[c]) === String(v)));
      const q = {
        select() { return q; }, order() { return q; }, limit() { return q; },
        eq(c, v) { filters.push([c, 'eq', v]); return q; },
        in(c, v) { filters.push([c, 'in', v]); return q; },
        maybeSingle() { return Promise.resolve({ data: rows()[0] || null, error: null }); },
        single() { return Promise.resolve({ data: rows()[0] || null, error: null }); },
        upsert() { return Promise.resolve({ error: null }); },
        then(res) { return Promise.resolve(res({ data: rows(), error: null })); }
      };
      return q;
    },
    rpc(name, args) {
      ctx.__rpcs.push({ name, args });
      if (name === 'sc_purposes') return Promise.resolve({ data: [
        { slug: 'exam', label: 'Terminal Exam', report_eligible: true },
        { slug: 'midterm', label: 'Mid-term', report_eligible: true },
        { slug: 'assignment', label: 'Assignment', report_eligible: true },
        { slug: 'prep', label: 'Prep / Rehearsal', report_eligible: false }
      ], error: null });
      if (name === 'sc_prep_push_exam') return Promise.resolve({ data: { ok: true, saved: 12 }, error: null });
      if (name === 'sc_cbt_bulk_push_batch_v1') return Promise.resolve({ data: { ok: true, saved: 6, exam_count: 2, created_columns: 0, skipped_prep: 0 }, error: null });
      return Promise.resolve({ data: null, error: null });
    }
  };
  vm.createContext(ctx);
  for (const f of ['assets/js/term-context.js', 'assets/js/push-ledger.js', 'assets/js/report-engine.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  }
  ctx.sb = db;
  ctx.ReportEngine.sb = db;
  return ctx;
}

const EXAMS = [
  { id: 'e1', code: 'CBT-001', title: 'Physics Terminal', subject: 'Physics', class: 'JSS 3', term: 'First Term', session: '2026/2027', assessment_type: 'exam', report_column: 'CBT / Online Exam' },
  { id: 'e2', code: 'CBT-002', title: 'Chemistry Terminal', subject: 'Chemistry', class: 'JSS 3', term: 'First Term', session: '2026/2027', assessment_type: 'exam', report_column: 'CBT / Online Exam' },
  { id: 'e3', code: 'CBT-003', title: 'Physics Rehearsal', subject: 'Physics', class: 'JSS 3', term: 'First Term', session: '2026/2027', assessment_type: 'prep', report_column: 'CBT / Online Exam' }
];
const COLUMNS = [
  /* Physics has its OWN column; Chemistry only has the school-wide one */
  { id: 'p1', class: 'JSS 3', subject: 'Physics', term: 'First Term', session: '2026/2027', name: 'CBT / Online Exam', max_mark: 20, position: 1 },
  { id: 'g1', class: 'JSS 3', subject: '*', term: 'First Term', session: '2026/2027', name: 'CBT / Online Exam', max_mark: 10, position: 2 }
];

/* ---------- 1. prep is identified BEFORE a batch is built ---------- */
console.log('\n1. a rehearsal is separated before it can poison a batch (item 5)');
{
  const ctx = makeCtx({ assessment_columns: COLUMNS, cbt_exams: EXAMS, report_scores: [] });
  await ctx.ReportEngine.loadCBTPurposeRegistry();
  ok(ctx.ReportEngine.cbtPurposeReportEligible('exam') === true, 'a terminal exam is report-eligible');
  ok(ctx.ReportEngine.cbtPurposeReportEligible('prep') === false, 'a prep paper is not');
  ok(ctx.ReportEngine.cbtPurposeReportEligible('rehearsal-science') === false, 'an unregistered rehearsal name is still recognised as a rehearsal');
  ok(ctx.ReportEngine.cbtPurposeReportEligible('mock') === false, 'a mock is a rehearsal');

  /* the preview splits the list */
  els['be-preview'] = el('be-preview');
  ['be-class', 'be-subject', 'be-term', 'be-session', 'be-destination', 'be-purpose'].forEach(id => { els[id] = el(id); });
  els['be-class'].value = 'JSS 3'; els['be-term'].value = 'First Term'; els['be-session'].value = '2026/2027';
  els['be-destination'].value = '__exam__'; els['be-purpose'].value = 'all';
    ctx.ReportEngine._bulkCBT = { exams: EXAMS, counts: { e1: 20, e2: 18, e3: 9 }, countsUnknown: false, columns: COLUMNS };
  await ctx.ReportEngine.refreshCBTBulkPreview();
  const html = els['be-preview'].innerHTML;
  ok((ctx.ReportEngine._bulkCBT.filtered || []).length === 2, 'the batch contains the two report-eligible exams only', (ctx.ReportEngine._bulkCBT.filtered || []).length);
  ok((ctx.ReportEngine._bulkCBT.prepExams || []).length === 1, 'the rehearsal is held aside', (ctx.ReportEngine._bulkCBT.prepExams || []).length);
  ok(/rehearsal \(prep\) exam\(s\) are NOT part of this push/i.test(html), 'and the preview says so in words', html.slice(0, 160));
  ok(/CBT-003/.test(html), 'naming the rehearsal by code', (html.match(/CBT-003[^<]*/) || [''])[0]);
  ok(/Send these 1 to the prep report/i.test(html), 'and offering the one click that sends it where it belongs');
  ok(/prep report/i.test(html), 'explaining that a rehearsal lives on the prep report, not the card');
}

/* ---------- 2. the batch refuses a rehearsal by name ---------- */
/* V12.92 - POLICY CHANGE, ASKED FOR BY THE SCHOOL. V12.88 stopped the whole
   batch when one rehearsal was selected. That protected the real papers from
   being lost, but it also meant a tutor who ticked a practice paper had to go
   back and re-select: the push simply did not happen. The rehearsal is now SET
   ASIDE and named, and every real paper in the same selection is pushed. */
console.log('\n2. a rehearsal in the selection is set aside; the real paper is still pushed');
{
  const ctx = makeCtx({ assessment_columns: COLUMNS, cbt_exams: EXAMS, report_scores: [] });
  await ctx.ReportEngine.loadCBTPurposeRegistry();
  ctx.ReportEngine._bulkCBT = { exams: EXAMS, counts: { e1: 20, e3: 9 }, countsUnknown: false, columns: COLUMNS };
  ctx.document.querySelectorAll = () => [{ value: 'e1' }, { value: 'e3' }];
  await ctx.ReportEngine.executeBulkCBTPush();
  const m = ctx.__modals[ctx.__modals.length - 1] || { t: '', b: '', btns: '' };
  const rpc = ctx.__rpcs.filter(r => r.name === 'sc_cbt_bulk_push_batch_v1').pop();
  ok(!!rpc, 'the batch DOES reach the server for the real paper', ctx.__rpcs.map(r => r.name));
  ok(!!rpc && Array.isArray(rpc.args.p_exam_ids) && rpc.args.p_exam_ids.length === 1 && rpc.args.p_exam_ids[0] === 'e1',
    'and the rehearsal is not in it', rpc && rpc.args.p_exam_ids);
  ok(/CBT-003/.test(String(m.b)) || /CBT-003/.test(String(m.t)), 'the rehearsal is named, so nothing vanishes silently',
    (String(m.b).match(/CBT-003[^<]*/) || [''])[0]);
}
console.log('\n2b. a selection made up ONLY of rehearsals is still refused, with the remedy');
{
  const ctx = makeCtx({ assessment_columns: COLUMNS, cbt_exams: EXAMS, report_scores: [] });
  await ctx.ReportEngine.loadCBTPurposeRegistry();
  ctx.ReportEngine._bulkCBT = { exams: EXAMS, counts: { e3: 9 }, countsUnknown: false, columns: COLUMNS };
  ctx.document.querySelectorAll = () => [{ value: 'e3' }];
  await ctx.ReportEngine.executeBulkCBTPush();
  const m = ctx.__modals[ctx.__modals.length - 1] || { t: '', b: '', btns: '' };
  ok(/rehearsal cannot enter a report card/i.test(m.t), 'the dialog is about the rehearsal, not a generic failure', m.t);
  ok(!ctx.__rpcs.some(r => r.name === 'sc_cbt_bulk_push_batch_v1'), 'and nothing is sent to the server');
  ok(/Send them to the prep report/i.test(String(m.btns || '')), 'with a button that does the right thing', m.btns);
}

/* ---------- 3. the subject's own column, not a new one ---------- */
console.log('\n3. a tutor\'s own subject column is the destination (item 4)');
{
  const ctx = makeCtx({ assessment_columns: COLUMNS, cbt_exams: EXAMS, report_scores: [] });
  const physics = await ctx.SCPush.columnFor({ class: 'JSS 3', term: 'First Term', session: '2026/2027', name: 'CBT / Online Exam', subject: 'Physics' });
  ok(physics.column && physics.column.id === 'p1', 'the Physics exam lands in the Physics column (max 20)', physics.column && physics.column.id);
  const chem = await ctx.SCPush.columnFor({ class: 'JSS 3', term: 'First Term', session: '2026/2027', name: 'CBT / Online Exam', subject: 'Chemistry' });
  ok(chem.column && chem.column.id === 'g1', 'a subject with no column of its own still uses the school-wide one');
  ok(chem.column.max_mark === 10, 'and respects that column\'s own maximum');
}

/* ---------- 4. success is proven by a read-back ---------- */
console.log('\n4. "pushed" is proven, not claimed (item 5)');
{
  const SCORES = [
    { column_id: 'p1', student_id: 's1', student_id_ref: 'ADM1', student_name: 'ADEBAYO RUKAYAT', subject: 'Physics', class: 'JSS 3', term: 'First Term', session: '2026/2027', score: 17 },
    { column_id: 'g1', student_id: 's1', student_id_ref: 'ADM1', student_name: 'ADEBAYO RUKAYAT', subject: 'Chemistry', class: 'JSS 3', term: 'First Term', session: '2026/2027', score: 8 }
  ];
  const ctx = makeCtx({ assessment_columns: COLUMNS, cbt_exams: EXAMS, report_scores: SCORES });
  ctx.ReportEngine._bulkCBT = { exams: EXAMS, counts: {}, countsUnknown: false, columns: COLUMNS };
  const proof = await ctx.ReportEngine.verifyCBTPush(['e1', 'e2'], '__exam__', { saved: 2 });
  ok(proof && proof.confirmed === 2, 'both pushed rows are read back from the destination columns', proof && proof.confirmed);
  ok(proof.rows.some(r => r.subject === 'Physics' && Number(r.score) === 17), 'the Physics mark is in the Physics column', proof.rows);
  ok(proof.rows.some(r => r.subject === 'Chemistry' && Number(r.score) === 8), 'the Chemistry mark is in the school-wide column');
}

console.log(`\nCBT PUSH: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
