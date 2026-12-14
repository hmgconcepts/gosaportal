import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { schemaText } from './schema-loader.mjs';
const H='/home/user/repos/schoolconnect/tools/verification/';
const db = await PGlite.create();
await db.exec(fs.readFileSync(H+'pglite-boot.sql','utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;`);
await db.exec(schemaText('/home/user/repos/schoolconnect/database/complete-schema.sql'));
const q=async(s,p)=>(await db.query(s,p)).rows;
for (const v of ['manual','','entry','assignments','prep','unknown']) {
  console.log(v||'(blank)', '-> purpose:', JSON.stringify(await q(`select public.sc_purpose_of($1) p`,[v])));
}
console.log('default source:', JSON.stringify(await q(`select column_default from information_schema.columns where table_name='report_scores' and column_name='source'`)));
