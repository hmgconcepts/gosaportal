/* t127 — THE REPORTS PAGE, AGAINST FOURTEEN REAL STORAGE SHAPES (round 78).
   ------------------------------------------------------------------------------
   t126 proves the ENGINE keeps every mark. This proves the PAGE does: it loads the
   real report-cards.html in a browser, stubs only the database, and for each storage
   shape drives `RC.init()` → `RC.onClassChange()` → `RC.load()` (the school's own
   "load/build") and then renders the class sheet, the learner's card and the
   teacher's sheet. The four marks the school entered (8, 33 for Ada — 9, 30 for Bola)
   must be findable in the grid or on the sheets, in EVERY shape.

   The shapes are the ones that made records disappear in the field: a blank period on
   a column, a column from another session, a blank period on a MARK, a subject spelled
   "Maths" on the register and "Mathematics" on the marks, `subject='*'`, a blank
   subject, a register that maps no class, arms ("JSS 1A") against a base ("JSS 1"),
   and a school whose marks predate report-card columns entirely.
   ============================================================================== */
import { chromium } from 'playwright-core';
import http from 'http'; import fs from 'fs'; import path from 'path';

const ROOT = '/home/user/repos/schoolconnect';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, r) => {
  let p = decodeURIComponent(String(q.url || '/').split('?')[0]); if (p === '/') p = '/report-cards.html';
  const f = path.join(ROOT, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
await new Promise(r => srv.listen(0, '0.0.0.0', r));
const base = 'http://127.0.0.1:' + srv.address().port;

const b = await chromium.launch({ args: ['--no-sandbox'] });

/* every variation is a full page load, so one leak cannot disguise another */
const D = { studentClass: 'JSS 1', scoreClass: 'JSS 1', subject: 'Mathematics', scoreSubject: 'Mathematics',
  term: 'First Term', scoreTerm: 'First Term', session: '2026/2027', scoreSession: '2026/2027',
  regName: 'Mathematics', regClasses: ['JSS 1'], regEmpty: false, colSubject: '*', colClass: '*',
  colTerm: 'First Term', colSession: '2026/2027', legacy: false };

const ALL_VARIATIONS = [
  { name: 'baseline' },
  { name: 'register is EMPTY (school never filled Subjects page)', regEmpty: true },
  { name: 'register names differ from the marks (Maths vs Mathematics)', regName: 'Maths' },
  { name: 'register does not map this class', regClasses: ['JSS 2'] },
  { name: 'columns are per-subject, not school-wide', colSubject: 'Mathematics' },
  { name: 'columns carry the class, not *', colClass: 'JSS 1' },
  { name: 'columns have a BLANK term and session', colTerm: '', colSession: '' },
  { name: 'columns are for another session', colSession: '2025/2026' },
  { name: 'marks carry a BLANK term and session', scoreTerm: '', scoreSession: '' },
  { name: 'marks stored with subject = * (class-wide)', scoreSubject: '*' },
  { name: 'marks stored with subject blank', scoreSubject: '' },
  { name: 'marks stored under a different subject spelling', scoreSubject: 'MATHEMATICS ' },
  { name: 'page picks JSS 1A, marks say JSS 1', studentClass: 'JSS 1A', scoreClass: 'JSS 1' },
  { name: 'marks in the legacy results table only', legacy: true }
];
const VARIATIONS = ALL_VARIATIONS.map(v => Object.assign({}, D, v)).slice(0, Number(process.env.ONLY || 99));

const results = [];
for (const V of VARIATIONS) {
  const page = await b.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e.message || e).slice(0, 160)));
  await page.goto(base + '/report-cards.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  const out = await page.evaluate(async (V) => {
    const mk = (id, tag) => { let el = document.getElementById(id); if (!el) { el = document.createElement(tag); el.id = id; document.body.appendChild(el); } return el; };
    ['rc-class select', 'rc-subject select', 'rc-term select', 'rc-session select', 'rc-cols div', 'rc-grid div', 'rc-grid-note div',
      'rc-student input', 'rc-out-class select', 'rc-out-term select', 'rc-out-session select', 'rc-subject-note small'].forEach(s => {
        const [id, tag] = s.split(' '); mk(id, tag);
      });
    const TERM = V.term, SESS = V.session;
    const students = [
      { id: 's1', full_name: 'Ada Obi', admission_no: 'ADM/1', class: V.studentClass, status: 'active' },
      { id: 's2', full_name: 'Bola Eze', admission_no: 'ADM/2', class: V.studentClass, status: 'active' }
    ];
    const subjects = V.regEmpty ? [] : [{ id: 'j1', name: V.regName, level: 'JSS', department: '', classes: V.regClasses }];
    const columns = [
      { id: 'c1', name: 'C/A 1', max_mark: 10, class: V.colClass, subject: V.colSubject, term: V.colTerm, session: V.colSession, position: 0, source: 'admin' },
      { id: 'c2', name: 'EXAM', max_mark: 40, class: V.colClass, subject: V.colSubject, term: V.colTerm, session: V.colSession, position: 1, source: 'admin' }
    ];
    const scores = [
      { id: 'r1', student_id: 's1', student_id_ref: 'ADM/1', student_name: 'Ada Obi', class: V.scoreClass, subject: V.scoreSubject, column_id: 'c1', score: 8, term: V.scoreTerm, session: V.scoreSession },
      { id: 'r2', student_id: 's1', student_id_ref: 'ADM/1', student_name: 'Ada Obi', class: V.scoreClass, subject: V.scoreSubject, column_id: 'c2', score: 33, term: V.scoreTerm, session: V.scoreSession },
      { id: 'r3', student_id: 's2', student_id_ref: 'ADM/2', student_name: 'Bola Eze', class: V.scoreClass, subject: V.scoreSubject, column_id: 'c1', score: 9, term: V.scoreTerm, session: V.scoreSession },
      { id: 'r4', student_id: 's2', student_id_ref: 'ADM/2', student_name: 'Bola Eze', class: V.scoreClass, subject: V.scoreSubject, column_id: 'c2', score: 30, term: V.scoreTerm, session: V.scoreSession }
    ];
    const legacy = V.legacy ? [
      { id: 'l1', student_id: 's1', student_name: 'Ada Obi', admission_no: 'ADM/1', class: V.scoreClass, subject: V.scoreSubject, term: V.scoreTerm, session: V.scoreSession, ca1: 8, exam: 33, total: 41 },
      { id: 'l2', student_id: 's2', student_name: 'Bola Eze', admission_no: 'ADM/2', class: V.scoreClass, subject: V.scoreSubject, term: V.scoreTerm, session: V.scoreSession, ca1: 9, exam: 30, total: 39 }
    ] : [];
    const T = { students, subjects, assessment_columns: V.legacy ? [] : columns, report_scores: V.legacy ? [] : scores, results: legacy, classes: [], school_settings: [], report_comments: [], attendance: [], academic_periods: [], fee_payments: [], student_term_metrics: [], affective_traits: [], psychomotor_traits: [] };
    const q = (tb) => {
      let d = (T[tb] || []).map(x => ({ ...x }));
      const a = {
        select: () => a, order: () => a, range: () => a, gte: () => a, lte: () => a,
        limit: () => a,
        eq: (c, v) => { d = d.filter(x => String(x[c]) === String(v)); return a; },
        in: (c, vs) => { d = d.filter(x => (vs || []).map(String).includes(String(x[c]))); return a; },
        is: (c, v) => { d = d.filter(x => (v === null ? x[c] == null : x[c] === v)); return a; },
        neq: (c, v) => { d = d.filter(x => String(x[c]) !== String(v)); return a; },
        ilike: (c, v) => { d = d.filter(x => String(x[c] || '').toLowerCase().includes(String(v).replace(/%/g, '').toLowerCase())); return a; },
        single: async () => ({ data: d[0] || null, error: null }), maybeSingle: async () => ({ data: d[0] || null, error: null }),
        update: () => ({ eq: async () => ({ data: null, error: null }) }),
        insert: async () => ({ data: null, error: null }), upsert: async () => ({ data: null, error: null }),
        delete: () => ({ eq: async () => ({ data: null, error: null }), in: async () => ({ data: null, error: null }) }),
        then: (res) => Promise.resolve(res ? res({ data: d, error: null }) : { data: d, error: null })
      };
      return a;
    };
    window.sb = { from: q, rpc: async () => ({ data: null, error: { message: 'not installed' } }) };
    window.SC_PROFILE = { id: 'u1', role: 'admin', full_name: 'Admin' };
    /* the REAL SCTerm stays in place — only its database-facing bits are stubbed, so the
       probe measures the shipped comparison rules and not the probe's opinion of them */
    if (window.SCTerm) {
      window.SCTerm.resolve = async () => ({ term: TERM, session: SESS, complete: true });
      window.SCTerm.remember = () => { };
      window.SCTerm.current = { term: TERM, session: SESS };
    }
    const fill = (id, vals, sel) => { const el = document.getElementById(id); el.innerHTML = vals.map(v => `<option value="${v}">${v}</option>`).join(''); if (sel) el.value = sel; };
    fill('rc-class', ['JSS 1'], 'JSS 1'); fill('rc-term', [TERM], TERM); fill('rc-session', [SESS], SESS);
    fill('rc-out-class', ['', 'JSS 1'], ''); fill('rc-out-term', ['', TERM], ''); fill('rc-out-session', ['', SESS], '');

    const res = { steps: [], warns: [] };
    const forceClass = (v) => { const el = document.getElementById('rc-class'); if (![...el.options].some(o => o.value === v)) { const o = document.createElement('option'); o.value = v; o.textContent = v; el.appendChild(o); } el.value = v; };
    const ow = console.warn; console.warn = (...a) => { res.warns.push(a.map(String).join(' ').slice(0, 160)); try { ow(...a); } catch (_) { } };
    try { await RC.init(); } catch (e) { res.initErr = String(e.message || e); }
    forceClass('JSS 1');
    await RC.onClassChange();
    const subOpts = [...document.getElementById('rc-subject').options].map(o => o.value).filter(Boolean);
    res.subjectOptions = subOpts;
    const sub = document.getElementById('rc-subject');
    sub.value = subOpts.includes('Mathematics') ? 'Mathematics' : (subOpts[0] || '');
    res.chosenSubject = sub.value;
    try { await RC.load(); } catch (e) { res.loadErr = String(e.message || e); }
    res.students = (RC.students || []).length;
    res.cols = (RC.cols || []).length;
    await new Promise(r => setTimeout(r, 300));
    const inputs = [...document.querySelectorAll('#rc-grid input[data-col]')];
    res.gridInputs = inputs.length;
    res.gridFilled = inputs.filter(i => String(i.value || '').trim() !== '').length;
    res.gridValues = inputs.map(i => i.value || '').filter(Boolean);
    res.gridNote = (document.getElementById('rc-grid-note') || {}).textContent || '';
    res.gridHtml = (document.getElementById('rc-grid') || {}).innerHTML || '';
    res.gridHtmlLen = res.gridHtml.length;
    res.gridLegacy = /Saved results — /.test(res.gridHtml);
    res.debug = {
      classValue: document.getElementById('rc-class').value,
      ctx: { class: (RC.ctx || {}).class, subject: (RC.ctx || {}).subject },
      allSubjects: (RC._allSubjects || []).slice(0, 6),
      regLen: (RC._subjectReg || []).length,
      rosterAll: RC._rosterAll,
      spellings: RC._classSpellings,
      engineCtx: (() => { try { return ReportEngine.ctx || ''; } catch (_) { return ''; } })()
    };
    /* the sheets */
    try {
      ReportEngine.init(window.sb);
      const cls = String(await ReportEngine.renderClass({ class: 'JSS 1', term: TERM, session: SESS }));
      res.broadsheetLen = cls.length;
      const clsText = cls.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ');
      res.broadsheetHasMarks = /(?:^|\s)(8|33|9|30)(?:\s|$)/.test(clsText);
      res.broadsheetText = cls.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      const card = String(await ReportEngine.renderStudent({ student: 'Ada Obi', class: 'JSS 1', term: TERM, session: SESS }));
      res.cardLen = card.length;
      res.cardText = card.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      res.cardEmpty = /No result records found|No marks are recorded/i.test(card);
      res.cardTotal = (card.replace(/<[^>]+>/g, ' ').match(/Total Score[^0-9]{0,20}([\d.]+)\s*\/\s*([\d.]+)/) || []).slice(1).join('/');
      const sub2 = String(await ReportEngine.renderSubject({ class: 'JSS 1', subject: 'Mathematics', term: TERM, session: SESS }));
      res.subjectLen = sub2.length;
      res.subjectHasMarks = /(?:^|\s)(8|33|9|30)(?:\s|$)/.test(sub2.replace(/<[^>]+>/g, ' '));
      res.subjectText = sub2.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    } catch (e) { res.engineErr = String(e.message || e); }
    return res;
  }, V);
  results.push({ name: V.name, out, errs });
  await page.close();
}

let pass = 0, fail = 0;
const ok = (c, l, x) => {
  if (c) { pass++; console.log('  PASS ' + l); }
  else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 300))); }
};
const MARKS = ['8', '33', '9', '30'];

console.log('t127 — the Reports page keeps every mark, in every storage shape\n');
for (const r of results) {
  const o = r.out;
  console.log('\n== ' + r.name);
  const sheets = [o.broadsheetText || '', o.cardText || '', o.subjectText || ''].join(' ');
  const gridValues = (o.gridValues || []).map(String);
  const visible = MARKS.filter(n => gridValues.includes(n) || new RegExp('(?:^|\\s)' + n + '(?:\\s|$)').test(sheets));
  ok(r.errs.length === 0 && !o.loadErr && !o.engineErr && !o.initErr,
     'the page and the engine ran without throwing',
     r.errs.slice(0, 2).concat([o.loadErr || '', o.engineErr || '', o.initErr || '']).filter(Boolean));
  ok(visible.length === 4, 'all four marks the school entered are visible from this page',
     { visible, gridValues, cardLen: o.cardLen, subjectLen: o.subjectLen, bsLen: o.broadsheetLen });
  ok(!(o.subjectOptions || []).some(v => String(v).trim() === '*'),
     '"*" is never offered as a subject', o.subjectOptions);
  ok(!/No result records found/i.test(o.cardText || '') || visible.length === 4,
     'the card does not say "no records" over marks that exist');
  if (o.gridInputs) ok(o.gridFilled === 4, 'the grid shows the four figures in its cells', o.gridValues);
  else ok(!!o.gridLegacy, 'with no report columns, the older saved results are printed read-only', o.gridHtmlLen);
}

console.log('\n' + (fail ? 'REPORTS PAGE MATRIX FAILED: ' : 'REPORTS PAGE MATRIX OK — ') + pass + ' passed, ' + fail + ' failed');
await b.close(); srv.close();
process.exit(fail ? 1 : 0);
