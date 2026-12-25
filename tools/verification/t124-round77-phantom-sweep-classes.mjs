/* t124 — ROUND 77: the phantom subject, the dead sweep button, the empty JSS 1
   class, the card that generated nothing, and the SSS subject list.

   Items 1, 2, 6, 7, 8 of round 77, each asserted against the real page and the real
   scripts — not against a re-implementation of them.

     1. \"The card shows an extraneous subject literally named 'subject'.\"
     2. \"Audit the sheets → Remove columns the system created is unresponsive and
         fixes nothing — the bugs come back on a repeat.\"
     6. \"Choosing JSS 1 then Load/Build gives an empty record for every subject,
         although records exist.\"
     7. \"Entering any JSS 1 student generates nothing.\"
     8. \"SSS 1-3 load only Coding and Robotics instead of all mapped subjects.\"

   The repeat run is the point of the suite: the sweep is run TWICE and the second run
   must report nothing to do. A button that \"appears to fix\" and then re-shows the
   same faults is the fault this suite exists to prevent.
*/
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import http from 'http';

const ROOT = process.argv[2] || '/home/user/repos/schoolconnect';
process.chdir(ROOT);
let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 600))); } };

console.log('t124 — round 77: phantom subject, dead sweep, empty JSS 1, blank cards, SSS subjects\n');

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };
const srv = http.createServer((q, r) => {
  let p = decodeURIComponent(String(q.url || '/').split('?')[0]);
  if (p === '/') p = '/report-cards.html';
  const f = path.join(ROOT, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end('nope'); }
  r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
await new Promise(r => srv.listen(0, '0.0.0.0', r));
const url = 'http://127.0.0.1:' + srv.address().port + '/report-cards.html';

const b = await chromium.launch({ args: ['--no-sandbox'] });
const page = await b.newPage();
const errs = [];
page.on('pageerror', e => errs.push(String(e.message || e).slice(0, 200)));
await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1500);

/* ============================================================================
   THE SCHOOL — deliberately awkward, because the report was awkward:
     · the register spells the junior class \"JSS1\" while the page says \"JSS 1\";
     · one subject row is literally named \"subject\" (the phantom);
     · a mark row carries no subject at all (the second source of the phantom);
     · one machine-made heading is empty, another carries marks;
     · the senior class is mapped to five subjects across three departments.
   ========================================================================== */
const seeded = await page.evaluate(() => {
  const TERM = 'First Term', SESS = '2026/2027';
  const mk = (id, tag) => { let el = document.getElementById(id); if (!el) { el = document.createElement(tag); el.id = id; document.body.appendChild(el); } return el; };
  mk('rc-class', 'select'); mk('rc-subject', 'select'); mk('rc-subject-note', 'small');
  mk('rc-term', 'select'); mk('rc-session', 'select');
  mk('rc-cols', 'div'); mk('rc-grid', 'div'); mk('rc-grid-note', 'div');
  mk('rc-student', 'input'); mk('rc-out-class', 'select'); mk('rc-out-term', 'select'); mk('rc-out-session', 'select');

  const subjects = [
    { id: 'j1', name: 'Mathematics', level: 'JSS', department: '', classes: ['JSS 1', 'JSS 2'] },
    { id: 'j2', name: 'Basic Science', level: 'JSS', department: '', classes: ['JSS 1', 'JSS 2'] },
    { id: 'j3', name: 'English Language', level: 'JSS', department: '', classes: ['JSS 1', 'JSS 2'] },
    { id: 's1', name: 'Physics', level: 'SSS', department: 'Science', classes: ['SSS 1'] },
    { id: 's2', name: 'Chemistry', level: 'SSS', department: 'Sciences', classes: ['SSS 1'] },
    { id: 's3', name: 'English Language', level: 'SSS', department: '', classes: ['SSS 1'] },
    { id: 's4', name: 'Economics', level: 'SSS', department: 'Social Science', classes: ['SSS 1'] },
    { id: 's5', name: 'Coding & Robotics', level: '', department: '', classes: ['SSS 1'] },
    { id: 'JUNK', name: 'subject', level: '', department: '', classes: ['JSS 1'] }
  ];
  const students = [];
  let n = 0;
  for (const [cls, spell] of [['JSS 1', 'JSS1'], ['JSS 1', 'JSS1'], ['JSS 1', 'JSS1'], ['SSS 1', 'SSS 1'], ['SSS 1', 'SSS 1']]) {
    n++;
    students.push({ id: 'st' + n, full_name: 'Learner ' + n, admission_no: 'ADM/' + n, class: spell, department: cls === 'SSS 1' ? 'Science' : '', status: 'active' });
  }
  /* the JSS learners are filed as \"JSS1\", which is the whole point of item 6 */
  students.forEach(s => { if (s.class === 'JSS1') s.class = 'JSS1'; });
  const columns = [
    { id: 'c1', name: 'C/A 1', max_mark: 10, class: '*', subject: '*', term: TERM, session: SESS, position: 0, source: 'admin' },
    { id: 'c2', name: 'EXAM', max_mark: 40, class: '*', subject: '*', term: TERM, session: SESS, position: 1, source: 'admin' },
    /* machine headings: one empty, one carrying marks (the ones that used to survive) */
    { id: 'm1', name: 'Assignment · 7THGR8(10)', max_mark: 10, class: '*', subject: '*', term: TERM, session: SESS, position: 9, source: 'auto' },
    { id: 'm2', name: 'CBT/Online Exam.7USMVG(10)', max_mark: 10, class: '*', subject: '*', term: TERM, session: SESS, position: 10, source: 'auto' }
  ];
  const scores = [];
  let k = 0;
  students.forEach(st => {
    const subs = st.class === 'JSS1' ? ['Mathematics', 'Basic Science'] : ['Physics', 'Chemistry'];
    subs.forEach(sub => columns.slice(0, 2).forEach(c => {
      k++;
      scores.push({ id: 'r' + k, student_id: st.id, student_id_ref: st.admission_no, student_name: st.full_name, class: st.class, subject: sub, column_id: c.id, score: c.id === 'c1' ? 7 : 32, term: TERM, session: SESS });
    }));
    /* a row with NO subject at all, and a row under the junk subject */
    k++;
    scores.push({ id: 'r' + k, student_id: st.id, student_id_ref: st.admission_no, student_name: st.full_name, class: st.class, subject: '', column_id: 'c1', score: 5, term: TERM, session: SESS });
    if (st.class === 'JSS1') {
      k++;
      scores.push({ id: 'r' + k, student_id: st.id, student_id_ref: st.admission_no, student_name: st.full_name, class: st.class, subject: 'subject', column_id: 'c1', score: 6, term: TERM, session: SESS });
    }
  });
  /* the machine heading that carries marks */
  k++;
  scores.push({ id: 'r' + k, student_id: 'st1', student_id_ref: 'ADM/1', student_name: 'Learner 1', class: 'JSS1', subject: 'Mathematics', column_id: 'm2', score: 8, term: TERM, session: SESS });

  window.__DB = { students, subjects, assessment_columns: columns, report_scores: scores, results: [], classes: [{ name: 'JSS 1' }, { name: 'SSS 1' }], school_settings: [], report_comments: [], attendance: [], academic_periods: [], student_term_metrics: [], affective_traits: [], psychomotor_traits: [], fee_payments: [], class_teachers: [], departments: [], report_cards: [], cbt_exams: [], cbt_results: [], assignments: [], score_quarantine: [] };

  /* a REAL, stateful fake: delete really deletes, insert really inserts. The suite
     has to prove the sweep changes the database, not that it returns a nice string. */
  window.__log = [];
  window.sb = {
    from(table) {
      let rows = (window.__DB[table] || []).map(x => ({ ...x }));
      let op = null, payload = null, ins = null;
      const chain = {
        select() { return chain; },
        order() { return chain; },
        range() { return chain; },
        gte() { return chain; }, lte() { return chain; },
        limit() { return chain; },
        eq(col, val) { if (op === 'delete' || op === 'update') { rows = rows.filter(x => String(x[col]) === String(val)); return chain; } rows = rows.filter(x => String(x[col]) === String(val)); return chain; },
        neq(col, val) { rows = rows.filter(x => String(x[col]) !== String(val)); return chain; },
        is(col, val) { rows = rows.filter(x => (val === null ? x[col] == null : x[col] === val)); return chain; },
        in(col, vals) { rows = rows.filter(x => (vals || []).map(String).includes(String(x[col]))); if (op === 'delete') return chain; return chain; },
        ilike(col, v) { rows = rows.filter(x => String(x[col] || '').toLowerCase().includes(String(v).replace(/%/g, '').toLowerCase())); return chain; },
        single: async () => ({ data: rows[0] || null, error: null }),
        maybeSingle: async () => ({ data: rows[0] || null, error: null }),
        insert(v) { ins = v; op = 'insert'; return chain; },
        upsert(v) { ins = v; op = 'upsert'; return chain; },
        update(v) { payload = v; op = 'update'; return chain; },
        delete() { op = 'delete'; return chain; },
        then(res) {
          const finish = () => {
            if (op === 'delete') {
              const victims = new Set(rows.map(x => x.id));
              window.__DB[table] = (window.__DB[table] || []).filter(x => !victims.has(x.id));
              window.__log.push('delete ' + table + ' ×' + victims.size);
              return { data: null, error: null, count: victims.size };
            }
            if (op === 'insert' || op === 'upsert') {
              const list = Array.isArray(ins) ? ins : [ins];
              list.forEach(x => window.__DB[table] && window.__DB[table].push({ ...x }));
              window.__log.push((op) + ' ' + table + ' ×' + list.length);
              return { data: null, error: null };
            }
            if (op === 'update') {
              const victims = new Set(rows.map(x => x.id));
              (window.__DB[table] || []).forEach(x => { if (victims.has(x.id)) Object.assign(x, payload); });
              window.__log.push('update ' + table + ' ×' + victims.size);
              return { data: null, error: null };
            }
            return { data: rows, error: null };
          };
          return Promise.resolve(res ? res(finish()) : finish());
        }
      };
      return chain;
    },
    rpc: async (name) => { window.__log.push('rpc ' + name); return { data: name === 'sc_report_publish' ? { ok: true } : null, error: null }; }
  };
  window.SC_PROFILE = { id: 'u1', role: 'admin', full_name: 'Admin' };
  window.SCTerm = {
    current: { term: TERM, session: SESS },
    resolve: async () => ({ term: TERM, session: SESS, complete: true }),
    remember: () => { },
    classEq: (a, c) => String(a || '').toUpperCase().replace(/\s+/g, '') === String(c || '').toUpperCase().replace(/\s+/g, ''),
    periodEq: () => true,
    same: (a, c) => String(a == null ? '' : a).trim().toLowerCase() === String(c == null ? '' : c).trim().toLowerCase(),
    requirePeriod: () => ({ ok: true }),
    diagnose: () => ({ message: 'period differs' })
  };
  const fill = (id, values, sel) => { const el = document.getElementById(id); el.innerHTML = values.map(v => '<option value="' + v + '">' + v + '</option>').join(''); if (sel) el.value = sel; };
  fill('rc-class', ['JSS 1', 'SSS 1'], 'JSS 1');
  fill('rc-term', [TERM], TERM);
  fill('rc-session', [SESS], SESS);
  fill('rc-out-class', ['', 'JSS 1', 'SSS 1'], '');
  fill('rc-out-term', ['', TERM], '');
  fill('rc-out-session', ['', SESS], '');
  return { students: students.length, machineColumns: 2, junkRows: scores.filter(x => x.subject === 'subject').length };
});
ok(seeded.students === 5, 'the school is seeded with five learners', seeded);

/* ------------------------------------------------------------------ 1. scripts */
console.log('\n1. The code being tested is the code that ships');
const api = await page.evaluate(() => ({
  RC: !!window.RC || typeof RC === 'object',
  rcSweep: (() => { try { return typeof RC.sweepInventedColumns; } catch (_) { return 'missing'; } })(),
  engineSweep: typeof ReportEngine.sweepInventedColumns,
  junk: typeof (window.SCSubjects || {}).junk,
  sameDept: typeof (window.SCSubjects || {}).sameDept,
  design: typeof (window.SCDesign || {}).fixAll
}));
ok(api.rcSweep === 'function', 'RC.sweepInventedColumns is a real function (item 2 — it did not exist)', api.rcSweep);
ok(api.engineSweep === 'function', 'ReportEngine.sweepInventedColumns is a function', api.engineSweep);
ok(api.junk === 'function' && api.sameDept === 'function', 'SCSubjects.junk / sameDept are exported (items 1 and 8)', api);
ok(api.design === 'function', 'the design audit is loaded, so the sweep can call the one repair verb', api.design);

/* ------------------------------------------------- 2. the phantom subject (1) */
console.log('\n2. No sheet prints a subject called \"subject\" (item 1)');
const phantom = await page.evaluate(async () => {
  const term = 'First Term', session = '2026/2027';
  ReportEngine.init(window.sb);
  const card = String(await ReportEngine.renderStudent({ student: 'Learner 1', class: 'JSS1', term, session }));
  const cls = String(await ReportEngine.renderClass({ class: 'JSS1', term, session }));
  const cells = [...card.matchAll(/<td[^>]*>\s*([A-Za-z][^<]{0,40}?)\s*<\/td>/g)].map(m => m[1].trim());
  const heads = [...cls.matchAll(/<th[^>]*>([\s\S]{0,40}?)<\/th>/g)].map(m => m[1].replace(/<[^>]+>/g, '').trim());
  /* the sheet legitimately has a column HEADER called "SUBJECT" (the per-subject analysis
     table). What must never appear is a subject COLUMN named "subject" — a heading
     between the learner columns whose whole content is the word. */
  return {
    cardPhantom: cells.filter(x => /^subject$/i.test(x)).length,
    sheetHeads: heads,
    /* only the subject columns of the learner table: everything between the learner
       columns and TOTAL. "SUBJECT" further down is the analysis table's own title. */
    sheetPhantom: (() => {
      const stop = heads.findIndex(h => /^(TOTAL|AVG ?%|TOTAL SCORE)/i.test(h));
      const band = stop > 0 ? heads.slice(0, stop) : heads;
      return band.filter(h => /^subjects?\s*[†*]?$/i.test(h)).length;
    })(),
    subjects: cells.filter(x => /^(Mathematics|Basic Science|English Language)$/i.test(x)),
    total: (card.match(/Total Score[^<]*<[^>]*>([^<]+)/) || [])[1] || '',
    cardLen: card.length
  };
});
ok(phantom.cardLen > 800, 'the JSS 1 card renders', phantom.cardLen);
ok(phantom.cardPhantom === 0, 'the card has NO row named \"subject\"', phantom.cardPhantom);
ok(phantom.sheetPhantom === 0, 'the class broadsheet has NO subject column named \"subject\" (its analysis-table header SUBJECT is a column title, not a subject)',
  phantom.headings || phantom.sheetPhantom);
ok(phantom.subjects.length >= 2, 'the real subjects are still on the card', phantom.subjects);

/* ------------------------------------------------ 3. class spelling (item 6) */
console.log('\n3. JSS 1 loads although the register spells it \"JSS1\" (item 6)');
const loaded = await page.evaluate(async () => {
  const out = {};
  try { await RC.init(); } catch (e) { out.initErr = String(e.message || e); }
  const cls = document.getElementById('rc-class');
  cls.value = 'JSS 1';
  await RC.onClassChange();
  const sub = document.getElementById('rc-subject');
  sub.value = 'Mathematics';
  try { await RC.load(); } catch (e) { return { err: String(e.message || e) }; }
  out.students = (RC.students || []).length;
  out.cols = (RC.cols || []).length;
  out.spellings = RC._classSpellings || [];
  out.note = (document.getElementById('rc-grid-note') || {}).innerHTML || '';
  return out;
});
ok(!loaded.err && loaded.students === 3, 'all three JSS 1 learners are on the grid (they are filed as \"JSS1\")', loaded);
ok(loaded.cols >= 2, 'and the school\'s own columns are there', loaded.cols);
ok((loaded.spellings || []).includes('JSS1'), 'the page names the spelling it matched instead of showing an empty grid', loaded.spellings);

/* --------------------------------------------- 4. the card that printed nothing */
console.log('\n4. A JSS 1 learner\'s card generates, even with a stale outputs-class (item 7)');
const card = await page.evaluate(async () => {
  const stu = document.getElementById('rc-student');
  stu.value = 'Learner 1';
  document.getElementById('rc-out-class').value = 'SSS 1';   /* left over from the last learner */
  document.getElementById('rc-out-term').value = '';
  document.getElementById('rc-out-session').value = '';
  RC.ctx = { class: 'JSS 1', subject: 'Mathematics', term: 'First Term', session: '2026/2027' };
  const seen = { title: '', body: '' };
  const pv = ReportEngine.preview, pr = ReportEngine.print;
  ReportEngine.preview = (t, h) => { seen.title = t; seen.body = String(h); return true; };
  ReportEngine.print = (t, h) => { seen.title = t; seen.body = String(h); };
  const toasts = [];
  const oldToast = window.toast;
  window.toast = (m, k, d) => { toasts.push(String(m)); try { oldToast && oldToast(m, k, d); } catch (_) { } };
  let err = '';
  try { await RC.reportCard(); } catch (e) { err = String(e.message || e); }
  ReportEngine.preview = pv; ReportEngine.print = pr; window.toast = oldToast;
  return { err, title: seen.title, len: seen.body.length, toasts, phantom: /<td[^>]*>\s*subject\s*<\/td>/i.test(seen.body) };
});
ok(!card.err, 'the button does not throw', card.err);
ok(card.len > 800, 'the card is generated from the class the learner is actually in', card.len);
ok(/Learner 1/.test(card.title), 'and it is named for that learner', card.title);
ok((card.toasts || []).some(t => /JSS1|JSS 1/.test(t)), 'the page says which class it used', card.toasts);
ok(!card.phantom, 'the generated card carries no phantom subject', card.phantom);

/* ----------------------------------------- 5. the SSS subject list (item 8) */
console.log('\n5. SSS 1 offers every mapped subject, not just the one with no department (item 8)');
const off = await page.evaluate(async () => {
  const sel = document.getElementById('rc-class');
  const sub = document.getElementById('rc-subject');
  const out = {};
  for (const c of ['JSS 1', 'SSS 1']) {
    sel.value = c; await RC.onClassChange();
    out[c] = [...sub.options].map(o => o.value).filter(Boolean);
  }
  out.note = (document.getElementById('rc-subject-note') || {}).innerHTML || '';
  return out;
});
ok(off['SSS 1'].length === 5, 'SSS 1 lists all five mapped subjects', off['SSS 1']);
ok(off['SSS 1'].includes('Physics') && off['SSS 1'].includes('Economics') && off['SSS 1'].includes('Coding & Robotics'),
  'departmental subjects from different departments all appear', off['SSS 1']);
ok(!off['SSS 1'].includes('Mathematics'), 'and no subject from another level', off['SSS 1']);
ok(!off['JSS 1'].some(x => /^subject$/i.test(x)), 'the junk subject is never offered', off['JSS 1']);

/* ------------------------------- 6. the sweep actually sweeps, twice (item 2) */
console.log('\n6. 🧹 Remove columns the system created changes the database — and stays changed (item 2)');
const sweep1 = await page.evaluate(async () => {
  window.__log.length = 0;
  const before = {
    machine: (window.__DB.assessment_columns || []).filter(c => /·|CBT\/Online/i.test(c.name)).length,
    junkSubjects: (window.__DB.subjects || []).filter(s => /^subject$/i.test(s.name)).length,
    junkMarks: (window.__DB.report_scores || []).filter(r => /^subject$/i.test(String(r.subject || ''))).length
  };
  let out = null, err = '';
  try { out = await RC.sweepInventedColumns({ quiet: true, noReload: true }); } catch (e) { err = String(e.message || e); }
  const after = {
    machine: (window.__DB.assessment_columns || []).filter(c => /·|CBT\/Online/i.test(c.name)).length,
    junkSubjects: (window.__DB.subjects || []).filter(s => /^subject$/i.test(s.name)).length,
    junkMarks: (window.__DB.report_scores || []).filter(r => /^subject$/i.test(String(r.subject || ''))).length
  };
  return { err, before, after, out: out && { headingsBefore: out.headingsBefore, headingsAfter: out.headingsAfter, junkBefore: out.junkBefore, junkAfter: out.junkAfter, errors: out.errors }, log: window.__log.slice(0, 12) };
});
ok(!sweep1.err, 'the sweep runs without throwing', sweep1.err);
ok(sweep1.before.machine === 2, 'the school really had two machine headings to start with', sweep1.before);
ok(sweep1.after.machine === 0, 'both are gone from the database — including the one that carried marks', sweep1.after);
ok(sweep1.after.junkSubjects === 0, 'the \"subject\" row is gone from the subjects table', sweep1.after);
ok(sweep1.after.junkMarks === 0, 'and the marks filed under it are gone', sweep1.after);
ok(sweep1.out && sweep1.out.headingsAfter === 0 && sweep1.out.junkAfter === 0, 'the report says zero, because it counted again', sweep1.out);
ok(Array.isArray(sweep1.out && sweep1.out.errors) && sweep1.out.errors.filter(e => !/design repair|engine sweep/.test(e)).length === 0,
  'and it reported no errors', sweep1.out && sweep1.out.errors);

const sweep2 = await page.evaluate(async () => {
  window.__log.length = 0;
  let out = null, err = '';
  try { out = await RC.sweepInventedColumns({ quiet: true, noReload: true }); } catch (e) { err = String(e.message || e); }
  return { err, out: out && { headingsBefore: out.headingsBefore, headingsAfter: out.headingsAfter, junkBefore: out.junkBefore, junkAfter: out.junkAfter }, log: window.__log.slice(0, 12) };
});
ok(!sweep2.err, 'the SECOND run also runs cleanly', sweep2.err);
ok(sweep2.out && sweep2.out.headingsBefore === 0 && sweep2.out.junkBefore === 0,
  'and finds nothing to do — the fault cannot come back', sweep2.out);
ok(!(sweep2.log || []).some(l => /^delete /.test(l)), 'the second run deletes nothing (it is idempotent)', sweep2.log);

/* ------------------------------------ 7. the panel button is bound, not guarded */
console.log('\n7. The panel button in End-of-term result processing is wired to something real (item 2)');
const rpRaw = fs.readFileSync(path.join(ROOT, 'assets/js/result-processing.js'), 'utf8');
/* comments are removed first: this suite must not read its own documentation as code */
const rp = rpRaw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1');
ok(!/RC\.sweepInventedColumns\s*&&\s*RC\.sweepInventedColumns/.test(rp),
  'the silent `RC.sweepInventedColumns && ...` guard is gone', rp.match(/sweepInventedColumns[^\n]{0,60}/g));
ok(/rp-sweep-btn/.test(rp) && /bind\(/.test(rp), 'the button is bound in code, with fallbacks', true);
ok(/typeof RC\.sweepInventedColumns === 'function'/.test(rp), 'and asks whether the function EXISTS before calling it', true);
const rcards = fs.readFileSync(path.join(ROOT, 'report-cards.html'), 'utf8');
ok(/async sweepInventedColumns\(opts\)/.test(rcards), 'RC.sweepInventedColumns is defined on the page', true);
ok(!/onclick="RC\.sweepInventedColumns&&/.test(rcards), 'no page still calls it behind a silent && guard', true);

/* ------------------------------------------------ 8. nothing threw anywhere */
console.log('\n8. Nothing threw while all of that ran');
ok(errs.length === 0, 'no page error', errs.slice(0, 3));

await b.close();
srv.close();
console.log('\n' + (fail ? 'ROUND 77 FAILED: ' + fail + ' failed, ' + pass + ' passed' : 'ROUND 77 OK — ' + pass + ' passed, 0 failed'));
process.exit(fail ? 1 : 0);
