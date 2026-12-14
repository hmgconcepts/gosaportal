#!/usr/bin/env python3
"""V12.94 (items 6, 8) — a push may never invent a column.

The report card reads the columns the ADMIN designed. A push that creates its own
column is therefore not "helpful": it writes a mark the card will never show, which
is exactly the "it said success but the card is blank" report. Two sites did it:

  * `sc_push_attendance_per_subject` inserts an 'Attendance' column (max 100) when
    none matches;
  * `sc_cbt_push_columns_v3` inserts a column for the exam's destination heading.

Both now write ONLY into a column that already exists, and return the destinations
they could not find in `missing_destinations`, so the operator is told which heading
to add in Settings instead of being given a silent orphan.
"""
import sys
RAW = '/home/user/work/schema/complete-schema.raw.sql'

ATT_OLD = """      if cid is null and not p_dry_run then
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
         and public.sc_normalize_name(c.session)=public.sc_normalize_name(p_session)"""
ATT_NEW = """      /* V12.94 (items 6, 8) — NO AUTOMATIC COLUMN. If the admin's sheet has no
         Attendance heading for this class/term/session/subject, say so and skip;
         inventing one writes a mark the card can never show. */
      if cid is null then
        missing:=missing||(subj||' → '||coalesce(nullif(btrim(p_column),''),'Attendance'));
        continue;
      end if;
      select c.id,c.max_mark into cid,cmx from public.assessment_columns c
       where public.sc_normalize_name(c.class)=public.sc_normalize_name(p_class)
         and public.sc_normalize_name(c.term)=public.sc_normalize_name(p_term)
         and public.sc_normalize_name(c.session)=public.sc_normalize_name(p_session)"""

CBT_START = "      exit when cid is not null or i=2 or not coalesce(p_create_missing,true);"
CBT_END = "      get diagnostics att=row_count; cc:=cc+att;"
CBT_NEW = """      exit when cid is not null or i=2;
      /* V12.94 (items 6, 8) — the destination column must already exist. It is
         reported, never created: a column the admin did not design is a column the
         report card does not print. */
      missing_dest:=missing_dest||(subj||' → '||dest);
      exit;"""

def main():
    src = open(RAW, encoding='utf-8').read()
    if 'NO AUTOMATIC COLUMN' in src and 'must already exist' in src:
        print('already applied'); return 0
    # ---- attendance push ----
    if ATT_OLD not in src:
        print('ANCHOR MISSING (attendance auto-create)'); return 1
    src = src.replace(ATT_OLD, ATT_NEW, 1)
    # declare the collector + report it
    old_decl = "declare st record; subj text; pres int; tot int; days int; pct numeric; sc numeric; cmx numeric;"
    if old_decl not in src:
        print('ANCHOR MISSING (attendance declarations)'); return 1
    src = src.replace(old_decl, old_decl + "\n  missing text[]:='{}';", 1)
    old_ret = "  return jsonb_build_object('ok',n>0,'sessions_per_day',sess_per_day,"
    if old_ret not in src:
        print('ANCHOR MISSING (attendance return)'); return 1
    src = src.replace(old_ret, "  return jsonb_build_object('ok',n>0,'missing_destinations',to_jsonb(missing),'sessions_per_day',sess_per_day,", 1)

    # ---- CBT push ----
    i = src.find(CBT_START)
    if i < 0:
        print('ANCHOR MISSING (cbt create_missing)'); return 1
    j = src.find(CBT_END, i)
    if j < 0:
        print('ANCHOR MISSING (cbt create_missing tail)'); return 1
    j += len(CBT_END)
    src = src[:i] + CBT_NEW + src[j:]
    # declare + report it in sc_cbt_push_columns_v3
    v3 = src.find('create or replace function public.sc_cbt_push_columns_v3(')
    k = src.find('declare ', v3)
    if k < 0:
        print('ANCHOR MISSING (v3 declare)'); return 1
    src = src[:k] + 'declare missing_dest text[]:=\'{}\'; ' + src[k+len('declare '):]
    # its success return
    ret = src.find("return jsonb_build_object('ok',true", v3)
    if ret < 0:
        print('ANCHOR MISSING (v3 return)'); return 1
    src = src[:ret] + "return jsonb_build_object('missing_destinations',to_jsonb(missing_dest)," + src[ret+len("return jsonb_build_object("):]
    open(RAW, 'w', encoding='utf-8').write(src)
    print('auto-creation removed from both pushes')
    return 0

if __name__ == '__main__':
    sys.exit(main())
