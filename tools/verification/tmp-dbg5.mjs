import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { schemaText } from './schema-loader.mjs';
const H = new URL('.', import.meta.url).pathname;
const ADMIN='11111111-1111-1111-1111-111111111111';
const db = await PGlite.create();
await db.exec(fs.readFileSync(H+'pglite-boot.sql','utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;`);
await db.exec(schemaText(H+'../../database/complete-schema.sql'));
const q=async(s,p)=>(await db.query(s,p)).rows, one=async(s,p)=>(await q(s,p))[0];
await db.exec(`insert into auth.users(id,email) values('${ADMIN}','a@x.t') on conflict do nothing;
 insert into profiles(id,full_name,role,status) values('${ADMIN}','Registrar','admin','approved') on conflict(id) do update set role='admin',status='approved';`);
await db.exec(`insert into classes(name,class_teacher) values('JSS 1A','T') on conflict do nothing;`);
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[ADMIN]);
await one(`insert into students(admission_no,full_name,class,gender,date_of_birth) values('ADM1','Ada Obi','JSS 1A','F','2013-04-01') returning id`);
const ex=(await one(`insert into cbt_exams(class,assessment_type,code,max_score,duration_min,report_column,subject,term,session) values('JSS 1A','exam','E1',20,45,'CBT','Mathematics','First Term','2026/2027') returning id`)).id;
const prep=(await one(`insert into cbt_exams(class,assessment_type,code,max_score,duration_min,report_column,subject,term,session) values('JSS 1A','prep','P1',20,45,'CBT','Mathematics','First Term','2026/2027') returning id`)).id;
await db.exec(`insert into cbt_results(exam_id,student_name,student_id_ref,score,total,percent,grading_status,engine_version) values('${ex}','Ada Obi','ADM1',15,20,75,'graded','v5.1.3')`);
for (const n of [1,2,3]) {
  const r=await one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,20,true,'best') j`,[ex]);
  console.log('PUSH'+n, JSON.stringify({ok:(r.j||{}).ok,saved:(r.j||{}).saved,verified:(r.j||{}).verified,msg:(r.j||{}).message,err:(r.j||{}).error}));
  console.log('  rows', JSON.stringify(await q(`select count(*) c, sum(score) s from report_scores`)));
}
