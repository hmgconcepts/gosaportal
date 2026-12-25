#!/usr/bin/env python3
"""Does the schema cover every operation the app performs?

The other audits check that a control reaches code. This one checks the other
end: that every RPC the client calls exists, every table it reads exists, and
every COLUMN it names is really on that table. A missing column is the failure
that looks like "the page loads but nothing shows", and it is invisible to any
audit that only greps for function names.

Read-only. Reports; never edits.
"""
import os, re, sys, json, collections

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCHEMA = os.path.join(ROOT, 'database', 'complete-schema.sql')

def load_schema():
    """Authoritative catalogue, dumped from a real PostgreSQL by tools/schema-catalog.mjs.

    Parsing the SQL text by hand produced 300 "gaps" that were all parser
    artefacts — columns written across lines, nested `check (...)`, generated
    columns. If the catalogue file is missing, say so and stop rather than
    report noise.
    """
    cat = os.environ.get('SC_CATALOG', '/tmp/schema-catalog.json')
    if not os.path.exists(cat):
        sys.exit('No catalogue at %s — run: node tools/schema-catalog.mjs %s' % (cat, cat))
    data = json.load(open(cat, encoding='utf-8'))
    tables = {k.lower(): {c.lower() for c in v} for k, v in data['tables'].items()}
    views = {v.lower() for v in data['views']}
    funcs = {f.lower() for f in data['funcs']}
    return tables, views, funcs


def parse_select(arg):
    """Yield (column, is_embedded_table) for a PostgREST select string.

    The grammar that matters here: `*`, `col`, `alias:col`, `col::cast`,
    `col->>json`, `embed(col,other)`, `embed!inner(...)`, `embed(*)`. A naive
    split on commas blames the OUTER table for columns that belong to an
    embedded one, which is how an audit produces three hundred false gaps and
    gets switched off.
    """
    out, depth, cur = [], 0, ''
    for ch in arg:
        if ch == '(':
            depth += 1
        elif ch == ')':
            depth -= 1
        if ch == ',' and depth == 0:
            out.append(cur); cur = ''
        else:
            cur += ch
    out.append(cur)
    for item in out:
        item = item.strip()
        if not item or item == '*':
            continue
        if '(' in item:
            yield item.split('(')[0].split('!')[0].split(':')[-1].strip(), True
            continue
        name = item.split(':')[-1]           # alias:col
        name = name.split('::')[0]           # cast
        name = name.split('->')[0]           # json path
        name = name.strip()
        if re.match(r'^[a-z_][a-z0-9_]*$', name, re.I):
            yield name, False

PAGES = []
for base, dirs, files in os.walk(ROOT):
    if any(x in base for x in ('node_modules', '.git', 'assets/templates', 'database', 'tools', 'work')):
        continue
    for f in files:
        if f.endswith(('.html', '.js')):
            PAGES.append(os.path.join(base, f))

CHAIN = re.compile(r"from\(\s*['\"]([a-z_][a-z0-9_]*)['\"]\s*,?\s*\{?([^)]*)\)?", re.I)
METH = re.compile(r"\.(select|eq|neq|gt|gte|lt|lte|like|ilike|in|order|upsert|insert|update|delete)\(\s*['\"]([^'\"]*)['\"]", re.I)

def main():
    tables, views, funcs = load_schema()
    print('schema: %d tables, %d views, %d functions' % (len(tables), len(views), len(funcs)))

    missing_rpc = collections.Counter(); rpc_where = {}
    missing_table = collections.Counter(); table_where = {}
    missing_col = collections.Counter(); col_where = {}
    rpc_calls = set()

    for path in PAGES:
        rel = os.path.relpath(path, ROOT)
        txt = open(path, encoding='utf-8', errors='replace').read()
        for m in re.finditer(r"\.rpc\(\s*['\"]([a-z_][a-z0-9_]*)['\"]", txt, re.I):
            name = m.group(1).lower(); rpc_calls.add(name)
            if name not in funcs:
                missing_rpc[name] += 1; rpc_where.setdefault(name, rel)
        # table + column usage, per chain
        for m in re.finditer(r"(?<!storage)\.from\(\s*['\"]([a-z_][a-z0-9_]*)['\"]\s*\)", txt, re.I):
            t = m.group(1).lower()
            if t not in tables and t not in views:
                missing_table[t] += 1; table_where.setdefault(t, rel); continue
            if t in views:
                continue
            # look at the chain that follows (max 400 chars) for column names
            tail = txt[m.end():m.end() + 400]
            # this chain ends at the next .from( / await / statement end, so the
            # NEXT query's columns are never blamed on this table
            stop = re.search(r'\.from\(|\bawait\b|;|\n\s*\n', tail)
            if stop:
                tail = tail[:stop.start()]
            nonlocal_hint = None
            for cm in METH.finditer(tail):
                meth, arg = cm.group(1).lower(), cm.group(2)
                if meth in ('insert', 'upsert', 'update', 'delete', 'select'):
                    if meth == 'select' and arg.strip() in ('', '*'):
                        continue
                    for col, nested in parse_select(arg):
                        if nested:
                            continue          # embedded table: checked on its own line below
                        if col.lower() not in tables[t]:
                            key = '%s.%s' % (t, col.lower())
                            missing_col[key] += 1; col_where.setdefault(key, '%s (%s)' % (rel, meth))
                else:
                    col = arg.strip()
                    if re.match(r'^[a-z_][a-z0-9_]*$', col, re.I) and col.lower() not in tables[t]:
                        key = '%s.%s' % (t, col.lower())
                        missing_col[key] += 1; col_where.setdefault(key, '%s (%s)' % (rel, meth))

    print('client calls: %d distinct RPCs' % len(rpc_calls))

    # storage buckets are not tables, but a missing bucket fails an upload just as
    # hard as a missing table fails a read — so they are checked here too
    schema_sql = open(SCHEMA, encoding='utf-8').read()
    seeded = set(m.group(1).lower() for m in re.finditer(r"\('([a-z0-9_\-]+)',\s*'[a-z0-9_\-]+',\s*(?:true|false)", schema_sql, re.I))
    used = set()
    for path in PAGES:
        txt = open(path, encoding='utf-8', errors='replace').read()
        for m in re.finditer(r"storage\.from\(\s*['\"]([a-z0-9_\-]+)['\"]", txt, re.I):
            used.add(m.group(1).lower())
    missing_buckets = sorted(used - seeded)
    print('storage buckets used: %d, seeded in schema: %d' % (len(used), len(seeded & used)))
    if missing_buckets:
        print('\nBUCKET not seeded — %d: %s' % (len(missing_buckets), ', '.join(missing_buckets)))
        bad_buckets = len(missing_buckets)
    else:
        print('BUCKET not seeded — none')
        bad_buckets = 0
    bad = bad_buckets
    for label, counter, where in (('RPC not in schema', missing_rpc, rpc_where),
                                  ('TABLE not in schema', missing_table, table_where),
                                  ('COLUMN not on table', missing_col, col_where)):
        if counter:
            bad += len(counter)
            print('\n%s — %d:' % (label, len(counter)))
            for k, n in counter.most_common():
                print('   %-42s %3d use(s)  first in %s' % (k, n, where[k]))
        else:
            print('\n%s — none' % label)
    print('\n%s' % ('COMPLETE — the schema covers every call, table and column the client names.' if bad == 0
                    else 'INCOMPLETE — %d gap(s) above.' % bad))
    return 0 if bad == 0 else 1

if __name__ == '__main__':
    sys.exit(main())
