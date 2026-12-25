#!/usr/bin/env python3
"""V12.94 (item 9) — 45 school days means 90 chances, not 45.

The push divided by the days a register exists. That is honest for a school that
marks once a day, but this school marks a morning and an afternoon: 45 school
days are 90 attendances, and a learner who attended 78 of them is at 86.7%, not
at 100% because "every day with a register is present".

The denominator is now the term's SCHOOL DAYS x the number of sessions the school
actually keeps (2 when AM/PM registers exist for the class, 1 otherwise), so the
figure on the card answers the question the head teacher asks — "how many of the
90 times was this child in school?" — and a partly-marked term can no longer
inflate it.
"""
import sys
RAW = '/home/user/work/schema/complete-schema.raw.sql'

OLD_DECL = "declare st record; subj text; pres int; tot int; days int; pct numeric; sc numeric; cmx numeric;"
NEW_DECL = "declare st record; subj text; pres int; tot int; days int; pct numeric; sc numeric; cmx numeric;\n  sess_per_day int := 1; reg_sessions int := 0;"

OLD_COUNT = """    select count(*) filter (where lower(status) in ('present','late')), count(*) into pres, tot
      from public.attendance where student_id=st.id and date between p_start and p_end;
    learners:=learners+1;
    tot:=greatest(coalesce(days,0),coalesce(tot,0));"""
NEW_COUNT = """    select count(*) filter (where lower(status) in ('present','late')) into pres
      from public.attendance where student_id=st.id and date between p_start and p_end;
    learners:=learners+1;
    /* V12.94 (item 9) — the denominator is what the school COULD have recorded:
       school days x sessions per day. 45 days, two sessions = 90. A day with no
       register is not a day the learner was absent, but it is also not a day they
       attended: it simply stays in the denominator as an unrealised chance, which
       is exactly how the school counts it on paper. */
    tot:=coalesce(days,0) * greatest(1, coalesce(sess_per_day,1));"""

OLD_DAYS = """  select count(distinct a.date) into days from public.attendance a
   where public.sc_normalize_name(a.class)=public.sc_normalize_name(p_class) and a.date between p_start and p_end;"""
NEW_DAYS = """  select count(distinct a.date) into days from public.attendance a
   where public.sc_normalize_name(a.class)=public.sc_normalize_name(p_class) and a.date between p_start and p_end;
  /* how many sessions a day does THIS school keep? Two when it marks mornings and
     afternoons, one when it marks a single register a day. */
  select count(*) into reg_sessions from public.attendance a2
   where public.sc_normalize_name(a2.class)=public.sc_normalize_name(p_class)
     and a2.date between p_start and p_end and lower(coalesce(a2.slot,'day')) in ('am','pm');
  sess_per_day := case when coalesce(reg_sessions,0) > 0 then 2 else 1 end;"""

def main():
    src = open(RAW, encoding='utf-8').read()
    if 'sess_per_day int := 1' in src:
        print('already applied'); return 0
    # locate the push function, then edit inside it
    i = src.find('create or replace function public.sc_push_attendance_per_subject(')
    if i < 0:
        print('push function not found'); return 1
    j = src.find('\nend $$;', i)
    body_start, body_end = i, j
    body = src[body_start:body_end]
    for old, new, label in ((OLD_DECL, NEW_DECL, 'declarations'),
                            (OLD_DAYS, NEW_DAYS, 'school days / sessions per day'),
                            (OLD_COUNT, NEW_COUNT, 'per-learner counting')):
        if old not in body:
            print('ANCHOR MISSING (%s) — nothing written' % label); return 1
        body = body.replace(old, new, 1)
    # report the denominator in the result so the page can print "78 of 90"
    tail_old = "return jsonb_build_object('ok',true,"
    k = body.rfind(tail_old)
    if k > 0:
        body = body[:k] + "return jsonb_build_object('ok',true,'sessions_per_day',sess_per_day,'school_days',days," + body[k+len(tail_old):]
    out = src[:body_start] + body + src[body_end:]
    if len(out) <= len(src):
        print('REFUSING: the edit did not grow the function as expected'); return 1
    open(RAW, 'w', encoding='utf-8').write(out)
    print('session denominator installed: %d B -> %d B (%+d)' % (len(src), len(out), len(out)-len(src)))
    return 0

if __name__ == '__main__':
    sys.exit(main())
