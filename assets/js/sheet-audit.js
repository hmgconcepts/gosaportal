/* ====================================================================
   sheet-audit.js — round 70, items 9 + 13
   --------------------------------------------------------------------
   THE AUDIT OF THE THING THAT ACTUALLY GETS PRINTED
   -------------------------------------------------
   Every other check in this product verifies DATA. A parent never sees data;
   they see a broadsheet, a subject sheet and a report card. So this module
   audits the printed document itself, from the document:

     CLASS BROADSHEET
       · a learner who is not on this class's roster ("move on", last term's
         leavers, another class) appearing as a row
       · a roster learner missing a row
       · the same learner printed twice
       · a heading that is not a registered subject and carries no mark
       · a machine heading left behind by a push (MULTI-SUBJECT, SECTION A…)
       · the same subject printed twice under two spellings
       · TOTAL that is not the sum of the subject figures
       · AVG % that is not the total over the number of subjects
       · positions that contradict the averages (ties excepted)
       · grade / remark that contradict the average

     SUBJECT SHEET
       · a mark above the maximum, a negative mark, a mark that is not a number
       · a learner printed twice, a learner of another class, a roster learner
         with no row, an all-blank learner

     REPORT CARD
       · the wrong crest, or no crest at all
       · attendance shown as days when the register is marked twice a day
       · a subject row with no score breakdown
       · an offered subject missing, or a subject the learner does not offer
       · "move on"/past-learner text beside a name
       · no total obtainable, no position wording a parent can read

   NOTHING HERE WRITES. Every finding names the document, the learner and the
   cell. Fixes are offered as references to the safe repairs that already
   exist, because a document audit must never silently rewrite a mark.
   ==================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SCSheetAudit = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* the global object, however this file was loaded (page, worker or node test) */
  var G = (typeof self !== 'undefined' && self) || (typeof globalThis !== 'undefined' && globalThis) || {};

  var SEV = { blocker: 3, warning: 2, info: 1 };

  /* ---------- tolerant HTML table reading (no DOM needed, so it is testable) ---------- */
  function stripTags(s) {
    return String(s == null ? '' : s)
      .replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/\s+/g, ' ').trim();
  }
  function cells(rowHtml) {
    var out = [], re = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi, m;
    while ((m = re.exec(rowHtml))) out.push(stripTags(m[1]));
    return out;
  }
  function rowsOf(html) {
    var out = [], re = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi, m;
    while ((m = re.exec(String(html || '')))) out.push(m[1]);
    return out;
  }
  function num(v) {
    if (v == null) return null;
    var s = String(v).replace(/[%\s,]/g, '');
    if (!s || /^[-—–]+$/.test(s)) return null;
    var m = /^-?\d+(?:\.\d+)?/.exec(s);
    if (!m) return null;
    var n = Number(m[0]);
    return isFinite(n) ? n : null;
  }
  function k(v) {
    return String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]+/g, '');
  }
  function canon(v) {
    if (G.SCSubjects && G.SCSubjects.canonical) { try { return G.SCSubjects.canonical(v); } catch (_) { } }
    return k(v);
  }
  /* two headings are the same subject when their canonical keys match, or when one
     is an abbreviation of the other (MATHS / MATHEMATICS). Not a guess about what
     the subject IS — a reason to make the admin look at the pair. */
  function sameish(a, b, opts) {
    var x = k(a), y = k(b);
    if (!x || !y) return false;
    if (x === y) return true;
    var ca = canon(a), cb = canon(b);
    if (ca && ca === cb) return true;
    var n = 0;
    while (n < x.length && n < y.length && x.charAt(n) === y.charAt(n)) n++;
    /* MATHEMATICS / MATHS share "math". Two headings that are BOTH registered
       subjects are never called duplicates — only a pair where at least one is
       not a registered subject is worth an admin's attention. */
    var reg = (opts && opts.register) || {};
    var bothRegistered = !!(reg[x] && reg[y]);
    return n >= 4 && !bothRegistered;
  }
  function machineHeading(name) {
    var n = String(name || '');
    if (G.SCSubjects && G.SCSubjects.machineMade) { try { if (G.SCSubjects.machineMade({ name: n })) return true; } catch (_) { } }
    return /^multi[\s_-]*subject/i.test(n) || /^section\s+[a-z]\b/i.test(n) || /^subject\s*\d+$/i.test(n);
  }
  function gradeOf(pct) {
    var s = Number(pct) || 0;
    if (s >= 80) return 'A'; if (s >= 70) return 'B'; if (s >= 60) return 'C';
    if (s >= 50) return 'D'; if (s >= 40) return 'E'; return 'F';
  }

  /* ------------------------------- CLASS BROADSHEET ------------------------------- */
  /* ======================================================================
     ROUND 102 (items 1 / the sheet audit that listed rubbish) — WHO IS A LEARNER.
     ----------------------------------------------------------------------
     The audit printed, as blockers, things that are not learners at all:

         "printed on this class sheet but not on the class roster: 0 of 18 (—)"
         "printed on this class sheet but not on the class roster: SAT (AVERAGE)"
         "the same learner is printed 2 times: 1of18"

     Those are the sheet's own summary cells — a coverage note ("k of N"), a column
     legend ("SAT (AVERAGE)"), a totals line — picked up as if a child were sitting
     in that row. Forty-one blockers, most of them about arithmetic in a footer.

     A row is a learner only when its name reads like a name: it is not a number,
     not "n of N", not a dash, not one of the words a sheet uses for its own
     statistics. Everything else is counted once, as "summary rows ignored: n",
     so the school can see the audit looked at them and did not count them.
     ====================================================================== */
  var NOT_A_LEARNER = /^(?:sat|sat\.?|average|avg|mean|total|totals|sum|position|pos|rank|grade|remark|remarks|summary|class\s*average|class\s*mean|subject\s*average|cumulative|highest|lowest|highest\s*in\s*class|lowest\s*in\s*class|none|n\/a|na|-|—|–)$/i;

  function looksLikeLearner(name, adm) {
    var t = String(name == null ? '' : name).trim();
    if (!t) return false;
    if (/^[-—–\s.]+$/.test(t)) return false;
    if (/^\d+\s*(?:of|\/)\s*\d+/i.test(t)) return false;              /* "0 of 18", "1/18" */
    if (/^\d+(?:\.\d+)?%?$/.test(t)) return false;                     /* a bare number */
    if (/^\(?\s*(?:average|avg|total|position|pos|rank|grade|remark)\s*\)?$/i.test(t)) return false;
    if (/^(.*?)\s*\((?:average|avg|total|position|rank|sat)\)$/i.test(t)) return false;
    var bare = t.replace(/\s*\((?:average|avg|total|position|rank|sat|%)\)\s*$/i, '').trim();
    if (NOT_A_LEARNER.test(bare)) return false;
    /* a name with no letters at all cannot be a child */
    if (!/[a-z]/i.test(t)) return false;
    return true;
  }

  function parseBroadsheet(html) {
    var rs = rowsOf(html);
    var head = null, subjects = [], body = [];
    rs.forEach(function (r) {
      var c = cells(r);
      if (!c.length) return;
      if (!head && /ADM/i.test(c.join(' ')) === false && /NAME/i.test(c.join(' '))) head = c;
      else if (!head && /NAME/i.test(c.join(' '))) head = c;
      else if (c.length > 3 && !/S\/N|SN/i.test(c[0] || '') && /NAME|FULL/i.test(c.join(' '))) head = c;
    });
    if (!head) {
      /* fall back: the widest row is the header */
      var widest = [];
      rs.forEach(function (r) { var c = cells(r); if (c.length > widest.length) widest = c; });
      head = widest;
    }
    var hk = head.map(function (x) { return k(x); });
    var iName = hk.findIndex(function (x) { return /fullname|^name$|^studentname$/.test(x); });
    var iAdm = hk.findIndex(function (x) { return /^adm|admission/.test(x); });
    var iTotal = hk.findIndex(function (x) { return /^total$|totalmarks|grandtotal/.test(x); });
    var iAvg = hk.findIndex(function (x) { return /^avg|average|percent/.test(x); });
    var iPos = hk.findIndex(function (x) { return /^pos|position|rank/.test(x); });
    var iGrade = hk.findIndex(function (x) { return /^grade$/.test(x); });
    var iRemark = hk.findIndex(function (x) { return /^remark/.test(x); });
    var tail = [iTotal, iAvg, iPos, iGrade, iRemark].filter(function (i) { return i >= 0; });
    var firstTail = tail.length ? Math.min.apply(null, tail) : head.length;
    var lead = [0, iName, iAdm].filter(function (i) { return i >= 0; });
    var skip = {}; lead.concat(tail).forEach(function (i) { skip[i] = 1; });
    head.forEach(function (h, i) {
      if (skip[i]) return;
      if (i && i < firstTail && h) subjects.push({ name: h, index: i });
    });
    var ignored = 0;
    rs.forEach(function (r) {
      var c = cells(r);
      /* ROUND 102 — THE HEADER ROW WAS BEING READ AS A CHILD.
         `c === head` compares two fresh arrays, so it was never true: the heading
         row ("S/N · NAME · ADM · MATHS …") came back as a learner called NAME, and
         every subject column in it was reported as "is not a number". Compare the
         WORDS, and skip any row whose name cell is the heading's own label. */
      if (!c.length) return;
      if (hk.length && c.length === hk.length && c.every(function (x, i) { return k(x) === hk[i]; })) return;
      if (iName < 0 || !c[iName]) return;
      if (/full name|student name/i.test(c[iName])) return;
      /* ROUND 102 — a footer, a coverage note or a legend is not a learner */
      if (!looksLikeLearner(c[iName], iAdm >= 0 ? c[iAdm] : '')) { ignored++; return; }
      var cellsBySubject = {};
      subjects.forEach(function (s) { cellsBySubject[s.name] = c[s.index]; });
      body.push({
        name: c[iName], adm: iAdm >= 0 ? c[iAdm] : '',
        cells: cellsBySubject,
        total: iTotal >= 0 ? num(c[iTotal]) : null,
        avg: iAvg >= 0 ? num(c[iAvg]) : null,
        pos: iPos >= 0 ? num(c[iPos]) : null,
        grade: iGrade >= 0 ? String(c[iGrade] || '') : '',
        remark: iRemark >= 0 ? String(c[iRemark] || '') : ''
      });
    });
    var metaM = /<p class="meta">([\s\S]*?)<\/p>/i.exec(String(html || ''));
    return { head: head, subjects: subjects, rows: body, ignored: ignored, meta: metaM ? stripTags(metaM[1]) : '' };
  }

  /* roster: [{id, full_name, admission_no, class}] — the truth about who belongs */
  function auditBroadsheet(input) {
    input = input || {};
    var parsed = typeof input.html === 'string' ? parseBroadsheet(input.html) : (input.parsed || parseBroadsheet(''));
    var roster = input.roster || [];
    var register = (input.register || []).map(function (s) { return typeof s === 'string' ? s : (s && s.name); }).filter(Boolean);
    var regSet = {}, regCanon = {};
    register.forEach(function (n) { regSet[k(n)] = 1; regCanon[canon(n)] = (regCanon[canon(n)] || 0) + 1; });
    var findings = [];
    var add = function (sev, code, text, who) { findings.push({ severity: sev, code: code, text: text, who: who || null, doc: 'class broadsheet' }); };

    var names = {}, adm = {};
    parsed.rows.forEach(function (r) {
      var K = k(r.name);
      names[K] = (names[K] || 0) + 1;
      if (r.adm) adm[k(r.adm)] = (adm[k(r.adm)] || 0) + 1;
    });
    Object.keys(names).forEach(function (K) {
      if (names[K] > 1) add('blocker', 'duplicate-learner', 'the same learner is printed ' + names[K] + ' times: ' + K);
    });

    /* membership — the "move on" fault */
    var rosterK = {}, rosterRef = {};
    roster.forEach(function (s) { if (s && s.full_name) rosterK[k(s.full_name)] = s; if (s && s.admission_no) rosterRef[k(s.admission_no)] = s; });
    if (roster.length) {
      parsed.rows.forEach(function (r) {
        var inRoster = rosterK[k(r.name)] || (r.adm && rosterRef[k(r.adm)]);
        if (!inRoster) add('blocker', 'foreign-learner', 'printed on this class sheet but not on the class roster: ' + r.name + (r.adm ? ' (' + r.adm + ')' : ''), r.name);
      });
      roster.forEach(function (s) {
        var K = k(s.full_name);
        var seen = parsed.rows.some(function (r) { return k(r.name) === K || (s.admission_no && k(r.adm) === k(s.admission_no)); });
        if (!seen) add('blocker', 'missing-learner', 'on the roster but has no row on the sheet: ' + s.full_name, s.full_name);
      });
    }

    /* subjects */
    var seenSubject = {}, seenNames = {};
    parsed.subjects.forEach(function (s) {
      var c = canon(s.name), K = k(s.name);
      if (machineHeading(s.name)) { add('blocker', 'machine-heading', 'a heading the system created is printed as a subject: ' + s.name); return; }
      seenSubject[c] = (seenSubject[c] || 0) + 1;
      if (Object.keys(seenSubject).length && seenSubject[c] > 1) add('blocker', 'duplicate-subject', 'the same subject is printed twice (' + s.name + ')');
      var twin = Object.keys(seenNames).filter(function (n) { return sameish(n, s.name, { register: regSet }); });
      if (twin.length) add('warning', 'duplicate-subject', 'one subject is printed twice under two spellings: "' + twin[0] + '" and "' + s.name + '" — merge them to one heading');
      seenNames[s.name] = 1;
      /* ROUND 103 — "ATTENDANCE is not a registered subject" was a blocker on every
         class. It is not a subject and it is not missing: the card prints it as a
         column (max 5), the register fills it, and the sheet prints it beside the
         subjects. A system heading is checked for blanks, never for registration. */
      var isSystemHeading = /^(attendance|present|punctuality|conduct|behaviour|behavior)$/i.test(String(s.name || '').trim())
        || (function () { try { return !!(window.SCRepair && SCRepair.roleOf && SCRepair.roleOf(s.name) && SCRepair.roleOf(s.name) !== 'subject'); } catch (_) { return false; } })();
      if (!isSystemHeading && !regSet[K] && !regCanon[c]) {
        var carries = parsed.rows.some(function (r) { return num(r.cells[s.name]) !== null; });
        add(carries ? 'warning' : 'blocker', 'unregistered-subject',
          'heading "' + s.name + '" is not a registered subject' + (carries ? ' and carries marks — map it to its real subject' : ' and carries no marks — remove it'), null);
      }
      var blanks = parsed.rows.filter(function (r) { return num(r.cells[s.name]) === null; }).length;
      if (blanks && parsed.rows.length && blanks / parsed.rows.length >= 0.5) add('warning', 'mostly-blank-subject', s.name + ' is blank for ' + blanks + ' of ' + parsed.rows.length + ' learner(s)');
    });
    if (!parsed.subjects.length) add('blocker', 'no-subjects', 'the sheet has no subject columns at all');

    /* arithmetic that a parent can do in their head */
    parsed.rows.forEach(function (r) {
      var vals = parsed.subjects.map(function (s) { return num(r.cells[s.name]); }).filter(function (v) { return v !== null; });
      if (r.total !== null && vals.length) {
        var sum = vals.reduce(function (a, b) { return a + b; }, 0);
        if (Math.abs(sum - r.total) > 0.6) add('blocker', 'total-mismatch', r.name + ': TOTAL ' + r.total + ' but the subject figures add up to ' + Math.round(sum * 10) / 10, r.name);
        if (r.avg !== null) {
          /* ROUND 103 — THE AVERAGE WAS DIVIDED BY THE WRONG NUMBER.
             The sheet divides the term's total by the number of subjects the card
             prints (sixteen). This check divided by the number of subjects that
             happened to carry a mark (one), so a correct card was reported as a
             blocker nineteen times: "AVG 15.2% but 16 ÷ 1 = 16%". A figure is only
             wrong when it matches NEITHER denominator — the card's own count and the
             count of graded subjects — and the message now shows both. */
          var printedN = parsed.subjects.length || 0;
          var cands = [];
          if (vals.length) cands.push(sum / vals.length);
          if (printedN && printedN !== vals.length) cands.push(sum / printedN);
          var agrees = cands.some(function (a) { return Math.abs(a - r.avg) <= 0.6; });
          var shown = cands.map(function (a, ix) { return Math.round(sum * 10) / 10 + ' ÷ ' + (ix === 0 ? vals.length : printedN) + ' = ' + Math.round(a * 10) / 10; }).join(' or ');
          if (!agrees) add('blocker', 'average-mismatch', r.name + ': AVG ' + r.avg + '% but ' + shown + '%', r.name);
        }
        if (r.grade && r.grade.length <= 2 && r.avg !== null && gradeOf(r.avg) !== String(r.grade).trim().toUpperCase()) {
          add('warning', 'grade-mismatch', r.name + ': grade ' + r.grade + ' does not match ' + r.avg + '% (should be ' + gradeOf(r.avg) + ')', r.name);
        }
      }
      parsed.subjects.forEach(function (s) {
        var raw = r.cells[s.name], v = num(raw);
        /* ROUND 102 — "—" is how a sheet prints "no mark yet". It is not a fault, and
           printing one warning per learner per subject turned 6 blanks into 96 lines. */
        var txt = stripTags(raw == null ? '' : raw).trim();
        var blankish = !txt || /^[-—–.\s]+$/.test(txt) || /^n\/?a$/i.test(txt);
        if (raw && !blankish && v === null) add('warning', 'non-numeric-cell', r.name + ' / ' + s.name + ': "' + txt.slice(0, 24) + '" is not a number', r.name);
        if (v !== null && (v < 0 || v > 100)) add('blocker', 'out-of-range', r.name + ' / ' + s.name + ': ' + v + ' is outside 0–100', r.name);
      });
    });

    /* positions must not contradict the averages */
    var ranked = parsed.rows.filter(function (r) { return r.pos !== null && r.avg !== null; });
    if (ranked.length > 1) {   /* two learners are enough to contradict each other */
      var sorted = ranked.slice().sort(function (a, b) { return b.avg - a.avg; });
      var worst = null;
      for (var i = 1; i < sorted.length; i++) {
        /* sorted by average, highest first: a LOWER average placed BETTER (smaller
           position number) than the learner above it is the contradiction */
        if (sorted[i].avg < sorted[i - 1].avg - 0.001 && sorted[i].pos < sorted[i - 1].pos) { worst = sorted[i]; break; }
      }
      if (worst) add('blocker', 'position-contradiction', 'positions contradict the averages (lowest example: ' + worst.name + ' is ' + worst.pos + ' with ' + worst.avg + '% while a lower average is placed above)', worst.name);
      var positions = ranked.map(function (r) { return r.pos; });
      var maxPos = Math.max.apply(null, positions);
      if (maxPos > parsed.rows.length) add('warning', 'position-out-of-cohort', 'a position of ' + maxPos + ' is printed for ' + parsed.rows.length + ' learner(s)');
    }

    var stats = {
      learners: parsed.rows.length, subjects: parsed.subjects.length,
      blanks: parsed.rows.reduce(function (a, r) { return a + parsed.subjects.filter(function (s) { return num(r.cells[s.name]) === null; }).length; }, 0),
      classAverage: parsed.rows.length ? Math.round(parsed.rows.reduce(function (a, r) { return a + (r.avg || 0); }, 0) / parsed.rows.length * 10) / 10 : null
    };
    return { ok: !findings.some(function (f) { return f.severity === 'blocker'; }), findings: findings, stats: stats, parsed: parsed };
  }

  /* ---------------------------------- SUBJECT SHEET ---------------------------------- */
  function auditSubjectSheet(input) {
    input = input || {};
    var rows = input.rows || [];
    var roster = input.roster || [];
    var maxMark = Number(input.maxMark || 100);
    var findings = [];
    var add = function (sev, code, text, who) { findings.push({ severity: sev, code: code, text: text, who: who || null, doc: 'subject sheet' }); };
    var seen = {};
    rows.forEach(function (r) {
      var name = r.student_name || r.name || '';
      if (!looksLikeLearner(name, r.student_id_ref || r.admission_no || '')) return;
      var K = k(name) + '|' + k(r.student_id_ref || r.admission_no || '');
      seen[K] = (seen[K] || 0) + 1;
      var vals = [r.ca1, r.ca2, r.ca3, r.project, r.midterm, r.cbt, r.exam, r.paper, r.total].map(num).filter(function (v) { return v !== null; });
      vals.forEach(function (v) {
        if (v < 0) add('blocker', 'negative-mark', name + ': a negative mark (' + v + ')', name);
        if (v > maxMark) add('blocker', 'over-maximum', name + ': ' + v + ' is above the maximum of ' + maxMark, name);
      });
      if (!vals.length) add('warning', 'blank-learner', name + ' has no mark at all on the subject sheet', name);
    });
    Object.keys(seen).forEach(function (K) { if (seen[K] > 1) add('blocker', 'duplicate-learner', 'the same learner appears ' + seen[K] + ' times'); });
    if (roster.length) {
      var rosterK = {};
      roster.forEach(function (s) { if (s && s.full_name) rosterK[k(s.full_name)] = s; });
      rows.forEach(function (r) {
        var n = r.student_name || r.name || '';
        if (n && !rosterK[k(n)]) add('blocker', 'foreign-learner', n + ' is on this subject sheet but not on the class roster', n);
      });
      roster.forEach(function (s) {
        if (!rows.some(function (r) { return k(r.student_name || r.name) === k(s.full_name); }))
          add('warning', 'missing-learner', s.full_name + ' has no row on this subject sheet', s.full_name);
      });
    }
    return { ok: !findings.some(function (f) { return f.severity === 'blocker'; }), findings: findings, stats: { learners: rows.length, maxMark: maxMark } };
  }

  /* ----------------------------------- REPORT CARD ----------------------------------- */
  function auditCard(input) {
    input = input || {};
    var html = String(input.html || '');
    var findings = [];
    var add = function (sev, code, text) { findings.push({ severity: sev, code: code, text: text, who: input.name || null, doc: 'report card' }); };
    var text = stripTags(html);

    /* 1. the crest */
    var logo = /<img[^>]+src="([^"]*gosa-logo[^"]*)"/i.test(html);
    if (!logo) {
      if (/<svg[\s\S]{0,400}(crest|seal|shield)/i.test(html) && !/gosa-logo/.test(html)) add('blocker', 'wrong-crest', 'the card is not using the school’s GOSA crest — an older mark is printed instead');
      else if (!/<img/i.test(html)) add('blocker', 'no-crest', 'the card has no crest image at all');
    }

    /* 2. attendance must be in sessions, with the days in brackets */
    if (/ATTENDANCE/i.test(text)) {
      if (!/session/i.test(text)) add('warning', 'attendance-days-only', 'attendance is printed in days only — the register is marked twice a day, so a parent sees half the truth');
      var m = /(\d+)\s*\/\s*(\d+)\s*session/i.exec(text);
      if (m && Number(m[2]) !== 0 && Number(m[2]) % 2 !== 0) {
        var d = /\((\d+)\s*\/\s*(\d+)\s*days?\)/i.exec(text);
        if (!d) add('warning', 'attendance-odd-total', 'the session total ' + m[2] + ' is odd — check the opening days before printing');
      }
    }

    /* 3. every subject must show its breakdown */
    var breakdownHeads = /CA\s*1|1ST\s*CA|C\.A|MID\s*TERM|MIDTERM|EXAM|CBT|PROJECT/i.test(text);
    if (!breakdownHeads) add('blocker', 'no-breakdown', 'no subject shows a score breakdown (CA / midterm / exam) — a parent cannot see how the total was earned');

    /* 4. subjects the learner does not offer, and offered subjects left off */
    if (input.rows && input.rows.length) {
      var onCard = Array.isArray(input.cardSubjects) ? input.cardSubjects.map(canon) : [];
      if (onCard.length) {
        var mine = {};
        input.rows.forEach(function (r) { mine[canon(r.subject)] = 1; });
        Object.keys(mine).forEach(function (c) {
          if (onCard.indexOf(c) < 0) add('blocker', 'offered-subject-missing', 'the learner has marks in ' + c + ' but the subject does not appear on the card');
        });
      }
    }

    /* 5. past-learner / "move on" text beside a name */
    if (/move\s*on|moved\s*on|no longer in|left the class|previous class/i.test(text)) add('blocker', 'past-learner-text', 'the card/class list carries "move on"-style text beside a learner — a parent will read it as a judgement');

    /* 6. things a parent needs to read the numbers */
    if (!/out of|obtainable|maximum/i.test(text)) add('warning', 'no-obtainable', 'the card does not say what the total is out of — the percentage is unverifiable on paper');
    if (!/position|pos\./i.test(text)) add('info', 'no-position', 'no position printed (fine only when the school withholds positions)');
    return { ok: !findings.some(function (f) { return f.severity === 'blocker'; }), findings: findings };
  }

  /* ------------------------------------ the console ------------------------------------ */
  function summarise(findings, parsed) {
    var base = _summarise(findings);
    if (parsed && parsed.ignored) {
      base.ignored = parsed.ignored;
      base.note = parsed.ignored + ' summary row(s) on the sheet (totals, averages, coverage notes) were read and deliberately not counted as learners.';
    }
    return base;
  }

  function _summarise(findings) {
    var f = findings || [];
    var b = f.filter(function (x) { return x.severity === 'blocker'; });
    var w = f.filter(function (x) { return x.severity === 'warning'; });
    var i = f.filter(function (x) { return x.severity === 'info'; });
    return { blockers: b, warnings: w, infos: i, ok: b.length === 0, verdict: b.length ? 'ERRORS FOUND' : (w.length ? 'CLEAN (with warnings)' : 'CLEAN') };
  }

  /* ROUND 101 (the note that repeated) — ONE LINE PER PROBLEM, NOT ONE PER LEARNER.
     "Ada: 39 is above the maximum of 18" eighteen times is not eighteen problems; it is
     one wrong maximum, and printing it eighteen times makes the report unreadable and the
     job look endless. Identical text is grouped; the group says how many documents share
     it and names the first few, and every individual line is still available in
     `res.findings`. */
  function groupFindings(list) {
    var by = Object.create(null), order = [];
    (list || []).forEach(function (f) {
      var t = String(f.text || '');
      var i = t.indexOf(':');
      var head = i > 0 ? t.slice(0, i) : '';
      var key = (f.doc || '') + '|' + (f.code || '') + '|' + (i > 0 ? t.slice(i + 1).trim() : t).toLowerCase();
      if (!by[key]) { by[key] = { doc: f.doc, severity: f.severity, code: f.code, body: i > 0 ? t.slice(i + 1).trim() : t, whole: t, names: [], n: 0 }; order.push(key); }
      var g = by[key]; g.n++;
      if (head && g.names.length < 4) g.names.push(head.trim());
    });
    return order.map(function (k) {
      var g = by[k];
      if (g.n === 1) return { severity: g.severity, doc: g.doc, code: g.code, text: g.whole, who: null, count: 1 };
      return { severity: g.severity, doc: g.doc, code: g.code, count: g.n,
        text: g.n + ' × ' + g.body + ' — ' + g.names.join(', ') + (g.n > g.names.length ? ', and ' + (g.n - g.names.length) + ' more' : ''),
        who: null };
    });
  }

  function reportText(res) {
    if (!res) return 'No audit was run.';
    var s = res.summary || summarise(res.findings);
    var out = [];
    out.push('SHEET AUDIT — ' + s.verdict);
    out.push('Blockers: ' + s.blockers.length + ' · Warnings: ' + s.warnings.length + ' · Notes: ' + s.infos.length);
    var line = function (f) { return '  [' + f.doc + '] ' + f.text + (f.who ? '  → ' + f.who : ''); };
    /* group before printing so a repeated reason is one line with a count */
    if (s.blockers.length) s.blockers = groupFindings(s.blockers);
    if (s.warnings.length) s.warnings = groupFindings(s.warnings);
    if (s.infos.length) s.infos = groupFindings(s.infos);
    if (s.blockers.length) out.push('BLOCKERS\n' + s.blockers.map(line).join('\n'));
    if (s.warnings.length) out.push('WARNINGS\n' + s.warnings.map(line).join('\n'));
    if (s.infos.length) out.push('NOTES\n' + s.infos.map(line).join('\n'));
    if (!res.findings || !res.findings.length) out.push('Nothing found — the documents match the data.');
    return out.join('\n');
  }

  return {
    SEV: SEV, stripTags: stripTags, cells: cells, parseBroadsheet: parseBroadsheet,
    auditBroadsheet: auditBroadsheet, auditSubjectSheet: auditSubjectSheet, auditCard: auditCard,
    summarise: summarise, reportText: reportText, groupFindings: groupFindings, gradeOf: gradeOf, machineHeading: machineHeading
  };
});
