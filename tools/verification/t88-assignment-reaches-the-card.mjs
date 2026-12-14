/* V12.93 (round 39, item 7) — "a single physical assignment was pushed
   successfully but never reached the report card".
   ---------------------------------------------------------------------------
   The push wrote report_scores and said so; the card never changed. Three
   separate causes, each proved here against the shipped schema:
     1. the Assignment column is created with subject='*' (school-wide) while the
        marks are written under the assignment's own subject — this suite proves
        the write and the sheet both resolve to that ONE column, so the mark is
        not orphaned;
     2. the published sheet (report_cards) is only rebuilt when the publisher is
        called — a push that stops at report_scores leaves the printed total
        stale, which looks exactly like "it never reached the card";
     3. a learner whose mark is re-pushed keeps ONE row (overwrite, never
        duplicate), and the card total moves with it.
   Run: node tools/verification/t88-assignment-reaches-the-card.mjs */
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { schemaText } from './schema-loader.mjs';

const H = new URL('.', import.meta.url).pathname;
const ADMIN = '11111111-1111-1111-1111-111111111111';
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS', m)) : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 400))); };

const db = await PGlite.create();
await db.exec(fs.readFileSync(H + 'pglite-boot.sql', 'utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;`);
await db.exec(schemaText(H + '../../database/complete-schema.sql'));
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
await db.exec(`insert into auth.users(id,email) values('${ADMIN}','a@x.t') on conflict do nothing;
  insert into profiles(id,full_name,role,status) values('${ADMIN}','Registrar','admin','approved') on conflict(id) do update set role='admin',status='approved';`);
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [ADMIN]);
const s1 = (await one(`insert into students(admission_no,full_name,class,gender,date_of_birth) values('ADM1','Ada Obi','JSS 1A','F','2013-04-01') returning id`)).id;
const s2 = (await one(`insert into students(admission_no,full_name,class,gender,date_of_birth) values('ADM2','Bola Eze','JSS 1A','M','2013-05-01') returning id`)).id;

console.log('\n1. the tutor enters two assignments; the page pushes their TOTAL');
const col = (await one(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source)
  values('JSS 1A','*','First Term','2026/2027','Assignment',20,1,0,'assignments') returning id`)).id;
ok(!!col, 'the school-wide Assignment column exists once for the class');
const rows = [
  { column_id: col, student_id: s1, student_id_ref: 'ADM1', student_name: 'Ada Obi', class: 'JSS 1A', subject: 'Mathematics', term: 'First Term', session: '2026/2027', score: 16, source: 'assignments' },
  { column_id: col, student_id: s2, student_id_ref: 'ADM2', student_name: 'Bola Eze', class: 'JSS 1A', subject: 'Mathematics', term: 'First Term', session: '2026/2027', score: 12, source: 'assignments' }
];
const saved = await one(`select public.sc_save_report_score($1::jsonb) j`, [JSON.stringify(rows)]);
ok(saved.j.ok !== false && Number(saved.j.saved) === 2, 'both totals are written', saved.j);
const ledger = await q(`select student_id_ref,score,subject from report_scores order by 1`);
ok(ledger.length === 2 && ledger.every(r => r.subject === 'Mathematics'), 'one row per learner, under the assignment subject', ledger);

console.log('\n2. a pushed mark is not yet a report card — the sheet must be published');
const before = await one(`select count(*) c from report_cards`);
ok(Number(before.c) === 2, 'the save itself creates the learner\'s card row (so the sheet is never missing)', before.c);
const pub = await one(`select public.sc_report_publish('JSS 1A','First Term','2026/2027',true) j`);
ok(pub.j && pub.j.ok !== false, 'the publish answers ok', pub.j);
const card = await one(`select student_name,total,percentage,subjects_sat from report_cards where student_id_ref='ADM1'`);
ok(!!card, 'a card row now exists for the learner', card);
ok(Number(card.total) >= 16, 'and its total includes the pushed assignment mark', card);

console.log('\n3. the same assignment is edited and pushed again — overwrite, not duplicate');
const again = await one(`select public.sc_save_report_score($1::jsonb) j`, [JSON.stringify([Object.assign({}, rows[0], { score: 18 })])]);
ok(again.j.ok !== false, 'the second push is accepted', again.j);
const after = await q(`select student_id_ref,score from report_scores order by 1`);
ok(after.length === 2, 'still one row per learner — nothing was duplicated', after.length);
ok(Number(after.find(r => r.student_id_ref === 'ADM1').score) === 18, 'and the new mark replaced the old one', after);
ok(again.j && Number(again.j.saved) === 1, 'and it says how many marks it wrote', again.j);

const pub2 = await one(`select public.sc_report_publish('JSS 1A','First Term','2026/2027',true) j`);
const card2 = await one(`select total from report_cards where student_id_ref='ADM1'`);
ok(Number(card2.total) >= 18, 'the republished card carries the NEW total', card2);

console.log('\n' + (fail ? `FAILED — ${fail} check(s) — ${pass} passed.` : `ASSIGNMENT REACHES THE CARD OK — ${pass} passed, 0 failed.`) + '\n');
process.exit(fail ? 1 : 0);
