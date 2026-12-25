/* t134 — EVERY CLASS, EVERY HEADING, EVERY PUSH. (V14.0, round 86.)

   The school's four remaining reports, and what each one actually was:

     1. "Only the pre-existing PAPER EXAM for JSS 3 reflects. Paper exam and
         CA 1 for other classes do not."
        The legacy record was read with ONE unordered request capped at 30,000
        rows, so the sheet got an arbitrary slice of it; and the band a heading
        belongs to was decided by regexes with a LAST-RESORT fallback that handed
        an unrecognised heading ("Attendance") the first unused band ("ca1"), so
        the authentic C/A 1 mark printed under Attendance and C/A 1 printed a dash.

     2. / 3. "After the push only ASSIGNMENT reflects; C/A 2 and CBT do not
         (except C/A 2 for SSS 3 and CBT for SSS 2)."
        Both SQL resolvers and the client's own column lookup either took the
        first column of a heading regardless of class, or refused to consider a
        column designed school-wide (class '*') at all — so the mark landed where
        one class could see it, or nowhere.

     5. "CBT EXAM, Paper Exam, C/A 2, Attendance are no longer on the school-wide
         columns list."
        The admin panel rendered the GRID's narrowed list, from which round 84
        had (correctly) removed another class's columns — so the school's own
        headings looked deleted.

   This suite writes a whole school into a real PostgreSQL — six classes, a
   school-wide template, and the leftover per-class containers the old pushes
   really left behind — pushes every purpose through the real RPC for every
   class, and then renders the REAL report card and asserts every mark appears
   under the heading it belongs to, for every class. */
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { schemaText } from './schema-loader.mjs';

const H = new URL('.', import.meta.url).pathname;
const ROOT = H.replace(/tools\/verification\/$/, '');
const A = '55555555-5555-5555-5555-555555555555';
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
const HEADS = [['Attendance', 5], ['Assignment', 10], ['C/A 1', 10], ['C/A 2', 10], ['CBT EXAM', 20], ['Paper Exam', 40]];

/* the school-wide template the admin designed (class '*') */
let pos = 0;
for (const [n, m] of HEADS)
  await db.query(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source) values('*','*',$1,$2,$3,$4,1,$5,'manual')`, [TERM, SESS, n, m, pos++]);
/* and the leftovers the pre-84 pushes created — one class each, DIFFERENT maximum */
for (const [cls, head] of [['SSS 3', 'C/A 2'], ['SSS 2', 'CBT EXAM']])
  await db.query(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source) values($1,'*',$2,$3,$4,10,1,10,'cbt-push')`, [cls, TERM, SESS, head]);
await db.exec(`insert into subjects(name,level,department) values('Mathematics','',''),('English','','') on conflict do nothing`);
for (const c of CLASSES) await db.query(`insert into classes(name) values($1) on conflict do nothing`,[c]);
const mk = async (ref, name, cls) => (await one(`insert into students(admission_no,full_name,class,gender,date_of_birth) values($1,$2,$3,'F','2011-01-01') returning id`,[ref,name,cls])).id;
const kids = {};
for (let i = 0; i < CLASSES.length; i++) { const c = CLASSES[i]; kids[c] = [await mk('GoSA/' + (i*2+1), 'Pupil ' + (i*2+1) + ' ' + c, c), await mk('GoSA/' + (i*2+2), 'Pupil ' + (i*2+2) + ' ' + c, c)]; }

/* the school's own record, spelled the way an import spells it */
for (let i = 0; i < CLASSES.length; i++) {
  const c = CLASSES[i], cs = c.replace(/ /g, '');
  for (const [j, sub] of ['Mathematics', 'English'].entries())
    for (const [k, id] of kids[c].entries())
      await db.query(`insert into results(student_id,student_name,student_id_ref,subject,class,term,session,ca1,ca2,ca3,exam) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [id, `Pupil ${i*2+k+1} ${c}`, 'GoSA/' + (i*2+k+1), sub, cs, '1st Term', '2026-2027', 7+j, 8+j, 9+j, 30+j*5]);
}
ok((await one('select count(*) n from results')).n === 24, 'the school\'s own record holds a mark for every learner, every subject, every class');

/* --- the pushes: C/A 2, CBT, Assignment, for every class --- */
const exam = async (code, cls, subj, type, rcol) => (await one(
  `insert into cbt_exams(code,title,subject,class,term,session,assessment_type,report_column,max_score,duration,teacher_id)
   values($1,$1,$2,$3,$4,$5,$6,$7,20,45,$8) returning id`, [code, subj, cls, TERM, SESS, type, rcol, A])).id;
const sit = async (ex, sid, ref, name, cls, pct) => db.query(
  `insert into cbt_results(exam_id,student_id,student_id_ref,student_name,student_class,score,total,percent,correct_count,wrong_count,skipped_count,grading_status,engine_version)
   values($1,$2,$3,$4,$5,$6,20,$6,0,0,0,'graded','v5.1.3')`, [ex, sid, ref, name, cls, pct]);
const pushOut = {};
for (let i = 0; i < CLASSES.length; i++) {
  const c = CLASSES[i];
  for (const [j, id] of kids[c].entries()) {
    for (const [type, rcol, pct] of [['ca', 'C/A 2', 50 + j*10], ['exam', 'CBT EXAM', 60 + j*10], ['assignment', 'Assignment', 70 + j*10]]) {
      const ex = await exam(`X-${c.replace(/\s/g,'')}-${j}-${type}`, c, 'Mathematics', type, rcol);
      await sit(ex, id, 'GoSA/' + (i*2+j+1), `Pupil ${i*2+j+1} ${c}`, c, pct);
      pushOut[`${c}/${type}`] = (await one(`select public.sc_cbt_push_columns_v3($1,$2,false,10,false,'best') v`, [ex, rcol])).v;
    }
  }
}
/* 1. every push succeeded, and the destination is THIS class's column or the school-wide one */
const colSss3Ca2 = (await one(`select id from assessment_columns where name='C/A 2' and class='SSS 3'`)).id;
const colSss2Cbt = (await one(`select id from assessment_columns where name='CBT EXAM' and class='SSS 2'`)).id;
const wrongClass = await q(`select rs.class, ac.name, ac.class colclass from report_scores rs join assessment_columns ac on ac.id=rs.column_id
  where ac.name in ('Assignment','C/A 1','Paper Exam') and coalesce(ac.class,'*') not in ('*','')`);
ok(wrongClass.length === 0, 'a school-wide heading never received a mark into a class-specific copy', wrongClass);
ok(Object.values(pushOut).every(v => v && v.ok === true), 'every push for every class reported a verified write', Object.entries(pushOut).filter(([,v]) => !v || v.ok !== true).slice(0,3));
const perClassCa2 = await q(`select rs.class, count(*) n from report_scores rs join assessment_columns ac on ac.id=rs.column_id where ac.name='C/A 2' group by 1 order by 1`);
ok(perClassCa2.length === 6 && perClassCa2.every(r => Number(r.n) === 2), 'C/A 2 reached ALL SIX classes, not one', perClassCa2);
const perClassCbt = await q(`select rs.class, count(*) n from report_scores rs join assessment_columns ac on ac.id=rs.column_id where ac.name='CBT EXAM' group by 1 order by 1`);
ok(perClassCbt.length === 6 && perClassCbt.every(r => Number(r.n) === 2), 'CBT EXAM reached ALL SIX classes, not one', perClassCbt);

/* 2. a destination named in ANOTHER spelling still finds the admin's heading */
const exSpell = await exam('SPELL-1', 'JSS 2', 'Mathematics', 'ca', 'CA 2');
await sit(exSpell, kids['JSS 2'][0], 'GoSA/3', 'Pupil 3 JSS 2', 'JSS 2', 80);
const spellOut = (await one(`select public.sc_cbt_push_columns_v3($1,$2,false,10,false,'best') v`, [exSpell, 'CA 2'])).v;
const spellRow = await q(`select rs.score, ac.name, ac.class from report_scores rs join assessment_columns ac on ac.id=rs.column_id where rs.source=$1`, ['cbt:' + exSpell]);
ok(spellOut.ok === true && spellRow.length === 1, '“CA 2” finds the admin\'s “C/A 2” heading', spellOut);
ok(spellRow[0] && spellRow[0].name === 'C/A 2' && Number(spellRow[0].score) === 8, 'and the mark is written into it, scaled to its maximum', spellRow);

/* 3. a destination that does not exist at all is matched by PURPOSE, and says so */
const exCat = await exam('CAT-1', 'JSS 3', 'Mathematics', 'ca', 'Continuous Assessment 2');
await sit(exCat, kids['JSS 3'][1], 'GoSA/6', 'Pupil 6 JSS 3', 'JSS 3', 90);
const catOut = (await one(`select public.sc_cbt_push_columns_v3($1,$2,false,10,false,'best') v`, [exCat, 'Continuous Assessment 2'])).v;
const catRow = await q(`select rs.score, ac.name from report_scores rs join assessment_columns ac on ac.id=rs.column_id where rs.source=$1`, ['cbt:' + exCat]);
ok(catOut.ok === true && catRow.length === 1 && /C\/A 2/.test(String(catRow[0].name)), 'an unknown heading falls back to the SAME purpose, never to another one', catOut);

/* --- the engine, on the same database --- */
global.window = global;
global.document = { addEventListener(){}, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style:{}, dataset:{}, appendChild(){}, setAttribute(){}, classList:{ add(){}, remove(){} } }) };
global.localStorage = { getItem: () => null, setItem(){}, removeItem(){} };
global.navigator = { language: 'en' };
global.SCHOOL = Object.assign({ name: 'God of Seed Academy' }, (await one('select * from school_settings limit 1')) || {});
global.SCSubjects = (await import(path.join(ROOT, 'assets/js/subject-scope.js'))).SCSubjects || globalThis.SCSubjects;
new Function('window','module','exports', fs.readFileSync(path.join(ROOT,'assets/js/report-canon.js'),'utf8') + '\n;')(global, undefined, undefined);
const srcE = fs.readFileSync(path.join(ROOT, 'assets/js/report-engine.js'), 'utf8');
const RE = new Function('window','document','localStorage','navigator', srcE + '\n;return ReportEngine;')(global, global.document, global.localStorage, global.navigator);

/* the harness's PostgREST shim — with .range(), so the PAGED reads are exercised */
const builder = (table) => {
  const st = { eq: [], in: [], lim: 5000, from: null };
  const sql = () => {
    let w = [], p = [];
    st.eq.forEach(([k, v]) => { p.push(v); w.push(`coalesce(${k}::text,'') = $${p.length}`); });
    st.in.forEach(([k, v]) => { if (!v.length) { w.push('false'); return; } p.push(v); w.push(`${k}::text = any($${p.length}::text[])`); });
    let t = `select * from ${table}` + (w.length ? ' where ' + w.join(' and ') : '') + ' order by id asc';
    if (st.from != null) t += ` limit ${st.lim} offset ${st.from}`; else t += ` limit ${st.lim}`;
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

/* 4. the band of a heading is its MEANING — never somebody else's leftover band */
const bands = { 'Attendance':'attendance', 'Assignment':'project', 'C/A 1':'ca1', 'CA 1':'ca1', 'C.A. 1':'ca1', 'CA1':'ca1',
  'First CA':'ca1', 'Test 1':'ca1', 'Continuous Assessment 1':'ca1', 'C/A 2':'ca2', 'Second CA':'ca2', 'Test 2':'ca2',
  'C/A 3':'cbt', 'CBT EXAM':'cbt', 'Midterm':'cbt', 'Quiz':'cbt', 'Paper Exam':'paper', 'Examination':'paper', 'Terminal':'paper' };
const bandBad = Object.keys(bands).filter(n => RE.headingBand(n) !== bands[n]);
ok(bandBad.length === 0, 'every heading the school uses has its OWN band, under every spelling', bandBad);
ok(RE.headingBand('Participatory') === '' && RE.headingBand('Class Work') === '', 'an unknown heading gets no band at all (it can never steal one)');

/* 5. the printed card, for every class: every mark, under the right heading */
const strip = x => String(x).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const cells = async (cls, idx, subject) => {
  const i = CLASSES.indexOf(cls);
  const html = String(await RE.renderStudent({ student: `Pupil ${i*2+idx+1} ${cls}`, admission_no: 'GoSA/' + (i*2+idx+1), class: cls, term: TERM, session: SESS }));
  const m = new RegExp('<tr[^>]*>(?:(?!</tr>)[\\s\\S])*?' + subject + '(?:(?!</tr>)[\\s\\S])*?</tr>', 'i').exec(html);
  const row = strip(m ? m[0] : '');
  const tds = [...String(m ? m[0] : '').matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(x => strip(x[1]));
  return { row, tds };
};
let sheetBad = [];
for (const cls of CLASSES) {
  const { row, tds } = await cells(cls, 0, 'Mathematics');
  /* columns in order: subject, Attendance, Assignment, C/A 1, C/A 2, CBT EXAM, Paper Exam, total, grade, position, remark */
  /* the cells are positional: subject, Attendance, Assignment, C/A 1, C/A 2, CBT EXAM, Paper Exam, … */
  const seg = tds.slice(1, 7);
  const [att, asg, ca1, ca2, cbt, pap] = seg;
  const want = { 'Attendance': '—', 'Assignment': '7', 'C/A 1': '7', 'C/A 2': /^(5|8)$/, 'CBT EXAM': /^(12|16)$/, 'Paper Exam': '30' };
  const got = { 'Attendance': att, 'Assignment': asg, 'C/A 1': ca1, 'C/A 2': ca2, 'CBT EXAM': cbt, 'Paper Exam': pap };
  Object.keys(want).forEach(k => {
    const w = want[k], g = String(got[k] == null ? '' : got[k]);
    const bad = w instanceof RegExp ? !w.test(g) : g !== w;
    if (bad) sheetBad.push({ cls, heading: k, printed: g, want: String(w), row: row.slice(0, 90) });
  });
}
ok(sheetBad.length === 0, 'EVERY class prints every heading: assignment pushed, C/A 1 from the school\'s record, C/A 2 and CBT pushed, paper exam from the record — and Attendance prints nothing it does not own', sheetBad.slice(0, 6));

/* 6. an unknown heading never takes a legacy mark: Attendance stays empty */
const attRow = (await cells('JSS 1', 0, 'Mathematics')).tds;
ok(/^—$/.test(String(attRow[1])), 'the Attendance cell (first mark column) is EMPTY — it no longer steals the C/A 1 mark', attRow.slice(0, 8));
ok(/^7$/.test(String(attRow[3])), 'and the C/A 1 cell carries the school\'s own mark (7)', attRow.slice(0, 8));

/* 7. the school-wide column lookup: a heading designed for the whole school is FOUND */
const PL = await import(path.join(ROOT, 'assets/js/push-ledger.js'));
const colsStub = [
  { id: 'c1', name: 'CBT EXAM', class: '*', subject: '*', term: TERM, session: SESS, max_mark: 20, position: 0, source: 'manual' },
  { id: 'c2', name: 'CBT EXAM', class: 'SSS 2', subject: '*', term: TERM, session: SESS, max_mark: 10, position: 1, source: 'cbt-push' }
];
global.SCTerm = null;
const fakeDb = (rows) => ({ from: () => ({ select: () => ({ order: () => ({ limit: async () => ({ data: rows, error: null }) }) }) }) });
global.SCPush = PL.SCPush || PL.default || PL;
const found = await global.SCPush.columnFor({ sb: fakeDb(colsStub), class: 'JSS 1', term: TERM, session: SESS, name: 'CBT EXAM', subject: 'Mathematics' });
ok(found && found.column && String(found.column.class) === '*' && Number(found.column.max_mark) === 20,
  'a SCHOOL-WIDE heading is a candidate for any class, and the admin\'s copy wins over a leftover one', found && found.reason);
const foundOwn = await global.SCPush.columnFor({ sb: fakeDb(colsStub), class: 'SSS 2', term: TERM, session: SESS, name: 'CBT EXAM', subject: 'Mathematics' });
ok(foundOwn && foundOwn.column && String(foundOwn.column.class) === '*' && Number(foundOwn.column.max_mark) === 20,
  'even for the class that owns a leftover copy, the ADMIN\'s heading is chosen', foundOwn && foundOwn.column);

/* 8. the page keeps every heading visible to the admin (item 5) */
free: {
  const SCP = (await import(path.join(ROOT, 'assets/js/column-scope.js'))).SCCols || globalThis.SCCols;
  global.SCCols = SCP;
  const rows = [
    { id: 'a', name: 'C/A 2', class: 'SSS 3', subject: '*', term: TERM, session: SESS, max_mark: 10, position: 1, source: 'manual' },
    { id: 'b', name: 'CBT EXAM', class: '*', subject: '*', term: TERM, session: SESS, max_mark: 20, position: 2, source: 'manual' }
  ];
  const grid = SCP.pick(rows, { class: 'JSS 1', subject: 'Mathematics', term: TERM, session: SESS });
  const panel = SCP.pick(rows, { class: 'JSS 1', subject: 'Mathematics', term: TERM, session: SESS }, { allowOtherClass: true });
  ok(!grid.some(c => String(c.class) === 'SSS 3'), 'the GRID still refuses another class\'s heading (a write must never go there)', grid.map(c => c.name));
  ok(panel.some(c => String(c.class) === 'SSS 3') && panel.some(c => String(c.class) === '*'),
    'the ADMIN PANEL shows every heading of the period, including another class\'s — nothing looks deleted', panel.map(c => c.name + '/' + c.class));
}

/* 9. the school's own record is read in ORDERED PAGES, never as one arbitrary slice */
const paged = await RE._readPaged('results', { select: '*', page: 5, cap: 500, order: 'id' });
ok(paged.length === 24, 'the paged reader returns EVERY row of the record (24 of 24 across 5-row pages)', paged.length);
const ids = paged.map(r => String(r.id));
ok(new Set(ids).size === ids.length, 'and no row twice');

/* 10. the features the school uses every day are still on the page */
const page = fs.readFileSync(path.join(ROOT, 'report-cards.html'), 'utf8');
const MUST = [
  ['Load / Build', /RC\.load\(/],
  ['the school-wide columns panel', /School-wide assessment columns \(admin only\)/],
  ['the column audit', /Remove columns the system created for itself/],
  ['wrong-class learners', /Learners filed in the wrong class/],
  ['whole-school readiness audit', /auditAllClasses\(/],
  ['proof of what the card prints', /proveSheet\(/],
  ['why a pushed mark is not on the card', /SCCardVisibility/],
  ['score assurance', /SCCardVisibility\.assure\(/],
  ['re-file marks filed under another class', /SCCardVisibility\.refile\(/],
  ['per-subject broadsheet', /renderSubject\(/],
  ['class broadsheet', /renderClass\(/],
  ['single report card', /renderStudent\(/],
  ['print', /window\.print|printClass|printSubject|printAll/]
];
const missing = MUST.filter(([, re]) => !re.test(page)).map(([n]) => n);
ok(missing.length === 0, 'every pre-existing feature is still on the Report Cards page', missing);

console.log('\n' + (fail ? 'ROUND 86 FAILED: ' : 'ROUND 86 OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
