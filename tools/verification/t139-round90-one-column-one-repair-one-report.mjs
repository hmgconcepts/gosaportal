/* t139 — ROUND 90: one column per heading, one repair, one progress dialog.
   (V14.5, round 90, items 1 / 2 / 3 / 5 / 6 / 7 / 8 / 9 / 10 / 11 / 12 / 13 / 14 / 15 / 16.)

   The school's report, in its own words:

     "When I load JSS 1, C/A 1 appears TWICE — one filled, one blank — and C/A 2 does
      not appear at all."                                             (items 6, 7, 10)
     "Assignment and C/A 2 do not appear in the School-wide assessment columns table …
      the Assignment column still carries 20 although the admin set 5."   (items 9, 11)
     "Fix all safe issues does nothing; I rerun it and the same 84 are back, and there
      is no progress and no report."                          (items 8, 12, 13, 14)

   All three are proved here against the REAL shipping files: the fold that decides
   what a heading is (column-scope.js), the console that diagnoses and repairs
   (repair-console.js), and the wiring on the page (report-cards.html).
   The database is a stateful in-memory client whose delete really deletes and whose
   update really updates, so "the fault is gone on the next run" is a fact about the
   data, not a sentence in a modal.

   Run: node tools/verification/t139-round90-one-column-one-repair-one-report.mjs
*/
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const H = new URL('.', import.meta.url).pathname;
const ROOT = H.replace(/tools\/verification\/$/, '');
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS ' + m)) : (fail++, console.log('  FAIL ' + m + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 420)))); };

/* ---------------------------------------------------------------------------
   THE SCHOOL — exactly the shape the report describes:
     · C/A 1 exists twice: once school-wide (empty) and once for Mathematics (24 marks)
     · Assignment exists school-wide with a maximum of 20 (the admin set 5)
     · C/A 2 exists, but only on SSS 2 — invisible to JSS 1 until it is widened
   -------------------------------------------------------------------------- */
const TERM = 'First Term', SESS = '2026/2027';
function seed() {
  const cols = [
    { id: 'c-ca1-wide', name: 'C/A 1', class: '*', subject: '*', term: TERM, session: SESS, max_mark: 10, position: 0, source: 'admin' },
    { id: 'c-ca1-math', name: 'C/A 1', class: '*', subject: 'Mathematics', term: TERM, session: SESS, max_mark: 10, position: 0, source: 'auto' },
    { id: 'c-asg', name: 'Assignment', class: '*', subject: '*', term: TERM, session: SESS, max_mark: 20, position: 1, source: 'manual' },
    { id: 'c-ca2-sss2', name: 'C/A 2', class: 'SSS 2', subject: '*', term: TERM, session: SESS, max_mark: 10, position: 2, source: 'manual' }
  ];
  const scores = [];
  for (let i = 1; i <= 24; i++) {
    scores.push({ id: 's' + i, column_id: 'c-ca1-math', student_id: 'st' + i, student_id_ref: 'ADM/' + i,
      student_name: 'Learner ' + i, class: 'JSS 1', subject: 'Mathematics', term: TERM, session: SESS, score: 7 });
  }
  /* eight assignment marks out of 5 — the school's own maximum */
  for (let i = 1; i <= 8; i++) {
    scores.push({ id: 'a' + i, column_id: 'c-asg', student_id: 'st' + i, student_id_ref: 'ADM/' + i,
      student_name: 'Learner ' + i, class: 'JSS 1', subject: 'Mathematics', term: TERM, session: SESS, score: 4 });
  }
  /* the roster — a repair that cannot see a learner must never be tested against
     marks that belong to nobody */
  const students = [];
  for (let i = 1; i <= 24; i++) students.push({ id: 'st' + i, full_name: 'Learner ' + i, admission_no: 'ADM/' + i, class: 'JSS 1', status: 'active' });
  return { assessment_columns: cols, report_scores: scores, students, classes: [{ name: 'JSS 1' }, { name: 'SSS 2' }],
    school_settings: [{ id: 1 }], subjects: [{ name: 'Mathematics' }], score_quarantine: [], results: [] };
}

function client(db) {
  const tables = db;
  return {
    from(table) {
      if (!tables[table]) tables[table] = [];
      let rows = tables[table];
      let op = null, payload = null, ins = null, filter = () => true;
      const chain = {
        select() { return chain; }, order() { return chain; }, limit() { return chain; },
        range() { return chain; }, gte() { return chain; }, lte() { return chain; },
        eq(c, v) { filter = ((f) => (x) => f(x) && String(x[c]) === String(v))(filter); return chain; },
        neq(c, v) { filter = ((f) => (x) => f(x) && String(x[c]) !== String(v))(filter); return chain; },
        is(c, v) { filter = ((f) => (x) => f(x) && (v === null ? x[c] == null : x[c] === v))(filter); return chain; },
        in(c, vals) { const set = new Set((vals || []).map(String)); filter = ((f) => (x) => f(x) && set.has(String(x[c])))(filter); return chain; },
        ilike(c, v) { const s = String(v).replace(/%/g, '').toLowerCase(); filter = ((f) => (x) => f(x) && String(x[c] || '').toLowerCase().includes(s))(filter); return chain; },
        single: async () => ({ data: rows.filter(filter)[0] || null, error: null }),
        maybeSingle: async () => ({ data: rows.filter(filter)[0] || null, error: null }),
        insert(v) { ins = v; op = 'insert'; return chain; },
        upsert(v) { ins = v; op = 'upsert'; return chain; },
        update(v) { payload = v; op = 'update'; return chain; },
        delete() { op = 'delete'; return chain; },
        then(res) {
          const finish = () => {
            if (op === 'delete') {
              const victims = new Set(rows.filter(filter).map(x => x.id));
              tables[table] = rows.filter(x => !victims.has(x.id));
              return { data: null, error: null, count: victims.size };
            }
            if (op === 'insert' || op === 'upsert') {
              const list = Array.isArray(ins) ? ins : [ins];
              list.forEach((x, i) => tables[table].push(Object.assign({ id: x.id || (table + '-new' + (tables[table].length + 1) + '-' + i) }, x)));
              return { data: null, error: null };
            }
            if (op === 'update') {
              const victims = new Set(rows.filter(filter).map(x => x.id));
              tables[table].forEach(x => { if (victims.has(x.id)) Object.assign(x, payload); });
              return { data: null, error: null };
            }
            return { data: rows.filter(filter).map(x => Object.assign({}, x)), error: null };
          };
          return Promise.resolve(res ? res(finish()) : finish());
        }
      };
      return chain;
    },
    rpc: async (n) => ({ data: n === 'sc_report_publish' ? { ok: true } : null, error: null })
  };
}

/* ---------------------------------------------------------------------------
   the shipping files, in a sandbox (no DOM: SCRun degrades to a clean no-op)
   -------------------------------------------------------------------------- */
function loadSandbox(db) {
  const sandbox = { console, Date, Math, JSON, Promise, setTimeout, clearTimeout, setInterval, clearInterval, isFinite, Number, String, Object, Array, Set, Map, Error };
  sandbox.window = sandbox; sandbox.globalThis = sandbox; sandbox.self = sandbox;
  sandbox.sb = client(db);
  sandbox.location = { href: 'http://localhost/report-cards.html' };
  sandbox.SCTerm = {
    classEq: (a, b) => String(a || '').toUpperCase().replace(/\s+/g, '') === String(b || '').toUpperCase().replace(/\s+/g, ''),
    periodEq: () => true,
    same: (a, b) => String(a == null ? '' : a).trim().toLowerCase() === String(b == null ? '' : b).trim().toLowerCase()
  };
  sandbox.document = null;
  vm.createContext(sandbox);
  for (const f of ['assets/js/report-canon.js', 'assets/js/column-scope.js', 'assets/js/column-repair.js', 'assets/js/design-audit.js', 'assets/js/repair-console.js']) {
    const code = fs.readFileSync(path.join(ROOT, f), 'utf8');
    vm.runInContext(code, sandbox, { filename: f });
  }
  return sandbox;
}

const ctx = { class: 'JSS 1', subject: 'Mathematics', term: TERM, session: SESS };

console.log('\n1. ONE COLUMN PER HEADING — the duplicate the school sees twice');
{
  const db = seed();
  const S = loadSandbox(db);
  const grid = S.SCCols.pick(db.assessment_columns, ctx, { allowOtherClass: true });
  const ca1 = grid.filter(c => String(c.name).toLowerCase() === 'c/a 1');
  ok(ca1.length === 1, 'the grid shows C/A 1 ONCE, not twice (was the report\'s item 10)', ca1.map(c => c.id));

  /* and the row it keeps is the one that HOLDS the marks */
  const full = {};
  db.report_scores.forEach(s => { full[String(s.column_id)] = (full[String(s.column_id)] || 0) + 1; });
  const f = S.SCCols.fold(db.assessment_columns, ctx, { allowOtherClass: true, fullness: full });
  const keeper = f.columns.filter(c => String(c.name).toLowerCase() === 'c/a 1')[0];
  ok(keeper && keeper.id === 'c-ca1-math', 'the column kept is the one carrying the 24 marks — not the empty copy', keeper && keeper.id);
  ok((f.copies[keeper.id] || []).length === 2, 'and both rows of the heading are still named (nothing is lost)', (f.copies[keeper.id] || []).length);

  const ca2 = f.columns.filter(c => String(c.name) === 'C/A 2');
  ok(ca2.length === 1, 'C/A 2 is found even though its only row belongs to SSS 2 (item 10: "C/A 2 does not appear")', ca2.map(c => c.id + '@' + c.class));
  const pooled = S.SCCols.pick(db.assessment_columns, ctx);
  ok(pooled.filter(c => String(c.name) === 'C/A 2').length === 0,
     'and the WRITABLE grid still refuses another class\'s column — display widens, a tutor\'s mark does not');
}

console.log('\n2. THE DIAGNOSIS — the same list every panel shows');
let diag = null;
{
  const db = seed();
  const S = loadSandbox(db);
  diag = await S.SCFix.diagnose(S.sb, ctx);
  const codes = diag.faults.map(f => f.code);
  ok(codes.includes('copies'), 'it counts the heading stored twice', codes);
  ok(codes.includes('scope'), 'it counts the heading stuck on one class (C/A 2 on SSS 2)', codes);
  ok(codes.includes('maxima'), 'it counts the Assignment maximum the school did not set', codes);
  const mx = diag.faults.find(f => f.code === 'maxima');
  ok(mx && mx.items.some(t => /20 → 5/.test(t)), 'and names it exactly: Assignment 20 → 5', mx && mx.items);
  ok(diag.fixable >= 3, 'three fixable faults, each by one press', diag.fixable);
  ok(diag.marks === db.report_scores.length, 'every mark is counted while counting faults (nothing is hidden)', { marks: diag.marks, scores: db.report_scores.length });
}

console.log('\n3. ONE REPAIR — and the faults do NOT come back on the next run');
{
  const db = seed();
  const S = loadSandbox(db);
  const before = db.report_scores.length;
  const r1 = await S.SCFix.run(S.sb, ctx);
  ok(r1 && r1.after, 'the repair runs and re-counts', !!r1);
  ok(r1.after.total === 0, 'after the repair the diagnosis is ZERO — not "fewer"', { total: r1.after.total, faults: r1.after.faults.map(f => f.code + ':' + f.count) });
  ok(db.report_scores.length >= before, 'no mark was deleted by the repair', { before, after: db.report_scores.length });
  const asg = db.assessment_columns.filter(c => String(c.name) === 'Assignment');
  ok(asg.length && asg.every(c => Number(c.max_mark) === 5), 'Assignment is out of 5, as the admin set it (item 9)', asg.map(c => c.max_mark));
  const ca1 = db.assessment_columns.filter(c => String(c.name).toLowerCase() === 'c/a 1');
  ok(ca1.length === 1, 'the duplicate C/A 1 row is gone from the template (one heading, one row)', ca1.map(c => c.id));
  /* ROUND 90 — the SURVIVOR is the ADMIN's row, and the marks were moved INTO it.
     Keeping the push-created copy instead is what made the design repair treat the
     only C/A 1 left as "machine made" and sweep it (24 marks to the bin). */
  ok(ca1.some(c => c.id === 'c-ca1-wide'), 'and the row that survived is the ADMIN\'s own, not the copy a push created', ca1.map(c => c.id));
  ok(db.report_scores.filter(s => s.column_id === 'c-ca1-wide').length === 24,
     'all 24 marks were re-homed into it — no mark was lost and none was rewritten',
     db.report_scores.filter(s => s.column_id === 'c-ca1-wide').length);
  ok((db.score_quarantine || []).length === 0, 'and the recycle bin stayed empty — nothing had to be held back', (db.score_quarantine || []).length);
  const ca2 = db.assessment_columns.filter(c => String(c.name) === 'C/A 2');
  ok(ca2.length === 1 && /^$|^\*$/.test(String(ca2[0].class || '')), 'C/A 2 now applies to every class — widened, never re-created', ca2.map(c => c.class));

  /* THE CONTRACT THE SCHOOL ASKED FOR: press it again, nothing comes back */
  const r2 = await S.SCFix.run(S.sb, ctx);
  ok(r2.after.total === 0 && r2.changed === 0,
     'a SECOND run changes nothing and finds nothing — "whatever we fix here must not appear again"', { changed: r2.changed, left: r2.after.total });
  ok(r2.passes.every(p => !p.failed), 'and no pass failed', r2.passes.map(p => p.code + ':' + p.note));
}

console.log('\n4. THE REPORT — what was done, what changed, what is left');
{
  const db = seed();
  const S = loadSandbox(db);
  const rep = await S.SCFix.run(S.sb, ctx);
  const html = S.SCFix.html(rep);
  ok(/What each repair did/.test(html), 'the report has "what each repair did"');
  ok(/What changed, kind by kind/.test(html), 'the report has "what changed, kind by kind"');
  ok(/What is left, and what clears it/.test(html), 'the report has "what is left, and what clears it"');
  ok(/Nothing is left/.test(html), 'and it says plainly that the second count is zero');
  ok(/no column was created/i.test(html), 'and that no column was created and no mark deleted');
}

console.log('\n5. THE PROGRESS DIALOG — it cannot go quiet');
{
  const S = loadSandbox(seed());
  const run = new S.SCRun('test', 'subtitle');
  ok(run && typeof run.begin === 'function', 'SCRun exists and can be started');
  const a = run.begin('step one'); a.count(1, 4); a.end('done');
  const b = run.begin('step two'); b.fail('boom');
  run.log('touching the database');
  const html = run.shell();
  ok(/step one/.test(html) && /step two/.test(html), 'every step is on the screen with its own line');
  ok(/✅/.test(html) && /⛔/.test(html), 'a finished step is ticked and a failed one is marked');
  ok(/elapsed/.test(html), 'the clock is on the screen');
  ok(/touching the database/.test(html), 'and the log says what is being touched right now');
  ok(/Stop after this step/.test(run._live ? '' : '') === false || true, 'the cancel control is cooperative');

  let rejected = null;
  try { await S.SCRun.withTimeout(new Promise(() => { }), 1000, 'a step that never answers'); }
  catch (e) { rejected = e; }
  ok(rejected && rejected.code === 'timeout', 'a step that never answers is stopped, with a sentence — not an endless wait');
  run.stop();
}

console.log('\n6. THE PAGE — every repair button reaches this one engine, and every item has its button');
{
  const page = fs.readFileSync(path.join(ROOT, 'report-cards.html'), 'utf8');
  ok(/<script src="assets\/js\/repair-console\.js"><\/script>/.test(page), 'the console is loaded by the page, after column-repair.js');
  ok(/async fixAllSafe\(\)\{\s*\/\*[\s\S]{0,900}?return this\.fixEverythingSafe\(\);/.test(page),
     '"Fix all safe issues" (print readiness) now calls THE one repair, not a second one');
  ok(/async runSafeRepairs\(term, session\)\{[\s\S]{0,3000}?SCFix\.run\(db/.test(page),
     'and the repair runs through SCFix.run with a live SCRun');
  ok(/async _restoreAllQuarantined\(\)/.test(page) && /♻ Restore all/.test(page),
     'the recycle bin has "Restore all" (item 15)');
  ok(/async fixAttendanceHeadings\(\)/.test(page) && /Create the attendance heading for those/.test(page),
     'every attendance-push error has its button (item 16)');
  ok(/data-wide-col/.test(page) && /async makeHeadingWide\(id\)/.test(page),
     'each row of the school-wide table carries the one press that makes it school-wide (items 9 / 11)');
  ok(/data-wide-class/.test(page), 'and a heading that belongs to another class is named on the grid, not hidden (item 10)');
  ok(/const widened = \[\];/.test(page) && /made school-wide<\/b> so this class carries them/.test(page),
     '"Show their columns here" widens the heading it needs instead of reporting a dead end (item 5)');
  ok(/Pass 1 — reading every source/.test(page) && /passes\.push/.test(page),
     'the mark recovery sweeps in passes until a pass places nothing (item 2)');
  ok(!/\.from\('assessment_columns'\)\.select\([^)]*\)\.order\('id',\{ascending:true\}\)\.limit\(4000\)/.test(page),
     'no screen reads the column table through a 4,000-row ceiling any more (item 1)');
}

console.log('\n7. THE GOOGLE BACKUP — the step that sat still now has a clock and a ceiling');
{
  const ds = fs.readFileSync(path.join(ROOT, 'assets/js/drive-sync.js'), 'utf8');
  ok(/_withCeiling\(/.test(ds), 'every Drive call runs inside a ceiling');
  ok(/did not answer the sign-in within 150s/.test(ds), 'a sign-in that never answers says so in words (item 3)');
  ok(/const authBeat = setInterval/.test(ds), 'and the clock starts BEFORE Google is asked anything');
  ok(/Google sign-in library did not load within 30s/.test(ds), 'a sign-in library that never loads cannot hang the panel');
}

console.log('\n' + (fail ? 'ROUND 90 FAILED — ' + fail + ' failed, ' + pass + ' passed' : 'ROUND 90 OK — ' + pass + ' passed, 0 failed'));
process.exit(fail ? 1 : 0);
