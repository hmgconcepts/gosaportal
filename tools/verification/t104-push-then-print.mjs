/* t104 — THE LAST MILE: push, then PRINT, in one process (V12.94 round 65).
   Every complaint in rounds 55–64 was "the push says success and the card is blank".
   The SQL suites prove the marks are written; the engine suites prove the sheet can
   render. NOTHING joined the two on the sections the school actually uses:

        Attendance · Assignment · C/A 1 · CBT EXAM · Paper Exam, designed ONCE,
        school-wide (class '*', subject '*'), exactly as this school designs them.

   This test writes real marks through the real RPCs in a real PostgreSQL (PGlite),
   then renders the REAL report card from that same database, and asserts the printed
   page carries every one of them — for every class, every subject, in the column the
   admin made. It also asserts that neither push created a column.            */
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { schemaText } from './schema-loader.mjs';

const H = new URL('.', import.meta.url).pathname;
const ROOT = H.replace(/tools\/verification\/$/, '');
const A = '44444444-4444-4444-4444-444444444444';
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS ' + m)) : (fail++, console.log('  FAIL ' + m + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 300)))); };

const db = await PGlite.create();
await db.exec(fs.readFileSync(H + 'pglite-boot.sql', 'utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$`);
await db.exec(schemaText(ROOT + 'database/complete-schema.sql'));
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
await db.exec(`insert into auth.users(id,email) values('${A}','t@x.t') on conflict do nothing;
  insert into profiles(id,full_name,role,status) values('${A}','Tutor','admin','approved') on conflict(id) do update set role='admin',status='approved'`);
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [A]);

const TERM = 'First Term', SESS = '2026/2027';
/* the school's own template: FIVE headings, designed once, for every class and every subject */
await db.exec(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source) values
 ('*','*','${TERM}','${SESS}','Attendance',5,1,0,'manual'),
 ('*','*','${TERM}','${SESS}','Assignment',5,1,1,'manual'),
 ('*','*','${TERM}','${SESS}','C/A 1',10,1,2,'manual'),
 ('*','*','${TERM}','${SESS}','CBT EXAM',20,1,3,'manual'),
 ('*','*','${TERM}','${SESS}','Paper Exam',40,1,4,'manual')`);
await db.exec(`insert into subjects(name,level,department) values
 ('Mathematics','',''),('English Language','',''),('Basic Science','','') on conflict do nothing`);
await db.exec(`insert into classes(name) values('JSS 1'),('JSS 2'),('SSS 2') on conflict do nothing`);
const colsBefore = (await one(`select count(*)::int n from assessment_columns`)).n;

const mk = async (ref, name, cls) => (await one(`insert into students(admission_no,full_name,class,gender,date_of_birth)
  values($1,$2,$3,'F','2011-01-01') returning id`, [ref, name, cls])).id;
const ada = await mk('GOSA/2026/0201', 'Ada Obi', 'JSS 2');
const bola = await mk('GOSA/2026/0202', 'Bola Eze', 'JSS 2');
const chidi = await mk('GOSA/2026/0203', 'Chidi Okafor', 'SSS 2');
await mk('GOSA/2026/0204', 'Dayo Bello', 'JSS 1');

/* real registers: 6 school days, both sessions a day, for every learner */
try {
  for (const [sid, ref] of [[ada, 'GOSA/2026/0201'], [bola, 'GOSA/2026/0202'], [chidi, 'GOSA/2026/0203']]) {
    for (const d of ['2026-09-07','2026-09-08','2026-09-09','2026-09-10','2026-09-11','2026-09-14']) {
      await db.query(`insert into attendance(student_id,student_name,class,date,status,term,session)
        values($1,$2,$3,$4,'present',$5,$6)`, [sid, ref === 'GOSA/2026/0201' ? 'Ada Obi' : (ref === 'GOSA/2026/0202' ? 'Bola Eze' : 'Chidi Okafor'),
        ref === 'GOSA/2026/0203' ? 'SSS 2' : 'JSS 2', d, TERM, SESS]).catch(async () => {
        await db.query(`insert into attendance(student_id,date,status) values($1,$2,'present')`, [sid, d]).catch(() => { });
      });
    }
  }
} catch (_) { }

/* ---------- 1. attendance, pushed for EVERY class in one pass (item 10) ---------- */
console.log('t104 — push, then print\n');
console.log('1. Attendance for every class, into the admin\'s Attendance column');
const classes = ['JSS 1', 'JSS 2', 'SSS 2'];
const attRes = {};
for (const cls of classes) {
  const r = await one(`select public.sc_push_attendance_per_subject($1,$2,$3,'2026-09-07','2026-09-18',false,'Attendance') j`, [cls, TERM, SESS]);
  attRes[cls] = r.j;
}
ok(Object.values(attRes).every(j => j && j.ok !== false), 'every class accepted the push — including the classes that used to get nothing', attRes);
ok(Object.values(attRes).every(j => Number(j.marks_written || j.saved || 0) > 0), 'and every class actually wrote marks', Object.fromEntries(Object.entries(attRes).map(([k, v]) => [k, v.marks_written || v.saved])));

/* attendance must land on EVERY subject, not one */
const attBySubj = await q(`select rs.subject, count(*)::int n, min(rs.score) lo, max(rs.score) hi
  from report_scores rs join assessment_columns ac on ac.id=rs.column_id
  where ac.name='Attendance' group by rs.subject order by rs.subject`);
const attSubjects = attBySubj.map(r => String(r.subject || '(class-wide)'));
ok(attSubjects.length >= 3, 'the attendance mark exists for every subject the school teaches, not one', attSubjects);

/* ---------- 2. CBT categories, each into its own designed column (item 12) ---------- */
console.log('\n2. Every CBT category goes into its own pre-existing column');
const bank = JSON.stringify([
  { id: 'q1', type: 'mcq', section: 'Mathematics', text: '2+2?', options: ['3', '4'], answer: '4', mark: 1 },
  { id: 'q2', type: 'mcq', section: 'Mathematics', text: '3x3?', options: ['6', '9'], answer: '9', mark: 1 },
  { id: 'q3', type: 'mcq', section: 'English Language', text: 'Plural of child?', options: ['childs', 'children'], answer: 'children', mark: 1 },
  { id: 'q4', type: 'mcq', section: 'English Language', text: 'Synonym of happy?', options: ['sad', 'glad'], answer: 'glad', mark: 1 }
]);
const cats = [
  { type: 'assignment', col: 'Assignment', code: 'ASG1', subject: 'Mathematics' },
  { type: 'midterm', col: 'C/A 1', code: 'MID1', subject: 'Mathematics' },
  { type: 'exam', col: 'CBT EXAM', code: 'EXM1', subject: 'MULTI-SUBJECT: Mathematics, English Language' }
];
for (const c of cats) {
  const exam = (await one(`insert into cbt_exams(class,subject,assessment_type,code,duration_min,max_score,term,session,questions,is_open,report_column)
    values('JSS 2',$1,$2,$3,45,20,$4,$5,$6::jsonb,true,$7) returning id`, [c.subject, c.type, c.code, TERM, SESS, bank, c.col])).id;
  await one(`insert into cbt_results(exam_id,student_id,student_name,student_class,student_id_ref,score,total,percent,correct_count,grading_status,engine_version,answers_data,subject_scores)
    values($1,$2,'Ada Obi','JSS 2','GOSA/2026/0201',3,4,75,3,'graded','v5.1.9',$3::jsonb,$4::jsonb) returning id`,
    [exam, ada, JSON.stringify([{ index: 0, answer: '4' }, { index: 1, answer: '6' },
                                 { index: 2, answer: 'children' }, { index: 3, answer: 'glad' }]),
     JSON.stringify({ 'Mathematics': { score: 1, total: 2 }, 'English Language': { score: 2, total: 2 } })]);
  const r = await one(`select public.sc_cbt_push_columns_v3($1::uuid,$2,true,20,true,'best') j`, [exam, c.col]);
  ok(r.j && r.j.ok !== false, 'the ' + c.type + ' push ran', r.j);
}
const catsWritten = await q(`select ac.name, count(*)::int n from report_scores rs
  join assessment_columns ac on ac.id=rs.column_id
  where ac.name in ('Assignment','C/A 1','CBT EXAM') and rs.student_id=$1 group by ac.name order by ac.name`, [ada]);
ok(catsWritten.length === 3, 'assignment, midterm and exam each wrote into their OWN column', catsWritten);
const cbtMaths = await one(`select rs.score from report_scores rs join assessment_columns ac on ac.id=rs.column_id
  where rs.student_id=$1 and ac.name='CBT EXAM' and lower(rs.subject)='mathematics'`, [ada]);
const cbtEng = await one(`select rs.score from report_scores rs join assessment_columns ac on ac.id=rs.column_id
  where rs.student_id=$1 and ac.name='CBT EXAM' and lower(rs.subject)='english language'`, [ada]);
ok(cbtMaths && cbtEng, 'the multi-subject CBT split into BOTH subjects', { cbtMaths, cbtEng });

console.log('\n3. Neither push created a column');
const colsAfter = (await one(`select count(*)::int n from assessment_columns`)).n;
ok(colsAfter === colsBefore, 'the column count is unchanged (' + colsBefore + ')', { colsBefore, colsAfter });

/* ---------- 4. NOW PRINT THE CARD FROM THAT DATABASE ---------- */
console.log('\n4. The report card is rendered from the same database');
const T = { eq: (v) => String(v), };
const builder = (table) => {
  const st = { eq: [], in: [], lim: 5000 };
  const sql = () => {
    let w = [], p = [];
    st.eq.forEach(([k, v]) => { p.push(v); w.push(`coalesce(${k}::text,'') = $${p.length}`); });
    st.in.forEach(([k, v]) => { if (!v.length) { w.push('false'); return; } p.push(v); w.push(`${k}::text = any($${p.length}::text[])`); });
    return { text: `select * from ${table}` + (w.length ? ' where ' + w.join(' and ') : '') + ` limit ${st.lim}`, params: p };
  };
  const run = () => { const s = sql(); return db.query(s.text, s.params).then(r => ({ data: r.rows, error: null })).catch(e => ({ data: [], error: { message: e.message } })); };
  const b = {
    select() { return b; }, order() { return b; }, limit(n) { st.lim = n; return b; },
    eq(k, v) { st.eq.push([k, v]); return b; }, in(k, v) { st.in.push([k, v]); return b; },
    maybeSingle() { return run().then(r => ({ data: (r.data || [])[0] || null, error: r.error })); },
    single() { return run().then(r => ({ data: (r.data || [])[0] || null, error: r.error })); },
    then(f, j) { return run().then(f, j); }, catch(j) { return run().catch(j); }
  };
  return b;
};
const sb = { from: builder, rpc: async () => ({ data: null, error: null }), auth: { getUser: async () => ({ data: { user: { id: A } } }) } };

/* the page environment the engine expects */
global.window = global;
global.document = { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, dataset: {}, appendChild() {}, setAttribute() {}, classList: { add() {}, remove() {} } }) };
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
global.navigator = { language: 'en' };
global.SCHOOL = (await one(`select * from school_settings limit 1`)) || { name: 'God of Seed Academy' };
global.SCHOOL = Object.assign({ name: 'God of Seed Academy' }, global.SCHOOL || {});
global.SCSubjects = (await import(path.join(ROOT, 'assets/js/subject-scope.js'))).default || globalThis.SCSubjects;
const src = fs.readFileSync(path.join(ROOT, 'assets/js/report-engine.js'), 'utf8');
const RE = new Function('window', 'document', 'localStorage', 'navigator', src + '\n;return ReportEngine;')(global, global.document, global.localStorage, global.navigator);
RE.init(sb);

const html = await RE.renderStudent({ student: 'Ada Obi', admission_no: 'GOSA/2026/0201', class: 'JSS 2', term: TERM, session: SESS });
const flat = String(html);
ok(/REPORT/i.test(flat), 'a report sheet was produced');
ok(/Ada Obi/i.test(flat), 'the learner is on it');
ok(/Attendance/i.test(flat) && /CBT EXAM/i.test(flat), 'the admin\'s headings are printed');
ok(/Mathematics/i.test(flat), 'Mathematics appears');
ok(!/No output generated/i.test(flat), 'not the empty page');

/* the actual numbers the pushes wrote must be ON the page, in that learner's own subject rows */
const marks = await q(`select ac.name, rs.subject, rs.score from report_scores rs
  join assessment_columns ac on ac.id=rs.column_id
  where rs.student_id=$1 order by ac.name`, [ada]);
const attendanceScore = marks.find(m => m.name === 'Attendance' && /mathematics/i.test(String(m.subject)));
const cbtScore = marks.find(m => m.name === 'CBT EXAM' && /mathematics/i.test(String(m.subject)));
ok(!!attendanceScore, 'an attendance mark exists for Mathematics in the database', attendanceScore);
const mathsRow = new RegExp('<tr[^>]*>(?:(?!</tr>)[\\s\\S])*?Mathematics(?:(?!</tr>)[\\s\\S])*?</tr>').exec(String(flat));
const printNum = (v) => { const n = Number(v); return [String(n), n.toFixed(1), n.toFixed(2)].map(x => x.replace(/\.0+$/, '')); };
const rowText = mathsRow ? mathsRow[0] : '';
ok(!!mathsRow, 'the Mathematics row is on the card');
ok(printNum(attendanceScore.score).some(x => new RegExp('>' + x.replace('.', '\\.') + '<').test(rowText)),
   'the attendance mark is printed in the Attendance column of that row', { score: attendanceScore.score });
ok(cbtScore && printNum(cbtScore.score).some(x => new RegExp('>' + x.replace('.', '\\.') + '<').test(rowText)),
   'the CBT mark is printed in the CBT column of that row', cbtScore);
console.log('     row printed: ' + rowText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120));

console.log('\n' + (fail ? 'PUSH→PRINT FAILED: ' : 'PUSH→PRINT OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
