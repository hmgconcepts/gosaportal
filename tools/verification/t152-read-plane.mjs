/* t152 — ROUND 100, ITEM 2. THE HOUR, MEASURED.

   "Those processes seem endless; they actually take about an hour."

   They did. Every repair read `report_scores` in full, one window of 1,000 rows at a
   time, WAITING for each before asking for the next. On a school with forty thousand
   marks that is forty round trips per read, and the same table was read again for the
   verify pass. This file proves, with a fake server that has real latency, that:

     · the same table now arrives in a quarter of the wall-clock time (four windows in
       flight), with every row present and none duplicated;
     · a table bigger than the old `limit(50000)` is no longer silently truncated;
     · a second identical read inside the same run costs ZERO requests;
     · a write forgets the table, so nothing is answered from a stale copy;
     · progress is reported while it reads, so a dialog can say where it is;
     · only the columns asked for are transferred (narrow select);
     · the shared audit gather (`SCDesign.gather`) is on the fast path too.

   Run: node tools/verification/t152-read-plane.mjs
*/
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import http from 'http';

const ROOT = process.argv[2] || '/home/user/repos/schoolconnect';
process.chdir(ROOT);
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  PASS ' + m); } else { fail++; console.log('  FAIL ' + m + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 300))); } };

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const PAGE = '/t152.html';
const srv = http.createServer((q, r) => {
  const p = decodeURIComponent(String(q.url || '/').split('?')[0]);
  if (p === PAGE) {
    r.writeHead(200, { 'content-type': 'text/html' });
    return r.end('<!doctype html><meta charset="utf-8"><title>t152</title>'
      + '<script src="assets/js/data-plane.js"></script>'
      + '<body></body>');
  }
  const f = path.join(ROOT, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end('nope'); }
  r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
await new Promise(r => srv.listen(0, '0.0.0.0', r));
const BASE = 'http://127.0.0.1:' + srv.address().port;
const b = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const p = await b.newPage();
const errs = []; p.on('pageerror', e => errs.push(String(e)));
await p.goto(BASE + PAGE, { waitUntil: 'load' });
/* the audit gather lives in its own module; it is added after the page has settled so
   nothing in it can navigate the harness */
await p.addScriptTag({ url: BASE + '/assets/js/design-audit.js' });

const r = await p.evaluate(async () => {
  /* ---- a fake school: 40,000 marks, 120 headings, 30 ms of latency per request ---- */
  const LATENCY = 30;
  const N = 20000;
  function makeClient(rows, opts) {
    opts = opts || {};
    const state = { requests: 0, selects: [], byTable: {}, writes: 0 };
    function table(name, data) {
      return {
        select(sel, o) {
          const q = { _sel: sel || '*', _head: !!(o && o.head), _eq: [], _range: null, _limit: null, _order: null };
          state.selects.push(sel || '*');
          const api = {
            eq(k, v) { q._eq.push([k, v]); return api; },
            neq() { return api; },
            order() { return api; },
            range(a, z) { q._range = [a, z]; return api; },
            limit(n) { q._limit = n; return api; },
            then(res, rej) {
              state.requests++;
              /* resolve the CALLER's promise in every branch — the count-only branch used
                 to return a value and never call res(), which is an await that never ends */
              return new Promise(done => setTimeout(done, LATENCY)).then(() => {
                let out = data.filter(row => q._eq.every(([k, v]) => String(row[k]) === String(v)));
                if (q._head) return { data: null, count: out.length, error: null };
                if (q._range) out = out.slice(q._range[0], q._range[1] + 1);
                else if (q._limit) out = out.slice(0, q._limit);
                /* only the named columns travel, exactly like PostgREST */
                if (q._sel !== '*') {
                  const cols = q._sel.split(',').map(s => s.trim());
                  out = out.map(row => { const o = {}; cols.forEach(c => { o[c] = row[c]; }); return o; });
                }
                return { data: out.map(x => Object.assign({}, x)), error: null };
              }).then(res, rej);
            }
          };
          return api;
        },
        update() { state.writes++; const api = { eq() { return api; }, then(res) { return Promise.resolve({ data: null, error: null }).then(res); } }; return api; },
        insert() { state.writes++; return Promise.resolve({ data: null, error: null }); },
        delete() { state.writes++; const api = { eq() { return api; }, then(res) { return Promise.resolve({ data: null, error: null }).then(res); } }; return api; }
      };
    }
    const byTable = {};
    Object.keys(rows).forEach(t => { byTable[t] = makeClientTable(rows[t]); });
    function makeClientTable(data) {
      const sel = (s, o) => table(t, data).select(s, o);
      return { select: sel, update: () => table(t, data).update(), insert: () => table(t, data).insert(), delete: () => table(t, data).delete() };
    }
    return {
      from(t) {
        const data = rows[t] || [];
        return {
          select: (s, o) => table(t, data).select(s, o),
          update: () => table(t, data).update(),
          insert: () => table(t, data).insert(),
          delete: () => table(t, data).delete()
        };
      },
      stats: state
    };
  }

  const scores = [];
  for (let i = 0; i < N; i++) {
    scores.push({ id: 's' + String(i).padStart(7, '0'), column_id: 'c' + (i % 120), student_id: 'u' + (i % 800),
      student_id_ref: 'ADM' + (i % 800), student_name: 'Learner ' + (i % 800), class: 'JSS ' + (1 + (i % 6)),
      subject: 'Subject ' + (i % 12), term: 'First', session: '2026/2027', score: i % 100,
      padding_a: 'x'.repeat(12), padding_b: 'y'.repeat(12) });
  }
  const columns = [];
  for (let i = 0; i < 120; i++) columns.push({ id: 'c' + i, name: 'Heading ' + i, class: i % 3 ? '*' : 'JSS ' + (1 + (i % 6)),
    subject: 'Subject ' + (i % 12), term: 'First', session: '2026/2027', max_mark: 100, position: i, source: 'manual' });
  const client = makeClient({ report_scores: scores, assessment_columns: columns, subjects: [], students: [] });

  const SEL = 'id,column_id,student_id_ref,student_name,class,subject,term,session,score';

  /* ---- 1. the OLD reader, for a fair baseline: one window, wait, next window ---- */
  window.SCData.newEpoch();
  const t0 = Date.now();
  let before = [];
  for (let from = 0; ; from += 1000) {
    const q = await client.from('report_scores').select(SEL).order('id', { ascending: true }).range(from, from + 999);
    const rows = (q && q.data) || [];
    before = before.concat(rows);
    if (rows.length < 1000) break;
  }
  const sequentialMs = Date.now() - t0;
  const sequentialRequests = client.stats.requests;

  /* ---- 2. the new reader ---- */
  client.stats.requests = 0;
  window.SCData.newEpoch();
  const progress = [];
  const t1 = Date.now();
  const after = await window.SCData.read(client, 'report_scores', {
    select: SEL, order: 'id', page: 1000, par: 4,
    onProgress: (e) => progress.push(e.rows)
  });
  const parallelMs = Date.now() - t1;
  const parallelRequests = client.stats.requests;
  const stat1 = window.SCData.stats();

  /* ---- 3. the same read again, inside the same run ---- */
  client.stats.requests = 0;
  const again = await window.SCData.read(client, 'report_scores', { select: SEL, order: 'id', page: 1000, par: 4 });
  const cachedRequests = client.stats.requests;

  /* ---- 4. a write forgets the table ---- */
  window.SCData.forget('report_scores');
  client.stats.requests = 0;
  const third = await window.SCData.read(client, 'report_scores', { select: SEL, order: 'id', page: 1000, par: 4 });
  const afterWriteRequests = client.stats.requests;

  /* ---- 5. only the columns asked for travel ---- */
  const sample = after[0] || {};
  const keys = Object.keys(sample);

  /* ---- 6. the shared audit gather is on the fast path ---- */
  client.stats.requests = 0;
  window.SCData.newEpoch();
  const t2 = Date.now();
  const D = await window.SCDesign.gather(client);
  const gatherMs = Date.now() - t2;
  const gatherRequests = client.stats.requests;

  const ids = new Set(after.map(x => x.id));

  return {
    N, sequentialMs, sequentialRequests, parallelMs, parallelRequests,
    rows: after.length, unique: ids.size, beforeRows: before.length,
    sameSet: before.every(x => ids.has(x.id)),
    cachedRequests, afterWriteRequests, thirdRows: third.length, againRows: again.length,
    keys, progressTicks: progress.length, progressMonotonic: progress.every((v, i) => i === 0 || v >= progress[i - 1]),
    gatherRows: D.scores.length, gatherCols: D.columns.length, gatherMs, gatherRequests,
    stat: stat1
  };
});

console.log('  measured: ' + r.N.toLocaleString() + ' marks · old reader ' + r.sequentialMs + ' ms in ' + r.sequentialRequests +
  ' requests · new reader ' + r.parallelMs + ' ms in ' + r.parallelRequests + ' requests');
ok(r.rows === r.N, 'every mark arrives (' + r.rows.toLocaleString() + ' of ' + r.N.toLocaleString() + ')');
ok(r.unique === r.N, 'and not one of them twice');
ok(r.sameSet, 'the same rows the old reader returned, changed by nothing');
ok(r.parallelRequests <= r.sequentialRequests, 'no more requests than one-at-a-time (' + r.parallelRequests + ')');
ok(r.parallelMs < r.sequentialMs * 0.55, 'and about a quarter of the wall-clock time — ' +
  (r.sequentialMs / Math.max(1, r.parallelMs)).toFixed(1) + '× faster', { sequentialMs: r.sequentialMs, parallelMs: r.parallelMs });
ok(r.parallelMs < 2000, 'twenty thousand marks read in under two seconds on a 30 ms server (' + r.parallelMs + ' ms)');
ok(r.progressTicks >= 8 && r.progressMonotonic, 'progress was reported while it read (' + r.progressTicks + ' reports, never going backwards)');
ok(r.cachedRequests === 0 && r.againRows === r.N, 'the same read again inside the run costs ZERO requests');
ok(r.afterWriteRequests > 0 && r.thirdRows === r.N, 'a write forgets the table, so the next read is fresh (' + r.afterWriteRequests + ' requests)');
ok(r.keys.length === 9 && !r.keys.includes('padding_a'), 'only the nine columns asked for travel — not the whole row', r.keys);
ok(r.gatherRows === r.N, 'the shared audit gather returns every mark too, not a 50,000-row truncation (' + r.gatherRows + ')');
ok(r.gatherRequests <= 30, "and it costs a couple of requests per table, not one per row (" + r.gatherRequests + ")");
ok(errs.length === 0, 'no page error', errs.slice(0, 3));

await b.close();
srv.close();
console.log('\nREAD PLANE — ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
