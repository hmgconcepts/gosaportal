/* V12.73 item 9 (restored V12.95) — a CBT whose Report column is changed must
 * MOVE its mark: after the remap + a re-push there is still exactly ONE row for
 * that learner and subject, it sits in the new column, and the mid-term report
 * that was built from it is regenerated rather than left stale.
 *
 * This is the chain the school reported as "two results for one CBT": old mark in
 * the old column, new mark in the new one, the card printing both.
 *
 * Run: node tools/verification/tmp-cbt-remap.mjs
 */
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { schemaText } from './schema-loader.mjs';

const H = new URL('.', import.meta.url).pathname;
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS', m)) : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 300))); };

const ADM = '11111111-1111-1111-1111-111111111111';
const db = await PGlite.create();
await db.exec(fs.readFileSync(H + 'pglite-boot.sql', 'utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;`);
await db.exec(schemaText(H + '../../database/complete-schema.sql'));
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];

await db.exec(`insert into auth.users(id,email) values('${ADM}','a@x.t') on conflict do nothing;
  insert into profiles(id,full_name,role,status) values('${ADM}','Bursar','admin','approved')
    on conflict(id) do update set role='admin',status='approved';`);
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [ADM]);
await db.exec(`insert into classes(name) values('JSS 1A') on conflict do nothing;
  insert into academic_periods(session,term,is_current) values('2026/2027','First Term',true) on conflict do nothing;`);
const sid = (await one(`insert into students(admission_no,full_name,class,gender,date_of_birth)
  values('ADM001','Ada Obi','JSS 1A','F','2013-04-01') returning id`)).id;

/* the sheet the school designed: a CA column and a Midterm column */
await db.exec(`insert into assessment_columns(class,subject,name,term,session,max_mark,weight,"position",source,cbt_assessment_type) values
  ('JSS 1A','*','CA1','First Term','2026/2027',20,1,0,'manual','ca'),
  ('JSS 1A','*','Midterm Test','First Term','2026/2027',20,1,1,'manual','midterm')`);
const exam = (await one(`insert into cbt_exams(class,assessment_type,code,max_score,duration_min,report_column,subject,term,session)
  values('JSS 1A','ca','MTH1',20,60,'CA1','Mathematics','First Term','2026/2027') returning id`)).id;
await db.exec(`insert into cbt_results(exam_id,student_name,student_id_ref,score,total,percent,grading_status,engine_version)
  values('${exam}','Ada Obi','ADM001',16,20,80,'graded','v5.1.3')`);

const push = async () => (await one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,20,true,'best') r`, [exam])).r;
const rows = async () => q(`select ac.name, rs.score from public.report_scores rs
  join public.assessment_columns ac on ac.id=rs.column_id order by 1`);

console.log('\n1. the first push lands where the exam says');
let out = await push();
ok(out.ok === true && out.saved === 1, 'the push writes one mark', out);
ok((await rows()).map(r => r.name).join() === 'CA1', 'in the CA1 column', await rows());

console.log('\n2. the office moves the exam to the Midterm column, THEN re-pushes');
await db.exec(`update cbt_exams set report_column='Midterm Test' where id='${exam}'`);
const moved = (await one(`select public.sc_report_remap_cbt('${exam}',null,null,true) r`)).r;
ok(moved.ok === true, 'the remap runs', moved);
await db.exec(`update cbt_results set score=18, percent=90 where exam_id='${exam}'`);
out = await push();
ok(out.ok === true, 'the re-push succeeds', out);
const after = await rows();
ok(after.length === 1, 'there is still exactly ONE row for this learner and subject', after);
ok(after[0].name === 'Midterm Test', 'and it is in the column the exam now names', after);
ok(Number(after[0].score) === 18, 'carrying the regraded score, not the old one', after);

console.log('\n3. the mid-term report is regenerated from the moved mark');
const gen = (await one(`select public.generate_midterm_reports('JSS 1A','First Term','2026/2027') r`)).r;
ok(gen && gen.ok !== false, 'generate_midterm_reports answers ok', gen);
const mt = await q(`select scores, has_scores from public.midterm_report_cards where student_id_ref='ADM001'`);
ok(mt.length === 1 && mt[0].has_scores === true, 'one mid-term card, with scores', mt);
ok(JSON.stringify(mt[0].scores).includes('18'), 'the card carries the moved figure, not the old one', mt[0].scores);

console.log('\n4. a third push still does not double up');
await push();
ok((await rows()).length === 1, 'three pushes, one row — no duplicate on the card', await rows());

console.log(`\ncbt remap: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
