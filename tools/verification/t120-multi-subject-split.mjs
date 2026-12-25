/* t120 — A MULTI-SUBJECT CBT IS NEVER ONE SUBJECT (V13.1, round 75 — item 13)

   The school's words:

     "Bulk multi-subject CBT push must split scores into the component subjects' own
      columns; a multi-subject CBT is never one subject."

   This runs the REAL push function (`sc_cbt_push_columns_v3`) against a real PostgreSQL
   (PGlite) with a real multi-subject exam, and asserts the three things that matter:

     1. one candidate who sat Physics AND Chemistry gets TWO rows, one under each subject,
        each in that subject's own administrator-designed column — never one row called
        "MULTI-SUBJECT" and never a mark in the other subject's column;
     2. the figure in each column is that component's own percentage, scaled to that
        column's maximum (not the whole paper's percentage copied twice);
     3. pushing the same exam a SECOND time updates the same rows and creates nothing —
        the "it duplicates when you press it twice" test.

   It also proves the same for a legacy exam whose result rows carry no per-subject
   breakdown but whose questions are sectioned by subject: those are split too, rather
   than silently dropped.
*/
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { schemaText } from './schema-loader.mjs';

const H = new URL('.', import.meta.url).pathname;
const ROOT = H.replace(/tools\/verification\/$/, '');
const A = '55555555-5555-5555-5555-555555555555';
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS ' + m)) : (fail++, console.log('  FAIL ' + m + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 400)))); };

console.log('t120 — a multi-subject CBT is never one subject\n');

const db = await PGlite.create();
await db.exec(fs.readFileSync(H + 'pglite-boot.sql', 'utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$`);
await db.exec(schemaText(ROOT + 'database/complete-schema.sql'));
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
await db.exec(`insert into auth.users(id,email) values('${A}','m@x.t') on conflict do nothing;
  insert into profiles(id,full_name,role,status) values('${A}','Admin','admin','approved') on conflict(id) do update set role='admin',status='approved'`);
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [A]);

const TERM = 'First Term', SESS = '2026/2027', CLS = 'SSS 2A';
await db.exec(`insert into classes(name) values('${CLS}') on conflict do nothing`);
await db.exec(`insert into students(admission_no,full_name,class,gender,date_of_birth)
  values('MC/01','Ada Obi','${CLS}','F','2009-01-01') on conflict do nothing`);
const ada = (await one(`select id from students where admission_no='MC/01'`)).id;

/* THE SCHOOL'S DESIGN: one CBT heading per subject, made by an administrator */
await db.exec(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source) values
  ('${CLS}','Physics','${TERM}','${SESS}','CBT EXAM',40,1,3,'manual'),
  ('${CLS}','Chemistry','${TERM}','${SESS}','CBT EXAM',40,1,3,'manual')`);
const cols = await q(`select id,subject,max_mark from assessment_columns order by subject`);
const colOf = (s) => cols.find(c => String(c.subject).toLowerCase() === s.toLowerCase());
ok(!!colOf('Physics') && !!colOf('Chemistry'), 'two administrator columns exist, one per component subject', cols.map(c => c.subject));
const colsBefore = (await one(`select count(*)::int n from assessment_columns`)).n;

/* A MULTI-SUBJECT EXAM, as the CBT builder writes it */
const examId = (await one(`insert into cbt_exams(teacher_id,code,title,subject,class,term,session,assessment_type,duration,duration_min,is_open,release_results,questions)
  values($1,'MC-1','Mid-term combined','MULTI-SUBJECT: Physics, Chemistry',$2,$3,$4,'exam',60,60,true,true,'[]'::jsonb) returning id`,
  [A, CLS, TERM, SESS])).id;

/* Ada sat both components: Physics 30/40 (75%), Chemistry 20/40 (50%) */
await db.query(`insert into cbt_results(exam_id,student_id,student_name,student_id_ref,score,total,percent,engine_version,grading_status,subject_scores)
  values($1,$2,'Ada Obi','MC/01',50,80,62.5,'v5.1.0','graded',$3::jsonb)`,
  [examId, ada, JSON.stringify({ Physics: { score: 30, total: 40 }, Chemistry: { score: 20, total: 40 } })]);

console.log('1. The push splits the paper into its component subjects');
const push1 = await one(`select public.sc_cbt_push_columns_v3($1,null,true,null,true,'best') r`, [examId]);
const res1 = push1.r;
ok(res1 && res1.ok !== false, 'the push succeeded', res1);
const rows1 = await q(`select id, subject, column_id, score from report_scores order by subject`);
ok(rows1.length === 2, 'exactly two marks were written — one per component subject, not one for the paper', rows1);
ok(rows1.some(r => String(r.subject).toLowerCase() === 'physics'), 'Physics has its own row', rows1);
ok(rows1.some(r => String(r.subject).toLowerCase() === 'chemistry'), 'Chemistry has its own row', rows1);
ok(!rows1.some(r => /multi/i.test(String(r.subject))), 'nothing is filed under "MULTI-SUBJECT"', rows1.map(r => r.subject));
const phys = rows1.find(r => String(r.subject).toLowerCase() === 'physics');
const chem = rows1.find(r => String(r.subject).toLowerCase() === 'chemistry');
ok(String(phys.column_id) === String(colOf('Physics').id), 'the Physics figure went into the Physics column', { got: phys.column_id, want: colOf('Physics').id });
ok(String(chem.column_id) === String(colOf('Chemistry').id), 'the Chemistry figure went into the Chemistry column', { got: chem.column_id, want: colOf('Chemistry').id });

console.log('\n2. Each column holds that component\'s own figure');
/* Physics 75% of a 40-mark column = 30 ; Chemistry 50% of 40 = 20 ; NOT 62.5% twice */
ok(Math.abs(Number(phys.score) - 30) < 0.51, 'Physics column = 75% of its own 40-mark maximum (30)', phys.score);
ok(Math.abs(Number(chem.score) - 20) < 0.51, 'Chemistry column = 50% of its own 40-mark maximum (20)', chem.score);
ok(Math.abs(Number(phys.score) - Number(chem.score)) > 1, 'the two subjects did NOT receive the same figure — the paper was split, not copied', { phys: phys.score, chem: chem.score });
ok(Number(phys.score) <= Number(colOf('Physics').max_mark) && Number(chem.score) <= Number(colOf('Chemistry').max_mark), 'no component exceeded its column maximum');

console.log('\n3. Pushing twice updates, and invents nothing');
const push2 = await one(`select public.sc_cbt_push_columns_v3($1,null,true,null,true,'best') r`, [examId]);
const rows2 = await q(`select id, subject, column_id, score from report_scores order by subject`);
ok(rows2.length === 2, 'the second push wrote no new rows — still two', rows2.length);
ok(rows2.map(r => r.id).sort().join() === rows1.map(r => r.id).sort().join(), 'and they are the SAME rows, updated in place', { before: rows1.map(r => r.id), after: rows2.map(r => r.id) });
const colsAfter = (await one(`select count(*)::int n from assessment_columns`)).n;
ok(colsAfter === colsBefore, 'no column was created by either push (item 16)', { before: colsBefore, after: colsAfter });
ok(!(await q(`select id from assessment_columns where lower(name) like '%multi%' or name like '%·%'`)).length, 'and no machine-made heading exists after the push');

console.log('\n4. A legacy paper with no per-subject figures but sectioned questions is split too');
const legacy = (await one(`insert into cbt_exams(teacher_id,code,title,subject,class,term,session,assessment_type,duration,duration_min,is_open,release_results,questions)
  values($1,'MC-2','Old combined paper','MULTI-SUBJECT: Physics, Chemistry',$2,$3,$4,'exam',60,60,true,true,$5::jsonb) returning id`,
  [A, CLS, TERM, SESS, JSON.stringify([
    { id: 'q1', section: 'Physics', text: 'x', options: ['a', 'b'], answer: 'a' },
    { id: 'q2', section: 'Chemistry', text: 'y', options: ['a', 'b'], answer: 'a' }
  ])])).id;
await db.query(`insert into cbt_results(exam_id,student_id,student_name,student_id_ref,score,total,percent,engine_version,grading_status)
  values($1,$2,'Ada Obi','MC/01',60,100,60,'v5.1.0','graded')`, [legacy, ada]);
const before = (await one(`select count(*)::int n from report_scores`)).n;
const push3 = await one(`select public.sc_cbt_push_columns_v3($1,null,true,null,true,'best') r`, [legacy]);
const rows3 = await q(`select subject, column_id, score from report_scores order by subject`);
ok(push3.r && push3.r.ok !== false, 'the legacy paper pushed successfully', push3.r && push3.r.error);
ok(!rows3.some(r => /multi/i.test(String(r.subject))), 'nothing was filed under "MULTI-SUBJECT"', rows3.map(r => r.subject));
ok(rows3.length === before, 'and no third row was invented — one figure per learner per subject per column', { before, after: rows3.length, rows: rows3 });
const p3 = rows3.find(r => String(r.subject).toLowerCase() === 'physics');
const c3 = rows3.find(r => String(r.subject).toLowerCase() === 'chemistry');
ok(!!p3 && !!c3, 'both section subjects are represented', rows3);
/* the legacy paper scored 60%: 60% of each 40-mark column = 24, in EACH subject's own column */
ok(p3 && Math.abs(Number(p3.score) - 24) < 0.51, 'the section figure landed in the Physics column, scaled to its own maximum', p3);
ok(c3 && Math.abs(Number(c3.score) - 24) < 0.51, 'and in the Chemistry column too — one paper, two subjects, two columns', c3);
ok(p3 && c3 && String(p3.column_id) !== String(c3.column_id), 'the two figures sit in two different columns', { p: p3 && p3.column_id, c: c3 && c3.column_id });

console.log('\n' + (fail ? 'MULTI-SUBJECT SPLIT FAILED: ' + fail + ' failed, ' + pass + ' passed' : 'MULTI-SUBJECT SPLIT OK — ' + pass + ' passed, 0 failed'));
await db.close();
process.exit(fail ? 1 : 0);
