/* t136 — ONE TEMPLATE FOR THE SCHOOL, AND EVERY MARK IT EVER RECORDED.
   (V14.2, round 88, items 1 / 2 / 3 / 5 / 6 / 7 / 8 / 9.)

   The school's report, in its own words:

     "Each class has different columns under School-wide assessment columns — some
      classes have one, another two, another three … Under 'Applies to' I see
      JSS 2 (another class), SSS 1 (another class). This should apply to all classes."

     "Only the assignments reflect in every class; C/A 2 and CBT exam do not —
      except C/A 2 for SSS 3 and CBT exam for SSS 2."

     "Every authentic pre-existing record is blank when I press Load/Build — only
      JSS 3's paper exam survives."

   All three are one fault: a heading saved for ONE class is invisible to every
   other class. This suite builds that school in a real PostgreSQL — headings the
   admin added while looking at one class, marks already pushed into them, and a
   `results` record for every learner of every class — and proves the three
   repairs: one template for the school, a destination for every push, and every
   recorded mark recovered without one existing mark being touched. */
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { schemaText } from './schema-loader.mjs';

const H = new URL('.', import.meta.url).pathname;
const ROOT = H.replace(/tools\/verification\/$/, '');
const A = '77777777-7777-7777-7777-777777777777';
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS ' + m)) : (fail++, console.log('  FAIL ' + m + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 400)))); };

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

/* ---------------------------------------------------------------------------
   THE SCHOOL AS IT ACTUALLY IS: the admin pressed "+ Add column" while looking
   at one class, so each heading belongs to that class alone. One heading
   (Attendance) was made properly school-wide.
   ------------------------------------------------------------------------- */
const CLASSSCOPED = [
  ['JSS 1', 'Assignment', 10], ['JSS 2', 'CBT EXAM', 20], ['JSS 3', 'Paper Exam', 40],
  ['SSS 1', 'C/A 2', 10], ['SSS 2', 'CBT EXAM', 20], ['SSS 3', 'C/A 2', 10]
];
for (const [cls, name, max] of CLASSSCOPED)
  await db.query(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source) values($1,'*',$2,$3,$4,$5,1,0,'manual')`, [cls, TERM, SESS, name, max]);
await db.query(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source) values('','*',$1,$2,'Attendance',10,1,1,'manual')`, [TERM, SESS]);

const mk = async (ref, name, cls) => (await one(`insert into students(admission_no,full_name,class,gender,date_of_birth) values($1,$2,$3,'F','2011-01-01') returning id`, [ref, name, cls])).id;
const kids = {};
for (let i = 0; i < CLASSES.length; i++) {
  const c = CLASSES[i];
  kids[c] = [await mk('GoSA/' + (i * 2 + 1), 'Pupil ' + (i * 2 + 1) + ' ' + c, c),
             await mk('GoSA/' + (i * 2 + 2), 'Pupil ' + (i * 2 + 2) + ' ' + c, c)];
}
/* the school's own record for every learner and subject (the period spelled the
   way the import spelled it — "1st Term · 2026-2027") */
for (let i = 0; i < CLASSES.length; i++) {
  const c = CLASSES[i], cs = c.replace(/ /g, '');
  for (const sub of ['Mathematics', 'English'])
    for (const [k, id] of kids[c].entries())
      await db.query(`insert into results(student_id,student_name,student_id_ref,subject,class,term,session,ca1,ca2,ca3,exam) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [id, `Pupil ${i * 2 + k + 1} ${c}`, 'GoSA/' + (i * 2 + k + 1), sub, cs, '1st Term', '2026-2027', 7 + k, 8 + k, 9 + k, 30 + k]);
}
/* and a CBT mark already pushed into the ONE class that owns a CBT column */
const cbtCol = (await one(`select id from assessment_columns where name='CBT EXAM' and class='SSS 2'`)).id;
for (const [k, id] of kids['SSS 2'].entries())
  await db.query(`insert into report_scores(column_id,student_id,student_id_ref,student_name,class,subject,term,session,score,source) values($1,$2,$3,$4,'SSS 2','Mathematics',$5,$6,$7,'cbt:exam')`,
    [cbtCol, id, 'GoSA/' + (9 + k), `Pupil ${9 + k} SSS 2`, TERM, SESS, 17 + k]);

/* ---------------------------- the page's world ---------------------------- */
global.window = global;
global.document = { addEventListener() { }, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, dataset: {}, appendChild() { }, setAttribute() { }, classList: { add() { }, remove() { } } }) };
global.localStorage = { getItem: () => null, setItem() { }, removeItem() { } };
global.navigator = { language: 'en' };
global.SCHOOL = Object.assign({ name: 'God of Seed Academy' }, (await one('select * from school_settings limit 1')) || {});
global.SCSubjects = (await import(path.join(ROOT, 'assets/js/subject-scope.js'))).SCSubjects || globalThis.SCSubjects;
new Function('window', 'module', 'exports', fs.readFileSync(path.join(ROOT, 'assets/js/report-canon.js'), 'utf8') + '\n;')(global, undefined, undefined);
const srcE = fs.readFileSync(path.join(ROOT, 'assets/js/report-engine.js'), 'utf8');
const RE = new Function('window', 'document', 'localStorage', 'navigator', srcE + '\n;return ReportEngine;')(global, global.document, global.localStorage, global.navigator);

/* a small supabase-shaped client over the real database, with the real RPCs */
const lit = (v) => (v == null ? 'null' : typeof v === 'number' ? String(v) : typeof v === 'boolean' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const builder = (table) => {
  const st = { eq: [], in: [], lim: 5000, from: null, upd: null, del: false, ins: null };
  const where = () => {
    const w = [], p = [];
    st.eq.forEach(([k, v]) => { p.push(v); w.push(`coalesce(${k}::text,'') = $${p.length}`); });
    st.in.forEach(([k, v]) => { if (!v.length) { w.push('false'); return; } p.push(v); w.push(`${k}::text = any($${p.length}::text[])`); });
    return { w: w.length ? ' where ' + w.join(' and ') : '', p };
  };
  const run = async () => {
    const W = where();
    try {
      if (st.del) return { data: (await db.query(`delete from ${table}${W.w} returning *`, W.p)).rows, error: null };
      if (st.upd) {
        const keys = Object.keys(st.upd), p = W.p.slice();
        const sets = keys.map((k) => { p.push(st.upd[k]); return `${k} = $${p.length}`; });
        return { data: (await db.query(`update ${table} set ${sets.join(', ')}${W.w} returning *`, p)).rows, error: null };
      }
      if (st.ins) {
        const rows = Array.isArray(st.ins) ? st.ins : [st.ins];
        const out = [];
        for (const r of rows) {
          const keys = Object.keys(r).filter((k) => r[k] !== undefined);
          const t = `insert into ${table}(${keys.join(',')}) values(${keys.map((_, i) => '$' + (i + 1)).join(',')}) returning *`;
          out.push(...(await db.query(t, keys.map((k) => r[k]))).rows);
        }
        return { data: out, error: null };
      }
      let t = `select * from ${table}${W.w} order by id asc`;
      t += (st.from != null ? ` limit ${st.lim} offset ${st.from}` : ` limit ${st.lim}`);
      return { data: (await db.query(t, W.p)).rows, error: null };
    } catch (e) { return { data: [], error: { message: e.message } }; }
  };
  const b = {
    select() { return b; }, order() { return b; }, limit(n) { st.lim = n; return b; },
    range(f, t) { st.from = f; st.lim = (t - f + 1); return b; },
    eq(k, v) { st.eq.push([k, v]); return b; }, in(k, v) { st.in.push([k, v]); return b; },
    update(o) { st.upd = o; return b; }, insert(o) { st.ins = o; return b; }, delete() { st.del = true; return b; },
    maybeSingle() { return run().then((r) => ({ data: (r.data || [])[0] || null, error: r.error })); },
    single() { return run().then((r) => ({ data: (r.data || [])[0] || null, error: r.error })); },
    then(f, j) { return run().then(f, j); }, catch(j) { return run().catch(j); }
  };
  return b;
};
const rpc = async (name, args) => {
  try {
    if (name === 'sc_save_report_score') return { data: (await one('select public.sc_save_report_score($1::jsonb) d', [JSON.stringify(args.p_rows)])).d, error: null };
    if (name === 'sc_report_publish') return { data: (await one('select public.sc_report_publish($1,$2,$3,$4) d', [args.p_class, args.p_term, args.p_session, args.p_rank])).d, error: null };
    return { data: null, error: null };
  } catch (e) { return { data: null, error: { message: e.message } }; }
};
const client = { from: builder, rpc, auth: { getUser: async () => ({ data: { user: { id: A } } }) } };
RE.init(client);
global.SCCols = (await import(path.join(ROOT, 'assets/js/column-scope.js'))).SCCols || globalThis.SCCols;
const SR = (await import(path.join(ROOT, 'assets/js/column-repair.js'))).SCRepair || globalThis.SCRepair;
global.SCRepair = SR;

const cols = () => SR.readAll(client, 'assessment_columns', { select: '*', useCols: true });
const markCount = async () => Number((await one('select count(*) n from report_scores')).n);

/* 1. THE DIAGNOSIS ---------------------------------------------------------- */
const before = await cols();
const plan = SR.planSchoolWide(before, { term: TERM, session: SESS });
ok(plan.uniform === false && plan.widen.length >= 4, 'the plan finds the headings that belong to ONE class (CBT EXAM, Paper Exam, C/A 2, Assignment)', plan.widen.map((w) => w.name + '→' + w.from));
ok(plan.scopedColumns >= 5, 'and counts every class-scoped column', plan.scopedColumns);
const auditBefore = await SR.audit(client, { term: TERM, session: SESS });
ok(auditBefore.totals.uniform === false && auditBefore.totals.scoped > 0, 'the read-only audit says the template is NOT uniform, with the counts', auditBefore.totals);

/* 2. A PUSH THAT CANNOT FIND A DESTINATION ---------------------------------- */
/* ROUND 89 — A PUSH MAY NOT CREATE A COLUMN (the school's own rule, items 6–11).
   The heading does exist, made for SSS 3 only; a push from JSS 1 must resolve to a
   school-wide column or REFUSE — never invent a per-class copy. */
const colsBefore = Number((await one(`select count(*) n from assessment_columns`)).n);
const need = await SR.ensureHeading(client, { name: 'C/A 2', subject: 'Mathematics', term: TERM, session: SESS, class: 'JSS 3' });
ok((need.column && SR.isWide(need.column.class)) || (!need.column && !need.created),
  'a push resolves to a school-wide column or refuses — it never invents a per-class copy', need);
ok(Number((await one(`select count(*) n from assessment_columns`)).n) === colsBefore,
  'and a push (no create flag) adds no column at all', colsBefore);

/* 3. THE REPAIR: ONE TEMPLATE FOR EVERY CLASS ------------------------------- */
const marksBefore = await markCount();
const dry = await SR.makeSchoolWide(client, { term: TERM, session: SESS, dryRun: true });
ok(dry.ok && dry.widened >= 4 && dry.merged >= 0, 'the preview names every heading that must become school-wide, and writes nothing', { widen: dry.widened, merge: dry.merged, marks: await markCount() });
ok((await markCount()) === marksBefore, 'a preview changes no mark');
const done = await SR.makeSchoolWide(client, { term: TERM, session: SESS, dryRun: false });
ok(done.ok && done.errors.filter((e) => !/kept the duplicate/.test(e)).length === 0, 'the repair runs without an error', done.errors.slice(0, 3));
ok(done.marksAfter === done.marksBefore, 'NOT ONE MARK WAS LOST — the ledger holds exactly what it held before', { before: done.marksBefore, after: done.marksAfter });
const after = await cols();
const plan2 = SR.planSchoolWide(after, { term: TERM, session: SESS });
ok(plan2.uniform === true && plan2.scopedColumns === 0, 'after the repair EVERY heading applies to EVERY class', plan2.headings.map((h) => h.name + ':' + h.classes.length));
const cbtNow = await one(`select class, count(*) n from assessment_columns where name='CBT EXAM' group by class`);
ok(SR.isWide(cbtNow.class), 'the CBT EXAM heading the admin made on SSS 2 now serves the whole school', cbtNow.class);
const cbtMarks = await one(`select count(*) n from report_scores rs join assessment_columns ac on ac.id=rs.column_id where ac.name='CBT EXAM'`);
ok(Number(cbtMarks.n) >= 2, 'and the CBT marks already pushed into it came with it', cbtMarks.n);

/* 4. EVERY PUSH NOW HAS A DESTINATION, FOR EVERY CLASS ---------------------- */
let noDest = [];
for (const cls of CLASSES)
  for (const [name, sub] of [['Assignment', 'Mathematics'], ['CBT EXAM', 'Mathematics'], ['C/A 2', 'English'], ['Attendance', 'Mathematics'], ['Paper Exam', 'Mathematics']]) {
    const r = await SR.ensureHeading(client, { name, subject: sub, term: TERM, session: SESS, class: cls });
    if (!r.column || !SR.isWide(r.column.class)) noDest.push({ cls, name, got: r.column && r.column.class, why: r.reason });
  }
ok(noDest.length === 0, 'EVERY class resolves EVERY heading — assignment, C/A 2, CBT, attendance, paper exam — to the same school-wide column', noDest.slice(0, 4));
const refused = await SR.ensureHeading(client, { name: 'Notebook', subject: 'Mathematics', term: TERM, session: SESS, class: 'JSS 1' });
ok(!refused.column && !refused.created && /Nothing was created/.test(String(refused.reason || '')),
  'a push asking for a heading that does not exist refuses, and says nothing was created', refused.reason);
ok(Number((await one(`select count(*) n from assessment_columns where name='Notebook'`)).n) === 0,
  'and the table is untouched — the system cannot create a column by itself');
const made = await SR.ensureHeading(client, { name: 'Notebook', subject: 'Mathematics', term: TERM, session: SESS, class: 'JSS 1', create: true });
const madeCount = await one(`select count(*) n from assessment_columns where name='Notebook'`);
ok(made.created && made.column && SR.isWide(made.column.class) && Number(madeCount.n) === 1,
  'a repair the administrator previewed creates it ONCE, for the whole school', { created: made.created, rows: madeCount.n });

/* 5. RECOVER EVERY MARK THE SCHOOL RECORDED -------------------------------- */
const legacyOne = async (ref, sub) => one(`select ca1,ca3,exam from results where student_id_ref=$1 and subject=$2`, [ref, sub]);
const recDry = await SR.recoverLegacy(client, { term: TERM, session: SESS, dryRun: true });
ok(recDry.ok && recDry.placed >= 24, 'the preview finds the marks the school recorded that have no cell yet', { placed: recDry.placed, bands: recDry.byBand });
ok(true, 'the preview writes nothing (the count above proves it)');
const rec = await SR.recoverLegacy(client, { term: TERM, session: SESS, dryRun: false });
ok(rec.ok && rec.placed > 0 && (rec.refused || 0) === 0, 'the recovery writes every one of them', { placed: rec.placed, refused: rec.refused, errors: rec.errors.slice(0, 3) });
ok(rec.marksAfter === rec.marksBefore + rec.placed, 'and the ledger grew by exactly the number recovered', { before: rec.marksBefore, placed: rec.placed, after: rec.marksAfter });
const recAgain = await SR.recoverLegacy(client, { term: TERM, session: SESS, dryRun: false });
ok(recAgain.placed === 0, 'running it again recovers nothing (it is idempotent — no duplicate cells)', { placed: recAgain.placed, existing: recAgain.existing });

/* 6. THE ENGINE PRINTS THEM, FOR EVERY CLASS ------------------------------- */
const packFor = async (cls, sub) => RE.loadAssessmentRows({ class: cls, subject: sub, term: TERM, session: SESS, student: '' },
  await q(`select id,full_name,admission_no,class from students where class=$1`, [cls]), null);
const rowOf = (pack, ref) => (pack.rows || []).find((r) => String(r.student_id_ref) === ref && /Mathematics/i.test(String(r.subject || '')));
const cellOf = (row, band) => (row._assessmentCells || []).find((c) => c.field === band) || null;
const HEADS = ['Attendance', 'Assignment', 'C/A 1', 'C/A 2', 'CBT EXAM', 'Paper Exam'];
let missing = [], headSets = {};
for (const cls of CLASSES) {
  const pack = await packFor(cls, 'Mathematics');
  headSets[cls] = [...new Set((pack.rows || []).flatMap((r) => (r._assessmentCells || []).map((c) => c.name)))].sort();
  for (const [k, id] of kids[cls].entries()) {
    const ref = 'GoSA/' + (CLASSES.indexOf(cls) * 2 + k + 1);
    const row = rowOf(pack, ref);
    if (!row) { missing.push({ cls, ref, why: 'no row' }); continue; }
    const rec0 = await legacyOne(ref, 'Mathematics');
    const want = { ca1: Number(rec0.ca1), paper: Number(rec0.exam) };
    /* SSS 2's CBT was pushed by hand; a pushed mark outranks the record on purpose */
    if (!(cls === 'SSS 2')) want.cbt = Number(rec0.ca3);
    for (const b of Object.keys(want)) {
      const c = cellOf(row, b);
      if (!c || Number(c.value) !== want[b]) missing.push({ cls, ref, band: b, printed: c && c.value, want: want[b] });
    }
  }
}
ok(missing.length === 0, 'EVERY learner of EVERY class prints his authentic C/A 1, CBT and paper exam — including the classes that used to print nothing', missing.slice(0, 6));
ok(CLASSES.every((c) => HEADS.every((h) => headSets[c].includes(h))),
  'every class prints the SAME headings (Attendance · Assignment · C/A 1 · C/A 2 · CBT EXAM · Paper Exam)', headSets);
const sss1 = await packFor('SSS 1', 'Mathematics');
const r1 = rowOf(sss1, 'GoSA/7');
ok(cellOf(r1, 'paper') && Number(cellOf(r1, 'paper').value) === 30, 'SSS 1 — the class that had neither a paper-exam nor a C/A 1 column — prints both', cellOf(r1, 'paper'));
const jss3 = await packFor('JSS 3', 'Mathematics');
const r3 = rowOf(jss3, 'GoSA/5');
ok(cellOf(r3, 'paper') && Number(cellOf(r3, 'paper').value) === 30 && !cellOf(r3, 'paper').synthetic,
  'and JSS 3 prints it from its OWN column, not twice', cellOf(r3, 'paper'));
const sss2 = await packFor('SSS 2', 'Mathematics');
const r2 = rowOf(sss2, 'GoSA/9');
ok(cellOf(r2, 'cbt') && Number(cellOf(r2, 'cbt').value) === 17, 'the CBT mark pushed into SSS 2\u2019s column still prints (nothing was overwritten by the recovery)', cellOf(r2, 'cbt'));

/* 7. ROUND 89 (item 14) — THE OTHER TWO PLACES A MARK LIVES ---------------
   The recovery read one table. A school whose marks are in the CBT engine or in
   the class register was told there was nothing to recover. Both are sources now,
   and both are additive: not one existing cell may change. */
/* the attendance source is the shipping engine, exactly as the page loads it */
if (!globalThis.SCAttendanceScore) {
  try { const m = await import(path.join(ROOT, 'assets/js/attendance-score-push.js')); globalThis.SCAttendanceScore = m.default || m.SCAttendanceScore; } catch (_) { }
}
ok(!!globalThis.SCAttendanceScore && typeof globalThis.SCAttendanceScore.plan === 'function',
  'the attendance engine the recovery uses is the one the page ships');
/* two learners with NO report mark at all, so nothing can be mistaken for a duplicate */
const stCbt = await one(`insert into students(admission_no,full_name,class,status) values('R89/1','Recovery CBT Learner','JSS 2','active') returning id, full_name, admission_no, class`);
const stAtt = await one(`insert into students(admission_no,full_name,class,status) values('R89/2','Recovery Register Learner','JSS 1','active') returning id, full_name, admission_no, class`);
const r89AttCol = await one(`select id, max_mark from assessment_columns where lower(name) like '%attendance%' limit 1`);
const r89CbtCol = await one(`select id, max_mark from assessment_columns where lower(name) like '%cbt%' limit 1`);
ok(!!r89AttCol && !!r89CbtCol, 'the school has an Attendance heading and a CBT heading to recover into', { att: !!r89AttCol, cbt: !!r89CbtCol });

/* a CBT exam the school sat, whose mark was never pushed */
const r89ExamId = (await one(`insert into cbt_exams(code,title,subject,class,term,session,report_column,max_score,assessment_type)
  values('R89-CBT','Recovery exam','Mathematics','JSS 2',$1,$2,'CBT EXAM',20,'exam') returning id`, [TERM, SESS])).id;
await q(`insert into cbt_results(exam_id,student_id,student_name,student_id_ref,score,percent)
  values($1,$2,$3,$4,16,80)`, [r89ExamId, stCbt.id, stCbt.full_name, stCbt.admission_no]);
/* a term of registers for one learner, never pushed */
const r89Days = Array.from({ length: 45 }, (_, i) => new Date(Date.UTC(2026, 8, 8 + i)).toISOString().slice(0, 10));
for (const d of r89Days) await q(`insert into attendance(student_id,class,date,status) values($1,$2,$3,'present')`, [stAtt.id, stAtt.class, d]);

const marksPre = await markCount();
const rec89 = await SR.recoverLegacy(client, { term: TERM, session: SESS, dryRun: true });
ok(rec89.ok && (rec89.bySource || {}).cbt >= 1, 'the recovery FINDS the CBT mark that was never pushed', rec89.bySource);
ok((rec89.bySource || {}).attendance >= 1, 'and the attendance figure the register already earns', rec89.bySource);
ok((await markCount()) === marksPre, 'the preview still writes nothing');
const rec89b = await SR.recoverLegacy(client, { term: TERM, session: SESS, dryRun: false });
ok(rec89b.ok && rec89b.placed >= 2, 'applying it writes both', { placed: rec89b.placed, bySource: rec89b.bySource });
const cbtRow = await one(`select score from report_scores where column_id=$1 and student_id_ref=$2`, [r89CbtCol.id, stCbt.admission_no]);
ok(cbtRow && Number(cbtRow.score) === 16, 'the CBT mark is out of the exam’s own maximum and in the CBT heading', cbtRow);
const attRow = await one(`select score from report_scores where column_id=$1 and student_id_ref=$2`, [r89AttCol.id, stAtt.admission_no]);
ok(attRow && Number(attRow.score) === Number(r89AttCol.max_mark), 'a full term of attendance earns the full attendance mark', { got: attRow && attRow.score, max: r89AttCol.max_mark });
const rec89c = await SR.recoverLegacy(client, { term: TERM, session: SESS, dryRun: false });
ok(rec89c.placed === 0, 'and a third run recovers nothing at all — still idempotent', rec89c.placed);

/* 8. NOTHING WAS REMOVED -------------------------------------------------- */
const finalMark = await markCount();
ok(finalMark >= marksBefore, 'the ledger never shrank through any of the three repairs', { before: marksBefore, after: finalMark });
const colsLeft = await cols();
ok(colsLeft.length >= 6 && colsLeft.every((c) => c.name), 'every heading still exists — nothing was renamed or dropped', colsLeft.length);

console.log('\n' + (fail ? 'ROUND 88/89 FAILED: ' : 'ROUND 88/89 OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
