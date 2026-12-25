/* t105 — A PUSH MAY NOT INVENT A COLUMN, AND ITS MARKS ARE NOT LOST (V12.94 r66).
   The uploaded cards and broadsheets showed the same two faults on every class:
     · headings like `Assignment · 7THGR8 (5)`, `CBT / Online Exam · 37U66V (10)`,
       `MULTI-SUBJECT: …`, `Section A`, `Subject 1` — invented by the push;
     · scores missing in the admin's own columns, because that is where the marks
       should have gone.
   This proves: the bulk push can no longer create a column at ANY setting; a category
   push lands in the admin's column even when the caller names another; and the engine
   refuses to print an invented heading. */
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { schemaText } from './schema-loader.mjs';

const H = new URL('.', import.meta.url).pathname;
const ROOT = H.replace(/tools\/verification\/$/, '');
const A = '55555555-5555-5555-5555-555555555555';
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS ' + m)) : (fail++, console.log('  FAIL ' + m + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 300)))); };

const db = await PGlite.create();
await db.exec(fs.readFileSync(H + 'pglite-boot.sql', 'utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$`);
await db.exec(schemaText(ROOT + 'database/complete-schema.sql'));
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
await db.exec(`insert into auth.users(id,email) values('${A}','t@x.t') on conflict do nothing;
  insert into profiles(id,full_name,role,status) values('${A}','Tutor','admin','approved') on conflict(id) do update set role='admin',status='approved'`);
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [A]);

const TERM = 'First Term', SESS = '2026/2027';
await db.exec(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source) values
 ('*','*','${TERM}','${SESS}','Assignment',5,1,0,'manual'),
 ('*','*','${TERM}','${SESS}','C/A 1',10,1,1,'manual'),
 ('*','*','${TERM}','${SESS}','CBT EXAM',20,1,2,'manual')`);
await db.exec(`insert into subjects(name) values('Biology') on conflict do nothing`);
await db.exec(`insert into classes(name) values('SSS 1') on conflict do nothing`);
const st = (await one(`insert into students(admission_no,full_name,class) values('GoSA/2026/0301','Abimbola Emmanuella','SSS 1') returning id`)).id;
const bank = JSON.stringify([{ id: 'q1', type: 'mcq', section: 'Biology', text: 'x', options: ['a', 'b'], answer: 'a', mark: 1 }]);
const mkExam = async (type, code, col) => (await one(`insert into cbt_exams(class,subject,assessment_type,code,duration_min,max_score,term,session,questions,is_open,report_column)
  values('SSS 1','Biology',$1,$2,30,20,$3,$4,$5::jsonb,true,$6) returning id`, [type, code, TERM, SESS, bank, col])).id;
const mkResult = async (exam) => one(`insert into cbt_results(exam_id,student_id,student_name,student_class,student_id_ref,score,total,percent,correct_count,grading_status,engine_version)
  values($1,$2,'Abimbola Emmanuella','SSS 1','GoSA/2026/0301',1,1,100,1,'graded','v5.1.9') returning id`, [exam, st]);

console.log('t105 — the push may not invent a column\n');
const before = (await one(`select count(*)::int n from assessment_columns`)).n;

console.log('1. A destination the admin never designed');
const ex1 = await mkExam('exam', 'INVENT1', 'CBT / Online Exam');
await mkResult(ex1);
const r1 = await one(`select public.sc_cbt_bulk_push_exam_v2($1::uuid,'Some Heading Nobody Designed',true,10,true,'best') j`, [ex1]);
ok(r1.j && r1.j.ok === false, 'the push refuses instead of creating a heading', r1.j);
ok(/(Nothing was created|No column designed by the admin)/i.test(String(r1.j && r1.j.message)), "and says so in words a school can act on", r1.j && r1.j.message);
const after = (await one(`select count(*)::int n from assessment_columns`)).n;
ok(after === before, 'no column was created even though the caller asked for one (' + before + ' before, ' + after + ' after)', { before, after });

console.log('\n2. A category push finds the admin\'s own column');
const r2 = await one(`select public.sc_cbt_bulk_push_exam_v2($1::uuid,'CBT EXAM',false,20,true,'best') j`, [ex1]);
ok(r2.j && r2.j.ok !== false, 'the exam push succeeded against the existing CBT EXAM column', r2.j);
const inAdmin = await one(`select count(*)::int n from report_scores rs join assessment_columns ac on ac.id=rs.column_id
  where ac.name='CBT EXAM' and rs.student_id=$1`, [st]);
ok(inAdmin.n > 0, 'and the mark is in it', inAdmin);

console.log('\n3. An invented heading is never printed');
const src = fs.readFileSync(path.join(ROOT, 'assets/js/report-engine.js'), 'utf8');
global.window = global;
global.document = { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, dataset: {}, appendChild() {}, setAttribute() {}, classList: { add() {}, remove() {} } }) };
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
global.navigator = { language: 'en' };
global.SCHOOL = { name: 'God of Seed Academy' };
global.SCSubjects = (await import(path.join(ROOT, 'assets/js/subject-scope.js'))).default || globalThis.SCSubjects;
const RE = new Function('window', 'document', 'localStorage', 'navigator', src + '\n;return ReportEngine;')(global, global.document, global.localStorage, global.navigator);
const names = ['Assignment · 7THGR8 (5)', 'CBT / Online Exam · 37U66V (10)', 'MULTI-SUBJECT: Mathematics, English Language', 'Section A', 'Subject 1', 'section b'];
names.forEach(n => ok(RE.isMachineHeading(n) === true, 'suppressed: ' + n));
['Attendance', 'Assignment', 'C/A 1', 'CBT EXAM', 'Paper Exam', 'Basic Science'].forEach(n => ok(RE.isMachineHeading(n) === false, 'kept: ' + n));

console.log('\n' + (fail ? 'INVENTED COLUMNS FAILED: ' : 'INVENTED COLUMNS OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
