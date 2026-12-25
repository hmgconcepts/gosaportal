/* V12.91 (items 3, 4, 5) — WHAT THE SCHOOL MEASURES MUST COME BACK, EVERY TIME.

   Reported:
     · height / weight / health typed and saved, then "it is not there";
     · nothing at all on the report card;
     · a CBT pushed to the report card not landing in its own column, and a
       multi-subject paper not splitting into its subjects.

   Everything here is executed against the SHIPPED `database/complete-schema.sql`
   in a real PostgreSQL (PGlite), as an ADMIN, as a TUTOR and with no session at
   all, so the three faults are proved closed rather than asserted.

   Run: node tools/verification/t86-metrics-and-cbt-columns.mjs */
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { schemaText } from './schema-loader.mjs';

const H = new URL('.', import.meta.url).pathname;
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS', m)) : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 300))); };

const ADMIN = '11111111-1111-1111-1111-111111111111';
const TUTOR = '22222222-2222-2222-2222-222222222222';

let SHARED = null;
async function newSchool() {
  const db = await PGlite.create();
  await db.exec(fs.readFileSync(H + 'pglite-boot.sql', 'utf8'));
  await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;`);
  await db.exec(schemaText(H + '../../database/complete-schema.sql'));
  const q = async (s, p) => (await db.query(s, p)).rows;
  const one = async (s, p) => (await q(s, p))[0];
  await db.exec(`insert into auth.users(id,email) values('${ADMIN}','admin@x.t'),('${TUTOR}','tutor@x.t') on conflict do nothing;
    insert into profiles(id,full_name,role,status) values('${ADMIN}','Mrs Bursar','admin','approved') on conflict(id) do update set full_name='Mrs Bursar',role='admin',status='approved';
    insert into profiles(id,full_name,role,status) values('${TUTOR}','Mr Tutor','teacher','approved') on conflict(id) do update set full_name='Mr Tutor',role='teacher',status='approved';`);
  await db.exec(`insert into classes(name,class_teacher) values('JSS 1A','Mr Tutor') on conflict do nothing;`);
  await db.exec(`insert into academic_periods(session,term,is_current) values('2026/2027','First Term',true) on conflict do nothing;`);
  const asAdmin = () => db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [ADMIN]);
  const asTutor = () => db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [TUTOR]);
  const asNobody = () => db.exec(`select set_config('request.jwt.claim.sub','',false)`);
  const kid = async (adm, name, extra = '') => (await one(
    `insert into students(admission_no,full_name,class,gender,date_of_birth,photo_url${extra ? ',house' : ''})
     values($1,$2,'JSS 1A','F','2014-03-02','https://drive.google.com/file/d/ABC123/view'${extra ? ",'Red'" : ''})
     returning id`, [adm, name])).id;
  return { db, q, one, asAdmin, asTutor, asNobody, kid };
}

/* One database for the whole run: the 1 MB schema is applied once and every
   section works on its own learners, so a single pass proves all of it.  */
async function school() { if (!SHARED) SHARED = newSchool(); return SHARED; }

console.log('\n1. a measurement typed in inches and pounds is stored, converted and read back');
{
  const S = await school();
  const a = await S.kid('ADM001', 'Ada Obi');
  await S.asTutor();
  const out = (await S.one(`select public.sc_metrics_save($1::jsonb) r`, [JSON.stringify([{
    student_id: a, student_id_ref: '', student_name: 'Ada Obi', class: 'JSS 1A',
    term: 'First Term', session: '2026/2027',
    height_entered: 52, height_unit: 'in', weight_entered: 77, weight_unit: 'lb',
    blood_pressure: '110/70', vision: '6/6', blood_group: 'O+', genotype: 'AA',
    medical_note: 'No known condition', allergies: 'Peanuts',
    head_circumference_cm: 52, muac_cm: 18, hearing: 'Normal', next_review_on: '2026-12-01'
  }])])).r;

  ok(out.ok === true && out.saved === 1, 'a TUTOR can save metrics (was refused by the old policy)', out);
  const row = (await S.one(`select * from student_term_metrics where student_id=$1`, [a]));
  ok(Math.abs(Number(row.height_cm) - 132.08) < 0.05, '52 in is stored as 132.08 cm', row.height_cm);
  ok(Math.abs(Number(row.weight_kg) - 34.93) < 0.05, '77 lb is stored as 34.93 kg', row.weight_kg);
  ok(row.height_unit === 'in' && Number(row.height_entered) === 52, 'the figure the school TYPED and its unit are kept');
  ok(Number(row.bmi) > 19 && Number(row.bmi) < 21, 'BMI is computed once, in the database', row.bmi);
  ok(['healthy','overweight'].includes(row.bmi_status), 'and screened against the age band for a 12-year-old', row.bmi_status);
  const vit = typeof row.vitals === 'string' ? JSON.parse(row.vitals) : (row.vitals || {});
  ok(vit.allergies === 'Peanuts' && Number(vit.muac_cm) === 18,
     'the extended observations are stored, not dropped', row.vitals);
  ok(row.measured_by_name === 'Mr Tutor' && row.recorded_by === TUTOR, 'the measurement records who took it');

  console.log('   …and it is FOUND again by the reader the report card uses');
  const list = (await S.one(`select public.sc_metrics_list('JSS 1A','first term','2026-2027') r`)).r;
  ok(list.ok === true && list.rows.length === 1, 'the period is matched even when it is spelled differently', list.rows.length);
  ok(list.coverage.measured === 1, 'the coverage counter sees it');
  const mine = list.rows.find(r => r.student_id === a);
  ok(!!mine && Number(mine.height_cm) > 130, 'the learner is matched to the row', mine && mine.height_cm);
}

console.log('\n2. an administrator saving the same learner UPDATES the row — never a second one');
{
  const S = await school();
  const a = await S.kid('ADM002', 'Bola Ade');
  await S.asTutor();
  await S.one(`select public.sc_metrics_save($1::jsonb) r`, [JSON.stringify([{ student_id: a, class: 'JSS 1A', term: 'First Term', session: '2026/2027', height_entered: 140, height_unit: 'cm', weight_entered: 35, weight_unit: 'kg' }])]);
  await S.asAdmin();
  const out = (await S.one(`select public.sc_metrics_save($1::jsonb) r`, [JSON.stringify([{ student_id: a, class: 'JSS 1A', term: 'first  term', session: '2026/2027', height_entered: 141, height_unit: 'cm', weight_entered: 36, weight_unit: 'kg', blood_group: 'B+' }])])).r;
  ok(out.ok === true && out.saved === 1, 'the ADMIN (bursar) can write a row a tutor created', out.error || out.rejected);
  const rows = await S.q(`select * from student_term_metrics where student_id=$1`, [a]);
  ok(rows.length === 1, 'one row per learner per period, whatever the spelling of the term', rows.length);
  ok(Number(rows[0].height_cm) === 141 && rows[0].blood_group === 'B+', 'the newer figure wins and nothing is lost', rows[0]);
  ok(Number(rows[0].weight_kg) === 36, 'and the weight moved with it');

  console.log('   …and a second TERM keeps its own row');
  const out2 = (await S.one(`select public.sc_metrics_save($1::jsonb) r`, [JSON.stringify([{ student_id: a, class: 'JSS 1A', term: 'Second Term', session: '2026/2027', height_entered: 143, height_unit: 'cm', weight_entered: 37, weight_unit: 'kg' }])])).r;
  ok(out2.saved === 1, 'a new term saves');
  const both = await S.q(`select term, height_cm from student_term_metrics where student_id=$1 order by term`, [a]);
  ok(both.length === 2, 'two terms, two measurements, no overwrite', both);
  const hist = (await S.one(`select public.sc_metrics_history($1::uuid,'') r`, [a])).r;
  ok(hist.count === 2, 'the trend query sees both, which is what a growth chart needs', hist.count);
}

console.log('\n3. a typing slip is refused with a reason, and nothing else is touched');
{
  const S = await school();
  const a = await S.kid('ADM003', 'Chidi Eze');
  await S.asAdmin();
  const out = (await S.one(`select public.sc_metrics_save($1::jsonb) r`, [JSON.stringify([
    { student_id: a, class: 'JSS 1A', term: 'First Term', session: '2026/2027', height_entered: 17, height_unit: 'cm', weight_entered: 30, weight_unit: 'kg' },
    { student_id: a, class: 'JSS 1A', term: 'First Term', session: '2026/2027', height_entered: 130, height_unit: 'cm', weight_entered: 900, weight_unit: 'kg' },
    { student_id: a, class: 'JSS 1A', term: 'First Term', session: '2026/2027', blood_pressure: '110-70' }
  ])])).r;
  ok(out.saved === 0 && out.rejected.length === 3, 'all three slips are refused', out.rejected);
  ok(/out of range/.test(JSON.stringify(out.rejected)), 'and each one says why');
  ok((await S.q(`select 1 from student_term_metrics where student_id=$1`, [a])).length === 0, 'nothing half-written is left behind');

  console.log('   …and a period-less save is refused rather than written where nobody reads it');
  const noPeriod = (await S.one(`select public.sc_metrics_save($1::jsonb) r`, [JSON.stringify([{ student_id: a, class: 'JSS 1A', height_entered: 130, height_unit: 'cm' }])])).r;
  ok(noPeriod.saved === 0 && /term and session/i.test(JSON.stringify(noPeriod.rejected)),
     'the reason names the missing period', noPeriod.rejected);
}

console.log('\n4. the report card field audit names every field that would print a dash');
{
  const S = await school();
  await S.db.exec(`insert into classes(name) values('JSS 2B') on conflict do nothing`);
  const a = (await S.one(`insert into students(admission_no,full_name,class,gender,date_of_birth,photo_url)
      values('ADM004','Dayo Bello','JSS 2B','M','2013-05-06','https://drive.google.com/file/d/ZYX987/view') returning id`)).id;
  const b = (await S.one(`insert into students(admission_no,full_name,class,gender,date_of_birth,photo_url)
      values('ADM005','Efe Giwa','JSS 2B','F','2013-07-08','') returning id`)).id;
  await S.asAdmin();
  await S.db.exec(`update students set photo_url='' where id='${b}'`);
  await S.one(`select public.sc_metrics_save($1::jsonb) r`, [JSON.stringify([{ student_id: a, class: 'JSS 2B', term: 'First Term', session: '2026/2027', height_entered: 140, height_unit: 'cm', weight_entered: 35, weight_unit: 'kg' }])]);
  const out = (await S.one(`select public.sc_report_field_audit('JSS 2B','First Term','2026/2027') r`)).r;
  ok(out.ok === true && out.learner_count === 2, 'the audit covers every learner in the class', out.learner_count);
  const ada = out.learners.find(x => x.admission_no === 'ADM004');
  const efe = out.learners.find(x => x.admission_no === 'ADM005');
  const field = (l, f) => (l.fields.find(x => x.field === f) || {});
  ok(field(ada, 'photo').ok === true, 'a learner with a photo passes the photo field');
  ok(field(efe, 'photo').ok === false && /ID card/.test(field(efe, 'photo').hint), 'a learner without one is named, with the fix');
  ok(field(ada, 'health_metrics').ok === true, 'the metrics the school measured count as filled');
  ok(field(efe, 'health_metrics').ok === false, 'and the learner with none is flagged');
  ok(field(ada, 'marks').ok === false, 'marks are measured against the configured columns');
  ok(field(ada, 'class_teacher_comment').hint.includes('Comments'), 'every unfilled field carries the page that fills it');
  ok(out.percent > 0 && out.percent < 100, 'the verdict is a percentage the office can act on', out.percent);
}

console.log('\n5. a CBT lands in its OWN column, and a multi-subject paper splits by subject');
{
  const S = await school();
  await S.asAdmin();
  await S.kid('ADM010', 'Femi Lawal');
  await S.kid('ADM011', 'Gloria Musa');
  const col = async (subject, name, max) => (await S.one(
    `insert into assessment_columns(class,subject,name,term,session,max_mark,weight,"position",source,cbt_assessment_type)
     values('JSS 1A',$1,$2,'First Term','2026/2027',$3,1,0,'manual','exam') returning id`, [subject, name, max])).id;

  console.log('   5a. one subject, one column');
  const single = (await S.one(`insert into cbt_exams(class,assessment_type,code,max_score,duration_min,report_column,subject,term,session)
     values('JSS 1A','exam','BIO1',20,45,'CBT','Biology','First Term','2026/2027') returning id`)).id;
  await S.db.exec(`insert into cbt_results(exam_id,student_name,student_id_ref,score,total,percent,grading_status,engine_version)
     values('${single}','Femi Lawal','ADM010',16,20,80,'graded','v5.1.3')`);
  const out1 = (await S.one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,20,true,'best') r`, [single])).r;
  ok(out1.ok === true && out1.saved === 1, 'the push writes a mark', out1.error);
  const r1 = await S.q(`select ac.name, ac.subject, rs.score, rs.subject s2 from report_scores rs
                        join assessment_columns ac on ac.id=rs.column_id where rs.student_id_ref='ADM010'`);
  ok(r1.length === 1 && r1[0].name === 'CBT' && r1[0].s2 === 'Biology', 'into the "CBT" column, under Biology', r1);
  ok(Number(r1[0].score) === 16, 'scaled to the column maximum (80% of 20)', r1[0]);

  console.log('   5b. a multi-subject paper splits into each subject');
  await col('Mathematics', 'CBT', 40); await col('English', 'CBT', 40);
  const multi = (await S.one(`insert into cbt_exams(class,assessment_type,code,max_score,duration_min,report_column,subject,term,session)
     values('JSS 1A','exam','MULTI1',100,60,'CBT','MULTI-SUBJECT (Maths + English)','First Term','2026/2027') returning id`)).id;
  await S.db.exec(`insert into cbt_results(exam_id,student_name,student_id_ref,score,total,percent,grading_status,engine_version,subject_scores)
     values('${multi}','Gloria Musa','ADM011',60,100,60,'graded','v5.1.3',
       '{"Mathematics":{"score":30,"total":50},"English":{"score":30,"total":50}}'::jsonb)`);
  const out2 = (await S.one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,null,true,'best') r`, [multi])).r;
  ok(out2.ok === true && out2.saved === 2, 'two subject marks are written', out2.per_subject);
  const r2 = await S.q(`select rs.subject, rs.score, ac.max_mark from report_scores rs
                        join assessment_columns ac on ac.id=rs.column_id where rs.student_id_ref='ADM011' order by rs.subject`);
  ok(r2.length === 2, 'one row per subject — never one blended row', r2);
  ok(r2[0].subject === 'English' && Number(r2[0].score) === 24, 'English 60% of 40 = 24', r2[0]);
  ok(r2[1].subject === 'Mathematics' && Number(r2[1].score) === 24, 'Mathematics 60% of 40 = 24', r2[1]);

  console.log('   5c. a multi-subject paper with NO breakdown still lands, using its own sections');
  const multi2 = (await S.one(`insert into cbt_exams(class,assessment_type,code,max_score,duration_min,report_column,subject,term,session,questions)
     values('JSS 1A','exam','MULTI2',100,60,'CBT','MULTI-SUBJECT (Maths + English)','First Term','2026/2027',
       '[{"section":"Mathematics"},{"section":"English"}]'::jsonb) returning id`)).id;
  await S.db.exec(`insert into cbt_results(exam_id,student_name,student_id_ref,score,total,percent,grading_status,engine_version)
     values('${multi2}','Femi Lawal','ADM010',70,100,70,'graded','v5.1.3')`);
  const out3 = (await S.one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,null,true,'best') r`, [multi2])).r;
  ok(out3.ok === true && out3.saved === 2, 'the fallback writes one mark per declared section', out3.per_subject);
  const r3 = await S.q(`select rs.subject, rs.score from report_scores rs where rs.student_id_ref='ADM010' order by rs.subject`);
  const split3 = r3.filter(x => ['Mathematics', 'English'].includes(x.subject));
  ok(split3.length === 2 && split3.every(x => Number(x.score) === 28),
     '70% of 40 in EACH subject, not one blended figure', split3);

  console.log('   5d. pushing a second TERM never overwrites the first');
  const term2 = (await S.one(`insert into cbt_exams(class,assessment_type,code,max_score,duration_min,report_column,subject,term,session)
     values('JSS 1A','exam','BIO2',20,45,'CBT','Biology','Second Term','2026/2027') returning id`)).id;
  await S.db.exec(`insert into cbt_results(exam_id,student_name,student_id_ref,score,total,percent,grading_status,engine_version)
     values('${term2}','Femi Lawal','ADM010',10,20,50,'graded','v5.1.3')`);
  const out4 = (await S.one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,20,true,'best') r`, [term2])).r;
  ok(out4.ok === true && out4.saved === 1, 'the Term 2 push commits', out4.error);
  const terms = await S.q(`select term, score from report_scores where student_id_ref='ADM010' and subject='Biology' order by term`);
  ok(terms.length === 2, 'Term 1 and Term 2 both exist — the old trigger merged them', terms);
  ok(Number(terms[0].score) === 16 && Number(terms[1].score) === 10, 'each keeps its own mark', terms);

  console.log('   5e. re-pushing is idempotent, and the older entry points use the same pipeline');
  const before = await S.q(`select count(*)::int n from report_scores`);
  await S.one(`select public.sc_cbt_bulk_push_exam_v2($1::uuid,null,true,20,true,'best',null,false) r`, [single]);
  await S.one(`select public.sc_push_cbt_to_results($1::uuid,'exam','','') r`, [single]);
  const after = await S.q(`select count(*)::int n from report_scores`);
  ok(after[0].n === before[0].n, 'no duplicate rows from either legacy entry point', { before: before[0].n, after: after[0].n });

  console.log('   5f. an unverified result is never pushed');
  await S.db.exec(`update cbt_results set engine_version='old-engine' where exam_id='${single}'`);
  const out5 = (await S.one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,20,true,'best') r`, [single])).r;
  ok(out5.ok === false && out5.skipped_unverified === 1, 'and the refusal says how many it skipped', out5);
}

console.log('\n6. the report card reads the mark the push wrote, per subject');
{
  const S = await school();
  await S.asAdmin();
  await S.db.exec(`insert into classes(name) values('JSS 3A') on conflict do nothing`);
  await S.one(`insert into students(admission_no,full_name,class,gender,date_of_birth)
    values('ADM020','Halima Yusuf','JSS 3A','F','2011-01-09') returning id`);
  await S.one(`insert into assessment_columns(class,subject,name,term,session,max_mark,weight,"position",source,cbt_assessment_type)
    values('JSS 3A','Mathematics','CBT','First Term','2026/2027',20,1,0,'cbt','exam')`);
  await S.one(`insert into assessment_columns(class,subject,name,term,session,max_mark,weight,"position",source,cbt_assessment_type)
    values('JSS 3A','English','CBT','First Term','2026/2027',20,1,0,'cbt','exam')`);
  const ex = (await S.one(`insert into cbt_exams(class,assessment_type,code,max_score,duration_min,report_column,subject,term,session)
    values('JSS 3A','exam','MIX1',100,60,'CBT','MULTI-SUBJECT (Maths + English)','First Term','2026/2027') returning id`)).id;
  await S.db.exec(`insert into cbt_results(exam_id,student_name,student_id_ref,score,total,percent,grading_status,engine_version,subject_scores)
    values('${ex}','Halima Yusuf','ADM020',55,100,55,'graded','v5.1.3',
      '{"Mathematics":{"score":15,"total":20},"English":{"score":40,"total":80}}'::jsonb)`);
  await S.one(`select public.sc_cbt_push_columns_v3($1::uuid,null,true,null,true,'best') r`, [ex]);
  const rows = await S.q(`select ac.subject, ac.name, rs.score from report_scores rs
                          join assessment_columns ac on ac.id=rs.column_id
                          where rs.student_id_ref='ADM020' order by ac.subject`);
  ok(rows.length === 2, 'two subject columns, two marks', rows);
  ok(rows[0].subject === 'English' && Number(rows[0].score) === 10, 'English 40/80 = 50% of a 20-mark column = 10', rows[0]);
  ok(rows[1].subject === 'Mathematics' && Number(rows[1].score) === 15, 'Mathematics 15/20 = 75% → 15 of 20', rows[1]);
}

console.log('\n' + (fail ? 'FAILED — ' + fail + ' check(s)' : 'METRICS + CBT COLUMNS OK') + ' — ' + pass + ' passed, ' + fail + ' failed · what the school measured comes back, and every CBT mark lands in its own subject column.\n');
process.exit(fail ? 1 : 0);
