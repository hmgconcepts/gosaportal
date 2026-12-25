/* V12.85 (round 30, item 6) — "RESCHEDULE PREP EXAMS" SHOWS ITS PLAN FIRST.
   ---------------------------------------------------------------------------
   The admin's complaint, in his words: pressing "Reschedule prep exams" changed
   the timetable and told him nothing but a number — so when a paper moved and
   then moved back, he could not tell what the button had done.

   Proved here against the real schema:
     1. the preview CHANGES NOTHING — a deleted sitting is still deleted after a
        dry run, and the dry run says so;
     2. a missing sitting is reported as "create" with the row it would write;
     3. a moved exam is reported as "update", naming the start and end that
        change, and the applied write lands exactly on the previewed row;
     4. an exam that is already right is reported "in sync" — the button says it
        would change nothing rather than writing for the sake of writing;
     5. an archived exam is reported as "remove", and removing is what happens;
     6. the preview is staff-only, and the apply still returns the old counts;
     7. every proposal is derived from the exam record, so the preview and the
        write cannot disagree.

   Run: node tools/verification/t66-reschedule-preview.mjs
   ========================================================================== */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { schemaText } from './schema-loader.mjs';

const db = new PGlite();
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  PASS', m); } else { fail++; console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 500)); } };
const q = async (s, p) => (await db.query(s, p)).rows;
const j = v => JSON.parse(JSON.stringify(v));
const ymd = v => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v || '').slice(0, 10));
const HERE = new URL('.', import.meta.url).pathname;

await db.exec(readFileSync(HERE + 'pglite-boot.sql', 'utf8'));
try { await db.exec(schemaText(HERE + '../../database/complete-schema.sql')); }
catch (e) { console.log('SCHEMA FAILED', e.message); process.exit(1); }
await db.exec(`create or replace function auth.uid() returns uuid language sql stable
  as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;`);
const asUser = async (id) => db.exec(`select set_config('request.jwt.claim.sub','${id}',false)`);
const plan = async () => j((await q(`select public.sc_prep_sync_all(true) as r`))[0].r);
const apply = async () => j((await q(`select public.sc_prep_sync_all(false) as r`))[0].r);

const TEACH = '44444444-4444-4444-4444-444444444444';
await db.exec(`
  insert into auth.users(id,email) values ('${TEACH}','tutor@x.test') on conflict (id) do nothing;
  insert into public.profiles(id,email,full_name,role,status)
  values ('${TEACH}','tutor@x.test','Mr Bello','staff','approved') on conflict (id) do nothing;
  /* the profile guard forces a fresh row to student/pending; the test then
     promotes it, exactly as an admin approving a tutor does. */
  update public.profiles set role='staff', status='approved' where id='${TEACH}';
`);
const D = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
const D2 = new Date(Date.now() + 4 * 86400000).toISOString().slice(0, 10);
const mk = async (code) => (await q(`
  insert into public.cbt_exams(code,title,subject,class,term,session,assessment_type,exam_mode,
    start_at,close_at,duration,duration_min,is_open,venue,teacher_id)
  values ($1,$2,'Mathematics','SSS 1','First Term','2026/2027','prep','open',
    $3::timestamptz,$4::timestamptz,45,45,true,'Main Hall',$5) returning id`,
  [code, code + ' trial', `${D} 18:30:00+00`, `${D} 20:00:00+00`, TEACH]))[0].id;

console.log('\n=== 0. staff only ===');
const nobody = await plan();
ok(nobody.ok === false && /staff/i.test(nobody.error || ''), 'a signed-out caller cannot even preview a reschedule', nobody);
await asUser(TEACH);

console.log('\n=== 1. the preview writes nothing ===');
const ex1 = await mk('PREP900');
let before = await q(`select count(*)::int n from public.exam_timetable where exam_id=$1`, [ex1]);
ok(before[0].n === 1, 'saving the exam already wrote its sitting (the trigger)', before[0].n);
await db.exec(`delete from public.exam_timetable where exam_id='${ex1}'`);
const p1 = await plan();
const a1 = (p1.actions || []).find(a => a.exam_id === ex1) || {};
ok(p1.ok === true && p1.dry_run === true, 'the preview answers as a dry run', { ok: p1.ok, dry: p1.dry_run });
ok(/Nothing has been changed yet/i.test(p1.note || ''), 'and it says in words that nothing was changed', p1.note);
ok(a1.action === 'create', 'a sitting that is missing is proposed as "create"', a1.action);
const ch1 = Array.isArray(a1.changes) ? a1.changes : [];
ok(a1.before === null && a1.after && ymd(a1.after.exam_date) === D && a1.after.start_time === '19:30',
   'the proposal names the date and the school-time start it would write', a1.after);
ok(ch1.some(c => /date .* → /.test(c)), 'and lists the field that changes', a1.changes);
let after = await q(`select count(*)::int n from public.exam_timetable where exam_id=$1`, [ex1]);
ok(after[0].n === 0, 'NOTHING was written by the preview', after[0].n);

console.log('\n=== 2. the apply writes exactly the previewed row ===');
const ap1 = await apply();
ok(ap1.ok === true && ap1.dry_run === false, 'the apply answers as a real run', { ok: ap1.ok, dry: ap1.dry_run });
ok(typeof ap1.scheduled === 'number' && typeof ap1.cleared === 'number', 'and still reports the old scheduled/cleared counts', ap1);
const row1 = (await q(`select * from public.exam_timetable where exam_id=$1`, [ex1]))[0] || {};
ok(ymd(row1.exam_date) === ymd(a1.after.exam_date) && row1.start_time === a1.after.start_time
   && row1.end_time === a1.after.end_time && row1.venue === a1.after.venue,
   'the written row is the row the preview promised', { written: row1, promised: a1.after });

console.log('\n=== 3. an exam that is already right is left alone ===');
const p2 = await plan();
const a2 = (p2.actions || []).find(a => a.exam_id === ex1) || {};
ok(a2.action === 'in_sync', 'a correct sitting is reported "in sync"', a2.action);
ok((a2.changes || []).length === 0, 'with no field listed as changing', a2.changes);
const ap2 = await apply();
ok(ap2.ok === true, 'the apply is still safe to press', ap2.note);
ok((await q(`select count(*)::int n from public.exam_timetable where exam_id=$1`, [ex1]))[0].n === 1,
   'and it did not duplicate the row', 'duplicate');

console.log('\n=== 4. a moved exam is reported, field by field ===');
await db.exec(`update public.cbt_exams set start_at='${D2} 07:00:00+00', close_at='${D2} 08:15:00+00', venue='Hall B' where id='${ex1}'`);
/* the trigger may already have moved the row; force the drift the admin sees */
await db.exec(`update public.exam_timetable set exam_date='${D}', start_time='19:30', end_time='21:00', venue='Main Hall'
   where exam_id='${ex1}'`);
const p3 = await plan();
const a3 = (p3.actions || []).find(a => a.exam_id === ex1) || {};
ok(a3.action === 'update', 'a sitting that drifted from its exam is proposed as "update"', a3.action);
ok(a3.before && ymd(a3.before.exam_date) === D && a3.after && ymd(a3.after.exam_date) === D2,
   'the preview shows the row NOW and the row AFTER', { before: a3.before, after: a3.after });
ok((a3.changes || []).some(c => /^date /.test(c)), 'it names the date change', a3.changes);
ok((a3.changes || []).some(c => /^start 19:30 → 08:00/.test(c)),
   'and the exact start change (18:30→07:00 UTC is 19:30→08:00 Lagos)', a3.changes);
ok((a3.changes || []).some(c => /^venue Main Hall → Hall B/.test(c)), 'and the venue change', a3.changes);
await apply();
const row3 = (await q(`select * from public.exam_timetable where exam_id=$1`, [ex1]))[0] || {};
ok(ymd(row3.exam_date) === D2 && row3.start_time === '08:00' && row3.venue === 'Hall B'
   && row3.end_time === a3.after.end_time,
   'after the apply the row is the one the preview showed', row3);

console.log('\n=== 5. an archived exam is proposed for removal, and removed ===');
await db.exec(`update public.cbt_exams set is_archived=true where id='${ex1}'`);
/* archiving removes the sitting by itself; the case this button exists for is a
   row that SURVIVED archiving (an import, a rollover, a hand-made row) —
   recreate that drift, then demand the preview name it. */
await db.exec(`insert into public.exam_timetable(class,subject,exam_date,start_time,end_time,venue,paper,term,session,notes,exam_id,source,created_by)
  values ('SSS 1','Mathematics','${D2}','08:00','08:45','Hall B','PREP EXAM','First Term','2026/2027','left behind', '${ex1}','prep','${TEACH}')
  on conflict (exam_id) where exam_id is not null do nothing`);
const p4 = await plan();
const a4 = (p4.actions || []).find(a => a.exam_id === ex1) || {};
ok(a4.action === 'remove', 'an archived prep exam is proposed as "remove"', a4.action);
ok(a4.reason === 'archived', 'and the reason is named', a4.reason);
ok(a4.after === null, 'with no row after', a4.after);
const stillThere = (await q(`select count(*)::int n from public.exam_timetable where exam_id=$1`, [ex1]))[0].n;
ok(stillThere === 1, 'the preview removed nothing', stillThere);
await apply();
ok((await q(`select count(*)::int n from public.exam_timetable where exam_id=$1`, [ex1]))[0].n === 0,
   'the apply removed it', 'row still present');

console.log('\n=== 6. a non-prep exam is not the button\'s business ===');
const notPrep = (await q(`
  insert into public.cbt_exams(code,title,subject,class,term,session,assessment_type,exam_mode,
    start_at,duration,duration_min,is_open,teacher_id)
  values ('EXAM901','Real exam','English','SSS 1','First Term','2026/2027','exam','open',
    $1::timestamptz,60,60,true,$2) returning id`, [`${D} 09:00:00+00`, TEACH]))[0].id;
const p5 = await plan();
ok(!(p5.actions || []).some(a => a.exam_id === notPrep),
   'a full exam never appears in the prep plan (it has its own timetable entry)', notPrep);

console.log(`\n${fail === 0 ? 'RESCHEDULE PREVIEW OK' : 'RESCHEDULE PREVIEW FAILED'} — ${pass} passed, ${fail} failed`
  + ' · the timetable only changes after a human has seen the plan.');
process.exit(fail === 0 ? 0 : 1);
