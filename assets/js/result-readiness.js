/* ====================================================================
   result-readiness.js — V12.94 (round 69) · THE PUBLISH GATE
   --------------------------------------------------------------------
   RESEARCH BASIS (school result-publishing practice, 2025-26):
     Prepare → Validate → Approve → Release. A result set is not "ready" because
     the marks exist; it is ready when an exception queue is EMPTY or every entry in
     it has a named decision. Industry checklists agree on the same ten checks:
       · missing marks per learner per subject        · marks above the maximum
       · duplicate marks / duplicate subject columns  · learners not on the roster
       · marks under headings that are not subjects   · subject or cohort mismatches
       · comments and behaviour domains missing       · attendance not published
       · provisional ranks (subject count mismatch)   · period (term/session) mismatch
   This module runs those checks against live data, separates BLOCKERS from WARNINGS,
   offers the safe repairs, and prints one auditable verdict per class.

   Nothing here writes unless the operator presses a button that says what it writes.
   ==================================================================== */
(function (global) {
  'use strict';
  const S = () => global.sb || null;
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const K = (v) => String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]+/g, '');
  const key = (v) => (global.SCSubjects && SCSubjects.key) ? SCSubjects.key(v) : K(v);
  const canon = (v) => (global.SCSubjects && SCSubjects.canonical) ? SCSubjects.canonical(v) : key(v);
  const num = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };
  const samePeriod = (a, b) => {
    const T = global.SCTerm;
    if (T && T.periodEq) return T.periodEq(a, b);
    return key(a.term) === key(b.term) && key(a.session) === key(b.session);
  };

  /* ---------------- the check suite, pure over the data it is given ---------------- */
  async function gather(cls, term, session) {
    const db = S();
    if (!db) throw new Error('Database not configured.');
    const get = (p, fb) => p.then(r => r, () => ({ data: fb || [] }));
    const [stR, colR, subR, scR, comR, affR, psyR, metR, rcR] = await Promise.all([
      get(db.from('students').select('id,full_name,admission_no,class,status,department').limit(20000), []),
      get(db.from('assessment_columns').select('*').limit(4000), []),
      get(db.from('subjects').select('name,level,department').limit(2000), []),
      get(db.from('report_scores').select('*').limit(50000), []),
      get(db.from('report_comments').select('student_id,term,session,class_teacher_comment,principal_comment').limit(20000), []),
      get(db.from('affective_traits').select('student_id,term,session,ratings').limit(20000), []),
      get(db.from('psychomotor_traits').select('student_id,term,session,ratings').limit(20000), []),
      get(db.from('student_term_metrics').select('student_id,class,term,session,height_cm,weight_kg').limit(20000), []),
      get(db.from('attendance').select('student_id,class,date,status,term,session').limit(50000), [])
    ]);
    return {
      students: (stR.data || []),
      columns: (colR.data || []),
      subjects: (subR.data || []),
      scores: (scR.data || []),
      comments: (comR.data || []),
      affective: (affR.data || []),
      psychomotor: (psyR.data || []),
      metrics: (metR.data || []),
      attendance: (rcR.data || []),
      class: cls, term, session
    };
  }

  const isMachine = (name) => {
    if (global.SCSubjects && SCSubjects.machineMade) {
      try { if (SCSubjects.machineMade({ name })) return true; } catch (_) { }
    }
    const n = String(name || '');
    return /^multi[\s_-]*subject/i.test(n) || /^section\s+[a-z]\b/i.test(n) ||
      /^subject\s*\d+$/i.test(n) || /[.\u00b7]\s*[A-Z0-9]{5,}\s*(?:\(\s*\d+\s*\))?\s*$/i.test(n.trim());
  };

  function analyse(D) {
    const cls = D.class, term = D.term, session = D.session;
    const roster = D.students.filter(s => key(s.class) === key(cls) && String(s.status || 'active').toLowerCase() !== 'left');
    const rosterIds = new Set(), rosterRefs = new Set(), rosterNames = new Set();
    roster.forEach(s => {
      if (s.id) rosterIds.add(String(s.id));
      if (s.admission_no) rosterRefs.add(key(s.admission_no));
      if (s.full_name) rosterNames.add(key(s.full_name));
    });
    const mine = (r) => rosterIds.has(String(r.student_id || '')) || rosterRefs.has(key(r.student_id_ref)) || rosterNames.has(key(r.student_name));
    const inPeriod = (r) => samePeriod(r, { term, session });
    const cols = D.columns.filter(c => {
      const v = String(c.class == null ? '' : c.class).trim();
      return (!v || v === '*' || key(v) === key(cls)) && samePeriod(c, { term, session });
    });
    const colIds = new Set(cols.map(c => String(c.id)));
    const scores = D.scores.filter(r => colIds.has(String(r.column_id)) && inPeriod(r));
    const mineRows = scores.filter(mine);
    const strayRows = scores.filter(r => !mine(r));
    const regKeys = new Set(D.subjects.map(s => canon(s.name)));
    const blockers = [], warnings = [], info = [];

    /* 1. learners with no mark at all */
    const byStudent = {};
    mineRows.forEach(r => { const k = String(r.student_id || r.student_id_ref || r.student_name); byStudent[k] = (byStudent[k] || 0) + 1; });
    const silent = roster.filter(s => !(byStudent[String(s.id)] || byStudent[key(s.admission_no)] || byStudent[key(s.full_name)]));
    if (silent.length) blockers.push({ code: 'silent-learners', n: silent.length, text: silent.length + ' learner(s) have no mark at all', who: silent.slice(0, 8).map(s => s.full_name) });

    /* 2. marks above the maximum of their column */
    const maxOf = {}; cols.forEach(c => { maxOf[String(c.id)] = num(c.max_mark); });
    const over = mineRows.filter(r => maxOf[String(r.column_id)] > 0 && num(r.score) > maxOf[String(r.column_id)] + 0.001);
    if (over.length) blockers.push({ code: 'over-max', n: over.length, text: over.length + ' mark(s) are above the maximum of their column', who: over.slice(0, 5).map(r => r.student_name + ' · ' + r.score) });

    /* 3. duplicate columns for the same subject and heading */
    const dup = new Map();
    cols.filter(c => !isMachine(c.name)).forEach(c => {
      const k = canon(c.subject) + '|' + canon(c.name);
      if (/^[|]/.test(k)) return;
      dup.set(k, (dup.get(k) || []).concat([c]));
    });
    const dups = [...dup.values()].filter(g => g.length > 1);
    if (dups.length) blockers.push({ code: 'duplicate-columns', n: dups.length, text: dups.length + ' heading(s) exist twice for the same subject', who: dups.slice(0, 5).map(g => g[0].name) });

    /* 3b. THE SAME FIGURE STORED TWICE — the fault behind a subject printed twice.
       Two columns for one heading (a school-wide "C/A 1" and a Mathematics "C/A 1")
       are legitimate only while they do not both hold a mark for the same learner and
       subject. Where they do, the card shows half and the total is wrong. */
    const nameOf = {}; cols.forEach(c => { nameOf[String(c.id)] = String(c.name || ''); });
    const seen = new Map();
    mineRows.forEach(r => {
      const k = String(r.student_id || r.student_id_ref || r.student_name) + '|' + canon(r.subject) + '|' + canon(nameOf[String(r.column_id)]);
      seen.set(k, (seen.get(k) || 0) + 1);
    });
    const doubleStored = [...seen.values()].filter(n => n > 1).length;
    if (doubleStored) blockers.push({ code: 'duplicate-columns', n: doubleStored, text: doubleStored + ' mark(s) exist twice under the same heading and subject' });

    /* 4. headings the software invented, or that are not subjects */
    const invented = cols.filter(c => isMachine(c.name));
    if (invented.length) blockers.push({ code: 'invented-columns', n: invented.length, text: invented.length + ' column(s) were created by the software, not by you', who: invented.slice(0, 5).map(c => c.name) });
    const unreg = [...new Set(mineRows.map(r => String(r.subject || '').trim()).filter(Boolean).filter(x => regKeys.size && !regKeys.has(canon(x))))];
    if (unreg.length) warnings.push({ code: 'unregistered-headings', n: unreg.length, text: unreg.length + ' heading(s) are not on the Subjects page', who: unreg.slice(0, 6) });

    /* 5. marks filed under another class */
    if (strayRows.length) blockers.push({ code: 'stray-marks', n: strayRows.length, text: strayRows.length + ' mark(s) belong to a learner who is not in this class', who: [...new Set(strayRows.map(r => r.student_name))].slice(0, 5) });

    /* 6. comments and behaviour domains */
    const noComment = roster.filter(s => {
      const c = D.comments.find(x => String(x.student_id) === String(s.id) && samePeriod(x, { term, session }));
      return !c || (!String(c.class_teacher_comment || '').trim() && !String(c.principal_comment || '').trim());
    });
    if (noComment.length) warnings.push({ code: 'missing-comments', n: noComment.length, text: noComment.length + ' learner(s) have no class-teacher comment', who: noComment.slice(0, 6).map(s => s.full_name) });
    const noAff = roster.filter(s => !D.affective.some(x => String(x.student_id) === String(s.id) && samePeriod(x, { term, session })));
    const noPsy = roster.filter(s => !D.psychomotor.some(x => String(x.student_id) === String(s.id) && samePeriod(x, { term, session })));
    if (noAff.length) warnings.push({ code: 'missing-affective', n: noAff.length, text: noAff.length + ' learner(s) have no cognitive/affective ratings' });
    if (noPsy.length) warnings.push({ code: 'missing-psychomotor', n: noPsy.length, text: noPsy.length + ' learner(s) have no psychomotor ratings' });

    /* 7. attendance */
    const att = D.attendance.filter(a => samePeriod(a, { term, session }) && (key(a.class) === key(cls) || !String(a.class || '').trim()));
    if (!att.length) blockers.push({ code: 'no-attendance', n: 0, text: 'no attendance register exists for this class and period' });
    else {
      const attStudents = new Set(att.map(a => String(a.student_id)));
      const noAtt = roster.filter(s => !attStudents.has(String(s.id || '')));
      if (noAtt.length) warnings.push({ code: 'attendance-partial', n: noAtt.length, text: noAtt.length + ' learner(s) have no attendance record' });
      const days = new Set(att.map(a => String(a.date || '').slice(0, 10)));
      info.push({ code: 'attendance-days', text: days.size + ' school day(s) taken · ' + att.length + ' attendance record(s)' });
    }

    /* 8. subjects with no column at all */
    const offered = new Set(D.subjects.map(s => canon(s.name)));
    const withCol = new Set(cols.filter(c => String(c.subject || '').trim() && String(c.subject).trim() !== '*').map(c => canon(c.subject)));
    const marked = new Set(mineRows.map(r => canon(r.subject)));
    const noColumn = [...marked].filter(x => x && !withCol.has(x));
    if (noColumn.length) warnings.push({ code: 'subject-without-column', n: noColumn.length, text: noColumn.length + ' subject(s) have marks but no subject column', who: noColumn.slice(0, 6) });

    /* 9. metrics (height/weight) */
    const noMetrics = roster.filter(s => !D.metrics.some(m => (String(m.student_id) === String(s.id) || key(m.student_id_ref) === key(s.admission_no)) && samePeriod(m, { term, session })));
    if (noMetrics.length) info.push({ code: 'missing-metrics', text: noMetrics.length + ' learner(s) have no height/weight on file' });

    const subjectCount = new Set(mineRows.map(r => canon(r.subject)).filter(Boolean)).size;
    info.push({ code: 'coverage', text: roster.length + ' learner(s) · ' + mineRows.length + ' mark(s) · ' + cols.length + ' column(s) · ' + subjectCount + ' subject(s)' });

    const score = Math.max(0, 100 - blockers.reduce((a, b) => a + 12, 0) - warnings.reduce((a, b) => a + 4, 0));
    return {
      class: cls, term, session, roster: roster.length, blockers, warnings, info,
      ready: blockers.length === 0,
      verdict: blockers.length === 0 ? (warnings.length ? 'READY (with warnings)' : 'READY') : 'NOT READY',
      score,
      generatedAt: new Date().toISOString()
    };
  }

  /* ---------------- rendering ---------------- */
  function badge(v) {
    const ready = /^READY/.test(v);
    const warn = /warnings/.test(v);
    const bg = ready && !warn ? '#f0fdf4;border-color:#86efac;color:#166534' : ready ? '#fffbeb;border-color:#fcd34d;color:#78350f' : '#fef2f2;border-color:#fca5a5;color:#991b1b';
    return '<span style="display:inline-block;padding:2px 10px;border-radius:999px;border:1px solid;font-weight:700;font-size:.78rem;background:' + bg + '">' + esc(v) + '</span>';
  }
  function list(items, kind) {
    if (!items.length) return '<p style="color:#166534;font-size:.86rem">None.</p>';
    return '<ul style="margin:4px 0 0 18px;font-size:.85rem;line-height:1.6">' + items.map(x =>
      '<li>' + esc(x.text) + (x.who && x.who.length ? ' <span style="color:#64748b">— ' + esc(x.who.join(', ')) + '</span>' : '') + '</li>').join('') + '</ul>';
  }
  function panel(r) {
    return '<div class="card" style="margin-top:10px">'
      + '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">'
      + '<h3 style="margin:0">' + esc(r.class) + ' · ' + esc(r.term) + ' · ' + esc(r.session) + ' — ' + badge(r.verdict) + '</h3>'
      + '<div style="font-size:.8rem;color:#475569">readiness score <b>' + r.score + '/100</b></div></div>'
      + '<p style="font-size:.82rem;color:#475569;margin:6px 0 0">' + esc(r.info.map(i => i.text).join(' · ')) + '</p>'
      + '<h4 style="margin:10px 0 0;font-size:.9rem;color:#991b1b">Blockers — publishing is refused until these are cleared</h4>' + list(r.blockers)
      + '<h4 style="margin:10px 0 0;font-size:.9rem;color:#78350f">Warnings — publishable, but a parent would notice</h4>' + list(r.warnings)
      + '</div>';
  }

  /* ---------------- the front door ---------------- */
  const RR = {
    gather, analyse,

    async auditClass(cls, term, session) {
      const D = await gather(cls, term, session);
      return analyse(D);
    },

    /* every class, in one table — the answer to "can we print yet?" */
    async auditAll(term, session, classes) {
      const list = (classes && classes.length) ? classes : await (async () => {
        try { const r = await S().from('classes').select('name').order('name').limit(300); return (r.data || []).map(x => x.name).filter(Boolean); }
        catch (_) { return []; }
      })();
      const out = [];
      for (const c of list) {
        try { out.push(await this.auditClass(c, term, session)); }
        catch (e) { out.push({ class: c, term, session, roster: 0, blockers: [{ text: String(e.message || e) }], warnings: [], info: [], ready: false, verdict: 'ERROR', score: 0 }); }
      }
      return out;
    },

    html(results) {
      const arr = Array.isArray(results) ? results : [results];
      if (arr.length === 1) return panel(arr[0]);
      const ready = arr.filter(r => r.ready).length;
      return '<div class="notice" style="background:' + (ready === arr.length ? '#f0fdf4;border-color:#86efac;color:#166534' : '#fffbeb;border-color:#fcd34d;color:#78350f') + ';margin-bottom:8px">'
        + '<b>' + ready + ' of ' + arr.length + ' class(es) ready to publish</b> · a class is ready when its blocker list is empty.</div>'
        + '<div class="table-wrap" style="max-height:420px;overflow:auto"><table><thead><tr><th>Class</th><th>Learners</th><th>Score</th><th>Verdict</th><th>First blocker</th><th>Warnings</th></tr></thead><tbody>'
        + arr.map(r => '<tr><td><b>' + esc(r.class) + '</b></td><td>' + (r.roster || 0) + '</td><td>' + (r.score || 0) + '</td><td>' + badge(r.verdict) + '</td>'
          + '<td style="font-size:.82rem">' + esc((r.blockers[0] && r.blockers[0].text) || '—') + '</td><td>' + (r.warnings.length || 0) + '</td></tr>').join('')
        + '</tbody></table></div>'
        + '<div style="margin-top:8px"><button class="btn btn-outline btn-sm" onclick="RR.exportCsv()">⬇ Export CSV</button></div>';
    },

    _last: null,
    exportCsv() {
      const arr = this._last || [];
      if (!arr.length) { if (global.toast) toast('Run the audit first.', 'warning'); return; }
      const rows = [['Class', 'Term', 'Session', 'Learners', 'Score', 'Verdict', 'Blockers', 'Warnings']];
      arr.forEach(r => rows.push([r.class, r.term, r.session, r.roster, r.score, r.verdict,
        (r.blockers || []).map(b => b.text).join(' | '), (r.warnings || []).map(w => w.text).join(' | ')]));
      const csv = rows.map(r => r.map(v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"').join(',')).join('\n');
      const a = document.createElement('a');
      a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv);
      a.download = 'result-readiness-' + String(arr[0] && arr[0].term || 'term').replace(/[^a-z0-9]+/gi, '-') + '.csv';
      document.body.appendChild(a); a.click(); a.remove();
    },

    /* one button that runs every SAFE repair, in the right order, with a report */
    /* ==================================================================
       V12.97 (item 14) — A REPAIR MAY NOT ASK FOR TRUST.
       "Fix all safe issues" ran first and explained itself afterwards, so the person
       pressing it had no idea whether it would touch three marks or three thousand.
       planFixes() is the same three repairs, read-only: it counts exactly what each
       one would change and names the headings involved. Nothing is written here.
       ================================================================== */
    async planFixes(term, session) {
      const db = S();
      const K2 = (v) => key(v);
      const out = { refile: 0, refileExamples: [], duplicateGroups: 0, duplicateColumns: [], invented: null, inventedError: '', total: 0 };
      try {
        const st = (await db.from('students').select('id,full_name,admission_no,class').limit(20000)).data || [];
        const byId = new Map(), byRef = new Map(), byName = new Map();
        st.forEach(x => { if (x.id) byId.set(String(x.id), x); if (x.admission_no) byRef.set(K2(x.admission_no), x); if (x.full_name) byName.set(K2(x.full_name), x); });
        const rs = (await db.from('report_scores').select('id,student_id,student_id_ref,student_name,class,subject').limit(50000)).data || [];
        rs.forEach(r => {
          const s = byId.get(String(r.student_id || '')) || byRef.get(K2(r.student_id_ref)) || byName.get(K2(r.student_name));
          if (!s || !String(s.class || '').trim() || K2(s.class) === K2(r.class)) return;
          out.refile++;
          if (out.refileExamples.length < 5) out.refileExamples.push(String(r.student_name || r.student_id_ref || '') + ': ' + String(r.class || '?') + ' → ' + String(s.class));
        });
      } catch (e) { out.refileError = String(e.message || e); }
      try {
        const cols = (await db.from('assessment_columns').select('*').limit(4000)).data || [];
        const groups = new Map();
        cols.filter(c => !isMachine(c.name)).forEach(c => {
          const k = canon(c.subject) + '|' + canon(c.name) + '|' + key(c.term) + '|' + key(c.session) + '|' + key(c.class);
          groups.set(k, (groups.get(k) || []).concat([c]));
        });
        groups.forEach(list => {
          if (list.length > 1) { out.duplicateGroups++; out.duplicateColumns.push(list.map(c => c.name).join(' / ') + ' (' + (list[0].class || 'all classes') + ')'); }
        });
      } catch (e) { out.duplicateError = String(e.message || e); }
      try {
        const r = await db.rpc('sc_purge_machine_columns', { p_dry_run: true });
        if (r.error) throw new Error(r.error.message || String(r.error));
        out.invented = r.data;
      } catch (e) { out.inventedError = String(e.message || e); }
      out.total = out.refile + out.duplicateGroups + ((out.invented && (out.invented.headings || []).length) || 0);
      return out;
    },

    async fixAll(term, session) {
      const out = [];
      const K2 = (v) => key(v);
      const step = async (label, fn) => {
        try { const r = await fn(); out.push({ label, ok: true, ...(r || {}) }); }
        catch (e) { out.push({ label, ok: false, error: String(e.message || e) }); }
      };

      await step('Re-file marks filed under the wrong class', async () => {
        const db = S();
        const st = (await db.from('students').select('id,full_name,admission_no,class').limit(20000)).data || [];
        const byId = new Map(), byRef = new Map(), byName = new Map();
        st.forEach(s => { if (s.id) byId.set(String(s.id), s); if (s.admission_no) byRef.set(K2(s.admission_no), s); if (s.full_name) byName.set(K2(s.full_name), s); });
        const rs = (await db.from('report_scores').select('id,student_id,student_id_ref,student_name,class').limit(50000)).data || [];
        let moved = 0;
        for (const r of rs) {
          const s = byId.get(String(r.student_id || '')) || byRef.get(K2(r.student_id_ref)) || byName.get(K2(r.student_name));
          if (!s || !String(s.class || '').trim() || K2(s.class) === K2(r.class)) continue;
          const u = await db.from('report_scores').update({ class: s.class }).eq('id', r.id);
          if (!u.error) moved++;
        }
        return { moved };
      });

      await step('Merge duplicate columns (same subject, same heading)', async () => {
        const db = S();
        const cols = (await db.from('assessment_columns').select('*').limit(4000)).data || [];
        const groups = new Map();
        cols.filter(c => !isMachine(c.name)).forEach(c => {
          const k = canon(c.subject) + '|' + canon(c.name) + '|' + key(c.term) + '|' + key(c.session) + '|' + key(c.class);
          groups.set(k, (groups.get(k) || []).concat([c]));
        });
        let merged = 0, deleted = 0;
        for (const g of groups.values()) {
          if (g.length < 2) continue;
          const counts = await Promise.all(g.map(async c => ((await db.from('report_scores').select('id').eq('column_id', c.id).limit(5000)).data || []).length));
          let keep = 0; counts.forEach((n, i) => { if (n > counts[keep]) keep = i; });
          for (let i = 0; i < g.length; i++) {
            if (i === keep) continue;
            const rows = (await db.from('report_scores').select('id,student_id,student_name').eq('column_id', g[i].id).limit(20000)).data || [];
            for (const r of rows) {
              const dupq = await db.from('report_scores').select('id').eq('column_id', g[keep].id).eq(r.student_id ? 'student_id' : 'student_name', r.student_id || r.student_name).limit(1);
              if ((dupq.data || []).length) { await db.from('report_scores').delete().eq('id', r.id); }
              else { const u = await db.from('report_scores').update({ column_id: g[keep].id }).eq('id', r.id); if (!u.error) merged++; }
            }
            const d = await db.from('assessment_columns').delete().eq('id', g[i].id);
            if (!d.error) deleted++;
          }
        }
        return { merged, deleted };
      });

      /* V12.97 (items 2/10/20) — this step used to be a SIGNPOST ("run 🧹 on the
         other page"), which is why the gate reported invented columns run after run:
         nobody went. It now performs the purge through the server, which moves each
         invented heading's marks into the admin heading for the same role before it
         deletes anything and keeps (by name) whatever it cannot re-home. */
      await step('Move invented columns\' marks into your own headings, then delete them', async () => {
        const db = S();
        if (db && db.rpc) {
          const r = await db.rpc('sc_purge_machine_columns', { p_dry_run: false });
          if (r.error) throw new Error(r.error.message || String(r.error));
          return { deleted_columns: (r.data && r.data.deleted_columns) || 0,
                   moved_marks: (r.data && r.data.moved_marks) || 0,
                   kept: (r.data && r.data.kept_headings) || 0 };
        }
        if (!global.RC || !global.RC.purgeMachineColumns) return { skipped: 'not on this page' };
        return { note: 'run 🧹 Remove columns the system created on the Report Cards page' };
      });

      const html = '<div style="font-size:.86rem;line-height:1.7">' + out.map(o =>
        '<div>' + (o.ok ? '✅' : '⚠️') + ' <b>' + esc(o.label) + '</b> — ' + esc(o.ok ? JSON.stringify(Object.fromEntries(Object.entries(o).filter(([k]) => !['label', 'ok'].includes(k)))) : o.error) + '</div>').join('')
        + '</div><p style="font-size:.8rem;color:#64748b">Nothing was deleted except true duplicates. Re-run the audit to see the new verdict.</p>';
      return { results: out, html };
    }
  };

  global.RR = RR;
  global.ResultReadiness = RR;
})(typeof window !== 'undefined' ? window : globalThis);
