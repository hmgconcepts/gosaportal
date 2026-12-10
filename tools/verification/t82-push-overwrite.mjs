/* V12.89 (round 35, items 1/2/4/5) — a push that overwrites, warns, and shows
   the old marks first.
   ---------------------------------------------------------------------------
   Every complaint this round had the same shape: the screen said "success", the
   card showed something else. The mark was written beside the column instead of
   into it, an old mark was silently kept, or the published sheet was never
   rebuilt. The push ledger now has three steps — plan, preview, write-and-rebuild
   — and this suite drives all three against a fake database:

     1. plan() classifies every row NEW / SAME / OVERWRITE by reading the
        destination columns, and a row from ANOTHER period is never mistaken for
        the same cell;
     2. preview() is a step, not a message: nothing is written, the old value is
        shown beside the new one, and the button says how many will be overwritten;
     3. cancelPending() writes nothing at all;
     4. confirmPending() writes, rebuilds the published sheet and rebuilds the
        ranks, and the success card reports what the READ-BACK found;
     5. pushAndShow() returns a preview (ok:null), never a silent success.

   Run: node tools/verification/t82-push-overwrite.mjs
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..');
let pass = 0, fail = 0;
const ok = (c, m, x) => c ? (pass++, console.log('  PASS', m))
  : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 700)));

/* ---------- fixtures ------------------------------------------------------ */
const COLUMNS = [
  { id: 'col-ass', class: 'JSS 3', subject: 'Mathematics', term: 'First Term', session: '2026/2027', name: 'Assignment', max_mark: 10, position: 1 },
  { id: 'col-cbt', class: 'JSS 3', subject: 'Mathematics', term: 'First Term', session: '2026/2027', name: 'CBT / Online Exam', max_mark: 20, position: 2 },
  { id: 'col-global', class: 'JSS 3', subject: '*', term: 'First Term', session: '2026/2027', name: 'Assignment', max_mark: 10, position: 3 }
];

/* what is on the sheet BEFORE the push */
const SCORES = [
  { id: 'r1', column_id: 'col-ass', student_id: 's1', student_id_ref: 'ADM1', student_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', subject: 'Mathematics', term: 'First Term', session: '2026/2027', score: 4 },
  { id: 'r2', column_id: 'col-ass', student_id: 's2', student_id_ref: 'ADM2', student_name: 'MUSA DANIEL', class: 'JSS 3', subject: 'Mathematics', term: 'First Term', session: '2026/2027', score: 7 },
  /* a row that belongs to a DIFFERENT term in the same column — the trap that
     made a push "succeed" while the card kept printing last term's mark */
  { id: 'r3', column_id: 'col-cbt', student_id: 's1', student_id_ref: 'ADM1', student_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', subject: 'Mathematics', term: 'Third Term', session: '2025/2026', score: 18 }
];

function harness(tables, rpcHandler) {
  const ctx = { console, Date, Math, JSON, Number, String, Object, Array, Promise, parseInt, parseFloat, RegExp, Set, Map, isNaN };
  ctx.window = ctx; ctx.globalThis = ctx;
  ctx.__modals = [];
  ctx.openModal = (t, b, btns) => ctx.__modals.push({ t, b, btns });
  ctx.closeModal = () => {};
  ctx.__toasts = [];
  ctx.toast = (m, k) => ctx.__toasts.push([k || 'info', String(m)]);
  ctx.__rpcs = [];
  ctx.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
  const db = {
    from(t) {
      const f = [];
      const rows = () => (tables[t] || []).filter(r => f.every(([c, o, v]) =>
        o === 'in' ? (v || []).map(String).includes(String(r[c])) : String(r[c] == null ? '' : r[c]) === String(v)));
      const q = {
        select() { return q; }, order() { return q; }, limit() { return q; },
        eq(c, v) { f.push([c, 'eq', v]); return q; },
        in(c, v) { f.push([c, 'in', v]); return q; },
        single() { return Promise.resolve({ data: rows()[0] || null, error: null }); },
        maybeSingle() { return Promise.resolve({ data: rows()[0] || null, error: null }); },
        upsert(p, o) {
          if (ctx.__upsertHook) return Promise.resolve(ctx.__upsertHook(t, p, o));
          const clash = (tables[t] || []).find(r => String(r.column_id) === String(p.column_id)
            && String(r.student_name || '').toLowerCase() === String(p.student_name || '').toLowerCase()
            && String(r.subject || '').toLowerCase() === String(p.subject || '').toLowerCase());
          if (clash) Object.assign(clash, p); else (tables[t] = tables[t] || []).push(Object.assign({ id: 'new-' + Math.random() }, p));
          return Promise.resolve({ data: [p], error: null });
        },
        then(res) { return Promise.resolve(res({ data: rows(), error: null })); }
      };
      return q;
    },
    rpc(name, args) {
      ctx.__rpcs.push({ name, args });
      if (rpcHandler) { const r = rpcHandler(name, args); if (r !== undefined) return Promise.resolve(r); }
      if (name === 'sc_save_report_score') {
        /* the server really writes: apply the rows so the READ-BACK is a test
           of the ledger and not of the stub */
        (args.p_rows || []).forEach(p => {
          const clash = (tables.report_scores || []).find(r => String(r.column_id) === String(p.column_id)
            && String(r.student_name || '').toLowerCase() === String(p.student_name || '').toLowerCase()
            && String(r.subject || '').toLowerCase() === String(p.subject || '').toLowerCase());
          if (clash) Object.assign(clash, p); else (tables.report_scores = tables.report_scores || []).push(Object.assign({ id: 'srv-' + Math.random() }, p));
        });
        return Promise.resolve({ data: { ok: true, saved: (args.p_rows || []).length }, error: null });
      }
      if (name === 'sc_reports_recompute') return Promise.resolve({ data: { ok: true, terminal: 4 }, error: null });
      if (name === 'sc_terminal_rank') return Promise.resolve({ data: { ok: true, ranked: 4 }, error: null });
      return Promise.resolve({ data: { ok: true }, error: null });
    }
  };
  vm.createContext(ctx);
  for (const f of ['assets/js/term-context.js', 'assets/js/push-ledger.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  }
  ctx.sb = db;
  return ctx;
}

const rows = [
  /* NEW: nothing on the sheet */
  { column_id: 'col-ass', student_id: 's3', student_id_ref: 'ADM3', student_name: 'OKON BLESSING', class: 'JSS 3', subject: 'Mathematics', term: 'First Term', session: '2026/2027', score: 9, source: 'assignment' },
  /* OVERWRITE: 4 → 8 */
  { column_id: 'col-ass', student_id: 's1', student_id_ref: 'ADM1', student_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', subject: 'Mathematics', term: 'First Term', session: '2026/2027', score: 8, source: 'assignment' },
  /* SAME: 7 stays 7 */
  { column_id: 'col-ass', student_id: 's2', student_id_ref: 'ADM2', student_name: 'MUSA DANIEL', class: 'JSS 3', subject: 'Mathematics', term: 'First Term', session: '2026/2027', score: 7, source: 'assignment' },
  /* OVERWRITE across periods: the stored row is Third Term, this is First Term */
  { column_id: 'col-cbt', student_id: 's1', student_id_ref: 'ADM1', student_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', subject: 'Mathematics', term: 'First Term', session: '2026/2027', score: 15, source: 'cbt:x1' }
];

console.log('\n1. plan() reads the sheet before anything is written');
const tables = { assessment_columns: COLUMNS.map(c => Object.assign({}, c)), report_scores: SCORES.map(r => Object.assign({}, r)) };
const ctx = harness(tables);
const SCPush = ctx.SCPush;
ok(!!SCPush && typeof SCPush.plan === 'function', 'the ledger exposes plan()');

const pl = await SCPush.plan({ sb: ctx.sb, rows });
ok(!pl.error, 'planning succeeded', pl.error);
ok(pl.fresh.length === 1, 'one mark is NEW', pl.fresh.length);
ok(pl.same.length === 1, 'one mark is already identical', pl.same.length);
ok(pl.overwrite.length === 2, 'two marks will be overwritten', pl.overwrite.length);
const ov1 = pl.overwrite.find(x => x.row.student_id === 's1' && x.row.column_id === 'col-ass');
ok(ov1 && ov1.oldScore === 4 && ov1.newScore === 8, 'the OLD value is carried for the preview (4 → 8)', ov1 && [ov1.oldScore, ov1.newScore]);
const ov2 = pl.overwrite.find(x => x.row.column_id === 'col-cbt');
ok(ov2 && ov2.otherPeriod === true, 'a mark from another term is flagged as a different cell', ov2 && ov2.otherPeriod);
ok(pl.cols.join(',') === 'col-ass,col-cbt', 'it plans only the columns actually being written', pl.cols);
ok(ctx.__rpcs.length === 0 && tables.report_scores.length === 3, 'planning wrote nothing');

console.log('\n2. the preview is a step, not a message');
const r1 = await SCPush.pushAndShow({ sb: ctx.sb, rows, title: 'Assignments → Report Cards' });
ok(r1 && r1.preview === true, 'pushAndShow returns a preview, not a success', r1 && r1.ok);
ok(r1.willOverwrite === 2 && r1.willWrite === 1, 'it says exactly how many of each', [r1.willOverwrite, r1.willWrite]);
ok(ctx.__modals.length === 1, 'one preview card is on screen', ctx.__modals.length);
const card = ctx.__modals[0];
ok(/preview/i.test(card.t), 'the card is titled as a preview', card.t);
ok(/OVERWRITTEN/.test(card.b), 'the card warns that marks will be overwritten');
ok(/ADEBAYO RUKAYAT/.test(card.b) && />4</.test(card.b) && />8</.test(card.b), 'the old and the new mark are both shown');
ok(/scpush-confirm/.test(card.btns), 'confirming is an explicit button press');
ok(/Overwrite 2/.test(card.btns), 'the button says how many it will overwrite', (card.btns || '').slice(0, 120));
ok(ctx.__rpcs.length === 0 && tables.report_scores.length === 3, 'NOTHING was written by the preview');
ok(SCPush.pending && SCPush.pending.plan, 'the job is held until a human decides');

console.log('\n3. cancel writes nothing');
SCPush.cancelPending();
ok(SCPush.pending === null, 'the job is dropped');
ok(ctx.__rpcs.length === 0 && tables.report_scores.length === 3, 'the database is untouched');

console.log('\n4. confirm writes, then rebuilds the sheet the card prints from');
const ctx2 = harness({ assessment_columns: COLUMNS.map(c => Object.assign({}, c)), report_scores: SCORES.map(r => Object.assign({}, r)) });
const P2 = ctx2.SCPush;
await P2.pushAndShow({ sb: ctx2.sb, rows, title: 'Assignments → Report Cards' });
const done = await P2.confirmPending();
ok(done && done.written === 4, 'four marks were written', done && done.written);
ok(done.verified === 4, 'all four were read back', done && done.verified);
ok((done.missing || []).length === 0, 'nothing is reported missing');
const rec = ctx2.__rpcs.filter(x => x.name === 'sc_reports_recompute');
ok(rec.length === 1, 'the published sheet was rebuilt exactly once', rec.length);
ok(rec[0].args.p_dry_run === false, 'the rebuild is a real one, not a dry run');
ok(rec[0].args.p_class === 'JSS 3' && /first term/i.test(rec[0].args.p_term), 'rebuilt for the pushed class and period', rec[0].args);
ok(ctx2.__rpcs.some(x => x.name === 'sc_terminal_rank'), 'the ranks were rebuilt too');
const written = ctx2.__rpcs.find(x => x.name === 'sc_save_report_score');
ok(written && written.args.p_rows.length === 4, 'the authorised RPC carried every row');
const card2 = ctx2.__modals[ctx2.__modals.length - 1];
ok(/Report sheet rebuilt/i.test(card2.b), 'the success card says the sheet was rebuilt');
ok(P2.pending === null, 'the job is cleared so a double click cannot write twice');

console.log('\n5. a refusal is reported as a refusal');
const ctx3 = harness({ assessment_columns: COLUMNS.map(c => Object.assign({}, c)), report_scores: [] }, (name) => {
  if (name === 'sc_save_report_score') return { data: { ok: false, error: 'Report card is locked for this class.' }, error: null };
});
/* the RPC refuses, and every fallback upsert fails too */
ctx3.__upsertHook = () => ({ data: null, error: { message: 'Report card is locked for this class.' } });
const P3 = ctx3.SCPush;
await P3.pushAndShow({ sb: ctx3.sb, rows: rows.slice(0, 1), title: 'CBT → Report Cards' });
const bad = await P3.confirmPending();
ok(bad && bad.written === 0, 'nothing is claimed to have been written', bad && bad.written);
const failCard = ctx3.__modals[ctx3.__modals.length - 1];
ok(/Nothing was written/i.test(failCard.t), 'the card says nothing was written', failCard.t);
ok(/locked/i.test(failCard.b), 'and repeats the server\'s reason', failCard.b.slice(0, 160));

console.log('\n6. every pusher goes through it');
for (const [file, label] of [['assignments.html', 'assignments'], ['attendance.html', 'attendance']]) {
  const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
  ok(/SCPush\.(pushAndShow|plan|show|preview)/.test(src) || /SCPush\.columnFor/.test(src), label + ' pushes through the ledger');
}
/* the CBT push lives in the engine, and that is where it must plan first */
const CBT = fs.readFileSync(path.join(ROOT, 'cbt.html'), 'utf8');
ok(/report-engine\.js/.test(CBT), 'the CBT page loads the report engine');
ok(/pushCBTToResults/.test(CBT), 'and pushes through it');
const ENG = fs.readFileSync(path.join(ROOT, 'assets/js/report-engine.js'), 'utf8');
const cbtPush = ENG.slice(ENG.indexOf('async pushCBTToResults'), ENG.indexOf('doCBTExport()'));
ok(/SCPush\.columnFor/.test(cbtPush), 'the CBT push resolves its destination column first');
ok(/SCPush\.plan\(/.test(cbtPush), 'it plans the marks before writing');
ok(/SCPush\.preview\(/.test(cbtPush), 'and shows the old values in a preview');
ok(/serverPush/.test(cbtPush), 'the write still runs in the server pipeline (guards intact)');
ok(/cbt_results/.test(cbtPush), 'the preview is built from the exam\'s verified results');
const ASS = fs.readFileSync(path.join(ROOT, 'assignments.html'), 'utf8');
ok(/collateAllSubjects/.test(ASS), 'a whole class of assignment points can be collated in one pass');
ok(/columnFor\(\{[\s\S]{0,80}name:\s*'Assignment'/.test(ASS), 'each subject resolves its OWN Assignment column', '');
ok(/AP\.collateAllSubjects\(\)/.test(ASS), 'and the button for it exists on the page');

console.log('\n' + (fail ? 'FAILED ' + fail + ' of ' + (pass + fail) : 'ALL PASS (' + pass + ' checks)'));
process.exit(fail ? 1 : 0);
