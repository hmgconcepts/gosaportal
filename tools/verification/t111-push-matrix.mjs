/* t111 — round 70, items 5 + 7 + 11: the five-category push matrix.
   Every category reaches its own existing column; a multi-subject CBT splits
   into its component subjects; nothing is created; nothing is quietly dropped;
   the post-push report names every category. */
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const root = path.resolve(process.argv[2] || '.');
globalThis.SCSubjects = require(path.join(root, 'assets/js/subject-scope.js'));
const P = require(path.join(root, 'assets/js/push-matrix.js'));
let pass = 0; const bad = [];
const ok = (c, m) => c ? pass++ : bad.push(m);

/* 1. the four categories, in every spelling a school uses */
const cases = {
  assignment: ['Assignment', 'Assignment 1', 'Homework', 'Project work'],
  ca: ['CA', 'CA 1', 'CA 2', '1st CA', '2nd Test', 'Continuous Assessment', 'Class Work', 'Quiz'],
  midterm: ['Midterm', 'MID TERM CA', 'Half term test', 'Midterm Test'],
  exam: ['CBT Exam', 'Terminal Exam', 'EXAM', 'Objective Paper', 'CBT']
};
Object.keys(cases).forEach(cat => {
  cases[cat].forEach(label => ok(P.categoryOf(label) === cat, '"' + label + '" must be ' + cat + ', got ' + P.categoryOf(label)));
  ok(P.categoryOf({ name: cases[cat][0] }) === cat, 'an object with a name is categorised too (' + cat + ')');
});
ok(P.categoryOf('MULTI-SUBJECT') === 'other', 'the multi-subject label is not a category');
ok(P.isMultiSubject('MULTI-SUBJECT') && P.isMultiSubject('multi subject: Maths / English') && !P.isMultiSubject('Mathematics'), 'multi-subject labels are recognised');

/* 2. a multi-subject row is a COLLECTION of real subjects, never one subject */
const reg = ['Mathematics', 'English Language', 'Basic Science', 'Further Mathematics'];
ok(JSON.stringify(P.splitSubject('MULTI-SUBJECT: Mathematics / English Language', reg)) === JSON.stringify(['Mathematics', 'English Language']), 'a labelled multi-subject splits into both');
ok(JSON.stringify(P.splitSubject({ Mathematics: 80, 'English Language': 70 }, reg)) === JSON.stringify(['Mathematics', 'English Language']), 'a subject_scores object splits by key');
ok(JSON.stringify(P.splitSubject('Mathematics+English Language', reg)) === JSON.stringify(['Mathematics', 'English Language']), 'a plus-joined label splits');
ok(P.splitSubject('MULTI-SUBJECT', reg).length === 0, 'a bare multi-subject label with no components yields NO subject rather than a fake one');
ok(JSON.stringify(P.splitSubject('Further Mathematics', reg)) === JSON.stringify(['Further Mathematics']), 'a real subject whose name contains a space survives whole');
ok(P.splitSubject('maths', reg)[0] === 'Mathematics', 'a short spelling resolves to the registered subject where the register can prove it');

/* 3. the destination is the admin's column, never a new one */
const cols = [
  { id: 'a1', name: 'ASSIGNMENT', subject: 'Mathematics', kind: 'assignment', term: 'First Term', session: '2026/2027', max_mark: 10, position: 1 },
  { id: 'c1', name: 'CA 1', subject: 'Mathematics', term: 'First Term', session: '2026/2027', max_mark: 10, position: 2 },
  { id: 'm1', name: 'MIDTERM', subject: 'Mathematics', kind: 'midterm', term: 'First Term', session: '2026/2027', max_mark: 20, position: 3 },
  { id: 'e1', name: 'EXAM', subject: 'Mathematics', kind: 'exam', term: 'First Term', session: '2026/2027', max_mark: 60, position: 4 },
  { id: 'c2', name: 'CA 1', subject: 'English Language', term: 'First Term', session: '2026/2027', max_mark: 10, position: 2 },
  { id: 'm2', name: 'MIDTERM', subject: 'English Language', kind: 'midterm', term: 'First Term', session: '2026/2027', max_mark: 20, position: 3 },
  { id: 'x9', name: 'CA 1', subject: 'Mathematics', term: 'Second Term', session: '2026/2027', max_mark: 10, position: 2 },
  { id: 's1', name: 'CA 1', subject: 'Basic Science', class: '*', term: 'First Term', session: '2026/2027', max_mark: 10, position: 2 }
];
const dest = (subject, category) => P.resolveDestination({ columns: cols, subject, category, klass: 'JSS 1A', term: 'First Term', session: '2026/2027' }).column;
ok((dest('Mathematics', 'assignment') || {}).id === 'a1', 'an assignment lands in the assignment column');
ok((dest('Mathematics', 'ca') || {}).id === 'c1', 'a CA lands in the CA column');
ok((dest('Mathematics', 'midterm') || {}).id === 'm1', 'a midterm lands in the midterm column');
ok((dest('Mathematics', 'exam') || {}).id === 'e1', 'an exam lands in the exam column');
ok(dest('Mathematics', 'ca').id !== 'x9', 'a column from another term is never chosen');
ok((dest('Basic Science', 'ca') || {}).id === 's1', 'a school-wide column applies to every class');
ok(dest('Physics', 'ca') === null, 'a subject with no column resolves to null, not a new column');
ok(P.resolveDestination({ columns: cols, subject: 'Mathematics', category: 'ca', klass: 'JSS 1A', term: 'First Term', session: '2026/2027' }).ambiguous === 0, 'one column per subject+category+period is unambiguous');

/* 4. the plan: all categories, every learner accounted for */
const roster = [{ id: 's1', full_name: 'Ada', admission_no: 'A1' }, { id: 's2', full_name: 'Bob', admission_no: 'A2' }, { id: 's3', full_name: 'Chidi', admission_no: 'A3' }];
const results = [
  { student_id: 's1', student_name: 'Ada', subject: 'Mathematics', purpose: 'assignment', score: 9 },
  { student_id: 's1', student_name: 'Ada', subject: 'Mathematics', purpose: 'ca', score: 8 },
  { student_id: 's1', student_name: 'Ada', subject: 'MULTI-SUBJECT', subject_scores: { Mathematics: 17, 'English Language': 15 }, purpose: 'midterm' },
  { student_id: 's2', student_name: 'Bob', subject: 'Mathematics', purpose: 'terminal exam', score: 44 },
  { student_id: 's2', student_name: 'Bob', subject: 'MULTI-SUBJECT', subject_scores: { Mathematics: 12, 'English Language': 11 }, purpose: 'midterm' },
  { student_id: 's9', student_name: 'Ghost', subject: 'Mathematics', purpose: 'ca', score: 5 }
];
const plan = P.plan({ results, columns: cols, register: reg, roster, klass: 'JSS 1A', term: 'First Term', session: '2026/2027' });
ok(plan.createsColumns === false, 'the plan declares that it creates no columns');
const wrote = plan.lines.filter(l => l.action === 'write');
ok(wrote.every(l => ['a1', 'c1', 'm1', 'e1', 'c2', 'm2', 's1'].includes(l.column)), 'every line targets one of the admin columns');
ok(plan.byCategory.assignment.lines === 1, 'one assignment line');
ok(plan.byCategory.ca.lines === 1, 'one CA line');
ok(plan.byCategory.midterm.lines === 4, 'the two multi-subject midterms split into 4 subject lines, got ' + plan.byCategory.midterm.lines);
ok(plan.byCategory.exam.lines === 1, 'one exam line');
ok(plan.splitNotes.length === 2 && plan.splitNotes[0].into.length === 2, 'both multi-subject rows are reported as split');
ok(plan.omissions.some(o => /Ghost/.test(o.student)), 'a result whose learner is not on the roster is an omission, not a silent drop');
ok(plan.omittedLearners.some(o => o.name === 'Chidi'), 'a roster learner with no result is listed as blank, not zeroed');
ok(plan.missingColumns.length === 0, 'nothing is missing for this class, got ' + JSON.stringify(plan.missingColumns));

/* a subject with no column must be reported and NOT written */
const plan2 = P.plan({ results: [{ student_id: 's1', student_name: 'Ada', subject: 'Physics', purpose: 'ca', score: 7 }], columns: cols, register: ['Physics'], roster, klass: 'JSS 1A', term: 'First Term', session: '2026/2027' });
ok(plan2.missingColumns.length === 1, 'a subject with no column is reported');
ok(plan2.lines.every(l => l.column === null), 'nothing is written for a missing column');

/* 5. the push writes, reads back and reports per category */
function fakeDb(opts) {
  const rows = [];
  return {
    rows,
    from(table) {
      return {
        upsert: async (r) => { if (opts && opts.failOn && opts.failOn(r)) return { error: { message: 'boom' } }; rows.push(r); return { error: null }; },
        select: () => ({ in: () => ({ limit: async () => ({ data: (opts && opts.noReadBack) ? [] : rows.map(x => ({ column_id: x.column_id, student_id: x.student_id, score: x.score })) }) }) })
      };
    }
  };
}
let db = fakeDb();
let res = await P.push(db, plan, {});
ok(res.written === 7, 'all seven marks are written, got ' + res.written);
ok(res.failed === 0, 'no failures');
ok(res.verified === 7, 'all seven are proven by read-back, got ' + res.verified);
ok(res.createdColumns === 0, 'the push reports zero columns created');
ok(res.ok === true, 'the push reports OK');
ok(db.rows.every(r => r.term === 'First Term' && r.session === '2026/2027'), 'every written mark carries its period');
const text = P.reportText(res, plan);
ok(/PUSH REPORT — OK/.test(text), 'the report states the verdict');
ok(/columns created by this push: 0/.test(text), 'the report states zero columns created');
['Assignment', 'CA', 'Midterm', 'CBT'].forEach(label => ok(new RegExp('— ' + label).test(text), 'the report has a section for ' + label));
ok(/learners on the roster with no result/i.test(text) && /Chidi/.test(text), 'the report lists the learner left blank');
ok(/Multi-subject rows split/.test(text) && /Mathematics \+ English Language/.test(text), 'the report shows what a multi-subject row became');

/* a push that cannot be read back must fail loudly */
res = await P.push(fakeDb({ noReadBack: true }), plan, {});
ok(res.ok === false && res.errors.some(e => /could not be read back|read back/i.test(e)), 'an unprovable push is a failure, not a pass');

/* a failing row is counted per category, not swallowed */
res = await P.push(fakeDb({ failOn: r => r.subject === 'English Language' }), plan, {});
ok(res.failed === 2 && res.perCategory.midterm.failed === 2, 'failures are counted per category, got ' + res.failed);
ok(res.ok === false, 'any failed write fails the push');

/* nothing to do must never look like success */
res = await P.push(fakeDb(), { lines: [], counts: {}, categories: P.CATS }, {});
ok(res.ok === false && /nothing would change/.test(res.errors.join(' ')), 'an empty plan fails loudly');

if (bad.length) { console.log('PUSH MATRIX FAILED — ' + pass + ' passed, ' + bad.length + ' failed'); bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
console.log('PUSH MATRIX OK — ' + pass + ' assertions, 0 failed');
