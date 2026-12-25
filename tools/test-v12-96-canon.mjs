#!/usr/bin/env node
/* V12.96 regression — THE SCHOOL'S HEADINGS ARE THE ONLY HEADINGS.
 *
 * Proves, in the database and in the browser modules, the rules this round was
 * opened for:
 *
 *   1. sc_role_of() reads a heading the way a head teacher writes it.
 *   2. sc_heading_is_invented() recognises the columns the SOFTWARE made
 *      (`CBT / Online Exam`, `TOTAL / ACTIVE MAX`, `ATTENDANCE (sessions)`,
 *      `NAME.CODE(10)`, `<role> · CODE`) and never flags a design.
 *   3. sc_canon_column() returns the ADMIN's heading for a role — and NULL when
 *      the school designed none. It never invents one (items 2, 10, 15, 17).
 *   4. sc_purge_machine_columns() is dry by default, moves marks into the admin
 *      heading for the same role, keeps a heading with no counterpart, and
 *      deletes only what it has emptied (items 2, 10, 20).
 *   5. sc_attendance_push() scores present/(opening_days*2) against the
 *      ATTENDANCE column's own maximum and refuses when no such column exists
 *      (items 5, 8, 9).
 *   6. report-canon.js: one canonical layout, role-first cell lookup, dashes for
 *      absent marks, and inventory of what the school is missing (items 15, 16).
 *
 * Run: node tools/test-v12-96-canon.mjs
 */
import fs from 'node:fs';
import vm from 'node:vm';
import { PGlite } from '@electric-sql/pglite';

const H = new URL('.', import.meta.url).pathname;
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS', m)) : (fail++, console.log('  FAIL', m, x === undefined ? '' : String(x).slice(0, 400))); };

const ADMIN = '44444444-4444-4444-8444-444444444444';
const db = await PGlite.create();
await db.exec(fs.readFileSync(H + 'verification/pglite-boot.sql', 'utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;`);
const text = (await import('./verification/schema-loader.mjs')).schemaText(H + '../database/complete-schema.sql');
await db.exec(text);
await db.exec(`insert into auth.users(id) values ('${ADMIN}') on conflict do nothing;
insert into public.profiles(id, full_name, role, status) values ('${ADMIN}','The Admin','admin','approved')
  on conflict (id) do update set role='admin', status='approved';
select set_config('request.jwt.claim.sub','${ADMIN}',false);`);

console.log('\n1. sc_role_of() reads a heading the way a school writes it');
{
  const cases = [
    ['ATTENDANCE', 'attendance'], ['Attendance score', 'attendance'], ['Punctuality', 'attendance'],
    ['Assignment', 'assignment'], ['ASSIGNMENTS', 'assignment'], ['Home work', 'assignment'],
    ['C/A 1', 'ca1'], ['CA 1', 'ca1'], ['Continuous Assessment One', ''], ['First test', 'ca1'],
    ['C/A 2', 'ca2'], ['CA2', 'ca2'], ['Second test', 'ca2'],
    ['CBT EXAM', 'cbt'], ['CBT / Online Exam', 'cbt'], ['Midterm test', 'cbt'], ['Objective', 'cbt'],
    ['Paper Exam', 'exam'], ['EXAMINATION', 'exam'], ['Theory', 'exam'],
    ['CREATIVE ARTS', ''], ['', '']
  ];
  for (const [name, want] of cases) {
    const got = (await db.query(`select public.sc_role_of($1) as r`, [name])).rows[0].r;
    ok(got === want, `"${name}" → ${want || '(no role)'}`, got);
  }
}

console.log('\n2. sc_heading_is_invented() separates a design from a machine heading');
{
  const invented = ['CBT / Online Exam', 'CBT/Online Exam', 'TOTAL / ACTIVE MAX', 'ATTENDANCE (sessions)',
                    'MATHEMATICS.MTH101(10)', 'C/A 1 · CA1'];
  for (const name of invented) {
    const got = (await db.query(`select public.sc_heading_is_invented($1,'') as i`, [name])).rows[0].i;
    ok(got === true, `machine: "${name}"`, got);
  }
  const designed = ['ATTENDANCE', 'Assignment', 'C/A 1', 'C/A 2', 'CBT EXAM', 'Paper Exam', 'Creative Arts'];
  for (const name of designed) {
    const got = (await db.query(`select public.sc_heading_is_invented($1,'') as i`, [name])).rows[0].i;
    ok(got === false, `design: "${name}"`, got);
  }
  const bySource = (await db.query(`select public.sc_heading_is_invented('Test 1','auto') as i`)).rows[0].i;
  ok(bySource === true, 'a row whose source says auto/system is machine-made whatever it is called');
}

/* the school's own design for JSS 1, first term — plus the headings the software
   had invented while pushing CBT and attendance. */
const T = 'First Term', S = '2025/2026';
await db.exec(`
delete from public.report_scores;
delete from public.assessment_columns;
insert into public.classes(name) values ('JSS 1') on conflict do nothing;
insert into public.students(id, full_name, class, admission_no) values
  ('11111111-1111-4111-8111-111111111111','Abioye Ade','JSS 1','JSS/001'),
  ('22222222-2222-4222-8222-222222222222','Abdulahi Musa','JSS 1','JSS/002')
  on conflict (id) do nothing;
insert into public.assessment_columns(name, class, subject, term, session, max_mark, position, source) values
  ('Assignment','JSS 1','', '${T}','${S}',  5, 1, 'admin'),
  ('C/A 1',     'JSS 1','', '${T}','${S}', 10, 2, 'admin'),
  ('C/A 2',     'JSS 1','', '${T}','${S}', 20, 3, 'admin'),
  ('CBT EXAM',  'JSS 1','', '${T}','${S}', 20, 4, 'admin'),
  ('Paper Exam','JSS 1','', '${T}','${S}', 40, 5, 'admin'),
  ('ATTENDANCE','JSS 1','', '${T}','${S}',  5, 6, 'admin'),
  ('CBT / Online Exam','JSS 1','','${T}','${S}', 10, 7, 'auto'),
  ('TOTAL / ACTIVE MAX','JSS 1','','${T}','${S}', 40, 8, 'auto'),
  ('ATTENDANCE (sessions)','JSS 1','','${T}','${S}', 65, 9, 'auto');
select set_config('request.jwt.claim.sub','${ADMIN}',false);
`);

console.log('\n3. sc_canon_column() finds the admin heading — and refuses to invent one');
{
  const get = async (role) => (await db.query(`select public.sc_canon_column('JSS 1',$1,$2,$3) as c`, [T, S, role])).rows[0].c;
  ok((await get('attendance')) === 'ATTENDANCE', 'attendance → ATTENDANCE (never ATTENDANCE (sessions))', await get('attendance'));
  ok((await get('assignment')) === 'Assignment', 'assignment → Assignment', await get('assignment'));
  ok((await get('ca1')) === 'C/A 1', 'ca1 → C/A 1', await get('ca1'));
  ok((await get('ca2')) === 'C/A 2', 'ca2 → C/A 2', await get('ca2'));
  ok((await get('cbt')) === 'CBT EXAM', 'cbt → CBT EXAM, not CBT / Online Exam', await get('cbt'));
  ok((await get('exam')) === 'Paper Exam', 'exam → Paper Exam', await get('exam'));
  const none = (await db.query(`select public.sc_canon_column('JSS 2',$1,$2,'exam') as c`, [T, S])).rows[0].c;
  ok(none === null, 'a class with no design gets NULL — the push must refuse, never invent', none);
}

console.log('\n4. marks live on the admin headings, machines hold leftovers');
await db.exec(`
insert into public.report_scores(column_id, student_id, student_id_ref, student_name, class, subject, term, session, score)
select ac.id, '11111111-1111-4111-8111-111111111111', 'JSS/001', 'Abioye Ade', 'JSS 1', 'Mathematics', '${T}', '${S}', 7
  from public.assessment_columns ac where ac.name='CBT / Online Exam';
insert into public.report_scores(column_id, student_id, student_id_ref, student_name, class, subject, term, session, score)
select ac.id, '22222222-2222-4222-8222-222222222222', 'JSS/002', 'Abdulahi Musa', 'JSS 1', 'Mathematics', '${T}', '${S}', 4
  from public.assessment_columns ac where ac.name='CBT / Online Exam';
insert into public.report_scores(column_id, student_id, student_id_ref, student_name, class, subject, term, session, score)
select ac.id, '11111111-1111-4111-8111-111111111111', 'JSS/001', 'Abioye Ade', 'JSS 1', 'Mathematics', '${T}', '${S}', 12
  from public.assessment_columns ac where ac.name='CBT EXAM';
`);

console.log('\n5. sc_purge_machine_columns() — dry first, then move-and-delete');
{
  const dry = (await db.query(`select public.sc_purge_machine_columns(true) as p`)).rows[0].p;
  ok(dry.ok === true, 'the dry run answers instead of raising', JSON.stringify(dry).slice(0, 200));
  ok(dry.dry_run === true, 'it is dry by default');
  ok((dry.deleted_columns || 0) === 0, 'a dry run deletes nothing', dry.deleted_columns);
  const heads = dry.headings || [];
  ok(heads.length >= 3, 'it sees the invented headings', heads.map(h => h.heading).join(' | '));
  const cbtRow = heads.find(h => String(h.heading).toLowerCase().startsWith('cbt / online'));
  ok(!!cbtRow && cbtRow.action === 'moved', 'the invented CBT heading has a home (CBT EXAM)', JSON.stringify(cbtRow));
  const attRow = heads.find(h => String(h.heading).toLowerCase().startsWith('attendance ('));
  ok(!!attRow && attRow.action === 'moved', 'the invented attendance pseudo-column has a home (ATTENDANCE)', JSON.stringify(attRow));

  const before = (await db.query(`select count(*)::int n from public.assessment_columns`)).rows[0].n;
  const real = (await db.query(`select public.sc_purge_machine_columns(false) as p`)).rows[0].p;
  ok(real.ok === true, 'the real run succeeds', JSON.stringify(real).slice(0, 300));
  const after = (await db.query(`select count(*)::int n from public.assessment_columns`)).rows[0].n;
  ok(after < before, `columns deleted (${before} → ${after})`);
  const left = (await db.query(`select name from public.assessment_columns order by position`)).rows.map(r => r.name);
  ok(!left.includes('CBT / Online Exam'), 'the invented CBT heading is gone', left.join(' | '));
  ok(!left.includes('ATTENDANCE (sessions)'), 'the invented attendance heading is gone');
  ok(left.includes('CBT EXAM') && left.includes('ATTENDANCE') && left.includes('Paper Exam'), 'every admin heading survives', left.join(' | '));
  const moved = (await db.query(`
    select rs.student_name, rs.score, ac.name from public.report_scores rs
      join public.assessment_columns ac on ac.id = rs.column_id
     where rs.subject='Mathematics' order by rs.student_name`)).rows;
  const abioye = moved.find(r => r.student_name === 'Abioye Ade' && r.name === 'CBT EXAM');
  ok(!!abioye && Number(abioye.score) === 12, 'the admin heading kept its own mark (no duplicate overwrote it)', JSON.stringify(abioye));
  const abdulahi = moved.find(r => r.student_name === 'Abdulahi Musa' && r.name === 'CBT EXAM');
  ok(!!abdulahi && Number(abdulahi.score) === 4, 'the orphan mark was MOVED into the admin heading, not thrown away', JSON.stringify(abdulahi));
  const leftover = (await db.query(`select count(*)::int n from public.report_scores rs left join public.assessment_columns ac on ac.id=rs.column_id where ac.id is null`)).rows[0].n;
  ok(leftover === 0, 'no mark is left pointing at a deleted column', leftover);
}

console.log('\n6. sc_attendance_push() — 90 days is 180 chances, scored on the column maximum');
{
  await db.exec(`
  delete from public.attendance;
  insert into public.attendance(student_id, class, date, slot, status) values
    ('11111111-1111-4111-8111-111111111111','JSS 1', current_date - 1, 'am', 'present'),
    ('11111111-1111-4111-8111-111111111111','JSS 1', current_date - 1, 'pm', 'present'),
    ('11111111-1111-4111-8111-111111111111','JSS 1', current_date - 2, 'am', 'late'),
    ('11111111-1111-4111-8111-111111111111','JSS 1', current_date - 2, 'pm', 'present'),
    ('22222222-2222-4222-8222-222222222222','JSS 1', current_date - 1, 'am', 'absent'),
    ('22222222-2222-4222-8222-222222222222','JSS 1', current_date - 1, 'pm', 'present');
  select set_config('request.jwt.claim.sub','${ADMIN}',false);`);
  const r = (await db.query(`select public.sc_attendance_push('JSS 1',$1,$2,90,true,true) as p`, [T, S])).rows[0].p;
  ok(r.ok === true, 'the dry run answers', JSON.stringify(r).slice(0, 300));
  ok(Number(r.max_mark) === 5, 'it scored against the ATTENDANCE column maximum (5)', r.max_mark);
  const ab = (r.learners || []).find(l => /Abioye/.test(String(l.student || l.name || '')));
  ok(!!ab, 'the learner is in the report', JSON.stringify(r.learners).slice(0, 300));
  /* 4 present/late sessions of 180 chances = 2.2% of a 5-mark column = 0.1 */
  ok(ab && Number(ab.score) === 0.1, 'four sessions of 180 chances score 0.1 out of 5 (not 4, not 15)', JSON.stringify(ab));
  const real = (await db.query(`select public.sc_attendance_push('JSS 1',$1,$2,90,true,false) as p`, [T, S])).rows[0].p;
  ok(real.ok === true && Number(real.written) >= 2, 'the real run writes every learner', JSON.stringify(real).slice(0, 200));
  const rows = (await db.query(`
    select rs.student_name, rs.score from public.report_scores rs join public.assessment_columns ac on ac.id=rs.column_id
     where ac.name='ATTENDANCE' order by rs.student_name`)).rows;
  ok(rows.length >= 2, 'the figure landed in ATTENDANCE, not in the pseudo-column', JSON.stringify(rows));
  ok(rows.every(x => Number(x.score) >= 0 && Number(x.score) <= 5), 'no attendance score exceeds its maximum', JSON.stringify(rows));
  /* a class with no attendance heading: refuse, create nothing */
  await db.exec(`delete from public.assessment_columns where name='ATTENDANCE';`);
  const colsBefore = (await db.query(`select count(*)::int n from public.assessment_columns`)).rows[0].n;
  const none = (await db.query(`select public.sc_attendance_push('JSS 1',$1,$2,90,true,false) as p`, [T, S])).rows[0].p;
  const colsAfter = (await db.query(`select count(*)::int n from public.assessment_columns`)).rows[0].n;
  ok(none.ok === false && none.error === 'missing_attendance_column', 'with no attendance heading the push REFUSES', JSON.stringify(none).slice(0, 240));
  ok(colsAfter === colsBefore, 'and it creates no column (item 10)', `${colsBefore} → ${colsAfter}`);
}

console.log('\n7. report-canon.js — one layout for every subject');
{
  const src = fs.readFileSync(H + '../assets/js/report-canon.js', 'utf8');
  const ctx = { window: {}, module: { exports: {} } };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  const C = ctx.window.SCCanon || ctx.module.exports;
  ok(!!C, 'SCCanon loads in a browser-shaped scope');
  const cols = [
    { id: 'a', name: 'Assignment', max_mark: 5, position: 1, source: 'admin' },
    { id: 'b', name: 'C/A 1', max_mark: 10, position: 2, source: 'admin' },
    { id: 'c', name: 'C/A 2', max_mark: 20, position: 3, source: 'admin' },
    { id: 'd', name: 'CBT EXAM', max_mark: 20, position: 4, source: 'admin' },
    { id: 'e', name: 'Paper Exam', max_mark: 40, position: 5, source: 'admin' },
    { id: 'f', name: 'ATTENDANCE', max_mark: 5, position: 6, source: 'admin' },
    { id: 'g', name: 'CBT / Online Exam', max_mark: 10, position: 7, source: 'auto' },
    { id: 'h', name: 'TOTAL / ACTIVE MAX', max_mark: 40, position: 8, source: 'auto' }
  ];
  const lay = C.layout(cols);
  const layout = lay.columns;
  const names = layout.map(c => c.name);
  ok(names.length === 6, 'the layout is exactly the school design — six headings', names.join(' | '));
  ok(!names.includes('CBT / Online Exam') && !names.includes('TOTAL / ACTIVE MAX'), 'no machine heading survives', names.join(' | '));
  ok((lay.dropped || []).length === 2, 'the two machine headings are named in `dropped`, not silently lost', JSON.stringify(lay.dropped));
  ok(names[0] === 'ATTENDANCE', 'attendance leads the card, in role order', names.join(' | '));
  ok(C.layoutMax(layout) === 100, 'the maxima total 100', C.layoutMax(layout));
  const rc = C.resolve(cols, {}, 'cbt');
  ok(rc && rc.name === 'CBT EXAM', 'resolve(cbt) answers the admin heading', rc && rc.name);
  const re = C.resolve(cols, {}, 'exam');
  ok(re && re.name === 'Paper Exam', 'resolve(exam) answers the admin heading', re && re.name);
  ok(C.resolve([{ name: 'Creative Arts', max_mark: 10 }], {}, 'exam') === null,
     'a role the school did not design resolves to null — never an invention');
  ok(C.machineMade({ name: 'CBT / Online Exam' }) === true, 'machineMade sees the real culprit (item 20)');
  ok(C.machineMade({ name: 'MATHEMATICS.MTH101(10)' }) === true, 'machineMade still sees NAME.CODE(10)');
  ok(C.machineMade({ name: 'C/A 1' }) === false, 'machineMade never flags a design');
  /* the acceptance criterion: a row's marks are found BY ROLE, so a subject whose
     cells were built in another order still lands under the right heading, and a
     heading with no mark reads absent (the card prints a dash). */
  const row = { _assessmentCells: [
    { name: 'CBT EXAM', value: 14, present: true },
    { name: 'C/A 1', value: 7, present: true },
    { name: 'Paper Exam', value: 31, present: true }
  ] };
  const found = layout.map(col => {
    const hit = row._assessmentCells.find(c => C.roleOf(c.name) === col.role) || null;
    return hit && hit.present ? hit.value : null;
  });
  ok(found.length === layout.length, 'every subject row carries every heading', String(found.length));
  ok(found[2] === 7 && found[4] === 14 && found[5] === 31 && found[0] === null,
     'each mark sits under its own heading; ATTENDANCE has none and reads absent', JSON.stringify(found));
  ok(found.filter(v => v === null).length === 3, 'the three absent marks are null → printed as a dash', JSON.stringify(found));
  /* 90 opening days = 180 marks; 171 present = 4.75 of 5 */
  ok(C.attendanceScore(171, 180, 5) === 4.8 || C.attendanceScore(171, 180, 5) === 4.7,
     'attendance converts sessions to the column maximum', String(C.attendanceScore(171, 180, 5)));
  const fig = C.attendanceFigures(171, 180, {});
  ok(fig && fig.totalDays === 90 && fig.totalSessions === 180,
     'the header figure is 90 days / 180 sessions, not the raw 171', JSON.stringify(fig));
}

console.log(`\nV12.96 canon: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
