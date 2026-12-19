/* ====================================================================
   result-processing.js — V12.88 · the end-of-term processing console
   --------------------------------------------------------------------
   WHY THIS PAGE EXISTS
   --------------------
   At the end of term a school has to answer one question for the whole
   class: "is this result complete enough to print?" Until now the answer
   was assembled by hand from six screens — scores, domains, comments,
   attendance, metrics, columns — and every one of those screens could be
   quietly empty. Then someone pressed Print and found out.

   This console asks the database the same questions a report card asks,
   in one place, for one class and one period, and it refuses to declare a
   result ready while anything a parent would notice is missing:

     · marks per subject and per report column, per learner
     · learners with no marks at all
     · columns that nobody has filled
     · affective and psychomotor entries
     · class teacher / principal comments
     · attendance published to the sheet, and registers never taken
     · height / weight / health metrics
     · duplicate report columns (the "a new column appeared" fault)
     · rehearsal-typed columns (the reason a push can be refused)
     · the period itself, spelled the way the rows spell it

   Then it runs the school's own server-side recompute (sc_reports_recompute,
   dry run first), publishes positions (sc_terminal_rank), and READS THE
   RESULT BACK so the numbers on the console are the numbers on the sheet.

   Everything here is read-only until the operator presses a button that
   says what it writes.
   ==================================================================== */
(function (global) {
  'use strict';

  const S = () => global.sb || null;
  const T = () => global.SCTerm || null;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  /* V12.83 — a calendar day is the SCHOOL's day. In Lagos (UTC+1) the UTC day is
     yesterday until 01:00, so a merge recorded at 00:30 would be stamped with
     the wrong date. */
  const today = () => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  function toastMsg(m, k, ms) { try { if (typeof global.toast === 'function') return toast(m, k, ms); } catch (_) { } try { console.log(m); } catch (_) { } }
  function modal(t, b, btns) { try { if (typeof global.openModal === 'function') return openModal(t, b, btns); } catch (_) { } }
  function close() { try { if (typeof global.closeModal === 'function') return closeModal(); } catch (_) { } }
  /* ask() — a webview or a test harness may have no confirm(); a missing prompt
     must not make a repair impossible. */
  function ask(msg) {
    try { if (typeof global.confirm === 'function') return !!global.confirm(msg); } catch (_) { }
    return true;
  }

  const RP = {
    ctx: null,
    audit: null,

    /* ---------------- the audit ---------------- */
    async runAudit(cls, term, session) {
      const db = S();
      if (!db) throw new Error('Database not configured.');
      const t = T();
      const same = (a, b) => (t ? t.same(a, b) : String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase());
      const clsEq = (a, b) => (t ? t.classEq(a, b) : same(a, b));
      const inPeriod = (r) => (t ? t.periodEq(r, { term, session }) : true);

      const [studentsR, colsR, commentsR, affR, psyR, metricsR, rcR] = await Promise.all([
        db.from('students').select('id,full_name,admission_no,class,status').limit(8000).then(r => r, () => ({ data: [] })),
        db.from('assessment_columns').select('id,class,subject,term,session,name,max_mark,position,cbt_assessment_type').order('position').limit(2000).then(r => r, () => ({ data: [] })),
        /* report_comments is keyed by student_id only (its unique key is
           student_id, term, session) — asking for identity columns it does not
           have was the 42703 that stopped the console dead. The roster above is
           what turns a name + admission number into that id. */
        db.from('report_comments').select('student_id,term,session,class_teacher_comment,principal_comment').limit(5000).then(r => r, () => ({ data: [] })),
        db.from('affective_traits').select('student_id,term,session,ratings,data').limit(5000).then(r => r, () => ({ data: [] })),
        db.from('psychomotor_traits').select('student_id,term,session,ratings,data').limit(5000).then(r => r, () => ({ data: [] })),
        db.from('student_term_metrics').select('student_id,student_id_ref,student_name,class,term,session,height_cm,weight_kg').limit(5000).then(r => r, () => ({ data: [] })),
        db.from('report_cards').select('student_id,student_id_ref,student_name,class,term,session,percentage,position,attendance_present,attendance_total').limit(5000).then(r => r, () => ({ data: [] }))
      ]);

      const students = (studentsR.data || []).filter(s => clsEq(s.class, cls) && String(s.status || 'active').toLowerCase() !== 'left');
      const allCols = colsR.data || [];
      /* V12.94 (round 62) — THE RESULTS PIPELINE ASKED FOR ONE CLASS'S COLUMNS.
         `clsEq(c.class, cls)` is an exact match, so the school-wide columns the
         admin designs for every class (class '*', or blank) were dropped here —
         the processing screen then reported a class as "no columns / all blank"
         while the marks sat in the database. Ownership is the same rule the rest of
         the product uses: this class, then school-wide, then any. */
      const _own = (c) => { const v = String(c.class == null ? '' : c.class).trim();
        return !v || v === '*' || clsEq(v, cls); };
      const cols = allCols.filter(c => _own(c) && inPeriod(c));
      const otherCols = allCols.filter(c => _own(c) && !inPeriod(c));

      /* scores: by column, so the period is decided by the column — exactly as
         the report card decides it */
      let scores = [];
      if (cols.length) {
        const r = await db.from('report_scores').select('column_id,student_id,student_id_ref,student_name,subject,term,session,score').in('column_id', cols.map(c => c.id)).limit(20000).then(r => r, () => ({ data: [] }));
        scores = r.data || [];
        /* and a mark is only this class's business when its LEARNER is in this
           class — one school-wide column collects rows from every class */
        try{
          if (window.SCSubjects) scores = SCSubjects.gateToRoster(scores, students, { class: cls });
        }catch(_){ }
      }
      /* ---------- which columns a learner is actually expected to have ----------
         Two kinds of column must never count as "missing": a rehearsal-typed
         column (a mark may not legally go into it) and the non-keeper half of a
         duplicate pair (its marks belong in the keeper). Counting either would
         make a class permanently "incomplete" for a reason nobody can fix. */
      const keepers = new Set(cols.map(c => String(c.id)));
      const nameGroups = new Map();
      cols.forEach(c => {
        if (c.cbt_assessment_type && /prep|rehears|mock|practice/i.test(String(c.cbt_assessment_type))) return;
        const k = String(c.name || '').trim().toLowerCase() + '|' + String(c.subject || '').trim().toLowerCase();
        nameGroups.set(k, (nameGroups.get(k) || []).concat([c]));
      });
      const requiredIds = new Set();
      nameGroups.forEach(g => {
        let best = 0;
        g.forEach((c, i) => {
          const n = scores.filter(x => String(x.column_id) === String(c.id)).length;
          const bn = scores.filter(x => String(x.column_id) === String(g[best].id)).length;
          if (n > bn) best = i;
        });
        requiredIds.add(String(g[best].id));
      });
      const requiredCols = cols.filter(c => requiredIds.has(String(c.id)));
      const hasScore = (col, st) => scores.some(x => String(x.column_id) === String(col.id) && (
        (st.id && String(x.student_id || '') === String(st.id)) ||
        (st.admission_no && String(x.student_id_ref || '').trim().toLowerCase() === String(st.admission_no).trim().toLowerCase()) ||
        String(x.student_name || '').trim().toLowerCase() === String(st.full_name || '').trim().toLowerCase()));

      /* per learner */
      const learners = students.map(st => {
        const filled = requiredCols.filter(c => hasScore(c, st)).length;
        const com = (commentsR.data || []).find(c => inPeriod(c) &&
          String(c.student_id || '') === String(st.id));
        const aff = (affR.data || []).find(x => inPeriod(x) && String(x.student_id || '') === String(st.id));
        const psy = (psyR.data || []).find(x => inPeriod(x) && String(x.student_id || '') === String(st.id));
        const met = (metricsR.data || []).find(x => inPeriod(x) && (
          (x.student_id && String(x.student_id) === String(st.id)) ||
          (st.admission_no && String(x.student_id_ref || '').trim().toLowerCase() === String(st.admission_no).toLowerCase())));
        const card = (rcR.data || []).find(x => inPeriod(x) && (
          (x.student_id && String(x.student_id) === String(st.id)) ||
          (st.admission_no && String(x.student_id_ref || '').trim().toLowerCase() === String(st.admission_no).toLowerCase())));
        const rated = (o) => {
          if (!o) return 0;
          const pool = Object.assign({}, o.ratings || {}, o.data || {});
          return Object.keys(pool).filter(k => pool[k] != null && String(pool[k]).trim() !== '').length;
        };
        const missingCols = requiredCols.filter(c => !hasScore(c, st)).map(c => c.name + (c.subject && c.subject !== '*' ? ' (' + c.subject + ')' : ''));
        return {
          id: st.id, name: st.full_name, ref: st.admission_no || '', class: st.class,
          marks: filled, columns: requiredCols.length,
          missing: missingCols, partial: filled > 0 && filled < requiredCols.length,
          teacherComment: !!(com && String(com.class_teacher_comment || '').trim()),
          principalComment: !!(com && String(com.principal_comment || '').trim()),
          affective: rated(aff), psychomotor: rated(psy),
          metrics: !!(met && (met.height_cm != null || met.weight_kg != null)),
          attendance: !!(card && Number(card.attendance_total || 0) > 0),
          onSheet: !!card, percentage: card ? card.percentage : null, position: card ? card.position : null
        };
      });

      /* per column */
      const columns = cols.map(c => ({
        id: c.id, name: c.name, subject: c.subject, max_mark: c.max_mark,
        filled: scores.filter(x => String(x.column_id) === String(c.id)).length,
        prepTyped: !!(c.cbt_assessment_type && /prep|rehears|mock|practice/i.test(String(c.cbt_assessment_type)))
      }));

      /* duplicate columns: same class/period/name, different ids — the fault in
         item 4, where a tutor's push created a new column instead of using the
         dedicated one */
      const byName = new Map();
      cols.forEach(c => {
        const k = (c.name || '').trim().toLowerCase() + '|' + String(c.subject || '').trim().toLowerCase();
        byName.set(k, (byName.get(k) || []).concat([c]));
      });
      const duplicates = [...byName.values()].filter(g => g.length > 1).map(g => {
        const filled = g.map(c => scores.filter(x => String(x.column_id) === String(c.id)).length);
        /* the keeper is the FULLEST column — the one the sheet is already
           printing — so a merge never moves marks into an emptier duplicate. */
        let best = 0;
        filled.forEach((n, i) => { if (n > filled[best]) best = i; });
        return { name: g[0].name, subject: g[0].subject, ids: g.map(c => c.id), filled, keeper: g[best].id };
      });

      let coverage = null;
      try { if (t && t.coverage) coverage = await t.coverage({ sb: db, class: cls, term, session }); } catch (_) { }

      const missingMarks = learners.filter(l => l.marks === 0);
      const partial = learners.filter(l => l.marks > 0 && l.marks < l.columns);
      const audit = {
        cls, term, session, at: new Date().toISOString(),
        columns, learners, duplicates, coverage,
        otherCols: otherCols.length,
        scores: scores.length,
        emptyColumns: columns.filter(c => c.filled === 0),
        prepColumns: columns.filter(c => c.prepTyped),
        missingMarks, partial,
        noTeacherComment: learners.filter(l => !l.teacherComment),
        noPrincipalComment: learners.filter(l => !l.principalComment),
        noAffective: learners.filter(l => !l.affective),
        noPsychomotor: learners.filter(l => !l.psychomotor),
        noMetrics: learners.filter(l => !l.metrics),
        noAttendance: learners.filter(l => !l.attendance),
        notOnSheet: learners.filter(l => !l.onSheet)
      };
      audit.blockers = [];
      audit.warnings = [];
      if (!columns.length) audit.blockers.push('There are no report columns for ' + cls + ' · ' + term + ' · ' + session
        + (otherCols.length ? ' (' + otherCols.length + ' column(s) exist for a different period — run Settings → Academic periods)' : '')
        + '. Nothing can be processed until the columns exist.');
      if (!learners.length) audit.blockers.push('No active learners are registered in ' + cls + '.');
      if (audit.prepColumns.length) audit.warnings.push(audit.prepColumns.length + ' column(s) are typed as a rehearsal. A rehearsal may not carry a report mark, so pushes into them are refused. Repair clears the type.');
      if (duplicates.length) audit.warnings.push(duplicates.length + ' column name(s) exist twice for this class — a mark can land in the copy the sheet does not read.');
      if (learners.length && missingMarks.length === learners.length) audit.blockers.push('No learner in ' + cls + ' has a mark in any column. Record or push marks first — there is nothing to process yet.');
      else if (missingMarks.length) audit.warnings.push(missingMarks.length + ' learner(s) have no mark in any column: ' + missingMarks.map(l => l.name).slice(0, 6).join(', ') + (missingMarks.length > 6 ? '…' : '') + '. They will print an empty sheet.');
      if (partial.length) audit.warnings.push(partial.length + ' learner(s) are missing at least one column.');
      if (audit.emptyColumns.length) audit.warnings.push(audit.emptyColumns.length + ' column(s) have no marks at all: ' + audit.emptyColumns.map(c => c.name).slice(0, 6).join(', ') + '.');
      if (audit.noTeacherComment.length) audit.warnings.push(audit.noTeacherComment.length + ' learner(s) have no class teacher comment.');
      if (audit.noAffective.length) audit.warnings.push(audit.noAffective.length + ' learner(s) have no affective ratings.');
      if (audit.noPsychomotor.length) audit.warnings.push(audit.noPsychomotor.length + ' learner(s) have no psychomotor ratings.');
      if (audit.noMetrics.length) audit.warnings.push(audit.noMetrics.length + ' learner(s) have no height/weight measured.');
      if (audit.noAttendance.length) audit.warnings.push(audit.noAttendance.length + ' learner(s) have no attendance figure on the sheet (push attendance, or check the register).');
      if (coverage && coverage.missingDays && coverage.missingDays.length) audit.warnings.push(coverage.missingDays.length + ' school day(s) in this term have no register at all.');
      audit.ready = audit.blockers.length === 0;
      /* ready = the school can process the class; complete = a parent would be
         happy receiving any sheet from it. Comments, domains, metrics and the
         attendance figure are part of "complete", because a sheet without them
         is the very thing item 2 of the report was about. */
      audit.complete = audit.ready && missingMarks.length === 0 && partial.length === 0 && !duplicates.length
        && !audit.prepColumns.length && audit.noTeacherComment.length === 0 && audit.noAffective.length === 0
        && audit.noPsychomotor.length === 0 && audit.noMetrics.length === 0 && audit.noAttendance.length === 0;
      this.audit = audit;
      return audit;
    },

    /* ---------------- rendering ---------------- */
    card(title, tone, body) {
      const bg = { ok: '#f0fdf4', warn: '#fffbeb', bad: '#fef2f2', info: '#f0f9ff' }[tone] || '#f8fafc';
      const bd = { ok: '#86efac', warn: '#fcd34d', bad: '#fecaca', info: '#bae6fd' }[tone] || '#e2e8f0';
      return '<div class="card" style="background:' + bg + ';border-color:' + bd + ';margin-bottom:10px">'
        + '<b style="display:block;margin-bottom:4px">' + title + '</b>' + body + '</div>';
    },
    bar(a, b) {
      const p = pct(a, b);
      const col = p === 100 ? '#15803d' : (p >= 60 ? '#b45309' : '#b91c1c');
      return '<div style="height:8px;background:#e2e8f0;border-radius:9px;overflow:hidden"><div style="height:100%;width:' + p + '%;background:' + col + '"></div></div>'
        + '<div style="font-size:.75rem;color:#475569">' + a + ' / ' + b + ' (' + p + '%)</div>';
    },
    render(host) {
      const a = this.audit;
      if (!a) { host.innerHTML = '<div class="card"><p>Choose a class, then press <b>Audit this class</b>.</p></div>'; return; }
      const list = (arr, fmt) => arr.length ? '<ul style="margin:4px 0 0 18px;font-size:.83rem">' + arr.slice(0, 12).map(x => '<li>' + fmt(x) + '</li>').join('') + (arr.length > 12 ? '<li>… and ' + (arr.length - 12) + ' more</li>' : '') + '</ul>' : '<div style="font-size:.83rem;color:#166534">None.</div>';
      const nm = (x) => esc(x.name || x.student_name || '') + (x.ref ? ' <small style="color:#64748b">(' + esc(x.ref) + ')</small>' : '');

      host.innerHTML =
        this.card(a.ready ? '✅ Processing can run' : '⛔ Processing cannot run yet',
          a.ready ? (a.complete ? 'ok' : 'warn') : 'bad',
          (a.ready ? (a.complete ? 'Every check passed for this class and period.' : 'The paperwork will print, but the gaps below are worth closing first.') : 'Fix the blockers first — a report built now would be wrong.')
          + (a.blockers.length ? list(a.blockers, x => esc(x)) : ''))
        + '<div class="grid grid-3" style="margin-bottom:10px">'
        + '<div class="card" style="text-align:center"><b style="font-size:1.7rem">' + a.learners.length + '</b><div style="font-size:.78rem;color:#475569">Active learners</div></div>'
        + '<div class="card" style="text-align:center"><b style="font-size:1.7rem">' + a.columns.length + '</b><div style="font-size:.78rem;color:#475569">Report columns this period</div></div>'
        + '<div class="card" style="text-align:center"><b style="font-size:1.7rem">' + a.scores + '</b><div style="font-size:.78rem;color:#475569">Score rows on record</div></div>'
        + '</div>'
        + this.card('📊 Marks per column', a.emptyColumns.length ? 'warn' : 'ok',
          '<div style="display:grid;gap:8px">' + (a.columns.length ? a.columns.map(c => '<div><div style="display:flex;justify-content:space-between;font-size:.84rem"><span><b>' + esc(c.name) + '</b> <small style="color:#64748b">' + esc(c.subject || '') + ' · max ' + esc(c.max_mark) + '</small></span><span>' + c.filled + ' / ' + a.learners.length + '</span></div>' + this.bar(c.filled, a.learners.length) + '</div>').join('') : '<div style="font-size:.84rem">No columns.</div>') + '</div>')
        + this.card('👤 Learners with nothing', a.missingMarks.length ? 'bad' : 'ok', list(a.missingMarks, nm))
        + this.card('◑ Learners missing a column', a.partial.length ? 'warn' : 'ok', list(a.partial, l => nm(l) + ' — ' + l.marks + ' of ' + l.columns))
        + this.card('⭐ Affective domain', a.noAffective.length ? 'warn' : 'ok', list(a.noAffective, nm))
        + this.card('🏃 Psychomotor domain', a.noPsychomotor.length ? 'warn' : 'ok', list(a.noPsychomotor, nm))
        + this.card('💬 Comments', (a.noTeacherComment.length || a.noPrincipalComment.length) ? 'warn' : 'ok',
          '<div style="font-size:.83rem">No class teacher comment: <b>' + a.noTeacherComment.length + '</b> · No principal comment: <b>' + a.noPrincipalComment.length + '</b></div>'
          + list(a.noTeacherComment, nm))
        + this.card('📏 Height / weight / health', a.noMetrics.length ? 'warn' : 'ok', list(a.noMetrics, nm))
        + this.card('📅 Attendance', a.noAttendance.length ? 'warn' : 'ok',
          (a.coverage ? '<div style="font-size:.83rem">Registers taken: <b>' + a.coverage.takenDays.length + ' of ' + a.coverage.schoolDays.length + '</b> school day(s)'
            + (a.coverage.missingDays.length ? ' · missing: <code>' + a.coverage.missingDays.slice(0, 8).map(esc).join('</code> <code>') + '</code>' : '') + '</div>' : '<div style="font-size:.83rem">No term dates recorded, so coverage cannot be counted.</div>')
          + list(a.noAttendance, nm))
        + (a.prepColumns.length ? this.card('🧪 Columns typed as a rehearsal', 'bad',
          '<div style="font-size:.84rem">A rehearsal may never carry a report mark, so any push into these is refused by the database. This is what the “Bulk push not committed” dialog was reporting.</div>'
          + list(a.prepColumns, c => esc(c.name) + ' <small>(' + esc(c.cbt_assessment_type) + ')</small>')
          + '<button class="btn btn-sm btn-primary" style="margin-top:8px" onclick="ResultProcessing.repairPrepColumns()">🔧 Repair — clear the rehearsal type</button>') : '')
        + (a.duplicates.length ? this.card('👯 Duplicate columns', 'bad',
          '<div style="font-size:.84rem">Two columns carry the same name for this period. A mark can land in the copy the sheet does not read — this is the “a new column appeared” fault.</div>'
          + list(a.duplicates, d => esc(d.name) + ' <small>' + esc(d.subject || '') + ' · filled ' + d.filled.join(' / ') + '</small>')
          + '<button class="btn btn-sm btn-primary" style="margin-top:8px" onclick="ResultProcessing.mergeDuplicates()">🔧 Merge each pair into one column</button>') : '')
        + this.card('🖨️ Process and publish', 'info',
          '<div style="font-size:.84rem;line-height:1.6">'
          + '<b>1. Dry run</b> asks the server what it would change — nothing is written.<br>'
          + '<b>2. Process</b> rebuilds each learner\'s sheet from the scores on record, then ranks the class.<br>'
          + '<b>3. Verify</b> reads the sheets back and shows what a parent will actually receive.</div>'
          + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">'
          + '<button class="btn btn-outline btn-sm" onclick="ResultProcessing.dryRun()" ' + (a.ready ? '' : 'disabled') + '>🔍 1. Dry run</button>'
          + '<button class="btn btn-primary btn-sm" onclick="ResultProcessing.process()" ' + (a.ready ? '' : 'disabled') + '>⚙️ 2. Process results</button>'
          + '<button class="btn btn-outline btn-sm" onclick="ResultProcessing.verify()">✅ 3. Verify sheets</button>'
          + '<button class="btn btn-outline btn-sm" onclick="ResultProcessing.printReport()">🖨️ Print this audit</button>'
          + '</div>');
    },

    /* ---------------- repairs ---------------- */
    async repairPrepColumns() {
      const db = S(), a = this.audit;
      if (!db || !a || !a.prepColumns.length) return;
      if (!ask('Clear the rehearsal type on ' + a.prepColumns.length + ' column(s)?\n\nThis does not touch a single mark. It only stops the database from refusing pushes into a column that should never have carried a rehearsal type.')) return;
      let ok = 0, bad = [];
      for (const c of a.prepColumns) {
        try {
          const r = await db.from('assessment_columns').update({ cbt_assessment_type: null }).eq('id', c.id).select('id');
          if (r.error) bad.push(c.name + ': ' + r.error.message);
          else if (!(r.data || []).length) bad.push(c.name + ': not changed (admin only?)');
          else ok++;
        } catch (e) { bad.push(c.name + ': ' + String(e.message || e)); }
      }
      modal(ok ? '🔧 Repaired' : '⚠ Nothing changed',
        '<div class="notice" style="background:' + (ok ? '#f0fdf4;border-color:#86efac;color:#166534' : '#fef2f2;border-color:#fecaca;color:#991b1b') + '"><b>' + ok + ' of ' + a.prepColumns.length + ' column(s) repaired.</b> No mark was touched.</div>'
        + (bad.length ? '<ul style="font-size:.84rem">' + bad.map(b => '<li>' + esc(b) + '</li>').join('') + '</ul>' : ''),
        '<button class="btn btn-primary" onclick="closeModal();ResultProcessing.auditNow()">↻ Re-audit</button>');
      return { ok: ok > 0, repaired: ok, total: a.prepColumns.length, failed: bad };
    },

    async mergeDuplicates() {
      const db = S(), a = this.audit;
      if (!db || !a || !a.duplicates.length) return;
      if (!ask('Merge ' + a.duplicates.length + ' duplicate column group(s)?\n\nThe column with the most marks keeps them. Marks in the other copy are copied into it first, so nothing is lost, and the empty duplicate is retired (never deleted).')) return;
      let merged = 0, moved = 0, bad = [];
      for (const d of a.duplicates) {
        const order = d.ids.map((id, i) => ({ id, filled: d.filled[i] })).sort((x, y) => y.filled - x.filled);
        const keep = order[0].id;
        for (const other of order.slice(1)) {
          try {
            const rows = await db.from('report_scores').select('*').eq('column_id', other.id).limit(2000);
            for (const row of (rows.data || [])) {
              const payload = Object.assign({}, row, { column_id: keep });
              delete payload.id; delete payload.updated_at;
              const ins = await db.from('report_scores').upsert(payload, { onConflict: 'column_id,student_id_ref,student_name,class,subject,term,session' });
              if (!ins.error) moved++;
            }
            /* retire the duplicate: rename it so the sheet cannot pick it up,
               and record why. Nothing is deleted. */
            const rn = await db.from('assessment_columns').update({ name: (d.name || 'Column') + ' · merged ' + today(), position: 9999 }).eq('id', other.id).select('id');
            if (rn.error) bad.push(d.name + ': ' + rn.error.message); else merged++;
          } catch (e) { bad.push(d.name + ': ' + String(e.message || e)); }
        }
      }
      modal(moved || merged ? '🔧 Duplicates merged' : '⚠ Nothing merged',
        '<div class="notice" style="background:#f0fdf4;border-color:#86efac;color:#166534"><b>' + moved + ' score row(s) moved into the surviving column, ' + merged + ' duplicate(s) retired.</b> No mark was deleted.</div>'
        + (bad.length ? '<ul style="font-size:.84rem">' + bad.map(b => '<li>' + esc(b) + '</li>').join('') + '</ul>' : '')
        + '<p style="font-size:.83rem;color:#475569">A retired duplicate is renamed “· merged &lt;date&gt;” and moved to the end of the column order, so the report card no longer reads it. Restore it by renaming it back.</p>',
        '<button class="btn btn-primary" onclick="closeModal();ResultProcessing.auditNow()">↻ Re-audit</button>');
      return { ok: (moved + merged) > 0, moved, merged, failed: bad };
    },

    /* ---------------- processing ---------------- */
    async callRecompute(dry) {
      const db = S(), a = this.audit;
      const r = await db.rpc('sc_reports_recompute', { p_class: a.cls, p_term: a.term, p_session: a.session, p_dry_run: !!dry });
      if (r.error) throw new Error(r.error.message);
      return r.data || {};
    },
    async dryRun() {
      const a = this.audit; if (!a) return;
      try {
        const d = await this.callRecompute(true);
        const findings = d.findings || [];
        modal('🔍 Dry run — nothing was written',
          '<div class="notice" style="background:#f0f9ff;border-color:#bae6fd;color:#075985"><b>The server read every sheet and reported what it would change.</b> Nothing has been written yet.</div>'
          + '<div style="font-size:.86rem;margin:8px 0"><b>' + findings.length + '</b> finding(s).</div>'
          + (findings.length ? '<ul style="font-size:.83rem">' + findings.slice(0, 30).map(f => '<li>' + esc((f.kind || '') + ' — ' + (f.student || f.class || '') + ' ' + (f.detail || '')) + '</li>').join('') + '</ul>' : '<p style="font-size:.84rem">Every percentage already matches its expected load. You can process safely.</p>'),
          '<button class="btn btn-outline" onclick="closeModal()">Close</button> <button class="btn btn-primary" onclick="closeModal();ResultProcessing.process()">⚙️ Process results now</button>');
        return { ok: true, dry: true, findings };
      } catch (e) {
        modal('❌ Dry run failed', '<div class="notice notice-error"><b>Nothing was written.</b><br>' + esc(e.message) + '</div>', '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
        return { ok: false, dry: true, error: String(e.message || e) };
      }
    },
    async process() {
      const db = S(), a = this.audit; if (!a) return;
      if (!ask('Process and publish the results for ' + a.cls + ' · ' + a.term + ' · ' + a.session + '?\n\nThis rebuilds each learner\'s sheet from the scores on record and ranks the class. It does not create or delete any mark.')) return;
      try {
        const applied = await this.callRecompute(false);
        let ranked = null;
        try {
          const rk = await db.rpc('sc_terminal_rank', { p_class: a.cls, p_term: a.term, p_session: a.session });
          ranked = rk.error ? { error: rk.error.message } : (rk.data || {});
        } catch (e) { ranked = { error: String(e.message || e) }; }
        const count = applied && (applied.terminal != null ? applied.terminal : (applied.rebuilt != null ? applied.rebuilt : null));
        modal('⚙️ Results processed',
          '<div class="notice" style="background:#f0fdf4;border-color:#86efac;color:#166534"><b>Sheets rebuilt' + (count != null ? ': ' + esc(count) : '') + '.</b> '
          + (ranked && !ranked.error ? 'Positions published for ' + esc(ranked.ranked != null ? ranked.ranked : 'the class') + (ranked.held ? ', ' + esc(ranked.held) + ' withheld by policy' : '') + '.' : 'Ranking reported: ' + esc((ranked && ranked.error) || 'no change') + '.') + '</div>'
          + '<p style="font-size:.84rem;color:#475569">Nothing was deleted. Every figure comes from the scores on record; the next button proves it by reading the sheets back.</p>',
          '<button class="btn btn-outline" onclick="closeModal()">Close</button> <button class="btn btn-primary" onclick="closeModal();ResultProcessing.verify()">✅ Verify the sheets</button>');
        this.auditNow();
        return { ok: true, applied, ranked };
      } catch (e) {
        modal('❌ Processing stopped', '<div class="notice notice-error"><b>The server refused, so nothing was written.</b><br>' + esc(e.message) + '</div>'
          + '<p style="font-size:.84rem">The usual causes: no columns for this period, or a rehearsal-typed column. The audit above names both.</p>',
          '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
        return { ok: false, error: String(e.message || e) };
      }
    },
    async verify() {
      const db = S(), a = this.audit; if (!db || !a) return;
      try {
        const t = T();
        const r = await db.from('report_cards')
          .select('student_id,student_id_ref,student_name,class,term,session,percentage,position,attendance_present,attendance_total')
          .limit(5000);
        const rows = (r.data || []).filter(x => (t ? t.classEq(x.class, a.cls) && t.periodEq(x, { term: a.term, session: a.session }) : true));
        const byName = new Map(rows.map(x => [String(x.student_id || x.student_id_ref || x.student_name || '').toLowerCase(), x]));
        const table = a.learners.map(l => {
          const hit = byName.get(String(l.id || l.ref || l.name).toLowerCase()) || rows.find(x => String(x.student_name || '').toLowerCase() === String(l.name || '').toLowerCase());
          return '<tr><td>' + esc(l.name) + '</td><td>' + esc(hit && hit.percentage != null ? Number(hit.percentage).toFixed(1) + '%' : '—')
            + '</td><td>' + esc(hit && hit.position != null ? hit.position : '—')
            + '</td><td>' + esc(hit && hit.attendance_total ? (hit.attendance_present || 0) + '/' + hit.attendance_total : '—')
            + '</td><td>' + (hit ? '<span style="color:#166534">✓ on the sheet</span>' : '<span style="color:#b91c1c">✗ not built</span>') + '</td></tr>';
        }).join('');
        modal('✅ Sheets read back',
          '<div class="notice" style="background:' + (rows.length ? '#f0fdf4;border-color:#86efac;color:#166534' : '#fef2f2;border-color:#fecaca;color:#991b1b') + '"><b>' + rows.length + ' sheet(s) found</b> for ' + esc(a.cls) + ' · ' + esc(a.term) + ' · ' + esc(a.session) + '. These are the figures a parent will see.</div>'
          + '<div class="table-wrap" style="max-height:340px;overflow:auto"><table><thead><tr><th>Learner</th><th>Average</th><th>Position</th><th>Attendance</th><th>Sheet</th></tr></thead><tbody>' + table + '</tbody></table></div>',
          '<button class="btn btn-outline" onclick="closeModal()">Close</button> <button class="btn btn-primary" onclick="closeModal();location.href=\'report-cards.html\'">Open Report Cards</button>');
        return { ok: rows.length > 0, cards: rows.length, rows, missing: a.learners.filter(l => !rows.some(x => String(x.student_name || '').trim().toLowerCase() === String(l.name || '').trim().toLowerCase())).map(l => l.name) };
      } catch (e) {
        toastMsg('Could not read the sheets back: ' + e.message, 'danger', 9000);
        return { ok: false, cards: 0, rows: [], error: String(e.message || e) };
      }
    },

    /* ---------------- the printed audit ---------------- */
    printReport() {
      const a = this.audit; if (!a) return;
      const sc = global.SCHOOL || {};
      const rows = a.learners.map(l => '<tr><td>' + esc(l.name) + '</td><td>' + esc(l.ref || '') + '</td><td>' + l.marks + '/' + l.columns + '</td><td>'
        + (l.teacherComment ? '✓' : '—') + '</td><td>' + (l.affective || '—') + '</td><td>' + (l.psychomotor || '—') + '</td><td>'
        + (l.metrics ? '✓' : '—') + '</td><td>' + (l.attendance ? '✓' : '—') + '</td></tr>').join('');
      const html = '<!doctype html><html><head><meta charset="utf-8"><title>Result processing audit</title>'
        + '<style>body{font-family:Georgia,serif;margin:28px;color:#111}h1{font-size:18pt;margin:0}h2{font-size:12pt;margin:16px 0 6px}'
        + 'table{width:100%;border-collapse:collapse;font-size:9pt}th,td{border:1px solid #999;padding:4px 6px;text-align:left}th{background:#eee}'
        + '.m{font-size:9pt;color:#555}</style></head><body>'
        + '<h1>' + esc(sc.name || 'School') + '</h1><div class="m">Result processing audit · ' + esc(a.cls) + ' · ' + esc(a.term) + ' · ' + esc(a.session) + ' · ' + new Date(a.at).toLocaleString() + '</div>'
        + '<h2>Readiness</h2><div class="m">' + (a.ready ? (a.complete ? 'Every check passed.' : 'Processable, with the warnings below.') : 'NOT processable: ' + a.blockers.map(esc).join(' ')) + '</div>'
        + (a.warnings.length ? '<ul class="m">' + a.warnings.map(w => '<li>' + esc(w) + '</li>').join('') + '</ul>' : '')
        + '<h2>Per learner</h2><table><thead><tr><th>Learner</th><th>Admission</th><th>Marks</th><th>Teacher comment</th><th>Affective</th><th>Psychomotor</th><th>Metrics</th><th>Attendance</th></tr></thead><tbody>' + rows + '</tbody></table>'
        + '<h2>Columns</h2><table><thead><tr><th>Column</th><th>Subject</th><th>Max</th><th>Filled</th></tr></thead><tbody>'
        + a.columns.map(c => '<tr><td>' + esc(c.name) + '</td><td>' + esc(c.subject || '') + '</td><td>' + esc(c.max_mark) + '</td><td>' + c.filled + '/' + a.learners.length + '</td></tr>').join('')
        + '</tbody></table><p class="m">Prepared from the live database. No figure on this sheet is estimated.</p></body></html>';
      try {
        const w = window.open('', '_blank');
        if (!w) { toastMsg('Allow pop-ups to print the audit.', 'warning', 8000); return; }
        w.document.write(html); w.document.close();
        setTimeout(() => { try { w.focus(); w.print(); } catch (_) { } }, 300);
      } catch (e) { toastMsg('Could not open the print window: ' + e.message, 'danger'); }
    },

    /* ---------------- mounting ---------------- */
    fields() {
      return {
        cls: (document.getElementById('rp-class') || {}).value || '',
        term: (document.getElementById('rp-term') || {}).value || '',
        session: (document.getElementById('rp-session') || {}).value || ''
      };
    },
    async auditNow() {
      const host = document.getElementById('rp-body');
      const f = this.fields();
      if (host) host.innerHTML = '<div class="pulse">Reading every source the report card reads…</div>';
      try {
        const a = await this.runAudit(f.cls, f.term, f.session);
        if (host) this.render(host);
      } catch (e) {
        if (host) host.innerHTML = '<div class="card danger">Could not audit: ' + esc(e.message) + '</div>';
      }
    },
    /* round 64 (item 6) — terms and sessions are CHOSEN, never typed. The options come
       from what the school actually uses: the current period, every period the admin
       has designed columns for, and the academic calendar. A typed "first term" that
       does not exist was silently a different period from the one pushed into. */
    async _periodOptions(kind, current) {
      const want = String(current || '').trim();
      const seen = new Set();
      const list = [];
      const add = (v) => {
        const t = String(v == null ? '' : v).trim();
        if (!t || seen.has(t.toLowerCase())) return;
        seen.add(t.toLowerCase()); list.push(t);
      };
      add(want);
      if (kind === 'term') ['First Term', 'Second Term', 'Third Term'].forEach(add);
      else { const d = new Date(); const y = d.getMonth() >= 8 ? d.getFullYear() : d.getFullYear() - 1;
             [y + '/' + (y + 1), (y - 1) + '/' + y, (y + 1) + '/' + (y + 2)].forEach(add); }
      try {
        const r = await S().from('assessment_columns').select('term,session').limit(4000);
        ((r && r.data) || []).forEach(x => add(kind === 'term' ? x.term : x.session));
      } catch (_) { }
      try {
        const r2 = await S().from('academic_periods').select('*').limit(200);
        ((r2 && r2.data) || []).forEach(x => add(kind === 'term' ? (x.term || x.name) : x.session));
      } catch (_) { }
      if (!list.length) add(kind === 'term' ? 'First Term' : '2026/2027');
      return list.map(v => '<option value="' + esc(v) + '"' + (v.toLowerCase() === want.toLowerCase() ? ' selected' : '') + '>' + esc(v) + '</option>').join('');
    },

    /* ------------------------------------------------------------------
       round 70, item 13 — audit the DOCUMENTS, not the data.
       Renders the class broadsheet the school would print and audits what is
       on it: rows that are not this class's learners, missing learners,
       headings that are not subjects, arithmetic a parent can disprove.
       ------------------------------------------------------------------ */
    async auditSheets() {
      const cls = (document.getElementById('rp-class') || {}).value || '';
      const term = (document.getElementById('rp-term') || {}).value || '';
      const session = (document.getElementById('rp-session') || {}).value || '';
      const body = document.getElementById('rp-body');
      const say = (h) => { if (body) body.innerHTML = '<div class="card">' + h + '</div>'; };
      if (!global.SCSheetAudit) return say('<b>sheet-audit.js did not load.</b> Reload with Ctrl+Shift+R.');
      if (!cls) return say('<b>Choose a class first.</b>');
      if (!global.ReportEngine || !ReportEngine.renderClass) return say('<b>The report engine is not on this page.</b> Open Report Cards and run the audit there.');
      say('Rendering the class broadsheet for ' + esc(cls) + ' …');
      let html = '', roster = [], register = [];
      try {
        html = await ReportEngine.renderClass({ class: cls, term, session });
        const r = await S().from('students').select('full_name,admission_no,class,status').limit(8000);
        roster = (r.data || []).filter(x => String(x.class || '').trim().toLowerCase() === String(cls).trim().toLowerCase() && String(x.status || 'active').toLowerCase() !== 'left');
        const sub = await S().from('subjects').select('name').limit(2000);
        register = (sub.data || []).map(x => x.name).filter(Boolean);
      } catch (e) { return say('<b>Could not render the sheet:</b>' + esc((e && e.message) || e)); }
      if (typeof html !== 'string' || !html) return say('<b>The engine returned no sheet for ' + esc(cls) + '</b> — there are no marks to print yet.');
      const A = global.SCSheetAudit;
      const sheet = A.auditBroadsheet({ html, roster, register });
      const cardFindings = [];
      try {
        const names = await ReportEngine.listClassStudents({ class: cls, term, session });
        const first = names && names[0];
        if (first) {
          const cardHtml = await ReportEngine.renderStudent({ class: cls, term, session, student: first });
          const one = A.auditCard({ html: typeof cardHtml === 'string' ? cardHtml : '', name: first });
          cardFindings.push.apply(cardFindings, one.findings);
        }
      } catch (_) { }
      const all = (sheet.findings || []).concat(cardFindings);
      const sum = A.summarise(all);
      const rows = all.map(f => '<tr><td>' + esc(f.doc) + '</td><td>' + esc(f.severity) + '</td><td>' + esc(f.text) + '</td><td>' + esc(f.who || '') + '</td></tr>').join('');
      say('<h3 style="margin-top:0">🔎 Sheet audit — ' + esc(cls) + ' · ' + esc(term) + ' ' + esc(session) + '</h3>'
        + '<div style="font-weight:700;margin:6px 0;color:' + (sum.ok ? '#166534' : '#991b1b') + '">' + esc(sum.verdict) + '</div>'
        + '<p style="font-size:.84rem;color:#475569">' + sheet.stats.learners + ' row(s) · ' + sheet.stats.subjects + ' subject column(s) · ' + sheet.stats.blanks + ' blank cell(s) · class average ' + (sheet.stats.classAverage == null ? '—' : sheet.stats.classAverage + '%') + ' · ' + sum.blockers.length + ' blocker(s), ' + sum.warnings.length + ' warning(s)</p>'
        + (all.length ? '<div class="table-wrap"><table><thead><tr><th>Document</th><th>Severity</th><th>Finding</th><th>Learner</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
          : '<div class="notice notice-success">Nothing found. The documents match the data.</div>')
        + '<div style="margin-top:8px"><button class="btn btn-outline" id="rp-sweep-btn">🧹 Remove columns the system created</button> '
        + '<button class="btn btn-outline" id="rp-fixall-btn">🛠 Fix all safe issues</button> '
        + '<button class="btn btn-outline" onclick="ResultProcessing.pushSheetsCsv()">⬇ Export findings (CSV)</button></div>'
        + '<p style="font-size:.78rem;color:#64748b;margin-top:8px">Read-only. The audit renders the sheet the school would print and checks it; no mark was changed.</p>');
      global._lastSheetAudit = all;
      /* ==================================================================
         ROUND 77 (item 2) — THE BUTTON THAT DID NOTHING.
         ------------------------------------------------------------------
         These two buttons were written as
             onclick="RC.sweepInventedColumns&&RC.sweepInventedColumns()"
         and `RC.sweepInventedColumns` did not exist on RC. The `&&` guard meant the
         click produced NO error, NO toast and NO change — the panel looked alive and
         the sheets kept their faults, so the school pressed it again and again.

         They are now bound here, in one place, with a fallback chain and a visible
         result every time: whatever runs, the panel is re-audited afterwards and the
         before → after counts are printed. If nothing can run, the panel says exactly
         which script is missing instead of being silent.
         ================================================================== */
      const bind = (id, text, fn) => {
        const b = document.getElementById(id);
        if (!b) return;
        b.onclick = async () => {
          const was = b.textContent;
          b.disabled = true; b.textContent = '⏳ ' + text + '…';
          const slot = document.createElement('div');
          slot.id = 'rp-repair-out';
          if (body) { body.insertBefore(slot, body.firstChild); }
          let summary = null, err = '';
          try { summary = await fn(slot); } catch (e) { err = String((e && e.message) || e); }
          b.disabled = false; b.textContent = was;
          if (err) {
            if (slot) slot.innerHTML = '<div class="notice notice-error" style="margin:10px 0"><b>' + esc(text) + ' could not run:</b> ' + esc(err) + '<br><span style="font-size:.84rem">Nothing was changed. If this says a script is missing, reload with Ctrl+Shift+R.</span></div>';
            return;
          }
          /* the panel must show the repaired state, not the audit that provoked the repair */
          try { await this.auditSheets(); } catch (_) { }
          if (summary && !summary.__painted && slot) {
            slot.innerHTML = '<div class="notice" style="margin:10px 0;background:#f0fdf4;border-color:#86efac;color:#166534"><b>' + esc(text) + ' — done.</b> '
              + 'Headings the software created: ' + Number(summary.headingsBefore || 0) + ' → <b>' + Number(summary.headingsAfter || 0) + '</b> · '
              + 'junk subjects: ' + Number(summary.junkBefore || 0) + ' → <b>' + Number(summary.junkAfter || 0) + '</b>. '
              + 'The audit above is the re-read.</div>';
          }
        };
      };
      bind('rp-sweep-btn', 'Sweep', async (slot) => {
        const say = (h) => { if (slot) slot.innerHTML = h; };
        if (global.RC && typeof RC.sweepInventedColumns === 'function') {
          const out = await RC.sweepInventedColumns({ term, session, quiet: true, say, noReload: true });
          if (out) out.__painted = (slot && slot.innerHTML) ? true : false;
          return out || {};
        }
        if (global.ReportEngine && typeof ReportEngine.sweepInventedColumns === 'function') {
          const out = await ReportEngine.sweepInventedColumns({ term, session });
          return { headingsBefore: out.before, headingsAfter: out.remaining, junkBefore: 0, junkAfter: 0, __painted: false };
        }
        throw new Error('the repair is not loaded on this page (RC / ReportEngine)');
      });
      bind('rp-fixall-btn', 'Repair', async (slot) => {
        if (global.RC && typeof RC.fixEverythingSafe === 'function') { await RC.fixEverythingSafe(); return { __painted: true, headingsBefore: 0, headingsAfter: 0, junkBefore: 0, junkAfter: 0 }; }
        throw new Error('the safe repair is not loaded on this page (RC)');
      });
    },

    pushSheetsCsv() {
      const rows = global._lastSheetAudit || [];
      if (!rows.length) return;
      const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
      const csv = ['document,severity,finding,learner'].concat(rows.map(f => [f.doc, f.severity, f.text, f.who || ''].map(q).join(','))).join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      a.download = 'sheet-audit.csv';
      a.click();
    },

    /* ------------------------------------------------------------------
       round 70, item 4 — push attendance as a score, per class, into the
       attendance column the admin already has on every subject.
       Nothing is created; nothing is overwritten until the operator says so.
       ------------------------------------------------------------------ */
    async pushAttendanceScores() {
      const g = document.getElementById('rp-class');
      const cls = g && g.value;
      const term = (document.getElementById('rp-term') || {}).value || '';
      const session = (document.getElementById('rp-session') || {}).value || '';
      const body = document.getElementById('rp-body');
      const say = (h) => { if (body) body.innerHTML = '<div class="card">' + h + '</div>'; };
      if (!S()) return say('<b>No database connection.</b>');
      if (!cls) return say('<b>Choose a class first.</b>');
      if (!term || !session) return say('<b>Choose the term and session first</b> — an unperioded attendance push would land in the wrong sheet.');
      if (!global.SCAttendanceScore) return say('<b>attendance-score-push.js did not load.</b> Reload with Ctrl+Shift+R.');
      const A = global.SCAttendanceScore;
      say('Reading the register for ' + esc(cls) + ' …');
      let stu = [], att = [], cols = [], sc = [];
      try {
        stu = ((await S().from('students').select('id,full_name,admission_no,class,status').limit(8000)).data || [])
          .filter(s => String(s.class || '').trim().toLowerCase() === String(cls).trim().toLowerCase() && String(s.status || 'active').toLowerCase() !== 'left');
        const ids = stu.map(s => s.id);
        att = ((await S().from('attendance').select('*').limit(30000)).data || [])
          .filter(r => ids.indexOf(r.student_id) >= 0);
        cols = ((await S().from('assessment_columns').select('*').limit(3000)).data || [])
          .filter(c => { const k = String(c.class == null ? '' : c.class).trim(); return !k || k === '*' || k.toLowerCase() === String(cls).trim().toLowerCase(); });
        sc = ((await S().from('report_scores').select('column_id,student_id,score,subject').eq('term', term).eq('session', session).limit(30000)).data || []);
      } catch (e) { return say('<b>Could not read the register:</b> ' + esc(e && e.message || e)); }
      if (!att.length) return say('<div class="notice notice-error"><b>No attendance recorded for ' + esc(cls) + '.</b> Take the register first — a score cannot be invented from an empty register.</div>');
      /* school_settings is ONE ROW with named columns, not a key/value store —
         the old key/value read failed with 42703 and silently fell back to 45.
         Whatever the school records is used; 45 is only the default. */
      let openingDays = 45;
      try {
        const r = await S().from('school_settings').select('*').limit(1);
        const row = ((r && r.data) || [])[0] || {};
        const candidates = ['opening_days', 'term_opening_days', 'school_days', 'days_open'];
        for (const key of candidates) { if (Number(row[key]) > 0) { openingDays = Number(row[key]); break; } }
      } catch (_) { }
      const subjects = Array.from(new Set(cols.filter(c => c.subject).map(c => String(c.subject))));
      const existing = {};
      sc.forEach(r => { if (r && r.column_id && r.student_id) existing[r.student_id + '|' + r.column_id] = r.score; });
      /* V13.5 — hand the plan the roll so every line carries the learner's admission
         number: that number is part of the row's real unique key. */
      const p = A.plan({ klass: cls, term, session, rows: att, columns: cols, subjects, existing, openingDays, students: stu });
      p.term = term; p.session = session;
      const warn = p.counts.overwrite ? '\n\n⚠ ' + p.counts.overwrite + ' existing mark(s) WILL BE REPLACED by the attendance score.' : '';
      const miss = p.missingColumns.length ? '\n\nSubjects with no attendance column (they will be listed, not created): ' + p.missingColumns.join(', ') : '';
      if (!confirm('Push attendance scores for ' + cls + ' · ' + term + ' ' + session + '\n\n'
        + 'Sessions scored: ' + p.total + ' (' + p.openingDays + ' opening days × 2)\n'
        + 'New marks: ' + p.counts.insert + ' · already correct: ' + p.counts.unchanged + '\n'
        + 'Report-card columns this push creates: 0' + warn + miss + '\n\nContinue?')) return say('<b>Attendance push cancelled.</b> Nothing changed.');
      const res = await A.push(S(), p, { overwrite: true, onProgress: (n, t) => { const b = document.getElementById('rp-att-prog'); if (b) b.textContent = n + ' / ' + t; } });
      say('<h3 style="margin-top:0">🗓 Attendance → score</h3><div id="rp-att-prog"></div><pre style="white-space:pre-wrap;font-size:.86rem">' + esc(A.reportText(res)) + '</pre>');
      try { if (global.RC && RC.sweepInventedColumns) await RC.sweepInventedColumns(); } catch (_) { }
    },

    async mount(hostId) {
      const host = document.getElementById(hostId);
      if (!host) return;
      const cur = T() ? await T().resolve(global.sb) : { term: '', session: '', notices: [] };
      let classes = [];
      try { const r = await S().from('classes').select('name').order('name'); classes = (r.data || []).map(c => c.name); } catch (_) { }
      host.innerHTML = '<div class="card"><h3 style="margin-top:0">🧮 End-of-term result processing</h3>'
        + '<p style="color:var(--gray-600);font-size:.88rem;margin:4px 0 10px">One screen that answers the only question that matters before results day: <b>is this class ready to print?</b> It reads the same tables the report card reads — marks, domains, comments, health metrics, attendance — then processes and publishes, and proves the result by reading it back.</p>'
        + '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end">'
        + '<div class="form-group" style="margin:0"><label>Class</label><select class="form-select" id="rp-class">' + classes.map(c => '<option value="' + esc(c) + '">' + esc(c) + '</option>').join('') + '</select></div>'
        + '<div class="form-group" style="margin:0"><label>Term</label><select class="form-select" id="rp-term">' + await this._periodOptions('term', cur.term) + '</select></div>'
        + '<div class="form-group" style="margin:0"><label>Session</label><select class="form-select" id="rp-session">' + await this._periodOptions('session', cur.session) + '</select></div>'
        + '<button class="btn btn-primary" onclick="ResultProcessing.auditNow()">🔍 Audit this class</button>'
        + '<button class="btn btn-outline" onclick="RC.publishGate()" title="Ten checks per class; publishing is refused while a blocker remains">🔒 Publish gate — all classes</button>'
        + '<button class="btn btn-outline" onclick="RC.fixEverythingSafe()" title="Runs every safe repair, with a report">🛠 Fix all safe issues</button>'
        + '<button class="btn btn-outline" onclick="ResultProcessing.pushAttendanceScores()" title="45 opening days = 90 sessions; the score lands in the attendance column every subject already has">🗓 Push attendance scores → existing columns</button>'
        + '<button class="btn btn-outline" onclick="ResultProcessing.auditSheets()" title="Audits the printed broadsheet and a report card: membership, subjects, arithmetic, positions, crest">🔎 Audit the sheets</button>'
        + '<button class="btn btn-outline" onclick="SCSchoolReadiness&&SCSchoolReadiness.run()" title="Done, undone, errors and the adjustments generation will make — for every class, department and teacher">🏫 Whole-school readiness</button>'
        + '</div>'
        + (cur.complete ? '' : '<div class="notice notice-error" style="margin-top:8px"><b>No current period recorded.</b> Choose the term and session — the audit cannot guard a period-less push otherwise.</div>')
        + '</div><div id="rp-body"></div>';
      if (classes.length) this.auditNow();
    }
  };

  global.ResultProcessing = RP;
  if (typeof module !== 'undefined' && module.exports) module.exports = RP;
})(typeof window !== 'undefined' ? window : globalThis);
