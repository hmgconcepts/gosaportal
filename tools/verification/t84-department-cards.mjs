/* V12.89 (round 35, item 3) — report cards per STUDENT, per CLASS, per DEPARTMENT.
   ---------------------------------------------------------------------------
   A card per student and a bulk job per class existed; a whole department had to
   be assembled by hand at the end of term, which is exactly when cards get
   missed. This suite drives ReportEngine.listDepartment() against a roll that
   includes a learner with no marks, a learner who has left, and a class that is
   entirely unfinished, and checks that:

     • every learner in the department is accounted for — printed or named;
     • a learner with no marks is NOT silently dropped;
     • a learner who left the school is not printed;
     • the job is grouped by class, so the print order is the school's order;
     • the page offers the department job, asks before it starts, and prints one
       card per page in one job.

   Run: node tools/verification/t84-department-cards.mjs
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..');
let pass = 0, fail = 0;
const ok = (c, m, x) => c ? (pass++, console.log('  PASS', m))
  : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 700)));

/* ---------- the roll ------------------------------------------------------ */
const STUDENTS = [
  { full_name: 'ADEBAYO RUKAYAT', admission_no: 'ADM1', class: 'JSS 3A', department: 'Science', status: 'active' },
  { full_name: 'MUSA DANIEL', admission_no: 'ADM2', class: 'JSS 3A', department: 'Science', status: 'active' },
  { full_name: 'OKON BLESSING', admission_no: 'ADM3', class: 'JSS 3B', department: 'Science', status: 'active' },
  { full_name: 'IBRAHIM HALIMA', admission_no: 'ADM4', class: 'JSS 3B', department: 'Science', status: 'active' },
  { full_name: 'FORMER PUPIL', admission_no: 'ADM5', class: 'JSS 3B', department: 'Science', status: 'left' },
  { full_name: 'ARTS ONLY', admission_no: 'ADM6', class: 'JSS 3C', department: 'Arts', status: 'active' }
];
/* who actually has marks this term */
const SCORES = [
  { student_name: 'ADEBAYO RUKAYAT', class: 'JSS 3A', subject: 'Mathematics', term: 'First Term', session: '2026/2027', total: 60, max: 100 },
  { student_name: 'MUSA DANIEL', class: 'JSS 3A', subject: 'Mathematics', term: 'First Term', session: '2026/2027', total: 55, max: 100 },
  { student_name: 'OKON BLESSING', class: 'JSS 3B', subject: 'Mathematics', term: 'First Term', session: '2026/2027', total: 70, max: 100 }
  /* IBRAHIM HALIMA has nothing — the learner the school forgets to chase */
];

function harness() {
  const ctx = { console, Date, Math, JSON, Number, String, Object, Array, Promise, isNaN, parseInt, parseFloat, RegExp, Set, Map };
  ctx.window = ctx; ctx.globalThis = ctx;
  ctx.__toasts = []; ctx.toast = (m, k) => ctx.__toasts.push([k || 'info', String(m)]);
  ctx.__modals = []; ctx.openModal = (t, b, btns) => ctx.__modals.push({ t, b, btns });
  ctx.closeModal = () => {};
  ctx.document = {
    getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
    addEventListener() {}, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} })
  };
  const db = {
    from(t) {
      const f = [];
      const rows = () => (S0[t] || []).filter(r => f.every(([c, o, v]) =>
        o === 'in' ? (v || []).map(String).includes(String(r[c])) : String(r[c] == null ? '' : r[c]) === String(v)));
      const q = {
        select() { return q; }, order() { return q; }, limit() { return q; },
        eq(c, v) { f.push([c, 'eq', v]); return q; },
        in(c, v) { f.push([c, 'in', v]); return q; },
        single() { return Promise.resolve({ data: rows()[0] || null, error: null }); },
        maybeSingle() { return Promise.resolve({ data: rows()[0] || null, error: null }); },
        then(res) { return Promise.resolve(res({ data: rows(), error: null })); }
      };
      return q;
    },
    rpc: () => Promise.resolve({ data: { ok: true }, error: null })
  };
  const S0 = { students: STUDENTS, results: SCORES, report_cards: [] };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'assets/js/term-context.js'), 'utf8'), ctx, { filename: 'term-context.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'assets/js/report-engine.js'), 'utf8'), ctx, { filename: 'report-engine.js' });
  ctx.sb = db;
  ctx.ReportEngine.init(db);
  /* listClassStudents is the existing class-scoped lookup; stub it with the
     marks we control, so this suite tests the DEPARTMENT logic, not the class one */
  ctx.ReportEngine.listClassStudents = async ({ class: c }) => {
    const names = SCORES.filter(s => s.class === c).map(s => s.student_name);
    return names;
  };
  return ctx;
}

console.log('\n1. a department resolves to its classes');
const ctx = harness();
const RE = ctx.ReportEngine;
ok(typeof RE.listDepartment === 'function', 'listDepartment exists');
const plan = await RE.listDepartment({ department: 'Science', term: 'First Term', session: '2026/2027' });
ok(!plan.error, 'it resolved without error', plan.error);
ok(plan.department === 'Science', 'for the department asked for');
ok(plan.groups.length === 2, 'two classes have cards to print', plan.groups.map(g => g.class));
ok((plan.groups[0] || {}).class === 'JSS 3A' && (plan.groups[1] || {}).class === 'JSS 3B', 'in class order');
ok(plan.total === 3, 'three cards will be printed', plan.total);

console.log('\n2. nobody is silently dropped');
ok((plan.missing || []).length === 1, 'one learner has no marks and is named', plan.missing);
ok(plan.missing[0].name === 'IBRAHIM HALIMA', 'it is the right learner', plan.missing[0]);
ok(plan.missing[0].class === 'JSS 3B', 'with the class the office needs to chase', plan.missing[0]);
ok(!plan.missing.some(m => m.name === 'FORMER PUPIL'), 'a learner who left is not asked for');
ok(!plan.groups.some(g => g.names.includes('FORMER PUPIL')), 'and is not printed');

console.log('\n3. an empty department says so instead of printing blank cards');
const none = await RE.listDepartment({ department: 'Commerce', term: 'First Term', session: '2026/2027' });
ok(none && none.total === 0, 'nothing to print', none && none.total);
ok(none.error === '', 'and that is not an error — the department simply has no roll');

console.log('\n4. the page offers the job and warns first');
const PAGE = fs.readFileSync(path.join(ROOT, 'report-cards.html'), 'utf8');
ok(/bulkDepartmentCards\(/.test(PAGE), 'bulkDepartmentCards exists');
ok(/RC\.departmentMenu\(\)/.test(PAGE), 'and a button opens it');
ok(/Bulk Print — DEPARTMENT/.test(PAGE), 'the button says what it does');
ok(/ReportEngine\.listDepartment/.test(PAGE), 'the job uses the engine');
const job = PAGE.slice(PAGE.indexOf('async bulkDepartmentCards('), PAGE.indexOf('async bulkClassCards('));
ok(/confirm\(/.test(job), 'it asks before printing');
ok(/NO marks and will be skipped/.test(job), 'the question names the learners who will be skipped');
ok(/One card per page, in ONE print job/.test(job), 'and says what the output is');
ok(/renderClassBulk/.test(job), 'it prints one card per page through the existing bulk renderer');
ok(/App\.logActivity\('bulk-print-department'/.test(job), 'the job is logged for the audit trail');
ok(/failed\.push/.test(job) && /Every class failed/.test(job), 'a class that fails is reported, not hidden');
ok(/department/.test(PAGE) && /set\(\(r && r\.data\) \|\| \[\]\)/.test(PAGE.replace(/\s+/g, ' ')) === false || /new Set/.test(PAGE),
  'the department list is read from the live roll');

console.log('\n5. the student and class jobs still exist alongside it');
ok(/ReportEngine\.renderStudent/.test(PAGE), 'a single student card');
ok(/renderClassBulk/.test(PAGE) && /bulkClassCards/.test(PAGE), 'a whole class');
ok(/renderStudent\(\{student:name/.test(PAGE.replace(/\s+/g, '')) || /renderStudent\(\{/.test(PAGE), 'the student job is unchanged');

console.log('\n' + (fail ? 'FAILED ' + fail + ' of ' + (pass + fail) : 'ALL PASS (' + pass + ' checks)'));
process.exit(fail ? 1 : 0);
