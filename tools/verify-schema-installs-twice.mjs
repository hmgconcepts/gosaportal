/* V12.95 — the single-paste promise, proved on every run.
 *
 * `database/complete-schema.sql` is the ONE file the school pastes. It has to
 * build a database from empty AND run again on the database it just built
 * without raising or changing a single object. The demo seed is deliberately
 * NOT applied here: this gate is about the schema the school installs, not about
 * the demo data (demo-seed.sql has its own idempotence test).
 *
 * Run: node tools/verify-schema-installs-twice.mjs
 */
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { schemaText } from './verification/schema-loader.mjs';

const H = new URL('.', import.meta.url).pathname;
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS', m)) : (fail++, console.log('  FAIL', m, x === undefined ? '' : String(x).slice(0, 300))); };

const db = await PGlite.create();
await db.exec(fs.readFileSync(H + 'verification/pglite-boot.sql', 'utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;`);
const sql = schemaText(H + '../database/complete-schema.sql');

const census = async () => (await db.query(`
  select (select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public') functions,
         (select count(*)::int from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r') tables,
         (select count(*)::int from pg_policies where schemaname='public') policies,
         (select count(*)::int from pg_indexes where schemaname='public') indexes,
         (select count(*)::int from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not t.tgisinternal) triggers`)).rows[0];

let first = null, threw = null;
try { await db.exec(sql); first = await census(); } catch (e) { threw = e.message; }
ok(!threw, 'the single file builds a database from empty', threw);
ok(!!first && first.functions > 250 && first.tables > 100, 'and it really built the product', JSON.stringify(first));

threw = null; let second = null;
try { await db.exec(sql); second = await census(); } catch (e) { threw = e.message; }
ok(!threw, 'pasting the SAME file again raises nothing', threw);
ok(JSON.stringify(first) === JSON.stringify(second), 'and changes no object at all', { first, second });

console.log(`\nschema installs twice: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
