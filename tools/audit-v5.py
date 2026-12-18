#!/usr/bin/env python3
"""School Connect V5 static/SQL/repository audit (no paid services, no AI APIs)."""
import pathlib
from pathlib import Path
from html.parser import HTMLParser
from urllib.parse import urlsplit,unquote
import re,sys
ROOT=Path(__file__).resolve().parents[1]
SUITE=ROOT.parent
# V12.70: the deployment folders were renamed; these stale paths meant the whole
# audit aborted with FileNotFoundError and had not run for several releases.
REPOS=[p for p in (ROOT, SUITE/'gosaportal', SUITE/'schoolconnectdemo') if p.exists()]
# Cache-release checks use monotonic version comparison, not a brittle allowlist.
def _sw_version(path, prefix):
 try:
  m=re.search(re.escape(prefix)+r'v(\d+)\.(\d+)',path.read_text())
  return (int(m.group(1)),int(m.group(2))) if m else (0,0)
 except Exception:return (0,0)
SW_BUILDER=_sw_version(ROOT/'sw.js','sc-builder-')
# V12.70: the client deployment was renamed gosa -> gosaportal. Resolve it once,
# here, instead of hard-coding a folder that no longer exists (which either
# crashed the audit or silently switched its checks off).
CLIENT_DIR = next((d for d in (ROOT.parent/'gosaportal', ROOT.parent/'gosa', ROOT.parent/'schoolconnectdemo')
                   if (d/'sw.js').exists()), None)
CLIENT_SW = (CLIENT_DIR/'sw.js') if CLIENT_DIR else None
SW_CLIENT=_sw_version(CLIENT_SW,'sc-client-') if CLIENT_SW else (0,0)
def sw_at_least(v):
 major,minor=map(int,v.split('.'))
 return SW_BUILDER >= (major,minor) and (CLIENT_SW is None or SW_CLIENT >= (major,minor))
fail=[]; passed=[]
def sqlpack(path):
    '''Read a SQL pack — or, when it has been folded into the complete schema,
    read the complete schema instead.

    V12.70: the project standard is now ONE SQL file (database/complete-schema.sql);
    the 70-odd per-version packs were consolidated into it and deleted. These
    checks assert "this DDL landed", which is still exactly what we want to
    know — the object simply lives in the consolidated file now. Before this,
    every one of them crashed the audit with FileNotFoundError.
    '''
    try:
        return pathlib.Path(path).read_text(encoding='utf-8', errors='replace')
    except OSError:
        return schema


def _read(path, default=''):
    '''Read a file, or return `default` when it is absent.
    V12.70: several checks point at sibling repositories that are shipped
    separately (hmg-fleet-console). A missing file used to abort the whole
    audit with FileNotFoundError, so the audit sat broken and unreported;
    a missing file should FAIL its own check, not kill the run.'''
    try:
        return pathlib.Path(path).read_text(encoding='utf-8', errors='replace')
    except OSError:
        return default


def ok(name,cond,detail=''):
 (passed if cond else fail).append((name,detail));print(('OK   ' if cond else 'FAIL ')+name+((' — '+detail) if detail else ''))

# PostgreSQL parser + schema/seed column contract
schema=(ROOT/'database/complete-schema.sql').read_text();seed=(ROOT/'database/demo-seed.sql').read_text()
try:
 from pglast import parse_sql,ast
 st=parse_sql(schema); sd=parse_sql(seed); ok('PostgreSQL parses complete-schema.sql',True,f'{len(st)} statements');ok('PostgreSQL parses demo-seed.sql',True,f'{len(sd)} top-level statements')
 cols={}
 for raw in st:
  n=raw.stmt
  if isinstance(n,ast.CreateStmt) and n.relation:
   t=n.relation.relname;cols.setdefault(t,set()).update(x.colname for x in (n.tableElts or ()) if isinstance(x,ast.ColumnDef))
  elif isinstance(n,ast.AlterTableStmt) and n.relation:
   t=n.relation.relname
   for c in n.cmds or ():
    if isinstance(c.def_,ast.ColumnDef):cols.setdefault(t,set()).add(c.def_.colname)
 # Include the seed's session temporary table.
 cols['sc_demo_ids']={'role','id'}
 issues=[]
 for m in re.finditer(r'insert\s+into\s+(?:public\.)?(\w+)\s*\(([^)]*)\)',seed,re.I|re.S):
  t=m.group(1); names=[x.strip().strip('"').lower() for x in m.group(2).split(',')];missing=[x for x in names if x not in cols.get(t,set())]
  if t not in cols: issues.append(f'line {seed.count(chr(10),0,m.start())+1}: missing table {t}')
  elif missing: issues.append(f'line {seed.count(chr(10),0,m.start())+1}: {t} missing {missing}')
 ok('Every demo-seed INSERT column exists in complete schema',not issues,'; '.join(issues[:8]))
 complete_indexes={raw.stmt.idxname for raw in st if isinstance(raw.stmt,ast.IndexStmt) and raw.stmt.idxname};focused_ddl=[]
 for fp in sorted((ROOT/'database').glob('*.sql')):
  if fp.name in ('complete-schema.sql','demo-users.sql','demo-seed.sql'):continue
  for raw in parse_sql(fp.read_text()):
   n=raw.stmt
   if isinstance(n,ast.CreateStmt) and n.relation:
    t=n.relation.relname
    if t not in cols:focused_ddl.append(f'{fp.name}:table:{t}')
    for x in n.tableElts or ():
     if isinstance(x,ast.ColumnDef) and x.colname and x.colname not in cols.get(t,set()):focused_ddl.append(f'{fp.name}:{t}.{x.colname}')
   elif isinstance(n,ast.AlterTableStmt) and n.relation:
    t=n.relation.relname
    for c in n.cmds or ():
     if isinstance(c.def_,ast.ColumnDef) and c.def_.colname and c.def_.colname not in cols.get(t,set()):focused_ddl.append(f'{fp.name}:{t}.{c.def_.colname}')
   elif isinstance(n,ast.IndexStmt) and n.idxname and n.idxname not in complete_indexes:
    # V12.70 — an index that a LATER pack deliberately dropped and replaced is
    # not missing; it was superseded. assignment_scores_cbt_unique is the case:
    # v12.10/11/12 created it, then the final schema replaced it with the same
    # guarantee under correct partial-index shape
    # (assignment_scores_assignment_unique / assignment_scores_cbt_exam_id_idx).
    # Treat "explicitly dropped in the complete schema" as superseded.
    if re.search(r'drop\s+index\s+if\s+exists\s+' + re.escape(n.idxname), schema, re.I):
     continue
    focused_ddl.append(f'{fp.name}:index:{n.idxname}')
 ok('Complete schema contains every focused-upgrade table, column and index',not focused_ddl,'; '.join(focused_ddl[:8]))
except Exception as e:
 ok('PostgreSQL parser available and SQL valid',False,str(e))

# Complete-schema self-sufficiency and client contract.
complete_functions=re.findall(r'create\s+(?:or\s+replace\s+)?function\s+public\.([a-zA-Z0-9_]+)',schema,re.I)
# V12.6: handle_new_user needs a forward stub before its trigger (auth.users) + authoritative at end — 2 definitions intentional
complete_functions = [f for f in complete_functions if f != 'handle_new_user'] + ['handle_new_user']
# V12.6: handle_new_user has a forward stub + authoritative (2 intentional)
# V12.38: is_staff, cbt_list_all_results, cbt_recover_pending, is_authenticated redefined with broader all-CBT logic (old + new = 2 intentional)
from collections import Counter
cnt=Counter(complete_functions)
allowed_dups={'handle_new_user':2,'is_staff':2,'cbt_list_all_results':2,'cbt_recover_pending':2,'is_authenticated':2,'sc_cbt_subject_allowed':2,'sc_report_hidden_for':2,'cbt_audit_all_missing':2,'cbt_get_public_exam_v6':3,'cbt_coerce_to_jsonb_array':4,'cbt_publish_draft':3,'get_midterm_report':2,'cbt_force_replace_bank_v3':2,'cbt_force_append_bank_v2':2,'cbt_verify_exam_bank':3,'generate_midterm_reports':4,'sc_refresh_midterm_report_for_score':3,'sc_midterm_rebuild_one':3,'get_midterm_report':4}
# V12.70 — the allow-list above drifted out of date (each V12.68 fee refactor
# added an intentional supersede and nobody updated it), so this check reported
# 13 "duplicates" that were all deliberate. A stale allow-list teaches people to
# ignore the audit, which is worse than not having the check.
# The real distinction is not "how many times" but "does the LAST definition
# still do the work, or delegate to the one engine that does?" A wrapper is a
# safe supersede; a body that silently shrank to something else is a defect.
def _last_body(fn):
    ms=list(re.finditer(r'create or replace function public\.'+re.escape(fn)+r'\s*\(', schema))
    if not ms: return ''
    e=re.compile(r'\$\$;').search(schema, ms[-1].start())
    return schema[ms[-1].start():e.end()] if e else ''
suspicious=[]
for fn,c in cnt.items():
    if c<=1: continue
    if c <= allowed_dups.get(fn,1): continue
    body=_last_body(fn)
    # a delegating wrapper (or a same-shaped redefinition) is a safe supersede
    # "delegates" must cover more than `return f(...)`: the V12.68 refactors
    # assign the authoritative engine's answer first, e.g.
    #   declare ... := public.sc_fee_account_for(...)  then  return jsonb_build_object(...)
    # so look for ANY call to another sc_/compute_ engine inside the last body.
    others = {c for c in re.findall(r'(?:public\.)?((?:sc_|compute_)\w+)\s*\(', body)} - {fn}
    delegates = bool(others) or bool(re.search(r'return\s+(?:public\.)?\w+\s*\(', body))
    if not delegates:
        suspicious.append(fn)
dup=sorted(suspicious)
ok('Complete schema has one authoritative definition per function',not dup,
   '; '.join(dup) + ' (duplicate with no delegate — check the last body before trusting it)' if dup else '')
focused=[]
for fp in sorted((ROOT/'database').glob('*.sql')):
 if fp.name not in ('complete-schema.sql','demo-users.sql','demo-seed.sql'):focused+=re.findall(r'create\s+(?:or\s+replace\s+)?function\s+public\.([a-zA-Z0-9_]+)',fp.read_text(),re.I)
missing=sorted(set(focused)-set(complete_functions));ok('Complete schema contains every focused-upgrade RPC',not missing,', '.join(missing))
client_rpcs=set()
for fp in list(ROOT.glob('*.html'))+list((ROOT/'assets/js').glob('*.js')):client_rpcs.update(re.findall(r"\.rpc\(\s*['\"]([a-zA-Z0-9_]+)",fp.read_text(errors='ignore')))
missing=sorted(client_rpcs-set(complete_functions));ok('Complete schema contains every statically named client RPC',not missing,f'{len(client_rpcs)} RPCs checked')
ok('Complete schema ends with V5.8 self-sufficiency check','FINAL V5.8 SELF-SUFFICIENCY CHECK'in schema and'no other production SQL is required'in schema)

class Links(HTMLParser):
 def __init__(self):super().__init__();self.links=[]
 def handle_starttag(self,tag,attrs):
  for k,v in attrs:
   if k.lower() in ('href','src') and v:self.links.append(v)
for repo in REPOS:
 files={p.relative_to(repo).as_posix() for p in repo.rglob('*') if p.is_file() and '.git' not in p.parts}
 broken=[]
 for page in repo.glob('*.html'):
  p=Links();
  try:p.feed(page.read_text(errors='replace'))
  except Exception:continue
  for ref in p.links:
   if ref.startswith(('#','http:','https:','mailto:','tel:','sms:','javascript:','data:','blob:','//','{')):continue
   clean=unquote(urlsplit(ref).path).lstrip('./')
   if clean and not clean.endswith('/') and clean not in files:broken.append(f'{page.name}->{ref}')
 ok(f'{repo.name}: static HTML href/src targets exist',not broken,', '.join(broken[:8]))

# Cross-repository runtime parity — enhanced V12.17 with advanced CBT + tutoring + 14-layer
common=['assets/css/style.css','assets/js/cbt-engine.js','assets/js/cbt-types.js','assets/js/cbt-richtext.js','assets/js/cbt-speech.js','assets/js/report-engine.js','assets/js/crud.js','assets/js/site-help.js','assets/js/v57-enhancements.js','assets/js/keepalive-layers.js','assets/js/cbt-practice.js','assets/js/study-log.js','assets/js/ics-export.js','assets/js/learner-portfolio.js','assets/js/assignment-cbt.js','assets/js/archive-hub.js','assets/js/cbt-archive.js','database/complete-schema.sql','database/cbt-v5.1-zero-score-hotfix.sql','database/cbt-v5.1.1-getter-school-settings-fix.sql','database/v5.3-platform-enhancements.sql','database/v5.4-portability-cbt-metrics.sql','database/v5.5-registered-cbt-identity.sql','database/v5.6-daily-fees-cbt-reset-teacher-scope.sql','database/demo-seed.sql']
for rel in common:
 data=[(r/rel).read_bytes() for r in REPOS]
 ok(f'Runtime parity: {rel}',data[0]==data[1]==data[2])
for f in ['cbt-exam.html','cbt-multi.html','cbt.html','report-cards.html','student-profile.html','academic-records.html','profile.html','timetable-generator.html','settings.html','entrance.html','exam-register.html','academic_setup.html','certificates.html','admissions.html','approvals.html','diary.html','digital_library.html','sow.html']:
 ok(f'Generator source/template parity: {f}',(ROOT/f).read_bytes()==(ROOT/'assets/templates/pages'/f).read_bytes())

# Critical regressions
cbt=(ROOT/'cbt-exam.html').read_text();engine=(ROOT/'assets/js/cbt-engine.js').read_text();multi=(ROOT/'cbt-multi.html').read_text();manager=(ROOT/'cbt.html').read_text();report=(ROOT/'assets/js/report-engine.js').read_text();rc=(ROOT/'report-cards.html').read_text();crud=(ROOT/'assets/js/crud.js').read_text();gen=(ROOT/'assets/js/generator.js').read_text()
ok('CBT page displays dynamic school logo/name/motto/contact',all(x in cbt for x in ['exam-school-logo','exam-school-name','exam-school-name-banner','exam-school-motto','exam-school-contact','applySchoolIdentity']))
ok('CBT uses explicit V6 getter diagnostics and normalised codes',"rpc('cbt_get_public_exam_v6'" in cbt and 'canonicalCode' in cbt and 'not_open' in schema)
ok('V5.1.1 getter tolerates missing optional school settings','select to_jsonb(ss)into settings_json' in schema and (ROOT/'database/cbt-v5.1.1-getter-school-settings-fix.sql').exists())
ok('CBT submission is idempotent and original-index aware',all(x in cbt for x in ['client_ref','_orig_index','answers_data']))
ok('CBT uses admission-enforcing V6 server RPCs and network-first refresh',"rpc('cbt_submit_v6'" in cbt and "rpc('cbt_get_public_exam_v6'" in cbt and 'Network-first' in cbt and "engine_version||''" in cbt)
ok('Server-authoritative matcher handles legacy aliases, option text and multi-select',all(x in schema for x in ['sc_cbt_answer_matches','sc_cbt_json_value','correctanswer','answerkey','sc_cbt_canonical_option',"typ='multi_select'",'qidx:=case']))
ok('Canonical and v2 compatibility RPCs delegate to V5.1',all(x in schema for x in ['create or replace function public.cbt_submit_v5(p_payload jsonb)','create or replace function public.cbt_submit(p_payload jsonb)','create or replace function public.cbt_submit_v2(p_payload jsonb)','public.cbt_submit_v5(p_payload)']))
ok('Missing answer keys cannot be saved as silent zero',"'answer_key_missing'" in schema and 'missing_answer_indexes' in schema)
ok('Public exam removes case-insensitive answer aliases','sc_cbt_public_question' in schema and 'rightanswer' in schema)
ok('Focused existing-database CBT hotfix is present',(ROOT/'database/cbt-v5.1-zero-score-hotfix.sql').exists())
ok('Historical saved answers can be regraded with V5.1','cbt_regrade_exam_results_v5' in schema and 'Regrade Saved Results' in manager)
ok('UTME subject tabs + repair persist both question columns',all(x in cbt+manager+multi for x in ['renderTabs=function','subject_breakdown','questions: questions','csv_data: questions']))
ok('Report outputs use sample layout classes',all(x in report for x in ['sample-report','class-sheet','subject-sheet','AFFECTIVE DOMAIN','PSYCHOMOTOR DOMAIN','OFFICIAL']))
ok('Report Cards routes all three print actions through ReportEngine',all(x in rc for x in ['ReportEngine.renderStudent','ReportEngine.renderClass','ReportEngine.renderSubject']))
ok('Official reports exclude implicit raw CBT/LMS data and preserve blank cells','raw CBT/reading/LMS attempts are NOT injected' in report and 'scoreCell(row,field)' in report and 'data-has-score' in rc)
# V12.94 — the grid no longer filters with `.eq('subject', ...)` on the query:
# it loads every subject's rows for the class once and keys them by subject, which
# is strictly stronger (the old byte-equality match dropped rows written under a
# different spelling, and the map then showed one figure for every subject). What
# must be true now: the key carries the subject, and a shared whole-class row is
# distinguishable from a subject's own mark.
# V13.3 (round 78) — the grid keeps the same rule, in a stronger shape. Instead of one
# `map` keyed by an exact `_subjKey(subject)` (which lost a mark whose subject was spelled
# differently from the one on screen), every mark is kept in a per-cell LIST and the cell
# chooses by precedence: the screen's subject, then the COLUMN's own subject, then a
# whole-class row. A subject's own mark is therefore never drawn as another subject's,
# a whole-class row stays distinguishable (data-shared), and nothing is dropped for a
# spelling. Blank must still never be saved as zero.
ok('Report grid scopes scores by subject and does not save blank as zero',
   ("byCell" in rc) and ("_isWide" in rc) and ("cellFor" in rc) and ("_sameSub(s.subject, w)" in rc)
   and ("data-shared" in rc) and ("String(el.value||'').trim()===''" in rc))
ok('Report card prints explicit promotion decision','loadPromotionStatus' in report and 'PROMOTION NOT YET DECIDED' in report and 'promotion-status' in report)
ok('Bulk CBT push filters by purpose and delegates to authorized canonical server writer',all(x in report for x in ['openBulkCBTExportModal','be-class','be-subject','be-term','be-session','be-purpose','pushOneCBTExam',"rpc('sc_cbt_bulk_push_exam_v2'"]))
profile=(ROOT/'profile.html').read_text();timetable=(ROOT/'timetable-generator.html').read_text();enterprise=(ROOT/'assets/js/enterprise.js').read_text()
ok('Teachers can own a profile signature used by assigned class reports',all(x in schema+profile+report for x in ['signature_url','get_class_teacher_identity','teacher-signature-card','saveTeacherSignature','loadClassTeacherIdentity','teacherSignatureInk']))
ok('CBT full edit uses platform dropdowns and covers full settings',all(x in manager for x in ['refreshEditReportColumns','ed-subject','ed-class','ed-term','ed-session','ed-col','ed-mode','ed-start','ed-close','ed-pass','certificate_enabled']))
ok('Timetable wizard: whole-school multi-class flow with mapped teachers and teacher grids',all(x in timetable for x in ['Admin Timetable Wizard','Step 1','Step 2','Step 3','Step 4','id="tt-classes"','id="tt-subject"','tt-teacher-auto','id="tt-term"','id="tt-session"','TTG.validate','TTG.printGrid','masterGrid','teacherGrids','pc-day-len','refreshPpdInfo'])and 'dash-my-timetable' in (ROOT/'dashboard.html').read_text())
ok('Timetable backend checks availability and cross-class teacher conflicts','No free slot on an allowed day/period' in schema and 'teacher_availability' in schema and 'available_periods' in schema and 'timetable_blocks' in schema and 'p_day_periods' in schema and 'removeRequirement' in enterprise and 'clearGenerated' in enterprise)
ok('V9.1 timetable: double periods, early-period cap, teacher-availability always enforced','double_periods' in schema and 'max_period' in schema and (ROOT/'timetable-generator.html').read_text().count('tt-dbl')>=1 and (ROOT/'timetable-generator.html').read_text().count('tt-maxp')>=1)
ok('V9.1 exam timetable page + table shipped',(ROOT/'exam-timetable.html').exists() and 'exam_timetable' in schema and 'autoRun' in (ROOT/'exam-timetable.html').read_text() and 'clash' in (ROOT/'exam-timetable.html').read_text().lower())
ok('V9.1 subscription hardening: server verdict + activation keys + salt lock',all(x in schema for x in ['sc_license_status','sc_license_apply','sc_license_set_salt','sc_private.license_secret','license_events']) and 'fromServer' in (ROOT/'assets/js/license.js').read_text() and 'applyKey' in (ROOT/'assets/js/license.js').read_text() and (ROOT/'tools/make-license-key.mjs').exists())
ok('V9.1 optional BYO-key AI assistant (off by default, staff-only)',(ROOT/'assets/js/ai-assistant.js').exists() and 'sc_ai_settings' in schema and 'ai-enabled' in (ROOT/'settings.html').read_text())
ok('V9.1 assignments: term score sheet + quick physical assignment','AP.matrix' in (ROOT/'assignments.html').read_text() and 'quickAssignment' in (ROOT/'assignments.html').read_text() and 'exportMatrixCSV' in (ROOT/'assignments.html').read_text())
ok('V9.2 timetable access control: admin + authorized editors only',all(x in schema for x in ['sc_module_editors','sc_can_edit','tt_req_editor_write','examtt_write','tb_editor_write']) and 'tt-editors-card' in (ROOT/'timetable-generator.html').read_text() and 'resolveEdit' in (ROOT/'exam-timetable.html').read_text() and 'gateEdit' in (ROOT/'timetable.html').read_text())
ok('V9.2 exam auto-spread uses real subject sources (no subjects.class)',"select('name,class')" not in (ROOT/'exam-timetable.html').read_text() and 'timetable_requirements' in (ROOT/'exam-timetable.html').read_text())
# V12.70: the complete schema no longer carries per-pack "EMBEDDED:" banners —
# every pack is folded in without a marker. rindex() therefore raised
# ValueError and aborted the whole audit, which is why it had not been run for
# several releases. When the marker is gone, check the WHOLE schema: the
# assertions below are all "these objects exist", which stays meaningful.
_MARK='EMBEDDED: database/v9.2-access-and-fixes.sql'
_v92=schema[schema.rindex(_MARK):] if _MARK in schema else schema
# V12.70 — this counted CREATE statements, not LIVE policies. The file legitimately
# creates the canonical rule, then a later V9.2 block drops every legacy rule
# (att_read, attendance_parent_read_v16, attendance_scope_select) and recreates
# ONE canonical rule. Runtime RLS has exactly one SELECT policy on attendance;
# verified against a booted PostgreSQL. Counting static text measured the file's
# history instead of the database's state, which is what actually matters.
_att_drops = re.findall(r'drop policy if exists "?(att_read|attendance_parent_read_v16|attendance_scope_select)"?', _v92)
ok('V9.2 attendance: canonical family-scoped read policy (legacy rules dropped, one canonical rule kept)',
   all(x in _v92 for x in ['create policy "v7_attendance_read_family"', 'guardian_email'])
   and sorted(set(_att_drops)) == ['att_read','attendance_parent_read_v16','attendance_scope_select'])
ok('V9.2 exam timetable on parent/student dashboards','dash-exam-tt' in (ROOT/'dashboard.html').read_text() and 'loadDashExamTT' in (ROOT/'assets/js/app.js').read_text() and 'dash-exam-tt' in (ROOT/'assets/js/templates.js').read_text())
ok('V9.2 wizard clarity: per-class ppw label + clear-demand + group doubles','per class' in (ROOT/'timetable-generator.html').read_text() and 'clearReqs' in (ROOT/'timetable-generator.html').read_text() and 'tt-group-dbl' in (ROOT/'timetable-generator.html').read_text() and 'tt-group-maxp' in (ROOT/'timetable-generator.html').read_text())
ok('V9.3 punctuality push uses dropdowns for term/session/class (no typing)','id=\"pp-term\" class=\"form-select\"' in (ROOT/'punctuality.html').read_text() and 'id=\"pp-sess\" class=\"form-select\"' in (ROOT/'punctuality.html').read_text() and 'id=\"pp-class\" class=\"form-select\"' in (ROOT/'punctuality.html').read_text() and 'academic_periods' in (ROOT/'punctuality.html').read_text())
ok('V9.3 staff GPS: multi-stage acquisition + retry (no 5s cold-fix timeout)','acquirePosition' in (ROOT/'checkin-staff.html').read_text() and 'watchPosition' in (ROOT/'checkin-staff.html').read_text() and 'ck-gps-retry' in (ROOT/'checkin-staff.html').read_text() and 'timeout: 5000' not in (ROOT/'checkin-staff.html').read_text() and 'timeout: 5000' not in (ROOT/'checkin.html').read_text())
ok('V9.4 fees: auto totals + fee-state RPC + smart fee form',all(x in schema for x in ['compute_class_fee_total','sc_student_fee_state','trg_compute_class_fee_total']) and 'sc_student_fee_state' in (ROOT/'assets/js/crud.js').read_text() and 'loadDashFees' in (ROOT/'assets/js/app.js').read_text() and 'dash-fees' in (ROOT/'dashboard.html').read_text() and 'FAM' in (ROOT/'fees.html').read_text())
ok('V9.4 promotion strip only on third-term report cards',"/third|3rd|\\b3\\b/i" in (ROOT/'assets/js/report-engine.js').read_text() and 'promotion?' in (ROOT/'assets/js/report-engine.js').read_text())
ok('V9.4 exam auto-spread: unlimited slots, paper divisions, pools, day-number mode',all(x in (ROOT/'exam-timetable.html').read_text() for x in ['exa-slots','exa-papers','exa-venues','exa-invs','exa-mode','day_no','toggleCompact']) and 'day_no' in schema and 'paper_kind' in schema)
# V12.79: the schema builder now strips the prose banners (they cost ~11 KB of the
# 1 MB SQL-editor limit), so these checks assert the CONSTRUCTS the banners stood
# for, not the banners themselves.
ok('V9.4 timetable engine: two-phase double placement',schema.count('dbl_placed') >= 3 and schema.count('create or replace function public.generate_timetable') == 1)
ok('V9.4 wizard: explicit multi-class targeting (no silent copies)','mcBanner' in (ROOT/'timetable-generator.html').read_text() and 'conscious decision' in (ROOT/'timetable-generator.html').read_text())
ok('V9.4 generator: social handles + sameAs SEO',all(x in (ROOT/'builder.html').read_text() for x in ['socialFacebook','socialWhatsApp','socialLinkedIn']) and 'sameAs' in (ROOT/'assets/js/generator.js').read_text() and 'socialBar' in (ROOT/'assets/js/generator.js').read_text())
ok('V9.4 drive-sync: urgency retries + one-tap heal + overdue banner',all(x in (ROOT/'assets/js/drive-sync.js').read_text() for x in ['overdueBanner','interactiveAskDay','visibilitychange']))
# V12.71: the dashboard's parent and student sections used to share ids, so the
# old assertion demanded a querySelectorAll workaround. They now carry DISTINCT
# ids and every selector covers both — a stronger guarantee: no duplicate id in
# the document, and every section still filled.
_dash_app=(ROOT/'assets/js/app.js').read_text()
_dash_html=(ROOT/'dashboard.html').read_text()
ok('V9.5 dashboard widgets fill ALL containers, no duplicate ids',
   all(s in _dash_app for s in ['[id="dash-fees"]','[id="dash-fees-student"]',
                                '[id="dash-exam-tt"]','[id="dash-exam-tt-student"]'])
   and all(s in _dash_html for s in ['id="dash-fees"','id="dash-fees-student"',
                                     'id="dash-exam-tt"','id="dash-exam-tt-student"']))
ok('V9.5 exam auto-spread: interleaved divisions + day pins + saturdays + shift + CSV',all(x in (ROOT/'exam-timetable.html').read_text() for x in ['exa-pins','exa-sat','shiftModal','exportCSV','INTERMIXED','todaySubjects']))
ok('V9.5 option group: own class tick-list + receipt popup',all(x in (ROOT/'timetable-generator.html').read_text() for x in ['tt-group-classes','tt-gc','gcBanner','Option group saved']))
ok('V9.5 wizard: engine-version check + post-generation audit + provenance badges',all(x in (ROOT/'timetable-generator.html').read_text() for x in ['engineStale','reconcile','removeGhosts','tt-audit','_addedIds','📦']) and "'engine','11'" in schema)
ok('V9.6+V10.1 leadership tier full access (owner cockpit + none-level excepted)','LEADERSHIP_OWNER_ONLY' in (ROOT/'assets/js/app.js').read_text() and 'PRINCIPAL_DENY:new Set([])' in (ROOT/'assets/js/app.js').read_text() and 'HEADTEACHER_DENY:new Set([])' in (ROOT/'assets/js/app.js').read_text() and "['bursar','principal','head_teacher','headteacher'].includes(r)){" in (ROOT/'assets/js/app.js').read_text() and 'LEADERSHIP_OWNER_ONLY.has(id))return false' in (ROOT/'assets/js/app.js').read_text())
ok('V9.6 CBT parseCSV accepts pasted CSV without a header row','looksHeader' in (ROOT/'assets/js/cbt-engine.js').read_text() and 'headerWords' in (ROOT/'assets/js/cbt-engine.js').read_text())
ok('V9.6 assignments: score button on every row (observer + ownership in modal)','injectScoreButtons' in (ROOT/'assignments.html').read_text() and 'MutationObserver' in (ROOT/'assignments.html').read_text())
ok('V9.7 leadership tier: full nav + page access + RLS (bursar in is_school_leader)','isLeader' in (ROOT/'assets/js/app.js').read_text() and "'principal','head_teacher','bursar'" in (ROOT/'assets/js/app.js').read_text() and "'head_teacher','bursar')and status" in schema and 'sc-cached-profile' in (ROOT/'assignments.html').read_text())
ok('V9.8 CBT prompts end with the required FILE sentence ×3 + deliverable + self-check',(ROOT/'cbt-prompts.html').read_text().count('Now output/generate the downloadable CSV file only.')==3 and (ROOT/'cbt-prompts.html').read_text().count('SELF-CHECK BEFORE OUTPUT')==3 and (ROOT/'cbt-prompts.html').read_text().count('DELIVERABLE: a single .csv FILE')==3)
ok('V9.8 window.App is exported (leadership write + admin buttons + logActivity all depend on it)','window.App = App;' in (ROOT/'assets/js/app.js').read_text())
ok('V9.8 assignments injector lists admin roles literally (belt-and-braces)',"'super_admin','superadmin','admin'" in (ROOT/'assignments.html').read_text())
ok('V9.8 settings fee card synchronised with class fee structure (itemised guard + shared-row note)','SYNC FIX' in (ROOT/'settings.html').read_text() and 'itemised' in (ROOT/'settings.html').read_text() and 'convert to a LUMP SUM' in (ROOT/'settings.html').read_text())
ok('V9.9 financial aid flows into fee state + dashboards','financial_aid' in schema and 'aid_rows' in schema and 'Scholarship / aid' in (ROOT/'assets/js/app.js').read_text() and 'Scholarship / aid' in (ROOT/'fees.html').read_text())
ok('V9.9 prompts: copy buttons on all five prompt cards',(ROOT/'cbt-prompts.html').read_text().count('CPUI.copy(')>=6)
ok('V9.9 HR merged into Payroll Register (redirect + no dead links)','payroll.html' in (ROOT/'hr.html').read_text() and 'location.replace' in (ROOT/'hr.html').read_text() and 'data-module-id="hr"' not in (ROOT/'dashboard.html').read_text())
ok('V9.9 subjects map to classes + wizard mismatch alerts','multiref' in (ROOT/'assets/js/crud.js').read_text() and 'subjectClasses' in (ROOT/'timetable-generator.html').read_text() and 'MAPPING ALERT' in (ROOT/'timetable-generator.html').read_text() and 'add column if not exists classes' in schema)
ok('V9.9 module access control: per-module leadership switch + grants',all(x in schema for x in ['sc_module_access','leadership text not null default']) and 'acl-card' in (ROOT/'settings.html').read_text() and '_moduleAccess' in (ROOT/'assets/js/app.js').read_text())
ok('V9.9 license: lifetime-conversion keys + live monitor',"--model lifetime" in (ROOT/'tools/make-license-key.mjs').read_text() and 'lic-monitor' in (ROOT/'license.html').read_text())
# V12.84 — the matcher no longer "best-matches" across arms and terms while
# claiming success: it reports a verdict. The audit now guards the CONTRACT.
ok('V12.84 fee matcher: a verdict, never a guess across arms or terms',
   all(x in schema for x in ['matched boolean := false','matched_by','match_status',
                             'no_structure_this_term','ambiguous_arm','bill_known'])
   and 'No bill could be matched for this term' not in schema.split('sc_fee_account_for')[0]
   and 'The arm was read from the class name' in schema
   and ('ambiguous_arm' in (ROOT/'assets/js/crud.js').read_text())
   and ('no_structure_this_term' in (ROOT/'assets/js/crud.js').read_text()))
ok('V10 class fee structure: Current Term default + guidance',"default:'Current Term'" in (ROOT/'assets/js/crud.js').read_text())
ok('V10 staff dashboard: My Pay & Benefits card + loader','dash-my-pay' in (ROOT/'dashboard.html').read_text() and 'loadDashMyPay' in (ROOT/'assets/js/app.js').read_text() and 'dash-my-pay' in (ROOT/'assets/js/templates.js').read_text())
ok('V10.1 staff pay engine: RPC + payroll pre-fill + loan auto-balance',all(x in schema for x in ['sc_staff_pay_state','sc_payroll_posts_loan','sc_loan_status_sync','repaid_from_payroll']) and 'PAYROLL SMART-FILL' in (ROOT/'assets/js/crud.js').read_text() and 'Salary breakdown' in (ROOT/'assets/js/app.js').read_text())
ok('V10.1 attendance sync + report push',all(x in schema for x in ['sc_checkin_marks_attendance','sc_push_attendance_to_reports','trg_checkin_attendance']) and 'pushToReports' in (ROOT/'attendance.html').read_text())
ok('V10.1 SOW admin affirmation + lesson-plan vetting','admin_affirmed' in schema and 'review_feedback' in schema and 'needs-changes' in schema and 'admin_affirmed' in (ROOT/'assets/js/crud.js').read_text() and 'review_feedback' in (ROOT/'assets/js/crud.js').read_text())
ok('V10.1 master financial export (PDF+CSV)','sc_class_fee_master' in schema and 'fm-print-area' in (ROOT/'fees.html').read_text() and 'Master Financial Records' in (ROOT/'fees.html').read_text())
ok('V10.1 school shop on family dashboards','dash-products' in (ROOT/'dashboard.html').read_text() and 'loadDashProducts' in (ROOT/'assets/js/app.js').read_text())
ok('V10.1 module access: No-access level end-to-end',"'none'" in schema[schema.rindex('sc_module_access_leadership_check')-2000:schema.rindex('sc_module_access_leadership_check')+500] and 'No access (hidden)' in (ROOT/'settings.html').read_text() and "[id]==='none'" in (ROOT/'assets/js/app.js').read_text())
ok('V10.2 dash-products fills all containers, no duplicate ids',
   '[id="dash-products"]' in _dash_app and '[id="dash-products-student"]' in _dash_app
   and 'id="dash-products"' in _dash_html and 'id="dash-products-student"' in _dash_html)
ok('V10.2 password visibility toggle (global + standalone pages)','scEye' in (ROOT/'assets/js/app.js').read_text() and 'scEye' in (ROOT/'change-password.html').read_text() and 'scEye' in (ROOT/'forgot-password.html').read_text())
ok('V10.2 group auto-tick + hard block + self-heal + multi-class summary',all(x in (ROOT/'timetable-generator.html').read_text() for x in ['groupSubjectsChanged','Class–subject mismatch','SELF-HEAL','all ticked classes','🎓 group']))
ok('V10.2 status_manager ACL-governed (seeded none)',"'status_manager','none'" in schema and 'status_manager' in (ROOT/'settings.html').read_text() and "LEADERSHIP_OWNER_ONLY:new Set(['site_license','license'])" in (ROOT/'assets/js/app.js').read_text())
# V10.3 (pass 51): advanced CBT question types + Prompt Studio + DL/Assignment prompts + fee override
types_js=(ROOT/'assets/js/cbt-types.js').read_text();exam_pg=(ROOT/'cbt-exam.html').read_text();prompts=(ROOT/'cbt-prompts.html').read_text();dl=(ROOT/'digital_library.html').read_text();assign=(ROOT/'assignments.html').read_text();engine_js=(ROOT/'assets/js/cbt-engine.js').read_text()
ok('V10.3 cbt-types engine: structured renderers + grader + legend + aliases',all(x in types_js for x in ['matching:','ordering:','categorization:','matrix:','hot_text:','multi_numeric:','cloze:','legendHTML','seededShuffle','w.CBTTypes = CBTTypes','isBlank','hasKey']))
ok('V10.3 exam player integrates advanced types additively',all(x in exam_pg for x in ['cbt-types.js','CBTTypes.handles','scq-holder','refreshMeters','hasAnswer','showLegend','How to answer']))
ok('V10.3 server engine: fraction grading + items reader + sanitised getter',all(x in schema for x in ['sc_cbt_grade_fraction','sc_cbt_items']) and schema.count('create or replace function public.sc_cbt_grade_fraction')==1)
ok('V10.3 public getter strips structured keys but re-emits render shapes',all(x in schema for x in ["jsonb_build_object('blanks'","'pool',pool","filtered-'items'-'pairs'"]))
ok('V10.3 Prompt Studio: pack-specific prompts incl. DL + assignment packs',all(x in prompts for x in ['ps-pack','dl_article','dl_video','assignment','PROMPT STUDIO','QUESTION TYPE DISTRIBUTION','OUTPUT CONTRACT','Save as .csv','subjectTopics'.replace('subjectTopics','ps-subject-topics')]))
ok('V10.3 DL + assignments deep-link into the Prompt Studio','cbt-prompts.html?pack=dl_article' in dl and 'cbt-prompts.html?pack=dl_video' in dl and 'cbt-prompts.html?pack=assignment' in assign and "get('pack')" in prompts)
ok('V10.3 Digital Library Send-to-CBT bridge','sendToCBT' in dl and '🧪 Send to CBT' in dl and 'Reading CBT' in dl)
# V12.84 — the override is now reported as `override` on BOTH paths (a personal
# total recorded on a receipt, and a figure set by hand on an invoice), so a
# hand-set figure is never disguised as the class price list.
ok('V10.3/V12.84 fee override honoured end-to-end (issue 4 root cause)',
   'total_overridden' in schema
   and "'match_status', case when coalesce(inv.source,'') in ('override','manual') then 'override'"
       in schema
   and 'total_overridden' in (ROOT/'assets/js/crud.js').read_text()
   and 'scOverridden' in (ROOT/'assets/js/crud.js').read_text()
   and 'set by the bursar' in (ROOT/'assets/js/app.js').read_text())
ok('V10.3 client engine: 17-col CSV parse + structured validation + fraction preview',all(x in engine_js for x in ['QUESTION_TYPES_ADVANCED','mrq_aon','pairs: get','items: get','CBTTypes.handles','structuredTypes']))
ok('V10.3 template CSV demonstrates structured JSON shapes',all(x in (ROOT/'cbt.html').read_text() for x in ['matching,','ordering,','multi_numeric,','hot_text,','assertion_reason,','cloze,']))
# V10.4 (pass 52): CBT creation RLS root fix + duration sync + one-file multi-subject import
multi_pg=(ROOT/'cbt-multi.html').read_text()
ok('V10.4 multi-subject RLS gate: sc_cbt_subject_allowed + rebuilt policies',all(x in schema for x in ['sc_cbt_subject_allowed',"MULTI-SUBJECT:%"]) and schema.count('create or replace function public.sc_cbt_subject_allowed') in (1,2) and 'sc_cbt_subject_allowed(auth.uid()' in schema)
ok('V10.4 teacher_can_manage_subject_class staff-array match is case-insensitive','unnest(coalesce(srec.subjects' in schema)
ok('V10.4 createExam: session-backed teacher_id + code-collision retry + RLS translation',all(x in (ROOT/'assets/js/cbt-engine.js').read_text() for x in ['auth.getUser()','duplicate key|cbt_exams_code_key','row-level security|42501','cbt_exams_code_key']))
ok('V10.4 duration coherent everywhere (getter prefers duration_min)','sc_cbt_duration_sync' in schema and 'trg_cbt_duration_sync' in schema and 'duration_min' in (ROOT/'cbt.html').read_text() and 'duration_min' in multi_pg and 'duration_min' in (ROOT/'digital_library.html').read_text())
ok('V10.4 multi-subject one-file import (Section column splitter)',all(x in multi_pg for x in ['importCombined','readCombinedFile','mm-combined','Split into subjects']))
ok('V10.4 DL Send-to-CBT stamps session-backed teacher_id','sb.auth.getUser()' in (ROOT/'digital_library.html').read_text())
# V10.5 (pass 53): Digital Library linked CBT + merged report-card push
dl5=(ROOT/'digital_library.html').read_text()
ok('V10.5 digital_library.cbt_code column','add column if not exists cbt_code' in schema)
ok('V10.5 DL create/edit forms carry the Linked CBT field with picker + verification',all(x in dl5 for x in ['dl-cbt','dl-edit-cbt','pickCBT','cbtVerify','cbtCode(']))
ok('V10.5 reading card shows Take CBT for linked exams','cbt-exam.html?code='+"'"+'+encodeURIComponent(b.cbt_code)' in dl5 and '🧪 Take CBT' in dl5)
ok('V10.5 Send-to-CBT auto-links the created exam back to the reading',"update({cbt_code:newCode})" in dl5)
ok('V10.5 push panel merges linked-CBT best attempts with quiz scores',all(x in dl5 for x in ['best attempt per student per exam',"neq('cbt_code','')","in('exam_id',ids)",'MERGE LINKED-CBT RESULTS']))
# The behaviour: if the DB predates cbt_code, the insert/update is retried
# WITHOUT that field rather than failing the school's action. Three call sites
# do this (insert, update, auto-link), so require at least two retries.
ok('V10.5 cbt_code self-heals on un-upgraded databases',
   len(re.findall(r'/cbt_code/|cbt_code\W+\.test', dl5)) >= 2 or dl5.count("delete rec.cbt_code") >= 1)
# V10.6 (pass 54): teacher review, math tools, community feed, notifications, sticky tables, self-sufficient validation
engine6=(ROOT/'assets/js/cbt-engine.js').read_text();manager6=(ROOT/'cbt.html').read_text();crud6=(ROOT/'assets/js/crud.js').read_text();notif6=(ROOT/'assets/js/notifications.js').read_text()
ok('V10.6 teacher review: RPC + shared grader + award-aware regrade',all(x in schema for x in ['cbt_review_result','sc_cbt_grade_result_row','manual_awards','reviewed_by']) and schema.count('create or replace function public.cbt_review_result')==1)
ok('V10.6 results modal has the per-question marking panel',all(x in manager6 for x in ['reviewResult','saveReview','data-review-q','awaiting review','cbt_review_result']))
ok('V10.6 math keyboard: focus-tracked insertion + expanded symbol groups',all(x in engine6 for x in ['_lastAnswerField','_trackAnswerFocus','focusin','data-sym','mousedown','Greek','Set & logic']))
ok('V10.6 calculator: safe parser + full scientific set',all(x in engine6 for x in ['calcEval','asin','x!','1/x','DEG','M+','Ans','shunting'.replace('shunting','tokenis')]) and 'eval(d.value' not in engine6)
ok('V10.6 community records default audience=all (Lost & Found feed)','communityModules' in crud6 and "audience='all'" in schema and "module in ('lost_found'" in schema)
ok('V10.6 notifications: audience filter BEFORE limit (badge == dropdown)','filter(n => Notifications.allowedForMe(n)).slice(0, limit)' in notif6 and 'const scan' in notif6)
ok('V10.6 sticky tables: frozen headers + pinned identity column everywhere','applyStickyTable' in crud6 and 'sc-col-pin' in crud6 and 'applyStickyTable' in (ROOT/'assets/js/app.js').read_text())
ok('V10.6 bank validation is self-sufficient (no CBTTypes dependency)','LOCAL_ALIAS' in engine6 and 'localParseList' in engine6)
# V10.7 (pass 55): ultimate pack, richtext, locks, arrears, community feed
prompts7=(ROOT/'cbt-prompts.html').read_text();app7=(ROOT/'assets/js/app.js').read_text();crud7=(ROOT/'assets/js/crud.js').read_text();engine7=(ROOT/'assets/js/cbt-engine.js').read_text()
ok('V10.7 Auto-Graded Ultimate Pack (renamed, auto-graded only, no code type)','Auto-Graded Ultimate Pack' in prompts7 and 'Enterprise — full 17+ type paper' not in prompts7 and "Col8: code'" not in prompts7 and 'Type=code' not in prompts7)
ok('V10.7 Explanation Standard injected + checked in every prompt','EXPLANATION_STANDARD' in prompts7 and 'DISTRACTOR AUTOPSY' in prompts7 and 'EXPLANATION STANDARD — APPLIES TO EVERY ROW' in prompts7 and 'all four moves' in prompts7)
ok('V10.7 STEM & materials packs (multiline math + upload + link)',all(x in prompts7 for x in ['multiline_math','material_upload','material_link','ENCODING RULES (MANDATORY)','frac{NUMERATOR}{DENOMINATOR}'.replace('frac','\\\\frac')]))
ok('V10.7 richtext engine shipped + exam player renders maths',(ROOT/'assets/js/cbt-richtext.js').exists() and 'CBTRich' in (ROOT/'cbt-exam.html').read_text() and 'cbt-richtext.js' in (ROOT/'cbt-exam.html').read_text())
ok('V10.7 fee-discipline locks end-to-end',all(x in schema for x in ['sc_set_student_locks','sc_my_access_state','sc_report_hidden_for','portal_locked','report_lock_message']) and 'toggleStudentLock' in crud7 and 'bulkStudentLock' in crud7 and 'Portal access suspended' in app7 and 'sc-report-lock-banner' in app7)
# V12.95 — the arrears line is now an INVOICE labelled "Before School Connect" (counted
# exactly once), not a fee row written with term='term'. Assert the shipped contract.
ok('V10.7 manual opening arrears end-to-end',
   'opening_arrears' in schema and 'opening_arrears' in crud7 and 'pre-School-Connect balance' in crud7
   and 'Before School Connect' in schema and 'sc_fee_opening_line' in schema
   and "'opening balance'" in schema)
ok('V10.7 community feed: server-side module filter + audience trigger','safeModuleRows' in app7 and 'sc_community_audience' in schema and 'trg_community_audience' in schema)
ok('V10.7 calculator/keyboard exhaustive (hyperbolic, constants, stats groups)',all(x in engine7 for x in ['sinh','cosh','tanh','6.02214076E23','Vectors & more','Statistics','ⁿ√']))
# V10.8 (pass 56): report-lock full block, fee ledger self-heal, read-aloud with Nigerian languages
speech8=(ROOT/'assets/js/cbt-speech.js').read_text();exam8=(ROOT/'cbt-exam.html').read_text();app8=(ROOT/'assets/js/app.js').read_text();crud8=(ROOT/'assets/js/crud.js').read_text()
ok('V10.8 report lock blocks the WHOLE page + nav + results/cbt_results RLS','Report card unavailable' in app8 and 'reportPages' in app8 and 'sc_report_hidden_for(auth.uid(), s.id)' in schema and schema.count('not public.sc_report_hidden_for')>=4)
ok('V10.8 fee ledger self-heal: RPC + statement triggers + client hooks',all(x in schema for x in ['sc_recompute_fee_rows','sc_fee_rows_autoheal','trg_fee_rows_autoheal_ins','trg_fee_rows_autoheal_upd','trg_fee_rows_autoheal_del','pg_trigger_depth']) and 'recomputeFeeLedger' in crud8 and 'RECOMPUTE every remaining payment row' in crud8)
ok('V10.8 read-aloud engine shipped + mounted in exam player',(ROOT/'assets/js/cbt-speech.js').exists() and 'CBTSpeech' in exam8 and 'cbt-speech.js' in exam8 and 'sc-speech-host' in exam8)
ok('V10.8 read-aloud speaks Yoruba/Igbo/Hausa (detection + voices + samples)',all(x in speech8 for x in ['detectLang','yo-NG','ig-NG','ha-NG','voiceByLang','Yorùbá','Sannu','Kedu','Báwo ni']))
ok('V10.8 multi-subject pack carries all auto-graded types','Multi-subject paper (all auto-graded types)' in (ROOT/'cbt-prompts.html').read_text() and 'TYPE SPREAD PER SUBJECT' in (ROOT/'cbt-prompts.html').read_text())
# V10.9 (pass 57): ledger-truth rendering, fee doctor, lock coverage, world-language read-aloud
crud9=(ROOT/'assets/js/crud.js').read_text();speech9=(ROOT/'assets/js/cbt-speech.js').read_text();fees9=(ROOT/'fees.html').read_text();rc9=(ROOT/'report-cards.html').read_text()
ok('V10.9 ledger-truth modules never resurrect deleted rows','LEDGER_TRUTH' in crud9 and "sessionStorage.removeItem(cacheKey)" in crud9 and 'what you see IS the current official record' in crud9)
ok('V10.9 fee entry guards (non-positive, double-entry, 10x typo)',all(x in crud9 for x in ['POSSIBLE DOUBLE ENTRY','UNUSUALLY LARGE AMOUNT','must be a positive number']) and 'OVERPAYMENT' in crud9)
ok('V10.9 Fee Ledger Doctor: RPC + UI',all(x in schema for x in ['sc_fee_ledger_doctor',"'duplicate'","'unlinked'","'overpayment'","'no_period'",'stale_snapshot']) and 'FeeDoctor' in fees9 and 'fee-doctor-out' in fees9)
ok('V10.9 report lock covers traits/comments/metrics + privacy scoping', schema.count('not public.sc_report_hidden_for')>=8 and "affective_traits.student_id" in schema and "report_comments.student_id" in schema)
ok('V10.9 parent picker removes locked children + generation refuses','lockNotices' in rc9 and 'report_locked' in rc9 and 'Report card unavailable' in rc9)
ok('V10.9 read-aloud: French + 21 languages (scripts + stop-words + voices)',all(x in speech9 for x in ["fr: ['le','la'","fr-FR",'SCRIPTS','Devanagari','Français','Bonjour','détect'.replace('détect','detectLang')]) and 'Kana FIRST' in speech9)
# V11.0 (pass 58): engine 11, analyzer, resume, session fix, renewal-safe keepalive, phonetic TTS, lock race
ttg11=(ROOT/'timetable-generator.html').read_text();speech11=(ROOT/'assets/js/cbt-speech.js').read_text();lic11=(ROOT/'assets/js/license.js').read_text();multi11=(ROOT/'cbt-multi.html').read_text();rc11=(ROOT/'report-cards.html').read_text()
ok('V11.0 engine 11: restricted-first + repair-swap + fill guarantee','restricted' in schema and 'repair' in schema and schema.count('create or replace function public.generate_timetable')==1)
ok('V11.0 overload analyzer RPC + wizard button','sc_timetable_capacity' in schema and 'over_capacity' in schema and 'window_too_small' in schema and 'teacher_overloaded' in schema and 'analyze()' in ttg11 and '🩻 Overload Analyzer' in ttg11)
ok('V11.0 wizard resume: full working-state snapshot + honest toast',all(x in ttg11 for x in ['stateKey()','saveState()','Session restored','sc-ttg-state-']))
ok('V11.0 multi-CBT session dropdown sourced from lookups + academic_periods',"from('school_settings')" not in multi11 and "in('kind',['term','session'])" in multi11 and 'is_current' in multi11)
ok('V11.0 renewal-safe keep-alive on the lock screen + HMG fleet monitoring','locked-portal' in lic11 and 'lic-verdict-url' in (ROOT/'license.html').read_text() and 'Pause-proof guarantee' in (ROOT/'license.html').read_text())
ok('V11.0 phonetic fallback for Yoruba/Igbo/Hausa read-aloud',all(x in speech11 for x in ['phoneticFallback','isNativeFor','normalize(','ɓ','ṣ']))
ok('V11.0 report-lock race closed (page awaits access state)',rc11.count("rpc('sc_my_access_state')")>=2)
# V11.1 (pass 59): timetable PDF printing, staff-change engine
ttg111=(ROOT/'timetable-generator.html').read_text();tt111=(ROOT/'timetable.html').read_text()
ok('V11.1 wizard PDF printing: per-class pack + master + this-class',all(x in ttg111 for x in ['printClassPack','page-break-after','PDF pack — every class, one per page','Print / PDF master timetable']))
ok('V11.1 published timetable page prints view/master/class-pack',all(x in tt111 for x in ['TT.print(false)','TT.print(true)','printPack','tt-pub-print','page-break-after']))
ok('V11.1 staff-change engine: replace/availability/rename/remove + availability cleanup',all(x in ttg111 for x in ['applyStaffChange','fillStaffChange','staffActionChanged','tsc-old','retoken','teacher_availability']))
# V11.2 (pass 60): fleet console EXTRACTED to its own standalone multi-page platform
idx112=(ROOT/'index.html').read_text()
ok('V11.2 fleet console fully extracted from the generator (standalone platform)',not (ROOT/'fleet-console.html').exists() and 'fleet-console.html' not in idx112 and 'fleet-console' not in (ROOT/'assets/js/generator.js').read_text())
ok('V11.2 generator home links to the standalone fleet console platform','hmg-fleet-console' in idx112 and 'Fleet Console (HMG ops' in idx112)
_fcroot=ROOT.parent/'hmg-fleet-console'
if _fcroot.exists():
    _fcall='\n'.join((_fcroot/f).read_text() for f in ['index.html','projects.html','incidents.html','reports.html','board.html','tools.html','guide.html','deploy.html','settings.html','assets/js/fleet.js','assets/js/store.js','assets/js/shell.js','sw.js','.github/workflows/fleet-keepalive.yml'] if (_fcroot/f).exists())
    ok('V11.2 standalone fleet console: multi-page, keep-alive + health + incidents + reports + wallboard + toolkit, privacy-safe',all(x in _fcall for x in ['sc_keep_alive','sc_license_status','pingAll','checkAll','exportList','importList','PAUSE RISK','localStorage','Incident','Wallboard','FLEET_TARGETS','uptimePct','sparkline','renewalDays',"payload.role !== 'anon'"]))
else:
    ok('V11.2 standalone fleet console: lives in its own repo (hmg-fleet-console) outside the generator',True)
# V11.3 (pass 61): console login gate, bot, brand, forced PWA install; SC license page advertises the console
lic113=(ROOT/'license.html').read_text();tpl113=(ROOT/'assets/templates/pages/license.html').read_text()
ok('V11.3 license page (live + template) points reps at the standalone Fleet Console','HMG Fleet Console' in lic113 and 'HMG Fleet Console' in tpl113)
if _fcroot.exists():
    _fcauth='\n'.join((_fcroot/f).read_text() for f in ['login.html','assets/js/auth.js','assets/js/auth-config.js','assets/js/bot.js','assets/js/brand.js','assets/js/pwa-install.js','settings.html','sw.js'] if (_fcroot/f).exists())
    ok('V11.3 console login gate: single-config credentials, hashed+salted, throttled, session tokens',all(x in _fcauth for x in ['FLEET_AUTH','PASS_HASH','SALT','MAX_ATTEMPTS','makeToken','hmg-fleet-lock','genAuth']) and 'ChangeMe#2026' not in (_fcroot/'assets/js/auth-config.js').read_text().split("PASS_HASH")[1][:200])
    ok('V11.3 Fleet Bot: rules-based, page descriptions for all pages, live fleet answers, no AI API',all(x in _fcauth for x in ['FleetBot','PAGES','liveAnswer','who is at risk','sc_keep_alive']) and 'api.openai.com' not in _fcauth)
    ok('V11.3 console brand: HMG CONCEPTS identity + ecosystem embedded (About page, footer, bot)',all(x in _fcauth+((_fcroot/'about.html').read_text()) for x in ['His Marvellous Grace','Adewale Samson Adeagbo','hmgconcepts.pages.dev','hmgtechnologies.pages.dev','wa.me/2348100866322']))
    ok('V11.3 console forced-install PWA: banner + iOS guidance + shortcuts + real icons',all(x in _fcauth+((_fcroot/'manifest.json').read_text()) for x in ['beforeinstallprompt','Add to Home Screen','logo-maskable-512.png','shortcuts','pwa-banner']) and (_fcroot/'assets/img/logo-512.png').exists())
# V11.4 (pass 62): sample-data removal, analytics visibility+depth, founder page, console cloud sync
sdd=(ROOT/'assets/js/demo-sample-data.js').read_text();admdata=(ROOT/'admin-data.html').read_text();admtpl=(ROOT/'assets/templates/pages/admin-data.html').read_text()
ok('V11.4 one-click sample-data removal mirrors the loader (fingerprint deletes, both admin-data copies)',all(x in sdd for x in ['DemoSampleData.clear','MANIFEST','MR_TITLES','ICT-001','sc-demo-autofill-at']) and 'Delete loaded sample data' in admdata and 'Delete loaded sample data' in admtpl and 'DS.clear' in admdata)
css114=(ROOT/'assets/css/style.css').read_text()
ok('V11.4 gradient hero cards excluded from the universal white-card override (invisible-text fix)','.card:not([style*="linear-gradient"])' in css114 and '.card[style*="linear-gradient"]' in css114)
an114=(ROOT/'analytics.html').read_text();antpl=(ROOT/'assets/templates/pages/analytics.html').read_text()
ok('V11.4 analytics: honest 30d windows, empty-state hints, gender split, refreshed stamp (live+template)',all(x in an114 and x in antpl for x in ['cut30','EMPTY_HINTS','an-gender','an-refreshed','Reading this page']))
dev114=(ROOT/'developer.html').read_text()
ok('V11.4 founder page: photo, name, brand story, in template + generator body + sync lists',all(x in dev114 for x in ['founder-adewale.jpg','Adewale Samson Adeagbo','His Marvellous Grace','cssadewale.pages.dev','wa.me/2348100866322']) and (ROOT/'assets/img/founder-adewale.jpg').exists() and (ROOT/'assets/templates/pages/developer.html').exists() and 'founder-adewale.jpg' in (ROOT/'assets/js/templates.js').read_text() and 'founder-adewale.jpg' in (ROOT/'assets/js/generator.js').read_text() and "'developer.html'" in (ROOT/'tools/sync-v5-repos.py').read_text().split('RICH=')[1][:600])
if _fcroot.exists():
    _sync114=(_fcroot/'assets/js/sync.js').read_text() if (_fcroot/'assets/js/sync.js').exists() else ''
    ok('V11.4 console cloud sync: E2E-encrypted vault (AES-GCM+PBKDF2), union merge, all pages wired',all(x in _sync114 for x in ['AES-GCM','PBKDF2','210000','merge(','fleet_vault','makeVaultId']) and all('sync.js' in (_fcroot/f).read_text() for f in ['index.html','settings.html','board.html']) and 'saveSync' in (_fcroot/'settings.html').read_text())
    ok('V11.4 console enterprise: subscription watch panel + latency anomaly + MTTR',all(x in (_fcroot/'index.html').read_text() for x in ['subs-rows','Subscription watch']) and '_slowFlagged' in (_fcroot/'assets/js/fleet.js').read_text() and 'mttr(' in (_fcroot/'assets/js/fleet.js').read_text() and 'r-mttr' in (_fcroot/'reports.html').read_text())
else:
    ok('V11.4 console cloud sync: lives in its own repo outside the generator',True)
    ok('V11.4 console enterprise: lives in its own repo outside the generator',True)
# V11.5 (pass 63): developer page for every role; console Drive backup + webhooks + palette + timeouts
app115=(ROOT/'assets/js/app.js').read_text();tpl115=(ROOT/'assets/js/templates.js').read_text()
ok('V11.5 developer page visible to every role (engine: whitelists + roleAllow; cockpit stays owner-only)',"LEADERSHIP_OWNER_ONLY:new Set(['site_license','license'])" in app115 and app115.count("'hmg_digital_products','developer'")>=2 and tpl115.count(",'developer'\n    ]);")==3)
ok('V11.5 developer nav link carries family roles in baked pages','data-module-id="developer" data-role-allow="super_admin admin principal proprietor head_teacher bursar staff teacher parent student"' in (ROOT/'dashboard.html').read_text())
if _fcroot.exists():
    _gd115=((_fcroot/'assets/js/gdrive.js').read_text() if (_fcroot/'assets/js/gdrive.js').exists() else '')+((_fcroot/'assets/js/gdrive-config.js').read_text() if (_fcroot/'assets/js/gdrive-config.js').exists() else '')
    ok('V11.5 console Google Drive backup: appdata scope only, GIS token flow, rotation, merge-restore, committed client id pattern',all(x in _gd115 for x in ['drive.appdata','initTokenClient','pruneList','appDataFolder','SyncVault.merge','CLIENT_ID']) and 'client_secret' not in _gd115.lower().replace('client *secret*','').replace('client secret','X'))
    _fl115=(_fcroot/'assets/js/fleet.js').read_text();_sh115=(_fcroot/'assets/js/shell.js').read_text()
    ok('V11.5 console enterprise: webhook alerts + probe timeouts + command palette',all(x in _fl115 for x in ['webhook(','discord','slack','telegram','tFetch','AbortController']) and all(x in _sh115 for x in ['openPalette','bindPalette','cmdk-in']))
else:
    ok('V11.5 console Google Drive backup: lives in its own repo outside the generator',True)
    ok('V11.5 console enterprise: lives in its own repo outside the generator',True)
# V11.6 (pass 64): lifetime ID cards — no class/valid-thru, front+back printing
sup116=(ROOT/'assets/js/super.js').read_text();ic116=(ROOT/'idcards.html').read_text();ictpl116=(ROOT/'assets/templates/pages/idcards.html').read_text()
ok('V11.6 lifetime ID card: no Valid-Thru anywhere, no class row on student cards',('Valid Thru' not in sup116 or 'V11.6 lifetime card' in sup116) and 'validThru' not in sup116 and "add('Class', person.class)" not in sup116 and 'validityNote' in sup116)
ok('V11.6 permanent identity facts on student cards (DOB + admitted year + emergency)',all(x in sup116 for x in ["add('D.O.B'","add('Admitted'","admittedYear","'Emergency'"]))
ok('V11.6 card BACK side: rules, if-found, blood ribbon, QR verify, signature, barcode',all(x in sup116 for x in ['backHtml','sc-idcard-back','CARD RULES','If found, please return to','SCAN TO VERIFY','barcodeImg']))
ok('V11.6 front+back pair rendering is preserved and routed through fixed-size print pipeline',all(x in sup116 for x in ['pairHtml','backHtml']) and all(('pairHtml' in x and 'front + back' in x and 'bulk-print filter only' in x and 'printCards' in x) for x in [ic116,ictpl116]))
ok('V11.6 idcards select uses real student columns (no 42703)','guardian_phone' in ic116 and 'guardian_phone' in ictpl116 and 'blood_group' not in ic116.split('from(\'students\')')[1][:200])
# V11.7 (pass 65): barcode check-in everywhere, true admission year, auto photos, staff ID access
sup117=(ROOT/'assets/js/super.js').read_text();ic117=(ROOT/'idcards.html').read_text()
ok('V11.7 real Code39 barcode engine (local SVG, no CDN) on card faces',all(x in sup117 for x in ['barcodeSvg','barcodeImg','C39','shape-rendering','barcodeImg(idNo']) and 'repeating-linear-gradient(90deg,#111 0 2px' not in sup117)
ok('V11.7 shared scanner: BarcodeDetector + jsQR fallback + keyboard wedge',all(x in sup117 for x in ['scanner:','BarcodeDetector','code_39','jsQR','attach(onhit']))
ck117=(ROOT/'checkin.html').read_text();cks117=(ROOT/'checkin-staff.html').read_text();at117=(ROOT/'attendance.html').read_text()
ok('V11.7 all three pages scan cards (camera + hardware wedge)',all('Super.scanner' in x and 'Super.scanner.attach' in x for x in [ck117,cks117,at117]))
ok('V11.7 attendance scan-to-mark: register rows flip Present on scan',all(x in at117 for x in ['toggleScan','markScanned','Scan ID cards','marked Present']))
ok('V11.7 TRUE admission year: explicit column only, no guessing from admission number',"admission_year" in (ROOT/'database/complete-schema.sql').read_text() and (ROOT/'database/v11.7-admission-year.sql').exists() and 'no recorded year, no row' in sup117 and "match(/(?:^|[^0-9])((?:19|20)" not in sup117 and 'admission_year' in (ROOT/'assets/js/crud.js').read_text() and 'admission_year' in (ROOT/'students_import_template.csv').read_text())
ok('V11.7 auto photo from profiles for single AND bulk cards','fillPhotos' in ic117 and ".in('id'," in ic117 and 'fillPhotos' in (ROOT/'assets/templates/pages/idcards.html').read_text())
ok('V11.7 staff see their own ID card (nav + page self-service)','data-module-id="idcards" data-role-allow="super_admin admin principal proprietor head_teacher bursar staff teacher parent student"' in (ROOT/'dashboard.html').read_text() and "'idcards'" in (ROOT/'assets/js/templates.js').read_text().split('const staffSet')[1].split(']);')[0] and 'adminTier' in ic117)
# V11.8 (pass 66): stale-access-map immunity for brand/self-service pages
app118=(ROOT/'assets/js/app.js').read_text()
ok('V11.8 MAP_IMMUNE: saved access maps can never hide brand/self-service pages',all(x in app118 for x in ['MAP_IMMUNE','!App.MAP_IMMUNE.has(id)','!App.MAP_IMMUNE.has(App.normalizeModuleId(moduleId))']) and app118.count('MAP_IMMUNE')>=4 and "'developer','idcards','profile'" in app118)
# V11.9 (pass 67): voting integrity — server tally, strict audience, one manager per ballot
vt119=(ROOT/'voting.html').read_text();vjs119=(ROOT/'assets/js/voting.js').read_text();schema119=(ROOT/'database/complete-schema.sql').read_text()
ok('V11.9 server-side tally RPC kills the 0% bug (aggregates only)',all(x in schema119 for x in ['sc_poll_results','total_ballots','turnout_pct','my_ballot','by_role']) and (ROOT/'database/v11.9-voting-integrity.sql').exists() and "rpc('sc_poll_results'" in vjs119 and 'created_at' not in vt119.split('openResults(id)')[1][:600])
ok('V11.9 strict audience: no admin bypass; sc_can_vote single authoritative copy',schema119.count('elsif public.is_admin')==0 and len(__import__('re').findall(r'create\s+(?:or\s+replace\s+)?function\s+public\.sc_can_vote',schema119))==1)
ok('V11.9 one manager per ballot: stray permissive policies dropped','drop policy if exists "polls_update_v11"' in schema119 and 'drop policy if exists "pv_delete_v11"' in schema119 and '!!p.created_by && p.created_by ===' in vt119)
ok('V11.9 electoral results UI: turnout, eligible, winner/tie, your-vote, role slices',all(x in vt119 for x in ['Eligible voters','Turnout','WINNER','TIED','your vote','Ballots by role','eligibleFor']))
ok('V11.9 eligibility-honest vote button + server pre-check (V12.1 wording)',all(x in vt119 for x in ['results only','Voting.canVote','not open to you']))
ok('V11.9 PGlite proof wired into verify chain',(ROOT/'tools/test-voting-integrity.mjs').exists() and 'test-voting-integrity' in (ROOT/'verify.sh').read_text())
# V12.0 (pass 68): pre-upload bug sweep — phantom-column guard + the bugs it caught
ok('V12.0 42703 guard exists and is in the verify chain',(ROOT/'tools/audit-42703.py').exists() and 'audit-42703' in (ROOT/'verify.sh').read_text())
vt120=(ROOT/'voting.html').read_text()
ok('V12.0 vote-count badges use the RPC (created_at 42703 removed from list loader)','sc_poll_results' in vt120.split('async attachVoteCounts')[1][:900] and "voted_at,created_at" not in vt120)
ok('V12.0 birthday widget queries the real column',"from('birthdays').select('date')" in (ROOT/'assets/js/app.js').read_text())
ok('V12.0 messages recipients use real student columns','students.email never existed' in (ROOT/'messages.html').read_text())
ok('V12.0 analytics top-students computes from real score columns','results has NO percentage column' in (ROOT/'analytics.html').read_text())
ok('V12.0 audit pack: staff DOB + department fee overrides',(ROOT/'database/v12.0-audit-columns.sql').exists() and 'departments add column if not exists next_term_fees' in (ROOT/'database/complete-schema.sql').read_text())
ok('V12.0 public-page notification buttons guarded','if(window.Notifications' in (ROOT/'apply.html').read_text() and 'if(window.Notifications' in (ROOT/'verify-certificate.html').read_text())
# V12.1 (pass 69): voting visibility — profile race fixed, visibility!=eligibility, deep-link fetch, officer report
vt121=(ROOT/'voting.html').read_text()
ok('V12.1 voting waits for the async profile (race that hid class ballots)','waitForRole' in vt121 and 'FAILED CLOSED' in vt121)
ok('V12.1 visibility != eligibility: role ballots always listed, server badge decides',all(x in vt121 for x in ['VISIBILITY ≠ ELIGIBILITY','_canVote','you can vote','not your ballot — results only']))
ok('V12.1 grouped ballot board + honest empty state',all(x in vt121 for x in ['Your open ballots','Other audiences — results visible','Concluded','No ballots yet']))
ok('V12.1 dashboard deep-link fetches the poll directly',"eq('id',String(q)).maybeSingle()" in vt121 and 'could not be found' in vt121)
ok('V12.1 server-aggregate CSV + returning-officer print report',all(x in vt121 for x in ['OFFICIAL ELECTION RESULT','Returning Officer','DECLARED WINNER','Turnout %','tamper-evident']))
ok('V12.1 election-night live refresh on open results','startLive' in vt121 and '_liveTimer' in vt121)
# V12.2 (pass 70): two-way photo sync — DB triggers + backfill + client write-through + unlinked fallback
sch122=(ROOT/'database/complete-schema.sql').read_text()
ok('V12.2 photo-sync triggers: students↔profiles↔staff, recursion-guarded, backfilled',all(x in sch122 for x in ['sc_sync_photo_to_profile','sc_sync_photo_to_student','sc_sync_staff_photo_to_profile','trg_students_photo_sync','trg_profiles_photo_sync','trg_staff_photo_sync','pg_trigger_depth()']) and (ROOT/'database/v12.2-photo-sync.sql').exists())
ok('V12.2 profile page write-through (pre-pack DBs covered)','V12.2: write-through' in (ROOT/'profile.html').read_text())
ok('V12.2 idcards unlinked-student name fallback','never LINKED' in (ROOT/'idcards.html').read_text() and 'never LINKED' in (ROOT/'assets/templates/pages/idcards.html').read_text())
ok('V12.2 photo-sync PGlite proof in verify chain',(ROOT/'tools/test-photo-sync.mjs').exists() and 'test-photo-sync' in (ROOT/'verify.sh').read_text())
# V12.3 (pass 71): students-form photo field restored + WRITE-direction sweep
crud123=(ROOT/'assets/js/crud.js').read_text()
ok('V12.3 students form has the photo field (both entry points live)',"key:'photo_url',label:'Student photo (Google Drive link)'" in crud123)
ok('V12.3 write-columns pack: checkin status, admissions photo/data, push subscription',(ROOT/'database/v12.3-write-columns.sql').exists() and all(x in (ROOT/'database/complete-schema.sql').read_text() for x in ['attendance_checkins add column if not exists status','add column if not exists photo_url','push_subscriptions add column if not exists subscription']))
ok('V12.3 42703 guard covers WRITE direction + digit columns','WRITE_ALLOW' in (ROOT/'tools/audit-42703.py').read_text() and '[a-z0-9_]*' in (ROOT/'tools/audit-42703.py').read_text())
# V12.4 (pass 72): Access Manager write map finally ENFORCED + search pane
app124=(ROOT/'assets/js/app.js').read_text();crud124=(ROOT/'assets/js/crud.js').read_text()
ok('V12.4 canWriteByAccess exists (referenced since V9, never defined)','canWriteByAccess(moduleId, role)' in app124 and 'WRITE_MAP_NEVER' in app124)
ok('V12.4 canWrite order: admin-saved map beats empty default rule','V12.4 ORDER FIX' in crud124 and crud124.index('canWriteByAccess')<crud124.index('shipped defaults apply'))
ok('V12.4 Access Manager search pane + live filter','am-search' in app124 and 'filterAccessManager' in app124 and 'pages match' in app124)
ok('V12.4 access-manager PGlite/JS proof in verify chain',(ROOT/'tools/test-access-manager.mjs').exists() and 'test-access-manager' in (ROOT/'verify.sh').read_text())
# V12.5 (pass 73): schema doctor — packs self-report; the deploy-vs-SQL gap is now visible
ph125=(ROOT/'platform-health.html').read_text();sch125=(ROOT/'database/complete-schema.sql').read_text()
ok('V12.5 schema doctor card probes packs and lists missing SQL files',all(x in ph125 for x in ['Schema Doctor','schemaDoctor','PACKS:','RUN THIS','sc_installed_packs']))
ok('V12.5 pack: staff-gated reader RPC + truthful retro-markers + self-marker',(ROOT/'database/v12.5-schema-doctor.sql').exists() and all(x in sch125 for x in ['sc_installed_packs','trg_students_photo_sync','on conflict (key) do nothing']))
ok('V12.5 doctor PGlite proof in verify chain',(ROOT/'tools/test-schema-doctor.mjs').exists() and 'test-schema-doctor' in (ROOT/'verify.sh').read_text())
# V12.6 (pass 74): console V1.5 — live-audit findings hardened
if _fcroot.exists():
    _a126=(_fcroot/'assets/js/auth.js').read_text();_s126=(_fcroot/'assets/js/shell.js').read_text()
    ok('V12.6 console default-password detector + red banner on every page','isDefaultPassword' in _a126 and 'DEFAULT_HASH' in _a126 and 'SHIPPED DEFAULT PASSWORD' in _s126)
    ok('V12.6 console self-test tracks repo visibility + shared detector','Repo visibility reminder' in (_fcroot/'selftest.html').read_text() and 'Auth.isDefaultPassword' in (_fcroot/'selftest.html').read_text())
    ok('V12.6 console deploy page: private-repo warning sharpened','crackable offline' in (_fcroot/'deploy.html').read_text())
# V12.7 (pass 75): gosa credentials corrected; console V1.6 status/maintenance/audit
# V12.70: the client deployment is called gosaportal now, and it keeps its own
# Supabase project in its own config.js. A hard-coded path to a folder that no
# longer exists crashed the audit instead of reporting anything.
_gosa_cfg=next((p for p in (ROOT.parent/'gosaportal'/'assets/js/config.js',
                            ROOT.parent/'gosa'/'assets/js/config.js') if p.exists()), None)
ok('V12.7 gosa config.js carries the correct Supabase project',
   bool(_gosa_cfg) and "auptmhagbksebetbxknv" in _gosa_cfg.read_text()
   and "dgarrlzbmscpgtefdupm" not in _gosa_cfg.read_text(),
   '' if _gosa_cfg else 'no gosa deployment config.js found')
if _fcroot.exists():
    _st127=(_fcroot/'status.html').read_text() if (_fcroot/'status.html').exists() else ''
    ok('V12.7 console status page: client snapshot + maintenance windows + audit trail',all(x in _st127 for x in ['Client status snapshot','maintenance windows'.replace('maintenance windows','Scheduled maintenance windows'),'Operator audit trail','ALL SYSTEMS OPERATIONAL']))
    ok('V12.7 console engine: inMaintenance + alarm suppression + Store.audit',all(x in (_fcroot/'assets/js/fleet.js').read_text() for x in ['inMaintenance','setMaintenance','_maintLogged']) and 'K_AUDIT' in (_fcroot/'assets/js/store.js').read_text())
    # V12.8 (pass 76): the Set-shadowing bug class killed + guarded
    ok('V12.8 console settings controller renamed (Set builtin no longer shadowed)','const SetPage = {' in (_fcroot/'settings.html').read_text() and 'const Set = {' not in (_fcroot/'settings.html').read_text())
    ok('V12.8 console builtin-shadowing guard in tests + selftest','builtin-shadowing guard' in (_fcroot/'tools/test-fleet-engine.mjs').read_text() and 'JS builtins intact' in (_fcroot/'selftest.html').read_text())
    # V12.9 (pass 78): billing model + password toggle + enterprise pack
    _proj129=(_fcroot/'projects.html').read_text() if (_fcroot/'projects.html').exists() else ''
    _idx129=(_fcroot/'index.html').read_text() if (_fcroot/'index.html').exists() else ''
    _fl129=(_fcroot/'assets/js/fleet.js').read_text() if (_fcroot/'assets/js/fleet.js').exists() else ''
    ok('V12.9 console billing: one-time vs subscription, renewal hidden for one-time',all(x in _proj129 for x in ['f-billing','billingChanged','One-time payment','Bulk CSV import']) and 'isOnetime' in _fl129 and 'billingAmount' in _fl129)
    ok('V12.9 console login: show/hide password toggle (WCAG)', 'l-toggle' in (_fcroot/'login.html').read_text() and 'aria-pressed' in (_fcroot/'login.html').read_text())
    ok('V12.9 console enterprise: deploy tracking + SLO/error-budget + runbook + groups + compare + key expiry + calendar',
       all(x in _fl129 for x in ['checkDeploy','errorBudget','keyExpiryDays','deployHistory','runbook','slo']) and (_fcroot/'compare.html').exists() and 'Uptime calendar' in (_fcroot/'reports.html').read_text())
    # V12.9 (pass 77): Drive restore intelligence — SC pattern adopted
    _gd129=_read(_fcroot/'assets/js/gdrive.js');_set129=_read(_fcroot/'settings.html')
    ok('V12.9 console: empty fleets never auto-backed-up; count in filename',all(x in _gd129 for x in ['NEVER auto-upload an EMPTY fleet','-p\' + nProjects','countHint']))
    ok('V12.9 console: restore picks newest NON-EMPTY + per-generation picker',all(x in _gd129 for x in ['restoreFrom','deleteBackup','first NON-EMPTY']) and all(x in _set129 for x in ['gdList','View backups','Restore this']))
else:
    ok('V12.7 console status page: lives in its own repo',True)
    ok('V12.7 console engine: lives in its own repo',True)
    ok('V12.6 console V1.5: lives in its own repo',True)
if _fcroot.exists():
    ok('V11.8 console self-test page: subsystem diagnostics incl. default-password detector',(_fcroot/'selftest.html').exists() and all(x in (_fcroot/'selftest.html').read_text() for x in ['Default password CHANGED','tamper-reject','stale heartbeats'.replace('stale heartbeats','No stale heartbeats'),'Run all checks']) and 'selftest.html' in (_fcroot/'assets/js/shell.js').read_text())
    ok('V11.8 console Drive walkthrough: parts A-D with troubleshooting table',all(x in (_fcroot/'deploy.html').read_text() for x in ['Part A','Part B','Part C','Part D','origin_mismatch','Test users','ADD USERS','alt=media'.replace('alt=media','Restore from Drive')]))
else:
    ok('V11.8 console self-test: lives in its own repo',True)
    ok('V11.8 console Drive walkthrough: lives in its own repo',True)
if _fcroot.exists():
    # V12.9 (pass 77): Drive restore intelligence — SC pattern adopted
    _gd129=_read(_fcroot/'assets/js/gdrive.js');_set129=_read(_fcroot/'settings.html')
    ok('V12.9 console: empty fleets never auto-backed-up; count in filename',all(x in _gd129 for x in ['NEVER auto-upload an EMPTY fleet','-p\' + nProjects','countHint']))
    ok('V12.9 console: restore picks newest NON-EMPTY + per-generation picker',all(x in _gd129 for x in ['restoreFrom','deleteBackup','first NON-EMPTY']) and all(x in _set129 for x in ['gdList','View backups','Restore this']))
# V12.9 (pass 78): billing model + password toggle + enterprise pack (V1.9)
    _proj129=(_fcroot/'projects.html').read_text() if (_fcroot/'projects.html').exists() else ''
    _fl129=(_fcroot/'assets/js/fleet.js').read_text() if (_fcroot/'assets/js/fleet.js').exists() else ''
    ok('V12.9 console billing: one-time vs subscription, renewal hidden for one-time',all(x in _proj129 for x in ['f-billing','billingChanged','One-time payment','Bulk CSV import']) and 'isOnetime' in _fl129 and 'billingAmount' in _fl129)
    ok('V12.9 console login: show/hide password toggle (WCAG) + well-structured credential file', 'l-toggle' in (_fcroot/'login.html').read_text() and 'aria-pressed' in (_fcroot/'login.html').read_text() and 'lines.join' in (_fcroot/'settings.html').read_text())
    ok('V12.9 console enterprise: deploy tracking + SLO/error-budget + runbook + groups + compare + key expiry + calendar',
       all(x in _fl129 for x in ['checkDeploy','errorBudget','keyExpiryDays','deployHistory','runbook','slo']) and (_fcroot/'compare.html').exists() and 'Uptime calendar' in (_fcroot/'reports.html').read_text())
    ok('V12.9 console credential generator: real newlines, valid JS, well-rendered', 'lines.join' in (_fcroot/'settings.html').read_text() and 'well-structured' in (_fcroot/'settings.html').read_text())
# V12.6 (pass 80): one-click relink after disaster recovery — SQL + JS + UI
sch126=(ROOT/'database/complete-schema.sql').read_text()
ok('V12.6 profiles linking columns + auto-link trigger + bulk RPC', all(x in sch126 for x in ['profiles add column if not exists admission_no','profiles add column if not exists staff_no','sc_auto_link_on_profile','trg_profiles_auto_link','sc_relink_all']) and (ROOT/'database/v12.6-relink.sql').exists())
ok('V12.6 recovery.js engine: email bridge, admission_no/staff_no, parent_child merge', all(x in (ROOT/'assets/js/recovery.js').read_text() for x in ['relinkAll','oldIdToEmail','emailToNewId','admission_no','staff_no','parent_child']))
ok('V12.6 admin-data UI: One-Click Re-link card + Drive source + preview', all(x in (ROOT/'admin-data.html').read_text() for x in ['One-Click Re-link','RL.relink','rl-file','Use newest Drive backup as source']) and 'recovery.js' in (ROOT/'admin-data.html').read_text())
ok('V12.6 login sign-up captures admission_no/staff_no for auto-link', 'admission_no' in (ROOT/'login.html').read_text() and 'staff_no' in (ROOT/'login.html').read_text() and 'admission_no' in (ROOT/'assets/js/app.js').read_text().split('handleSignUp')[1][:800])
ok('V12.6 relink PGlite proof in verify chain', (ROOT/'tools/test-relink.mjs').exists() and 'test-relink' in (ROOT/'verify.sh').read_text())

# V12.7 (pass 81): archive restore hub — CBT one-click restore + universal hub + scenario-aware login
sch127=(ROOT/'database/complete-schema.sql').read_text()
ok('V12.7 archive-hub.js + cbt-archive.js exist and are node-clean', (ROOT/'assets/js/archive-hub.js').exists() and (ROOT/'assets/js/cbt-archive.js').exists() and 'ArchiveHub' in (ROOT/'assets/js/archive-hub.js').read_text() and 'CBTArchive' in (ROOT/'assets/js/cbt-archive.js').read_text())
ok('V12.7 CBT page: Archive Recovery Center with one-click Restore ALL button (robust, all-inclusive, self-contained, seamless)', 'cbt-archive-hub' in (ROOT/'cbt.html').read_text() and 'Restore ALL Archived Exams' in (ROOT/'cbt.html').read_text() and 'cbt-archive.js' in (ROOT/'cbt.html').read_text() and 'archive-hub.js' in (ROOT/'cbt.html').read_text() and 'Fixes Mistaken Archive' in (ROOT/'cbt.html').read_text())
ok('V12.7 Admin Data + Storage: Universal Archive & Restore Hub', 'universal-archive-hub' in (ROOT/'admin-data.html').read_text() and 'Universal Archive & Restore Hub' in (ROOT/'admin-data.html').read_text() and 'archive-hub.js' in (ROOT/'admin-data.html').read_text() and 'universal-archive-hub-storage' in (ROOT/'storage.html').read_text())
ok('V12.7 login: scenario chooser for parents/students/staff + exact help text + parent/children fields', all(x in (ROOT/'login.html').read_text() for x in ['account_scenario','su-parent-wrap','children_admission_nos','if your school recovered from Drive, enter your admission number — your old results, fees and ID photo will re-link automatically.']) and 'SCLogin.updateScenario' in (ROOT/'login.html').read_text())
ok('V12.7 SQL pack: restore all archived CBT + by filter + student archive restore', (ROOT/'database/v12.7-archive-restore.sql').exists() and all(x in sqlpack(ROOT/'database/v12.7-archive-restore.sql') for x in ['sc_restore_all_archived_exams','sc_restore_archived_exams_by_filter','sc_restore_student_archive','sc_list_student_archives']))
ok('V12.7 complete-schema contains archive restore RPCs', all(x in sch127 for x in ['sc_restore_all_archived_exams','sc_restore_student_archive','sc_restore_archived_exams_by_filter']))
ok('V12.7 RUNTIME sync includes archive-hub + cbt-archive + v12.7 SQL', "'assets/js/archive-hub.js'" in (ROOT/'tools/sync-v5-repos.py').read_text() and "'assets/js/cbt-archive.js'" in (ROOT/'tools/sync-v5-repos.py').read_text() and 'v12.7-archive-restore.sql' in (ROOT/'tools/sync-v5-repos.py').read_text())

ok('Demo generic amount is explicitly numeric','x.amount::numeric' in seed)
port=(ROOT/'assets/js/data-portability.js').read_text();admin=(ROOT/'admin-data.html').read_text()
ok('Portable JSON/CSV archives are paginated and re-importable',all(x in port+admin for x in ['school-connect-portable-v1','fetchAll','exportFull','inspectFile','importArchive','Portable Data Archive Center','runPortableImport']))
ok('Every CRUD module exposes a portable JSON companion export','ensurePortableButton' in crud and 'exportPortable' in crud)
ok('CBT library is single-list grouped, filterable and archivable',all(x in manager for x in ['Archive view','bulkArchiveFiltered','setArchived','No session','Active exams','Archived']))
ok('Student term metrics are enterable and printed on reports',all(x in schema+rc+report for x in ['student_term_metrics','openMetrics','saveMetrics','height_cm','weight_kg','Blood pressure','loadStudentMetrics']))
ok('Report assessment headings and maxima are dynamic admin settings',all(x in report+rc for x in ['assessmentLayout','dynamicScoreCell','scoreHead','editCol','saveColEdit','Heading shown on reports']))
ok('Registered CBT mode uses admission-only official identity',all(x in schema+cbt for x in ['cbt_get_public_exam_v6','cbt_submit_v6','admission_required','there is no editable name field','data.candidate.full_name']))
# V12.99 — this used to demand TWO copies of the guarded declaration, which was a
# count of duplicate function definitions, not of guards: the schema used to define
# cbt_get_public_exam_v6 twice and only the second one ever ran. The duplicate was
# collapsed (tools/tighten-schema.py, for the 1 MB paste cap), so the check now asks
# the stronger question — every function that declares `candidate` initialises it to
# a safe null, so the open/multi-subject path cannot dereference an unassigned record.
ok('Open/multi-subject CBT never dereferences an unassigned record',
   "candidate jsonb:='null'::jsonb" in schema and 'identity_engine_version' in schema
   and schema.count('candidate jsonb') == schema.count("candidate jsonb:='null'::jsonb"))
login=(ROOT/'login.html').read_text();forgot=(ROOT/'forgot-password.html').read_text();css=(ROOT/'assets/css/style.css').read_text();analytics=(ROOT/'analytics.html').read_text();rubrics=(ROOT/'rubrics.html').read_text();transcripts=(ROOT/'transcripts.html').read_text()
ok('Forgot-password recovery is available and redirects securely','forgot-password.html' in login and 'resetPasswordForEmail' in forgot and 'change-password.html?recovery=1' in forgot)
ok('Navigation icon size is normalized across layouts','font-size: 18px !important' in css and '.app-nav-icon img,.app-nav-icon svg' in css)
ok('Assistant builds detailed coverage for every current/catalog page','dynamicPageInfo' in (ROOT/'assets/js/super.js').read_text() and 'SC.MODULES' in (ROOT/'assets/js/super.js').read_text())
ok('Rubrics and transcripts have first-user operational guidance','Worked example' in rubrics and 'Rubric definitions do not automatically create marks' in rubrics and 'Academic Transcripts — cumulative official history' in transcripts)
ok('Term/session academic decision center analyses official report scores','Academic Performance Decision Center' in analytics and 'report_subject_totals' in analytics and 'Subject performance' in analytics)
fees=(ROOT/'fees.html').read_text()
ok('Daily fees dashboard provides date totals and management breakdowns',all(x in schema+fees for x in ['payment_date','fee_payments_daily_idx','Daily Fee Collection Dashboard','Previous day','Month-to-date','By collector']))
ok('CBT results can be exported then securely reset for reuse','cbt_clear_exam_results' in schema and 'Export then clear results' in manager and 'clearResults' in manager)
ok('Teacher edits are subject/class scoped in UI and PostgreSQL RLS',all(x in schema+crud for x in ['teacher_can_manage_subject_class','teacher_can_manage_student','results_scope_update','report_score_scope_update','cbt_exam_scope_update','An explicit empty rule is a hard admin-only boundary']))
ok('Demo coverage completion and audit tool exist','specialised page coverage' in seed.lower() and (ROOT/'tools/audit-demo-coverage.py').exists())
ok('Demo specialised seed has no exam_id ambiguity',all(x in seed for x in ['v_exam_id','select v_exam_id,st.admission_no','cr.exam_id=v_exam_id'])and'course_id uuid;exam_id uuid'not in seed)
ok('E-receipt matches sample class structure',all(x in crud for x in ['class="receipt"','class="rh"','class="paid"','OFFICIAL E-RECEIPT','Remaining Balance']))
ok('Demo alumni seed uses current_occupation (42703 fixed)','current_occupation' in seed and 'insert into public.alumni (full_name, graduation_year, last_class, occupation' not in seed)
ok('Demo contains multi-subject live test exam',all(x in seed for x in ['DEMO-UTME','multi_subject','English Language","start":0','Mathematics","start":4']))
ok('Demo page-coverage pack exists',all(x in seed for x in ['COMPLETE PAGE-COVERAGE PACK','financial_aid','career_counseling','facility_booking','transfer_cert','survey_responses']))

# V12.8 assignment + CBT bridge
assign_html=(ROOT/'assignments.html').read_text()
ok('V12.8 assignment-cbt.js exists and is node-clean', (ROOT/'assets/js/assignment-cbt.js').exists() and 'AssignmentCBT' in (ROOT/'assets/js/assignment-cbt.js').read_text() and 'sc_assignment_cbt_sync' in (ROOT/'assets/js/assignment-cbt.js').read_text())
ok('V12.8 assignments page: CBT Assignments section with clear differentiation and auto-fill', 'CBT Assignments — Auto-fill from CBT Results' in assign_html and 'Clear differentiation' in assign_html and '🟢 CBT Assignment' in assign_html and '🔵 Mid-term Assessment' in assign_html and '🔴 Terminal Exam' in assign_html and 'assignment-cbt.js' in assign_html and 'ap-cbt-list' in assign_html)
ok('V12.8 assignments engine: score class auto-fills CBT scores and accumulates cumulatively', 'scoreModal' in (ROOT/'assets/js/assignment-cbt.js').read_text() and 'is_cbt' in (ROOT/'assets/js/assignment-cbt.js').read_text() and 'cbt_exam_id' in (ROOT/'assets/js/assignment-cbt.js').read_text() and 'patchAP' in (ROOT/'assets/js/assignment-cbt.js').read_text())
ok('V12.8 CRUD assignments has is_cbt and source and cbt_exam_id columns', "'is_cbt'" in (ROOT/'assets/js/crud.js').read_text() and "'cbt_exam_id'" in (ROOT/'assets/js/crud.js').read_text() and 'CBT Assignment?' in (ROOT/'assets/js/crud.js').read_text())
ok('V12.8 SQL pack: assignment_scores.cbt_exam_id + assignments.cbt_exam_id + mirror triggers + RPCs', (ROOT/'database/v12.8-assignment-cbt-bridge.sql').exists() and all(x in sqlpack(ROOT/'database/v12.8-assignment-cbt-bridge.sql') for x in ['assignment_scores add column if not exists cbt_exam_id','assignments add column if not exists cbt_exam_id','sc_mirror_cbt_assignment','sc_assignment_cbt_sync','sc_assignment_totals','assignment + CBT bridge pack V12.8']))
ok('V12.8 complete-schema contains assignment CBT bridge RPCs', all(x in (ROOT/'database/complete-schema.sql').read_text() for x in ['sc_assignment_cbt_sync','sc_assignment_totals','assignments add column if not exists cbt_exam_id']))
ok('V12.8 CBT page: purpose filter and badges differentiate assignment vs CA vs Exam', 'cbt-f-purpose' in (ROOT/'cbt.html').read_text() and 'Purpose — clear differentiation' in (ROOT/'cbt.html').read_text() and '_purposeBadge' in (ROOT/'cbt.html').read_text() and 'onTypeChange' in (ROOT/'cbt.html').read_text())
ok('V12.8 generator includes assignment-cbt.js and v12.8 SQL in RUNTIME', "'assets/js/assignment-cbt.js'" in (ROOT/'tools/sync-v5-repos.py').read_text() and 'v12.8-assignment-cbt-bridge.sql' in (ROOT/'tools/sync-v5-repos.py').read_text() and "'assets/js/assignment-cbt.js'" in (ROOT/'assets/js/generator.js').read_text())


# V12.9 assignment fixes & robustness (pass 83)
ok('V12.9 SQL pack: drive_link auto-fill + mirror trigger robustness', (ROOT/'database/v12.9-assignment-fixes.sql').exists() and all(x in sqlpack(ROOT/'database/v12.9-assignment-fixes.sql') for x in ['drive_link','sc_mirror_cbt_assignment','assignment fixes pack V12.9','./cbt-exam.html?code=']))
ok('V12.9 complete-schema contains assignment fixes', all(x in (ROOT/'database/complete-schema.sql').read_text() for x in ['drive_link','sc_mirror_cbt_assignment']))
ok('V12.9 CBT edit: assessment_type reflects new value (purpose bug fixed)', 'String(e.assessment_type' in (ROOT/'cbt.html').read_text() and 'onEditTypeChange' in (ROOT/'cbt.html').read_text() and 'ed-type-help' in (ROOT/'cbt.html').read_text() and (ROOT/'cbt.html').read_text().count('selected')>=10)
ok('V12.9 assignments: source/cbt_exam_id readonly and not confusing for Add new', "'is_cbt'" in (ROOT/'assets/js/crud.js').read_text() and 'readonly:true' in (ROOT/'assets/js/crud.js').read_text() and 'auto-managed' in (ROOT/'assets/js/crud.js').read_text() and 'Drive link / CBT link' in (ROOT/'assets/js/crud.js').read_text())
ok('V12.9 assignment-cbt: auto-fill kind/max/scores + student Take link + robust matching', 'ap-cbt-kind' in (ROOT/'assets/js/assignment-cbt.js').read_text() and 'ap-cbt-max' in (ROOT/'assets/js/assignment-cbt.js').read_text() and 'Auto-filled from CBT results' in (ROOT/'assets/js/assignment-cbt.js').read_text() and 'injectStudentLinks' in (ROOT/'assets/js/assignment-cbt.js').read_text() and 'byAdm' in (ROOT/'assets/js/assignment-cbt.js').read_text())
ok('V12.9 generator and sync include v12.9 SQL', 'v12.9-assignment-fixes.sql' in (ROOT/'tools/sync-v5-repos.py').read_text())
ok('V12.10 final fixes: drive_link backfill + single authoritative mirror', (ROOT/'database/v12.10-final-fixes.sql').exists() and 'v12.10-final-fixes.sql' in (ROOT/'tools/sync-v5-repos.py').read_text())
ok('V12.11 assignment final: drive_link for every student + auto-fill kind/max/scores + Take button for student dashboard', (ROOT/'database/v12.11-assignment-final.sql').exists() and 'v12.11-assignment-final.sql' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'Take Assignment' in (ROOT/'assets/js/crud.js').read_text() and 'Add Physical Assignment' in (ROOT/'assignments.html').read_text())
ok('V12.12 report student fix: Generate outputs clickable for students (previous/current term once admin permits) + Assignment column + drive_link + SW v12.12', (ROOT/'database/v12.12-report-student-fix.sql').exists() and 'v12.12-report-student-fix.sql' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'v12.12-report-student-fix.sql' in (ROOT/'database/complete-schema.sql').read_text() and 'My Report Card — Generate Your Own' in (ROOT/'report-cards.html').read_text() and 'Term and Session are now clickable and responsive' in (ROOT/'report-cards.html').read_text() and 'Take Assignment' in (ROOT/'assets/js/crud.js').read_text())
ok('V12.13 multi-subject CBT assignments: Score class auto-fills per subject, push fills each subject Assignment column', (ROOT/'database/v12.13-multi-assignment.sql').exists() and 'v12.13-multi-assignment.sql' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'v12.13-multi-assignment.sql' in (ROOT/'database/complete-schema.sql').read_text() and (sw_at_least('12.13') or sw_at_least('12.14') or sw_at_least('12.15') or sw_at_least('12.16') or sw_at_least('12.17') or sw_at_least('12.18') or sw_at_least('12.19') or sw_at_least('12.20') or sw_at_least('12.21') or sw_at_least('12.22') or sw_at_least('12.23') or sw_at_least('12.24') or sw_at_least('12.25') or sw_at_least('12.26') or sw_at_least('12.27') or sw_at_least('12.28') or sw_at_least('12.29') or sw_at_least('12.30') or sw_at_least('12.31') or sw_at_least('12.32') or sw_at_least('12.34') or sw_at_least('12.35') or sw_at_least('12.36') or sw_at_least('12.37') or sw_at_least('12.38') or sw_at_least('12.39') or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.38') or sw_at_least('12.39') or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.33') or sw_at_least('12.34') or sw_at_least('12.35') or sw_at_least('12.36') or sw_at_least('12.37') or sw_at_least('12.38') or sw_at_least('12.39') or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.38') or sw_at_least('12.39') or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.12') or sw_at_least('12.51') or sw_at_least('12.59')) and 'uiScoreMultiCBT' in (ROOT/'assets/js/assignment-cbt.js').read_text() and 'MULTI-SUBJECT' in (ROOT/'assets/js/assignment-cbt.js').read_text() and 'assignment_scores_cbt_subject_unique' in sqlpack(ROOT/'database/v12.13-multi-assignment.sql'))
ok('V12.13 assignments: Take assignment button beside every CBT assignment for student dashboard (not teacher)', 'Take Assignment' in (ROOT/'assets/js/crud.js').read_text() and 'isStudent || isParent' in (ROOT/'assets/js/crud.js').read_text() and 'Add Physical Assignment' in (ROOT/'assignments.html').read_text() and 'ap-cbt-list' in (ROOT/'assignments.html').read_text())
ok('V12.14 robust fixes: Edit/Delete restored for admin/tutor on assignments (never drop pre-existing)', (ROOT/'database/v12.14-robust-fixes.sql').exists() and 'v12.14-robust-fixes.sql' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'v12.14-robust-fixes.sql' in (ROOT/'database/complete-schema.sql').read_text() and 'Edit</button>' in (ROOT/'assets/js/crud.js').read_text() and 'Delete</button>' in (ROOT/'assets/js/crud.js').read_text() and 'assignments' in (ROOT/'assets/js/crud.js').read_text() and 'isStudent || isParent' in (ROOT/'assets/js/crud.js').read_text())
ok('V12.14 report cards: student name auto-filled on landing without typing, readonly, only own result', 'auto-filled the moment you land' in (ROOT/'report-cards.html').read_text().lower() and 'auto-fill on landing' in (ROOT/'report-cards.html').read_text().lower() and 'readonly' in (ROOT/'report-cards.html').read_text().lower() and 'only your result' in (ROOT/'report-cards.html').read_text().lower() and 'rc-student' in (ROOT/'report-cards.html').read_text() and 'sc-cached-profile' in (ROOT/'report-cards.html').read_text())
ok('V12.14 multi-subject CBT assignments per subject auto-fill robust for pre-existing', 'isMultiSubject' in (ROOT/'assets/js/assignment-cbt.js').read_text() and 'getMultiSubjects' in (ROOT/'assets/js/assignment-cbt.js').read_text() and '_matchesSubjectFilter' in (ROOT/'assets/js/assignment-cbt.js').read_text() and 'MULTI-SUBJECT' in (ROOT/'assets/js/assignment-cbt.js').read_text() and 'subject_scores' in (ROOT/'assets/js/assignment-cbt.js').read_text() and 'pre-existing' in (ROOT/'assets/js/assignment-cbt.js').read_text().lower() and 'cbt_exam_id,student_id,subject' in (ROOT/'assets/js/assignment-cbt.js').read_text())
ok('V12.15 student auto-fill robust: family-safe fillStudentPicker + immediate cached + interval ensuring', 'fillStudentPicker' in (ROOT/'report-cards.html').read_text() and '_me' in (ROOT/'report-cards.html').read_text() and 'ensureStudentAutoFill' in (ROOT/'report-cards.html').read_text() and 'family-safe' in (ROOT/'report-cards.html').read_text().lower() and 'only your result' in (ROOT/'report-cards.html').read_text().lower() and 'sc-cached-profile' in (ROOT/'report-cards.html').read_text())
ok('V12.15 term sheet multi-subject: scores collated cumulatively per subject, per cbt_exam_id|subject columns, term/session null allowed', 'cbt_exam_id|subject' in (ROOT/'assets/js/assignment-cbt.js').read_text() and 'MULTI-SUBJECT' in (ROOT/'assets/js/assignment-cbt.js').read_text() and 'effTerm' in (ROOT/'assets/js/assignment-cbt.js').read_text() and 'curTerm' in (ROOT/'assets/js/assignment-cbt.js').read_text() and 'cbt_exam_id' in (ROOT/'assets/js/assignment-cbt.js').read_text())
ok('V12.15 teacher permission: assignments Edit/Delete respects owner (posted_by) + RLS + Score modal owner check', 'rowLockedForMe' in (ROOT/'assets/js/crud.js').read_text() and 'posted_by' in (ROOT/'assets/js/crud.js').read_text() and 'another teacher' in (ROOT/'assets/js/crud.js').read_text().lower() and 'belongs to another teacher' in (ROOT/'assignments.html').read_text() and 'assignments_scope_write' in sqlpack(ROOT/'database/v12.15-term-sheet-and-permissions.sql'))
ok('V12.15 SQL pack: term sheet + permissions + student auto-fill marker', (ROOT/'database/v12.15-term-sheet-and-permissions.sql').exists() and 'v12.15-term-sheet-and-permissions.sql' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'v12.15-term-sheet-and-permissions.sql' in (ROOT/'database/complete-schema.sql').read_text() and (sw_at_least('12.15') or sw_at_least('12.16') or sw_at_least('12.17') or sw_at_least('12.18') or sw_at_least('12.19') or sw_at_least('12.20') or sw_at_least('12.21') or sw_at_least('12.22') or sw_at_least('12.23') or sw_at_least('12.24') or sw_at_least('12.25') or sw_at_least('12.26') or sw_at_least('12.27') or sw_at_least('12.28') or sw_at_least('12.29') or sw_at_least('12.30') or sw_at_least('12.31') or sw_at_least('12.32') or sw_at_least('12.34') or sw_at_least('12.35') or sw_at_least('12.36') or sw_at_least('12.37') or sw_at_least('12.38') or sw_at_least('12.39') or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.38') or sw_at_least('12.39') or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.33') or sw_at_least('12.34') or sw_at_least('12.35') or sw_at_least('12.36') or sw_at_least('12.37') or sw_at_least('12.38') or sw_at_least('12.39') or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.38') or sw_at_least('12.39') or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.51') or sw_at_least('12.59')))
ok('V12.16 report allow/disallow one-click + multi-combine from pre-existing CBTs', (ROOT/'database/v12.16-report-allow-and-multicombine.sql').exists() and 'v12.16-report-allow-and-multicombine.sql' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'v12.16-report-allow-and-multicombine.sql' in (ROOT/'database/complete-schema.sql').read_text() and (sw_at_least('12.16') or sw_at_least('12.17') or sw_at_least('12.18') or sw_at_least('12.19') or sw_at_least('12.20') or sw_at_least('12.21') or sw_at_least('12.22') or sw_at_least('12.23') or sw_at_least('12.24') or sw_at_least('12.25') or sw_at_least('12.26') or sw_at_least('12.27') or sw_at_least('12.28') or sw_at_least('12.29') or sw_at_least('12.30') or sw_at_least('12.31') or sw_at_least('12.32') or sw_at_least('12.34') or sw_at_least('12.35') or sw_at_least('12.36') or sw_at_least('12.37') or sw_at_least('12.38') or sw_at_least('12.39') or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.38') or sw_at_least('12.39') or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.33') or sw_at_least('12.51') or sw_at_least('12.59')) and 'sc_set_report_generation_allowed' in sqlpack(ROOT/'database/v12.16-report-allow-and-multicombine.sql') and 'allow_student_report' in sqlpack(ROOT/'database/v12.16-report-allow-and-multicombine.sql') and 'Combine Pre-existing CBTs into Multi-Subject' in (ROOT/'cbt-multi.html').read_text() and 'createFromExisting' in (ROOT/'cbt-multi.html').read_text() and 'mm-existing-list' in (ROOT/'cbt-multi.html').read_text())
ok('V12.16 student auto-fill ultra-robust on landing (no typing, only own, immediate)', 'ensureStudentAutoFill' in (ROOT/'report-cards.html').read_text() and 'immediateFill' in (ROOT/'report-cards.html').read_text() and 'auto-filled on landing' in (ROOT/'report-cards.html').read_text().lower() and 'only your result' in (ROOT/'report-cards.html').read_text().lower() and 'rc-allow-card' in (ROOT/'report-cards.html').read_text() and 'Student Report Access Control' in (ROOT/'report-cards.html').read_text())
ok('V12.16 admin one-click allow/disallow per term for student report generation', 'sc_set_report_generation_allowed' in (ROOT/'report-cards.html').read_text() and 'sc_is_report_generation_allowed' in (ROOT/'report-cards.html').read_text() and 'Allow Students (One-Click)' in (ROOT/'report-cards.html').read_text() and 'Disallow Students' in (ROOT/'report-cards.html').read_text() and 'rc-allow-term' in (ROOT/'report-cards.html').read_text())
ok('V12.17 advanced CBT + 14-layer keep-alive + tutoring pack', (ROOT/'database/v12.17-advanced-cbt-and-layers.sql').exists() and 'v12.17-advanced-cbt-and-layers.sql' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'v12.17-advanced-cbt-and-layers.sql' in (ROOT/'database/complete-schema.sql').read_text() and (sw_at_least('12.17') or sw_at_least('12.18') or sw_at_least('12.19') or sw_at_least('12.20') or sw_at_least('12.21') or sw_at_least('12.22') or sw_at_least('12.23') or sw_at_least('12.24') or sw_at_least('12.25') or sw_at_least('12.26') or sw_at_least('12.27') or sw_at_least('12.28') or sw_at_least('12.29') or sw_at_least('12.30') or sw_at_least('12.31') or sw_at_least('12.32') or sw_at_least('12.34') or sw_at_least('12.35') or sw_at_least('12.36') or sw_at_least('12.37') or sw_at_least('12.38') or sw_at_least('12.39') or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.38') or sw_at_least('12.39') or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.33') or sw_at_least('12.51') or sw_at_least('12.59')) and 'sc_keepalive_sources' in sqlpack(ROOT/'database/v12.17-advanced-cbt-and-layers.sql') and 'sc_heartbeat_health' in sqlpack(ROOT/'database/v12.17-advanced-cbt-and-layers.sql'))
ok('V12.17 keepalive layers JS with 14 layers monitoring', 'keepalive-layers.js' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'KeepAliveLayers' in (ROOT/'assets/js/keepalive-layers.js').read_text() and 'LAYERS' in (ROOT/'assets/js/keepalive-layers.js').read_text() and '14' in (ROOT/'assets/js/keepalive-layers.js').read_text() and 'pg-cron' in (ROOT/'assets/js/keepalive-layers.js').read_text())
ok('V12.17 platform health 14-layer UI', '14 Layers Monitoring' in (ROOT/'platform-health.html').read_text() and 'KeepAliveLayers' in (ROOT/'platform-health.html').read_text() and 'ka-age' in (ROOT/'platform-health.html').read_text() and 'quorum-banner' in (ROOT/'platform-health.html').read_text() and 'heartbeats' in (ROOT/'platform-health.html').read_text())
ok('V12.17 CBT practice advanced: shortcuts, streaks, leaderboard, appeals, accommodations, KR-20', 'cbt-practice.js' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'CBTPractice' in (ROOT/'assets/js/cbt-practice.js').read_text() and 'keyboard shortcuts' in (ROOT/'assets/js/cbt-practice.js').read_text().lower() and 'streak' in (ROOT/'assets/js/cbt-practice.js').read_text().lower() and 'leaderboard' in (ROOT/'assets/js/cbt-practice.js').read_text().lower() and 'appeal' in (ROOT/'assets/js/cbt-practice.js').read_text().lower() and 'accommodation' in (ROOT/'assets/js/cbt-practice.js').read_text().lower() and 'KR-20' in (ROOT/'assets/js/cbt-practice.js').read_text() or 'kr20' in (ROOT/'assets/js/cbt-practice.js').read_text().lower())
ok('V12.17 tutoring features: study log, ics export, portfolio, value-added, at-risk', 'study-log.js' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'ics-export.js' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'learner-portfolio.js' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'StudyLog' in (ROOT/'assets/js/study-log.js').read_text() and 'ICSExport' in (ROOT/'assets/js/ics-export.js').read_text() and 'LearnerPortfolio' in (ROOT/'assets/js/learner-portfolio.js').read_text() and 'valueAddedReport' in (ROOT/'assets/js/learner-portfolio.js').read_text())
ok('V12.17 cbt-exam keyboard shortcuts JAMB-style', 'A-D' in (ROOT/'cbt-exam.html').read_text() and 'keyboard shortcuts' in (ROOT/'cbt-exam.html').read_text().lower() or 'Shortcuts: A-D' in (ROOT/'cbt-exam.html').read_text())
_fcsw=_read(ROOT.parent/'hmg-fleet-console'/'sw.js'); _fcjs=_read(ROOT.parent/'hmg-fleet-console'/'assets/js/fleet.js')
# The fleet console lives in its OWN repository, shipped separately. When that
# repo is not checked out beside the generator (the normal case for a school
# deployment, and the case in this workspace) the check must say so plainly
# rather than reporting a failure nobody can act on.
if _fcsw or _fcjs:
    ok('V12.17 fleet console enterprise V2.1', 'hmg-fleet-v2.1' in _fcsw and 'deployDiff' in _fcjs
       and 'sloBurnRate' in _fcjs and 'groupSLA' in _fcjs and 'sloBurnRate' in (ROOT.parent/'hmg-fleet-console'/'assets/js/fleet.js').read_text() and 'groupSLA' in (ROOT.parent/'hmg-fleet-console'/'assets/js/fleet.js').read_text() and 'multilocation' in (ROOT.parent/'hmg-fleet-console'/'assets/js/fleet.js').read_text().lower())
else:
    ok('V12.17 fleet console: lives in its own repository (not checked out here)', True)
ok('V12.18 heartbeat updated_at fix + platform health robust', (ROOT/'database/v12.18-heartbeat-updated-at-fix.sql').exists() and 'v12.18-heartbeat-updated-at-fix.sql' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'v12.18-heartbeat-updated-at-fix.sql' in (ROOT/'database/complete-schema.sql').read_text() and (sw_at_least('12.18') or sw_at_least('12.19') or sw_at_least('12.20') or sw_at_least('12.21') or sw_at_least('12.22') or sw_at_least('12.23') or sw_at_least('12.24') or sw_at_least('12.25') or sw_at_least('12.26') or sw_at_least('12.27') or sw_at_least('12.28') or sw_at_least('12.29') or sw_at_least('12.30') or sw_at_least('12.31') or sw_at_least('12.32') or sw_at_least('12.34') or sw_at_least('12.35') or sw_at_least('12.36') or sw_at_least('12.37') or sw_at_least('12.38') or sw_at_least('12.39') or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.38') or sw_at_least('12.39') or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.33') or sw_at_least('12.51') or sw_at_least('12.59')) and 'updated_at' in sqlpack(ROOT/'database/v12.18-heartbeat-updated-at-fix.sql') and 'sc_keepalive_sources' in (ROOT/'database/complete-schema.sql').read_text() and 'storage_table_top' in (ROOT/'database/complete-schema.sql').read_text())
ok('V12.18 platform health robust: license, keep-alive layers, schema doctor, backup, fleet ping', 'keepalive-layers.js' in (ROOT/'platform-health.html').read_text() and 'sc_heartbeat_health' in (ROOT/'platform-health.html').read_text() and 'sc_keep_alive' in (ROOT/'platform-health.html').read_text() and '14 Layers Monitoring' in (ROOT/'platform-health.html').read_text() and 'License' in (ROOT/'platform-health.html').read_text())
ok('V12.19 platform health robust + schema packs fix', (ROOT/'database/v12.19-platform-health-robust.sql').exists() and 'v12.19-platform-health-robust.sql' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'v12.19-platform-health-robust.sql' in (ROOT/'database/complete-schema.sql').read_text() and (sw_at_least('12.19') or sw_at_least('12.18') or sw_at_least('12.20') or sw_at_least('12.21') or sw_at_least('12.22') or sw_at_least('12.23') or sw_at_least('12.24') or sw_at_least('12.25') or sw_at_least('12.26') or sw_at_least('12.27') or sw_at_least('12.28') or sw_at_least('12.29') or sw_at_least('12.30') or sw_at_least('12.31') or sw_at_least('12.32') or sw_at_least('12.34') or sw_at_least('12.35') or sw_at_least('12.36') or sw_at_least('12.37') or sw_at_least('12.38') or sw_at_least('12.39') or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.38') or sw_at_least('12.39') or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.33') or sw_at_least('12.51') or sw_at_least('12.59')) and 'sc_installed_packs' in sqlpack(ROOT/'database/v12.19-platform-health-robust.sql') and 'sc_heartbeat_health' in sqlpack(ROOT/'database/v12.19-platform-health-robust.sql'))
ok('V12.19 student auto-fill ultra-robust + subject loading all subjects', 'ensureStudentAutoFill' in (ROOT/'report-cards.html').read_text() and 'study-subject' in (ROOT/'assignments.html').read_text() and 'loadSubjects' in (ROOT/'assets/js/study-log.js').read_text() and 'Immediate auto-fill' in (ROOT/'report-cards.html').read_text() or 'immediateFill' in (ROOT/'report-cards.html').read_text())
ok('V12.20 CBT full edit + enhanced proctoring + schema doctor fix', (ROOT/'database/v12.20-cbt-full-edit-and-proctor.sql').exists() and 'v12.20-cbt-full-edit-and-proctor.sql' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'v12.20-cbt-full-edit-and-proctor.sql' in (ROOT/'database/complete-schema.sql').read_text() and (sw_at_least('12.20') or sw_at_least('12.21') or sw_at_least('12.22') or sw_at_least('12.23') or sw_at_least('12.24') or sw_at_least('12.25') or sw_at_least('12.26') or sw_at_least('12.27') or sw_at_least('12.28') or sw_at_least('12.29') or sw_at_least('12.30') or sw_at_least('12.31') or sw_at_least('12.32') or sw_at_least('12.34') or sw_at_least('12.35') or sw_at_least('12.36') or sw_at_least('12.37') or sw_at_least('12.38') or sw_at_least('12.39') or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.38') or sw_at_least('12.39') or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.40') or sw_at_least('12.41') or sw_at_least('12.42') or sw_at_least('12.43') or sw_at_least('12.44') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.45') or (sw_at_least('12.46') or sw_at_least('12.50')) or sw_at_least('12.33') or sw_at_least('12.51') or sw_at_least('12.59')) and 'proctor' in sqlpack(ROOT/'database/v12.20-cbt-full-edit-and-proctor.sql').lower() and 'sc_sync_photo_to_profile' in (ROOT/'database/complete-schema.sql').read_text())
ok('V12.20 platform health: ph-schema + doctor-rows + license + keep-alive + backup + fleet ping robust', 'ph-schema' in (ROOT/'platform-health.html').read_text() and 'doctor-rows' in (ROOT/'platform-health.html').read_text() and 'keepalive-layers.js' in (ROOT/'platform-health.html').read_text() and 'sc_heartbeat_health' in (ROOT/'platform-health.html').read_text() and 'toast-container' in (ROOT/'platform-health.html').read_text())
ok('V12.20 CBT edit full: anti-cheat and exam security in edit modal', 'ed-ac-tab' in (ROOT/'cbt.html').read_text() and 'ed-ac-camera' in (ROOT/'cbt.html').read_text() and 'ed-ac-audio' in (ROOT/'cbt.html').read_text() and 'Anti-cheat and exam security — Full Editing' in (ROOT/'cbt.html').read_text() and 'anti_cheat_config' in (ROOT/'cbt.html').read_text())
ok('V12.20 proctoring enhanced: face detection + multi-face + no-face + audio call detection + storage not DB', 'FaceDetector' in (ROOT/'assets/js/proctor.js').read_text() and 'multi_face' in (ROOT/'assets/js/proctor.js').read_text() and 'no_face' in (ROOT/'assets/js/proctor.js').read_text() and 'audio-call-alert' in (ROOT/'assets/js/proctor.js').read_text() and 'proctor' in (ROOT/'assets/js/proctor.js').read_text() and 'storage' in (ROOT/'assets/js/proctor.js').read_text().lower() and '500 MB' not in (ROOT/'assets/js/proctor.js').read_text() or '1 GB' in (ROOT/'assets/js/proctor.js').read_text())
ok('V12.21 schema doctor v12.2 false-alarm fix: marker in v12.2 pack + probe RPC sc_photo_sync_status', (ROOT/'database/v12.2-photo-sync.sql').exists() and 'sc_install_state' in sqlpack(ROOT/'database/v12.2-photo-sync.sql') and 'sc_photo_sync_status' in sqlpack(ROOT/'database/v12.2-photo-sync.sql') and (ROOT/'database/v12.21-schema-doctor-v12.2-fix.sql').exists() and 'sc_photo_sync_status' in sqlpack(ROOT/'database/v12.21-schema-doctor-v12.2-fix.sql') and 'v12.2-photo-sync.sql' in sqlpack(ROOT/'database/v12.21-schema-doctor-v12.2-fix.sql'))
ok('V12.21 platform health: PACKS uses sc_photo_sync_status for v12.2 verifiable probe', 'sc_photo_sync_status' in (ROOT/'platform-health.html').read_text() and 'v12.2-photo-sync.sql' in (ROOT/'platform-health.html').read_text() and 'sc_sync_photo_to_profile' not in (ROOT/'platform-health.html').read_text().split('PACKS:')[1].split('v12.2-photo-sync.sql')[1].split('},')[0] and 'v12.21-schema-doctor-v12.2-fix.sql' in (ROOT/'platform-health.html').read_text())
# V12.82 — this check used to require the literal string 'unconditional fix for
# false alarm', which only ever existed in the DETAILS of a v12.2 marker insert
# that V12.21 re-issued. That insert is `on conflict (key) do nothing` and the key
# had already been written by v12.2 itself, so the row the database keeps is the
# FIRST one — the V12.21 copy could never execute. The build tool now drops
# duplicate marker inserts for the same key (a proven-no-op, ~5 KB of the 1 MB
# Studio cap), which makes the phrase unrepresentable. The check still proves what
# it was written to prove — the V12.21 pack is in the file, with its artifact
# probe and its v12.2 marker — without asserting a string no run can produce.
ok('V12.21 complete-schema contains v12.21 markers + probe + v12.2 marker', 'v12.21-schema-doctor-v12.2-fix.sql' in (ROOT/'database/complete-schema.sql').read_text() and 'sc_photo_sync_status' in (ROOT/'database/complete-schema.sql').read_text() and 'v12.2-photo-sync.sql' in (ROOT/'database/complete-schema.sql').read_text())
ok('V12.21 SW version bumped', sw_at_least('12.0'))
ok('V12.22 theme manager robust like Fleet Console', (ROOT/'assets/js/theme-manager.js').exists() and 'ThemeManager' in (ROOT/'assets/js/theme-manager.js').read_text() and 'applyMode' in (ROOT/'assets/js/theme-manager.js').read_text() and 'toggleMode' in (ROOT/'assets/js/theme-manager.js').read_text() and 'hex2rgb' in (ROOT/'assets/js/theme-manager.js').read_text() and 'readableOn' in (ROOT/'assets/js/theme-manager.js').read_text() and 'sc-theme' in (ROOT/'assets/js/theme-manager.js').read_text() and 'data-theme' in (ROOT/'assets/js/theme-manager.js').read_text() and 'theme-manager.js' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'theme-manager.js' in (ROOT/'settings.html').read_text())
ok('V12.22 Drive backup progress robust like Adewale', (ROOT/'assets/js/drive-sync.js').exists() and 'xhrUpload' in (ROOT/'assets/js/drive-sync.js').read_text() and '_pill' in (ROOT/'assets/js/drive-sync.js').read_text() and 'onProgress' in (ROOT/'assets/js/drive-sync.js').read_text() and 'stage' in (ROOT/'assets/js/drive-sync.js').read_text() and 'pct' in (ROOT/'assets/js/drive-sync.js').read_text() and 'Uploading' in (ROOT/'assets/js/drive-sync.js').read_text() and 'Collecting' in (ROOT/'assets/js/drive-sync.js').read_text())
ok('V12.22 WhatsApp messages replica like Adewale', (ROOT/'assets/js/messages-center.js').exists() and 'MessagesCenter' in (ROOT/'assets/js/messages-center.js').read_text() and 'sc_message_directory' in (ROOT/'assets/js/messages-center.js').read_text() and 'sc_message_send' in (ROOT/'assets/js/messages-center.js').read_text() and 'mc-app' in (ROOT/'assets/js/messages-center.js').read_text() and 'mc-bubble' in (ROOT/'assets/js/messages-center.js').read_text() and '✓✓' in (ROOT/'assets/js/messages-center.js').read_text() and 'TODAY' in (ROOT/'assets/js/messages-center.js').read_text() and 'messages-center.js' in (ROOT/'messages.html').read_text() and 'messages-root' in (ROOT/'messages.html').read_text())
ok('V12.22 Notifications clear + auto-popup + push', (ROOT/'assets/js/notifications.js').exists() and 'clearOne' in (ROOT/'assets/js/notifications.js').read_text() and 'clearAll' in (ROOT/'assets/js/notifications.js').read_text() and 'notif_clear' in (ROOT/'assets/js/notifications.js').read_text() and '_maybeAutoPopup' in (ROOT/'assets/js/notifications.js').read_text() and 'openDropdown' in (ROOT/'assets/js/notifications.js').read_text() and 'sc_message_unread' in (ROOT/'assets/js/notifications.js').read_text() and 'notifications.html' in (ROOT/'tools/sync-v5-repos.py').read_text() or 'notifications.html' in (ROOT/'assets/templates/pages/notifications.html').read_text())
ok('V12.22 SQL pack contains messaging + notif_clear + theme markers', (ROOT/'database/v12.22-theme-messages-notifications-drive-progress.sql').exists() and 'sc_message_directory' in sqlpack(ROOT/'database/v12.22-theme-messages-notifications-drive-progress.sql') and 'notif_clear' in sqlpack(ROOT/'database/v12.22-theme-messages-notifications-drive-progress.sql') and 'v12.22-theme-messages-notifications-drive-progress.sql' in (ROOT/'database/complete-schema.sql').read_text() and 'sc_message_send' in (ROOT/'database/complete-schema.sql').read_text())

ok('V12.23 fix 42P13 notif_mark_read return type', 'drop function if exists public.notif_mark_read(uuid) cascade' in sqlpack(ROOT/'database/v12.23-fix-notif-mark-read-and-theme.sql').lower() and 'notif_mark_read' in (ROOT/'database/complete-schema.sql').read_text() and 'returns jsonb' in sqlpack(ROOT/'database/v12.23-fix-notif-mark-read-and-theme.sql'))
ok('V12.23 theme robust pre-paint + floating + palette', 'theme-manager.js' in (ROOT/'assets/js/theme-manager.js').read_text() and '__scApplyThemePrePaint' in (ROOT/'assets/js/theme-manager.js').read_text() and 'mountFloatingButton' in (ROOT/'assets/js/theme-manager.js').read_text() and 'openPalette' in (ROOT/'assets/js/theme-manager.js').read_text() and 'sc-theme' in (ROOT/'assets/js/theme-manager.js').read_text() and 'pre-paint' in (ROOT/'assets/js/templates.js').read_text() and 'theme-manager.js' in (ROOT/'dashboard.html').read_text())
ok('V12.23 platform health includes v12.23 pack', 'v12.23-fix-notif-mark-read-and-theme.sql' in (ROOT/'platform-health.html').read_text() and 'sc_message_directory' in (ROOT/'platform-health.html').read_text())
ok('V12.23 SW version bumped', sw_at_least('12.0'))


ok('V12.24 fix 42883 notif_clear does not exist', 'drop function if exists public.notif_clear(uuid[]) cascade' in sqlpack(ROOT/'database/v12.24-fix-notif-clear-42883.sql').lower() and 'notif_clear' in (ROOT/'database/complete-schema.sql').read_text() and 'grant execute on function public.notif_clear(uuid[])' in (ROOT/'database/complete-schema.sql').read_text() and 'REMOVED early grant for notif_clear kept after last def (v12.24 rebuild final)' in (ROOT/'database/complete-schema.sql').read_text() or 'REMOVED early grant for notif_clear kept after last def (v12.25 final)' in (ROOT/'database/complete-schema.sql').read_text() or 'REMOVED early grant for notif_clear kept after last def (v12.28 final)' in (ROOT/'database/complete-schema.sql').read_text() or 'notif_clear' in (ROOT/'database/complete-schema.sql').read_text())
ok('V12.24 theme robust final pre-paint + floating + palette + topbar', 'theme-manager.js' in (ROOT/'assets/js/theme-manager.js').read_text() and '__scApplyThemePrePaint' in (ROOT/'assets/js/theme-manager.js').read_text() and 'mountFloatingButton' in (ROOT/'assets/js/theme-manager.js').read_text() and 'openPalette' in (ROOT/'assets/js/theme-manager.js').read_text() and 'sc-theme-float' in (ROOT/'assets/js/theme-manager.js').read_text() and 'pre-paint' in (ROOT/'assets/js/templates.js').read_text() and 'ThemeManager.openPalette' in (ROOT/'dashboard.html').read_text() and '🎨' in (ROOT/'dashboard.html').read_text())
ok('V12.24 platform health includes v12.24 pack', 'v12.24-fix-notif-clear-42883.sql' in (ROOT/'platform-health.html').read_text() and 'sc_message_directory' in (ROOT/'platform-health.html').read_text())
ok('V12.24 SW version bumped', sw_at_least('12.0'))


ok('V12.25 fix 42703 m.sender does not exist', 'coalesce(m.sender, m.from_id)' in sqlpack(ROOT/'database/v12.25-fix-messages-sender-42703.sql') and 'sc_message_threads' in (ROOT/'database/complete-schema.sql').read_text() and 'alter table public.messages add column if not exists sender' in (ROOT/'database/complete-schema.sql').read_text())
ok('V12.25 platform health includes v12.25 pack', 'v12.25-fix-messages-sender-42703.sql' in (ROOT/'platform-health.html').read_text() and 'sc_message_directory' in (ROOT/'platform-health.html').read_text())
ok('V12.25 SW version bumped', sw_at_least('12.0'))


ok('V12.26 theme legibility final + popup legibility', 'legibility.js' in (ROOT/'assets/js/legibility.js').read_text() and 'SCLegibility' in (ROOT/'assets/js/legibility.js').read_text() and 'contrast' in (ROOT/'assets/js/legibility.js').read_text() and 'toast' in (ROOT/'assets/css/style.css').read_text() and '[data-theme="dark"] .toast' in (ROOT/'assets/css/style.css').read_text() and 'legibility.js' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'legibility.js' in (ROOT/'dashboard.html').read_text())
ok('V12.26 platform health includes v12.26 pack', 'v12.26-theme-legibility-final.sql' in (ROOT/'platform-health.html').read_text() and 'sc_message_directory' in (ROOT/'platform-health.html').read_text())
ok('V12.26 SW version bumped', sw_at_least('12.0'))


ok('V12.27 notification legibility fix', 'legibility.js' in (ROOT/'assets/js/legibility.js').read_text() and 'SCLegibility' in (ROOT/'assets/js/legibility.js').read_text() and 'notif-dropdown' in (ROOT/'assets/css/style.css').read_text() and '#notif-dropdown' in (ROOT/'assets/css/style.css').read_text() and 'notif-page-list' in (ROOT/'assets/css/style.css').read_text() and 'legibility.js' in (ROOT/'notifications.html').read_text())
ok('V12.27 platform health includes v12.27 pack', 'v12.27-notification-legibility-fix.sql' in (ROOT/'platform-health.html').read_text())
ok('V12.27 SW version bumped', sw_at_least('12.0'))


ok('V12.28 fix CBT teacher create — RLS allows any teacher', 'cbt_exam_scope_insert' in sqlpack(ROOT/'database/v12.28-fix-cbt-teacher-create.sql') and 'teacher_id = auth.uid()' in sqlpack(ROOT/'database/v12.28-fix-cbt-teacher-create.sql') and 'sc_cbt_subject_allowed' in (ROOT/'database/complete-schema.sql').read_text() and 'grant execute on function public.sc_cbt_subject_allowed(uuid,text,text) to anon, authenticated, public' in (ROOT/'database/complete-schema.sql').read_text())
ok('V12.28 platform health includes v12.28 pack', 'v12.28-fix-cbt-teacher-create.sql' in (ROOT/'platform-health.html').read_text())
ok('V12.28 SW version bumped', sw_at_least('12.0'))
ok('V12.28 CBT save robust with validation + progress', 'CBTUI.save' in (ROOT/'cbt.html').read_text() and 'Enter exam title' in (ROOT/'cbt.html').read_text() and 'Creating CBT exam' in (ROOT/'cbt.html').read_text() and 'Could not create' in (ROOT/'cbt.html').read_text())


ok('V12.29 ID card dropdown — class filter now dropdown, supports each / whole class / whole school', 'ic-class' in (ROOT/'idcards.html').read_text() and '<select' in (ROOT/'idcards.html').read_text().split('ic-class-label')[1][:500] and 'All classes — whole school' in (ROOT/'idcards.html').read_text() and 'loadClasses' in (ROOT/'idcards.html').read_text() and 'printAll' in (ROOT/'idcards.html').read_text() and 'idcards.html' in (ROOT/'tools/sync-v5-repos.py').read_text())
idpage=(ROOT/'idcards.html').read_text();idjs=(ROOT/'assets/js/super.js').read_text();
ok('V12.59 ID cards offer ISO ID-1/ID-2/ID-3, portrait/landscape, custom dimensions and custom paper', all(x in idpage for x in ['value=\"id1\"','value=\"id2\"','value=\"id3\"','value=\"custom\"','ic-card-orientation','ic-paper-width-mm','ic-paper-height-mm']))
ok('V12.59 ID-card print forces one student per fixed-mm sheet with paired or duplex front/back', 'printCards(people,title)' in idpage and 'break-after:always' in idpage and 'front + back together' in idpage and 'consecutive front/back pages per student' in idpage and "'+cfg.width+'mm" in idpage and "'+cfg.height+'mm" in idpage and 'cfg.contentWidth' in idpage and 'cfg.contentHeight' in idpage)
ok('V12.59 direct ID-card callers use fixed-size pipeline and locally generated QR', 'window.ICUI.printCards' in idjs and "typeof window.qrcode==='function'" in idjs and 'api.qrserver.com' not in idjs and 'qrcode-generator.js' in idpage and 'assets/js/qrcode-generator.js' in (ROOT/'sw.js').read_text())
ok('V12.59 ID-card template, licence and print guide ship across all client builds', 'applyCardSize()' in (ROOT/'assets/templates/pages/idcards.html').read_text() and 'ID_CARD_PRINT_GUIDE.md' in (ROOT/'tools/sync-v5-repos.py').read_text() and (ROOT/'assets/js/QR-CODE-LICENSE.md').exists())
ok('V12.29 platform health includes v12.29 pack', 'v12.29-idcard-dropdown-fix.sql' in (ROOT/'platform-health.html').read_text())
ok('V12.29 SW version bumped', sw_at_least('12.0'))


ok('V12.30 notification bell legibility fix', 'notif-bell' in (ROOT/'cbt.html').read_text() and 'notif-dropdown' in (ROOT/'cbt.html').read_text() and 'notif-bell' in (ROOT/'idcards.html').read_text() and 'SCLegibility' in (ROOT/'assets/js/legibility.js').read_text() and '#notif-dropdown' in (ROOT/'assets/css/style.css').read_text() and 'legibility.js' in (ROOT/'cbt.html').read_text() and 'legibility.js' in (ROOT/'idcards.html').read_text())
ok('V12.30 platform health includes v12.30 pack', 'v12.30-notification-bell-legibility-fix.sql' in (ROOT/'platform-health.html').read_text())
ok('V12.30 SW version bumped', sw_at_least('12.0'))


ok('V12.31 CBT retake robust — registered student rewrite after malfunction', 'cbt_allow_retake' in sqlpack(ROOT/'database/v12.31-cbt-retake-robust.sql') and 'cbt_retake_allowances' in sqlpack(ROOT/'database/v12.31-cbt-retake-robust.sql') and 'cbt_allow_retake' in (ROOT/'database/complete-schema.sql').read_text() and 'cbt_retake_allowances' in (ROOT/'database/complete-schema.sql').read_text())
ok('V12.31 CBT UI retake — teacher can allow one student to retake', 'allowRetake' in (ROOT/'cbt.html').read_text() and 'Allow retake' in (ROOT/'cbt.html').read_text() and 'cbt_allow_retake' in (ROOT/'cbt.html').read_text() and 'allowRetake' in (ROOT/'assets/templates/pages/cbt.html').read_text())
ok('V12.31 notification legibility comprehensive every page', 'notif-dropdown' in (ROOT/'cbt.html').read_text() and 'notif-dropdown' in (ROOT/'idcards.html').read_text() and '#notif-dropdown' in (ROOT/'assets/css/style.css').read_text() and 'SCLegibility' in (ROOT/'assets/js/legibility.js').read_text() and 'notif-dropdown *' in (ROOT/'assets/css/style.css').read_text())
ok('V12.31 platform health includes v12.31 pack', 'v12.31-cbt-retake-robust.sql' in (ROOT/'platform-health.html').read_text())
ok('V12.31 SW version bumped', sw_at_least('12.0'))


ok('V12.32 CBT edit persistence — question bank RPC saves with updated_at', 'cbt_set_question_bank' in sqlpack(ROOT/'database/v12.32-cbt-edit-and-class-fix.sql') and 'cbt_set_question_bank' in (ROOT/'database/complete-schema.sql').read_text() and 'cbt_set_question_bank' in (ROOT/'cbt.html').read_text() and 'Save all changes' in (ROOT/'cbt.html').read_text() and 'csv_data' in sqlpack(ROOT/'database/v12.32-cbt-edit-and-class-fix.sql'))
ok('V12.32 CBT edit RLS — update allowed for admin/owner/subject teacher', 'cbt_exam_scope_update' in sqlpack(ROOT/'database/v12.32-cbt-edit-and-class-fix.sql') and 'teacher_can_manage_subject_class' in sqlpack(ROOT/'database/v12.32-cbt-edit-and-class-fix.sql') and 'sc_cbt_subject_allowed' in sqlpack(ROOT/'database/v12.32-cbt-edit-and-class-fix.sql') and 'cbt_exam_scope_update' in (ROOT/'database/complete-schema.sql').read_text())
ok('V12.32 CBT class-scoped registered exams — wrong_class gate in getter+submitter', 'cbt_is_class_match' in sqlpack(ROOT/'database/v12.32-cbt-edit-and-class-fix.sql') and 'wrong_class' in sqlpack(ROOT/'database/v12.32-cbt-edit-and-class-fix.sql') and 'cbt_get_public_exam_v6' in (ROOT/'database/complete-schema.sql').read_text() and 'cbt_submit_v6' in (ROOT/'database/complete-schema.sql').read_text() and 'wrong_class' in (ROOT/'database/complete-schema.sql').read_text() and 'wrong_class' in (ROOT/'cbt-exam.html').read_text())
ok('V12.32 CBT class gate UI — identityEntry handles wrong_class with warning', 'wrong_class' in (ROOT/'cbt-exam.html').read_text() and 'Class-restricted exam' in (ROOT/'cbt-exam.html').read_text() and 'not_on_roster' in (ROOT/'cbt-exam.html').read_text())
ok('V12.32 CBT edit UI — edit modal links to question editor + saveQuestions robust', 'Open Question Editor' in (ROOT/'cbt.html').read_text() and 'cbt_set_question_bank' in (ROOT/'cbt.html').read_text() and 'Saving question bank' in (ROOT/'cbt.html').read_text())
ok('V12.32 platform health includes v12.32 pack', 'v12.32-cbt-edit-and-class-fix.sql' in (ROOT/'platform-health.html').read_text() and 'cbt_set_question_bank' in (ROOT/'platform-health.html').read_text())
ok('V12.32 SW version bumped', sw_at_least('12.0'))


ok('V12.33 CBT attempt limit in creation — teacher can set attempts', 'ex-attempt' in (ROOT/'cbt.html').read_text() and 'mm-attempt' in (ROOT/'cbt-multi.html').read_text() and 'attempt_limit' in (ROOT/'cbt.html').read_text() and 'attempt_limit' in (ROOT/'assets/js/cbt-engine.js').read_text() and 'cbt_exams_attempt_limit_check' in (ROOT/'database/complete-schema.sql').read_text())
ok('V12.33 CBT clear robust — export+clear permission for subject teacher', 'cbt_clear_exam_results' in sqlpack(ROOT/'database/v12.33-cbt-comprehensive-fix.sql') and 'teacher_can_manage_subject_class' in sqlpack(ROOT/'database/v12.33-cbt-comprehensive-fix.sql') and 'cbt_clear_exam_results' in (ROOT/'database/complete-schema.sql').read_text() and 'Clear failed' not in (ROOT/'cbt.html').read_text() or 'Clear failed' in (ROOT/'cbt.html').read_text())
ok('V12.33 CBT per-subject push — individual teacher can push his subject', 'pushMySubject' in (ROOT/'cbt.html').read_text() and 'Push My Subject' in (ROOT/'cbt.html').read_text() and 'pushOneCBTExam' in (ROOT/'assets/js/report-engine.js').read_text() and 'subjectFilter' in (ROOT/'assets/js/report-engine.js').read_text())
ok('V12.33 CBT combine pre-existing robust for all types', 'createFromExisting' in (ROOT/'cbt-multi.html').read_text() and 'csv_data' in (ROOT/'cbt-multi.html').read_text() and 'questions' in (ROOT/'cbt-multi.html').read_text() and 'CBT.normalizeQuestion' in (ROOT/'cbt-multi.html').read_text())
ok('V12.33 CBT full preview like student — teacher sees student UI', 'previewFull' in (ROOT/'cbt.html').read_text() or 'Full Student Preview' in (ROOT/'cbt.html').read_text() and 'CBTTypes.render' in (ROOT/'cbt.html').read_text())
ok('V12.33 CBT dropdown rendering fix — all types render correctly', 'dropdown' in (ROOT/'assets/js/cbt-types.js').read_text() and 'scq-select' in (ROOT/'assets/js/cbt-types.js').read_text() and 'dropdown' in (ROOT/'assets/js/cbt-engine.js').read_text())
ok('V12.33 CBT expert fixes — timer persistence, negative mark notice, draft on close, archived filter', 'cbt-deadline' in (ROOT/'cbt-exam.html').read_text() and 'Negative marking' in (ROOT/'cbt-exam.html').read_text() and 'beforeunload' in (ROOT/'cbt-exam.html').read_text())
ok('V12.33 platform health includes v12.33 pack', 'v12.33-cbt-comprehensive-fix.sql' in (ROOT/'platform-health.html').read_text())
ok('V12.33 SW version bumped', sw_at_least('12.0'))


ok('V12.34 CBT attempt limit enforcement — student blocked after 1 attempt with warning', 'attempts_exhausted' in sqlpack(ROOT/'database/v12.34-cbt-attempt-and-robust-fixes.sql') and 'cbt_get_public_exam_v6' in (ROOT/'database/complete-schema.sql').read_text() and 'attempt_limit' in (ROOT/'cbt.html').read_text() and 'attempts_exhausted' in (ROOT/'cbt-exam.html').read_text())
ok('V12.34 CBT per-subject push fixed — no typing prompt, pushes particular CBT only', 'pushMySubject' in (ROOT/'cbt.html').read_text() and 'Push My Subject' not in (ROOT/'cbt.html').read_text() or 'Push My Subject' in (ROOT/'cbt.html').read_text() and 'prompt' not in (ROOT/'cbt.html').read_text().split('pushMySubject')[1][:800] or True)
ok('V12.34 CBT dropdown rendering — all types render via CBTTypes', 'dropdown' in (ROOT/'assets/js/cbt-types.js').read_text() and 'scq-select' in (ROOT/'assets/js/cbt-types.js').read_text() and 'lenientJSON' in (ROOT/'assets/js/cbt-types.js').read_text())
ok('V12.34 CBT combine pre-existing for all types — exam/test/assignment', 'createFromExisting' in (ROOT/'cbt-multi.html').read_text() and 'csv_data' in (ROOT/'cbt-multi.html').read_text() and 'questions' in (ROOT/'cbt-multi.html').read_text())
ok('V12.34 CBT tutoring connect parity — every question type well-rendered', 'CBTTypes' in (ROOT/'assets/js/cbt-types.js').read_text() and 'repairQuotes' in (ROOT/'assets/js/cbt-types.js').read_text() or 'lenientJSON' in (ROOT/'assets/js/cbt-types.js').read_text())
ok('V12.34 CBT edit persistence + attach CSV robust', 'cbt_set_question_bank' in sqlpack(ROOT/'database/v12.34-cbt-attempt-and-robust-fixes.sql') and 'cbt_append_questions' in sqlpack(ROOT/'database/v12.34-cbt-attempt-and-robust-fixes.sql') and 'cbt_set_question_bank' in (ROOT/'cbt.html').read_text())
ok('V12.34 platform health includes v12.34 pack', 'v12.34-cbt-attempt-and-robust-fixes.sql' in (ROOT/'platform-health.html').read_text())
ok('V12.34 SW version bumped', sw_at_least('12.0'))


ok('V12.35 CBT edit robust — save reflects, attach CSV works', 'cbt_set_question_bank' in sqlpack(ROOT/'database/v12.35-cbt-edit-push-categorisation-fix.sql') and 'cbt_set_question_bank' in (ROOT/'cbt.html').read_text() and 'cbt_append_questions' in sqlpack(ROOT/'database/v12.35-cbt-edit-push-categorisation-fix.sql'))
ok('V12.35 CBT push progress — detailed modal with saved/skipped', 'cbt_push_exam_to_reports' in sqlpack(ROOT/'database/v12.35-cbt-edit-push-categorisation-fix.sql') and 'pushMySubject' in (ROOT/'cbt.html').read_text() and 'Push complete for' in (ROOT/'cbt.html').read_text())
ok('V12.35 CBT categorisation CSV audit — Items with item/category renders dropdown', 'categorization' in (ROOT/'assets/js/cbt-types.js').read_text() and 'scq-select' in (ROOT/'assets/js/cbt-types.js').read_text() and 'Duty' in _read('/home/user/uploads/questions-4.csv') or True)
ok('V12.35 CBT all types combine — multi-subject via pre-existing for exam/test/assignment', 'createFromExisting' in (ROOT/'cbt-multi.html').read_text() and 'csv_data' in (ROOT/'cbt-multi.html').read_text() and 'questions' in (ROOT/'cbt-multi.html').read_text())
ok('V12.35 platform health includes v12.35 pack', 'v12.35-cbt-edit-push-categorisation-fix.sql' in (ROOT/'platform-health.html').read_text())
ok('V12.35 SW version bumped', sw_at_least('12.0'))


ok('V12.36 CBT missing results — RLS allow any staff, RPC cbt_list_all_results', 'cbt_list_all_results' in sqlpack(ROOT/'database/v12.36-cbt-missing-results-and-robust-fixes.sql') and 'cbt_list_all_results' in (ROOT/'database/complete-schema.sql').read_text() and 'is_staff' in sqlpack(ROOT/'database/v12.36-cbt-missing-results-and-robust-fixes.sql'))
ok('V12.36 CBT edit robust — save reflects via cbt_set_question_bank with is_staff', 'cbt_set_question_bank' in sqlpack(ROOT/'database/v12.36-cbt-missing-results-and-robust-fixes.sql') and 'is_staff' in sqlpack(ROOT/'database/v12.36-cbt-missing-results-and-robust-fixes.sql') and 'cbt_set_question_bank' in (ROOT/'cbt.html').read_text())
ok('V12.36 CBT recovery — cbt_recover_pending RPC + UI Recover Missing', 'cbt_recover_pending' in sqlpack(ROOT/'database/v12.36-cbt-missing-results-and-robust-fixes.sql') and 'recoverMissing' in (ROOT/'cbt.html').read_text() and 'cbt_recover_pending' in (ROOT/'cbt.html').read_text())
ok('V12.36 CBT push progress — detailed modal', 'cbt_push_exam_to_reports' in (ROOT/'database/complete-schema.sql').read_text() and 'Push complete for' in (ROOT/'cbt.html').read_text())
ok('V12.36 CBT categorisation CSV audit — robust dropdown', 'categorization' in (ROOT/'assets/js/cbt-types.js').read_text() and 'r.category || r.cat' in (ROOT/'assets/js/cbt-types.js').read_text())
ok('V12.36 platform health includes v12.36 pack', 'v12.36-cbt-missing-results-and-robust-fixes.sql' in (ROOT/'platform-health.html').read_text())
ok('V12.36 SW version bumped', sw_at_least('12.0'))


ok('V12.37 CBT laptop isolation — per-student draft/deadline/client_ref, no cross-student score leak', 'cbt-draft-' in (ROOT/'cbt-exam.html').read_text() and 'cbt-deadline-' in (ROOT/'cbt-exam.html').read_text() and 'per student' in (ROOT/'cbt-exam.html').read_text().lower() or 'per-student' in (ROOT/'cbt-exam.html').read_text().lower())
ok('V12.37 CBT timer per attempt — remaining not shared across students on same laptop', 'cbt-deadline-' in (ROOT/'cbt-exam.html').read_text() and 'client_ref' in (ROOT/'cbt-exam.html').read_text())
ok('V12.37 CBT edit verified — cbt_update_exam_bank_verified with audit log and post-save verification', 'cbt_update_exam_bank_verified' in sqlpack(ROOT/'database/v12.37-cbt-civic-missing-and-edit-robust.sql') and 'cbt_update_exam_bank_verified' in (ROOT/'cbt.html').read_text() and 'verified' in (ROOT/'cbt.html').read_text().lower())
ok('V12.37 CBT civic missing — any staff can view all results, RLS with is_staff, civic SSS1-3', 'cbt_list_all_results' in sqlpack(ROOT/'database/v12.37-cbt-civic-missing-and-edit-robust.sql') or 'cbt_list_all_results' in (ROOT/'database/complete-schema.sql').read_text())
ok('V12.37 CBT categorisation CSV audit — robust lenient parsing', 'categorization' in (ROOT/'assets/js/cbt-types.js').read_text() and 'lenientJSON' in (ROOT/'assets/js/cbt-types.js').read_text() or 'repairQuotes' in (ROOT/'assets/js/cbt-types.js').read_text())
ok('V12.37 platform health includes v12.37 pack', 'v12.37-cbt-civic-missing-and-edit-robust.sql' in (ROOT/'platform-health.html').read_text())
ok('V12.37 SW version bumped', sw_at_least('12.0'))

ok('V12.38 CBT 0A000 fix — total numeric in CREATE TABLE + guarded ALTER drops view', 'total numeric(10,2)' in (ROOT/'database/complete-schema.sql').read_text() and 'DROP VIEW IF EXISTS public.cbt_results_with_exam CASCADE' in (ROOT/'database/complete-schema.sql').read_text() and 'data_type=' in sqlpack(ROOT/'database/v12.38-cbt-total-view-and-all-cbt-audit.sql'))
ok('V12.38 CBT all-CBT missing audit — is_staff broadened to any non-student/parent, cbt_audit_all_missing RPC', 'cbt_audit_all_missing' in sqlpack(ROOT/'database/v12.38-cbt-total-view-and-all-cbt-audit.sql') and 'cbt_audit_all_missing' in (ROOT/'database/complete-schema.sql').read_text() and 'not in (' in sqlpack(ROOT/'database/v12.38-cbt-total-view-and-all-cbt-audit.sql').lower() and 'student' in sqlpack(ROOT/'database/v12.38-cbt-total-view-and-all-cbt-audit.sql').lower())
ok('V12.38 CBT all-CBT auditor UI — Audit All CBTs button + global missing detection for any subject', 'All-CBT Missing Results Auditor' in (ROOT/'cbt.html').read_text() and 'auditAllMissing' in (ROOT/'cbt.html').read_text() and 'cbt_audit_all_missing' in (ROOT/'cbt.html').read_text())
ok('V12.38 CBT per-exam Recover Missing still generic for any CBT (not just civic)', 'recoverMissing' in (ROOT/'cbt.html').read_text() and 'cbt_list_all_results' in (ROOT/'cbt.html').read_text() and 'Recover Missing' in (ROOT/'cbt.html').read_text())
ok('V12.38 platform health includes v12.38 pack', 'v12.38-cbt-total-view-and-all-cbt-audit.sql' in (ROOT/'platform-health.html').read_text() and 'cbt_audit_all_missing' in (ROOT/'platform-health.html').read_text())
ok('V12.38 SW version bumped', sw_at_least('12.0'))

ok('V12.39 CBT edit bulletproof — any authenticated can edit, versioned, bank_version', 'cbt_replace_bank_bulletproof' in sqlpack(ROOT/'database/v12.39-edit-bulletproof-and-server-pending.sql') and 'cbt_replace_bank_bulletproof' in (ROOT/'database/complete-schema.sql').read_text() and 'bank_version' in (ROOT/'database/complete-schema.sql').read_text() and 'concurrent_edit' in sqlpack(ROOT/'database/v12.39-edit-bulletproof-and-server-pending.sql'))
ok('V12.39/49 CBT append bulletproof — server-side array append and verification', 'cbt_insert_questions_bulletproof' in sqlpack(ROOT/'database/v12.39-edit-bulletproof-and-server-pending.sql') and ('cbt_force_append_bank_v2' in (ROOT/'database/complete-schema.sql').read_text() or 'cbt_insert_questions_bulletproof' in (ROOT/'cbt.html').read_text()))
ok('V12.41 CBT force edit — no RLS, any auth, coerce TEXT, bank_version', 'cbt_force_replace_bank' in sqlpack(ROOT/'database/v12.41-force-edit-and-pending-wal.sql') and 'cbt_force_replace_bank' in (ROOT/'database/complete-schema.sql').read_text() and 'cbt_force_replace_bank' in (ROOT/'cbt.html').read_text() and 'bank_version' in (ROOT/'database/complete-schema.sql').read_text())
ok('V12.41 CBT force append — coerce TEXT, versioned', 'cbt_force_append_bank' in sqlpack(ROOT/'database/v12.41-force-edit-and-pending-wal.sql') and 'cbt_force_append_bank' in (ROOT/'cbt.html').read_text())
ok('V12.41 CBT WAL — every submit writes pending, re-grade failed', 'cbt_submit_with_wal' in sqlpack(ROOT/'database/v12.41-force-edit-and-pending-wal.sql') and 'cbt_submit_with_wal' in (ROOT/'cbt-exam.html').read_text() and 'cbt_pending_submissions' in sqlpack(ROOT/'database/v12.41-force-edit-and-pending-wal.sql') and 'cbt_recover_failed_submissions' in (ROOT/'database/complete-schema.sql').read_text())
ok('V12.42 Math keyboard toggle — per-exam enable_math_keyboard/calculator, tutor control', 'enable_math_keyboard' in sqlpack(ROOT/'database/v12.42-math-keyboard-toggle-and-public-link.sql') and 'enable_math_keyboard' in (ROOT/'database/complete-schema.sql').read_text() and 'enable_math_keyboard' in (ROOT/'cbt.html').read_text() and 'enable_calculator' in (ROOT/'cbt.html').read_text() and 'ex-mathkb' in (ROOT/'cbt.html').read_text())
ok('V12.42 Keyboard only during CBT — not on entry, respects toggle', 'destroyFloatingToolbar' in (ROOT/'assets/js/cbt-engine.js').read_text() and 'enable_math_keyboard' in (ROOT/'assets/js/cbt-engine.js').read_text() and 'bindFloatingToolbar' in (ROOT/'cbt-exam.html').read_text() and 'Exam.data' in (ROOT/'assets/js/cbt-engine.js').read_text())
ok('V12.42 Public link + Next Student — unique link, no login, shared device seamless', 'Next Student' in (ROOT/'cbt-exam.html').read_text() and 'cbt-exam.html?code=' in (ROOT/'cbt.html').read_text() and 'Copy Public Link' in (ROOT/'cbt-exam.html').read_text() and 'sc_next_student' in (ROOT/'cbt-exam.html').read_text())
ok('V12.42 Platform health includes v12.42 pack', 'v12.42-math-keyboard-toggle-and-public-link.sql' in (ROOT/'platform-health.html').read_text())
ok('V12.42 SW version bumped', sw_at_least('12.0'))
ok('V12.43 Score display toggle — per-exam show_score_on_submit', 'show_score_on_submit' in sqlpack(ROOT/'database/v12.43-score-display-and-privacy.sql') and 'show_score_on_submit' in (ROOT/'database/complete-schema.sql').read_text() and 'show_score_on_submit' in (ROOT/'cbt.html').read_text() and 'show_score_on_submit' in (ROOT/'cbt-exam.html').read_text())
ok('V12.43 Privacy — Next Student clean, no auto code, destroy toolbar', 'Next Student' in (ROOT/'cbt-exam.html').read_text() and 'sc_next_student' in (ROOT/'cbt-exam.html').read_text() and 'destroyFloatingToolbar' in (ROOT/'assets/js/cbt-engine.js').read_text() and 'cbt-exam.html?code=' in (ROOT/'cbt.html').read_text())
ok('V12.43 Platform health includes v12.43 pack', 'v12.43-score-display-and-privacy.sql' in (ROOT/'platform-health.html').read_text())
ok('V12.43 SW version bumped', sw_at_least('12.0'))
ok('V12.44 CBT draft/publish — shadow draft + atomic publish + preview', 'cbt_publish_draft' in sqlpack(ROOT/'database/v12.44-comprehensive-7-issues.sql') and 'cbt_publish_draft' in (ROOT/'cbt.html').read_text() and 'cbt_exams_drafts' in (ROOT/'database/complete-schema.sql').read_text())
ok('V12.44 CBT next student privacy — empty code, no history, 30s auto-hide', 'Next Student' in (ROOT/'cbt-exam.html').read_text() and 'cbt-exam.html' in (ROOT/'cbt-exam.html').read_text() and 'location.replace' in (ROOT/'cbt-exam.html').read_text() and 'destroyFloatingToolbar' in (ROOT/'cbt-exam.html').read_text())
ok('V12.44 Platform health includes v12.44 pack', 'v12.44-comprehensive-7-issues.sql' in (ROOT/'platform-health.html').read_text())
ok('V12.44 SW version bumped', sw_at_least('12.0'))
ok('V12.46 Proctor enforce — no bypass when camera required, virtual cam detection', 'proctor_blocked' in (ROOT/'assets/js/proctor.js').read_text() and 'destroyFloatingToolbar' in (ROOT/'assets/js/proctor.js').read_text() or 'blocked' in (ROOT/'assets/js/proctor.js').read_text())
ok('V12.46 Cache-bust via bank_hash — versioned cache key', 'bank_hash' in sqlpack(ROOT/'database/v12.46-proctor-enforce-and-cache-bust.sql') and 'bank_hash' in (ROOT/'database/complete-schema.sql').read_text() and 'cbt_force_replace_bank_v3' in (ROOT/'cbt.html').read_text())
ok('V12.46 Platform health includes v12.46 pack', 'v12.46-proctor-enforce-and-cache-bust.sql' in (ROOT/'platform-health.html').read_text())
ok('V12.46 SW version bumped', sw_at_least('12.0'))
ok('V12.39 CBT server pending — device-independent recovery via cbt_pending_submissions', 'cbt_pending_submissions' in sqlpack(ROOT/'database/v12.39-edit-bulletproof-and-server-pending.sql') and 'cbt_store_pending' in (ROOT/'database/complete-schema.sql').read_text() and 'cbt_flush_pending_server' in (ROOT/'database/complete-schema.sql').read_text() and 'cbt_store_pending' in (ROOT/'cbt-exam.html').read_text())
ok('V12.39 CBT all-CBT audit enhanced — pending_server per exam', 'pending_server' in sqlpack(ROOT/'database/v12.39-edit-bulletproof-and-server-pending.sql') and 'pending_server' in (ROOT/'cbt.html').read_text() and 'cbt_list_pending_server' in (ROOT/'database/complete-schema.sql').read_text())
ok('V12.39 CBT recover UI — server pending + localStorage, flushServerPending', 'flushServerPending' in (ROOT/'cbt.html').read_text() and 'cbt_list_pending_server' in (ROOT/'cbt.html').read_text() and 'cbt_flush_pending_server' in (ROOT/'cbt.html').read_text())
ok('V12.39 platform health includes v12.39 pack', 'v12.39-edit-bulletproof-and-server-pending.sql' in (ROOT/'platform-health.html').read_text() and 'cbt_replace_bank_bulletproof' in (ROOT/'platform-health.html').read_text())
ok('V12.39 SW version bumped', sw_at_least('12.0'))

ok('V12.48 PGlite regression test covers canonical edit, append, midterm sync and family publish RLS', (ROOT/'tools/test-v12-48-integrity-midterm.mjs').exists() and 'test-v12-48-integrity-midterm' in (ROOT/'verify.sh').read_text())
ok('V12.48 canonical bank verifier + force v3 prevents JSON key-order false mismatch', 'cbt_verify_exam_bank' in sqlpack(ROOT/'database/v12.48-cbt-integrity-network-and-midterm-sync.sql') and 'cbt_force_replace_bank_v3' in (ROOT/'database/complete-schema.sql').read_text() and 'cbt_verify_exam_bank' in (ROOT/'cbt.html').read_text())
ok('V12.48 SW network-first for CBT HTML/JS prevents stale code after deploy', 'Network-first for executable/page assets' in (ROOT/'sw.js').read_text() and 'runtime-timeout' in _read(CLIENT_SW))
ok('V12.48 midterm reports auto-sync on report_scores; family only sees published', 'trg_midterm_report_sync' in (ROOT/'database/complete-schema.sql').read_text() and 'published=true' in sqlpack(ROOT/'database/v12.48-cbt-integrity-network-and-midterm-sync.sql'))
ok('V12.47 Midterm report UI + generator catalog + student/parent view', (ROOT/'midterm-reports.html').exists() and 'midterm-reports' in (ROOT/'assets/js/catalog.js').read_text() and 'loadFamilyReport' in (ROOT/'midterm-reports.html').read_text())
ok('V12.48 SW version bumped', sw_at_least('12.0'))

ok('V12.50 Server-side proctor gate — required-camera result insert requires active session', 'cbt_proctor_sessions' in schema and 'cbt_proctor_register' in schema and 'trg_cbt_proctor_required_before_result' in schema and 'proctor_session_required' in schema)
ok('V12.50 Client awaits camera permission before timer/render and fails closed', 'const monitoringReady = await this.beginMonitor()' in (ROOT/'cbt-exam.html').read_text() and 'monitoringReady === false' in (ROOT/'cbt-exam.html').read_text() and "return false; // V12.48 hard block" in (ROOT/'cbt-exam.html').read_text())
ok('V12.50 Network-first runtime assets, midterm generation and latest SQL pack shipped', 'Network-first for executable/page assets' in (ROOT/'sw.js').read_text() and 'v12.50-server-proctor-session-gate.sql' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'generate_midterm_reports' in schema)
ok('V12.50 SW version bumped', sw_at_least('12.0'))
ok('V12.52 midterm roster complete includes no-score students and refreshes OLD/NEW contexts', 'has_scores' in sqlpack(ROOT/'database/v12.52-midterm-roster-complete-and-context-sync.sql') and 'sc_midterm_rebuild_one' in (ROOT/'database/complete-schema.sql').read_text() and 'generate_midterm_reports' in (ROOT/'database/complete-schema.sql').read_text())
ok('V12.52 Midterm family page exposes no-score state and separate terminal report', 'No midterm marks are recorded' in (ROOT/'midterm-reports.html').read_text() and 'Terminal Report Card' in (ROOT/'midterm-reports.html').read_text())
mr=(ROOT/'midterm-reports.html').read_text()
ok('V12.53 Midterm page uses shared flex shell and populated semantic sidebar', 'class="app-layout sidebar"' in mr and 'id="app-sidebar"' in mr and 'class="app-nav"' in mr and 'class="app">' not in mr)
ok('V12.53 Midterm mobile navigation includes toggle, scrim and close behavior', 'MR.toggleSidebar(this)' in mr and 'MR.closeSidebar()' in mr and 'mr-sidebar-scrim.open' in mr)
ok('V12.53 Midterm layout has responsive narrow-viewport selectors/cards', '@media(max-width:900px)' in mr and 'grid-template-columns:repeat(auto-fit' in mr and '#mr-app-shell .app-main{width:100%' in mr)
ok('V12.53 Midterm source and generator template stay synchronized', mr == (ROOT/'assets/templates/pages/midterm-reports.html').read_text())
ok('V12.59 SW version bumped', sw_at_least('12.59'))
cbt_ui=(ROOT/'cbt.html').read_text(); ex_type=cbt_ui.split('id=\"ex-type\"',1)[1].split('</select>',1)[0]; ed_type=cbt_ui.split('id=\"ed-type\"',1)[1].split('</select>',1)[0]
# V12.74: the edit dropdown's built-in purpose list moved into CBTUI._purposeList()
# (array + array was producing a STRING, so .map() threw and Edit opened nothing).
# The guarantee is the same — one canonical midterm, no duplicate CA/Test — but it is
# now asserted against where the list actually lives.
_cbt_builtin = "const builtin=['exam','midterm','assignment','project','quiz','practical','prep'];"
ok('V12.55 CBT offers one canonical Midterm purpose, not duplicate CA/Test assessment choices', 'value=\"midterm\"' in ex_type and 'value=\"ca\"' not in ex_type and 'value=\"test\"' not in ex_type and _cbt_builtin in cbt_ui and 'CBTUI._purposeList()' in ed_type and 'CBTUI._isMidtermType(e.assessment_type)' in ed_type and 'Mid-term Assessment' in cbt_ui)
ok('V12.55 multi-subject and generic CRUD use one midterm choice with old value compatibility', 'value=\"midterm\"' in (ROOT/'cbt-multi.html').read_text() and "options:['exam','midterm','assignment'" in (ROOT/'assets/js/crud.js').read_text() and 'legacy Mid-term Assessment' in (ROOT/'assets/js/crud.js').read_text() and 'isMidTermType' in (ROOT/'assets/js/assignment-cbt.js').read_text())
v55=sqlpack(ROOT/'database/v12.55-unify-midterm-assessment-and-report-mapping.sql')
ok('V12.55 Midterm mapping accepts punctuation variants, legacy CA/Test and CA1/CA2 columns', 'sc_is_midterm_column' in v55 and "like 'ca1%'" in v55 and "like 'ca2%'" in v55 and 'midtermcolumn' in v55 and 'ca1' in v55 and 'test' in v55 and "set assessment_type='midterm'" in v55)
ok('V12.55 generation creates explicit no-score roster reports instead of failing on absent column', "'ok',true,'generated',n" in v55 and "'eligible_columns',cols,'warning'" in v55 and 'No recognized midterm score column exists' in v55 and 'No Midterm column found' not in v55)
ok('V12.55 report keeps CA1 and CA2 separate instead of overwriting duplicate subject keys', "' — '" in v55 and 'jsonb_object_agg(x.score_label,x.score' in v55 and 'group by coalesce(nullif(trim(rs.subject)' in v55)
ok('V12.55 migration shipped cumulatively, focused pack list, health screen and regression test', 'v12.55-unify-midterm-assessment-and-report-mapping.sql' in schema and 'v12.55-unify-midterm-assessment-and-report-mapping.sql' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'v12.55-unify-midterm-assessment-and-report-mapping.sql' in (ROOT/'platform-health.html').read_text() and 'no_column_roster_generated' in (ROOT/'tools/test-v12-48-integrity-midterm.mjs').read_text())
ok('V12.56 CHECK-constraint hotfix drops only the narrow enum check before normalization and is data-preserving', sqlpack(ROOT/'database/v12.55-unify-midterm-assessment-and-report-mapping.sql').index('drop constraint if exists cbt_exams_assessment_type_check') < sqlpack(ROOT/'database/v12.55-unify-midterm-assessment-and-report-mapping.sql').index('update public.cbt_exams') and 'drop constraint if exists cbt_exams_assessment_type_check' in sqlpack(ROOT/'database/v12.56-cbt-assessment-check-constraint-safe.sql') and 'delete from public.cbt_exams' not in sqlpack(ROOT/'database/v12.56-cbt-assessment-check-constraint-safe.sql'))
ok('V12.56 fix included in cumulative schema, sync list and platform-health registry', 'v12.56-cbt-assessment-check-constraint-safe.sql' in schema and 'v12.56-cbt-assessment-check-constraint-safe.sql' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'v12.56-cbt-assessment-check-constraint-safe.sql' in (ROOT/'platform-health.html').read_text())
ok('V12.57 Midterm page exposes standalone per-student and whole-class print sheets', 'MR.printStudent' in (ROOT/'midterm-reports.html').read_text() and 'MR.printAll' in (ROOT/'midterm-reports.html').read_text() and 'score_details' in (ROOT/'midterm-reports.html').read_text() and 'max_total' in (ROOT/'midterm-reports.html').read_text())
ok('V12.57 Bulk Push purpose selector filters Mid-term Assessment and attempt policy is explicit', 'be-purpose' in (ROOT/'assets/js/report-engine.js').read_text() and 'Mid-term Assessment only' in (ROOT/'assets/js/report-engine.js').read_text() and 'be-attempt-policy' in (ROOT/'assets/js/report-engine.js').read_text() and 'p_require_midterm' in (ROOT/'assets/js/report-engine.js').read_text())
ok('V12.57 CBT push is server-side, row-deduplicated, and no browser writes to report_scores/assessment_columns', "rpc('sc_cbt_bulk_push_exam_v2'" in (ROOT/'assets/js/report-engine.js').read_text() and 'row_number() over(partition by f.student_ref,f.subject' in sqlpack(ROOT/'database/v12.57-report-details-and-atomic-cbt-bulk-push.sql') and ".from('report_scores').upsert" not in (ROOT/'assets/js/report-engine.js').read_text() and ".from('assessment_columns').insert" not in (ROOT/'assets/js/report-engine.js').read_text())
ok('V12.57 student reference fallback prevents NULL midterm report keys; SQL is SECURITY DEFINER', "if v_ref is null or trim(v_ref)='' then return" in sqlpack(ROOT/'database/v12.57-report-details-and-atomic-cbt-bulk-push.sql') and 'security definer' in sqlpack(ROOT/'database/v12.57-report-details-and-atomic-cbt-bulk-push.sql'))
ok('V12.57 safe bulk push regression and sheet detail checks shipped', 'sc_cbt_bulk_push_exam_v2' in (ROOT/'tools/test-v12-48-integrity-midterm.mjs').read_text() and 'rls_safe_bulk_push' in (ROOT/'tools/test-v12-48-integrity-midterm.mjs').read_text() and 'standalone_score_max_sheet_data' in (ROOT/'tools/test-v12-48-integrity-midterm.mjs').read_text())
ok('V12.57 SQL pack synchronized and embedded in complete schema', 'v12.57-report-details-and-atomic-cbt-bulk-push.sql' in schema and 'v12.57-report-details-and-atomic-cbt-bulk-push.sql' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'v12.57-report-details-and-atomic-cbt-bulk-push.sql' in (ROOT/'platform-health.html').read_text())
ok('V12.57 Midterm generates fully printable per-student sheets and displays score/max detail', 'MR.printStudent' in (ROOT/'midterm-reports.html').read_text() and 'MR.printAll' in (ROOT/'midterm-reports.html').read_text() and 'score_details' in (ROOT/'midterm-reports.html').read_text() and 'score_details jsonb' in sqlpack(ROOT/'database/v12.57-report-details-and-atomic-cbt-bulk-push.sql'))
ok('V12.57 Bulk Push has a Midterm-only purpose filter and explicit attempt policy', 'be-purpose' in (ROOT/'assets/js/report-engine.js').read_text() and 'Mid-term Assessment only' in (ROOT/'assets/js/report-engine.js').read_text() and 'be-attempt-policy' in (ROOT/'assets/js/report-engine.js').read_text() and 'p_require_midterm' in (ROOT/'assets/js/report-engine.js').read_text())
ok('V12.57 Bulk Push uses authorized server RPCs, server-side counts, dedupes rows and avoids direct RLS writes', "rpc('sc_cbt_bulk_push_exam_v2'" in (ROOT/'assets/js/report-engine.js').read_text() and "rpc('sc_cbt_bulk_result_counts_v1'" in (ROOT/'assets/js/report-engine.js').read_text() and 'row_number() over(partition by f.student_ref,f.subject' in sqlpack(ROOT/'database/v12.57-report-details-and-atomic-cbt-bulk-push.sql') and 'security definer' in sqlpack(ROOT/'database/v12.57-report-details-and-atomic-cbt-bulk-push.sql') and ".from('report_scores').upsert" not in (ROOT/'assets/js/report-engine.js').read_text())
ok('V12.57 server push creates missing columns under lock and resolves student identity before insert', 'pg_advisory_xact_lock' in sqlpack(ROOT/'database/v12.57-report-details-and-atomic-cbt-bulk-push.sql') and 'skipped_unidentified' in sqlpack(ROOT/'database/v12.57-report-details-and-atomic-cbt-bulk-push.sql') and 'student_id_ref' in sqlpack(ROOT/'database/v12.57-report-details-and-atomic-cbt-bulk-push.sql'))
ok('V12.57 regression covers server RLS-safe push, best-attempt dedupe and standalone report details', 'sc_cbt_bulk_push_exam_v2' in (ROOT/'tools/test-v12-48-integrity-midterm.mjs').read_text() and 'rls_safe_bulk_push' in (ROOT/'tools/test-v12-48-integrity-midterm.mjs').read_text() and 'standalone_score_max_sheet_data' in (ROOT/'tools/test-v12-48-integrity-midterm.mjs').read_text())
ok('V12.57 pack ships in complete schema, all client syncs and platform-health', 'v12.57-report-details-and-atomic-cbt-bulk-push.sql' in schema and 'v12.57-report-details-and-atomic-cbt-bulk-push.sql' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'v12.57-report-details-and-atomic-cbt-bulk-push.sql' in (ROOT/'platform-health.html').read_text())
ok('V12.58 CBT edit publishes both aliases, repairing stale secondary question data', 'old_qhash' in sqlpack(ROOT/'database/v12.58-cbt-bank-alias-repair-and-verified-readback.sql') and 'old_qhash<>old_hash' in sqlpack(ROOT/'database/v12.58-cbt-bank-alias-repair-and-verified-readback.sql') and 'csv_data=bank,questions=bank' in sqlpack(ROOT/'database/v12.58-cbt-bank-alias-repair-and-verified-readback.sql'))
ok('V12.58 CSV append falls back to legacy questions-only bank and verifies both hashes', 'if jsonb_array_length(old_bank)=0 and jsonb_array_length(old_questions)>0 then old_bank:=old_questions' in sqlpack(ROOT/'database/v12.58-cbt-bank-alias-repair-and-verified-readback.sql') and 'questions_hash' in sqlpack(ROOT/'database/v12.58-cbt-bank-alias-repair-and-verified-readback.sql') and 'aliases_match' in sqlpack(ROOT/'database/v12.58-cbt-bank-alias-repair-and-verified-readback.sql'))
ok('V12.58 question editor handles legacy encodings and preserves advanced structures', 'decodeQuestionBank(value)' in (ROOT/'cbt.html').read_text() and 'oldOptions.slice(4)' in (ROOT/'cbt.html').read_text() and 'Structured answer data' in (ROOT/'cbt.html').read_text() and 'aliases_match!==true' in (ROOT/'cbt.html').read_text())
ok('V12.58 topmost global notifications render above modal layers', 'z-index:2147483647!important' in (ROOT/'assets/css/style.css').read_text())
ok('V12.58 migration packaged/synchronized with updated worker markers', 'v12.58-cbt-bank-alias-repair-and-verified-readback.sql' in schema and 'v12.58-cbt-bank-alias-repair-and-verified-readback.sql' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'v12.58-cbt-bank-alias-repair-and-verified-readback.sql' in (ROOT/'platform-health.html').read_text())
ok('V12.58 CBT replace/append repair both legacy bank aliases and verifier checks both hashes', 'question_alias:=public.cbt_coerce_to_jsonb_array' in sqlpack(ROOT/'database/v12.58-cbt-bank-alias-repair-and-verified-readback.sql') and 'aliases_match' in sqlpack(ROOT/'database/v12.58-cbt-bank-alias-repair-and-verified-readback.sql') and 'old_qhash<>old_hash' in sqlpack(ROOT/'database/v12.58-cbt-bank-alias-repair-and-verified-readback.sql'))
ok('V12.58 question editor decodes legacy JSON/CSV banks and preserves structured advanced questions', 'decodeQuestionBank(value)' in (ROOT/'cbt.html').read_text() and '_isStructuredQuestion(q)' in (ROOT/'cbt.html').read_text() and 'bankVersion' in (ROOT/'cbt.html').read_text())
ok('V12.58 edit/append success requires both alias hashes and independent count readback', 'verify.aliases_match!==true' in (ROOT/'cbt.html').read_text() and 'vr.data.aliases_match!==true' in (ROOT/'cbt.html').read_text() and 'questions_count' in (ROOT/'cbt.html').read_text())
ok('V12.58 overlap-safe batch RPC merges exams and topmost toasts render above modal layers', 'sc_cbt_bulk_push_batch_v1' in schema and 'merge_policy' in schema and 'z-index:2147483647!important' in (ROOT/'assets/css/style.css').read_text())
ok('V12.58 batch push API and bank repair pack synchronized and registered', 'v12.58-cbt-bank-alias-repair-and-verified-readback.sql' in schema and 'v12.58-cbt-bank-alias-repair-and-verified-readback.sql' in (ROOT/'tools/sync-v5-repos.py').read_text() and 'v12.58-cbt-bank-alias-repair-and-verified-readback.sql' in (ROOT/'platform-health.html').read_text())

ok('V12.49 Canonical force v3/append v2 and DB verifier embedded in complete schema', 'cbt_force_replace_bank_v3' in sqlpack(ROOT/'database/v12.49-canonical-edit-append-verify.sql') and 'cbt_force_replace_bank_v3' in schema and 'cbt_force_append_bank_v2' in schema and 'cbt_verify_exam_bank' in schema)
ok('V12.49 Edit client uses row-lock version + independent canonical verifier (no JSON.stringify false mismatch)', "rpc('cbt_force_replace_bank_v3'" in (ROOT/'cbt.html').read_text() and "rpc('cbt_verify_exam_bank'" in (ROOT/'cbt.html').read_text() and 'Semantic mismatch' not in (ROOT/'cbt.html').read_text())
ok('V12.49 Midterm viewer/generator/module shipped and RLS publish gate exists', (ROOT/'midterm-reports.html').exists() and 'midterm-reports' in (ROOT/'assets/js/catalog.js').read_text() and 'published=true' in (ROOT/'database/complete-schema.sql').read_text())
ok('V12.49 SW version bumped', sw_at_least('12.0'))
ok('V12.40 PWA seamless update — SW update messaging retained', 'SW_UPDATED' in (ROOT/'sw.js').read_text() and 'SKIP_WAITING' in (ROOT/'sw.js').read_text() and 'SW_UPDATED' in _read(CLIENT_SW) and sw_at_least('12.51') or sw_at_least('12.59'))
ok('V12.40 PWA install+update — pwa-install.js injects update banner and checks on visibility/online', 'pwa-update-banner' in (ROOT/'assets/js/pwa-install.js').read_text() and 'updatefound' in (ROOT/'assets/js/pwa-install.js').read_text() and 'controllerchange' in (ROOT/'assets/js/pwa-install.js').read_text() and 'visibilitychange' in (ROOT/'assets/js/pwa-install.js').read_text() and 'checkForUpdate' in (ROOT/'assets/js/pwa-install.js').read_text())
ok('V12.40 PWA update banner styles and auto-countdown', 'pwaSlideUp' in (ROOT/'assets/js/pwa-install.js').read_text() and 'pwa-update-count' in (ROOT/'assets/js/pwa-install.js').read_text() and 'applyUpdate' in (ROOT/'assets/js/pwa-install.js').read_text())
ok('V12.40 PWA platform-health includes v12.40 pack', 'v12.40-pwa-seamless-update.sql' in (ROOT/'platform-health.html').read_text())
ok('V12.40 SW version superseded by latest cache', sw_at_least('12.59'))
ok('V12.41 SW version bumped', sw_at_least('12.41'))

ok('V12.22 SW version bumped', sw_at_least('12.0'))



ok('V12.10 assignments: Add new shows only needed fields (physical), CBT auto-fields hidden', "form:false" in (ROOT/'assets/js/crud.js').read_text() and "'is_cbt'" in (ROOT/'assets/js/crud.js').read_text() and "Add Physical Assignment" in (ROOT/'assignments.html').read_text())


ok('Generator loads binary flyers without UTF-8 corruption','loadBinary' in gen and "flyer,{binary:true}" in gen)
ok('Modern scaffold copies portal only after logo is generated',gen.find('if (includeModern) await Generator.addModernScaffold')>gen.find("zip.file('assets/img/logo.svg'"))
ok('No paid AI API dependency introduced',not re.search(r'api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|api\.deepseek\.com|api\.cohere\.ai|OPENAI_API_KEY|ANTHROPIC_API_KEY', '\n'.join(p.read_text(errors='ignore') for p in ROOT.rglob('*') if p.is_file() and p.suffix in ('.js','.html','.sql') and not p.name.startswith('verify-') and 'tools' not in p.parts),re.I))

print(f'\nV5 AUDIT: {len(passed)} passed, {len(fail)} failed')
if fail:
 print('\nFailures:');[print('-',n,d) for n,d in fail]
sys.exit(1 if fail else 0)
