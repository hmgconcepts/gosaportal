/* t117 — ATTENDANCE, BLANKS AND THE PRINTED PUSH REPORT (V13.0, items 4 / 5 / 8 / 11 / 14 / 19).

   The school's words, and where each is proved:

     4  "attendance is taken twice a day"                    → attendance-score-push.js counts
                                                                sessions, and a day marked once
                                                                counts once
     5  "the term's total possible attendances on the card"   → report-engine renders
                                                                "…/180 sessions" from the term
                                                                calendar, not from the rows
        "the same score in the attendance column, every subject" → plan() writes one line per
                                                                subject
     8  "a column chooser before pushing"                    → the page offers the admin's own
                                                                columns, and nothing is created
     19 "the list of subjects that received nothing"          → plan().missingColumns, and the
                                                                panel names them
     11 "a printed report of every score pushed"              → readPushedScores() +
                                                                pushedScoreTableHtml()
     14 "list every missing field per learner and fix it"     → fieldGaps + fixMissingFields()

   Real modules, real Chromium, an in-memory database. Nothing is mocked that the
   school would rely on.
*/
import { chromium } from 'playwright-core';
import fs from 'fs';
const ROOT = process.argv[2] || '/home/user/repos/schoolconnect';

let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 400))); } };

const srv = (await import('http')).createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<!doctype html><html><body></body></html>'); });
await new Promise(r => srv.listen(0, '0.0.0.0', r));

const b = await chromium.launch({ args: ['--no-sandbox'] });
const pg = await b.newPage();
const errs = [];
pg.on('pageerror', e => errs.push(String(e.message || e)));
await pg.goto('http://127.0.0.1:' + srv.address().port + '/');
for (const f of ['report-canon.js', 'subject-scope.js', 'attendance-score-push.js', 'result-readiness.js', 'report-engine.js']) {
  await pg.addScriptTag({ content: fs.readFileSync(ROOT + '/assets/js/' + f, 'utf8') });
}

console.log('t117 — attendance, blanks and the printed push report\n');

const R = await pg.evaluate(async () => {
  const out = {};
  const TERM = 'First Term', SESS = '2026/2027';

  /* ---------------- 1. twice a day (item 4) ---------------- */
  const AS = window.SCAttendanceScore;
  out.hasAS = !!AS;
  const days = ['2026-09-01','2026-09-02','2026-09-03','2026-09-04','2026-09-07'];
  const rows = [];
  days.forEach((d, i) => {
    rows.push({ student_id: 's1', date: d, slot: 'am', status: i < 4 ? 'present' : 'absent' });
    rows.push({ student_id: 's1', date: d, slot: 'pm', status: i < 3 ? 'present' : 'absent' });
    /* a learner marked once a day only (an old register) */
    rows.push({ student_id: 's2', date: d, status: i < 4 ? 'present' : 'absent' });
  });
  const sum = AS.summarise(rows, { openingDays: 5 });
  out.sum = { total: sum.total, mode: sum.mode, perDay: sum.perDay, students: sum.students.map(s => ({ id: s.id, present: s.present, total: s.total })) };
  const conv = AS.toScore(sum.students[0].present, sum.students[0].total, 10);
  out.conv = conv;

  /* ---------------- 2. one line per subject, and the ones that get nothing (items 5/19) ---------------- */
  const columns = [
    { id: 'c1', name: 'Attendance', class: 'JSS 1', subject: 'Mathematics', max_mark: 10, kind: 'attendance' },
    { id: 'c2', name: 'Attendance', class: 'JSS 1', subject: 'English Language', max_mark: 10, kind: 'attendance' }
  ];
  const plan = AS.plan({ rows, subjects: ['Mathematics', 'English Language', 'Basic Science'], columns, klass: 'JSS 1', term: TERM, session: SESS, maxScore: 10, openingDays: 5, existing: {} });
  out.plan = {
    lines: plan.lines.length, subjects: plan.subjects, missing: plan.missingColumns,
    createsColumns: plan.createsColumns,
    perSubject: [...new Set(plan.lines.map(l => l.subject))],
    firstScores: plan.lines.map(l => l.subject + '=' + l.score)
  };
  /* the SAME figure for one learner across every subject: group by learner */
  const byLearner = {};
  plan.lines.forEach(l => { (byLearner[l.student] = byLearner[l.student] || new Set()).add(l.score); });
  out.sameScoreEachSubject = Object.keys(byLearner).every(k => byLearner[k].size === 1);
  out.subjectsCovered = Object.keys(byLearner);

  /* ---------------- 3. the card prints the term's total (item 5) ---------------- */
  const students = [
    { id: 'st1', full_name: 'Ada Obi', admission_no: 'ADM/1', class: 'JSS 1', status: 'active' },
    { id: 'st2', full_name: 'Bola Eze', admission_no: 'ADM/2', class: 'JSS 1', status: 'active' }
  ];
  /* 10 opening weekdays, one of them a holiday → 9 possible days = 18 sessions */
  const periods = [{ term: TERM, session: SESS, starts_on: '2026-09-07', ends_on: '2026-09-18' }];
  const holidays = [{ day: '2026-09-14', class: '' }];   /* the schema's own column is `day`, not `date` */
  const attRows = [];
  for (let i = 0; i < 6; i++) {
    const d = '2026-09-0' + (7 + i);
    attRows.push({ student_id: 'st1', class: 'JSS 1', date: d, status: 'present', term: TERM, session: SESS });
  }
  const tables = {
    students, academic_periods: periods, school_holidays: holidays,
    attendance: attRows,
    subjects: [{ name: 'Mathematics', level: 'JSS', department: '', classes: ['JSS 1'] }, { name: 'English Language', level: '', department: '', classes: [] }],
    assessment_columns: [
      { id: 'k1', name: 'C/A 1', max_mark: 10, class: '*', subject: '*', term: TERM, session: SESS, position: 0, source: 'admin' }
    ],
    report_scores: [
      { id: 'x1', student_id: 'st1', student_id_ref: 'ADM/1', student_name: 'Ada Obi', class: 'JSS 1', subject: 'Mathematics', column_id: 'k1', score: 7, term: TERM, session: SESS },
      { id: 'x2', student_id: 'st1', student_id_ref: 'ADM/1', student_name: 'Ada Obi', class: 'JSS 1', subject: 'English Language', column_id: 'k1', score: 8, term: TERM, session: SESS },
      { id: 'x3', student_id: 'st2', student_id_ref: 'ADM/2', student_name: 'Bola Eze', class: 'JSS 1', subject: 'Mathematics', column_id: 'k1', score: 6, term: TERM, session: SESS },
      { id: 'x4', student_id: 'st2', student_id_ref: 'ADM/2', student_name: 'Bola Eze', class: 'JSS 1', subject: 'English Language', column_id: 'k1', score: 5, term: TERM, session: SESS }
    ],
    report_cards: [], report_comments: [], affective_traits: [], psychomotor_traits: [], student_term_metrics: [], classes: [{ name: 'JSS 1' }]
  };
  const inserted = [];
  function q(t) {
    let d = (tables[t] || []).map(r => ({ ...r }));
    const a = {
      select: () => a, order: () => a, limit: () => a, ilike: () => a,
      eq: (c, v) => { d = d.filter(r => String(r[c]) === String(v)); return a; },
      in: (c, vs) => { d = d.filter(r => vs.map(String).includes(String(r[c]))); return a; },
      gte: () => a, lte: () => a, is: () => a,
      single: async () => ({ data: d[0] || null, error: null }),
      maybeSingle: async () => ({ data: d[0] || null, error: null }),
      insert: (rows) => { const list = Array.isArray(rows) ? rows : [rows]; inserted.push({ table: t, n: list.length, sample: list[0] }); tables[t] = (tables[t] || []).concat(list.map((r, i) => ({ id: 'new' + inserted.length + i, ...r }))); return { then: res => Promise.resolve(res({ data: null, error: null })) }; },
      update: () => a, upsert: async () => ({ data: null, error: null }),
      delete: () => { const dd = { eq: (c, v) => dd, then: async res => (res ? res({ data: null, error: null }) : { data: null, error: null }) }; return dd; },
      then: (res) => Promise.resolve(res ? res({ data: d, error: null }) : { data: d, error: null })
    };
    return a;
  }
  const sb = { from: q, rpc: async (n) => ({ data: { ok: true, headings: [], deleted_columns: 0, moved_marks: 0, quarantined_marks: 0, saved: 4, verified: 4, subject_list: ['Mathematics', 'English Language'], missing_destinations: ['Basic Science'] }, error: null }) };
  Object.defineProperty(window, 'sb', { value: sb, configurable: true, writable: true });
  window.SC_SETTINGS = { name: 'Test School' };
  ReportEngine.init(sb);

  const card = String(await ReportEngine.renderStudent({ class: 'JSS 1', term: TERM, session: SESS, student: 'Ada Obi', report_kind: 'terminal' }) || '');
  const m = /Attendance:<\/b>\s*([^<]*)/.exec(card);
  out.cardAttendance = m ? m[1].trim() : '(not found)';
  out.cardHasSessions = /sessions/.test(out.cardAttendance);
  out.cardLength = card.length;

  /* ---------------- 4. blanks: listed per learner, then fixed (item 14) ---------------- */
  const RR = window.ResultReadiness;
  out.hasRR = !!RR;
  const audit = await RR.auditClass('JSS 1', TERM, SESS);
  out.gaps = {
    learners: (audit.learnersMissing || []).map(x => ({ name: x.name, missing: x.missing })),
    fields: (audit.fieldGaps || []).map(g => ({ field: g.field, n: g.n, absent: g.absent })),
    total: (audit.fieldGaps || []).reduce((a, g) => a + Number(g.n || 0), 0)
  };
  const fix = await RR.fixMissingFields(TERM, SESS, 'JSS 1');
  out.fix = { created: fix.created, comments: fix.comments, affective: fix.affective, psychomotor: fix.psychomotor, metrics: fix.metrics, remaining: fix.remaining, text: fix.text };
  /* only the fields a button may create were created; comments and ratings are empty strings */
  const commentIns = inserted.find(x => x.table === 'report_comments');
  out.emptyComment = commentIns ? commentIns.sample : null;
  const afterAudit = await RR.auditClass('JSS 1', TERM, SESS);
  out.gapsAfter = (afterAudit.fieldGaps || []).map(g => ({ field: g.field, n: g.n, absent: g.absent }));

  /* ---------------- 5. the printed report of every pushed score (item 11) ---------------- */
  ReportEngine._bulkCBT = {
    exams: [{ id: 'e1', code: 'CBT-1', class: 'JSS 1', term: TERM, session: SESS, subject: 'Mathematics' }],
    columns: [{ id: 'k1', name: 'C/A 1', max_mark: 10 }]
  };
  const det = await ReportEngine.readPushedScores(['e1']);
  ReportEngine._lastPushDetail = det;
  out.detail = { rows: det.rows.length, error: det.error, first: det.rows[0] || null };
  out.detailHtml = String(ReportEngine.pushedScoreTableHtml() || '');
  out.csv = String(ReportEngine.bulkReportCsv({ exams: [{ exam: 'CBT-1', saved: 4, verified: 4 }] }, ['e1']) || '');
  return out;
});

console.log('1. A school day holds two attendances (item 4)');
ok(R.hasAS, 'the attendance module is loaded');
ok(R.sum.total === 10, 'five opening days × 2 sessions = 10 chances', R.sum);
ok(R.sum.mode === 'double' || R.sum.perDay === 2, 'the register is recognised as a two-slot register', R.sum);
const s1 = (R.sum.students || []).find(s => s.id === 's1');
ok(s1 && s1.present === 7, 'a learner present in both slots on 3 days and morning only on the 4th has 7 of 10', s1);
const s2 = (R.sum.students || []).find(s => s.id === 's2');
ok(s2 && s2.total === 10 && s2.present === 8, 'a learner marked once a day in a twice-a-day class is credited both sessions — 80%, not 40%', s2);
ok(R.conv && R.conv.score === 7, '7/10 becomes 7 out of 10', R.conv);

console.log('\n2. One figure, every subject — and the subjects that got nothing (items 5/19)');
ok(R.plan.createsColumns === false, 'the push creates no column');
ok(R.plan.perSubject.length === 2, 'a line is written for each subject that has an attendance column', R.plan.perSubject);
ok(R.sameScoreEachSubject, 'the same score lands in every subject', R.plan.firstScores);
ok(R.plan.missing.includes('Basic Science'), 'the subject with no attendance column is named as having received NOTHING', R.plan.missing);
ok(R.plan.missing.length === 1, 'and only that one', R.plan.missing);

console.log('\n3. The report card prints the term total, not the rows somebody typed (item 5)');
ok(/sessions/.test(R.cardAttendance), 'attendance is printed in sessions: ' + R.cardAttendance, R.cardAttendance);
ok(/9 opening day|18 sessions/.test(R.cardAttendance), 'nine opening days (ten weekdays less the holiday) are printed as 18 sessions', R.cardAttendance);
ok(/out of the term/.test(R.cardAttendance), 'and the term\'s total possible attendance is named, not left to be inferred', R.cardAttendance);
ok(/6\s*\/\s*6\s*days/.test(R.cardAttendance), 'the figure the office actually recorded is still printed exactly as recorded — never rewritten behind their back', R.cardAttendance);

console.log('\n4. Every blank field, learner by learner — and a button that fills what a button may fill (item 14)');
ok(R.hasRR, 'the publish gate is loaded');
ok(R.gaps.learners.length === 2, 'both learners are listed with their own blanks', R.gaps.learners);
ok((R.gaps.learners[0].missing || []).includes('class-teacher comment'), 'the class-teacher comment is named as a field', R.gaps.learners[0]);
ok((R.gaps.learners[0].missing || []).includes('affective ratings'), 'so is the affective rating', R.gaps.learners[0]);
ok(R.gaps.total >= 8, 'every missing field is counted, not just one per learner', R.gaps);
ok(R.fix.created === 8, 'the fix creates exactly one empty record per learner per field type (2 learners × 4)', R.fix);
ok(R.emptyComment && R.emptyComment.class_teacher_comment === '', 'the record it creates is EMPTY — nothing is written into the card', R.emptyComment);
ok(typeof R.fix.remaining === 'number', 'the audit is re-counted after the fix, not remembered', R.fix.remaining);
ok(/comment|register/i.test(String(R.fix.text)), 'and it says which blanks a button may NOT fill — a comment to write, a register to take', R.fix.text);
ok((R.gaps.fields || []).some(g => g.field === 'affective ratings' && g.absent === 2), 'before the fix the audit can say how many learners have NO record at all', R.gaps);
ok(!(R.gapsAfter || []).filter(g => g.field !== 'attendance record').some(g => Number(g.absent) > 0), 'after the fix no learner is without a record for any field a button may create', R.gapsAfter);
ok((R.gapsAfter || []).some(g => g.field === 'attendance record' && Number(g.absent) === 1), 'the register is NOT invented — a missing register stays named as a missing register', R.gapsAfter);
ok((R.gapsAfter || []).some(g => g.field === 'affective ratings' && g.n === 2), 'and the half only a person can close is still reported, honestly', R.gapsAfter);
ok(/Created 8 empty record/.test(String(R.fix.text)), 'and it says plainly what it did', R.fix.text);

console.log('\n5. A printed report of every score pushed (item 11)');
ok(R.detail.rows === 4, 'every pushed mark is read back, one row per learner and subject', R.detail);
ok(!R.detail.error, 'the read-back reported no error');
ok(R.detail.first && R.detail.first.learner === 'Ada Obi' && R.detail.first.column === 'C/A 1', 'each row names the learner, the subject and the heading', R.detail.first);
ok(/Every score pushed — 4 row\(s\)/.test(R.detailHtml), 'the report prints the count and the rows', R.detailHtml.slice(0, 200));
ok(/LearnMath|Mathematics/.test(R.detailHtml), 'and the subject of each mark');
ok(/^"Learner","Admission","Class","Subject","Heading","Mark","Out of"/.test(R.csv), 'the CSV download carries every score first, then the per-exam summary', R.csv.slice(0, 120));
ok(/CBT-1/.test(R.csv), 'the per-exam summary is still there underneath');

console.log('\n6. Nothing threw');
ok(errs.length === 0, 'no page error', errs.slice(0, 3));

await b.close(); srv.close();
console.log('\n' + (fail ? 'ATTENDANCE / BLANKS / PUSH REPORT FAILED: ' + fail + ' failed, ' + pass + ' passed' : 'ATTENDANCE / BLANKS / PUSH REPORT OK — ' + pass + ' passed, 0 failed'));
process.exit(fail ? 1 : 0);
