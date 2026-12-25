#!/usr/bin/env node
/* V12.87 (round 33) — the check that would have caught "I filled every field,
   saved, and it was gone".
   ---------------------------------------------------------------------------
   Every list/form page in the product is driven by CRUD.SCHEMA. Nothing has
   ever compared those definitions with the database they write to, so three
   whole classes of fault were invisible until a teacher hit them:

     1. a definition names a column the table does not have  → the save fails
        with 42703 and the row is silently not written;
     2. a definition writes through `data.<key>` into a table that has no
        `data` column, or through a path the save routine never sends → the
        values are collected on screen and thrown away;
     3. a definition points at a table that was never created → the page sits
        on "Loading…" for ever.

   This audit walks CRUD.SCHEMA, reads the SHIPPED database/complete-schema.sql
   and reports all three, per module, with the exact column at fault.

   It is deliberately strict about (2): a `data.` field is only legitimate if
   the module is generic (GENERIC/payload.data) OR the save path is known to
   forward it. `--fix-hints` prints what to change.

   Run: node tools/audit-crud-modules.mjs [--fix-hints]
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'assets/js/crud.js'), 'utf8');
const SQL = fs.readFileSync(path.join(ROOT, 'database/complete-schema.sql'), 'utf8');
const HINTS = process.argv.includes('--fix-hints');

/* ---------- 1. the schema, table → columns ------------------------------- */
/* The schema packs several columns on one line (`teacher text, subject text,`),
   so the body is split on depth-0 commas and the first token of each piece is
   the column name. Anything that begins with a constraint keyword is skipped. */
function splitTopLevel(body) {
  const out = []; let d = 0, cur = '';
  for (const ch of body) {
    if (ch === '(') d++;
    else if (ch === ')') d--;
    if (ch === ',' && d === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}
const CONSTRAINTS = /^(constraint|primary\s+key|unique|foreign\s+key|check|exclude|like)\b/i;
const TABLES_ = new Map();
for (const m of SQL.matchAll(/create table(?: if not exists)?\s+(?:public\.)?([a-z0-9_]+)\s*\(([\s\S]*?)\)\s*;/gi)) {
  const name = m[1].toLowerCase();
  const cols = new Set();
  for (const piece of splitTopLevel(m[2].replace(/--[^\n]*/g, ''))) {
    const t = piece.trim();
    if (!t || CONSTRAINTS.test(t)) continue;
    const c = t.match(/^"?([a-z_][a-z0-9_]*)"?\s+/i);
    if (c) cols.add(c[1].toLowerCase());
  }
  TABLES_.set(name, cols);
}
for (const m of SQL.matchAll(/alter table(?: if exists)?\s+(?:public\.)?([a-z0-9_]+)[\s\S]{0,40}?add column(?: if not exists)?\s+"?([a-z0-9_]+)"?/gi)) {
  const t = m[1].toLowerCase();
  if (TABLES_.has(t)) TABLES_.get(t).add(m[2].toLowerCase());
}
const TABLES = TABLES_;

/* ---------- 2. CRUD.SCHEMA, executed in a sandbox ------------------------ */
import vm from 'node:vm';
const sandbox = {
  console, setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON,
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  document: { addEventListener(){}, getElementById: () => null, querySelectorAll: () => [], createElement: () => ({ style:{}, setAttribute(){}, appendChild(){} }), body: { dataset:{}, classList:{ add(){}, remove(){}, contains(){ return false; } } }, documentElement:{ style:{ setProperty(){} }, dataset:{} }, head: { appendChild(){} } },
  navigator: { onLine: true, serviceWorker: null, userAgent: 'audit' },
  location: { href: '', reload(){} },
  addEventListener(){}, removeEventListener(){},
  fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
};
sandbox.window = sandbox; sandbox.globalThis = sandbox; sandbox.self = sandbox;
sandbox.window.matchMedia = () => ({ matches: false, addEventListener(){} });
const ctx = vm.createContext(sandbox);
vm.runInContext(SRC + '\n;globalThis.__CRUD = CRUD;', ctx, { filename: 'crud.js' });
const C = sandbox.__CRUD;
if (!C || !C.SCHEMA) throw new Error('CRUD.SCHEMA could not be read from assets/js/crud.js');
const SCHEMA = C.SCHEMA;
const GENERIC = C.GENERIC || {};
const DATA_TABLES = C.DATA_TABLES || new Set();

/* ---------- 3. compare ---------------------------------------------------- */
let pass = 0, fail = 0, warn = 0;
const out = [];
const P = (m) => { pass++; out.push('  PASS  ' + m); };
const F = (m) => { fail++; out.push('  FAIL  ' + m); };
const W = (m) => { warn++; out.push('  WARN  ' + m); };

/* Modules whose save path is a bespoke routine (not the generic column copy).
   These are the ones that must be checked by hand — and are, in the suites. */
const BESPOKE = new Set(['students', 'fees', 'fee_payments', 'cbt', 'assignments', 'results']);

const seen = new Set();
function checkModule(id, def) {
  const table = String(def.table || id).toLowerCase();
  seen.add(table);
  const cols = TABLES.get(table);
  if (!cols) { F(`${id}: table "${table}" is not in complete-schema.sql — the page can never load`); return; }
  /* SCHEMA cols are objects; GENERIC cols are [key, label, type, …] tuples. */
  const list = (def.cols || []).map(c => Array.isArray(c)
    ? { key: String(c[0] || ''), type: c[2] || 'text' }
    : c);
  if (!list.length) { W(`${id}: no editable columns declared`); return; }
  let dataCols = 0, badCols = [];
  for (const c of list) {
    const key = String(c.key || '');
    if (!key) continue;
    const kk = key.split('.').pop();
    if (c.computeOnly) continue;
    if (key.startsWith('data.')) { dataCols++; continue; }
    if (!cols.has(kk.toLowerCase())) badCols.push(`${key} (no such column)`);
  }
  if (badCols.length) F(`${id} → ${table}: ${badCols.join(', ')}`);
  else P(`${id} → ${table}: every column exists (${list.length} fields)`);
  if (dataCols) {
    const hasData = cols.has('data');
    if (!hasData) {
      F(`${id} → ${table}: ${dataCols} field(s) write to data.* but the table has no data column — the values are thrown away`);
    } else if (!def.generic && !GENERIC[id] && !DATA_TABLES.has(table) && !BESPOKE.has(id)) {
      F(`${id} → ${table}: ${dataCols} field(s) write to data.* but the module is neither generic nor listed in CRUD.DATA_TABLES — _saveInner would collect them and discard them`);
    } else {
      P(`${id} → ${table}: data.* fields (${dataCols}) reach a real data column`);
    }
  }
}

for (const [id, def] of Object.entries(SCHEMA)) checkModule(id, def);
/* generic modules have no table of their own: def() points every one of them at
   module_records, which is why the earlier version of this audit reported them
   as "missing tables". Compare them with module_records instead. */
for (const [id, g] of Object.entries(GENERIC)) checkModule(id, Object.assign({ table: 'module_records', generic: true }, g));

/* every generic module is backed by module_records */
if (GENERIC && Object.keys(GENERIC).length) {
  const T = TABLES.get('module_records');
  if (!T) F('module_records: missing (every generic module writes here)');
  else P(`generic modules: ${Object.keys(GENERIC).length} definitions write to module_records (data jsonb present: ${T.has('data')})`);
}

/* the other direction: tables a page links to that no definition covers */
for (const t of ['affective_traits', 'psychomotor_traits', 'module_records', 'notifications', 'announcements', 'class_fee_extra', 'class_fee_structure', 'admissions']) {
  if (!TABLES.has(t)) F(`table ${t} is missing from the shipped schema`);
}

console.log(out.join('\n'));
console.log(`\nCRUD MODULE AUDIT: ${pass} passed, ${fail} failed, ${warn} warning(s) · ${Object.keys(SCHEMA).length} definitions · ${TABLES.size} tables read`);
if (fail && HINTS) {
  console.log(`
Fix hints
  1. a column the table does not have → correct the key in CRUD.SCHEMA (checked against
     database/complete-schema.sql, which is the BUILT file: change work/schema/complete-schema.raw.sql).
  2. data.* on a non-generic module → either move the value to a real column, or teach the
     module a translate hook that turns the form fields into the column the schema stores
     (see TRAIT_MODULES in crud.js for how the affective/psychomotor domains do it).
  3. a missing table → the module must not be linked from any page until the table ships.`);
}
process.exit(fail ? 1 : 0);
