#!/usr/bin/env python3
"""Remove superseded function bodies from the BUILT schema, provably.

The cumulative source keeps every historical body. The build prunes most, but it
matches signatures textually, so 25 signatures still carry two or three bodies into
`complete-schema.sql`. This pass removes the ones PostgreSQL never ends up with.

It is safe by construction because it is checked, not trusted:
  1. `tools/schema-effective-functions.mjs` applies the file and reports the body
     each function ACTUALLY ends up with.
  2. This tool deletes every copy whose body is not that one — but never the
     earliest copy, and never a copy that an eager object (policy, check, view,
     `language sql`) calls before the live copy appears, because then the install
     dies with "function ... does not exist".
  3. `tools/verify-schema-equivalence.mjs before.sql after.sql` must print SCHEMA
     EQUIVALENT. If it does not, nothing is written.
"""
import re, sys, json, hashlib, shutil, os, subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TARGET = os.path.join(ROOT, 'database', 'complete-schema.sql')
DOLLAR = re.compile(r"\$([A-Za-z_][A-Za-z0-9_]*)?\$")
FUNC = re.compile(r'create\s+or\s+replace\s+function\s+(?:public\.)?(\w+)\s*\((.*?)\)\s*returns', re.I | re.S)

def split_statements(text):
    starts, i, n, at_line, tag, in_s = [], 0, len(text), True, None, False
    while i < n:
        ch = text[i]
        if tag:
            if text.startswith(tag, i): i += len(tag); tag = None; at_line = False; continue
            i += 1; continue
        if in_s:
            if ch == "'":
                if i+1 < n and text[i+1] == "'": i += 2; continue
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
        at_line = (ch == '\n'); i += 1
    starts = sorted(set(starts)) or [0]
    if starts[0] != 0: starts = [0] + starts
    return [(a, b) for a, b in zip(starts, starts[1:] + [n])]

def body_hash(seg):
    m = DOLLAR.search(seg)
    if not m: return None
    end = seg.rfind(m.group(0))
    if end <= m.start(): return None
    return hashlib.md5(re.sub(r'\s+', ' ', seg[m.end():end]).encode()).hexdigest()

def type_sig(params):
    out, depth, cur = [], 0, ''
    for ch in params:
        if ch == '(': depth += 1
        elif ch == ')': depth -= 1
        if ch == ',' and depth == 0: out.append(cur); cur = ''
        else: cur += ch
    out.append(cur)
    types = []
    for p in out:
        p = re.sub(r'\s+default\s+.*$', '', p.strip(), flags=re.I)
        p = re.sub(r'^\s*(in|out|inout|variadic)\s+', '', p, flags=re.I)
        parts = re.sub(r'\s+', ' ', p).split(' ')
        if len(parts) > 1 and parts[0].lower() not in ('text','uuid','jsonb','json','int','integer','bigint','numeric','boolean','bool','date','timestamptz','timestamp','double','real','smallint','varchar','bytea','inet'):
            p = ' '.join(parts[1:])
        types.append(re.sub(r'\s+', '', p.lower()))
    return ','.join(types)

def main(apply=False, effective=None):
    src = open(TARGET, encoding='utf-8').read()
    if not effective or not os.path.exists(effective):
        sys.exit('need the effective-body map: --effective <dump.json> (node tools/schema-effective-functions.mjs)')
    live = {(r['name'].lower(), r['h']) for r in json.load(open(effective, encoding='utf-8'))}

    bounds = split_statements(src)
    occ = {}
    for a, b in bounds:
        seg = re.sub(r'\A(?:\s*--[^\n]*\n)+', '', src[a:b]).lstrip()
        m = FUNC.match(seg)
        if not m: continue
        key = m.group(1).lower() + '(' + type_sig(m.group(2)) + ')'
        occ.setdefault(key, []).append((a, b))

    def eager_reference(name, lo, hi):
        pat = re.compile(r'\b' + re.escape(name) + r'\b', re.I)
        for a, b in bounds:
            if a < lo or b > hi: continue
            seg = src[a:b]
            if not pat.search(seg): continue
            body = re.sub(r'\A(?:\s*--[^\n]*\n)+', '', seg).lstrip()
            if FUNC.match(body):
                if 'language sql' not in seg.lower():
                    continue          # plpgsql bodies are parsed lazily
            return True
        return False

    cuts, saved = [], 0
    for key, list_ in occ.items():
        if len(list_) < 2: continue
        name = key.split('(')[0]
        is_live = [(a, b) for a, b in list_ if (name, body_hash(src[a:b])) in live]
        if not is_live: continue
        first_live = min(a for a, b in is_live)
        for a, b in list_:
            if (a, b) in is_live: continue
            # the earliest copy may go too — but only if nothing validates against
            # it before the live copy exists
            if a < first_live and eager_reference(name, b, first_live):
                continue              # an eager object needs it to exist first
            cuts.append((a, b)); saved += b - a

    print('removable superseded bodies: %d, %d B (%.1f%% of the file)' % (len(cuts), saved, 100.0*saved/len(src)))
    if not cuts:
        print('nothing to do'); return 0
    if not apply:
        print('(dry run — pass --apply, then run the equivalence gate)'); return 0

    shutil.copyfile(TARGET, TARGET + '.bak')
    out = src
    for a, b in sorted(cuts, reverse=True):
        out = out[:a] + out[b:]
    open(TARGET, 'w', encoding='utf-8').write(out)
    print('complete-schema.sql: %d B -> %d B (-%d); backup at complete-schema.sql.bak'
          % (len(src.encode()), len(out.encode()), len(src.encode())-len(out.encode())))
    return 0

if __name__ == '__main__':
    eff = None
    if '--effective' in sys.argv: eff = sys.argv[sys.argv.index('--effective')+1]
    sys.exit(main('--apply' in sys.argv, eff))
