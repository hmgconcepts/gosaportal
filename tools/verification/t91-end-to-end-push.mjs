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
const cardSees = async (subject, ref) => {
  const cols = await q(`select id,name,max_mark from assessment_columns where class='SSS 2' and term='First Term' and session='2026/2027' order by position`);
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

console.log('\n1. ONE physical assignment, pushed the way the page pushes it');
const asg = (await one(`insert into assignments(title,class,subject,due_date) values
  ('Term project (the only one)','SSS 2','Mathematics','2026-09-20') returning id`)).id;
await db.exec(`insert into assignment_scores(assignment_id,student_id,student_id_ref,student_name,class,subject,term,session,score,max_score)
  values('${asg}','${st}','GoSA/2026/0101','Ada Obi','SSS 2','Mathematics','First Term','2026/2027',4,5),
        ('${asg}','${st2}','GoSA/2026/0102','Bola Eze','SSS 2','Mathematics','First Term','2026/2027',3,5)`);
const asgColId = (await one(`select id from assessment_columns where class='SSS 2' and name='Assignment'`)).id;
const asgRows = [
  { column_id: asgColId, student_id: st,  student_id_ref: 'GoSA/2026/0101', student_name: 'Ada Obi',  class: 'SSS 2', subject: 'Mathematics', term: 'First Term', session: '2026/2027', score: 4, source: 'assignments' },
  { column_id: asgColId, student_id: st2, student_id_ref: 'GoSA/2026/0102', student_name: 'Bola Eze', class: 'SSS 2', subject: 'Mathematics', term: 'First Term', session: '2026/2027', score: 3, source: 'assignments' }
];
const ap = await one(`select public.sc_save_report_score($1::jsonb) j`, [JSON.stringify(asgRows)]);
ok(ap.j.ok === true, 'the assignment push answers ok', ap.j);
const asgCards = await cardSees('Mathematics','GoSA/2026/0101');
const asgCol = asgCards.find(c => c.name === 'Assignment');
ok(!!asgCol && asgCol.score === 4, 'the card sees 4 / 5 for the only assignment of the term', asgCards);

console.log('\n2. ONE single-subject CBT, pushed by the class teacher');
const ex = (await one(`insert into cbt_exams(class,subject,assessment_type,code,duration_min,max_score,term,session,teacher_id)
  values('SSS 2','Mathematics','exam','MTH-S2',45,20,'First Term','2026/2027','${A}') returning id`)).id;
await db.exec(`insert into cbt_results(exam_id,student_name,student_id_ref,score,total,percent,grading_status,engine_version)
  values('${ex}','Ada Obi','GoSA/2026/0101',17,20,85,'graded','v5.1.3'),('${ex}','Bola Eze','GoSA/2026/0102',11,20,55,'graded','v5.1.3')`);
const cp = await one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,20,true,'best') j`, [ex]);
ok(cp.j.ok === true, 'the CBT push answers ok', cp.j && cp.j.error);
const maths = await cardSees('Mathematics','GoSA/2026/0101');
const cbtCol = maths.find(c => /cbt/i.test(c.name));
ok(!!cbtCol && cbtCol.score === 17, 'the card sees 17 / 20 in the CBT EXAM column', maths);
const eng = await cardSees('English Language','GoSA/2026/0101');
ok(eng.find(c => /cbt/i.test(c.name)).score === null, 'and ENGLISH shows nothing in that column (no cross-subject leak)', eng);

console.log('\n3. attendance, per learner per day, into the school\'s Attendance column');
await db.exec(`insert into attendance(student_id,class,date,status) values
 ('${st}','SSS 2','2026-09-07','present'),('${st}','SSS 2','2026-09-08','present'),('${st}','SSS 2','2026-09-09','late'),('${st}','SSS 2','2026-09-10','present'),
 ('${st2}','SSS 2','2026-09-07','absent'),('${st2}','SSS 2','2026-09-08','present'),('${st2}','SSS 2','2026-09-09','absent'),('${st2}','SSS 2','2026-09-10','absent')`);
const apu = await one(`select public.sc_push_attendance_per_subject('SSS 2','First Term','2026/2027','2026-09-01','2026-09-30',false) j`);
ok(apu.j.ok === true, 'the attendance push answers ok', apu.j && apu.j.error);
const ada = await cardSees('Mathematics','GoSA/2026/0101');
const attCol = ada.find(c => /attendance/i.test(c.name));
ok(!!attCol && attCol.score === 5, 'Ada: present+late 4 of 4 days → full 5', attCol);
const bola = await q(`select score from report_scores where subject='Mathematics' and student_id_ref='GoSA/2026/0102' and column_id=(select id from assessment_columns where class='SSS 2' and name='Attendance')`);
ok(bola.length === 1 && Number(bola[0].score) === 1.25, 'Bola: present 1 of 4 days → 1.25 of 5', bola);

console.log('\n4. the published sheet carries the totals the card prints');
const pub = await one(`select public.sc_report_publish('SSS 2','First Term','2026/2027',true) j`);
ok(pub.j && pub.j.ok !== false, 'the sheet publishes', pub.j);
const card = await one(`select total, percentage from report_cards where student_id_ref='GoSA/2026/0101'`);
ok(!!card && Number(card.total) >= 26, 'Ada\'s published total includes attendance 5 + assignment 4 + CBT 17', card);

console.log('\n5. re-pushing OVERWRITES, it never doubles');
await db.exec(`update assignment_scores set score=5 where assignment_id='${asg}' and student_id_ref='GoSA/2026/0101'`);
const reRows = [Object.assign({}, asgRows[0], { score: 5 })];
await one(`select public.sc_save_report_score($1::jsonb) j`, [JSON.stringify(reRows)]);
const again = await cardSees('Mathematics','GoSA/2026/0101');
ok(again.find(c => c.name === 'Assignment').score === 5, 'the card now shows the corrected 5 / 5', again);
const rows = await q(`select count(*) n from report_scores where column_id=(select id from assessment_columns where class='SSS 2' and name='Assignment') and student_id_ref='GoSA/2026/0101' and subject='Mathematics'`);
ok(Number(rows[0].n) === 1, 'exactly one row — the mark was replaced, not duplicated', rows);

console.log('\n' + (fail ? `FAILED — ${fail} check(s)` : 'END TO END OK') + ` — ${pass} passed, ${fail} failed.\n`);
process.exit(fail ? 1 : 0);
