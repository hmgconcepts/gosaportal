#!/usr/bin/env python3
"""V12.89 — round 36 schema patch.

1. `sc_report_guard_prep` no longer turns a report column that was *created* by a
   rehearsal exam into a permanent dead end. It used to raise
   "This is a prep (rehearsal) assessment and may never be written to a report
   card" whenever the DESTINATION COLUMN carried a rehearsal type — which is how
   the bulk CBT push in the screenshot failed for ever, on every push, whatever
   was selected. A report column is report material: the type it carries records
   the exam that created it, not a purpose. The trigger now heals the column
   (clears the stale type) and lets the mark through. Rehearsal EXAMS are still
   refused everywhere by their own guards.
2. The bulk CBT batch heals a stale destination column and reports how many it
   healed, so one column's history can never abort a push again.
"""
import sys

RAW = '/home/user/work/schema/complete-schema.raw.sql'
src = open(RAW, encoding='utf-8').read()
before = len(src)
done = []


def sub(old, new, label):
    global src
    n = src.count(old)
    if n != 1:
        sys.exit('ABORT %s — matched %d times' % (label, n))
    src = src.replace(old, new, 1)
    done.append(label)


# ---------------------------------------------------------------- 1. the trigger
sub(
    "  if public.sc_is_prep_assessment(v_type) then\n"
    "    raise exception using\n"
    "      errcode = 'check_violation',\n"
    "      message = 'This is a prep (rehearsal) assessment and may never be written to a report card. Its scores belong on the prep report.';\n"
    "  end if;\n"
    "  return new;",

    "  -- V12.89 (round 36, item 1) — A REPORT COLUMN IS NEVER A REHEARSAL.\n"
    "  -- This used to RAISE whenever the destination column carried a rehearsal\n"
    "  -- type, so a class whose column had been created by a rehearsal exam in an\n"
    "  -- older build could never receive ANY mark again: every bulk CBT push, every\n"
    "  -- assignment push and every manual entry died with \"This is a prep\n"
    "  -- (rehearsal) assessment and may never be written to a report card\", and\n"
    "  -- nothing at all was committed. The type on a column records the exam that\n"
    "  -- created it, not a purpose.\n"
    "  -- The stale type is now cleared on the spot and the mark is allowed. A\n"
    "  -- rehearsal EXAM still never reaches a report card: the batch excludes it,\n"
    "  -- the single-exam push raises, and the results ledger keeps its own guard.\n"
    "  if public.sc_is_prep_assessment(v_type) then\n"
    "    if tg_argv[0] = 'column' then\n"
    "      update public.assessment_columns set cbt_assessment_type = null\n"
    "       where id = new.column_id and public.sc_is_prep_assessment(coalesce(cbt_assessment_type,''));\n"
    "      return new;\n"
    "    end if;\n"
    "    raise exception using\n"
    "      errcode = 'check_violation',\n"
    "      message = 'This is a prep (rehearsal) assessment and may never be written to a report card. Its scores belong on the prep report.';\n"
    "  end if;\n"
    "  return new;",
    'report-column guard heals instead of refusing')

# ---------------------------------------------------------------- 2. the batch
sub(
    "        created_cols int:=0;saved int:=0;total_results int:=0;skipped_manual int:=0;skipped_unverified int:=0;skipped_unidentified int:=0;skipped_prep int:=0;",
    "        created_cols int:=0;saved int:=0;total_results int:=0;skipped_manual int:=0;skipped_unverified int:=0;skipped_unidentified int:=0;skipped_prep int:=0;healed_cols int:=0;",
    'batch counts the columns it heals')

# unique anchor: the batch's own "missing destination" refusal
sub(
    "    if col.id is null then\n"
    "      if not coalesce(p_create_missing,false) then raise exception 'Missing report destination",

    "    -- V12.89 — a destination column left typed as a rehearsal by an older\n"
    "    -- build is healed here, once, so this batch (and every later push) can\n"
    "    -- use it. Nothing about the mark changes; only the stale label goes.\n"
    "    if col.id is not null and public.sc_is_prep_assessment(coalesce(col.cbt_assessment_type,'')) then\n"
    "      update public.assessment_columns set cbt_assessment_type = null where id = col.id;\n"
    "      col.cbt_assessment_type := null;\n"
    "      healed_cols := healed_cols + 1;\n"
    "    end if;\n"
    "    if col.id is null then\n"
    "      if not coalesce(p_create_missing,false) then raise exception 'Missing report destination",
    'batch heals the destination column')

sub(
    "'attempt_policy',p_attempt_policy,'skipped_prep',skipped_prep,'merge_policy'",
    "'attempt_policy',p_attempt_policy,'skipped_prep',skipped_prep,'healed_columns',healed_cols,'merge_policy'",
    'batch returns healed_columns')

open(RAW, 'w', encoding='utf-8').write(src)
print('raw schema: %+d bytes' % (len(src) - before))
for d in done:
    print('  -', d)
