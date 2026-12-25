/* t128 — ROUND 79: the four things the school needs to be true before it prints.
   ------------------------------------------------------------------------------
   Item 5  "we could not generate a student report card for any student in any class"
           → the card is produced for every learner in every class, and when the
             full-screen preview cannot be shown the sheet appears inline instead.
             Never nothing.
   Item 6  "🚀 Push attendance for EVERY class lists only one column"
           → the popup offers every admin heading of the period, not just the
             school-wide ones.
   Item 7  "the marks on the admin predefined columns are blank on load/build"
           → every admin heading (Assignment, C/A 1, C/A 2, CBT Exam, Attendance,
             Paper Exam) shows its saved marks, and a mark saved in a column the screen
             does not list is counted, listed with its figure, and can be brought onto
             the screen in one click.
   Items 1/2/4  "is every class ready to print, and what do the sheets actually say?"
           → the readiness gate measures every class from the database AND from the
             rendered sheets, and the sheet-field audit says which required fields each
             sheet carries.

   Both pages are the real files, in a real browser; only the database is stubbed.
   ============================================================================== */
import { chromium } from 'playwright-core';
import http from 'http'; import fs from 'fs'; import path from 'path';

const ROOT = '/home/user/repos/schoolconnect';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.webp': 'image/webp' };
const srv = http.createServer((q, r) => {
  let p = decodeURIComponent(String(q.url || '/').split('?')[0]); if (p === '/') p = '/report-cards.html';
  const f = path.join(ROOT, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
await new Promise(r => srv.listen(0, '0.0.0.0', r));
const base = 'http://127.0.0.1:' + srv.address().port;
const TERM = 'First Term', SESS = '2026/2027';

let pass = 0, fail = 0;
const ok = (c, l, x) => {
  if (c) { pass++; console.log('  PASS ' + l); }
  else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 320))); }
};

const ADMIN = [
  { id: 'a1', name: 'Assignment', max_mark: 10 }, { id: 'a2', name: 'C/A 1', max_mark: 10 },
  { id: 'a3', name: 'C/A 2', max_mark: 10 }, { id: 'a4', name: 'CBT Exam', max_mark: 20 },
  { id: 'a5', name: 'Attendance', max_mark: 10 }, { id: 'a6', name: 'Paper Exam', max_mark: 40 }
];

function school(overrides) {
  const t = {
    students: [
      { id: 's1', full_name: 'Ada Obi', admission_no: 'ADM/1', class: 'JSS 1', status: 'active', department: '' },
      { id: 's2', full_name: 'Bola Eze', admission_no: 'ADM/2', class: 'JSS 1', status: 'active', department: '' },
      { id: 's3', full_name: 'Chidi Musa', admission_no: 'ADM/3', class: 'JSS 2', status: 'active', department: '' }
    ],
    subjects: [
      { id: 'x1', name: 'Mathematics', level: 'junior', department: '', classes: ['JSS 1', 'JSS 2'] },
      { id: 'x2', name: 'English Language', level: 'junior', department: '', classes: ['JSS 1'] }
    ],
    classes: [{ name: 'JSS 1' }, { name: 'JSS 2' }],
    school_settings: [{ id: 1, terms: [TERM], sessions: [SESS] }],
    academic_periods: [{ term: TERM, session: SESS, starts_on: '2026-09-01', ends_on: '2026-12-10' }],
    assessment_columns: [], report_scores: [], results: [], report_cards: [], attendance_records: [],
    assignments: [], class_comments: [], report_comments: [], attendance: [], fee_payments: [],
    student_term_metrics: [], affective_traits: [], psychomotor_traits: [], subjects_teachers: []
  };
  ADMIN.forEach(c => t.assessment_columns.push(Object.assign({}, c, { class: '*', subject: '*', term: TERM, session: SESS, position: 0, source: 'admin' })));
  /* a heading designed for ANOTHER SUBJECT that carries a Mathematics mark */
  t.assessment_columns.push({ id: 'c9', name: 'English Project', max_mark: 20, class: '*', subject: 'English Language', term: TERM, session: SESS, position: 10, source: 'admin' });
  let n = 0;
  const put = (sid, adm, nm, cls, sub, vals) => ADMIN.forEach((c, i) => {
    n++;
    t.report_scores.push({ id: 'r' + n, column_id: c.id, student_id: sid, student_id_ref: adm, student_name: nm,
      class: cls, subject: sub, term: TERM, session: SESS, score: vals[i] });
  });
  put('s1', 'ADM/1', 'Ada Obi', 'JSS 1', 'Mathematics', [8, 7, 9, 17, 9, 33]);
  put('s1', 'ADM/1', 'Ada Obi', 'JSS 1', 'English Language', [9, 8, 8, 15, 10, 31]);
  put('s2', 'ADM/2', 'Bola Eze', 'JSS 1', 'Mathematics', [6, 5, 7, 12, 7, 22]);
  put('s3', 'ADM/3', 'Chidi Musa', 'JSS 2', 'Mathematics', [5, 4, 6, 11, 6, 20]);
  t.report_scores.push({ id: 'ry', column_id: 'c9', student_id: 's1', student_id_ref: 'ADM/1', student_name: 'Ada Obi',
    class: 'JSS 1', subject: 'Mathematics', term: TERM, session: SESS, score: 19 });
  return Object.assign(t, overrides || {});
}

const stub = (DATA) => {
  const mk = (id, tag) => { let el = document.getElementById(id); if (!el) { el = document.createElement(tag); el.id = id; document.body.appendChild(el); } return el; };
  ['rc-class select', 'rc-subject select', 'rc-term select', 'rc-session select', 'rc-cols div', 'rc-grid div',
    'rc-grid-note div', 'rc-student input', 'rc-out-class select', 'rc-out-term select', 'rc-out-session select',
    'rc-subject-note small'].forEach(s => { const sp = s.indexOf(' '); mk(sp < 0 ? s : s.slice(0, sp), sp < 0 ? 'div' : s.slice(sp + 1)); });
  window.__DATA = DATA;
  const q = (t) => {
    let d = (DATA[t] || []).slice();
    const a = {
      select: () => a, order: () => a, limit: () => a, range: () => a,
      eq: (c, v) => { d = d.filter(x => String(x[c]) === String(v)); return a; },
      neq: (c, v) => { d = d.filter(x => String(x[c]) !== String(v)); return a; },
      in: (c, v) => { d = d.filter(x => v.map(String).includes(String(x[c]))); return a; },
      is: (c, v) => { d = d.filter(x => (x[c] == null) === (v == null)); return a; },
      gte: () => a, lte: () => a,
      ilike: (c, v) => { d = d.filter(x => String(x[c] || '').toLowerCase().includes(String(v).replace(/%/g, '').toLowerCase())); return a; },
      single: async () => ({ data: d[0] || null, error: null }),
      maybeSingle: async () => ({ data: d[0] || null, error: null }),
      update: () => ({ eq: async () => ({ data: null, error: null }) }),
      insert: async () => ({ data: null, error: null }), upsert: async () => ({ data: null, error: null }),
      delete: () => ({ eq: async () => ({ data: null, error: null }), in: async () => ({ data: null, error: null }) }),
      then: (res) => Promise.resolve(res ? res({ data: d, error: null }) : { data: d, error: null })
    };
    return a;
  };
  window.sb = { from: q, rpc: async () => ({ data: { ok: true, written: 0 }, error: null }) };
  window.SC_PROFILE = { id: 'u1', role: 'admin', full_name: 'Admin' };
  if (window.SCTerm) {
    window.SCTerm.resolve = async () => ({ term: 'First Term', session: '2026/2027', complete: true });
    window.SCTerm.remember = () => { };
    window.SCTerm.current = { term: 'First Term', session: '2026/2027' };
  }
};

const b = await chromium.launch({ args: ['--no-sandbox'] });

/* ================= 1. the Reports page ================================= */
console.log('t128 — round 79: cards, columns, readiness\n');
console.log('1. Every learner, every class, gets a card (item 5)');
{
  const page = await b.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e.message || e).slice(0, 200)));
  await page.goto(base + '/report-cards.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  const out = await page.evaluate(async (DATA) => {
    window.__DATA = DATA.data;
    const stubFn = eval('(' + DATA.stubSrc + ')');
    stubFn(window.__DATA);
    const fill = (id, vals, sel) => { const el = document.getElementById(id); el.innerHTML = vals.map(v => `<option value="${v}">${v}</option>`).join(''); if (sel) el.value = sel; };
    fill('rc-class', ['JSS 1', 'JSS 2'], 'JSS 1'); fill('rc-term', ['First Term'], 'First Term'); fill('rc-session', ['2026/2027'], '2026/2027');
    fill('rc-out-class', ['', 'JSS 1', 'JSS 2'], ''); fill('rc-out-term', ['', 'First Term'], ''); fill('rc-out-session', ['', '2026/2027'], '');
    const res = { cards: [], fallback: null, widened: null, log: [] };
    try { const orig = RC.resolveStudent.bind(RC); RC.resolveStudent = async (raw) => { const out = await orig(raw); res.log.push({ raw, got: out && out.full_name }); return out; }; } catch (_) { }
    res.shows = [];
    try {
      const show = RC._showOutput.bind(RC);
      RC._showOutput = (title, html, land, empty) => { res.shows.push({ title: String(title || '').slice(0, 40), len: String(html || '').length }); return show(title, html, land, empty); };
    } catch (_) { }
    try { await RC.init(); } catch (e) { res.initErr = String(e.message || e); }
    const press = async (cls, who, fig) => {
      const el = document.getElementById('rc-class');
      if (![...el.options].some(o => o.value === cls)) { const o = document.createElement('option'); o.value = cls; o.textContent = cls; el.appendChild(o); }
      el.value = cls;
      await RC.onClassChange();
      const sel = document.getElementById('rc-subject');
      const opts = [...sel.options].map(o => o.value).filter(Boolean);
      sel.value = opts.includes('Mathematics') ? 'Mathematics' : (opts[0] || '');
      try { await RC.load(); } catch (_) { }
      /* the page may rebuild its picker while Load runs: type into the live node */
      const node = () => { const all = [...document.querySelectorAll('#rc-student')]; return all[all.length - 1] || null; };
      const inp = node();
      if (!inp) return { cls, who, err: 'no student input on the page', len: 0, hasName: false, hasFigures: false };
      inp.value = who;
      const valBefore = inp.value;
      try { if (window.ReportEngine && ReportEngine.closePreview) ReportEngine.closePreview(); } catch (_) { }
      let err = '';
      try { await RC.reportCard(); } catch (e) { err = String(e.message || e); }
      await new Promise(r => setTimeout(r, 400));
      const host = document.getElementById('re-preview');
      const panel = document.getElementById('rc-sheet-panel');
      const html = (host && host.innerHTML) || (panel && panel.innerHTML) || '';
      const text = String(html).replace(/<[^>]+>/g, ' ');
      return { cls, who, err, valBefore, len: String(html).length, host: !!host, panel: !!panel,
        hasName: text.toUpperCase().includes(String(who).toUpperCase()), sample: text.replace(/\s+/g, ' ').slice(0, 160),
        hasFigures: new RegExp('(?:^|\\s)' + fig + '(?:\\s|$)').test(text) };
    };
    res.cards.push(await press('JSS 1', 'Ada Obi', '33'));
    res.cards.push(await press('JSS 1', 'Bola Eze', '22'));
    res.cards.push(await press('JSS 2', 'Chidi Musa', '20'));
    /* the inline fallback: the overlay is present but cannot be seen */
    /* make the preview engine silently do nothing — exactly the reported symptom: the
       screen stays blank. The sheet must then appear inline instead of nowhere. */
    try { ReportEngine.preview = function () { }; } catch (_) { }
    try { RC._showOutput('Fallback sheet', '<div><table><tr><td>Ada Obi 41</td></tr></table></div>' + 'x'.repeat(500), false); } catch (e) { res.fallbackErr = String(e.message || e); }
    res.fallback = { panel: !!document.getElementById('rc-sheet-panel'),
      saysWhy: /could not be shown in this browser window/.test((document.getElementById('rc-sheet-panel') || {}).textContent || '') };
    /* the widened class */
    try { res.widened = await RC._classWhereMarksLive('Ada Obi', 'First Term', '2026/2027'); } catch (_) { }
    res.nodes = [...document.querySelectorAll('#rc-student')].map(e => e.tagName + '=' + String(e.value || '').slice(0, 20));
    return res;
  }, { stubSrc: stub.toString(), data: school() });
  ok(!out.initErr, 'the page initialises', out.initErr);
  out.cards.forEach(c => {
    ok(!c.err && c.len > 1500, c.who + ' (' + c.cls + ') — a card was produced', { err: c.err, len: c.len, typed: c.valBefore });
    ok(c.hasName, c.who + ' — the card is the learner\u2019s own', c.hasName ? undefined : c.sample);
    ok(c.hasFigures, c.who + ' — the card carries the learner\\u2019s marks', c.hasFigures);
  });
  console.log('  debug shows: ' + JSON.stringify(out.shows) + '\n  debug resolve log: ' + JSON.stringify(out.log) + '\n  debug inputs: ' + JSON.stringify(out.nodes) + '\n  typed: ' + JSON.stringify(out.cards.map(c => c.valBefore)));
  ok(out.fallback && out.fallback.panel, 'when the full-screen preview cannot be seen, the sheet appears inline', out.fallback);
  ok(out.fallback && out.fallback.saysWhy, 'and the inline panel says why it is there', out.fallback);
  ok(out.widened && out.widened.class === 'JSS 1' && out.widened.marks >= 6, 'the class that holds a learner\\u2019s marks is found from the marks themselves', out.widened);
  ok(errs.length === 0, 'nothing threw on the page', errs.slice(0, 2));
  await page.close();
}

/* ================= 2. the grid on the admin headings (item 7) ========== */
console.log('\n2. The admin\\u2019s own headings, and the mark outside the screen (item 7)');
{
  const page = await b.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e.message || e).slice(0, 200)));
  await page.goto(base + '/report-cards.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  const out = await page.evaluate(async (DATA) => {
    window.__DATA = DATA.data;
    const stubFn = eval('(' + DATA.stubSrc + ')');
    stubFn(window.__DATA);
    const fill = (id, vals, sel) => { const el = document.getElementById(id); el.innerHTML = vals.map(v => `<option value="${v}">${v}</option>`).join(''); if (sel) el.value = sel; };
    fill('rc-class', ['JSS 1', 'JSS 2'], 'JSS 1'); fill('rc-term', ['First Term'], 'First Term'); fill('rc-session', ['2026/2027'], '2026/2027');
    fill('rc-out-class', ['', 'JSS 1', 'JSS 2'], ''); fill('rc-out-term', ['', 'First Term'], ''); fill('rc-out-session', ['', '2026/2027'], '');
    try { await RC.init(); } catch (_) { }
    document.getElementById('rc-class').value = 'JSS 1';
    await RC.onClassChange();
    const sel = document.getElementById('rc-subject');
    const opts = [...sel.options].map(o => o.value).filter(Boolean);
    sel.value = opts.includes('Mathematics') ? 'Mathematics' : (opts[0] || '');
    let loadErr = '';
    try { await RC.load(); } catch (e) { loadErr = String(e.message || e); }
    await new Promise(r => setTimeout(r, 250));
    const inputs = [...document.querySelectorAll('#rc-grid input[data-col]')];
    const values = inputs.map(i => String(i.value || '')).filter(Boolean);
    const colsShown = (RC.cols || []).map(c => String(c.name));
    const outside = (RC._outside || []).length;
    const band = /are in a column this screen does not list/.test(document.getElementById('rc-grid').innerHTML || '');
    /* ROUND 89 (item 2) — the button now RE-FILES the mark into the heading the sheet
       prints and reloads from the database, so it is asynchronous and the cell shows
       the saved figure afterwards. */
    /* ROUND 89 (item 2) — the button RE-FILES a mark into the heading the sheet
       prints, saves it, and never bolts a column onto the screen. This fixture's
       stranded mark sits in an “English Project” column on a Mathematics grid: there
       is no such heading here, so the button must NOT invent one — it must say so. */
    let added = false, modalText = '';
    const om = window.openModal;
    window.openModal = (t, body, foot) => { modalText += ' ' + String(t || '') + ' ' + String(body || '').replace(/<[^>]+>/g, ' '); return om(t, body, foot); };
    const colsBefore = (window.__DATA.assessment_columns || []).length;
    try { added = await RC.showOutsideColumns(); } catch (_) { }
    await new Promise(r => setTimeout(r, 400));
    const after = [...document.querySelectorAll('#rc-grid input[data-col]')].map(i => String(i.value || '')).filter(Boolean);
    return { loadErr, colsShown, values, outside, band, added, after, modalText,
      colsBefore: colsBefore, colsAfter: (window.__DATA.assessment_columns || []).length,
      stray: (window.__DATA.report_scores || []).find(r => r.id === 'ry') };
  }, { stubSrc: stub.toString(), data: school() });
  ok(!out.loadErr, 'the grid loads without error', out.loadErr);
  ['Assignment', 'C/A 1', 'C/A 2', 'CBT Exam', 'Attendance', 'Paper Exam'].forEach(nm => {
    ok(out.colsShown.some(c => c.toLowerCase() === nm.toLowerCase()), 'the admin heading "' + nm + '" is a column on the screen', out.colsShown);
  });
  ok(out.values.length >= 12, 'every saved mark on those headings has a value in a cell', out.values);
  ok(out.outside === 1 && out.band, 'a mark saved in a column this screen does not list is counted and listed', { outside: out.outside, band: out.band });
  /* ============================================================================
     ROUND 90 (item 5) — THE CONTRACT CHANGED, BY THE SCHOOL'S OWN REQUEST.
       "When we click on ➕ Show their columns here … it should push the scores into
        affected [headings] without duplicating columns or automatically creating
        columns, and it should save the scores automatically. Then if we load/build
        again, it should not appear."
     ----------------------------------------------------------------------------
     Round 89 refused to move this mark, because its heading ("English Project") was
     not among the columns on screen — the button said "nothing could be moved" and
     the band came back on the next Load. The heading exists in the period (that is
     what the band IS), so the mark is now re-filed into it and the heading is made
     the school's own; the refuse-and-name branch is kept for a heading that does not
     exist anywhere at all. What has NOT changed: no column is ever created by this
     button, and the mark itself is never rewritten — only re-filed.
     ========================================================================== */
  ok(out.added === false, 'this mark\'s heading is not one the sheet prints — nothing is forced into a column that means something else (no invented column)', out.added);
  ok(/English Project/.test(out.modalText), 'and the button names the heading that is missing, so the admin can add it once', out.modalText.slice(0, 240));
  ok(out.colsAfter === out.colsBefore, 'and it creates no column at all (item 2)', { before: out.colsBefore, after: out.colsAfter });
  ok(out.stray && Number(out.stray.score) === 19,
    'the stranded mark keeps its own figure — the repair re-files a mark, it never rewrites one', out.stray);
  ok(out.stray && String(out.stray.column_id) === 'c9',
    'and the row stays exactly where it was — it is named, never moved into a heading that means something else', out.stray && out.stray.column_id);
  ok(errs.length === 0, 'nothing threw on the page', errs.slice(0, 2));
  await page.close();
}

/* ================= 3. the readiness gate + sheet fields (items 1/2/4) == */
console.log('\n3. Print readiness — every class measured from the rendered sheets (items 1/2/4)');
{
  const page = await b.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e.message || e).slice(0, 200)));
  await page.goto(base + '/report-cards.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  const out = await page.evaluate(async (DATA) => {
    window.__DATA = DATA.data;
    const stubFn = eval('(' + DATA.stubSrc + ')');
    stubFn(window.__DATA);
    const fill = (id, vals, sel) => { const el = document.getElementById(id); el.innerHTML = vals.map(v => `<option value="${v}">${v}</option>`).join(''); if (sel) el.value = sel; };
    fill('rc-class', ['JSS 1', 'JSS 2'], 'JSS 1'); fill('rc-term', ['First Term'], 'First Term'); fill('rc-session', ['2026/2027'], '2026/2027');
    fill('rc-out-class', ['', 'JSS 1', 'JSS 2'], ''); fill('rc-out-term', ['', 'First Term'], ''); fill('rc-out-session', ['', '2026/2027'], '');
    try { await RC.init(); } catch (_) { }
    let gateBody = '';
    try {
      const om = window.openModal;
      window.openModal = (t, body, foot) => { gateBody += ' ' + String(body || '').replace(/<[^>]+>/g, ' '); return om(t, body, foot); };
    } catch (_) { }
    let err = '';
    try { await RC.printReadiness(); } catch (e) { err = String(e.message || e); }
    await new Promise(r => setTimeout(r, 300));
    const rows = (RC._readiness && RC._readiness.rows) || [];
    const modal = document.body.textContent || '';
    /* the sheet-field audit, on the real sheets */
    let fieldsClass = null, fieldsCard = null;
    try {
      const bs = String(await ReportEngine.renderClass({ class: 'JSS 1', term: 'First Term', session: '2026/2027' }));
      fieldsClass = ReportEngine.sheetFields('class', bs);
      const card = String(await ReportEngine.renderStudent({ student: 'Ada Obi', class: 'JSS 1', term: 'First Term', session: '2026/2027' }));
      fieldsCard = ReportEngine.sheetFields('card', card);
    } catch (_) { }
    let content = null;
    try { await RC.contentAudit(); content = (document.querySelector('#modal-backdrop') || document.body).textContent || ''; } catch (e) { content = 'ERR ' + String(e.message || e); }
    let summaryHtml = '';
    try { const rd = RC._readiness || {}; summaryHtml = String(RC._readinessBody(rows, rows.length, 'First Term', '2026/2027', false)).replace(/<[^>]+>/g, ' '); } catch (e) { summaryHtml = 'ERR ' + String(e.message || e); }
    return { err, rows, gateBody, summaryHtml, summary: (/\d+ of \d+ class(es)? are ready to print/.exec(modal) || [''])[0], fieldsClass, fieldsCard,
      content: /Content audit/.test(content), contentHasRoles: /Assignment marks|Marks of any kind/.test(content) };
  }, { stubSrc: stub.toString(), data: school() });
  ok(!out.err, 'the readiness gate runs', out.err);
  ok(out.rows.length >= 2, 'it measures every class with a learner on the roll', out.rows.map(r => r.cls));
  out.rows.forEach(r => {
    ok(r.bsOk, r.cls + ' — the class broadsheet was rendered with marks', r.blockers);
    ok(r.cardOk, r.cls + ' — a learner card was rendered with marks', r.blockers);
    ok(r.sheetOk, r.cls + ' — the teacher sheet was rendered with marks', r.blockers);
    ok(r.ready === true, r.cls + ' — READY', r.blockers);
  });
  ok(/are ready to print/.test(out.gateBody || ''), 'the gate prints one readiness sentence for the school', String(out.gateBody || '').replace(/\s+/g, ' ').slice(0, 160));
  ok(out.fieldsClass && out.fieldsClass.rows.length >= 6, 'the class broadsheet is audited for its required fields', out.fieldsClass && out.fieldsClass.rows.length);
  ok(out.fieldsCard && out.fieldsCard.rows.length >= 10, 'the learner card is audited for its required fields', out.fieldsCard && out.fieldsCard.rows.length);
  ok(out.fieldsCard && out.fieldsCard.present.includes('total') && out.fieldsCard.present.includes('position'), 'the card carries the total and the position', out.fieldsCard && out.fieldsCard.present);
  ok(out.content && out.contentHasRoles, 'the content audit names every content role', out.contentHasRoles);
  ok(errs.length === 0, 'nothing threw on the page', errs.slice(0, 2));
  await page.close();
}

/* ================= 4. attendance: the whole-school column list (item 6) = */
console.log('\n4. "Push attendance for EVERY class" offers the admin\\u2019s headings (item 6)');
{
  const page = await b.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e.message || e).slice(0, 200)));
  await page.goto(base + '/attendance.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  const out = await page.evaluate(async (DATA) => {
    const COLS = [
      { id: 'a1', name: 'Assignment', max_mark: 10, class: 'JSS 1', subject: '*', term: 'First Term', session: '2026/2027', position: 0, source: 'admin' },
      { id: 'a2', name: 'C/A 1', max_mark: 10, class: 'JSS 1', subject: '*', term: 'First Term', session: '2026/2027', position: 1, source: 'admin' },
      { id: 'a3', name: 'C/A 2', max_mark: 10, class: 'JSS 2', subject: '*', term: 'First Term', session: '2026/2027', position: 2, source: 'admin' },
      { id: 'a4', name: 'CBT Exam', max_mark: 20, class: 'JSS 2', subject: '*', term: 'First Term', session: '2026/2027', position: 3, source: 'admin' },
      { id: 'a5', name: 'Attendance', max_mark: 10, class: '*', subject: '*', term: 'First Term', session: '2026/2027', position: 4, source: 'admin' },
      { id: 'a6', name: 'Paper Exam', max_mark: 40, class: 'JSS 2', subject: '*', term: 'First Term', session: '2026/2027', position: 5, source: 'admin' }
    ];
    window.__DATA = { assessment_columns: COLS, academic_periods: [{ term: 'First Term', session: '2026/2027', starts_on: '2026-09-01', ends_on: '2026-12-10' }],
      classes: [{ name: 'JSS 1' }, { name: 'JSS 2' }], school_settings: [{ id: 1, terms: ['First Term'], sessions: ['2026/2027'] }], students: [] };
    const stubFn = eval('(' + DATA.stubSrc + ')');
    stubFn(window.__DATA);
    let err = '';
    try { await AT.pushAllClasses(); } catch (e) { err = String(e.message || e); }
    const sel = document.getElementById('apa-column');
    return { err, options: sel ? [...sel.options].map(o => o.value) : null };
  }, { stubSrc: stub.toString() });
  ok(!out.err, 'the popup opens', out.err);
  ['Assignment', 'C/A 1', 'C/A 2', 'CBT Exam', 'Attendance', 'Paper Exam'].forEach(nm => {
    ok((out.options || []).includes(nm), 'the popup offers "' + nm + '"', out.options);
  });
  ok((out.options || []).filter(Boolean).length >= 6, 'more than one heading is offered', out.options);
  ok(errs.length === 0, 'nothing threw on the page', errs.slice(0, 2));
  await page.close();
}

/* ================= 5. a name shared by two learners is refused (items 5/7) == */
console.log('\n5. A name shared by two learners is refused, never guessed (items 5/7)');
{
  const page = await b.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e.message || e).slice(0, 200)));
  await page.goto(base + '/report-cards.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  const out = await page.evaluate(async (DATA) => {
    window.__DATA = DATA.data;
    const stubFn = eval('(' + DATA.stubSrc + ')');
    stubFn(window.__DATA);
    const fill = (id, vals, sel) => { const el = document.getElementById(id); el.innerHTML = vals.map(v => `<option value="${v}">${v}</option>`).join(''); if (sel) el.value = sel; };
    fill('rc-class', ['JSS 1', 'JSS 2'], 'JSS 1'); fill('rc-term', ['First Term'], 'First Term'); fill('rc-session', ['2026/2027'], '2026/2027');
    fill('rc-out-class', ['', 'JSS 1', 'JSS 2'], ''); fill('rc-out-term', ['', 'First Term'], ''); fill('rc-out-session', ['', '2026/2027'], '');
    const shows = [];
    try { await RC.init(); } catch (_) { }
    try { const show = RC._showOutput.bind(RC); RC._showOutput = (t, h, l, e) => { shows.push(String(t || '')); return show(t, h, l, e); }; } catch (_) { }
    await RC.onClassChange().catch(() => { });
    try { await RC.load(); } catch (_) { }
    const all = [...document.querySelectorAll('#rc-student')];
    const inp = all[all.length - 1]; if (inp) inp.value = 'Ada Obi';
    let err = '';
    try { await RC.reportCard(); } catch (e) { err = String(e.message || e); }
    await new Promise(r => setTimeout(r, 300));
    const panel = document.getElementById('rc-sheet-panel');
    const txt = panel ? panel.textContent || '' : '';
    return { err, ambiguous: !!(RC._ambiguous && RC._ambiguous.hits), hits: (RC._ambiguous && RC._ambiguous.hits || []).map(h => h.full_name + '|' + h.admission_no),
      panel: !!panel, namesBoth: /ADM\/1/.test(txt) && /ADM\/4/.test(txt), shows };
  }, { stubSrc: stub.toString(), data: school({ students: [
      { id: 's1', full_name: 'Ada Obi', admission_no: 'ADM/1', class: 'JSS 1', status: 'active', department: '' },
      { id: 's4', full_name: 'Ada Obi', admission_no: 'ADM/4', class: 'JSS 1', status: 'active', department: '' },
      { id: 's2', full_name: 'Bola Eze', admission_no: 'ADM/2', class: 'JSS 1', status: 'active', department: '' }
    ] }) });
  ok(!out.err, 'pressing the button did not throw', out.err);
  ok(out.ambiguous && out.hits.length === 2, 'both learners are recognised as matching', out.hits);
  ok(out.panel, 'the page answers with a panel instead of a card', out.panel);
  ok(out.namesBoth, 'the panel names both admission numbers so the admin can choose', out.namesBoth);
  ok(!out.shows.length, 'no card was rendered from a guess', out.shows);
  ok(errs.length === 0, 'nothing threw on the page', errs.slice(0, 2));
  await page.close();
}

await b.close(); srv.close();
console.log('\n' + (fail ? 'ROUND 79 FAILED: ' : 'ROUND 79 OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
