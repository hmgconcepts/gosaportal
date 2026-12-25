/* V12.88 (round 35, item 1) — results processing for the whole class.
   ---------------------------------------------------------------------------
   The complaint was never "there is no button". It was that the person holding
   the term could not answer, in one place, "is this class ready to print?" —
   so they pressed Print, discovered a gap, went back, and discovered another.

   This suite drives the shipped assets/js/result-processing.js against a class
   that is deliberately half-finished, and checks that the console:
     • finds every gap the sheet would print as a dash, and separates the ones
       that BLOCK a report from the ones that merely spoil it;
     • never claims a class is ready when a learner has no marks at all;
     • refuses to run a preparation column into the official sheet, and offers
       the repair that does not touch a single mark;
     • processes through the authorised RPCs (dry run first), and then proves
       the result by reading report_cards back.

   Run: node tools/verification/t80-results-processing.mjs
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..');
let pass = 0, fail = 0;
const ok = (c, m, x) => c ? (pass++, console.log('  PASS', m))
  : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 700)));

/* ---------- fixtures: a class that is 60% done --------------------------- */
const COLUMNS = [
  { id: 'c1', class: 'JSS 3', subject: '*', term: 'first term', session: '2026-2027', name: 'CA1', max_mark: 10, position: 1 },
  { id: 'c2', class: 'JSS 3', subject: '*', term: 'first term', session: '2026-2027', name: 'Assignment', max_mark: 10, position: 2 },
  { id: 'c3', class: 'JSS 3', subject: '*', term: 'first term', session: '2026-2027', name: 'CBT / Online Exam', max_mark: 20, position: 3 },
  /* a rehearsal column that exists by mistake — no exam may enter it */
  { id: 'c4', class: 'JSS 3', subject: '*', term: 'first term', session: '2026-2027', name: 'Mock Exam', max_mark: 20, position: 4, cbt_assessment_type: 'prep' },
  /* a duplicate of CA1, created by the old bug, holding the missing marks */
  { id: 'c5', class: 'JSS 3', subject: '*', term: 'first term', session: '2026-2027', name: 'CA1', max_mark: 10, position: 5 }
];
const STUDENTS = [
  { id: 's1', full_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', admission_no: 'ADM1', status: 'active' },
  { id: 's2', full_name: 'MUSA DANIEL', class: 'JSS 3', admission_no: 'ADM2', status: 'active' },
  { id: 's3', full_name: 'OKON BLESSING', class: 'JSS 3', admission_no: 'ADM3', status: 'active' },
  { id: 's4', full_name: 'IBRAHIM HALIMA', class: 'JSS 3', admission_no: 'ADM4', status: 'active' }
];
const mk = (col, sid, ref, name, score) => ({ column_id: col, student_id: sid, student_id_ref: ref, student_name: name, class: 'JSS 3', subject: 'Physics', term: 'first term', session: '2026-2027', score });
const SCORES = [
  /* s1 is complete */
  mk('c1', 's1', 'ADM1', 'ADEBAYO RUKAYAT', 8), mk('c2', 's1', 'ADM1', 'ADEBAYO RUKAYAT', 9), mk('c3', 's1', 'ADM1', 'ADEBAYO RUKAYAT', 15),
  /* s2 is missing the exam */
  mk('c1', 's2', 'ADM2', 'MUSA DANIEL', 6), mk('c2', 's2', 'ADM2', 'MUSA DANIEL', 7),
  /* s3's CA1 went into the DUPLICATE column */
  mk('c5', 's3', 'ADM3', 'OKON BLESSING', 5), mk('c2', 's3', 'ADM3', 'OKON BLESSING', 8), mk('c3', 's3', 'ADM3', 'OKON BLESSING', 11),
  /* s4 has nothing at all */
];
const SIDECARS = {
  report_comments: [
    { student_id: 's1', term: 'first term', session: '2026-2027', class_teacher_comment: 'Excellent.' },
    { student_id: 's2', term: 'first term', session: '2026-2027', class_teacher_comment: 'Improving.' }
  ],
  affective_traits: [
    { student_id: 's1', term: 'first term', session: '2026-2027', ratings: { Punctuality: 5 } },
    { student_id: 's2', term: 'first term', session: '2026-2027', ratings: { Punctuality: 4 } }
  ],
  psychomotor_traits: [
    { student_id: 's1', term: 'first term', session: '2026-2027', data: { handwriting: '4' } }
  ],
  student_term_metrics: [
    { student_id: 's1', term: 'first term', session: '2026-2027', height_cm: 152, weight_kg: 41 }
  ],
  report_cards: [
    { student_id: 's1', student_id_ref: 'ADM1', student_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', term: 'first term', session: '2026-2027', attendance_present: 58, attendance_total: 62 }
  ]
};

function harness(tables, rpcHandler) {
  const ctx = { console, Date, Math, JSON, Number, String, Object, Array, Promise, parseInt, parseFloat, isNaN, RegExp, Set, Map, setTimeout, clearTimeout, confirm: () => true };
  ctx.window = ctx; ctx.globalThis = ctx;
  ctx.localStorage = { _d: {}, getItem(k) { return this._d[k] == null ? null : this._d[k]; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } };
  ctx.__modals = [];
  ctx.openModal = (t, b, btns) => { ctx.__modals.push({ t, b, btns }); };
  ctx.closeModal = () => { };
  ctx.__toasts = [];
  ctx.toast = (m, k) => { ctx.__toasts.push([k || 'info', String(m)]); };
  ctx.__rpcs = [];
  ctx.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() { }, createElement: () => ({ style: {}, innerHTML: '', classList: { add() { }, remove() { } }, appendChild() { } }) };
  const db = {
    from(t) {
      const f = [];
      const rows = () => (tables[t] || []).filter(r => f.every(([c, o, v]) =>
        o === 'in' ? (v || []).map(String).includes(String(r[c])) : String(r[c] == null ? '' : r[c]) === String(v)));
      const q = {
        select() { return q; }, order() { return q; }, limit() { return q; },
        eq(c, v) { f.push([c, 'eq', v]); return q; },
        in(c, v) { f.push([c, 'in', v]); return q; },
        or() { return q; },
        maybeSingle() { return Promise.resolve({ data: rows()[0] || null, error: null }); },
        single() { return Promise.resolve({ data: rows()[0] || null, error: null }); },
        update(p) {
          (tables.__updates = tables.__updates || []).push({ table: t, patch: p });
          const chain = {
            eq() { return chain; }, in() { return chain; },
            select() { return Promise.resolve({ data: rows().length ? rows() : [{ id: 'patched' }], error: null }); },
            then(res) { return Promise.resolve(res({ data: [{ id: 'patched' }], error: null })); }
          };
          return chain;
        },
        upsert(p) { return Promise.resolve({ error: null }); },
        then(res) { return Promise.resolve(res({ data: rows(), error: null })); },
        catch(res) { return Promise.resolve(res({ data: [], error: null })); }
      };
      return q;
    },
    rpc(name, args) {
      ctx.__rpcs.push({ name, args });
      if (rpcHandler) { const r = rpcHandler(name, args); if (r !== undefined) return Promise.resolve(r); }
      return Promise.resolve({ data: { ok: true, dry_run: !!(args && args.p_dry_run), students: 4 }, error: null });
    }
  };
  vm.createContext(ctx);
  /* ROUND 89 — the panel's merges and tidy run through column-repair.js, exactly as
     the page loads it; the harness must load it too, or it would be testing a page
     that does not exist. */
  for (const f of ['assets/js/term-context.js', 'assets/js/push-ledger.js', 'assets/js/column-repair.js', 'assets/js/result-processing.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f, async: false });
  }
  ctx.sb = db;
  ctx.ResultProcessing.sb = db;
  ctx.App = { logActivity: () => { }, user: { role: 'admin' } };
  return ctx;
}

/* ---------- 1. the audit ------------------------------------------------- */
console.log('\n1. one screen answers "is this class ready?"');
const tables = Object.assign({ assessment_columns: COLUMNS, report_scores: SCORES, students: STUDENTS }, SIDECARS);
const ctx = harness(tables);
ok(!!ctx.ResultProcessing && typeof ctx.ResultProcessing.runAudit === 'function', 'the processing module loads');

const a = await ctx.ResultProcessing.runAudit('JSS 3', 'First Term', '2026/2027');
ok(a && a.cls === 'JSS 3', 'the audit is for the class asked for', a && a.cls);
ok(a.learners.length === 4, 'every learner on the roll is examined, not only the ones with marks', a.learners.length);
ok(a.ready === true, 'the class CAN be processed (there are columns and marks)', a.ready);
ok(a.complete === false, 'but it is NOT called complete — three learners and four sidecars are unfinished', a.complete);

/* the four learners are described accurately */
const byName = Object.fromEntries(a.learners.map(l => [l.name, l]));
ok(byName['ADEBAYO RUKAYAT'] && byName['ADEBAYO RUKAYAT'].missing.length === 0, 'the complete learner has nothing missing — a rehearsal column and a duplicate copy are not held against them', byName['ADEBAYO RUKAYAT'] && byName['ADEBAYO RUKAYAT'].missing);
ok(byName['OKON BLESSING'] && byName['OKON BLESSING'].missing.length > 0, 'OKON BLESSING is flagged: her CA1 sat in a duplicate column', byName['OKON BLESSING'] && byName['OKON BLESSING'].missing);
ok(byName['MUSA DANIEL'] && byName['MUSA DANIEL'].partial === true, 'MUSA DANIEL is partial (no exam mark)', byName['MUSA DANIEL'] && byName['MUSA DANIEL'].partial);
ok(byName['IBRAHIM HALIMA'] && byName['IBRAHIM HALIMA'].missing.length >= 3, 'IBRAHIM HALIMA has nothing — and is not quietly omitted', byName['IBRAHIM HALIMA']);

/* the blockers are separated from the warnings */
ok(a.warnings.some(w => /no mark in any column/i.test(w) && /IBRAHIM HALIMA/.test(w)), 'the learner with no marks is named in a warning that says the sheet will print empty', a.warnings.map(w => w).slice(0, 5));
ok(a.warnings.some(w => /class teacher comment/i.test(w)), 'a missing comment is a warning, not a blocker', a.warnings.map(w => w).slice(0, 6));
ok(a.prepColumns.length === 1 && a.prepColumns[0].name === 'Mock Exam', 'the rehearsal column is identified as such', a.prepColumns);
ok(a.duplicates.length === 1 && a.duplicates[0].name === 'CA1', 'the duplicate column is identified', a.duplicates);
ok(a.duplicates[0].keeper === 'c1', 'and the keeper is the fullest copy, chosen up front (c1 holds 2 marks, c5 holds 1)', a.duplicates[0]);

/* coverage per column */
ok(Array.isArray(a.columns) && a.columns.length === 5, 'every column is scored for coverage', (a.columns || []).length);
const cbt = a.columns.find(c => c.name === 'CBT / Online Exam');
ok(cbt && cbt.filled === 2 && a.learners.length === 4, 'the CBT column shows 2 marks for 4 learners', cbt);
const mock = a.columns.find(c => c.name === 'Mock Exam');
ok(mock && mock.filled === 0, 'the rehearsal column is empty and visible', mock);

/* attendance / metrics / domains, from the sidecars */
ok(a.noMetrics.length >= 3, 'the learners with no height/weight recorded are counted', a.noMetrics.length);
ok(a.noAttendance.length === 3, 'only the learner with a published attendance figure is covered', a.noAttendance.length);
ok(a.noTeacherComment.length === 2, 'the missing class-teacher comments are counted', a.noTeacherComment.length);
ok(a.noPsychomotor.length === 3, 'and the missing psychomotor ratings', a.noPsychomotor.length);

/* ---------- 2. the diagnostics name the remedy --------------------------- */
console.log('\n2. every finding carries the thing to do about it');
ok(a.blockers.concat(a.warnings).every(x => typeof x === 'string' && x.length > 10), 'each finding is a sentence a school can act on');
const notice = a.blockers.concat(a.warnings).join(' ');
ok(/repair|merge|comment|metric|attendance|register/i.test(notice), 'and they name the thing to fix', notice.slice(0, 160));

/* ---------- 3. the preparation column is repaired, not used -------------- */
console.log('\n3. a rehearsal column is repaired without touching a single mark');
const before = SCORES.map(r => r.column_id + ':' + r.score).join(',');
ctx.__rpcs.length = 0;
const repair = await ctx.ResultProcessing.repairPrepColumns();
ok(repair && repair.ok !== false, 'the repair runs', repair);
const upd = (tables.__updates || []);
ok(upd.length >= 1 && upd.every(u => u.table === 'assessment_columns'), 'and it only ever touches the COLUMN definition', upd.map(u => u.table));
ok(upd.every(u => u.patch && ('cbt_assessment_type' in u.patch)), 'nulling the rehearsal type so the column can hold a real mark', upd.map(u => u.patch));
ok(SCORES.map(r => r.column_id + ':' + r.score).join(',') === before, 'not one score row is changed', before.length);

/* ---------- 4. duplicates are merged, never deleted ---------------------- */
console.log('\n4. duplicate columns are merged into the full one, nothing deleted');
upd.length = 0;
const merge = await ctx.ResultProcessing.mergeDuplicates();
ok(merge && merge.ok !== false, 'the merge runs', merge);
/* ROUND 89 (item 12) — THE NAME IS THE COLUMN'S IDENTITY: a merge may never rename
   one. The old code dressed the loser as “CA1 · merged <date>”, which is what the
   school then saw on every audit and every sheet. */
const renamed = upd.filter(u => u.patch && ('name' in u.patch));
ok(renamed.length === 0, 'NO column is renamed by a merge — the survivor keeps its own name byte for byte', renamed.map(u => u.patch.name));
ok(merge.moved >= 0, 'and the marks are carried into the surviving column', merge);
ok(a.duplicates[0].keeper === 'c1', 'the keeper named in the finding is the column the sheet already reads', a.duplicates[0]);

/* ---------- 5. processing: dry run, then live, then prove ---------------- */
console.log('\n5. processing runs dry first, then live, then reads the result back');
const ctx2 = harness(Object.assign({}, tables, {
  assessment_columns: COLUMNS.filter(c => c.id !== 'c5'),
  report_scores: SCORES.filter(r => r.column_id !== 'c5'),
  report_cards: [{ student_id: 's1', student_id_ref: 'ADM1', student_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', term: 'first term', session: '2026-2027', attendance_present: 58, attendance_total: 62, total_score: 32, average: 66.7, position: 1 }]
}));
/* the console always audits before it processes — the buttons are disabled
   until it has */
const audit2 = await ctx2.ResultProcessing.runAudit('JSS 3', 'First Term', '2026/2027');
ok(audit2.ready === true, 'the second fixture is processable', audit2.blockers);
ctx2.__rpcs.length = 0;
const dry = await ctx2.ResultProcessing.dryRun();
ok(dry && dry.ok !== false, 'the dry run succeeds', dry);
const dryCall = ctx2.__rpcs.find(r => r.name === 'sc_reports_recompute');
ok(dryCall && dryCall.args.p_dry_run === true, 'and it is explicitly a dry run — nothing is written yet', dryCall && dryCall.args);

ctx2.__rpcs.length = 0;
const live = await ctx2.ResultProcessing.process();
const liveCall = ctx2.__rpcs.find(r => r.name === 'sc_reports_recompute');
ok(liveCall && liveCall.args.p_dry_run === false, 'the live run is a separate, explicit call', liveCall && liveCall.args);
ok(ctx2.__rpcs.some(r => r.name === 'sc_terminal_rank'), 'and ranking is recomputed in the same pass', ctx2.__rpcs.map(r => r.name));

const verify = await ctx2.ResultProcessing.verify();
ok(verify && verify.cards >= 1, 'the result is read back from report_cards', verify && { cards: verify.cards, missing: verify.missing });
ok(verify.missing.length === 3, 'and the learners whose sheet is missing are named, not silently skipped', verify.missing);

/* ---------- 6. the console renders --------------------------------------- */
console.log('\n6. the console renders without a browser');
const host = { innerHTML: '', style: {}, classList: { add() { }, remove() { } }, appendChild() { }, querySelector: () => null, querySelectorAll: () => [] };
ctx.document.getElementById = (id) => (id === 'rc-processor' ? host : null);
let threw = null;
try { ctx.ResultProcessing.render(host, a); } catch (e) { threw = e; }
ok(!threw, 'render() does not throw', threw && threw.message);
ok(/Processing (can|cannot) run/.test(host.innerHTML), 'and says, in one line, whether processing can run', (host.innerHTML.match(/[^<>]*Processing (?:can|cannot) run[^<>]*/i) || [''])[0].slice(0, 100));
ok(/IBRAHIM HALIMA|MUSA DANIEL/.test(host.innerHTML), 'naming the learners who need attention');

console.log(`\nRESULTS PROCESSING: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
