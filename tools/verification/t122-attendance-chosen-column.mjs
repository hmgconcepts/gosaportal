/* t122 — THE ADMINISTRATOR'S COLUMN IS THE ONE THAT IS USED (V13.1, round 75 — items 3 and 12)

   The school's words:

     item 12 — "Admin single/bulk attendance push must choose the column from a dropdown of
                admin-predefined columns."
     item 3  — "push seamlessly into an admin-predefined column, SHOW WHICH SUBJECT(S) GOT
                NOTHING, let us fix them."

   There was a real defect here, and it was invisible: the preview stored the administrator's
   chosen column on `this._pushJob`, then `pushConfirm()` cleared that field and read the column
   back off it — so every confirmed push sent `p_column = null` and the server fell back to its
   own guess. The dropdown was decoration. This suite presses the real buttons on the real page
   and reads what the page actually sends.

   1. The dropdown is built from the school's OWN Attendance headings, not typed.
   2. The column chosen is the column sent — on the dry run AND on the confirmed push.
   3. Pressing the same push twice sends the same column twice (no drift, no "it changed on the
      second run").
   4. The preview names the subjects that would receive NOTHING, and offers one button that
      creates a heading for exactly those subjects — a button a person presses, never the push.
   5. Cancelling writes nothing.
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
await new Promise(r => srv.listen(8193, '0.0.0.0', r));

let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 400))); } };

console.log('t122 — the administrator\'s column is the one that is used\n');

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage();
const errs = [];
page.on('pageerror', e => errs.push('PAGEERROR: ' + (e.message || e)));
page.on('console', m => { if (m.type() === 'error' && !/favicon|net::ERR|Failed to load resource/i.test(m.text())) errs.push('CONSOLE: ' + m.text()); });
await page.goto('http://127.0.0.1:8193/attendance.html', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2200);

const ENV = await page.evaluate(() => {
  const CLS = 'SSS 2A', TERM = 'First Term', SESS = '2026/2027', CHOSEN = 'Attendance (Evening)';
  const students = [
    { id: 's1', full_name: 'Ada Obi', admission_no: 'A1', class: CLS, status: 'active' },
    { id: 's2', full_name: 'Bola Eze', admission_no: 'A2', class: CLS, status: 'active' }
  ];
  /* the school's design: an Attendance heading school-wide AND a second, deliberately named
     heading the administrator wants the figure to land in */
  const columns = [
    { id: 'c1', name: 'Attendance', max_mark: 10, class: '*', subject: '*', term: TERM, session: SESS, position: 1, source: 'admin' },
    { id: 'c2', name: CHOSEN, max_mark: 20, class: '*', subject: '*', term: TERM, session: SESS, position: 2, source: 'admin' }
  ];
  const subjects = [
    { name: 'Physics', level: 'SSS', department: 'Science', classes: [CLS] },
    { name: 'Chemistry', level: 'SSS', department: 'Science', classes: [CLS] }
  ];
  const register = [];
  for (const d of ['2026-09-07', '2026-09-08', '2026-09-09', '2026-09-10', '2026-09-11']) {
    for (const s of ['morning', 'afternoon']) {
      register.push({ student_id: 's1', student_name: 'Ada Obi', class: CLS, date: d, session_part: s, status: 'present', term: TERM, session: SESS });
      register.push({ student_id: 's2', student_name: 'Bola Eze', class: CLS, date: d, session_part: s, status: s === 'morning' ? 'present' : 'late', term: TERM, session: SESS });
    }
  }
  const T = {
    students, assessment_columns: columns, subjects, attendance: register,
    report_cards: [], report_scores: [], classes: [{ name: CLS }], academic_periods: [],
    school_settings: [], school_holidays: []
  };
  window.__T = T;
  window.__calls = [];
  window.__inserts = [];
  const q = (tb) => {
    let d = (T[tb] || []).map(x => ({ ...x }));
    const a = {
      select: () => a, order: () => a, limit: () => a, range: () => a, gte: (c, v) => { d = d.filter(x => String(x[c]) >= String(v)); return a; },
      lte: (c, v) => { d = d.filter(x => String(x[c]) <= String(v)); return a; },
      eq: (c, v) => { d = d.filter(x => String(x[c]) === String(v)); return a; },
      in: (c, vs) => { d = d.filter(x => vs.map(String).includes(String(x[c]))); return a; },
      is: () => a, neq: () => a, ilike: () => a,
      single: async () => ({ data: d[0] || null, error: null }), maybeSingle: async () => ({ data: d[0] || null, error: null }),
      update: () => ({ eq: async () => ({ data: null, error: null }), in: async () => ({ data: null, error: null }) }),
      insert: (row) => { window.__inserts.push({ table: tb, row }); return { select: () => ({ single: async () => ({ data: { id: 'new' + window.__inserts.length }, error: null }) }), then: (r) => Promise.resolve(r ? r({ data: null, error: null }) : { data: null, error: null }) }; },
      upsert: async () => ({ data: null, error: null }),
      delete: () => ({ eq: async () => ({ data: null, error: null }), in: async () => ({ data: null, error: null }) }),
      then: (res) => Promise.resolve(res ? res({ data: d, error: null }) : { data: d, error: null })
    };
    return a;
  };
  window.sb = {
    from: q,
    rpc: async (name, args) => {
      window.__calls.push({ name, args });
      if (name === 'sc_push_attendance_per_subject') {
        /* the server answers for PHYSICS only — Chemistry has no Attendance heading of its own,
           so it receives nothing. That is exactly what the preview must say out loud. */
        return { data: { ok: true, subjects: 2, preview: [{ student: 'Ada Obi', subject: 'Physics', percent: 100, score: 10, max_mark: 10, column: 'Attendance' }], gotNothing: ['Chemistry'] }, error: null };
      }
      if (name === 'sc_attendance_push') {
        /* the card's own figure is written by the server into the Attendance-roled heading */
        return { data: { ok: true, column: 'Attendance', max_mark: 10, written: 2, learners: [{ chances: 10, days: 5 }] }, error: null };
      }
      return { data: { ok: true, saved: 2, verified: 2, days: 5 }, error: null };
    }
  };
  window.SC_PROFILE = { id: 'u1', role: 'admin', full_name: 'Admin' };
  window.SCTerm = {
    current: { term: TERM, session: SESS },
    resolve: async () => ({ term: TERM, session: SESS, start: '2026-09-07', end: '2026-09-11', complete: true, notices: [], source: 'academic_periods' }),
    remember: () => {},
    classEq: (a, b) => String(a || '').toUpperCase().replace(/\s+/g, '') === String(b || '').toUpperCase().replace(/\s+/g, ''),
    periodEq: (a, b) => String(a.term || '').toLowerCase() === String(b.term || '').toLowerCase() && String(a.session || '') === String(b.session || ''),
    requirePeriod: (ctx) => (ctx && ctx.term && ctx.session ? { ok: true, term: ctx.term, session: ctx.session } : { ok: false, error: { message: 'Choose a term and a session.' } }),
    diagnose: async () => ({ ok: true, notices: [] })
  };
  window.AT.students = students;
  window.AT._subjectReg = subjects;
  return { CLS, TERM, SESS, CHOSEN };
});

console.log('1. The dropdown is the school\'s own headings, not a typed box');
const opened = await page.evaluate(async (E) => {
  const mk = (id, tag, val, html) => {
    let el = document.getElementById(id);
    if (!el) { el = document.createElement(tag); el.id = id; document.body.appendChild(el); }
    if (html != null) el.innerHTML = html;
    if (val != null) el.value = val;
    return el;
  };
  mk('at-class', 'select', E.CLS, '<option>' + E.CLS + '</option>');
  await AT.pushToReports();
  await new Promise(r => setTimeout(r, 600));
  const sel = document.getElementById('atp-column');
  return {
    body: (document.getElementById('modal-body') || {}).innerHTML || '',
    options: sel ? [...sel.options].map(o => o.value) : null,
    labels: sel ? [...sel.options].map(o => o.textContent.trim()) : null
  };
}, ENV);
ok(Array.isArray(opened.options), 'the preview offers a column dropdown', opened.options);
ok(opened.options && opened.options.some(v => /attend/i.test(v)), 'built from the Attendance headings the school designed', opened.options);
ok(opened.options && opened.options.some(v => /evening/i.test(v)), 'including the second one the administrator created', opened.options);
ok(/Column these scores appear in/.test(opened.body), 'and it is labelled as the place the figure will land', '');


console.log('\n2. The column chosen is the column SENT — on the dry run and on the push');
const run1 = await page.evaluate(async (E) => {
  window.__calls.length = 0;
  document.getElementById('atp-term').value = E.TERM;
  if (!document.getElementById('atp-session').value) {
    const s = document.getElementById('atp-session');
    s.innerHTML = '<option>' + E.SESS + '</option>'; s.value = E.SESS;
  }
  document.getElementById('atp-start').value = '2026-09-07';
  document.getElementById('atp-end').value = '2026-09-11';
  /* the administrator picks the second heading */
  const sel = document.getElementById('atp-column');
  if (sel) { sel.innerHTML = '<option value="">— own Attendance column —</option><option value="' + E.CHOSEN + '">' + E.CHOSEN + '</option>'; sel.value = E.CHOSEN; }
  await AT.pushRun(E.CLS);
  await new Promise(r => setTimeout(r, 700));
  const preview = (document.getElementById('modal-body') || {}).innerHTML || '';
  await AT.pushConfirm();
  await new Promise(r => setTimeout(r, 1200));
  return {
    chosen: sel ? sel.value : null,
    calls: window.__calls.map(c => ({ name: c.name, dry: c.args && c.args.p_dry_run, column: c.args && c.args.p_column })),
    preview
  };
}, ENV);
ok(run1.chosen === ENV.CHOSEN, 'the administrator selected the second heading', run1.chosen);
const dry = run1.calls.filter(c => c.name === 'sc_push_attendance_per_subject' && c.dry === true);
const real = run1.calls.filter(c => c.name === 'sc_push_attendance_per_subject' && c.dry === false);
ok(dry.length >= 1, 'the preview asked the server what would happen', run1.calls);
ok(dry.every(c => c.column === ENV.CHOSEN), 'the DRY RUN carried the chosen column', dry);
ok(real.length === 1, 'the confirmed push ran once', real);
ok(real.length === 1 && real[0].column === ENV.CHOSEN, 'THE CONFIRMED PUSH CARRIED THE CHOSEN COLUMN — this was the defect: it used to send null', real);

console.log('\n3. Pressing it a second time sends the same column, and invents nothing');
const run2 = await page.evaluate(async (E) => {
  window.__calls.length = 0; window.__inserts.length = 0;
  /* open the push again, exactly as a person would, and choose the same heading */
  await AT.pushToReports();
  await new Promise(r => setTimeout(r, 500));
  const sel = document.getElementById('atp-column');
  sel.innerHTML = '<option value="">— own Attendance column —</option><option value="' + E.CHOSEN + '">' + E.CHOSEN + '</option>';
  sel.value = E.CHOSEN;
  await AT.pushRun(E.CLS);
  await new Promise(r => setTimeout(r, 600));
  await AT.pushConfirm();
  await new Promise(r => setTimeout(r, 1200));
  return {
    columns: window.__calls.filter(c => c.name === 'sc_push_attendance_per_subject').map(c => c.args && c.args.p_column),
    inserts: window.__inserts.slice()
  };
}, ENV);
ok(run2.columns.length >= 2, 'the second press ran the same two calls', run2.columns);
ok(run2.columns.every(c => c === ENV.CHOSEN), 'and every one carried the same chosen column — no drift on the repeat', run2.columns);
const colInserts = run2.inserts.filter(i => i.table === 'assessment_columns');
ok(colInserts.length === 0, 'no push created a report-card heading (item 16)', colInserts);

console.log('\n4. The preview names the subjects that got nothing, and offers the fix');
ok(/which subjects actually received the mark/i.test(run1.preview), 'the preview has a section on which subjects received the mark', '');
ok(/Chemistry/.test(run1.preview), 'it names Chemistry, which would receive nothing', '');
ok(/would get <b>nothing<\/b>|1<\/b> subject\(s\) would get/.test(run1.preview), 'and says so in words, not as an empty list', '');
ok(/AT\.fixCoverage\(/.test(run1.preview), 'the one-click fix is offered for exactly those subjects', '');
ok(/A push never does this by itself/.test(run1.preview), 'and the page promises the push will not do it silently');
/* the chosen heading and the heading the CARD reads are two different things, and the preview
   says so rather than letting them disagree in silence */
ok(/You chose <b>Attendance \(Evening\)/.test(run1.preview), 'the preview names the heading the administrator chose', (run1.preview.match(/You chose[^<]*<b>[^<]*/) || [''])[0]);
ok(/stays on <b>/.test(run1.preview), 'and names the heading the card\'s own figure stays on', '');

console.log('\n5. The fix is a person\'s press, and it is admin-gated');
const gate = await page.evaluate(async (E) => {
  window.__inserts.length = 0;
  window.prompt = () => '10';
  window.SC_PROFILE = { id: 'u1', role: 'teacher', full_name: 'Teacher' };
  await AT.fixCoverage(E.CLS, E.TERM, E.SESS, ['Chemistry']);
  await new Promise(r => setTimeout(r, 200));
  const asTeacher = window.__inserts.length;
  window.SC_PROFILE = { id: 'u2', role: 'admin', full_name: 'Admin' };
  await AT.fixCoverage(E.CLS, E.TERM, E.SESS, ['Chemistry']);
  await new Promise(r => setTimeout(r, 400));
  const asAdmin = window.__inserts.slice();
  return { asTeacher, asAdmin };
}, ENV);
ok(gate.asTeacher === 0, 'a teacher cannot create a heading — the button refuses by name', gate.asTeacher);
ok(gate.asAdmin.length === 1, 'an administrator creates exactly one heading for the named subject', gate.asAdmin);
const made = (gate.asAdmin[0] || {}).row || {};
ok(String(made.subject) === 'Chemistry', 'for Chemistry', made);
ok(/attend/i.test(String(made.name)), 'called Attendance', made.name);
ok(String(made.source) === 'admin', 'and marked as an administrator\'s heading, not a machine one', made.source);

console.log('\n6. Cancelling writes nothing, and nothing threw');
const cancel = await page.evaluate(async (E) => {
  window.__calls.length = 0;
  await AT.pushToReports();
  await new Promise(r => setTimeout(r, 500));
  if (document.getElementById('atp-term')) document.getElementById('atp-term').value = E.TERM;
  if (document.getElementById('atp-session')) document.getElementById('atp-session').value = E.SESS;
  if (document.getElementById('atp-start')) document.getElementById('atp-start').value = '2026-09-07';
  if (document.getElementById('atp-end')) document.getElementById('atp-end').value = '2026-09-11';
  await AT.pushRun(E.CLS);
  await new Promise(r => setTimeout(r, 500));
  const job = !!window.AT._pushJob;
  AT.pushCancel();
  return { job, after: !!window.AT._pushJob, pushes: window.__calls.filter(c => c.name === 'sc_push_attendance_per_subject' && c.args && c.args.p_dry_run === false).length };
}, ENV);
ok(cancel.job === true, 'the preview holds a job ready to push', cancel.job);
ok(cancel.after === false && cancel.pushes === 0, 'Cancel clears it and writes nothing', cancel);
ok(errs.length === 0, 'no page error while all of that ran', errs.slice(0, 3));

await browser.close(); srv.close();
console.log('\n' + (fail ? 'ATTENDANCE COLUMN FAILED: ' + fail + ' failed, ' + pass + ' passed' : 'ATTENDANCE COLUMN OK — ' + pass + ' passed, 0 failed'));
process.exit(fail ? 1 : 0);
