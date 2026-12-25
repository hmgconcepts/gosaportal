#!/usr/bin/env python3
"""Split the published schema into ordered parts that each fit Supabase's cap.

`complete-schema.sql` is a single paste, and it is 999,656 bytes against a
1,000,000-byte limit. That is not headroom, it is luck: the next schema change
cannot be made without deleting something first. This tool cuts the SAME file,
in the SAME order, into parts small enough to paste one after another, so growth
is absorbed by the part that has room instead of by another deletion.

Nothing is reordered and nothing is rewritten — the parts are contiguous slices
of the original, chosen at statement boundaries where the phase changes, so
applying 01 then 02 then 03 is byte-identical to applying the single file.
"""
import re, os, sys, json
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'database', 'complete-schema.sql')
OUT = os.path.join(ROOT, 'database', 'schema')

DOLLAR = re.compile(r"\$([A-Za-z_][A-Za-z0-9_]*)?\$")

def statements(text):
    starts, i, n = [], 0, len(text)
    at_line = True
    tag = None
    in_s = False
    while i < n:
        ch = text[i]
        if tag:
            if text.startswith(tag, i): i += len(tag); tag = None; at_line = False; continue
            i += 1; continue
        if in_s:
            if ch == "'":
                if i + 1 < n and text[i+1] == "'": i += 2; continue
                in_s = False
            i += 1; continue
        if ch == "'": in_s = True; i += 1; at_line = False; continue
        if ch == '-' and text.startswith('--', i):
            j = text.find('\n', i); i = n if j < 0 else j; continue
        if ch == '$':
            m = DOLLAR.match(text, i)
            if m: tag = m.group(0); i = m.end(); at_line = False; continue
        if at_line and re.match(r'(create|alter|drop|insert|grant|revoke|comment|update|do\b|delete)', text[i:i+12], re.I):
            starts.append(i)
        at_line = (ch == '\n')
        i += 1
    starts = sorted(set(starts))
    if not starts: starts = [0]
    if starts[0] != 0: starts = [0] + starts
    return [(a, b) for a, b in zip(starts, starts[1:] + [n])]

def phase_of(seg):
    s = re.sub(r'\A(?:\s*--[^\n]*\n)+', '', seg).lstrip().lower()
    if s.startswith('create or replace function') or s.startswith('create function'):
        return 20                     # 02 — the RPCs
    if s.startswith(('create policy', 'alter policy', 'create trigger', 'grant ', 'revoke ', 'comment ')):
        return 30                     # 03 — security & wiring, needs the functions
    if s.startswith(('alter table', 'alter default privileges', 'create index', 'drop index', 'drop policy', 'drop trigger')):
        return 15                     # constraints, indexes and RLS switches belong to the structure part
    return 10                         # 01 — extensions, types, sequences, tables, seed data

NAMES = {10: '01-structure.sql', 15: '01-structure.sql', 20: '02-functions.sql', 30: '03-security.sql'}

def choose_cuts(src, bounds, n_parts=3):
    """Cut at statement boundaries closest to the ideal fractions.

    The file is NOT cleanly ordered by phase — `alter table` lines and grants sit
    among the functions — so assigning statements to parts by phase would reorder
    them, and a reordered schema is a different database. Cutting the file into
    contiguous slices keeps the order exactly, which is the only property that
    matters here. Boundaries that fall on a `create` (a new object, never the
    middle of a dependent pair) are preferred.
    """
    total = len(src)
    cuts = []
    starts = [a for a, b in bounds]
    for k in range(1, n_parts):
        ideal = total * k / n_parts
        best, best_score = None, None
        for a in starts:
            if a <= (cuts[-1] if cuts else 0):
                continue
            seg = src[a:a+140].lstrip()
            # prefer a boundary that begins a new function or table
            bonus = 0 if re.match(r'(create|do\b|-- )', seg, re.I) else 4000
            score = abs(a - ideal) + bonus
            if best_score is None or score < best_score:
                best, best_score = a, score
        if best is not None:
            cuts.append(best)
    out, prev = [], 0
    for c in cuts + [total]:
        out.append(src[prev:c]); prev = c
    return out

def main(apply=False):
    src = open(SRC, encoding='utf-8').read()
    bounds = statements(src)
    plan = list(zip(['01-structure.sql', '02-functions.sql', '03-security.sql'],
                    choose_cuts(src, bounds)))

    print('%-20s %10s %10s' % ('part', 'chars', 'bytes'))
    total = 0
    for name, body in plan:
        nb = len(body.encode('utf-8')); total += nb
        flag = '  OVER CAP' if nb > 1000000 else ''
        print('%-20s %10d %10d%s' % (name, len(body), nb, flag))
    srcb = len(src.encode('utf-8'))
    print('%-20s %10s %10d  (source %d bytes)' % ('total', '', total, srcb))
    if ''.join(b for _, b in plan) != src:
        print('REFUSING: the parts do not reconstruct the source'); return 1

    if not apply:
        print('\n(dry run — pass --apply to write %s/)' % OUT)
        return 0
    os.makedirs(OUT, exist_ok=True)
    manifest = []
    for name, body in plan:
        open(os.path.join(OUT, name), 'w', encoding='utf-8').write(body)
        manifest.append({'file': name, 'bytes': len(body.encode('utf-8')),
                         'lines': body.count('\n')})
    rebuilt = ''.join(open(os.path.join(OUT, n), encoding='utf-8').read() for n, _ in plan)
    if rebuilt != src:
        print('REFUSING: parts written but they do not reconstruct the source'); return 1
    json.dump({'source': 'database/complete-schema.sql', 'sourceBytes': srcb,
               'installOrder': [n for n, _ in plan], 'parts': manifest},
              open(os.path.join(OUT, 'manifest.json'), 'w'), indent=2)
    print('\nwrote %d part(s) to %s/ — concatenation verified byte for byte' % (len(plan), OUT))
    return 0

if __name__ == '__main__':
    sys.exit(main('--apply' in sys.argv))
