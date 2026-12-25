/* t101 — the results-processing console belongs to one class (V12.94 round 62).
   It asked for columns with an exact class match, so the admin's school-wide columns
   were invisible ("the class has no columns") and marks were counted for learners of
   other classes. Both are proven fixed here by running the REAL processor. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const data = {
  students: [
    { id: 'j1', full_name: 'Ada Obi', admission_no: 'JSS1/001', class: 'JSS 1', status: 'active' },
    { id: 's1', full_name: 'Chidi Okafor', admission_no: 'SSS3/001', class: 'SSS 3', status: 'active' }
  ],
  subjects: [{ name: 'Mathematics', level: '', department: '' }],
  assessment_columns: [
    { id: 'c1', class: '*', subject: '*', term: 'Third Term', session: '2026/2027', name: 'Attendance', max_mark: 10, position: 1 },
    { id: 'c2', class: '*', subject: '', term: 'Third Term', session: '2026/2027', name: 'CA1', max_mark: 20, position: 2 }
  ],
  report_scores: [
    { id: 'r1', column_id: 'c1', student_id: 'j1', student_id_ref: 'JSS1/001', student_name: 'Ada Obi', class: 'JSS 1', subject: 'Mathematics', term: 'Third Term', session: '2026/2027', score: 8 },
    { id: 'r2', column_id: 'c2', student_id: 'j1', student_id_ref: 'JSS1/001', student_name: 'Ada Obi', class: 'JSS 1', subject: 'Mathematics', term: 'Third Term', session: '2026/2027', score: 15 },
    { id: 'r3', column_id: 'c1', student_id: 's1', student_id_ref: 'SSS3/001', student_name: 'Chidi Okafor', class: 'SSS 3', subject: 'Biology', term: 'Third Term', session: '2026/2027', score: 9 }
  ],
  report_cards: [], midterm_report_cards: [], affective_traits: [], psychomotor_traits: [], report_comments: [],
  attendance: [], classes: [], academic_periods: []
};
function builder(table) {
  const q = { _eq: [], _in: [], _limit: 8000,
    select() { return q; }, order() { return q; }, limit(n) { q._limit = n; return q; },
    eq(k, v) { q._eq.push([k, v]); return q; }, in(k, v) { q._in.push([k, v]); return q; },
    maybeSingle() { const r = apply(); return Promise.resolve({ data: r[0] || null, error: null }); },
    then(res) { return Promise.resolve({ data: apply(), error: null }).then(res); } };
  function apply() {
    let out = (data[table] || []).slice();
    for (const [k, v] of q._eq) out = out.filter(r => String(r[k]) === String(v));
    for (const [k, v] of q._in) out = out.filter(r => v.map(String).includes(String(r[k])));
    return out.slice(0, q._limit);
  }
  return q;
}
global.window = global;
global.document = { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, dataset: {}, appendChild() {}, setAttribute() {}, classList: { add() {}, remove() {} } }) };
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
global.navigator = { language: 'en' };
global.sb = { from: builder, rpc: async () => ({ data: {}, error: null }) };
global.SCHOOL = { name: 'God of Seed Academy' };
global.toast = () => {};

const S = (await import(path.join(root, 'assets/js/subject-scope.js'))).default || globalThis.SCSubjects;
global.SCSubjects = S;
const src = fs.readFileSync(path.join(root, 'assets/js/result-processing.js'), 'utf8');
const RP = new Function('window', 'document', 'localStorage', 'navigator', 'module', src + '\n;return (typeof RP!=="undefined")?RP:module.exports;')(global, global.document, global.localStorage, global.navigator, { exports: {} });

let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x !== undefined ? ' — ' + JSON.stringify(x).slice(0, 300) : '')); } };

console.log('t101 — the results processor, one class at a time\n');
const audit = await RP.runAudit('JSS 1', 'Third Term', '2026/2027');
const flat = JSON.stringify(audit || {});

console.log('1. The admin\'s school-wide headings are seen');
ok(/Attendance/.test(flat), 'the school-wide Attendance column is part of the audit');
ok(/CA1/.test(flat), 'and the empty-subject CA1 column too');

console.log('\n2. No learner of another class is counted');
ok(!/Chidi Okafor/.test(flat), 'the SSS 3 learner is not in the JSS 1 audit', (flat.match(/Chidi[^"]*/) || [''])[0]);
ok(/Ada Obi/.test(flat), 'the JSS 1 learner is');

console.log('\n' + (fail ? 'RESULTS PROCESSING FAILED: ' : 'RESULTS PROCESSING OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
