/* t110 — round 70, items 9 + 13 + 8: the audit of the printed document, and the
   detail block that makes the document unambiguous. */
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const root = path.resolve(process.argv[2] || '.');
const A = require(path.join(root, 'assets/js/sheet-audit.js'));
globalThis.SCSheetAudit = A;
globalThis.SCPushMatrix = require(path.join(root, 'assets/js/push-matrix.js'));
const D = require(path.join(root, 'assets/js/sheet-detail.js'));
let pass = 0; const bad = [];
const ok = (c, m) => c ? pass++ : bad.push(m);

const sheet = (rows, subjects, extra = '') => '<div class="sheet class-sheet"><h1>SCHOOL — CLASS BROADSHEET</h1>'
  + '<p class="meta">First Term · 2026/2027 · CLASS: JSS 1A · 2 students</p><table><thead><tr>'
  + '<th>S/N</th><th class="left">FULL NAME</th><th>ADM NO.</th>'
  + subjects.map(s => '<th class="rot"><span>' + s + '</span></th>').join('')
  + '<th>TOTAL</th><th>AVG %</th><th>POS</th><th>GRADE</th><th>REMARK</th></tr></thead><tbody>' + rows + '</tbody></table>'
  + extra + '<div class="grading-scale"><b>Grading scale:</b> A (80–100)</div><div class="sig">sig</div></div>';
const row = (n, name, adm, vals, total, avg, pos, grade, remark) =>
  '<tr><td>' + n + '</td><td class="left"><b>' + name + '</b></td><td>' + adm + '</td>'
  + vals.map(v => '<td>' + v + '</td>').join('')
  + '<td><b>' + total + '</b></td><td>' + avg + '</td><td>' + pos + '</td><td>' + grade + '</td><td>' + remark + '</td></tr>';

const roster = [{ full_name: 'ADA', admission_no: 'A001' }, { full_name: 'BOB', admission_no: 'A002' }];
const register = ['Mathematics', 'English'];

/* 1. a correct sheet is clean — the audit must not cry wolf */
let r = A.auditBroadsheet({
  html: sheet(row(1, 'ADA', 'A001', [90, 80], 170, 85, '1st', 'A', 'Excellent') + row(2, 'BOB', 'A002', [60, 60], 120, 60, '2nd', 'C', 'Good'), ['MATHEMATICS', 'ENGLISH']),
  roster, register
});
ok(r.ok && r.findings.length === 0, 'a correct broadsheet must produce zero findings, got ' + r.findings.map(f => f.code).join(','));
ok(r.stats.learners === 2 && r.stats.subjects === 2, 'the parser reads learners and subjects');
ok(r.stats.classAverage === 72.5, 'the parser computes the class average, got ' + r.stats.classAverage);

/* 2. membership faults — the "move on" family */
r = A.auditBroadsheet({
  html: sheet(row(1, 'ADA', 'A001', [90, 80], 170, 85, '1st', 'A', 'Excellent') + row(2, 'MOVED ON', 'A009', ['', ''], 0, 0, '2nd', 'F', 'Fail'), ['MATHEMATICS', 'ENGLISH']),
  roster, register
});
ok(r.findings.some(f => f.code === 'foreign-learner'), 'a learner who is not on the roster must be a blocker');
ok(r.findings.some(f => f.code === 'missing-learner' && /BOB/.test(f.text)), 'a roster learner with no row must be reported');
ok(!r.ok, 'the sheet is not OK');

/* 3. duplicate learner and duplicate subject under two spellings */
r = A.auditBroadsheet({
  html: sheet(row(1, 'ADA', 'A001', [90, 80, 90], 260, 86, '1st', 'A', 'Excellent') + row(2, 'BOB', 'A002', [60, 60, 60], 180, 60, '2nd', 'C', 'Good'), ['MATHEMATICS', 'MATHS ', 'ENGLISH']),
  roster, register
});
ok(r.findings.some(f => f.code === 'duplicate-subject'), 'one subject printed under two spellings must be caught');

/* 4. machine heading */
r = A.auditBroadsheet({
  html: sheet(row(1, 'ADA', 'A001', [90, 80, 70], 240, 80, '1st', 'A', 'Excellent') + row(2, 'BOB', 'A002', [60, 60, 60], 180, 60, '2nd', 'C', 'Good'), ['MATHEMATICS', 'MULTI-SUBJECT', 'ENGLISH']),
  roster, register
});
ok(r.findings.some(f => f.code === 'machine-heading'), 'a machine heading on paper is a blocker');

/* 5. arithmetic a parent can disprove */
r = A.auditBroadsheet({
  html: sheet(row(1, 'ADA', 'A001', [90, 80], 200, 85, '1st', 'A', 'Excellent') + row(2, 'BOB', 'A002', [60, 60], 120, 45, '2nd', 'C', 'Good'), ['MATHEMATICS', 'ENGLISH']),
  roster, register
});
ok(r.findings.some(f => f.code === 'total-mismatch'), 'a TOTAL that is not the sum must be caught');
ok(r.findings.some(f => f.code === 'average-mismatch'), 'an AVG that is not total÷subjects must be caught');

/* 6. positions that contradict the averages */
r = A.auditBroadsheet({
  html: sheet(row(1, 'ADA', 'A001', [90, 90], 180, 90, '2nd', 'A', 'Excellent') + row(2, 'BOB', 'A002', [50, 50], 100, 50, '1st', 'D', 'Credit'), ['MATHEMATICS', 'ENGLISH']),
  roster, register
});
ok(r.findings.some(f => f.code === 'position-contradiction'), 'a lower average placed above a higher one must be caught');

/* 7. impossible marks */
r = A.auditBroadsheet({
  html: sheet(row(1, 'ADA', 'A001', [120, 80], 200, 100, '1st', 'A', 'Excellent') + row(2, 'BOB', 'A002', [60, -5], 55, 27, '2nd', 'F', 'Fail'), ['MATHEMATICS', 'ENGLISH']),
  roster, register
});
ok(r.findings.filter(f => f.code === 'out-of-range').length >= 2, 'above 100 and below 0 must both be caught');

/* 8. subject sheet */
let ss = A.auditSubjectSheet({
  rows: [{ student_name: 'ADA', ca1: 8, ca2: 9, midterm: 17, exam: 130, total: 164 }, { student_name: 'ADA', ca1: 8, ca2: 9, midterm: 17, exam: 44, total: 78 }, { student_name: 'ZED', ca1: 1, ca2: 1, midterm: 1, exam: 1, total: 4 }],
  roster, maxMark: 100
});
ok(ss.findings.some(f => f.code === 'over-maximum'), 'a mark above the maximum must be caught');
ok(ss.findings.some(f => f.code === 'duplicate-learner'), 'a learner printed twice on a subject sheet must be caught');
ok(ss.findings.some(f => f.code === 'foreign-learner'), 'a learner of another class on the subject sheet must be caught');
ok(ss.findings.some(f => f.code === 'missing-learner'), 'a roster learner with no row must be reported');

/* 9. the report card */
let c = A.auditCard({ html: '<div class="sheet"><img src="assets/img/gosa-logo.png" alt="crest"><table><thead><tr><th>SUBJECT</th><th>1ST CA</th><th>EXAM</th><th>TOTAL</th></tr></thead><tbody><tr><td>Mathematics</td><td>8</td><td>44</td><td>52</td></tr></tbody></table><p>Total obt of 100 · Average 52% · Position 3rd of 30</p><p>Attendance 80 / 90 sessions (40 / 45 days)</p></div>' });
ok(c.ok, 'a correct card passes, findings: ' + c.findings.map(f => f.code).join(','));
c = A.auditCard({ html: '<div class="sheet"><svg class="crest">shield</svg><table><thead><tr><th>SUBJECT</th><th>TOTAL</th></tr></thead><tbody><tr><td>Mathematics</td><td>52</td></tr></tbody></table><p>Attendance 40 days</p></div>' });
ok(c.findings.some(f => f.code === 'wrong-crest'), 'an older crest on the card is a blocker');
ok(c.findings.some(f => f.code === 'no-breakdown'), 'a card with no score breakdown is a blocker');
ok(c.findings.some(f => f.code === 'attendance-days-only'), 'attendance in days only is a warning');
c = A.auditCard({ html: '<img src="assets/img/gosa-logo.png"><table><thead><tr><th>SUBJECT</th><th>1ST CA</th></tr></thead></tbody></table><p>Ada (move on)</p>' });
ok(c.findings.some(f => f.code === 'past-learner-text'), '"move on" text beside a name is a blocker');

/* 10. the detail block (item 8) */
const good = sheet(row(1, 'ADA', 'A001', [90, 80], 170, 85, '1st', 'A', 'Excellent') + row(2, 'BOB', 'A002', [30, ''], 30, 30, '2nd', 'F', 'Fail'), ['MATHEMATICS', 'ENGLISH']);
const detailed = D.broadsheet(good);
ok(/Subject analysis/.test(detailed), 'the broadsheet gains a subject analysis block');
ok(detailed.indexOf('Subject analysis') > detailed.indexOf('</table>') && detailed.indexOf('Subject analysis') < detailed.indexOf('class="sig"'),
  'the analysis prints after the table and before the signatures');
ok(/PASS RATE/.test(detailed) && /NO MARK/.test(detailed), 'the analysis carries pass rate and the no-mark count');
ok(/How to read this sheet/.test(detailed), 'the broadsheet explains how to read it');
const stats = D.statsFromValues([90, 80, null]);
ok(stats.sat === 2 && stats.average === 85 && stats.highest === 90 && stats.lowest === 80, 'statistics are correct over the marks that exist');
ok(D.statsFromValues([]).average === null, 'no marks means no average, not a zero');

const card = D.card('<div class="sheet"><table><thead><tr><th>SUBJECT</th><th>1ST CA</th><th>MIDTERM</th><th>EXAM</th><th>TOTAL</th></tr></thead><tbody><tr><td>Mathematics</td><td>8</td><td>17</td><td>44</td><td>69</td></tr></tbody></table><p>Average 69% · Position 4th of 30</p><p>Attendance 80 / 90 sessions (40 / 45 days)</p><div class="doc-signature">x</div></div>');
ok(/How to read this card/.test(card), 'the card gains a reading key');
ok(/1ST CA<\/b> — Continuous-assessment score/.test(card), 'the key names the card\u2019s own column as a CA');
ok(/MIDTERM<\/b> — Midterm score/.test(card) && /EXAM<\/b> — Examination score/.test(card), 'the key names the midterm and exam columns');
ok(/90 possible sessions are 45 school day/.test(card), 'the key converts sessions to days correctly, got: ' + (card.match(/possible sessions are[^<]*/) || [''])[0]);
ok(/not a zero/.test(card), 'the key explains a dash is not a zero');
ok(D.card('<div class="sheet">no table</div>').length > 0, 'an unexpected document is returned, not thrown away');

if (bad.length) { console.log('SHEET AUDIT FAILED — ' + pass + ' passed, ' + bad.length + ' failed'); bad.forEach(b => console.log('  ✗ ' + b)); process.exit(1); }
console.log('SHEET AUDIT OK — ' + pass + ' assertions, 0 failed');
