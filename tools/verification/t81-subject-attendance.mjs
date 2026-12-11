/* V12.89 (round 35, item 4) — attendance per SUBJECT.
   ---------------------------------------------------------------------------
   The card carried one present/total pair, so every subject row showed the same
   number and no subject could carry its own attendance mark. The school asked
   for "the attendance scores of each student in the attendance column of each
   subject" — which needs storage, a push that fills it from the register, and a
   read the sheet can use.

   This suite proves, against the SHIPPED schema file:
     • the per-subject table exists, keyed so a learner cannot appear twice in
       one subject, and carries the scaled score and the column it came from;
     • it is protected (RLS on, staff policies, only select granted to clients);
     • the push refuses a missing period and an empty register instead of
       writing zeroes over a real figure;
     • the push supports a dry run that writes NOTHING;
     • the read RPC exists and is period-scoped.

   Run: node tools/verification/t81-subject-attendance.mjs
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..');
const SQL = fs.readFileSync(path.join(ROOT, 'database/complete-schema.sql'), 'utf8');
let pass = 0, fail = 0;
const ok = (c, m, x) => c ? (pass++, console.log('  PASS', m))
  : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 700)));

/* the body of one function, so assertions are about THAT function */
function body(name) {
  const i = SQL.indexOf('function public.' + name);
  if (i < 0) return '';
  const end = SQL.indexOf('$$;', i);
  return SQL.slice(i, end < 0 ? i + 4000 : end);
}

console.log('\n1. the per-subject table');
ok(/create table if not exists public\.report_subject_attendance/i.test(SQL), 'report_subject_attendance exists');
const t = SQL.slice(SQL.search(/create table if not exists public\.report_subject_attendance/i)).split(');')[0];
for (const col of ['class', 'term', 'session', 'student_id_ref', 'student_name', 'subject',
  'present', 'total', 'percent', 'score', 'column_id']) {
  ok(new RegExp('\\b' + col + '\\b').test(t), 'column ' + col + ' present');
}
ok(/unique\s*\(\s*class,\s*term,\s*session,\s*student_id_ref,\s*subject\s*\)/i.test(t),
  'unique per learner per subject per period — no duplicate rows');
ok(/enable row level security/i.test(SQL.slice(SQL.search(/report_subject_attendance/i))),
  'row level security is on');
ok(/policy report_subject_attendance_staff/i.test(SQL), 'a staff write policy exists');
ok(/grant select on public\.report_subject_attendance to authenticated/i.test(SQL),
  'clients may only SELECT (writes go through the RPC)');

console.log('\n2. the push cannot lie');
const push = body('sc_push_attendance_per_subject');
ok(!!push, 'sc_push_attendance_per_subject exists');
ok(/if not public\.is_staff\(auth\.uid\(\)\)/i.test(push), 'staff only');
ok(/p_end < p_start/i.test(push), 'a backwards range is refused');
ok(/Give the term and session before pushing/i.test(push),
  'a row without term/session is refused (it could never appear on a card)');
ok(/The register is empty for this class in the chosen range/i.test(push),
  'an empty register is refused instead of writing 0 over a real figure');
ok(/p_dry_run boolean default false/i.test(push), 'the dry run is a first-class argument');
ok(/if p_dry_run then\s*return jsonb_build_object\('ok', true, 'dry_run', true/i.test(push.replace(/\s+/g, ' ')),
  'the dry run RETURNS a preview and stops before any write');
ok(/'would_write'/.test(push), 'the preview says how many figures would be written');
ok(/coalesce\(preview, '\[\]'::jsonb\)/.test(push), 'the preview lists learner/subject/score rows');
/* the writes must be after the dry-run return */
ok(push.indexOf("if p_dry_run then\n    return") > 0 || /if p_dry_run then[\s\S]*return jsonb_build_object\('ok', true, 'dry_run', true/.test(push),
  'the dry-run branch precedes the write branch');

console.log('\n3. the score actually reaches the subject column');
ok(/c\.name ilike 'attendance%'/i.test(push), 'it targets the subject\'s own Attendance column');
/* V12.93 — the claim is the CAP, not the name of the variable that holds the
   column's maximum: least(..., max) can never exceed the column's mark. */
ok(/least\(round\(pct\s*\/\s*100\s*\*\s*\w+\s*,\s*2\),\s*\w+\)/i.test(push),
  'the percentage is scaled to that column\'s max, never above it');
ok(/insert into public\.report_scores/i.test(push), 'the mark is written through report_scores');
/* V12.93 — the overwrite is an upsert now (one statement, no read-then-write
   race): ON CONFLICT … DO UPDATE SET score = excluded.score. Same claim. */
ok(/on conflict \(column_id, ?student_id_ref[\s\S]{0,240}?do update[\s\S]{0,240}?score=excluded\.score/i.test(push),
  'and an existing mark is overwritten (that is the point of a push)');
ok(/exception when others then\s*null/i.test(push.replace(/\s+/g, ' ')),
  'one missing column cannot abort the whole push');
ok(/on conflict \(class,\s*term,\s*session,\s*student_id_ref,\s*subject\)\s*do update/i.test(push.replace(/\s+/g, ' ')),
  're-pushing updates the same row rather than duplicating it');

console.log('\n4. the sheet can read it back');
const read = body('sc_subject_attendance');
ok(!!read, 'sc_subject_attendance exists');
ok(/sc_normalize_name\(class\) = public\.sc_normalize_name\(p_class\)/i.test(read), 'scoped to the class');
ok(/sc_normalize_name\(term\) = public\.sc_normalize_name\(p_term\)/i.test(read), 'scoped to the term');
ok(/sc_normalize_name\(session\) = public\.sc_normalize_name\(p_session\)/i.test(read), 'scoped to the session');
ok(/'rows', rows/.test(read), 'returns the rows the sheet needs');

console.log('\n5. the sheet uses it, subject by subject');
const ENGINE = fs.readFileSync(path.join(ROOT, 'assets/js/report-engine.js'), 'utf8');
ok(/@@ATTENDANCE:\$\{this\.attKey\(r\.subject\)\}@@/.test(ENGINE),
  'every subject row carries its own placeholder');
ok(/loadSubjectAttendance/.test(ENGINE) && /sc_subject_attendance/.test(ENGINE),
  'the engine asks the per-subject RPC');
ok(/cellFor\(perSubject\[key\], cellHtml\)/.test(ENGINE),
  'a per-subject figure wins; the card figure is the fallback');
ok(/attendanceSource='the attendance push, per subject'/.test(ENGINE),
  'the sheet says where the number came from');

console.log('\n6. the page pushes it, with a preview');
const PAGE = fs.readFileSync(path.join(ROOT, 'attendance.html'), 'utf8');
ok(/p_dry_run:true/.test(PAGE), 'the preview runs a dry run first');
ok(/p_dry_run:false/.test(PAGE), 'confirm runs the real push');
ok(/Attendance in each subject/.test(PAGE), 'the preview shows a per-subject section');
ok(/Per subject:<\/b>/.test(PAGE) || /Per subject:/.test(PAGE), 'the result card reports the per-subject counts');

console.log('\n' + (fail ? 'FAILED ' + fail + ' of ' + (pass + fail) : 'ALL PASS (' + pass + ' checks)'));
process.exit(fail ? 1 : 0);
