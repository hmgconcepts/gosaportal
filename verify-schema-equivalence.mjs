#!/usr/bin/env node
/* Prove two schema files build the SAME database.
   Used before and after compaction: the only acceptable outcome of removing
   duplicated code is a catalogue that is identical object for object. */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { schemaText } from './verification/schema-loader.mjs';

const H = new URL('.', import.meta.url).pathname;
const [A, B] = process.argv.slice(2);
if (!A || !B) { console.error('usage: verify-schema-equivalence.mjs <before.sql> <after.sql>'); process.exit(2); }

const dump = async (file) => {
  const db = await PGlite.create();
  try {
  await db.exec(fs.readFileSync(H + 'verification/pglite-boot.sql', 'utf8'));
  await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;`);
  await db.exec(schemaText(file));
  } catch (e) { console.error('APPLY FAILED for ' + file + ': ' + (e && e.message)); process.exit(3); }
  const q = async (s) => (await db.query(s)).rows.map(r => Object.values(r).join('|')).sort();
  const sec = {
    functions: await q(`select n.nspname, p.proname, pg_get_function_identity_arguments(p.oid),
        md5(coalesce(p.prosrc,'')), p.prorettype::regtype::text, p.provolatile, p.prosecdef::text, p.proisstrict::text
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname in ('public','auth','storage') order by 1,2,3`),
    columns: await q(`select table_schema, table_name, column_name, data_type, coalesce(column_default,''),
        is_nullable, coalesce(character_maximum_length::text,''), coalesce(numeric_precision::text,'')
      from information_schema.columns where table_schema='public' order by 1,2,3`),
    constraints: await q(`select c.conrelid::regclass::text, c.conname, pg_get_constraintdef(c.oid)
      from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname='public' order by 1,2`),
    indexes: await q(`select schemaname, tablename, indexname, indexdef from pg_indexes where schemaname='public' order by 1,2,3`),
    policies: await q(`select schemaname, tablename, policyname, cmd, coalesce(qual,''), coalesce(with_check,'') from pg_policies where schemaname='public' order by 1,2,3`),
    triggers: await q(`select c.relname, t.tgname, pg_get_triggerdef(t.oid) from pg_trigger t
      join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
      where not t.tgisinternal and n.nspname='public' order by 1,2`),
    grants: await q(`select table_schema, table_name, grantee, privilege_type from information_schema.role_table_grants
      where table_schema='public' order by 1,2,3,4`),
    enums: await q(`select t.typname, e.enumlabel, e.enumsortorder from pg_type t join pg_enum e on e.enumtypid=t.oid order by 1,2`),
    rls: await q(`select c.relname, c.relrowsecurity::text, c.relforcerowsecurity::text from pg_class c
      join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' order by 1`),
  };
  await db.close();
  return sec;
};

const a = await dump(A), b = await dump(B);
let bad = 0;
for (const k of Object.keys(a)) {
  const sa = a[k].join('\n'), sb = b[k].join('\n');
  const same = sa === sb;
  const h = crypto.createHash('md5').update(sa).digest('hex').slice(0, 10);
  if (!same) {
    bad++;
    const setB = new Set(b[k]);
    const onlyA = a[k].filter(x => !setB.has(x)).slice(0, 5);
    const setA = new Set(a[k]);
    const onlyB = b[k].filter(x => !setA.has(x)).slice(0, 5);
    console.log(`DIFF ${k}: ${a[k].length} vs ${b[k].length}`);
    onlyA.forEach(x => console.log('   only before:', x.slice(0, 140)));
    onlyB.forEach(x => console.log('   only after :', x.slice(0, 140)));
  } else {
    console.log(`SAME ${k.padEnd(12)} ${String(a[k].length).padStart(5)} object(s)  md5 ${h}`);
  }
}
console.log(bad === 0 ? '\nSCHEMA EQUIVALENT — compaction removed nothing observable.\n'
                      : `\nNOT EQUIVALENT — ${bad} section(s) differ. Do not ship.\n`);
process.exit(bad === 0 ? 0 : 1);
