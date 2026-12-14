import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { schemaText } from './schema-loader.mjs';
const H = new URL('.', import.meta.url).pathname;
const A='11111111-1111-1111-1111-111111111111';
let pass=0,fail=0; const ok=(c,m,x)=>{c?(pass++,console.log('  PASS',m)):(fail++,console.log('  FAIL',m,x===undefined?'':JSON.stringify(x).slice(0,300)));};
const db = await PGlite.create();
await db.exec(fs.readFileSync(H+'pglite-boot.sql','utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;`);
await db.exec(schemaText(H+'../../database/complete-schema.sql'));
const q=async(s,p)=>(await db.query(s,p)).rows, one=async(s,p)=>(await q(s,p))[0];
await db.exec(`insert into auth.users(id,email) values('${A}','a@x.t') on conflict do nothing;
 insert into profiles(id,full_name,role,status) values('${A}','Registrar','admin','approved') on conflict(id) do update set role='admin',status='approved';`);
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[A]);
const st1=(await one(`insert into students(admission_no,full_name,class,gender,date_of_birth) values('ADM1','Ada Obi','JSS 1A','F','2013-04-01') returning id`)).id;
const st2=(await one(`insert into students(admission_no,full_name,class,gender,date_of_birth) values('ADM2','Bola Eze','JSS 1A','M','2013-05-01') returning id`)).id;
await db.exec(`insert into attendance(student_id,class,date,status) values('${st1}','JSS 1A','2026-09-07','present'),
 ('${st1}','JSS 1A','2026-09-08','present'),('${st2}','JSS 1A','2026-09-07','absent') on conflict do nothing;`);

console.log('\n1. the roster shows every learner for one day');
const ros=await one(`select public.sc_attendance_day_roster('JSS 1A','2026-09-08') j`);
ok(ros.j.ok===true && ros.j.count===2,'two learners listed',ros.j.count);
const ada=(ros.j.learners||[]).find(x=>x.name==='Ada Obi');
ok(ada && ada.status==='present','and carries the mark that exists',ada&&ada.status);
const bola=(ros.j.learners||[]).find(x=>x.name==='Bola Eze');
ok(bola && !bola.status,'and shows a blank where none was taken');

console.log('\n2. each pupil is marked on each day, separately');
const mk=await one(`select public.sc_attendance_mark_days('JSS 1A',array['2026-09-08']::date[],'present',null,$1::jsonb) j`,
  [JSON.stringify([{student_id:st1,status:'present'},{student_id:st2,status:'late'}])]);
ok(mk.j.ok===true && Number(mk.j.marked)===2,'two marks written',mk.j);
const rows=await q(`select s.admission_no,a.date,a.status from attendance a join students s on s.id=a.student_id where a.date='2026-09-08' order by 1`);
ok(rows.length===2,'one row per learner',rows);
ok(rows.find(r=>r.admission_no==='ADM2').status==='late','the late pupil is late, not the whole class');

console.log('\n3. one status for everyone still works (the old door)');
const all=await one(`select public.sc_attendance_mark_days('JSS 1A',array['2026-09-09']::date[],'present',null,null) j`);
ok(all.j.ok===true && Number(all.j.marked)===2,'both learners marked present',all.j);

console.log('\n4. the push lands in the Attendance column of EVERY subject');
await db.exec(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source) values
 ('JSS 1A','Mathematics','First Term','2026/2027','CA1',20,1,0,'manual'),
 ('JSS 1A','English','First Term','2026/2027','CA1',20,1,1,'manual')`);
await db.exec(`insert into results(class,term,session,student_id,student_name,subject) values
 ('JSS 1A','First Term','2026/2027','${st1}','Ada Obi','Basic Science') on conflict do nothing;`);
const dry=await one(`select public.sc_push_attendance_per_subject('JSS 1A','First Term','2026/2027','2026-09-01','2026-09-30',true) j`);
ok(dry.j.ok===true && dry.j.dry_run===true,'the dry run answers',dry.j);
ok(Number(dry.j.would_write)>0,'and says how many figures it would write',dry.j.would_write);
const subjects=new Set((dry.j.preview||[]).map(x=>x.subject));
ok(subjects.has('Mathematics')&&subjects.has('English'),'a subject with no Attendance column is planned too',[...subjects]);
ok(subjects.has('Basic Science'),'and a subject known only from the results ledger',[...subjects]);
const before=(await one(`select count(*) c from report_scores`)).c;
ok(Number(before)===0,'the dry run wrote nothing',before);
const real=await one(`select public.sc_push_attendance_per_subject('JSS 1A','First Term','2026/2027','2026-09-01','2026-09-30',false) j`);
ok(real.j.ok===true,'the real push answers ok',real.j);
ok(Number(real.j.marks_written)===6,'3 subjects x 2 learners = 6 marks',real.j.marks_written);
ok(Number(real.j.scored_columns)===3,'one Attendance column per subject',real.j.scored_columns);
const sc=await q(`select rs.subject,rs.score,c.max_mark from report_scores rs join assessment_columns c on c.id=rs.column_id order by 1,2`);
ok(sc.length===6,'six rows on the sheet',sc.length);
const adaPct=await one(`select percent from report_subject_attendance where student_id='${st1}' and subject='Mathematics'`);
ok(Number(adaPct.percent)===100,'Ada was present all 3 days → 100%',adaPct.percent);
const bolaPct=await one(`select percent from report_subject_attendance where student_id='${st2}' and subject='Mathematics'`);
ok(Number(bolaPct.percent)===66.67,'Bola was absent 1 day and late 1 day → 2 of 3 = 66.67%',bolaPct.percent);
const adaSc=sc.filter(r=>r.subject==='Mathematics');
ok(adaSc.every(r=>Number(r.score)<=Number(r.max_mark)),'no score exceeds its column maximum',adaSc);
const again=await one(`select public.sc_push_attendance_per_subject('JSS 1A','First Term','2026/2027','2026-09-01','2026-09-30',false) j`);
const rows2=(await one(`select count(*) c from report_scores`)).c;
ok(Number(rows2)===6,'re-pushing updates the same six rows, it does not duplicate them',rows2);
console.log('\n'+(fail?`FAILED ${fail} of ${pass+fail}`:`ALL PASS (${pass} checks)`));
process.exit(fail?1:0);
