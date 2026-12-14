import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { schemaText } from './schema-loader.mjs';
const H = new URL('.', import.meta.url).pathname;
const db = await PGlite.create();
await db.exec(fs.readFileSync(H+'pglite-boot.sql','utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;`);
const txt = schemaText(H+'../../database/complete-schema.sql');
// load statement by statement so we can name the one that fails
const parts = txt.split(/\n(?=create |drop |alter |grant |revoke |do |comment |insert |update |delete |set |select )/);
console.log('statements:', parts.length);
let n=0;
for (const p of parts) {
  n++;
  try { await db.exec(p); }
  catch(e){ console.log('FAILED at statement', n, e.message.slice(0,160)); console.log('---'); console.log(p.slice(0,300)); break; }
}
console.log('loaded up to', n);
