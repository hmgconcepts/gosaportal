/* V12.94 (round 44) — END TO END: teacher pushes, card shows it.
   -------------------------------------------------------------------------
   Every complaint in this round had the same shape: "it says success, the report
   card shows nothing". The unit suites prove the SQL writes; this one proves the
   CARD can see it, by asking the same two questions the report card page asks:
       1. which rows does the grid select for this class / subject / term /
          session (including the tolerant subject match)?
       2. what does the published sheet carry for that learner?
   Three pipes are covered with the school's real template:
       · one physical assignment (the only one all term)
       · one single-subject CBT
       · attendance, per learner per day
   Run: node tools/verification/t91-end-to-end-push.mjs */
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { schemaText } from './schema-loader.mjs';

const H = new URL('.', import.meta.url).pathname;
const ROOT = H.replace(/tools\/verification\/$/, '');
const A = '33333333-3333-3333-3333-333333333333';
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS', m)) : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 400))); };

const db = await PGlite.create();
await db.exec(fs.readFileSync(H + 'pglite-boot.sql', 'utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;`);
await db.exec(schemaText(ROOT + 'database/complete-schema.sql'));
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
await db.exec(`insert into auth.users(id,email) values('${A}','t@x.t') on conflict do nothing;
  insert into profiles(id,full_name,role,status) values('${A}','Tutor','teacher','approved') on conflict(id) do update set role='teacher',status='approved';`);
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [A]);

/* the school's template, exactly as the report card page prints it */
await db.exec(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source) values
 ('SSS 2','*','First Term','2026/2027','Attendance',5,1,0,'manual'),
 ('SSS 2','*','First Term','2026/2027','Assignment',5,1,1,'manual'),
 ('SSS 2','*','First Term','2026/2027','C/A 1',10,1,2,'manual'),
 ('SSS 2','*','First Term','2026/2027','CBT EXAM',20,1,3,'manual'),
 ('SSS 2','*','First Term','2026/2027','Paper Exam',40,1,4,'manual')`);
await db.exec(`insert into subjects(name) values('Mathematics'),('English Language') on conflict do nothing`);
await db.exec(`insert into classes(name) values('SSS 2') on conflict do nothing`);
const st = (await one(`insert into students(admission_no,full_name,class,gender,date_of_birth)
  values('GoSA/2026/0101','Ada Obi','SSS 2','F','2010-03-03') returning id`)).id;
const st2 = (await one(`insert into students(admission_no,full_name,class,gender,date_of_birth)
  values('GoSA/2026/0102','Bola Eze','SSS 2','M','2010-04-04') returning id`)).id;

/* the card's own reader: tolerant subject match over the class's columns */
const cardSees = async (subject, ref) => {
  const cols = await q(`select id,name,max_mark from assessment_columns where class='SSS 2' and term='First Term' and session='2026/2027' order by position`);
  const ids = cols.map(c => c.id);
  const rows = await q(`select column_id,subject,student_id_ref,score from report_scores where column_id = any($1::uuid[])`, [ids]);
  const norm = v => String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const mine = rows.filter(r => {
    const sub = norm(r.subject);
    if (ref && String(r.student_id_ref || '').trim().toUpperCase() !== String(ref).toUpperCase()) return false;
    return !sub || sub === '*' || sub === norm(subject);
  });
  const byCol = {};
  mine.forEach(r => { byCol[String(r.column_id)] = Number(r.score); });
  return cols.map(c => ({ name: c.name, max: Number(c.max_mark), score: byCol[String(c.id)] != null ? byCol[String(c.id)] : null }));
};


/* ------------------------------------------------------------------
   V12.94 (item 9) — A DAY HAS TWO ATTENDANCES.
   Four school days. Ada is present every morning and every afternoon.
   Bola is present in the morning all four days and absent in the afternoon,
   because he is collected at break. The report card must say 5/5 and 2.5/5 —
   not 5 and 5 (one row a day) and not 2.5 and 2.5 (counting sessions wrong).
   ------------------------------------------------------------------ */
const days = ['2026-09-07','2026-09-08','2026-09-09','2026-09-10'];
console.log('\n1. Marking is per session, and the old whole-day call still works');
for (const d of days) {
  const am = await one(`select public.sc_attendance_mark_days('SSS 2', array[$1::date], 'present', null, null, 'am') j`, [d]);
  ok(am.j.ok === true && am.j.slot === 'am', 'morning register saved for ' + d, am.j);
  /* Ada stays to the end of every day; Bola is collected at break every day. */
  const pmA = await one(`select public.sc_attendance_mark_days('SSS 2', array[$1::date], 'present', $2::uuid, null, 'pm') j`, [d, st]);
  const pmB = await one(`select public.sc_attendance_mark_days('SSS 2', array[$1::date], 'absent', $2::uuid, null, 'pm') j`, [d, st2]);
  ok(pmA.j.ok === true && pmB.j.ok === true, 'afternoon register saved for ' + d, [pmA.j, pmB.j]);
}
const coloc = await q(`select slot, status, count(*) n from attendance group by slot,status order by slot,status`);
ok(coloc.every(r => ['am','pm'].includes(r.slot)), 'every row names its session', coloc);
const perDay = await one(`select count(*) n from attendance where student_id=$1 and date='2026-09-07'`, [st]);
ok(Number(perDay.n) === 2, 'two rows for one learner on one day (morning + afternoon)', perDay);
const legacy = await one(`select public.sc_attendance_mark_days('SSS 2', array['2026-09-11'::date], 'present', $1::uuid) j`, [st2]);
ok(legacy.j.ok === true && legacy.j.slot === 'day', 'a caller that names no session still writes a whole-day row', legacy.j);
/* The register page reads the table the way the browser does, so this is the
   same shape it consumes: one line per learner with both sessions beside it. */
const readDay = async (day) => {
  const rows = await q(`select a.student_id, a.slot, a.status from attendance a where a.class='SSS 2' and a.date=$1`, [day]);
  const byLearner = {};
  rows.forEach(r => { byLearner[r.student_id] = byLearner[r.student_id] || {}; byLearner[r.student_id][r.slot] = r.status; });
  return byLearner;
};
const d7 = await readDay('2026-09-07');
ok(Object.keys(d7).length === 2, 'both learners present in the register for one day', d7);
ok(d7[st].am === 'present' && d7[st].pm === 'present', 'Ada shows present in the morning AND the afternoon', d7[st]);
ok(d7[st2].am === 'present' && d7[st2].pm === 'absent', 'Bola shows present in the morning and absent in the afternoon — one row a day could never say this', d7[st2]);

console.log('\n2. The score is the truth about the learner, not the shape of the table');
const push = await one(`select public.sc_push_attendance_per_subject('SSS 2','First Term','2026/2027','2026-09-07','2026-09-10',false,'Attendance') j`);
ok(push.j.ok === true, 'attendance pushed for the term', push.j);
const ada = (await cardSees('Mathematics','GoSA/2026/0101')).find(c => /attendance/i.test(c.name));
const bola = (await cardSees('Mathematics','GoSA/2026/0102')).find(c => /attendance/i.test(c.name));
ok(ada && ada.score === 5, 'Ada attended every session -> full 5/5', ada);
ok(bola && bola.score === 2.5, 'Bola attended the mornings only -> exactly half, 2.5/5', bola);

console.log('\n3. Correcting one afternoon changes only that afternoon');
const fix = await one(`select public.sc_attendance_mark_days('SSS 2', array['2026-09-08'::date], 'present', $1::uuid, null, 'pm') j`, [st2]);
ok(fix.j.marked === 1, 'one learner, one session, corrected', fix.j);
const r2 = await one(`select public.sc_push_attendance_per_subject('SSS 2','First Term','2026/2027','2026-09-07','2026-09-10',false,'Attendance') j`);
ok(r2.j.ok === true, 're-push succeeds', r2.j);
const bola2 = (await cardSees('Mathematics','GoSA/2026/0102')).find(c => /attendance/i.test(c.name));
ok(bola2 && bola2.score === 3.13, 'one of four afternoons recovered -> 3.13/5 (5 of 8 sessions)', bola2);
const dup = await q(`select count(*) n from report_scores where student_id_ref='GoSA/2026/0102' and subject='Mathematics'
  and column_id=(select id from assessment_columns where class='SSS 2' and name='Attendance' limit 1)`);
ok(Number(dup[0].n) === 1, 're-pushing overwrites, never duplicates', dup[0]);

console.log('\n4. A half-recorded day cannot invent attendance');
await db.exec(`delete from attendance where student_id='${st2}' and date='2026-09-09' and slot='pm'`);
const r3 = await one(`select public.sc_push_attendance_per_subject('SSS 2','First Term','2026/2027','2026-09-07','2026-09-10',false,'Attendance') j`);
ok(r3.j.ok === true, 'push tolerates a day with only one session recorded', r3.j);
const bola3 = (await cardSees('Mathematics','GoSA/2026/0102')).find(c => /attendance/i.test(c.name));
ok(bola3 && bola3.score === 3.13, 'V12.94: the denominator is school days x sessions (4 x 2 = 8), not the rows that happen to exist — 5 of 8 is 3.13/5', bola3);


console.log('\n5. The gap report now names the missing SESSION, not just the day');
await db.exec(`insert into academic_periods(term,session,starts_on,ends_on)
  values('First Term','2026/2027','2026-09-07','2026-09-11')
  on conflict do nothing`);
const cover = await one(`select public.sc_attendance_missing_days('SSS 2','First Term','2026/2027') j`);
ok(cover.j.ok === true && Number(cover.j.count) === 0 && Number(cover.j.partial_count) === 0,
   'every day covered: no gap reported, and no false alarm', cover.j);
await db.exec(`delete from attendance where class='SSS 2' and date='2026-09-10' and slot='pm'`);
const half = await one(`select public.sc_attendance_missing_days('SSS 2','First Term','2026/2027') j`);
const halfRow = (half.j.partial || [])[0] || {};
ok(Number(half.j.partial_count) === 1 && Number(half.j.count) === 0,
   'a day with only the morning taken is a PARTIAL gap, not a covered day', half.j);
ok(Array.isArray(halfRow.missing) && halfRow.missing.join() === 'pm',
   'and it says which session is missing: the afternoon', halfRow);
await db.exec(`delete from attendance where class='SSS 2' and date='2026-09-09' and slot='am' and student_id='${st2}';
  delete from attendance where class='SSS 2' and date='2026-09-09' and slot='pm' and student_id='${st2}';
  delete from attendance where class='SSS 2' and date='2026-09-09' and slot='am' and student_id='${st}';
  delete from attendance where class='SSS 2' and date='2026-09-09' and slot='pm' and student_id='${st}'`);
const none = await one(`select public.sc_attendance_missing_days('SSS 2','First Term','2026/2027') j`);
ok(Number(none.j.count) === 1, 'a day nobody touched is reported as fully missing', none.j);
ok(/no register/.test(String(none.j.verdict)), 'and the verdict says so in words a head teacher can act on', none.j.verdict);


console.log('\n6. 45 school days = 90 chances (item 9)');
/* A whole term: 45 working days, mornings and afternoons. Chidi attends 78 of
   the 90 sessions. His attendance is 78/90 = 86.67%, which on a 5-mark column is
   4.33 — NOT 100% just because every register that exists says present. */
const chidi = (await one(`insert into students(admission_no,full_name,class,gender,date_of_birth)
  values('GoSA/2026/0103','Chidi Okafor','SSS 2','M','2010-05-05') returning id`)).id;
await db.exec(`insert into academic_periods(term,session,starts_on,ends_on)
  values('Second Term','2026/2027','2027-01-04','2027-03-12')
  on conflict do nothing`);
/* V12.94 (item 8): pushes never invent a column, so the admin's Attendance column
   for this term is created here exactly as the school would create it. */
await db.exec(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source)
  values('SSS 2','*','Second Term','2026/2027','Attendance',100,1,0,'manual')`);
const termDays = (await q(`select to_char(d::date,'YYYY-MM-DD') as day
  from generate_series('2027-01-04'::date,'2027-03-12'::date,interval '1 day') d
  where extract(dow from d) not in (0,6)`)).map(r => r.day);
const N_DAYS = termDays.length, N_CHANCES = N_DAYS * 2, PRESENT = 78;
ok(N_DAYS >= 40, 'the term has ' + N_DAYS + ' school days', N_DAYS);
let marked = 0;
for (const d of termDays) {
  for (const slot of ['am','pm']) {
    const present = marked < PRESENT;
    await one(`select public.sc_attendance_mark_days('SSS 2', array[$1::date], $2, $3::uuid, null, $4) j`,
      [d, present ? 'present' : 'absent', chidi, slot]);
    marked++;
  }
}
const rows90 = await one(`select count(*) n from attendance where student_id=$1`, [chidi]);
ok(Number(rows90.n) === N_CHANCES, N_CHANCES + ' sessions recorded for one learner in one term (' + N_DAYS + ' days x 2)', rows90);
const push2 = await one(`select public.sc_push_attendance_per_subject('SSS 2','Second Term','2026/2027','2027-01-04','2027-03-12',false,'Attendance') j`);
ok(push2.j.ok === true && Number(push2.j.sessions_per_day) === 2 && Number(push2.j.school_days) === N_DAYS
   && Number(push2.j.chances) === N_CHANCES,
   'the push reports 2 sessions a day and ' + N_CHANCES + ' chances for the term', push2.j);
const got = await one(`select round(max(rs.score),2) score, max(ac.max_mark) mx
  from report_scores rs join assessment_columns ac on ac.id=rs.column_id
  where rs.student_id_ref='GoSA/2026/0103' and rs.term='Second Term' and ac.name='Attendance'`);
const want = Math.round(PRESENT / N_CHANCES * Number((got||{}).mx||100) * 100) / 100;   /* scaled to the column's own maximum */
ok(got && Math.abs(Number(got.score) - want) <= 0.02,
   PRESENT + ' present of ' + N_CHANCES + ' chances scores ' + want.toFixed(2) + ' on a ' + (got||{}).mx + '-mark column, not full marks', got);


console.log('\n7. The admin designs ONE template; every class uses it (the JSS 2 report)');
/* The school creates its columns once — often with class '*' or on another class —
   and the report card renders them for every class. A push that insists on
   class = 'JSS 2' finds nothing and writes nothing, which is exactly the bug. */
await db.exec(`insert into classes(name) values('JSS 2') on conflict do nothing`);
await db.exec(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source)
  values('*','*','Third Term','2026/2027','Attendance',10,1,0,'manual')`);
for (const [no, name] of [['GoSA/2026/0201','Ngozi Ade'],['GoSA/2026/0202','Tunde Bello']]) {
  await one(`insert into students(admission_no,full_name,class,gender,date_of_birth)
    values($1,$2,'JSS 2','F','2012-01-01') returning id`, [no, name]);
}
await db.exec(`insert into academic_periods(term,session,starts_on,ends_on)
  values('Third Term','2026/2027','2027-04-05','2027-04-09') on conflict do nothing`);
for (const d of ['2027-04-05','2027-04-06','2027-04-07','2027-04-08']) {
  for (const slot of ['am','pm']) {
    await one(`select public.sc_attendance_mark_days('JSS 2', array[$1::date], $2, null, null, $3) j`,
      [d, (d === '2027-04-05' && slot === 'pm') ? 'absent' : 'present', slot]);
  }
}
const jssPush = await one(`select public.sc_push_attendance_per_subject('JSS 2','Third Term','2026/2027','2027-04-05','2027-04-09',false,'Attendance') j`);
ok(jssPush.j && jssPush.j.ok === true && Number(jssPush.j.saved) > 0,
   'JSS 2 attendance pushes into the school-wide template the admin designed', jssPush.j);
const jssScore = await one(`select rs.score, ac.class, ac.max_mark from report_scores rs
  join assessment_columns ac on ac.id=rs.column_id
  where rs.class='JSS 2' and ac.name='Attendance' and rs.subject='Mathematics' limit 1`);
ok(jssScore && Number(jssScore.score) > 0,
   'the mark is on the admin\'s column (class "' + (jssScore||{}).class + '") for a JSS 2 learner', jssScore);
const nCols = await one(`select count(*) n from assessment_columns where name='Attendance' and term='Third Term'`);
ok(Number(nCols.n) === 1, 'and no second Attendance column was created for JSS 2', nCols);

console.log('\nEND TO END: ' + pass + ' passed, ' + fail + ' failed.\n');
process.exit(fail === 0 ? 0 : 1);
