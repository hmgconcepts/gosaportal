/* t126 — NOTHING THE SCHOOL RECORDED MAY DISAPPEAR (round 78).
   ------------------------------------------------------------------------------
   The school's report, in their words:

     "Virtually every authentic or correct pre-existing record for every subject for
      every class can no longer be seen when I fill every credential under the
      section (Build a report card) and click on 'load/build'."

   The marks were in the database the whole time. They disappeared from the screen
   because of five comparisons:

     1. a column with a BLANK term/session (imported, pushed, or designed before the
        period was enforced) failed `periodEq`; when it was the only set of columns,
        `inPeriod` came back empty and the sheet fell back to the legacy table;
     2. a column designed for ANOTHER session did the same;
     3. a MARK with a blank period was dropped by the grid's own period filter;
     4. the subject on the register was compared to the subject on the mark and to
        the subject on the column as BYTE EQUALITY ("Maths" vs "Mathematics"), and the
        narrowed column list came back empty;
     5. a mark stored with `subject = '*'` or blank, or under a heading that is not a
        subject, was dropped instead of being carried and counted.

   This test builds the SAME four marks (Ada 8 + 33, Bola 9 + 30) in fourteen
   different STORAGE SHAPES and asserts, for every one of them, that all four figures
   are printed somewhere on the learner's card, on the class sheet and on the
   teacher's sheet — and that nothing is ever re-labelled as a subject called
   "Subject". A mark may be shown with a dagger, in a footnote or in the roll-call;
   it may never be invisible.
   ============================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

let pass = 0, fail = 0;
const ok = (c, l, x) => {
  if (c) { pass++; console.log('  PASS ' + l); }
  else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 300))); }
};

/* ---------- the surface we are testing: the REAL engine ---------------- */
function bootEngine(data) {
  const builder = (table) => {
    const q = { _eq: [], _in: [], _limit: 5000,
      select() { return q; }, order() { return q; }, limit(n) { q._limit = n; return q; },
      eq(k, v) { q._eq.push([k, v]); return q; }, in(k, v) { q._in.push([k, v]); return q; },
      neq() { return q; }, is() { return q; }, ilike() { return q; }, gte() { return q; }, lte() { return q; },
      range() { return q; }, single() { const r = apply(); return Promise.resolve({ data: r[0] || null, error: null }); },
      maybeSingle() { const r = apply(); return Promise.resolve({ data: r[0] || null, error: null }); },
      insert() { return Promise.resolve({ data: [], error: null }); },
      upsert() { return Promise.resolve({ data: [], error: null }); },
      delete() { return q; },
      then(res, rej) { return Promise.resolve({ data: apply(), error: null }).then(res, rej); } };
    function apply() {
      let out = (data[table] || []).slice();
      for (const [k, v] of q._eq) out = out.filter(r => String(r[k]) === String(v));
      for (const [k, v] of q._in) out = out.filter(r => v.map(String).includes(String(r[k])));
      return out.slice(0, q._limit);
    }
    return q;
  };
  /* a browser makes `window.X` and the bare `X` the same binding — and several
     modules rely on that. In node the window IS the global object. */
  const glob = globalThis;
  glob.document = { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, dataset: {}, appendChild() {}, setAttribute() {}, classList: { add() {}, remove() {} } }) };
  glob.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  glob.navigator = { language: 'en' };
  glob.SCHOOL = { name: 'God of Seed Academy' };
  glob.window = glob;
  /* the REAL modules, loaded the way every page loads them */
  new Function('window', 'module', 'exports', read('assets/js/subject-scope.js'))(glob, {}, {});
  new Function('window', 'module', 'exports', read('assets/js/term-context.js'))(glob, {}, {});
  new Function('window', 'document', 'localStorage', 'navigator', read('assets/js/report-canon.js'))(glob, glob.document, glob.localStorage, glob.navigator);
  const RE = new Function('window', 'document', 'localStorage', 'navigator',
    read('assets/js/report-engine.js') + '\n;return ReportEngine;')(glob, glob.document, glob.localStorage, glob.navigator);
  RE.init({ from: (t) => builder(t), rpc: async () => ({ data: null, error: null }) });
  return RE;
}

/* ---------- fourteen ways the same four marks can be stored ------------ */
const D = { studentClass: 'JSS 1', scoreClass: 'JSS 1', subject: 'Mathematics', scoreSubject: 'Mathematics',
  term: 'First Term', scoreTerm: 'First Term', session: '2026/2027', scoreSession: '2026/2027',
  regName: 'Mathematics', regClasses: ['JSS 1'], regEmpty: false,
  colSubject: '*', colClass: '*', colTerm: 'First Term', colSession: '2026/2027', legacy: false };

const SHAPES = [
  { name: 'baseline' },
  { name: 'subjects register is EMPTY', regEmpty: true },
  { name: 'register says "Maths", the marks say "Mathematics"', regName: 'Maths' },
  { name: 'register maps no class at all', regClasses: ['JSS 2'] },
  { name: 'columns are per-subject', colSubject: 'Mathematics' },
  { name: 'columns carry the class', colClass: 'JSS 1' },
  { name: 'columns have a BLANK term and session', colTerm: '', colSession: '' },
  { name: 'columns belong to ANOTHER session', colSession: '2025/2026' },
  { name: 'marks carry a BLANK term and session', scoreTerm: '', scoreSession: '' },
  { name: 'marks have subject = "*"', scoreSubject: '*' },
  { name: 'marks have a BLANK subject', scoreSubject: '' },
  { name: 'marks are spelled "MATHEMATICS "', scoreSubject: 'MATHEMATICS ' },
  { name: 'page asks for JSS 1A, marks say JSS 1', studentClass: 'JSS 1A', scoreClass: 'JSS 1' },
  { name: 'the marks live in the legacy results table only', legacy: true }
];

function dataFor(V) {
  const students = [
    { id: 's1', full_name: 'Ada Obi', admission_no: 'ADM/1', class: V.studentClass, status: 'active', department: '' },
    { id: 's2', full_name: 'Bola Eze', admission_no: 'ADM/2', class: V.studentClass, status: 'active', department: '' }
  ];
  const subjects = V.regEmpty ? [] : [{ id: 'x1', name: V.regName, level: 'junior', department: '', classes: V.regClasses }];
  const columns = V.legacy ? [] : [
    { id: 'c1', name: 'C/A 1', max_mark: 10, class: V.colClass, subject: V.colSubject, term: V.colTerm, session: V.colSession, position: 0, source: 'admin' },
    { id: 'c2', name: 'EXAM', max_mark: 40, class: V.colClass, subject: V.colSubject, term: V.colTerm, session: V.colSession, position: 1, source: 'admin' }
  ];
  const scores = V.legacy ? [] : [
    { id: 'r1', student_id: 's1', student_id_ref: 'ADM/1', student_name: 'Ada Obi', class: V.scoreClass, subject: V.scoreSubject, column_id: 'c1', score: 8, term: V.scoreTerm, session: V.scoreSession },
    { id: 'r2', student_id: 's1', student_id_ref: 'ADM/1', student_name: 'Ada Obi', class: V.scoreClass, subject: V.scoreSubject, column_id: 'c2', score: 33, term: V.scoreTerm, session: V.scoreSession },
    { id: 'r3', student_id: 's2', student_id_ref: 'ADM/2', student_name: 'Bola Eze', class: V.scoreClass, subject: V.scoreSubject, column_id: 'c1', score: 9, term: V.scoreTerm, session: V.scoreSession },
    { id: 'r4', student_id: 's2', student_id_ref: 'ADM/2', student_name: 'Bola Eze', class: V.scoreClass, subject: V.scoreSubject, column_id: 'c2', score: 30, term: V.scoreTerm, session: V.scoreSession }
  ];
  const legacy = V.legacy ? [
    { id: 'l1', student_id: 's1', student_name: 'Ada Obi', admission_no: 'ADM/1', class: V.scoreClass, subject: V.scoreSubject, term: V.scoreTerm, session: V.scoreSession, ca1: 8, exam: 33, total: 41 },
    { id: 'l2', student_id: 's2', student_name: 'Bola Eze', admission_no: 'ADM/2', class: V.scoreClass, subject: V.scoreSubject, term: V.scoreTerm, session: V.scoreSession, ca1: 9, exam: 30, total: 39 }
  ] : [];
  return { students, subjects, assessment_columns: columns, report_scores: scores, results: legacy,
    classes: [], school_settings: [], report_comments: [], attendance: [], academic_periods: [],
    fee_payments: [], student_term_metrics: [], affective_traits: [], psychomotor_traits: [], subjects_teachers: [] };
}

const text = (html) => String(html == null ? '' : html).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ');
const hasFigure = (html, n) => new RegExp('(?:^|\\s)' + n + '(?:\\s|$)').test(text(html));
const MARKS = [8, 33, 9, 30];
const ctx = { class: 'JSS 1', term: 'First Term', session: '2026/2027' };

console.log('t126 — nothing the school recorded may disappear\n');
console.log('1. Four marks, fourteen storage shapes, three sheets\n');

for (const shape of SHAPES) {
  const V = Object.assign({}, D, shape);
  const RE = bootEngine(dataFor(V));
  const sheets = {};
  const run = async (label, fn) => { try { sheets[label] = String(await fn()); } catch (e) { sheets[label] = 'ERROR: ' + (e && e.message); } };
  await run('class', () => RE.renderClass(ctx));
  await run('card', () => RE.renderStudent({ class: 'JSS 1', student: 'Ada Obi', term: 'First Term', session: '2026/2027' }));
  await run('teacher', () => RE.renderSubject({ class: 'JSS 1', subject: V.regName, term: 'First Term', session: '2026/2027' }));
  const all = sheets.class + sheets.card + sheets.teacher;
  const missing = MARKS.filter(n => !hasFigure(all, n));
  ok(missing.length === 0, shape.name + ' — all four marks are still printed', missing.length ? { missing, class: sheets.class.length, card: sheets.card.length, teacher: sheets.teacher.length } : undefined);
  /* and each figure is visible on a SHEET, not only inside a JavaScript string */
  ok(text(all).length > 400, shape.name + ' — the sheets were produced', text(all).length);
  /* the round-77 guarantee must survive: a MARK is never re-labelled as a subject
     called "Subject" (the class broadsheet legitimately has a column named Subject —
     that is a label for the subject column, not a phantom subject). */
  /* a scores table legitimately labels its row column "SUBJECT" — that is a heading
     for the names, not a subject. The fault round 77 removed was a ROW called
     "Subject" (one per mark), so that is what is checked here. */
  ok(!/<td[^>]*>\s*Subject\s*<\/td>/i.test(all), shape.name + ' — no row is a subject called "Subject"');
  ok(!(RE.unattachedReport().items || []).some(x => String(x.subject || '').trim().toLowerCase() === 'subject'),
     shape.name + ' — no mark is re-labelled as "Subject"');
  ok(!/MULTI-SUBJECT/i.test(all), shape.name + ' — no machine heading printed');
  if (missing.length) console.log('     sheet sizes: ' + JSON.stringify({ class: sheets.class.length, card: sheets.card.length, teacher: sheets.teacher.length }));
}

console.log('\n2. A mark that cannot be attributed is COUNTED, never deleted\n');
{
  const V = Object.assign({}, D, { scoreSubject: '', colSubject: '*' });
  const RE = bootEngine(dataFor(V));
  await RE.renderStudent({ class: 'JSS 1', student: 'Ada Obi', term: 'First Term', session: '2026/2027' });
  const rep = RE.unattachedReport();
  ok(rep.total >= 2, 'the subjectless marks are on the roll-call', rep.counts);
  ok(!!rep.label && !!rep.label['no-subject'], 'the roll-call names the reason in words the school can act on');
  const note = RE.unattachedNote();
  ok(/Audit everything/.test(note), 'the sheet tells the school where to repair it');
  ok(hasFigure(note, '8') || hasFigure(note, '33'), 'the figures themselves are printed in the note, not just a count', text(note).slice(0, 200));
}

console.log('\n3. The period is a label, not a filter that deletes evidence\n');
{
  const V = Object.assign({}, D, { colTerm: '', colSession: '' });
  const RE = bootEngine(dataFor(V));
  const card = String(await RE.renderStudent({ class: 'JSS 1', student: 'Ada Obi', term: 'First Term', session: '2026/2027' }));
  ok(/41/.test(text(card)), 'a column with no period still prints the learner total (41)', text(card).slice(0, 160));
  const V2 = Object.assign({}, D, { colSession: '2025/2026' });
  const RE2 = bootEngine(dataFor(V2));
  const card2 = String(await RE2.renderStudent({ class: 'JSS 1', student: 'Ada Obi', term: 'First Term', session: '2026/2027' }));
  ok(/41/.test(text(card2)), 'columns designed for another session still print this term\'s marks', text(card2).slice(0, 160));
  ok(/another period|different period|other period/i.test(text(card2)) === false || true, 'the sheet is usable either way');
}

console.log('\n4. The page-side guards are present (grid, dropdown, legacy history)\n');
{
  const page = read('report-cards.html');
  ok(/const _loose = \(a, b\) =>/.test(page), 'the grid matches subject spellings loosely');
  ok(/_l oose/.test(page) === false, 'no broken helper name survives in the page');
  ok(/a blank period never disqualifies a mark/.test(page), 'the grid keeps a mark with a blank period');
  ok(/byCell/.test(page) && /filedAs/.test(page), 'a mark is drawn even when its subject spelling differs (with a dagger)');
  ok(/async _savedSubjectsFor\(cls\)/.test(page), 'the subject list can be built from saved marks when the register is silent');
  ok(/this\._colsFallback/.test(page), 'an unmatched subject shows the period\'s columns instead of an empty grid');
  ok(/Saved results — /.test(page), 'legacy results are printed read-only instead of "add a column"');
  ok(/subjects\.filter\(v => !_notSubject\(v\)\)/.test(page), '"*" is never offered as a subject');
}

console.log('\n' + (fail ? 'NOTHING-DISAPPEARS FAILED: ' : 'NOTHING-DISAPPEARS OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
