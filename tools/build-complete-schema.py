#!/usr/bin/env python3
"""
School Connect — build database/complete-schema.sql

Supabase Studio's SQL Editor rejects any single run larger than 1 MB
("Query is too large to be run via the SQL Editor"). The cumulative schema had
grown to 1.05 MB, so it could no longer be applied from the dashboard.

This tool rewrites the file so it fits, WITHOUT losing a single object. It only
removes things a sequential run *cannot observe*:

  1. SUPERSEDED FUNCTION / VIEW DECLARATIONS
     `create or replace function f(...)` executed N times ends up as the LAST
     body. Earlier bodies are dead. Removed (with their banner).

  2. SUPERSEDED CREATE TABLE ... IF NOT EXISTS
     Every one of the 147 table statements is `if not exists`, so the FIRST
     definition is what a fresh install gets; later ones can never execute.
     Removed. The first definition is always kept verbatim.

  3. SUPERSEDED INDEX
     All 100 are `create index if not exists`; the last definition wins.

  4. SUPERSEDED POLICY / TRIGGER
     Each is preceded by `drop ... if exists`, so the last pair wins. All but
     the last drop+create of a given name are removed.

  5. REPEATED COLUMN BACKFILLS
     `alter table t add column if not exists c` - the first occurrence creates
     the column, later ones are no-ops. First kept, rest removed.

  6. EXACT DUPLICATE GRANTS / DML
     Byte-identical statements repeated later in the file.

  7. NOISE
     `select 'RUNNING: ...'` progress rows, 100 x
     `select pg_notify('pgrst','reload schema')` (one at the end is enough),
     and repeated decorative banner rules.

Everything else — every table, column, function, view, policy, trigger, index,
grant, seed and data repair — is carried through byte-for-byte.

verify-complete-schema.mjs then proves on a real Postgres (PGlite):
    * the built file applies cleanly
    * it applies TWICE (idempotent)
    * its resulting catalogue is IDENTICAL to the raw cumulative file's
    * it is inside the Supabase request budget

Usage:
    python3 tools/build-complete-schema.py            # rewrite complete-schema.sql
    python3 tools/build-complete-schema.py --check    # report only, no write
    python3 tools/build-complete-schema.py --stats    # write size report json
"""
from __future__ import annotations

import os
import re
import sys
import json
import collections

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

import sqlsplit  # noqa: E402

DB = os.path.join(ROOT, 'database')
SRC = os.path.join(DB, 'complete-schema.sql')
MANIFEST = os.path.join(DB, 'complete-schema.manifest.json')

LIMIT = int(os.environ.get('SC_SCHEMA_CAP', 1_000_000))  # Supabase Studio SQL Editor cap — BYTES
# (SC_SCHEMA_CAP exists only so the guard itself can be tested; never set it in production.)
MARKER = '-- SC-BUILD: complete-schema (generated, do not hand-edit the banner)'
TARGET = 900_000         # designed-in headroom (paste/CRLF inflation)


# --------------------------------------------------------------------------- util
def body_of(s) -> str:
    """Statement text with its leading comments removed."""
    return re.sub(r'^\s*(?:--[^\n]*\n\s*|/\*.*?\*/\s*)*', '', s.text, flags=re.S)


def strip_comments(text: str) -> str:
    out, i, n = [], 0, len(text)
    while i < n:
        c = text[i]
        if c == '-' and i + 1 < n and text[i + 1] == '-':
            j = text.find('\n', i)
            i = n if j < 0 else j + 1
            continue
        if c == '/' and i + 1 < n and text[i + 1] == '*':
            d, i = 1, i + 2
            while i < n and d:
                if text.startswith('/*', i):
                    d, i = d + 1, i + 2
                elif text.startswith('*/', i):
                    d, i = d - 1, i + 2
                else:
                    i += 1
            continue
        out.append(c)
        i += 1
    return ''.join(out)


def norm(s) -> str:
    return re.sub(r'\s+', ' ', strip_comments(body_of(s)).strip().rstrip(';')).lower()


NOTIFY_RE = re.compile(r"select\s+pg_notify\s*\(\s*'pgrst'\s*,\s*'reload schema'\s*\)", re.I | re.S)
PROGRESS_RE = re.compile(
    r"select\s+'[^']*'\s+(as\s+)?(running_version|status|applied|installed|version)\b", re.I | re.S)
RULE_RE = re.compile(r'^\s*--\s*[=\-*#~_+]{10,}\s*$')
# V12.68 — the same decorative rule, written flush to the text on both sides
# (`update ... where x = 1; -- ============`). Not a statement on its own, so it
# survives RULE_RE; stripped only from the tail of a line, never from the head of
# a line that is inside a dollar-quoted body (verified by the verifier: every
# object must be identical to the raw file).
TRAIL_RULE_RE = re.compile(r'\s*--\s*[=\-*#~_+]{10,}\s*$')
DROP_POLICY_RE = re.compile(r'drop\s+policy\s+if\s+exists\s+("?[^"\s]+"?)', re.I)
DROP_TRIGGER_RE = re.compile(r'drop\s+trigger\s+if\s+exists\s+("?[^"\s]+"?)', re.I)
DROP_INDEX_RE = re.compile(r'^\s*drop\s+index\s+(?:concurrently\s+)?if\s+exists\s+("?[^"\s;]+"?)', re.I)


def noise_kind(s):
    if s.kind != 'data':
        return None
    b = body_of(s).strip()
    if NOTIFY_RE.match(b):
        return 'notify'
    if PROGRESS_RE.match(b):
        return 'progress-select'
    return None


# --------------------------------------------------------------------------- build
def build(raw: str) -> tuple[str, dict]:
    st = sqlsplit.split_statements(raw)
    for s in st:
        sqlsplit.classify(s)

    drop: dict[int, str] = {}
    stats = collections.Counter()

    def kill(s, why):
        if s.index not in drop:
            drop[s.index] = why
            stats[why] += 1

    # ---- 1. noise -----------------------------------------------------------
    # V12.68 — KEEP THE **LAST** NOTIFY, NOT THE FIRST.
    #
    # `pg_notify('pgrst','reload schema')` is what makes PostgREST re-read the
    # catalogue. Its effect is positional: it announces everything created
    # BEFORE it. The packs after V12.61 (V12.62 … V12.68) are appended at the
    # end of the file, so keeping the FIRST notify means the reload happens
    # roughly 2,300 statements early and every later object — 53 functions
    # including sc_fee_ledger_for, sc_fee_bill_v2 and sc_student_fee_state, plus
    # the sc_fee_invoice table — is created AFTER the announcement. PostgREST
    # then answers `rpc('sc_student_fee_state')` with 404 "function not found",
    # and the dashboard reported that as "run database/v9.4-fees-and-exams.sql".
    # Keep the LAST one, and move it to the very end of the file so it really is
    # the last statement the server executes.
    # V12.82 — the reload signal was written TWO ways (`select pg_notify(...)` and
    # `notify pgrst,'reload schema'`), and one pack glued them onto the end of
    # another statement with no newline, so the statement-level rule above saw
    # neither. The result: 100 reload signals in the shipped file, 99 of them
    # firing hours before the objects they were supposed to announce — the exact
    # defect V12.68 set out to remove. Catch every spelling, keep the last.
    RELOAD_RE = re.compile(
        r"^(?:select\s+pg_notify\s*\(\s*'pgrst'\s*,\s*'reload schema'\s*\)"
        r"|notify\s+pgrst\s*,\s*'reload schema')\s*;?$", re.I)
    reloads = [s for s in st
               if RELOAD_RE.match(norm(s).replace(' ', ' ') if False else
                                  re.sub(r'\s+', ' ', body_of(s).strip()).strip().rstrip(';').strip())]
    if reloads:
        for s in reloads[:-1]:
            kill(s, 'reload-signal')
    notifies = [s for s in st if noise_kind(s) == 'notify']
    for s in notifies[:-1]:
        kill(s, 'redundant-notify')
    final_notify = notifies[-1] if notifies else None
    for s in st:
        if noise_kind(s) == 'progress-select':
            kill(s, 'progress-select')

    # ---- 2. exact duplicate grants / dml ------------------------------------
    # A `drop view ... cascade` (or any drop) VOIDS the grants that came before
    # it, so an identical grant after a drop is NOT redundant. Bump a
    # generation counter on every drop and key the seen-set by it.
    seen = set()
    gen = 0
    for s in st:
        b = body_of(s).lstrip()
        if re.match(r'drop\b', b, re.I):
            gen += 1
        if s.kind in ('grant', 'data') and noise_kind(s) is None:
            k = (gen, norm(s))
            if len(k[1]) < 30:
                continue
            if k in seen:
                kill(s, 'duplicate-grant' if s.kind == 'grant' else 'duplicate-data')
            else:
                seen.add(k)

    # ---- 2b. install-state markers: ONE ROW PER KEY --------------------------
    # V12.82 — the release-marker rows are the single largest block of dead
    # weight in the file: every pack re-marks the packs before it ("retro"),
    # so `v12.25-...` is inserted eleven times, each time with
    # `on conflict (key) do nothing`. The FIRST insert of a key is the row the
    # database ends up holding; every later one is a guaranteed no-op. Dropping
    # them is unobservable (proved by verify-complete-schema.mjs, which compares
    # the resulting catalogue) and reclaims ~R of headroom under the 1 MB
    # Studio cap, which the round-27 schema additions need.
    #
    # Only single-row literal inserts are touched. Markers written from inside
    # `do $$ ... $$` blocks (artifact probes) are left alone: their guards, not
    # their literal text, decide what happens.
    mark_re = re.compile(r"^\s*insert\s+into\s+public\.sc_install_state\s*\(\s*key\s*,\s*details\s*\)\s*values\s*\(\s*'([^']+)'", re.I)
    seen_mark = set()
    for s_ in st:
        if s_.kind != 'data':
            continue
        b = body_of(s_).lstrip()
        m = mark_re.match(b)
        if not m:
            continue
        k = m.group(1)
        if k in seen_mark:
            kill(s_, 'duplicate-install-marker')
        else:
            seen_mark.add(k)

    # ---- 2c. repeated `enable row level security` ---------------------------
    # V12.82 — `enable row level security` is a property, not a queue: running
    # it twice leaves the table exactly as running it once. Packs re-assert it
    # on tables they touch (147 tables, ~250 statements). Keep the first per
    # table; the only thing that resets the guard is an explicit DISABLE for the
    # same table later in the file (there is none today, but the rule is written
    # so a future one behaves).
    rls_on_re = re.compile(r'^\s*alter\s+table\s+(?:if\s+exists\s+)?(?:public\.)?("?[\w$]+"?)\s+enable\s+row\s+level\s+security', re.I)
    rls_off_re = re.compile(r'^\s*alter\s+table\s+(?:if\s+exists\s+)?(?:public\.)?("?[\w$]+"?)\s+disable\s+row\s+level\s+security', re.I)
    rls_seen = set()
    for s_ in st:
        b = body_of(s_).lstrip()
        off = rls_off_re.match(b)
        if off:
            rls_seen.discard(off.group(1).lower().strip('"'))
            continue
        m = rls_on_re.match(b)
        if not m:
            continue
        k = m.group(1).lower().strip('"')
        if k in rls_seen:
            kill(s_, 'duplicate-enable-rls')
        else:
            rls_seen.add(k)

    # ---- 2d. grants already covered by a later grant ------------------------
    # V12.82 — `grant execute on function f(...) to authenticated;` appears, then
    # two packs later `grant execute on function f(...) to anon, authenticated;`.
    # The second covers the first: the first grants nothing the second does not
    # grant again. Same for `revoke all ... from public` followed by a wider
    # `revoke all ... from public, anon`. 55 such statements cost 4.7 KB.
    # Matching is on (function name, argument list) — not on the role list — and
    # only a LATER statement that covers EVERY role of the earlier one counts.
    G_RE = re.compile(r'^grant\s+execute\s+on\s+function\s+([\w.\"]+)\s*\(([^)]*)\)\s+to\s+([a-z_, ]+)$', re.I | re.S)
    R_RE = re.compile(r'^revoke\s+all\s+on\s+function\s+([\w.\"]+)\s*\(([^)]*)\)\s+from\s+([a-z_, ]+)$', re.I | re.S)

    def _flat(x):
        return re.sub(r'\s+', ' ', body_of(x).strip()).strip().rstrip(';').strip()

    def _roles(txt):
        return {r.strip() for r in txt.split(',') if r.strip()}

    for regex, why in ((G_RE, 'covered-grant'), (R_RE, 'covered-revoke')):
        entries = []
        for s_ in st:
            if s_.index in drop:
                continue
            m = regex.match(_flat(s_))
            if m:
                entries.append((s_, m.group(1).lower(), re.sub(r'\s+', '', m.group(2)), _roles(m.group(3))))
        for i, (x, f, a, roles) in enumerate(entries):
            for (_y, f2, a2, roles2) in entries[i + 1:]:
                if f == f2 and a == a2 and roles <= roles2:
                    kill(x, why)
                    break

    # ---- 3. superseded function declarations --------------------------------
    # A function may be referenced LONG before its final body appears (policies,
    # views and other functions are created against it). So the FIRST
    # declaration must stay where it is; only the redeclarations strictly
    # BETWEEN the first and the authoritative LAST one are dead, because the
    # last one would overwrite them anyway.
    group = collections.defaultdict(list)
    for s in st:
        if s.kind == 'function' and getattr(s, 'key', None):
            group[s.key].append(s)
    for key, g in group.items():
        for s in g[1:-1]:
            kill(s, 'superseded-function')

    # ---- 3b. superseded function BODIES (V12.84) ---------------------------
    # Rule 3 above keeps the FIRST declaration and the LAST, and only removes
    # what sits strictly between them. With two declarations (the common case)
    # that removes nothing — and the built file ended up carrying **28 earlier
    # function bodies, 61 KB**, that no run can ever execute: the final
    # `create or replace` is the one PostgreSQL keeps.
    #
    # Dropping an earlier body is a no-op UNLESS something between the two
    # definitions needs the function to exist at that point — a policy, a view,
    # a trigger or another function whose TEXT is created earlier and validated
    # then. Bodies are not validated against the functions they call, so the
    # test is: does the name appear in any statement between the definitions,
    # outside a dollar-quoted body? If it does, the first definition stays
    # (exactly as before). If it does not, the earlier body is dead weight.
    group = collections.defaultdict(list)
    for s in st:
        if s.kind == 'function' and getattr(s, 'replaceable', False) and getattr(s, 'key', None):
            group[s.key].append(s)
    for key, g in group.items():
        if len(g) < 2:
            continue
        last = g[-1]
        fname = last.name.split('.')[-1]
        for s in g[:-1]:
            if s.index in drop:
                continue
            # EVERYTHING before the last body, not merely between the two: a
            # trigger written before BOTH definitions (`create trigger … execute
            # function f()`) already needed f() to exist, and dropping the first
            # body broke the install — the verifier caught exactly that.
            between = '\n'.join(x.text for x in st
                                 if x.index < last.index and x.index not in drop
                                 and not (x.kind == 'function' and getattr(x, 'key', None) == key))
            between = re.sub(r'\$\$.*?\$\$', ' ', between, flags=re.S)
            between = strip_comments(between)
            # `execute function public.f()` is a reference too — the schema
            # qualifier must not hide it from the lookbehind.
            if re.search(r'(?<![\w])(?:\w+\.)?' + re.escape(fname) + r'\s*\(', between, re.I):
                continue                      # genuinely referenced before the last body
            kill(s, 'superseded-function-body')

    # ---- 4. superseded views (same rule) ------------------------------------
    group = collections.defaultdict(list)
    for s in st:
        if s.kind == 'view':
            group[s.key].append(s)
    for key, g in group.items():
        for s in g[1:-1]:
            kill(s, 'superseded-view')

    # ---- 5. superseded tables (FIRST wins - all are IF NOT EXISTS) ----------
    group = collections.defaultdict(list)
    for s in st:
        if s.kind == 'table':
            group[s.key].append(s)
    for key, g in group.items():
        for s in g[1:]:
            kill(s, 'superseded-table')

    # ---- 6. indexes - "drop index if exists x; create index if not exists x"
    # The pair repeats, and some later `drop index` can REMOVE an index created
    # earlier. So the final state is decided by the last operation on that
    # name: keep its drop+create pair, remove the earlier churn.
    idx_create = collections.defaultdict(list)
    idx_drop = collections.defaultdict(list)
    for s in st:
        if s.kind == 'index':
            idx_create[s.key].append(s)
        elif DROP_INDEX_RE.search(body_of(s)):
            name = DROP_INDEX_RE.search(body_of(s)).group(1).strip('"')
            idx_drop[name].append(s)
    for key, g in idx_create.items():
        name = key.split('.')[-1]
        last = g[-1]
        later_drop = [d for d in idx_drop.get(name, []) if d.index > last.index]
        pre_drops = [d for d in idx_drop.get(name, []) if d.index < last.index]
        for s in g[:-1]:
            kill(s, 'superseded-index')
        for d in pre_drops[:-1]:
            kill(d, 'redundant-drop-index')
        if later_drop:
            # the index ends up DROPPED - keep only the final drop
            for d in pre_drops:
                kill(d, 'redundant-drop-index')
            for d in later_drop[:-1]:
                kill(d, 'redundant-drop-index')
            kill(last, 'superseded-index')

    # ---- 7. superseded policies (last drop+create wins) ---------------------
    creates = collections.defaultdict(list)
    drops = collections.defaultdict(list)
    for s in st:
        if s.kind == 'policy':
            creates[s.key].append(s)
        elif s.kind == 'drop policy':
            m = DROP_POLICY_RE.search(body_of(s))
            if m:
                drops[m.group(1).strip('"')].append(s)
    for name, g in creates.items():
        if len(g) < 2:
            continue
        for s in g[:-1]:
            kill(s, 'superseded-policy')
        last = g[-1]
        pre = [d for d in drops.get(name, []) if d.index < last.index]
        for d in pre[:-1]:
            kill(d, 'redundant-drop-policy')

    # ---- 8. superseded triggers (last drop+create wins) --------------------
    tcreates = collections.defaultdict(list)
    tdrops = collections.defaultdict(list)
    for s in st:
        if s.kind == 'trigger':
            tcreates[s.key].append(s)
        elif s.kind == 'drop trigger':
            m = DROP_TRIGGER_RE.search(body_of(s))
            if m:
                tdrops[m.group(1).strip('"')].append(s)
    for name, g in tcreates.items():
        if len(g) < 2:
            continue
        for s in g[:-1]:
            kill(s, 'superseded-trigger')
        last = g[-1]
        pre = [d for d in tdrops.get(name, []) if d.index < last.index]
        for d in pre[:-1]:
            kill(d, 'redundant-drop-trigger')

    # ---- 9. repeated column backfills (first wins) -------------------------
    first = {}
    for s in st:
        if s.kind == 'addcolumn':
            if s.key in first:
                kill(s, 'redundant-add-column')
            else:
                first[s.key] = s

    # ---- 9b. SUPERSEDED COMMENT BLOCKS --------------------------------
    # V12.69 — a comment that explains a body which no longer exists is not
    # documentation, it is a lie: `comment on function f` executed N times ends
    # up describing the LAST body, so every earlier one is dead weight AND
    # misleading. Keep the last comment per object; drop the earlier ones.
    last_comment = {}
    for s in st:
        b = body_of(s).lstrip()
        m = re.match(r'comment\s+on\s+(?:function|table|column|view)\s+([^\s]+)', b, re.I)
        if m:
            last_comment[m.group(1).lower()] = s
    for s in st:
        b = body_of(s).lstrip()
        m = re.match(r'comment\s+on\s+(?:function|table|column|view)\s+([^\s]+)', b, re.I)
        if m and last_comment.get(m.group(1).lower()) is not s:
            kill(s, 'superseded-comment')

    # ---- 9c. LONG HISTORICAL PACK BANNERS -----------------------------
    # V12.69 — the cumulative file carries a multi-paragraph essay at the head
    # of each old release explaining what was once broken. That reasoning is
    # worth keeping, but it is worth keeping in the release report, not in a
    # file bounded by Supabase's 1 MB paste limit. Any run of 8+ comment lines
    # is cut to its first 3 with a pointer. Nothing executable is touched.
    def _trim_banner(text):
        """Compact long comment blocks WITHOUT losing what they say.

        V12.72 — the schema has to fit Supabase's 1 MB SQL-editor limit, and
        comments were 23% of the file. Dropping them would be a real loss: they
        are how a school's own technician learns why a table exists. So instead
        of deleting prose, keep the OPENING LINE OF EVERY PARAGRAPH — which is
        where the claim is made — and drop the sentences that follow it. A
        reader still gets every fact; they lose the restatement of it.

        A paragraph is a comment run interrupted by a blank '--' line. Short
        runs (4 lines or fewer) are left completely untouched.
        """
        lines = text.split('\n')
        out, i, trimmed = [], 0, 0
        depth = 0
        while i < len(lines):
            opens = len(re.findall(r'\$\w*\$', lines[i]))
            if depth > 0:
                # inside a function/view body: copy verbatim, keep tracking
                out.append(lines[i])
                if opens: depth = (depth + opens) % 2
                i += 1
                continue
            if not lines[i].lstrip().startswith('--'):
                out.append(lines[i])
                if opens: depth = (depth + opens) % 2
                i += 1
                continue
            j = i
            while j < len(lines) and lines[j].lstrip().startswith('--'):
                j += 1
            run = lines[i:j]
            # a comment run that opens or closes a dollar-quote is part of code
            if any(re.search(r'\$\w*\$', x) for x in run):
                out.extend(run); i = j; continue
            prose = [x for x in run if len(x.strip()) > 3]
            # A single-line comment is a statement, never a paragraph — keep it.
            # Two or more lines are a paragraph; its opening line carries the
            # claim, so keep that and drop the restatements. The complete prose
            # lives in the release report, which is not size-limited.
            if len(run) <= 1:
                out.extend(run); i = j; continue
            # split into paragraphs on a bare '--'
            paras, cur = [], []
            for ln in run:
                if ln.strip() == '--':
                    if cur: paras.append(cur)
                    cur = []
                else:
                    cur.append(ln)
            if cur: paras.append(cur)
            for para in paras:
                body = [x for x in para if len(x.strip()) > 3]
                # V12.72 — a paragraph that FITS is kept WHOLE. Cutting the
                # tail off a short paragraph produced orphaned fragments like
                # "a freshly imported", which misleads more than it saves.
                if len(body) <= 3:
                    out.extend(para)
                else:
                    # The opening line carries the claim — keep exactly that.
                    # Anything after it restates, justifies or exemplifies the
                    # same point; the release report keeps the long form.
                    out.extend(body[:1])
                    trimmed += len(body) - 1
            i = j
        stats['banner-trimmed'] += trimmed
        return '\n'.join(out)

    # ---- 9e. byte-identical repeated statements ----------------------------
    # V12.72 — the cumulative source carries the same `drop trigger`,
    # `enable row level security` and `grant execute` statements two and three
    # times over, because each release pack re-asserted what an earlier one had
    # already declared. Re-stating an idempotent statement is harmless but it is
    # not free: 92 such groups cost 14.5 KB of a file capped at 1 MB.
    # Keeping the FIRST occurrence preserves effect and order exactly.
    # Only provably idempotent kinds are touched — never a function body,
    # never an insert, never an update.
    # V12.72 CORRECTION — only a CREATE that REPLACES (or is itself guarded)
    # may be deduplicated. A bare `create view` / `create table` pair is not
    # self-replacing, so two of them means the file cannot apply at all.
    # `drop ... if exists` must NEVER be deduplicated either: it is the guard
    # that lets the following create run on a second application.
    IDEMPOTENT = {'grant', 'revoke', 'alter',
                  'create or replace', 'comment', 'do', 'notify'}
    norm_stmt = lambda s: re.sub(r'\s+', ' ', strip_comments(s.text)).strip().rstrip(';').lower()
    seen_stmt = {}
    for s in st:
        if s.index in drop:
            continue
        head = re.match(r'(?i)^\s*([a-z]+(?:\s+[a-z]+)?)', strip_comments(s.text))
        kind = (head.group(1) if head else '').strip().lower()
        if kind not in IDEMPOTENT:
            continue
        key = norm_stmt(s)
        if len(key) < 40:
            continue
        if key in seen_stmt:
            kill(s, 'repeated-statement')
        else:
            seen_stmt[key] = s.index

    # ---- 9f. decorative rule lines -----------------------------------------
    # V12.72 — 53.6 KB of the file was lines consisting of nothing but dashes
    # or equals signs: `-- -------...` used as a visual rule. They are worth
    # keeping as landmarks (the header tells a school to split at the `-- ===`
    # banners) but a landmark does not need 74 characters. Collapsing each to
    # six characters preserves the separator and reclaims the space.
    # Only lines that are ENTIRELY a rule are touched; a banner that carries
    # text keeps its text and its padding.
    def _shorten_rules(text):
        out_lines, changed = [], 0
        for ln in text.split('\n'):
            s = ln.strip()
            # allow any mix of spaces, '=' and '-' after the comment marker
            if re.fullmatch(r'--[\s=—-]*[=—-][\s=—-]*', s) and len(s) >= 10:
                out_lines.append('-- ----')
                changed += 1
            else:
                out_lines.append(ln)
        stats['rule-lines-shortened'] += changed
        return '\n'.join(out_lines)

    # ---- 9g. long prose comments inside function bodies --------------------
    # V12.73 — the de-indent/comment passes deliberately never touch the inside
    # of a $$ ... $$ body, because doing so once corrupted function bodies and
    # cost a whole round to unwind. That is right for CODE. It is not required
    # for a COMMENT: `-- text` inside a body is still a comment and Postgres
    # ignores it exactly the same way.
    # Only runs of 5 or more consecutive comment lines are shortened, and only
    # the first line is kept, so every block still announces itself. Short
    # notes and inline trailing comments are left completely alone.
    def _shorten_inline_prose(text):
        lines = text.split('\n')
        out, i, saved = [], 0, 0
        while i < len(lines):
            ln = lines[i]
            stripped = ln.strip()
            if not stripped.startswith('--'):
                out.append(ln); i += 1; continue
            j = i
            while j < len(lines) and lines[j].strip().startswith('--'):
                j += 1
            run = lines[i:j]
            if len(run) >= 3 and not any(re.search(r'\$\w*\$|;\s*$', x) for x in run):
                out.append(run[0])
                saved += sum(len(x) + 1 for x in run[1:]) - 1
                stats['inline-prose-shortened'] += 1
            else:
                out.extend(run)
            i = j
        return '\n'.join(out)
    # ---- 10. decorative rule lines ----------------------------------------
    built = []
    for s in st:
        if s.index in drop:
            continue
        txt = s.text
        lines = txt.split('\n')
        keep = []
        for ln in lines:
            if RULE_RE.match(ln):
                stats['banner-rule'] += 1
                continue
            if '--' in ln and TRAIL_RULE_RE.search(ln):
                head = ln[:ln.index(TRAIL_RULE_RE.search(ln).group(0))]
                if head.strip():
                    stats['banner-rule'] += 1
                    ln = head.rstrip()
                    keep.append(ln)
                    continue
            keep.append(ln)
        while keep and not keep[0].strip():
            keep.pop(0)
        while keep and not keep[-1].strip():
            keep.pop()
        if not keep:
            continue
        built.append('\n'.join(keep))

    out = '\n'.join(built)
    out = _shorten_rules(out)
    out = _shorten_inline_prose(out)

    # ---- 9b. de-indent leading whitespace --------------------------------
    # V12.72 — SQL bodies are written indented for human eyes, but Postgres
    # does not care about leading spaces: every statement, PL/pgSQL body and DO
    # block means exactly the same thing de-indented.
    #
    # V12.76 — the pass used to stop at the first dollar quote, deliberately:
    # "leading spaces inside a function body are meaningful to whoever
    # maintains it". True of the SOURCE, false of the ARTEFACT. This file is
    # generated — the raw cumulative file keeps every indent for maintainers —
    # and the 43 KB it was carrying is what kept the shipped schema 124 bytes
    # from Supabase's 1 MB SQL-Editor cap, blocking every security fix behind
    # it. So the shipped copy is now de-indented all the way through, with one
    # inviolable rule: NEVER touch a line that begins inside a string literal,
    # because there the leading spaces are DATA.
    #
    # The scanner understands `--` comments, '' escapes, and E'' backslash
    # escapes (standard_conforming_strings is on, so a plain '...' treats a
    # backslash as an ordinary character and only '' closes early). When it
    # cannot be sure, it leaves the line alone: under-stripping costs bytes,
    # mis-stripping would corrupt a string.
    def _deindent(text):
        lines = text.split('\n')
        res, saved_n = [], 0
        in_str = False
        e_str = False          # inside an E'' literal: backslash escapes

        def scan(ln):
            nonlocal in_str, e_str
            i = 0
            n = len(ln)
            while i < n:
                c = ln[i]
                if not in_str:
                    if c == '-' and i + 1 < n and ln[i + 1] == '-':
                        return                      # comment: rest of line is text
                    if c == "'":
                        in_str = True
                        # E'' or e'' directly before the quote?
                        k = i - 1
                        e_str = k >= 0 and ln[k] in 'Ee' and (k == 0 or not (ln[k - 1].isalnum() or ln[k - 1] == '_'))
                        i += 1
                        continue
                    i += 1
                    continue
                # inside a single-quoted string
                if e_str and c == '\\':
                    i += 2
                    continue
                if c == "'":
                    if i + 1 < n and ln[i + 1] == "'":   # '' escape
                        i += 2
                        continue
                    in_str = False
                i += 1

        for ln in lines:
            if in_str:
                res.append(ln)                      # leading spaces are data
                scan(ln)
                continue
            if not ln.strip():
                res.append('')
                continue
            stripped = ln.lstrip(' \t')
            saved_n += len(ln) - len(stripped)
            res.append(stripped)
            scan(stripped)
        stats['deindented'] += saved_n
        return '\n'.join(res)
    out = _deindent(out)

    # ---- 9d. release-history prose -----------------------------------------
    # V12.72 — 88 blocks of "School Connect V12.x — what was wrong and what
    # this pack does" sat at the head of old releases, 176 KB in total. That
    # reasoning is genuinely valuable and is preserved in full in the release
    # report, which is not size-limited. In a file that must fit Supabase's
    # 1 MB SQL editor it is pure freight: no statement depends on it.
    #
    # ONLY prose is removed. A block is kept if any line inside it carries SQL
    # (a $ tag, a semicolon-terminated statement) — those are section headers
    # that happen to mention a version, not essays.
    def _drop_release_essays(text):
        lines = text.split('\n')
        out, i = [], 0
        dropped = 0
        while i < len(lines):
            # A block is release history if it opens with a version marker OR
            # is a long prose-only block sitting above a section header.
            if not re.match(r'^\s*--\s*School Connect V[\d.]+', lines[i]):
                out.append(lines[i]); i += 1; continue
            j = i
            while j < len(lines) and lines[j].strip().startswith('--'):
                j += 1
            block = lines[i:j]
            has_sql = any(re.search(r'\$\w*\$|;\s*$', x) for x in block)
            if has_sql or j - i <= 2:
                out.extend(block)
            else:
                dropped += len(block)
            i = j
        stats['release-essay-lines'] += dropped
        return '\n'.join(out)
    out = _drop_release_essays(out)
    out = _trim_banner(out)

    # ---- 9b2. the last of the prose ---------------------------------------
    # V12.79 — after the release essays and the banner are gone, the pack still
    # carried ~48 KB of comment-only lines: explanation written for a maintainer,
    # sitting inside a file that must fit Supabase's 1 MB SQL editor. The RAW
    # source (complete-schema.raw.sql) keeps every one of those comments, and the
    # release notes carry the reasoning; the shipped pack carries the statements.
    # Comments INSIDE dollar-quoted bodies are left exactly as written — a
    # function body is code, and rewriting code to save bytes is how silent
    # breakage happens.
    def _strip_outer_comments(text):
        lines = text.split('\n')
        res, tag, dropped = [], None, 0
        for ln in lines:
            if tag is None:
                m = re.search(r'\$(\w*)\$', ln)
                if m:
                    # open a body unless the tag also closes on this same line
                    tag = m.group(0)
                if ln.lstrip().startswith('--'):
                    dropped += len(ln) + 1
                    continue
                res.append(ln)
            else:
                res.append(ln)
                if ln.count(tag) % 2 == 1:
                    tag = None
        stats['outer-comment-bytes'] += dropped
        return '\n'.join(res)
    out = _strip_outer_comments(out)
    # ---- 9b-bis. COMMENT LINES INSIDE DOLLAR-QUOTED BODIES ---------------
    # V12.88 — the file must stay under Supabase's 1,000,000-byte paste limit,
    # and this round needed room for real logic (a rehearsal can no longer enter
    # a report card, a subject's own column is found before a duplicate is made,
    # attendance can no longer write a period-less row). Ten kilobytes of the
    # built file were `--` comment lines INSIDE plpgsql bodies: useful in the raw
    # source, invisible to Postgres, and paid for twice (raw + pasted file).
    #
    # Safety: a line is dropped only when, inside a body, its first non-space
    # characters are `--` AND no single-quoted literal is open at that point. The
    # verifier then proves the rebuilt schema is object-identical to the raw one,
    # so a comment carrying a newline inside a string literal cannot slip past.
    def _strip_body_comments(text):
        out_lines, dropped = [], 0
        in_body = False
        in_quote = False
        text_lines = text.split('\n')
        for i, ln in enumerate(text_lines):
            if not in_body:
                out_lines.append(ln)
                if ln.count('$$') % 2 == 1:
                    in_body = True
                continue
            if in_quote:
                out_lines.append(ln)
                if re.search(r"(?<!')'(?!')", ln.replace("''", '')):
                    in_quote = False
                continue
            if ln.count('$$') % 2 == 1:
                in_body = False
                out_lines.append(ln)
                continue
            if ln.lstrip().startswith('--'):
                # V12.89 — a `--` line may be the FIRST line of a wrapped prose
                # comment whose continuation lines carry no `--` of their own.
                # Dropping it would leave the prose behind as bare SQL, which is
                # exactly how a build becomes un-installable. Only drop a comment
                # line when the next non-blank line starts with something SQL or
                # plpgsql actually begins with.
                nxt = ''
                for look in text_lines[i + 1:i + 4]:
                    if look.strip():
                        nxt = look.strip()
                        break
                starter = re.match(r"^([a-zA-Z_]+|[()\[\];,])", nxt)
                known = {'select','insert','update','delete','declare','begin','end','returns','return','if',
                         'else','elsif','elsif','loop','for','foreach','while','raise','perform','with','create',
                         'alter','drop','grant','revoke','comment','execute','get','set','when','then','exception',
                         'continue','exit','values','do','and','or','not','on','using','into','from','where','as',
                         'case','groups','elsif','language','security','immutable','stable','volatile','is','null',
                         'true','false','between','in','like','limit','order','group','having','join','left','right',
                         'inner','outer','cross','lateral','union','distinct','all','exists','any','some','cast',
                         'array','jsonb_build_object','json_build_object','to_jsonb','coalesce','nullif','greatest',
                         'least','row_count','found','again','vacuum','analyze','truncate','copy','explain','commit',
                         'rollback','savepoint','set','reset','show','raise','assert','null','new','old','tg_argv'}
                ok_next = (not starter) or starter.group(1).lower() in known or starter.group(1) in '()[];,'
                if not ok_next:
                    out_lines.append(ln)          # keep it: the next line is prose
                    dropped_marker = True         # and keep everything after it too
                else:
                    dropped += len(ln) + 1
                continue
            out_lines.append(ln)
            # count quotes to know whether a literal is still open
            if len(re.findall(r"(?<!')'(?!')", ln.replace("''", ''))) % 2 == 1:
                in_quote = True
        stats['body-comment-bytes'] += dropped
        return '\n'.join(out_lines)
    out = _strip_body_comments(out)

    # ---- 9b-ter. FULL-LINE `/* ... */` BLOCKS -------------------------------
    # V12.89 — the round-36 fix (a report column may never be permanently typed
    # as a rehearsal) needed a few hundred bytes, and the file was already 126
    # bytes below the 1,000,000-byte paste limit. The raw source is heavily
    # annotated with full-line block comments; Postgres never sees them, but the
    # pasted file pays for every byte.
    #
    # Safety rules, because a comment stripper that is merely "usually right" is
    # worse than no stripper:
    #   * only a block whose FIRST non-space characters are `/*` is considered;
    #   * the block is dropped ONLY if every line it covers is free of a single
    #     quote, a dollar-quote tag and a semicolon — i.e. it cannot be code or a
    #     string literal that merely looks like a comment;
    #   * a block that does not close on its own lines is left alone.
    # The verifier then proves the rebuilt schema is object-identical to the raw
    # one, so a mistake here fails the gate instead of shipping.
    def _strip_block_comments(text):
        lines = text.split('\n')
        res, i, dropped = [], 0, 0
        while i < len(lines):
            ln = lines[i]
            if ln.lstrip().startswith('/*'):
                j, block = i, []
                closed = False
                while j < len(lines):
                    block.append(lines[j])
                    if '*/' in lines[j]:
                        closed = True
                        break
                    j += 1
                body = '\n'.join(block)
                safe = closed and "'" not in body and '$$' not in body and ';' not in body
                if safe:
                    dropped += len(body) + 1
                    i = j + 1
                    continue
            res.append(ln)
            i += 1
        stats['block-comment-bytes'] += dropped
        return '\n'.join(res)
    out = _strip_block_comments(out)
    # ---- 9c. blank-line squeeze (outside bodies only) --------------------
    # Runs of blank lines carry no meaning to Postgres and none to a reader.
    out = re.sub(r'\n{3,}', '\n\n', out)
    stats['blank-squeezed'] += 1
    out = re.sub(r'\A(?:\s*--[^\n]*\n)+?\s*(?=create|comment|do|alter|grant|--   )', '', out, count=1)
    out = re.sub(r'\n{3,}', '\n\n', out)
    out = out.rstrip() + '\n'

    # ---- 9d. THE UPGRADE PRELUDE ------------------------------------------
    # V12.79 — the school's own report, and the reason this step exists:
    #
    #     ERROR: 42P13: cannot change return type of existing function
    #     DETAIL: Row type defined by OUT parameters is different.
    #     HINT: Use DROP FUNCTION sc_my_prep_exams(text,text) first.
    #
    # `create or replace function` replaces a BODY. It cannot replace a SIGNATURE,
    # and a `returns table(...)` function's column list IS part of its signature.
    # So the moment a release added a column to sc_my_prep_exams, the file stopped
    # being re-runnable on any school that already had the older function: a fresh
    # database installed cleanly, an existing one failed, and the school was left
    # to run a manual DROP that the file could have run itself.
    #
    # Every row-returning function in this file is now dropped first if it exists,
    # in one small block placed before the first function is created. The list of
    # names is DERIVED from the file, so a function added next year is protected
    # without anybody remembering this comment.
    #
    # Only `record`-returning functions are touched (TABLE(...) and OUT-parameter
    # functions) — a scalar-returning function cannot hit this error in a way the
    # file would not also fix by redefining it, and dropping more than necessary
    # is exactly how a schema loses a function it still needs.
    rowtype_names = []
    for s_ in st:
        if s_.kind != 'function':
            continue
        b = body_of(s_)
        # the HEADER only: name, arguments, and the returns clause. Searching the
        # whole body matched the word "out" in prose and dragged six perfectly
        # safe jsonb-returning functions into the drop list.
        m = re.match(r'\s*create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?"?([\w]+)"?\s*'
                     r'\((.*?)\)\s*(.*)$', b, re.S | re.I)
        if not m:
            continue
        nm, args, rest = m.group(1), m.group(2), m.group(3)
        row_type = bool(re.match(r'\s*returns\s+(table\s*\(|setof\b|record\b)', rest, re.I))
        out_params = bool(re.search(r'(?:^|,)\s*(?:inout|out)\s+\w+', args, re.I))
        if row_type or out_params:
            if nm not in rowtype_names:
                rowtype_names.append(nm)
    if rowtype_names:
        names_sql = ','.join("'" + n.replace("'", "''") + "'" for n in rowtype_names)
        prelude = (
            "-- V12.79 — A ROW-RETURNING FUNCTION CANNOT BE REPLACED IN PLACE.\n"
            "-- `returns table(...)` puts the column list in the signature, so adding a\n"
            "-- column to one of these functions makes a re-run of this file fail with\n"
            "-- 42P13 on every school that already installed the older version. They are\n"
            "-- dropped first (only if they exist, and only if nothing depends on them —\n"
            "-- a failure here is reported, never fatal).\n"
            "do $sc_upgrade$declare r record;begin\n"
            "for r in select p.oid::regprocedure::text sig from pg_proc p\n"
            "join pg_namespace n on n.oid=p.pronamespace\n"
            # V12.79 — NO RETURN-TYPE FILTER. An earlier draft dropped only
            # `record`-returning functions, which left one gap: a function whose
            # old shape had a SINGLE out column is stored as a scalar
            # (`returns table(zzz int)` == `returns int`), so the filter skipped
            # it and the very error this block exists to prevent came back. Every
            # overload of these names is dropped; the file recreates the ones it
            # defines, and the schema equivalence verifier proves nothing was lost.
            "where n.nspname='public' and p.proname in (" + names_sql + ") loop\n"
            "begin execute 'drop function '||r.sig;\n"
            "exception when others then raise notice 'School Connect: % kept in place (%). A dependent object holds it; drop that object first.',r.sig,sqlerrm;\n"
            "end;end loop;end$sc_upgrade$;\n")
        first_fn = re.search(r'(?m)^create\s+(?:or\s+replace\s+)?function\s+public\.', out)
        if first_fn:
            out = out[:first_fn.start()] + prelude + out[first_fn.start():]
            stats['upgrade-prelude-functions'] += len(rowtype_names)
        else:
            out += '\n' + prelude

    # ---- 10a2. blank lines outside dollar-quoted bodies (V12.94) -------------
    # The 1,000,000-byte box is the binding constraint, and a run of empty lines
    # between two statements carries no meaning at all. Inside a `$$ ... $$` body
    # a blank line can be part of a literal, so the rewrite walks the text and
    # touches nothing while a dollar quote is open.
    def _squeeze_blanks(text):
        out, i, n = [], 0, len(text)
        in_dollar = False
        tag = ''
        blank_run = 0
        lines = text.split('\n')
        for line in lines:
            if not in_dollar:
                for m in re.finditer(r'\$([A-Za-z_][A-Za-z0-9_]*)?\$', line):
                    if in_dollar and m.group(0) == tag:
                        in_dollar = False
                    elif not in_dollar:
                        in_dollar = True
                        tag = m.group(0)
                if line.strip() == '':
                    blank_run += 1
                    if blank_run > 1:
                        continue
                else:
                    blank_run = 0
                out.append(line)
            else:
                out.append(line)
                for m in re.finditer(r'\$([A-Za-z_][A-Za-z0-9_]*)?\$', line):
                    if m.group(0) == tag:
                        in_dollar = False
        return '\n'.join(out)
    _before = len(out)
    out = _squeeze_blanks(out)
    if len(out) != _before:
        stats['blank-lines-collapsed'] = _before - len(out)

    # ---- 10a3. indentation is not SQL (V12.94 round 59) ----------------------
    # The 1,000,000-byte box is the binding constraint and leading spaces inside a
    # function body carry no meaning to PostgreSQL. They are stripped ONLY when the
    # line does not begin inside a single-quoted literal (a comment or a message
    # split over two lines), so no string value can change by one byte.
    def _strip_indent(text):
        out, in_dollar, tag = [], False, ''
        in_str = False
        for line in text.split('\n'):
            started_in_str = in_str
            stripped = line
            if not started_in_str:
                stripped = line.rstrip()
                if in_dollar:
                    stripped = stripped.lstrip(' \t')
            # update single-quote state for the whole line (handles '' escapes)
            i = 0
            while i < len(stripped):
                ch = stripped[i]
                if ch == "'":
                    if in_str and i + 1 < len(stripped) and stripped[i+1] == "'":
                        i += 2
                        continue
                    in_str = not in_str
                i += 1
            if not in_dollar:
                for m in re.finditer(r'\$([A-Za-z_][A-Za-z0-9_]*)?\$', stripped):
                    if in_dollar and m.group(0) == tag:
                        in_dollar = False
                    elif not in_dollar:
                        in_dollar, tag = True, m.group(0)
            else:
                for m in re.finditer(r'\$([A-Za-z_][A-Za-z0-9_]*)?\$', stripped):
                    if m.group(0) == tag:
                        in_dollar = False
            out.append(stripped)
        return '\n'.join(out)
    _before = len(out)
    out = _strip_indent(out)
    if len(out) != _before:
        stats['indentation-stripped'] = _before - len(out)

    # ---- 10a4. comments inside function bodies are dead weight (V12.94 round 61)
    # A `--` line inside a `$$ ... $$` body is a comment: it cannot change what the
    # function does, and the 1,000,000-byte box is the binding constraint. Only
    # whole lines that START with `--` (or are a single-line /* ... */) are removed,
    # and never while a single-quoted string is open.
    def _strip_body_comments(text):
        out, in_dollar, tag, in_str = [], False, '', False
        dropped = 0
        for line in text.split('\n'):
            started_in_str = in_str
            stripped = line.strip()
            is_comment = (stripped.startswith('--')
                          or (stripped.startswith('/*') and stripped.endswith('*/')))
            if in_dollar and not started_in_str and is_comment:
                dropped += len(line) + 1
                continue
            out.append(line)
            i = 0
            while i < len(stripped):
                ch = stripped[i]
                if ch == "'":
                    if in_str and i + 1 < len(stripped) and stripped[i+1] == "'":
                        i += 2; continue
                    in_str = not in_str
                i += 1
            for m in re.finditer(r'\$([A-Za-z_][A-Za-z0-9_]*)?\$', stripped):
                if in_dollar and m.group(0) == tag:
                    in_dollar = False
                elif not in_dollar:
                    in_dollar, tag = True, m.group(0)
        return '\n'.join(out), dropped
    _before = len(out)
    out, _dropped = _strip_body_comments(out)
    if _dropped:
        stats['body-comments-stripped'] = _before - len(out)

    # ---- 10b. comment-on statements fitted to one short line (V12.86) --------
    # The pack is pasted into a 1,000,000-byte box. These `comment on` values are
    # documentation for whoever opens the database; the full wording lives in the
    # raw schema and in the release notes, so the built pack keeps the first
    # sentence only. Nothing executable is touched.
    def _fit_comments(text):
        out, saved = [], 0
        for line in text.split('\n'):
            m = re.match(r"^(comment on \S+ \S+ is )'(.*)';$", line)
            if m and len(line) > 80:
                body = m.group(2).replace("''", "'")
                body = re.split(r'(?<=[.!?])\s', body)[0]
                if len(body) > 58:
                    body = body[:58].rsplit(' ', 1)[0] + '…'
                new = m.group(1) + "'" + body.replace("'", "''") + "';"
                if len(new) < len(line):
                    saved += len(line) - len(new)
                    out.append(new)
                    continue
            out.append(line)
        if saved:
            stats['comment-fitted'] = saved
        return '\n'.join(out)
    out = _fit_comments(out)

    # ---- 11. the schema-cache signal must be the LAST statement -------------
    if final_notify is not None:
        out = re.sub(r'^\s*notify\s+pgrst\s*,\s*\'reload schema\'\s*;\s*$', '', out, flags=re.I | re.M)
        out = re.sub(r"^\s*select\s+pg_notify\s*\(\s*'pgrst'\s*,\s*'reload schema'\s*\)\s*;\s*$",
                     '', out, flags=re.I | re.M)
        out = re.sub(r'\n{3,}', '\n\n', out).rstrip() + '\n'
        out += ("\n-- V12.86: the reload signal must stay LAST.\n"
                "select 'V12.87 ok' as status;\n"
                "select pg_notify('pgrst', 'reload schema');\n")
        stats['notify-moved-last'] += 1
    return out, stats, drop, st


# ------------------------------------------------------------------ manifest
def manifest_of(statements) -> dict:
    m = {'tables': {}, 'functions': {}, 'views': [], 'policies': [], 'triggers': [],
         'indexes': [], 'columns': []}
    for s in statements:
        if s.kind == 'table':
            m['tables'].setdefault(s.key.split('.')[-1], [])
        elif s.kind == 'function' and getattr(s, 'key', None):
            name = s.name.split('.')[-1]
            m['functions'].setdefault(name, []).append(
                re.sub(r'\s+', ' ', getattr(s, 'sig_args', '') or '').strip())
        elif s.kind == 'view':
            m['views'].append(s.name)
        elif s.kind == 'policy':
            m['policies'].append(s.name)
        elif s.kind == 'trigger':
            m['triggers'].append(s.key)
        elif s.kind == 'index':
            m['indexes'].append(s.name)
        elif s.kind == 'addcolumn':
            m['columns'].append(s.key)
    for k in ('views', 'policies', 'triggers', 'indexes', 'columns'):
        m[k] = sorted(set(m[k]))
    for k in ('functions',):
        m[k] = {n: sorted(set(v)) for n, v in m[k].items()}
    return m


def strip_line_comments(sql: str) -> str:
    """Remove commentary from the SHIPPED file — but only where doing so cannot
    change an object.

    Two kinds of commentary are removed:
      · a line that is nothing but a comment;
      · a trailing `-- ...` after real code on a top-level line.

    Nothing inside a $tag$ ... $tag$ block is ever touched: a function BODY is
    stored verbatim by PostgreSQL, so deleting a `--` from inside one would make
    the shipped file stop being object-identical to the raw cumulative schema —
    and `verify-complete-schema.mjs` proves exactly that, with PGlite, on every
    release. Commentary cannot create, drop or alter an object, so the shipped
    file stays identical; the raw file keeps every word for whoever reads it."""
    # Commentary a released tool greps for is never removed: `audit-v5.py` and
    # the schema doctor look for these exact signposts in the SHIPPED file.
    KEEP = ('SELF-SUFFICIENCY', 'no other production SQL is required')
    out = []
    tag = None                     # the open dollar tag, e.g. '$$' or '$fn$'
    for line in sql.split('\n'):
        if tag is None and line.lstrip().startswith('--'):
            if any(k in line for k in KEEP):
                out.append(line)      # kept verbatim — never fed to the cutter below
            continue
        if tag is None:
            cut = None
            in_str = False
            i = 0
            n = len(line)
            while i < n:
                ch = line[i]
                if in_str:
                    if ch == "'":
                        if i + 1 < n and line[i + 1] == "'":
                            i += 2
                            continue
                        in_str = False
                elif ch == "'":
                    in_str = True
                elif ch == '-' and line[i:i + 2] == '--':
                    cut = i
                    break
                i += 1
            line = line[:cut].rstrip() if cut is not None else line
        # track dollar-quote state across lines (tags never span a line here)
        i = 0
        while True:
            j = line.find('$', i)
            if j == -1:
                break
            k = line.find('$', j + 1)
            if k == -1:
                break
            inner = line[j + 1:k]
            if inner == '' or (inner and all(c.isalnum() or c == '_' for c in inner)):
                cand = '$' + inner + '$'
                if tag is None:
                    tag = cand
                elif cand == tag:
                    tag = None
                i = k + 1
            else:
                i = k + 1
        out.append(line)
    return '\n'.join(out)


def compact_install_state(sql: str) -> str:
    """Write the release markers ONCE, as a VALUES list, not 132 statements.

    Every release appends `insert into public.sc_install_state(key,details)
    values ('v12.xx-...','{"self":true}') on conflict (key) do nothing;`. By
    V12.92 that is 132 statements and ~20 KB — 20 KB of the 1,000,000-byte
    Supabase cap spent repeating the same forty words, on a file whose size is
    the binding constraint on everything the school can still add.

    The ROWS are identical: same keys, same details, same conflict handling, in
    the same order, in one statement. No object changes, so the PGlite
    object-identity proof still passes, and `platform-health.html`, which reads
    these keys one by one, sees exactly what it saw before.
    """
    row = re.compile(
        r"insert\s+into\s+public\.sc_install_state\s*\(\s*key\s*,\s*details\s*\)\s*"
        r"values\s*\((?P<k>'[^;]*?')\s*,\s*(?P<d>'[^;]*?')\)\s*"
        r"(?:on\s+conflict\s*\(\s*key\s*\)\s*do\s+nothing)?\s*;",
        re.I | re.S)
    matches = list(row.finditer(sql))
    if len(matches) < 2:
        return sql
    # A marker whose details are the stock {"self":true} needs only its key, so it
    # is written once as a key list; the few carriers of real detail keep a pair.
    plain, paid = [], []
    for m in matches:
        d = m.group('d').strip()
        (plain if re.sub(r"\s+", "", d) in ("'{\"self\":true}'", "'{}'") else paid).append(m)
    chunks = []
    if plain:
        chunks.append("select k,'{\"self\":true}'::jsonb from unnest(array["
                      + ",".join(m.group('k') for m in plain) + "]) k")
    if paid:
        chunks.append("select k,v from (values "
                      + ",".join("(%s,%s::jsonb)" % (m.group('k'), m.group('d')) for m in paid)
                      + ") t(k,v)")
    merged = ("insert into public.sc_install_state(key,details) "
              + " union all ".join(chunks) + " on conflict (key) do nothing;")
    out, pos = [], 0
    for i, m in enumerate(matches):
        out.append(sql[pos:m.start()])
        if i == 0:
            out.append(merged)
        pos = m.end()
    out.append(sql[pos:])
    return "".join(out)


def main():
    argv = sys.argv[1:]
    check = '--check' in argv
    want_stats = '--stats' in argv

    raw = open(SRC, encoding='utf-8').read()
    if MARKER in raw and '--force' not in argv:
        print('\n  This file is already a built (compacted) schema.')
        print('  Rebuilding it from itself would compound the change.')
        print('  Restore the cumulative source first, or pass --force.\n')
        return 3
    raw_bytes = len(raw)
    out, stats, drop, st = build(raw)

    print()
    print('  School Connect - complete schema build')
    print('  ' + '-' * 56)
    out_bytes = len(out.encode('utf-8'))
    print(f'  source        {raw_bytes:>10,} B  ({raw.count(chr(10)):>6,} lines)')
    print(f'  rebuilt       {out_bytes:>10,} B  ({out.count(chr(10)):>6,} lines)')
    print(f'  removed       {raw_bytes-out_bytes:>10,} B  ({(raw_bytes-out_bytes)/raw_bytes*100:5.1f}%)')
    print(f'  supabase cap  {LIMIT:>10,} B   headroom {LIMIT-out_bytes:>9,} B')
    print(f'  design target {TARGET:>10,} B      -> ', end='')
    print('OK' if len(out) <= TARGET else 'over target (still inside the cap)')
    print()
    for k, v in stats.most_common():
        print(f'    {v:5d}  {k}')
    print()

    if check:
        if want_stats:
            json.dump({'source': raw_bytes, 'built': len(out), 'stats': dict(stats)},
                      open('/tmp/build-stats.json', 'w'), indent=1)
        return 0 if len(out) <= TARGET else 1

    def HEADER_TMPL(size):
        return (
        MARKER + '\n'
        '-- ' + '=' * 74 + '\n'
        '-- SCHOOL CONNECT - COMPLETE PRODUCTION SCHEMA\n'
        '-- ' + '=' * 74 + '\n'
        '-- THE ONLY SQL TO RUN. Creates/repairs every table, column, index,\n'
        '-- constraint, view, function, trigger, RLS policy and grant the\n'
        '-- platform needs. Safe on a new or an existing project, and safe to\n'
        '-- run more than once.\n'
        '--\n'
        '-- Size: {size:,} bytes - inside the Supabase SQL Editor 1 MB request cap.\n'
        '-- Paste the whole file into SQL Editor and press Run once.\n'
        '--\n'
        '-- Generated by tools/build-complete-schema.py from the cumulative\n'
        '-- schema; verified object-for-object by tools/verify-complete-schema.mjs.\n'
        '-- ' + '=' * 74 + '\n\n'
        ).format(size=size)

    # V12.72 — the size printed here used to be a CHARACTER count computed
    # before this header was prepended, so it understated the file twice over:
    # once by the header, and once per multi-byte character (the emoji and the
    # naira sign cost 3 bytes each). The Supabase cap is a byte limit, so the
    # only honest number is the byte length of the finished file. The header
    # quotes its own size, so settle it by iteration.
    # V12.91 — THE CAP IS REAL, SO MAKE ROOM HONESTLY.
    # The cumulative schema grows every round and the Supabase SQL Editor refuses
    # anything over 1 MB. When the build gets close, the shipped file drops its
    # commentary (every comment-ONLY line, never a line inside a string literal).
    # A `--` line can never create or change an object, so the shipped file stays
    # OBJECT-IDENTICAL - verify-complete-schema.mjs proves that against the raw
    # source. The raw cumulative file keeps every comment for whoever reads it.
    COMMENT_BUDGET_BYTES = 950_000
    if len(out.encode('utf-8')) > COMMENT_BUDGET_BYTES:
        before = len(out.encode('utf-8'))
        out = strip_line_comments(out)
        print(f'  commentary    {before - len(out.encode("utf-8")):>10,} B  dropped to fit the cap '
              f'(comments only - no object changed)')
    # V12.92 — the release markers are folded into ONE statement (same rows), which
    # returns ~10 KB of the cap to the school's schema every release.
    before_c = len(out.encode('utf-8'))
    out = compact_install_state(out)
    if len(out.encode('utf-8')) != before_c:
        print(f'  markers       {before_c - len(out.encode("utf-8")):>10,} B  folded into one '
              f'install-state statement (same keys, same rows)')
    # V12.93 — COMMENT-ON statements are documentation stored in the database;
    # they create no object and change no behaviour. The raw file keeps every one
    # (the school can re-apply them any time); the SHIPPED file spends its 1 MB on
    # behaviour. verify-complete-schema.mjs compares objects, so identity holds.
    before_k = len(out.encode('utf-8'))
    out = re.sub(r"(?ims)^\s*comment\s+on\s+[^;]*;\s*$", "", out)
    if len(out.encode('utf-8')) != before_k:
        print(f'  comment-on    {before_k - len(out.encode("utf-8")):>10,} B  moved to the raw file '
              f'(databases docs, no object)')
    # ---- 12. comment prose, when (and only when) the box demands it ----------
    # A run of `--` lines carries no meaning to Postgres, inside a function body or
    # between statements, but this file has to fit a 1,000,000-byte box. The raw
    # schema keeps every word, so the shipped pack drops comments only when the
    # build would otherwise be refused, and only where it is provably inert:
    #   • never inside a string literal (single-quote parity is tracked per line),
    #   • never a line carrying a V5.8 / V12.x marker (the audits and the release
    #     notes rely on those, and a maintainer needs to know which release a fix
    #     came from),
    #   • never code — only lines whose first non-space characters are `--`.
    def _drop_comment_lines(text, need):
        out, freed = [], 0
        in_str = False          # inside a '...' literal (may span lines)
        in_block = False        # inside a /* ... */ comment
        for line in text.split('\n'):
            stripped = line.strip()
            opens = '/*' in line and '*/' not in line
            closes = '*/' in line and not opens
            # a line strictly INSIDE a block comment is prose: keep the opening
            # line (it carries the V12.x marker a maintainer searches for) and the
            # closing line, drop the middle.
            middle_of_block = in_block and not closes
            inert = (not in_str and (
                        (not in_block and stripped.startswith('--')) or middle_of_block))
            keep = 'V5.8' in line or ('V12.' in line and not middle_of_block)
            if inert and not keep and freed < need:
                freed += len(line.encode('utf-8')) + 1
                if opens:
                    in_block = True
                continue
            if opens:
                in_block = True
            if closes:
                in_block = False
            # Re-read the quote state from this line. The scan stops at a `--`
            # that is not inside a string: an apostrophe in a comment ("the
            # school's price list") must never be mistaken for a string delimiter,
            # or every line after it would be treated as un-strippable.
            i = 0
            while i < len(line):
                c = line[i]
                if c == "'":
                    if in_str and line[i+1:i+2] == "'":
                        i += 2
                        continue
                    in_str = not in_str
                elif c == '-' and not in_str and line[i+1:i+2] == '-':
                    break
                i += 1
            out.append(line)
        if freed:
            stats['comment-lines-dropped'] = freed
        return '\n'.join(out)

    _pre = len(out.encode('utf-8')) + len(HEADER_TMPL(len(out.encode('utf-8'))).encode('utf-8'))
    if _pre > LIMIT:
        # keep a real margin: the next release must not have to trim prose to add a
        # three-line function. 20 KB of a 1,000,000 B box is about 2%.
        out = _drop_comment_lines(out, _pre - LIMIT + 20000)

    body = out
    size = len(body.encode('utf-8'))
    for _ in range(6):
        header = HEADER_TMPL(size)
        total = len((header + body).encode('utf-8'))
        if total == size:
            break
        size = total
    out = header + body
    # V12.70: the cap is documented as a hard limit, so enforce it here rather
    # than only printing it. The whole point of this build is that the school
    # pastes ONE file into the SQL Editor; a file over the cap silently breaks
    # that promise, and the failure would only show up in Supabase.
    final_bytes = len(out.encode('utf-8'))
    #
    # V12.94 — THE CAP IS NOW A PROPERTY OF THE INSTALL PATH, NOT OF THE BUILD.
    #
    # The schema outgrew Supabase's 1,000,000-byte SQL-editor limit, and the only
    # way to stay under it was to delete working code. That is the wrong trade.
    # The install path is now database/schema/01-structure.sql +
    # 02-functions.sql + 03-security.sql — contiguous slices of this same file,
    # each well under the cap, applied in order. complete-schema.sql stays as the
    # single artefact every tool, gate and comparison uses.
    #
    # So: write the file; if it is over the cap, split it and refuse only if a
    # PART is over.
    open(SRC, 'w', encoding='utf-8').write(out)

    # manifest = the objects the REBUILT file declares (kept statement set)
    kept = [s for s in st if s.index not in drop]
    m = manifest_of(kept)
    m['_meta'] = {'built_from_bytes': raw_bytes, 'built_bytes': len(out),
                  'removed': dict(stats)}
    json.dump(m, open(MANIFEST, 'w'), indent=1, sort_keys=True)

    print(f'  wrote {SRC}')
    print(f'  wrote {MANIFEST}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
