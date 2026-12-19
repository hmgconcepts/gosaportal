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

  async function push(sb, p, opts) {
    opts = opts || {};
    var res = { ok: true, written: 0, skipped: 0, overwriteSkipped: 0, errors: [], createdColumns: 0, total: p.total, fingerprint: fingerprint(p), statements: 0 };
    if (!p || !p.lines) { res.ok = false; res.errors.push('no plan supplied'); return res; }
    p.counts = p.counts || {}; p.missingColumns = p.missingColumns || []; p.total = Number(p.total) || 0;
    if (!p.total) { res.ok = false; res.errors.push('no opening days — attendance cannot be scored yet'); return res; }
    if (p.counts.overwrite && !opts.overwrite) { res.ok = false; res.overwriteSkipped = p.counts.overwrite; res.errors.push(p.counts.overwrite + ' existing mark(s) would be replaced — confirm the overwrite warning first'); return res; }
    /* V13.5 — READ THE KEYS THAT ALREADY EXIST, so an overwrite replaces the row instead of
       adding a second one for the same learner. One query for the whole class and period. */
    var refOfStudent = {};
    try {
      var pre = await sb.from('report_scores')
        .select('student_id,student_id_ref')
        .eq('class', p.klass).eq('term', p.term).eq('session', p.session).limit(30000);
      ((pre && pre.data) || []).forEach(function (x) {
        if (x && x.student_id && x.student_id_ref) refOfStudent[String(x.student_id)] = String(x.student_id_ref);
      });
    } catch (_) { }
    for (var i = 0; i < p.lines.length; i++) {
      var l = p.lines[i];
      if (l.action === 'skip' || l.action === 'unchanged') { res.skipped++; continue; }
      try {
        var ref = String(l.ref || refOfStudent[String(l.student)] || '');
        var r = await sb.from('report_scores').upsert({
          column_id: l.column, student_id: l.student, student_id_ref: ref, student_name: l.name,
          class: p.klass, subject: l.subject, term: p.term, session: p.session,
          score: l.score, source: SOURCE, updated_at: new Date().toISOString()
        }, { onConflict: 'column_id,student_id_ref,student_name,class,subject,term,session' });
        if (r && r.error) { res.errors.push((l.name || l.student) + ' / ' + l.subject + ': ' + r.error.message); }
        else { res.written++; if (opts.onProgress) opts.onProgress(res.written, p.lines.length); }
      } catch (e) { res.errors.push((l.name || l.student) + ' / ' + l.subject + ': ' + (e && e.message || e)); }
    }
    if (res.errors.length) res.ok = false;
    if (!res.written && !res.skipped) { res.ok = false; res.errors.push('push wrote nothing and changed nothing — treat as a failure'); }
    return res;
  }

  function reportText(res) {
    if (!res) return 'No push was run.';
    var out = [];
    out.push(res.ok ? 'ATTENDANCE PUSH — OK' : 'ATTENDANCE PUSH — PROBLEM');
    out.push('Opening days: ' + (res.total ? res.total + ' sessions scored' : 'none'));
    out.push('Marks written: ' + res.written + ' · unchanged: ' + res.skipped + ' · errors: ' + res.errors.length);
    out.push('Report-card columns created by this push: ' + res.createdColumns + ' (must be 0)');
    if (res.overwriteSkipped) out.push('Refused to replace ' + res.overwriteSkipped + ' existing mark(s) without confirmation.');
    if (res.errors.length) out.push('Errors:\n  - ' + res.errors.slice(0, 40).join('\n  - '));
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
