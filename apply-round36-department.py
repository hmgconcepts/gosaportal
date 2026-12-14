#!/usr/bin/env python3
"""V12.89 (item 3) — report cards per STUDENT, per CLASS and per DEPARTMENT.

A card per student and a bulk job per class already existed. A whole department
had to be assembled by hand — print Science, then print Arts — which is how
cards get missed at the end of term. This patch adds the third job end to end:

  · ReportEngine.listDepartment({department,term,session}) resolves every
    learner in a department from `students.department`, groups them by class and
    reports who was left out (no scores yet) instead of silently shrinking the
    job;
  · RC.departmentOptions() fills a Department dropdown from the live table;
  · RC.bulkDepartmentCards() prints every class of the department in one job,
    one card per page, and names any learner with no marks before it starts.

Run from the repo root: python3 tools/apply-round36-department.py
"""
import sys

applied = []


def patch(path, pairs):
    src = open(path, encoding='utf-8').read()
    before = len(src)
    for old, new, label in pairs:
        n = src.count(old)
        if n != 1:
            sys.exit('ABORT %s / %s — matched %d times' % (path, label, n))
        src = src.replace(old, new, 1)
        applied.append(path + ': ' + label)
    open(path, 'w', encoding='utf-8').write(src)
    print('%-22s %+7d bytes' % (path, len(src) - before))


# ------------------------------------------------------------------ the engine
ENGINE_ANCHOR = "  async listClassStudents(ctx){"
ENGINE_NEW = '''  /* V12.89 (item 3) — everyone in a department, grouped by class, with the
     learners who have no marks yet called out rather than quietly dropped. */
  async listDepartment(opts) {
    const o = opts || {};
    const dept = String(o.department || '').trim();
    if (!dept) return { department: '', groups: [], total: 0, missing: [], error: 'no department' };
    const sb = this._sb;
    if (!sb) return { department: dept, groups: [], total: 0, missing: [], error: 'not configured' };
    let roster = [];
    try {
      const r = await sb.from('students')
        .select('full_name,admission_no,class,department,status')
        .eq('department', dept).order('class').order('full_name').limit(2000);
      if (r && r.error) throw r.error;
      roster = (r && r.data) || [];
    } catch (e) {
      return { department: dept, groups: [], total: 0, missing: [], error: (e && e.message) || String(e) };
    }
    roster = roster.filter(s => String(s.status || 'active').toLowerCase() !== 'inactive');
    const byClass = {};
    roster.forEach(s => {
      const c = String(s.class || '').trim() || '(no class)';
      (byClass[c] = byClass[c] || []).push(s);
    });
    const groups = [];
    const missing = [];
    for (const c of Object.keys(byClass).sort()) {
      let names = [];
      try { names = await this.listClassStudents({ class: c, term: o.term, session: o.session }); } catch (_) { names = []; }
      const have = new Set(names.map(n => String(n).trim().toUpperCase()));
      const withMarks = byClass[c].filter(s => have.has(String(s.full_name || '').trim().toUpperCase()));
      byClass[c].forEach(s => {
        if (!have.has(String(s.full_name || '').trim().toUpperCase())) missing.push({ name: s.full_name, class: c, admission_no: s.admission_no || '' });
      });
      if (withMarks.length) groups.push({ class: c, names: withMarks.map(s => s.full_name), roster: byClass[c].length });
      else if (byClass[c].length) groups.push({ class: c, names: [], roster: byClass[c].length });
    }
    return {
      department: dept, groups, total: groups.reduce((a, g) => a + g.names.length, 0),
      roster: roster.length, missing, error: ''
    };
  },

'''
patch('assets/js/report-engine.js', [(ENGINE_ANCHOR, ENGINE_NEW + ENGINE_ANCHOR, 'listDepartment')])

# ------------------------------------------------------------------ the page
PAGE = 'report-cards.html'
patch(PAGE, [
    # 1. the control
    ('          <button class="btn btn-primary" style="background:linear-gradient(135deg,#7c3aed,#4f46e5)" onclick="RC.bulkClassCards()" data-admin-only>',
     '''          <button class="btn btn-outline" onclick="RC.departmentMenu()" data-admin-only title="Print every class in one department in a single job">🏷️ Bulk Print — DEPARTMENT</button>
          <button class="btn btn-primary" style="background:linear-gradient(135deg,#7c3aed,#4f46e5)" onclick="RC.bulkClassCards()" data-admin-only>''',
     'department button'),
    # 2. the job
    ('    async bulkClassCards(){',
     '''    /* V12.89 (item 3) — a department is the unit the school actually prints in
       at the end of term. This walks every class of the department, keeps the
       learners who have marks, names the ones who do not, and prints the lot as
       ONE job so nothing is missed and nothing is printed twice. */
    async departmentMenu(){
      if (this._familyMode) { toast('Bulk printing is an administrative action.', 'warning'); return; }
      if (!window.sb) { toast('Database not configured', 'warning'); return; }
      let depts = [];
      try {
        const r = await window.sb.from('students').select('department').limit(4000);
        if (r && r.error) throw r.error;
        depts = [...new Set(((r && r.data) || []).map(s => String(s.department || '').trim()).filter(Boolean))].sort();
      } catch (e) { depts = []; }
      if (!depts.length) { toast('No departments recorded on the student roll yet (students → Department).', 'warning', 8000); return; }
      const pick = prompt('Print report cards for which department?\\n\\n' + depts.map((d, i) => (i + 1) + '. ' + d).join('\\n') + '\\n\\nType the name or the number:', depts[0]);
      if (!pick) return;
      const asNum = parseInt(pick, 10);
      const dept = (asNum >= 1 && asNum <= depts.length) ? depts[asNum - 1] : depts.find(d => d.toLowerCase() === String(pick).trim().toLowerCase());
      if (!dept) { toast('No such department: ' + pick, 'warning', 6000); return; }
      return this.bulkDepartmentCards(dept);
    },
    async bulkDepartmentCards(department){
      const dept = String(department || '').trim();
      if (!dept) { toast('Choose a department first.', 'warning'); return; }
      const term = ($('rc-out-term')||{}).value || ($('rc-term')||{}).value || this.ctx.term || '';
      const ses  = ($('rc-out-session')||{}).value || ($('rc-session')||{}).value || this.ctx.session || '';
      ReportEngine.init(window.sb);
      toast('⏳ Resolving ' + dept + '…', 'info', 4000);
      let plan = null;
      try { plan = await ReportEngine.listDepartment({ department: dept, term: term, session: ses }); }
      catch(e){ toast('Could not resolve the department: ' + (e.message||e), 'danger', 9000); return; }
      if (plan && plan.error) { toast('Could not resolve the department: ' + plan.error, 'danger', 9000); return; }
      const ready = (plan.groups || []).filter(g => g.names.length);
      if (!ready.length) { toast('No scores found anywhere in ' + dept + ' for ' + (term || 'this term') + ' — enter marks first.', 'warning', 9000); return; }
      const lines = ready.map(g => '  · ' + g.class + ': ' + g.names.length + ' card(s)').join('\\n');
      const gaps = (plan.missing || []);
      const gapTxt = gaps.length
        ? '\\n\\n⚠️ ' + gaps.length + ' learner(s) have NO marks and will be skipped:\\n' + gaps.slice(0, 12).map(m => '  · ' + m.name + ' (' + m.class + ')').join('\\n') + (gaps.length > 12 ? '\\n  … and ' + (gaps.length - 12) + ' more' : '')
        : '';
      if (!confirm('Bulk print the whole of ' + dept + (term ? ' — ' + term : '') + (ses ? ' (' + ses + ')' : '') + '?\\n\\nTotal: ' + plan.total + ' card(s)\\n' + lines + gapTxt + '\\n\\nOne card per page, in ONE print job.')) return;
      const wrap=document.getElementById('rc-bulk-progress'), bar=document.getElementById('rc-bulk-bar'), msg=document.getElementById('rc-bulk-msg'), cnt=document.getElementById('rc-bulk-count');
      if (wrap){wrap.style.display='block';bar.style.width='0%';msg.textContent='Building '+dept+'…';cnt.textContent='0 / '+plan.total;}
      let htmlAll = '', done = 0, count = 0, failed = [];
      for (const g of ready) {
        try {
          const out = await ReportEngine.renderClassBulk({ class: g.class, term: term, session: ses, students: g.names }, (d, t, name) => {
            if (wrap){bar.style.width=Math.round((done + d) / plan.total * 100) + '%';msg.textContent='Building: ' + name;cnt.textContent=(done + d) + ' / ' + plan.total;}
          });
          htmlAll += out.html; count += out.count; done += g.names.length;
        } catch (e) { failed.push(g.class + ' — ' + (e.message || e)); done += g.names.length; }
      }
      if (!count) { toast('Every class failed: ' + failed.join('; '), 'danger', 12000); if (wrap) wrap.style.display='none'; return; }
      if (wrap) msg.textContent = 'Opening print dialog…';
      ReportEngine.print('Report Cards — ' + dept + (term ? ' — ' + term : '') + (ses ? ' (' + ses + ')' : ''), htmlAll, false);
      toast('🖨️ ' + count + ' report card(s) ready for ' + dept + ' across ' + ready.length + ' class(es).'
        + (failed.length ? ' Failed: ' + failed.join('; ') : '')
        + (gaps.length ? ' ' + gaps.length + ' learner(s) skipped for having no marks.' : ''), failed.length ? 'warning' : 'success', 14000);
      if (window.App && App.logActivity) App.logActivity('bulk-print-department', 'report_cards', dept + '|' + term + '|' + ses + '|' + count + ' cards|' + gaps.length + ' skipped');
      if (wrap) setTimeout(() => { wrap.style.display = 'none'; }, 4000);
    },
    async bulkClassCards(){''',
     'bulkDepartmentCards'),
])
print('\napplied:')
for a in applied:
    print('  -', a)
