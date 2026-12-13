/* t98 — the per-day board and late-arrival capture (V12.94 round 60).
   learners down, days across, both sessions per cell, and the TIME a late learner
   arrived. 5 weekdays with one closure = 4 school days × 2 sessions = 8 chances. */
import { PGlite } from '@electric-sql/pglite';
import { schemaText } from './schema-loader.mjs';
import fs from 'node:fs';

const H = new URL('.', import.meta.url).pathname;
const ROOT = H.replace(/tools\/verification\/$/, '');
const boot = fs.readFileSync(H + 'pglite-boot.sql', 'utf8');
const db = new PGlite();
const A = '44444444-4444-4444-4444-444444444444';

let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x !== undefined ? ' — ' + JSON.stringify(x).slice(0, 320) : '')); } };
const q = async (sql, p) => (await db.query(sql, p)).rows;
const one = async (sql, p) => (await q(sql, p))[0];

console.log('t98 — attendance board & late arrivals\n');
await db.exec(boot);
await db.exec(schemaText(ROOT + 'database/complete-schema.sql'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;`);
await db.exec(`insert into auth.users(id,email) values('${A}','t@x.t') on conflict do nothing;
  insert into profiles(id,full_name,role,status) values('${A}','Tutor','admin','approved')
    on conflict(id) do update set role='admin',status='approved';`);
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [A]);

await db.exec(`insert into classes(name) values('JSS 3') on conflict do nothing`);
await db.exec(`insert into students(admission_no,full_name,class,gender) values
  ('B/001','Ada Obi','JSS 3','F'),('B/002','Bola Eze','JSS 3','M')`);
await db.exec(`insert into school_holidays(day,label,class) values('2025-06-06','Mid-term break','*')`);

/* Mon–Thu marked; Friday is the closure */
const mark = async (day, slot, marks) => q(`select public.sc_attendance_mark_days('JSS 3', array[$1::date], 'present', null, $2::jsonb, $3) j`,
  [day, JSON.stringify(marks), slot]);
const ada = (await one(`select id from students where admission_no='B/001'`)).id;
const bola = (await one(`select id from students where admission_no='B/002'`)).id;

console.log('1. Late arrival carries the time it happened');
await mark('2025-06-02', 'am', [{ student_id: ada, status: 'late', time_in: '08:20' }, { student_id: bola, status: 'present' }]);
await mark('2025-06-02', 'pm', [{ student_id: ada, status: 'present' }, { student_id: bola, status: 'absent' }]);
const t = await one(`select time_in, status from attendance where student_id=$1 and date='2025-06-02' and slot='am'`, [ada]);
ok(t && t.status === 'late', 'the mark is late', t);
ok(t && String(t.time_in).startsWith('08:20'), 'and 08:20 was stored, not just the word "late"', t && t.time_in);

await mark('2025-06-02', 'am', [{ student_id: ada, status: 'late' }]);
const t2 = await one(`select time_in from attendance where student_id=$1 and date='2025-06-02' and slot='am'`, [ada]);
ok(t2 && String(t2.time_in).startsWith('08:20'), 're-marking without a time keeps the time already recorded', t2 && t2.time_in);

await mark('2025-06-03', 'am', [{ student_id: ada, status: 'present' }, { student_id: bola, status: 'excused' }]);
await mark('2025-06-03', 'pm', [{ student_id: ada, status: 'present' }, { student_id: bola, status: 'present' }]);
await mark('2025-06-04', 'am', [{ student_id: ada, status: 'absent' }, { student_id: bola, status: 'present' }]);
await mark('2025-06-04', 'pm', [{ student_id: ada, status: 'absent' }, { student_id: bola, status: 'present' }]);
await mark('2025-06-05', 'am', [{ student_id: ada, status: 'present' }, { student_id: bola, status: 'late', time_in: '09:05' }]);
await mark('2025-06-05', 'pm', [{ student_id: ada, status: 'late', time_in: '13:40' }, { student_id: bola, status: 'present' }]);

console.log('\n2. The board: learners down, school days across');
const b = (await one(`select public.sc_attendance_board('JSS 3','2025-06-02','2025-06-06') j`)).j;
ok(b.ok === true, 'the board is produced', b.error);
ok(b.school_days === 4, '4 school days (Mon–Fri minus the declared closure)', b.school_days);
ok(!(b.days || []).includes('2025-06-06'), 'the closure is not a column', b.days);
ok(b.learners_count === 2, 'both learners are on it', b.learners_count);
ok(b.chances_per_learner === 8, '8 sessions of chance per learner (4 days × 2)', b.chances_per_learner);

const adaRow = (b.learners || []).find(x => x.admission_no === 'B/001');
const bolaRow = (b.learners || []).find(x => x.admission_no === 'B/002');
ok(!!adaRow && !!bolaRow, 'each learner has a row');
ok(adaRow.cells['2025-06-02'].am === 'late' && adaRow.cells['2025-06-02'].pm === 'present',
   'a HALF day is visible: late in the morning, present in the afternoon', adaRow.cells['2025-06-02']);
ok(adaRow.cells['2025-06-02'].time_in === '08:20', 'the cell carries the arrival time', adaRow.cells['2025-06-02']);
ok(adaRow.cells['2025-06-04'].am === 'absent' && adaRow.cells['2025-06-04'].pm === 'absent',
   'a fully absent day shows as absent in both sessions', adaRow.cells['2025-06-04']);
ok(bolaRow.cells['2025-06-03'].am === 'excused', 'excused is preserved, not folded into absent', bolaRow.cells['2025-06-03']);
ok(bolaRow.cells['2025-06-05'].time_in === '09:05', 'and the second late arrival has its own time', bolaRow.cells['2025-06-05']);
ok(Object.keys(adaRow.cells).length === 4, 'one cell set per school day', Object.keys(adaRow.cells));

console.log('\n3. Single-session view, for schools that take one register a day');
const b2 = (await one(`select public.sc_attendance_board('JSS 3','2025-06-02','2025-06-06','am') j`)).j;
ok(b2.chances_per_learner === 4, 'asking for the morning only gives 4 chances', b2.chances_per_learner);
ok(b2.learners[0].cells['2025-06-02'].am === 'late', 'and only morning marks', b2.learners[0].cells['2025-06-02']);

console.log('\n4. The board refuses politely');
const bad = (await one(`select public.sc_attendance_board('JSS 3','2025-06-06','2025-06-02') j`)).j;
ok(bad.ok === false && /start and end/.test(bad.error || ''), 'a backwards range is refused with words, not a crash', bad.error);

console.log('\n' + (fail ? 'ATTENDANCE BOARD FAILED: ' : 'ATTENDANCE BOARD OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
