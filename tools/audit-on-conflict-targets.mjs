/* V12.95 — every `on conflict (cols)` must name a unique key the database has.
 *
 * PostgreSQL refuses an upsert whose conflict target does not match a real
 * unique constraint or unique index:
 *
 *   there is no unique or exclusion constraint matching the ON CONFLICT specification
 *
 * That is a run-time error no static column audit can see, and it is how
 * demo-seed.sql shipped broken: it upserted class_fee_structure on
 * (class, arm, department, term) while the shipped unique index is
 * (class, arm, department, term, session, student_type).
 *
 * The audit boots the real schema in PGlite, asks the catalogue for every
 * unique key (constraint or unique index, with its predicate and whether it is
 * an expression index), then reads every .sql file in database/ and pairs each
 * `insert into <table>` with the `on conflict (<cols>)` that follows it in the
 * same statement — including inside DO blocks, where the pair is inside the
 * PL/pgSQL body. `on conflict do nothing` and `on conflict on constraint <name>`
 * are skipped: they name no column list.
 *
 * Run: node tools/audit-on-conflict-targets.mjs
 */
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { schemaText } from './verification/schema-loader.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS', m)) : (fail++, console.log('  FAIL', m, x === undefined ? '' : String(x).slice(0, 400))); };

/* ---------- 1. the keys the shipped schema really has -------------------- */
const db = await PGlite.create();
await db.exec(schemaText(path.join(ROOT, 'database/complete-schema.sql')));
const cat = (await db.query(`
  select c.relname as tbl, i.indisprimary as is_pk, i.indisunique as is_uq,
         pg_get_expr(i.indpred, i.indrelid) as pred,
         pg_get_indexdef(i.indexrelid) as def,
         i.indexprs is not null as has_expr,
         (select array_agg(a.attname order by k.ord)
            from unnest(i.indkey::int2[]) with ordinality k(attnum, ord)
            join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
           where k.attnum > 0) as cols
    from pg_index i join pg_class c on c.oid = i.indrelid
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and i.indisunique`)).rows;

const normList = (t) => t.toLowerCase().replace(/\s+/g, '').replace(/"/g, '');
const keys = new Map();          // table -> [{cols:Set, text, name, partial, expr}]
for (const r of cat) {
  if (!keys.has(r.tbl)) keys.set(r.tbl, []);
  const m = /using\s+\w+\s*\((.*)\)\s*(?:where.*)?$/is.exec(r.def);
  keys.get(r.tbl).push({
    cols: new Set((r.cols || []).map(c => c.toLowerCase())),
    text: m ? normList(m[1]) : null,
    primary: r.is_pk,
    name: /index (\w+) \(/.exec(r.def)?.[1] || r.tbl,
    partial: !!r.pred,
    expr: r.has_expr,
  });
}
const publicTables = new Set((await db.query(`select tablename from pg_tables where schemaname='public'`)).rows.map(r => r.tablename));
ok(publicTables.size > 100 && keys.size > 0, `catalogue read: ${publicTables.size} tables, ${[...keys.values()].reduce((a, b) => a + b.length, 0)} unique keys`);

/* ---------- 2. the conflict targets the shipped SQL uses ----------------- */
function stripComments(sql) {
  let out = '', i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === "'") { const j = i + 1; out += c; i = j; while (i < sql.length) { out += sql[i]; if (sql[i] === "'" && sql[i + 1] === "'") { out += sql[i + 1]; i += 2; continue; } if (sql[i] === "'") { i++; break; } i++; } continue; }
    if (c === '-' && sql[i + 1] === '-') { while (i < sql.length && sql[i] !== '\n') i++; continue; }
    if (c === '/' && sql[i + 1] === '*') { i += 2; while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i++; i += 2; continue; }
    out += c; i++;
  }
  return out;
}
function splitStatements(sql) {
  const out = []; let cur = '', i = 0, tag = null;
  while (i < sql.length) {
    const c = sql[i];
    if (tag) { if (sql.startsWith(tag, i)) { cur += tag; i += tag.length; tag = null; continue; } cur += c; i++; continue; }
    if (c === "'") { let j = i + 1; cur += c; while (j < sql.length) { cur += sql[j]; if (sql[j] === "'" && sql[j + 1] === "'") { cur += sql[j + 1]; j += 2; continue; } if (sql[j] === "'") { j++; break; } j++; } i = j; continue; }
    if (c === '$') { const m = /^\$[A-Za-z_]*\$/.exec(sql.slice(i)); if (m) { tag = m[0]; cur += tag; i += tag.length; continue; } }
    if (c === ';') { out.push(cur); cur = ''; i++; continue; }
    cur += c; i++;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

const INSERT = /\binsert\s+into\s+("[^"]+"|[\w]+)(?:\.("[^"]+"|[\w]+))?/gi;
const CONFLICT = /\bon\s+conflict\s*\(/gi;
/* the conflict target may be an expression, e.g. on conflict (id, lower(btrim(term))),
   so the column list is read with balanced parentheses, not [^)]* */
function targetAt(stmt, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < stmt.length; i++) {
    if (stmt[i] === '(') depth++;
    else if (stmt[i] === ')') { depth--; if (!depth) return stmt.slice(openIdx + 1, i); }
  }
  return '';
}

const files = fs.existsSync(path.join(ROOT, 'database/schema'))
  ? [...fs.readdirSync(path.join(ROOT, 'database')).filter(f => f.endsWith('.sql') && f !== 'complete-schema.sql').map(f => path.join(ROOT, 'database', f)),
     ...fs.readdirSync(path.join(ROOT, 'database/schema')).filter(f => f.endsWith('.sql')).map(f => path.join(ROOT, 'database/schema', f))]
  : [];

const checks = [];
for (const f of files) {
  const text = stripComments(fs.readFileSync(f, 'utf8'));
  let offset = 0;
  for (const stmt of splitStatements(text)) {
    const base = offset; offset += stmt.length + 1;
    const ins = [...stmt.matchAll(INSERT)].map(m => ({
      schema: m[2] ? m[1].replace(/"/g, '').toLowerCase() : 'public',
      table: (m[2] || m[1]).replace(/"/g, '').toLowerCase(),
      at: m.index,
    }));
    const con = [...stmt.matchAll(CONFLICT)].map(m => ({
      cols: targetAt(stmt, m.index + m[0].length - 1),
      at: m.index,
    }));
    for (const c of con) {
      const prev = ins.filter(x => x.at < c.at).pop();
      if (!prev) continue;
      checks.push({
        file: path.relative(ROOT, f),
        line: text.slice(0, base + c.at).split('\n').length,
        schema: prev.schema,
        table: prev.table,
        text: normList(c.cols),
        cols: new Set(c.cols.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)),
      });
    }
  }
}
ok(checks.length > 40, `found ${checks.length} upserts with a column conflict target in the shipped SQL`);

/* ---------- 3. does each target name a real key? ------------------------- */
/* Legacy `database/v*.sql` migrations are history: the built schema already
   contains their final logic and nothing executes them at install time. They are
   reported as INFO so a real defect cannot hide behind them, but they cannot
   fail this gate — editing 100+ historical files would not change a byte of what
   the school installs. Everything that IS executed must pass. */
const isLegacy = (f) => /(^|\/)v\d[^/]*\.sql$/.test(f);

const bad = [];
const legacyHits = [];
let external = 0;
for (const c of checks) {
  if (c.schema !== 'public') { external++; continue; }   // auth.* / storage.* are Supabase's, not ours
  if (!publicTables.has(c.table)) {
    // a table the file creates for itself (demo helpers) is not in the shipped schema
    if (c.file.startsWith('database/demo-') || isLegacy(c.file)) { legacyHits.push(c); continue; }
    bad.push({ ...c, why: 'table does not exist in the shipped schema' }); continue;
  }
  const have = keys.get(c.table) || [];
  const hit = have.find(k => (k.text && k.text === c.text) ||
    (!k.expr && k.cols.size === c.cols.size && [...c.cols].every(x => k.cols.has(x))));
  if (!hit && isLegacy(c.file)) { legacyHits.push(c); continue; }
  if (!hit) bad.push({ ...c, why: `no unique key on (${[...c.cols].join(', ')}); schema has: ${have.map(k => (k.primary ? 'PK' : 'UQ') + '(' + [...k.cols].join(', ') + ')' + (k.partial ? ' partial' : '') + (k.expr ? ' expression' : '')).join(' | ') || 'nothing'}` });
}
for (const b of bad) console.log(`  FAIL ${b.file}:${b.line}  ${b.table} (${[...b.cols].join(', ')})  -> ${b.why}`);
fail += bad.length;
pass += checks.length - bad.length;

if (legacyHits.length) {
  console.log(`\n  INFO ${legacyHits.length} hit(s) in historical database/v*.sql migrations (not executed at install; the built schema carries their final logic):`);
  for (const h of legacyHits) console.log(`        ${h.file}:${h.line}  ${h.table} (${[...h.cols].join(', ')})`);
}
console.log(`\nON CONFLICT targets: ${checks.length - bad.length - external} of ${checks.length - external} name a unique key that exists` +
  (external ? ` (${external} on Supabase-owned auth.*/storage.* tables skipped)` : ''));
if (bad.length) {
  console.log('An upsert must name the exact unique key. Fix the SQL — never delete the unique index.');
  process.exit(1);
}
console.log(`ALL PASS — ${pass} passed, 0 failed`);
