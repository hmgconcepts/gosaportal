/* V12.88 (round 35, items 3/4/5/6/7) — the shared period + push modules.
   ---------------------------------------------------------------------------
   These two modules are the reason a push can no longer say "successful" while
   the report card stays blank. This suite tests them directly, with a database
   stub that behaves like PostgREST byte-equality (the behaviour that caused the
   bug), so the tests describe the real failure and not a friendlier one.

   Run: node tools/verification/t75-period-and-push.mjs
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..');
let pass = 0, fail = 0;
const ok = (c, m, x) => c ? (pass++, console.log('  PASS', m))
  : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 500)));

/* ---------- load the two modules as the browser would ---------- */
const ctx = { console, Date, Math, JSON, Number, String, Object, Array, Promise, setTimeout, clearTimeout, isNaN, parseInt, parseFloat };
ctx.window = ctx; ctx.globalThis = ctx;
ctx.localStorage = {
  _d: {}, getItem(k) { return this._d[k] == null ? null : this._d[k]; },
  setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; }
};
vm.createContext(ctx);
for (const f of ['assets/js/term-context.js', 'assets/js/push-ledger.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
}
const SCTerm = ctx.SCTerm, SCPush = ctx.SCPush;
ok(!!SCTerm && !!SCPush, 'both modules load and expose themselves on window');

/* ---------- 1. one definition of "the same term" ---------- */
console.log('\n1. the period, spelled every way a school spells it');
ok(SCTerm.same('First Term', 'first term'), '"First Term" == "first term"');
ok(SCTerm.same('First Term', '1st term'), '"First Term" == "1st term"');
ok(SCTerm.same('First  Term ', 'FIRST-TERM'), 'spacing and dashes do not matter');
ok(!SCTerm.same('First Term', 'Second Term'), 'but two different terms are different');
ok(SCTerm.same('2026/2027', '2026-2027'), '"2026/2027" == "2026-2027"');
ok(SCTerm.same('2026/2027', '2026 2027'), '"2026/2027" == "2026 2027"');
ok(!SCTerm.same('2026/2027', '2027/2028'), 'but two different sessions are different');
ok(SCTerm.classEq('JSS 3', 'jss3') && SCTerm.classEq('JSS-3', 'JSS 3'), '"JSS 3" == "jss3" == "JSS-3"');
ok(!SCTerm.classEq('JSS 3', 'JSS 3A'), 'but "JSS 3" is not "JSS 3A"');
ok(SCTerm.cleanTerm('1st term') === 'First Term', 'cleanTerm normalises "1st term"');
ok(SCTerm.cleanSession('2026-2027') === '2026/2027', 'cleanSession normalises "2026-2027"');
ok(SCTerm.periodEq({ term: 'first term', session: '2026-2027' }, { term: 'First Term', session: '2026/2027' }),
  'a row saved as "first term · 2026-2027" belongs to "First Term · 2026/2027"');
ok(!SCTerm.periodEq({ term: 'first term', session: '2025/2026' }, { term: 'First Term', session: '2026/2027' }),
  'a row from last session does not');

/* ---------- 2. a push may not write a period-less row ---------- */
console.log('\n2. refusing to write a row no report card can ever select');
const noPeriod = SCTerm.requirePeriod({ term: '', session: '' });
ok(noPeriod.ok === false && /term and session/i.test(noPeriod.error.message), 'a push with no period is refused', noPeriod.ok);
ok(/never appear on a report card/i.test(noPeriod.error.message), 'and says why, in the bursar\'s terms');
ok(SCTerm.requirePeriod({ term: 'first term', session: '2026-2027' }).ok === true, 'a push with a period is allowed');
ok(SCTerm.requirePeriod({ term: 'first term', session: '2026-2027' }).term === 'First Term', 'and the period is canonicalised on the way in');

/* ---------- 3. the column the school meant ---------- */
console.log('\n3. finding the ONE column, instead of making a second one');
const COLS = [
  { id: 'c1', class: 'JSS 3', subject: '*', term: 'First Term', session: '2026/2027', name: 'CA1', max_mark: 10 },
  { id: 'c2', class: 'JSS 3', subject: 'Physics', term: 'First Term', session: '2026/2027', name: 'CBT / Online Exam', max_mark: 20 },
  { id: 'c3', class: 'JSS 3', subject: '*', term: 'First Term', session: '2026/2027', name: 'CBT / Online Exam', max_mark: 10 },
  { id: 'c4', class: 'JSS 3', subject: '*', term: 'Second Term', session: '2026/2027', name: 'CBT / Online Exam', max_mark: 10 }
];
const stub = (tables) => ({
  from(t) { const rows = tables[t] || []; const q = {
    select() { return q; }, order() { return q; }, limit() { return q; }, eq() { return q; }, in() { return q; },
    maybeSingle() { return Promise.resolve({ data: rows[0] || null, error: null }); },
    single() { return Promise.resolve({ data: rows[0] || null, error: null }); },
    upsert(p) { (tables.__writes = tables.__writes || []).push({ t, p }); return Promise.resolve({ error: null }); },
    then(res) { return Promise.resolve(res({ data: rows, error: null })); } }; return q; },
  rpc() { return Promise.resolve({ data: { ok: true, saved: 3 }, error: null }); }
});
ctx.sb = stub({ assessment_columns: COLS, report_scores: [] });

const physics = await SCPush.columnFor({ class: 'JSS 3', term: 'first term', session: '2026-2027', name: 'CBT / Online Exam', subject: 'Physics' });
ok(physics.column && physics.column.id === 'c2', 'the SUBJECT\'s own column wins over the school-wide one (item 4)', physics.column && physics.column.id);
ok(physics.reason === 'subject column', 'and the reason says so', physics.reason);

const generic = await SCPush.columnFor({ class: 'jss3', term: 'First Term', session: '2026/2027', name: 'CBT / Online Exam', subject: 'Chemistry' });
ok(generic.column && generic.column.id === 'c3', 'a subject with no column of its own falls back to the school-wide one', generic.column && generic.column.id);
ok(Array.isArray(generic.candidates) && generic.candidates.length >= 1, 'and the candidates are listed for the operator');

const wrongPeriod = await SCPush.columnFor({ class: 'JSS 3', term: 'Third Term', session: '2026/2027', name: 'CBT / Online Exam', subject: '' });
ok(!wrongPeriod.column && /No column exists for/i.test(wrongPeriod.reason), 'a column from another term is not silently reused', wrongPeriod.reason);
ok(/another period/i.test(wrongPeriod.reason), 'and the refusal names the periods the columns actually carry', wrongPeriod.reason);

const unknownName = await SCPush.columnFor({ class: 'JSS 3', term: 'First Term', session: '2026/2027', name: 'Physics Practical', subject: '' });
ok(!unknownName.column && /has no column called/i.test(unknownName.reason), 'an unknown column name lists what does exist', unknownName.reason);
ok(/CA1/.test(unknownName.reason), 'the list is real, not a generic message', unknownName.reason);

/* ---------- 4. write, then read back ---------- */
console.log('\n4. "pushed" now means "and I checked"');
const rows = [
  { column_id: 'c2', student_id: 's1', student_id_ref: 'ADM1', student_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', subject: 'Physics', term: 'First Term', session: '2026/2027', score: 14, source: 'cbt' },
  { column_id: 'c2', student_id: 's2', student_id_ref: 'ADM2', student_name: 'MUSA DANIEL', class: 'JSS 3', subject: 'Physics', term: 'First Term', session: '2026/2027', score: 11, source: 'cbt' }
];
/* the table returns only ONE of the two rows — the "written but not visible"
   case, exactly what a mis-keyed period or a dropped row looks like */
const tables = {
  assessment_columns: COLS,
  report_scores: [{ column_id: 'c2', student_id: 's1', student_id_ref: 'ADM1', student_name: 'ADEBAYO RUKAYAT', subject: 'Physics', class: 'JSS 3', term: 'First Term', session: '2026/2027', score: 14 }]
};
ctx.sb = stub(tables);
const res = await SCPush.save({ rows });
ok(res.written === 2, 'both rows were written', res.written);
ok(res.verified === 1, 'but only one is readable back — so the module does not claim two', res.verified);
ok(res.missing.length === 1 && /MUSA/.test(res.missing[0].student_name), 'the missing learner is named, not hidden', res.missing);
ok(res.ok === true && res.verified < res.written, 'and the result is reported as partial, never as a clean success');

/* a period-less push is stopped before any write happens */
const refused = await SCPush.save({ rows: [Object.assign({}, rows[0], { term: '', session: '' })] });
ok(refused.written === 0 && refused.code === 'NO_PERIOD', 'a period-less push writes NOTHING and says why (item 7)', refused.code);

/* ---------- 5. the card a human reads ---------- */
console.log('\n5. what the operator is told');
let shown = null;
ctx.openModal = (t, b, btns) => { shown = { t, b, btns }; };
ctx.closeModal = () => { };
SCPush.show({ title: 'Test', rows, written: 2, verified: 1, missing: [{ student_name: 'MUSA DANIEL' }] });
ok(shown && /1 of 2/.test(shown.b), 'a partial result says "1 of 2 confirmed", never "pushed 2"', shown && shown.b.slice(0, 120));
ok(shown && /could not be found again/i.test(shown.b), 'and explains that the read-back is what failed');
shown = null;
SCPush.show({ title: 'Test', rows, written: 2, verified: 2, missing: [], openHref: 'report-cards.html' });
ok(shown && /read back/i.test(shown.b) && /✅/.test(shown.b), 'a clean result says written AND read back');
ok(shown && /Open Report Cards/.test(String(shown.btns||'')), 'and offers the one click that proves it to the operator');

console.log(`\nPERIOD & PUSH: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
