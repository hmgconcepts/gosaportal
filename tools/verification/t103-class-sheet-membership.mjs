/* t103 — WHO IS ON THE SHEET, AND WHICH SUBJECTS IT MAY PRINT (V12.94 round 64).
   Straight from the uploaded PDFs:
     • "Class Broadsheet — JSS 2" listed learners who are not in JSS 2 (a school-wide
       column collects every class's marks and the sheet listed whoever had a mark);
     • a "Coding and Robotics" column appeared on a junior sheet;
     • JSS 1 produced "No output generated" with no reason given.
   All three are proven fixed here by running the REAL report-engine.js in Node. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const data = {
  students: [
    { id: 'j1', full_name: 'Ada Obi', admission_no: 'GOSA/101', class: 'JSS 2', status: 'active' },
    { id: 'j2', full_name: 'Bola Eze', admission_no: 'GOSA/102', class: 'JSS 2', status: 'active' },
    { id: 'j3', full_name: 'Chika Nwosu', admission_no: 'GOSA/103', class: 'JSS2', status: 'active' },
    { id: 'j4', full_name: 'Dayo Bello', admission_no: 'GOSA/104', class: 'JSS 2', status: 'left' },
    { id: 'x1', full_name: 'STRAY SENIOR', admission_no: 'GOSA/901', class: 'SSS 3', status: 'active' }
  ],
  subjects: [
    { name: 'Mathematics', level: 'junior', department: '' },
    { name: 'Basic Science', level: 'junior', department: '' },
    { name: 'Coding and Robotics', level: 'primary', department: 'Robotics' },
    { name: 'Biology', level: 'senior', department: 'Science' }
  ],
  assessment_columns: [
    { id: 'c-att', class: '*', subject: '*', term: 'First Term', session: '2026/2027', name: 'Attendance', max_mark: 5, position: 1 },
    { id: 'c-asg', class: '*', subject: '*', term: 'First Term', session: '2026/2027', name: 'Assignment', max_mark: 5, position: 2 },
    { id: 'c-exam', class: '*', subject: 'Mathematics', term: 'First Term', session: '2026/2027', name: 'Exam', max_mark: 60, position: 3 }
  ],
  report_scores: [
    /* the class's own marks */
    { id: 'r1', column_id: 'c-att', student_id: 'j1', student_id_ref: 'GOSA/101', student_name: 'Ada Obi', class: 'JSS 2', subject: 'Mathematics', term: 'First Term', session: '2026/2027', score: 5 },
    { id: 'r2', column_id: 'c-exam', student_id: 'j1', student_id_ref: 'GOSA/101', student_name: 'Ada Obi', class: 'JSS 2', subject: 'Mathematics', term: 'First Term', session: '2026/2027', score: 41 },
    { id: 'r3', column_id: 'c-att', student_id: 'j2', student_id_ref: 'GOSA/102', student_name: 'Bola Eze', class: 'JSS 2', subject: 'Basic Science', term: 'First Term', session: '2026/2027', score: 4 },
    { id: 'r4', column_id: 'c-exam', student_id: 'j2', student_id_ref: 'GOSA/102', student_name: 'Bola Eze', class: 'JSS 2', subject: 'Basic Science', term: 'First Term', session: '2026/2027', score: 33 },
    /* THE LEAK: another class's learner whose mark sits in the same school-wide column */
    { id: 'r9', column_id: 'c-att', student_id: 'x1', student_id_ref: 'GOSA/901', student_name: 'STRAY SENIOR', class: 'SSS 3', subject: 'Mathematics', term: 'First Term', session: '2026/2027', score: 5 },
    /* a heading with marks that belong ONLY to the senior learner: must not become a JSS 2 subject */
    { id: 'r10', column_id: 'c-exam', student_id: 'x1', student_id_ref: 'GOSA/901', student_name: 'STRAY SENIOR', class: 'SSS 3', subject: 'Biology', term: 'First Term', session: '2026/2027', score: 50 }
  ],
  school_settings: [], classes: [], subjects_teachers: []
};
function builder(table) {
  const rows = () => (data[table] || []);
  const q = {
    _rows: null, _eq: [], _in: [], _limit: 5000,
    select() { return q; }, order() { return q; }, limit(n) { q._limit = n; return q; },
    eq(k, v) { q._eq.push([k, v]); return q; },
    in(k, v) { q._in.push([k, v]); return q; },
    maybeSingle() { const r = apply(); return Promise.resolve({ data: r[0] || null, error: null }); },
    then(res, rej) { return Promise.resolve({ data: apply(), error: null }).then(res, rej); }
  };
  function apply() {
    let out = rows();
    for (const [k, v] of q._eq) out = out.filter(r => String(r[k]) === String(v));
    for (const [k, v] of q._in) out = out.filter(r => v.map(String).includes(String(r[k])));
    return out.slice(0, q._limit);
  }
  return q;
}
const sb = { from: t => builder(t), rpc: async () => ({ data: [], error: null }) };

global.window = global;
global.document = { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, dataset: {}, appendChild() {}, setAttribute() {}, classList: { add() {}, remove() {} } }) };
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
global.navigator = { language: 'en' };
global.SCHOOL = { name: 'God of Seed Academy' };


global.SCSubjects = (await import(path.join(root, 'assets/js/subject-scope.js'))).default || globalThis.SCSubjects;
const filesrc = fs.readFileSync(path.join(root, 'assets/js/report-engine.js'), 'utf8');
const RE = new Function('window', 'document', 'localStorage', 'navigator', filesrc + '\n;return ReportEngine;')(global, global.document, global.localStorage, global.navigator);
RE.init(sb);

let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x !== undefined ? ' — ' + JSON.stringify(x).slice(0, 260) : '')); } };

console.log('t103 — the class sheet belongs to the class\n');

console.log('1. Only the class roster appears');
const html = await RE.renderClass({ class: 'JSS 2', term: 'First Term', session: '2026/2027' });
ok(/CLASS BROADSHEET/.test(html), 'a class broadsheet was produced');
ok(!/STRAY SENIOR/i.test(html), 'the SSS 3 learner with a mark in the same school-wide column is NOT on the JSS 2 sheet');
ok(/Ada Obi/.test(html) && /Bola Eze/.test(html), 'both JSS 2 learners are');
ok(/Chika Nwosu/.test(html), 'a learner whose class is spelled "JSS2" is still recognised as JSS 2');
ok(!/Dayo Bello/.test(html), 'a learner marked "left" is not printed');
ok(/3 students/.test(html), 'the header counts the roster, not the marks', (html.match(/\d+ students/) || [''])[0]);

console.log('\n2. Only subjects this class may offer');
ok(!/Coding and Robotics/i.test(html), '"Coding and Robotics" (primary/robotics) is not a JSS 2 column');
ok(!/Biology/i.test(html), 'a senior subject carried only by the stray learner does not become a JSS 2 column');
ok(/Mathematics/i.test(html) && /Basic Science/i.test(html), 'the subjects the class actually sits are there');

console.log('\n3. An empty class explains itself instead of saying nothing');
const emptyHtml = await RE.renderClass({ class: 'JSS 1', term: 'First Term', session: '2026/2027' });
ok(/here is exactly why/i.test(emptyHtml), 'the page states why no sheet was produced');
ok(/Class names in the database/i.test(emptyHtml) && /JSS 2/.test(emptyHtml), 'and lists the class spellings that exist');
ok(!/No output generated/.test(emptyHtml), 'not the bare "no output" message');

console.log('\n4. The logo is the school’s own, never a hard-coded generic file');
const L = RE._logoUrl();
ok(/gosa-logo\.png$/.test(L), 'with no uploaded crest the report uses the packaged GOSA crest', String(L).slice(0, 60));
ok(/^data:image\/svg\+xml/.test(RE._logoFallback()), 'and an embedded mark remains as the last-resort fallback so a report can never print empty');

console.log('\n' + (fail ? 'CLASS SHEET FAILED: ' : 'CLASS SHEET OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
