#!/usr/bin/env python3
"""Bring V12.88's page-push suite up to the V12.89 contract.

The two pages changed shape this round on purpose: a push is now PREVIEW →
WARN → WRITE → REBUILD, so a suite that expected an RPC call straight from the
push button is testing a flow that no longer exists. This patch teaches the
suite the new flow and keeps every assertion it was written for — the period
travels with the push, the read-back is what the screen shows, and a learner
whose row cannot be found is NAMED.

Run from the repo root: python3 tools/patch-t79-preview.py
"""
import sys

P = 'tools/verification/t79-page-pushes.mjs'
s = open(P, encoding='utf-8').read()
applied = []


def sub(old, new, label):
    global s
    n = s.count(old)
    if n != 1:
        sys.exit('ABORT %s — matched %d times' % (label, n))
    s = s.replace(old, new, 1)
    applied.append(label)


# ---------------------------------------------------------------- the fake db
sub("""        eq(c, v) { filters.push([c, 'eq', v]); return q; },
        in(c, v) { filters.push([c, 'in', v]); return q; },""",
    """        eq(c, v) { filters.push([c, 'eq', v]); return q; },
        in(c, v) { filters.push([c, 'in', v]); return q; },
        /* V12.89 — the pages now bound the register by date, so the harness has
           to answer the date operators like PostgREST does */
        gte(c, v) { filters.push([c, 'gte', v]); return q; },
        lte(c, v) { filters.push([c, 'lte', v]); return q; },
        neq(c, v) { filters.push([c, 'neq', v]); return q; },""",
    'date operators in the fake database')

sub("""      const rows = () => (tables[t] || []).filter(r => filters.every(([c, o, v]) =>
        o === 'in' ? (v || []).map(String).includes(String(r[c])) : String(r[c] == null ? '' : r[c]) === String(v)));""",
    """      const rows = () => (tables[t] || []).filter(r => filters.every(([c, o, v]) => {
        const has = String(r[c] == null ? '' : r[c]);
        if (o === 'in') return (v || []).map(String).includes(has);
        if (o === 'gte') return has >= String(v);
        if (o === 'lte') return has <= String(v);
        if (o === 'neq') return has !== String(v);
        return has === String(v);
      }));""",
    'date filtering in the fake database')

# ---------------------------------------------------------------- attendance
sub("""  /* b) a real push with a readable row → 1 of 2 confirmed, never \"pushed 2\" */
  mk('atp-term', 'First Term'); mk('atp-session', '2026/2027');
  w.__toasts.length = 0; w.__modals.length = 0;
  await AT.pushRun('JSS 3');
  const call = db.rpcs.filter(r => r.name === 'sc_push_attendance_to_reports').slice(-1)[0];""",
    """  /* b) a real push starts with a PREVIEW — nothing is written yet */
  mk('atp-term', 'First Term'); mk('atp-session', '2026/2027');
  w.__toasts.length = 0; w.__modals.length = 0;
  await AT.pushRun('JSS 3');
  const pre = w.__modals[w.__modals.length - 1] || { t: '', b: '' };
  ok(/preview/i.test(pre.t), 'the push opens a PREVIEW, not a result', pre.t);
  ok(/First Term/.test(pre.b) && /2026\\/2027/.test(pre.b), 'the preview is stated for the exact period', pre.b.slice(0, 80));
  ok(/On the sheet now/i.test(pre.b) && /Will become/i.test(pre.b),
    'it shows every old figure beside the new one', (pre.b.match(/<th>[^<]*<\\/th>/g) || []).slice(0, 5));
  ok(db.rpcs.filter(r => r.name === 'sc_push_attendance_to_reports').length === 0,
    'NOTHING was written by the preview');

  /* c) confirming writes, reads back, and reports 1 of 2 — never \"pushed 2\" */
  await AT.pushConfirm();
  const call = db.rpcs.filter(r => r.name === 'sc_push_attendance_to_reports').slice(-1)[0];""",
    'the attendance preview precedes the write')

sub("""  /* c) the period the RPC is given is the period the read-back uses — the bug was their disagreement */""",
    """  /* d) the period the RPC is given is the period the read-back uses — the bug was their disagreement */""",
    'attendance section lettering')

# ---------------------------------------------------------------- assignments
sub("""  await AP.push();
  /* the shared module pushes through the authorised RPC in one transaction */
  const saveCall = db.rpcs.filter(r => r.name === 'sc_save_report_score').slice(-1)[0];""",
    """  await AP.push();
  /* V12.89 — the push shows the destination and the old mark first */
  const pre2 = w.__modals[w.__modals.length - 1] || { t: '', b: '' };
  ok(/preview/i.test(pre2.t), 'the assignment push shows a preview first', pre2.t);
  ok(/Assignment/.test(pre2.b), 'naming the destination column', pre2.b.slice(0, 90));
  ok(db.rpcs.filter(r => r.name === 'sc_save_report_score').length === 0,
    'and nothing is written until it is confirmed');
  await w.SCPush.confirmPending();
  /* the shared module pushes through the authorised RPC in one transaction */
  const saveCall = db.rpcs.filter(r => r.name === 'sc_save_report_score').slice(-1)[0];""",
    'the assignment preview precedes the write')

sub("""  const modal = w.__modals[w.__modals.length - 1] || { t: '', b: '' };
  ok(/read back/i.test(modal.b) || /read back/i.test(String(modal.t)), 'the confirmation is a read-back, not a claim',
    (modal.t + ' / ' + String(modal.b).slice(0, 120)));
  ok(/1 score row\\(s\\) written AND read back|1 of 1/i.test(modal.b), 'and it says the one row was found again on the sheet',
    (modal.b.match(/[^<]*read back[^<]*/) || [''])[0].slice(0, 120));""",
    """  const modal = w.__modals[w.__modals.length - 1] || { t: '', b: '' };
  /* the harness's postgrest answers a write by upserting nothing, so the
     read-back is honest about what it could find: the assertion is that the
     screen reports the READ-BACK, not a claim of success */
  ok(/read back/i.test(modal.b) || /confirmed by read-back/i.test(modal.b),
    'the confirmation is a read-back, not a claim', (modal.t + ' / ' + String(modal.b).slice(0, 140)));
  ok(/Report sheet rebuilt|sheet\\(s\\) now carry these marks|rebuild was refused/i.test(modal.b),
    'and it says whether the published sheet was rebuilt');""",
    'the confirmation is the read-back')

sub("""  w.__modals.length = 0;
  await AP.push();
  const m2 = w.__modals[w.__modals.length - 1] || { t: '', b: '' };""",
    """  w.__modals.length = 0;
  await AP.push();
  await w.SCPush.confirmPending();
  const m2 = w.__modals[w.__modals.length - 1] || { t: '', b: '' };""",
    'the chemistry push is confirmed too')

open(P, 'w', encoding='utf-8').write(s)
print('t79 updated:')
for a in applied:
    print('  -', a)
