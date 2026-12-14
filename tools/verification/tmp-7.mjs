import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { schemaText } from './schema-loader.mjs';
const H=new URL('.',import.meta.url).pathname;
const db = await PGlite.create();
await db.exec(fs.readFileSync(H+'pglite-boot.sql','utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;`);
await db.exec(schemaText(H+'../../database/complete-schema.sql'));
console.log('sig:', JSON.stringify((await db.query(`select proname, pg_get_function_identity_arguments(oid) a, pronargdefaults d from pg_proc where proname='sc_push_attendance_per_subject'`)).rows));
try { await db.query(`select public.sc_push_attendance_per_subject('X','T','S','2026-09-01','2026-09-30', true)`); } catch(e){ console.log('6-arg:', e.message); }
try { await db.query(`select public.sc_push_attendance_per_subject('X','T','S','2026-09-01','2026-09-30', true, null)`); } catch(e){ console.log('7-arg:', e.message); }
