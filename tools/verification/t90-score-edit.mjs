/* V12.94 (items 5 + 8) — EDITING A WRONG SCORE MUST ALWAYS SAVE.
   The school hit "duplicate key value violates unique constraint report_scores_uq"
   while correcting scores that were already on the sheet, and (separately) a mark
   saved for one subject could land on another subject's row because the row lookup
   did not carry the subject. This suite pins both. */
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { schemaText } from './schema-loader.mjs';
const H = new URL('.', import.meta.url).pathname;
const ROOT = H.replace(/tools\/verification\/$/, '');
const A = '22222222-2222-2222-2222-222222222222';
let pass=0, fail=0;
const ok=(c,m,x)=>{c?(pass++,console.log('  PASS',m)):(fail++,console.log('  FAIL',m,x===undefined?'':JSON.stringify(x).slice(0,300)));};
const db = await PGlite.create();
await db.exec(fs.readFileSync(H+'pglite-boot.sql','utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;`);
await db.exec(schemaText(ROOT+'database/complete-schema.sql'));
const q=async(s,p)=>(await db.query(s,p)).rows;
await db.exec(`insert into auth.users(id,email) values('${A}','t@x.t') on conflict do nothing;
  insert into profiles(id,full_name,role,status) values('${A}','Tutor','teacher','approved') on conflict(id) do update set role='teacher',status='approved';`);
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[A]);
const col = (await q(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source)
  values('JSS 2','*','First Term','2026/2027','C/A 1',10,1,1,'manual') returning id`))[0].id;
await db.exec(`insert into students(admission_no,full_name,class,gender,date_of_birth) values('ADM/9','Ada Obi','JSS 2','F','2011-01-01')`);

const rows = (subj, score) => JSON.stringify([{ column_id: col, student_id_ref:'ADM/9', student_name:'Ada Obi',
  class:'JSS 2', subject: subj, term:'First Term', session:'2026/2027', score, source:'manual' }]);

console.log('\n1. the same mark saved twice updates, it does not explode');
let r = await q(`select public.sc_save_report_score($1::jsonb) j`, [rows('Mathematics', 7)]);
ok(r[0].j.ok === true, 'first save committed', r[0].j);
r = await q(`select public.sc_save_report_score($1::jsonb) j`, [rows('Mathematics', 9)]);
ok(r[0].j.ok === true, 'correcting the score committed (no 23505)', r[0].j);
let one = await q(`select score from report_scores where column_id='${col}' and subject='Mathematics'`);
ok(one.length === 1 && Number(one[0].score) === 9, 'one row, carrying the corrected mark', one);

console.log('\n2. a cell the lookup cannot match is UPDATED, never a raw 23505');
await db.exec(`insert into report_scores(column_id,student_id_ref,student_name,class,subject,term,session,score,source)
  values('${col}','ADM/9 ','Ada Obi','JSS 2','Mathematics','First  Term','2026/2027',4,'manual')`);
r = await q(`select public.sc_save_report_score($1::jsonb) j`, [rows('Mathematics', 6)]);
ok(r[0].j.ok === true, 'the collision is absorbed and the save succeeds', r[0].j);

console.log('\n3. one subject never overwrites another subject');
await q(`select public.sc_save_report_score($1::jsonb) j`, [rows('English', 8)]);
const both = await q(`select subject, score from report_scores where column_id='${col}' order by subject`);
ok(both.length === 2, 'two subjects hold two different marks', both);
ok(both.find(b=>b.subject==='English') && Number(both.find(b=>b.subject==='English').score) === 8,
   'English carries its own mark', both);

console.log('\n' + (fail ? 'FAILED — '+fail+' check(s)' : 'SCORE EDIT OK') + ` — ${pass} passed, ${fail} failed.\n`);
process.exit(fail?1:0);
