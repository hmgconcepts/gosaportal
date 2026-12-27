/* ====================================================================
   push-matrix.js — round 70, items 5 + 7 + 11
   --------------------------------------------------------------------
   THE PUSH AS A MATRIX, NOT A GUESS
   -------------------------------------------------
   A school pushes five different things into the same report sheet:

       assignment · 1st/2nd CA · midterm · CBT exam · (and the plain exam paper)

   Each has a column the ADMIN created, for a subject, for a class, for a term.
   Every fault this product has had in that area came from one of four places:

       1. the push invented a column because it could not find the admin's one
       2. a multi-subject CBT was written as ONE subject ("MULTI-SUBJECT"),
          so the mark landed in a heading that is not a subject
       3. a category was pushed into the wrong column (a CA into the exam column)
       4. quiet omissions — a learner with no result, a subject with no column,
          were dropped without a word

   This module answers all four in one place:

       categoryOf()          which of the four buckets a column/exam belongs to
       splitSubject()        a multi-subject label into its REAL subjects
       resolveDestination()  the admin column that already exists — or null
       plan()                every line, every omission, per category
       push()                writes only into existing columns, verifies each write
       reportText()          a per-category report an admin can sign

   It never creates a report-card column. Ever. `createsColumns` is hard-coded
   false and the test asserts it.
   ==================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SCPushMatrix = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var G = (typeof self !== 'undefined' && self) || (typeof globalThis !== 'undefined' && globalThis) || {};
  var CATS = ['assignment', 'ca', 'midterm', 'exam'];
  var CAT_LABEL = { assignment: 'Assignment', ca: 'CA (continuous assessment)', midterm: 'Midterm', exam: 'CBT / exam' };

  function k(v) { return String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]+/g, ''); }
  function canon(v) {
    if (G.SCSubjects && G.SCSubjects.canonical) { try { return G.SCSubjects.canonical(v); } catch (_) { } }
    return k(v);
  }
  function norm(v) { return String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, ' '); }
  function num(v) { var n = Number(v); return isFinite(n) ? n : null; }

  /* ---------- 1. category ---------- */
  function categoryOf(source) {
    var s = typeof source === 'string' ? source
      : [source && (source.purpose || source.assessment_type || source.cbt_assessment_type),
         source && source.kind, source && source.column_type,
         source && source.name, source && source.title, source && source.label].filter(Boolean).join(' ');
    var t = k(s);
    if (!t) return 'other';
    if (/assign|homework|submission|project/.test(t)) return 'assignment';
    if (/midterm|halfterm|midtests|midtermtest/.test(t)) return 'midterm';
    if (/exam|terminal|cbt|paper|theory|objective/.test(t)) return 'exam';
    /* CA in all the spellings schools actually use: "CA", "CA 1", "1st CA",
       "2nd Test", "Continuous Assessment", "Class Work", "Quiz" */
    if (/^(1st|2nd|3rd|4th|first|second|third|fourth)?(ca|test|quiz|classwork|classworktest|continuous|continous|assessment)\d*$/.test(t)) return 'ca';
    if (/ca\d|continuousassessment|continousassessment|classwork|classtest/.test(t)) return 'ca';
    return 'other';
  }
  function isMultiSubject(v) {
    var s = String(v == null ? '' : v);
    if (/^multi[\s_-]*subject/i.test(s)) return true;
    if (G.SCSubjects && G.SCSubjects.machineMade) { try { if (G.SCSubjects.machineMade({ name: s })) return true; } catch (_) { } }
    return false;
  }

  /* ---------- 2. a multi-subject label is a COLLECTION of real subjects ---------- */
  /* Accepts "MULTI-SUBJECT", "MULTI-SUBJECT: Maths / English", "Maths+English",
     or a subject_scores object — and always returns real registered names. */
  function splitSubject(v, register) {
    var reg = (register || []).map(function (x) { return typeof x === 'string' ? x : (x && x.name); }).filter(Boolean);
    var byCanon = {};
    reg.forEach(function (n) { byCanon[canon(n)] = n; });
    var out = [];
    var push = function (raw) {
      var name = String(raw == null ? '' : raw).trim();
      if (!name) return;
      var real = byCanon[canon(name)];
      if (isMultiSubject(name) && !real) { return; } /* the label itself is never a subject */
      out.push(real || name);
    };
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      Object.keys(v).forEach(function (key) { if (num(v[key]) !== null || v[key] === 0) push(key); });
      return out;
    }
    if (Array.isArray(v)) { v.forEach(push); return out; }
    var s = String(v == null ? '' : v).trim();
    if (!s) return [];
    if (isMultiSubject(s) && !byCanon[canon(s)]) {
      var tail = s.replace(/^multi[\s_-]*subject\s*[:\-–]?\s*/i, '').trim();
      if (!tail) return [];
      s = tail;
    }
    s.split(/[\/|;,+&]|\band\b/i).forEach(push);
    /* a real subject whose name contains a comma must survive: if splitting broke a
       registered name, fall back to the whole string when it IS registered */
    if (!out.length && byCanon[canon(v)]) out.push(byCanon[canon(v)]);
    /* de-duplicate, keep order */
    var seen = {}, uniq = [];
    out.forEach(function (n) { var K = canon(n); if (!seen[K]) { seen[K] = 1; uniq.push(n); } });
    return uniq;
  }

  /* ---------- 3. the admin's existing column ---------- */
  function sameClass(colClass, klass) {
    var c = norm(colClass);
    if (!c || c === '*' || c === 'all') return true;      /* school-wide columns apply to every class */
    if (!klass) return true;
    return c === norm(klass);
  }
  function samePeriod(col, period) {
    var T = G.SCTerm;
    if (T && T.periodEq) { try { return T.periodEq({ term: col.term, session: col.session }, { term: period.term, session: period.session }); } catch (_) { } }
    var ct = norm(col.term), cs = norm(col.session), pt = norm(period.term), ps = norm(period.session);
    if (pt && ct && ct !== pt) return false;
    if (ps && cs && cs !== ps) return false;
    return true;
  }
  function resolveDestination(input) {
    var col = null, cols = input.columns || [];
    var wantSubject = canon(input.subject), wantCat = input.category;
    var period = { term: input.term || '', session: input.session || '' };
    var cands = cols.filter(function (c) {
      if (!c) return false;
      if (wantSubject && canon(c.subject) !== wantSubject) return false;
      if (categoryOf(c) !== wantCat) return false;
      if (!sameClass(c.class, input.klass)) return false;
      if (!samePeriod(c, period)) return false;
      return true;
    });
    if (cands.length) {
      /* prefer the class's own column, then the school-wide one; then lowest position */
      cands.sort(function (a, b) { return rank(a) - rank(b); });
      col = cands[0];
    }
    return { column: col, ambiguous: cands.length > 1 ? cands.length : 0 };
    function rank(c) {
      var cls = norm(c.class);
      var s = (cls && cls !== '*' && cls !== 'all') ? 0 : 10;
      return s + Number(c.position || 0);
    }
  }

  /* ---------- 4. the plan ---------- */
  /* results: [{student_id, student_id_ref, student_name, class, subject, subject_scores, score|pct, category|purpose, exam_id, max_mark}]
     exams:   optional [{id, title, class, subject, purpose, cbt_assessment_type, term, session}]
     roster:  [{id, full_name, admission_no}] */
  function plan(input) {
    input = input || {};
    var results = input.results || [];
    var columns = input.columns || [];
    var register = input.register || [];
    var roster = input.roster || [];
    var klass = input.klass || '';
    var term = input.term || '';
    var session = input.session || '';
    var maxMark = num(input.maxMark);
    if (maxMark === null) maxMark = 100;

    var lines = [], missingColumns = [], omissions = [], splitNotes = [], unmatched = [];
    var byCategory = {};
    CATS.forEach(function (c) { byCategory[c] = { category: c, label: CAT_LABEL[c], results: 0, lines: 0, students: {}, subjects: {}, missingColumns: [], omissions: [] }; });
    byCategory.other = { category: 'other', label: 'Uncategorised', results: 0, lines: 0, students: {}, subjects: {}, missingColumns: [], omissions: [] };

    var rosterKey = {};
    roster.forEach(function (s) {
      [s.id, s.admission_no, s.full_name].forEach(function (v) { if (v) rosterKey[k(v)] = s; });
    });

    results.forEach(function (r) {
      var cat = categoryOf(r);
      if (!byCategory[cat]) cat = 'other';
      var bucket = byCategory[cat];
      bucket.results++;
      var studentId = r.student_id || (rosterKey[k(r.student_id_ref)] || {}).id || (rosterKey[k(r.student_name)] || {}).id || null;
      var studentName = r.student_name || '';
      var subjectsFromParts = splitSubject(r.subject_scores, register);
      var single = r.subject ? splitSubject(r.subject, register) : [];
      /* a multi-subject row explodes into its component subjects — never one line */
      var subjects = subjectsFromParts.length ? subjectsFromParts : single;
      if (subjectsFromParts.length > 1 || (r.subject && isMultiSubject(r.subject) && single.length !== 1)) {
        splitNotes.push({
          student: studentName, category: cat, label: r.subject || 'subject_scores',
          into: subjects
        });
      }
      if (!subjects.length) {
        omissions.push({ student: studentName, category: cat, reason: 'the result has no resolvable subject (label: ' + String(r.subject || '—') + ')' });
        bucket.omissions.push(omissions[omissions.length - 1]);
        return;
      }
      if (!studentId) {
        omissions.push({ student: studentName || '(unnamed)', category: cat, reason: 'the learner could not be matched to the roster — no mark was written' });
        bucket.omissions.push(omissions[omissions.length - 1]);
        return;
      }
      /* a mark whose learner is not on THIS class's roster is an omission: writing
         it would put another class's learner (or a leaver) on this sheet */
      if (roster.length && !rosterKey[k(studentId)] && !rosterKey[k(r.student_id_ref)] && !rosterKey[k(studentName)]) {
        var stray = { student: studentName || String(studentId), category: cat, reason: 'not on this class\u2019s roster — the mark is NOT written' };
        omissions.push(stray); bucket.omissions.push(stray); return;
      }
      subjects.forEach(function (subject) {
        var raw = null;
        if (r.subject_scores && typeof r.subject_scores === 'object') {
          var hitKey = Object.keys(r.subject_scores).find(function (key) { return canon(key) === canon(subject); });
          raw = hitKey ? r.subject_scores[hitKey] : null;
        }
        if (raw === null || raw === undefined) {
          if (subjects.length === 1) raw = (r.score !== undefined ? r.score : r.pct);
        }
        var value = num(raw);
        var dest = resolveDestination({ columns: columns, subject: subject, category: cat === 'other' ? (categoryOf(r) === 'other' ? 'ca' : categoryOf(r)) : cat, klass: klass || r.class || '', term: term || r.term || '', session: session || r.session || '' });
        var target = dest.column;
        if (!target) {
          var miss = { student: studentName, subject: subject, category: cat, reason: 'no ' + cat + ' column exists for ' + subject + ' — the mark is NOT written and the column is NOT created' };
          missingColumns.push(miss);
          bucket.missingColumns.push(miss);
          lines.push({ student: studentId, name: studentName, subject: subject, category: cat, column: null, score: value, action: 'no-column', reason: miss.reason });
          return;
        }
        bucket.students[studentId] = 1;
        bucket.subjects[canon(subject)] = 1;
        bucket.lines++;
        lines.push({
          student: studentId, name: studentName, subject: subject, category: cat,
          column: target.id || target.column_id, columnName: target.name || '',
          score: value, max: num(target.max_mark) || maxMark,
          action: 'write', exam: r.exam_id || null, ambiguous: dest.ambiguous
        });
      });
    });

    /* a learner on the roster with no result for a pushed exam is an OMISSION, not a zero */
    var pushedStudents = {};
    lines.forEach(function (l) { if (l.action === 'write') pushedStudents[l.student] = 1; });
    var omittedLearners = roster.filter(function (s) { return s && s.id && !pushedStudents[String(s.id)]; })
      .map(function (s) { return { id: s.id, name: s.full_name || '', reason: 'no result in this push — left blank rather than zeroed' }; });
    omittedLearners.forEach(function (o) { omissions.push({ student: o.name, category: 'all', reason: o.reason }); });

    var counts = { write: 0, noColumn: 0, omissions: omissions.length, splits: splitNotes.length };
    lines.forEach(function (l) { if (l.action === 'write') counts.write++; else counts.noColumn++; });

    /* destructuring for the report */
    Object.keys(byCategory).forEach(function (c) {
      byCategory[c].studentCount = Object.keys(byCategory[c].students).length;
      byCategory[c].subjectCount = Object.keys(byCategory[c].subjects).length;
    });

    return {
      klass: klass, term: term, session: session, maxMark: maxMark,
      lines: lines, byCategory: byCategory, categories: CATS.concat(['other']),
      missingColumns: missingColumns, omissions: omissions, omittedLearners: omittedLearners,
      splitNotes: splitNotes, unmatched: unmatched,
      counts: counts, createsColumns: false
    };
  }

  /* ---------- 5. write, with proof ---------- */
  function fingerprint(p) {
    p = p || {};
    var c = p.counts || {};
    return [p.klass || '', p.term || '', p.session || '', c.write || 0, p.lines ? p.lines.length : 0].join('|');
  }

  async function push(sb, p, opts) {
    opts = opts || {};
    var res = {
      ok: true, written: 0, verified: 0, skipped: 0, failed: 0, createdColumns: 0,
      errors: [], perCategory: {}, fingerprint: fingerprint(p), notWritten: []
    };
    (p && p.categories || CATS).forEach(function (c) {
      res.perCategory[c] = { written: 0, failed: 0, skipped: 0, columns: {}, reasons: [] };
    });
    if (!p || !p.lines) { res.ok = false; res.errors.push('no plan supplied'); return res; }
    var writes = p.lines.filter(function (l) { return l.action === 'write'; });
    if (!writes.length) { res.ok = false; res.errors.push('the plan has no writable line — nothing would change'); return res; }

    /* ROUND 103 — ONE BATCHED WRITE INSTEAD OF ONE REQUEST PER MARK.
       This loop used to call `upsert(..., { onConflict: 'column_id,student_id' })`
       for every single mark. On a database without that unique index every one of
       them was refused with "there is no unique or exclusion constraint matching the
       ON CONFLICT specification", so the whole push wrote nothing and printed the
       same wall on every rerun. The rows are now written in one pass by SCWrite:
       read once, update only what differs, insert only what is missing. */
    var rowsToWrite = [], lineByKey = {}, KEYC = ['column_id', 'student_id_ref', 'student_name', 'class', 'subject', 'term', 'session'];
    function kk(o) { return [o.column_id, o.student_id_ref, o.student_name, o.class, o.subject, o.term, o.session].map(function (v) { return v == null ? '' : String(v); }).join('\u001f'); }
    for (var i = 0; i < writes.length; i++) {
      var l = writes[i];
      var bucket = res.perCategory[l.category] || (res.perCategory[l.category] = { written: 0, failed: 0, skipped: 0, columns: {}, reasons: [] });
      if (!l.column) { bucket.skipped++; res.skipped++; continue; }
      var row = {
        /* ROUND 103 AUDIT — `student_id` was dropped from the row by the batched rewrite.
           The old per-row write carried it (it was even part of the ON CONFLICT key), and
           the read-back below proves the push by matching column + student_id. Without it
           every push wrote rows whose student_id was NULL, the proof could never match, and
           the module declared its own successful push untrustworthy. */
        column_id: l.column, student_id: l.studentId || l.student || null, student_id_ref: l.student, student_name: l.name,
        class: p.klass, subject: l.subject, term: p.term, session: p.session,
        score: l.score, source: 'push:' + l.category, updated_at: new Date().toISOString()
      };
      rowsToWrite.push(row); lineByKey[kk(row)] = { line: l, bucket: bucket };
    }

    var w = { written: 0, inserted: 0, updated: 0, unchanged: 0, failed: [] };
    try {
      /* ROUND 103 AUDIT — `root` does not exist inside this factory: the UMD wrapper's
         parameter is not in scope here, so evaluating `root.SCWrite` threw a
         ReferenceError, the catch below turned it into "every line failed", and the whole
         push reported 0 written. The safe writer is looked up on the same global the rest
         of the module uses. */
      var _G = (typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null));
      if (_G && _G.SCWrite && _G.SCWrite.upsert) w = await _G.SCWrite.upsert(sb, 'report_scores', rowsToWrite, KEYC);
      else {   /* no SCWrite on this page: one upsert for the whole batch, still no per-row wall */
        var one = await sb.from('report_scores').upsert(rowsToWrite, { onConflict: KEYC.join(',') });
        if (one && one.error) w = { written: 0, unchanged: 0, failed: rowsToWrite.map(function (r) { return { row: r, error: one.error.message }; }) };
        else w = { written: rowsToWrite.length, unchanged: 0, failed: [] };
      }
    } catch (e) {
      w = { written: 0, unchanged: 0, failed: rowsToWrite.map(function (r) { return { row: r, error: (e && e.message) || String(e) }; }) };
    }

    var doneKeys = {};
    (w.failed || []).forEach(function (f) {
      var key = f.row ? kk(f.row) : null;
      var rec = key ? lineByKey[key] : null;
      var msg = String(f.error || 'refused');
      if (rec) {
        rec.bucket.failed++; res.failed++;
        rec.bucket.reasons.push((rec.line.name || rec.line.student) + ' / ' + rec.line.subject + ': ' + msg);
        res.errors.push((rec.line.name || rec.line.student) + ' / ' + rec.line.subject + ': ' + msg);
        res.notWritten.push(rec.line);
        if (key) doneKeys[key] = 1;
      } else {
        res.failed++; res.errors.push(msg);
      }
    });
    rowsToWrite.forEach(function (row) {
      var key = kk(row); if (doneKeys[key]) return;
      var rec = lineByKey[key]; if (!rec) return;
      rec.bucket.written++; res.written++;
      rec.bucket.columns[row.column_id] = (rec.bucket.columns[row.column_id] || 0) + 1;
    });
    res.unchanged = w.unchanged || 0;
    res.writtenNote = (w.inserted ? w.inserted + ' new, ' : '') + (w.updated ? w.updated + ' corrected, ' : '') + (w.unchanged || 0) + ' already correct';
    if (opts.onProgress) opts.onProgress(res.written, writes.length);

    /* PROOF: read the marks back. A push that cannot be read back is not a pass. */
    if (opts.verify !== false && res.written && sb && sb.from) {
      try {
        var cols = Object.keys(res.perCategory).reduce(function (a, c) {
          Object.keys(res.perCategory[c].columns).forEach(function (id) { if (a.indexOf(id) < 0) a.push(id); });
          return a;
        }, []);
        if (cols.length) {
          var back = await sb.from('report_scores').select('column_id,student_id,student_id_ref,score').in('column_id', cols).limit(20000);
          var got = {};
          ((back && back.data) || []).forEach(function (row) {
            var v = num(row.score);
            if (row.student_id != null) got[String(row.column_id) + '|' + String(row.student_id)] = v;
            /* a row written by an older build has only the admission number */
            if (row.student_id_ref != null) got[String(row.column_id) + '|ref|' + String(row.student_id_ref)] = v;
          });
          writes.forEach(function (l) {
            var v = got[String(l.column) + '|' + String(l.student)];
            var vRef = got[String(l.column) + '|ref|' + String(l.student)];
            var proved = (v != null && v === num(l.score)) || (vRef != null && vRef === num(l.score));
            if (proved) res.verified++;
          });
        }
      } catch (e) { res.errors.push('read-back failed: ' + ((e && e.message) || e)); }
    }
    if (res.written && opts.verify !== false && res.verified === 0) {
      res.ok = false;
      res.errors.push('marks were written but none could be read back — do not trust this push until the sheet is checked');
    }
    if (res.failed) res.ok = false;
    return res;
  }

  /* ---------- 6. the report ---------- */
  function reportText(res, p) {
    if (!res) return 'No push was run.';
    var out = [];
    out.push('PUSH REPORT — ' + (res.ok ? 'OK' : 'PROBLEM'));
    if (p) out.push('Class ' + (p.klass || '·') + ' · ' + (p.term || '·') + ' ' + (p.session || '·'));
    out.push('Marks written: ' + res.written + ' · verified by read-back: ' + res.verified + ' · failed: ' + res.failed + ' · skipped: ' + res.skipped);
    out.push('Report-card columns created by this push: ' + res.createdColumns + ' (must be 0)');
    (p && p.categories || []).forEach(function (c) {
      var b = res.perCategory[c]; if (!b) return;
      var label = (p.byCategory && p.byCategory[c] && p.byCategory[c].label) || c;
      out.push('');
      out.push('— ' + label + ' —');
      out.push('  written ' + b.written + ' · failed ' + b.failed + ' · skipped ' + b.skipped
        + ' · learners ' + Object.keys(b.columns).length + ' column(s) used');
      if (p.byCategory && p.byCategory[c]) {
        out.push('  planned: ' + p.byCategory[c].lines + ' mark(s) across ' + p.byCategory[c].studentCount + ' learner(s), ' + p.byCategory[c].subjectCount + ' subject(s)');
        var mc = p.byCategory[c].missingColumns || [];
        if (mc.length) out.push('  no column (not created): ' + mc.map(function (m) { return m.subject; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).join(', '));
        var om = p.byCategory[c].omissions || [];
        if (om.length) out.push('  omissions: ' + om.length + ' — ' + om.slice(0, 6).map(function (o) { return o.student + ' (' + o.reason + ')'; }).join('; '));
      }
      if (b.reasons.length) out.push('  failures:\n    - ' + b.reasons.slice(0, 30).join('\n    - '));
    });
    if (p) {
      if (p.splitNotes && p.splitNotes.length) {
        out.push('');
        out.push('Multi-subject rows split into their real subjects (' + p.splitNotes.length + '):');
        p.splitNotes.slice(0, 20).forEach(function (s) { out.push('  · ' + s.student + ': ' + s.label + ' → ' + s.into.join(' + ')); });
      }
      if (p.omittedLearners && p.omittedLearners.length) {
        out.push('');
        out.push('Learners on the roster with no result (left blank, not zeroed): ' + p.omittedLearners.length);
        p.omittedLearners.slice(0, 40).forEach(function (o) { out.push('  · ' + o.name); });
      }
    }
    if (res.errors.length) { out.push(''); out.push('Errors:\n  - ' + res.errors.slice(0, 40).join('\n  - ')); }
    out.push('');
    out.push('Fingerprint: ' + res.fingerprint);
    return out.join('\n');
  }

  return {
    CATS: CATS, CAT_LABEL: CAT_LABEL, categoryOf: categoryOf, isMultiSubject: isMultiSubject,
    splitSubject: splitSubject, resolveDestination: resolveDestination, sameClass: sameClass,
    plan: plan, push: push, reportText: reportText, fingerprint: fingerprint
  };
});
