/* =====================================================================
   attendance-score-push.js  —  round 70, item 4
   Converts a term's attendance into a score and pushes it into the
   attendance column the ADMIN already created for every subject.

   Non-negotiables (from the school's own rules):
     · 45 opening days = 90 attendance chances (the day is marked twice:
       morning and afternoon).  A day marked once is one session, not two.
     · This module NEVER creates a report-card column.  If a subject has no
       attendance column it is reported, not invented.
     · An existing mark is only replaced when the caller passes overwrite:true
       (the UI must warn first).  A run that changes nothing says so loudly.
   Pure functions are exported so they can be tested without a database.
   ===================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SCAttendanceScore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SESSIONS_PER_DAY = 2;
  var SOURCE = 'attendance';

  function isPresent(v) {
    if (v === true) return true;
    if (v === false || v === null || v === undefined) return false;
    var s = String(v).trim().toLowerCase();
    if (!s) return false;
    return s === 'p' || s === 'present' || s === 'yes' || s === '1' || s === 'true'
        || s === 'late' || s === 'l' || s === 'morning' || s === 'afternoon'
        || s === 'full' || s === 'in';
  }
  function statusOf(r) {
    if (!r || typeof r !== 'object') return null;
    return r.status !== undefined ? r.status
         : r.present !== undefined ? r.present
         : r.state !== undefined ? r.state
         : r.mark !== undefined ? r.mark : null;
  }
  function dayOf(r) {
    var d = r && (r.date || r.day || r.attendance_date || r.checkin_date);
    if (!d) return '';
    return String(d).slice(0, 10);
  }
  function slotOf(r) {
    var s = r && (r.slot || r.session_slot || r.shift || r.period || r.half);
    if (s === undefined || s === null || s === '') return '';
    s = String(s).trim().toLowerCase();
    if (/^(am|morning|1|first)$/.test(s)) return 'am';
    if (/^(pm|afternoon|2|second)$/.test(s)) return 'pm';
    return s;
  }
  function clamp(n, a, b) { n = Number(n); if (!isFinite(n)) n = a; return Math.max(a, Math.min(b, n)); }

  /* Does this register carry two slots a day, or only one?  Decided from the
     data itself, per class, so an old single-mark register is never penalised. */
  function slotMode(rows) {
    var seen = {};
    for (var i = 0; i < (rows || []).length; i++) {
      var r = rows[i]; if (!r) continue;
      var key = String(r.student_id || r.studentId || r.student_id_ref || r.student_name || '') + '|' + dayOf(r);
      var sl = slotOf(r);
      seen[key] = seen[key] || {};
      seen[key][sl || '-'] = 1;
    }
    var keys = Object.keys(seen), two = 0, one = 0;
    for (var k = 0; k < keys.length; k++) {
      var s = Object.keys(seen[keys[k]]).filter(function (x) { return x !== '-'; });
      if (s.length >= 2) two++; else one++;
    }
    /* V13.0 (item 4) — "attendance is taken twice a day." A class where HALF the days
       carry both slots is a twice-a-day class, even when the other half was marked
       once (morning only, or an afternoon the teacher never opened). The old rule
       needed a strict majority, so a class marked AM/PM on Monday–Wednesday and once
       a day on Thursday–Friday fell back to one slot and every learner was scored out
       of half the term. A stray slot in an otherwise once-a-day register still cannot
       flip it: that needs at least as many two-slot days as one-slot days. */
    var mode = (two > 0 && two >= one) ? 'two-slot' : 'one-slot';
    return { mode: mode, days: keys.length, twoSlotDays: two, oneSlotDays: one };
  }

  /* rows: attendance records for one class in the term window.
     opts: { openingDays }  → openingDays * 2 is the denominator. */
  function samePeriod(row, term, session) {
    if (!term && !session) return true;
    var rt = row && (row.term || row.term_name), rs = row && (row.session || row.academic_session);
    if (!rt && !rs) return true;                 /* a register with no period is not excluded */
    var n = function (v) { return String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, ' '); };
    if (term && n(rt) && n(rt) !== n(term)) return false;
    if (session && n(rs) && n(rs) !== n(session)) return false;
    return true;
  }

  function summarise(rows, opts) {
    opts = opts || {};
    /* only this term's register scores this term's attendance */
    var rows_ = (rows || []).filter(function (r) { return samePeriod(r, opts.term, opts.session); });
    var sm = slotMode(rows_);
    var perDay = sm.mode === 'two-slot' ? SESSIONS_PER_DAY : 1;
    var out = {}, order = [];
    for (var i = 0; i < rows_.length; i++) {
      var r = rows_[i]; if (!r) continue;
      var id = String(r.student_id || r.studentId || r.student_id_ref || '');
      if (!id) continue;
      if (!out[id]) { out[id] = { id: id, name: r.student_name || r.studentName || '', present: 0, marks: 0, days: {}, absent: 0 }; order.push(id); }
      var p = out[id];
      var d = dayOf(r);
      p.marks++;
      var present = isPresent(statusOf(r));
      p.slots = p.slots || {};
      p.slots[slotOf(r) || '-'] = 1;
      p.days[d] = p.days[d] || { present: 0, marks: 0 };
      p.days[d].marks++;
      if (present) { p.present++; p.days[d].present++; } else p.absent++;
    }
    var openingDays = Number(opts.openingDays || 0) || sm.days || 0;
    var total = Math.round(openingDays * SESSIONS_PER_DAY);
    if (sm.mode === 'one-slot') total = openingDays; /* register only ever recorded once a day */
    var students = order.map(function (id) {
      var p = out[id];
      /* V13.0 (item 4) — ONE LEARNER, ONE HONEST COUNT.
         In a twice-a-day class, a learner whose marks carry no slot at all (an old
         row, or a teacher who marked the day once) was present for BOTH sessions of
         that day: there is no evidence of an afternoon register for him, so nobody
         may score him out of sessions that were never offered. A learner who does
         carry AM/PM marks is counted row by row, exactly as the register reads. */
      var slots = Object.keys(p.slots || {}).filter(function (x) { return x !== '-'; });
      var presentSessions = p.present;
      if (sm.mode === 'two-slot' && slots.length === 0) presentSessions = p.present * SESSIONS_PER_DAY;
      if (sm.mode === 'one-slot') presentSessions = p.present;
      if (presentSessions > total) presentSessions = total;      /* never more than the term offered */
      return {
        id: p.id, name: p.name,
        daysPresent: Object.keys(p.days).filter(function (d) { return p.days[d].present > 0; }).length,
        daysRecorded: Object.keys(p.days).length,
        present: presentSessions, total: total, slots: slots.length,
        pct: total ? Math.round(clamp(presentSessions / total, 0, 1) * 1000) / 10 : 0
      };
    });
    return { students: students, total: total, openingDays: openingDays, mode: sm.mode, perDay: perDay };
  }

  /* Attendance → score.  maxScore is the mark the admin's column is worth. */
  function toScore(present, total, maxScore) {
    var max = Number(maxScore); if (!isFinite(max) || max <= 0) max = 10;
    var t = Number(total) || 0, p = Number(present) || 0;
    if (!t) return { score: null, pct: 0, reason: 'no opening days recorded — cannot score attendance' };
    var pct = clamp(p / t, 0, 1);
    return { score: clamp(Math.round(pct * max), 0, max), pct: Math.round(pct * 1000) / 10, reason: '' };
  }

  /* Which of the admin's columns is the attendance column for a subject?
     Never guesses, never creates. */
  function pickColumn(columns, subject, klass) {
    var want = String(subject || '').trim().toLowerCase();
    var cand = (columns || []).filter(function (c) {
      if (!c) return false;
      var kind = String(c.kind || c.column_type || c.type || '').toLowerCase();
      var nm = String(c.name || c.title || c.label || c.column_name || '').toLowerCase();
      if (!/attend/.test(kind) && !/attend/.test(nm)) return false;
      var cs = String(c.subject || c.subject_name || '').trim().toLowerCase();
      if (cs && want && cs !== want) return false;
      var ck = String(c.class || c.class_name || '').trim().toLowerCase();
      if (ck && klass && ck !== String(klass).trim().toLowerCase()) return false;
      return true;
    });
    return cand.length ? cand[0] : null;
  }

  /* Build the plan. 
     sb            – supabase client
     klass, term, session, subjects[]  – scope
     maxScore      – mark value of the attendance column (default 10)
     openingDays   – school's opening days (45 → 90 chances)
     existing: { studentId + '|' + columnId : score }  – marks already stored */
  function plan(input) {
    input = input || {};
    var sum = summarise(input.rows || [], { openingDays: input.openingDays });
    var subjects = input.subjects || [];
    var columns = input.columns || [];
    var existing = input.existing || {};
    var klass = input.klass || '';
    var maxScore = input.maxScore;
    var lines = [], missingColumns = [], unchanged = 0, willWrite = 0, willOverwrite = 0;
    /* V13.5 — THE KEY. report_scores is unique on
       (column_id, student_id_ref, student_name, class, subject, term, session); a row
       written without the admission number cannot overwrite the row that HAS one, so the
       card showed two marks for one learner or none (the old write used a conflict target
       that does not exist at all). Every line now carries the learner's admission number. */
    var refOf = {};
    (input.students || []).forEach(function (st) { if (st && st.id) refOf[String(st.id)] = String(st.admission_no || ''); });
    subjects.forEach(function (subj) {
      var col = pickColumn(columns, subj, klass);
      if (!col) { missingColumns.push(subj); return; }
      sum.students.forEach(function (st) {
        var conv = toScore(st.present, sum.total, maxScore);
        var key = st.id + '|' + (col.id || col.column_id);
        var prev = existing[key];
        var hasPrev = prev !== undefined && prev !== null && prev !== '';
        if (conv.score === null) { lines.push({ student: st.id, ref: refOf[String(st.id)] || '', name: st.name, subject: subj, column: col.id, score: null, action: 'skip', reason: conv.reason }); return; }
        if (hasPrev && Number(prev) === conv.score) { unchanged++; lines.push({ student: st.id, ref: refOf[String(st.id)] || '', name: st.name, subject: subj, column: col.id, score: conv.score, previous: Number(prev), action: 'unchanged' }); return; }
        var action = hasPrev ? 'overwrite' : 'insert';
        if (hasPrev) willOverwrite++; else willWrite++;
        lines.push({ student: st.id, ref: refOf[String(st.id)] || '', name: st.name, subject: subj, column: col.id, score: conv.score, previous: hasPrev ? Number(prev) : null, action: action, present: st.present, total: st.total, pct: st.pct });
      });
    });
    return {
      klass: klass, term: input.term || '', session: input.session || '',
      total: sum.total, openingDays: sum.openingDays, mode: sum.mode,
      students: sum.students, subjects: subjects,
      lines: lines, missingColumns: missingColumns,
      counts: { insert: willWrite, overwrite: willOverwrite, unchanged: unchanged, skipped: lines.filter(function (l) { return l.action === 'skip'; }).length },
      createsColumns: false
    };
  }

  /* Execute.  A run that writes nothing is NOT silent. */
  function fingerprint(p) {
    p = p || {};
    var c = p.counts || {}, m = p.missingColumns || [];
    return [p.klass || '', p.term || '', p.session || '', c.insert || 0, c.overwrite || 0, p.total || 0, m.join('+')].join('|');
  }

  /* ======================================================================
     ROUND 102 (item 6) — "PUSH ATTENDANCE SCORES" PRINTED A WALL OF ERRORS.
     ----------------------------------------------------------------------
     The write was an `upsert(..., { onConflict: 'column_id,student_id_ref,
     student_name,class,subject,term,session' })`. `report_scores` has NO unique
     index over those columns, so PostgREST refuses every single upsert with
     "there is no unique or exclusion constraint matching the ON CONFLICT
     specification" — one error for every learner, every subject. The screen then
     listed 100+ identical red lines and there was nothing to press.

     It is not an upsert any more. The class's existing cells are read ONCE, then:

        · a cell that already holds this figure      → untouched, counted "unchanged"
        · a cell that holds a different figure       → UPDATED in place (batched by
                                                       figure, so a class with 108
                                                       marks costs a handful of
                                                       requests, not 108)
        · a cell that does not exist                 → INSERTED in chunks of 200

     Nothing is stored twice, no row is deleted, and the same run twice changes
     nothing the second time. Every error is kept with its reason so the screen can
     group them and offer the one repair that clears each kind.
     ====================================================================== */
  async function push(sb, p, opts) {
    opts = opts || {};
    var res = { ok: true, written: 0, updated: 0, skipped: 0, overwriteSkipped: 0, errors: [],
      byReason: {}, createdColumns: 0, total: p && p.total, fingerprint: fingerprint(p), statements: 0, ms: 0, stopped: false };
    /* ROUND 103 AUDIT — the run dialog's stop button sets window.SCStop.requested, and the
       column-repair engine honours it, but this push ignored it completely: a school that
       pressed stop still had every remaining mark written behind the closed dialog. The
       chunks are now checked before each one, so a stop lands between writes (never inside
       one), and what was already written is kept and reported. */
    var stopNow = function () {
      try { return !!(opts.shouldStop && opts.shouldStop()); } catch (_) { return false; }
    };
    var t0 = Date.now();
    if (!p || !p.lines) { res.ok = false; res.errors.push('no plan supplied'); return res; }
    p.counts = p.counts || {}; p.missingColumns = p.missingColumns || []; p.total = Number(p.total) || 0;
    if (!p.total) { res.ok = false; res.errors.push('no opening days — attendance cannot be scored yet'); return res; }
    if (p.counts.overwrite && !opts.overwrite) {
      res.ok = false; res.overwriteSkipped = p.counts.overwrite;
      res.errors.push(p.counts.overwrite + ' existing mark(s) would be replaced — confirm the overwrite to allow it');
      return res;
    }
    var note = function (msg, why) {
      res.errors.push(msg);
      var k = String(why || msg).replace(/\s+/g, ' ').slice(0, 120);
      res.byReason[k] = (res.byReason[k] || 0) + 1;
    };

    /* ---- what is already there, in one read ---- */
    var colIds = [];
    p.lines.forEach(function (l) { if (l.column && colIds.indexOf(l.column) < 0) colIds.push(l.column); });
    var existing = [];
    try {
      existing = await readCells(sb, colIds, p);
    } catch (e) { note('the class could not be read before writing: ' + String(e && e.message || e), 'could not read the class'); }

    var who = function (x) {
      return String(x.student_id || x.student_id_ref || x.student_name || '').trim().toLowerCase();
    };
    var cellKeyOf = function (colId, row) {
      return String(colId) + '|' + who(row) + '|' + String(row.subject || '').trim().toLowerCase();
    };
    var have = Object.create(null);
    existing.forEach(function (r) { have[cellKeyOf(r.column_id, r)] = r; });

    var toInsert = [], toUpdate = [];
    for (var i = 0; i < p.lines.length; i++) {
      var l = p.lines[i];
      if (l.action === 'skip') { res.skipped++; continue; }
      var hit = have[cellKeyOf(l.column, { student_id: l.student, student_name: l.name, subject: l.subject })];
      if (hit) {
        if (Math.abs((Number(hit.score) || 0) - (Number(l.score) || 0)) < 0.001) { res.skipped++; continue; }
        if (!opts.overwrite) { res.overwriteSkipped++; continue; }
        toUpdate.push({ id: hit.id, score: l.score });
      } else if (l.action === 'unchanged') {
        res.skipped++;                              /* the plan says it is already right */
      } else {
        toInsert.push({ column_id: l.column, student_id: l.student || null,
          student_id_ref: String(l.ref || ''), student_name: l.name || '',
          class: p.klass, subject: l.subject, term: p.term, session: p.session,
          score: l.score, source: SOURCE, updated_at: new Date().toISOString() });
      }
    }

    /* ---- updates, batched by the figure so one score costs one request ---- */
    var byScore = Object.create(null);
    toUpdate.forEach(function (u) { var k = String(u.score); (byScore[k] = byScore[k] || []).push(u.id); });
    var scoreKeys = Object.keys(byScore);
    for (var si = 0; si < scoreKeys.length; si++) {
      if (stopNow()) { res.stopped = true; break; }
      var kk = scoreKeys[si];
      var idList = byScore[kk];
      for (var a = 0; a < idList.length; a += 100) {
        if (stopNow()) { res.stopped = true; break; }
        var chunkU = idList.slice(a, a + 100);
        res.statements++;
        try {
          var ru = await sb.from('report_scores').update({ score: Number(kk), updated_at: new Date().toISOString() }).in('id', chunkU);
          if (ru && ru.error) throw new Error(ru.error.message || String(ru.error));
          res.updated += chunkU.length;
        } catch (eU) {
          note('could not update ' + chunkU.length + ' mark(s): ' + String(eU && eU.message || eU), 'the database refused an update');
        }
        if (opts.onProgress) opts.onProgress(res.written + res.updated, p.lines.length);
      }
      if (res.stopped) break;
    }

    /* ---- inserts, in chunks ---- */
    for (var b = 0; b < toInsert.length; b += 200) {
      if (stopNow()) { res.stopped = true; break; }
      var part = toInsert.slice(b, b + 200);
      try {
        var r2 = await sb.from('report_scores').insert(part);
        if (r2 && r2.error) throw new Error(r2.error.message || String(r2.error));
        res.written += part.length;
      } catch (e2) {
        /* ==================================================================
           ROUND 103 (audit 2) — ONE ROW AT A TIME, AND NEVER `ON CONFLICT`.
           ------------------------------------------------------------------
           The school's screenshot: "0 mark(s) written ... 19 refused" and every
           refusal read `there is no unique or exclusion constraint matching the
           ON CONFLICT specification`. That sentence can only come from an upsert:
           the batch was retried through SCWrite.upsert, whose FIRST attempt is the
           fast `ON CONFLICT` write this database cannot do, and its per-row failure
           list carried that message up to the screen verbatim. The retry is now a
           plain INSERT per row — the one verb that cannot ask for a unique index —
           and a duplicate-key refusal is answered by finding that row by its own key
           and correcting it in place. `ON CONFLICT` is not used on this path at all,
           so its message can no longer reach the school.
           ================================================================== */
        var why = String(e2 && e2.message || e2);
        var dupKey = /duplicate key|already exists|23505|unique/i.test(why);
        if (!dupKey) note(String(part.length) + ' mark(s) were refused as a batch: ' + why, 'the database refused the whole batch');
        for (var c = 0; c < part.length; c++) {
          try {
            var r3 = await sb.from('report_scores').insert(part[c]);
            if (r3 && r3.error) throw new Error(r3.error.message || String(r3.error));
            res.written++;
          } catch (e3) {
            var msg = String(e3 && e3.message || e3);
            /* the row is already there: find it by key and set the figure */
            if (/duplicate key|already exists|23505|unique/i.test(msg)) {
              try {
                var key6 = { column_id: part[c].column_id, student_id_ref: part[c].student_id_ref,
                  student_name: part[c].student_name, subject: part[c].subject,
                  term: part[c].term, session: part[c].session };
                var q6 = sb.from('report_scores').select('id,score').limit(5);
                Object.keys(key6).forEach(function (k) {
                  q6 = q6.eq(k, key6[k] == null ? '' : key6[k]);
                });
                var found = await q6;
                var hit = ((found && found.data) || [])[0];
                if (hit && hit.id) {
                  if (Math.abs((Number(hit.score) || 0) - (Number(part[c].score) || 0)) < 0.001) { res.skipped++; continue; }
                  if (!opts.overwrite) { res.overwriteSkipped++; continue; }
                  var up6 = await sb.from('report_scores').update({ score: part[c].score, updated_at: new Date().toISOString() }).eq('id', hit.id);
                  if (up6 && up6.error) throw new Error(up6.error.message || String(up6.error));
                  res.updated++;
                  continue;
                }
                note((part[c].student_name || part[c].student_id_ref || 'a learner') + ' / ' + (part[c].subject || '?')
                  + ': the database says this learner already has a row for this heading, but it could not be found by its key — press “Make the duplicate rows one”, then push again',
                  'that learner already has a row for this heading');
              } catch (e4) {
                note((part[c].student_name || part[c].student_id_ref || 'a learner') + ' / ' + (part[c].subject || '?') + ': ' + String(e4 && e4.message || e4),
                  'that learner already has a row for this heading');
              }
            } else {
              note((part[c].student_name || part[c].student_id_ref || 'a learner') + ' / ' + (part[c].subject || '?') + ': ' + msg,
                /above the maximum|maximum/i.test(msg) ? 'a mark is above the heading maximum'
                  : /violates|not-null|null value/i.test(msg) ? 'a required field is empty'
                  : /row-level security|policy|permission/i.test(msg) ? 'this account is not allowed to write that heading'
                  : msg);
            }
          }
        }
      }
      if (opts.onProgress) opts.onProgress(res.written + res.updated, p.lines.length);
    }


    res.ok = res.errors.length === 0 && (res.written + res.updated + res.skipped) > 0;
    if (!res.written && !res.updated && !res.skipped && !res.stopped) { res.ok = false; res.errors.push('the push wrote nothing and changed nothing — treat as a failure'); }
    if (res.stopped) res.ok = false;   /* stopped on purpose: not a failure, but not "done" either */
    res.ms = Date.now() - t0;
    return res;
  }

  /* every cell of this class in this period, for the headings in the plan */
  async function readCells(sb, colIds, p) {
    if (typeof window !== 'undefined' && window.SCData && window.SCData.read) {
      try {
        return await window.SCData.read(sb, 'report_scores',
          { select: 'id,column_id,student_id,student_id_ref,student_name,subject,score', eq: { column_id: colIds, term: p.term, session: p.session }, page: 1000, par: 4, reuse: false });
      } catch (_) { }
    }
    var out = [];
    for (var i = 0; i < colIds.length; i += 20) {
      var sl = colIds.slice(i, i + 20);
      try {
        var r = await sb.from('report_scores').select('id,column_id,student_id,student_id_ref,student_name,subject,score')
          .in('column_id', sl).eq('term', p.term).eq('session', p.session).limit(30000);
        out = out.concat((r && r.data) || []);
      } catch (_) { }
    }
    return out;
  }

  function reportText(res) {
    if (!res) return 'No push was run.';
    var out = [];
    out.push(res.ok ? 'ATTENDANCE PUSH — OK' : 'ATTENDANCE PUSH — PROBLEM');
    out.push('Opening days: ' + (res.total ? res.total + ' sessions scored' : 'none'));
    out.push('Marks written: ' + res.written + ' · unchanged: ' + res.skipped + ' · errors: ' + res.errors.length);
    out.push('Report-card columns created by this push: ' + res.createdColumns + ' (must be 0)');
    if (res.overwriteSkipped) out.push('Refused to replace ' + res.overwriteSkipped + ' existing mark(s) without confirmation.');
    if (res.updated) out.push('Marks replaced: ' + res.updated);
    if (res.errors.length) {
      out.push('Errors (' + res.errors.length + '), by reason:');
      Object.keys(res.byReason || {}).forEach(function (k) { out.push('  - ' + (res.byReason[k]) + ' × ' + k); });
      out.push('First few in full:');
      out.push('  - ' + res.errors.slice(0, 12).join('\n  - '));
    }
    if (res.ms) out.push('Took ' + (Math.round(res.ms / 100) / 10) + ' s.');
    out.push('Run fingerprint: ' + res.fingerprint);
    return out.join('\n');
  }

  return {
    SESSIONS_PER_DAY: SESSIONS_PER_DAY, SOURCE: SOURCE,
    isPresent: isPresent, slotMode: slotMode, summarise: summarise,
    toScore: toScore, pickColumn: pickColumn, plan: plan, push: push,
    reportText: reportText, fingerprint: fingerprint
  };
});
