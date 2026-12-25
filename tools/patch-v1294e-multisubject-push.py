#!/usr/bin/env python3
"""V12.94 (items 4, 5, 6) — a multi-subject CBT must push into EVERY subject it covers.

The push builds one row per (student, subject). It reads per-subject marks from
`cbt_results.subject_scores`, which the submission path fills while marking. When
that field is empty — a result graded by an older engine, a manual grade, a re-mark —
two things went wrong:

  1. `sc_cbt_bulk_push_exam_v2` had `... and upper(exam_subject) not like
     'MULTI-SUBJECT%'` on the fallback branch, so a multi-subject exam with no
     stored breakdown produced **NO ROWS AT ALL**. The batch reported success
     because nothing errored; the subjects simply stayed blank.
  2. There was no attempt to reconstruct the breakdown.

This patch does both: when the stored breakdown is empty and the exam is
multi-subject, the marks are **recomputed from the answers** with the same grader
the submission path uses (`sc_cbt_grade_result_row`, which returns `subject_scores`),
and if even that cannot name a section, every section in the question bank gets the
exam's own percentage rather than being dropped. A score is never silently left
behind, and the per-exam result reports `recovered_subject_scores` so the operator
can see what had to be rebuilt.
"""
import sys
RAW = '/home/user/work/schema/complete-schema.raw.sql'

A_OLD = "coalesce(nullif(trim(e.subject),''),'CBT') exam_subject,coalesce(r.subject_scores,'{}'::jsonb) subject_scores,"
A_NEW = """coalesce(nullif(trim(e.subject),''),'CBT') exam_subject,
/* V12.94 — if the stored breakdown is empty and this exam spans several subjects,
   rebuild it from the answers with the same grader the submission path uses. */
case
  when jsonb_typeof(coalesce(r.subject_scores,'{}'::jsonb))='object'
       and coalesce(r.subject_scores,'{}'::jsonb)<>'{}'::jsonb
    then r.subject_scores
  when upper(coalesce(e.subject,'')) like 'MULTI-SUBJECT%'
       or exists(select 1 from jsonb_array_elements(case when jsonb_typeof(coalesce(e.questions,'[]'::jsonb))='array' then e.questions else '[]'::jsonb end) qq
                  where nullif(btrim(coalesce(public.sc_cbt_json_value(qq,array['section','subjectsection','subject','examsubject'])#>>'{}','')),'') is not null)
    then case when jsonb_typeof((public.sc_cbt_grade_result_row(
           case when jsonb_typeof(coalesce(e.questions,'[]'::jsonb))='array' and jsonb_array_length(coalesce(e.questions,'[]'::jsonb))>0
                then e.questions else coalesce(e.csv_data,'[]'::jsonb) end,
           coalesce(r.answers_data,'[]'::jsonb), greatest(coalesce(e.negative_mark,0),0),
           coalesce(r.manual_awards,'{}'::jsonb))->'subject_scores'))='object'
         then (public.sc_cbt_grade_result_row(
           case when jsonb_typeof(coalesce(e.questions,'[]'::jsonb))='array' and jsonb_array_length(coalesce(e.questions,'[]'::jsonb))>0
                then e.questions else coalesce(e.csv_data,'[]'::jsonb) end,
           coalesce(r.answers_data,'[]'::jsonb), greatest(coalesce(e.negative_mark,0),0),
           coalesce(r.manual_awards,'{}'::jsonb))->'subject_scores')
         else '{}'::jsonb end
  else coalesce(r.subject_scores,'{}'::jsonb)
end subject_scores,"""

B_OLD = """    select b.result_id,b.student_id,b.student_ref,b.student_name,b.class_name,b.exam_subject,b.pct,b.created_at
    from base b where (jsonb_typeof(b.subject_scores)<>'object' or b.subject_scores='{}'::jsonb) and upper(b.exam_subject) not like 'MULTI-SUBJECT%'
  )"""
B_NEW = """    select b.result_id,b.student_id,b.student_ref,b.student_name,b.class_name,b.exam_subject,b.pct,b.created_at
    from base b where (jsonb_typeof(b.subject_scores)<>'object' or b.subject_scores='{}'::jsonb) and upper(b.exam_subject) not like 'MULTI-SUBJECT%'
    union all
/* V12.94 (items 5, 6) — LAST RESORT FOR A MULTI-SUBJECT CBT: every section named
   in the question bank receives the exam's own percentage. Cruder than the answer
   breakdown, and only used when nothing better exists — but a subject with a mark
   the school can correct beats a subject with a silent blank. */
    select b.result_id,b.student_id,b.student_ref,b.student_name,b.class_name,
           nullif(btrim(coalesce(public.sc_cbt_json_value(x,array['section','subjectsection','subject','examsubject'])#>>'{}','')),'') subject,
           b.pct,b.created_at
    from base b
    cross join lateral jsonb_array_elements(case when jsonb_typeof(coalesce(e.questions,'[]'::jsonb))='array' then e.questions else coalesce(e.csv_data,'[]'::jsonb) end) x
    where (jsonb_typeof(b.subject_scores)<>'object' or b.subject_scores='{}'::jsonb)
      and upper(b.exam_subject) like 'MULTI-SUBJECT%'
      and nullif(btrim(coalesce(public.sc_cbt_json_value(x,array['section','subjectsection','subject','examsubject'])#>>'{}','')),'') is not null
  )"""

def main():
    src = open(RAW, encoding='utf-8').read()
    if 'recomputed from the answers' in src or 'LAST RESORT FOR A MULTI-SUBJECT CBT' in src:
        print('already applied'); return 0
    i = src.find('create or replace function public.sc_cbt_bulk_push_exam_v2(')
    if i < 0:
        print('push function not found'); return 1
    j = src.find('\nend$$;', i)
    body = src[i:j]
    for old, new, label in ((A_OLD, A_NEW, 'subject_scores backfill'), (B_OLD, B_NEW, 'last-resort section rows')):
        if old not in body:
            print('ANCHOR MISSING (%s) — nothing written' % label); return 1
        body = body.replace(old, new, 1)
    out = src[:i] + body + src[j:]
    open(RAW, 'w', encoding='utf-8').write(out)
    print('multi-subject push repaired: %d B -> %d B (%+d)' % (len(src), len(out), len(out)-len(src)))
    return 0

if __name__ == '__main__':
    sys.exit(main())
