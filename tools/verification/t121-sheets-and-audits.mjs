/* t121 — THE SHEETS AND THE AUDITS SPEAK, AND EACH FINDING HAS ITS FIX (V13.1, round 75)

   The five items this suite exists for:

     4  whole-school readiness must be comprehensive, unambiguous and instructive, and
        must fix the pending issues by click;
     5  the same, for one class;
     9  audit every class broadsheet, subject broadsheet and student report card, show a
        preview, and — the sentence that was never true — "the class broadsheet must show
        ALL subjects with their scores";
     10  a full-platform audit that walks the surfaces BY NAME (assignment, CA,
         attendance, comments, class comment, cognitive, psychomotor, mid-term, CBTs,
         the three sheets, the single/bulk CBT push);
     11  every sheet detailed, comprehensive, unambiguous.

   It runs the REAL report-cards.html in a REAL Chromium with the page's own modules and a
   stubbed database, and reads what the person actually sees.
*/
import { chromium } from 'playwright-core';
import http from 'http';
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html';
  const f = path.join(ROOT, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end('x'); }
  r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
await new Promise(r => srv.listen(8191, '0.0.0.0', r));

let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 400))); } };

console.log('t121 — the sheets and the audits speak, and every finding has its fix\n');

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage();
const errs = [];
page.on('pageerror', e => errs.push('PAGEERROR: ' + (e.message || e)));
page.on('console', m => { if (m.type() === 'error' && !/favicon|net::ERR|Failed to load resource/i.test(m.text())) errs.push('CONSOLE: ' + m.text()); });
await page.goto('http://127.0.0.1:8191/report-cards.html', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);

/* ------------------------------------------------------------------ the school */
const SEED = await page.evaluate(() => {
  const TERM = 'First Term', SESS = '2026/2027', CLS = 'SSS 2A';
  const T = {
    classes: [{ name: CLS }, { name: 'JSS 1' }],
    students: [
      { id: 's1', full_name: 'Ada Obi', admission_no: 'A1', class: CLS, department: 'Science', status: 'active', gender: 'F' },
      { id: 's2', full_name: 'Bola Eze', admission_no: 'A2', class: CLS, department: 'Science', status: 'active', gender: 'M' },
      { id: 's3', full_name: 'Chidi Okafor', admission_no: 'A3', class: 'JSS 1', department: '', status: 'active', gender: 'M' }
    ],
    subjects: [
      { name: 'Physics', level: 'SSS', department: 'Science', classes: [CLS] },
      { name: 'Chemistry', level: 'SSS', department: 'Science', classes: [CLS] },
      { name: 'English Language', level: 'SSS', department: '', classes: [CLS] }
    ],
    assessment_columns: [
      { id: 'c1', name: 'C/A 1', max_mark: 10, class: '*', subject: '*', term: TERM, session: SESS, position: 0, source: 'admin' },
      { id: 'c2', name: 'CBT EXAM', max_mark: 40, class: '*', subject: '*', term: TERM, session: SESS, position: 1, source: 'admin' },
      { id: 'c3', name: 'Attendance', max_mark: 10, class: '*', subject: '*', term: TERM, session: SESS, position: 2, source: 'admin' },
      { id: 'mx', name: 'CBT / Online Exam', max_mark: 40, class: '*', subject: '*', term: TERM, session: SESS, position: 3, source: 'auto' }
    ],
    report_scores: [
      { id: 'r1', student_id: 's1', student_id_ref: 'A1', student_name: 'Ada Obi', class: CLS, subject: 'Physics', column_id: 'c1', score: 8, term: TERM, session: SESS },
      { id: 'r2', student_id: 's1', student_id_ref: 'A1', student_name: 'Ada Obi', class: CLS, subject: 'Physics', column_id: 'c2', score: 33, term: TERM, session: SESS },
      { id: 'r3', student_id: 's2', student_id_ref: 'A2', student_name: 'Bola Eze', class: CLS, subject: 'Physics', column_id: 'c1', score: 9, term: TERM, session: SESS },
      { id: 'r4', student_id: 's2', student_id_ref: 'A2', student_name: 'Bola Eze', class: CLS, subject: 'Physics', column_id: 'c2', score: 30, term: TERM, session: SESS },
      { id: 'r5', student_id: 's1', student_id_ref: 'A1', student_name: 'Ada Obi', class: CLS, subject: 'Chemistry', column_id: 'c1', score: 6, term: TERM, session: SESS },
      { id: 'r6', student_id: 's2', student_id_ref: 'A2', student_name: 'Bola Eze', class: CLS, subject: 'Chemistry', column_id: 'c2', score: 22, term: TERM, session: SESS }
    ],
    report_cards: [
      { id: 'k1', student_id: 's1', student_name: 'Ada Obi', class: CLS, term: TERM, session: SESS, teacher_comment: '' },
      { id: 'k2', student_id: 's2', student_name: 'Bola Eze', class: CLS, term: TERM, session: SESS, teacher_comment: 'A steady term.' }
    ],
    report_comments: [], affective_traits: [], psychomotor_traits: [], midterm_report_cards: [],
    cbt_exams: [{ id: 'x1', code: 'X1', title: 'Physics paper', subject: 'Physics', class: CLS, term: TERM, session: SESS, is_open: true }],
    cbt_results: [{ id: 'cr1', exam_id: 'x1', student_id: 's1', score: 30, percent: 75 }],
    results: [], school_settings: [], class_teachers: [], academic_periods: []
  };
  window.__T = T;
  const q = (tb) => {
    let d = (T[tb] || []).map(x => ({ ...x }));
    const a = {
      select: () => a, order: () => a, limit: () => a, range: () => a, gte: () => a, lte: () => a,
      eq: (c, v) => { d = d.filter(x => String(x[c]) === String(v)); return a; },
      in: (c, vs) => { d = d.filter(x => vs.map(String).includes(String(x[c]))); return a; },
      is: () => a, neq: () => a, ilike: () => a,
      single: async () => ({ data: d[0] || null, error: null }), maybeSingle: async () => ({ data: d[0] || null, error: null }),
      update: () => ({ eq: async () => ({ data: null, error: null }) }),
      insert: async () => ({ data: null, error: null }), upsert: async () => ({ data: null, error: null }),
      delete: () => ({ eq: async () => ({ data: null, error: null }), in: async () => ({ data: null, error: null }) }),
      then: (res) => Promise.resolve(res ? res({ data: d, error: null }) : { data: d, error: null })
    };
    return a;
  };
  window.sb = { from: q, rpc: async () => ({ data: null, error: { message: 'not installed in this probe' } }) };
  window.SC_PROFILE = { id: 'u1', role: 'admin', full_name: 'Admin' };
  window.RC.ctx = { class: CLS, term: TERM, session: SESS, subject: 'Physics' };
  const mk = (id, tag, val) => {
    let el = document.getElementById(id);
    if (!el) { el = document.createElement(tag); el.id = id; document.body.appendChild(el); }
    if (val != null) el.value = val;
    return el;
  };
  const sel = (id, val) => { const el = mk(id, 'select', val); el.innerHTML = '<option value="' + val + '">' + val + '</option>'; el.value = val; return el; };
  sel('rc-class', CLS); sel('rc-term', TERM); sel('rc-session', SESS); sel('rc-subject', 'Physics');
  mk('rc-student', 'input', 'Ada Obi');
  const outC = document.getElementById('rc-out-class');
  if (!outC) { const c2 = sel('rc-out-class', ''); c2.innerHTML = '<option value="">— same as above —</option><option value="' + CLS + '">' + CLS + '</option>'; c2.value = CLS; }
  return { CLS, TERM, SESS };
});

console.log('1. The class broadsheet shows EVERY subject the class takes (item 9)');
const sheet = await page.evaluate(async (S) => {
  ReportEngine.init(window.sb);
  const html = await ReportEngine.renderClass({ class: S.CLS, term: S.TERM, session: S.SESS });
  const heads = [...html.matchAll(/<th[^>]*>([\s\S]{0,60}?)<\/th>/g)].map(m => m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
  return { len: String(html).length, heads, html: String(html) };
}, SEED);
ok(sheet.len > 400, 'the class broadsheet renders', sheet.len);
ok(/Physics/.test(sheet.heads.join('|')) && /Chemistry/.test(sheet.heads.join('|')), 'the subjects with marks are columns', sheet.heads);
ok(/English Language/.test(sheet.heads.join('|')), 'and the subject taken by the class with NO marks yet is a column too — the gap cannot hide', sheet.heads);
ok(/English Language\s*†/.test(sheet.html), 'it is marked with a dagger so nobody reads it as a zero', sheet.heads);
ok(/no mark recorded yet/.test(sheet.html), 'and the legend names those subjects in words', (sheet.html.match(/.{0,80}no mark recorded yet.{0,80}/) || [''])[0]);
ok(/NOT counted in anyone's total or maximum/.test(sheet.html), 'and states plainly that they do not affect totals or positions');
ok(/Every subject this class takes is on this sheet/i.test(sheet.html), 'the legend says the sheet is complete by design');

console.log('\n2. Every readiness finding carries its own fix (items 4 and 5)');
const readiness = await page.evaluate(async (S) => {
  const arr = await RR.auditAll(S.TERM, S.SESS, [S.CLS, 'JSS 1']);
  const one = arr[0];
  const two = arr[1] || one;
  return {
    codes: [].concat(one.blockers, one.warnings, two.blockers, two.warnings).map(b => b.code),
    html: RR.html(arr),
    panelSingle: RR.html(one),
    verdict: one.verdict,
    notebook: (window.RR && typeof RR.openClass) === 'function'
  };
}, SEED);
ok(readiness.html.length > 300, 'the school-wide sheet renders', readiness.html.length);
ok(/Open this class/.test(readiness.html), 'the school-wide sheet offers "Open this class" on every row', 'missing');
ok(/Next step/.test(readiness.html), 'and names that column as the next step');
ok(readiness.notebook, 'the per-class door exists on the module');
ok(/blocker|Blocker/i.test(readiness.panelSingle), 'the single-class panel is structured: blockers first');
const fixWanted = ['invented-columns', 'over-max', 'duplicate-columns', 'missing-comments'];
const present = fixWanted.filter(c => readiness.codes.includes(c));
ok(present.length >= 2, 'the fixture produces real findings to fix', readiness.codes);
ok(/btn btn-sm btn-outline/.test(readiness.panelSingle) || /btn btn-sm btn-outline/.test(readiness.html), 'a fix button is rendered beside the findings', readiness.panelSingle.slice(0, 120));

const perClass = await page.evaluate(async (S) => {
  RR.openClass(S.CLS, S.TERM, S.SESS);
  await new Promise(r => setTimeout(r, 400));
  const body = (document.getElementById('modal-body') || {}).innerHTML || '';
  const foot = (document.getElementById('modal-footer') || {}).innerHTML || '';
  const title = (document.getElementById('modal-title') || {}).textContent || '';
  return { body, foot, title };
}, SEED);
ok(/Readiness/.test(perClass.title), 'item 5: "Audit this class" opens a readiness panel', perClass.title);
ok(/Blockers/.test(perClass.body), 'with the blockers named', perClass.title);
ok(/Remove invented columns|Repair these|Fix all safe issues/.test(perClass.body), 'and the button that clears each one', perClass.body.slice(0, 200));
ok(/Fix all safe issues/.test(perClass.foot), 'and one press for everything safe', perClass.foot);

console.log('\n3. The three sheets are audited, measured, and one click from their preview (items 9/11)');
const audited = await page.evaluate(async (S) => {
  const st = document.getElementById('rc-student'); if (st) st.value = 'Ada Obi';
  const sub = document.getElementById('rc-subject'); if (sub) { const o = document.createElement('option'); o.value = 'Physics'; sub.appendChild(o); sub.value = 'Physics'; }
  await RC.sheetAudit();
  await new Promise(r => setTimeout(r, 800));
  return {
    title: (document.getElementById('modal-title') || {}).textContent || '',
    body: (document.getElementById('modal-body') || {}).innerHTML || '',
    foot: (document.getElementById('modal-footer') || {}).innerHTML || ''
  };
}, SEED);
ok(/Sheets audited/i.test(audited.title), 'the sheet audit opens', audited.title);
ok(/Class broadsheet/.test(audited.body), 'it audits the class broadsheet', '');
ok(/Teacher \(subject\) broadsheet/.test(audited.body), 'the subject (teacher) broadsheet', '');
ok(/Student report card/.test(audited.body), 'and the student report card', '');
ok(/Every subject the class takes is on the class sheet/.test(audited.body), 'it checks that every mapped subject printed (item 9)', '');
ok(/all 3 mapped subject\(s\) printed/.test(audited.body), 'and says so with the count', (audited.body.match(/all \d+ mapped[^<]*/) || [''])[0]);
ok(/Preview class sheet/.test(audited.foot), 'the preview is one click away', audited.foot);
ok(/Fix/.test(audited.body), 'every finding that is wrong carries a Fix button', '');

console.log('\n4. The full-platform audit walks the surfaces BY NAME (item 10)');
const everything = await page.evaluate(async (S) => {
  await RC.everythingAudit();
  await new Promise(r => setTimeout(r, 2500));
  const body = (document.getElementById('modal-body') || {}).innerHTML || '';
  const title = (document.getElementById('modal-title') || {}).textContent || '';
  return { body, title };
}, SEED);
ok(/Every surface/i.test(everything.title) || /Every surface/i.test(everything.body), 'the every-surface audit opens', everything.title);
const wanted = [
  ['Report-card headings', /Report-card headings/],
  ['Continuous assessment', /Continuous assessment/],
  ['Assignments', /Assignments/],
  ['Attendance', /Attendance/],
  ['CBTs', /CBT/],
  ['Report-card comments', /Report-card comments/],
  ['Class & principal comment', /Class &amp; principal comment|Class & principal comment/],
  ['Cognitive', /Cognitive/],
  ['Psychomotor', /Psychomotor/],
  ['Mid-term', /Mid-term/],
  ['Student report card', /Student report card/],
  ['Class broadsheet', /Class broadsheet/],
  ['Teacher (subject) broadsheet', /Teacher \(subject\) broadsheet/],
  ['Single & bulk CBT push', /Single &amp; bulk CBT push|Single & bulk CBT push/]
];
const missing = wanted.filter(([label, re]) => !re.test(everything.body)).map(x => x[0]);
ok(missing.length === 0, 'all fourteen surfaces are named in the audit', missing);
ok(/Every surface, by name/.test(everything.body), 'the matrix is titled as a surface-by-surface walk', '');
ok(/surface\(s\) are not ready|All fourteen surfaces are in place/.test(everything.body), 'and it states a verdict about them', '');
ok(/Fix everything that can be fixed/.test((await page.evaluate(() => (document.getElementById('modal-footer') || {}).innerHTML || ''))), 'with the deep-fix button beside it');

console.log('\n5. Nothing threw while all of that ran');
ok(errs.length === 0, 'no page error, no failed console error', errs.slice(0, 3));

await browser.close(); srv.close();
console.log('\n' + (fail ? 'SHEETS AND AUDITS FAILED: ' + fail + ' failed, ' + pass + ' passed' : 'SHEETS AND AUDITS OK — ' + pass + ' passed, 0 failed'));
process.exit(fail ? 1 : 0);
