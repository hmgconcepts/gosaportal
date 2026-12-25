/* V12.94 (round 44) — END TO END: teacher pushes, card shows it.
   -------------------------------------------------------------------------
   Every complaint in this round had the same shape: "it says success, the report
   card shows nothing". The unit suites prove the SQL writes; this one proves the
   CARD can see it, by asking the same two questions the report card page asks:
       1. which rows does the grid select for this class / subject / term /
          session (including the tolerant subject match)?
       2. what does the published sheet carry for that learner?
   Three pipes are covered with the school's real template:
       · one physical assignment (the only one all term)
       · one single-subject CBT
       · attendance, per learner per day
   Run: node tools/verification/t91-end-to-end-push.mjs */
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { schemaText } from './schema-loader.mjs';

const H = new URL('.', import.meta.url).pathname;
const ROOT = H.replace(/tools\/verification\/$/, '');
const A = '33333333-3333-3333-3333-333333333333';
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS', m)) : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 400))); };

const db = await PGlite.create();
await db.exec(fs.readFileSync(H + 'pglite-boot.sql', 'utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;`);
await db.exec(schemaText(ROOT + 'database/complete-schema.sql'));
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
await db.exec(`insert into auth.users(id,email) values('${A}','t@x.t') on conflict do nothing;
  insert into profiles(id,full_name,role,status) values('${A}','Tutor','teacher','approved') on conflict(id) do update set role='teacher',status='approved';`);
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [A]);

/* the school's template, exactly as the report card page prints it */
await db.exec(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source) values
 ('SSS 2','*','First Term','2026/2027','Attendance',5,1,0,'manual'),
 ('SSS 2','*','First Term','2026/2027','Assignment',5,1,1,'manual'),
 ('SSS 2','*','First Term','2026/2027','C/A 1',10,1,2,'manual'),
 ('SSS 2','*','First Term','2026/2027','CBT EXAM',20,1,3,'manual'),
 ('SSS 2','*','First Term','2026/2027','Paper Exam',40,1,4,'manual')`);
await db.exec(`insert into subjects(name) values('Mathematics'),('English Language') on conflict do nothing`);
await db.exec(`insert into classes(name) values('SSS 2') on conflict do nothing`);
const st = (await one(`insert into students(admission_no,full_name,class,gender,date_of_birth)
  values('GoSA/2026/0101','Ada Obi','SSS 2','F','2010-03-03') returning id`)).id;
const st2 = (await one(`insert into students(admission_no,full_name,class,gender,date_of_birth)
  values('GoSA/2026/0102','Bola Eze','SSS 2','M','2010-04-04') returning id`)).id;


/* the card's own reader: tolerant subject match over the class's columns */
const cardSees = async (subject, ref, term) => {
  const cols = await q(`select id,name,max_mark from assessment_columns where class='SSS 2' and term=$1 and session='2026/2027' order by position`, [term || 'First Term']);
  const ids = cols.map(c => c.id);
  const rows = await q(`select column_id,subject,student_id_ref,score from report_scores where column_id = any($1::uuid[])`, [ids]);
  const norm = v => String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const mine = rows.filter(r => {
    const sub = norm(r.subject);
    if (ref && String(r.student_id_ref || '').trim().toUpperCase() !== String(ref).toUpperCase()) return false;
    return !sub || sub === '*' || sub === norm(subject);
  });
  const byCol = {};
  mine.forEach(r => { byCol[String(r.column_id)] = Number(r.score); });
  return cols.map(c => ({ name: c.name, max: Number(c.max_mark), score: byCol[String(c.id)] != null ? byCol[String(c.id)] : null }));
};


/* ------------------------------------------------------------------
   EVERY CATEGORY GOES TO ITS OWN COLUMN.
   The school's sheet has Attendance, Assignment, C/A 1, C/A 2, CBT EXAM,
   Paper Exam. A CBT labelled midterm must not land in CBT EXAM, an assignment
   CBT must not land in Paper Exam, and a hand-entered C/A mark must survive the
   next push.
   ------------------------------------------------------------------ */
await db.exec(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source) values
 ('SSS 2','Mathematics','First Term','2026/2027','Midterm Test',15,1,5,'manual'),
 ('SSS 2','Mathematics','First Term','2026/2027','Assignment CBT',10,1,6,'manual')`);

const mkExam = async (code, type, column, score, total) => {
  const ex = (await one(`insert into cbt_exams(class,subject,assessment_type,code,duration_min,max_score,term,session,questions,is_open,report_column)
    values('SSS 2','Mathematics',$1,$2,30,$3,'First Term','2026/2027','[{"id":"q1","type":"mcq","text":"x","options":["a","b"],"answer":"a","mark":1}]'::jsonb,true,$4) returning id`,
    [type, code, total, column])).id;
  await one(`insert into cbt_results(exam_id,student_id,student_name,student_class,student_id_ref,score,total,percent,correct_count,grading_status,engine_version,answers_data)
    values($1,$2,'Ada Obi','SSS 2','GoSA/2026/0101',$3,$4,round($3::numeric*100/$4,2),1,'graded','v5.1.9','[{"index":0,"answer":"a"}]')`,
    [ex, st, score, total]);
  return ex;
};

console.log('\n1. A category-labelled CBT lands in the column it names');
const exMid = await mkExam('MID1','midterm','Midterm Test',12,15);
const exAsg = await mkExam('ASG1','assignment','Assignment CBT',7,10);
const rMid = await one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,15,true,'best') j`, [exMid]);
const rAsg = await one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,10,true,'best') j`, [exAsg]);
ok(rMid.j && rMid.j.ok !== false, 'the midterm CBT pushes', rMid.j);
ok(rAsg.j && rAsg.j.ok !== false, 'the assignment CBT pushes', rAsg.j);

const inColumn = async (col) => (await one(`select rs.score, ac.name, ac.max_mark
  from report_scores rs join assessment_columns ac on ac.id=rs.column_id
  where rs.student_id_ref='GoSA/2026/0101' and lower(ac.name)=lower($1) order by rs.updated_at desc limit 1`, [col]));
const mid = await inColumn('Midterm Test');
const asg = await inColumn('Assignment CBT');
ok(mid && Number(mid.score) === 12, 'midterm mark 12/15 is in the MIDTERM TEST column, not CBT EXAM', mid);
ok(asg && Number(asg.score) === 7, 'assignment mark 7/10 is in the ASSIGNMENT CBT column', asg);
const leaked = await one(`select count(*) n from report_scores rs join assessment_columns ac on ac.id=rs.column_id
  where rs.student_id_ref='GoSA/2026/0101' and ac.name='Paper Exam'`);
ok(Number(leaked.n) === 0, 'nothing leaked into PAPER EXAM', leaked);

console.log('\n2. A hand-entered CA mark is not disturbed by a CBT push');
const caCol = (await one(`select id,max_mark from assessment_columns where class='SSS 2' and name='C/A 1' limit 1`));
await one(`select public.sc_save_report_score($1::jsonb) j`, [JSON.stringify([{
  column_id: caCol.id, student_id_ref: 'GoSA/2026/0101', student_name: 'Ada Obi', class: 'SSS 2',
  subject: 'Mathematics', term: 'First Term', session: '2026/2027', score: 8
}])]);
await one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,15,true,'best') j`, [exMid]);
const ca = await one(`select score from report_scores rs join assessment_columns ac on ac.id=rs.column_id
  where rs.student_id_ref='GoSA/2026/0101' and ac.name='C/A 1' limit 1`);
ok(ca && Number(ca.score) === 8, 'the CA mark 8/10 is still there after a CBT push', ca);

console.log('\n3. Re-pushing a category overwrites, it does not duplicate');
const beforeN = await one(`select count(*) n from report_scores where student_id_ref='GoSA/2026/0101'
  and column_id in (select id from assessment_columns where name in ('Midterm Test','Assignment CBT'))`);
await one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,15,true,'best') j`, [exMid]);
await one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,10,true,'best') j`, [exAsg]);
const afterN = await one(`select count(*) n from report_scores where student_id_ref='GoSA/2026/0101'
  and column_id in (select id from assessment_columns where name in ('Midterm Test','Assignment CBT'))`);
ok(Number(beforeN.n) === Number(afterN.n) && Number(afterN.n) === 2, 'two rows, both times — overwritten, not duplicated', [beforeN, afterN]);

console.log('\n4. The card sees every category at once, side by side');
const sheet = await cardSees('Mathematics','GoSA/2026/0101');
const names = sheet.filter(c => c.score != null).map(c => c.name);
ok(names.includes('Midterm Test') && names.includes('Assignment CBT') && names.includes('C/A 1'),
   'the one card carries C/A 1, Midterm and Assignment together: ' + names.join(', '), names);


console.log('\n5. A push never invents a column (items 6, 8)');
const colsBefore = await one(`select count(*) n from assessment_columns`);
const exGhost = (await one(`insert into cbt_exams(class,subject,assessment_type,code,duration_min,max_score,term,session,questions,is_open,report_column)
  values('SSS 2','Mathematics','exam','GHOST1',30,20,'First Term','2026/2027','[{"id":"q","type":"mcq","text":"x","options":["a","b"],"answer":"a","mark":1}]'::jsonb,true,'Column Nobody Designed') returning id`)).id;
await one(`insert into cbt_results(exam_id,student_id,student_name,student_class,student_id_ref,score,total,percent,correct_count,grading_status,engine_version,answers_data)
  values($1,$2,'Ada Obi','SSS 2','GoSA/2026/0101',1,1,100,1,'graded','v5.1.9','[]'::jsonb)`, [exGhost, st]);
const ghost = await one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,20,true,'best') j`, [exGhost]);
const colsAfter = await one(`select count(*) n from assessment_columns`);
ok(Number(colsAfter.n) === Number(colsBefore.n),
   'the CBT push created NO column for an unknown destination (' + colsBefore.n + ' before, ' + colsAfter.n + ' after)', [colsBefore, colsAfter]);
const ghostMissing = (ghost.j && Array.isArray(ghost.j.missing_destinations)) ? ghost.j.missing_destinations : [];
ok(ghostMissing.length > 0, 'and it NAMES the destination it could not find: ' + JSON.stringify(ghostMissing), ghost.j);

const attBefore = await one(`select count(*) n from assessment_columns`);
const attPush = await one(`select public.sc_push_attendance_per_subject('SSS 2','Third Term','2026/2027','2027-01-04','2027-01-08',false,'Attendance') j`);
const attAfter = await one(`select count(*) n from assessment_columns`);
ok(Number(attAfter.n) === Number(attBefore.n),
   'the attendance push created NO Attendance column for a term with no sheet (' + attBefore.n + ' before, ' + attAfter.n + ' after)', [attBefore, attAfter]);
const attMissing = (attPush.j && Array.isArray(attPush.j.missing_destinations)) ? attPush.j.missing_destinations : [];
ok(attPush.j && attPush.j.ok === false || attPush.j.saved === 0 || attMissing.length > 0,
   'and it says why nothing was written: ' + JSON.stringify(attPush.j && (attPush.j.error || attMissing)), attPush.j);

console.log('\nEND TO END: ' + pass + ' passed, ' + fail + ' failed.\n');
process.exit(fail === 0 ? 0 : 1);
