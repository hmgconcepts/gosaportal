/* t99 — a broadsheet belongs to ONE class, and a learner is rated only in the
   subjects he offers (V12.94 round 61).
   Reproduces the uploaded JSS 1 sheet: other classes' students, senior subjects in
   a junior class, and a subject the learner offers but did not sit. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const data = {
  students: [
    { id: 'j1', full_name: 'Ada Obi', admission_no: 'JSS1/001', class: 'JSS 1', department: 'Other', status: 'active' },
    { id: 'j2', full_name: 'Bola Eze', admission_no: 'JSS1/002', class: 'JSS 1', department: 'Other', status: 'active' },
    { id: 's1', full_name: 'Chidi Okafor', admission_no: 'SSS3/001', class: 'SSS 3', department: 'Science', status: 'active' },
    { id: 's2', full_name: 'Ngozi Bello', admission_no: 'SSS3/002', class: 'SSS 3', department: 'Commercial', status: 'active' }
  ],
  subjects: [
    { name: 'Mathematics', level: '', department: '' },
    { name: 'Basic Science', level: 'JSS', department: '' },
    { name: 'Biology', level: 'SSS', department: 'Science' },
    { name: 'Economics', level: 'SSS', department: 'Commercial' }
  ],
  assessment_columns: [
    { id: 'c-bio', class: '*', subject: '*', term: 'Third Term', session: '2026/2027', name: 'Exam', max_mark: 60, position: 1 },
    { id: 'c-mth', class: '*', subject: '*', term: 'Third Term', session: '2026/2027', name: 'CA1', max_mark: 20, position: 2 }
  ],
  report_scores: [
    /* a JSS 1 learner, in the subjects she actually offers */
    { id: 'r1', column_id: 'c-bio', student_id: 'j1', student_id_ref: 'JSS1/001', student_name: 'Ada Obi', class: 'JSS 1', subject: 'Basic Science', term: 'Third Term', session: '2026/2027', score: 48 },
    { id: 'r2', column_id: 'c-mth', student_id: 'j1', student_id_ref: 'JSS1/001', student_name: 'Ada Obi', class: 'JSS 1', subject: 'Mathematics', term: 'Third Term', session: '2026/2027', score: 15 },
    /* an SSS 3 learner in the SAME school-wide column — must never appear on JSS 1 */
    { id: 'r3', column_id: 'c-bio', student_id: 's1', student_id_ref: 'SSS3/001', student_name: 'Chidi Okafor', class: 'SSS 3', subject: 'Biology', term: 'Third Term', session: '2026/2027', score: 55 },
    /* a senior Science learner, and a Commercial learner rated in a Science subject */
    { id: 'r4', column_id: 'c-mth', student_id: 's1', student_id_ref: 'SSS3/001', student_name: 'Chidi Okafor', class: 'SSS 3', subject: 'Mathematics', term: 'Third Term', session: '2026/2027', score: 17 },
    { id: 'r5', column_id: 'c-bio', student_id: 's2', student_id_ref: 'SSS3/002', student_name: 'Ngozi Bello', class: 'SSS 3', subject: 'Biology', term: 'Third Term', session: '2026/2027', score: 40 },
    { id: 'r6', column_id: 'c-mth', student_id: 's2', student_id_ref: 'SSS3/002', student_name: 'Ngozi Bello', class: 'SSS 3', subject: 'Economics', term: 'Third Term', session: '2026/2027', score: 18 }
  ]
};

function builder(table) {
  const q = {
    _eq: [], _in: [], _limit: 8000,
    select() { return q; }, order() { return q; }, limit(n) { q._limit = n; return q; },
    eq(k, v) { q._eq.push([k, v]); return q; }, in(k, v) { q._in.push([k, v]); return q; },
    maybeSingle() { const r = apply(); return Promise.resolve({ data: r[0] || null, error: null }); },
    then(res) { return Promise.resolve({ data: apply(), error: null }).then(res); }
  };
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
global.SCHOOL = { name: 'God of Seed Academy' };
global.toast = () => {};

const S = (await import(path.join(root, 'assets/js/subject-scope.js'))).default || globalThis.SCSubjects;
const src = fs.readFileSync(path.join(root, 'assets/js/report-engine.js'), 'utf8');
const RE = new Function('window', 'document', 'localStorage', 'navigator', src + '\n;return ReportEngine;')(global, global.document, global.localStorage, global.navigator);
RE.init({ from: builder, rpc: async () => ({ data: [], error: null }) });

let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x !== undefined ? ' — ' + JSON.stringify(x).slice(0, 300) : '')); } };

console.log('t99 — one class per sheet, one syllabus per learner\n');

console.log('1. The syllabus rules');
const jss = S.offerings(data.subjects, { class: 'JSS 1' });
const sci = S.offerings(data.subjects, { class: 'SSS 3', department: 'Science' });
const com = S.offerings(data.subjects, { class: 'SSS 3', department: 'Commercial' });
ok(jss.includes('Basic Science') && !jss.includes('Biology'), 'a JSS class gets junior subjects, never senior ones', jss);
ok(sci.includes('Biology') && !sci.includes('Economics'), 'an SSS Science learner gets Science + general', sci);
ok(com.includes('Economics') && !com.includes('Biology'), 'an SSS Commercial learner gets Commercial + general', com);
ok(sci.includes('Mathematics'), 'general subjects reach every department', sci);

console.log('\n2. A JSS 1 class broadsheet');
const jssHtml = await RE.renderClass({ class: 'JSS 1', term: 'Third Term', session: '2026/2027' });
ok(/CLASS BROADSHEET/.test(jssHtml), 'the sheet is produced');
ok(!/Chidi Okafor/.test(jssHtml) && !/Ngozi Bello/.test(jssHtml), 'no learner from another class appears', { chidi: /Chidi/.test(jssHtml), ngozi: /Ngozi/.test(jssHtml) });
ok(/Ada Obi/.test(jssHtml) && /Bola Eze/.test(jssHtml), 'the class its own learners do');
ok(!/Biology/.test(jssHtml), 'a senior Science subject is not a column on a junior sheet');
ok(/Basic Science/.test(jssHtml), 'a junior subject that carries marks is a column');
ok(/Mathematics/.test(jssHtml), 'a subject a learner offers but has not sat still prints');

console.log('\n3. An SSS 3 broadsheet, by department');
const sssHtml = await RE.renderClass({ class: 'SSS 3', term: 'Third Term', session: '2026/2027' });
ok(/Chidi Okafor/.test(sssHtml) && /Ngozi Bello/.test(sssHtml), 'both senior learners are on it');
ok(!/Ada Obi/.test(sssHtml), 'and no junior learner is');
ok(/Biology/.test(sssHtml) && /Mathematics/.test(sssHtml), 'Science and general subjects print');

console.log('\n4. The learner who missed the paper is still rated');
const rows = (await RE.loadContext({ class: 'JSS 1', term: 'Third Term', session: '2026/2027' })).rows;
const bola = rows.filter(r => r.student_name === 'Bola Eze');
ok(bola.length >= 1, 'Bola (no marks at all) still has rows', bola.length);
ok(rows.some(r => r.student_name === 'Ada Obi' && /mathematics/i.test(r.subject)), 'Ada keeps the subject she offers');

console.log('\n5. Columns the system made for itself are found');
const plan = S.purgePlan([
  { id: 'x1', name: 'assignment.BSVRWT(5)', source: 'cbt' },
  { id: 'x2', name: 'CBT/Online Exam.7USMVG(10)', source: 'cbt' },
  { id: 'x3', name: 'CA1', source: 'manual' },
  { id: 'x4', name: 'Attendance', source: 'manual' }
]);
ok(plan.count === 2, 'exactly the two machine-made headings are scheduled', plan.headings);
ok(plan.headings.join(' ').indexOf('CA1') === -1, 'the admin\'s CA1 is kept');

console.log('\n' + (fail ? 'CLASS SCOPE FAILED: ' : 'CLASS SCOPE OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
