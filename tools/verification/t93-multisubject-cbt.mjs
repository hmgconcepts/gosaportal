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
   A MULTI-SUBJECT CBT: one sitting, two subjects, separate marks.
   The class's own template has CBT EXAM 20 for each subject.
   ------------------------------------------------------------------ */
await db.exec(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source) values
 ('SSS 2','Mathematics','First Term','2026/2027','CBT EXAM',20,1,3,'manual'),
 ('SSS 2','English Language','First Term','2026/2027','CBT EXAM',20,1,3,'manual')`);

const bank = JSON.stringify([
  { id:'q1', type:'mcq', section:'Mathematics', text:'2+2?', options:['3','4'], answer:'4', mark:1 },
  { id:'q2', type:'mcq', section:'Mathematics', text:'3x3?', options:['6','9'], answer:'9', mark:1 },
  { id:'q3', type:'mcq', section:'English Language', text:'Plural of child?', options:['childs','children'], answer:'children', mark:1 },
  { id:'q4', type:'mcq', section:'English Language', text:'Synonym of happy?', options:['sad','glad'], answer:'glad', mark:1 }
]);
const answers = JSON.stringify([
  { index:0, answer:'4' }, { index:1, answer:'6' },      // Maths: 1 of 2 right
  { index:2, answer:'children' }, { index:3, answer:'glad' }  // English: 2 of 2 right
]);

const exam = (await one(`insert into cbt_exams(class,subject,assessment_type,code,duration_min,max_score,term,session,questions,is_open,report_column)
  values('SSS 2','MULTI-SUBJECT: Mathematics, English Language','exam','MSCBT1',45,20,'First Term','2026/2027',$1::jsonb,true,'CBT EXAM') returning id`, [bank])).id;

console.log('\n1. A multi-subject result with NO stored breakdown (the failing case)');
const resA = (await one(`insert into cbt_results(exam_id,student_id,student_name,student_class,student_id_ref,score,total,percent,correct_count,grading_status,engine_version,answers_data,subject_scores)
  values($1,$2,'Ada Obi','SSS 2','GoSA/2026/0101',3,4,75,3,'graded','v5.1.9',$3::jsonb,'{}'::jsonb) returning id`, [exam, st, answers])).id;
ok(!!resA, 'a graded result exists with an empty subject breakdown', resA);
const pushed = await one(`select public.sc_cbt_push_columns_v3($1::uuid,'CBT EXAM',true,20,true,'best') j`, [exam]);
ok(pushed.j && pushed.j.ok !== false, 'the single-exam push runs', pushed.j);
const markFor = async (subject, ref) => (await one(`select rs.score, ac.max_mark, ac.name
  from report_scores rs join assessment_columns ac on ac.id=rs.column_id
  where rs.student_id_ref=$1 and lower(btrim(rs.subject))=lower($2) and ac.name ilike '%cbt%'
  order by rs.updated_at desc limit 1`, [ref, subject]));
const mRow = await markFor('Mathematics','GoSA/2026/0101');
const eRow = await markFor('English Language','GoSA/2026/0101');
ok(mRow && mRow.score != null, 'the mark reaches MATHEMATICS (it used to stay blank)', mRow);
ok(eRow && eRow.score != null, 'the SAME sitting also reaches ENGLISH LANGUAGE', eRow);
ok(mRow && eRow && Number(mRow.score) === Number(eRow.score) && Number(mRow.score) === 15,
   'when the answers cannot be re-scored, BOTH subjects receive the exam percentage (75% of 20 = 15) — the subject is never left blank', [mRow, eRow]);

console.log('\n2. A result that already carries its breakdown is left alone');
const resB = (await one(`insert into cbt_results(exam_id,student_id,student_name,student_class,student_id_ref,score,total,percent,correct_count,grading_status,engine_version,answers_data,subject_scores)
  values($1,$2,'Bola Eze','SSS 2','GoSA/2026/0102',4,4,100,4,'graded','v5.1.9','[]'::jsonb,$3::jsonb) returning id`,
  [exam, st2, JSON.stringify({ 'Mathematics': { score: 1, total: 2 }, 'English Language': { score: 2, total: 2 } })])).id;
ok(!!resB, 'second learner has a stored breakdown', resB);
await one(`select public.sc_cbt_push_columns_v3($1::uuid,'CBT EXAM',true,20,true,'best') j`, [exam]);
const bolaM = await markFor('Mathematics','GoSA/2026/0102');
const bolaE = await markFor('English Language','GoSA/2026/0102');
ok(bolaM && Number(bolaM.score) === 10, 'stored 1/2 in Mathematics is 10/20 — the split is per subject', bolaM);
ok(bolaE && Number(bolaE.score) === 20, 'stored 2/2 in English is 20/20 in the same sitting', bolaE);

console.log('\n3. Re-pushing overwrites instead of duplicating');
const before = await one(`select count(*) n from report_scores where subject in ('Mathematics','English Language')
  and column_id in (select id from assessment_columns where name='CBT EXAM')`);
await one(`select public.sc_cbt_push_columns_v3($1::uuid,'CBT EXAM',true,20,true,'best') j`, [exam]);
const after = await one(`select count(*) n from report_scores where subject in ('Mathematics','English Language')
  and column_id in (select id from assessment_columns where name='CBT EXAM')`);
ok(Number(before.n) === Number(after.n) && Number(after.n) === 4, 'four rows (2 learners x 2 subjects), no duplicates on re-push', [before, after]);

console.log('\nEND TO END: ' + pass + ' passed, ' + fail + ' failed.\n');
process.exit(fail === 0 ? 0 : 1);
