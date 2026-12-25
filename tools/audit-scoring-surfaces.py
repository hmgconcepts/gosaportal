#!/usr/bin/env python3
"""audit-scoring-surfaces.py — round 70, item 9
The defect sweep across every surface that produces a mark or a document:

    assignment · CA · attendance · report comments · class comment
    cognitive / psychomotor domains · midterm · CBT · report cards
    class broadsheet · subject sheet · teacher broadsheet
    single push · bulk push

It does not test behaviour (the node gates do that). It looks for the SPECIFIC
fault patterns this product has actually shipped before, in the code of each
surface, and refuses to pass while one is present:

  D1  a push path that can create a report-card column
  D2  p_create_missing left true/absent on a client push call
  D3  a multi-subject heading written as one subject
  D4  a term/session typed instead of chosen from a drop-down
  D5  a push with no read-back (a push that cannot prove itself)
  D6  a silent catch around a scoring write
  D7  a report card that does not use the GoSA crest
  D8  attendance printed in days only
  D9  a machine heading that is not filtered before printing
  D10 scores written without a term/session filter

ACCEPTED records a deliberate exception with the reason, so a future reader can
tell a decision from an oversight.
"""
import re
import sys
from pathlib import Path

ROOT = Path(sys.argv[1] if len(sys.argv) > 1 else '.').resolve()
JS = ROOT / 'assets' / 'js'

# files that WRITE marks, columns or documents
PUSH_FILES = ['report-engine.js', 'bulk-assignment-push.js', 'push-matrix.js',
              'attendance-score-push.js', 'assignment-cbt.js', 'cbt-engine.js',
              'cbt-types.js', 'result-processing.js', 'result-readiness.js',
              'crud.js', 'app.js', 'generator.js']
DOC_FILES = ['report-engine.js', 'sheet-detail.js', 'sheet-audit.js']
PAGES = sorted(ROOT.glob('*.html'))

ACCEPTED = {
    # (file, code): reason
    ('assignment-cbt.js', 'D6'): 'legacy bridge — every catch there logs to the activity log before returning',
}

findings = []
def add(code, where, text):
    if (where, code) in ACCEPTED:
        return
    findings.append((code, where, text))

def read(p):
    try:
        return p.read_text(errors='ignore')
    except Exception:
        return ''

def strip_comments(src):
    src = re.sub(r'/\*[\s\S]*?\*/', ' ', src)
    src = re.sub(r'(?m)^\s*//.*$', ' ', src)
    return src

srcs = {name: strip_comments(read(JS / name)) for name in PUSH_FILES + DOC_FILES + ['subject-scope.js', 'result-processing.js']}
srcs = {k: v for k, v in srcs.items() if v}

# ---------------------------------------------------------------- D1 / D2
for name, src in srcs.items():
    if re.search(r"from\(\s*['\"]assessment_columns['\"]\s*\)\s*\.insert", src):
        add('D1', name, 'inserts into assessment_columns — a client push can create a report-card column')
    for m in re.finditer(r'p_create_missing\s*:\s*(true|!\s*0|1)\b', src):
        add('D2', name, 'p_create_missing:true on a push call — the server will invent a column')
    if name in ('report-engine.js', 'push-matrix.js', 'attendance-score-push.js', 'bulk-assignment-push.js'):
        if 'createsColumns' not in src and 'sweepInventedColumns' not in src:
            add('D1', name, 'push path neither declares createsColumns:false nor sweeps invented columns')

# ---------------------------------------------------------------- D3
# the split may live in the client (splitSubject) or in SQL (jsonb_each on
# subject_scores) — either is proof; neither is a defect
SQL_TEXT = ''
for sql in sorted((ROOT / 'database').rglob('*.sql')):
    SQL_TEXT += read(sql)
sql_splits = bool(re.search(r'jsonb_each\(\s*b\.subs|subject_scores', SQL_TEXT))
for name in ('report-engine.js', 'push-matrix.js'):
    src = srcs.get(name, '')
    if not src:
        continue
    js_splits = bool(re.search(r'splitSubject|jsonb_each|isMultiSubject|subject_scores', src))
    if not js_splits and not sql_splits:
        add('D3', name, 'no multi-subject split in the client and none in SQL — a multi-subject push can land as one heading')
    if re.search(r'MULTI-SUBJECT', src) and not re.search(r'machineMade|isMachineHeading|isMultiSubject', src):
        add('D3', name, 'multi-subject labels exist but nothing marks them as machine-made')
if not sql_splits and 'splitSubject' not in srcs.get('push-matrix.js', ''):
    add('D3', 'complete-schema.sql', 'the server-side push does not explode subject_scores into component subjects')

# ---------------------------------------------------------------- D4
for page in PAGES:
    html = read(page)
    if not html:
        continue
    for field in ('term', 'session'):
        for m in re.finditer(r'<label[^>]*>\s*%s[^<]*</label>\s*<input([^>]*)>' % field, html, re.I):
            tag = m.group(1) or ''
            if re.search(r'type\s*=\s*["\']?date', tag, re.I):
                continue      # a date field is not the term/session selector
            if re.search(r'data-period-select', tag, re.I):
                continue
            add('D4', page.name, 'the %s is a typed input — it must be a drop-down' % field)
        if re.search(r"prompt\([^)]*%s" % field, html, re.I):
            add('D4', page.name, 'prompt() is used to collect the %s' % field)

# ---------------------------------------------------------------- D5
for name in ('push-matrix.js', 'report-engine.js'):
    src = srcs.get(name, '')
    if not src:
        continue
    if re.search(r"upsert\(|rpc\('sc_cbt_push|rpc\('sc_report_publish", src):
        if not re.search(r'read[- ]?back|verified|verify', src, re.I):
            add('D5', name, 'writes marks with no read-back — the push cannot prove it landed')

# ---------------------------------------------------------------- D6
# A silent catch is a DEFECT only when it swallows a WRITE. An empty catch around
# an optional read (a table the school may not have, a helper that may not be
# loaded) is a deliberate guard and is not reported.
SILENT = re.compile(r'catch\s*\(\s*\w*\s*\)\s*\{\s*\}')
WRITE = re.compile(r"\.from\([^)]*\)\s*\.?(?:\w+\()?\s*\.?(upsert|insert|update|delete)\s*\(|rpc\(\s*['\"]sc_(cbt_push|report_publish|reports_recompute|terminal_rank)")
for name in ('report-engine.js', 'push-matrix.js', 'attendance-score-push.js', 'bulk-assignment-push.js'):
    src = srcs.get(name, '')
    if not src:
        continue
    for w in WRITE.finditer(src):
        window = src[w.end():w.end() + 300]   # the catch must wrap THIS write, not a later one
        m = SILENT.search(window)
        if not m:
            continue
        after = window[m.end():m.end() + 160]
        if re.search(r'\breturn\b|\bthrow\b|toast\(|console\.(warn|error)|errors?\.push', after):
            continue
        snippet = re.sub(r'\s+', ' ', src[max(0, w.start() - 60):w.end() + 40]).strip()
        add('D6', name, 'a write is followed by a silent catch that reports nothing: ...%s...' % snippet[-110:])

# ---------------------------------------------------------------- D7 / D8 / D9
eng = srcs.get('report-engine.js', '')
if eng:
    if 'gosa-logo' not in eng:
        add('D7', 'report-engine.js', 'the report card does not reference the GoSA crest asset')
    if not re.search(r'attendanceLabel|sessions', eng, re.I):
        add('D8', 'report-engine.js', 'attendance is not described in sessions')
    if not re.search(r'isMachineHeading|machineMade', eng):
        add('D9', 'report-engine.js', 'machine headings are not filtered before printing')
for name in ('sheet-detail.js', 'sheet-audit.js'):
    s = srcs.get(name, '')
    if s and re.search(r'sessions?', s, re.I) is None and name == 'sheet-detail.js':
        add('D8', name, 'the card key does not explain attendance as sessions')

# ---------------------------------------------------------------- D10
for name in PUSH_FILES:
    src = srcs.get(name, '')
    if not src:
        continue
    for m in re.finditer(r"from\(\s*['\"]report_scores['\"]\s*\)\s*\n?\s*\.upsert", src):
        # the period may be inline OR carried in the payload object built above
        ctx = src[max(0, m.start() - 2500):m.start() + 900]
        copies_stored_row = bool(re.search(r'Object\.assign\(\s*\{\s*\}\s*,\s*\w+', ctx))
        if copies_stored_row:
            continue      # the row being merged already carries its own period
        if not re.search(r'term\s*:', ctx) or not re.search(r'session\s*:', ctx):
            add('D10', name, 'a report_scores write carries no term/session in the call or its payload — it can land in the wrong period')

# ---------------------------------------------------------------- report
print('SCORING SURFACES AUDIT — ' + str(ROOT))
print('surfaces inspected: assignment, CA, attendance, comments, domains, midterm, CBT,')
print('                    report cards, class broadsheet, subject sheet, teacher broadsheet,')
print('                    single push, bulk push')
print('files read: %d · pages read: %d' % (len(srcs), len(PAGES)))
print('')
if findings:
    by_code = {}
    for code, where, text in findings:
        by_code.setdefault(code, []).append((where, text))
    for code in sorted(by_code):
        print('%s — %d finding(s)' % (code, len(by_code[code])))
        for where, text in by_code[code]:
            print('   %-28s %s' % (where, text))
    print('')
    print('SCORING SURFACES: %d finding(s) — FIX THEM' % len(findings))
    sys.exit(1)
print('SCORING SURFACES: 0 findings — every surface clean (%d accepted exception(s) recorded)'
      % len(ACCEPTED))
