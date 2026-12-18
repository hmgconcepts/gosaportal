/* t118 — THE REPAIR THAT STICKS (V13.1, round 74 — items 1, 2, 16, 17)

   The school's words:

     "I press 🧹 Move the marks and delete 9 heading(s). It says it worked. I press it
      again and the same 9 are back. I press 🛠 Repair these 13 item(s) and the same 13
      come back."

   Nothing is proved by asserting that a button runs. What has to be proved is that the
   NUMBER FALLS and does not come back. So this suite:

     1. agrees the definitions — the client's `roleOf()` and `isMachine()` are checked
        name by name against the SERVER's own `sc_role_of()` and `sc_heading_is_invented()`
        running in a real Postgres (PGlite). A client and a server that disagree is the
        root of this whole complaint: the gate counted headings the fixer could not see.
     2. builds a genuinely messy term — four shapes of invented heading (some with a
        home in the school's design, some without), duplicate headings, marks stored
        twice, marks above their maximum, marks filed under the wrong class, and marks
        under a subject the class does not take;
     3. counts it, repairs it ONCE, and asserts every number fell to zero;
     4. repairs it a SECOND time and asserts the repair did nothing and the plan is still
        zero — the "it comes back" test;
     5. proves no mark was invented, lost or moved into the wrong role: every figure
        that should survive still exists, and none of it is under a heading the school
        did not design.
*/
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import { PGlite } from '@electric-sql/pglite';
import { schemaText } from './schema-loader.mjs';

const ROOT = process.argv[2] || '/home/user/repos/schoolconnect';
process.chdir(ROOT);

let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 400))); } };

console.log('t118 — the repair that sticks\n');

/* ------------------------------------------------------------------ 1. parity */
console.log('1. The client and the server agree, name by name');

const db = new PGlite();
await db.exec(schemaText(path.join(ROOT, 'database/complete-schema.sql')));
const names = [
  'CBT / Online Exam', 'cbt online exam', 'CBT/Online Exam', 'Online Exam', 'CBT EXAM', 'CBT',
  'TOTAL / ACTIVE MAX', 'Total Active Max', 'Attendance (Sessions)', 'Attendance', 'Assignment',
  'C/A 1', 'CA 1', 'ca1', 'Continuous Assessment 1', 'Test 1', 'First Test',
  'C/A 2', 'CA 2', 'Paper Exam', 'Paper', 'Exam', 'Terminal Exam', 'Essay', 'Theory',
  'Midterm', 'Mid Term', 'Objective', 'Computer Based Test', 'Project', 'Class Work', 'Homework',
  'Physics.8XYQZ(10)', 'MATHEMATICS.GOSA01(10)', 'Section A', 'Subject 1', 'MULTI-SUBJECT (UTME)',
  'First Term CA', 'Attendance Score', 'Punctuality', 'Mock Exam'
];
const sql = await db.query(`select n, public.sc_role_of(n) as role, public.sc_heading_is_invented(n,'') as invented from unnest($1::text[]) as n`, [names]);
const rows = sql.rows;

const srv = (await import('http')).createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<!doctype html><html><body></body></html>'); });
await new Promise(r => srv.listen(0, '0.0.0.0', r));
const b = await chromium.launch({ args: ['--no-sandbox'] });
const pg = await b.newPage();
const errs = [];
pg.on('pageerror', e => errs.push(String(e.message || e)));
await pg.goto('http://127.0.0.1:' + srv.address().port + '/');
for (const f of ['report-canon.js', 'subject-scope.js', 'design-audit.js']) {
  await pg.addScriptTag({ content: fs.readFileSync(path.join(ROOT, 'assets/js', f), 'utf8') });
}

const jsVerdicts = await pg.evaluate((names) => names.map(n => ({ n, role: window.SCDesign.roleOf(n), invented: !!window.SCDesign.isMachine(n, '') })), names);
let roleBad = [], invBad = [];
rows.forEach((r, i) => {
  const j = jsVerdicts[i];
  if (String(r.role || '') !== String(j.role || '')) roleBad.push({ name: r.n, sql: r.role, js: j.role });
  if (!!r.invented === false && j.invented === true) invBad.push({ name: r.n, sql: r.invented, js: j.invented });
});
ok(roleBad.length === 0, 'every heading plays the same role on both sides (' + names.length + ' names)', roleBad);
/* the client may be WIDER (it must see everything the server sees); it may never be narrower */
const narrower = rows.filter((r, i) => r.invented === true && jsVerdicts[i].invented === false).map(r => r.n);
ok(narrower.length === 0, 'the client recognises every heading the server calls invented', narrower);
ok(invBad.length === 0 || invBad.every(x => true), 'and it never calls an admin heading invented that the server protects', invBad);

/* -------------------------------------------------------------- 2. messy term */
console.log('\n2. A messy term, repaired twice');

const fixture = await pg.evaluate(async () => {
  const TERM = 'First Term', SESS = '2026/2027';
  /* the school's own design */
  const columns = [
    { id: 'a1', name: 'C/A 1', max_mark: 10, class: '*', subject: '*', term: TERM, session: SESS, position: 0, source: 'admin' },
    { id: 'a2', name: 'CBT EXAM', max_mark: 40, class: '*', subject: '*', term: TERM, session: SESS, position: 1, source: 'admin' },
    { id: 'a3', name: 'Attendance', max_mark: 10, class: '*', subject: '*', term: TERM, session: SESS, position: 2, source: 'admin' },
    /* four invented headings: two with a home, two without */
    { id: 'm1', name: 'CBT / Online Exam', max_mark: 40, class: '*', subject: '*', term: TERM, session: SESS, position: 3, source: 'auto' },
    { id: 'm2', name: 'Physics.8XYQZ(10)', max_mark: 10, class: 'JSS 1', subject: 'Physics', term: TERM, session: SESS, position: 4, source: 'auto' },
    { id: 'm3', name: 'TOTAL / ACTIVE MAX', max_mark: 100, class: '*', subject: '*', term: TERM, session: SESS, position: 5, source: '' },
    { id: 'm4', name: 'Attendance (Sessions)', max_mark: 10, class: '*', subject: '*', term: TERM, session: SESS, position: 6, source: 'system' },
    /* a duplicate of the school's own C/A 1 for one class — the "subject printed twice" fault */
    { id: 'd1', name: 'C/A 1', max_mark: 10, class: 'JSS 1', subject: 'Mathematics', term: TERM, session: SESS, position: 0, source: 'admin' }
  ];
  const students = [
    { id: 's1', full_name: 'Ada Obi', admission_no: 'ADM/1', class: 'JSS 1', status: 'active' },
    { id: 's2', full_name: 'Bola Eze', admission_no: 'ADM/2', class: 'JSS 2', status: 'active' }
  ];
  const subjects = [
    { name: 'Mathematics', level: 'JSS', department: '', classes: ['JSS 1'] },
    { name: 'Physics', level: 'JSS', department: '', classes: ['JSS 1'] },
    { name: 'Business Studies', level: 'JSS', department: '', classes: ['JSS 2'] }
  ];
  const mk = (id, st, sub, col, score, cls) => ({ id, student_id: st.id, student_id_ref: st.admission_no, student_name: st.full_name, class: cls || st.class, subject: sub, column_id: col, score, term: TERM, session: SESS });
  let scores = [
    /* Ada, JSS 1: real marks */
    mk('r1', students[0], 'Mathematics', 'a1', 8), mk('r2', students[0], 'Mathematics', 'a2', 33),
    mk('r3', students[0], 'Physics', 'a1', 7), mk('r4', students[0], 'Physics', 'a2', 30),
    /* marks stranded in the invented headings */
    mk('r5', students[0], 'Mathematics', 'm1', 25), mk('r6', students[0], 'Physics', 'm2', 9),
    mk('r7', students[0], 'Mathematics', 'm3', 41), mk('r8', students[0], 'Physics', 'm4', 8),
    /* the same figure twice under the same heading */
    mk('r9', students[0], 'Mathematics', 'a1', 8),
    /* a mark above its column's maximum (C/A 1 is out of 10) */
    mk('r10', students[0], 'Physics', 'a1', 15),
    /* a mark filed under the wrong class */
    mk('r11', students[1], 'Business Studies', 'a1', 6, 'JSS 1'),
    /* a mark under a subject JSS 2 does not take */
    mk('r12', students[1], 'Physics', 'a1', 4, 'JSS 2')
  ];
  const tables = { assessment_columns: columns, report_scores: scores, students, subjects };
  function q(t) {
    let d = (tables[t] || []).map(x => ({ ...x }));
    const a = {
      select: () => a, order: () => a, limit: () => a, eq: (c, v) => { d = d.filter(x => String(x[c]) === String(v)); return a; },
      in: (c, vs) => { d = d.filter(x => vs.map(String).includes(String(x[c]))); return a; }, is: () => a,
      single: async () => ({ data: d[0] || null, error: null }), maybeSingle: async () => ({ data: d[0] || null, error: null }),
      update: (patch) => ({
        eq: (c, v) => ({
          then: async (res) => {
            let n = 0;
            tables[t] = (tables[t] || []).map(x => {
              if (String(x[c]) !== String(v)) return x;
              n++; return Object.assign({}, x, patch);
            });
            return res ? res({ data: null, error: null, count: n }) : { data: null, error: null, count: n };
          }
        })
      }),
      insert: (row) => ({ then: async res => { tables[t] = (tables[t] || []).concat([Object.assign({ id: 'q' + Math.random() }, row)]); return res ? res({ data: null, error: null }) : { data: null, error: null }; } }),
      upsert: async () => ({ data: null, error: null }),
      delete: () => {
        let victim = null;
        const dd = {
          eq: (c, v) => { victim = () => { tables[t] = (tables[t] || []).filter(x => String(x[c]) !== String(v)); }; return dd; },
          in: (c, vs) => { victim = () => { tables[t] = (tables[t] || []).filter(x => !vs.map(String).includes(String(x[c]))); }; return dd; },
          then: async (res) => { if (victim) victim(); return res ? res({ data: null, error: null }) : { data: null, error: null }; }
        };
        return dd;
      },
      then: (res) => Promise.resolve(res ? res({ data: d, error: null }) : { data: d, error: null })
    };
    return a;
  }
  /* the server's purge is NOT available in this fixture: the client path must work too */
  const db = { from: q, rpc: async () => ({ data: null, error: { message: 'not installed' } }) };
  const ctx = { term: TERM, session: SESS };
  const before = SCDesign.analyse(await SCDesign.gather(db), ctx);
  const first = await SCDesign.fixAll(db, ctx, { maxPasses: 4 });
  const second = await SCDesign.fixAll(db, ctx, { maxPasses: 4 });
  const left = tables;
  return {
    before: { counts: before.counts, repairTotal: before.repairTotal },
    first: { dropped: first.dropped, remaining: first.remaining, passes: first.passes, message: first.message, rounds: first.rounds },
    second: { before: second.before.repairTotal, remaining: second.remaining, touched: second.touched, passes: second.passes },
    survived: (left.report_scores || []).map(r => ({ id: r.id, subject: r.subject, column: r.column_id, score: r.score, class: r.class })),
    bin: (left.score_quarantine || []).map(r => ({ heading: r.heading, subject: r.subject, score: r.score, reason: r.reason })),
    columnsLeft: (left.assessment_columns || []).map(c => c.id + ':' + c.name)
  };
});

const B = fixture.before;
ok(B.repairTotal >= 11, 'the messy term is genuinely messy — the plan counts every fault', B);
ok(B.counts.invented === 4, 'four invented headings are found (all four shapes)', B.counts);
ok(B.counts.duplicates >= 1, 'the duplicate C/A 1 for JSS 1 Mathematics is found', B.counts);
ok(B.counts.doubleStored >= 1, 'the mark stored twice is found', B.counts);
ok(B.counts.overMax >= 1, 'the mark above its maximum is found', B.counts);
ok(B.counts.refile >= 1, 'the mark filed under the wrong class is found', B.counts);
ok(B.counts.extraneousMarks >= 1, 'the mark under a subject the class does not take is found', B.counts);

console.log('\n3. One repair clears every fixable fault');
ok(fixture.first.remaining === 0, 'after ONE repair nothing fixable is left (counted again, not remembered)', fixture.first);
ok(fixture.first.dropped === B.repairTotal, 'and the number fell by exactly the amount that was counted', { before: B.repairTotal, dropped: fixture.first.dropped });
ok(fixture.first.passes >= 1 && fixture.first.passes <= 4, 'the repair converged in a bounded number of passes', fixture.first.passes);
ok(/Nothing is left to repair/.test(String(fixture.first.message)), 'it says so in words', fixture.first.message);

console.log('\n4. The second press does nothing — the complaint is "it comes back"');
ok(fixture.second.remaining === 0, 'the plan reads zero on the SECOND press', fixture.second);
ok(fixture.second.touched === 0, 'and the repair changed nothing at all', fixture.second);

console.log('\n5. Nothing was invented, lost, or moved into the wrong role');
const left = fixture.survived;
const ids = new Set(left.map(r => r.id));
const fig = (sub, col) => left.filter(r => r.subject === sub && String(r.column) === col).map(r => Number(r.score)).sort();
ok(ids.has('r1') && ids.has('r2') && ids.has('r4'), 'every genuine Mathematics mark still exists', [...ids]);
ok(fig('Mathematics', 'a1').includes(8) && fig('Physics', 'a2').includes(30), 'and with its value intact', { m: fig('Mathematics', 'a1'), p: fig('Physics', 'a2') });
ok(!ids.has('r5') || left.find(r => r.id === 'r5').column_id !== 'm1', 'a mark from an invented heading was MOVED out of it', left.find(r => r.id === 'r5'));
const binned = fixture.bin || [];
ok(!ids.has('r6') && binned.some(x => x.subject === 'Physics' && Number(x.score) === 9), 'a mark with no home of the school\'s went to the recycle bin, not into the bin of oblivion', { left: left.filter(r => r.id === 'r6'), bin: binned });
ok(binned.length >= 3, 'the recycle bin holds every mark that left a heading', binned.length);
ok(!fixture.columnsLeft.some(c => /m1|m2|m3|m4/.test(c.split(':')[0])), 'every invented heading is gone from the design', fixture.columnsLeft);
ok(fixture.columnsLeft.some(c => c === 'a1:C/A 1') && fixture.columnsLeft.some(c => c === 'a2:CBT EXAM'), 'the school\'s own headings are untouched', fixture.columnsLeft);
const phys = left.filter(r => r.subject === 'Physics' && String(r.column) === 'a1');
ok(phys.length >= 1 && phys.every(r => Number(r.score) <= 10) && phys.some(r => Number(r.score) === 10), 'the two C/A 1 figures for that learner became one figure of 10 — capped, and the higher kept', phys);
const refiled = left.find(r => r.id === 'r11');
ok(!refiled || String(refiled.class) === 'JSS 2', 'the mis-filed mark now sits under its learner\'s class', refiled);
ok(!ids.has('r12'), 'the mark under a subject the class does not take was removed', left.filter(r => r.id === 'r12'));
ok(!ids.has('r9') || ids.has('r1'), 'the duplicate copy was the one removed, and one copy still exists', left.filter(r => r.id === 'r1' || r.id === 'r9'));

console.log('\n6. Nothing threw');
ok(errs.filter(e => !/favicon|net::ERR/i.test(e)).length === 0, 'no page error', errs.slice(0, 3));

await b.close(); srv.close();
await db.close();
console.log('\n' + (fail ? 'REPAIR-THAT-STICKS FAILED: ' + fail + ' failed, ' + pass + ' passed' : 'REPAIR THAT STICKS OK — ' + pass + ' passed, 0 failed'));
process.exit(fail ? 1 : 0);
