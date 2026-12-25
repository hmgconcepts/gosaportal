#!/usr/bin/env python3
"""V12.94 (item 9, follow-up) — "days with no register" must see sessions.

The gap report counted DAYS. Now that a day holds a morning and an afternoon,
a day with only the morning taken is not "covered": the afternoon is missing and
the push will score that day on one session instead of two. This rewrites the
report to say which SESSION is missing, distinguishing a day nobody touched from
a day somebody only half-marked.

It replaces the existing definition in place (same signature), so the published
file grows by the difference only — the schema is at the 1 MB Supabase ceiling
and every byte counts.
"""
import sys
RAW = '/home/user/work/schema/complete-schema.raw.sql'

NEW = r"""create or replace function public.sc_attendance_missing_days(
  p_class text, p_term text, p_session text)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare rows jsonb:='[]'::jsonb; part jsonb:='[]'::jsonb; d date; s date; en date; learners int:=0;
  cov jsonb:='{}'::jsonb; k text; has jsonb;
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
  /* which sessions exist on each day — 'am', 'pm', or 'day' (a whole-day mark) */
  select coalesce(jsonb_object_agg(t.k,t.v),'{}'::jsonb) into cov from (
    select to_char(a.date,'YYYY-MM-DD') k,
           jsonb_object_agg(lower(coalesce(nullif(btrim(a.slot),''),'day')),true) v
      from public.attendance a
     where public.sc_normalize_name(a.class)=public.sc_normalize_name(p_class) and a.date between s and en
     group by 1) t;
  for d in select generate_series(s,en,interval '1 day')::date loop
    if extract(dow from d) in (0,6) then continue; end if;
    k:=to_char(d,'YYYY-MM-DD'); has:=coalesce(cov->k,'{}'::jsonb);
    if has ? 'day' then continue; end if;                       -- one whole-day mark covers the day
    if (has ? 'am') and (has ? 'pm') then continue; end if;     -- both sessions taken
    if not (has ? 'am') and not (has ? 'pm') then
      rows:=rows||jsonb_build_object('day',k,'label',to_char(d,'Dy DD Mon'),'missing',jsonb_build_array('am','pm'));
    else
      part:=part||jsonb_build_object('day',k,'label',to_char(d,'Dy DD Mon'),
        'missing',case when has ? 'am' then jsonb_build_array('pm') else jsonb_build_array('am') end);
    end if;
  end loop;
  return jsonb_build_object('ok',true,'learners',learners,'days',rows,'count',jsonb_array_length(rows),
    'partial',part,'partial_count',jsonb_array_length(part),
    'verdict',case when jsonb_array_length(rows)+jsonb_array_length(part)=0
      then 'Every school day has both registers — mornings and afternoons.'
      else jsonb_array_length(rows)||' day(s) with no register, '||jsonb_array_length(part)||' day(s) missing one session.'
    end);
end $$;
"""

def main():
    src = open(RAW, encoding='utf-8').read()
    head = "create or replace function public.sc_attendance_missing_days(\n  p_class text, p_term text, p_session text)\nreturns jsonb language plpgsql "
    i = src.find(head)
    if i < 0:
        print('anchor not found'); return 1
    j = src.find('\nend $$;', i)
    if j < 0:
        print('body end not found'); return 1
    j = src.find('\n', j + 1) + 1
    old = src[i:j]
    if 'partial_count' in old:
        print('already applied'); return 0
    open(RAW, 'w', encoding='utf-8').write(src[:i] + NEW + src[j:])
    print('session-aware gap report: %d B -> %d B (%+d)' % (len(old), len(NEW), len(NEW) - len(old)))
    return 0

if __name__ == '__main__':
    sys.exit(main())
