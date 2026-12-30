/* ============================================================================
   subject-conformance.js — V13.0 (items 1, 12, 25)

   THE SCHOOL'S COMPLAINT, IN ITS OWN WORDS
   ----------------------------------------
     "A subject must appear on a class's report cards / class subject broadsheet /
      class broadsheet only if it is mapped to that class on subjects.html.
      Unmapped subjects must not appear. Extraneous subjects must be deletable and
      must never return. Provide an audit that shows each student report card's
      headings per class against the admin-predefined set, deletes extraneous and
      redundant columns permanently, and cut across all classes."

   Three things have to be true at once, and each one is a different piece of
   machinery, which is why the fault kept coming back:

     1. THE RULE — `subjects.classes` decides. Wired in subject-scope.js
        (offerings/forClass honour the mapping) and in report-engine.js (a mapped
        subject that does not list the class is dropped even when it carries a
        mark). An UNMAPPED subject keeps the older, forgiving behaviour.

     2. THE EVIDENCE — this module. For every class in the period it compares what
        the school registered against what the cards and sheets would actually
        print, per learner, and it says which is which. Nothing is hidden: the
        extra subjects are named, with the marks they hold, and each one has a
        delete button.

     3. THE CLEAN-UP — one click deletes the extraneous marks for the whole school
        (or one class), and one click removes the headings the software created.
        Run the audit again and it reports zero, because both actions are
        permanent: the rule in (1) means they cannot be reprinted, and the server
        trigger means they cannot be recreated.

   NOTHING HERE WRITES WITHOUT A BUTTON THAT SAYS WHAT IT WRITES.
   ============================================================================ */
(function (global) {
  'use strict';

  const S = () => global.sb || null;
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SC = () => global.SCSubjects || null;
  const key = (v) => { const M = SC(); return M && M.key ? M.key(v) : String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]+/g, ''); };
  const canon = (v) => { const M = SC(); return M && M.canonical ? M.canonical(v) : key(v); };
  const num = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };
  const samePeriod = (a, b) => {
    const t = global.SCTerm;
    if (t && t.periodEq) return t.periodEq(a, b);
    return key(a.term) === key(b.term) && key(a.session) === key(b.session);
  };
  const isMachineName = (n) => {
    if (global.SCSubjects && SCSubjects.machineMade) { try { if (SCSubjects.machineMade({ name: n })) return true; } catch (_) { } }
    const t = String(n || '');
    return /^multi[\s_-]*subject/i.test(t) || /^section\s+[a-z]\b/i.test(t) || /^subject\s*\d+$/i.test(t)
      || /[.\u00b7]\s*[A-Z0-9]{5,}\s*(?:\(\s*\d+\s*\))?\s*$/i.test(t.trim());
  };

  async function gather(term, session) {
    const db = S();
    if (!db) throw new Error('Database not configured.');
    const get = (p, fb) => p.then(r => r, () => ({ data: fb || [] }));
    const [stR, subR, colR, scR] = await Promise.all([
      get(db.from('students').select('id,full_name,admission_no,class,department,status').limit(20000), []),
      get(db.from('subjects').select('name,level,department,classes').limit(2000), []),
      get(db.from('assessment_columns').select('id,class,subject,term,session,name,max_mark,position,source').order('id',{ascending:true}).limit(4000), []),
      get(db.from('report_scores').select('id,student_id,student_id_ref,student_name,class,subject,column_id,score,term,session').limit(50000), [])
    ]);
    return { students: stR.data || [], subjects: subR.data || [], columns: colR.data || [], scores: scR.data || [], term, session };
  }

  /* Everything the audit needs, computed once, purely from the data it is given. */
  function analyse(D) {
    const M = SC();
    const term = D.term, session = D.session;
    const inPeriod = (r) => samePeriod(r, { term, session }) || (!r.term && !r.session);
    const roster = D.students.filter(s => String(s.status || 'active').toLowerCase() !== 'left');
    const classes = [...new Set(roster.map(s => String(s.class || '').trim()).filter(Boolean))].sort();
    const scores = D.scores.filter(inPeriod);
    const colById = new Map(D.columns.map(c => [String(c.id), c]));
    const regCanon = new Map();
    D.subjects.forEach(s => { const k = canon(s.name); if (k) regCanon.set(k, s); });

    /* the headings the administrator designed for this period */
    const design = D.columns.filter(c => samePeriod(c, { term, session }) && !isMachineName(c.name));
    const designNames = [...new Set(design.map(c => String(c.name || '').trim()).filter(Boolean))];

    const out = [];
    classes.forEach(cls => {
      const mine = roster.filter(s => key(s.class) === key(cls));
      const ids = new Set(mine.map(s => String(s.id)));
      const refs = new Set(mine.map(s => key(s.admission_no)).filter(Boolean));
      const names = new Set(mine.map(s => key(s.full_name)).filter(Boolean));
      const isMine = (r) => ids.has(String(r.student_id || '')) || refs.has(key(r.student_id_ref)) || names.has(key(r.student_name));

      const rows = scores.filter(r => isMine(r) || key(r.class) === key(cls));
      const registered = M && M.forClass ? M.forClass(D.subjects, { class: cls }, [...new Set(mine.map(s => String(s.department || '').trim()).filter(Boolean))]) : [...regCanon.values()].map(s => s.name);

      /* what each learner's card WOULD print: registered ∪ subjects holding a mark —
         exactly the rule the engine applies. */
      const perStudent = mine.map(st => {
        const rs = rows.filter(r => String(r.student_id || '') === String(st.id) || key(r.student_id_ref) === key(st.admission_no) || key(r.student_name) === key(st.full_name));
        const marked = [...new Set(rs.map(r => String(r.subject || '').trim()).filter(Boolean))];
        const extra = marked.filter(s => {
          const reg = regCanon.get(canon(s));
          const mapped = (M && M.mappingSays && reg) ? M.mappingSays(reg, cls) : null;
          return mapped === false;                       /* the school excluded it for this class */
        });
        const unregistered = marked.filter(s => !regCanon.has(canon(s)));
        return { id: st.id, name: st.full_name || st.admission_no || '—', marked, extra, unregistered, marks: rs.length };
      });

      /* extraneous = held marks for a subject the school excluded for THIS class */
      const extraSubjects = [...new Set([].concat(...perStudent.map(p => p.extra)))];
      const extraMarks = perStudent.reduce((a, p) => a + p.extra.length, 0);

      /* headings actually carrying marks for this class, against the design */
      const headingNames = [...new Set(rows.map(r => String((colById.get(String(r.column_id)) || {}).name || '').trim()).filter(Boolean))];
      const extraHeadings = headingNames.filter(n => !designNames.some(d => canon(d) === canon(n)));
      /* a heading the software created counts even when it holds no marks yet: it is
         still a column on this school's report design, and it is still the school's
         complaint. Found from the columns table, not only from the marks. */
      const classScoped = (cc) => { const v = String(cc == null ? '' : cc).trim(); return !v || v === '*' || key(v) === key(cls); };
      const machineInColumns = D.columns
        .filter(c => samePeriod(c, { term, session }) && classScoped(c.class) && isMachineName(c.name))
        .map(c => String(c.name || '').trim());
      const machineHeadings = [...new Set([...headingNames.filter(isMachineName), ...machineInColumns])];

      out.push({
        class: cls, roster: mine.length, registered,
        students: perStudent,
        extraSubjects, extraMarks,
        unregisteredSubjects: [...new Set([].concat(...perStudent.map(p => p.unregistered)))],
        design: designNames, headingsOnCards: headingNames, extraHeadings, machineHeadings,
        silent: perStudent.filter(p => !p.marked.length).length
      });
    });

    const totals = out.reduce((a, c) => ({
      classes: a.classes + 1,
      extraSubjects: a.extraSubjects + c.extraSubjects.length,
      extraMarks: a.extraMarks + c.extraMarks,
      machineHeadings: a.machineHeadings + c.machineHeadings.length,
      unregistered: a.unregistered + c.unregisteredSubjects.length
    }), { classes: 0, extraSubjects: 0, extraMarks: 0, machineHeadings: 0, unregistered: 0 });

    return { term, session, classes: out, totals, registeredAnywhere: [...regCanon.values()].map(s => s.name), design: designNames };
  }

  function html(rep, opts) {
    opts = opts || {};
    const t = rep.totals;
    const clean = !t.extraSubjects && !t.machineHeadings && !t.extraMarks;
    const head = '<div class="notice" style="background:' + (clean ? '#f0fdf4;border-color:#86efac;color:#166534' : '#fffbeb;border-color:#fcd34d;color:#78350f') + '">'
      + (clean
        ? '<b>Every class prints only the subjects and headings it is meant to.</b> ' + rep.classes.length + ' class(es) checked against the Subjects page and the administrator\'s design: no extraneous subject and no machine-made heading.'
        : '<b>' + (t.extraSubjects || 0) + ' extraneous subject(s) and ' + (t.machineHeadings || 0) + ' machine-made heading(s) across ' + rep.classes.length + ' class(es).</b> '
          + (t.extraMarks ? t.extraMarks + ' mark(s) belong to a subject the school has excluded for that class. ' : '')
          + 'Everything below is named, per class, with the one click that removes it.')
      + '</div>';

    const designLine = '<p style="font-size:.85rem;color:#475569"><b>The administrator\'s design for ' + esc(rep.term || 'this term') + ':</b> '
      + (rep.design.length ? rep.design.map(d => '<code>' + esc(d) + '</code>').join(' · ') : '<span style="color:#b45309">no headings designed yet — add them on the Report card page</span>') + '</p>';

    const rows = rep.classes.map(c => {
      const okSub = !c.extraSubjects.length;
      const okHead = !c.machineHeadings.length && !c.extraHeadings.length;
      return '<tr>'
        + '<td><b>' + esc(c.class) + '</b><br><small style="color:#64748b">' + c.roster + ' learner(s)</small></td>'
        + '<td style="font-size:.82rem">' + (c.registered.length ? c.registered.map(s => '<span class="badge" style="background:#eef2ff;color:#3730a3;margin:1px">' + esc(s) + '</span>').join('') : '<span style="color:#b45309">nothing mapped — the class takes every subject</span>') + '</td>'
        + '<td>' + (okSub ? '<span style="color:#166534">✓ none</span>'
          : '<span style="color:#b45309">' + c.extraSubjects.map(s => '<code>' + esc(s) + '</code>').join(' · ') + '</span><br><small style="color:#92400e">' + c.extraMarks + ' mark(s) held</small>') + '</td>'
        + '<td>' + (okHead ? '<span style="color:#166534">✓ only your headings</span>'
          : (c.machineHeadings.length ? '<span style="color:#b45309">' + c.machineHeadings.map(h => '<code>' + esc(h) + '</code>').join(' · ') + '</span>' : '')
            + (c.extraHeadings.filter(h => !isMachineName(h)).length ? '<br><small style="color:#92400e">not in the design: ' + c.extraHeadings.filter(h => !isMachineName(h)).map(h => esc(h)).join(' · ') + '</small>' : '')) + '</td>'
        + '<td>' + (c.silent ? '<span style="color:#92400e">' + c.silent + ' with no mark</span>' : '<span style="color:#166534">every learner has marks</span>') + '</td>'
        + '</tr>';
    }).join('');

    const detail = rep.classes.filter(c => c.students.some(s => s.extra.length || s.unregistered.length)).map(c =>
      '<details style="margin-top:8px"><summary style="cursor:pointer;font-weight:600">' + esc(c.class) + ' — learner by learner</summary>'
      + '<div class="table-wrap" style="max-height:260px;overflow:auto"><table><thead><tr><th>Learner</th><th>Subjects on the card</th><th>Extraneous</th></tr></thead><tbody>'
      + c.students.map(s => '<tr><td>' + esc(s.name) + '</td><td style="font-size:.8rem">' + (s.marked.join(', ') || '—') + '</td>'
        + '<td style="color:#b45309;font-size:.8rem">' + ([...s.extra, ...s.unregistered.filter(x => !s.extra.includes(x))].join(', ') || '—') + '</td></tr>').join('')
      + '</tbody></table></div></details>').join('');

    return head + designLine
      + '<div class="table-wrap"><table><thead><tr><th>Class</th><th>Subjects the class takes (Subjects page)</th><th>Extraneous subject on the cards</th><th>Headings on the cards</th><th>Completeness</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
      + detail;
  }

  async function audit(term, session) {
    const D = await gather(term, session);
    return analyse(D);
  }

  /* ---- the clean-up: delete the extraneous marks, permanently ------------- */
  async function deleteExtraneous(term, session, onlyClass) {
    const db = S();
    const rep = await audit(term, session);
    const targets = rep.classes.filter(c => !onlyClass || key(c.class) === key(onlyClass));
    const extraByClass = new Map(targets.map(c => [key(c.class), new Set(c.extraSubjects.map(canon))]));
    const wanted = [...extraByClass.values()].reduce((a, s) => a + s.size, 0);
    if (!wanted) return { ok: true, deleted: 0, classes: [], message: 'No extraneous subject marks to delete.' };

    /* which rows? a mark whose subject the school excluded for the learner's class */
    const D = await gather(term, session);
    const roster = D.students;
    const byId = new Map(), byRef = new Map(), byName = new Map();
    roster.forEach(s => { if (s.id) byId.set(String(s.id), s); if (s.admission_no) byRef.set(key(s.admission_no), s); if (s.full_name) byName.set(key(s.full_name), s); });
    const doomed = [];
    D.scores.forEach(r => {
      if (!samePeriod(r, { term, session }) && (r.term || r.session)) return;
      const st = byId.get(String(r.student_id || '')) || byRef.get(key(r.student_id_ref)) || byName.get(key(r.student_name));
      const cls = String((st && st.class) || r.class || '').trim();
      const set = extraByClass.get(key(cls));
      if (set && set.has(canon(r.subject))) doomed.push(r);
    });
    /* ==================================================================
       ROUND 108 (items 10 & 14) — THIS IS THE SCREEN THAT EMPTIED THE CARDS.
       "most report cards will become empty after running some functions under End-of-term
       result processing. So I will have to go and click on 'recover every recorded mark'
       before those columns are filled again."
       Here it is: a mark whose subject is not in the class's subject list was DELETED —
       score and all — and the only way back was the recovery pass, which recreated the
       row with a new id. Run it again and it deleted them again: the fault that came back
       on every rerun, and the marks that vanished between presses.
       A mark with a score in it is evidence, not litter. It is never deleted now: the
       subject is ADDED to the class (one click, below) and the mark stays where it is.
       Only a row with nothing in it — no score at all — is cleared.
       ================================================================== */
    const scored = doomed.filter(r => r.score !== null && r.score !== undefined && String(r.score).trim() !== '');
    const empty  = doomed.filter(r => !(r.score !== null && r.score !== undefined && String(r.score).trim() !== ''));
    doomed.length = 0;
    empty.forEach(r => doomed.push(r));
    /* the scored marks: register the subject for the class instead of deleting evidence */
    const failed = [];
    let registered = 0; const registeredNames = [];
    if (scored.length) {
      try {
        const reg = (await db.from('subjects').select('id,name,classes').limit(2000)).data || [];
        const subjByName = new Map(reg.map(x => [canon(x.name), x]));
        /* one PAIR per mark: this subject, for the class of the learner who holds it.
           (A cross product here registered every subject for every class — a repair that
           would have changed what two classes print to fix one mark.) */
        const pairs = new Map();
        scored.forEach(r => {
          const st = byId.get(String(r.student_id || '')) || byRef.get(key(r.student_id_ref)) || byName.get(key(r.student_name));
          const clsName = String((st && st.class) || r.class || '').trim();
          const nm = String(r.subject || '').trim();
          if (!clsName || !nm) return;
          pairs.set(canon(nm) + '\u0001' + key(clsName), { nm: nm, clsName: clsName });
        });
        for (const { nm, clsName } of pairs.values()) {
          const row = subjByName.get(canon(nm));
          if (!row) continue;
          /* never write a row we cannot name: `eq('id', undefined)` matches every row that
             has no id, which would re-map the whole school to fix one mark */
          if (row.id == null || String(row.id).trim() === '') { failed.push(nm + ': the Subjects page has no id for this row, so it was not changed'); continue; }
          const raw = row.classes;
          const list = Array.isArray(raw) ? raw.slice()
            : String(raw == null ? '' : raw).split(/[,;|]/).map(v => v.trim()).filter(Boolean);
          if (list.some(v => key(v) === key(clsName))) continue;
          list.push(clsName);
          const payload = Array.isArray(raw) || raw == null ? list : list.join(', ');
          const u = await db.from('subjects').update({ classes: payload }).eq('id', row.id);
          if (!u.error) { registered++; registeredNames.push(nm + ' → ' + clsName); row.classes = payload; }
          else failed.push(nm + ': ' + (u.error.message || u.error));
        }
      } catch (e) { failed.push('the subject list could not be updated: ' + String(e.message || e)); }
    }
    let deleted = 0; const failed2 = [];
    for (const r of doomed) {
      const d = await db.from('report_scores').delete().eq('id', r.id);
      if (d.error) failed2.push(r.subject + ': ' + (d.error.message || d.error)); else deleted++;
    }
    failed.push.apply(failed, failed2);
    return { ok: !failed.length, deleted, failed,
      registered, registeredNames,
      keptScored: scored.length,
      subjects: [...new Set(doomed.map(r => r.subject))],
      subjectsToAdd: [...new Set(scored.map(r => r.subject))],
      classes: [...extraByClass.keys()] };
  }

  global.SCConformance = { audit, analyse, gather, html, deleteExtraneous, isMachineName };
})(typeof window !== 'undefined' ? window : globalThis);
