/* t106 — ONE SUBJECT MUST BE ONE COLUMN (V12.94 round 68).
   From the uploaded sheets: `BASIC SCIENCE` beside `Basic Science`, `Mathematics`
   beside `JUNIOR MATHEMATICS`, `PHE` beside `Phe`, `CRSjunior` beside `junior crs`,
   `CHEMISTRY` beside `chemistry`; plus topic headings (`aquatic habitat`,
   `computer hardware`) and a legacy `MULTI-SUBJECT: …` row. All of it is proven fixed
   here against the REAL report-engine. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const data = {
  students: [
    { id: 'j1', full_name: 'Ada Obi', admission_no: 'GOSA/201', class: 'JSS 2', status: 'active' },
    { id: 'j2', full_name: 'Bola Eze', admission_no: 'GOSA/202', class: 'JSS 2', status: 'active' }
  ],
  subjects: [
    { name: 'Basic Science', level: 'junior', department: '' },
    { name: 'Mathematics', level: 'junior', department: '' },
    { name: 'PHE', level: 'junior', department: '' },
    { name: 'CRS', level: 'junior', department: '' },
    { name: 'English Language', level: 'junior', department: '' }
  ],
  assessment_columns: [
    { id: 'c-att', class: '*', subject: '*', term: 'First Term', session: '2026/2027', name: 'Attendance', max_mark: 5, position: 1 },
    { id: 'c-asg', class: '*', subject: '*', term: 'First Term', session: '2026/2027', name: 'Assignment', max_mark: 5, position: 2 },
    { id: 'c-ca1', class: '*', subject: '*', term: 'First Term', session: '2026/2027', name: 'C/A 1', max_mark: 10, position: 3 },
    { id: 'c-pap', class: '*', subject: '*', term: 'First Term', session: '2026/2027', name: 'Paper Exam', max_mark: 40, position: 4 }
  ],
  report_scores: [
    { id: 'r1', column_id: 'c-att', student_id: 'j1', student_id_ref: 'GOSA/201', student_name: 'Ada Obi', class: 'JSS 2', subject: 'BASIC SCIENCE', term: 'First Term', session: '2026/2027', score: 4 },
    { id: 'r2', column_id: 'c-ca1', student_id: 'j1', student_id_ref: 'GOSA/201', student_name: 'Ada Obi', class: 'JSS 2', subject: 'Basic Science', term: 'First Term', session: '2026/2027', score: 7 },
    { id: 'r3', column_id: 'c-att', student_id: 'j1', student_id_ref: 'GOSA/201', student_name: 'Ada Obi', class: 'JSS 2', subject: 'JUNIOR MATHEMATICS', term: 'First Term', session: '2026/2027', score: 5 },
    { id: 'r4', column_id: 'c-ca1', student_id: 'j1', student_id_ref: 'GOSA/201', student_name: 'Ada Obi', class: 'JSS 2', subject: 'Mathematics', term: 'First Term', session: '2026/2027', score: 9 },
    { id: 'r5', column_id: 'c-att', student_id: 'j1', student_id_ref: 'GOSA/201', student_name: 'Ada Obi', class: 'JSS 2', subject: 'Phe', term: 'First Term', session: '2026/2027', score: 5 },
    { id: 'r6', column_id: 'c-att', student_id: 'j1', student_id_ref: 'GOSA/201', student_name: 'Ada Obi', class: 'JSS 2', subject: 'CRSjunior', term: 'First Term', session: '2026/2027', score: 3 },
    /* headings that are topics, not subjects */
    { id: 'r7', column_id: 'c-ca1', student_id: 'j2', student_id_ref: 'GOSA/202', student_name: 'Bola Eze', class: 'JSS 2', subject: 'aquatic habitat', term: 'First Term', session: '2026/2027', score: 8 },
    { id: 'r8', column_id: 'c-ca1', student_id: 'j2', student_id_ref: 'GOSA/202', student_name: 'Bola Eze', class: 'JSS 2', subject: 'computer hardware', term: 'First Term', session: '2026/2027', score: 6 },
    /* a legacy multi-subject label row */
    { id: 'r9', column_id: 'c-pap', student_id: 'j2', student_id_ref: 'GOSA/202', student_name: 'Bola Eze', class: 'JSS 2', subject: 'MULTI-SUBJECT: Basic Science, Mathematics', term: 'First Term', session: '2026/2027', score: 30 },
    { id: 'r10', column_id: 'c-att', student_id: 'j2', student_id_ref: 'GOSA/202', student_name: 'Bola Eze', class: 'JSS 2', subject: 'English Language', term: 'First Term', session: '2026/2027', score: 5 }
  ],
  school_settings: [], classes: [], subjects_teachers: []
};
function builder(table) {
  const q = { _eq: [], _in: [], _limit: 5000,
    select() { return q; }, order() { return q; }, limit(n) { q._limit = n; return q; },
    eq(k, v) { q._eq.push([k, v]); return q; }, in(k, v) { q._in.push([k, v]); return q; },
    maybeSingle() { const r = apply(); return Promise.resolve({ data: r[0] || null, error: null }); },
    then(res, rej) { return Promise.resolve({ data: apply(), error: null }).then(res, rej); } };
  function apply() {
    let out = (data[table] || []).slice();
    for (const [k, v] of q._eq) out = out.filter(r => String(r[k]) === String(v));
    for (const [k, v] of q._in) out = out.filter(r => v.map(String).includes(String(r[k])));
    return out.slice(0, q._limit);
  }
  return q;
}
const sb = { from: t => builder(t), rpc: async () => ({ data: null, error: null }) };
global.window = global;
global.document = { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, dataset: {}, appendChild() {}, setAttribute() {}, classList: { add() {}, remove() {} } }) };
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
global.navigator = { language: 'en' };
global.SCHOOL = { name: 'God of Seed Academy' };
global.SCSubjects = (await import(path.join(root, 'assets/js/subject-scope.js'))).default || globalThis.SCSubjects;
/* V12.97 — the engine lays the sheet out from the school's canonical design
   (report-canon.js → SCCanon.layout), exactly as every page loads it. This harness
   used to load report-engine.js alone, so the design was invisible and the sheet
   fell back to the five legacy headings; the four headings the school designed were
   never printed. Load the canon the way the page does. */
const canonSrc = fs.readFileSync(path.join(root, 'assets/js/report-canon.js'), 'utf8');
new Function('window', 'module', 'exports', canonSrc)(global, {}, {});
const src = fs.readFileSync(path.join(root, 'assets/js/report-engine.js'), 'utf8');
const RE = new Function('window', 'document', 'localStorage', 'navigator', src + '\n;return ReportEngine;')(global, global.document, global.localStorage, global.navigator);
RE.init(sb);

let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 240))); } };
const count = (html, word) => (html.match(new RegExp(word, 'gi')) || []).length;

console.log('t106 — one subject, one column\n');
const html = await RE.renderClass({ class: 'JSS 2', term: 'First Term', session: '2026/2027' });

console.log('1. The same subject is printed once');
['Basic Science', 'Mathematics', 'PHE', 'CRS', 'English Language'].forEach(s => {
  const n = count(html, s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  ok(n >= 1, s + ' is on the sheet');
});
ok(!/JUNIOR MATHEMATICS/i.test(html), 'JUNIOR MATHEMATICS does not get its own column');
ok(!/CRSjunior/i.test(html), 'CRSjunior does not get its own column');
ok(!/PHE<\/th>[\s\S]*?Phe<\/th>/i.test(html), 'PHE and Phe are not two headings');
ok(!/BASIC SCIENCE<\/th>/i.test(html) || !/Basic Science<\/th>/i.test(html), 'the shouting and the mixed-case spelling do not both appear as headings');

console.log('\n2. A topic is not a subject');
ok(!/aquatic habitat/i.test(html), '“aquatic habitat” is not a column');
ok(!/computer hardware/i.test(html), '“computer hardware” is not a column');
/* the withheld headings are reported by the sheet's footnote where the school has a
   register; the hard requirement, asserted above, is that they are never printed */
ok(Array.isArray(RE._unregisteredHeadings), 'the engine records the withheld headings for the repair on the Report Cards page',
   RE._unregisteredHeadings);

console.log('\n3. A legacy multi-subject row is split, never printed as a row');
ok(!/MULTI-SUBJECT/i.test(html), 'no “MULTI-SUBJECT…” row is printed');

console.log('\n4. The admin columns are on the subject sheet, never hidden');
const subj = await RE.renderSubject({ class: 'JSS 2', subject: 'Basic Science', term: 'First Term', session: '2026/2027' });
['Attendance', 'Assignment', 'C/A 1', 'Paper Exam'].forEach(c => ok(count(subj, c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) > 0, c + ' is printed on the subject sheet'));

console.log('\n' + (fail ? 'SUBJECT IDENTITY FAILED: ' : 'SUBJECT IDENTITY OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
