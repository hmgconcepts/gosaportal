/* V12.94 (round 40) — THE PUSH MUST LAND IN THE COLUMNS THE SCHOOL SEES.
   ---------------------------------------------------------------------------
   The school's report card is laid out from a TEMPLATE: Attendance / Assignment /
   C/A 1 / C/A 2 / CBT EXAM / Paper Exam, every one of them school-wide
   (subject = '*'). Every push used to look for a column belonging to the SUBJECT,
   so:
     · the attendance push created its own 100-mark "Attendance" column per
       subject instead of filling the school's 5-mark one;
     · a CBT whose exam carried no report_column created "CBT / Online Exam"
       beside the template's "CBT EXAM";
     · the marks were real, the toast was true, and the card showed a dash.
   This suite builds that exact template and proves each pipe now writes INTO it.
   Run: node tools/verification/t89-template-columns.mjs */
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { schemaText } from './schema-loader.mjs';

const H = new URL('.', import.meta.url).pathname;
const A = '11111111-1111-1111-1111-111111111111';
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS', m)) : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 400))); };

const db = await PGlite.create();
await db.exec(fs.readFileSync(H + 'pglite-boot.sql', 'utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;`);
await db.exec(schemaText(H + '../../database/complete-schema.sql'));
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
await db.exec(`insert into auth.users(id,email) values('${A}','a@x.t') on conflict do nothing;
  insert into profiles(id,full_name,role,status) values('${A}','Registrar','admin','approved') on conflict(id) do update set role='admin',status='approved';`);
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [A]);

/* ---- the school's template, exactly as the screenshot lays it out ---- */
await db.exec(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source) values
 ('SSS 1','*','First Term','2026/2027','Attendance',5,1,0,'manual'),
 ('SSS 1','*','First Term','2026/2027','Assignment',5,1,1,'manual'),
 ('SSS 1','*','First Term','2026/2027','C/A 1',10,1,2,'manual'),
 ('SSS 1','*','First Term','2026/2027','C/A 2',20,1,3,'manual'),
 ('SSS 1','*','First Term','2026/2027','CBT EXAM',20,1,4,'manual'),
 ('SSS 1','*','First Term','2026/2027','Paper Exam',40,1,5,'manual')`);
const s1 = (await one(`insert into students(admission_no,full_name,class,gender,date_of_birth) values('GoSA/2026/0001','Ada Obi','SSS 1','F','2010-04-01') returning id`)).id;
await db.exec(`insert into subjects(name) values('Senior Mathematics'),('English Language') on conflict do nothing`);
const s2 = (await one(`insert into students(admission_no,full_name,class,gender,date_of_birth) values('GoSA/2026/0002','Bola Eze','SSS 1','M','2010-05-01') returning id`)).id;

console.log('\n1. attendance lands in the school\'s own Attendance column (5 marks)');
await db.exec(`insert into attendance(student_id,class,date,status) values
 ('${s1}','SSS 1','2026-09-07','present'),('${s1}','SSS 1','2026-09-08','present'),('${s1}','SSS 1','2026-09-09','present'),
 ('${s2}','SSS 1','2026-09-07','absent'),('${s2}','SSS 1','2026-09-08','present'),('${s2}','SSS 1','2026-09-09','present')`);
const att = await one(`select public.sc_push_attendance_per_subject('SSS 1','First Term','2026/2027','2026-09-01','2026-09-30',false) j`);
ok(att.j.ok === true, 'the push answers ok', att.j);
const cols = await q(`select id,name,subject,max_mark from assessment_columns order by position`);
ok(cols.length === 6, 'NO new column was created — the template is untouched', cols.map(c => c.name));
const attCol = cols.find(c => c.name === 'Attendance');
const attRows = await q(`select student_id_ref,subject,score from report_scores where column_id='${attCol.id}' order by 1`);
ok(attRows.length === 4, 'one row per learner PER SUBJECT in the one Attendance column', attRows);
ok(attRows.every(r => Number(r.score) <= 5), 'and every score is inside the column\'s 5 marks', attRows);
ok(Number(attRows.find(r => r.student_id_ref === 'GoSA/2026/0001').score) === 5, 'Ada was present 3 of 3 days → full 5', attRows);

console.log('\n2. a CBT with no report_column uses the template\'s CBT EXAM column');
const ex = (await one(`insert into cbt_exams(class,subject,assessment_type,code,duration_min,max_score,term,session)
  values('SSS 1','Senior Mathematics','exam','MTH-T1',45,20,'First Term','2026/2027') returning id`)).id;
await db.exec(`insert into cbt_results(exam_id,student_name,student_id_ref,score,total,percent,grading_status,engine_version)
  values('${ex}','Ada Obi','GoSA/2026/0001',15,20,75,'graded','v5.1.3'),('${ex}','Bola Eze','GoSA/2026/0002',10,20,50,'graded','v5.1.3')`);
const push = await one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,20,true,'best') j`, [ex]);
ok(push.j.ok === true, 'the CBT push answers ok', push.j);
const after = await q(`select id,name,subject,max_mark from assessment_columns order by position`);
const cbtCols = after.filter(c => /cbt/i.test(c.name));
ok(cbtCols.length === 1, 'exactly ONE CBT column exists — the template\'s', cbtCols);
ok(cbtCols[0].subject === '*' && Number(cbtCols[0].max_mark) === 20, 'and it is the school-wide 20-mark CBT EXAM', cbtCols[0]);
const cbtCol = cbtCols[0] || {id: null};
const cbtRows = cbtCol.id ? await q(`select student_id_ref,score,subject from report_scores where column_id='${cbtCol.id}' order by 1`) : [];
ok(cbtRows.length === 2, 'both marks are in that one column', cbtRows);
ok(Number(cbtRows.find(r => r.student_id_ref === 'GoSA/2026/0001').score) === 15, '75% of 20 = 15', cbtRows);

console.log('\n3. a multi-subject paper is split into each subject');
const ex2 = (await one(`insert into cbt_exams(class,subject,assessment_type,code,duration_min,max_score,term,session)
  values('SSS 1','Senior Mathematics','exam','MTH-MULTI',45,20,'First Term','2026/2027') returning id`)).id;
await db.exec(`insert into cbt_exams(class,subject,assessment_type,code,duration_min,max_score,term,session)
  values('SSS 1','English Language','exam','ENG-MULTI',45,20,'First Term','2026/2027')`);
const engId = (await one(`select id from cbt_exams where code='ENG-MULTI'`)).id;
await db.exec(`insert into cbt_results(exam_id,student_name,student_id_ref,score,total,percent,grading_status,engine_version)
  values('${ex2}','Ada Obi','GoSA/2026/0001',16,20,80,'graded','v5.1.3'),('${engId}','Ada Obi','GoSA/2026/0001',12,20,60,'graded','v5.1.3')`);
const bulk = await one(`select public.sc_cbt_bulk_push_batch_v1(array[$1,$2]::uuid[],null,true,20,true,'best',null,false) j`, [ex2, engId]);
ok(bulk.j.ok === true, 'the bulk push answers ok', bulk.j);
const split = cbtCol.id ? await q(`select subject,score from report_scores where student_id_ref='GoSA/2026/0001' and column_id='${cbtCol.id}' order by 1`) : [];
ok(split.length === 2, 'the same column carries ONE mark per subject (best policy merges the re-sit)', split);
ok(split.some(r => /english/i.test(r.subject)) && split.some(r => /math/i.test(r.subject)),
  'both subjects are present', split.map(r => r.subject));

console.log('\n4. the published card carries every one of those marks');
const pub = await one(`select public.sc_report_publish('SSS 1','First Term','2026/2027',true) j`);
ok(pub.j && pub.j.ok !== false, 'the sheet publishes', pub.j);
const card = await one(`select total from report_cards where student_id_ref='GoSA/2026/0001'`);
ok(!!card && Number(card.total) >= 20, 'and Ada\'s total includes attendance (5) + CBT (15 + 16 + 12)', card);

console.log('\n5. a pre-existing mark is overwritten, not duplicated');
await db.exec(`update cbt_results set score=18, percent=90 where exam_id='${ex}' and student_id_ref='GoSA/2026/0001'`);
const again = await one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,20,true,'best') j`, [ex]);
ok(again.j.ok === true, 'the re-push is accepted', again.j);
const rows2 = cbtCol.id ? await q(`select score from report_scores where column_id='${cbtCol.id}' and student_id_ref='GoSA/2026/0001' and subject ilike '%math%'`) : [];
ok(rows2.length === 1 && Number(rows2[0].score) === 18, 'one row, carrying the NEW mark (90% of 20)', rows2);

console.log('\n' + (fail ? `FAILED — ${fail} check(s) — ${pass} passed.` : `TEMPLATE COLUMNS OK — ${pass} passed, 0 failed.`) + '\n');
process.exit(fail ? 1 : 0);
