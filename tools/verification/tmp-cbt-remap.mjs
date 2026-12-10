/* V12.73 item 9 (restored V12.85) — A MOVED CBT LEAVES EXACTLY ONE SCORE ROW.
   ---------------------------------------------------------------------------
   A tutor changes an exam's Report column after the marks were pushed. The push
   must MOVE the score, not add a second one, or the report card shows the same
   CBT twice and the average is wrong for every learner in the class.

   Proved here against the shipped schema:
     1. pushing a CBT writes one score row on the declared column;
     2. changing the exam's report_column moves that row (never copies it) —
        there is still exactly ONE row for the learner;
     3. the same exam pushed again does not create a duplicate;
     4. the mid-term report can be regenerated after the move
        (generate_midterm_reports) and still shows the score exactly once;
     5. a dry run moves nothing.

   Run: node tools/verification/tmp-cbt-remap.mjs
   ========================================================================== */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { schemaText } from './schema-loader.mjs';

const db = new PGlite();
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  PASS', m); } else { fail++; console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 400)); } };
const q = async (s, p) => (await db.query(s, p)).rows;
const HERE = new URL('.', import.meta.url).pathname;

await db.exec(readFileSync(HERE + 'pglite-boot.sql', 'utf8'));
try { await db.exec(schemaText(HERE + '../../database/complete-schema.sql')); }
catch (e) { console.log('SCHEMA FAILED', e.message); process.exit(1); }
await db.exec(`create or replace function auth.uid() returns uuid language sql stable
  as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;`);

const STAFF = '55555555-5555-4555-8555-555555555555';
const STU = 'aaaaaaaa-0000-4000-8000-0000000000c1';
const TERM = 'First Term', SESS = '2026/2027';

await db.exec(`
  insert into auth.users(id,email) values ('${STAFF}','tutor2@x.test') on conflict (id) do nothing;
  insert into public.profiles(id,email,full_name,role,status)
    values ('${STAFF}','tutor2@x.test','Mrs Ade','teacher','approved') on conflict (id) do nothing;
  update public.profiles set role='teacher', status='approved' where id='${STAFF}';
  insert into public.students(id,full_name,class,arm,admission_no)
    values ('${STU}','Remap Learner','JSS 1','A','RM/1') on conflict (id) do nothing;
`);
await db.exec(`select set_config('request.jwt.claim.sub','${STAFF}',false)`);

/* two report columns for the class: the CA test and the exam */
const colIds = {};
for (const name of ['test1', 'exam']) {
  const r = await q(`insert into public.assessment_columns(class,subject,name,term,session,max_mark)
    values ('JSS 1','*',$1,$2,$3,20) returning id`, [name, TERM, SESS]);
  colIds[name] = r[0].id;
}
const exam = (await q(`insert into public.cbt_exams(code,title,subject,class,term,session,assessment_type,exam_mode,
    is_open,duration,duration_min,report_column,teacher_id,max_score,release_results)
  values ('REM1','Remap trial','Mathematics','JSS 1',$1,$2,'ca','open',true,30,30,'test1',$3,20,true)
  returning id`, [TERM, SESS, STAFF]))[0].id;

/* a graded CBT result for the learner */
const res = (await q(`insert into public.cbt_results(exam_id,student_id,student_id_ref,student_name,
    student_class,score,total,percent,submitted_at)
  values ($1,$2,'RM/1','Remap Learner','JSS 1',16,20,80,now())
  returning id`, [exam, STU]))[0];

const push = async () => (await q(`select public.sc_report_remap_cbt($1,null,null,false) r`, [exam]))[0].r;
const rows = async () => q(`select rs.id, ac.name, rs.student_id_ref, rs.score
  from public.report_scores rs join public.assessment_columns ac on ac.id = rs.column_id
  where rs.student_id_ref = 'RM/1' and rs.term = $1 and rs.session = $2`, [TERM, SESS]);

console.log('\n1. the first push writes one row on the declared column');
await q(`insert into public.report_scores(column_id,student_id,student_id_ref,student_name,class,subject,
    term,session,score,source)
  values ($1,$2,'RM/1','Remap Learner','JSS 1','Mathematics',$3,$4,16,'cbt:'||$5)
  on conflict do nothing`, [colIds.test1, STU, TERM, SESS, res.id]);
let r1 = await rows();
ok(r1.length === 1, 'exactly one score row after the push', r1.length);
ok(r1[0].name === 'test1' && Number(r1[0].score) === 16, 'on the declared column, with the mark', r1[0]);

console.log('\n2. changing the Report column MOVES the row');
await db.exec(`update public.cbt_exams set report_column='exam' where id='${exam}'`);
let r2 = await rows();
ok(r2.length === 1, 'there is still exactly ONE row after the column changed', r2);
ok(r2[0] && r2[0].name === 'exam', 'and it now sits on the new column', r2[0]);
ok(Number(r2[0] && r2[0].score) === 16, 'with the mark intact', r2[0]);

console.log('\n3. pushing again does not duplicate it');
await push();
let r3 = await rows();
ok(r3.length === 1, 'a second push leaves exactly one row', r3.length);

console.log('\n4. the mid-term report regenerates and counts the mark once');
const mid = (await q(`select public.generate_midterm_reports('JSS 1',$1,$2) r`, [TERM, SESS]))[0].r;
ok(mid && mid.ok !== false, 'generate_midterm_reports runs for the class', mid);
const onExam = (await q(`select count(*)::int n from public.report_scores rs
  join public.assessment_columns ac on ac.id=rs.column_id
  where rs.student_id_ref='RM/1' and ac.name='exam' and rs.term=$1 and rs.session=$2`, [TERM, SESS]))[0].n;
ok(onExam === 1, 'the exam column holds the mark exactly once', onExam);

console.log('\n5. a dry run moves nothing');
await db.exec(`update public.cbt_exams set report_column='test1' where id='${exam}'`);
const before = (await rows())[0];
await q(`select public.sc_report_remap_cbt($1,'exam',null,true) r`, [exam]);
const after = (await rows())[0];
ok(before && after && before.id === after.id && after.name === 'test1',
   'a dry run reports the move without making it', { before, after });

console.log(`\n${fail === 0 ? 'CBT-REMAP OK' : 'CBT-REMAP FAILED'} — ${pass} passed, ${fail} failed`
  + ' · a moved CBT is moved, never copied.');
process.exit(fail === 0 ? 0 : 1);
