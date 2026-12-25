#!/usr/bin/env node
/* Which body does a schema file ACTUALLY leave behind for each function?
   Applies the file to an empty database and dumps name+args+whitespace-normalised
   body hash. Used to decide which duplicated copy in the cumulative file is the
   live one instead of guessing from order. */
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { schemaText } from './verification/schema-loader.mjs';
const file = process.argv[2];
if (!file) { console.error('usage: schema-effective-functions.mjs <schema.sql>'); process.exit(2); }
const db = await PGlite.create();
await db.exec(fs.readFileSync(new URL('./verification/pglite-boot.sql', import.meta.url).pathname, 'utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;`);
await db.exec(schemaText(file));
const r = await db.query(`
  select p.proname as name,
         pg_get_function_identity_arguments(p.oid) as args,
         md5(regexp_replace(coalesce(p.prosrc,''), '\\s+', ' ', 'g')) as h,
         length(coalesce(p.prosrc,'')) as len
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='public' order by 1,2`);
console.log(JSON.stringify(r.rows));
await db.close();
