#!/usr/bin/env python3
"""Trim the BUILT schema so the single-file paste fits Supabase's 1,000,000 B cap.

The school pastes `complete-schema.sql` into the Supabase SQL Editor, and that
editor refuses anything over 1,000,000 bytes. The three split parts exist for that
reason, but one file is simpler to run and easier to explain.

Comments are the only thing in the file that can go without changing a single
object: a `--` line is not executed. This removes TOP-LEVEL `--` lines only —
never one inside a `$$ … $$` body, because those are part of the function's source
and stripping them would alter `prosrc`. `comment on …` statements are real SQL and
are kept.

Run after the build; then check with tools/verify-schema-equivalence.mjs.
"""
import re, sys, os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TARGET = os.path.join(ROOT, 'database', 'complete-schema.sql')
LIMIT = 1000000
DOLLAR = re.compile(r"\$([A-Za-z_][A-Za-z0-9_]*)?\$")

def top_level_mask(text):
    mask = bytearray(len(text))
    i, n, tag, in_s = 0, len(text), None, False
    while i < n:
        if tag:
            if text.startswith(tag, i):
                i += len(tag); tag = None; continue
            i += 1; continue
        if in_s:
            if text[i] == "'":
                if i+1 < n and text[i+1] == "'":
                    i += 2; continue
                in_s = False
            i += 1; continue
        if text[i] == "'":
            in_s = True; mask[i] = 1; i += 1; continue
        if text[i] == '$':
            m = DOLLAR.match(text, i)
            if m:
                tag = m.group(0); i = m.end(); continue
        mask[i] = 1
        i += 1
    return mask

def main(apply=False):
    src = open(TARGET, encoding='utf-8').read()
    before = len(src.encode())
    if before <= LIMIT:
        print('already under the cap: %d B' % before); return 0
    mask = top_level_mask(src)
    out, i, removed = [], 0, 0
    for line in src.splitlines(keepends=True):
        stripped = line.lstrip()
        at = src.find(line, i)
        if stripped.startswith('--') and at >= 0 and mask[at]:
            removed += len(line.encode()); i = at + len(line); continue
        out.append(line)
        if at >= 0: i = at + len(line)
    body = ''.join(out)
    after = len(body.encode())
    print('top-level comment lines removed: %d B; %d B -> %d B' % (removed, before, after))
    if after > LIMIT:
        print('STILL OVER the cap by %d B — leave it to the three parts.' % (after - LIMIT))
        if not apply: return 0
    if not apply:
        print('(dry run — pass --apply, then run the equivalence gate)'); return 0
    open(TARGET, 'w', encoding='utf-8').write(body)
    print('written. Verify: node tools/verify-schema-equivalence.mjs <before> database/complete-schema.sql')
    return 0

if __name__ == '__main__':
    sys.exit(main('--apply' in sys.argv))
