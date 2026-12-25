/* t132 — THE PUSH MUST LAND IN *THIS* CLASS'S COLUMN, AND THE SCHOOL'S OWN
   RECORDS MUST COME BACK. (V13.8 round 84, items 1/2/3.)

   Round 83 taught the sheet to READ every container and to tolerate the way a page
   spells a period or a class. The school still saw:

     "only C/A 2 for SSS 3 and CBT exam for SSS 2 are reflecting",
     "only the pre-existing paper exam for JSS 3 reflects".

   That is not a reader fault any more — it is the WRITE. Both SQL resolvers picked a
   destination with

       order by (class matches) desc … limit 1

   and no filter under it: when this class had no column of that heading, the push
   took the FIRST column of the table, i.e. another class's. Every C/A 2 push in the
   school landed in the one C/A 2 container that sorted first; every CBT push in the
   one CBT container. A heading therefore lit up on exactly one class's sheet.

   This suite proves, through the real RPCs in a real PostgreSQL:
     1. a push writes into THIS CLASS's column, never another class's;
     2. a push refuses, by name, when this class has no such column — and writes nothing;
     3. the mark carries the COLUMN's period, so the card can read it;
     4. sc_score_assurance() reports the school's own `results` record and copies a
        missing cell back without overwriting anything.

   (Harness of t104:) 
   Every complaint in rounds 55–64 was "the push says success and the card is blank".
   The SQL suites prove the marks are written; the engine suites prove the sheet can
   render. NOTHING joined the two on the sections the school actually uses:

        Attendance · Assignment · C/A 1 · CBT EXAM · Paper Exam, designed ONCE,
        school-wide (class '*', subject '*'), exactly as this school designs them.

   This test writes real marks through the real RPCs in a real PostgreSQL (PGlite),
   then renders the REAL report card from that same database, and asserts the printed
   page carries every one of them — for every class, every subject, in the column the
   admin made. It also asserts that neither push created a column.            */
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { schemaText } from './schema-loader.mjs';

const H = new URL('.', import.meta.url).pathname;
const ROOT = H.replace(/tools\/verification\/$/, '');
const A = '44444444-4444-4444-4444-444444444444';
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS ' + m)) : (fail++, console.log('  FAIL ' + m + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 300)))); };

const db = await PGlite.create();
await db.exec(fs.readFileSync(H + 'pglite-boot.sql', 'utf8'));
await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$`);
await db.exec(schemaText(ROOT + 'database/complete-schema.sql'));
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
await db.exec(`insert into auth.users(id,email) values('${A}','t@x.t') on conflict do nothing;
  insert into profiles(id,full_name,role,status) values('${A}','Tutor','admin','approved') on conflict(id) do update set role='admin',status='approved'`);
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [A]);


const TERM = 'First Term', SESS = '2026/2027';
/* the school designs C/A 2 and CBT EXAM PER CLASS — the shape that broke it — plus a
   school-wide Assignment heading, which is why assignment always worked. */
await db.exec(`insert into assessment_columns(class,subject,term,session,name,max_mark,weight,position,source) values
 ('*','*','${TERM}','${SESS}','Assignment',10,1,0,'manual'),
 ('SSS 3','*','${TERM}','${SESS}','C/A 2',10,1,1,'manual'),
 ('JSS 1','*','${TERM}','${SESS}','C/A 2',10,1,1,'manual'),
 ('SSS 2','*','${TERM}','${SESS}','CBT EXAM',20,1,2,'manual'),
 ('JSS 1','*','${TERM}','${SESS}','CBT EXAM',20,1,2,'manual'),
 ('*','*','${TERM}','${SESS}','Paper Exam',40,1,3,'manual'),
 ('*','*','${TERM}','${SESS}','C/A 1',10,1,4,'manual')`);
await db.exec(`insert into subjects(name,level,department) values ('Mathematics','','') on conflict do nothing`);
await db.exec(`insert into classes(name) values('JSS 1'),('JSS 2'),('SSS 2'),('SSS 3') on conflict do nothing`);
const mk = async (ref,name,cls) => (await one(`insert into students(admission_no,full_name,class,gender,date_of_birth)
  values($1,$2,$3,'F','2011-01-01') returning id`,[ref,name,cls])).id;
const ada = await mk('GoSA/1','Ada Obi','JSS 1');
const chi = await mk('GoSA/2','Chi Nwosu','JSS 2');   /* a class with NO C/A 2 and NO CBT column */
const sol = await mk('GoSA/4','Sol Ade','SSS 3');

/* an exam per class, pushed through the real RPC */
const exam = async (code,cls,subj,type,report_column) => (await one(
  `insert into cbt_exams(code,title,subject,class,term,session,assessment_type,report_column,max_score,duration,teacher_id)
   values($1,$2,$3,$4,$5,$6,$7,$8,20,45,$9) returning id`,
  [code,'Test '+code,subj,cls,TERM,SESS,type,report_column,A])).id;
const sit = async (examId,sid,ref,name,cls,pct) => db.query(
  `insert into cbt_results(exam_id,student_id,student_id_ref,student_name,student_class,score,total,percent,correct_count,wrong_count,skipped_count,grading_status,engine_version)
   values($1,$2,$3,$4,$5,$6,20,$6,0,0,0,'graded','v5.1.3')`,[examId,sid,ref,name,cls,pct]);

const exJss1 = await exam('CBT-J1','JSS 1','Mathematics','ca','C/A 2');
await sit(exJss1, ada,'GoSA/1','Ada Obi','JSS 1',70);
const pushJ1 = (await one(`select public.sc_cbt_push_columns_v3($1,$2,false,10,false,'best') v`,[exJss1,'C/A 2'])).v;
console.log('  JSS 1 C/A 2 push →', JSON.stringify(pushJ1).slice(0,220));

/* 1. it went into JSS 1's own C/A 2, not SSS 3's */
const rowsJ1 = await q(`select column_id, score, term, session, class from report_scores where student_id=$1`,[ada]);
const colJss1 = (await one(`select id from assessment_columns where name='C/A 2' and class='JSS 1'`)).id;
const colSss3 = (await one(`select id from assessment_columns where name='C/A 2' and class='SSS 3'`)).id;
ok(rowsJ1.length===1 && String(rowsJ1[0].column_id)===String(colJss1), 'the JSS 1 mark landed in JSS 1\'s C/A 2 column', rowsJ1);
ok(!rowsJ1.some(r=>String(r.column_id)===String(colSss3)), 'nothing was filed under SSS 3\'s C/A 2', rowsJ1);
ok(Number(rowsJ1[0] && rowsJ1[0].score)===7, 'the mark is the learner\'s scaled score (70% of 10)', rowsJ1);

/* 2. a class with no such column is REFUSED, and nothing is written */
const exJss2 = await exam('CBT-J2','JSS 2','Mathematics','ca','C/A 2');
await sit(exJss2, chi,'GoSA/2','Chi Nwosu','JSS 2',80);
const pushJ2 = (await one(`select public.sc_cbt_push_columns_v3($1,$2,false,10,false,'best') v`,[exJss2,'C/A 2'])).v;
const rowsJ2 = await q(`select 1 from report_scores where student_id=$1`,[chi]);
ok(pushJ2 && pushJ2.ok===false, 'a class with no C/A 2 column gets a refusal, not a silent success', pushJ2);
ok(rowsJ2.length===0, 'and nothing was written for it', rowsJ2.length);

/* 3. a column stamped "1st Term · 2026-2027" is still the destination for a First Term exam */
await db.query(`update assessment_columns set term='1st Term', session='2026-2027' where id=$1`,[colJss1]);
await db.query(`delete from report_scores`);
const pushJ1b = (await one(`select public.sc_cbt_push_columns_v3($1,$2,false,10,false,'best') v`,[exJss1,'C/A 2'])).v;
const rowsJ1b = await q(`select term, session from report_scores where student_id=$1`,[ada]);
ok(rowsJ1b.length===1, 'a column whose period is spelled differently is still found', pushJ1b);
ok(rowsJ1b[0] && /1st Term/.test(String(rowsJ1b[0].term)), 'the mark carries the COLUMN\'s period ("1st Term"), not the exam\'s', rowsJ1b);

/* 4. the school's own record: reported, then copied back without overwriting */
await db.query(`insert into results(student_id,student_name,student_id_ref,subject,class,term,session,ca1,ca2,exam)
  values($1,'Ada Obi','GoSA/1','Mathematics','JSS1','1st Term','2026-2027',9,8,35)`,[ada]);
const dry = (await one(`select public.sc_score_assurance('JSS 1',$1,$2,true) v`,[TERM,SESS])).v;
console.log('  assurance (dry) →', String(dry.message));
ok(dry && dry.ok===true, 'the assurance report answers', dry);
ok(Number(dry.sources.results_rows)>=1, 'it found the authentic record filed as "JSS1"/"1st Term"', dry.sources);
ok(Number(dry.headings.length||dry.heading_count)>=3, 'and it lists the headings the admin designed', dry.heading_count);

const real = (await one(`select public.sc_score_assurance('JSS 1',$1,$2,false) v`,[TERM,SESS])).v;
const after = await q(`select rs.source, rs.score from report_scores rs join assessment_columns ac on ac.id=rs.column_id where rs.student_id=$1 and ac.name='Paper Exam'`,[ada]);
ok(after.length===1 && after[0].source==='legacy-backfill', 'the missing paper-exam cell was copied from the school\'s record', after);
ok(Number(after[0] && after[0].score)===35, 'with the authentic mark, not a guess (35)', after);

/* the C/A 2 cell already existed from the push — it must NOT be overwritten by the older record */
const ca2 = await q(`select rs.score, rs.source from report_scores rs join assessment_columns ac on ac.id=rs.column_id where rs.student_id=$1 and ac.name='C/A 2'`,[ada]);
ok(ca2.length===1 && Number(ca2[0].score)===7, 'a pushed mark is never overwritten by the backfill', ca2);

/* and the card prints all of it */
global.window=global;
global.document={addEventListener(){},querySelector:()=>null,querySelectorAll:()=>[],createElement:()=>({style:{},dataset:{},appendChild(){},setAttribute(){},classList:{add(){},remove(){}}})};
global.localStorage={getItem:()=>null,setItem(){},removeItem(){}};
global.navigator={language:'en'};
global.SCHOOL=Object.assign({name:'God of Seed Academy'},(await one(`select * from school_settings limit 1`))||{});
global.SCSubjects=(await import(path.join(ROOT,'assets/js/subject-scope.js'))).default||globalThis.SCSubjects;
new Function('window','module','exports',fs.readFileSync(path.join(ROOT,'assets/js/report-canon.js'),'utf8')+'\n;')(global,undefined,undefined);
const srcE=fs.readFileSync(path.join(ROOT,'assets/js/report-engine.js'),'utf8');
const RE=new Function('window','document','localStorage','navigator',srcE+'\n;return ReportEngine;')(global,global.document,global.localStorage,global.navigator);
const builder=(table)=>{const st={eq:[],in:[],lim:5000};
  const sql=()=>{let w=[],p=[];st.eq.forEach(([k,v])=>{p.push(v);w.push(`coalesce(${k}::text,'') = $${p.length}`);});
    st.in.forEach(([k,v])=>{if(!v.length){w.push('false');return;}p.push(v);w.push(`${k}::text = any($${p.length}::text[])`);});
    return {text:`select * from ${table}`+(w.length?' where '+w.join(' and '):'')+` limit ${st.lim}`,params:p};};
  const run=()=>{const s2=sql();return db.query(s2.text,s2.params).then(r=>({data:r.rows,error:null})).catch(e=>({data:[],error:{message:e.message}}));};
  const b={select(){return b;},order(){return b;},limit(n){st.lim=n;return b;},eq(k,v){st.eq.push([k,v]);return b;},
    in(k,v){st.in.push([k,v]);return b;},maybeSingle(){return run().then(r=>({data:(r.data||[])[0]||null,error:r.error}));},
    single(){return run().then(r=>({data:(r.data||[])[0]||null,error:r.error}));},then(f,j){return run().then(f,j);},catch(j){return run().catch(j);}};
  return b;};
RE.init({from:builder,rpc:async()=>({data:null,error:null}),auth:{getUser:async()=>({data:{user:{id:A}}})}});
const strip=x=>String(x).replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim();
const html=String(await RE.renderStudent({student:'Ada Obi',admission_no:'GoSA/1',class:'JSS 1',term:TERM,session:SESS}));
const m=new RegExp('<tr[^>]*>(?:(?!</tr>)[\\s\\S])*?Mathematics(?:(?!</tr>)[\\s\\S])*?</tr>','i').exec(html);
const row=strip(m?m[0]:'');
console.log('  Ada →', row.slice(0,150));
const has=v=>new RegExp('(^|\\s)'+v+'(\\s|$)').test(row);
ok(has('7') && has('35') && has('9'), 'the card prints the pushed C/A 2, the backfilled paper exam and the pre-existing C/A 1', row);

console.log('\n' + (fail ? 'ROUND 84 FAILED: ' : 'ROUND 84 OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
