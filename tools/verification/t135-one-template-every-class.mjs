/* t135 — ONE TEMPLATE, EVERY CLASS, AND EVERY MARK THE SCHOOL EVER RECORDED.
   (V14.1, round 87, items 1 / 6 / 7.)

   The school's last two reports, and what each one really was:

     "Each class has a different set of columns under School-wide assessment
      columns — one class has one, another two, another three."

        The template was read with ONE request ordered by `position` (0 for nearly
        every column) and capped at 4,000 rows. A school with several classes ×
        subjects × headings × terms is past that: PostgREST returned an ARBITRARY
        prefix, so every page saw a different subset of the school's own columns.
        The same ceiling sat on the push lookup (2,000) and on the audits (5,000).

     "The paper exam and C/A 1 of other classes are not reflecting; only JSS 3's
      paper exam."

        A class that has no heading for a band at all had no CELL to fill, so the
        mark the school recorded in `results` was never drawn — however many times
        Load/Build was pressed.

   This suite builds that exact school in a real PostgreSQL: 4,500 columns of a
   previous session (so the old ceiling truncated), six classes each with a
   DIFFERENT subset of this period's headings, and a full pre-existing record for
   every learner and subject. It then proves:

     1. the template is read WHOLE, past the old ceiling;
     2. every class prints the same headings, and every authentic mark appears
        under the heading it belongs to — including bands this class has no column
        for;
     3. those recovered marks are labelled as coming from the school's record;
     4. the one-click repair makes every class's own column set identical, and
        touches no mark. */
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { schemaText } from './schema-loader.mjs';

const H = new URL('.', import.meta.url).pathname;
const ROOT = H.replace(/tools\/verification\/$/, '');
const A = '66666666-6666-6666-6666-666666666666';
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS ' + m)) : (fail++, console.log('  FAIL ' + m + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 320)))); };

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
const CLASSES = ['JSS 1', 'JSS 2', 'JSS 3', 'SSS 1', 'SSS 2', 'SSS 3'];
for (const c of CLASSES) await db.query(`insert into classes(name) values($1) on conflict do nothing`, [c]);
await db.exec(`insert into subjects(name,level,department) values('Mathematics','',''),('English','','') on conflict do nothing`);

/* 4,500 columns of a PREVIOUS session — the old ceiling (4,000) truncated here */
await db.exec(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source)
  select 'OLD '||g,'*','Second Term','2024/2025','Legacy Heading '||g,10,1,0,'manual' from generate_series(1,4500) g`);
ok(Number((await one('select count(*) n from assessment_columns')).n) === 4500, 'the template table is bigger than the old 4,000-row ceiling');

/* this period: every class has a DIFFERENT subset — the school's exact complaint */
const GIVE = {
  'JSS 1': [['Assignment', 10], ['C/A 2', 10]],
  'JSS 2': [['Assignment', 10], ['Attendance', 5], ['CBT EXAM', 20]],
  'JSS 3': [['Assignment', 10], ['C/A 2', 10], ['CBT EXAM', 20], ['Paper Exam', 40]],
  'SSS 1': [['Assignment', 10]],
  'SSS 2': [['C/A 2', 10], ['CBT EXAM', 20]],
  'SSS 3': [['C/A 2', 10]]
};
for (const cls of CLASSES) {
  let pos = 0;
  for (const [n, m] of GIVE[cls])
    await db.query(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source) values($1,'*',$2,$3,$4,$5,1,$6,'manual')`, [cls, TERM, SESS, n, m, pos++]);
}
/* and the school's own record, for every learner, every subject, every class */
const mk = async (ref, name, cls) => (await one(`insert into students(admission_no,full_name,class,gender,date_of_birth) values($1,$2,$3,'F','2011-01-01') returning id`, [ref, name, cls])).id;
const kids = {};
for (let i = 0; i < CLASSES.length; i++) { const c = CLASSES[i]; kids[c] = [await mk('GoSA/' + (i*2+1), 'Pupil ' + (i*2+1) + ' ' + c, c), await mk('GoSA/' + (i*2+2), 'Pupil ' + (i*2+2) + ' ' + c, c)]; }
for (let i = 0; i < CLASSES.length; i++) {
  const c = CLASSES[i], cs = c.replace(/ /g, '');
  for (const [j, sub] of ['Mathematics', 'English'].entries())
    for (const [k, id] of kids[c].entries())
      await db.query(`insert into results(student_id,student_name,student_id_ref,subject,class,term,session,ca1,ca2,ca3,exam) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [id, `Pupil ${i*2+k+1} ${c}`, 'GoSA/' + (i*2+k+1), sub, cs, '1st Term', '2026-2027', 7+j+k, 8+j+k, 9+j+k, 30+j*5+k]);
}

/* --- the engine on that database --- */
global.window = global;
global.document = { addEventListener(){}, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style:{}, dataset:{}, appendChild(){}, setAttribute(){}, classList:{ add(){}, remove(){} } }) };
global.localStorage = { getItem: () => null, setItem(){}, removeItem(){} };
global.navigator = { language: 'en' };
global.SCHOOL = Object.assign({ name: 'God of Seed Academy' }, (await one('select * from school_settings limit 1')) || {});
global.SCSubjects = (await import(path.join(ROOT, 'assets/js/subject-scope.js'))).SCSubjects || globalThis.SCSubjects;
new Function('window','module','exports', fs.readFileSync(path.join(ROOT,'assets/js/report-canon.js'),'utf8') + '\n;')(global, undefined, undefined);
const srcE = fs.readFileSync(path.join(ROOT, 'assets/js/report-engine.js'), 'utf8');
const RE = new Function('window','document','localStorage','navigator', srcE + '\n;return ReportEngine;')(global, global.document, global.localStorage, global.navigator);

const builder = (table) => {
  const st = { eq: [], in: [], lim: 5000, from: null };
  const sql = () => {
    let w = [], p = [];
    st.eq.forEach(([k, v]) => { p.push(v); w.push(`coalesce(${k}::text,'') = $${p.length}`); });
    st.in.forEach(([k, v]) => { if (!v.length) { w.push('false'); return; } p.push(v); w.push(`${k}::text = any($${p.length}::text[])`); });
    let t = `select * from ${table}` + (w.length ? ' where ' + w.join(' and ') : '') + ' order by id asc';
    t += (st.from != null ? ` limit ${st.lim} offset ${st.from}` : ` limit ${st.lim}`);
    return { text: t, params: p };
  };
  const run = () => { const s2 = sql(); return db.query(s2.text, s2.params).then(r => ({ data: r.rows, error: null })).catch(e => ({ data: [], error: { message: e.message } })); };
  const b = { select(){ return b; }, order(){ return b; }, limit(n){ st.lim = n; return b; },
    range(f, t){ st.from = f; st.lim = (t - f + 1); return b; },
    eq(k, v){ st.eq.push([k, v]); return b; }, in(k, v){ st.in.push([k, v]); return b; },
    maybeSingle(){ return run().then(r => ({ data: (r.data || [])[0] || null, error: r.error })); },
    single(){ return run().then(r => ({ data: (r.data || [])[0] || null, error: r.error })); },
    then(f, j){ return run().then(f, j); }, catch(j){ return run().catch(j); } };
  return b;
};
RE.init({ from: builder, rpc: async () => ({ data: null, error: null }), auth: { getUser: async () => ({ data: { user: { id: A } } }) } });

/* 1. the template is read WHOLE */
const all = await RE._readPaged('assessment_columns', { select: '*', page: 1000, cap: 200000, order: 'id' });
ok(all.length >= 4500, 'the template reader returns EVERY column (4,500+ rows), not an arbitrary 4,000-row prefix', all.length);
const ids = all.map(r => String(r.id));
ok(new Set(ids).size === ids.length, 'and no column twice');

/* 2. every class prints the same headings, with the school's marks under them */
const strip = x => String(x).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const packFor = async (cls, sub) => {
  const st = (await q(`select id,full_name,admission_no,class from students where class=$1`, [cls]));
  return RE.loadAssessmentRows({ class: cls, subject: sub, term: TERM, session: SESS, student: '' }, st, null);
};
const headsOf = (pack) => {
  const set = new Set();
  (pack.rows || []).forEach(r => (r._assessmentCells || []).forEach(c => set.add(c.name)));
  return [...set].sort();
};
const REF = ['Assignment', 'Attendance', 'C/A 1', 'C/A 2', 'CBT EXAM', 'Paper Exam'];
const perClass = {};
for (const cls of CLASSES) perClass[cls] = headsOf(await packFor(cls, 'Mathematics'));
const sameSet = CLASSES.every(c => perClass[c].length === perClass['JSS 3'].length && perClass[c].every((h, i) => h === perClass['JSS 3'][i]));
console.log('  headings per class →', JSON.stringify(perClass['JSS 1']));
ok(sameSet, 'EVERY class prints the same headings, whatever columns that class owns', perClass);
ok(REF.every(h => perClass['JSS 1'].includes(h)), 'including Paper Exam, C/A 1, C/A 2 and CBT for a class that owns none of them', perClass['JSS 1']);

/* the marks themselves: the school's own CA 1 = 7 and paper exam = 30 for pupil 1 */
const pack1 = await packFor('JSS 1', 'Mathematics');
const row1 = (pack1.rows || []).find(r => String(r.student_id_ref) === 'GoSA/1' && /Mathematics/i.test(String(r.subject || '')));
const cellOf = (row, band) => (row._assessmentCells || []).find(c => c.field === band) || null;
const ca1 = cellOf(row1, 'ca1'), paper = cellOf(row1, 'paper'), ca2 = cellOf(row1, 'ca2');
ok(ca1 && Number(ca1.value) === 7, 'C/A 1 prints the school\'s own mark (7) for a class with no C/A 1 column', ca1);
ok(paper && Number(paper.value) === 30, 'and Paper Exam prints 30 for a class with no Paper Exam column', paper);
ok(ca1 && ca1.fromLegacy && paper && paper.fromLegacy, 'both are labelled as coming from the school\'s record, never as a pushed mark', { ca1: ca1 && ca1.synthetic, paper: paper && paper.synthetic });
ok(ca2 && Number(ca2.value) === 8 && !ca2.synthetic, 'and a band this class DOES own prints in its OWN column, filled from the record', ca2);
const jss2 = await packFor('JSS 2', 'Mathematics');
const row2 = (jss2.rows || []).find(r => String(r.student_id_ref) === 'GoSA/3' && /Mathematics/i.test(String(r.subject || '')));
ok(cellOf(row2, 'ca2') && Number(cellOf(row2, 'ca2').value) === 8, 'a class with no C/A 2 column still prints the recorded C/A 2', cellOf(row2, 'ca2'));
const jss3 = await packFor('JSS 3', 'Mathematics');
const row3 = (jss3.rows || []).find(r => String(r.student_id_ref) === 'GoSA/5' && /Mathematics/i.test(String(r.subject || '')));
ok(cellOf(row3, 'paper') && !cellOf(row3, 'paper').synthetic, 'the class that owns Paper Exam prints it from its own column (not doubled)', cellOf(row3, 'paper'));

/* every learner of every class carries all six headings and his own authentic total */
let missingMarks = [];
for (const cls of CLASSES) {
  const p = await packFor(cls, 'Mathematics');
  (p.rows || []).filter(r => /Mathematics/i.test(String(r.subject || ''))).forEach(r => {
    const want = { ca1: 7, ca2: 8, cbt: 9, paper: 30 };
    if (String(r.student_id_ref) === 'GoSA/' + (CLASSES.indexOf(cls) * 2 + 2)) Object.assign(want, { ca1: 8, ca2: 9, cbt: 10, paper: 31 });
    Object.keys(want).forEach(b => {
      const c = cellOf(r, b);
      if (!c || Number(c.value) !== want[b]) missingMarks.push({ cls, ref: r.student_id_ref, band: b, printed: c && c.value, want: want[b] });
    });
  });
}
ok(missingMarks.length === 0, 'EVERY learner of EVERY class prints his authentic CA 1 / CA 2 / CBT / paper exam', missingMarks.slice(0, 5));

/* 3. the repair: one template for the whole school, and it touches no mark */
const SCP = (await import(path.join(ROOT, 'assets/js/column-scope.js'))).SCCols || globalThis.SCCols;
global.SCCols = SCP;
const colsNow = await RE._readPaged('assessment_columns', { select: '*', page: 1000, order: 'id' });
const plan = SCP.planUniformHeadings(colsNow, { class: 'JSS 1', term: TERM, session: SESS, classes: CLASSES,
  ensure: [{ name: 'C/A 1', max_mark: 10 }] });
ok(plan.headings.length >= 6 && plan.headings.some(h => /C\/A 1/.test(h.name)), 'the plan takes the union of every heading of the period — including one only the school\'s record holds', plan.headings.map(h => h.name));
ok(plan.missing.length > 0, 'and names the (class × heading) pairs that are missing', plan.missing.length);
const scoresBefore = await q(`select count(*) n from report_scores`);
for (const m of plan.missing)
  await db.query(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source) values($1,$2,$3,$4,$5,$6,1,$7,'manual')`,
    [m.class, m.subject, m.term || TERM, m.session || SESS, m.name, m.max_mark == null ? 10 : Number(m.max_mark), Number(m.position || 0)]);
const colsAfter = await RE._readPaged('assessment_columns', { select: '*', page: 1000, order: 'id' });
const plan2 = SCP.planUniformHeadings(colsAfter, { class: 'JSS 1', term: TERM, session: SESS, classes: CLASSES,
  ensure: [{ name: 'C/A 1', max_mark: 10 }] });
ok(plan2.uniform === true && plan2.missing.length === 0, 'after the repair EVERY class carries the same headings', plan2.perClass);
ok(Number((await one('select count(*) n from report_scores')).n) === Number(scoresBefore[0].n), 'and not one mark was touched');
const packAfter = await packFor('JSS 1', 'Mathematics');
const rowAfter = (packAfter.rows || []).find(r => String(r.student_id_ref) === 'GoSA/1' && /Mathematics/i.test(String(r.subject || '')));
ok(cellOf(rowAfter, 'paper') && Number(cellOf(rowAfter, 'paper').value) === 30, 'and the marks still print after the template grows', cellOf(rowAfter, 'paper'));

console.log('\n' + (fail ? 'ROUND 87 FAILED: ' : 'ROUND 87 OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
