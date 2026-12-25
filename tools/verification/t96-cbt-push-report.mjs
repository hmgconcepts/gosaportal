/* t96 — after a CBT push, the operator gets a page that can be audited (V12.94 round 58).
   Item 6/7: the live log must be followed by a full report — per exam, per class,
   per subject, into which heading, how many learners — plus a scoresheet preview.
   Runs the real report-engine.js in Node with a stubbed modal. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let captured = { title: '', body: '', buttons: '' };
global.window = global;
global.document = {
  addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], baseURI: 'https://school/app/',
  createElement: () => ({ style: {}, dataset: {}, appendChild() {}, setAttribute() {}, classList: { add() {}, remove() {} }, click() {} })
};
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
global.navigator = { language: 'en' };
global.SCHOOL = { name: 'God of Seed Academy' };
global.toast = () => {};
global.closeModal = () => {};
global.openModal = (title, body, buttons) => { captured = { title, body, buttons }; };
global.URL = { createObjectURL: () => 'blob:x' };

const src = fs.readFileSync(path.join(root, 'assets/js/report-engine.js'), 'utf8');
const RE = new Function('window', 'document', 'localStorage', 'navigator', src + '\n;return ReportEngine;')(global, global.document, global.localStorage, global.navigator);
RE.sb = { from: () => ({ select: () => ({ order: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }), eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }), rpc: async () => ({ data: [], error: null }) };

let pass = 0, fail = 0;
const ok = (cond, label, extra) => { if (cond) { pass++; console.log('  PASS ' + label); } else { fail++; console.log('  FAIL ' + label + (extra !== undefined ? ' — ' + JSON.stringify(extra).slice(0, 300) : '')); } };

RE._bulkCBT = { exams: [
  { id: 'e1', code: 'CBT-001', title: 'Biology Terminal', class: 'SSS 3', subject: 'Biology', term: 'Third Term', session: '2026/2027', assessment_type: 'exam' },
  { id: 'e2', code: 'CBT-002', title: 'Maths + English', class: 'SSS 3', subject: 'MULTI-SUBJECT (Mathematics + English)', term: 'Third Term', session: '2026/2027', assessment_type: 'midterm' }
] };

const out = {
  ok: true, saved: 42, verified: 41, exam_count: 2, total_results: 45,
  created_columns: 0, healed_columns: 0, skipped_unverified: 3, skipped_manual: 0, skipped_prep: 0,
  exams: [
    { exam: 'CBT-001', ok: true, saved: 22, verified: 22 },
    { exam: 'CBT-002', ok: true, saved: 20, verified: 19, message: 'multiplied across 2 subjects' }
  ],
  sheets: [], errors: []
};
const proof = { expected: 42, confirmed: 41, missing: ['Project'], rows: [] };
const failed = ['CBT-003 · Physics — statement timeout after splitting to one exam'];

console.log('t96 — the CBT push report page\n');
RE.showBulkCBTReport(out, ['e1', 'e2'], failed, proof);

console.log('1. The page reports what was written');
ok(/CBT bulk push — full report/.test(captured.title), 'a report page is opened after the push', captured.title);
ok(/42/.test(captured.body) && /score rows written/.test(captured.body), 'the number of rows written is on it');
ok(/read back from the card/.test(captured.body), 'and what the report card could actually read back');
ok(/raw results considered/.test(captured.body), 'and how many raw results were examined');
ok(/unverified — skipped/.test(captured.body) || /unverified/.test(captured.body), 'skips are named by reason');

console.log('\n2. Every exam is accounted for, one row each');
ok(/CBT-001/.test(captured.body) && /CBT-002/.test(captured.body), 'both exams appear');
ok(/SSS 3/.test(captured.body), 'with the class');
ok(/Biology/.test(captured.body) && /MULTI-SUBJECT/.test(captured.body), 'and the subject, including the multi-subject paper');
ok(/✅ 22/.test(captured.body) && /✅ 20/.test(captured.body), 'and the rows written per exam');

console.log('\n3. Nothing is hidden');
ok(/Headings the report card does not have/.test(captured.body) && /Project/.test(captured.body),
   'a heading the admin never designed is NAMED, not created');
ok(/did not go through — their marks were NOT changed/.test(captured.body) && /CBT-003/.test(captured.body),
   'a failed exam is named as failed, with the assurance the marks were not touched');

console.log('\n4. The scoresheet can be seen, not just believed');
ok(/Preview/.test(captured.buttons) && /previewSubjectSheet/.test(captured.buttons), 'a preview button is offered');
ok(/previewSubjectSheetAt\(0\)/.test(captured.buttons), 'each row previews ITS OWN class and subject', captured.buttons.slice(0, 200));
ok((RE._previewCtx || []).length === 2 && RE._previewCtx[0].class === 'SSS 3' && RE._previewCtx[0].subject === 'Biology',
   'the contexts are the pushed class and subject, not a guess', RE._previewCtx);
ok(/Download this report \(CSV\)/.test(captured.buttons), 'and the report itself can be downloaded');

console.log('\n5. A column the database created is reported as a fault');
RE.showBulkCBTReport(Object.assign({}, out, { created_columns: 2 }), ['e1'], [], proof);
ok(/2 column\(s\) were created/.test(captured.body), 'created columns are flagged loudly');

console.log('\n6. The CSV holds one row per exam');
const csv = RE.bulkReportCsv(out, ['e1', 'e2']);
const lines = csv.split('\n');
ok(lines.length === 3, 'header + two exams', lines.length);
ok(/CBT-001/.test(csv) && /CBT-002/.test(csv), 'both exams in the CSV');
ok(/"SSS 3"/.test(csv) && /"Biology"/.test(csv), 'class and subject columns filled');

console.log('\n' + (fail ? 'PUSH REPORT FAILED: ' : 'PUSH REPORT OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
