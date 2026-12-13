/* t97 — attendance is a fraction of the days the school was OPEN (V12.94 round 59).
   The denominator used to be the days a clerk actually marked, so every forgotten
   register RAISED every learner's percentage. Proven here: 5 school days with only
   3 marked must still be out of 10 sessions (2 a day), not 6; and a declared
   closure must lower the denominator, not the learner. */
import { PGlite } from '@electric-sql/pglite';
import { schemaText } from './schema-loader.mjs';
import fs from 'node:fs';

const H = new URL('.', import.meta.url).pathname;
const ROOT = H.replace(/tools\/verification\/$/, '');
const boot = fs.readFileSync(H + 'pglite-boot.sql', 'utf8');
const db = new PGlite();
let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x !== undefined ? ' — ' + JSON.stringify(x).slice(0, 300) : '')); } };

async function q(sql, params) { const r = await db.query(sql, params); return r.rows; }
async function one(sql, params) { const r = await q(sql, params); return r[0]; }
const A = '33333333-3333-3333-3333-333333333333';
async function staff() {
  await db.exec(`insert into auth.users(id,email) values('${A}','t@x.t') on conflict do nothing;
    insert into profiles(id,full_name,role,status) values('${A}','Tutor','admin','approved')
      on conflict(id) do update set role='admin',status='approved';`);
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [A]);
}

console.log('t97 — the attendance denominator is the school calendar\n');
await db.exec(boot);
await db.exec(schemaText(ROOT + 'database/complete-schema.sql'));
/* make auth.uid() read the request claim, exactly as the other suites do */
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;`);
await staff();

await db.exec(`insert into classes(name) values('JSS 1') on conflict do nothing`);
await db.exec(`insert into students(admission_no,full_name,class,gender) values('T/001','Ada Obi','JSS 1','F')`);
await db.exec(`insert into academic_periods(term,session,starts_on,ends_on)
  values('Third Term','2025/2026','2025-05-05','2025-05-09') on conflict do nothing`);   /* Mon–Fri */
await db.exec(`insert into assessment_columns(class,subject,term,session,name,max_mark,position,source)
  values('JSS 1','Mathematics','Third Term','2025/2026','Attendance',10,1,'manual')`);

/* the register is marked on Monday, Tuesday and Wednesday only — Thursday and
   Friday were school days the clerk never opened */
for (const d of ['2025-05-05', '2025-05-06', '2025-05-07']) {
  for (const slot of ['am', 'pm']) {
    await q(`select public.sc_attendance_mark_days('JSS 1', array[$1::date], 'present', null, null, $2) j`, [d, slot]);
  }
}

console.log('1. The school day count comes from the calendar, not the register');
const sd = await one(`select public.sc_school_days('2025-05-05'::date,'2025-05-09'::date,'JSS 1') n`);
ok(Number(sd.n) === 5, 'Mon–Fri gives 5 school days', sd);
const we = await one(`select public.sc_school_days('2025-05-03'::date,'2025-05-11'::date,'JSS 1') n`);
ok(Number(we.n) === 5, 'a range that includes a weekend still gives 5 (the weekend is not a school day)', we);

console.log('\n2. Three marked days do NOT shrink the denominator');
const dry = await one(`select public.sc_push_attendance_per_subject('JSS 1','Third Term','2025/2026','2025-05-05','2025-05-09',true,'Attendance') j`);
ok(Number(dry.j.days_expected) === 5, 'the push knows there were 5 school days', dry.j.days_expected);
ok(Number(dry.j.days_recorded) === 3, 'and that only 3 were marked', dry.j.days_recorded);
ok(Number(dry.j.chances) === 10, 'so the denominator is 10 sessions, not 6', dry.j.chances);

const push = await one(`select public.sc_push_attendance_per_subject('JSS 1','Third Term','2025/2026','2025-05-05','2025-05-09',false,'Attendance') j`);
ok(push.j.ok === true, 'the push runs', push.j.error);
const row = await one(`select score from report_scores where class='JSS 1' and subject='Mathematics' limit 1`);
ok(row && Number(row.score) === 6, 'a learner present 6 of 10 sessions scores 6 out of 10 — not 6 out of 6', row);

console.log('\n3. A declared closure lowers the denominator, never the learner');
await db.exec(`insert into school_holidays(day,label,class)
  values('2025-05-07','Public holiday','*') on conflict do nothing`);
const sd2 = await one(`select public.sc_school_days('2025-05-05'::date,'2025-05-09'::date,'JSS 1') n`);
ok(Number(sd2.n) === 4, 'the closure removes that day from the calendar', sd2);
const dry2 = await one(`select public.sc_push_attendance_per_subject('JSS 1','Third Term','2025/2026','2025-05-05','2025-05-09',true,'Attendance') j`);
ok(Number(dry2.j.chances) === 8, 'the denominator follows: 4 days × 2 = 8', dry2.j.chances);
ok(Number(dry2.j.days_recorded) === 3, 'and the register still shows 3 marked days', dry2.j.days_recorded);

console.log('\n4. A class-only closure does not close the school');
await db.exec(`insert into school_holidays(day,label,class) values('2025-05-08','Excursion','JSS 2') on conflict do nothing`);
const sd3 = await one(`select public.sc_school_days('2025-05-05'::date,'2025-05-09'::date,'JSS 1') n`);
ok(Number(sd3.n) === 4, 'JSS 1 still has 4 school days (the JSS 2 excursion is not theirs)', sd3);
const sd4 = await one(`select public.sc_school_days('2025-05-05'::date,'2025-05-09'::date,'JSS 2') n`);
ok(Number(sd4.n) === 3, 'JSS 2 has 3 (holiday + its excursion)', sd4);

console.log('\n5. Extra sessions never push anyone above 100%');
await q(`select public.sc_attendance_mark_days('JSS 1', array['2025-05-10'::date], 'present', null, null, 'am') j`);
const dry3 = await one(`select public.sc_push_attendance_per_subject('JSS 1','Third Term','2025/2026','2025-05-05','2025-05-09',true,'Attendance') j`);
ok(Number(dry3.j.chances) >= 8, 'a Saturday marked after the fact does not shrink the denominator', dry3.j.chances);

console.log('\n' + (fail ? 'SCHOOL DAYS FAILED: ' : 'SCHOOL DAYS OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
