import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { schemaText } from '/home/user/repos/schoolconnect/tools/verification/schema-loader.mjs';
const H='/home/user/repos/schoolconnect/tools/verification/';
const db = await PGlite.create();
await db.exec(fs.readFileSync(H+'pglite-boot.sql','utf8'));
const src = schemaText('/home/user/repos/schoolconnect/database/complete-schema.sql');
try { await db.exec(src); console.log('applied ok'); }
catch(e){ console.log('MSG', e.message); const pos=Number(e.position||0); if(pos){console.log('---around---');console.log(src.slice(Math.max(0,pos-400),pos+200));} }
