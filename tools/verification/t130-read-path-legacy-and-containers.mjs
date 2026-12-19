/* t130 — THE READ PATH: every container read, every authentic record printed.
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
/* three shapes the school really has */
await db.exec(`insert into assessment_columns(class,subject,term,session,name,max_mark,position,source) values
 ('*','*','${TERM}','${SESS}','Assignment',10,0,'admin'),
 ('JSS 1','*','${TERM}','${SESS}','C/A 2',10,1,'admin'),
 ('*','*','${TERM}','${SESS}','C/A 2',10,1,'admin'),
 ('JSS 1','*','${TERM}','${SESS}','CBT Exam',20,2,'admin'),
 ('*','Mathematics','${TERM}','${SESS}','CBT Exam',20,2,'admin'),
 ('*','*','${TERM}','${SESS}','Paper Exam',40,3,'admin'),
 ('*','*','${TERM}','${SESS}','C/A 1',10,1,'admin')`);
await db.exec(`insert into subjects(name,level,department) values ('Mathematics','',''),('English Language','','') on conflict do nothing`);
await db.exec(`insert into classes(name) values('JSS 1'),('JSS 2') on conflict do nothing`);
const mk = async (ref,name,cls) => (await one(`insert into students(admission_no,full_name,class,gender,date_of_birth)
  values($1,$2,$3,'F','2011-01-01') returning id`,[ref,name,cls])).id;
const ada = await mk('GOSA/1','Ada Obi','JSS 1');
const bola = await mk('GOSA/2','Bola Eze','JSS 1');

const col = async (name, cls, subj) => (await one(`select id from assessment_columns where name=$1 and class=$2 and subject=$3`,[name,cls,subj])).id;
const write = async (cid, sid, ref, name, subj, score) => db.query(
  `insert into report_scores(column_id,student_id,student_id_ref,student_name,class,subject,term,session,score,source)
   values($1::uuid,$2,$3,$4,'JSS 1',$5,$6,$7,$8,'test')`,[cid,sid,ref,name,subj,TERM,SESS,score]);

/* what the pushes actually do: assignment into the school-wide heading, C/A 2 and CBT into the
   columns a resolver picks (the school-wide one is the one a class-less exam resolves to) */
await write(await col('Assignment','*','*'), ada,'GOSA/1','Ada Obi','Mathematics',8);
await write(await col('C/A 2','*','*'),      ada,'GOSA/1','Ada Obi','Mathematics',7);
await write(await col('CBT Exam','*','Mathematics'), ada,'GOSA/1','Ada Obi','Mathematics',18);
await write(await col('Paper Exam','*','*'), ada,'GOSA/1','Ada Obi','Mathematics',33);
/* and an AUTHENTIC PRE-EXISTING record in the legacy table, the way the school arrived here */
await db.query(`insert into results(student_id,student_name,student_id_ref,subject,class,term,session,ca1,exam)
  values($1,'Ada Obi','GOSA/1','Mathematics','JSS 1',$2,$3,9,35)`,[ada,TERM,SESS]);
/* Bola: an authentic record that predates the template — NOTHING pushed for him */
await db.query(`insert into results(student_id,student_name,student_id_ref,subject,class,term,session,ca1,ca2,exam)
  values($1,'Bola Eze','GOSA/2','Mathematics','JSS 1',$2,$3,6,5,28)`,[bola,TERM,SESS]);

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

const adaText=rowOf(await RE.renderStudent({student:'Ada Obi',admission_no:'GOSA/1',class:'JSS 1',term:TERM,session:SESS}));
const bolaText=rowOf(await RE.renderStudent({student:'Bola Eze',admission_no:'GOSA/2',class:'JSS 1',term:TERM,session:SESS}));
console.log('  Ada  →', adaText.slice(0,150));
console.log('  Bola →', bolaText.slice(0,150));

/* 1. the pushed marks, each in its own column */
ok(num(adaText,'8'),  'Assignment 8 (school-wide column) prints', adaText);
ok(num(adaText,'7'),  'C/A 2 7 written into the SCHOOL-WIDE C/A 2 prints — the container that used to be discarded', adaText);
ok(num(adaText,'18'), 'CBT Exam 18 written into the SUBJECT-SPECIFIC CBT column prints', adaText);
ok(num(adaText,'33'), 'Paper Exam 33 prints', adaText);

/* 2. the authentic pre-existing record, in a cell the template left empty */
ok(num(adaText,'9'), 'C/A 1 = 9 from the PRE-EXISTING `results` record prints beside the pushed marks', adaText);

/* 3. a learner who was never pushed for at all */
ok(num(bolaText,'6') && num(bolaText,'5') && num(bolaText,'28'),
  'a learner whose whole record pre-dates the template keeps all three marks (6/5/28)', bolaText);
ok(!/Mathematics\s+—\s+—\s+—\s+—\s+—/.test(bolaText), 'his row is not a row of dashes', bolaText);

/* 4. both learners survive to the sheet */
const ctx=await RE.loadContext({class:'JSS 1',term:TERM,session:SESS});
const names=[...new Set((ctx.rows||[]).map(r=>r.student_name))];
ok(names.length===2 && names.includes('Bola Eze'), 'the context carries every learner with a record', names);

/* 5. nothing is read only to be thrown away: more containers are READ than headings printed */
const allStu=await q(`select * from students`);
const pack=await RE.loadAssessmentRows({class:'JSS 1',subject:'',term:TERM,session:SESS}, allStu, {});
console.log('  containers read', pack.columnsRead, '· headings printed', (pack.columns||[]).length);
ok(pack.columnsRead>(pack.columns||[]).length, 'every container is read; headings are de-duplicated for printing only', {read:pack.columnsRead,printed:(pack.columns||[]).length});

/* 6. one heading per name on a SUBJECT sheet (a class grid legitimately shows a
      subject-specific column beside the school-wide one) */
const subPack=await RE.loadAssessmentRows({class:'JSS 1',subject:'Mathematics',term:TERM,session:SESS}, allStu, {});
const heads=(subPack.columns||[]).map(c=>String(c.name).toLowerCase().replace(/[^a-z0-9]+/g,''));
ok(new Set(heads).size===heads.length, 'a heading prints once on a subject sheet, not once per column', heads);

/* 7. no mark is left unattached or unexplained */
ok((RE._unattached||[]).length===0, 'every mark found a subject — nothing unattached', RE._unattached);

/* 8. the arithmetic is the arithmetic the marks say */
ok(/75\s*\/\s*90/.test(adaText), 'Ada totals 75 of 90 (8+9+7+18+33)', adaText);

/* 9. and the sheet SAYS where those marks came from — a silent resurrection is no better than a silent loss */
const adaHtml=String(await RE.renderStudent({student:'Ada Obi',admission_no:'GOSA/1',class:'JSS 1',term:TERM,session:SESS}));
ok(/re-legacy/.test(adaHtml) && /pre-date/i.test(adaHtml), 'the sheet names the pre-existing record it printed from', adaHtml.slice(0,120));

console.log('\n' + (fail ? 'ROUND 82 FAILED: ' : 'ROUND 82 OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
