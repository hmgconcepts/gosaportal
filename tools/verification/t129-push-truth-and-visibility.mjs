/* t129 — ROUND 81 / V13.5: THE PUSH MUST BE TRUE, AND THE CARD MUST BE ABLE TO SEE IT.
   ------------------------------------------------------------------------------------
   Item 4 (highest priority) "pushing succeeds, build shows nothing" had a cause that was
   not in the report card at all:

   A STATUS WAS JUDGED BY ITS SPELLING. `is_admin()` / `is_staff()` compared
   `status in ('approved','active')` exactly while the role beside it was compared with
   lower(btrim(...)). A profile saved as 'Active', 'APPROVED' or 'active ' was therefore
   neither staff nor admin, so
        · sc_push_attendance_per_subject   → {"ok":false,"error":"Staff/admin only."}
        · sc_save_report_score  (assignment, C/A 1, C/A 2, paper exam)
                                            → {"ok":false,"error":"Staff/admin role required…"}
   while the CBT push still went through (it also accepts the exam's own tutor). The tutor
   saw a push, the card stayed blank.

   And the attendance push in result-processing.js could never write at all: it sent
   `on conflict (column_id, student_id)` — a key that does not exist on report_scores, so
   Postgres refused every row with "there is no unique or exclusion constraint matching the
   ON CONFLICT specification". The real key is
   (column_id, student_id_ref, student_name, class, subject, term, session).

   This suite proves, in a real Postgres:
     1. a status of any spelling grants the same rights, and 'pending' still does not;
     2. the attendance push writes, and writes again without duplicating;
     3. the old conflict target is still refused (so the fix is the fix) and the new one
        overwrites the same row;
     4. assignment / C/A / paper exam marks reach the card through sc_save_report_score,
        and a re-push replaces rather than duplicates;
     5. the CBT push names the heading it used and no longer announces a republish that
        failed;
     6. sc_report_card_visibility() answers per heading and per learner, and names the
        reason a stored mark cannot reach the card.
   ============================================================================== */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { schemaText } from './schema-loader.mjs';

const HERE = new URL('.', import.meta.url).pathname;
const TERM = 'First Term', SESS = '2026/2027', CLS = 'JSS 1';
const ADMIN = '99999999-aaaa-bbbb-cccc-999999999999';
const S1 = '11111111-1111-1111-1111-111111111111';
const S2 = '22222222-2222-2222-2222-222222222222';

let pass = 0, fail = 0;
const ok = (c, l, x) => {
  if (c) { pass++; console.log('  PASS ' + l); }
  else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 320))); }
};
const j = v => JSON.parse(JSON.stringify(v == null ? null : v));

const db = new PGlite();
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => j((await q(s, p))[0] || null);

await db.exec(readFileSync(HERE + 'pglite-boot.sql', 'utf8'));
await db.exec(schemaText(HERE + '../../database/complete-schema.sql'));
/* the boot file defines auth.uid() as null; a real session carries the subject claim */
await db.exec(`create or replace function auth.uid() returns uuid language sql stable
  as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;`);
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [ADMIN]);
await db.exec(`insert into auth.users(id,email) values ('${ADMIN}','admin@school.test') on conflict do nothing`);

/* ---------- 1. the status, in every spelling the school actually types -------------- */
const spellings = ['approved', 'active', 'Active', 'APPROVED', 'active ', ' Active ', 'ACTIVE'];
const rows = [];
for (const st of spellings) {
  await db.exec(`delete from profiles where id='${ADMIN}'`);
  await db.query(`insert into profiles(id,full_name,role,status) values ($1,'Admin','admin',$2)`, [ADMIN, st]);
  const r = await one(`select is_admin($1::uuid) a, is_staff($1::uuid) s`, [ADMIN]);
  rows.push([st, r.a, r.s]);
}
ok(rows.every(r => r[1] === true && r[2] === true),
  'every spelling of an approved status is staff and admin (' + rows.map(r => JSON.stringify(r[0])).join(', ') + ')',
  rows.filter(r => !(r[1] && r[2])));
for (const bad of ['pending', 'suspended', '', 'rejected']) {
  await db.exec(`delete from profiles where id='${ADMIN}'`);
  await db.query(`insert into profiles(id,full_name,role,status) values ($1,'Admin','admin',$2)`, [ADMIN, bad]);
  const r = await one(`select is_admin($1::uuid) a, is_staff($1::uuid) s`, [ADMIN]);
  ok(r.a === false && r.s === false, 'a status of ' + JSON.stringify(bad) + ' is still refused', r);
}
await db.exec(`delete from profiles where id='${ADMIN}'`);
await db.query(`insert into profiles(id,full_name,role,status) values ($1,'Admin','admin','Active')`, [ADMIN]);

/* ---------- the school: six admin headings, two learners, a register ---------------- */
const MAXES = { 'Assignment': 10, 'C/A 1': 10, 'C/A 2': 10, 'CBT Exam': 20, 'Attendance': 10, 'Paper Exam': 40 };
for (const [nm, mx] of Object.entries(MAXES)) {
  await db.query(`insert into assessment_columns(class,subject,term,session,name,max_mark,position,source)
    values ($1,'*',$2,$3,$4,$5,0,'admin')`, [CLS, TERM, SESS, nm, mx]);
}
await db.exec(`insert into subjects(name,level) values ('Mathematics','junior') on conflict do nothing`);
await db.query(`insert into students(id,full_name,admission_no,class,status) values
  ($1,'Ada Obi','ADM/1',$3,'active'), ($2,'Bola Eze','ADM/2',$3,'active')`, [S1, S2, CLS]);
for (const sid of [S1, S2]) {
  for (let d = 1; d <= 5; d++) {
    await db.query(`insert into attendance(student_id,class,date,status) values ($1,$2,$3,'present')`,
      [sid, CLS, '2026-09-0' + d]);
  }
}
const cols = j(await q(`select id,name,max_mark from assessment_columns`));
const col = n => (cols.find(c => c.name === n) || {}).id;

/* ---------- 2. the attendance push, as an 'Active' admin --------------------------- */
const att = await one(`select sc_push_attendance_per_subject($1,$2,$3,'2026-09-01','2026-09-30',false,null) r`, [CLS, TERM, SESS]);
const attR = j(att.r);
ok(attR && attR.ok === true, 'the attendance push is accepted for a status written "Active"', attR);
const attRows = j(await q(`select rs.score, rs.student_id_ref, ac.name column from report_scores rs
  join assessment_columns ac on ac.id=rs.column_id where ac.name='Attendance' order by rs.student_id_ref`));
ok(attRows.length === 2, 'the attendance push wrote one mark per learner', attRows);
ok(attRows.every(r => Number(r.score) >= 0 && Number(r.score) <= 10),
  'every attendance mark is inside the heading’s maximum', attRows);

/* ---------- 3. the conflict target that could never work, and the one that can ------ */
let oldKey = 'no error';
try {
  await db.query(`insert into report_scores(column_id,student_id,student_name,class,subject,term,session,score,source)
    values ($1::uuid,$2,'Ada Obi',$3,'Mathematics',$4,$5,5,'test')
    on conflict (column_id,student_id) do update set score=excluded.score`,
    [col('Attendance'), S1, CLS, TERM, SESS]);
} catch (e) { oldKey = String(e.message); }
ok(/no unique or exclusion constraint/i.test(oldKey),
  'the old key (column_id, student_id) is still refused by Postgres — the fault was real', oldKey);

const KEY = `on conflict (column_id,student_id_ref,student_name,class,subject,term,session) do update set score=excluded.score`;
for (const sc of [7, 9]) {
  await db.query(`insert into report_scores(column_id,student_id,student_id_ref,student_name,class,subject,term,session,score,source)
    values ($1::uuid,$2,'ADM/1','Ada Obi',$3,'Mathematics',$4,$5,$6,'attendance') ` + KEY,
    [col('Attendance'), S1, CLS, TERM, SESS, sc]);
}
const after = j(await q(`select score from report_scores where column_id=$1::uuid and subject='Mathematics'
  and student_id_ref='ADM/1'`, [col('Attendance')]));
ok(after.length === 1 && Number(after[0].score) === 9,
  'the real key overwrites the same row instead of adding a second one', after);

/* ---------- 4. assignment, C/A 1, C/A 2, paper exam --------------------------------- */
const mk = (name, score) => ({
  column_id: col(name), student_id: S1, student_id_ref: 'ADM/1', student_name: 'Ada Obi',
  class: CLS, subject: 'Mathematics', term: TERM, session: SESS, score
});
const first = j((await one(`select sc_save_report_score($1::jsonb) r`,
  [JSON.stringify([mk('Assignment', 8), mk('C/A 1', 7), mk('C/A 2', 9), mk('Paper Exam', 33)])])).r);
ok(first && first.ok === true && Number(first.saved) === 4,
  'assignment, C/A 1, C/A 2 and paper exam are all written for a status written "Active"', first);
const second = j((await one(`select sc_save_report_score($1::jsonb) r`,
  [JSON.stringify([mk('Assignment', 4), mk('C/A 1', 7), mk('C/A 2', 9), mk('Paper Exam', 33)])])).r);
ok(second && second.ok === true, 'a re-push is accepted', second);
const assign = j(await q(`select score from report_scores where column_id=$1::uuid and student_id_ref='ADM/1'`, [col('Assignment')]));
ok(assign.length === 1 && Number(assign[0].score) === 4,
  'the re-push REPLACED the assignment mark — one row, the new figure', assign);
ok(JSON.stringify(second).match(/replac|overwrit|previous/i) !== null,
  'and the reply says a mark was replaced (the warning has something to warn about)', second);

/* ---------- 5. the CBT push: the heading is named, the republish is not invented ---- */
const bank = Array.from({ length: 10 }, (_, i) => ({ question: 'Q' + i, options: ['A', 'B'], answer: 'A', mark: 2, section: 'Mathematics' }));
const exam = j((await q(`insert into cbt_exams(code,title,subject,class,term,session,assessment_type,report_column,max_score,
  exam_mode,is_open,csv_data,questions,select_count,randomise,duration_min,release_results,attempt_limit)
  values ('E1','CBT','Mathematics',$1,$2,$3,'cbt','CBT Exam',20,'open',true,$4::jsonb,$4::jsonb,0,false,45,true,5) returning id`,
  [CLS, TERM, SESS, JSON.stringify(bank)]))[0]);
for (const [sid, ref] of [[S1, 'ADM/1'], [S2, 'ADM/2']]) {
  await q(`select cbt_submit_v5($1::jsonb) r`, [JSON.stringify({
    exam_id: exam.id, student_id: sid, student_id_ref: ref,
    student_name: ref === 'ADM/1' ? 'Ada Obi' : 'Bola Eze', student_class: CLS,
    answers_data: bank.map((_, k) => ({ index: k, answer: 'A' })), time_in: 0, time_taken: 60, client_ref: 'c-' + ref
  })]);
}
await q(`delete from report_scores where column_id=$1::uuid`, [col('CBT Exam')]);
const push = j((await one(`select sc_cbt_push_columns_v3($1::uuid,'CBT Exam',false,20,true,'best') r`, [exam.id])).r);
ok(push && push.ok === true && Number(push.saved) === 2, 'the CBT push writes both papers', push);
ok(push.subjects && push.subjects[0] && push.subjects[0].matched_by === 'name',
  'the heading was found BY NAME, so the reply says "name" (it used to say "category")', push.subjects);
ok(!(push.sheet && push.sheet.ok === false) || !/was republished/.test(String(push.message || '')),
  'a failed republish is never announced as a success', { sheet: push.sheet, message: push.message });
const cbt = j(await q(`select rs.score, rs.student_id_ref from report_scores rs
  where rs.column_id=$1::uuid order by rs.student_id_ref`, [col('CBT Exam')]));
ok(cbt.length === 2 && cbt.every(r => Number(r.score) === 20),
  'both CBT marks are on the admin heading, at full marks of 20', cbt);

/* ---------- 6. the question the school could not ask -------------------------------- */
const vis = j((await one(`select sc_report_card_visibility($1,$2,$3) v`, [CLS, TERM, SESS])).v);
ok(vis && vis.ok === true, 'sc_report_card_visibility answers', vis && vis.error);
ok(vis.roster === 2, 'it counts the roll of the class (2 learners)', vis.roster);
const named = (vis.columns || []).map(c => c.column).sort();
ok(['Assignment', 'Attendance', 'C/A 1', 'C/A 2', 'CBT Exam', 'Paper Exam'].every(n => named.indexOf(n) >= 0),
  'it names every heading the card will print', named);
ok((vis.unreachable || []).length === 0,
  'and on a healthy class it reports nothing unreachable', vis.unreachable);
ok(/every mark recorded for this period is reachable/.test(String(vis.verdict)), 'with a verdict the admin can read', vis.verdict);

/* a mark stored for a learner who is not on this class's roll cannot reach the card */
await db.query(`insert into report_scores(column_id,student_id_ref,student_name,class,subject,term,session,score,source)
  values ($1::uuid,'ADM/9','Ghost Learner',$2,'Mathematics',$3,$4,6,'legacy')`, [col('Assignment'), CLS, TERM, SESS]);
const vis2 = j((await one(`select sc_report_card_visibility($1,$2,$3) v`, [CLS, TERM, SESS])).v);
const bad = (vis2.unreachable || []);
ok(bad.length === 1 && /Ghost Learner/.test(JSON.stringify(bad)),
  'a mark stored for a learner who is not on the roll is reported as unreachable', bad);
ok(/cannot reach the card/.test(String(vis2.verdict)), 'and the verdict says so in words', vis2.verdict);
ok(bad[0] && /not on the roll/i.test(String(bad[0].reason)),
  'with the reason, not just a count', bad[0] && bad[0].reason);

/* the function is read-only: nothing may change because it was asked */
const before = Number((await one(`select count(*) n from report_scores`)).n);
await one(`select sc_report_card_visibility($1,$2,$3) v`, [CLS, TERM, SESS]);
const afterCount = Number((await one(`select count(*) n from report_scores`)).n);
ok(before === afterCount, 'asking the question changes nothing', { before, afterCount });

/* a non-staff caller may not read another class's marks */
await db.query(`insert into auth.users(id,email) values ('88888888-8888-8888-8888-888888888888','p@x.test') on conflict do nothing`);
await db.query(`insert into profiles(id,full_name,role,status) values ('88888888-8888-8888-8888-888888888888','Parent','parent','active')
  on conflict (id) do update set role='parent', status='active'`);
await db.query(`select set_config('request.jwt.claim.sub','88888888-8888-8888-8888-888888888888',false)`);
const refused = j((await one(`select sc_report_card_visibility($1,$2,$3) v`, [CLS, TERM, SESS])).v);
ok(refused && refused.ok === false && /Staff\/admin/.test(String(refused.error)),
  'a parent cannot read the class audit', refused);

console.log('\n' + (fail ? 'ROUND 81 FAILED: ' : 'ROUND 81 OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
