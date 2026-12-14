import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { schemaText } from './schema-loader.mjs';
const H = new URL('.', import.meta.url).pathname;
const ADMIN='11111111-1111-1111-1111-111111111111';
const db = await PGlite.create();
await db.exec(fs.readFileSync(H+'pglite-boot.sql','utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;`);
await db.exec(schemaText(H+'../../database/complete-schema.sql'));
const q=async(s,p)=>(await db.query(s,p)).rows;
await db.exec(`insert into auth.users(id,email) values('${ADMIN}','a@x.t') on conflict do nothing;
 insert into profiles(id,full_name,role,status) values('${ADMIN}','Registrar','admin','approved') on conflict(id) do update set role='admin',status='approved';`);
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[ADMIN]);
console.log('is_prep(prep) =', JSON.stringify(await q(`select public.sc_is_prep_assessment('prep') v`)));
console.log('triggers:', JSON.stringify(await q(`select tgname from pg_trigger where tgrelid='public.report_scores'::regclass and not tgisinternal`)));
const col=(await q(`insert into assessment_columns(class,subject,term,session,name,max_mark,cbt_assessment_type) values('JSS 1','Maths','First Term','2025/2026','Prep Rehearsal',20,'prep') returning id`))[0].id;
try{ await q(`insert into report_scores(column_id,student_id_ref,student_name,class,subject,term,session,score) values($1,'A1','Ada','JSS 1','Maths','First Term','2025/2026',18)`,[col]); console.log('INSERT ALLOWED (bug)'); }
catch(e){ console.log('REFUSED:', e.message.slice(0,120)); }
console.log('guard source:', (await q(`select pg_get_functiondef('public.sc_report_guard_prep()'::regprocedure) d`))[0].d.slice(0,400));
console.log('col type:', JSON.stringify(await q(`select id, cbt_assessment_type from assessment_columns where name='Prep Rehearsal'`)));
console.log('rows now:', JSON.stringify(await q(`select count(*) c from report_scores`)));
