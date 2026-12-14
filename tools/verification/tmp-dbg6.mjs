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
 insert into profiles(id,full_name,role,status) values('${ADMIN}','R','admin','approved') on conflict(id) do update set role='admin',status='approved';`);
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[ADMIN]);
console.log('triggers on report_scores:', JSON.stringify(await q(`select tgname from pg_trigger where tgrelid='public.report_scores'::regclass and not tgisinternal`)));
console.log('unique indexes:', JSON.stringify(await q(`select indexdef from pg_indexes where tablename='report_scores' and indexdef ilike '%unique%'`)));
const col=(await one(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source) values('JSS 1A','Maths','First Term','2026/2027','CBT',20,1,0,'cbt') returning id`)).id;
const ins=`insert into report_scores(column_id,student_id_ref,student_name,class,subject,term,session,score,source,updated_by,updated_at)
 values($1,'ADM1','Ada Obi','JSS 1A','Maths','First Term','2026/2027',$2,'cbt:x',null,now())
 on conflict (column_id,student_id_ref,student_name,class,subject,term,session) do update set score=excluded.score, updated_at=now() returning 1`;
console.log('ins1', JSON.stringify(await q(ins,[col,10])));
console.log('ins2', JSON.stringify(await q(ins,[col,15])));
console.log('rows', JSON.stringify(await q(`select score from report_scores`)));
