#!/usr/bin/env node
/* The schema's real catalogue as JSON — tables with their columns, views, and
   functions. Used by audit-schema-completeness.py instead of parsing SQL text,
   because a text parser silently misses columns and invents gaps. */
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { schemaText } from './verification/schema-loader.mjs';
const out = process.argv[2] || '/tmp/schema-catalog.json';
const db = await PGlite.create();
await db.exec(fs.readFileSync(new URL('./verification/pglite-boot.sql', import.meta.url).pathname, 'utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;`);
await db.exec(schemaText(new URL('../database/complete-schema.sql', import.meta.url).pathname));
const cols = (await db.query(`select table_name, column_name from information_schema.columns where table_schema='public'`)).rows;
const tables = {}, views = [];
for (const r of cols) (tables[r.table_name] = tables[r.table_name] || []).push(r.column_name);
for (const r of (await db.query(`select table_name from information_schema.views where table_schema='public'`)).rows) views.push(r.table_name);
const funcs = (await db.query(`select distinct p.proname as n from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace where ns.nspname='public'`)).rows.map(r => r.n);
fs.writeFileSync(out, JSON.stringify({ tables, views, funcs }));
console.log(`catalogue: ${Object.keys(tables).length} tables, ${views.length} views, ${funcs.length} functions -> ${out}`);
await db.close();
