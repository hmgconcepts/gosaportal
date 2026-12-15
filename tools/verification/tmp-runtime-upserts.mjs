/* V12.95 — the three upserts that named a key the database did not have.
 *
 * All three were invisible to every static audit and each failed at run time:
 *   · compute_punctuality_awards   on conflict (student_id, date, slot)   -> no `slot` column
 *   · sc_assignment_cbt_sync       on conflict (cbt_exam_id, student_id)  -> key is +subject
 *   · demo-seed class_fee_structure on conflict (class, arm, department, term)
 *                                                                        -> key is +session, +student_type
 * The seed case died loudly; the other two failed inside exception blocks, so the
 * feature looked wired but did nothing. These checks execute the real paths.
 *
 * Run: node tools/verification/tmp-runtime-upserts.mjs
 */
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { schemaText } from './schema-loader.mjs';

const H = new URL('.', import.meta.url).pathname;
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS', m)) : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 300))); };

const ADM = '22222222-2222-2222-2222-222222222222';
const db = await PGlite.create();
await db.exec(fs.readFileSync(H + 'pglite-boot.sql', 'utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;`);
await db.exec(schemaText(H + '../../database/complete-schema.sql'));
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];

await db.exec(`insert into auth.users(id,email,email_confirmed_at) values('${ADM}','admin@x.test',now()) on conflict (id) do nothing;
  insert into profiles(id,full_name,role,status) values('${ADM}','Admin','admin','approved')
  on conflict(id) do update set role='admin',status='approved';`);
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [ADM]);
await db.exec(`insert into classes(name) values('JSS 1A') on conflict do nothing;
  insert into academic_periods(session,term,is_current) values('2026/2027','First Term',true) on conflict do nothing;`);
const sid = (await one(`insert into students(admission_no,full_name,class,gender,date_of_birth)
  values('ADM900','Ada Obi','JSS 1A','F','2013-04-01') returning id`)).id;

console.log('\n1. punctuality awards run (they used to name a column the table does not have)');
await db.exec(`update punctuality_config set enabled=true, deadline='08:00', checkout_open='14:00',
  points_full=5, points_partial=0, require_checkout=true where id=1`);
await db.exec(`insert into student_clock(student_id,clock_in,clock_out,date)
  values('${sid}', (current_date+time'07:20')::timestamptz, (current_date+time'15:30')::timestamptz, current_date)`);
let out;
try { out = await one(`select public.compute_punctuality_awards(current_date,'') n`); ok(true, 'the award run does not raise', out); }
catch (e) { ok(false, 'the award run does not raise', e.message); }
const awards = await q(`select points, rule from punctuality_awards where student_id='${sid}'`);
ok(awards.length === 1, 'exactly one award row for the learner', awards);
ok(Number(awards[0]?.points) === 5 && awards[0]?.rule === 'full', 'full marks, rule "full"', awards[0]);
const second = await one(`select public.compute_punctuality_awards(current_date,'') n`);
const again = await q(`select points from punctuality_awards where student_id='${sid}'`);
ok(again.length === 1, 're-running updates the same row instead of failing on the key', { second, again });

console.log('\n2. a CBT marked as an assignment mirrors its scores');
const exam = (await one(`insert into cbt_exams(class,assessment_type,code,title,max_score,duration_min,subject,term,session,teacher_id,close_at)
  values('JSS 1A','assignment','ASG1','Assignment one',10,30,'Mathematics','First Term','2026/2027','${ADM}',now()+interval '7 days') returning id`)).id;
await db.exec(`insert into cbt_results(exam_id,student_name,student_id_ref,score,total,percent,grading_status,engine_version)
  values('${exam}','Ada Obi','ADM900',8,10,80,'graded','v5.1.3')`);
let sync;
try { sync = await one(`select public.sc_assignment_cbt_sync('${exam}') j`); ok(true, 'the sync returns instead of throwing', sync); }
catch (e) { ok(false, 'the sync returns instead of throwing', e.message); }
ok(sync?.j?.synced === 1, 'it reports one learner synced (it used to report 0 and skip silently)', sync?.j);
const scores = await q(`select score, max_score, subject from assignment_scores where cbt_exam_id='${exam}'`);
ok(scores.length === 1, 'one mirrored score row', scores);
ok(Number(scores[0]?.score) === 8, 'carrying the CBT mark', scores[0]);
const resync = await one(`select public.sc_assignment_cbt_sync('${exam}') j`);
ok((await q(`select 1 from assignment_scores where cbt_exam_id='${exam}'`)).length === 1,
   'syncing twice keeps one row (no duplicate on the report sheet)', resync?.j);

console.log('\n3. the demo fee table upserts on the key it really has');
const seed = fs.readFileSync(H + '../../database/demo-seed.sql', 'utf8');
const fees = seed.match(/insert into public\.class_fee_structure[\s\S]*?on conflict \(([^)]*)\)/);
ok(!!fees, 'the seed upserts class_fee_structure');
ok(fees && /session/.test(fees[1]) && /student_type/.test(fees[1]),
   'its conflict target names the shipped key (class, arm, department, term, session, student_type)', fees?.[1]);
const keyRow = await one(`select 1 from pg_index i join pg_class c on c.oid=i.indrelid
  where c.relname='class_fee_structure' and i.indisunique
    and (select count(*) from unnest(i.indkey::int2[]) k where k>0)=6`);
ok(!!keyRow, 'and the schema really has a six-column unique key on that table');

console.log(`\nruntime upserts: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
