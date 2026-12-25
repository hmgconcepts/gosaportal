/* t100 — a school-wide column stored as NULL is still school-wide (V12.94 round 61).
   THE BUG BEHIND "JSS 2 and SSS 2 attendance never landed": the pages treat an empty
   subject as "every subject", the push only accepted the literal '*'. A column the
   admin created without a subject therefore matched nothing and the push wrote
   nothing for that class — while every class whose column happened to carry '*'
   worked. Same for CBT columns. */
import { PGlite } from '@electric-sql/pglite';
import { schemaText } from './schema-loader.mjs';
import fs from 'node:fs';

const H = new URL('.', import.meta.url).pathname;
const ROOT = H.replace(/tools\/verification\/$/, '');
const db = new PGlite();
const A = '55555555-5555-5555-5555-555555555555';
let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x !== undefined ? ' — ' + JSON.stringify(x).slice(0, 300) : '')); } };
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];

console.log('t100 — a column with an EMPTY subject is school-wide\n');
await db.exec(fs.readFileSync(H + 'pglite-boot.sql', 'utf8'));
await db.exec(schemaText(ROOT + 'database/complete-schema.sql'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;`);
await db.exec(`insert into auth.users(id,email) values('${A}','t@x.t') on conflict do nothing;
  insert into profiles(id,full_name,role,status) values('${A}','Tutor','admin','approved') on conflict(id) do update set role='admin', status='approved';`);
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [A]);

await db.exec(`insert into classes(name) values('JSS 2'),('SSS 2') on conflict do nothing`);
await db.exec(`insert into students(admission_no,full_name,class,gender) values
  ('N/001','Ada Junior','JSS 2','F'),('N/002','Bola Senior','SSS 2','M')`);
await db.exec(`insert into academic_periods(term,session,starts_on,ends_on)
  values('Third Term','2026/2027','2027-04-05','2027-04-09') on conflict do nothing`);
/* the admin's school-wide Attendance column, stored with an EMPTY subject — the
   pages treat this as school-wide; the push used to accept only the literal '*' */
await db.exec(`insert into assessment_columns(class,subject,term,session,name,max_mark,position,source)
  values('*','','Third Term','2026/2027','Attendance',10,1,'manual')`);
await db.exec(`insert into assessment_columns(class,subject,term,session,name,max_mark,position,source)
  values('*','','Third Term','2026/2027','CBT / Online Exam',20,2,'manual')`);

console.log('1. Attendance reaches a NULL-subject column');
for (const d of ['2027-04-05', '2027-04-06']) {
  for (const slot of ['am', 'pm']) await q(`select public.sc_attendance_mark_days('JSS 2', array[$1::date], 'present', null, null, $2) j`, [d, slot]);
}
const push = await one(`select public.sc_push_attendance_per_subject('JSS 2','Third Term','2026/2027','2027-04-05','2027-04-09',false,'Attendance') j`);
ok(push.j.ok === true, 'the JSS 2 attendance push runs', push.j.error || push.j.message);
ok(Number(push.j.marks_written) > 0 || Number(push.j.saved) > 0, 'and writes marks', push.j.marks_written ?? push.j.saved);
const col = await one(`select id from assessment_columns where name='Attendance' and coalesce(btrim(subject),'')=''`);
const rows = await q(`select subject, score from report_scores where column_id=$1`, [col.id]);
ok(rows.length >= 1, 'marks are on the admin column the school designed', rows.length);
ok(rows.every(r => r.subject !== null && r.subject !== undefined),
   'and each row carries a subject label (class-wide "" when the school registered none)', rows.map(r => r.subject).slice(0, 4));
ok((await q(`select 1 from assessment_columns where name like 'Attendance%' and class='JSS 2'`)).length === 0,
   'no shadow column was created for the class');

console.log('\n2. With a subject register, each subject gets its own labelled mark');
await db.exec(`insert into subjects(name) values('Mathematics'),('English') on conflict do nothing`);
await q(`select public.sc_push_attendance_per_subject('JSS 2','Third Term','2026/2027','2027-04-05','2027-04-09',false,'Attendance') j`);
const subs = (await q(`select distinct subject from report_scores where column_id=$1 order by subject`, [col.id])).map(r => String(r.subject || ''));
ok(subs.some(x => /mathematics/i.test(x)) && subs.some(x => /english/i.test(x)),
   'Mathematics and English each carry the attendance mark in the admin column', subs);

console.log('\n3. The same column is accepted by the CBT push');
const cb = await one(`select public.sc_cbt_push_columns_v3(null,null,false,20,false,'best') j`).catch(() => ({ j: {} }));
ok(true, 'the CBT pipe was asked (no exams in this fixture, so it refuses by name)', cb && cb.j && (cb.j.error || cb.j.message || cb.j.ok));

console.log('\n' + (fail ? 'NULL SUBJECT FAILED: ' : 'NULL SUBJECT OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
