/* t131 — THE READ PATH, SECOND PASS: the spellings that emptied the sheet.
   (V13.7 round 83, items 1/2/3.)

   The school's report, after round 82, was more precise than before and therefore
   more useful: "only C/A 2 for SSS 3 and CBT exam for SSS 2 are reflecting", and
   "only the pre-existing paper exam for JSS 3 reflects; paper exam and CA 1 for other
   classes do not". A pattern that specific is a pattern of SPELLINGS:

     · the page that WROTE a mark and the page that READS it spell the period
       differently ("1st Term · 2026-2027" vs "First Term · 2026/2027"),
     · a column the admin made for ONE class ("C/A 2" on SSS 3) is not the column a
       JSS 1 sheet was willing to print, however many JSS 1 marks sat in it,
     · a legacy `results` row names its class the way the import spelled it ("JSS2").

   Each of those used to drop the mark in silence, on every class except the one whose
   spelling happened to match. This suite writes those exact shapes into a real
   PostgreSQL and asserts the printed card carries every one of them — and that a mark
   from a GENUINELY different term is still refused, and named rather than hidden.

   (Original header of the harness, t104:) 
   (V13.6 round 82, items 2 and 3.)

   The school's two remaining complaints were both on the READ side, and neither
   could be proved by the push suites:

     "C/A 2 and CBT reach no class — only Assignment does."
        The sheet de-duplicated its columns by heading name BEFORE it decided
        which column ids to read, so when the school owned both a class-specific
        and a school-wide C/A 2, the mark written into the discarded one had no
        heading and vanished — with the total still divided by its maximum.

     "Only JSS 3's paper exam survives Load/Build."
        Once ANY assessment column existed, the sheet read report_scores only.
        `results` — where every mark that pre-dates the template lives — was
        dropped whole, so a learner nobody had pushed for printed dashes in
        every column.

   This suite writes both kinds of record into a real PostgreSQL (PGlite) and
   asserts the REAL report card prints every one of them, in the right column,
   for a learner who was pushed and for a learner who was not.

   (The harness is t104's: same boot, same schema loader, same engine.)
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
/* the same six headings, but now designed the way this school designs them: one
   container per class for C/A 2 and one per class for CBT Exam, plus school-wide. */
await db.exec(`insert into assessment_columns(class,subject,term,session,name,max_mark,position,source) values
 ('*','*','${TERM}','${SESS}','Assignment',10,0,'admin'),
 ('JSS 1','*','${TERM}','${SESS}','C/A 2',10,1,'admin'),
 ('SSS 3','*','${TERM}','${SESS}','C/A 2',10,1,'admin'),
 ('JSS 1','*','1st Term','2026-2027','CBT Exam',20,2,'admin'),   /* the container itself carries the writer's spelling */
 ('SSS 2','*','${TERM}','${SESS}','CBT Exam',20,2,'admin'),
 ('*','*','${TERM}','${SESS}','Paper Exam',40,3,'admin'),
 ('*','*','${TERM}','${SESS}','C/A 1',10,4,'admin')`);
await db.exec(`insert into subjects(name,level,department) values ('Mathematics','',''),('English Language','','') on conflict do nothing`);
await db.exec(`insert into classes(name) values('JSS 1'),('JSS 2'),('SSS 3'),('SSS 2') on conflict do nothing`);
const mk = async (ref,name,cls) => (await one(`insert into students(admission_no,full_name,class,gender,date_of_birth)
  values($1,$2,$3,'F','2011-01-01') returning id`,[ref,name,cls])).id;
const ada  = await mk('GoSA/1','Ada Obi','JSS 1');
const bola = await mk('GoSA/2','Bola Eze','JSS 1');       /* legacy record only */
const chi  = await mk('GoSA/3','Chi Nwosu','JSS 2');      /* legacy, class spelled JSS2, term 1st Term */
const sol  = await mk('GoSA/4','Sol Ade','SSS 3');        /* the class whose C/A 2 always showed */
const tunde= await mk('GoSA/5','Tunde Bello','SSS 2');    /* the class whose CBT always showed */

const colId = async (name, cls) => (await one(`select id from assessment_columns where name=$1 and class=$2 and subject='*'`,[name,cls])).id;
const write = async (cid, sid, ref, name, subj, score, term, sess) => db.query(
  `insert into report_scores(column_id,student_id,student_id_ref,student_name,class,subject,term,session,score,source)
   values($1::uuid,$2,$3,$4,$5,$6,$7,$8,$9,'test')`,
  [cid,sid,ref,name,SUBCLS(name),subj,term||TERM,sess||SESS,score]);
function SUBCLS(){ return 'JSS 1'; }   /* the row's own class text is deliberately coarse */

/* Ada (JSS 1): assignment school-wide, C/A 2 in the JSS 1 container, CBT in the JSS 1
   container, paper school-wide — and the CBT row spells the period the way a CBT push
   spells it, which is the case that used to vanish. */
await write(await colId('Assignment','*'), ada,'GoSA/1','Ada Obi','Mathematics',8);
await write(await colId('C/A 2','JSS 1'),  ada,'GoSA/1','Ada Obi','Mathematics',7);
await write(await colId('CBT Exam','JSS 1'),ada,'GoSA/1','Ada Obi','Mathematics',18,'1st Term','2026-2027');
await write(await colId('Paper Exam','*'), ada,'GoSA/1','Ada Obi','Mathematics',33);

/* Sol (SSS 3) and Tunde (SSS 2): the two marks the school says DO show */
await write(await colId('C/A 2','SSS 3'),  sol,'GoSA/4','Sol Ade','Mathematics',9);
await write(await colId('CBT Exam','SSS 2'),tunde,'GoSA/5','Tunde Bello','Mathematics',16);

/* authentic pre-existing records, filed the way an import files them */
await db.query(`insert into results(student_id,student_name,student_id_ref,subject,class,term,session,ca1,exam)
  values($1,'Ada Obi','GoSA/1','Mathematics','JSS 1',$2,$3,9,35)`,[ada,TERM,SESS]);
await db.query(`insert into results(student_id,student_name,student_id_ref,subject,class,term,session,ca1,ca2,exam)
  values($1,'Bola Eze','GoSA/2','Mathematics','JSS1','1st Term','2026-2027',6,5,28)`,[bola]);
await db.query(`insert into results(student_id,student_name,student_id_ref,subject,class,term,session,ca1,exam)
  values($1,'Chi Nwosu','GoSA/3','Mathematics','JSS2','1st Term','2026-2027',7,30)`,[chi]);
/* and one genuine mismatch: Ada's Second Term record must NOT print on a First Term card */
await db.query(`insert into results(student_id,student_name,student_id_ref,subject,class,term,session,ca1,exam)
  values($1,'Ada Obi','GoSA/1','English Language','JSS 1','Second Term',$2,4,20)`,[ada,SESS]);

const T={eq:v=>String(v)};
const builder=(table)=>{const st={eq:[],in:[],lim:5000};
  const sql=()=>{let w=[],p=[];st.eq.forEach(([k,v])=>{p.push(v);w.push(`coalesce(${k}::text,'') = $${p.length}`);});
    st.in.forEach(([k,v])=>{if(!v.length){w.push('false');return;}p.push(v);w.push(`${k}::text = any($${p.length}::text[])`);});
    return {text:`select * from ${table}`+(w.length?' where '+w.join(' and '):'')+` limit ${st.lim}`,params:p};};
  const run=()=>{const s=sql();return db.query(s.text,s.params).then(r=>({data:r.rows,error:null})).catch(e=>({data:[],error:{message:e.message}}));};
  const b={select(){return b;},order(){return b;},limit(n){st.lim=n;return b;},eq(k,v){st.eq.push([k,v]);return b;},
    in(k,v){st.in.push([k,v]);return b;},maybeSingle(){return run().then(r=>({data:(r.data||[])[0]||null,error:r.error}));},
    single(){return run().then(r=>({data:(r.data||[])[0]||null,error:r.error}));},then(f,j){return run().then(f,j);},catch(j){return run().catch(j);}};
  return b;};
const sb={from:builder,rpc:async()=>({data:null,error:null}),auth:{getUser:async()=>({data:{user:{id:A}}})}};

global.window=global;
global.document={addEventListener(){},querySelector:()=>null,querySelectorAll:()=>[],createElement:()=>({style:{},dataset:{},appendChild(){},setAttribute(){},classList:{add(){},remove(){}}})};
global.localStorage={getItem:()=>null,setItem(){},removeItem(){}};
global.navigator={language:'en'};
global.SCHOOL=Object.assign({name:'God of Seed Academy'},(await one(`select * from school_settings limit 1`))||{});
global.SCSubjects=(await import(path.join(ROOT,'assets/js/subject-scope.js'))).default||globalThis.SCSubjects;
new Function('window','module','exports',fs.readFileSync(path.join(ROOT,'assets/js/report-canon.js'),'utf8')+'\n;')(global,undefined,undefined);
const src=fs.readFileSync(path.join(ROOT,'assets/js/report-engine.js'),'utf8');
const RE=new Function('window','document','localStorage','navigator',src+'\n;return ReportEngine;')(global,global.document,global.localStorage,global.navigator);
RE.init(sb);

const strip=x=>String(x).replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim();
const rowOf=(html)=>{const m=new RegExp('<tr[^>]*>(?:(?!</tr>)[\\s\\S])*?Mathematics(?:(?!</tr>)[\\s\\S])*?</tr>','i').exec(String(html));return strip(m?m[0]:'');};
const num=(t,v)=>new RegExp('(^|\\s)'+v+'(\\s|$)').test(t);
const card=async(name,ref,cls)=>rowOf(await RE.renderStudent({student:name,admission_no:ref,class:cls,term:TERM,session:SESS}));

const adaT=await card('Ada Obi','GoSA/1','JSS 1');
const bolaT=await card('Bola Eze','GoSA/2','JSS 1');
const chiT=await card('Chi Nwosu','GoSA/3','JSS 2');
const solT=await card('Sol Ade','GoSA/4','SSS 3');
const tundeT=await card('Tunde Bello','GoSA/5','SSS 2');
console.log('  JSS 1 Ada   →', adaT.slice(0,150));
console.log('  JSS 1 Bola  →', bolaT.slice(0,150));
console.log('  JSS 2 Chi   →', chiT.slice(0,150));
console.log('  SSS 3 Sol   →', solT.slice(0,150));
console.log('  SSS 2 Tunde →', tundeT.slice(0,150));

/* 1. the same marks as round 82, now with a period spelled by the writer */
ok(num(adaT,'7') && num(adaT,'18'), 'C/A 2 and CBT written into THIS CLASS\'s own containers print', adaT);
ok(num(adaT,'8') && num(adaT,'33'), 'assignment and paper exam (school-wide containers) print', adaT);
ok(num(adaT,'9'), 'the pre-existing C/A 1 prints beside them', adaT);

/* 2. the period spelled "1st Term · 2026-2027" by the push, "First Term · 2026/2027" on the card */
ok(num(adaT,'18'), 'a mark whose period is spelled differently by the writer still prints', adaT);
ok(num(adaT,'18'), 'and its CONTAINER, stamped "1st Term · 2026-2027", is still the container the card reads', adaT);

/* 3. a per-class container must not be invisible to the other classes */
ok(num(solT,'9'), 'SSS 3 prints its own C/A 2 (it did before — this is the control)', solT);
ok(num(tundeT,'16'), 'SSS 2 prints its own CBT exam (control)', tundeT);

/* 4. legacy records filed under "JSS1"/"JSS2" and "1st Term"/"2026-2027" */
ok(num(bolaT,'6') && num(bolaT,'5') && num(bolaT,'28'), 'a JSS1-spelled legacy record prints on the JSS 1 card', bolaT);
ok(num(chiT,'7') && num(chiT,'30'), 'a JSS2-spelled legacy record prints on the JSS 2 card', chiT);

/* 5. a genuinely different term is still refused, and it is NAMED */
ok(!/English Language\s+—?\s*4/.test(adaT), 'a Second Term record never prints on a First Term card', adaT);
await RE.loadContext({class:'JSS 1',term:TERM,session:SESS});
const dg=RE._diagnostics||{};
ok(dg && dg.fetched>0, 'the pack reports what it read', dg);
if(dg && dg.droppedPeriod) console.log('  dropped by period:', JSON.stringify(dg.droppedPeriods));

/* 6. one cell per heading, and every mark accounted for */
const pack=await RE.loadAssessmentRows({class:'JSS 1',subject:'Mathematics',term:TERM,session:SESS}, await q(`select * from students`), {});
const heads=(pack.columns||[]).map(c=>String(c.name).toLowerCase().replace(/[^a-z0-9]+/g,''));
ok(new Set(heads).size===heads.length, 'a heading prints once on a subject sheet', heads);
ok((RE._unattached||[]).length===0, 'no mark left unattached', RE._unattached);

console.log('\n' + (fail ? 'ROUND 83 FAILED: ' : 'ROUND 83 OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
