#!/usr/bin/env python3
"""V12.91 — REPORT CARDS: PHOTO, HEALTH METRICS, EVERY FIELD, AND THE CBT COLUMN.

Database half of the round. Written compactly on purpose: the shipped schema has
to stay inside Supabase's 1 MB SQL Editor cap, and commentary is dropped from the
shipped build anyway, so the code here carries the explanation and the release
note carries the story.

  1/4. `sc_report_field_audit()` measures, per learner and per field, whether the
       sheet will print something or a dash — and names the page that fills it.

  3.   HEALTH METRICS. Three faults: the write policy locked out every
       administrator (it demanded `recorded_by = me` AND a teaching link); a row
       saved for a learner with no student_id could not be matched back; and the
       unit was never stored, so an inch was read as a centimetre. Now: a staff
       write policy, one row per learner per period whatever identity it
       carries, units stored beside the canonical figure, BMI + a growth screen
       computed in SQL, and `sc_metrics_save` reads back what it stored.

  5.   CBT INTO ITS OWN COLUMN. v2 resolved ONE column for the whole paper, so a
       multi-subject paper wrote every subject into one column and a paper with
       an empty breakdown wrote nothing at all. The merge trigger also matched
       marks without term/session, so a Term 2 push overwrote Term 1.
       `sc_cbt_push_columns_v3` splits by subject, creates one column per
       subject, falls back to the sections the paper declares, and merges
       term-correctly. Every older entry point now delegates to it.

Run: python3 tools/patch-v1291-schema.py
"""
import sys

RAW = '/home/user/work/schema/complete-schema.raw.sql'
MARK = 'V12.91 — REPORT CARDS'
src = open(RAW, encoding='utf-8').read()
if MARK in src:
    sys.exit('already patched — restore the raw first')

SQL = r"""
-- V12.91 — REPORT CARDS: PHOTO, HEALTH METRICS, EVERY FIELD, CBT COLUMN.
-- "First Term" / "first term" / "1st Term" are one period, in SQL as in the browser.
create or replace function public.sc_period_norm(p text)
returns text language sql immutable parallel safe as $$
select case
         when k like '1%' or k like 'first%'  then 'first'
         when k like '2%' or k like 'second%' then 'second'
         when k like '3%' or k like 'third%'  then 'third'
         when k like '4%' or k like 'fourth%' then 'fourth'
         else k end
from (select regexp_replace(lower(btrim(coalesce(p,''))), '[^a-z0-9]+', '', 'g') k) s
$$;
revoke all on function public.sc_period_norm(text) from public, anon;
grant execute on function public.sc_period_norm(text) to authenticated, anon;

-- Health metrics: units beside the canonical figure; extended observations in
-- one jsonb so the row stays narrow and every extra field is still stored.
alter table public.student_term_metrics add column if not exists height_unit text not null default 'cm';
alter table public.student_term_metrics add column if not exists weight_unit text not null default 'kg';
alter table public.student_term_metrics add column if not exists height_entered numeric(10,3);
alter table public.student_term_metrics add column if not exists weight_entered numeric(10,3);
alter table public.student_term_metrics add column if not exists bmi numeric(6,2);
alter table public.student_term_metrics add column if not exists bmi_status text not null default '';
alter table public.student_term_metrics add column if not exists growth_flag text not null default '';
alter table public.student_term_metrics add column if not exists next_review_on date;
alter table public.student_term_metrics add column if not exists measured_by_name text not null default '';
alter table public.student_term_metrics add column if not exists measured_by_role text not null default '';
alter table public.student_term_metrics add column if not exists source text not null default 'manual';
alter table public.student_term_metrics add column if not exists vitals jsonb not null default '{}'::jsonb;
create unique index if not exists student_term_metrics_period_uq
  on public.student_term_metrics (student_id, public.sc_period_norm(term), public.sc_period_norm(session))
  where student_id is not null;
create index if not exists student_term_metrics_period_idx
  on public.student_term_metrics (public.sc_period_norm(term), public.sc_period_norm(session), student_id_ref);
-- the write policy locked out administrators and bursars; staff write, period.
drop policy if exists metrics_teacher_write on public.student_term_metrics;
drop policy if exists metrics_staff_write on public.student_term_metrics;
create policy metrics_staff_write on public.student_term_metrics for all
  using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));

create or replace function public.sc_metrics_bmi(p_h numeric, p_w numeric)
returns numeric language sql immutable parallel safe as $$
select case when coalesce(p_h,0)>0 and coalesce(p_w,0)>0
  then round((p_w/((p_h/100.0)*(p_h/100.0)))::numeric,2) else null end $$;
create or replace function public.sc_height_to_cm(p numeric, u text)
returns numeric language sql immutable parallel safe as $$
select case lower(btrim(coalesce(u,'cm'))) when 'm' then p*100 when 'mm' then p/10
  when 'in' then p*2.54 when 'ft' then p*30.48 when 'ftin' then p*30.48 else p end $$;
create or replace function public.sc_weight_to_kg(p numeric, u text)
returns numeric language sql immutable parallel safe as $$
select case lower(btrim(coalesce(u,'kg'))) when 'g' then p/1000 when 'lb' then p*0.45359237
  when 'lbs' then p*0.45359237 when 'st' then p*6.35029318 else p end $$;
-- a screening aid for the school nurse, never a diagnosis
create or replace function public.sc_metrics_screen(p_h numeric, p_w numeric, p_age numeric)
returns jsonb language sql immutable parallel safe as $$
with b as (select public.sc_metrics_bmi(p_h,p_w) b, coalesce(p_age,0) a)
select jsonb_build_object('bmi',(select b from b),'bmi_status',case
  when (select b from b) is null then '' when (select a from b)<5 then 'not-screened'
  when (select b from b)<14 then 'underweight' when (select b from b)<19 then 'healthy'
  when (select b from b)<23 then 'overweight' else 'obese' end,'growth_flag',case
  when coalesce(p_h,0)<=0 or coalesce(p_w,0)<=0 then 'incomplete'
  when (select b from b)<13 or (select b from b)>=27 then 'screen-now' else 'ok' end)
$$;

-- ONE ATOMIC SAVER THAT READS BACK WHAT IT STORED.
create or replace function public.sc_metrics_save(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); mn text:=''; mrole text:=''; arr jsonb; item jsonb;
  saved int:=0; rejected jsonb:='[]'::jsonb; ors jsonb:='[]'::jsonb;
  rec public.student_term_metrics%rowtype; sid uuid; rf text; nm text; cl text;
  vt text; vs text; hu text; wu text; hi numeric; wi numeric;
  hc numeric; wk numeric; bp text; pb text; age numeric; scr jsonb; vd date; ex jsonb; vk text;
begin
  if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
  if not public.is_staff(me) then
    return jsonb_build_object('ok',false,'error','Staff only.'); end if;
  select coalesce(nullif(btrim(full_name),''),'Staff'),coalesce(role,'') into mn,mrole
    from public.profiles where id=me;
  arr := case when jsonb_typeof(coalesce(p_rows,'[]'::jsonb))='array' then p_rows
              when p_rows is null then '[]'::jsonb else jsonb_build_array(p_rows) end;
  for item in select * from jsonb_array_elements(arr) loop
    sid:=nullif(btrim(coalesce(item->>'student_id','')),'')::uuid;
    rf:=btrim(coalesce(item->>'student_id_ref','')); nm:=btrim(coalesce(item->>'student_name',''));
    cl:=btrim(coalesce(item->>'class','')); vt:=btrim(coalesce(item->>'term',''));
    vs:=btrim(coalesce(item->>'session',''));
    if sid is null and rf<>'' then
      select id,coalesce(admission_no,''),coalesce(full_name,''),coalesce(class,'') into sid,rf,nm,cl
        from public.students where regexp_replace(upper(coalesce(admission_no,'')),'[^A-Z0-9]','','g')
             =regexp_replace(upper(rf),'[^A-Z0-9]','','g') limit 1;
    elsif sid is null and nm<>'' then
      select id,coalesce(admission_no,''),coalesce(full_name,''),coalesce(class,'') into sid,rf,nm,cl
        from public.students where lower(btrim(full_name))=lower(nm)
         and (cl='' or regexp_replace(lower(coalesce(class,'')),'[^a-z0-9]','','g')
              =regexp_replace(lower(cl),'[^a-z0-9]','','g')) limit 1;
    end if;
    if vt='' or vs='' then
      rejected:=rejected||jsonb_build_object('student',coalesce(nullif(nm,''),rf,'(unnamed)'),
        'reason','Term and session are required — choose the period.'); continue; end if;
    if coalesce(sid::text,'')='' then
      rejected:=rejected||jsonb_build_object('student',coalesce(nullif(nm,''),rf,'(unnamed)'),
        'reason','This learner is not on the register, so the measurement cannot be attached.'); continue; end if;
    hu:=lower(btrim(coalesce(nullif(item->>'height_unit',''),'cm')));
    wu:=lower(btrim(coalesce(nullif(item->>'weight_unit',''),'kg')));
    hi:=nullif(btrim(coalesce(item->>'height_entered',item->>'height_cm','')),'')::numeric;
    wi:=nullif(btrim(coalesce(item->>'weight_entered',item->>'weight_kg','')),'')::numeric;
    hc:=public.sc_height_to_cm(hi,hu); wk:=public.sc_weight_to_kg(wi,wu);
    bp:=btrim(coalesce(item->>'blood_pressure','')); pb:='';
    if hc is not null and (hc<30 or hc>260) then pb:=pb||'height out of range (30-260 cm); '; end if;
    if wk is not null and (wk<1 or wk>300) then pb:=pb||'weight out of range (1-300 kg); '; end if;
    if bp<>'' and bp!~'^\d{2,3}\s*/\s*\d{2,3}$' then pb:=pb||'blood pressure should look like 110/70; '; end if;
    if pb<>'' then rejected:=rejected||jsonb_build_object('student',nm,'reason',pb); continue; end if;
    ex := coalesce(item->'vitals', item->'extended', '{}'::jsonb);
    if jsonb_typeof(ex) <> 'object' then ex := '{}'::jsonb; end if;
    foreach vk in array array['head_circumference_cm','muac_cm','hearing','dental',
                                'allergies','disability','immunization','nutrition_note'] loop
      if nullif(btrim(coalesce(item->>vk,'')),'') is not null then
        ex := ex || jsonb_build_object(vk, item->>vk);
      end if;
    end loop;
    if hc is null and wk is null and bp='' and btrim(coalesce(item->>'vision',''))=''
       and btrim(coalesce(item->>'blood_group',''))='' and btrim(coalesce(item->>'genotype',''))=''
       and btrim(coalesce(item->>'medical_note',''))='' and ex='{}'::jsonb then continue; end if;
    select coalesce(extract(year from age(current_date,date_of_birth)),0) into age
      from public.students where id=sid;
    scr:=public.sc_metrics_screen(hc,wk,age);
    vd:=coalesce(nullif(btrim(coalesce(item->>'measured_on','')),'')::date,current_date);
    select * into rec from public.student_term_metrics m where m.student_id=sid
       and public.sc_period_norm(m.term)=public.sc_period_norm(vt)
       and public.sc_period_norm(m.session)=public.sc_period_norm(vs)
     order by m.updated_at desc nulls last limit 1;
    if not found then
      select * into rec from public.student_term_metrics m where m.student_id is null
         and regexp_replace(upper(coalesce(m.student_id_ref,'')),'[^A-Z0-9]','','g')
             =regexp_replace(upper(rf),'[^A-Z0-9]','','g')
         and public.sc_period_norm(m.term)=public.sc_period_norm(vt)
         and public.sc_period_norm(m.session)=public.sc_period_norm(vs)
       order by m.updated_at desc nulls last limit 1;
    end if;
    if rec.id is not null then
      update public.student_term_metrics set
        student_id=sid, student_id_ref=coalesce(nullif(rf,''),rec.student_id_ref),
        student_name=coalesce(nullif(nm,''),rec.student_name), class=coalesce(nullif(cl,''),rec.class),
        term=coalesce(nullif(vt,''),rec.term), session=coalesce(nullif(vs,''),rec.session),
        height_cm=coalesce(hc,rec.height_cm), weight_kg=coalesce(wk,rec.weight_kg),
        height_entered=coalesce(hi,rec.height_entered), weight_entered=coalesce(wi,rec.weight_entered),
        height_unit=hu, weight_unit=wu,
        bmi=coalesce((scr->>'bmi')::numeric,rec.bmi),
        bmi_status=coalesce(nullif(scr->>'bmi_status',''),rec.bmi_status),
        growth_flag=coalesce(nullif(scr->>'growth_flag',''),rec.growth_flag),
        blood_pressure=coalesce(nullif(bp,''),rec.blood_pressure),
        vision=coalesce(nullif(btrim(coalesce(item->>'vision','')),''),rec.vision),
        blood_group=coalesce(nullif(btrim(coalesce(item->>'blood_group','')),''),rec.blood_group),
        genotype=coalesce(nullif(btrim(coalesce(item->>'genotype','')),''),rec.genotype),
        medical_note=coalesce(nullif(btrim(coalesce(item->>'medical_note','')),''),rec.medical_note),
        vitals=coalesce(rec.vitals,'{}'::jsonb)||ex, measured_on=vd,
        next_review_on=coalesce(nullif(btrim(coalesce(item->>'next_review_on','')),'')::date,rec.next_review_on),
        recorded_by=me, measured_by_name=mn, measured_by_role=mrole,
        source=coalesce(nullif(btrim(coalesce(item->>'source','')),''),rec.source), updated_at=now()
      where id=rec.id returning * into rec;
    else
      insert into public.student_term_metrics(student_id,student_id_ref,student_name,class,term,session,
        height_cm,weight_kg,height_unit,weight_unit,height_entered,weight_entered,bmi,bmi_status,growth_flag,
        blood_pressure,vision,blood_group,genotype,medical_note,vitals,measured_on,next_review_on,
        recorded_by,measured_by_name,measured_by_role,source)
      values(sid,coalesce(rf,''),coalesce(nm,''),coalesce(cl,''),vt,vs,hc,wk,hu,wu,
        hi,wi,(scr->>'bmi')::numeric,coalesce(scr->>'bmi_status',''),coalesce(scr->>'growth_flag',''),
        bp,btrim(coalesce(item->>'vision','')),btrim(coalesce(item->>'blood_group','')),
        btrim(coalesce(item->>'genotype','')),btrim(coalesce(item->>'medical_note','')),ex,vd,
        nullif(btrim(coalesce(item->>'next_review_on','')),'')::date,me,mn,mrole,
        coalesce(nullif(btrim(coalesce(item->>'source','')),''),'manual'))
      returning * into rec;
    end if;
    saved:=saved+1;
    ors:=ors||jsonb_build_object('id',rec.id,'student_id',rec.student_id,'student_name',rec.student_name,
      'student_id_ref',rec.student_id_ref,'class',rec.class,'term',rec.term,'session',rec.session,
      'height_cm',rec.height_cm,'weight_kg',rec.weight_kg,'height_unit',rec.height_unit,'weight_unit',rec.weight_unit,
      'height_entered',rec.height_entered,'weight_entered',rec.weight_entered,'bmi',rec.bmi,
      'bmi_status',rec.bmi_status,'growth_flag',rec.growth_flag,'blood_pressure',rec.blood_pressure,
      'vision',rec.vision,'blood_group',rec.blood_group,'genotype',rec.genotype,'measured_on',rec.measured_on,
      'vitals',rec.vitals);
  end loop;
  return jsonb_build_object('ok',true,'saved',saved,'attempted',jsonb_array_length(arr),
    'rows',ors,'rejected',rejected,
    'note',case when saved>0 then 'Stored and read back. The report card prints these figures.' else 'Nothing was stored.' end);
exception when others then return jsonb_build_object('ok',false,'error',sqlerrm,'sqlstate',sqlstate);
end $$;
revoke all on function public.sc_metrics_save(jsonb) from public, anon;
grant execute on function public.sc_metrics_save(jsonb) to authenticated;

create or replace function public.sc_metrics_list(p_class text default '', p_term text default '', p_session text default '')
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare rows jsonb:='[]'::jsonb;
begin
  select coalesce(jsonb_agg(to_jsonb(m) order by m.student_name),'[]'::jsonb) into rows
  from public.student_term_metrics m
  where (coalesce(btrim(p_class),'')='' or public.sc_period_norm(m.class)=public.sc_period_norm(p_class))
    and (coalesce(btrim(p_term),'')='' or public.sc_period_norm(m.term)=public.sc_period_norm(p_term))
    and (coalesce(btrim(p_session),'')='' or public.sc_period_norm(m.session)=public.sc_period_norm(p_session));
  return jsonb_build_object('ok',true,'rows',rows,'coverage',jsonb_build_object(
    'rows',jsonb_array_length(rows),
    'measured',(select count(*) from jsonb_array_elements(rows) e
                where coalesce((e->>'height_cm')::numeric,0)>0 or coalesce((e->>'weight_kg')::numeric,0)>0),
    'screen_now',(select count(*) from jsonb_array_elements(rows) e where e->>'growth_flag'='screen-now'),
    'incomplete',(select count(*) from jsonb_array_elements(rows) e where e->>'growth_flag'='incomplete')));
end $$;
revoke all on function public.sc_metrics_list(text,text,text) from public, anon;
grant execute on function public.sc_metrics_list(text,text,text) to authenticated;

create or replace function public.sc_metrics_history(p_student_id uuid default null, p_ref text default '')
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare rows jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('term',m.term,'session',m.session,'measured_on',m.measured_on,
      'height_cm',m.height_cm,'weight_kg',m.weight_kg,'bmi',m.bmi,'bmi_status',m.bmi_status,
      'growth_flag',m.growth_flag) order by m.measured_on nulls last),'[]'::jsonb) into rows
  from public.student_term_metrics m
  where (p_student_id is not null and m.student_id=p_student_id)
     or (coalesce(btrim(p_ref),'')<>'' and regexp_replace(upper(coalesce(m.student_id_ref,'')),'[^A-Z0-9]','','g')
         =regexp_replace(upper(btrim(p_ref)),'[^A-Z0-9]','','g'));
  return jsonb_build_object('ok',true,'rows',rows,'count',jsonb_array_length(rows));
end $$;
revoke all on function public.sc_metrics_history(uuid,text) from public, anon;
grant execute on function public.sc_metrics_history(uuid,text) to authenticated;

-- A CBT mark merges only inside its own term and session.
create or replace function public.sc_trg_report_score_upsert() returns trigger
language plpgsql security definer set search_path=public as $$
declare tgt uuid;
begin
  select id into tgt from public.report_scores
  where column_id=new.column_id
    and lower(btrim(student_id_ref))=lower(btrim(new.student_id_ref))
    and lower(btrim(subject))=lower(btrim(new.subject))
    and public.sc_period_norm(term)=public.sc_period_norm(new.term)
    and public.sc_period_norm(session)=public.sc_period_norm(new.session) limit 1;
  if tgt is null then return new; end if;
  update public.report_scores set score=new.score, student_name=new.student_name,
    student_id=coalesce(new.student_id,report_scores.student_id), class=new.class,
    term=new.term, session=new.session, source=new.source, updated_by=new.updated_by, updated_at=now()
  where id=tgt;
  return null;
end $$;
drop index if exists public.report_scores_one_row_per_mark;
create unique index if not exists report_scores_one_row_per_mark
  on public.report_scores (column_id, lower(btrim(student_id_ref)), lower(btrim(subject)),
                           public.sc_period_norm(term), public.sc_period_norm(session));

-- ONE COLUMN PER SUBJECT, SPLIT OUT OF subject_scores, WITH A REAL FALLBACK.
create or replace function public.sc_cbt_push_columns_v3(
  p_exam_id uuid, p_destination text default null, p_create_missing boolean default true,
  p_max_mark numeric default null, p_verified_only boolean default true,
  p_attempt_policy text default 'best')
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); e public.cbt_exams%rowtype; dest text; parts jsonb:='[]'::jsonb;
  sub text; subj text; cid uuid; cmx numeric; cc int:=0; saved int:=0;
  su int:=0; si int:=0; tt int:=0;
  detail jsonb:='[]'::jsonb; att int:=0; secx text;
begin
  if me is null then return jsonb_build_object('ok',false,'error','Not authenticated'); end if;
  select * into e from public.cbt_exams where id=p_exam_id;
  if not found then return jsonb_build_object('ok',false,'error','CBT exam not found'); end if;
  if not (public.is_admin(me) or public.is_staff(me) or e.teacher_id=me
          or public.teacher_can_manage_subject_class(me,e.subject,e.class)) then
    return jsonb_build_object('ok',false,'error','Not authorized to push this CBT'); end if;
  if public.sc_is_prep_assessment(e.assessment_type) then
    raise exception using errcode='check_violation',
      message='A rehearsal (prep) exam never reaches a report card; use the prep report.';
  end if;
  if coalesce(trim(e.class),'')='' or coalesce(trim(e.term),'')='' or coalesce(trim(e.session),'')='' then
    return jsonb_build_object('ok',false,'error','CBT is missing class, term or session'); end if;
  dest:=coalesce(nullif(btrim(p_destination),''),nullif(btrim(e.report_column),''),'CBT / Online Exam');
  select count(*) into tt from public.cbt_results r where r.exam_id=e.id;
  select count(*) into su from public.cbt_results r where r.exam_id=e.id
    and coalesce(r.grading_status,'graded')='graded' and p_verified_only
    and coalesce(r.engine_version,'') not like 'v5.1%';
  select count(*) into si from public.cbt_results r
    left join public.students st on st.id=r.student_id where r.exam_id=e.id
    and coalesce(r.grading_status,'graded')='graded'
    and nullif(btrim(coalesce(r.student_id_ref,'')),'') is null
    and nullif(btrim(coalesce(st.admission_no,'')),'') is null and r.student_id is null;

  with base as (
    select r.id result_id,r.student_id,
      coalesce(nullif(btrim(r.student_id_ref),''),nullif(btrim(st.admission_no),''),r.student_id::text) student_ref,
      coalesce(nullif(btrim(st.full_name),''),nullif(btrim(r.student_name),''),'Student') student_name,
      coalesce(nullif(btrim(e.class),''),nullif(btrim(r.student_class),''),nullif(btrim(st.class),''),'') class_name,
      coalesce(nullif(btrim(e.subject),''),'CBT') exam_subject,
      case when jsonb_typeof(coalesce(r.subject_scores,'{}'::jsonb))='object' then coalesce(r.subject_scores,'{}'::jsonb) else '{}'::jsonb end subs,
      least(greatest(coalesce(r.percent,case when r.total>0 then (r.score/r.total)*100 else 0 end),0),100) pct,
      r.created_at
    from public.cbt_results r left join public.students st on st.id=r.student_id
    where r.exam_id=e.id and coalesce(r.grading_status,'graded')='graded'
      and (not p_verified_only or coalesce(r.engine_version,'') like 'v5.1%')
  ), exploded as (
    select b.*,btrim(k.key) subject,
      case when jsonb_typeof(k.value)='object' and coalesce(k.value->>'total','')~'^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)$'
                and (k.value->>'total')::numeric>0 then
        least(greatest((case when coalesce(k.value->>'score','')~'^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)$'
            then (k.value->>'score')::numeric else 0 end/(k.value->>'total')::numeric)*100,0),100)
      else null end part_pct
    from base b cross join lateral jsonb_each(b.subs) k where nullif(btrim(k.key),'') is not null
  ), single as (
    select b.*, b.exam_subject subject, null::numeric part_pct from base b
    where b.subs='{}'::jsonb and upper(b.exam_subject) not like 'MULTI-SUBJECT%'
  ), declared as (
    select b.*, btrim(ds.secx) subject, null::numeric part_pct from base b
    cross join lateral unnest(coalesce((select array_agg(distinct btrim(coalesce(q->>'section',q->>'subject')))
      from jsonb_array_elements(case when jsonb_typeof(e.questions)='array' then e.questions else '[]'::jsonb end) q
      where nullif(btrim(coalesce(q->>'section',q->>'subject')),'') is not null),array[]::text[])) as ds(secx)
    where b.subs='{}'::jsonb and upper(b.exam_subject) like 'MULTI-SUBJECT%'
  ), allparts as (
    select result_id,student_id,student_ref,student_name,class_name,subject,coalesce(part_pct,pct) pct,created_at from exploded
    union all select result_id,student_id,student_ref,student_name,class_name,subject,pct,created_at from single
    union all select result_id,student_id,student_ref,student_name,class_name,subject,pct,created_at from declared
  ), ranked as (
    select a.*, row_number() over (partition by a.student_ref, lower(btrim(a.subject))
      order by case when p_attempt_policy='best' then a.pct end desc nulls last,
               case when p_attempt_policy='latest' then a.created_at end desc nulls last,
               a.created_at desc, a.result_id desc) rn
    from allparts a where nullif(btrim(a.student_ref),'') is not null
  )
  select coalesce(jsonb_agg(jsonb_build_object('student_id',student_id,'student_ref',student_ref,
    'student_name',student_name,'class_name',class_name,'subject',subject,'pct',pct,'result_id',result_id)),'[]'::jsonb)
  into parts from ranked where rn=1;

  if jsonb_array_length(parts)=0 then
    return jsonb_build_object('ok',false,'error','No eligible identified result',
      'message','No graded result with a usable student identity.',
      'total_results',tt,'skipped_unverified',su,
      'skipped_unidentified',si); end if;

  for sub in select distinct btrim(p->>'subject') from jsonb_array_elements(parts) p
                      where nullif(btrim(p->>'subject'),'') is not null loop
    subj:=sub;
    select nullif(btrim(s.name),'') into secx from public.subjects s
      where public.sc_period_norm(s.name)=public.sc_period_norm(subj) limit 1;
    if secx is not null then subj:=secx; end if;
    select ac.id,ac.max_mark into cid,cmx from public.assessment_columns ac
     where public.sc_period_norm(ac.class)=public.sc_period_norm(e.class)
       and public.sc_period_norm(ac.term)=public.sc_period_norm(e.term)
       and public.sc_period_norm(ac.session)=public.sc_period_norm(e.session)
       and lower(btrim(ac.name))=lower(btrim(dest))
       and (public.sc_period_norm(ac.subject)=public.sc_period_norm(subj) or ac.subject='*')
     order by (ac.subject='*') asc, ac.created_at asc limit 1;
    if cid is null then
      if not coalesce(p_create_missing,true) then continue; end if;
      insert into public.assessment_columns(class,subject,term,session,name,max_mark,weight,position,source,cbt_assessment_type,created_by)
      values(e.class,subj,e.term,e.session,dest,coalesce(nullif(p_max_mark,0),nullif(e.max_score,0),10),1,
        coalesce((select max(position)+1 from public.assessment_columns
           where public.sc_period_norm(class)=public.sc_period_norm(e.class)
             and public.sc_period_norm(term)=public.sc_period_norm(e.term)
             and public.sc_period_norm(session)=public.sc_period_norm(e.session)),0),
        'cbt',coalesce(nullif(e.assessment_type,''),'exam'),me)
      on conflict (class,subject,term,session,name) do nothing;
      get diagnostics att=row_count; cc:=cc+att;
      select ac.id,ac.max_mark into cid,cmx from public.assessment_columns ac
       where public.sc_period_norm(ac.class)=public.sc_period_norm(e.class)
         and public.sc_period_norm(ac.term)=public.sc_period_norm(e.term)
         and public.sc_period_norm(ac.session)=public.sc_period_norm(e.session)
         and lower(btrim(ac.name))=lower(btrim(dest))
         and (public.sc_period_norm(ac.subject)=public.sc_period_norm(subj) or ac.subject='*')
       order by (ac.subject='*') asc, ac.created_at asc limit 1;
    end if;
    if cid is null then
      detail:=detail||jsonb_build_object('subject',subj,'ok',false,'reason','could not create the destination column');
      continue; end if;
    cmx:=coalesce(nullif(cmx,0),nullif(p_max_mark,0),nullif(e.max_score,0),10);
    with mine as (
      select distinct on (p->>'student_ref') (p->>'student_id')::uuid student_id,
        btrim(p->>'student_ref') student_ref, btrim(p->>'student_name') student_name,
        btrim(p->>'class_name') class_name, (p->>'pct')::numeric pct
      from jsonb_array_elements(parts) p
      where public.sc_period_norm(p->>'subject')=public.sc_period_norm(subj)
      order by p->>'student_ref', (p->>'pct')::numeric desc
    ), up as (
      insert into public.report_scores(column_id,student_id,student_id_ref,student_name,class,subject,term,session,score,source,updated_by,updated_at)
      select cid,m.student_id,m.student_ref,m.student_name,m.class_name,subj,e.term,e.session,
        least(round((m.pct/100.0)*cmx,2),cmx),'cbt:'||e.id::text,me,now()
      from mine m
      on conflict (column_id,student_id_ref,student_name,class,subject,term,session) do update
        set student_id=coalesce(excluded.student_id,report_scores.student_id), score=excluded.score,
            source=excluded.source, updated_by=excluded.updated_by, updated_at=now()
      returning 1)
    select count(*) into att from up;
    saved:=saved+att;
    detail:=detail||jsonb_build_object('subject',subj,'column',dest,'column_id',cid,
      'max_mark',cmx,'written',att);
  end loop;

  return jsonb_build_object('ok',true,'exam_id',e.id,'code',e.code,'destination',dest,'saved',saved,
    'per_subject',detail,'parts',jsonb_array_length(parts),'total_results',tt,
    'skipped_unverified',su,'skipped_unidentified',si,
    'created_columns',cc,'attempt_policy',p_attempt_policy,
    'dedupe_key','student + subject + destination + term + session');
exception when others then return jsonb_build_object('ok',false,'error',sqlerrm,'sqlstate',sqlstate);
end $$;
revoke all on function public.sc_cbt_push_columns_v3(uuid,text,boolean,numeric,boolean,text) from public, anon;
grant execute on function public.sc_cbt_push_columns_v3(uuid,text,boolean,numeric,boolean,text) to authenticated;

-- every older entry point runs the subject-correct pipeline
create or replace function public.sc_cbt_bulk_push_exam_v2(
  p_exam_id uuid,p_destination text default null,p_create_missing boolean default true,
  p_max_mark numeric default 10,p_verified_only boolean default true,
  p_attempt_policy text default 'best',p_subject_filter text default null,
  p_require_midterm boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
begin
  if coalesce(p_attempt_policy,'best') not in ('best','latest') then
    return jsonb_build_object('ok',false,'error','attempt_policy must be best or latest'); end if;
  if coalesce(p_require_midterm,false) and not exists(select 1 from public.cbt_exams x
       where x.id=p_exam_id and public.sc_is_midterm_assessment(x.assessment_type)) then
    return jsonb_build_object('ok',false,'error','purpose_filter_mismatch',
      'message','Not a Mid-term Assessment — refresh the preview.'); end if;
  return public.sc_cbt_push_columns_v3(p_exam_id,p_destination,p_create_missing,
    nullif(p_max_mark,0),p_verified_only,coalesce(p_attempt_policy,'best'));
end $$;
revoke all on function public.sc_cbt_bulk_push_exam_v2(uuid,text,boolean,numeric,boolean,text,text,boolean) from public, anon;
grant execute on function public.sc_cbt_bulk_push_exam_v2(uuid,text,boolean,numeric,boolean,text,text,boolean) to authenticated;

create or replace function public.sc_push_cbt_to_results(
  p_exam_id uuid,p_column text default 'exam',p_term text default '',p_session text default '')
returns int language plpgsql security definer set search_path=public as $$
declare e public.cbt_exams%rowtype; out jsonb;
begin
  select * into e from public.cbt_exams where id=p_exam_id;
  if not found then return 0; end if;
  out:=public.sc_cbt_push_columns_v3(p_exam_id,null,true,null,false,'best');
  if upper(coalesce(e.subject,'')) not like 'MULTI-SUBJECT%' then
    insert into public.results(student_id,student_name,student_id_ref,subject,class,term,session,assessment_source,assessment_ref)
    select r.student_id,r.student_name,r.student_id_ref,coalesce(nullif(e.subject,''),'CBT'),
      coalesce(nullif(r.student_class,''),e.class),coalesce(nullif(p_term,''),e.term),
      coalesce(nullif(p_session,''),e.session),coalesce(nullif(e.assessment_type,''),'exam'),r.id
    from public.cbt_results r where r.exam_id=e.id
    on conflict (assessment_source,assessment_ref) do update set student_id=excluded.student_id,
      student_name=excluded.student_name, subject=excluded.subject, class=excluded.class,
      term=excluded.term, session=excluded.session;
  end if;
  return coalesce((out->>'saved')::int,0);
end $$;
revoke all on function public.sc_push_cbt_to_results(uuid,text,text,text) from public, anon;
grant execute on function public.sc_push_cbt_to_results(uuid,text,text,text) to authenticated;

-- EVERY FIELD THE SHEET PRINTS, MEASURED
create or replace function public.sc_report_field_audit(
  p_class text default '', p_term text default '', p_session text default '')
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare out jsonb:='[]'::jsonb; st record; flds jsonb; rc record; m record; aref text; mk int;
  fld int; ned int; cols int:=0; oka int:=0; nea int:=0;
  photos int:=0; metrics_ok int:=0; comments_ok int:=0; marks_ok int:=0;
begin
  select count(*) into cols from public.assessment_columns ac
   where (coalesce(btrim(p_class),'')='' or public.sc_period_norm(ac.class)=public.sc_period_norm(p_class))
     and (coalesce(btrim(p_term),'')='' or public.sc_period_norm(ac.term)=public.sc_period_norm(p_term))
     and (coalesce(btrim(p_session),'')='' or public.sc_period_norm(ac.session)=public.sc_period_norm(p_session));
  for st in select s.* from public.students s
     where coalesce(s.status,'active') in ('active','approved')
       and (coalesce(btrim(p_class),'')='' or public.sc_period_norm(s.class)=public.sc_period_norm(p_class))
     order by s.full_name loop
    aref:=regexp_replace(upper(coalesce(st.admission_no,'')),'[^A-Z0-9]','','g');
    select * into rc from public.report_cards r where
      (r.student_id=st.id or regexp_replace(upper(coalesce(r.student_id_ref,'')),'[^A-Z0-9]','','g')
        =regexp_replace(upper(coalesce(st.admission_no,'')),'[^A-Z0-9]','','g'))
      and public.sc_period_norm(r.term)=public.sc_period_norm(p_term)
      and public.sc_period_norm(r.session)=public.sc_period_norm(p_session)
      order by r.created_at desc nulls last limit 1;
    select * into m from public.student_term_metrics t where t.student_id=st.id
      and public.sc_period_norm(t.term)=public.sc_period_norm(p_term)
      and public.sc_period_norm(t.session)=public.sc_period_norm(p_session) limit 1;
    select count(*) into mk from public.report_scores rs
      where (rs.student_id=st.id or regexp_replace(upper(coalesce(rs.student_id_ref,'')),'[^A-Z0-9]','','g')=aref)
        and public.sc_period_norm(rs.term)=public.sc_period_norm(p_term)
        and public.sc_period_norm(rs.session)=public.sc_period_norm(p_session);
    flds := jsonb_build_array(
      jsonb_build_object('field','photo','label','Student photo','ok',coalesce(btrim(st.photo_url),'')<>'',
        'hint','Students → photo (as on the ID card).'),
      jsonb_build_object('field','full_name','label','Name','ok',coalesce(btrim(st.full_name),'')<>'','hint',''),
      jsonb_build_object('field','admission_no','label','Admission number','ok',coalesce(btrim(st.admission_no),'')<>'','hint',''),
      jsonb_build_object('field','class','label','Class','ok',coalesce(btrim(st.class),'')<>'','hint',''),
      jsonb_build_object('field','gender','label','Gender','ok',coalesce(btrim(st.gender),'')<>'','hint','Student record.'),
      jsonb_build_object('field','date_of_birth','label','Date of birth','ok',st.date_of_birth is not null,'hint','Student record.'),
      jsonb_build_object('field','marks','label','Marks in every configured column','ok',mk>=greatest(cols,1),
        'hint','Enter or push the marks.'),
      jsonb_build_object('field','class_teacher_comment','label','Class teacher comment','ok',
        coalesce(btrim(rc.teacher_comment),'')<>'','hint','Report Cards → Comments.'),
      jsonb_build_object('field','principal_comment','label','Principal comment','ok',
        coalesce(btrim(rc.head_comment),'')<>'','hint','Report Cards → Build / Comments.'),
      jsonb_build_object('field','attendance','label','Attendance','ok',
        coalesce(rc.attendance_total,0)>0,'hint','Attendance → push.'),
      jsonb_build_object('field','affective','label','Affective domain','ok',
        rc.affective is not null and rc.affective::text not in ('','{}','null'),'hint','Affective Traits.'),
      jsonb_build_object('field','psychomotor','label','Psychomotor domain','ok',
        rc.psychomotor is not null and rc.psychomotor::text not in ('','{}','null'),'hint','Psychomotor Traits.'),
      jsonb_build_object('field','health_metrics','label','Height / weight / health','ok',
        coalesce(m.height_cm,0)>0 and coalesce(m.weight_kg,0)>0,'hint','Report Cards → metrics.'),
      jsonb_build_object('field','next_term_begins','label','Next term begins','ok',
        rc.next_term_begins is not null,'hint','School settings → Next term begins.'));
    select count(*) filter (where (e->>'ok')::boolean), count(*) into fld, ned
      from jsonb_array_elements(flds) e;
    oka:=oka+fld; nea:=nea+ned;
    if coalesce(btrim(st.photo_url),'')<>'' then photos:=photos+1; end if;
    if coalesce(m.height_cm,0)>0 and coalesce(m.weight_kg,0)>0 then metrics_ok:=metrics_ok+1; end if;
    if coalesce(btrim(rc.teacher_comment),'')<>'' and coalesce(btrim(rc.head_comment),'')<>'' then comments_ok:=comments_ok+1; end if;
    if mk>=greatest(cols,1) then marks_ok:=marks_ok+1; end if;
    out:=out||jsonb_build_object('student_id',st.id,'student_name',st.full_name,
      'admission_no',st.admission_no,'class',st.class,'filled',fld,'needed',ned,
      'percent',case when ned>0 then round((fld::numeric/ned)*100,1) else 0 end,'fields',flds);
  end loop;
  return jsonb_build_object('ok',true,'class',p_class,'term',p_term,'session',p_session,
    'columns_configured',cols,'learners',out,'learner_count',jsonb_array_length(out),
    'filled',oka,'needed',nea,
    'percent',case when nea>0 then round((oka::numeric/nea)*100,1) else 0 end,
    'with_photo',photos,'with_metrics',metrics_ok,'with_comments',comments_ok,'with_marks',marks_ok,
    'verdict',case when jsonb_array_length(out)=0 then 'No learners found for this class.'
      when oka=nea then 'Every field is filled.'
      else 'Some fields print a dash; each is listed with the page that fills it.' end);
end $$;
revoke all on function public.sc_report_field_audit(text,text,text) from public, anon;
grant execute on function public.sc_report_field_audit(text,text,text) to authenticated;

insert into public.sc_install_state(key,details)
values ('v12.91-report-photo-metrics-cbt-columns','{"self":true}') on conflict (key) do nothing;
"""

open(RAW, 'w', encoding='utf-8').write(src + SQL)
print('raw schema: %d bytes (+%d)' % (len(src) + len(SQL), len(SQL)))
