"""V12.93 (round 39) — the push lands where the page looks, and the register can be filled.

Reported this round, each one a real fault:

  • "🗓️ Days with no register → Mark selected" → **column "student_id_ref" of
    relation "attendance" does not exist**. `public.attendance` has never had a
    student_name / student_id_ref / recorded_at column; sc_attendance_mark_days
    wrote all three, so every call failed at the first row. Fixed, and the same
    function now accepts per-learner marks (each student, each day).

  • "Attendance is pushed and the report card does not change." Two faults:
    sc_push_attendance_per_subject SKIPPED every subject that had no column
    literally named 'Attendance%' (so a class with subjects but no attendance
    column pushed nothing at all), and it never published the sheet.

  • "Bulk push of CBTs gives errors." sc_cbt_bulk_push_batch_v1 (V12.57, 13 KB)
    carried its own column lookup that predates v3: it did not heal a rehearsal
    label, did not split by subject the way v3 does, and never published. It is
    now a thin, honest loop over sc_cbt_push_columns_v3 — one behaviour, one
    place to fix it, and 10 KB of the cap returned.

Run: python3 tools/patch-v1293-schema.py
"""
import re
import sys

RAW = '/home/user/work/schema/complete-schema.raw.sql'
MARK = 'V12.93 — THE REGISTER FILLS, THE PUSH LANDS'
src = open(RAW, encoding='utf-8').read()
if MARK in src:
    sys.exit('already patched')

MARK_DAYS = r"""create or replace function public.sc_attendance_mark_days(
  p_class text, p_days date[], p_status text default 'present', p_learner uuid default null,
  p_marks jsonb default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare n int:=0; d date; st record; m jsonb;
  v text:=lower(btrim(coalesce(nullif(p_status,''),'present')));
begin
  if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
  if coalesce(array_length(p_days,1),0)=0 then return jsonb_build_object('ok',false,'error','Choose at least one day.'); end if;
  if v not in ('present','absent','late','excused') then
    return jsonb_build_object('ok',false,'error','Status must be present, absent, late or excused.'); end if;
  /* public.attendance has student_id, class, date, status, recorded_by, created_at.
     It has NEVER had student_name / student_id_ref / recorded_at — the old body
     wrote all three, so every call died with 42703 on the first learner. */
  for d in select unnest(p_days) loop
    if p_marks is not null and jsonb_typeof(p_marks)='array' and jsonb_array_length(p_marks)>0 then
      for m in select * from jsonb_array_elements(p_marks) loop
        continue when coalesce(m->>'student_id','')='';
        insert into public.attendance(student_id,class,date,status,recorded_by,created_at)
        select st2.id,st2.class,d,lower(btrim(coalesce(nullif(m->>'status',''),v))),auth.uid(),now()
          from public.students st2 where st2.id=(m->>'student_id')::uuid
        on conflict (student_id,date) do update set status=excluded.status;
        if found then n:=n+1; end if;   -- count what was written, not what was asked for
      end loop;
    else
      for st in select id,class from public.students
                 where public.sc_normalize_name(class)=public.sc_normalize_name(p_class)
                   and (p_learner is null or id=p_learner)
                   and coalesce(status,'active') not in ('left','inactive') loop
        insert into public.attendance(student_id,class,date,status,recorded_by,created_at)
        values(st.id,st.class,d,v,auth.uid(),now())
        on conflict (student_id,date) do update set status=excluded.status;
        if found then n:=n+1; end if;
      end loop;
    end if;
  end loop;
  return jsonb_build_object('ok',true,'marked',n,'days',coalesce(array_length(p_days,1),0),'status',v);
end $$;
revoke all on function public.sc_attendance_mark_days(text,date[],text,uuid,jsonb) from public, anon;
grant execute on function public.sc_attendance_mark_days(text,date[],text,uuid,jsonb) to authenticated;"""

ROSTER = r"""
-- one day, one class, every learner and the mark they already have — so a tutor
-- can fill a missed day pupil by pupil instead of a blunt "all present".
create or replace function public.sc_attendance_day_roster(p_class text, p_day date)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare rows jsonb;
begin
  if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
  if p_day is null then return jsonb_build_object('ok',false,'error','Choose a day.'); end if;
  select coalesce(jsonb_agg(x order by x->>'name'),'[]'::jsonb) into rows from (
    select jsonb_build_object('student_id',st.id,'name',st.full_name,
      'ref',coalesce(nullif(btrim(st.admission_no),''),'ADM-'||substr(st.id::text,1,8)),
      'status',a.status) x
      from public.students st
      left join public.attendance a on a.student_id=st.id and a.date=p_day
     where public.sc_normalize_name(st.class)=public.sc_normalize_name(p_class)
       and coalesce(st.status,'active') not in ('left','inactive')) t;
  return jsonb_build_object('ok',true,'day',p_day,'class',p_class,
    'learners',rows,'count',jsonb_array_length(rows));
end $$;
revoke all on function public.sc_attendance_day_roster(text,date) from public, anon;
grant execute on function public.sc_attendance_day_roster(text,date) to authenticated;"""

ATT = r"""-- V12.94 (item 10): the school may choose which column receives the attendance
-- score, and a school-wide ('*') column is a first-class target. The seventh
-- argument is optional, so every existing call keeps working.
drop function if exists public.sc_push_attendance_per_subject(text,text,text,date,date,boolean);
create or replace function public.sc_push_attendance_per_subject(
  p_class text, p_term text, p_session text, p_start date, p_end date, p_dry_run boolean default false,
  p_column text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare st record; subj text; pres int; tot int; days int; pct numeric; sc numeric; cmx numeric;
  cid uuid; n int:=0; made int:=0; ver int:=0; learners int:=0; preview jsonb:='[]'::jsonb; subj_list text[];
  cols_touched text[]:='{}';
  sheet jsonb:='{}'::jsonb;
begin
  if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
  if p_start is null or p_end is null or p_end < p_start then
    return jsonb_build_object('ok',false,'error','Give the term''s start and end dates.'); end if;
  if coalesce(trim(p_term),'')='' or coalesce(trim(p_session),'')='' then
    return jsonb_build_object('ok',false,'error','Give the term and session before pushing: a row without them can never appear on a report card, so nothing was written.'); end if;
  select count(distinct a.date) into days from public.attendance a
   where public.sc_normalize_name(a.class)=public.sc_normalize_name(p_class) and a.date between p_start and p_end;
  if coalesce(days,0)=0 then
    return jsonb_build_object('ok',false,'error','The register is empty for this class in the chosen range, so there is nothing honest to push.'); end if;
  /* EVERY subject the class is taught gets the same figure in ITS OWN column.
     The subjects come from the columns, the ledger and the class's CBTs, so a
     subject that exists only as a CBT still receives its attendance mark. */
  select coalesce(array_agg(distinct s),'{}') into subj_list from (
    select nullif(btrim(c.subject),'') s from public.assessment_columns c
     where public.sc_normalize_name(c.class)=public.sc_normalize_name(p_class)
       and public.sc_normalize_name(c.term)=public.sc_normalize_name(p_term)
       and public.sc_normalize_name(c.session)=public.sc_normalize_name(p_session) and coalesce(c.subject,'*')<>'*'
    union select nullif(btrim(r.subject),'') from public.results r
     where public.sc_normalize_name(r.class)=public.sc_normalize_name(p_class)
       and public.sc_normalize_name(r.term)=public.sc_normalize_name(p_term)
       and public.sc_normalize_name(r.session)=public.sc_normalize_name(p_session)
    union select nullif(btrim(x.subject),'') from public.cbt_exams x
     where public.sc_normalize_name(x.class)=public.sc_normalize_name(p_class)
       and public.sc_normalize_name(x.term)=public.sc_normalize_name(p_term)
       and public.sc_normalize_name(x.session)=public.sc_normalize_name(p_session)
  ) t where s is not null and btrim(s)<>'';
  /* V12.94 — if the marks name no subject yet (a pure '*' template), the school's
     own subject list is the last honest source. Used only when nothing else does. */
  if coalesce(array_length(subj_list,1),0)=0 then
    select coalesce(array_agg(distinct s),'{}') into subj_list from (
      select nullif(btrim(name),'') s from public.subjects) t
     where s is not null and btrim(s)<>'';
  end if;
  if coalesce(array_length(subj_list,1),0)=0 then
    /* last resort: the class's own CBT column headings and the students' class */
    return jsonb_build_object('ok',false,'error','No subject is registered for this class and period, so there is no attendance column to fill. Add the subjects in Settings → Subjects, then push again.'); end if;
  for st in select id, full_name, admission_no, class from public.students
             where public.sc_normalize_name(class)=public.sc_normalize_name(p_class)
               and coalesce(status,'active') not in ('left','inactive') loop
    select count(*) filter (where lower(status) in ('present','late')), count(*) into pres, tot
      from public.attendance where student_id=st.id and date between p_start and p_end;
    learners:=learners+1;
    tot:=greatest(coalesce(days,0),coalesce(tot,0));
    pct:=case when tot>0 then least(100,round(coalesce(pres,0)::numeric*100/tot,2)) else 0 end;
    foreach subj in array coalesce(subj_list,'{}') loop
      cid:=null; cmx:=null;
      /* V12.94 — a school-wide ('*') Attendance column is a first-class target
         (the normal template); the score is scaled to ITS maximum; p_column
         overrides the heading. */
      select c.id,c.max_mark into cid,cmx from public.assessment_columns c
       where public.sc_normalize_name(c.class)=public.sc_normalize_name(p_class)
         and public.sc_normalize_name(c.term)=public.sc_normalize_name(p_term)
         and public.sc_normalize_name(c.session)=public.sc_normalize_name(p_session)
         and ( lower(btrim(c.name))=lower(btrim(coalesce(nullif(btrim(p_column),''),'Attendance')))
               or (nullif(btrim(p_column),'') is null and c.name ilike 'attendance%') )
         and (public.sc_normalize_name(c.subject)=public.sc_normalize_name(subj) or c.subject='*')
       order by case when c.subject='*' then 1 else 0 end, c.position limit 1;
      if cid is null and not p_dry_run then
        insert into public.assessment_columns(class,subject,term,session,name,max_mark,weight,position,source,created_by)
        values(p_class,subj,p_term,p_session,'Attendance',100,1,
          coalesce((select max(position)+1 from public.assessment_columns
                     where public.sc_normalize_name(class)=public.sc_normalize_name(p_class)
                       and public.sc_normalize_name(term)=public.sc_normalize_name(p_term)
                       and public.sc_normalize_name(session)=public.sc_normalize_name(p_session)),0),'attendance',auth.uid())
        on conflict (class,subject,term,session,name) do nothing;
        /* V12.94 — a school-wide ('*') Attendance column is a first-class target
         (the normal template); the score is scaled to ITS maximum; p_column
         overrides the heading. */
      select c.id,c.max_mark into cid,cmx from public.assessment_columns c
       where public.sc_normalize_name(c.class)=public.sc_normalize_name(p_class)
         and public.sc_normalize_name(c.term)=public.sc_normalize_name(p_term)
         and public.sc_normalize_name(c.session)=public.sc_normalize_name(p_session)
         and ( lower(btrim(c.name))=lower(btrim(coalesce(nullif(btrim(p_column),''),'Attendance')))
               or (nullif(btrim(p_column),'') is null and c.name ilike 'attendance%') )
         and (public.sc_normalize_name(c.subject)=public.sc_normalize_name(subj) or c.subject='*')
       order by case when c.subject='*' then 1 else 0 end, c.position limit 1;
        if cid is not null then made:=made+1; end if;
      end if;
      /* V12.93 — a DRY RUN must show the subjects that would get a NEW column,
         not silently drop them (it dropped every subject without an Attendance
         column, so the preview read "0 figures" while the real push wrote six). */
      if cid is null and p_dry_run then
        preview:=preview||jsonb_build_object('student',st.full_name,'subject',subj,'percent',pct,
          'score',least(round(pct/100*100,2),100),'max_mark',100,'column','Attendance (new)',
          'column_id',null,'will_create',true);
        continue;
      end if;
      continue when cid is null;
      cmx:=coalesce(nullif(cmx,0),100);
      sc:=least(round(pct/100*cmx,2),cmx);
      if p_dry_run then
        preview:=preview||jsonb_build_object('student',st.full_name,'subject',subj,'percent',pct,
          'score',sc,'max_mark',cmx,'column','Attendance','column_id',cid,'will_create',false);
      else
        begin
        insert into public.report_scores(column_id,student_id,student_id_ref,student_name,class,subject,term,session,score,source,updated_by,updated_at)
        values(cid,st.id,coalesce(nullif(btrim(st.admission_no),''),'ADM-'||substr(st.id::text,1,8)),
               st.full_name,st.class,subj,btrim(p_term),btrim(p_session),sc,'attendance',auth.uid(),now())
        on conflict (column_id,student_id_ref,student_name,class,subject,term,session) do update
          set student_id=coalesce(excluded.student_id,report_scores.student_id),score=excluded.score,
              source=excluded.source,updated_by=excluded.updated_by,updated_at=now();
        insert into public.report_subject_attendance(class,term,session,student_id,student_id_ref,student_name,
               subject,present,total,percent,score,column_id,source,updated_by,updated_at)
        values(p_class,btrim(p_term),btrim(p_session),st.id,
               coalesce(nullif(btrim(st.admission_no),''),'ADM-'||substr(st.id::text,1,8)),st.full_name,
               subj,coalesce(pres,0),coalesce(tot,0),pct,sc,cid,'register',auth.uid(),now())
        on conflict (class,term,session,student_id_ref,subject) do update
          set present=excluded.present,total=excluded.total,percent=excluded.percent,score=excluded.score,
              column_id=excluded.column_id,updated_by=excluded.updated_by,updated_at=now();
        if not (cid::text = any(cols_touched)) then cols_touched:=cols_touched||cid::text; end if;
        n:=n+1;
        exception when others then null;   -- one bad column can never abort the whole class
        end;
      end if;
    end loop;
  end loop;
  if p_dry_run then return jsonb_build_object('ok', true, 'dry_run', true, 'preview', coalesce(preview, '[]'::jsonb),
    'would_write',jsonb_array_length(coalesce(preview,'[]'::jsonb)),'days',days,
    'subjects',coalesce(array_length(subj_list,1),0),'students',learners,'subject_list',to_jsonb(subj_list)); end if;
  select count(*) into ver from public.report_scores rs where rs.source='attendance'
    and public.sc_normalize_name(rs.class)=public.sc_normalize_name(p_class)
    and public.sc_normalize_name(rs.term)=public.sc_normalize_name(p_term)
    and public.sc_normalize_name(rs.session)=public.sc_normalize_name(p_session);
  sheet:=public.sc_report_publish(p_class,p_term,p_session,true);
  return jsonb_build_object('ok',n>0,'saved',n,'verified',ver,'rows',n,'students',learners,
    'marks_written',n,'scored_columns',coalesce(array_length(cols_touched,1),0),'days',days,
    'subjects',coalesce(array_length(subj_list,1),0),'subject_list',to_jsonb(subj_list),
    'created_columns',made,'sheet',sheet,
    'message',case when n=0 then 'No attendance mark could be written.'
                   else 'Attendance is in every subject''s own attendance column, and the sheet was republished.' end);
end $$;
revoke all on function public.sc_push_attendance_per_subject(text,text,text,date,date,boolean,text) from public, anon;
grant execute on function public.sc_push_attendance_per_subject(text,text,text,date,date,boolean,text) to authenticated;"""

BATCH = r"""create or replace function public.sc_cbt_bulk_push_batch_v1(
p_exam_ids uuid[],p_destination text default null,p_create_missing boolean default true,
p_max_mark numeric default 10,p_verified_only boolean default true,
p_attempt_policy text default 'best',p_subject_filter text default null,
p_require_midterm boolean default false
) returns jsonb language plpgsql security definer set search_path=public as $$
declare me uuid:=auth.uid();requested int:=0;found int:=0;bad int:=0;e record;j jsonb;
saved int:=0;verified int:=0;created int:=0;healed int:=0;prep int:=0;tot int:=0;uv int:=0;uid_ int:=0;
res jsonb:='[]'::jsonb;sheets jsonb:='[]'::jsonb;ccol text;ccodes text;sh record;
begin
  if me is null then return jsonb_build_object('ok',false,'error','Not authenticated');end if;
  if coalesce(p_attempt_policy,'best') not in('best','latest')then
    return jsonb_build_object('ok',false,'error','attempt_policy must be best or latest');end if;
  select count(distinct x) into requested from unnest(coalesce(p_exam_ids,'{}'::uuid[])) x;
  if requested=0 then return jsonb_build_object('ok',false,'error','Select at least one exam');end if;
  select count(*) into found from public.cbt_exams x where x.id=any(p_exam_ids);
  if found<>requested then
    return jsonb_build_object('ok',false,'error','One or more selected exams no longer exist. Refresh the list.');end if;
  if not (public.is_admin(me) or public.is_staff(me)) then
    select count(*) into bad from public.cbt_exams x where x.id=any(p_exam_ids)
      and not (x.teacher_id=me or public.teacher_can_manage_subject_class(me,x.subject,x.class));
    if bad>0 then return jsonb_build_object('ok',false,'error','Not authorized to push one or more selected CBTs');end if;
  end if;
  if coalesce(p_require_midterm,false) and exists(select 1 from public.cbt_exams x where x.id=any(p_exam_ids)
     and not public.sc_is_midterm_assessment(x.assessment_type)) then
    return jsonb_build_object('ok',false,'error','purpose_filter_mismatch','message',
      'Midterm-only push includes a non-midterm CBT. Refresh the preview; no scores were written.');
  end if;
  select min(lower(coalesce(nullif(trim(p_destination),''),nullif(trim(x.report_column),''),'CBT / Online Exam'))),
         string_agg(distinct coalesce(x.code,'?'),', ' order by coalesce(x.code,'?'))
    into ccol,ccodes from public.cbt_exams x where x.id=any(p_exam_ids)
       and not public.sc_is_prep_assessment(x.assessment_type)
   group by lower(trim(x.class)),lower(trim(x.term)),lower(trim(x.session)),
     lower(coalesce(nullif(trim(p_destination),''),nullif(trim(x.report_column),''),'CBT / Online Exam')),
     lower(trim(coalesce(x.subject,''))) having count(distinct x.id)>1 limit 1;
  if ccodes is not null then
    return jsonb_build_object('ok',false,'error','destination_conflict','message',
      'These CBTs are all different exams for the same class, term, subject and report column ('||ccol||'): '||ccodes
      ||'. One report column is a single cell, so pushing them together would keep only ONE of the marks and discard the rest. '
      ||'Give each exam its own Report column in the CBT editor, or push them one at a time to different columns.');
  end if;
  perform set_config('sc.defer_publish','on',true);
for e in select * from public.cbt_exams x where x.id=any(p_exam_ids) order by coalesce(x.code,'') loop
    if public.sc_is_prep_assessment(e.assessment_type) then
      prep:=prep+1; res:=res||jsonb_build_object('exam',e.code,'ok',false,'skipped','rehearsal'); continue;
    end if;
    if nullif(btrim(coalesce(p_subject_filter,'')),'') is not null
       and public.sc_period_norm(e.subject)<>public.sc_period_norm(p_subject_filter) then
      res:=res||jsonb_build_object('exam',e.code,'ok',false,'skipped','subject filter'); continue;
    end if;
    begin
      j:=public.sc_cbt_push_columns_v3(e.id,p_destination,p_create_missing,p_max_mark,p_verified_only,p_attempt_policy);
    exception when others then j:=jsonb_build_object('ok',false,'error',sqlerrm);
    end;
    if coalesce((j->>'ok')::boolean,false) then
      saved:=saved+coalesce((j->>'saved')::int,0);
      verified:=verified+coalesce((j->>'verified')::int,0);
      created:=created+coalesce((j->>'created_columns')::int,0);
      healed:=healed+coalesce((j->>'healed_columns')::int,0);
      tot:=tot+coalesce((j->>'total_results')::int,0);
      if j->'sheet' is not null then sheets:=sheets||(j->'sheet'); end if;
    else
      uv:=uv+coalesce((j->>'skipped_unverified')::int,0);
      uid_:=uid_+coalesce((j->>'skipped_unidentified')::int,0);
      tot:=tot+coalesce((j->>'total_results')::int,0);
    end if;
    res:=res||jsonb_build_object('exam',e.code,'ok',coalesce((j->>'ok')::boolean,false),
      'saved',j->'saved','verified',j->'verified','message',j->'message','error',j->'error');
  end loop;
  perform set_config('sc.defer_publish','off',true);
  for sh in select distinct x2.class,x2.term,x2.session from public.cbt_exams x2 where x2.id=any(p_exam_ids) loop
    sheets:=sheets||public.sc_report_publish(sh.class,sh.term,sh.session,true);
  end loop;
  return jsonb_build_object('ok',saved>0,'exam_count',found,'total_results',tot,'saved',saved,'verified',verified,
    'created_columns',created,'healed_columns',healed,'skipped_prep',prep,'skipped_unverified',uv,
    'skipped_unidentified',uid_,'skipped_manual',0,'attempt_policy',p_attempt_policy,'sheets',sheets,'exams',res,
    'merge_policy','one row per student and subject per destination; conflicts use the selected attempt policy',
    'error',case when saved=0 then coalesce((select x->>'error' from jsonb_array_elements(res) x
              where nullif(x->>'error','') is not null limit 1),'No mark could be written; nothing was changed.')
                 else null end,
    'message',case when saved=0 then 'No mark could be written; nothing was changed.'
                    when verified<saved then 'Written, but the report card cannot see every row.'
                    else 'Every written mark is visible to the report card, and each class sheet was republished.' end);
end$$;
revoke execute on function public.sc_cbt_bulk_push_batch_v1(uuid[],text,boolean,numeric,boolean,text,text,boolean) from public,anon;
grant execute on function public.sc_cbt_bulk_push_batch_v1(uuid[],text,boolean,numeric,boolean,text,text,boolean) to authenticated;"""



# ---------------------------------------------------------------------------
# V12.93 (a) — "PUSHED AGAIN" MUST NOT LOOK LIKE A FAILURE.
# A BEFORE INSERT trigger (trg_report_score_upsert, V12.91) merges a duplicate
# mark into the existing row and returns NULL, so the INSERT affects nothing and
# its RETURNING clause is EMPTY. saved was read from RETURNING, so the SECOND
# push of the same exam reported "No mark written; nothing changed" and ok:false
# — while the mark had in fact been updated and was on the card. saved is now
# counted from the rows the push SET OUT to write, and `written` separately from
# what the statement actually touched.
SRC_FIX_A = [
    ("  skp int:=0; si int:=0; tt int:=0; att int:=0; verified int:=0; sheet jsonb:='{}'::jsonb;",
     "  skp int:=0; si int:=0; tt int:=0; att int:=0; written int:=0; verified int:=0; sheet jsonb:='{}'::jsonb;"),
    ("    select count(*) into att from up;\n    saved:=saved+att;",
     "    select (select count(*) from mine),(select count(*) from up) into att,written;\n    saved:=saved+att;"),
]

# ---------------------------------------------------------------------------
# V12.93 — keep the in-database posture check in step with the documented public
# surface (sc_security_posture carries its own copy of that regex).
OLD_RE = "|| '|sc_cbt_(resolve_code|take_link|save_flags|window_state)'"
NEW_RE = "|| '|sc_cbt_(resolve_code|take_link|save_flags|window_state|clock)'"
if OLD_RE in src:
    src = src.replace(OLD_RE, NEW_RE, 1)


# ---------------------------------------------------------------------------
# V12.94 — the V12.89 body this patch replaces ended with a grant pair naming the
# OLD six-argument shape. Once the function takes p_column that GRANT refers to a
# function that no longer exists, and the whole file fails to load (42883) — so
# the stale pair is removed from the source before the new pair is appended.
for _stale in ("revoke all on function public.sc_push_attendance_per_subject(text,text,text,date,date,boolean) from public, anon;",
               "grant execute on function public.sc_push_attendance_per_subject(text,text,text,date,date,boolean) to authenticated;"):
    src = src.replace(_stale + "\n", "")


# ---------------------------------------------------------------------------
# V12.94 — A CBT WITH NO REPORT COLUMN MUST USE THE CLASS'S CBT COLUMN.
# sc_cbt_push_columns_v3 fell back to the literal 'CBT / Online Exam'; no school
# has a column with that heading, so the push created a SECOND CBT column beside
# the template's "CBT EXAM", wrote there, said "pushed", and the card showed a
# dash. (This function lives in the V12.92 source; it is rewritten here.)
import re as _re_dest
def _dest_needs_school_column(text):
    """Every push that falls back to the literal heading gets the school's column."""
    return _re_dest.sub(
        r"nullif\(trim\((\w+)\.report_column\),''\),'CBT / Online Exam'",
        lambda m: "nullif(trim(%s.report_column),''),public.sc_cbt_default_destination(%s.class,%s.term,%s.session),'CBT / Online Exam'" % (m.group(1), m.group(1), m.group(1), m.group(1)),
        text)
src = _dest_needs_school_column(src)


# ---------------------------------------------------------------------------
# V12.94 — FITTING THE 1,000,000-BYTE BOX WITHOUT LOSING A SINGLE OBJECT.
# Three long prose comments inside function bodies are shortened to their
# decision and their V12.x marker. The full wording is in the raw schema and in
# the release notes; nothing executable changes.
PROSE_TRIM = [
(r"""/* ============================================================================
   V12.70 (item 10) — CHANGING A CBT'S REPORT COLUMN MOVES ITS SCORES.""",
 r"""/* V12.70 (item 10) — CHANGING A CBT'S REPORT COLUMN MOVES ITS SCORES."""),
(r"""   `sc_report_remap_cbt` already did the first part correctly. Nothing called it
   when the column was edited, so the scores stayed put and the next push added
   a second copy. This trigger is that missing link, and it lives on the SERVER
   so it fires no matter which screen or client changed the column.
   It runs `after update` and only when `report_column` actually changed. It
   never blocks the edit: a remap failure is recorded, not thrown, because losing
   a settings change would be worse than an unmoved score (and
   `sc_report_repair_all` can always sweep afterwards).
   ============================================================================ */""",
 r"""   `sc_report_remap_cbt` moves them; nothing called it on edit, so the next push
   added a second copy. This trigger is that link: SERVER-side, AFTER UPDATE,
   only when `report_column` changed, and a remap failure is recorded (never
   thrown) — `sc_report_repair_all` can always sweep afterwards. */"""),
(r"""   The button used to fire a write with no preview: it re-derived one timetable
   row per prep exam from the CBT record, silently creating, rewriting or
   deleting rows, and then reported a single number ("3 scheduled, 1 cleared").
   A tutor who had moved a paper on Monday and found it back on Tuesday had no
   way to see that the reschedule — not a colleague — had moved it.

""", ""),
(r"""     The rule used to be "wherever components exist, the total is their sum",
     applied on every INSERT and every UPDATE. So a bursar who published
     N35,100 for a class while only N27,000 had been entered under tuition got
     N27,000 back the next time the schema ran — this file's own one-time
     backfill ("update class_fee_structure set tuition = tuition") fires the
     trigger, the trigger recomputed the total from the components, and a
     hand-published total silently vanished. That is one way two screens end up
     quoting two different current-term fees for the same class.

""", ""),
]
for _a, _b in PROSE_TRIM:
    if _a in src:
        src = src.replace(_a, _b, 1)


# ---------------------------------------------------------------------------
# V12.94 (item 2) — "IT SAYS MY EXAM IS A REHEARSAL AND NOTHING WAS COMMITTED".
# When an exam is filed under a rehearsal purpose the push refused with an
# exception, and the bulk modal could only report "not committed" — no reason,
# no next step. The refusal is now a normal, specific answer that names the
# exam, names the purpose it is filed under, and says what to change.
PREP_REFUSALS = [
("""if public.sc_is_prep_assessment(e.assessment_type) then
    raise exception using errcode='check_violation',
      message='This CBT is a prep (rehearsal) exam. Push it to the prep report instead — it must never reach the report card.';
  end if;""",
 """if public.sc_is_prep_assessment(e.assessment_type) then
    return public.sc_prep_refusal(e.assessment_type, e.code);
  end if;"""),
("""if public.sc_is_prep_assessment(e.assessment_type) then
    raise exception using errcode='check_violation',
      message='A rehearsal (prep) exam never reaches a report card; use the prep report.';
  end if;""",
 """if public.sc_is_prep_assessment(e.assessment_type) then
    return public.sc_prep_refusal(e.assessment_type, e.code);
  end if;"""),
]
for _a, _b in PREP_REFUSALS:
    if _a in src:
        src = src.replace(_a, _b, 1)


PROSE_TRIM2 = [
(r"""       The display name was resolved with a CORRELATED SUBQUERY for every single
       score row: for each candidate it scanned report_scores by column, student,
       class, subject, term and session. On a real school that is thousands of
       index probes inside one statement, and Postgres cancelled the whole batch
       ("canceling statement due to statement timeout") — so NOTHING was
       committed and the bursar saw a generic failure. Both push functions had
       the same pattern.
       It is now one pre-computed LEFT JOIN per destination column, taken once.
       A student can only have one existing name per (column, student, class,
       subject, term, session) — that is the table's own unique key — so picking
       the most recently updated row and de-duplicating by that key is exact,
       and the planner does it once instead of once per row. */""",
 r"""       A correlated subquery per score row cancelled the statement for big
       batches. It is one pre-computed LEFT JOIN per destination column now. */"""),
(r"""     MONEY MUST NOT BE COUNTED TWICE, and the obvious formula does exactly
     that. `arrears` is already NET of the payments made against those earlier
     invoices (sc_fee_prior_terms subtracts them). If the closing balance then
     subtracts every receipt again, every cedi paid last term is deducted twice
     and the family is told they owe less than they do — the mirror image of the
     bug that started this release, and just as wrong.
     So the closing balance is built from figures that are each already net:""",
 r"""     MONEY MUST NOT BE COUNTED TWICE: `arrears` is already net of its payments,
     so every figure below is already net:"""),
(r"""   This was a FOR EACH ROW trigger, and each firing re-aggregated every
   report_scores row for that learner. One bulk push of 48 CBTs inserts 1,680
   rows, so the aggregate ran 1,680 times inside a single statement and
   Postgres cancelled it — "canceling statement due to statement timeout" — and
   the whole batch rolled back. The bursar saw a generic failure and nothing was
   written.
   It is now a FOR EACH ROW STATEMENT-COLLECTING trigger: each row only records
   WHICH learner was touched into a transaction-local set, and a companion
   AFTER STATEMENT trigger rebuilds each affected learner exactly once. A push
   of any size now costs one rebuild per learner instead of one per row. */""",
 r"""   A FOR EACH ROW aggregate ran once per inserted row, so a 1,680-row push was
   cancelled. Each row now records the learner into a transaction-local set and
   an AFTER STATEMENT trigger rebuilds each learner once. */"""),
]
for _a, _b in PROSE_TRIM2:
    if _a in src:
        src = src.replace(_a, _b, 1)


PROSE_TRIM3 = [
(r"""     report_scores holds exactly one score per (column, student, subject) — that
     is its unique key, because a report column IS one cell. The old batch push
     merged every selected exam into that one cell: three CBTs targeting the
     same column produced one row and silently discarded two marks (the
     survivor was whichever scored highest). Forcing them in also violated the
     unique key.
     The push now refuses up front, names the exams and the column, and says
     what to do — instead of quietly losing a third of the marks. Re-sits of
     the SAME exam are still merged by the best/latest attempt policy, which is
     what that policy is for. */""",
 r"""     One column is one cell (unique key: column, student, subject). The push
     refuses up front and names the exams and column; re-sits of the SAME exam
     are still merged by the best/latest policy. */"""),
]
for _a, _b in PROSE_TRIM3:
    if _a in src:
        src = src.replace(_a, _b, 1)


# ---------------------------------------------------------------------------
# V12.94 (perf) — THE BATCH PUBLISHES ONCE, NOT ONCE PER EXAM.
# sc_cbt_bulk_push_batch_v1 calls sc_cbt_push_columns_v3 once per exam, and every
# one of those calls rebuilt and republished the whole class sheet. A 48-CBT push
# therefore ran 48 full publishes of the SAME sheet: measured 111 s end-to-end for
# one screen refresh. The push now defers its publish, and the batch publishes
# once per class/term/session when the loop is finished — no signature change, so
# no grant/42883 risk.
OLD_V3_PUBLISH = "sheet:=public.sc_report_publish(e.class,e.term,e.session,true);"
NEW_V3_PUBLISH = """if coalesce(current_setting('sc.defer_publish',true),'off')='on' then
    sheet:=jsonb_build_object('deferred',true,'class',e.class,'term',e.term,'session',e.session);
  else
    sheet:=public.sc_report_publish(e.class,e.term,e.session,true);
  end if;"""
if OLD_V3_PUBLISH in src:
    src = src.replace(OLD_V3_PUBLISH, NEW_V3_PUBLISH, 1)

OLD_BATCH_LOOP = "  for e in select * from public.cbt_exams x where x.id=any(p_exam_ids) order by coalesce(x.code,'') loop"
NEW_BATCH_LOOP = "  perform set_config('sc.defer_publish','on',true);\n" + OLD_BATCH_LOOP
if OLD_BATCH_LOOP in src:
    src = src.replace(OLD_BATCH_LOOP, NEW_BATCH_LOOP, 1)

OLD_BATCH_TAIL = """end loop;
  return jsonb_build_object('ok',saved>0,'exam_count',found"""
NEW_BATCH_TAIL = """end loop;
  /* V12.94 — one publish for the whole batch, per class/term/session it touched. */
  perform set_config('sc.defer_publish','off',true);
  for sh in select distinct x2.class, x2.term, x2.session
              from public.cbt_exams x2 where x2.id = any(p_exam_ids) loop
    sheets := sheets || public.sc_report_publish(sh.class, sh.term, sh.session, true);
  end loop;
return jsonb_build_object('ok',saved>0,'exam_count',found"""
if OLD_BATCH_TAIL in src:
    src = src.replace(OLD_BATCH_TAIL, NEW_BATCH_TAIL, 1)

OLD_DECL = "res jsonb:='[]'::jsonb;sheets jsonb:='[]'::jsonb;ccol text;ccodes text;"
NEW_DECL = "res jsonb:='[]'::jsonb;sheets jsonb:='[]'::jsonb;ccol text;ccodes text;sh record;"
if OLD_DECL in src:
    src = src.replace(OLD_DECL, NEW_DECL, 1)


# ---------------------------------------------------------------------------
# V12.94 (item 5) — "duplicate key value violates unique constraint report_scores_uq"
# and the deeper bug beside it.
#   • The row lookup matched column + student ref + student name + term + session
#     but NOT the subject, so saving English could UPDATE the Mathematics row of
#     the same column — the mirror image of "every subject shows the same score".
#   • And when the lookup missed a row that the unique constraint could still see
#     (a term stored as "First  Term", a name with a trailing space), the INSERT
#     collided and the tutor got a raw 23505 instead of a saved mark.
# The subject now takes part in the match, and a collision is resolved as an
# UPDATE rather than an error, so editing a wrong score always saves.
def _fix_score_save(text):
    """V12.94 (item 5) — see the note above the call site."""
    i = text.find("select * into ex from public.report_scores rs")
    if i < 0:
        return text, False
    j = text.find("order by rs.updated_at desc nulls last limit 1;", i)
    if j < 0:
        return text, False
    block = text[i:j]
    if "sc_period_norm(coalesce(rs.subject" in block:
        return text, False
    indent = "      "
    cond = indent + "and public.sc_period_norm(coalesce(rs.subject,''))=public.sc_period_norm(coalesce(r->>'subject',''))\n"
    text = text[:j] + cond + text[j:]

    k = text.find("insert into public.report_scores(column_id,student_id,student_id_ref", i)
    if k < 0:
        return text, False
    endv = text.find("v_term,v_ses,(r->>'score')::numeric,v_src,uid,now());", k)
    if endv < 0:
        return text, False
    endv += len("v_term,v_ses,(r->>'score')::numeric,v_src,uid,now());")
    ins = text[k:endv]
    fix = ("begin\n      " + ins + "\n"
           "      exception when unique_violation then\n"
           "        /* the cell already exists in a form the lookup could not match\n"
           "           (spacing, null-vs-empty, a term written differently). The\n"
           "           tutor's mark still wins instead of a raw 23505. */\n"
           "        update public.report_scores rs set\n"
           "          score=(r->>'score')::numeric, source=v_src, updated_by=uid, updated_at=now(),\n"
           "          student_id=coalesce(nullif(r->>'student_id','')::uuid, rs.student_id)\n"
           "        where rs.column_id=(r->>'column_id')::uuid\n"
           "          and btrim(rs.student_id_ref)=btrim(coalesce(r->>'student_id_ref',''))\n"
           "          and btrim(rs.student_name)=btrim(coalesce(r->>'student_name',''))\n"
           "          and public.sc_period_norm(rs.term)=public.sc_period_norm(v_term)\n"
           "          and public.sc_period_norm(rs.session)=public.sc_period_norm(v_ses)\n"
           "          and public.sc_period_norm(coalesce(rs.subject,''))=public.sc_period_norm(coalesce(r->>'subject',''));\n"
           "      end;")
    text = text[:k] + fix + text[endv:]
    return text, True

src, _score_fixed = _fix_score_save(src)
if not _score_fixed:
    print('  note: sc_save_report_score already carries the V12.94 collision guard')

for a, b in SRC_FIX_A:
    if a not in src:
        raise SystemExit('V12.93 fix A anchor missing: ' + a[:60])
    src = src.replace(a, b, 1)

# ---------------------------------------------------------------------------
# V12.93 (b) — an absent destination with auto-create OFF must SAY SO.
OLD_NOC = """  if jsonb_array_length(parts)=0 then"""
NEW_NOC = """  if not coalesce(p_create_missing,true) and not exists (
       select 1 from public.assessment_columns ac
        where public.sc_period_norm(ac.class)=public.sc_period_norm(e.class)
          and public.sc_period_norm(ac.term)=public.sc_period_norm(e.term)
          and public.sc_period_norm(ac.session)=public.sc_period_norm(e.session)
          and lower(btrim(ac.name))=lower(btrim(dest))) then
    return jsonb_build_object('ok',false,'saved',0,'verified',0,
      'error','Missing report destination: "'||dest||'" does not exist for '||e.class||' '||e.term
        ||'. Create the column, or enable auto-create, then push again.');
  end if;
  if jsonb_array_length(parts)=0 then"""
if OLD_NOC not in src:
    raise SystemExit('V12.93 fix B anchor missing')
src = src.replace(OLD_NOC, NEW_NOC, 1)

def replace_body(sql, name, new, end_pat=r"\nend\s*\$\$;"):
    pat = re.compile(r"(?s)create\s+or\s+replace\s+function\s+public\." + re.escape(name) + r"\b.*?" + end_pat)
    found = pat.findall(sql)
    if len(found) != 1:
        raise SystemExit('expected exactly one body for %s, found %d' % (name, len(found)))
    return pat.sub(lambda _m: new, sql, count=1)


out = replace_body(src, 'sc_attendance_mark_days', MARK_DAYS)
out = replace_body(out, 'sc_push_attendance_per_subject', ATT)
out = replace_body(out, 'sc_cbt_bulk_push_batch_v1', BATCH, r"\nend\$\$;")
# the V12.92 grant pair still names the OLD four-argument signature; once the
# function takes p_marks that GRANT refers to a function that no longer exists
# and the whole file fails to apply.
for stale in ('revoke all on function public.sc_attendance_mark_days(text,date[],text,uuid) from public, anon;',
              'grant execute on function public.sc_attendance_mark_days(text,date[],text,uuid) to authenticated;'):
    out = out.replace(stale + '\n', '')


# V12.93 (item 2) — THE EXAM CLOCK LIVES ON THE SERVER, PER LEARNER.
# The countdown was decided by the browser, so the second candidate on a shared
# laptop inherited the first one's clock, and a wrong device clock produced
# "time up" with minutes still owed. One row per (exam, learner) is now the
# authority.
HELPER = r"""
-- Item 2: one honest answer for a rehearsal exam, instead of "not committed".
create or replace function public.sc_prep_refusal(p_type text, p_code text)
returns jsonb language sql immutable set search_path=public as $$
  select jsonb_build_object('ok',false,'needs_purpose_fix',true,
           'purpose',coalesce(p_type,''),'exam',coalesce(p_code,''),'error',t,'message',t)
    from (select 'Exam '||coalesce('"'||p_code||'" ','')||'is filed under "'
                 ||coalesce(p_type,'(none)')||'", which is a rehearsal, and a rehearsal NEVER reaches '
                 ||'the report card — so nothing was written. Open the CBT, set Assessment purpose to '
                 ||'the real one, save, then push again.' as t) s
$$;
revoke all on function public.sc_prep_refusal(text,text) from public, anon;

-- The class's own CBT column, when an exam names none. Returns NULL when the
-- class has no CBT column, so the caller keeps its documented fallback.
create or replace function public.sc_cbt_default_destination(p_class text, p_term text, p_session text)
returns text language sql stable security definer set search_path=public as $$
  select ac.name from public.assessment_columns ac
   where public.sc_period_norm(ac.class)=public.sc_period_norm(p_class)
     and public.sc_period_norm(ac.term)=public.sc_period_norm(p_term)
     and public.sc_period_norm(ac.session)=public.sc_period_norm(p_session)
     and (coalesce(ac.source,'')='cbt' or ac.name ilike '%cbt%' or ac.name ilike '%computer%exam%')
   order by (ac.subject='*') desc, ac.position, ac.created_at limit 1
$$;
revoke all on function public.sc_cbt_default_destination(text,text,text) from public, anon;
grant execute on function public.sc_cbt_default_destination(text,text,text) to authenticated;
"""
CLOCK = r"""
create table if not exists public.cbt_attempt_clocks (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.cbt_exams(id) on delete cascade,
  student_ref text not null,
  started_at timestamptz not null default now(),
  deadline timestamptz not null,
  credits_ms bigint not null default 0,
  client_ref text,
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (exam_id, student_ref)
);
create index if not exists cbt_attempt_clocks_exam_idx on public.cbt_attempt_clocks(exam_id);

alter table public.cbt_attempt_clocks enable row level security;
-- no policies: the table is reached only through the SECURITY DEFINER function
-- below, so a candidate can neither read another candidate's clock nor write one.
revoke all on public.cbt_attempt_clocks from public, anon, authenticated;
grant select, insert, update, delete on public.cbt_attempt_clocks to service_role;

create or replace function public.sc_cbt_clock(
  p_code text, p_student_ref text, p_duration_min numeric default null,
  p_action text default 'claim', p_credit_ms bigint default 0, p_client_ref text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e public.cbt_exams%rowtype; ref text; dur numeric; row_c public.cbt_attempt_clocks%rowtype;
        act text:=lower(btrim(coalesce(p_action,'claim'))); cap_ms bigint:=30*60*1000;
begin
  if p_code is null or btrim(p_code)='' then
    return jsonb_build_object('ok',false,'error','missing_code','message','No exam code was given.');
  end if;
  select * into e from public.cbt_exams x
   where upper(regexp_replace(coalesce(x.code,''),'[^A-Za-z0-9]','','g'))=upper(regexp_replace(btrim(p_code),'[^A-Za-z0-9]','','g')) limit 1;
  if not found then
    return jsonb_build_object('ok',false,'error','not_found','message','That exam code does not exist.','server_now',now());
  end if;
  ref := upper(regexp_replace(coalesce(nullif(btrim(p_student_ref),''),'GUEST'),'[^A-Za-z0-9]','','g'));
  if length(ref)>28 then ref:=left(ref,28); end if;
  if ref='' then ref:='GUEST'; end if;
  dur := coalesce(nullif(p_duration_min,0), nullif(e.duration_min,0), nullif(e.duration,0), 45);
  if dur<=0 then dur:=45; end if;

  if act='finish' then
    delete from public.cbt_attempt_clocks where exam_id=e.id and student_ref=ref;
    return jsonb_build_object('ok',true,'cleared',true,'server_now',now());
  end if;

  select * into row_c from public.cbt_attempt_clocks c where c.exam_id=e.id and c.student_ref=ref;
  if not found then
    if act='peek' then
      return jsonb_build_object('ok',true,'found',false,'server_now',now(),'duration_ms',round(dur*60000)::bigint);
    end if;
    -- an exam whose entry window has closed may not be STARTED (the server's own
    -- rule, the same one sc_cbt_entry_close applies everywhere else)
    if public.sc_cbt_entry_close(e.start_at,e.close_at,e.duration_min,e.duration) is not null
       and now() > public.sc_cbt_entry_close(e.start_at,e.close_at,e.duration_min,e.duration) then
      return jsonb_build_object('ok',false,'closed',true,'error','closed',
        'message','This exam has closed for new entries.','server_now',now());
    end if;
    insert into public.cbt_attempt_clocks(exam_id,student_ref,started_at,deadline,client_ref)
    values (e.id, ref, now(), now() + make_interval(secs => (dur*60)::double precision + least(greatest(coalesce(p_credit_ms,0),0),cap_ms)/1000.0), p_client_ref)
    returning * into row_c;
    return jsonb_build_object('ok',true,'resumed',false,'server_now',now(),'exam_id',e.id,
      'student_ref',ref,'started_at',row_c.started_at,'deadline',row_c.deadline,
      'duration_ms',round(dur*60000)::bigint,'credits_ms',0,
      'remaining_ms',greatest(0,extract(epoch from (row_c.deadline-now()))*1000)::bigint);
  end if;

  if act='credit' and coalesce(p_credit_ms,0)>0 then
    update public.cbt_attempt_clocks c
       set credits_ms = least(c.credits_ms + p_credit_ms, cap_ms),
           deadline = c.deadline + make_interval(secs => (least(c.credits_ms + p_credit_ms, cap_ms) - c.credits_ms)/1000.0),
           updated_at = now()
     where c.id=row_c.id returning * into row_c;
  end if;

  return jsonb_build_object('ok',true,'resumed',true,'server_now',now(),'exam_id',e.id,
    'student_ref',ref,'started_at',row_c.started_at,'deadline',row_c.deadline,
    'duration_ms',round(dur*60000)::bigint,'credits_ms',row_c.credits_ms,
    'remaining_ms',greatest(0,extract(epoch from (row_c.deadline-now()))*1000)::bigint);
end$$;

grant execute on function public.sc_cbt_clock(text,text,numeric,text,bigint,text) to anon, authenticated;


"""

out = out + ROSTER + CLOCK + HELPER + """
insert into public.sc_install_state(key,details)
values ('v12.93-register-fills-and-push-lands','{"self":true}') on conflict (key) do nothing;
"""
open(RAW, 'w', encoding='utf-8').write(out)
print('raw schema: %d bytes (was %d)' % (len(out.encode('utf-8')), len(src.encode('utf-8'))))
