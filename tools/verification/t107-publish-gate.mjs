/* t107 — THE PUBLISH GATE (V12.94 round 69).
   Practice for releasing a result set is Prepare → Validate → Approve → Release, and a
   release is refused while an exception is unexplained. This runs the shipped
   result-readiness module against two fixtures: a broken class, which must be refused
   with every fault NAMED, and a clean class, which must be declared ready. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 260))); } };

const TERM = 'First Term', SESS = '2026/2027';
const base = {
  students: [
    { id: 'a', full_name: 'Ada Obi', admission_no: 'G/1', class: 'JSS 2', status: 'active' },
    { id: 'b', full_name: 'Bola Eze', admission_no: 'G/2', class: 'JSS 2', status: 'active' },
    { id: 'c', full_name: 'Chika Nwosu', admission_no: 'G/3', class: 'JSS 2', status: 'active' }
  ],
  subjects: [{ name: 'Mathematics' }, { name: 'Basic Science' }],
  assessment_columns: [
    { id: 'c1', class: '*', subject: '*', term: TERM, session: SESS, name: 'Attendance', max_mark: 5, position: 1 },
    { id: 'c2', class: '*', subject: '*', term: TERM, session: SESS, name: 'C/A 1', max_mark: 10, position: 2 },
    { id: 'c3', class: '*', subject: 'Mathematics', term: TERM, session: SESS, name: 'C/A 1', max_mark: 10, position: 3 }
  ],
  report_scores: [
    { id: 'r1', column_id: 'c1', student_id: 'a', student_id_ref: 'G/1', student_name: 'Ada Obi', class: 'JSS 2', subject: 'Mathematics', term: TERM, session: SESS, score: 4 },
    { id: 'r2', column_id: 'c2', student_id: 'a', student_id_ref: 'G/1', student_name: 'Ada Obi', class: 'JSS 2', subject: 'Mathematics', term: TERM, session: SESS, score: 9 },
    { id: 'r3', column_id: 'c2', student_id: 'b', student_id_ref: 'G/2', student_name: 'Bola Eze', class: 'JSS 2', subject: 'Mathematics', term: TERM, session: SESS, score: 40 },
    /* the same figure stored under a second column with the same heading */
    { id: 'r3b', column_id: 'c3', student_id: 'a', student_id_ref: 'G/1', student_name: 'Ada Obi', class: 'JSS 2', subject: 'Mathematics', term: TERM, session: SESS, score: 9 },
    { id: 'r4', column_id: 'c2', student_id: 'b', student_id_ref: 'G/2', student_name: 'Bola Eze', class: 'JSS 2', subject: 'aquatic habitat', term: TERM, session: SESS, score: 5 },
    { id: 'r5', column_id: 'c2', student_id: 'zz', student_id_ref: 'G/9', student_name: 'Stray', class: 'SSS 3', subject: 'Mathematics', term: TERM, session: SESS, score: 5 }
  ],
  report_comments: [{ student_id: 'a', term: TERM, session: SESS, class_teacher_comment: 'Good', principal_comment: '' }],
  affective_traits: [{ student_id: 'a', term: TERM, session: SESS, ratings: {} }],
  psychomotor_traits: [],
  student_term_metrics: [],
  attendance: [{ student_id: 'a', class: 'JSS 2', date: '2026-09-07', status: 'present', term: TERM, session: SESS }],
  classes: [{ name: 'JSS 2' }]
};

function client(data) {
  function from(table) {
    const q = { _eq: [], _in: [], _l: 50000,
      select() { return q; }, order() { return q; }, limit(n) { q._l = n; return q; },
      eq(k, v) { q._eq.push([k, v]); return q; }, in(k, v) { q._in.push([k, v]); return q; },
      update() { return { eq: () => Promise.resolve({ error: null }) }; },
      delete() { return { eq: () => Promise.resolve({ error: null }) }; },
      maybeSingle() { return Promise.resolve({ data: apply()[0] || null, error: null }); },
      then(res, rej) { return Promise.resolve({ data: apply(), error: null }).then(res, rej); } };
    function apply() {
      let out = (data[table] || []).slice();
      for (const [k, v] of q._eq) out = out.filter(r => String(r[k]) === String(v));
      for (const [k, v] of q._in) out = out.filter(r => v.map(String).includes(String(r[k])));
      return out.slice(0, q._l);
    }
    return q;
  }
  return { from, rpc: async () => ({ data: { ok: true }, error: null }) };
}

global.window = global;
global.document = { createElement: () => ({ style: {}, appendChild() {}, click() {}, remove() {}, setAttribute() {} }), body: { appendChild() {} } };
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
global.toast = () => { };
global.SCSubjects = (await import(path.join(root, 'assets/js/subject-scope.js'))).default || globalThis.SCSubjects;
const src = fs.readFileSync(path.join(root, 'assets/js/result-readiness.js'), 'utf8');
new Function('window', src)(global);
const RR = global.RR;

console.log('t107 — the publish gate\n');

console.log('1. A broken class is refused, and every fault is named');
global.sb = client(base);
const r = await RR.auditClass('JSS 2', TERM, SESS);
const codes = (r.blockers || []).map(b => b.code).concat((r.warnings || []).map(w => w.code));
ok(r.ready === false, 'the class is NOT ready', r.verdict);
ok(/NOT READY/.test(r.verdict), 'and says so plainly', r.verdict);
ok(codes.includes('silent-learners'), 'a learner with no mark at all is a blocker', codes);
ok(codes.includes('over-max'), 'a mark above the column maximum is a blocker', codes);
ok(codes.includes('duplicate-columns'), 'the same figure stored twice under one heading is a blocker', codes);
ok(codes.includes('stray-marks'), 'a mark belonging to another class is a blocker', codes);
ok(codes.includes('unregistered-headings'), 'a heading that is not a subject is reported', codes);
ok(codes.includes('no-attendance') === false, 'attendance exists here, so that is not raised');
ok(codes.includes('missing-comments'), 'missing class-teacher comments are reported', codes);
ok(codes.includes('missing-psychomotor'), 'missing psychomotor ratings are reported', codes);
ok(r.score < 100, 'the readiness score reflects the faults', r.score);

console.log('\n2. A clean class is declared ready');
const clean = JSON.parse(JSON.stringify(base));
clean.report_scores = [
  { id: 'q1', column_id: 'c1', student_id: 'a', student_id_ref: 'G/1', student_name: 'Ada Obi', class: 'JSS 2', subject: 'Mathematics', term: TERM, session: SESS, score: 4 },
  { id: 'q2', column_id: 'c2', student_id: 'a', student_id_ref: 'G/1', student_name: 'Ada Obi', class: 'JSS 2', subject: 'Mathematics', term: TERM, session: SESS, score: 9 },
  { id: 'q3', column_id: 'c1', student_id: 'b', student_id_ref: 'G/2', student_name: 'Bola Eze', class: 'JSS 2', subject: 'Mathematics', term: TERM, session: SESS, score: 5 },
  { id: 'q4', column_id: 'c2', student_id: 'b', student_id_ref: 'G/2', student_name: 'Bola Eze', class: 'JSS 2', subject: 'Mathematics', term: TERM, session: SESS, score: 8 },
  { id: 'q5', column_id: 'c1', student_id: 'c', student_id_ref: 'G/3', student_name: 'Chika Nwosu', class: 'JSS 2', subject: 'Mathematics', term: TERM, session: SESS, score: 3 },
  { id: 'q6', column_id: 'c2', student_id: 'c', student_id_ref: 'G/3', student_name: 'Chika Nwosu', class: 'JSS 2', subject: 'Mathematics', term: TERM, session: SESS, score: 7 }
];
clean.assessment_columns = clean.assessment_columns.filter(c => c.id !== 'c3');
clean.report_comments = clean.students.map(s => ({ student_id: s.id, term: TERM, session: SESS, class_teacher_comment: 'Steady work', principal_comment: 'Good' }));
clean.affective_traits = clean.students.map(s => ({ student_id: s.id, term: TERM, session: SESS, ratings: {} }));
clean.psychomotor_traits = clean.students.map(s => ({ student_id: s.id, term: TERM, session: SESS, ratings: {} }));
clean.attendance = clean.students.map(s => ({ student_id: s.id, class: 'JSS 2', date: '2026-09-07', status: 'present', term: TERM, session: SESS }));
global.sb = client(clean);
const good = await RR.auditClass('JSS 2', TERM, SESS);
ok(good.ready === true, 'the clean class passes every blocker', (good.blockers || []).map(b => b.code));
ok(/^READY/.test(good.verdict), 'its verdict says READY', good.verdict);
ok(good.score >= 90, 'and its score is high', good.score);

console.log('\n3. The whole-school table and the CSV exist');
RR._last = [r, good];
const html = RR.html([r, good]);
ok(/1 of 2 class\(es\) ready/.test(html) || /1 of 2/.test(html), 'the school summary counts ready classes', html.slice(0, 80));
ok(/Export CSV/.test(html), 'and offers the audit CSV');
ok(typeof RR.fixAll === 'function', 'the safe-repair path is present');

console.log('\n' + (fail ? 'PUBLISH GATE FAILED: ' : 'PUBLISH GATE OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
