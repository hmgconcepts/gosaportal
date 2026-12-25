/* t102 — THE 1000-ROW WALL (V12.94 round 63).
   PostgREST applies max-rows (1000) AFTER your limit, silently. Every page in this
   product read report_scores with .limit(2000…20000) and therefore saw at most the
   first 1000 rows in table order: the classes written last — JSS 2, SSS 2 — came
   back empty or "a few", and a bulk push that had truly succeeded produced a blank
   report card. This proves the fault and proves the cure, without a database. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x !== undefined ? ' — ' + JSON.stringify(x).slice(0, 240) : '')); } };

/* ---- a client that behaves like PostgREST: max-rows 1000, applied last ---- */
const CAP = 1000;
const ROWS = [];
const CLASSES = ['JSS 1', 'JSS 2', 'SSS 1', 'SSS 2', 'SSS 3'];
let n = 0;
for (const c of CLASSES) for (let i = 0; i < 480; i++) ROWS.push({ id: ++n, class: c, student_id: 's' + n, column_id: 'col' + (i % 4), subject: 'Mathematics', score: 5 });
/* JSS 2's own rows start at 481 — far past the wall; SSS 2's spread across it */

function makeClient() {
  function from(table) {
    const st = { eq: [], in: [], offset: 0, lim: null, order: null };
    const run = () => {
      let out = (table === 'report_scores' ? ROWS : []).slice();
      for (const [k, v] of st.eq) out = out.filter(r => String(r[k]) === String(v));
      for (const [k, v] of st.in) out = out.filter(r => v.map(String).includes(String(r[k])));
      if (st.order) out = out.slice();
      const end = st.lim == null ? out.length : Math.min(out.length, st.offset + st.lim);
      out = out.slice(st.offset, end);
      if (out.length > CAP) out = out.slice(0, CAP);        // <-- the wall
      return { data: out, error: null };
    };
    const b = {
      select() { return b; }, eq(k, v) { st.eq.push([k, v]); return b; },
      in(k, v) { st.in.push([k, v]); return b; }, order() { st.order = 1; return b; },
      limit(x) { st.lim = x; return b; },
      range(a, z) { st.offset = a; st.lim = z - a + 1; return b; },
      single() { const r = run(); return Promise.resolve({ data: r.data[0] || null, error: null }); },
      maybeSingle() { const r = run(); return Promise.resolve({ data: r.data[0] || null, error: null }); },
      insert() { return { then: (f) => Promise.resolve({ data: null, error: null }).then(f) }; },
      then(f, j) { return Promise.resolve(run()).then(f, j); },
      catch(j) { return run().then(undefined, j); }
    };
    return b;
  }
  return { from, auth: { getUser: async () => ({ data: { user: { id: 'u' } } }) }, rpc: async () => ({ data: null, error: null }) };
}

console.log('t102 — the 1000-row wall\n');

/* load the shipped file exactly as a page does */
const src = fs.readFileSync(path.join(root, 'assets/js/fetch-all.js'), 'utf8');
const sandbox = { };
sandbox.window = sandbox;
sandbox.document = undefined;
new Function('window', 'globalThis', src)(sandbox, sandbox);

console.log('1. The fault, reproduced with a limit of 20,000');
const raw = makeClient();
const rawRes = await raw.from('report_scores').select('*').in('column_id', ['col0', 'col1', 'col2', 'col3']).limit(20000);
ok((rawRes.data || []).length === CAP, 'the server hands back exactly 1000 rows and reports no error', (rawRes.data || []).length);
ok(!(rawRes.data || []).some(r => r.class === 'SSS 3'), 'and the last class is entirely absent — "successful push, blank card"', (rawRes.data || []).length);

console.log('\n2. The cure: the same query through the shipped wrapper');
const wrapped = sandbox.SCFetch.wrap(makeClient());
const all = await wrapped.from('report_scores').select('*').in('column_id', ['col0', 'col1', 'col2', 'col3']).limit(20000);
ok((all.data || []).length === ROWS.length, 'every row arrives — ' + ROWS.length + ' of ' + ROWS.length, (all.data || []).length);
for (const c of CLASSES) {
  const got = (all.data || []).filter(r => r.class === c).length;
  ok(got === 480, c + ' has all 480 of its marks', got);
}

console.log('\n3. A paged read still respects the caller\'s own limit');
const few = await wrapped.from('report_scores').select('*').limit(10);
ok((few.data || []).length === 10, 'limit(10) returns 10, not 1000 and not everything', (few.data || []).length);

console.log('\n4. Single-row reads and writes are untouched');
const one = await wrapped.from('report_scores').select('*').eq('id', '5').maybeSingle();
ok(one && one.data && one.data.id === 5, '.maybeSingle() still returns one object', one && one.data);
let inserted = 0;
try { await wrapped.from('report_scores').insert({ id: 99999 }); inserted = 1; } catch (_) { }
ok(inserted === 1, 'insert still resolves normally');

console.log('\n5. The accessor installs itself on the global client');
sandbox.sb = makeClient();
ok(sandbox.SCFetch.installed === true && sandbox.sb && sandbox.sb.__scPaged === true, 'window.sb is wrapped the moment a page assigns it');
const viaGlobal = await sandbox.sb.from('report_scores').select('*').limit(20000);
ok((viaGlobal.data || []).length === ROWS.length, 'and a page that never heard of this file reads everything', (viaGlobal.data || []).length);

console.log('\n' + (fail ? 'TRUNCATION TEST FAILED: ' : 'TRUNCATION OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
