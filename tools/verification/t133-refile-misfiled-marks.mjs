/* t133 — RE-FILE THE MARKS THAT WERE PUT IN ANOTHER CLASS'S COLUMN.
   (V13.9 round 85 — the pending task named in round 84's audit.)

   Round 84 stopped the pushes from writing into another class's column, but the
   marks written BEFORE it are still sitting there: a C/A 2 for a JSS 1 learner in
   SSS 3's C/A 2 container, a CBT mark in SSS 2's, and the card cannot print them as
   this class's marks because the container is another class's.

   The plan builder behind the "↪ Re-file marks filed under another class" button is a
   PURE function (`SCCardVisibility.planRefile`) so it can be proved here: no DOM, no
   database, real column/row shapes. It must

     1. move a mark out of another class's container into THIS class's container of
        the same heading, or the school-wide one when this class has none;
     2. never move a mark that is already in the right place;
     3. never overwrite: a destination that already holds a mark for the same learner
        and subject is a CONFLICT, reported and left alone;
     4. never touch another class's learner;
     5. report a mark with no possible destination instead of dropping it.
*/
import fs from 'node:fs';
import path from 'node:path';

const H = new URL('.', import.meta.url).pathname;
const ROOT = H.replace(/tools\/verification\/$/, '');
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS ' + m)) : (fail++, console.log('  FAIL ' + m + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 300)))); };

/* a browser-shaped global, enough to load the two browser files */
global.window = global;
global.document = { addEventListener() { }, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, appendChild() { }, setAttribute() { }, classList: { add() { }, remove() { } } }), body: { appendChild() { } } };
global.localStorage = { getItem: () => null, setItem() { }, removeItem() { } };

const scopeSrc = fs.readFileSync(path.join(ROOT, 'assets/js/column-scope.js'), 'utf8');
new Function('window', scopeSrc + '\n;')(global);
const visSrc = fs.readFileSync(path.join(ROOT, 'assets/js/card-visibility.js'), 'utf8');
new Function('window', 'document', 'localStorage', visSrc + '\n;')(global, global.document, global.localStorage);
const CV = global.SCCardVisibility;
ok(!!CV && typeof CV.planRefile === 'function', 'the plan builder is exported for test', typeof (CV && CV.planRefile));

const TERM = 'First Term', SESS = '2026/2027';
const cols = [
  { id: 'a1', name: 'Assignment', class: '*', subject: '*', term: TERM, session: SESS, position: 0, max_mark: 10 },
  { id: 'c2j1', name: 'C/A 2', class: 'JSS 1', subject: '*', term: TERM, session: SESS, position: 1, max_mark: 10 },
  { id: 'c2s3', name: 'C/A 2', class: 'SSS 3', subject: '*', term: TERM, session: SESS, position: 1, max_mark: 10 },
  { id: 'cbj1', name: 'CBT Exam', class: 'JSS 1', subject: '*', term: '1st Term', session: '2026-2027', position: 2, max_mark: 20 },
  { id: 'cbs2', name: 'CBT Exam', class: 'SSS 2', subject: '*', term: TERM, session: SESS, position: 2, max_mark: 20 },
  { id: 'pp', name: 'Paper Exam', class: '*', subject: '*', term: TERM, session: SESS, position: 3, max_mark: 40 }
];
const roster = [
  { id: 's1', full_name: 'Ada Obi', admission_no: 'GoSA/1', class: 'JSS 1', status: 'active' },
  { id: 's2', full_name: 'Bola Eze', admission_no: 'GoSA/2', class: 'JSS 1', status: 'active' },
  { id: 's3', full_name: 'Sol Ade', admission_no: 'GoSA/4', class: 'SSS 3', status: 'active' }
];
const row = (id, col, sid, ref, name, subj, score, cls) => ({ id, column_id: col, student_id: sid, student_id_ref: ref, student_name: name, subject: subj, score, term: TERM, session: SESS, class: cls });
const scores = [
  row('r1', 'c2s3', 's1', 'GoSA/1', 'Ada Obi', 'Mathematics', 7, 'JSS 1'),   /* JSS 1 mark in SSS 3's column */
  row('r2', 'cbs2', 's1', 'GoSA/1', 'Ada Obi', 'Mathematics', 18, 'JSS 1'),  /* JSS 1 CBT in SSS 2's column */
  row('r3', 'a1', 's1', 'GoSA/1', 'Ada Obi', 'Mathematics', 8, 'JSS 1'),     /* already correct */
  row('r4', 'c2j1', 's3', 'GoSA/4', 'Sol Ade', 'Mathematics', 9, 'SSS 3'),   /* another class's learner */
  row('r5', 'c2s3', 's2', 'GoSA/2', 'Bola Eze', 'English Language', 6, 'JSS 1')  /* no JSS 1 C/A 2 mark for him yet */
];
/* Ada already has a mark in her own CBT column → the misfiled CBT is a conflict */
scores.push(row('r6', 'cbj1', 's1', 'GoSA/1', 'Ada Obi', 'Mathematics', 15, 'JSS 1'));

const plan = CV.planRefile(cols, scores, roster, { class: 'JSS 1', term: TERM, session: SESS });
console.log('  plan:', JSON.stringify(plan.counts), '→', plan.move.map(m => m.who.full_name + ':' + m.from.id + '→' + m.to.id).join(', '));
console.log('  conflicts:', plan.conflict.map(c => (c.row.student_name || '') + ' ' + c.reason).join(' | '));

/* 1. the two misfiled marks are found and pointed at the right containers */
const m1 = plan.move.find(m => m.row.id === 'r1');
const m5 = plan.move.find(m => m.row.id === 'r5');
ok(!!m1 && m1.to.id === 'c2j1', 'a JSS 1 C/A 2 filed under SSS 3 moves into JSS 1\'s C/A 2', m1 && { from: m1.from.id, to: m1.to.id });
ok(!!m5 && m5.to.id === 'c2j1', 'and so does a second learner\'s, into the same heading', m5 && { from: m5.from.id, to: m5.to.id });

/* 2. a mark already in the right place is not moved */
ok(!plan.move.some(m => m.row.id === 'r3'), 'a mark already in the school-wide Assignment column is left alone');

/* 3. never overwrite: Ada already has a CBT mark of her own */
const conflict = plan.conflict.find(c => c.row.id === 'r2');
ok(!!conflict && /already holds a mark/.test(conflict.reason), 'the misfiled CBT is a CONFLICT, not an overwrite', conflict && conflict.reason);

/* 4. another class's learner is never touched */
ok(!plan.move.some(m => m.row.id === 'r4') && !plan.conflict.some(c => c.row.id === 'r4'),
  'an SSS 3 learner\'s mark is not this class\'s business', plan.counts);

/* 5. a heading with no column for this class at all is reported, not dropped */
const colsNoCB = cols.filter(c => c.id !== 'cbj1');
const plan2 = CV.planRefile(colsNoCB, [scores[1]], roster, { class: 'JSS 1', term: TERM, session: SESS });
ok(plan2.move.length === 0 && plan2.conflict.length === 1 && /no column/.test(plan2.conflict[0].reason),
  'with no column of that heading for this class the mark is NAMED, never silently dropped', plan2.conflict[0] && plan2.conflict[0].reason);

/* 6. a column whose period is spelled differently is still a valid destination */
const ada2 = CV.planRefile(cols, [row('r7', 'c2s3', 's1', 'GoSA/1', 'Ada Obi', 'Mathematics', 4, 'JSS 1')], roster, { class: 'JSS 1', term: TERM, session: SESS });
ok(ada2.move.length === 1 && ada2.move[0].to.id === 'c2j1', 'the move follows the heading, not the spelling', ada2.counts);

/* 7. the plan is a plan: nothing in the input was mutated */
ok(scores[0].column_id === 'c2s3' && scores[1].column_id === 'cbs2', 'the plan changes nothing by itself', { r1: scores[0].column_id, r2: scores[1].column_id });

console.log('\n' + (fail ? 'ROUND 85 FAILED: ' : 'ROUND 85 OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
