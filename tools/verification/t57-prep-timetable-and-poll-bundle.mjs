/* V12.82 (round 27) — THE PREP TIMETABLE EVERY TUTOR CAN SEE, AND THE QUERY BUDGET.
   ---------------------------------------------------------------------------
   Two complaints from the school, one morning apart:

     "Each teacher must see their own prep exam timetable for each class — so
      they can spot a wrong time or a wrong duration — and also see the other
      teachers' prep timetables."

     "Home prep exams: logins fail, submissions fail, sudden logouts. In-school
      midterm/terminal never does."

   The second one is a request budget. A signed-in learner used to make, every
   30 seconds: a 50-row notification select, an auth /user round trip (a real
   network call), a message-badge RPC and, every 15 minutes, a licence RPC —
   on a free-tier Nano instance whose disk IO budget is the thing that runs out.
   This suite proves the DATABASE half of both fixes:

     1. a tutor's own sittings, with the class, the clock and the LENGTH;
     2. every other tutor's sittings, on demand;
     3. a learner and a parent get nothing from it (it is staff-only);
     4. the faults that make a paper unwinnable are named, not left to be
        discovered on the morning: a clash, a window that closes before it
        opens, a five-minute paper, a four-hour paper, a closing time that
        disagrees with the length, an unscheduled sitting, a paper left open
        all day, a middle-of-the-night start, a class nobody typed;
     5. sc_poll_bundle() answers bell + message badge + licence in ONE call;
     6. sc_prune_noise() keeps the tables that only grow inside a window.

   Run: node tools/verification/t57-prep-timetable-and-poll-bundle.mjs
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS', m))
  : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 500))); };

const db = new PGlite();
const q = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];

const T1 = 'aaaaaaaa-1111-4111-8111-000000000001';   // Mrs Bello — Maths
const T2 = 'aaaaaaaa-1111-4111-8111-000000000002';   // Mr Okoro — Physics
const STU = 'aaaaaaaa-1111-4111-8111-000000000003';  // a learner
const ADM = 'aaaaaaaa-1111-4111-8111-000000000004';  // an admin

const asUser = async (uid) => db.exec(
  `create or replace function auth.uid() returns uuid language sql stable as $f$ select '${uid}'::uuid $f$`);

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role; create schema auth;
    create table auth.users(id uuid primary key default gen_random_uuid(), email text,
      raw_user_meta_data jsonb default '{}'::jsonb, email_confirmed_at timestamptz,
      updated_at timestamptz default now(), created_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create function auth.role() returns text language sql stable as $$ select 'anon'::text $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;`);
  const schema = fs.readFileSync(path.join(ROOT, 'database/complete-schema.sql'), 'utf8')
    .replace(/create extension if not exists "uuid-ossp";/ig, '')
    .replace(/create extension if not exists "pgcrypto";/ig, '');
  await db.exec(schema);

  await db.exec(`
    insert into auth.users(id, email) values
      ('${T1}','bello@school.test'),('${T2}','okoro@school.test'),
      ('${STU}','ada@school.test'),('${ADM}','head@school.test')
      on conflict (id) do nothing;
    insert into public.profiles(id, role, status, full_name, phone) values
      ('${T1}','teacher','active','Mrs Bello','08030000001'),
      ('${T2}','teacher','active','Mr Okoro','08030000002'),
      ('${STU}','student','active','Ada Learner',''),
      ('${ADM}','admin','active','Head Teacher','')
      on conflict (id) do update set role = excluded.role, full_name = excluded.full_name,
        phone = excluded.phone, status = excluded.status;
    insert into public.students(id, full_name, admission_no, class, arm, status, user_id) values
      ('bbbbbbbb-1111-4111-8111-000000000001','Ada Learner','ADM-900','JSS 2','A','active','${STU}'),
      ('bbbbbbbb-1111-4111-8111-000000000002','Bola Learner','ADM-901','JSS 2','A','active',null),
      ('bbbbbbbb-1111-4111-8111-000000000003','Chidi Learner','ADM-902','SSS 1','A','active',null)
      on conflict (id) do nothing;`);

  /* one clean sitting per tutor, plus the faults */
  const mk = async (id, code, opts) => {
    const o = Object.assign({
      title: 'Prep', subject: 'Maths', class: 'JSS 2', teacher: T1, type: 'prep',
      dur: 45, start: `timestamptz '2026-11-20 10:00+01'`, close: 'null', venue: 'Hall',
      open: true,
    }, opts || {});
    await db.query(`insert into public.cbt_exams(id,code,title,subject,class,term,session,
        assessment_type,duration,duration_min,exam_mode,is_open,start_at,close_at,venue,
        teacher_id,csv_data,questions,attempt_limit,release_results)
      values ($1,$2,$3,$4,$5,'First','2026/2027',$6,$7,$7,'open',$8,${o.start},${o.close},$9,$10,
        '[]'::jsonb,'[]'::jsonb,1,true)`,
      [id, code, o.title, o.subject, o.class, o.type, o.dur, o.open, o.venue, o.teacher]);
  };

  const E1 = 'cccccccc-1111-4111-8111-000000000001';
  const E2 = 'cccccccc-1111-4111-8111-000000000002';
  await mk(E1, 'BELLO-MATHS', { title: 'JSS 2 Maths prep' });
  await mk(E2, 'OKORO-PHYS', { title: 'JSS 2 Physics prep', subject: 'Physics', teacher: T2, start: `timestamptz '2026-11-20 12:00+01'` });

  /* --------------------------------------------------- 1. a tutor sees her own */
  await asUser(T1);
  const mine = await q(`select * from public.sc_prep_teacher_timetable()`);
  const bello = mine.find(r => r.code === 'BELLO-MATHS');
  ok(mine.length === 1, 'a tutor asking for her own timetable gets her sittings only', mine.map(r => r.code));
  ok(bello && bello.teacher_name === 'Mrs Bello', 'her name is on the sitting, so the class knows who set it', bello && bello.teacher_name);
  ok(bello && bello.class === 'JSS 2' && bello.subject === 'Maths',
    'with the class and the paper it belongs to', bello && [bello.class, bello.subject]);
  ok(bello && bello.start_time === '10:00' && bello.end_time === '10:45',
    'the clock she typed (10:00) and the moment it ends (10:45), in school time', bello && [bello.start_time, bello.end_time]);
  ok(bello && bello.duration_min === 45 && bello.window_min === 45,
    'the LENGTH is shown, and it is the length the database enforces', bello && [bello.duration_min, bello.window_min]);
  const dstr = bello && bello.exam_date
    ? (bello.exam_date instanceof Date ? bello.exam_date.toISOString() : String(bello.exam_date)) : '';
  ok(dstr.startsWith('2026-11-20'), 'and the day it happens', dstr);
  ok(bello && bello.mine === true, 'the row knows it is hers', bello && bello.mine);
  ok(bello && bello.timetable_row === true, 'and it is on the timetable the learners read', bello && bello.timetable_row);
  ok(bello && Array.isArray(bello.issues) && bello.issues.length === 0,
    'a well-formed sitting raises no fault at all', bello && bello.issues);
  ok(bello && bello.expected === 2, 'the list says how many learners are in the class', bello && bello.expected);

  /* ------------------------------------- 2. and every other tutor, on demand */
  const all = await q(`select * from public.sc_prep_teacher_timetable('all')`);
  ok(all.length === 2, 'asking for everyone returns both prep sittings', all.map(r => r.code));
  const okoro = all.find(r => r.code === 'OKORO-PHYS');
  ok(okoro && okoro.teacher_name === 'Mr Okoro', "the other tutor's sitting carries his name", okoro && okoro.teacher_name);
  ok(okoro && okoro.mine === false, 'and it is marked as not hers', okoro && okoro.mine);
  const ordered = all.map(r => r.teacher_name);
  ok(ordered[0] === 'Mr Okoro' && ordered[1] === 'Mrs Bello',
    'the list is grouped by tutor, so a tutor reads one name at a time', ordered);
  const byClass = await q(`select * from public.sc_prep_teacher_timetable('all','JSS 2')`);
  ok(byClass.length === 2, 'and it can be narrowed to one class', byClass.length);
  const noClass = await q(`select * from public.sc_prep_teacher_timetable('all','SSS 3')`);
  ok(noClass.length === 0, 'a class with no prep sitting returns nothing, not everything', noClass.length);

  /* ------------------------------------------- 3. it is not for learners */
  await asUser(STU);
  ok((await q(`select * from public.sc_prep_teacher_timetable('all')`)).length === 0,
    'a learner calling the staff timetable gets no rows at all');
  ok((await q(`select * from public.sc_prep_teacher_timetable()`)).length === 0,
    'not even in "mine" mode');
  await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $f$ select null::uuid $f$`);
  ok((await q(`select * from public.sc_prep_teacher_timetable('all')`)).length === 0,
    'and a signed-out visitor gets nothing');

  /* ------------------------------ 4. the faults a tutor is meant to catch */
  await asUser(ADM);
  const F = (n) => `cccccccc-1111-4111-8111-00000000010${n}`;
  await mk(F(1), 'F-NOEND', { title: 'Closes before it opens', class: 'FAULT 1', teacher: T1,
    start: `timestamptz '2026-11-21 10:00+01'`, close: `timestamptz '2026-11-21 09:30+01'` });
  await mk(F(2), 'F-SHORT', { title: 'Five minute paper', class: 'FAULT 2', teacher: T1, dur: 5,
    start: `timestamptz '2026-11-21 11:00+01'` });
  await mk(F(3), 'F-LONG', { title: 'Four hour paper', class: 'FAULT 3', teacher: T1, dur: 240,
    start: `timestamptz '2026-11-21 13:00+01'` });
  await mk(F(4), 'F-MISMATCH', { title: 'Closing time disagrees', class: 'FAULT 4', teacher: T1, dur: 45,
    start: `timestamptz '2026-11-21 14:00+01'`, close: `timestamptz '2026-11-21 17:00+01'` });
  await mk(F(5), 'F-TIMELESS', { title: 'No time typed', class: 'FAULT 5', teacher: T1,
    start: 'null', close: 'null', open: false });
  await mk(F(6), 'F-NIGHT', { title: 'Middle of the night', class: 'FAULT 6', teacher: T1,
    start: `timestamptz '2026-11-21 23:30+01'` });
  await mk(F(7), 'F-NOCLASS', { title: 'No class', class: '', teacher: T1,
    start: `timestamptz '2026-11-21 15:00+01'` });
  /* a clash: same class, overlapping window, different tutor */
  await mk(F(8), 'F-CLASH-A', { title: 'Clash A', class: 'FAULT 8', teacher: T1,
    start: `timestamptz '2026-11-21 09:00+01'` });
  await mk(F(9), 'F-CLASH-B', { title: 'Clash B', class: 'FAULT 8', teacher: T2,
    start: `timestamptz '2026-11-21 09:15+01'` });
  /* and one that never reached the timetable */
  await db.query(`delete from public.exam_timetable where exam_id = $1`, [E1]);
  try { await db.exec(`alter table public.cbt_exams disable trigger cbt_exams_prep_schedule`); } catch (_) {}
  await mk('cccccccc-1111-4111-8111-000000000110', 'F-NOTROW', { title: 'Off the timetable',
    class: 'FAULT 9', teacher: T1, start: `timestamptz '2026-11-22 10:00+01'` });
  await db.query(`delete from public.exam_timetable where exam_id = 'cccccccc-1111-4111-8111-000000000110'`);

  const tt = await q(`select * from public.sc_prep_teacher_timetable('all')`);
  const row = (code) => tt.find(r => r.code === code);
  const has = (code, flag) => (row(code) ? (row(code).issues || []).includes(flag) : false);

  ok(has('F-NOEND', 'closes_before_it_opens'), 'a window that closes before it opens is named', row('F-NOEND') && row('F-NOEND').issues);
  ok(has('F-SHORT', 'under_10_minutes'), 'a five-minute paper is named', row('F-SHORT') && row('F-SHORT').issues);
  ok(has('F-LONG', 'over_3_hours'), 'a four-hour paper is named', row('F-LONG') && row('F-LONG').issues);
  ok(has('F-MISMATCH', 'closing_time_vs_length'),
    'a closing time that disagrees with the length is named (this is the fault that made a 45-minute paper run all night)',
    row('F-MISMATCH') && row('F-MISMATCH').issues);
  ok(has('F-TIMELESS', 'no_start_time'), 'a sitting with no time is named', row('F-TIMELESS') && row('F-TIMELESS').issues);
  ok(has('F-NIGHT', 'outside_school_hours'), 'a 23:30 sitting is named', row('F-NIGHT') && row('F-NIGHT').issues);
  ok(has('F-NOCLASS', 'no_class'), 'a sitting with no class is named', row('F-NOCLASS') && row('F-NOCLASS').issues);
  ok(has('F-CLASH-A', 'clashes_with_another_paper') && has('F-CLASH-B', 'clashes_with_another_paper'),
    'two papers that overlap in the same class are named on BOTH rows, across tutors',
    [row('F-CLASH-A') && row('F-CLASH-A').issues, row('F-CLASH-B') && row('F-CLASH-B').issues]);
  ok(has('F-NOTROW', 'not_on_timetable'), 'a sitting that never reached the timetable is named',
    row('F-NOTROW') && row('F-NOTROW').issues);
  ok(!has('F-SHORT', 'over_3_hours'), 'a short paper is not accused of being long');
  ok(row('F-NOCLASS') !== undefined, 'a sitting with no class is still listed (a tutor must be able to fix it)');
  ok(row('F-TIMELESS') && row('F-TIMELESS').status === 'unscheduled',
    'a sitting with no time says so instead of pretending to be open', row('F-TIMELESS') && row('F-TIMELESS').status);

  /* a twelve-hour window is flagged even when it is perfectly typeable */
  await mk('cccccccc-1111-4111-8111-000000000111', 'F-ALLDAY', { title: 'Open all day', class: 'FAULT 10',
    teacher: T1, dur: 720, start: `timestamptz '2026-11-22 09:00+01'` });
  const tt2 = await q(`select * from public.sc_prep_teacher_timetable('all')`);
  const allday = tt2.find(r => r.code === 'F-ALLDAY');
  ok(allday && (allday.issues || []).includes('open_all_day'), 'a paper left open all day is named', allday && allday.issues);

  /* ------------------------------------------------- 5. one call, three answers */
  await db.exec(`
    insert into public.notifications(title, body, audience, read_by, cleared_by)
    values ('Announcement','Assembly at 8','all','{}','{}'),
           ('Staff note','Marking deadline','teachers','{}','{}'),
           ('Already read','Seen','all',array['${T1}']::uuid[],'{}'),
           ('Hidden','Cleared','all','{}',array['${T1}']::uuid[]);`);
  await asUser(T1);
  const b = await one(`select public.sc_poll_bundle() d`);
  ok(b.d.ok === true, 'the poll bundle answers', b.d && b.d.ok);
  ok(b.d.notif === 2, "a teacher's bell counts the school-wide announcement and the staff note, and neither the read nor the cleared one", b.d && b.d.notif);
  ok(b.d.msgs === 0, 'the message badge is in the same answer', b.d && b.d.msgs);
  ok(b.d.license && typeof b.d.license === 'object' && 'state' in b.d.license,
    'and so is the licence verdict (it used to be a second call every 15 minutes)', b.d && b.d.license);
  ok(!!b.d.now, 'with the server clock, so a countdown never trusts the device', b.d && b.d.now);

  await asUser(STU);
  const s0 = await one(`select public.sc_poll_bundle() d`);
  await db.exec(`insert into public.notifications(title, body, audience) values
    ('Learners only','Bring your calculator','students');`);
  const s1 = await one(`select public.sc_poll_bundle() d`);
  ok(s1.d.notif === s0.d.notif + 1,
    'a learners-only notice lands in a learner\'s bell exactly once (and nothing else moved)',
    [s0.d.notif, s1.d.notif]);
  await asUser(T1);
  const t1 = await one(`select public.sc_poll_bundle() d`);
  ok(t1.d.notif === 2,
    'while the same notice never reaches a teacher — the bell is audience-aware, not a global counter',
    t1.d && t1.d.notif);
  await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $f$ select null::uuid $f$`);
  const bn = await one(`select public.sc_poll_bundle() d`);
  ok(bn.d.ok === false && bn.d.reason === 'signed_out', 'a signed-out visitor gets a refusal, not a count', bn.d);

  /* -------------------------------------------------------- 6. retention */
  await asUser(T1);
  const denied = await one(`select public.sc_prune_noise(120) d`);
  ok(denied.d.ok === false, 'a teacher cannot prune the school\'s records', denied.d);
  await asUser(ADM);
  await db.exec(`insert into public.notifications(title, created_at) values
    ('Old news', now() - interval '400 days');`);
  const pruned = await one(`select public.sc_prune_noise(120) d`);
  ok(pruned.d.ok === true && pruned.d.notifications_deleted >= 1,
    'an administrator can prune, and the ancient notification goes', pruned.d);
  ok((await one(`select count(*)::int c from public.notifications where title = 'Announcement'`)).c === 1,
    'while the school\'s recent notices stay');
  ok(pruned.d.days === 120, 'and the window it used is reported back', pruned.d);

  /* ------------------------------------------------- 7. the disk-IO doctor */
  await asUser(T1);
  const ioDenied = await one(`select public.sc_io_report() d`);
  ok(ioDenied.d.ok === false, 'a teacher cannot read the load report', ioDenied.d && ioDenied.d.error);
  await asUser(ADM);
  const io = await one(`select public.sc_io_report() d`);
  ok(io.d.ok === true, 'an administrator can', io.d && io.d.ok);
  ok(!!io.d.database_size && Number(io.d.app_tables) > 50,
    'it reports the database size and how many tables the app owns', [io.d.database_size, io.d.app_tables]);
  ok(Array.isArray(io.d.top_writers) && io.d.top_writers.length > 0,
    'and the tables that are being written most (the first question on a disk-IO morning)', io.d.top_writers && io.d.top_writers.length);
  ok(Array.isArray(io.d.advice) && io.d.advice.length >= 3,
    'with plain-English advice, not a wall of counters', io.d.advice && io.d.advice.length);
  const top = (io.d.top_writers || [])[0];
  ok(top && typeof top.table === 'string' && typeof top.writes === 'number',
    'each writer row names the table and counts its writes', top);

} catch (e) {
  fail++;
  console.log('  FAIL threw:', e && e.message);
  if (e && e.stack) console.log(String(e.stack).split('\n').slice(0, 6).join('\n'));
}

console.log(`\n  t57 prep timetable + poll bundle: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
