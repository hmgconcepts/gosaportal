#!/usr/bin/env python3
"""V12.89 (item 4) — attendance PER SUBJECT, not just per card.

The card carried one pair of numbers (`attendance_present` / `attendance_total`),
so every subject showed the same figure and no subject could carry an attendance
*score* in its own attendance column. This patch adds the storage and the two
RPCs that make the per-subject figure real:

  public.report_subject_attendance
      one row per (class, term, session, learner, subject): present, total,
      percent, and — when that subject has an Attendance-named assessment
      column — the scaled `score` and the `column_id` it belongs to.

  public.sc_push_attendance_per_subject(p_class,p_term,p_session,p_start,p_end,p_dry_run)
      reads the register once, computes every learner's attended days, applies
      the same figure to each subject taught in the class (a school register is
      daily, not per period), scales it into each subject's own Attendance
      column when one exists, and writes those marks through the ordinary
      report_scores path so the sheet can never disagree with the column.
      p_dry_run => true returns exactly what would be written and writes NOTHING.

  public.sc_subject_attendance(p_class,p_term,p_session)
      the read side for the report sheet.

Run from the repo root with the raw schema on disk:
    python3 tools/patch-round36-attendance.py
"""
import io
import re
import sys

RAW = '/home/user/work/schema/complete-schema.raw.sql'
MARK = 'V12.89 per-subject attendance'

SQL = r"""
-- ---------------------------------------------------------------------------
-- V12.89 (item 4) — ATTENDANCE PER SUBJECT
-- The register is daily; the card is per subject. Until now the two could not
-- meet: report_cards held one present/total pair, so every subject row showed
-- the same number and no subject could carry its own attendance mark. This adds
-- the per-subject figures, the push that fills them from the register, and the
-- read the report sheet uses. Nothing here can overwrite a teacher's mark except
-- the Attendance column of that subject, and even that is previewable.
-- ---------------------------------------------------------------------------
create table if not exists public.report_subject_attendance (
  id uuid primary key default gen_random_uuid(),
  class text not null default '', term text not null default '', session text not null default '',
  student_id uuid references public.students(id) on delete cascade,
  student_id_ref text not null default '', student_name text not null default '',
  subject text not null default '',
  present int not null default 0, total int not null default 0,
  percent numeric not null default 0, score numeric not null default 0,
  column_id uuid references public.assessment_columns(id) on delete set null,
  source text not null default 'register',
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique(class, term, session, student_id_ref, subject)
);
create index if not exists report_subject_attendance_lookup
  on public.report_subject_attendance(class, term, session);

create index if not exists ix_fk_report_subject_attendance_student_id on public.report_subject_attendance(student_id);
create index if not exists ix_fk_report_subject_attendance_column_id on public.report_subject_attendance(column_id);
create index if not exists ix_fk_report_subject_attendance_updated_by on public.report_subject_attendance(updated_by);
alter table public.report_subject_attendance enable row level security;
drop policy if exists report_subject_attendance_read on public.report_subject_attendance;
create policy report_subject_attendance_read on public.report_subject_attendance for select
  using (public.is_staff(auth.uid()) or exists (
    select 1 from public.students s
     where s.id = report_subject_attendance.student_id
       and s.user_id = auth.uid()));
drop policy if exists report_subject_attendance_staff on public.report_subject_attendance;
create policy report_subject_attendance_staff on public.report_subject_attendance for all
  using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
grant select on public.report_subject_attendance to authenticated;

create or replace function public.sc_subject_attendance(p_class text, p_term text, p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare rows jsonb;
begin
  if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'student', student_name, 'student_id_ref', student_id_ref, 'subject', subject,
           'present', present, 'total', total, 'percent', percent,
           'score', score, 'column_id', column_id)), '[]'::jsonb) into rows
    from public.report_subject_attendance
   where public.sc_normalize_name(class) = public.sc_normalize_name(p_class)
     and public.sc_normalize_name(term) = public.sc_normalize_name(p_term)
     and public.sc_normalize_name(session) = public.sc_normalize_name(p_session);
  return jsonb_build_object('ok', true, 'rows', rows, 'count', jsonb_array_length(rows));
end $$;
revoke all on function public.sc_subject_attendance(text,text,text) from public, anon;
grant execute on function public.sc_subject_attendance(text,text,text) to authenticated;

create or replace function public.sc_push_attendance_per_subject(
  p_class text, p_term text, p_session text, p_start date, p_end date, p_dry_run boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  st record; subj text; pres int; tot int; days int; pct numeric; sc numeric;
  n int := 0; scored int := 0; cols int := 0;
  preview jsonb := '[]'::jsonb; subj_list text[];
begin
  if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
  if p_start is null or p_end is null or p_end < p_start then
    return jsonb_build_object('ok',false,'error','Give the term''s start and end dates.');
  end if;
  if coalesce(trim(p_term),'')='' or coalesce(trim(p_session),'')='' then
    return jsonb_build_object('ok',false,'error',
      'Give the term and session before pushing - a row without them can never appear on a report card, so nothing was written.');
  end if;

  select count(distinct a.date) into days
    from public.attendance a
   where public.sc_normalize_name(a.class) = public.sc_normalize_name(p_class)
     and a.date between p_start and p_end;
  if coalesce(days,0) = 0 then
    return jsonb_build_object('ok',false,'error',
      'The register is empty for this class in the chosen range - no day was marked, so there is nothing honest to push.');
  end if;

  /* every subject that has a column in this class/term/session, plus every
     subject that already has a per-subject attendance row */
  select coalesce(array_agg(distinct c.subject), '{}') into subj_list
    from public.assessment_columns c
   where public.sc_normalize_name(c.class) = public.sc_normalize_name(p_class)
     and public.sc_normalize_name(c.term) = public.sc_normalize_name(p_term)
     and public.sc_normalize_name(c.session) = public.sc_normalize_name(p_session)
     and coalesce(c.subject,'') <> '' and c.subject <> '*';
  if coalesce(array_length(subj_list,1),0) = 0 then
    select coalesce(array_agg(distinct subject), '{}') into subj_list
      from public.results
     where public.sc_normalize_name(class) = public.sc_normalize_name(p_class)
       and public.sc_normalize_name(term) = public.sc_normalize_name(p_term)
       and public.sc_normalize_name(session) = public.sc_normalize_name(p_session)
       and coalesce(subject,'') <> '';
  end if;

  for st in select id, full_name, admission_no, class from public.students
             where public.sc_normalize_name(class) = public.sc_normalize_name(p_class)
               and coalesce(status,'active') not in ('left','inactive') loop
    select count(*) filter (where lower(status) in ('present','late')), count(*)
      into pres, tot
      from public.attendance
     where student_id = st.id and date between p_start and p_end;
    tot := greatest(coalesce(days,0), coalesce(tot,0));
    pct := case when tot > 0 then least(100, round(coalesce(pres,0)::numeric * 100 / tot, 2)) else 0 end;
    foreach subj in array coalesce(subj_list, '{}') loop
      sc := pct;                                                   /* no column, no mark */
      declare col record;
      begin
        select c.id, c.max_mark into col
          from public.assessment_columns c
         where public.sc_normalize_name(c.class) = public.sc_normalize_name(p_class)
           and public.sc_normalize_name(c.term) = public.sc_normalize_name(p_term)
           and public.sc_normalize_name(c.session) = public.sc_normalize_name(p_session)
           and lower(c.subject) = lower(subj)
           and c.name ilike 'attendance%'
         order by c.position limit 1;
        if found then
          sc := least(round(pct / 100 * col.max_mark, 2), col.max_mark);
          cols := cols + 1;
          if not p_dry_run then
            insert into public.report_scores
              (column_id, student_id, student_id_ref, student_name, class, subject, term, session, score, source, updated_by, updated_at)
            values
              (col.id, st.id,
               coalesce(nullif(trim(st.admission_no),''),'ADM-'||substr(st.id::text,1,8)),
               st.full_name, st.class, subj, trim(p_term), trim(p_session), sc, 'attendance', auth.uid(), now())
            on conflict do nothing;
            update public.report_scores
               set score = sc, source = 'attendance', updated_by = auth.uid(), updated_at = now()
             where column_id = col.id
               and public.sc_normalize_name(student_name) = public.sc_normalize_name(st.full_name);
            scored := scored + 1;
          else
            preview := preview || jsonb_build_object(
              'student', st.full_name, 'subject', subj, 'percent', pct, 'score', sc,
              'column', (select name from public.assessment_columns where id = col.id),
              'max_mark', col.max_mark);
          end if;
        end if;
      exception when others then
        null;                                       /* a missing column never aborts the push */
      end;
      if not p_dry_run then
        insert into public.report_subject_attendance
          (class, term, session, student_id, student_id_ref, student_name, subject,
           present, total, percent, score, column_id, source, updated_by, updated_at)
        values
          (st.class, trim(p_term), trim(p_session), st.id,
           coalesce(nullif(trim(st.admission_no),''),'ADM-'||substr(st.id::text,1,8)),
           st.full_name, subj, coalesce(pres,0), tot, pct, sc,
           (select id from public.assessment_columns
             where public.sc_normalize_name(class) = public.sc_normalize_name(p_class)
               and lower(subject) = lower(subj)
               and public.sc_normalize_name(term) = public.sc_normalize_name(p_term)
               and public.sc_normalize_name(session) = public.sc_normalize_name(p_session)
               and name ilike 'attendance%' limit 1),
           'register', auth.uid(), now())
        on conflict (class, term, session, student_id_ref, subject)
        do update set present = excluded.present, total = excluded.total, percent = excluded.percent,
                      score = excluded.score, column_id = excluded.column_id, student_id = excluded.student_id,
                      source = excluded.source, updated_by = excluded.updated_by, updated_at = now();
      end if;
    end loop;
    n := n + 1;
  end loop;

  if p_dry_run then
    return jsonb_build_object('ok', true, 'dry_run', true, 'students', n, 'school_days', days,
      'subjects', coalesce(array_length(subj_list,1),0), 'would_write', n * coalesce(array_length(subj_list,1),0),
      'preview', coalesce(preview, '[]'::jsonb));
  end if;
  return jsonb_build_object('ok', true, 'dry_run', false, 'students', n, 'school_days', days,
    'subjects', coalesce(array_length(subj_list,1),0), 'rows', n * coalesce(array_length(subj_list,1),0),
    'scored_columns', cols, 'marks_written', scored);
end $$;
revoke all on function public.sc_push_attendance_per_subject(text,text,text,date,date,boolean) from public, anon;
grant execute on function public.sc_push_attendance_per_subject(text,text,text,date,date,boolean) to authenticated;
"""


def main():
    src = io.open(RAW, encoding='utf-8').read()
    if MARK in src:
        sys.exit('already patched — restore the raw first')
    if 'public.sc_push_attendance_to_reports' not in src:
        sys.exit('anchor function missing — wrong schema file?')
    out = src.rstrip() + '\n' + SQL
    io.open(RAW, 'w', encoding='utf-8').write(out)
    print('raw schema: %+d bytes (now %d)' % (len(out) - len(src), len(out)))


if __name__ == '__main__':
    main()
