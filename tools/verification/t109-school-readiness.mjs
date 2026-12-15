/* t109 — round 70, item 12: the whole-school readiness roll-up.
   Proves the four axes (learners/classes/departments/teachers), the four
   buckets (done/undone/errors/adjustments) and the single verdict. */
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const root = path.resolve(process.argv[2] || '.');
const R = require(path.join(root, 'assets/js/school-readiness.js'));
let pass = 0; const bad = [];
const ok = (c, m) => c ? pass++ : bad.push(m);

const learners = [
  { id: '1', full_name: 'Ada', class: 'JSS 1A' },
  { id: '2', full_name: 'Bob', class: 'JSS 1A' },
  { id: '3', full_name: 'Chidi', class: 'SSS 2S', department: 'Science' },
  { id: '4', full_name: 'Ngozi', class: 'SSS 2C', department: 'Commercial' },
  { id: '5', full_name: 'Left', class: 'JSS 1A', status: 'left' }
];
const classes = [{ name: 'JSS 1A', class_teacher: 'Mrs Okafor' }, { name: 'SSS 2S', class_teacher: 'Mr Bello' }, { name: 'SSS 2C' }];
const results = [
  { class: 'JSS 1A', roster: 2, verdict: 'READY', score: 100, blockers: [], warnings: [], info: [{ text: '2 learners · 20 marks' }] },
  { class: 'SSS 2S', roster: 1, verdict: 'NOT READY', score: 64, blockers: [{ code: 'missing-marks', text: 'Chidi has no mark in Physics' }], warnings: [] },
  { class: 'SSS 2C', roster: 1, verdict: 'READY (with warnings)', score: 88, blockers: [], warnings: [{ code: 'missing-metrics', text: 'Ngozi has no height/weight' }] }
];
const roll = R.rollup({ results, learners, classes, term: 'First Term', session: '2026/2027' });

ok(roll.totals.classes === 3, 'three classes rolled up');
ok(roll.totals.learners === 4, 'a learner who has left is not counted, got ' + roll.totals.learners);
ok(roll.totals.blocked === 1 && roll.totals.ready === 2, 'one blocked class, two ready');
ok(roll.canGenerate === false, 'one blocker means results cannot be generated');
ok(/CANNOT BE GENERATED/.test(roll.headline), 'the headline must say so plainly');
ok(roll.byClass.every(c => c.teacher), 'every class row names its teacher or says unassigned');
ok(roll.byClass.find(c => c.class === 'JSS 1A').teacher === 'Mrs Okafor', 'the class teacher is carried through');
ok(roll.byDepartment.some(d => d.department === 'Science' && d.learners === 1), 'a department with one learner is rolled up');
ok(roll.byDepartment.some(d => d.department === 'Commercial'), 'a second department appears');
ok(roll.byTeacher.find(t => t.teacher === 'Mr Bello').blockedClasses === 1, 'a blocked class is charged to its teacher');
ok(roll.undone.some(u => /Physics/.test(u.text)), 'the missing mark is listed as undone');
ok(roll.adjustments.length > 0, 'generation adjustments are stated');
ok(roll.errors.length === 0, 'a plain missing mark is not mislabelled as a hard error');

/* unaudited class = the silent-absence fault */
const r2 = R.rollup({ results: results.slice(0, 1), learners, classes, term: 'T', session: 'S' });
ok(r2.byClass.some(c => c.class === 'SSS 2S' && c.verdict === 'NOT AUDITED'), 'a class with learners that was never audited is reported, not dropped');
ok(r2.canGenerate === false, 'an unaudited class blocks generation');

/* the happy path */
const r3 = R.rollup({ results: [{ class: 'JSS 1A', roster: 2, verdict: 'READY', blockers: [], warnings: [], info: [] }], learners: learners.slice(0, 2), classes, term: 'T', session: 'S' });
ok(r3.canGenerate === true && /CAN BE GENERATED/.test(r3.headline), 'a clean school says results can be generated');

/* no class at all */
const r4 = R.rollup({ results: [], learners: [], classes: [], term: '', session: '' });
ok(r4.canGenerate === false && r4.errors.some(e => /no class was audited/i.test(e.text)), 'an empty sweep is an error, never a pass');

/* outputs */
const csv = R.csv(roll);
ok(/^axis,name,classes,learners,verdict,blockers,warnings/.test(csv), 'CSV has a header row');
ok(csv.split('\n').length > 5, 'CSV carries rows');
ok(/class|department|teacher/.test(csv), 'CSV carries all three axes');
const html = R.html(roll);
ok(/Whole-school result readiness/.test(html) && /Per department/.test(html) && /Per teacher/.test(html), 'the panel shows all three axes');
ok(/DONE|Done/.test(html) && /Undone/.test(html) && /Adjustments/.test(html), 'the panel shows the four buckets');
const text = R.reportText(roll);
ok(/UNDONE \(/.test(text) && /ADJUSTMENTS/.test(text), 'the plain-text report carries the buckets');
ok(R.teacherOf({ teacher_name: 'Mr Bello' }) === 'Mr Bello' && R.teacherOf({}) === '(unassigned)', 'teacher attribution is tolerant of column naming');

if (bad.length) { console.log('SCHOOL READINESS FAILED — ' + pass + ' passed, ' + bad.length + ' failed'); bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
console.log('SCHOOL READINESS OK — ' + pass + ' assertions, 0 failed');
