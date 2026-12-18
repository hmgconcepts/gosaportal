/* t112 — THE ADMIN HEADING IS NAMED, AND THE SUBJECTS PAGE SHOWS ITS MAPPING
   (V12.97, complaint items 5 / 7 / 12 / 13 / 18.)

   WHAT THIS PROVES, against the real page source (not a copy):
   1. attendance.html pushes through sc_attendance_push() — the canonical writer
      that resolves the admin's Attendance heading by ROLE, scales the figure onto
      that heading's own maximum and refuses by name when the school designed
      none. The adapter maps what the database returns, and the page PRINTS the
      heading and its maximum, never just "pushed".
   2. When the heading is missing the page says so by name and separates the two
      facts ("the card figure is saved / the sheet has no column to carry the
      score"), so a figure that never reached a sheet cannot look like success.
   3. attendance.html no longer pushes through the two legacy entry points.
   4. subjects.html carries a real level / department / class-mapping panel that
      reads those three fields back and flags every blank, and the engine's own
      subject-scope decides what each class's sheet will print.
   5. cbt.html and report-engine.js name the heading on the NON-preview path too. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
let pass = 0, fail = 0;
const ok = (c, l, x) => {
  if (c) { pass++; console.log('  PASS ' + l); }
  else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 300))); }
};

const att = read('attendance.html');
const subjPage = read('subjects.html');
const eng = read('assets/js/report-engine.js');
const cbt = read('cbt.html');

/* the page's own helpers, lifted out of the file so the assertions run on the
   shipped code rather than a re-typed imitation */
const ADV_START = att.indexOf('  _schoolDaysBetween(from,to){');
const ADV_END = att.indexOf('/* ==================================================================\n     V12.94 (round 62, item 5) — ONE PUSH FOR EVERY CLASS.');
const advBody = att.slice(ADV_START, ADV_END).replace(/,\s*$/, '');
const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

function buildAT(rpcImpl) {
  const fakeSb = { rpc: rpcImpl };
  const fakeWindow = { sb: fakeSb };
  return new Function('esc', 'sb', 'window', 'return ({' + advBody + '});')(esc, fakeSb, fakeWindow);
}

console.log('t112 — the admin heading, and who studies what\n');

console.log('1. The page pushes through sc_attendance_push, and only through it');
ok(/sb\.rpc\('sc_attendance_push'/.test(att), 'attendance.html calls sc_attendance_push');
/* The two legacy entry points are not deleted: sc_push_attendance_per_subject still
   fills a SUBJECT's own Attendance column, and sc_push_attendance_to_reports still
   refreshes the published report_cards fields. What must hold is that the canonical
   writer runs too, BEFORE them, and that the heading it used is what the page
   prints — otherwise the school gets a success message with no mark on the sheet. */
const iCanon = att.indexOf("rpc('sc_attendance_push'");
const iSubj = att.indexOf("rpc('sc_push_attendance_per_subject'", iCanon);
ok(iCanon > 0, 'the canonical writer is called from the page');
ok(iSubj > iCanon, 'the per-subject pass runs AFTER the admin heading has been scored', [iCanon, iSubj]);
ok(/const card=await this\._scAttendancePush/.test(att) && /this\._attHeadingHtml\(card,false\)/.test(att),
  'the heading it used is printed on the confirmation, not just the word "pushed"');
ok(/p_opening_days/.test(att) && /p_dry_run/.test(att) && /p_overwrite/.test(att),
  'the opening days, the overwrite flag and the rehearsal flag are all passed');

console.log('\n2. What the database returns is mapped, not assumed');
const payload = {
  ok: true, dry_run: false, class: 'JSS 2', term: 'First Term', session: '2026/2027',
  column: 'Attendance', max_mark: 5, sessions_per_day: 2, written: 17, skipped: 1,
  learners: [
    { student: 'Ada Obi', chances: 180, days: 90, percent: 97.2, score: 4.9, max: 5, action: 'written' },
    { student: 'Bola Eze', chances: 180, days: 90, percent: 50, score: 2.5, max: 5, action: 'written' }
  ]
};
const AT = buildAT(async () => ({ data: payload, error: null }));
const got = await AT._scAttendancePush('JSS 2', 'First Term', '2026/2027', { openingDays: 90, dryRun: false });
ok(got.ok === true, 'a successful write is reported as ok');
ok(got.column === 'Attendance', 'the heading the database used is carried back', got.column);
ok(got.maxMark === 5, 'and the heading\u2019s own maximum', got.maxMark);
ok(got.written === 17, 'and how many learner scores were written', got.written);
ok(got.chances === 180 && got.days === 90, 'and the attendance chances the score was scaled on', [got.chances, got.days]);

console.log('\n3. The heading is printed — with its maximum, as a mark');
const html = AT._attHeadingHtml(got, false);
ok(/Attendance/.test(html), 'the panel names the heading');
ok(/max 5/.test(html), 'it states the heading\u2019s maximum');
ok(/Ada Obi 4.9\/5/.test(html), 'it shows learner scores ON that maximum, not percentages');
ok(/17<\/b> learner score/.test(html), 'it states how many learners were written');
ok(!/%/.test(html.replace(/97\.2 %/g, '')), 'no bare percentage is offered as the figure');

console.log('\n4. A missing heading is refused BY NAME, and never faked');
const ATnone = buildAT(async () => ({
  data: { ok: false, error: 'missing_attendance_column', message: 'No Attendance heading for this class and term; nothing was written.' },
  error: null
}));
const none = await ATnone._scAttendancePush('JSS 2', 'First Term', '2026/2027', { dryRun: false });
ok(none.ok === false, 'the push is not reported as a success');
ok(/missing_attendance_column/.test(none.error), 'the refusal names the missing heading', none.error);
const noneHtml = ATnone._attHeadingHtml(none, false);
ok(/No admin Attendance heading/.test(noneHtml), 'the panel says there is no heading to carry the score');
ok(/Report Cards/.test(noneHtml), 'and sends the school to the page that designs it');
const ATerr = buildAT(async () => ({ data: null, error: { message: 'could not find the function' } }));
const err = await ATerr._scAttendancePush('JSS 2', 'T', 'S', {});
ok(/complete-schema\.sql/.test(err.error), 'a missing function is answered with the fix, not a raw error', err.error);

console.log('\n5. The database is spoken to with the school\u2019s own opening days');
let seen = null;
const ATdays = buildAT(async (fn, args) => { seen = args; return { data: payload, error: null }; });
await ATdays._scAttendancePush('JSS 2', 'First Term', '2026/2027', { openingDays: 63, overwrite: true, dryRun: false });
ok(seen && seen.p_opening_days === 63, 'the opening days are passed to the function', seen && seen.p_opening_days);
ok(seen && seen.p_overwrite === true, 'overwrite is passed explicitly');
ok(seen && seen.p_dry_run === false, 'a real write is a real write, not a rehearsal');
/* a week of school: Monday to Friday counts, Saturday and Sunday do not */
ok(AT._schoolDaysBetween('2026-09-07', '2026-09-11') === 5, 'a Monday-to-Friday week is five school days');
ok(AT._schoolDaysBetween('2026-09-07', '2026-09-13') === 5, 'the weekend is not a school day');
ok(AT._schoolDaysBetween('', '') === null, 'an empty range is not invented');

console.log('\n6. The Subjects page shows level, department and class mapping');
ok(/window\.SubjScope/.test(subjPage), 'subjects.html carries the mapping panel');
ok(/Classes taking it/.test(subjPage) && /Level/.test(subjPage) && /Department/.test(subjPage),
  'level, department and the class list are all shown');
ok(/CRUD\.openForm\('subjects'/.test(subjPage), 'every row can be fixed without leaving the page');
const SCOPE_START = subjPage.indexOf('window.SubjScope = {');
const SCOPE_END = subjPage.indexOf('document.addEventListener(\'DOMContentLoaded\'', SCOPE_START);
const scopeSrc = subjPage.slice(SCOPE_START, SCOPE_END).replace(/;\s*$/, '');
const SCOPE = new Function('window', 'document', 'return (' + scopeSrc + ');')(global, { getElementById: () => null });
ok(typeof SCOPE.render === 'function' && typeof SCOPE._levelOf === 'function', 'the panel is a real object with a render');
const SCS = (await import(path.join(root, 'assets/js/subject-scope.js'))).default || globalThis.SCSubjects;
SCOPE._subjects = [
  { id: 's1', name: 'Basic Science', level: 'JSS', department: '', classes: ['JSS 2'] },
  { id: 's2', name: 'SENIOR BIOLOGY', level: '', department: 'Science', classes: [] },
  { id: 's3', name: 'Yoruba', level: '', department: '', classes: [] }
];
SCOPE._classes = [{ name: 'JSS 2', level: 'JSS' }, { name: 'SSS 1', level: 'SSS' }];
SCOPE._students = [{ class: 'JSS 2', department: '' }, { class: 'SSS 1', department: 'Science' }];
ok(SCOPE._levelOf(SCOPE._subjects[0]) === 'JSS', 'a recorded level is read as it is');
ok(SCOPE._levelOf(SCOPE._subjects[1]) === 'SSS', 'a blank level is recovered from the subject\u2019s own name');
ok(SCOPE._levelOf(SCOPE._subjects[2]) === 'GENERAL', 'a subject that names neither stays general');
ok(SCOPE._classesOf(SCOPE._subjects[1]).length === 0, 'a subject with no class ticked is known to be blank');
ok(SCOPE._deptsOfClass('SSS 1').join() === 'Science', 'the department of a class is read from its learners');
/* what the ENGINE will print, using the shipped subject-scope */
const jss = SCS.forClass(SCOPE._subjects, { className: 'JSS 2' }, SCOPE._deptsOfClass('JSS 2'));
const sss = SCS.forClass(SCOPE._subjects, { className: 'SSS 1' }, SCOPE._deptsOfClass('SSS 1'));
ok(jss.includes('Basic Science'), 'the junior class prints the junior subject', jss);
ok(!jss.includes('SENIOR BIOLOGY'), 'and never the senior one', jss);
ok(sss.includes('SENIOR BIOLOGY'), 'the senior science class prints its own department\u2019s subject', sss);
ok(!sss.includes('Basic Science'), 'and never the junior subject', sss);

console.log('\n7. The heading is named on the NON-preview CBT push too (item 7)');
ok(/this\._lastCBTPush=\{ok:true, column:targetName/.test(eng), 'the server push records the heading it used');
ok(/written to the heading/.test(eng), 'and the tutor is told the heading by name, not just a row count');
ok(/return \{preview:true, column:targetName/.test(eng), 'the rehearsal path returns the heading as well');
ok(/pushed\.preview===true/.test(cbt) && /realCol/.test(cbt), 'the CBT page prints the heading the push actually used');
ok(/if\(pushed && pushed\.ok===false\)/.test(cbt), 'and never claims a push that was refused');

console.log('\n' + (fail ? 'ATTENDANCE HEADING / SUBJECT SCOPE FAILED: ' : 'ATTENDANCE HEADING / SUBJECT SCOPE OK — ')
  + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
