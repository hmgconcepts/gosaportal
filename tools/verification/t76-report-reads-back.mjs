/* V12.88 (round 35, items 3/6/7) — what the report card actually reads.
   ---------------------------------------------------------------------------
   The complaint was always the same shape: the push said success and the report
   card showed nothing. This suite loads the SHIPPED report-engine.js and asks it
   the question that matters — "given these rows in the database, what does the
   sheet print?" — for the four ways a correct push used to disappear:

     1. the column's period is spelled "first term · 2026-2027" (not the sheet's
        "First Term · 2026/2027")  → the whole assessment pack was discarded and
        the page fell back to the empty legacy table;
     2. the score row's period disagrees with its own column (a stale row);
     3. attendance was pushed into report_cards, and the sheet recomputed it from
        the raw register instead;
     4. comments / domains / health metrics were read by student_id alone, so a
        learner whose report row carries only NAME + ADMISSION NO got dashes.

   Run: node tools/verification/t76-report-reads-back.mjs
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..');
let pass = 0, fail = 0;
const ok = (c, m, x) => c ? (pass++, console.log('  PASS', m))
  : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 600)));

/* ---------- a PostgREST stand-in with BYTE-equality eq() ---------- */
function makeDb(tables) {
  const log = [];
  function builder(t) {
    const st = { filters: [], table: t };
    const match = (row) => st.filters.every(([col, op, val]) => {
      const v = row[col];
      if (op === 'eq') return String(v == null ? '' : v) === String(val);      /* byte equality, like PostgREST */
      if (op === 'in') return (val || []).map(String).includes(String(v));
      if (op === 'gte') return v != null && String(v) >= String(val);
      if (op === 'lte') return v != null && String(v) <= String(val);
      return true;
    });
    const q = {
      select() { return q; }, order() { return q; }, limit() { return q; },
      eq(col, val) { st.filters.push([col, 'eq', val]); return q; },
      in(col, val) { st.filters.push([col, 'in', val]); return q; },
      gte(col, val) { st.filters.push([col, 'gte', val]); return q; },
      lte(col, val) { st.filters.push([col, 'lte', val]); return q; },
      maybeSingle() { const rows = (tables[t] || []).filter(match); return Promise.resolve({ data: rows[0] || null, error: null }); },
      single() { const rows = (tables[t] || []).filter(match); return Promise.resolve({ data: rows[0] || null, error: null }); },
      upsert() { return Promise.resolve({ error: null }); },
      then(res) { log.push({ table: t, filters: st.filters.slice() }); return Promise.resolve(res({ data: (tables[t] || []).filter(match), error: null })); }
    };
    return q;
  }
  return { from: builder, rpc: () => Promise.resolve({ data: null, error: null }), __log: log };
}

/* ---------- the fixture: a class that HAS pushed marks ------------------ */
const COLUMNS = [
  { id: 'colA', class: 'JSS 3', subject: '*', term: 'first term', session: '2026-2027', name: 'CA1', max_mark: 10, position: 1, source: 'manual' },
  { id: 'colB', class: 'JSS 3', subject: '*', term: 'first term', session: '2026-2027', name: 'Assignment', max_mark: 20, position: 2, source: 'assignments' },
  { id: 'colC', class: 'JSS 3', subject: '*', term: 'first term', session: '2026-2027', name: 'Exam', max_mark: 70, position: 3, source: 'cbt' }
];
const SCORES = [
  { column_id: 'colA', student_id: 's1', student_id_ref: 'ADM1', student_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', subject: 'Physics', term: 'first term', session: '2026-2027', score: 8 },
  { column_id: 'colB', student_id: 's1', student_id_ref: 'ADM1', student_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', subject: 'Physics', term: 'first term', session: '2026-2027', score: 16 },
  { column_id: 'colC', student_id: 's1', student_id_ref: 'ADM1', student_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', subject: 'Physics', term: 'first term', session: '2026-2027', score: 56 },
  /* a stale row from LAST session sitting under this term's column */
  { column_id: 'colA', student_id: 's1', student_id_ref: 'ADM1', student_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', subject: 'Physics', term: 'First Term', session: '2025/2026', score: 2 }
];
const STUDENTS = [
  { id: 's1', full_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', admission_no: 'ADM1', status: 'active' },
  { id: 's2', full_name: 'MUSA DANIEL', class: 'JSS 3', admission_no: 'ADM2', status: 'active' }
];

function harness(tables) {
  const ctx = {
    console, Date, Math, JSON, Number, String, Object, Array, Promise, parseInt, parseFloat, isNaN, RegExp, Set, Map,
    setTimeout, clearTimeout
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  ctx.localStorage = { _d: {}, getItem(k) { return this._d[k] == null ? null : this._d[k]; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
  ctx.SCHOOL = { name: 'God of Seed Academy', currency: '₦', current_term: 'First Term', current_session: '2026/2027' };
  ctx.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() { } };
  ctx.getComputedStyle = () => ({ getPropertyValue: () => '' });
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'assets/js/term-context.js'), 'utf8'), ctx, { filename: 'term-context.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'assets/js/report-engine.js'), 'utf8'), ctx, { filename: 'report-engine.js' });
  ctx.sb = makeDb(tables);
  ctx.ReportEngine.sb = ctx.sb;
  return ctx;
}

/* ---------- 1. a period spelled differently still loads ----------------- */
console.log('\n1. the pushed marks appear even when the period is spelled differently');
{
  const ctx = harness({ assessment_columns: COLUMNS, report_scores: SCORES, students: STUDENTS, results: [] });
  const pack = await ctx.ReportEngine.loadAssessmentRows({ class: 'JSS 3', subject: '', term: 'First Term', session: '2026/2027', student: '' }, STUDENTS, { family: false });
  ok(pack.configured === true, 'the assessment pack is used (the sheet does not fall back to the empty legacy table)', pack.configured);
  ok((pack.columns || []).length === 3, 'all three columns are recognised despite "first term · 2026-2027"', (pack.columns || []).length);
  ok((pack.rows || []).length >= 1, 'and the learner has a row', (pack.rows || []).length);
  const row = (pack.rows || [])[0] || {};
  ok(!pack.periodMismatch, 'no period-mismatch flag is raised for a period that genuinely matches');
  /* the stale row from 2025/2026 must not be added to this term's marks */
  const total = Number(row.total || 0);
  ok(total === 80, 'only this term\'s marks are counted (8 + 16 + 56 = 80, not 82)', total);
}

/* ---------- 2. a real mismatch is reported, not hidden ------------------ */
console.log('\n2. when the periods genuinely disagree, the page says so');
{
  const ctx = harness({ assessment_columns: COLUMNS, report_scores: SCORES, students: STUDENTS, results: [] });
  const pack = await ctx.ReportEngine.loadAssessmentRows({ class: 'JSS 3', subject: '', term: 'Second Term', session: '2026/2027', student: '' }, STUDENTS, { family: false });
  ok(pack.configured === false, 'nothing is claimed to be configured for a term with no columns', pack.configured);
  ok(pack.periodMismatch === true, 'the mismatch is flagged', pack.periodMismatch);
  ok(/first term/i.test(String(pack.diagnostic || '')), 'and the diagnostic names the period the rows actually carry', pack.diagnostic);
}

/* ---------- 3. classes spelled differently --------------------------------- */
console.log('\n3. "JSS 3 " is the same class as "JSS 3"');
{
  const cols = COLUMNS.map(c => Object.assign({}, c, { class: 'jss3' }));
  const ctx = harness({ assessment_columns: cols, report_scores: SCORES, students: STUDENTS, results: [] });
  const pack = await ctx.ReportEngine.loadAssessmentRows({ class: 'JSS 3', subject: '', term: 'First Term', session: '2026/2027', student: '' }, STUDENTS, { family: false });
  ok(pack.configured === true && (pack.columns || []).length === 3, 'the columns are found through the widened class lookup', (pack.columns || []).length);
}

/* ---------- 4. attendance: the published number wins ---------------------- */
console.log('\n4. attendance shows the figure the office pushed (item 6)');
{
  const tables = {
    assessment_columns: COLUMNS, report_scores: SCORES, students: STUDENTS, results: [],
    report_cards: [{ student_id: 's1', student_id_ref: 'ADM1', student_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', term: 'first term', session: '2026-2027', attendance_present: 58, attendance_total: 62 }],
    attendance: [
      { student_id: 's1', date: '2026-09-01', status: 'present' },
      { student_id: 's1', date: '2026-09-02', status: 'absent' }
    ],
    academic_periods: [{ term: 'First Term', session: '2026/2027', starts_on: '2026-09-01', ends_on: '2026-12-12' }]
  };
  const ctx = harness(tables);
  const pub = await ctx.ReportEngine.loadPublishedAttendance({ student_id: 's1', student_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', term: 'First Term', session: '2026/2027' },
    { id: 's1', ref: 'ADM1', name: 'ADEBAYO RUKAYAT' }, { term: 'First Term', session: '2026/2027' });
  ok(pub && Number(pub.present) === 58 && Number(pub.total) === 62, 'the pushed report_cards figure is found through a differently-spelled period', pub);
  ok(pub && /attendance push/i.test(String(pub.source || '')), 'and it is labelled as the published figure', pub && pub.source);
}

/* ---------- 5. a learner identified only by name + admission no ---------- */
console.log('\n5. sidecars are found for a learner the row names but does not identify (item 2)');
{
  const ctx = harness({ assessment_columns: COLUMNS, report_scores: SCORES, students: STUDENTS, results: [],
    report_comments: [{ student_id: 's1', term: 'first term', session: '2026-2027', class_teacher_comment: 'A steady term.', principal_comment: 'Promoted.' }],
    affective_traits: [{ student_id: 's1', term: 'first term', session: '2026-2027', ratings: { Punctuality: 5, Neatness: 4 } }],
    psychomotor_traits: [{ student_id: 's1', term: 'first term', session: '2026-2027', data: { punctuality: '4 - Very Good' } }],
    student_term_metrics: [{ student_id: 's1', class: 'JSS 3', term: 'first term', session: '2026-2027', height_cm: 152, weight_kg: 41, measured_on: '2026-09-05' }]
  });
  const learner = ctx.ReportEngine.resolveLearner({ student_id: '', student_id_ref: 'ADM1', student_name: 'ADEBAYO RUKAYAT', class: 'JSS 3' }, STUDENTS);
  ok(learner.id === 's1' && learner.matched === true, 'the identity is resolved from the admission number alone', learner);
  const comments = await ctx.ReportEngine._learnerRows('report_comments', learner, { term: 'First Term', session: '2026/2027' });
  const picked = ctx.ReportEngine.pickPeriodRow(comments, { term: 'First Term', session: '2026/2027' });
  ok(picked && picked.class_teacher_comment === 'A steady term.', 'the comment is read despite "first term · 2026-2027"', picked);
  const aff = await ctx.ReportEngine._learnerRows('affective_traits', learner, { term: 'First Term', session: '2026/2027' });
  ok(aff.length === 1 && aff[0].ratings.Punctuality === 5, 'the affective row is found', aff.length);
  const metrics = await ctx.ReportEngine.loadStudentMetrics('', 'ADEBAYO RUKAYAT', 'JSS 3', 'First Term', '2026/2027', { student_id_ref: 'ADM1', student_name: 'ADEBAYO RUKAYAT', class: 'JSS 3' });
  ok(metrics && Number(metrics.height_cm) === 152, 'the height/weight measured at the start of term is read', metrics && metrics.height_cm);
  ok(ctx.ReportEngine.bmi(metrics) === 17.7, 'and the BMI on the sheet is computed from it', ctx.ReportEngine.bmi(metrics));
}

/* ---------- 6. the engine's own view of the cohort ----------------------- */
console.log('\n6. the sheet a parent receives');
{
  const ctx = harness({ assessment_columns: COLUMNS, report_scores: SCORES, students: STUDENTS, results: [],
    report_cards: [{ student_id: 's1', student_id_ref: 'ADM1', student_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', term: 'first term', session: '2026-2027', attendance_present: 58, attendance_total: 62 }],
    academic_periods: [{ term: 'First Term', session: '2026/2027', starts_on: '2026-09-01', ends_on: '2026-12-12' }] });
  let html = '';
  try {
    html = await ctx.ReportEngine.renderStudent({ student: 'ADM1 — ADEBAYO RUKAYAT', class: 'JSS 3', term: 'First Term', session: '2026/2027' });
  } catch (e) { html = 'ERROR: ' + e.message; }
  ok(!/^ERROR/.test(html), 'the sheet renders without throwing', String(html).slice(0, 200));
  ok(/58 \/ 62 days/.test(html), 'and carries the pushed attendance figure', (String(html).match(/[0-9]+ \/ [0-9]+ days/) || [''])[0]);
  ok(/Physics/.test(html), 'and the subject that was pushed');
  ok(!/undefined|NaN/.test(html), 'with no undefined/NaN anywhere on it');
}

console.log(`\nREPORT READ-BACK: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
