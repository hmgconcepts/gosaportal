/* t119 — THE OUTPUT APPEARS, AND THE CLASS DECIDES THE SUBJECTS (V13.1, round 74 — items 6, 18, 19)

   18. "📄 Generate outputs can no longer generate student report card, class broadsheet
        or teacher broadsheet — restore it."

       The engine was never broken; the OUTPUT was. `print()` wrote the sheet into a new
       window and hoped it opened. So this suite blocks `window.open` outright — the
       harshest browser there is — and asserts that the student's card, the class
       broadsheet and the subject broadsheet all still appear, in the page, in a preview
       that can be printed or saved. A feature that needs a popup to be permitted is not
       a feature; it is a setting the school does not know it has.

   19/6. "The subject dropdown shows only Coding & Robotics although subjects.html maps
         nine subjects to that class", and "choosing a class must restrict the subject
         dropdown to the subjects mapped to that class".

       Both directions are asserted: a mapped subject is NEVER dropped (the bug), and an
       unmapped subject is NEVER offered (the requirement).
*/
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';

const ROOT = process.argv[2] || '/home/user/repos/schoolconnect';
process.chdir(ROOT);
let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 500))); } };

console.log('t119 — outputs appear; the class decides the subjects\n');

const srv = (await import('http')).createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<!doctype html><html><body><div id="host"></div></body></html>'); });
await new Promise(r => srv.listen(0, '0.0.0.0', r));
const url = 'http://127.0.0.1:' + srv.address().port + '/';

const b = await chromium.launch({ args: ['--no-sandbox'] });
const page = await b.newPage();
/* THE HARSH BROWSER: every popup is blocked, as on a phone or behind a strict policy */
await page.addInitScript(() => { window.open = () => null; });
const errs = [];
page.on('pageerror', e => errs.push(String(e.message || e) + ' @ ' + String(e.stack || '').split('\n').slice(0,3).join(' | ')));
await page.goto(url);
for (const f of ['report-canon.js', 'subject-scope.js', 'report-engine.js']) {
  await page.addScriptTag({ content: fs.readFileSync(path.join(ROOT, 'assets/js', f), 'utf8') });
}

/* a school with real marks in it */
await page.evaluate(() => {
  const TERM = 'First Term', SESS = '2026/2027';
  const tables = {
    students: [
      { id: 's1', full_name: 'Ada Obi', admission_no: 'ADM/1', class: 'SSS 2A', department: 'Science', status: 'active', gender: 'F' },
      { id: 's2', full_name: 'Bola Eze', admission_no: 'ADM/2', class: 'SSS 2A', department: 'Science', status: 'active', gender: 'M' }
    ],
    subjects: [
      { name: 'Physics', level: 'SSS', department: 'Science', classes: ['SSS 2A'] },
      { name: 'Chemistry', level: 'SSS', department: 'Science', classes: ['SSS 2A'] },
      { name: 'English Language', level: 'SSS', department: '', classes: ['SSS 2A'] },
      { name: 'Coding & Robotics', level: 'SSS', department: '', classes: ['SSS 2A'] },
      { name: 'Business Studies', level: 'JSS', department: 'Business', classes: ['JSS 1'] }
    ],
    assessment_columns: [
      { id: 'c1', name: 'C/A 1', max_mark: 10, class: '*', subject: '*', term: TERM, session: SESS, position: 0 },
      { id: 'c2', name: 'CBT EXAM', max_mark: 40, class: '*', subject: '*', term: TERM, session: SESS, position: 1 }
    ],
    report_scores: [
      { id: 'r1', student_id: 's1', student_id_ref: 'ADM/1', student_name: 'Ada Obi', class: 'SSS 2A', subject: 'Physics', column_id: 'c1', score: 8, term: TERM, session: SESS },
      { id: 'r2', student_id: 's1', student_id_ref: 'ADM/1', student_name: 'Ada Obi', class: 'SSS 2A', subject: 'Physics', column_id: 'c2', score: 33, term: TERM, session: SESS },
      { id: 'r3', student_id: 's2', student_id_ref: 'ADM/2', student_name: 'Bola Eze', class: 'SSS 2A', subject: 'Physics', column_id: 'c1', score: 9, term: TERM, session: SESS },
      { id: 'r4', student_id: 's2', student_id_ref: 'ADM/2', student_name: 'Bola Eze', class: 'SSS 2A', subject: 'Physics', column_id: 'c2', score: 30, term: TERM, session: SESS },
      { id: 'r5', student_id: 's1', student_id_ref: 'ADM/1', student_name: 'Ada Obi', class: 'SSS 2A', subject: 'Chemistry', column_id: 'c1', score: 7, term: TERM, session: SESS },
      { id: 'r6', student_id: 's1', student_id_ref: 'ADM/1', student_name: 'Ada Obi', class: 'SSS 2A', subject: 'Chemistry', column_id: 'c2', score: 28, term: TERM, session: SESS }
    ],
    results: [], school_settings: [], class_teachers: []
  };
  window.SC_SETTINGS = { stamp_enabled: false };
  const q = (t) => {
    let d = (tables[t] || []).map(x => ({ ...x }));
    const a = {
      select: () => a, order: () => a, limit: () => a,
      eq: (c, v) => { d = d.filter(x => String(x[c]) === String(v)); return a; },
      in: (c, vs) => { d = d.filter(x => vs.map(String).includes(String(x[c]))); return a; },
      is: () => a, neq: (c, v) => { d = d.filter(x => String(x[c]) !== String(v)); return a; },
      ilike: (c, v) => { d = d.filter(x => String(x[c] || '').toLowerCase().includes(String(v).replace(/%/g, '').toLowerCase())); return a; },
      single: async () => ({ data: d[0] || null, error: null }), maybeSingle: async () => ({ data: d[0] || null, error: null }),
      update: () => ({ eq: async () => ({ data: null, error: null }) }),
      insert: () => ({ then: async res => (res ? res({ data: null, error: null }) : { data: null, error: null }) }),
      delete: () => ({ eq: async () => ({ data: null, error: null }) }),
      then: (res) => Promise.resolve(res ? res({ data: d, error: null }) : { data: d, error: null })
    };
    return a;
  };
  window.sb = { from: q, rpc: async () => ({ data: null, error: { message: 'not installed' } }) };
  window.ReportEngine.init(window.sb);
});

console.log('  [boot errors so far: ' + errs.length + '] ' + errs.join(' ; '));
console.log('1. Every output appears with popups BLOCKED (item 18)');
const shown = await page.evaluate(async () => {
  const out = {};
  const ctxBase = { class: 'SSS 2A', term: 'First Term', session: '2026/2027' };
  const cases = [
    ['student', () => ReportEngine.renderStudent({ ...ctxBase, student: 'Ada Obi' }), false],
    ['class', () => ReportEngine.renderClass({ ...ctxBase }), true],
    ['subject', () => ReportEngine.renderSubject({ ...ctxBase, subject: 'Physics' }), false]
  ];
  for (const [name, render, land] of cases) {
    let html = '';
    try { html = await render(); } catch (e) { out[name] = { error: String(e.message || e) }; continue; }
    const okp = ReportEngine.preview('Test — ' + name, html, land);
    const host = document.getElementById('re-preview');
    out[name] = {
      rendered: String(html || '').length,
      previewShown: !!okp && !!host,
      previewChars: host ? host.innerHTML.length : 0,
      hasPrintButton: host ? /Print \/ Save PDF/.test(host.innerHTML) : false,
      hasName: host ? /Ada Obi|Bola Eze/.test(host.innerHTML) : false,
      hasLogo: host ? /<table/i.test(host.innerHTML) : false,
      openCalls: 0
    };
    ReportEngine.closePreview();
  }
  return out;
});
ok(!shown.student.error, 'the student report card renders', shown.student);
ok(shown.student.previewShown, 'and APPEARS in the preview with a blocked popup', shown.student);
ok(shown.student.hasName, 'with the learner on it', shown.student.hasName);
ok(shown.student.hasPrintButton, 'and a print button that needs no popup', shown.student.hasPrintButton);
ok(!shown.class.error && shown.class.previewShown, 'the class broadsheet appears too', shown.class);
ok(shown.class.rendered > 400, 'and has content', shown.class.rendered);
ok(!shown.subject.error && shown.subject.previewShown, 'the subject (teacher) broadsheet appears too', shown.subject);
ok(shown.subject.hasName, 'with the learners on it', shown.subject.hasName);

console.log('  [errors after section 1: ' + errs.length + '] ' + errs.join(' ; '));
console.log('\n2. Printing and saving never depend on a popup');
const print = await page.evaluate(() => {
  try {
    ReportEngine.preview('X', '<div class="sheet"><table><tr><td>1</td></tr></table></div>', false);
    const pOk = ReportEngine.printPreview();
    const dOk = ReportEngine.downloadPreview();
    const frame = document.getElementById('re-print-frame');
    return { pOk: pOk !== false, dOk: dOk !== false, frameMade: !!frame, frameHasSheet: frame ? /<table/i.test(frame.contentWindow.document.body.innerHTML) : false };
  } catch (e) { return { error: String(e.message || e) }; }
});
ok(!print.error, 'no throw', print);
ok(print.pOk, 'the print path returns cleanly with popups blocked', print);
ok(print.frameMade && print.frameHasSheet, 'and prints through a hidden frame that carries the sheet', print);
ok(print.dOk, 'the save-as-file path returns cleanly', print);

console.log('  [errors after section 2: ' + errs.length + '] ' + errs.join(' ; '));
console.log('\n3. The class decides the subjects (items 19 and 6)');
const subs = await page.evaluate(() => {
  const reg = [
    { name: 'Physics', level: 'SSS', department: 'Science', classes: ['SSS 2A'] },
    { name: 'Chemistry', level: 'SSS', department: 'Science', classes: ['SSS 2A'] },
    { name: 'English Language', level: 'SSS', department: '', classes: ['SSS 2A'] },
    { name: 'Coding & Robotics', level: 'SSS', department: '', classes: ['SSS 2A'] },
    { name: 'Further Mathematics', level: 'SSS', department: 'Science', classes: ['SSS 3A'] },
    { name: 'Business Studies', level: 'JSS', department: 'Business', classes: ['JSS 1'] }
  ];
  return {
    noDept: SCSubjects.forClass(reg, { class: 'SSS 2A' }, []),
    science: SCSubjects.forClass(reg, { class: 'SSS 2A' }, ['Science']),
    /* round 77 (item 8) — a DEPARTMENT narrows ONE LEARNER'S card, never the class's
       list: the build-a-report-card dropdown must offer every subject mapped to the
       class, whatever department this term's roster happens to hold. */
    artsClass: SCSubjects.forClass(reg, { class: 'SSS 2A' }, ['Arts']),
    arts: SCSubjects.offerings(reg, { class: 'SSS 2A', department: 'Arts' }),
    scienceLearner: SCSubjects.offerings(reg, { class: 'SSS 2A', department: 'Science' }),
    jss: SCSubjects.forClass(reg, { class: 'JSS 1' }, []),
    arm: SCSubjects.forClass(reg, { class: 'SSS 2A (Blue)' }, []),
    unmapped: SCSubjects.forClass(reg, { class: 'SSS 9Z' }, [])
  };
});
ok(subs.noDept.length === 4, 'a class with four mapped subjects offers four — not one (item 19)', subs.noDept);
ok(subs.noDept.includes('Physics') && subs.noDept.includes('Chemistry'), 'including the departmental ones that used to vanish', subs.noDept);
ok(!subs.noDept.includes('Further Mathematics'), 'and NOT a subject mapped to another class (item 6)', subs.noDept);
ok(!subs.noDept.includes('Business Studies'), 'nor a subject from another level', subs.noDept);
ok(subs.science.includes('Physics') && subs.science.includes('English Language') && subs.science.includes('Coding & Robotics'), 'a known Science department keeps Science + general subjects', subs.science);
ok(!subs.arts.includes('Physics'), 'an Arts LEARNER is not offered Physics', subs.arts);
ok(subs.artsClass.includes('Physics') && subs.artsClass.includes('Chemistry'), 'but the CLASS list still offers every mapped subject (item 8)', subs.artsClass);
ok(subs.scienceLearner.includes('Physics') && !subs.scienceLearner.includes('Further Mathematics'), 'a Science learner keeps his own subjects and never another class\'s', subs.scienceLearner);
ok(subs.arts.includes('Coding & Robotics'), 'but is offered the general subjects', subs.arts);
ok(subs.jss.length === 1 && subs.jss[0] === 'Business Studies', 'a junior class gets its own mapped subjects, departmental or not', subs.jss);
ok(subs.arm.includes('Physics'), 'an arm name ("SSS 2A (Blue)") still finds the class base mapping', subs.arm);
ok(subs.unmapped.length === 0, 'a class with no mapping offers nothing here — so the page can say so instead of guessing', subs.unmapped);

console.log('\n4. Nothing threw anywhere');
ok(errs.length === 0, 'no page error', errs.slice(0, 3));

await b.close(); srv.close();
console.log('\n' + (fail ? 'OUTPUTS-AND-SUBJECTS FAILED: ' + fail + ' failed, ' + pass + ' passed' : 'OUTPUTS AND SUBJECTS OK — ' + pass + ' passed, 0 failed'));
process.exit(fail ? 1 : 0);
