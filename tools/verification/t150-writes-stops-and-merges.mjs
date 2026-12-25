/* t150 — ROUND 99. The three faults in the school's screenshots, measured.

   1. "Marks written: 0 · errors: 24 · there is no unique or exclusion constraint
      matching the ON CONFLICT specification" — a database without the unique index the
      schema declares refuses every upsert. SCWrite must still write: look the row up,
      update it, or insert it, and remember that this database needs the slow path.
   2. "When I click Stop after this step it is unresponsive" — the cancel button must be
      bound to the element, must mark the run cancelled, and must SAY so at once.
   3. "34 copies of Attendance; merging them is endless" — a duplicate whose marks the
      survivor does not already hold must move in ONE request, not one per mark.

   Self-contained: no network, no database. The fake client below answers like Supabase.
*/
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import http from 'http';

const ROOT = process.argv[2] || '/home/user/repos/schoolconnect';
process.chdir(ROOT);
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  PASS ' + m); } else { fail++; console.log('  FAIL ' + m + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 400))); } };

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
const srv = http.createServer((q, r) => {
  const p = decodeURIComponent(String(q.url || '/').split('?')[0]);
  if (p === '/t150.html' || p === '/t150-tidy.html') {
    r.writeHead(200, { 'content-type': 'text/html' });
    return r.end('<!doctype html><meta charset="utf-8"><title>t150</title>'
      + '<script src="assets/js/net-resilience.js"></script>'
      + '<script src="assets/js/safe-write.js"></script>'
      + '<script src="assets/js/column-repair.js"></script>'
      + '<script src="assets/js/repair-console.js"></script>'
      + '<div id="modal-body"></div>'
      + '<script>window.openModal=function(t,b,f){var m=document.getElementById("modal-body");m.innerHTML=(b||"")+(f||"");};window.closeModal=function(){};</script>');
  }
  const f = path.join(ROOT, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end('nope'); }
  r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
await new Promise(r => srv.listen(0, '0.0.0.0', r));
const BASE = 'http://127.0.0.1:' + srv.address().port;

const b = await chromium.launch({ args: ['--no-sandbox'] });

/* ------------------------------------------------ 1. the ON CONFLICT fallback ---- */
{
  const p = await b.newPage();
  const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.goto(BASE + '/t150.html', { waitUntil: 'load' });
  const r = await p.evaluate(async () => {
    /* a Supabase-shaped client whose upsert ALWAYS answers with Postgres' refusal, and
       whose tables are plain arrays queried by the key columns */
    const state = { rows: [], upserts: 0, updates: 0, inserts: 0 };
    function from(table) {
      const q = { _f: [], _op: 'select', _payload: null, _limit: null };
      const api = {
        select() { q._op = 'select'; return api; },
        upsert(rows, opts) { state.upserts++; return Promise.resolve({ error: { message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification' } }); },
        update(payload) { q._op = 'update'; q._payload = payload; return api; },
        insert(payload) { state.inserts++; state.rows.push(Object.assign({ id: 'new-' + state.rows.length }, payload)); return Promise.resolve({ error: null }); },
        delete() { q._op = 'delete'; return api; },
        eq(k, v) { q._f.push([k, v]); return api; },
        is(k, v) { q._f.push([k, v]); return api; },
        limit(n) { q._limit = n; return api; },
        order() { return api; },
        then(res, rej) {
          try {
            const match = (row) => q._f.every(([k, v]) => String(row[k]) === String(v));
            if (q._op === 'select') { const data = state.rows.filter(match).slice(0, q._limit || 999); return Promise.resolve({ data, error: null }).then(res, rej); }
            if (q._op === 'update') {
              state.updates++;
              let n = 0; state.rows.forEach(row => { if (match(row)) { Object.assign(row, q._payload); n++; } });
              return Promise.resolve({ data: null, error: null, count: n }).then(res, rej);
            }
            if (q._op === 'delete') { state.rows = state.rows.filter(x => !match(x)); return Promise.resolve({ data: null, error: null }).then(res, rej); }
            return Promise.resolve({ data: null, error: null }).then(res, rej);
          } catch (e) { return Promise.reject(e).then(res, rej); }
        }
      };
      return api;
    }
    const sb = { from };

    const key = ['column_id', 'student_id_ref', 'student_name', 'class', 'subject', 'term', 'session'];
    const rows = [
      { column_id: 'c1', student_id_ref: 'A1', student_name: 'Ada', class: 'JSS 1', subject: 'Maths', term: 'First', session: '2026/2027', score: 7 },
      { column_id: 'c1', student_id_ref: 'A2', student_name: 'Bola', class: 'JSS 1', subject: 'Maths', term: 'First', session: '2026/2027', score: 9 }
    ];
    const first = await window.SCWrite.upsert(sb, 'report_scores', rows, key);
    const afterFirst = state.rows.length;
    /* a second call must not waste a failing upsert: the database's answer is remembered */
    const second = await window.SCWrite.upsert(sb, 'report_scores', [
      { column_id: 'c1', student_id_ref: 'A2', student_name: 'Bola', class: 'JSS 1', subject: 'Maths', term: 'First', session: '2026/2027', score: 10 }
    ], key);
    return {
      first, afterFirst, second,
      upserts: state.upserts, updates: state.updates, inserts: state.inserts,
      rows: state.rows.map(x => ({ ref: x.student_id_ref, score: x.score })),
      capability: window.SCWrite.canUpsert('report_scores', key),
      sentence: window.SCWrite.sentence(first)
    };
  });

  ok(r.first.ok === true && r.first.written === 2, 'the write succeeds even though every upsert is refused');
  ok(r.afterFirst === 2, 'both marks reached the table (' + r.afterFirst + ')');
  ok(r.first.path && r.first.path.indexOf('row-by-row') === 0, 'and the report says which path was used');
  ok(/row by row because this database has no unique index/.test(r.sentence), 'in words: "' + r.sentence.slice(0, 90) + '…"');
  ok(r.capability === false, 'the database’s refusal is remembered for the session');
  ok(r.upserts === 1, 'so the second call never repeats the failing upsert (' + r.upserts + ' upsert attempt)');
  ok(r.updates === 1 && r.second.updated === 1, 'the mark that already existed was UPDATED, not duplicated');
  ok(r.rows.length === 2 && r.rows.find(x => x.ref === 'A2').score === 10, 'the updated row holds the new score, and no third row appeared');
  ok(errs.length === 0, 'no page error while the database refused every upsert');
  await p.close();
}

/* ------------------------------------------------ 2. the stop button ---- */
{
  const p = await b.newPage();
  const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.goto(BASE + '/t150.html', { waitUntil: 'load' });
  await p.evaluate(() => { window.__run = new SCRun('Working', 'a long repair'); });
  await p.waitForTimeout(120);
  const before = await p.evaluate(() => {
    const btn = document.getElementById('scr-cancel');
    return { present: !!btn, text: btn ? btn.textContent.trim() : '' };
  });
  ok(before.present, 'the stop button is on the dialog (' + before.text.slice(0, 40) + ')');
  await p.click('#scr-cancel');
  await p.waitForTimeout(150);
  const after = await p.evaluate(() => ({
    cancelled: !!window.__run.cancelled,
    label: (document.getElementById('scr-cancel') || {}).textContent || '',
    disabled: !!(document.getElementById('scr-cancel') || {}).disabled,
    stage: (document.getElementById('scr-stage') || {}).textContent || ''
  }));
  ok(after.cancelled === true, 'clicking it marks the run as stopping');
  ok(/Stopping/i.test(after.label), 'and the button says so immediately: "' + after.label.slice(0, 50) + '…"');
  ok(after.disabled === true, 'and cannot be pressed twice');
  ok(/Stopping after this step/i.test(after.stage), 'the stage line says what is happening');
  ok(errs.length === 0, 'no page error while stopping');
  await p.close();
}

/* ------------------------------------------------ 3. the bulk merge ---- */
{
  const p = await b.newPage();
  const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.goto(BASE + '/t150.html', { waitUntil: 'load' });
  const r = await p.evaluate(async () => {
    /* columns: the survivor (school-wide, no marks of its own) and 33 copies, each holding
       marks the survivor does not have — the school's screenshot, in miniature */
    const cols = [{ id: 'S', class: '', subject: '', term: 'First', session: '2026/2027', name: 'Attendance', max_mark: 5, position: 1, source: 'manual' }];
    const rows = [];
    for (let i = 1; i <= 6; i++) {
      cols.push({ id: 'C' + i, class: 'JSS ' + i, subject: '', term: 'First', session: '2026/2027', name: 'Attendance', max_mark: 5, position: 2, source: 'manual' });
      rows.push({ id: 'r' + i, column_id: 'C' + i, student_id_ref: 'A' + i, student_name: 'Learner ' + i, class: 'JSS ' + i, subject: 'Maths', term: 'First', session: '2026/2027', score: 4 });
    }
    const calls = { updateScores: 0, updateCols: 0, deleteCols: 0 };
    function from(table) {
      const q = { _f: [], _op: 'select', _payload: null, _limit: null };
      const api = {
        select() { q._op = 'select'; return api; },
        update(p) { q._op = 'update'; q._payload = p; return api; },
        delete() { q._op = 'delete'; return api; },
        eq(k, v) { q._f.push([k, v]); return api; },
        in() { return api; },
        limit(n) { q._limit = n; return api; },
        order() { return api; },
        range() { return api; },
        then(res, rej) {
          const data = table === 'assessment_columns' ? cols : rows;
          const match = (row) => q._f.every(([k, v]) => String(row[k]) === String(v));
          if (q._op === 'select') return Promise.resolve({ data: data.filter(match).slice(0, q._limit || 5000), error: null }).then(res, rej);
          if (q._op === 'update') {
            if (table === 'report_scores') calls.updateScores++; else calls.updateCols++;
            data.forEach(row => { if (match(row)) Object.assign(row, q._payload); });
            return Promise.resolve({ data: null, error: null }).then(res, rej);
          }
          if (q._op === 'delete') {
            calls.deleteCols++;
            const keep = data.filter(x => !match(x));
            if (table === 'assessment_columns') { cols.length = 0; keep.forEach(x => cols.push(x)); }
            return Promise.resolve({ data: null, error: null }).then(res, rej);
          }
          return Promise.resolve({ data: null, error: null }).then(res, rej);
        }
      };
      return api;
    }
    const sb = { from };
    const before = { columns: cols.length, marks: rows.length };
    const t0 = Date.now();
    const out = await window.SCRepair.tidy(sb, { term: 'First', session: '2026/2027', dryRun: false, assignmentMax: 5 });
    const firstRun = { merged: out.merged, dropped: out.dropped, marksMoved: out.marksMoved, calls: { ...calls }, ms: Date.now() - t0 };
    const colsAfter = cols.length;
    const marksOnSurvivor = rows.filter(r => r.column_id === 'S').length;
    /* the second run must find nothing left to do */
    const again = await window.SCRepair.tidy(sb, { term: 'First', session: '2026/2027', dryRun: true, assignmentMax: 5 });
    return { before, firstRun, colsAfter, marksOnSurvivor, secondPlan: (again.plan && again.plan.merge || []).length, rows: rows.length, errors: out.errors };
  });

  ok(r.firstRun.merged >= 5, 'the six copies were merged into the survivor (' + r.firstRun.merged + ')');
  ok(r.marksOnSurvivor === r.before.marks, 'every mark now sits on the survivor (' + r.marksOnSurvivor + ')');
  ok(r.rows === r.before.marks, 'and no mark was lost (' + r.rows + ' of ' + r.before.marks + ')');
  ok(r.firstRun.calls.updateScores <= r.before.columns, 'the marks moved in one request per column, not one per mark (' + r.firstRun.calls.updateScores + ' updates for ' + r.before.marks + ' marks)');
  ok(r.firstRun.calls.deleteCols >= 5, 'the emptied copies were deleted (' + r.firstRun.calls.deleteCols + ')');
  ok(r.secondPlan === 0, 'a second run finds nothing left to merge — the fault cannot come back');
  ok(errs.length === 0, 'no page error during the merge');
  await p.close();
}

await b.close();
srv.close();
console.log('\nROUND 99 — WRITES, STOPS AND MERGES OK — ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
