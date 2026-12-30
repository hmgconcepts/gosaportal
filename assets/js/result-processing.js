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
      /* ROUND 104 — a heading that records no period belongs to the period on screen
         (the column decides the period; a blank is unrecorded, not another term). */
      const colInPeriod = (c) => (t && t.colPeriodEq ? t.colPeriodEq(c, { term, session }) : inPeriod(c));

      /* ROUND 103 — READ THE WHOLE SCHOOL, ONCE, IN ORDER.
         These reads stopped at 8,000 learners / 5,000 comments / 5,000 domain rows.
         A school past those figures had a verdict computed over part of its own data,
         so a repaired class could still read as incomplete on the next run. They page
         to the end now (SCRepair.readAll caches the sweep for the whole run) and they
         are asked for one after another rather than nine at a time, so a free-tier
         database is not asked to run nine statements at once. */
      /* ROUND 103 AUDIT — the cache is per WINDOW OF WORK, not per page session.
         `reuse: true` made a re-audit — the run the school does right after a repair —
         read the snapshots taken before the repair, so a fixed class kept its old
         verdict. Each run starts a new epoch, so the run shares one read with itself
         and sees what the previous run wrote. */
      const _DP = global.SCData;
      if (_DP && typeof _DP.newEpoch === 'function') { try { _DP.newEpoch(); } catch (_) { } }
      const _partial = [];
      const paged = async (table, select) => {
        if (global.SCRepair && global.SCRepair.readAll) {
          try {
            const rows = await global.SCRepair.readAll(db, table, { select: select, reuse: true });
            if (rows && rows.truncated) _partial.push(table + ' (' + rows.read + ' rows)');
            return { data: rows };
          } catch (_) { }
        }
        /* no repair reader on the page: page it here rather than trusting one capped
           call — .limit() obeys the server's own max-rows setting, not ours. A client
           that cannot window (an old build, or a stand-in in a test) still gets one
           honest read. */
        let canWindow = false;
        try { const q0 = db.from(table).select(select); canWindow = typeof q0.order === 'function' && typeof q0.range === 'function'; } catch (_) { }
        if (!canWindow) {
          try { const r0 = await db.from(table).select(select).limit(200000); return { data: (r0 && r0.data) || [] }; }
          catch (_) { return { data: [] }; }
        }
        const out = []; let from = 0;
        for (let guard = 0; guard < 400; guard++) {
          let r;
          try { r = await db.from(table).select(select).order('id', { ascending: true }).range(from, from + 999); }
          catch (_) { break; }
          if (r && r.error) break;
          const page = (r && r.data) || [];
          out.push.apply(out, page);
          if (page.length < 1000) break;
          from += 1000;
        }
        if (out.length >= 400000) _partial.push(table + ' (' + out.length + ' rows)');
        return { data: out };
      };
      const [studentsR, colsR, commentsR, affR, psyR, metricsR, rcR] = await (async () => {
        const list = [
          paged('students', 'id,full_name,admission_no,class,status'),
          paged('assessment_columns', 'id,class,subject,term,session,name,max_mark,position,cbt_assessment_type'),
          paged('report_comments', 'student_id,term,session,class_teacher_comment,principal_comment'),
          paged('affective_traits', 'student_id,term,session,ratings,data'),
          paged('psychomotor_traits', 'student_id,term,session,ratings,data'),
          paged('student_term_metrics', 'student_id,student_id_ref,student_name,class,term,session,height_cm,weight_kg'),
          paged('report_cards', 'student_id,student_id_ref,student_name,class,term,session,percentage,position,attendance_present,attendance_total')
        ];
        const out = [];
        for (const it of list) out.push(await it);
        return out;
      })();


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
      const cols = allCols.filter(c => _own(c) && colInPeriod(c));
      const otherCols = allCols.filter(c => _own(c) && !colInPeriod(c));

      /* scores: by column, so the period is decided by the column — exactly as
         the report card decides it */
      let scores = [];
      const offPeriod = [];          /* rows that name a period other than their heading's */
      if (cols.length) {
        const r = await db.from('report_scores').select('column_id,student_id,student_id_ref,student_name,subject,term,session,score').in('column_id', cols.map(c => c.id)).limit(20000).then(r => r, () => ({ data: [] }));
        scores = r.data || [];
        /* and a mark is only this class's business when its LEARNER is in this
           class — one school-wide column collects rows from every class */
        try{
          if (window.SCSubjects) scores = SCSubjects.gateToRoster(scores, students, { class: cls });
        }catch(_){ }
        /* ROUND 105 — A ROW THAT NAMES ANOTHER PERIOD IS NOT THIS HEADING'S MARK.
           The period is decided by the column, and a blank on the row is unrecorded (it
           belongs); a row that names Second Term inside a First Term heading is misfiled,
           so it is held out of the totals AND counted, with the fix named — instead of
           being silently added to the wrong term's sheet. */
        const _foldP = (v) => String(v == null ? '' : v).trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        scores = scores.filter(r => {
          const c = cols.find(x => String(x.id) === String(r.column_id)) || null;
          const ct = String(c && c.term == null ? '' : (c ? c.term : '')).trim();
          const cs = String(c && c.session == null ? '' : (c ? c.session : '')).trim();
          const rt = String(r.term == null ? '' : r.term).trim();
          const rs = String(r.session == null ? '' : r.session).trim();
          if (ct && rt && _foldP(rt) !== _foldP(ct)) { offPeriod.push({ id: r.id, row: rt, heading: ct, column: c && c.name }); return false; }
          if (cs && rs && _foldP(rs) !== _foldP(cs)) { offPeriod.push({ id: r.id, row: rs, heading: cs, column: c && c.name }); return false; }
          return true;
        });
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
      const R = (global.SCRepair) || null;
      const _base = (n) => R && R.baseName ? R.baseName(n) : String(n == null ? '' : n).replace(/\s*[·•]\s*merged\s*\d{4}-\d{2}-\d{2}\s*$/i, '').trim();
      const columns = cols.map(c => ({
        id: c.id, name: c.name, base: _base(c.name), subject: c.subject, max_mark: c.max_mark,
        merged: _base(c.name) !== String(c.name == null ? '' : c.name).trim(),
        wide: R ? R.isWide(c.class) : !String(c.class || '').trim(),
        klass: c.class || '', source: c.source || '',
        role: R ? R.roleOf(c.name) : '',
        filled: scores.filter(x => String(x.column_id) === String(c.id)).length,
        prepTyped: !!(c.cbt_assessment_type && /prep|rehears|mock|practice/i.test(String(c.cbt_assessment_type)))
      }));

      /* duplicate columns: same class/period/name, different ids — the fault in
         item 4, where a tutor's push created a new column instead of using the
         dedicated one */
      /* ROUND 89 — two columns are duplicates when they MEAN the same thing.
         "CA1" and "C/A 1" are one heading; so are "CBT EXAM" and
         "CBT EXAM · merged 2026-12-21". Grouping by spelling hid exactly the
         duplicates the school was reporting. */
      const byName = new Map();
      cols.forEach(c => {
        const nm = _base(c.name);
        const role = R ? R.roleOf(nm) : '';
        const k = role ? 'r:' + role : 'n:' + nm.trim().toLowerCase();
        byName.set(k, (byName.get(k) || []).concat([c]));
      });
      const duplicates = [...byName.values()].filter(g => g.length > 1).map(g => {
        const filled = g.map(c => scores.filter(x => String(x.column_id) === String(c.id)).length);
        /* the keeper is the FULLEST column — the one the sheet is already
           printing — so a merge never moves marks into an emptier duplicate. */
        let best = 0;
        filled.forEach((n, i) => { if (n > filled[best]) best = i; });
        const keepBase = _base(g[best].name);
        return { name: keepBase, subject: g[0].subject, ids: g.map(c => c.id), filled, keeper: g[best].id,
          names: g.map(c => c.name), garbled: g.some(c => _base(c.name) !== String(c.name || '').trim()),
          marks: filled.reduce((a, b) => a + b, 0) };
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
        offPeriod: offPeriod,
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
      /* ==================================================================
         ROUND 103 (item 6) — "REPAIR EVERYTHING THAT CAN BE REPAIRED" REPAIRED
         NOTHING, AND THE SAME SIX CLASSES CAME BACK BLOCKED.
         ------------------------------------------------------------------
         The verdict mixed two completely different things into one list:

           · DEFECTS — a duplicate heading, a "· merged <date>" suffix, a column typed
             as a rehearsal, an attendance figure that was never pushed although the
             register was taken. Software can fix these, and pressing Repair must make
             them disappear for good.

           · WORK — a register nobody took, a comment nobody wrote, a mark nobody
             entered, a height nobody measured. No repair can invent these; pretending
             otherwise is why the school pressed Repair and read the same screen again.

         They are now counted and shown apart, each with the one click that deals with
         it. A class is never described as "blocked" by work a teacher must do; it is
         described as "ready to print, with N things still to collect".
         ================================================================== */
      audit.defects = [];
      audit.work = [];
      const defect = (text, label, call) => audit.defects.push({ text: text, fix: { label: label, call: call } });
      const human = (text, label, call) => audit.work.push({ text: text, fix: label ? { label: label, call: call } : null });
      audit.mergedNames = columns.filter(c => c.merged).length;
      audit.panelWide = columns.filter(c => !c.wide).length;
      audit.blockers = [];
      audit.warnings = [];
      /* ROUND 103 AUDIT — a verdict computed over a PARTIAL read is not a verdict. If
         any table stopped at its row limit, the run is blocked and says which table and
         how far it got, instead of declaring a class ready from incomplete data. */
      audit.partialRead = _partial.slice();
      if (audit.partialRead.length) {
        audit.blockers.push('The school’s records could not be read in full: '
          + audit.partialRead.join(', ') + '. Nothing here can be trusted until the read is complete — '
          + 'narrow the work to one class and one term, then run the audit again.');
      }
      if (!columns.length) human('No report columns exist for this class and period.', '🛠 Design the report card', "location.href='report-cards.html'");
      if (!columns.length) audit.blockers.push('There are no report columns for ' + cls + ' · ' + term + ' · ' + session
        + (otherCols.length ? ' (' + otherCols.length + ' column(s) exist for a different period — run Settings → Academic periods)' : '')
        + '. Nothing can be processed until the columns exist.');
      if (!learners.length) human('No active learners are registered in this class.', '👥 Open the roll', "location.href='students.html'");
      if (!learners.length) audit.blockers.push('No active learners are registered in ' + cls + '.');
      if (audit.prepColumns.length) defect(audit.prepColumns.length + ' column(s) are typed as a rehearsal, so the database refuses every mark pushed into them.', '🔧 Clear the rehearsal type', 'ResultProcessing.repairPrepColumns()');
      if (audit.prepColumns.length) audit.warnings.push(audit.prepColumns.length + ' column(s) are typed as a rehearsal. A rehearsal may not carry a report mark, so pushes into them are refused. Repair clears the type.');
      if (duplicates.length) defect(duplicates.length + ' heading(s) exist more than once for this class — a mark can land in the copy the sheet does not read.', '👯 Merge them into one heading', 'ResultProcessing.mergeDuplicates()');
      if (duplicates.length) audit.warnings.push(duplicates.length + ' heading(s) exist more than once for this class — a mark can land in the copy the sheet does not read. “👯 Merge each pair into one column” fixes it and keeps every name.');
      if (audit.mergedNames) defect(audit.mergedNames + ' heading(s) still carry a “· merged <date>” suffix from an earlier merge.', '🧽 Tidy the template', 'ResultProcessing.tidyTemplate&&ResultProcessing.tidyTemplate()');
      if (audit.mergedNames) audit.warnings.push(audit.mergedNames + ' heading(s) still carry a “· merged <date>” suffix from an earlier merge — “🧽 Tidy the template” restores their own name.');
      if (learners.length && missingMarks.length === learners.length) human('No learner has a mark yet — the marks must be entered or pushed before this class can print.', '⌨️ Open the mark entry', "location.href='report-cards.html'");
      if (learners.length && missingMarks.length === learners.length) audit.blockers.push('No learner in ' + cls + ' has a mark in any column. Record or push marks first — there is nothing to process yet.');
      else if (missingMarks.length) audit.warnings.push(missingMarks.length + ' learner(s) have no mark in any column: ' + missingMarks.map(l => l.name).slice(0, 6).join(', ') + (missingMarks.length > 6 ? '…' : '') + '. They will print an empty sheet.');
      if (partial.length) audit.warnings.push(partial.length + ' learner(s) are missing at least one column.');
      if (audit.emptyColumns.length) audit.warnings.push(audit.emptyColumns.length + ' column(s) have no marks at all: ' + audit.emptyColumns.map(c => c.name).slice(0, 6).join(', ') + '.');
      if (audit.noTeacherComment.length) human(audit.noTeacherComment.length + ' learner(s) have no class teacher comment.', '💬 Write the comments', "(window.RC&&RC.openComments)?RC.openComments():location.href='report-cards.html'");
      if (audit.noTeacherComment.length) audit.warnings.push(audit.noTeacherComment.length + ' learner(s) have no class teacher comment.');
      if (audit.noAffective.length) human(audit.noAffective.length + ' learner(s) have no affective ratings.', '⭐ Rate the affective domain', "(window.RC&&RC.openComments)?RC.openComments():location.href='report-cards.html'");
      if (audit.noAffective.length) audit.warnings.push(audit.noAffective.length + ' learner(s) have no affective ratings.');
      if (audit.noPsychomotor.length) human(audit.noPsychomotor.length + ' learner(s) have no psychomotor ratings.', '🏃 Rate the psychomotor domain', "(window.RC&&RC.openComments)?RC.openComments():location.href='report-cards.html'");
      if (audit.noPsychomotor.length) audit.warnings.push(audit.noPsychomotor.length + ' learner(s) have no psychomotor ratings.');
      if (audit.noMetrics.length) human(audit.noMetrics.length + ' learner(s) have no height/weight recorded.', '📏 Record height and weight', "(window.RC&&RC.openComments)?RC.openComments():location.href='report-cards.html'");
      if (audit.noMetrics.length) audit.warnings.push(audit.noMetrics.length + ' learner(s) have no height/weight measured.');
      if (audit.noAttendance.length) {
        /* the register may exist even when the card has no figure: that IS a defect and
           one press fixes it. If no register exists at all it is work for the teacher. */
        const tookRegister = coverage && coverage.takenDays && coverage.takenDays.length;
        if (tookRegister) defect(audit.noAttendance.length + ' learner(s) have no attendance figure although this class has registers — the figure was never pushed into the column.', '🗓 Push attendance into the column', 'RC&&RC.pushAttendanceRun&&RC.pushAttendanceRun(false)');
        else human(audit.noAttendance.length + ' learner(s) have no attendance figure because this class has no register yet.', '📅 Take the register', "location.href='attendance.html'");
      }
      if (audit.noAttendance.length) audit.warnings.push(audit.noAttendance.length + ' learner(s) have no attendance figure on the sheet (push attendance, or check the register).');
      /* ROUND 105 — a mark that names a DIFFERENT term is held out of this sheet, and said
         so here. It is a defect (the repair can move it home) when its heading is the one
         the school uses; otherwise it is named for a person. Nothing is ever added to the
         wrong term silently. */
      if (audit.offPeriod && audit.offPeriod.length) {
        const names = [...new Set(audit.offPeriod.map(x => (x.column || '(no heading)') + ' → ' + x.row))].slice(0, 5).join(', ');
        defect(audit.offPeriod.length + ' mark(s) name a term or session that is not their heading’s (' + names + ') — they are NOT counted on this sheet.',
          '🕒 Repair the periods', "RC.fixEverythingSafe()");
        audit.warnings.push(audit.offPeriod.length + ' mark(s) carry a period other than their heading’s.');
      }
      if (coverage && coverage.missingDays && coverage.missingDays.length) human(coverage.missingDays.length + ' school day(s) in this term have no register at all.', '📅 Open the register', "location.href='attendance.html'");
      if (coverage && coverage.missingDays && coverage.missingDays.length) audit.warnings.push(coverage.missingDays.length + ' school day(s) in this term have no register at all.');
      audit.ready = audit.blockers.length === 0;
      /* ROUND 103 — two numbers the school can act on, instead of one verdict it cannot. */
      audit.canRepair = audit.defects.length;
      audit.humanWork = audit.work.length;
      audit.blockedByDefect = audit.defects.some(d => !!(d.fix && d.fix.call)) && audit.work.length === 0 ? false : audit.defects.length > 0;
      /* ROUND 103 AUDIT — a BLOCKER IS NOT A WORK ITEM AND NOT NOTHING.
         `grade` ignored the blocker list, so a class with a real blocker (no headings at
         all, no learners, or a record set that could not be read in full) was graded
         READY while `ready` was false, and the whole-school audit counted it among the
         classes "ready to print". A blocker now has its own grade, and READY means only
         READY. */
      audit.grade = audit.blockers.length ? 'BLOCKED'
        : (audit.defects.length ? 'DEFECT' : (audit.work.length ? 'WORK' : 'READY'));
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

      const fixRow = (x) => '<li style="margin:2px 0">' + esc(x.text)
        + (x.fix && x.fix.call ? ' <button class="btn btn-sm btn-primary" style="margin-left:6px" onclick="' + x.fix.call + '">' + esc(x.fix.label) + '</button>' : '')
        + '</li>';
      const split =
        '<div class="grid grid-2" style="gap:10px;margin-bottom:10px">'
        + this.card('🔧 The system can fix these — ' + (a.defects ? a.defects.length : 0) + ' item(s)', (a.defects && a.defects.length) ? 'warn' : 'ok',
          (a.defects && a.defects.length)
            ? '<div style="font-size:.83rem">These are defects, not missing work: pressing the button changes the database, and a re-audit must read zero.</div>'
              + '<ul style="margin:6px 0 0 18px;padding:0;font-size:.83rem;list-style:none">' + a.defects.slice(0, 10).map(fixRow).join('') + '</ul>'
              + (a.defects.length > 10 ? '<div style="font-size:.8rem;color:#64748b">…and ' + (a.defects.length - 10) + ' more of the same kind.</div>' : '')
            : '<div style="font-size:.83rem">Nothing to repair for this class and period.</div>')
        + this.card('👤 These need a person — ' + (a.work ? a.work.length : 0) + ' item(s)', (a.work && a.work.length) ? 'info' : 'ok',
          (a.work && a.work.length)
            ? '<div style="font-size:.83rem">No repair can invent these. Each one opens the screen where it is collected.</div>'
              + '<ul style="margin:6px 0 0 18px;padding:0;font-size:.83rem;list-style:none">' + a.work.slice(0, 10).map(fixRow).join('') + '</ul>'
              + (a.work.length > 10 ? '<div style="font-size:.8rem;color:#64748b">…and ' + (a.work.length - 10) + ' more.</div>' : '')
            : '<div style="font-size:.83rem">Every record this class needs has been collected.</div>')
        + '</div>';
      host.innerHTML = split +
        this.card(a.ready ? '✅ Processing can run' : '⛔ Processing cannot run yet',
          a.ready ? (a.complete ? 'ok' : 'warn') : 'bad',
          (a.ready ? (a.complete ? 'Every check passed for this class and period.' : 'The paperwork will print, but the gaps below are worth closing first.') : 'Fix the blockers first — a report built now would be wrong.')
          + (a.blockers.length ? list(a.blockers, x => esc(x)) : ''))
        + '<div class="grid grid-3" style="margin-bottom:10px">'
        + '<div class="card" style="text-align:center"><b style="font-size:1.7rem">' + a.learners.length + '</b><div style="font-size:.78rem;color:#475569">Active learners</div></div>'
        + '<div class="card" style="text-align:center"><b style="font-size:1.7rem">' + a.columns.length + '</b><div style="font-size:.78rem;color:#475569">Report columns this period</div></div>'
        + '<div class="card" style="text-align:center"><b style="font-size:1.7rem">' + a.scores + '</b><div style="font-size:.78rem;color:#475569">Score rows on record</div></div>'
        + '</div>'
        + this.card('📊 Marks per column — every heading is editable here', (a.emptyColumns.length || a.mergedNames || a.duplicates.length) ? 'warn' : 'ok',
          (a.mergedNames ? '<div class="notice" style="background:#fff7ed;border-color:#fed7aa;color:#9a3412;font-size:.84rem;margin-bottom:8px"><b>' + a.mergedNames + ' heading(s) carry a “· merged &lt;date&gt;” suffix</b> left by an old merge. The name is the column\'s identity — <button class="btn btn-sm btn-primary" onclick="ResultProcessing.tidyTemplate()">🧽 Tidy the template</button> restores every name, merges the real pairs and keeps every mark.</div>' : '')
          + (a.columns.length ? '<div style="overflow-x:auto"><table class="table" style="font-size:.83rem;min-width:640px"><thead><tr><th>Heading</th><th style="width:90px">Max</th><th style="width:120px">Applies to</th><th style="width:90px">Marks</th><th style="width:150px"></th></tr></thead><tbody>'
            + a.columns.map(c => '<tr>'
              + '<td><input class="form-input" id="rpcol-n-' + esc(String(c.id)) + '" value="' + esc(c.name) + '" style="min-width:170px">'
              + (c.merged ? '<div style="font-size:.72rem;color:#9a3412">reads “' + esc(c.base) + '” once tidied</div>' : '')
              + (c.role ? '<div style="font-size:.72rem;color:#64748b">counts as ' + esc((global.SCRepair && SCRepair.roleLabel ? SCRepair.roleLabel('r:' + c.role) : c.role)) + '</div>' : '')
              + '</td>'
              + '<td><input class="form-input" id="rpcol-m-' + esc(String(c.id)) + '" type="number" min="1" step="1" value="' + esc(String(c.max_mark == null ? '' : c.max_mark)) + '" style="width:80px"></td>'
              + '<td>' + (c.wide ? '<span class="badge badge-success" style="font-size:.72rem">every class</span>' : '<span class="badge badge-warning" style="font-size:.72rem" title="This heading belongs to ' + esc(c.klass) + ' only">' + esc(c.klass) + '</span>') + '</td>'
              + '<td>' + c.filled + ' / ' + a.learners.length + '<div style="margin-top:3px">' + this.bar(c.filled, a.learners.length) + '</div></td>'
              + '<td><button class="btn btn-sm btn-outline" onclick="ResultProcessing.saveColumn(\'' + esc(String(c.id)) + '\')">💾 Save</button>'
              + (c.wide ? '' : ' <button class="btn btn-sm btn-outline" onclick="ResultProcessing.widenColumn(\'' + esc(String(c.id)) + '\')" title="One heading for every class">🌐</button>')
              + '</td></tr>').join('')
            + '</tbody></table></div>'
            + '<p style="font-size:.78rem;color:#475569;margin:6px 0 0">Editing a name or a maximum never touches a mark. A maximum is the mark the heading is out of — this school marks <b>Assignment</b> out of <b>5</b>.</p>'
            : '<div style="font-size:.84rem">No columns.</div>')
        + '</div>')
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
          '<div style="font-size:.84rem">Two columns mean the same heading for this period. A mark can land in the copy the sheet does not read — this is the “a new column appeared” fault. Merging keeps the survivor\'s name <b>exactly as it is</b> and deletes nothing that holds a mark.</div>'
          + list(a.duplicates, d => esc(d.name) + ' <small>· ' + d.ids.length + ' column(s) · marks ' + d.filled.join(' / ') + (d.garbled ? ' · carries a “merged” suffix' : '') + '</small>')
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
      const db = S(), a = await this._ensureAudit();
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

    /* -------- one heading, one name, every mark kept (round 89) -------- */
    _period() { const g = (id) => ((document.getElementById(id) || {}).value || ''); return { term: g('rp-term'), session: g('rp-session') }; },
    async _tidy(dry) {
      const R = global.SCRepair;
      if (!R || !R.tidy) throw new Error('column-repair.js did not load. Reload with Ctrl+Shift+R.');
      const p = this._period();
      /* ROUND 99 — the run dialog hears about every duplicate pair as it is merged,
         instead of the screen sitting still for the whole tidy */
      const out = await R.tidy(S(), { term: p.term, session: p.session, dryRun: !!dry, assignmentMax: 5,
        progress: (this._tidyProgress && typeof this._tidyProgress === 'function') ? this._tidyProgress : null,
        /* ROUND 101 (item 7) — the ✋ button reaches into the engine */
        shouldStop: () => !!(window.SCStop && SCStop.requested) });
      /* ==================================================================
         ROUND 91 (items 6 / 12) — "🧽 Tidy the template is unresponsive and
         nothing seems to happen", "🔧 Merge each pair into one column does nothing".
         ------------------------------------------------------------------
         `SCRepair.tidy()` answers with a REPORT (renamed/merged/dropped/…, each a
         NUMBER, plus `plan`), and this helper handed that report to callers that
         read it as a PLAN (`plan.rename.length`, `plan.merge.length`).
         `plan.rename` is undefined on a report → "Cannot read properties of undefined
         (reading 'length')" → the preview died inside its own try/catch and the
         button looked dead; `plan.merge` was undefined → "✅ Nothing to merge" for a
         school that had duplicates on every class.
         The plan is now what the callers get, with the report kept beside it.
         ================================================================== */
      if (out && out.plan) {
        /* the PLAN's lists, plus the RUN's numbers — the callers name both ("5 heading
           names restored · 3 marks re-homed"), and a missing number would print as
           "undefined mark(s)" in the very report this round is about */
        return Object.assign({ message: out.message || out.plan.message || '' }, out.plan, {
          out: out,
          marksMoved: Number(out.marksMoved || 0), marksLeftInPlace: Number(out.marksLeftInPlace || 0),
          marksBefore: Number(out.marksBefore || 0), marksAfter: Number(out.marksAfter || 0),
          renamedCount: Number(out.renamed || 0), mergedCount: Number(out.merged || 0),
          widenedCount: Number(out.widened || 0), droppedCount: Number(out.dropped || 0),
          moved: Number(out.marksMoved || 0),
          skipped: out.skipped || out.plan.skip || [],
          raised: out.raised || [], dedupe: out.dedupe || null, stopped: !!out.stopped,
          errors: out.errors || []
        });
      }
      return out;
    },
    /* ==================================================================
       ROUND 91 (items 7 / 11 / 12) — "I press it and nothing happens."
       ------------------------------------------------------------------
       Six entry points on this panel began with `const a = this.audit; if (!a)
       return;` — so on a freshly-loaded page (audit not yet run) 🔧 Merge each
       pair into one column, ⚙️ Process results, 🔍 Dry run and the rest returned
       instantly, without a dialog, a toast, or a word. A guard that returns in
       silence is a dead button.
       From here on the audit is taken on demand, with a message first, and a
       failure to read the class is reported as a fault rather than swallowed.
       ================================================================== */
    async _ensureAudit() {
      if (this.audit) return this.audit;
      const body = document.getElementById('rp-body');
      if (body) body.innerHTML = '<div class="card"><b class="pulse">Reading this class before anything is changed…</b>'
        + '<div style="font-size:.82rem;color:#475569">Counts learners, columns, marks, comments, domains and the register. Nothing is written.</div></div>';
      try { await this.auditNow(); }
      catch (e) {
        const msg = String((e && e.message) || e);
        modal('❌ This class could not be read', '<div class="notice notice-error"><b>Nothing was changed.</b><p style="font-size:.86rem">'
          + esc(msg) + '</p><p style="font-size:.84rem">Press the button again once the page has finished loading; if it repeats, the class or the term above is not one this account can read.</p></div>',
          '<button class="btn btn-outline" onclick="closeModal()">Close</button>'
          + '<button class="btn btn-primary" onclick="closeModal();ResultProcessing.auditNow()">↻ Read the class again</button>');
        return null;
      }
      if (!this.audit) {
        modal('❌ The audit returned nothing', '<div class="notice notice-error"><b>Nothing was changed.</b> The audit ran but produced no result — usually a class that is not selected above.</div>',
          '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
        return null;
      }
      return this.audit;
    },
    async mergeDuplicates() {
      const a = await this._ensureAudit(); if (!a) return;
      const run = this._run('🔧 Merging each duplicate pair into one column', 'Nothing is renamed: the marks move into the column the sheet already prints.');
      if (run.expect) run.expect(3);
      const st0 = run.begin ? run.begin('🔎 Reading the headings this class prints, and every copy beside them') : null;
      let _pair = null;
      /* ROUND 102 (item 8 / 31) — A COUNT NEXT TO EVERY LINE.
         The screen that said "pair by pair" for eighty-four minutes never said which
         pair, how many there were, or how long the pass had been running. Every line
         now carries its number and the engine's own elapsed clock, and a stop request
         is honoured between pairs instead of after all of them. */
      let _pairs = 0;
      this._tidyProgress = (msg) => {
        try {
          _pairs++;
          if (!_pair && run.begin) _pair = run.begin('🔧 Merging the duplicates, pair by pair');
          if (_pair) _pair.note('pair ' + _pairs + ' · ' + msg);
        } catch (_) { }
      };
      let plan;
      try { plan = await this._tidy(true); }
      catch (e) {
        if (st0 && st0.fail) st0.fail(String(e.message || e));
        modal('❌ Nothing merged', '<div class="notice notice-error">' + esc(e.message) + '</div>', '<button class="btn btn-outline" onclick="closeModal()">Close</button>'); return { ok: false, error: String(e.message || e) }; }
      if (st0) st0.end(((plan && plan.merge) || []).length + ' pair(s) to merge');
      if (run.pctTo) run.pctTo(40);
      if (!plan.merge || !plan.merge.length) {
        /* ROUND 93 (item 28) — "🔧 Merge each pair into one column does nothing."
           It answered "nothing to merge" without ever saying WHY, and when a pair was
           held back on purpose (a copy that still holds a mark, a heading another class
           owns, a heading this sheet does not print) the reason lived in `plan.skip` and
           never reached the screen. Every refusal is now named, so the screen either
           merges or explains. */
        const skips = plan.skip || [];
        const html = '<div class="notice" style="background:#f0fdf4;border-color:#86efac;color:#166534"><b>Every heading this class prints already has one column.</b> '
          + esc(plan.message || '') + '</div>'
          + (skips.length
              ? '<div class="notice" style="background:#fffbeb;border-color:#fcd34d;color:#78350f;margin-top:8px"><b>' + skips.length + ' pair(s) were deliberately left alone:</b>'
                + '<ul style="margin:6px 0 0 18px;font-size:.84rem">' + skips.slice(0, 20).map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>'
                + '<p style="font-size:.83rem;margin:6px 0 0">None of these is a failure. A copy that still holds a mark, or a heading another class owns, is left exactly as it is — '
                + 'no mark is ever deleted to make a merge look tidy.</p></div>'
              : '')
          + '<p style="font-size:.83rem;color:#475569">The template was read just now; a second press reads the same answer.</p>';
        modal(skips.length ? '🔧 Nothing merged — and every reason' : '✅ Nothing to merge', html,
          '<button class="btn btn-outline" onclick="closeModal()">Close</button>'
          + '<button class="btn btn-outline" onclick="closeModal();ResultProcessing.deleteDuplicateHeadings()">🗑 Delete the duplicates that hold nothing of their own</button>'
          + '<button class="btn btn-primary" onclick="closeModal();ResultProcessing.tidyTemplate()">🧽 Tidy the template instead</button>');
        return { ok: true, moved: 0, merged: 0 };
      }
      const lines = plan.merge.map(m => '· “' + m.fromName + '” (' + (m.fromClass || 'every class') + ') → “' + m.toName + '” — ' + m.marks + ' mark(s)').join('\n');
      if (!ask('Merge ' + plan.merge.length + ' duplicate heading column(s) into the one the sheet already prints?\n\n' + lines
        + '\n\nNo column is renamed. Marks are moved, an identical cell already present in the survivor is kept as it is, and a duplicate is deleted only when it is left completely empty.')) return { ok: false, cancelled: true };
      if (run.pctTo) run.pctTo(60);
      let out;
      try { out = await this._tidy(false); }
      catch (e) { this._tidyProgress = null; modal('❌ Merge failed', '<div class="notice notice-error">' + esc(e.message) + '</div>', '<button class="btn btn-outline" onclick="closeModal()">Close</button>'); return { ok: false, error: String(e.message || e) }; }
      this._tidyProgress = null;
      if (_pair) _pair.end(((out && out.mergedCount) || (out && out.merged) || 0) + ' duplicate(s) merged ');
      /* the proof: ask the same question again, from the database */
      let left = null, leftErr = '';
      try { const again = await this._tidy(true); left = (again.merge || []).length; } catch (e) { leftErr = String(e.message || e); }
      if (run.pctTo) run.pctTo(100);
      const verifyHtml = leftErr
        ? '<div class="notice" style="background:#fffbeb;border-color:#fcd34d;color:#78350f"><b>Merged, but it could not be re-read to prove it:</b> ' + esc(leftErr) + '. Press the button again.</div>'
        : (left
            ? '<div class="notice" style="background:#fffbeb;border-color:#fcd34d;color:#78350f"><b>' + left + ' pair(s) are still separate</b> — a fresh read just now. Press again; each press merges what it can, and nothing is ever forced.</div>'
            : '<div class="notice" style="background:#f0fdf4;border-color:#86efac;color:#166534"><b>Verified by a second read: no duplicate pair is left.</b> Pressing this button again will report the same zero.</div>');
      modal((out.errors && out.errors.length) ? '🔧 Merged — with notes' : '🔧 Merged',
        verifyHtml +
        '<div class="notice" style="background:#f0fdf4;border-color:#86efac;color:#166534"><b>' + esc(out.message) + '</b> No heading was renamed.</div>'
        + ((out.skipped && out.skipped.length) ? '<ul style="font-size:.83rem">' + out.skipped.map(x => '<li>kept as it is — ' + esc(x) + '</li>').join('') + '</ul>' : '')
        + ((out.errors && out.errors.length) ? '<div style="font-size:.83rem"><b>Notes:</b><ul>' + out.errors.slice(0, 10).map(b => '<li>' + esc(b) + '</li>').join('') + '</ul></div>' : ''),
        '<button class="btn btn-primary" onclick="closeModal();ResultProcessing.auditNow()">↻ Re-audit this class</button>');
      return { ok: true, moved: out.marksMoved, merged: out.merged };
    },

    /* ==================================================================
       ROUND 102 (item 8) — "CAN WE NOT JUST DELETE THE EXTRA ATTENDANCE COLUMNS?"
       ------------------------------------------------------------------
       Yes, for most of them. A duplicated heading that holds no mark, or whose every
       mark is already printed by the surviving heading with the same figure, can be
       removed without changing a single figure on a card. Only a copy that holds a
       mark the survivor does NOT have needs a merge — and the screen now says how
       many of those there are before you press anything, so "merge" stops looking
       endless: usually it is zero, and the rest is one deletion.
       ================================================================== */
    async deleteDuplicateHeadings() {
      const run = this._run('🗑 Deleting the duplicate headings that hold nothing of their own',
        'A heading that holds no mark, or only copies of marks the printed heading already has, is removed. Nothing that prints on a card changes.');
      const st = run.begin ? run.begin('🔎 Reading every heading and counting its marks') : null;
      let plan;
      try {
        plan = await SCRepair.purgeDuplicates(window.sb, { term: (this.ctx || {}).term, session: (this.ctx || {}).session, dryRun: true });
      } catch (e) {
        if (st) st.fail(String(e.message || e));
        run.end('<div class="notice notice-error"><b>Nothing was changed:</b> ' + esc(String(e.message || e)) + '</div>', '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
        return;
      }
      if (st) st.end(plan.groups + ' group(s) of duplicate headings');
      const nothing = !(plan.emptyDeleted || plan.copiesDeleted);
      const body = '<div class="notice" style="background:' + (nothing ? '#fffbeb;border-color:#fcd34d;color:#78350f' : '#f0fdf4;border-color:#86efac;color:#166534') + '">'
        + '<b>' + esc(plan.message) + '</b></div>'
        + (plan.needMerge && plan.needMerge.length
            ? '<div class="notice" style="margin-top:8px;background:#fff7ed;border-color:#fdba74;color:#7c2d12"><b>' + plan.needMerge.length + ' heading(s) are NOT safely deletable</b> — each holds a mark the printed heading does not have, so a merge is the only honest way:<ul style="margin:6px 0 0 18px;font-size:.84rem">'
              + plan.needMerge.slice(0, 8).map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></div>'
            : '')
        + '<p style="font-size:.83rem;color:#475569;margin-top:8px">Every row that is removed is copied to the 🗄 Recycle bin first, so any of it can be put back. No mark that the card prints is touched.</p>';
      run.end(body,
        (nothing ? '' : '<button class="btn btn-primary" onclick="closeModal();ResultProcessing.confirmDeleteDuplicateHeadings()">🗑 Delete the ' + (plan.emptyDeleted + plan.copiesDeleted) + ' safely</button>')
        + '<button class="btn btn-outline" onclick="closeModal();ResultProcessing.mergeDuplicates()">🔧 Merge instead</button>'
        + '<button class="btn btn-outline" onclick="closeModal()">Cancel</button>',
        nothing ? '🗑 Nothing can be deleted safely' : '🗑 ' + (plan.emptyDeleted + plan.copiesDeleted) + ' heading(s) can go without changing a figure');
    },
    async confirmDeleteDuplicateHeadings() {
      const run = this._run('🗑 Removing the duplicate headings', 'Every removed row is copied to the recycle bin first.');
      const st = run.begin ? run.begin('🗑 Working') : null;
      let out;
      try {
        out = await SCRepair.purgeDuplicates(window.sb, { term: (this.ctx || {}).term, session: (this.ctx || {}).session,
          progress: (m) => { try { if (st) st.note(m); } catch (_) { } } });
      } catch (e) {
        if (st) st.fail(String(e.message || e));
        run.end('<div class="notice notice-error"><b>Stopped:</b> ' + esc(String(e.message || e)) + '</div>', '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
        return;
      }
      if (st) st.end((out.emptyDeleted + out.copiesDeleted) + ' heading(s) removed · ' + out.rowsBinned + ' row(s) in the bin');
      const left = out.stillDuplicated;
      run.end('<div class="notice" style="background:' + (left ? '#fffbeb;border-color:#fcd34d;color:#78350f' : '#f0fdf4;border-color:#86efac;color:#166534') + '">'
        + '<b>' + esc(out.message) + '</b></div>'
        + (out.errors && out.errors.length ? '<div class="notice notice-error" style="margin-top:8px"><b>What did not go through:</b><ul style="margin:6px 0 0 18px;font-size:.84rem">' + out.errors.slice(0, 8).map(e => '<li>' + esc(e) + '</li>').join('') + '</ul></div>' : '')
        + '<p style="font-size:.82rem;color:#475569;margin-top:8px">Pressing this again on a clean class finds nothing to delete — that is the proof it stuck.</p>',
        '<button class="btn btn-outline" onclick="closeModal();RC.openQuarantine()">🗄 Recycle bin</button>'
        + '<button class="btn btn-primary" onclick="closeModal();ResultProcessing.auditNow()">↻ Re-audit this class</button>',
        left ? '🗑 Removed — and what is left' : '✅ Done — no duplicate heading left');
      try { this.load(); } catch (_) { }
    },

    /* 🧽 the one button that puts the whole template back in order */
    /* ROUND 93 (items 21 / 28) — A CLOCK, AND A SECOND READ.
       "🧽 Tidy the template" and "🔧 Merge each pair into one column" both did their
       work behind a preview and then declared success in a sentence — with no clock
       while the marks were being moved, and no proof afterwards. On a school with a
       few hundred headings and thousands of marks that is a frozen screen; and a
       claim of "a second run changes nothing" that nobody had checked. Both buttons
       now report each stage, and after writing they read the template AGAIN and print
       what is left. Zero is the proof; a number above zero is the next press. */
    _run(title, sub) {
      try { if (window.RC && typeof RC._run === 'function') return RC._run(title, sub); } catch (_) { }
      try { if (window.SCRun) return new SCRun(title, sub || ''); } catch (_) { }
      return { begin() { return { end() { }, fail() { } }; }, expect() { }, pctTo() { }, end() { }, log() { } };
    },
    async tidyTemplate() {
      const run = this._run('🧽 Tidy the template', 'Reading every heading, every duplicate copy and every mark — nothing is written in this step.');
      if (run.expect) run.expect(2);
      const st = run.begin ? run.begin('🔎 Reading the template and the marks it carries') : null;
      let plan;
      try { plan = await this._tidy(true); }
      catch (e) {
        if (st && st.fail) st.fail(String(e.message || e));
        modal('❌ Nothing changed', '<div class="notice notice-error">' + esc(e.message) + '</div>', '<button class="btn btn-outline" onclick="closeModal()">Close</button>'); return { ok: false }; }
      if (st) st.end('read');
      if (run.pctTo) run.pctTo(80);
      /* ROUND 101 (items 22 / 24) — THE COPIES INSIDE A HEADING.
         A duplicate COLUMN is only half the duplication. `report_scores` can hold several
         rows for the same learner in the same heading (the sheet then prints "39 / 18"),
         and the preview never counted them, so "the template is already tidy" could be
         true while the marks were still duplicated. The preview counts both. */
      let dupRows = null;
      try {
        if (window.SCRepair && SCRepair.dedupeMarks) {
          const d = await SCRepair.dedupeMarks(S(), { term: (this._period() || {}).term, session: (this._period() || {}).session, dryRun: true });
          if (d && !d.errors.length) dupRows = { extra: d.extra, before: d.rowsBefore, after: d.cellsAfter };
        }
      } catch (_) { dupRows = null; }
      const nothing = !plan.rename.length && !plan.merge.length && !plan.widen.length && !plan.drop.length
        && !(dupRows && dupRows.extra > 0);
      if (nothing) {
        modal('✅ The template is already tidy', '<div class="notice" style="background:#f0fdf4;border-color:#86efac;color:#166534"><b>' + esc(plan.message) + '</b></div>', '<button class="btn btn-primary" onclick="closeModal()">Close</button>');
        return { ok: true, nothing: true };
      }
      const body = '<div class="notice" style="background:#f0f9ff;border-color:#bae6fd;color:#075985"><b>This is a preview. Nothing has been written yet.</b></div>'
        + (dupRows && dupRows.extra
            ? '<div class="notice" style="background:#fffbeb;border-color:#fcd34d;color:#78350f;margin:6px 0"><b>' + dupRows.extra
              + ' duplicate mark row(s)</b> — the same learner’s cell stored more than once (' + dupRows.before + ' rows where '
              + dupRows.after + ' cells exist). The sheet prints these as "39 / 18". Applying moves the copies to the 🗄 Recycle bin; no mark is lost.</div>'
            : '')
        + '<div style="font-size:.85rem;margin:6px 0"><b>' + plan.rename.length + '</b> name(s) restored · <b>' + plan.merge.length + '</b> duplicate column(s) merged · <b>' + plan.widen.length + '</b> heading(s) made school-wide · <b>' + plan.drop.length + '</b> empty duplicate(s) deleted</div>'
        + (plan.rename.length ? '<div style="font-size:.82rem;margin-top:6px"><b>Names</b><ul>' + plan.rename.slice(0, 20).map(r => '<li>' + esc(r.from) + ' → <b>' + esc(r.to) + '</b>' + (r.maxOnly ? ' <small>(max → ' + esc(r.max_mark) + ')</small>' : '') + '</li>').join('') + '</ul></div>' : '')
        + (plan.merge.length ? '<div style="font-size:.82rem;margin-top:6px"><b>Merges (survivors keep their name)</b><ul>' + plan.merge.slice(0, 20).map(m => '<li>' + esc(m.fromName) + ' <small>(' + (m.marks || 0) + ' mark(s), ' + esc(m.fromClass || 'every class') + ')</small> → <b>' + esc(m.toName) + '</b></li>').join('') + '</ul></div>' : '')
        + (plan.drop.length ? '<div style="font-size:.82rem;margin-top:6px">Empty duplicates to delete: <b>' + plan.drop.length + '</b> — none of them holds a mark.</div>' : '')
        + (plan.skip.length ? '<div style="font-size:.82rem;margin-top:6px;color:#9a3412">' + plan.skip.map(esc).join('<br>') + '</div>' : '');
      modal('🧽 Tidy the template — preview', body,
        '<button class="btn btn-outline" onclick="closeModal()">Cancel</button> '
        + '<button class="btn btn-primary" onclick="closeModal();ResultProcessing.applyTidy()">🧽 Apply — no column renamed, no mark lost</button>');
      return { ok: true, dry: true, plan };
    },
    async applyTidy() {
      const run = this._run('🧽 Tidying the template', 'Restoring names, merging copies that mean the same heading, and making every heading school-wide. No mark is rewritten.');
      if (run.expect) run.expect(3);
      const st0 = run.begin ? run.begin('✍ Tidying — every write is listed when it finishes') : null;
      let out;
      try { out = await this._tidy(false); }
      catch (e) { modal('❌ Nothing changed', '<div class="notice notice-error">' + esc(e.message) + '</div>', '<button class="btn btn-outline" onclick="closeModal()">Close</button>'); return { ok: false }; }
      if (st0) st0.end('written');
      if (run.pctTo) run.pctTo(60);
      /* the proof: ask the same question again, from the database */
      const stV = run.begin ? run.begin('🔁 Reading the template back — the question a second run would ask') : null;
      let left = null, leftErr = '';
      try {
        const again = await this._tidy(true);
        left = (again.rename || []).length + (again.merge || []).length + (again.widen || []).length + (again.drop || []).length;
      } catch (e) { leftErr = String(e.message || e); }
      this._tidyVerify = { left: left, err: leftErr };
      if (stV) stV.end(leftErr ? ('could not re-read: ' + leftErr) : (left + ' item(s) left'));
      if (run.pctTo) run.pctTo(100);
      const rr = (out && out.raised) || [];
      const dd = out && out.dedupe;
      modal('🧽 Template tidied',
        '<div class="notice" style="background:#f0fdf4;border-color:#86efac;color:#166534"><b>' + esc(out.message) + '</b></div>'
        + (dd ? '<div class="notice" style="background:#eff6ff;border-color:#bfdbfe;color:#1e3a8a;margin-top:8px"><b>One mark per learner, per heading:</b> '
            + dd.deleted + ' duplicate row(s) retired' + (dd.binned ? ' (' + dd.binned + ' copied to the 🗄 Recycle bin first)' : '')
            + ' · rows ' + dd.rowsBefore + ' → ' + dd.rowsAfter
            + (dd.stillDuplicate != null ? ' · duplicate cells left: <b>' + dd.stillDuplicate + '</b>' : '')
            + (dd.failed ? ' · <b>' + dd.failed + ' could not be retired</b>' : '') + '</div>' : '')
        + (rr.length ? '<div class="notice" style="background:#fffbeb;border-color:#fcd34d;color:#78350f;margin-top:8px"><b>'
            + rr.length + ' heading maximum(s) raised</b> so a mark the school had already recorded could be filed: '
            + esc(rr.map(x => x.name + ' ' + x.from + ' → ' + x.to).join(', ')) + '. No mark was changed.</div>' : '')
        + (out && out.stopped ? '<div class="notice" style="background:#fef2f2;border-color:#fca5a5;color:#7f1d1d;margin-top:8px"><b>Stopped at your request.</b> What was written is listed above; press again to continue from here.</div>' : '')
        + ((out.errors && out.errors.length) ? '<div style="font-size:.83rem"><b>Notes (nothing was deleted to make these go away):</b><ul>' + out.errors.slice(0, 10).map(b => '<li>' + esc(b) + '</li>').join('') + '</ul></div>' : '')
        + (this._tidyVerify
            ? (this._tidyVerify.err
                ? '<div class="notice" style="background:#fffbeb;border-color:#fcd34d;color:#78350f"><b>Tidied, but it could not be re-read to prove it:</b> ' + esc(this._tidyVerify.err) + '. Press 🧽 again — the second run reads the same template.</div>'
                : (this._tidyVerify.left
                    ? '<div class="notice" style="background:#fffbeb;border-color:#fcd34d;color:#78350f"><b>' + this._tidyVerify.left + ' item(s) are still out of order</b> — a fresh read just now. Press 🧽 again; each press converges.</div>'
                    : '<div class="notice" style="background:#f0fdf4;border-color:#86efac;color:#166534"><b>Verified by a second read: nothing is left to tidy.</b> A second press will report the same zero, so nothing can come back.</div>'))
            : '')
        + '<p style="font-size:.82rem;color:#475569">Every heading now has one name and applies to every class.</p>',
        '<button class="btn btn-primary" onclick="closeModal();ResultProcessing.auditNow()">↻ Re-audit this class</button>'
        + ' <button class="btn btn-outline" onclick="closeModal();if(window.RC&&RC.gotoCols)RC.gotoCols()">Open the column editor</button>');
      return { ok: true, out };
    },

    /* one heading, edited in place — never a copy, never a new column */
    async saveColumn(id) {
      const R = global.SCRepair;
      const nEl = document.getElementById('rpcol-n-' + id), mEl = document.getElementById('rpcol-m-' + id);
      if (!R || !R.setColumn) { toast('column-repair.js did not load — reload with Ctrl+Shift+R.', 'error'); return { ok: false }; }
      const r = await R.setColumn(S(), id, { name: nEl ? nEl.value : null, max_mark: mEl ? mEl.value : null });
      if (!r.ok) { toast(r.error, 'error'); return r; }
      toast('Heading saved.', 'success');
      await this.auditNow();
      return r;
    },
    async widenColumn(id) {
      try {
        const r = await S().from('assessment_columns').update({ class: '' }).eq('id', id);
        if (r && r.error) throw new Error(r.error.message || String(r.error));
        toast('This heading now applies to every class.', 'success');
        await this.auditNow();
      } catch (e) { toast(String(e.message || e), 'error'); }
    },

    /* ---------------- processing ---------------- */
    async callRecompute(dry) {
      const db = S(), a = this.audit;
      const r = await db.rpc('sc_reports_recompute', { p_class: a.cls, p_term: a.term, p_session: a.session, p_dry_run: !!dry });
      if (r.error) throw new Error(r.error.message);
      return r.data || {};
    },
    async dryRun() {
      const a = await this._ensureAudit(); if (!a) return;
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
      const db = S(), a = await this._ensureAudit(); if (!a) return;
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
      const a = this.audit;
      if (!a) {
        modal('🖨 Nothing to print yet', '<div class="notice" style="background:#fffbeb;border-color:#fcd34d;color:#78350f"><b>The audit has not been run for this class.</b>'
          + '<p style="font-size:.86rem">Press <b>🔎 Audit this class</b> first — the printed report is the audit, on paper.</p></div>',
          '<button class="btn btn-outline" onclick="closeModal()">Close</button>'
          + '<button class="btn btn-primary" onclick="closeModal();ResultProcessing.auditNow()">🔎 Audit this class, then print</button>');
        return;
      }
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
      /* ================================================================
         ROUND 108 — THE TERM BOX IS NOT A HEADING BOX (the school's own screenshot).
         This list added every `assessment_columns.term` verbatim, and the Assignment
         and Attendance screens write their PURPOSE into that column — so "Assignment"
         and "Attendance" were offered as periods. Choosing one asked for a term no
         register has and the audit came back empty, which looks exactly like lost marks.
         A period now has to look like one (SCTerm.isTerm / isSession, the one rule the
         whole product shares). The headings' own words are still honoured when they are
         real periods — "First Term 2026/2027" survives; "Assignment" never appears.
         ================================================================ */
      const T2 = (typeof window !== 'undefined' && window.SCTerm) || null;
      const looksRight = (v) => {
        const t = String(v == null ? '' : v).trim();
        if (!t) return false;
        if (T2 && (T2.isTerm || T2.isSession)) return kind === 'term' ? !!T2.isTerm(t) : !!T2.isSession(t);
        return kind === 'term' ? /\bterm\b/i.test(t) : /^\d{4}\s*[/-]\s*\d{4}$/.test(t);
      };
      const dropped = [];
      try {
        const r = await S().from('assessment_columns').select('term,session').order('id',{ascending:true}).limit(4000);
        ((r && r.data) || []).forEach(x => {
          const v = kind === 'term' ? x.term : x.session;
          if (!String(v == null ? '' : v).trim()) return;
          if (looksRight(v)) add(v); else dropped.push(String(v).trim());
        });
      } catch (_) { }
      try {
        /* `academic_periods` has no `name` column — asking for one is error 42703, and the
           whole list would have fallen back to the defaults in silence. */
        const r2 = await S().from('academic_periods').select('id,term,session').limit(200);
        ((r2 && r2.data) || []).forEach(x => {
          const v = kind === 'term' ? (x.term || x.name) : x.session;
          if (looksRight(v)) add(v);
        });
      } catch (_) { }
      /* the school is told, once, that a heading's word was not treated as a period */
      this._droppedPeriods = this._droppedPeriods || {};
      this._droppedPeriods[kind] = Array.from(new Set(dropped));
      if (!list.length) add(kind === 'term' ? 'First Term' : '2026/2027');
      return list.map(v => '<option value="' + esc(v) + '"' + (v.toLowerCase() === want.toLowerCase() ? ' selected' : '') + '>' + esc(v) + '</option>').join('');
    },

    /* ------------------------------------------------------------------
       round 70, item 13 — audit the DOCUMENTS, not the data.
       Renders the class broadsheet the school would print and audits what is
       on it: rows that are not this class's learners, missing learners,
       headings that are not subjects, arithmetic a parent can disprove.
       ------------------------------------------------------------------ */
    /* ======================================================================
       ROUND 109 (item 6) — ONE AUDIT AT A TIME, AND A PANEL THAT MOVES FROM THE FIRST
       SECOND.
       ----------------------------------------------------------------------
       Two faults, both of them "endless, nothing happened":

       · The first repaint waited for the two-second heartbeat, so a press showed the
         OLD panel (or nothing) until the heartbeat fired — the school pressed again.
       · Nothing refused a second press. Each press started its own render, so four
         presses on a dead-looking screen rendered four broadsheets at once, which made
         the page slower still and looked, correctly, like an endless button.

       The audit is now guarded (a press while one is running is answered in words and
       does nothing) and painted the instant it starts.
       ====================================================================== */
    async auditSheets() {
      if (this._auditBusy) {
        const body = document.getElementById('rp-body');
        const secs = Math.max(0, Math.round((Date.now() - (this._auditSince || Date.now())) / 1000));
        if (body) body.innerHTML = '<div class="card"><div class="notice" style="background:#eff6ff;border-color:#93c5fd;color:#1e3a8a">'
          + '<b>An audit is already running' + (secs ? ' (' + secs + 's so far)' : '') + '.</b> '
          + 'This press did nothing — it did not start a second one. The list below is live; it finishes on its own and offers '
          + '“Try again” if a step runs past its ceiling.</div>'
          + (this._auditPanel || '') + '</div>';
        return;
      }
      this._auditBusy = true;
      this._auditSince = Date.now();
      try { return await this._auditSheetsRun(); }
      finally { this._auditBusy = false; }
    },
    async _auditSheetsRun() {
      const cls = (document.getElementById('rp-class') || {}).value || '';
      const term = (document.getElementById('rp-term') || {}).value || '';
      const session = (document.getElementById('rp-session') || {}).value || '';
      const body = document.getElementById('rp-body');
      const say = (h) => { if (body) body.innerHTML = '<div class="card">' + h + '</div>'; };
      if (!global.SCSheetAudit) return say('<b>sheet-audit.js did not load.</b> Reload with Ctrl+Shift+R.');
      if (!cls) return say('<b>Choose a class first.</b>');
      if (!global.ReportEngine || !ReportEngine.renderClass) return say('<b>The report engine is not on this page.</b> Open Report Cards and run the audit there.');
      /* ==================================================================
         ROUND 104 (item 6) — "🩺 AUDIT & PREVIEW THESE SHEETS: ENDLESS, NOTHING
         HAPPENS."
         ------------------------------------------------------------------
         The panel printed ONE line — "Rendering the class broadsheet for JSS 1 …" —
         and then went quiet while four reads and two renders ran. On this school that
         is minutes of a screen that looks dead, so the button was pressed again, and
         again, and the page rendered four broadsheets at once.
         It now reports every step as it starts and as it finishes, with the clock
         running the whole time and the row counts the steps actually read; the last
         line always says what is left, and a step that runs past its budget says so
         instead of hanging (SC_SHEET_AUDIT_MS raises it for a very large school).
         ================================================================== */
      const T0 = Date.now();
      const stepLog = [];
      const clock = () => { const n = Math.round((Date.now() - T0) / 1000); return n < 60 ? n + 's' : Math.floor(n / 60) + 'm ' + (n % 60) + 's'; };
      const paintSteps = (cur) => {
        say('<h3 style="margin-top:0">🩺 Auditing the sheets — ' + esc(cls) + ' · ' + esc(term) + ' ' + esc(session) + '</h3>'
          + '<div style="font-size:.84rem;color:#475569">Running for <b>' + clock() + '</b>. Every step below is finished except the last one.</div>'
          + '<ol style="margin:8px 0 0;padding-left:20px;font-size:.86rem">'
          + stepLog.map(x => '<li style="margin:2px 0">' + esc(x) + '</li>').join('')
          + (cur ? '<li style="margin:2px 0;color:#1d4ed8"><b>' + esc(cur) + '</b> … <span style="color:#64748b">' + clock() + ' so far</span></li>' : '')
          + '</ol>');
      };
      const BUDGET = Math.max(30000, Number(global.SC_SHEET_AUDIT_MS) || 180000);
      /* the clock moves even when a single await takes a minute: the panel is repainted
         every two seconds, so "nothing happens" can never be what the school sees */
      let phase = 'Rendering the class broadsheet (the slow part)';
      /* ROUND 109 (item 6) — the panel is painted BEFORE the first await, not two seconds
         later: the school must see the clock start. */
      const remember = () => { this._auditPanel = (body && body.innerHTML) || ''; };
      const beat = setInterval(() => { try { paintSteps(phase); remember(); } catch (_) { } }, 2000);
      const stopBeat = () => { try { clearInterval(beat); } catch (_) { } };
      try { paintSteps(phase); remember(); } catch (_) { }
      const step = async (label, fn) => {
        const t = Date.now();
        phase = label;
        paintSteps(label);
        const out = await fn();
        stepLog.push(label + ' — ' + Math.round((Date.now() - t) / 100) / 10 + 's'
          + (out && out.n != null ? ', ' + Number(out.n).toLocaleString() + ' row(s)' : ''));
        return out;
      };
      if (BUDGET < 60000) stepLog.push('budget raised to the one-minute floor');
      let html = '', roster = [], register = [];
      try {
        const rendered = await Promise.race([
          ReportEngine.renderClass({ class: cls, term, session }).then(v => ({ v })),
          new Promise((_, rej) => setTimeout(() => rej(new Error('the broadsheet render did not finish within ' + Math.round(BUDGET / 1000) + 's')), BUDGET))
        ]);
        html = rendered.v;
        stepLog.push('broadsheet rendered');
        const r = await step('Reading the class roll', async () => {
          const rr = await S().from('students').select('full_name,admission_no,class,status').limit(8000);
          return { data: rr.data || [], n: (rr.data || []).length };
        });
        roster = (r.data || []).filter(x => String(x.class || '').trim().toLowerCase() === String(cls).trim().toLowerCase() && String(x.status || 'active').toLowerCase() !== 'left');
        const sub = await step('Reading the subject register', async () => {
          const ss = await S().from('subjects').select('name').limit(2000);
          return { data: ss.data || [], n: (ss.data || []).length };
        });
        register = (sub.data || []).map(x => x.name).filter(Boolean);
      } catch (e) { stopBeat(); return say('<b>Could not render the sheet:</b>' + esc((e && e.message) || e)
        + '<p style="font-size:.84rem;color:#475569">Steps that finished before it stopped: <b>' + (stepLog.length || 0) + '</b>. '
        + 'Nothing was written — this audit is read-only. Press it again; a second run reads what is already cached.</p>'
        + '<div style="margin-top:8px"><button class="btn btn-outline" onclick="ResultProcessing.auditSheets()">↻ Try again</button></div>'); }
      if (typeof html !== 'string' || !html) return say('<b>The engine returned no sheet for ' + esc(cls) + '</b> — there are no marks to print yet.');
      stopBeat();
      const A = global.SCSheetAudit;
      phase = 'Checking the sheet against the data';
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
      /* ROUND 102 (items 1) — ONE LINE PER PROBLEM, AND NO FOOTER COUNTED AS A CHILD.
         298 warnings and 41 blockers, most of them the same sentence about one wrong
         maximum repeated per learner ("—" printed as "is not a number" for every subject
         of every child). Identical findings are grouped here, so the table is a list of
         problems to act on rather than a list of rows. */
      const all = (sheet.findings || []).concat(cardFindings);
      const sum = A.summarise(all);
      /* ==================================================================
         ROUND 106 — "270 blank cells · 15 warnings" IS A NUMBER, NOT AN ANSWER.
         ------------------------------------------------------------------
         The audit counted the dashes and stopped there. An office cannot act on a count;
         it needs the CAUSE, because each cause has a different one-press fix. The blanks
         are now grouped by what actually produced them, from the same processing audit the
         school already trusts — never guessed from the printed HTML:
            no mark at all          → the class has no figures: push or type them
            heading without marks    → the heading exists and nobody has filled it
            mark in another term     → the row names a period its heading does not have
            subject without heading  → marks sit under a subject the template does not print
            learner with some gaps   → partial: which headings are missing, per learner
         ================================================================== */
      let blankCauses = null;
      try {
        if (this.runAudit) {
          const pa = await this.runAudit(cls, term, session);
          if (pa) {
            const noMark = (pa.learners || []).filter(l => l.marks === 0);
            const partialL = (pa.learners || []).filter(l => l.marks > 0 && l.marks < l.columns);
            const emptyHeads = (pa.columns || []).filter(c => c.filled === 0);
            const causes = [];
            if (noMark.length) causes.push({ n: noMark.length * (pa.columns || []).length,
              text: noMark.length + ' learner(s) have no mark in ANY heading — ' + noMark.slice(0, 5).map(l => l.name).join(', ') + (noMark.length > 5 ? ' …' : ''),
              fix: '🚀 Push the marks', call: 'location.href=\'push-marks.html\'' });
            if (emptyHeads.length) causes.push({ n: emptyHeads.length,
              text: emptyHeads.length + ' heading(s) exist and hold no mark at all — ' + emptyHeads.map(c => c.name).slice(0, 6).join(', '),
              fix: '🧮 Open the processing screen', call: 'ResultProcessing.auditNow()' });
            if ((pa.offPeriod || []).length) causes.push({ n: pa.offPeriod.length,
              text: pa.offPeriod.length + ' mark(s) name a term or session their heading does not have — they are held out, not lost',
              fix: '🕒 Repair the periods', call: 'RC.fixEverythingSafe()' });
            if (partialL.length) causes.push({ n: partialL.reduce((a, l) => a + (l.columns - l.marks), 0),
              text: partialL.length + ' learner(s) are only partly marked — ' + partialL.slice(0, 4).map(l => l.name + ' (' + l.missing.slice(0, 3).join(', ') + ')').join(' · '),
              fix: '📋 Open the teacher scoresheet', call: 'RC._watch(\'📋 Building the teacher scoresheet\',()=>RC.scoresheet())' });
            blankCauses = { causes, counted: (pa.missingMarks || []).length, total: (pa.learners || []).length };
          }
        }
      } catch (_) { blankCauses = null; }
      const grouped = A.groupFindings ? A.groupFindings(all) : all;
      const rows = grouped.map(f => '<tr><td>' + esc(f.doc) + '</td><td>' + esc(f.severity) + '</td><td>' + esc(f.text) + '</td><td>' + esc(f.who || '') + '</td></tr>').join('');
      const causeHtml = (blankCauses && blankCauses.causes.length)
        ? '<h4 style="margin:12px 0 4px">Why cells are blank — by cause, each with its button</h4>'
          + '<div class="table-wrap"><table style="width:100%;border-collapse:collapse;font-size:.85rem"><thead><tr><th class="left">Cause</th><th>Cells</th><th>What clears it</th></tr></thead><tbody>'
          + blankCauses.causes.map(x => '<tr><td style="padding:5px 6px">' + esc(x.text) + '</td><td style="padding:5px 6px;text-align:right"><b>' + Number(x.n).toLocaleString() + '</b></td>'
            + '<td style="padding:5px 6px;text-align:right"><button class="btn btn-sm btn-primary" onclick="' + x.call + '">' + esc(x.fix) + '</button></td></tr>').join('')
          + '</tbody></table></div>'
          + '<p style="font-size:.8rem;color:#64748b;margin-top:4px">A cell is blank for exactly one of these reasons; nothing is guessed, and every button above is the press that clears that cause.</p>'
        : '';
      say('<h3 style="margin-top:0">🔎 Sheet audit — ' + esc(cls) + ' · ' + esc(term) + ' ' + esc(session) + '</h3>'
        + '<div style="font-weight:700;margin:6px 0;color:' + (sum.ok ? '#166534' : '#991b1b') + '">' + esc(sum.verdict) + '</div>'
        + (sheet.ignored ? '<p style="font-size:.8rem;color:#64748b">' + sheet.ignored + ' summary row(s) on the sheet (totals, averages, “k of N” coverage notes) were read and deliberately not counted as learners.</p>' : '')
        + '<p style="font-size:.84rem;color:#475569">' + sheet.stats.learners + ' row(s) · ' + sheet.stats.subjects + ' subject column(s) · ' + sheet.stats.blanks + ' blank cell(s) · class average ' + (sheet.stats.classAverage == null ? '—' : sheet.stats.classAverage + '%') + ' · ' + sum.blockers.length + ' blocker(s), ' + sum.warnings.length + ' warning(s)</p>'
        + (all.length ? '<div class="table-wrap"><table><thead><tr><th>Document</th><th>Severity</th><th>Finding</th><th>Learner</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
          : '<div class="notice notice-success">Nothing found. The documents match the data.</div>')
        + causeHtml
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
    /* ======================================================================
       ROUND 110 (item 16) — THE REGISTER, READ BY NAME, WITHOUT GUESSING.

       The attendance push read the whole `attendance` table with `select('*')`: every
       column of up to 30,000 rows, over a metered link, on every push. The scoring
       engine (attendance-score-push.js) reads exactly nine of them
       (`student_id`, `student_id_ref`, `student_name`, `status`/`present`, `date`,
       `slot`, `term`, `session`) — but a school's register has been through several
       schema versions, so a hard-coded list is a 42703 waiting to happen and a failed
       read is a wrong attendance score.

       So the list is attempted, in order of how much it saves, and the FIRST shape the
       database accepts is remembered for the rest of the session:
          1. the nine columns the engine reads
          2. the three every version of this table has had
          3. `*` — the old behaviour, used only when the schema refuses both
       Nothing is guessed and nothing fails silently: `_registerShape` records which one
       worked, and the audit screen prints it.
       ====================================================================== */
    _registerShapes: [
      'student_id,student_id_ref,student_name,status,present,date,slot,term,session',
      'student_id,student_name,status,date',
      '*'
    ],
    async _readRegister(limit) {
      const shapes = this._registerShapes;
      let start = Number(this._registerShape) || 0;
      let lastErr = '';
      for (let i = start; i < shapes.length; i++) {
        try {
          const r = await S().from('attendance').select(shapes[i]).limit(limit || 30000);
          if (r && !r.error) { this._registerShape = i; return (r.data || []); }
          lastErr = (r && r.error && (r.error.message || r.error.hint)) || 'refused';
        } catch (e) { lastErr = String((e && e.message) || e); }
      }
      this._registerShape = shapes.length - 1;
      const r2 = await S().from('attendance').select('*').limit(limit || 30000);
      if (r2 && r2.error) throw new Error('the register could not be read: ' + (r2.error.message || lastErr));
      return (r2.data || []);
    },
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
        att = (await this._readRegister(30000)).filter(r => ids.indexOf(r.student_id) >= 0);
        /* ROUND 109 (item 16) — the columns this plan reads, named. A heading row carries a
           dozen columns this plan never looks at, and it is read on every attendance push. */
        cols = ((await S().from('assessment_columns').select('id,class,subject,term,session,name,max_mark,position,source').order('id',{ascending:true}).limit(3000)).data || [])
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
      /* ROUND 102 (item 6) — a push that reports errors must also offer the repair.
         The write itself is batched now (no more one-upsert-per-mark with an ON
         CONFLICT the table has no unique index for — that was where the wall of
         identical errors came from). Whatever is still refused is grouped by reason,
         and each reason gets the one press that clears it. */
      const run = this._run('🗓 Pushing attendance scores', 'Writing one attendance figure per learner and subject into the columns that already exist. No column is created.');
      const st = run.begin ? run.begin('🗓 Writing ' + p.lines.length + ' mark(s)') : null;
      let res;
      try {
        /* ROUND 103 AUDIT — the push never asked the run dialog whether stop was pressed,
           so ✋ did nothing here. It is asked before every chunk now. */
        res = await A.push(S(), p, { overwrite: true,
          shouldStop: () => { try { return !!(window.SCStop && SCStop.requested); } catch (_) { return false; } },
          onProgress: (n, t) => { try { if (st) st.count(n, t); } catch (_) { } } });
      } catch (e) {
        if (st) st.fail(String(e.message || e));
        run.end('<div class="notice notice-error"><b>The push stopped:</b> ' + esc(String(e.message || e)) + '</div>',
          '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
        return;
      }
      if (st) st.end(res.written + ' written · ' + (res.updated || 0) + ' replaced · ' + res.skipped + ' already correct · ' + res.errors.length + ' refused'
        + (res.stopped ? ' · stopped at your request' : ''));
      const stoppedNotice = res.stopped
        ? '<div class="notice" style="background:#eff6ff;border-color:#93c5fd;color:#1e3a8a;margin-top:8px"><b>Stopped at your request.</b> '
          + 'What was written before the stop is kept — nothing is rolled back — and the rest was not attempted. '
          + 'The marks already stored are correct; press the push again to finish the remaining learners.</div>'
        : '';
      const reasons = Object.keys(res.byReason || {});
      const fixable = reasons.some(r => /above the maximum|already has a row|required field/i.test(r));
      /* ==================================================================
         ROUND 103 (item 7b) — EVERY DISPLAYED ERROR MUST BE FIXABLE IN ONE CLICK.
         The report used to list the reasons and then offer a single button that ran a
         generic repair — which for most reasons did nothing at all, so the school
         pressed it, pushed again, and read the same wall. Each reason now carries ITS
         OWN fix, and the fix is the thing that actually clears that reason:

           a mark above the heading maximum   → rescale that heading, binned first
           a learner already has a row        → merge the duplicates into one row
           a required field is empty          → open the learner/roll screen that holds it
           this account may not write         → re-check the role, then retry
           the database refused the key       → forget the remembered refusal and retry
         ================================================================== */
      const reasonFix = (r) => {
        const R = String(r || '');
        if (/above the maximum|maximum/i.test(R)) return { label: '✂ Bring the marks within the maximum', call: "ResultProcessing.fixAttendanceReason('max')" };
        /* ROUND 103 AUDIT — ORDER MATTERS. "there is no unique or exclusion constraint
           matching the ON CONFLICT specification" contains the word "unique", so the
           duplicate branch used to claim it and offered a merge that changed nothing.
           The write-refusal tests are checked BEFORE the duplicate wording. */
        if (/no unique or exclusion constraint|ON CONFLICT|42P10|constraint/i.test(R)) return { label: '🛠 Clear the refused write, then retry', call: "ResultProcessing.fixAttendanceReason('constraint')" };
        if (/already has a row|duplicate\s+(mark|row)|duplicate key|23505/i.test(R)) return { label: '🔁 Make the duplicate rows one', call: "ResultProcessing.fixAttendanceReason('dup')" };
        if (/required field|not-null|null value|empty/i.test(R)) return { label: '👥 Fill the missing learner detail', call: "ResultProcessing.fixAttendanceReason('blank')" };
        if (/not allowed|policy|row-level security/i.test(R)) return { label: '🔑 Re-check my role, then retry', call: "ResultProcessing.fixAttendanceReason('role')" };
        return { label: '🛠 Repair, then retry', call: "ResultProcessing.fixAttendanceReason('any')" };
      };
      const html = '<div class="notice" style="background:' + (res.errors.length ? '#fffbeb;border-color:#fcd34d;color:#78350f' : '#f0fdf4;border-color:#86efac;color:#166534') + '">'
        + '<b>Attendance pushed for ' + esc(cls) + ' · ' + esc(term) + ' ' + esc(session) + '</b> — '
        + res.written + ' mark(s) written, ' + (res.updated || 0) + ' replaced, ' + res.skipped + ' were already correct'
        + (res.errors.length ? ', <b>' + res.errors.length + ' refused</b>.' : ', nothing refused.') + '</div>'
        + (reasons.length ? '<h4 style="margin:10px 0 4px">What was refused — and the one press that clears it</h4><table style="width:100%;border-collapse:collapse;font-size:.85rem"><tbody>'
            + reasons.map(r => { const f = reasonFix(r);
                return '<tr><td style="padding:6px 6px"><b>' + esc(r) + '</b></td>'
                  + '<td style="padding:6px 6px;width:60px;text-align:right">' + res.byReason[r] + '</td>'
                  + '<td style="padding:6px 6px;text-align:right"><button class="btn btn-sm btn-primary" onclick="' + f.call + '">' + esc(f.label) + '</button></td></tr>'; }).join('')
            + '</tbody></table>' : '')
        + (res.errors.length ? '<details style="margin-top:8px"><summary style="cursor:pointer;font-size:.84rem">The first few, in full</summary><pre style="white-space:pre-wrap;font-size:.8rem">' + esc(res.errors.slice(0, 12).join('\n')) + '</pre></details>' : '')
        + '<pre style="white-space:pre-wrap;font-size:.84rem;margin-top:8px">' + esc(A.reportText(res)) + '</pre>'
        + stoppedNotice
        + '<p style="font-size:.82rem;color:#475569">Nothing was created: the push only writes into the Attendance heading you already have.</p>';
      run.end(html,
        (fixable ? '<button class="btn btn-primary" onclick="closeModal();RC.fixEverythingSafe()">🛠 Fix what was refused, then push again</button>' : '')
        + '<button class="btn btn-outline" onclick="closeModal();ResultProcessing.pushAttendanceScores()">↻ Push again</button>'
        + '<button class="btn btn-outline" onclick="closeModal()">Close</button>',
        res.stopped ? '✋ Stopped at your request — what was written is kept'
          : res.errors.length ? '🗓 Pushed — and exactly what was refused' : '✅ Attendance pushed');
      try { this.auditNow(); } catch (_) { }
      return;
      try { if (global.RC && RC.sweepInventedColumns) await RC.sweepInventedColumns(); } catch (_) { }
    },

    /* ROUND 103 (item 7b) — the click behind each refused reason. Each of these runs
       the repair that clears THAT reason, then pushes again, so the report the school
       reads next is either empty or genuinely different. */
    async fixAttendanceReason(kind){
      const run = this._run('🛠 Clearing what was refused', 'One repair for the reason you pressed — then the push is tried again.');
      const st = run.begin ? run.begin('Working') : null;
      const done = [];
      const problems = [];
      try{
        if(kind==='constraint' && global.SCWrite && SCWrite.forget){ SCWrite.forget(); done.push('the remembered write refusal was cleared — the next attempt uses the safest path again'); }
        if(kind==='role'){
          /* ROUND 103 AUDIT — `sc_whoami` does not exist in database/complete-schema.sql
             (the RPC-argument audit named it), so this press reported "the role could not
             be re-read" on a perfectly healthy database. The schema owns one role reader:
             sc_current_role(). */
          try{ const r = await S().rpc('sc_current_role'); done.push('your role on the server: ' + JSON.stringify((r && r.data) || 'unknown')); }
          catch(_){ problems.push('the role could not be re-read — sign in again in a new tab'); }
        }
        if(kind==='max' || kind==='any'){
          /* every heading that holds a mark above its own maximum, brought within it —
             the original figures go to the recycle bin first (SCRepair does that) */
          const colsR = await S().from('assessment_columns').select('id,name,max_mark,term,session').limit(4000);
          const cols = (colsR && colsR.data) || [];
          if(global.SCRepair && SCRepair.fixOverflowAndSetMax){
            let fixed = 0;
            for(const c of cols){
              const mx = Number(c.max_mark||0); if(!(mx>0)) continue;
              const r = await S().from('report_scores').select('id',{count:'exact',head:true}).eq('column_id',c.id).gt('score',mx);
              if(r && !r.error && Number(r.count||0)>0){
                const out = await SCRepair.fixOverflowAndSetMax(S(), {id:c.id, newMax:mx, oldMax:mx, mode:'cap'});
                if(out && out.ok) fixed += Number(out.changed||0); else problems.push('“'+c.name+'”: '+(out&&out.errors&&out.errors[0]||'could not be capped'));
              }
            }
            done.push(fixed ? fixed+' mark(s) brought within their heading maximum (originals in the recycle bin)' : 'no mark was above its maximum');
          } else problems.push('the repair engine (column-repair.js) did not load — reload with Ctrl+Shift+R');
        }
        if(kind==='dup' || kind==='any'){
          /* ROUND 103 AUDIT — this called whatever existed under a similar name and then
             printed JSON.stringify() of the result, which told the school nothing. It now
             calls the one merge that bins every copy first, and reports its OWN numbers. */
          const db = S();
          const ctx = { term: (this.audit && this.audit.term) || '', session: (this.audit && this.audit.session) || '' };
          if(!db){ problems.push('no database connection'); }
          else if(global.SCRepair && SCRepair.purgeDuplicates){
            const out = await SCRepair.purgeDuplicates(db, ctx);
            done.push('duplicate copies deleted: ' + Number(out.copiesDeleted||0)
              + ' · empty copies removed: ' + Number(out.emptyDeleted||0)
              + ' · copies kept in the recycle bin first: ' + Number(out.rowsBinned||0));
            if(out.needMerge && out.needMerge.length) problems.push(out.needMerge.length + ' heading(s) hold DIFFERENT marks and cannot be merged automatically — open Report Cards → “Merge each pair into one column”');
            if(out.errors && out.errors.length) problems.push(out.errors[0]);
          } else if(kind==='dup') problems.push('the merge tool (column-repair.js) is not on this page — open Report Cards and press “Merge each pair into one column”');
        }
        if(kind==='blank'){
          problems.push('a learner is missing a required detail (an admission number, a class or a name) — the roll screen is where that is corrected');
        }
      }catch(e){ problems.push(String(e.message||e)); }
      if(st) st.end(done.length+' repair(s) run · '+problems.length+' note(s)');
      const body = '<div class="notice" style="background:'+(problems.length?'#fffbeb;border-color:#fcd34d;color:#78350f':'#f0fdf4;border-color:#86efac;color:#166534')+'">'
        + '<b>'+(problems.length?'Partly cleared — and exactly what is left':'✅ Cleared')+'</b></div>'
        + (done.length?'<ul style="font-size:.85rem;margin:8px 0 0 18px">'+done.map(d=>'<li>'+esc(d)+'</li>').join('')+'</ul>':'')
        + (problems.length?'<ul style="font-size:.85rem;margin:8px 0 0 18px;color:#7c2d12">'+problems.map(d=>'<li>'+esc(d)+'</li>').join('')+'</ul>':'')
        + '<p style="font-size:.82rem;color:#475569;margin-top:8px">The push is tried again now, so the report you read next is a fresh count — not the one you just fixed.</p>';
      /* ==================================================================
         ROUND 108 (item 4) — ONE PRESS MUST ALSO DO THE PRESS IT PROMISES.
         The sentence below has said "the push is tried again now" since round 103, and it
         did not: it offered a button and left the school to find it, so the report they
         read next was the OLD one and the fault looked permanent. The repair now hands
         straight back to the push — one press, repair and re-push, one fresh report.
         ================================================================== */
      if (!problems.length && done.length) {
        try {
          run.end('<div class="notice" style="background:#f0fdf4;border-color:#86efac;color:#166534;margin-bottom:8px"><b>✅ Cleared — pushing again now.</b></div>'
            + body.replace('<button class="btn btn-primary" onclick="closeModal();ResultProcessing.pushAttendanceScores()">↻ Push again</button>', ''),
            '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
          const self = this;
          setTimeout(function () { try { if (typeof closeModal === 'function') closeModal(); } catch (_) { } self.pushAttendanceScores(); }, 350);
          return;
        } catch (_) { /* fall through to the manual buttons */ }
      }
      run.end(body,
        '<button class="btn btn-primary" onclick="closeModal();ResultProcessing.pushAttendanceScores()">↻ Push again</button>'
        + (kind==='blank' ? '<button class="btn btn-outline" onclick="closeModal();location.href=\'students.html\'">👥 Open the roll</button>' : '')
        + '<button class="btn btn-outline" onclick="closeModal()">Close</button>',
        problems.length?'🛠 Partly cleared':'✅ Cleared');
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
        + '<button class="btn btn-outline" onclick="ResultProcessing.tidyTemplate()" title="Restores every heading to its own name, merges the real duplicate pairs, deletes only empty duplicates and keeps every mark">🧽 Tidy the template</button>'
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
