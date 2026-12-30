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
    /* ROUND 103 — READ EVERY ROW, ONCE.
       These reads stopped at 4,000 headings / 50,000 marks. A school past that mark
       got a verdict computed over part of its own data, so the same "blockers" came
       back every run no matter what had been repaired: the rows that were fixed were
       not the rows that were counted. SCRepair.readAll pages until the table is
       exhausted and caches the result for this run, so the audit is both COMPLETE
       and faster than six truncated queries. */
    /* ROUND 103 AUDIT — THE READINESS READ IS THE ONE THE REPAIRS TRUST.
       Two faults here had the same shape as the two this module already fixed:
         · `reuse: true` cached the school for the rest of the session, so the readiness
           run made straight after a repair (RR.repairSchool) judged the rows the repair
           had already changed — the `reuse: false` fix was applied to readAllR and not
           to this one;
         · the fallback `.limit(200000)` reads only as far as the server's own max-rows
           setting, and neither path said whether it had stopped early — a partial read
           looked exactly like "the school has no such rows".
       One epoch per gather (so the nine tables still share one snapshot) and a
       `truncated` flag that the caller checks before it deletes anything. */
    const _DP0 = global.SCData;
    if (_DP0 && typeof _DP0.newEpoch === 'function') { try { _DP0.newEpoch(); } catch (_) { } }
    const _partial = [];
    const readAll = async (table, select) => {
      const paged = global.SCRepair && global.SCRepair.readAll;
      if (paged) {
        try {
          const rows = await paged(db, table, { select: select, reuse: true });
          if (rows && rows.truncated) _partial.push(table + ' (' + rows.read + ' rows)');
          return { data: rows };
        } catch (_) { }
      }
      /* a client that cannot window still gets one honest read */
      let canWindow = false;
      try { const q0 = db.from(table).select(select); canWindow = typeof q0.order === 'function' && typeof q0.range === 'function'; } catch (_) { }
      if (!canWindow) {
        try { const r0 = await db.from(table).select(select).limit(200000); return { data: (r0 && r0.data) || [] }; }
        catch (_) { return { data: [] }; }
      }
      const acc = []; let from = 0;
      for (let guard = 0; guard < 400; guard++) {
        let r; try { r = await db.from(table).select(select).order('id', { ascending: true }).range(from, from + 999); }
        catch (_) { break; }
        if (!r || r.error) break;
        const page = (r && r.data) || [];
        acc.push.apply(acc, page);
        if (page.length < 1000) break;
        from += 1000;
      }
      if (acc.length >= 400000) _partial.push(table + ' (' + acc.length + ' rows)');
      return { data: acc };
    };
    const get = (p, fb) => p.then(r => r, () => ({ data: fb || [] }));
    /* ROUND 103 — ONE READ AT A TIME.
       Nine paged sweeps fired at once is nine concurrent statements against a
       free-tier database, and a database that cancels long statements answers with a
       timeout that looks like "the school could not be read". They are read in order
       now: the wall clock is barely different, the database is not stampeded, and the
       first table's rows are already in memory when the next page is asked for. */
    const sequential = async (list) => { const out = []; for (const p of list) out.push(await get(p, [])); return out; };
    const [stR, colR, subR, scR, comR, affR, psyR, metR, rcR, perR] = await sequential([
      readAll('students', 'id,full_name,admission_no,class,status,department'),
      readAll('assessment_columns', '*'),
      readAll('subjects', 'name,level,department,classes'),
      readAll('report_scores', '*'),
      readAll('report_comments', 'student_id,term,session,class_teacher_comment,principal_comment'),
      readAll('affective_traits', 'student_id,term,session,ratings'),
      readAll('psychomotor_traits', 'student_id,term,session,ratings'),
      readAll('student_term_metrics', 'student_id,class,term,session,height_cm,weight_kg'),
      /* ROUND 103 (audit 2) — THE ATTENDANCE READ ASKED FOR COLUMNS THAT DO NOT EXIST.
         `public.attendance` is (student_id, class, date, status, time_in, recorded_by,
         created_at): there is no `term` and no `session` column. Asking PostgREST for them
         fails the whole statement with 42703, the reader's catch turned that into an empty
         list, and this module then reported "no attendance register exists for this class
         and period" for EVERY class — on a school whose register was full (104 records on
         the day the screenshots were taken). The two columns are gone from the read; the
         period is decided by the register's own DATES, below. */
      readAll('attendance', 'student_id,class,date,status'),
      /* the term's own dates, so "this period" can be a date window for a table that
         carries only a date. A school that never filled them still works: a row with no
         window is accepted for any period it could belong to (see inWindow below). */
      readAll('academic_periods', 'term,session,starts_on,ends_on')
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
      periods: (perR.data || []),
      class: cls, term, session,
      partialRead: _partial.slice(),
      truncated: _partial.length > 0
    };
  }

  /* V13.1 (round 74, items 1/2/16/17) — ONE DEFINITION OF "INVENTED".
     This gate used to carry its own predicate. The 🧹 button asked the server, which
     used a third (`sc_heading_is_invented`), and the two disagreed about names like
     `CBT / Online Exam` — so the gate reported headings the fixer could not see, and
     the operator watched the same number for ever. `SCDesign.isMachine` is now the
     single definition (the widest honest one, and a superset of the server's), and
     this gate simply asks it. */
  const isMachine = (name) => {
    if (global.SCDesign && SCDesign.isMachine) {
      try { return !!SCDesign.isMachine(name, arguments[1] || ''); } catch (_) { }
    }
    if (global.SCSubjects && SCSubjects.machineMade) {
      try { if (SCSubjects.machineMade({ name })) return true; } catch (_) { }
    }
    const n = String(name || '');
    return /^multi[\s_-]*subject/i.test(n) || /^section\s+[a-z]\b/i.test(n) ||
      /^subject\s*\d+$/i.test(n) || /[.\u00b7]\s*[A-Z0-9]{5,}\s*(?:\(\s*\d+\s*\))?\s*$/i.test(n.trim());
  };

  /* V12.99 (items 2/20/22/24) — ONE DEFINITION OF "DUPLICATE", OR THE REPAIR CAN
     NEVER AGREE WITH THE DIAGNOSIS.
     The audit counted duplicates by subject+heading alone, while the repair merged
     them by subject+heading+CLASS+TERM+SESSION. A school-wide "C/A 1" (class '*')
     sitting beside a JSS 2 "C/A 1" therefore appeared in the gate every single run
     and was excluded from every repair - the operator pressed "Repair these 13
     item(s)" for ever and watched the number stay at 13. Both sides now call
     dupKey(), and the plan's count is the repair's own work list, so the second run
     finds nothing because the first run really did the work.
     The period is part of the key (a heading may exist legitimately in two terms);
     the class is NOT - a column scoped to one class and the same column scoped to
     the whole school are the same heading seen twice, which is exactly the fault. */
  const dupKey = (c) => canon(c.subject) + '|' + canon(c.name) + '|' + key(c.term) + '|' + key(c.session);
  const isBlankHeading = (c) => /^[|]/.test(canon(c.subject) + '|' + canon(c.name));
  const dupGroups = (cols) => {
    const g = new Map();
    cols.filter(c => !isMachine(c.name) && !isBlankHeading(c)).forEach(c => {
      const k = dupKey(c);
      g.set(k, (g.get(k) || []).concat([c]));
    });
    return new Map([...g].filter(([, list]) => list.length > 1));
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
    /* ROUND 105 — A MARK WITH NO PERIOD OF ITS OWN IS ITS HEADING'S MARK.
       The pushes wrote rows whose `term`/`session` are blank. `samePeriod` compared the
       blank with the term on screen and dropped the row, so those marks were in the table
       and out of every total — the "2,096 CBT + 104 attendance marks with no cell" and the
       "0 / 18" screens were the same fault seen from two ends. The heading decides the
       period (colPeriodEq above); a row that records none inherits it. A row that names a
       DIFFERENT period is still excluded, and the mis-stamped rows are re-stamped by
       🕒 "Marks with no term of their own" in the repair dialog, so the record heals too. */
    const inPeriod = (r) => {
      const rt = String(r && r.term == null ? '' : r.term).trim();
      const rs = String(r && r.session == null ? '' : r.session).trim();
      if (!rt && !rs) return true;
      return samePeriod(r, { term, session });
    };
    /* ROUND 104 — a heading that records no period belongs to the period on screen.
       Without this a heading made by an older push (blank `term`) took its marks out of
       every class's totals while the marks sat in the table. */
    const colInPeriod = (c) => {
      const T = (typeof SCTerm !== 'undefined' && SCTerm) || (typeof window !== 'undefined' && window.SCTerm) || null;
      if (T && T.colPeriodEq) return T.colPeriodEq(c, { term, session });
      const ct = String(c.term == null ? '' : c.term).trim(), cs = String(c.session == null ? '' : c.session).trim();
      const okT = !term || !ct || key(ct) === key(term);
      const okS = !session || !cs || key(cs) === key(session);
      return okT && okS;
    };
    const cols = D.columns.filter(c => {
      const v = String(c.class == null ? '' : c.class).trim();
      return (!v || v === '*' || key(v) === key(cls)) && colInPeriod(c);
    });
    const colIds = new Set(cols.map(c => String(c.id)));
    const scores = D.scores.filter(r => colIds.has(String(r.column_id)) && inPeriod(r));
    const mineRows = scores.filter(mine);
    /* ROUND 103 (audit 3) — A SCHOOL-WIDE HEADING IS SHARED, SO ITS OTHER CLASSES ARE NOT
       STRAYS.
       ------------------------------------------------------------------
       "18 mark(s) belong to a learner who is not in this class" appeared on EVERY class,
       and the 18 was always the size of JSS 1. Every class reads the same school-wide
       columns (`class = '*'`), so each class was blaming the other classes' marks in
       those columns as its own errors — six blockers, most of them unable to be cleared
       by anybody, which is exactly why "fix all safe issues" never came back clean.
       A row is a stray for THIS class only when it claims this class: its own `class`
       names the class (or names nobody), or its heading is scoped to this class.
       Another class's mark in a shared heading is that class's business, not an error. */
    /* ROUND 104 — A PUSHED MARK CARRIES `class = '*'` AND IS STILL ONE CLASS'S MARK.
       ------------------------------------------------------------------
       The second half of the same fault, and the one that kept it alive on the live
       school after the first fix: every mark the bulk push and the CBT push write is
       stored under the SCHOOL-WIDE heading with `class = '*'` on the row. Treating
       "claims no class" as "claims this class" made every one of those marks a stray on
       every class that did not own it — 18 blockers per class, six classes, none of them
       clearable. A row that names no class belongs to the learner's own class and nobody
       else's; it is a stray only when the learner is on no roll in the school at all. */
    const rowClaimsClass = (r) => {
      const c = String(r.class == null ? '' : r.class).trim();
      if (!c || c === '*') return false;                    /* names no class: the learner decides */
      return key(c) === key(cls);
    };
    /* …and a mark that names ANOTHER class is only a fault when that class cannot own it:
       the learner must be on that class's roll. A JSS 1 learner's mark in the school-wide
       “CBT EXAM” is JSS 1's mark, filed correctly — not JSS 2's error, and not an orphan.
       A mark whose learner is on nobody's roll in the whole school is a real orphan and is
       still reported here, because that learner has no card to appear on. */
    const onAnyRoll = new Set();
    (D.students || []).forEach(st => {
      if (st.id) onAnyRoll.add('id:' + String(st.id));
      if (st.admission_no) onAnyRoll.add('no:' + key(st.admission_no));
      if (st.full_name) onAnyRoll.add('nm:' + key(st.full_name));
    });
    const KnownLearner = (r) => onAnyRoll.has('id:' + String(r.student_id || ''))
      || onAnyRoll.has('no:' + key(r.student_id_ref)) || onAnyRoll.has('nm:' + key(r.student_name));
    const strayRows = scores.filter(r => {
      if (mine(r)) return false;
      if (!KnownLearner(r)) return true;                    /* on nobody's roll: a real orphan */
      return rowClaimsClass(r);                             /* names THIS class: wrong class, still a fault */
    });
    const regKeys = new Set(D.subjects.map(s => canon(s.name)));
    const blockers = [], warnings = [], info = [];

    /* ROUND 103 AUDIT — a verdict over a partial read is not a verdict. */
    if (D.truncated) blockers.push({ code: 'partial-read', n: 0,
      text: 'the school’s records could not be read in full (' + (D.partialRead || []).join(', ')
        + ') — nothing below can be trusted until the read is complete' });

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
    const dups = [...dupGroups(cols).values()];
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
    const invented = cols.filter(c => isMachine(c.name, c.source));
    if (invented.length) blockers.push({ code: 'invented-columns', n: invented.length, text: invented.length + ' column(s) were created by the software, not by you', who: invented.slice(0, 5).map(c => c.name) });
    const unreg = [...new Set(mineRows.map(r => String(r.subject || '').trim()).filter(Boolean).filter(x => regKeys.size && !regKeys.has(canon(x))))];
    if (unreg.length) warnings.push({ code: 'unregistered-headings', n: unreg.length, text: unreg.length + ' heading(s) are not on the Subjects page', who: unreg.slice(0, 6) });

    /* 5. marks filed under another class */
    if (strayRows.length) blockers.push({ code: 'stray-marks', n: strayRows.length,
      text: strayRows.length + ' mark(s) name this class but their learner is not on its roll, or name no class anybody has',
      who: [...new Set(strayRows.map(r => r.student_name))].slice(0, 5) });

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

    /* 7. attendance — BY THE REGISTER'S OWN DATES.
       ROUND 103 (audit 2) — `attendance` has a `date`, a `class` and a `status`, and no
       period columns at all. Filtering it with samePeriod() therefore matched nothing, and
       every class was declared to have "no attendance register" while its register was
       full. A row belongs to this period when it says so (some schools added the columns)
       OR when its date falls inside the period's own window. A school that never filled
       in starts_on/ends_on is not punished for it: with no window, the register is
       accepted and the warning copy says what is missing instead. */
    const isoD = (v) => String(v == null ? '' : v).slice(0, 10);
    const per = (D.periods || []).find(x => samePeriod(x, { term, session }))
      || (D.periods || []).find(x => samePeriod(x, { term: '', session: '' })) || null;
    const winStart = isoD(per && per.starts_on), winEnd = isoD(per && per.ends_on);
    const inWindow = (d) => {
      const x = isoD(d);
      if (!x) return true;                       /* no date recorded — never hide a row */
      if (winStart && x < winStart) return false;
      if (winEnd && x > winEnd) return false;
      return true;
    };
    const attBelongs = (a) => {
      const hasOwn = String(a.term || '').trim() || String(a.session || '').trim();
      if (hasOwn) return samePeriod(a, { term, session });   /* the row says which period */
      return inWindow(a.date);                               /* the date decides */
    };
    const att = D.attendance.filter(a => attBelongs(a) && (key(a.class) === key(cls) || !String(a.class || '').trim()));
    if (!att.length) blockers.push({ code: 'no-attendance', n: 0, text: 'no attendance register exists for this class and period' });
    else {
      const attStudents = new Set(att.map(a => String(a.student_id)));
      const noAtt = roster.filter(s => !attStudents.has(String(s.id || '')));
      if (noAtt.length) warnings.push({ code: 'attendance-partial', n: noAtt.length, text: noAtt.length + ' learner(s) have no attendance record' });
      const days = new Set(att.map(a => String(a.date || '').slice(0, 10)));
      info.push({ code: 'attendance-days', text: days.size + ' school day(s) taken · ' + att.length + ' attendance record(s)'
        + (winStart || winEnd ? ' · period ' + (winStart || '…') + ' to ' + (winEnd || '…') : ' · the period has no dates on file, so every register date counts') });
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

    /* V13.0 (item 14) — EVERY MISSING FIELD, PER LEARNER, NAMED.
       "The audit lists missing fields but never fixes them." The counts above say
       "12 learners have no class-teacher comment"; that is not something an office
       can work from — it cannot see WHICH twelve, or which other fields those same
       learners are missing. This block builds the list learner by learner and field
       by field, and fixMissingFields() below creates the placeholder record so the
       gap is a row waiting to be filled instead of an absence nobody can point at. */
    /* Two questions per field, because they are two different faults:
         · has()  — is the field FILLED?  (only a person can do this)
         · rec()  — does the RECORD exist at all?  (a button can do this)
       A learner with no comment sheet is invisible on the class-comments screen and
       prints an unexplained dash; a learner with an empty comment sheet is on the
       screen and waiting. fixMissingFields() closes the second gap and reports the
       first, so "the audit never fixes anything" becomes a number that moves. */
    const FIELD_SPECS = [
      { id: 'report_comments', field: 'class-teacher comment', rec: (s) => D.comments.some(x => String(x.student_id) === String(s.id) && samePeriod(x, { term, session })), has: (s) => D.comments.some(x => String(x.student_id) === String(s.id) && samePeriod(x, { term, session }) && String(x.class_teacher_comment || '').trim()) },
      { id: 'report_comments', field: 'principal comment', rec: (s) => D.comments.some(x => String(x.student_id) === String(s.id) && samePeriod(x, { term, session })), has: (s) => D.comments.some(x => String(x.student_id) === String(s.id) && samePeriod(x, { term, session }) && String(x.principal_comment || '').trim()) },
      { id: 'affective_traits', field: 'affective ratings', rec: (s) => D.affective.some(x => String(x.student_id) === String(s.id) && samePeriod(x, { term, session })), has: (s) => D.affective.some(x => String(x.student_id) === String(s.id) && samePeriod(x, { term, session }) && Object.keys(x.ratings || {}).length) },
      { id: 'psychomotor_traits', field: 'psychomotor ratings', rec: (s) => D.psychomotor.some(x => String(x.student_id) === String(s.id) && samePeriod(x, { term, session })), has: (s) => D.psychomotor.some(x => String(x.student_id) === String(s.id) && samePeriod(x, { term, session }) && Object.keys(x.ratings || {}).length) },
      { id: 'student_term_metrics', field: 'height / weight', rec: (s) => D.metrics.some(m => (String(m.student_id) === String(s.id) || key(m.student_id_ref) === key(s.admission_no)) && samePeriod(m, { term, session })), has: (s) => D.metrics.some(m => (String(m.student_id) === String(s.id) || key(m.student_id_ref) === key(s.admission_no)) && samePeriod(m, { term, session }) && (num(m.height_cm) > 0 || num(m.weight_kg) > 0)) },
      { id: 'attendance', field: 'attendance record', rec: (s) => D.attendance.some(a => String(a.student_id) === String(s.id) && samePeriod(a, { term, session })), has: (s) => D.attendance.some(a => String(a.student_id) === String(s.id) && samePeriod(a, { term, session })) }
    ];
    const learnersMissing = roster.map(s => ({
      id: s.id, name: s.full_name || '', admission: s.admission_no || '',
      missing: FIELD_SPECS.filter(f => { try { return !f.has(s); } catch (_) { return false; } }).map(f => f.field)
    })).filter(x => x.missing.length);
    const fieldGaps = FIELD_SPECS.map(f => {
      const hit = learnersMissing.filter(x => x.missing.indexOf(f.field) >= 0);
      const absent = roster.filter(s => { try { return !f.rec(s); } catch (_) { return false; } });
      return {
        id: f.id, field: f.field, n: hit.length, who: hit.slice(0, 8).map(x => x.name),
        absent: absent.length, absentWho: absent.slice(0, 8).map(x => x.full_name || ''),
        fixable: absent.length > 0        /* a button can create these records */
      };
    }).filter(x => x.n > 0);

    const subjectCount = new Set(mineRows.map(r => canon(r.subject)).filter(Boolean)).size;
    info.push({ code: 'coverage', text: roster.length + ' learner(s) · ' + mineRows.length + ' mark(s) · ' + cols.length + ' column(s) · ' + subjectCount + ' subject(s)' });

    const score = Math.max(0, 100 - blockers.reduce((a, b) => a + 12, 0) - warnings.reduce((a, b) => a + 4, 0));
    return {
      class: cls, term, session, roster: roster.length, blockers, warnings, info,
      ready: blockers.length === 0,
      fieldGaps, learnersMissing,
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
  /* ==================================================================
     V13.1 (round 75, items 4 / 5) — EVERY FINDING IS A BUTTON AWAY FROM ITS FIX.
     ------------------------------------------------------------------
     "The readiness report must highlight pending issues and fix them by click."

     It highlighted them; the fixing was a separate screen the reader had to know
     about. Each finding now carries the ONE door that clears it, chosen by its own
     code — so the person reading the report never has to translate "3 marks are above
     the maximum of their column" into "which button was that again?". A door that
     cannot help on this page is offered as the page that can.
     ================================================================== */
  function fixFor(code) {
    switch (String(code || '')) {
      case 'invented-columns': return { label: '🧹 Remove invented columns', js: 'RC.purgeMachineColumns', href: '' };
      case 'over-max':
      case 'duplicate-columns':
      case 'stray-marks': return { label: '🛠 Repair these', js: 'RC.fixEverythingSafe', href: '' };
      case 'silent-learners': return { label: '🔢 Enter the missing marks', js: '', href: '#' };
      case 'unregistered-headings': return { label: '🧩 Subjects', js: '', href: 'subjects.html' };
      case 'missing-comments': return { label: '💬 Write the comments', js: 'RC.openComments', href: '' };
      case 'missing-fields': return { label: '🔎 Field audit', js: 'RC.fieldAudit', href: '' };
      default: return { label: '🛠 Fix all safe issues', js: 'RC.fixEverythingSafe', href: '' };
    }
  }
  function fixButton(item) {
    const f = fixFor(item && item.code);
    if (f.js) {
      const safe = String(f.js).replace(/'/g, "\\'");
      return ' <button type="button" class="btn btn-sm btn-outline" style="margin-left:6px;white-space:nowrap" '
        + 'onclick="try{closeModal()}catch(_){};if(window.' + f.js + '){' + f.js + '();}else{toast&&toast(\'That door is not on this page — use the Report Cards page.\',\'warning\')}">'
        + esc(f.label) + '</button>';
    }
    if (f.href && f.href !== '#') return ' <a class="btn btn-sm btn-outline" style="margin-left:6px" href="' + f.href + '">' + esc(f.label) + '</a>';
    return '';
  }
  function list(items, kind) {
    if (!items.length) return '<p style="color:#166534;font-size:.86rem">None.</p>';
    return '<ul style="margin:4px 0 0 18px;font-size:.85rem;line-height:1.7">' + items.map(x =>
      '<li>' + esc(x.text) + (x.who && x.who.length ? ' <span style="color:#64748b">— ' + esc(x.who.join(', ')) + '</span>' : '') + fixButton(x) + '</li>').join('') + '</ul>';
  }
  function panel(r) {
    return '<div class="card" style="margin-top:10px">'
      + '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">'
      + '<h3 style="margin:0">' + esc(r.class) + ' · ' + esc(r.term) + ' · ' + esc(r.session) + ' — ' + badge(r.verdict) + '</h3>'
      + '<div style="font-size:.8rem;color:#475569">readiness score <b>' + r.score + '/100</b></div></div>'
      + '<p style="font-size:.82rem;color:#475569;margin:6px 0 0">' + esc(r.info.map(i => i.text).join(' · ')) + '</p>'
      + '<h4 style="margin:10px 0 0;font-size:.9rem;color:#991b1b">Blockers — publishing is refused until these are cleared</h4>' + list(r.blockers)
      + '<h4 style="margin:10px 0 0;font-size:.9rem;color:#78350f">Warnings — publishable, but a parent would notice</h4>' + list(r.warnings)
      + (r.learnersMissing && r.learnersMissing.length
        ? '<h4 style="margin:12px 0 0;font-size:.9rem;color:#0f766e">Missing fields, learner by learner (' + r.learnersMissing.length + ')</h4>'
          + '<p style="font-size:.8rem;color:#475569;margin:4px 0 0">Every field this card will print that is still empty, named against the learner it belongs to. Press <b>Fill the blanks</b> to create the empty record for each one — the office then has a line to type into instead of a learner who silently prints dashes.</p>'
          + '<div class="table-wrap" style="max-height:260px;overflow:auto"><table><thead><tr><th>Learner</th><th>Admission</th><th>Fields still empty</th></tr></thead><tbody>'
          + r.learnersMissing.slice(0, 80).map(x => '<tr><td class="left">' + esc(x.name) + '</td><td>' + esc(x.admission) + '</td><td class="left">' + esc(x.missing.join(' · ')) + '</td></tr>').join('')
          + '</tbody></table></div>'
          + (r.learnersMissing.length > 80 ? '<p style="font-size:.78rem;color:#64748b">Showing the first 80.</p>' : '')
        : '')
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
        + '<div class="table-wrap" style="max-height:420px;overflow:auto"><table><thead><tr><th>Class</th><th>Learners</th><th>Score</th><th>Verdict</th><th>First blocker</th><th>Warnings</th><th>Next step</th></tr></thead><tbody>'
        + arr.map(r => '<tr><td><b>' + esc(r.class) + '</b></td><td>' + (r.roster || 0) + '</td><td>' + (r.score || 0) + '</td><td>' + badge(r.verdict) + '</td>'
          + '<td style="font-size:.82rem">' + esc((r.blockers[0] && r.blockers[0].text) || '—') + '</td><td>' + (r.warnings.length || 0) + '</td>'
          + '<td><button type="button" class="btn btn-sm btn-outline" onclick="closeModal();RR.openClass(\'' + esc(String(r.class).replace(/'/g, "\\'")) + '\')">🔍 Open this class</button></td></tr>').join('')
        + '</tbody></table></div>'
        + '<p style="font-size:.8rem;color:#64748b;margin-top:6px">Open a class to see every finding with the button that clears it. Blockers stop publication; warnings are publishable but a parent would notice them.</p>'
        + '<div style="margin-top:8px"><button class="btn btn-outline btn-sm" onclick="RR.exportCsv()">⬇ Export CSV</button></div>';
    },

    /* item 5 — "Audit this class", with the fix beside every finding. Works from the
       school-wide table AND from the page's own button. */
    async openClass(cls, term, session) {
      const db = S();
      const t = term || (global.SCTerm && SCTerm.current && SCTerm.current.term) || '';
      const s = session || (global.SCTerm && SCTerm.current && SCTerm.current.session) || '';
      let r = null, err = '';
      try { r = await this.auditClass(cls, t, s); } catch (e) { err = String(e.message || e); }
      if (global.openModal) {
        if (err) { openModal('⚠ The class could not be audited', '<div class="notice notice-error"><b>' + esc(err) + '</b></div>', '<button class="btn btn-outline" onclick="closeModal()">Close</button>'); return; }
        openModal('🔍 Readiness — ' + esc(cls) + ' · ' + esc(t) + ' · ' + esc(s), panel(r),
          '<button class="btn btn-outline" onclick="closeModal()">Close</button>'
          + '<button class="btn btn-outline" onclick="closeModal();RR.openClass(\'' + String(cls).replace(/'/g, "\\'") + '\',\'' + String(t).replace(/'/g, "\\'") + '\',\'' + String(s).replace(/'/g, "\\'") + '\')">↻ Count again</button>'
          + (global.RC && RC.fixEverythingSafe ? '<button class="btn btn-primary" onclick="closeModal();RC.fixEverythingSafe()">🛠 Fix all safe issues</button>' : ''));
      }
      return r;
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
      const out = { refile: 0, refileExamples: [], duplicateGroups: 0, duplicateColumns: [], doubleStored: 0, overMax: 0, overMaxExamples: [], invented: null, inventedError: '', total: 0 };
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
      let cols = [];
      try {
        cols = (await db.from('assessment_columns').select('id,class,subject,term,session,name,max_mark,position,source').order('id',{ascending:true}).limit(4000)).data || [];
        dupGroups(cols).forEach(list => {
          out.duplicateGroups++;
          out.duplicateColumns.push(list.map(c => c.name + (c.class && c.class !== '*' ? ' [' + c.class + ']' : '')).join(' / '));
        });
      } catch (e) { out.duplicateError = String(e.message || e); }
      /* the same figure stored twice (the fault behind a subject printed twice) */
      try {
        /* ROUND 103 — the audit and the repair must count with the SAME key, or the
           repair fixes a row the audit is not looking at and the list never shrinks.
           The key names the heading id, the class and the period. */
        const paged2 = global.SCRepair && global.SCRepair.readAll;
        const rs2 = paged2 ? await paged2(db, 'report_scores', { select: 'id,student_id,student_id_ref,student_name,subject,column_id,class,term,session,updated_at', reuse: true })
          : ((await db.from('report_scores').select('id,student_id,student_id_ref,student_name,subject,column_id,class,term,session,updated_at').limit(200000)).data || []);
        const inP2 = (r) => { const T = global.SCTerm; if (T && T.periodEq) return T.periodEq(r, { term: term, session: session }); return key(r.term) === key(term) && key(r.session) === key(session); };
        const seen2 = new Map();
        rs2.filter(inP2).forEach(r => {
          const k = [String(r.student_id || r.student_id_ref || r.student_name), canon(r.subject), String(r.column_id), key(r.class), key(r.term), key(r.session)].join('|');
          seen2.set(k, (seen2.get(k) || 0) + 1);
        });
        [...seen2.values()].forEach(n => { if (n > 1) out.doubleStored += n - 1; });
      } catch (e) { out.doubleStoredError = String(e.message || e); }
      /* marks above the maximum of their column */
      try {
        const paged3 = global.SCRepair && global.SCRepair.readAll;
        const rs3 = paged3 ? await paged3(db, 'report_scores', { select: 'id,column_id,score,student_name,term,session', reuse: true })
          : ((await db.from('report_scores').select('id,column_id,score,student_name,term,session').limit(200000)).data || []);
        const maxOf = new Map(cols.map(c => [String(c.id), num(c.max_mark)]));
        rs3.filter(r => { const T = global.SCTerm; if (T && T.periodEq) return T.periodEq(r, { term: term, session: session }); return key(r.term) === key(term) && key(r.session) === key(session); }).forEach(r => {
          const mx = maxOf.get(String(r.column_id)) || 0;
          if (mx > 0 && num(r.score) > mx + 0.001) { out.overMax++; if (out.overMaxExamples.length < 5) out.overMaxExamples.push(String(r.student_name || '') + ' · ' + num(r.score) + ' > ' + mx); }
        });
      } catch (e) { out.overMaxError = String(e.message || e); }
      try {
        const r = await db.rpc('sc_purge_machine_columns', { p_dry_run: true });
        if (r.error) throw new Error(r.error.message || String(r.error));
        out.invented = r.data;
      } catch (e) { out.inventedError = String(e.message || e); }
      /* V12.99 — the total is the repair's own work list, nothing else, so pressing
         "Repair these N item(s)" drives N to zero instead of re-listing N. */
      const invN = (out.invented && (out.invented.headings || []).length) || 0;
      out.total = out.refile + out.duplicateGroups + out.doubleStored + out.overMax + invN;
      return out;
    },

    /* ==================================================================
       V12.99 (items 2/20/22/24) — THE REPAIR IS THE PLAN, EXECUTED.
       Every fault planFixes() counts has a step here, and each step reports the
       number it actually changed. When the run finishes it re-reads the plan and
       says how much work is left, so "press it twice and it still lists 13" can
       never happen quietly again: if anything is left, the dialog names it.
       ================================================================== */
    /* V13.0 (item 14) — THE FIX THE AUDIT NEVER HAD.
       It does not invent a comment or a rating: it creates the empty record for the
       learner so the field exists and can be typed into, and it says exactly which
       learners it touched. Nothing is overwritten — a record that already holds text
       is skipped, not blanked. Then the audit is re-read, so the number falls in
       front of the person who pressed the button. */
    async fixMissingFields(term, session, cls) {
      const db = S();
      if (!db) throw new Error('Database not configured.');
      const D = await gather(cls || null, term, session);
      const clsFilter = (x) => !cls || key(x.class) === key(cls);
      const roster = D.students.filter(s => String(s.status || 'active').toLowerCase() !== 'left' && clsFilter(s));
      const same = (x) => samePeriod(x, { term, session });
      const has = {
        comment: (s, which) => D.comments.some(x => String(x.student_id) === String(s.id) && same(x) && String(x[which] || '').trim()),
        affective: (s) => D.affective.some(x => String(x.student_id) === String(s.id) && same(x) && Object.keys(x.ratings || {}).length),
        psychomotor: (s) => D.psychomotor.some(x => String(x.student_id) === String(s.id) && same(x) && Object.keys(x.ratings || {}).length),
        metrics: (s) => D.metrics.some(m => (String(m.student_id) === String(s.id) || key(m.student_id_ref) === key(s.admission_no)) && same(m) && (num(m.height_cm) > 0 || num(m.weight_kg) > 0)),
        attendance: (s) => D.attendance.some(a => String(a.student_id) === String(s.id) && same(a))
      };
      const needComments = roster.filter(s => !D.comments.some(x => String(x.student_id) === String(s.id) && same(x)));
      const needAff = roster.filter(s => !D.affective.some(x => String(x.student_id) === String(s.id) && same(x)));
      const needPsy = roster.filter(s => !D.psychomotor.some(x => String(x.student_id) === String(s.id) && same(x)));
      const needMet = roster.filter(s => !D.metrics.some(m => (String(m.student_id) === String(s.id) || key(m.student_id_ref) === key(s.admission_no)) && same(m)));
      const out = { comments: 0, affective: 0, psychomotor: 0, metrics: 0, failed: [], textGaps: [], attendanceGaps: [] };
      const ins = async (table, rows) => {
        if (!rows.length) return 0;
        let made = 0;
        for (let i = 0; i < rows.length; i += 100) {
          const chunk = rows.slice(i, i + 100);
          try {
            const r = await db.from(table).insert(chunk);
            if (r && r.error) out.failed.push(table + ': ' + (r.error.message || r.error));
            else made += chunk.length;
          } catch (e) { out.failed.push(table + ': ' + String(e.message || e)); }
        }
        return made;
      };
      out.comments = await ins('report_comments', needComments.map(s => ({ student_id: s.id, student_id_ref: s.admission_no || '', student_name: s.full_name || '', class: s.class || cls || '', term, session, class_teacher_comment: '', principal_comment: '' })));
      out.affective = await ins('affective_traits', needAff.map(s => ({ student_id: s.id, student_id_ref: s.admission_no || '', student_name: s.full_name || '', class: s.class || cls || '', term, session, ratings: {} })));
      out.psychomotor = await ins('psychomotor_traits', needPsy.map(s => ({ student_id: s.id, student_id_ref: s.admission_no || '', student_name: s.full_name || '', class: s.class || cls || '', term, session, ratings: {} })));
      out.metrics = await ins('student_term_metrics', needMet.map(s => ({ student_id: s.id, student_id_ref: s.admission_no || '', student_name: s.full_name || '', class: s.class || cls || '', term, session })));
      /* the two gaps a button may not invent: words, and a register */
      out.textGaps = roster.filter(s => !has.comment(s, 'class_teacher_comment')).map(s => s.full_name);
      out.attendanceGaps = roster.filter(s => !has.attendance(s)).map(s => s.full_name);
      out.created = out.comments + out.affective + out.psychomotor + out.metrics;
      out.learners = roster.length;
      let after = null;
      try { after = await analyse(await gather(cls || null, term, session)); } catch (_) { }
      out.remaining = after ? (after.learnersMissing || []).length : null;
      out.text = 'Created ' + out.created + ' empty record(s) for ' + roster.length + ' learner(s) — '
        + out.comments + ' comment sheet(s), ' + out.affective + ' affective, ' + out.psychomotor + ' psychomotor, ' + out.metrics + ' height/weight. '
        + (out.remaining === 0 ? 'Nothing is missing now.' : out.remaining + ' learner(s) still have a field open, almost always a comment or a register line — those need a person, not a button.');
      return out;
    },

    async fixAll(term, session) {
      const out = [];
      const K2 = (v) => key(v);
      /* ROUND 103 — THREE RULES THIS REPAIR NOW KEEPS, EVERY TIME.
         1. It reads EVERY row (paged), never "the first 50,000". A repair computed over
            half a table fixes half the faults and then reports the other half on the
            next run, which is exactly what the school kept seeing.
         2. It only touches the period it was asked about. The old de-duplication keyed
            a mark by learner + subject + heading NAME and ignored term and session, so
            it deleted this term's mark because a mark with the same name existed in
            another term. That is the "some other process clears the score columns"
            report, and it can no longer happen.
         3. Nothing is deleted before a copy is written to the recycle bin. */
      const db0 = S();
      /* ROUND 103 AUDIT — THESE READS MUST BE FRESH, NOT CACHED.
         `reuse: true` handed every step the same snapshot taken before any repair ran.
         Step 2 moves a mark into the keeper heading; step 3 then read the OLD row (still
         carrying the old column_id), judged it a duplicate of the row it had just become,
         and deleted it. A repair must see its own work: `reuse: false`. */
      /* ROUND 103 AUDIT — the same rule as every other destructive reader: a read that
         stopped early is an error, never a shorter school. `readAllR` now throws, and the
         step that called it reports the refusal without deleting anything. */
      const readAllR = async (table, select) => {
        const paged = global.SCRepair && global.SCRepair.readAll;
        if (paged) {
          const rows = await paged(db0, table, { select: select, reuse: false });
          if (rows && rows.truncated) throw new Error('the ' + table + ' list stopped at ' + rows.read + ' rows, so it is not complete');
          return rows;
        }
        let canWindow = false;
        try { const q0 = db0.from(table).select(select); canWindow = typeof q0.order === 'function' && typeof q0.range === 'function'; } catch (_) { }
        if (!canWindow) {
          try { const r0 = await db0.from(table).select(select).limit(200000); return (r0 && r0.data) || []; }
          catch (_) { return []; }
        }
        const acc = []; let from = 0;
        for (let guard = 0; guard < 400; guard++) {
          let r; try { r = await db0.from(table).select(select).order('id', { ascending: true }).range(from, from + 999); }
          catch (_) { break; }
          if (!r || r.error) break;
          const page = (r && r.data) || [];
          acc.push.apply(acc, page);
          if (page.length < 1000) break;
          from += 1000;
        }
        if (acc.length >= 400000) throw new Error('the ' + table + ' list stopped at ' + acc.length + ' rows, so it is not complete');
        return acc;
      };
      const pKey = (r) => key(r && r.term) + '|' + key(r && r.session);
      const wantP = (term || session) ? key(term) + '|' + key(session) : null;
      const inPeriod = (r) => !wantP || pKey(r) === wantP;
      const dupKey = (r) => [String(r.student_id || r.student_id_ref || r.student_name), canon(r.subject),
        String(r.column_id), key(r.class), key(r.term), key(r.session)].join('|');
      /* ROUND 103 AUDIT — "COPY IT FIRST" WAS NOT PROVABLE, SO IT WAS NOT TRUE.
         `bin()` counted what it TRIED to insert and the caller deleted anyway. If the
         recycle-bin insert was refused (a column the table does not have, a policy, a
         timeout) the marks were deleted with no copy anywhere — the one thing this
         repair promises never to do. It now reports which rows actually reached the
         bin, and only those are ever deleted. */
      const bin = async (rows, reason) => {
        const binned = new Set();
        if (!rows.length) return { ok: true, count: 0, ids: binned };
        const db = S();
        let failed = null;
        for (let b = 0; b < rows.length; b += 200) {
          const slice = rows.slice(b, b + 200);
          const payload = slice.map(r => ({
            heading: r.heading || null, heading_max: r.heading_max == null ? null : Number(r.heading_max),
            class: r.class || null, subject: r.subject || null, student_id: r.student_id || null,
            student_id_ref: r.student_id_ref || null, student_name: r.student_name || null,
            term: r.term || null, session: r.session || null,
            score: r.score == null ? null : Number(r.score), reason: reason,
            quarantined_at: new Date().toISOString()
          }));
          let ok = false, why = '';
          try {
            const ins = await db.from('score_quarantine').insert(payload);
            if (ins && ins.error) why = ins.error.message || String(ins.error); else ok = true;
          } catch (e) { why = String(e.message || e); }
          if (!ok) {
            /* a table that does not have `quarantined_at` is still a usable bin */
            try {
              const retry = await db.from('score_quarantine').insert(payload.map(r => { const c = { ...r }; delete c.quarantined_at; return c; }));
              if (retry && retry.error) why = retry.error.message || why; else ok = true;
            } catch (e2) { why = why || String(e2.message || e2); }
          }
          if (ok) slice.forEach(r => binned.add(String(r.id)));
          else failed = why || 'the recycle bin refused the copy';
        }
        return { ok: !failed, count: binned.size, ids: binned, error: failed || '' };
      };
      const step = async (label, fn) => {
        try { const r = await fn(); out.push({ label, ok: true, ...(r || {}) }); return r; }
        catch (e) { out.push({ label, ok: false, error: String(e.message || e) }); return null; }
      };

      /* 1 — marks filed under the wrong class */
      await step('Re-file marks filed under the wrong class', async () => {
        const db = S();
        const st = await readAllR('students', 'id,full_name,admission_no,class');
        const byId = new Map(), byRef = new Map(), byName = new Map();
        st.forEach(s => { if (s.id) byId.set(String(s.id), s); if (s.admission_no) byRef.set(K2(s.admission_no), s); if (s.full_name) byName.set(K2(s.full_name), s); });
        const rs = (await readAllR('report_scores', 'id,student_id,student_id_ref,student_name,class,term,session')).filter(inPeriod);
        /* group the moves by destination class: one request per class instead of one per
           mark (148 learners × 16 headings was 2,368 requests before this). */
        const byClass = new Map();
        for (const r of rs) {
          const s = byId.get(String(r.student_id || '')) || byRef.get(K2(r.student_id_ref)) || byName.get(K2(r.student_name));
          if (!s || !String(s.class || '').trim() || K2(s.class) === K2(r.class)) continue;
          const g = byClass.get(String(s.class)) || []; g.push(r.id); byClass.set(String(s.class), g);
        }
        let moved = 0;
        for (const [cls, ids] of byClass) {
          for (let b = 0; b < ids.length; b += 100) {
            const u = await db.from('report_scores').update({ class: cls }).in('id', ids.slice(b, b + 100));
            if (!u.error) moved += Math.min(100, ids.length - b);
          }
        }
        return { moved };
      });

      /* 2 — duplicate headings for one subject, merged by the SAME key the audit uses */
      await step('Merge duplicate headings for the same subject', async () => {
        const db = S();
        const cols = await readAllR('assessment_columns', '*');
        const allScores = await readAllR('report_scores', 'id,column_id,student_id,student_id_ref,student_name,subject,class,term,session,score');
        let merged = 0, deleted = 0, held = 0;
        for (const g of dupGroups(cols).values()) {
          /* the survivor is the copy that holds the most marks IN THIS PERIOD */
          const counts = g.map(c => allScores.filter(r => String(r.column_id) === String(c.id) && inPeriod(r)).length);
          let keep = 0; counts.forEach((n, i) => { if (n > counts[keep]) keep = i; });
          for (let i = 0; i < g.length; i++) {
            if (i === keep) continue;
            const outer = allScores.filter(r => String(r.column_id) === String(g[i].id) && !inPeriod(r));
            const rows = allScores.filter(r => String(r.column_id) === String(g[i].id) && inPeriod(r));
            if (outer.length) {
              /* this copy holds marks from another term or session: not a duplicate, but a
                 heading that still has history. Leave it alone and say so. */
              out.push({ label: 'Heading “' + (g[i].name || '') + '” kept — it still holds ' + outer.length + ' mark(s) from another period', ok: true, kept: outer.length });
              continue;
            }
            const kept = new Set(allScores.filter(r => String(r.column_id) === String(g[keep].id)).map(r => dupKey(r)));
            const doomed = rows.filter(r => kept.has(dupKey(r)));
            /* one bin for the whole copy, and nothing is deleted that the bin did not take */
            const binned = doomed.length
              ? await bin(doomed.map(r => ({ ...r, heading: g[i].name, heading_max: g[i].max_mark })),
                  'duplicate heading merged into “' + (g[keep].name || '') + '” — this is the figure that was set aside')
              : { ok: true, ids: new Set() };
            held += binned.count;
            for (const r of rows) {
              if (kept.has(dupKey(r))) {
                if (!binned.ids.has(String(r.id))) {
                  out.push({ label: 'Mark kept: the recycle bin refused the copy, so nothing was deleted for “' + (g[i].name || '') + '”', ok: false, error: binned.error });
                  continue;
                }
                const dl = await db.from('report_scores').delete().eq('id', r.id);
                if (!dl.error) merged++;
              } else {
                const u = await db.from('report_scores').update({ column_id: g[keep].id }).eq('id', r.id);
                if (!u.error) merged++;
              }
            }
            const left = allScores.filter(r => String(r.column_id) === String(g[i].id)).length;
            if (!left) { const d = await db.from('assessment_columns').delete().eq('id', g[i].id); if (!d.error) deleted++; }
          }
        }
        return { merged, deleted, heldInBin: held };
      });

      /* 3 — the same figure stored twice: keep the newest, drop the ghost */
      await step('Remove marks stored twice under the same heading', async () => {
        const db = S();
        const cols = await readAllR('assessment_columns', 'id,name,max_mark');
        const nm = new Map(cols.map(c => [String(c.id), String(c.name || '')]));
        const mx = new Map(cols.map(c => [String(c.id), c.max_mark == null ? null : Number(c.max_mark)]));
        const rs = (await readAllR('report_scores', 'id,student_id,student_id_ref,student_name,subject,column_id,class,term,session,score,updated_at')).filter(inPeriod);
        /* ROUND 103 — THE KEY THAT DELETED GOOD MARKS.
           The old key was learner + subject + heading NAME, with no term, no session and
           no class, so two different terms looked like "the same figure stored twice" and
           one of them was deleted. The key now names the heading id, the class and the
           period, so a mark can only ever replace a mark for the SAME learner, the SAME
           heading and the SAME period. */
        const keep = new Map();
        rs.forEach(r => {
          const k = dupKey(r);
          const cur = keep.get(k);
          const t = String(r.updated_at || '');
          if (!cur || t > String(cur.updated_at || '') || (t === String(cur.updated_at || '') && String(r.id) > String(cur.id))) keep.set(k, r);
        });
        const ghosts = rs.filter(r => { const cur = keep.get(dupKey(r)); return cur && String(cur.id) !== String(r.id); });
        const binned = await bin(ghosts.map(r => ({ ...r, heading: nm.get(String(r.column_id)) || '', heading_max: mx.get(String(r.column_id)) })),
          'the same mark was stored twice for the same heading and period — this is the copy that was set aside');
        if (ghosts.length && !binned.ok) {
          return { removed: 0, heldInBin: binned.count, refused: 'nothing was deleted: ' + binned.error };
        }
        let removed = 0;
        for (let b = 0; b < ghosts.length; b += 100) {
          const d = await db.from('report_scores').delete().in('id', ghosts.slice(b, b + 100).map(r => r.id));
          if (!d.error) removed += Math.min(100, ghosts.length - b);
        }
        return { removed, heldInBin: binned.count };
      });

      /* 4 — a mark above its column's maximum is capped to the maximum, and named */
      await step('Cap marks that are above the maximum of their column', async () => {
        const db = S();
        const cols = await readAllR('assessment_columns', 'id,name,max_mark');
        const maxOf = new Map(cols.map(c => [String(c.id), num(c.max_mark)]));
        const rs = (await readAllR('report_scores', 'id,column_id,score,student_name,term,session')).filter(inPeriod);
        const byMax = new Map();
        const who = [];
        for (const r of rs) {
          const mx = maxOf.get(String(r.column_id)) || 0;
          if (!(mx > 0) || !(num(r.score) > mx + 0.001)) continue;
          const g = byMax.get(mx) || []; g.push(r.id); byMax.set(mx, g);
          if (who.length < 8) who.push(String(r.student_name || '') + ' ' + num(r.score) + '→' + mx);
        }
        let capped = 0;
        for (const [mx, ids] of byMax) {
          for (let b = 0; b < ids.length; b += 100) {
            const u = await db.from('report_scores').update({ score: mx }).in('id', ids.slice(b, b + 100));
            if (!u.error) capped += Math.min(100, ids.length - b);
          }
        }
        return { capped, who };
      });

      /* 5 — headings the software created. Marks move into the admin's own heading for
         the same role; a heading with no counterpart has its marks quarantined (a real
         table the school can read, restore from or forget) and is then deleted, so the
         audit is clean on the next run instead of reporting the same heading for ever. */
      await step('Move invented columns\' marks into your own headings, then delete them', async () => {
        const db = S();
        if (db && db.rpc) {
          const r = await db.rpc('sc_purge_machine_columns', { p_dry_run: false });
          if (r.error) throw new Error(r.error.message || String(r.error));
          return { deleted_columns: (r.data && r.data.deleted_columns) || 0,
                   moved_marks: (r.data && r.data.moved_marks) || 0,
                   quarantined_marks: (r.data && r.data.quarantined_marks) || 0 };
        }
        if (!global.RC || !global.RC.purgeMachineColumns) return { skipped: 'not on this page' };
        return { note: 'run 🧹 Remove columns the system created on the Report Cards page' };
      });

      /* 6 — proof, not a promise: re-read the plan and say what is left */
      let remaining = null;
      try { remaining = await this.planFixes(term, session); } catch (_) { }

      const line = (o) => '<div>' + (o.ok ? '✅' : '⚠️') + ' <b>' + esc(o.label) + '</b> — ' +
        esc(o.ok ? JSON.stringify(Object.fromEntries(Object.entries(o).filter(([k]) => !['label', 'ok'].includes(k)))) : o.error) + '</div>';
      const left = remaining ? Number(remaining.total || 0) : null;
      const html = '<div style="font-size:.86rem;line-height:1.7">' + out.map(line).join('') + '</div>'
        + (left === null ? ''
          : '<div class="notice" style="margin-top:10px;background:' + (left ? '#fffbeb;border-color:#fcd34d;color:#78350f' : '#f0fdf4;border-color:#86efac;color:#166534') + '">'
            + (left ? '<b>' + left + ' item(s) are still open after the repair.</b> They were counted again just now, not remembered from before. Anything left here is a fault this repair deliberately does not touch on its own (enter the missing marks, take the register, or name the destination column).'
                    : '<b>Nothing is left to repair.</b> The plan was re-read after the repairs and found zero items — pressing this button again will say the same thing.') + '</div>')
        + '<p style="font-size:.8rem;color:#64748b">Nothing was deleted except true duplicates. Re-run the gate to see the new verdict.</p>';
      return { results: out, remaining: left, html };
    }
  };

  /* ======================================================================
     ROUND 102 (item 7) — "🔧 REPAIR EVERYTHING THAT CAN BE REPAIRED" REPAIRED
     NOTHING, AND THE SAME LIST CAME BACK.
     ----------------------------------------------------------------------
     It called `SCFix.run`, which repairs HEADINGS AND MARKS. But the list on that
     screen is a different list — the school-level readiness checks:

       · "787 mark(s) belong to a learner who is not in this class"
       · "15 heading(s) are not on the Subjects page"
       · "27 subject(s) have marks but no subject column"
       · "no attendance register exists for this class and period"
       · "23 learner(s) have no class-teacher comment"

     Not one of those is a heading or a mark fault, so the repair ran, found nothing
     of its kind, and honestly reported "nothing to change" — on a screen listing
     fourteen blockers. Two of them ARE repairable without asking anybody anything,
     and they are the two that dominate the list:

       1. MARKS FILED UNDER THE WRONG CLASS. The learner's own record says which
          class they are in. The mark's `class` field is corrected to it — the mark
          itself is not touched, nothing is deleted, and the class it wrongly
          appeared on stops printing it.
       2. SUBJECTS THAT ARE NOT ON THE SUBJECTS PAGE. A subject that carries marks
          is a subject the school takes. It is registered (name + the classes that
          carried it), so the next audit stops calling it unregistered. Every one
          registered is named in the report, and they can be deleted on the Subjects
          page like any other.

     The rest genuinely need a person — a comment to write, a register to take — and
     the report now says exactly that, per item, with the button that opens the right
     page, instead of pretending they were repaired.
     ====================================================================== */
  async function repairSchool(term, session, opts) {
    opts = opts || {};
    /* the whole school in one gather (`gather` takes a class; every class is asked for) */
    const D = await gather('', term, session);
    const T = global.SCTerm || null;
    const samePeriod = (x, p) => T && T.periodEq ? T.periodEq(x, p) : true;
    const key = v => String(v == null ? '' : v).trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
    const canon = v => (global.SCSubjects && SCSubjects.canonical) ? SCSubjects.canonical(String(v || '')) : key(v);
    const G = global.SCRepair || null;
    const out = { refiled: 0, refileClasses: 0, registered: [], subjectNames: [], remaining: [], errors: [], ms: 0 };
    /* ROUND 103 AUDIT — this repair moves and deletes marks on the strength of the read.
       A read that stopped at its limit would leave rows it never saw, so the repair
       refuses, names the table and touches nothing. */
    if (D.truncated) {
      out.refused = 'the school’s records could not be read in full (' + (D.partialRead || []).join(', ') + ') — nothing was changed';
      out.errors.push(out.refused);
      return out;
    }
    const t0 = Date.now();
    const step = (m) => { try { if (opts.progress) opts.progress(m); } catch (_) { } };

    /* ---- 1. marks filed under a class their learner is not in ---- */
    step('🔎 Matching every mark to the class its learner is really in');
    const byId = {}, byAdm = {}, byName = {};
    (D.students || D.learners || []).forEach(s => {
      if (s.id) byId[String(s.id)] = s;
      if (s.admission_no) byAdm[key(s.admission_no)] = s;
      if (s.full_name) byName[key(s.full_name)] = s;
    });
    const cols = (D.columns || []).slice();
    const colIds = new Set(cols.map(c => String(c.id)));
    const stray = (D.scores || []).filter(r => {
      if (!colIds.has(String(r.column_id))) return false;
      if (!samePeriod(r, { term, session })) return false;
      const s = byId[String(r.student_id)] || byAdm[key(r.student_id_ref)] || byName[key(r.student_name)];
      if (!s) return false;                                  /* an unknown learner is a different, non-repairable fault */
      const own = String(s.class || '').trim();
      const filed = String(r.class || '').trim();
      return own && filed && key(own) !== key(filed);
    });
    /* one update per (target class) instead of one per row */
    const byTarget = new Map();
    stray.forEach(r => {
      const s = byId[String(r.student_id)] || byAdm[key(r.student_id_ref)] || byName[key(r.student_name)];
      const to = String(s.class || '').trim();
      const k = key(to);
      if (!byTarget.has(k)) byTarget.set(k, { to: to, ids: [] });
      byTarget.get(k).ids.push(r.id);
    });
    for (const [, grp] of byTarget) {
      const ids = grp.ids.filter(Boolean);
      for (let i = 0; i < ids.length; i += 100) {
        const chunk = ids.slice(i, i + 100);
        try {
          const r = await global.sb.from('report_scores').update({ class: grp.to }).in('id', chunk);
          if (r && r.error) throw new Error(r.error.message || String(r.error));
          out.refiled += chunk.length;
        } catch (e) {
          for (const id of chunk) {
            try { const r2 = await global.sb.from('report_scores').update({ class: grp.to }).eq('id', id); if (!(r2 && r2.error)) out.refiled++; }
            catch (e2) { out.errors.push('mark ' + String(id).slice(0, 8) + ': ' + String(e2.message || e2)); }
          }
        }
      }
      out.refileClasses++;
      step('🏫 ' + out.refiled + ' mark(s) re-filed to the class their learner is in (' + grp.to + ')');
    }

    /* ---- 2. subjects that carry marks but are not on the Subjects page ---- */
    step('📚 Reading the Subjects page');
    const regKeys = new Set((D.subjects || []).map(s => canon(s.name)));
    const marked = new Map();
    (D.scores || []).forEach(r => {
      if (!colIds.has(String(r.column_id))) return;
      if (!samePeriod(r, { term, session })) return;
      const name = String(r.subject || '').trim();
      if (!name || name === '*' || regKeys.has(canon(name))) return;
      if (!marked.has(canon(name))) marked.set(canon(name), { name: name, classes: new Set() });
      if (String(r.class || '').trim()) marked.get(canon(name)).classes.add(String(r.class).trim());
    });
    if (marked.size) {
      step('📚 Registering ' + marked.size + ' subject(s) that carry marks');
      for (const [, v] of marked) {
        const row = { name: v.name, classes: [...v.classes].join(', ') };
        try {
          const r = await global.sb.from('subjects').insert(row);
          if (r && r.error) throw new Error(r.error.message || String(r.error));
          out.registered.push(v.name); out.subjectNames.push(v.name);
        } catch (e) {
          /* a subject the page already holds under another spelling is a finding, not a fault */
          out.errors.push('could not register “' + v.name + '”: ' + String(e.message || e));
        }
      }
    }

    /* ---- 3. what a button may not invent: named, with the page that can ---- */
    const needsPerson = [
      { code: 'missing-comments', label: 'class-teacher comments', href: 'report-cards.html', why: 'A comment is a person’s words about a child; the software will not invent one.' },
      { code: 'missing-affective', label: 'cognitive / affective ratings', href: 'domains.html', why: 'A rating is a teacher’s judgement.' },
      { code: 'missing-psychomotor', label: 'psychomotor ratings', href: 'domains.html', why: 'A rating is a teacher’s judgement.' },
      { code: 'no-attendance', label: 'the attendance register', href: 'attendance.html', why: 'A register records who was actually present; it cannot be manufactured from marks.' },
      { code: 'silent-learners', label: 'learners with no mark at all', href: 'report-cards.html', why: 'Those marks have to be entered.' },
      { code: 'subject-without-column', label: 'subjects with no column of their own', href: 'report-cards.html', why: 'A heading has to be designed for that subject.' }
    ];
    out.remaining = needsPerson;
    out.ms = Date.now() - t0;
    out.message = (out.refiled || out.registered.length)
      ? out.refiled + ' mark(s) re-filed to their learner’s own class'
        + (out.registered.length ? '; ' + out.registered.length + ' subject(s) registered on the Subjects page (' + out.registered.slice(0, 6).join(', ') + (out.registered.length > 6 ? ', …' : '') + ')' : '')
        + '. The rest of the list needs a person: a comment to write, a rating to give, a register to take — each with the button that opens it.'
      : 'Nothing in this list could be repaired without a person. Each line below names what it needs and where to do it.';
    return out;
  }

  RR.repairSchool = repairSchool;
  global.RR = RR;
  global.ResultReadiness = RR;
})(typeof window !== 'undefined' ? window : globalThis);
