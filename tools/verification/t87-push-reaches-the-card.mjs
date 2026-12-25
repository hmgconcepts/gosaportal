/* V12.92 (round 38) — REPRODUCE THE REPORTED BUGS BEFORE FIXING THEM.

   Screenshot: "❌ Bulk push not committed — This is a prep (rehearsal)
   assessment and may never be written to a report card."
   Report:     the push says success, the report card page (Load / Build) shows
               the OLD marks.

   This suite reproduces each candidate cause against the shipped schema and
   then asserts the fixed behaviour, so the fix is proved, not declared.

   Run: node tools/verification/t87-push-reaches-the-card.mjs */
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { schemaText } from './schema-loader.mjs';

const H = new URL('.', import.meta.url).pathname;
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS', m)) : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 400))); };

const ADMIN = '11111111-1111-1111-1111-111111111111';

/* ONE database at a time: this sandbox has 2 GB, and six live PGlite instances
   (each holding a 1 MB schema and its catalogs) is enough to have the kernel kill
   the run mid-suite — which reads as a false failure. Each group closes the
   previous instance before it opens its own. */
let CURRENT = null;
/* V12.96 — ONE database for the whole suite, reset between sections.
   Creating and closing a WASM Postgres per section proved unreliable on this
   sandbox (the sixth boot parked for ever), and it cost a schema load each time.
   A section now gets a clean public schema on the same instance: identical
   isolation, one boot, and the suite runs in seconds instead of minutes. */
async function school() {
  if (!CURRENT) {
    CURRENT = await PGlite.create();
    await CURRENT.exec(fs.readFileSync(H + 'pglite-boot.sql', 'utf8'));
    await CURRENT.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;`);
  } else {
    await CURRENT.exec(`drop schema if exists public cascade; create schema public;
      do $$ begin create extension if not exists pg_trgm; exception when others then null; end $$;`);
    await CURRENT.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;`);
  }
  const db = CURRENT;
  await db.exec(schemaText(H + '../../database/complete-schema.sql'));
  const q = async (s, p) => (await db.query(s, p)).rows;
  const one = async (s, p) => (await q(s, p))[0];
  await db.exec(`insert into auth.users(id,email) values('${ADMIN}','a@x.t') on conflict do nothing;
    insert into profiles(id,full_name,role,status) values('${ADMIN}','Registrar','admin','approved')
      on conflict(id) do update set full_name='Registrar',role='admin',status='approved';`);
  await db.exec(`insert into classes(name,class_teacher) values('JSS 1A','Mr Tutor') on conflict do nothing;`);
  await db.exec(`insert into academic_periods(session,term,is_current) values('2026/2027','Third Term',true) on conflict do nothing;`);
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [ADMIN]);
  return { db, q, one };
}

async function learner(S, adm, name) {
  return (await S.one(`insert into students(admission_no,full_name,class,gender,date_of_birth,photo_url)
    values($1,$2,'JSS 1A','F','2013-04-01','https://drive.google.com/file/d/P1/view') returning id`, [adm, name])).id;
}

async function exam(S, code, subject, type = 'exam', column = 'CBT') {
  return (await S.one(`insert into cbt_exams(class,assessment_type,code,max_score,duration_min,report_column,subject,term,session)
    values('JSS 1A',$1,$2,20,45,$3,$4,'Third Term','2026/2027') returning id`, [type, code, column, subject])).id;
}

async function seedColumn(S, subject, name = 'CBT', term = 'Third Term') {
  /* V12.95 — the school designs the column; the push only fills what exists. */
  await S.one(`insert into assessment_columns(class,subject,name,term,session,max_mark,weight,"position",source,cbt_assessment_type)
    values('JSS 1A',$1,$2,$3,'2026/2027',20,1,0,'manual','exam')`, [subject, name, term]);
}
console.log('\n1. a report column once created by a REHEARSAL must not poison a real paper');
{
  const S = await school();
  await learner(S, 'ADM1', 'Ada Obi');
  /* a prep exam creates the very column a real exam needs — the exact state the
     school is in, and the state that produced the screenshot */
  const prep = await exam(S, 'PREP1', 'Mathematics', 'prep', 'CBT');
  await S.db.exec(`insert into cbt_results(exam_id,student_name,student_id_ref,score,total,percent,grading_status,engine_version)
    values('${prep}','Ada Obi','ADM1',11,20,55,'graded','v5.1.3')`);
  const col = (await S.one(`insert into assessment_columns(class,subject,name,term,session,max_mark,weight,"position",source,cbt_assessment_type)
    values('JSS 1A','Mathematics','CBT','Third Term','2026/2027',20,1,0,'cbt','prep') returning id`)).id;

  const real = await exam(S, 'EXAM1', 'Mathematics', 'exam', 'CBT');
  await S.db.exec(`insert into cbt_results(exam_id,student_name,student_id_ref,score,total,percent,grading_status,engine_version)
    values('${real}','Ada Obi','ADM1',18,20,90,'graded','v5.1.3')`);
  let threw = null;
  try {
    await S.one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,20,true,'best') r`, [real]);
  } catch (e) { threw = e.message; }
  ok(!threw, 'the real exam pushes into that column instead of raising', threw);
  const rows = await S.q(`select score, source from report_scores where column_id=$1`, [col]);
  ok(rows.length === 1 && Number(rows[0].score) === 18, 'the real mark is the one that is stored', rows);
  const after = (await S.one(`select cbt_assessment_type from assessment_columns where id=$1`, [col]));
  ok(after.cbt_assessment_type == null, 'and the leftover rehearsal label is cleared', after);
}

console.log('\n2. a rehearsal still cannot put a mark on a report card');
{
  const S = await school();
  await learner(S, 'ADM2', 'Bola Ade');
  const prep = await exam(S, 'PREP2', 'English', 'prep', 'CBT');
  await S.db.exec(`insert into cbt_results(exam_id,student_name,student_id_ref,score,total,percent,grading_status,engine_version)
    values('${prep}','Bola Ade','ADM2',15,20,75,'graded','v5.1.3')`);
  /* V12.95 — a rehearsal is REFUSED, not thrown: a batch must survive one bad paper,
     so the refusal comes back as JSON the page can print. */
  const ref = (await S.one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,20,true,'best') r`, [prep])).r;
  ok(ref && ref.ok === false && ref.needs_purpose_fix === true && /report card/i.test(ref.message || ''),
     'the rehearsal is refused, with a message a tutor can act on', ref);
  ok((await S.q(`select 1 from report_scores`)).length === 0, 'and nothing at all was written');
}

console.log('\n3. a batch that contains a rehearsal still commits the rest');
{
  const S = await school();
  await learner(S, 'ADM3', 'Chidi Eze');
  await learner(S, 'ADM4', 'Dayo Bello');
  const prep = await exam(S, 'PREP3', 'Biology', 'prep', 'CBT');
  /* V12.95 — the school designs the Chemistry column first (a push never invents one) */
  await S.one(`insert into assessment_columns(class,subject,name,term,session,max_mark,weight,"position",source,cbt_assessment_type)
    values('JSS 1A','Chemistry','CBT','Third Term','2026/2027',20,1,0,'manual','exam')`);
  const real = await exam(S, 'EXAM3', 'Chemistry', 'exam', 'CBT');
  await S.db.exec(`insert into cbt_results(exam_id,student_name,student_id_ref,score,total,percent,grading_status,engine_version)
    values('${prep}','Chidi Eze','ADM3',10,20,50,'graded','v5.1.3')`);
  await S.db.exec(`insert into cbt_results(exam_id,student_name,student_id_ref,score,total,percent,grading_status,engine_version)
    values('${real}','Dayo Bello','ADM4',17,20,85,'graded','v5.1.3')`);
  let out = null, threw = null;
  try { out = (await S.one(`select public.sc_cbt_bulk_push_batch_v1(array[$1,$2]::uuid[],null,true,20,true,'best',null,false) r`, [prep, real])).r; }
  catch (e) { threw = e.message; }
  ok(!threw, 'the batch does not abort on the rehearsal', threw);
  ok(out && out.ok === true && out.skipped_prep === 1 && out.saved === 1, 'it commits the real paper and reports the skipped one', out);
  const rows = await S.q(`select subject, score from report_scores order by subject`);
  ok(rows.length === 1 && rows[0].subject === 'Chemistry' && Number(rows[0].score) === 17, 'only the real mark reached the card', rows);
}

console.log('\n4. V12.96 — a machine heading is NEVER the destination (items 2/10/17)');
{
  const S = await school();
  await learner(S, 'ADM5', 'Efe Giwa');
  /* The office "has" a column, but its name is one the SOFTWARE gave it. This is
     exactly the heading the school reported seeing beside its own: `CBT / Online
     Exam`. It is not a design, so it is not a destination — the push refuses, and
     says so, instead of quietly filling a column that should not exist. */
  await S.one(`insert into assessment_columns(class,subject,name,term,session,max_mark,weight,"position",source,cbt_assessment_type)
    values('JSS 1A','Mathematics','CBT / Online Exam','Third Term','2026/2027',20,1,0,'manual','exam')`);
  const e = (await S.one(`insert into cbt_exams(class,assessment_type,code,max_score,duration_min,report_column,subject,term,session)
    values('JSS 1A','exam','OWN1',20,45,'','Mathematics','Third Term','2026/2027') returning id`)).id;
  await S.db.exec(`insert into cbt_results(exam_id,student_name,student_id_ref,score,total,percent,grading_status,engine_version)
    values('${e}','Efe Giwa','ADM5',14,20,70,'graded','v5.1.3')`);
  const out = (await S.one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,20,true,'best') r`, [e])).r;
  const cols = await S.q(`select name, subject from assessment_columns order by created_at`);
  ok(cols.length === 1, 'the push never creates a heading of its own', cols.length);
  ok(out.ok === false && out.error === 'no_report_column',
     'the invented heading is refused, by name, with nothing written', out);

}

console.log('\n5. the published sheet the report card prints is rebuilt by the push itself');
{
  const S = await school();
  const a = await learner(S, 'ADM6', 'Femi Lawal');
  await seedColumn(S, 'Physics');
  const e = await exam(S, 'EXAM5', 'Physics', 'exam', 'CBT');
  await S.db.exec(`insert into cbt_results(exam_id,student_name,student_id_ref,score,total,percent,grading_status,engine_version)
    values('${e}','Femi Lawal','ADM6',19,20,95,'graded','v5.1.3')`);
  await S.one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,20,true,'best') r`, [e]);
  const rc = await S.q(`select * from report_cards`);
  ok(rc.length === 1, 'publishing a mark also publishes the sheet', rc.length);
  /* report_cards has never carried a per-subject jsonb column - the subject rows
     are read from the ledger and printed from there. What the SHEET must carry is
     the learner's published figure, so that is what is asserted. */
  const r0 = rc[0] || {};
  ok(Number(r0.subjects_sat || 0) === 1, 'and the sheet counts the subject that was pushed',
    { subjects_sat: r0.subjects_sat, subjects_expected: r0.subjects_expected });
  ok(Number(r0.total || 0) > 0 && Number(r0.percentage || 0) > 0,
    'with the pushed total on it', { total: r0.total, percentage: r0.percentage, grade: r0.grade });
}

console.log('\n6. a push that changes a mark changes the PUBLISHED sheet, not just the ledger');
{
  const S = await school();
  await learner(S, 'ADM7', 'Gloria Musa');
  await seedColumn(S, 'Government');
  const e = await exam(S, 'EXAM6', 'Government', 'exam', 'CBT');
  await S.db.exec(`insert into cbt_results(exam_id,student_name,student_id_ref,score,total,percent,grading_status,engine_version)
    values('${e}','Gloria Musa','ADM7',10,20,50,'graded','v5.1.3')`);
  await S.one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,20,true,'best') r`, [e]);
  const first = (await S.one(`select total from report_cards limit 1`)).total;
  await S.db.exec(`update cbt_results set score=20, percent=100 where exam_id='${e}'`);
  await S.one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,20,true,'best') r`, [e]);
  const second = (await S.one(`select total from report_cards limit 1`)).total;
  ok(Number(second) > Number(first), 'a re-push moves the published total (this is "the old marks are still there")', { first, second });
}

console.log('\n7. V12.96 — one click removes what the software made, and the admin heading takes over');
{
  const S = await school();
  await learner(S, 'ADM8', 'Hauwa Bello');
  await S.one(`insert into assessment_columns(class,subject,name,term,session,max_mark,weight,"position",source,cbt_assessment_type)
    values('JSS 1A','Mathematics','CBT / Online Exam','Third Term','2026/2027',20,1,0,'manual','exam')`);
  const e = (await S.one(`insert into cbt_exams(class,assessment_type,code,max_score,duration_min,report_column,subject,term,session)
    values('JSS 1A','exam','OWN2',20,45,'','Mathematics','Third Term','2026/2027') returning id`)).id;
  await S.db.exec(`insert into cbt_results(exam_id,student_name,student_id_ref,score,total,percent,grading_status,engine_version)
    values('${e}','Hauwa Bello','ADM8',14,20,70,'graded','v5.1.3')`);
  /* the school then does the right thing: removes what the software made and
     designs its own heading. The same push now lands in it. */
  const purge = (await S.one(`select public.sc_purge_machine_columns(false) p`)).p;
  ok(purge.ok === true && Number(purge.deleted_columns) >= 1,
     'one click removes the invented heading', purge);
  await S.one(`insert into assessment_columns(class,subject,name,term,session,max_mark,weight,"position",source,cbt_assessment_type)
    values('JSS 1A','Mathematics','CBT EXAM','Third Term','2026/2027',20,1,0,'admin','exam')`);
  const out2 = (await S.one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,20,true,'best') r`, [e])).r;
  const cols2 = await S.q(`select name, max_mark from assessment_columns order by created_at`);
  ok(cols2.length === 1 && cols2[0].name === 'CBT EXAM', 'and the admin heading is the only one left', cols2);
  ok(out2.ok === true && Number(out2.saved) === 1, 'the mark lands in the ADMIN heading', out2);
  const mark = await S.q(`select score from report_scores where subject='Mathematics'`);
  ok(mark.length === 1 && Number(mark[0].score) === 14, 'the mark is the mark the tutor earned', mark);
}

console.log('\n' + (fail ? 'FAILED — ' + fail + ' check(s)' : 'PUSH REACHES THE CARD OK') + ' — ' + pass + ' passed, ' + fail + ' failed.\n');
process.exit(fail ? 1 : 0);
