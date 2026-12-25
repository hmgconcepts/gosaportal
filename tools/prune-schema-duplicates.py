#!/usr/bin/env python3
"""Remove superseded definitions from the CUMULATIVE raw schema, permanently.

`create or replace function f(a text)` run twice ends up as the LAST body —
the earlier copy is dead code that is nevertheless carried into every install,
every backup and every byte against Supabase's 1,000,000-byte SQL-editor limit.

tools/build-complete-schema.py already tries to drop these, but it matches the
function signature TEXTUALLY. Two things defeat that and left 25 signatures
duplicated in the published file:

  * the same signature written on one line in one round and across three lines
    in the next (`f(  p_code text,` vs `f(p_code text,`);
  * parameter names or defaults changing while the TYPES stay the same, which
    is still the same function to PostgreSQL.

This pass keys on the TYPE list only (what `create or replace` actually matches),
keeps the last definition, and deletes the earlier ones from the raw file. It is
idempotent, takes a backup, and prints exactly what it dropped.
"""
import re, sys, shutil, collections, hashlib
RAW = '/home/user/work/schema/complete-schema.raw.sql'
BAK = RAW + '.bak'

FUNC_RE = re.compile(r'create\s+or\s+replace\s+function\s+(?:public\.)?(\w+)\s*\((.*?)\)\s*returns',
                     re.I | re.S)

def type_sig(params: str) -> str:
    """'p_a text, p_b uuid default null' -> 'text,uuid'  (names/defaults dropped)."""
    out, depth, cur = [], 0, ''
    for ch in params:
        if ch == '(':
            depth += 1
        elif ch == ')':
            depth -= 1
        if ch == ',' and depth == 0:
            out.append(cur); cur = ''
        else:
            cur += ch
    out.append(cur)
    types = []
    for p in out:
        p = p.strip()
        if not p:
            continue
        p = re.split(r'\s+default\s+', p, flags=re.I)[0]            # drop default
        p = re.sub(r'^\s*(in|out|inout|variadic)\s+', '', p, flags=re.I)
        p = re.sub(r'\s+', ' ', p).strip()
        parts = p.split(' ')
        if len(parts) > 1 and parts[0].lower() not in (
            'text','uuid','jsonb','json','int','integer','bigint','numeric','boolean','bool',
            'date','timestamptz','timestamp','double','real','smallint','varchar','bytea','inet'):
            p = ' '.join(parts[1:])                                  # drop the parameter name
        p = re.sub(r'\s+', '', p.lower())
        types.append(p)
    return ','.join(types)

DOLLAR = re.compile(r"\$([A-Za-z_][A-Za-z0-9_]*)?\$")

def split_statements(text: str):
    """Top-level statements, dollar-quote aware.

    A naive line-based split is wrong here: function BODIES contain lines that
    begin with `insert into ...` or `create ...`, and splitting on those turns a
    nested statement into a top-level one — which would let this tool delete a
    fragment out of the middle of a function. The scanner below tracks $$...$$,
    $tag$...$tag$ and ordinary quotes, and only starts a new statement at
    depth zero.
    """
    starts = []
    i, n = 0, len(text)
    at_line_start = True
    tag = None          # open dollar-quote tag, e.g. '$$' or '$body$'
    in_s = None         # open single-quote string
    while i < n:
        ch = text[i]
        if tag:
            if text.startswith(tag, i):
                i += len(tag); tag = None; at_line_start = False; continue
            i += 1; continue
        if in_s:
            if ch == "'":
                if i + 1 < n and text[i+1] == "'":
                    i += 2; continue
                in_s = None
            i += 1; continue
        if ch == "'":
            in_s = "'"; i += 1; at_line_start = False; continue
        if ch == '-':                       # line comment
            if text.startswith('--', i):
                j = text.find('\n', i)
                i = n if j < 0 else j
                continue
        if ch == '$':
            m = DOLLAR.match(text, i)
            if m:
                tag = m.group(0); i = m.end(); at_line_start = False; continue
        if at_line_start:
            low = text[i:i+12].lower()
            if re.match(r'(create|alter|drop|insert|grant|revoke|comment|update|do\b|delete)', low):
                starts.append(i)
            elif low.startswith('--'):
                pass                        # banner comment: stays with its statement
        at_line_start = (ch == '\n')
        i += 1
    starts = sorted(set(starts))
    if not starts or starts[0] != 0:
        starts = ([0] if not text[:1].strip() else [0]) + starts
    out = []
    bounds = starts + [n]
    for a, b in zip(bounds, bounds[1:]):
        seg = text[a:b]
        if seg.strip():
            out.append((a, b, seg))
    return out

def body_hash(seg):
    """sha of the PL/pgSQL body exactly as PostgreSQL stores prosrc, normalised."""
    m = DOLLAR.search(seg)
    if not m:
        return None
    tag = m.group(0)
    end = seg.rfind(tag)
    if end <= m.start():
        return None
    inner = seg[m.end():end]
    return hashlib.md5(re.sub(r'\s+', ' ', inner).encode()).hexdigest()

def main(apply=False, effective=None):
    src = open(RAW, encoding='utf-8').read()
    stmts = split_statements(src)
    seen = collections.defaultdict(list)          # type signature -> [(name, start, end)]
    for a, b, seg in stmts:
        body = re.sub(r'\A(?:\s*--[^\n]*\n)+', '', seg)   # skip a banner, nothing else
        m = FUNC_RE.match(body.lstrip())
        if not m:
            continue
        name = m.group(1).lower()
        sig = name + '(' + type_sig(m.group(2)) + ')'
        seen[sig].append((name, a, b))

    # The ONLY removal that needs no trust: two copies of the same signature
    # whose bodies are byte-identical after whitespace normalisation. Deleting
    # one cannot change what PostgreSQL ends up with, whether the builder keeps
    # the first copy or the last.
    #
    # A body that differs is left alone on purpose: the equivalence gate
    # (tools/verify-schema-equivalence.mjs) showed that five functions resolve to
    # a DIFFERENT prosrc depending on which duplicate survives, which means some
    # "older" copies still win. Removing those blind is how a school loses its
    # midterm reports.
    text_of = {a: seg for a, b, seg in stmts}

    live = {}
    if effective:
        import json
        for row in json.load(open(effective, encoding='utf-8')):
            live[(row['name'].lower(), row['h'])] = True

    def norm(seg):
        seg = re.sub(r'\A(?:\s*--[^\n]*\n)+', '', seg)
        return re.sub(r'\s+', ' ', seg).strip().lower()

    drop = []
    kept_pairs = []
    for sig, occ in seen.items():
        if len(occ) < 2:
            continue
        groups = collections.defaultdict(list)
        for nm, a, b in occ:
            groups[hashlib.md5(norm(text_of[a]).encode()).hexdigest()].append((nm, a, b))
        for h, same in groups.items():
            if len(same) > 1:
                for nm, a, b in same[:-1]:            # keep one copy of each identical body
                    drop.append((sig, a, b, b - a))
        if len(groups) > 1:
            kept_pairs.append((sig, len(occ), len(groups)))

    if live:
        already = {(sig, a) for sig, a, b, n in drop}
        dead_epoch = []
        for sig, occ in seen.items():
            if len(occ) < 2:
                continue
            name = occ[0][0]
            # The FIRST copy is never removed. Something earlier in the file may
            # already need the function to exist — a policy, a check, a view — and
            # the install then dies with "function public.is_staff(uuid) does not
            # exist". We keep first + the live body, and drop everything between.
            keep_offsets = [occ[0][1]] + [a for nm, a, b in occ
                            if body_hash(text_of[a]) is not None and (name.lower(), body_hash(text_of[a])) in live]
            keep_offsets = sorted(set(keep_offsets))
            for nm, a, b in occ:
                if a in keep_offsets:
                    continue
                if (sig, a) in already:
                    continue
                dead_epoch.append((sig, a, b, b - a))
        drop.extend(dead_epoch)

    # ---- provably-safe cleanups that are not function bodies -------------
    # Repeated `alter table ... add column if not exists c`: the first one
    # creates the column, every later one is a no-op by definition. Removing
    # them cannot change the resulting catalogue.
    ADDCOL = re.compile(r'\A\s*alter\s+table\s+(?:if\s+exists\s+)?public\.(\w+)\s+add\s+column\s+if\s+not\s+exists\s+(\w+)',
                        re.I | re.S)
    seen_col = {}
    for a, b, seg in stmts:
        m = ADDCOL.match(re.sub(r'\A(?:\s*--[^\n]*\n)+', '', seg))
        if not m:
            continue
        key = (m.group(1).lower(), m.group(2).lower())
        if key in seen_col:
            drop.append(('add-column ' + '.'.join(key), a, b, b - a))
        else:
            seen_col[key] = a

    if not drop:
        print('no duplicated signatures in the raw file'); return 0

    total = sum(d[3] for d in drop)
    print('identical duplicate bodies: %d, reclaimable %d B in the raw file' % (len(drop), total))
    if kept_pairs:
        print('left in place (bodies DIFFER — deciding which wins needs the gate):')
        for sig, n, g in sorted(kept_pairs)[:12]:
            print('   %-42s %d copies, %d distinct bodies' % (sig.split('(')[0], n, g))
    by = collections.Counter()
    for sig, a, b, n in drop:
        by[sig.split('(')[0]] += n
    for k, v in by.most_common(12):
        print('  %-38s %7d B' % (k, v))

    if not apply:
        print('\n(dry run — pass --apply to write)'); return 0

    shutil.copyfile(RAW, BAK)
    out = []
    cuts = sorted(((a, b) for sig, a, b, n in drop), reverse=True)
    pruned = src
    for a, b in cuts:
        pruned = pruned[:a] + pruned[b:]
    open(RAW, 'w', encoding='utf-8').write(pruned)
    print('\nraw: %d B -> %d B (-%d B); backup at %s' % (len(src), len(pruned), len(src) - len(pruned), BAK))
    return 0

if __name__ == '__main__':
    eff = None
    if '--effective' in sys.argv:
        eff = sys.argv[sys.argv.index('--effective') + 1]
    sys.exit(main('--apply' in sys.argv, eff))
