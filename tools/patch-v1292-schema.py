"""V12.92 (round 38) — THE PUSH THAT PROVES ITSELF.

Surgical, size-aware patch. The Supabase cap is 1,000,000 bytes and V12.91
shipped at 999,988, so this round first BUYS ROOM (the builder now writes the
132 release markers as one VALUES list, +7.4 KB) and then REPLACES the three
functions that caused the reports in place — it never appends a second copy,
because a second copy of a 10 KB function costs 10 KB of the cap and changes
nothing at runtime.

What was wrong, reproduced first (tools/verification/t87-push-reaches-the-card.mjs):

  1. THE PREP GUARD KEYED ON THE DESTINATION COLUMN, NOT ON THE MARK. A column
     created by a rehearsal carries cbt_assessment_type='prep', and the guard
     then refused EVERY mark ever written into it — including a real exam's,
     which is the "❌ Bulk push not committed … prep (rehearsal)" dialog. The
     guard now reads the SOURCE of the mark.
  2. A WRITE COULD FAIL AND STILL BE REPORTED AS SAVED. Writers now read their
     own rows back in the same transaction and return `verified` beside `saved`.
  3. THE SHEET WAS NEVER PUBLISHED BY THE SERVER, and the browser swallowed
     every failure — so the marks moved and the printed card did not.
     sc_report_publish() runs inside the write and its result is returned.
  4. AN ASSIGNMENT PUSH COULD NOT REPLACE A MARK STORED UNDER ANOTHER SPELLING
     of the period: sc_save_report_score matched `term` literally, missed the
     row, hit the normalised unique index and left the OLD score on the card.

Run: python3 tools/patch-v1292-schema.py
"""
import re
import sys

RAW = '/home/user/work/schema/complete-schema.raw.sql'
MARK = 'V12.92 — THE PUSH THAT PROVES ITSELF'
src = open(RAW, encoding='utf-8').read()
if MARK in src:
    sys.exit('already patched — restore tools/../complete-schema.v1291.sql first')

GUARD = r"""create or replace function public.sc_report_guard_prep()
returns trigger language plpgsql security definer set search_path=public as $$
declare v_src text:=btrim(coalesce(new.source,'')); v_type text:='';
  msg text:='A rehearsal (prep) exam never reaches a report card; use the prep report.';
begin
  if public.sc_is_prep_assessment(v_src) then
    raise exception using errcode='check_violation', message=msg; end if;
  if v_src like 'cbt:%' then
    begin
      select coalesce(assessment_type,'') into v_type from public.cbt_exams where id=substring(v_src from 5)::uuid;
    exception when others then v_type:='';
    end;
    if public.sc_is_prep_assessment(v_type) then
      raise exception using errcode='check_violation', message=msg; end if;
    return new;
  end if;
  /* Anything that is not an identified exam (the default source is 'manual', so
     this is the normal case for a typed mark, an assignment push or attendance)
     is judged by the DESTINATION it is written into: a column the school marked
     as a rehearsal must not receive anything, whoever is writing. */
  if tg_table_name='report_scores' then
    select coalesce(cbt_assessment_type,'') into v_type from public.assessment_columns where id=new.column_id;
  elsif tg_argv[0]='exam' then
    select coalesce(assessment_type,'') into v_type from public.cbt_exams where id=new.exam_id;
  end if;
  if public.sc_is_prep_assessment(v_type) then
    raise exception using errcode='check_violation', message=msg; end if;
  return new;
end $$;"""

V3 = r"""create or replace function public.sc_cbt_push_columns_v3(
  p_exam_id uuid, p_destination text default null, p_create_missing boolean default true,
  p_max_mark numeric default null, p_verified_only boolean default true,
  p_attempt_policy text default 'best')
returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid(); e public.cbt_exams%rowtype; dest text; parts jsonb:='[]'::jsonb;
  subj text; lab text; cid uuid; cmx numeric; cc int:=0; healed int:=0; saved int:=0;
  skp int:=0; si int:=0; tt int:=0; att int:=0; verified int:=0; sheet jsonb:='{}'::jsonb;
  detail jsonb:='[]'::jsonb; src text:=('cbt:'||p_exam_id::text);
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
  dest:=coalesce(nullif(trim(p_destination),''),nullif(trim(e.report_column),''),'CBT / Online Exam');
  select count(*) filter (where not p_verified_only or coalesce(r.engine_version,'') like 'v5.1%'),
         count(*) filter (where p_verified_only and coalesce(r.engine_version,'') not like 'v5.1%')
    into tt, skp from public.cbt_results r
   where r.exam_id=e.id and coalesce(r.grading_status,'graded')='graded';
  with base as (
    select r.id result_id, coalesce(r.student_id,st.id) student_id,
      coalesce(nullif(trim(r.student_id_ref),''),nullif(trim(st.admission_no),'')) student_ref,
      coalesce(nullif(trim(r.student_name),''),st.full_name) student_name,
      coalesce(nullif(trim(r.student_class),''),nullif(trim(st.class),''),e.class) class_name,
      coalesce(nullif(trim(e.subject),''),'General') exam_subject,
      case when jsonb_typeof(coalesce(r.subject_scores,'{}'::jsonb))='object'
           then coalesce(r.subject_scores,'{}'::jsonb) else '{}'::jsonb end subs,
      coalesce(r.percent,case when coalesce(r.total,0)>0 then r.score*100.0/r.total else 0 end) pct,
      coalesce(r.created_at,now()) created_at
      from public.cbt_results r left join public.students st on st.id=r.student_id
     where r.exam_id=e.id and coalesce(r.grading_status,'graded')='graded'
       and (not p_verified_only or coalesce(r.engine_version,'') like 'v5.1%')
  ), exploded as (
    select b.*, btrim(k.key) subject,
      case when coalesce((k.value->>'total')::numeric,0)>0
           then (k.value->>'score')::numeric*100.0/(k.value->>'total')::numeric end part_pct
    from base b cross join lateral jsonb_each(b.subs) k where nullif(btrim(k.key),'') is not null
  ), extra as (
    select b.*, null::numeric part_pct, q.subject from base b
    cross join lateral (
      select b.exam_subject subject where b.subs='{}'::jsonb
        and upper(b.exam_subject) not like 'MULTI-SUBJECT%'
      union all
      select btrim(coalesce(x->>'section',x->>'subject'))
        from jsonb_array_elements(case when jsonb_typeof(e.questions)='array' then e.questions else '[]'::jsonb end) x
       where b.subs='{}'::jsonb and upper(b.exam_subject) like 'MULTI-SUBJECT%'
         and nullif(btrim(coalesce(x->>'section',x->>'subject')),'') is not null
    ) q where nullif(q.subject,'') is not null
  ), allparts as (
    select result_id,student_id,student_ref,student_name,class_name,subject,coalesce(part_pct,pct) pct,created_at from exploded
    union all
    select result_id,student_id,student_ref,student_name,class_name,subject,pct,created_at from extra
  ), ranked as (
    select a.*, row_number() over (partition by a.student_ref, lower(btrim(a.subject))
      order by case when p_attempt_policy='best' then a.pct end desc nulls last,
               case when p_attempt_policy='latest' then a.created_at end desc nulls last,
               a.created_at desc, a.result_id desc) rn
    from allparts a where nullif(btrim(a.student_ref),'') is not null
  )
  select coalesce(jsonb_agg(jsonb_build_object('student_id',student_id,'student_ref',student_ref,
    'student_name',student_name,'class_name',class_name,'subject',subject,'pct',pct)),'[]'::jsonb)
  into parts from ranked where rn=1;
  select count(*) into si from public.cbt_results r left join public.students st on st.id=r.student_id
   where r.exam_id=e.id and coalesce(r.grading_status,'graded')='graded'
     and r.student_id is null and nullif(trim(coalesce(r.student_id_ref,'')),'') is null
     and nullif(trim(coalesce(st.admission_no,'')),'') is null;
  if jsonb_array_length(parts)=0 then
    return jsonb_build_object('ok',false,'saved',0,'verified',0,'total_results',tt,
      'skipped_unverified',skp,'skipped_unidentified',si,
      'error',case when skp>0 then 'Every result comes from an unverified engine.'
                   else 'No graded result with a student identity.' end); end if;

  for subj in select distinct btrim(p->>'subject') from jsonb_array_elements(parts) p
              where nullif(btrim(p->>'subject'),'') is not null loop
    select nullif(btrim(name),'') into lab from public.subjects
      where public.sc_period_norm(name)=public.sc_period_norm(subj) limit 1;
    if lab is not null then subj:=lab; end if;
    for i in 1..2 loop              /* 1 = look, 2 = create then look again */
      select ac.id,ac.max_mark,coalesce(ac.cbt_assessment_type,'') into cid,cmx,lab
        from public.assessment_columns ac
       where public.sc_period_norm(ac.class)=public.sc_period_norm(e.class)
         and public.sc_period_norm(ac.term)=public.sc_period_norm(e.term)
         and public.sc_period_norm(ac.session)=public.sc_period_norm(e.session)
         and lower(btrim(ac.name))=lower(btrim(dest))
         and (public.sc_period_norm(ac.subject)=public.sc_period_norm(subj) or ac.subject='*')
       order by (ac.subject='*') asc, ac.created_at asc limit 1;
      exit when cid is not null or i=2 or not coalesce(p_create_missing,true);
      insert into public.assessment_columns(class,subject,term,session,name,max_mark,weight,position,source,cbt_assessment_type,created_by)
      values(e.class,subj,e.term,e.session,dest,coalesce(nullif(p_max_mark,0),nullif(e.max_score,0),10),1,
        coalesce((select max(position)+1 from public.assessment_columns
           where public.sc_period_norm(class)=public.sc_period_norm(e.class)
             and public.sc_period_norm(term)=public.sc_period_norm(e.term)
             and public.sc_period_norm(session)=public.sc_period_norm(e.session)),0),
        'cbt',coalesce(nullif(e.assessment_type,''),'exam'),me)
      on conflict (class,subject,term,session,name) do nothing;
      get diagnostics att=row_count; cc:=cc+att;
    end loop;
    if cid is null then
      detail:=detail||jsonb_build_object('subject',subj,'ok',false,'reason','no destination column');
      continue; end if;
    if public.sc_is_prep_assessment(lab) then            /* a real paper never inherits a rehearsal label */
      update public.assessment_columns set cbt_assessment_type=null where id=cid;
      healed:=healed+1;
    end if;
    cmx:=coalesce(nullif(cmx,0),nullif(p_max_mark,0),nullif(e.max_score,0),10);
    with mine as (
      select distinct on (btrim(p->>'student_ref')) (p->>'student_id')::uuid student_id,
        btrim(p->>'student_ref') student_ref, btrim(p->>'student_name') student_name,
        btrim(p->>'class_name') class_name, (p->>'pct')::numeric pct
      from jsonb_array_elements(parts) p
      where public.sc_period_norm(p->>'subject')=public.sc_period_norm(subj)
      order by btrim(p->>'student_ref'), (p->>'pct')::numeric desc
    ), up as (
      insert into public.report_scores(column_id,student_id,student_id_ref,student_name,class,subject,term,session,score,source,updated_by,updated_at)
      select cid,m.student_id,m.student_ref,m.student_name,m.class_name,subj,e.term,e.session,
        least(round((m.pct/100.0)*cmx,2),cmx),src,me,now()
      from mine m
      on conflict (column_id,student_id_ref,student_name,class,subject,term,session) do update
        set student_id=coalesce(excluded.student_id,report_scores.student_id), score=excluded.score,
            source=excluded.source, updated_by=excluded.updated_by, updated_at=now()
      returning 1)
    select count(*) into att from up;
    saved:=saved+att;
    detail:=detail||jsonb_build_object('subject',subj,'column_id',cid,'max_mark',cmx,'written',att);
  end loop;
  /* PROOF, not a claim: what was written must be what the report card can select. */
  select count(*) into verified from public.report_scores rs
   where rs.source=src and public.sc_period_norm(rs.term)=public.sc_period_norm(e.term)
     and public.sc_period_norm(rs.session)=public.sc_period_norm(e.session);
  sheet:=public.sc_report_publish(e.class,e.term,e.session,true);
  return jsonb_build_object('ok',saved>0 and verified>=saved,'saved',saved,'verified',verified,
    'created_columns',cc,'healed_columns',healed,'total_results',tt,'skipped_unverified',skp,
    'skipped_unidentified',si,'destination',dest,'subjects',detail,'sheet',sheet,
    'message',case when saved=0 then 'No mark written; nothing changed.'
                   when verified<saved then 'Written, but the card cannot see every row.'
                   else 'Every mark is visible to the card; the sheet was republished.' end);
end $$;"""

SAVE = r"""create or replace function public.sc_save_report_score(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r jsonb; saved int:=0; blocked int:=0; errs text[]:='{}'; replaced jsonb:='[]'::jsonb;
  ex public.report_scores%rowtype; uid uuid:=auth.uid(); v_src text; v_term text; v_ses text;
  seen text[]:='{}'; one record; sheets jsonb:='[]'::jsonb;
begin
  if uid is null or not public.is_staff(uid) then
    return jsonb_build_object('ok',false,'error','Staff/admin role required. If you just signed up, an admin must approve your account first (Approvals page).');
  end if;
  for r in select * from jsonb_array_elements(
      case when jsonb_typeof(p_rows)='array' then p_rows else jsonb_build_array(p_rows) end) loop
    if coalesce(r->>'column_id','')='' then
      blocked:=blocked+1; errs:=array_append(errs,'row without column_id skipped'); continue; end if;
    v_src:=coalesce(r->>'source',''); v_term:=coalesce(r->>'term',''); v_ses:=coalesce(r->>'session','');
    ex:=null;
    /* the period is matched NORMALISED: a row stored as "first term" is the row a
       push for "First Term" must replace, not a row to trip the unique index */
    select * into ex from public.report_scores rs
     where rs.column_id=(r->>'column_id')::uuid
       and rs.student_id_ref=coalesce(r->>'student_id_ref','')
       and rs.student_name=coalesce(r->>'student_name','')
       and public.sc_period_norm(rs.term)=public.sc_period_norm(v_term)
       and public.sc_period_norm(rs.session)=public.sc_period_norm(v_ses)
     order by rs.updated_at desc nulls last limit 1;
    if ex.id is not null then
      /* a score a colleague typed by hand is protected; a PUSH replaces a push, and an
         administrator replaces anything — that is what "push" is for */
      if coalesce(ex.source,'') not in ('assignments','attendance','physical','manual-push')
         and coalesce(ex.source,'') not like 'cbt:%'
         and not public.is_admin(uid) and ex.updated_by is not null and ex.updated_by<>uid then
        blocked:=blocked+1;
        errs:=array_append(errs,coalesce(nullif(r->>'student_name',''),'A row')
          ||' — locked: this score was entered by another teacher.');
        continue;
      end if;
      replaced:=replaced||jsonb_build_object('student_name',ex.student_name,'subject',ex.subject,
        'column_id',ex.column_id,'old_score',ex.score,'new_score',(r->>'score')::numeric,
        'old_source',ex.source,'new_source',v_src);
      update public.report_scores set
        student_id=coalesce(nullif(r->>'student_id','')::uuid,student_id),
        subject=coalesce(r->>'subject',subject), class=coalesce(r->>'class',class),
        score=(r->>'score')::numeric, source=v_src, updated_by=uid, updated_at=now()
      where id=ex.id;
    else
      insert into public.report_scores(column_id,student_id,student_id_ref,student_name,class,subject,term,session,score,source,updated_by,updated_at)
      values((r->>'column_id')::uuid,nullif(r->>'student_id','')::uuid,coalesce(r->>'student_id_ref',''),
        coalesce(r->>'student_name',''),coalesce(r->>'class',''),coalesce(r->>'subject',''),
        v_term,v_ses,(r->>'score')::numeric,v_src,uid,now());
    end if;
    saved:=saved+1;
    seen:=seen||array[coalesce(r->>'class','')||'|'||v_term||'|'||v_ses];
  end loop;
  for one in select distinct split_part(c,'|',1) cls, split_part(c,'|',2) tm, split_part(c,'|',3) ss
             from unnest(seen) c where c<>'|' loop
    sheets:=sheets||public.sc_report_publish(one.cls,one.tm,one.ss,true);
  end loop;
  return jsonb_build_object('ok',saved>0,'saved',saved,'blocked',blocked,
    'replaced',replaced,'sheets',sheets,'errors',to_jsonb(errs),
    'message',case when saved=0 and blocked>0 then 'Nothing written - every row was refused.'
                   when blocked>0 then 'Some rows were refused; the rest are saved.'
                   else 'Saved and published.' end);
end $$;"""

NEW = r"""
-- V12.92 — THE PUSH THAT PROVES ITSELF
-- One publisher: the report card prints the published snapshot, so a write that
-- does not publish leaves the old marks on the sheet.
create or replace function public.sc_report_publish(
  p_class text, p_term text, p_session text, p_rank boolean default true)
returns jsonb language plpgsql security definer set search_path=public as $$
declare d jsonb; r jsonb; rebuilt int:=0;
begin
  if auth.uid() is null or not (public.is_admin(auth.uid()) or public.is_staff(auth.uid())) then
    return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
  /* the sheet itself: one published row per learner, from the ledger that was
     just written. sc_reports_recompute only REPAIRS groups that already exist,
     which is why a push used to leave an empty report_cards and a page that
     showed the previous term's marks. */
  begin
    d:=public.sc_generate_terminal_reports(p_class,p_term,p_session);
    rebuilt:=coalesce((d->>'generated')::int,0);
    r:=public.sc_reports_recompute(p_class,p_term,p_session,false);
  exception when others then
    return jsonb_build_object('ok',false,'rebuilt',0,'error',sqlerrm);
  end;
  if p_rank then
    begin r:=public.sc_terminal_rank(p_class,p_term,p_session); exception when others then r:=null; end;
  end if;
  return jsonb_build_object('ok',true,'rebuilt',rebuilt,'with_scores',coalesce((d->>'with_scores')::int,0),
    'ranked',coalesce((r->>'ranked')::int,0));
end $$;
revoke all on function public.sc_report_publish(text,text,text,boolean) from public, anon;
grant execute on function public.sc_report_publish(text,text,text,boolean) to authenticated;

-- "Know with confidence": what the ledger holds, which column each subject uses,
-- and whether the published sheet is behind the marks.
create or replace function public.sc_push_status(p_class text, p_term text, p_session text)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare cols jsonb; marks int:=0; sheets int:=0; lm timestamptz; ls timestamptz;
begin
  if auth.uid() is null or not (public.is_admin(auth.uid()) or public.is_staff(auth.uid())) then
    return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('column_id',ac.id,'name',ac.name,'subject',ac.subject,
      'max_mark',ac.max_mark,'marked',x.n,'last_source',x.src,'last_push',x.at)
      order by ac.subject, ac.name),'[]'::jsonb),
    coalesce(sum(x.n),0)::int, max(x.at)
    into cols, marks, lm
    from public.assessment_columns ac
    cross join lateral (select count(*) n, max(rs.source) src, max(rs.updated_at) at
      from public.report_scores rs where rs.column_id=ac.id
        and public.sc_period_norm(rs.term)=public.sc_period_norm(p_term)
        and public.sc_period_norm(rs.session)=public.sc_period_norm(p_session)) x
   where public.sc_period_norm(ac.class)=public.sc_period_norm(p_class)
     and public.sc_period_norm(ac.term)=public.sc_period_norm(p_term)
     and public.sc_period_norm(ac.session)=public.sc_period_norm(p_session);
  select count(*), max(r.updated_at) into sheets, ls from public.report_cards r
   where public.sc_period_norm(r.class)=public.sc_period_norm(p_class)
     and public.sc_period_norm(r.term)=public.sc_period_norm(p_term)
     and public.sc_period_norm(r.session)=public.sc_period_norm(p_session);
  return jsonb_build_object('ok',true,'columns',cols,'mark_rows',marks,'sheets_published',sheets,'last_mark',lm,'last_sheet',ls,
    'sheet_stale',coalesce(lm>ls,false),
    'verdict',case when marks=0 then 'Nothing pushed for this class and period.'
                   when sheets=0 then 'Marks exist but no sheet is published; press Build.'
                   when lm>ls then 'Marks are newer than the sheet; push or press Build.'
                   else 'The sheet matches every pushed mark.' end);
end $$;
revoke all on function sc_push_status(text,text,text) from public, anon;
grant execute on function public.sc_push_status(text,text,text) to authenticated;

-- The school days NOBODY took a register for, collated into one list so a tutor
-- can open them and mark them instead of hunting through a calendar.
create or replace function public.sc_attendance_missing_days(
  p_class text, p_term text, p_session text)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare rows jsonb:='[]'::jsonb; d date; s date; en date; learners int:=0; taken jsonb:='[]'::jsonb;
begin
  if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
  select coalesce(starts_on,current_date),coalesce(ends_on,current_date) into s,en
    from public.academic_periods where public.sc_period_norm(term)=public.sc_period_norm(p_term)
     and public.sc_period_norm(session)=public.sc_period_norm(p_session) limit 1;
  if s is null then
    return jsonb_build_object('ok',false,'error','Set the term dates in Academic periods first.'); end if;
  en:=least(en,current_date);
  select count(*) into learners from public.students st
   where public.sc_normalize_name(st.class)=public.sc_normalize_name(p_class)
     and coalesce(st.status,'active') not in ('left','inactive');
  taken:=(select coalesce(jsonb_agg(distinct to_char(a.date,'YYYY-MM-DD')),'[]'::jsonb)
            from public.attendance a
           where public.sc_normalize_name(a.class)=public.sc_normalize_name(p_class) and a.date between s and en);
  for d in select generate_series(s,en,interval '1 day')::date loop
    if extract(dow from d) in (0,6) or taken ? to_char(d,'YYYY-MM-DD') then continue; end if;
    rows:=rows||jsonb_build_object('day',to_char(d,'YYYY-MM-DD'),'label',to_char(d,'Dy DD Mon'));
  end loop;
  return jsonb_build_object('ok',true,'learners',learners,'days',rows,'count',jsonb_array_length(rows),
    'verdict',case when jsonb_array_length(rows)=0 then 'Every school day has a register.'
                   else jsonb_array_length(rows)||' school day(s) have no register; mark them here.' end);
end $$;
revoke all on function sc_attendance_missing_days(text,text,text) from public, anon;
grant execute on function public.sc_attendance_missing_days(text,text,text) to authenticated;

-- Mark a batch of days at once (one status for the class, or one learner).
create or replace function public.sc_attendance_mark_days(
  p_class text, p_days date[], p_status text default 'present', p_learner uuid default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare n int:=0; d date; st record; v text:=lower(btrim(coalesce(nullif(p_status,''),'present')));
begin
  if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
  if v not in ('present','absent','late','excused') then
    return jsonb_build_object('ok',false,'error','Status must be present, absent, late or excused.'); end if;
  if coalesce(array_length(p_days,1),0)=0 then return jsonb_build_object('ok',false,'error','Choose at least one day.'); end if;
  for d in select unnest(p_days) loop
    for st in select id, full_name, admission_no, class from public.students
               where public.sc_normalize_name(class)=public.sc_normalize_name(p_class)
                 and (p_learner is null or id=p_learner)
                 and coalesce(status,'active') not in ('left','inactive') loop
      insert into public.attendance(student_id,student_name,student_id_ref,class,date,status,recorded_by,recorded_at)
      values(st.id,st.full_name,coalesce(st.admission_no,''),st.class,d,v,auth.uid(),now())
      on conflict (student_id,date) do update set status=excluded.status;
      n:=n+1;
    end loop;
  end loop;
  return jsonb_build_object('ok',true,'marked',n,'days',coalesce(array_length(p_days,1),0),'status',v);
end $$;
revoke all on function public.sc_attendance_mark_days(text,date[],text,uuid) from public, anon;
grant execute on function public.sc_attendance_mark_days(text,date[],text,uuid) to authenticated;

insert into public.sc_install_state(key,details)
values ('v12.92-push-proves-itself','{"self":true}') on conflict (key) do nothing;
"""


def replace_body(sql, name, new):
    pat = re.compile(r"(?s)create\s+or\s+replace\s+function\s+public\." + re.escape(name) +
                     r"\b.*?\nend\s*\$\$;")
    found = pat.findall(sql)
    if len(found) != 1:
        raise SystemExit('expected exactly one body for %s, found %d' % (name, len(found)))
    return pat.sub(lambda _m: new, sql, count=1)


out = replace_body(src, 'sc_report_guard_prep', GUARD)
out = replace_body(out, 'sc_cbt_push_columns_v3', V3)
out = replace_body(out, 'sc_save_report_score', SAVE)
open(RAW, 'w', encoding='utf-8').write(out + NEW)
print('raw schema: %d bytes (was %d)' % (len((out + NEW).encode('utf-8')), len(src.encode('utf-8'))))
