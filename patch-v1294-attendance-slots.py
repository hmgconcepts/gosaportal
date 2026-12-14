#!/usr/bin/env python3
"""V12.94 (item 9) — a school day has TWO attendances: morning and afternoon.

A learner can be present at 8am and absent at 2pm (or the reverse — sent home
sick, arrived after break). One row per learner per DAY cannot express that, so
this patch gives `public.attendance` a `slot` ('am', 'pm', or 'day' for a single
whole-day mark and for every row written before this release) and moves the
uniqueness from (student_id, date) to (student_id, date, slot).

The push maths needs no change and is now correct by construction: the RPC
already scores present+late over *recorded rows* in the range, so two sessions a
day means present-in-both = 100%, present-in-one = 50% — which is exactly the
truth, and old single-row days keep scoring exactly as they did.
"""
import re, sys
RAW = '/home/user/work/schema/complete-schema.raw.sql'

SQL = r"""

-- =====================================================================
-- V12.94 (item 9) — MORNING AND AFTERNOON ATTENDANCE
-- A school day is attended in two sessions. Attendance taken once a day can
-- only ever say "here or not here"; it cannot record the learner who came in
-- the morning and was collected at break. `slot` adds the second dimension.
-- Existing rows become 'day' — one whole-day mark — so no history is lost and
-- every figure already pushed to a report card stays identical.
-- =====================================================================
alter table if exists public.attendance add column if not exists slot text;
update public.attendance set slot = 'day' where slot is null or btrim(slot) = '';
alter table if exists public.attendance alter column slot set default 'day';
alter table if exists public.attendance alter column slot set not null;
alter table if exists public.attendance drop constraint if exists attendance_student_date_unique;
alter table if exists public.attendance drop constraint if exists attendance_student_slot_unique;
alter table if exists public.attendance drop constraint if exists attendance_slot_check;
alter table if exists public.attendance
  add constraint attendance_slot_check check (lower(btrim(slot)) in ('am','pm','day'));
alter table if exists public.attendance
  add constraint attendance_student_slot_unique unique (student_id, date, slot);
create index if not exists attendance_class_date_slot_idx
  on public.attendance (class, date, slot);

-- The day marker now has to name the session it is writing. Omitting p_slot
-- keeps the old whole-day behaviour, so every existing caller and every page
-- that has not been updated yet goes on working unchanged.
drop function if exists public.sc_attendance_mark_days(text,date[],text,uuid,jsonb);
create or replace function public.sc_attendance_mark_days(
  p_class text, p_days date[], p_status text default 'present', p_learner uuid default null,
  p_marks jsonb default null, p_slot text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare n int:=0; d date; st record; m jsonb;
v text:=lower(btrim(coalesce(nullif(p_status,''),'present')));
sl text:=lower(btrim(coalesce(nullif(p_slot,''),'day')));
begin
if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
if coalesce(array_length(p_days,1),0)=0 then return jsonb_build_object('ok',false,'error','Choose at least one day.'); end if;
if v not in ('present','absent','late','excused') then
return jsonb_build_object('ok',false,'error','Status must be present, absent, late or excused.'); end if;
if sl not in ('am','pm','day') then
return jsonb_build_object('ok',false,'error','The session must be am (morning), pm (afternoon) or day (whole day).'); end if;
for d in select unnest(p_days) loop
if p_marks is not null and jsonb_typeof(p_marks)='array' and jsonb_array_length(p_marks)>0 then
for m in select * from jsonb_array_elements(p_marks) loop
continue when coalesce(m->>'student_id','')='';
insert into public.attendance(student_id,class,date,status,recorded_by,created_at,slot)
select st2.id,st2.class,d,lower(btrim(coalesce(nullif(m->>'status',''),v))),auth.uid(),now(),sl
from public.students st2 where st2.id=(m->>'student_id')::uuid
on conflict (student_id,date,slot) do update set status=excluded.status, recorded_by=excluded.recorded_by;
if found then n:=n+1; end if;   -- count what was written, not what was asked for
end loop;
else
for st in select id,class from public.students
where public.sc_normalize_name(class)=public.sc_normalize_name(p_class)
and (p_learner is null or id=p_learner)
and coalesce(status,'active') not in ('left','inactive') loop
insert into public.attendance(student_id,class,date,status,recorded_by,created_at,slot)
values(st.id,st.class,d,v,auth.uid(),now(),sl)
on conflict (student_id,date,slot) do update set status=excluded.status, recorded_by=excluded.recorded_by;
if found then n:=n+1; end if;
end loop;
end if;
end loop;
return jsonb_build_object('ok',true,'marked',n,'days',coalesce(array_length(p_days,1),0),'status',v,'slot',sl);
end $$;
revoke all on function public.sc_attendance_mark_days(text,date[],text,uuid,jsonb,text) from public, anon;
grant execute on function public.sc_attendance_mark_days(text,date[],text,uuid,jsonb,text) to authenticated;

-- A read model for the register: one line per learner per day with BOTH
-- sessions side by side, so the page can show morning and afternoon without
-- sorting client-side (and without a second round trip per learner).
create or replace function public.sc_attendance_register(p_class text, p_day date)
returns jsonb language plpgsql security definer set search_path=public as $$
declare out_rows jsonb:='[]'::jsonb;
begin
if not public.is_staff(auth.uid()) then return jsonb_build_object('ok',false,'error','Staff/admin only.'); end if;
if p_day is null then return jsonb_build_object('ok',false,'error','Pick a day.'); end if;
select coalesce(jsonb_agg(jsonb_build_object(
 'student_id', s.id, 'full_name', s.full_name, 'admission_no', s.admission_no,
 'am', am.status, 'pm', pm.status, 'day', dy.status) order by s.full_name),'[]'::jsonb) into out_rows
from public.students s
left join public.attendance am on am.student_id=s.id and am.date=p_day and lower(am.slot)='am'
left join public.attendance pm on pm.student_id=s.id and pm.date=p_day and lower(pm.slot)='pm'
left join public.attendance dy on dy.student_id=s.id and dy.date=p_day and lower(dy.slot)='day'
where public.sc_normalize_name(s.class)=public.sc_normalize_name(p_class)
  and coalesce(s.status,'active') not in ('left','inactive');
return jsonb_build_object('ok',true,'day',to_char(p_day,'YYYY-MM-DD'),'rows',out_rows,
 'count',jsonb_array_length(out_rows));
end $$;
revoke all on function public.sc_attendance_register(text,date) from public, anon;
grant execute on function public.sc_attendance_register(text,date) to authenticated;
"""

OLD_HEAD = "create or replace function public.sc_attendance_mark_days(\n  p_class text, p_days date[], p_status text default 'present', p_learner uuid default null,\n  p_marks jsonb default null)"
OLD_TAIL = "grant execute on function public.sc_attendance_mark_days(text,date[],text,uuid,jsonb) to authenticated;"

def _retire_old_mark_days(text):
    """The 5-argument body is dead the moment the 6-argument one exists, and it
    still compiles against a uniqueness key that no longer exists. Retire it here
    rather than shipping 2.6 KB of code that would fail if it were ever called."""
    i = text.find(OLD_HEAD)
    if i < 0:
        return text, 0
    j = text.find(OLD_TAIL, i)
    if j < 0:
        return text, 0
    j += len(OLD_TAIL)
    return text[:i] + text[j:], j - i

def main():
    src = open(RAW, encoding='utf-8').read()
    src, cut = _retire_old_mark_days(src)
    if cut:
        open(RAW, 'w', encoding='utf-8').write(src)
        print('retired the superseded 5-argument sc_attendance_mark_days (%d bytes)' % cut)
    if 'V12.94 (item 9) — MORNING AND AFTERNOON ATTENDANCE' in src:
        print('already applied'); return 0
    open(RAW, 'w', encoding='utf-8').write(src + SQL)
    print('appended attendance-slot block to raw (%d bytes -> %d)' % (len(src), len(src)+len(SQL)))
    return 0

if __name__ == '__main__':
    sys.exit(main())
