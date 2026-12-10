#!/usr/bin/env python3
"""V12.90 (item 2) — AN EXAM WINDOW IS WHEN YOU MAY START, NOT WHEN YOU MUST STOP.

The school reported two students in a row on one machine: the first finishes a
25-minute paper, the next logs in and "cannot do anything". The cause was in the
database, not only the page: `sc_cbt_close()` derives a closing instant from
`start_at + duration`, and the public getter refused entry the moment that
instant passed — so a candidate queuing behind a classmate was told the paper
had closed, minutes after it opened.

The rule this patch installs:

  · a CLOSING TIME THE TUTOR TYPED (`close_at`) is a hard stop — entry ends and
    the paper ends, for everyone, when the school says so;
  · a close the server DERIVES from `start + duration` marks the end of the
    window for a candidate who has not begun. A candidate may still start until
    one full paper-length after it (that is how a class rotates through one
    machine), and once they start, their own duration runs.

`sc_cbt_entry_close()` is that instant, and it is the only thing the public
getter and the window state now use to refuse a start. The submission guard
already allowed exactly this much grace (`close + duration + 2`), so the page and
the server finally agree.

Run: python3 tools/patch-round37-cbt-entry.py
"""
import sys

RAW = '/home/user/work/schema/complete-schema.raw.sql'
MARK = 'sc_cbt_entry_close'
src = open(RAW, encoding='utf-8').read()
if MARK in src:
    sys.exit('already patched — restore the raw first')
applied = []


def sub(old, new, label):
    global src
    n = src.count(old)
    if n != 1:
        sys.exit('ABORT %s — matched %d times' % (label, n))
    src = src.replace(old, new, 1)
    applied.append(label)


# ---------------------------------------------------------------- the function
ANCHOR = """revoke all on function public.sc_school_tz() from public, anon;
revoke all on function public.sc_cbt_close(timestamptz, timestamptz, int, int) from public, anon;"""
NEW = """revoke all on function public.sc_school_tz() from public, anon;
revoke all on function public.sc_cbt_close(timestamptz, timestamptz, int, int) from public, anon;
/* V12.90 — the LAST MOMENT A CANDIDATE MAY START.
   A tutor's closing time is a hard stop. A close the server derived from
   start + duration is the end of the window for someone who has not begun; a
   candidate who started inside it keeps their own full duration, so another
   candidate may still start until one paper-length after it. Without this, the
   second learner on a shared machine was told the paper had closed 25 minutes
   after it opened. */
create or replace function public.sc_cbt_entry_close(p_start timestamptz, p_close timestamptz, p_min int, p_dur int)
returns timestamptz language sql immutable parallel safe as $$
select case when p_close is not null then p_close
            else public.sc_cbt_close(p_start, null, p_min, p_dur)
                 + make_interval(mins => coalesce(nullif(p_min, 0), nullif(p_dur, 0), 45))
       end
$$;
revoke all on function public.sc_cbt_entry_close(timestamptz, timestamptz, int, int) from public, anon;
grant execute on function public.sc_cbt_entry_close(timestamptz, timestamptz, int, int) to authenticated, anon;"""
sub(ANCHOR, NEW, 'sc_cbt_entry_close()')

# ---------------------------------------------------------------- the getter
sub("""if public.sc_cbt_close(e.start_at,e.close_at,e.duration_min,e.duration) is not null and now()>public.sc_cbt_close(e.start_at,e.close_at,e.duration_min,e.duration) then return jsonb_build_object('ok',false,'closed',true""",
    """if public.sc_cbt_entry_close(e.start_at,e.close_at,e.duration_min,e.duration) is not null and now()>public.sc_cbt_entry_close(e.start_at,e.close_at,e.duration_min,e.duration) then return jsonb_build_object('ok',false,'closed',true""",
    'the public getter refuses a START, not a sitting')

# ---------------------------------------------------------------- the window state
sub("""declare e record; v_now timestamptz := now(); v_secs int; v_tz text := public.sc_school_tz(); v_close timestamptz;""",
    """declare e record; v_now timestamptz := now(); v_secs int; v_tz text := public.sc_school_tz(); v_close timestamptz; v_entry timestamptz;""",
    'the window state declares the entry instant')

sub("""  v_close := public.sc_cbt_close(e.start_at, e.close_at, e.duration_min, e.duration);
  if coalesce(e.is_archived,false) then""",
    """  v_close := public.sc_cbt_close(e.start_at, e.close_at, e.duration_min, e.duration);
  /* V12.90 - when a candidate may still begin (see sc_cbt_entry_close) */
  v_entry := public.sc_cbt_entry_close(e.start_at, e.close_at, e.duration_min, e.duration);
  if coalesce(e.is_archived,false) then""",
    'the window state computes the entry instant')

sub("""  if v_close is not null and v_now > v_close then
    return jsonb_build_object('state','expired','allow',false,'title',e.title,
      'close_at',e.close_at,'closes_at',v_close,'server_now',v_now,
      'message','This test closed on '||to_char(v_close at time zone v_tz,'Dy DD Mon YYYY "at" HH12:MIam')
             ||'. It can no longer be sat.'); end if;
  return jsonb_build_object('state','open','allow',true,'title',e.title,
    'start_at',e.start_at,'close_at',e.close_at,'closes_at',v_close,'server_now',v_now,
    'seconds_left',case when v_close is null then null
                        else greatest(0, ceil(extract(epoch from (v_close - v_now))))::int end,""",
    """  /* V12.90 - entry ends at the tutor's closing time, or one paper-length after
     the derived window (so a class can rotate through one machine). A candidate
     already sitting is never cut short here: the page keeps their own clock and
     only a typed closing time stops them. */
  if v_entry is not null and v_now > v_entry then
    return jsonb_build_object('state','expired','allow',false,'title',e.title,
      'close_at',e.close_at,'closes_at',v_close,'entry_ends',v_entry,'server_now',v_now,
      'message','This test closed on '||to_char(v_entry at time zone v_tz,'Dy DD Mon YYYY "at" HH12:MIam')
             ||'. It can no longer be started.'); end if;
  return jsonb_build_object('state','open','allow',true,'title',e.title,
    'start_at',e.start_at,'close_at',e.close_at,'closes_at',v_close,'entry_ends',v_entry,'server_now',v_now,
    'entry_window_passed',case when v_close is not null and v_now > v_close then true else false end,
    'seconds_left',case when v_entry is null then null
                        else greatest(0, ceil(extract(epoch from (v_entry - v_now))))::int end,""",
    'the window state reports the entry instant, not the sitting end')

open(RAW, 'w', encoding='utf-8').write(src)
print('raw schema: %d bytes' % len(src))
for a in applied:
    print('  -', a)
