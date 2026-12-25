/* t95 — the broadsheets print one row per learner (V12.94 round 57).
   Reproduces the two faults from the uploaded PDFs:
     • the same learner repeated once per subject-spelling / name-spelling;
     • headings printed with nothing under them, because the columns were asked
       for by exact class and the admin's columns are school-wide;
     • a subject that the school never registered appearing on the class sheet.
   Runs the REAL report-engine.js in Node against a fake Supabase. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const data = {
  students: [
    { id: 's1', full_name: 'Chidi Okafor', admission_no: 'GoSA/001', class: 'SSS 3', status: 'active' },
    { id: 's2', full_name: 'Bisi Adeyemi', admission_no: 'GoSA/002', class: 'SSS 3', status: 'active' }
  ],
  subjects: [{ name: 'Biology' }, { name: 'Chemistry' }],
  assessment_columns: [
    { id: 'c-att', class: '*', subject: '*', term: 'Third Term', session: '2026/2027', name: 'Attendance', max_mark: 10, position: 1 },
    { id: 'c-asg', class: '*', subject: '*', term: 'Third Term', session: '2026/2027', name: 'Assignment', max_mark: 10, position: 2 },
    { id: 'c-bio', class: 'SSS 3', subject: 'Biology', term: 'Third Term', session: '2026/2027', name: 'Exam', max_mark: 60, position: 3 }
  ],
  report_scores: [
    /* Chidi, Biology — the same learner under three spellings of the subject */
    { id: 'r1', column_id: 'c-bio', student_id: 's1', student_id_ref: 'GoSA/001', student_name: 'Chidi Okafor', class: 'SSS 3', subject: 'Biology', term: 'Third Term', session: '2026/2027', score: 48 },
    { id: 'r2', column_id: 'c-att', student_id: 's1', student_id_ref: 'GoSA/001', student_name: 'CHIDI OKAFOR', class: 'SSS 3', subject: 'BIOLOGY', term: 'Third Term', session: '2026/2027', score: 9 },
    { id: 'r3', column_id: 'c-asg', student_id: 's1', student_id_ref: 'GoSA/001', student_name: 'Chidi  Okafor ', class: 'SSS 3', subject: 'Biology ', term: 'Third Term', session: '2026/2027', score: 8 },
    { id: 'r4', column_id: 'c-bio', student_id: 's2', student_id_ref: 'GoSA/002', student_name: 'Bisi Adeyemi', class: 'SSS 3', subject: 'Biology', term: 'Third Term', session: '2026/2027', score: 40 },
    /* a subject the school never registered, carrying no marks at all */
    { id: 'r5', column_id: 'c-att', student_id: 's2', student_id_ref: 'GoSA/002', student_name: 'Bisi Adeyemi', class: 'SSS 3', subject: 'MULTI-SUBJECT', term: 'Third Term', session: '2026/2027', score: null }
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

const src = fs.readFileSync(path.join(root, 'assets/js/report-engine.js'), 'utf8');
const RE = new Function('window', 'document', 'localStorage', 'navigator', src + '\n;return ReportEngine;')(global, global.document, global.localStorage, global.navigator);
RE.init(sb);

let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('  PASS ' + label); }
  else { fail++; console.log('  FAIL ' + label + (extra ? ' — ' + JSON.stringify(extra).slice(0, 260) : '')); }
};

console.log('t95 — broadsheet folding and column ownership\n');

console.log('1. One learner, one row (name spelled three ways)');
const names = RE.studentsFromRows(data.report_scores);
ok(names.length === 2, 'class sheet lists 2 learners, not 4', names);
ok(RE.studentKey({ admission_no: 'gosa/001' }) === RE.studentKey({ admission_no: 'GoSA/001' }), 'admission numbers are compared case-insensitively');
ok(RE.studentKey({ student_name: 'Chidi  Okafor ' }) === RE.studentKey({ student_name: 'chidi okafor' }), 'names are compared folded');

console.log('\n2. Subject broadsheet — the admin’s school-wide columns are loaded and the learner prints once');
const subjHtml = await RE.renderSubject({ class: 'SSS 3', subject: 'Biology', term: 'Third Term', session: '2026/2027' });
const bodyRows = (subjHtml.match(/<tr/g) || []).length;
const chidiRows = (subjHtml.match(/Chidi Okafor/gi) || []).length;
ok(/SUBJECT BROADSHEET/.test(subjHtml), 'a subject broadsheet was produced');
ok(chidiRows >= 1, 'Chidi is on the sheet', { chidiRows });
ok(bodyRows <= 3, 'no row per subject-spelling (a header plus two learners at most)', { bodyRows });
/* the assembler is what the sheet prints from: every school-wide column the
   admin designed must reach it as an assessment cell, whatever class it names */
const pack = await RE.loadAssessmentRows({ class: 'SSS 3', subject: '', term: 'Third Term', session: '2026/2027' }, data.students, {});
const cellNames = new Set();
(pack.rows || []).forEach(r => (r._assessmentCells || []).forEach(c => cellNames.add(String(c.name || ''))));
ok(cellNames.has('Attendance') && cellNames.has('Assignment'),
   'the school-wide Attendance and Assignment columns reach the sheet as cells', [...cellNames]);
ok((pack.rows || []).length === 3, 'and the assembler holds one row per learner per subject, not one per spelling', (pack.rows || []).map(r => r.subject));

console.log('\n3. Class broadsheet — one row per learner, only registered subjects');
const clsHtml = await RE.renderClass({ class: 'SSS 3', term: 'Third Term', session: '2026/2027' });
const clsChidi = (clsHtml.match(/Chidi Okafor/gi) || []).length;
const clsBisi = (clsHtml.match(/Bisi Adeyemi/gi) || []).length;
ok(/CLASS BROADSHEET/.test(clsHtml), 'a class broadsheet was produced');
ok(clsChidi === 1, 'Chidi appears exactly once on the class sheet', { clsChidi });
ok(clsBisi === 1, 'Bisi appears exactly once on the class sheet', { clsBisi });
ok((RE._droppedSubjects || []).includes('MULTI-SUBJECT'), 'the unregistered, mark-less subject is dropped from the subject columns', RE._droppedSubjects);
ok(/Not shown — not registered/.test(clsHtml), 'and the sheet NAMES it in a footnote instead of losing it silently');

console.log('\n' + (fail ? 'BROADSHEET FAILED: ' : 'BROADSHEET OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
