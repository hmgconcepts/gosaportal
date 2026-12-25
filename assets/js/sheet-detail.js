/* ====================================================================
   sheet-detail.js — round 70, item 8
   --------------------------------------------------------------------
   DETAIL ON THE PRINTED DOCUMENT — WITHOUT TOUCHING THE ENGINE
   ------------------------------------------------------------
   Three documents leave this school: the class broadsheet, the subject
   sheet and the report card. Round 70 asked for all three to be "detailed,
   comprehensive and unambiguous". What that means on paper:

     BROADSHEET  a footer that answers, per subject: how many sat it, what
                 the class averaged, the highest, the lowest, how many
                 passed, and how many have no mark at all — plus a legend
                 that says what every column is.
     SUBJECT SHEET  the same statistics for that one subject, with the grade
                 distribution, so a teacher can defend the marks.
     REPORT CARD  a key that names every score column on THIS card (derived
                 from the card's own header, never hard-coded), states the
                 total obtainable, the average, the position out of how many,
                 and explains the attendance figure as sessions.

   This module is a pure string transformer: it reads the document that was
   produced and appends paragraphs and tables to it. If anything about the
   document is unexpected it returns the document UNCHANGED — a print job
   must never break because a detail block could not be built.
   ==================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SCSheetDetail = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var G = (typeof self !== 'undefined' && self) || (typeof globalThis !== 'undefined' && globalThis) || {};
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) {
    var m = /^-?\d+(?:\.\d+)?/.exec(String(v == null ? '' : v).replace(/[%\s,]/g, ''));
    return m ? Number(m[0]) : null;
  }
  function stripTags(s) {
    return String(s == null ? '' : s).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  }
  function k(v) { return String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]+/g, ''); }
  function gradeOf(p) {
    var s = Number(p) || 0;
    if (s >= 80) return 'A'; if (s >= 70) return 'B'; if (s >= 60) return 'C';
    if (s >= 50) return 'D'; if (s >= 40) return 'E'; return 'F';
  }
  function pct(n) { return Math.round(Number(n) * 10) / 10; }

  /* ---------------- statistics, pure ---------------- */
  function statsFromValues(values) {
    var v = (values || []).filter(function (x) { return x !== null && x !== undefined && isFinite(x); });
    if (!v.length) return { n: 0, sat: 0, average: null, highest: null, lowest: null, pass: 0, passRate: 0, distribution: {} };
    var sum = v.reduce(function (a, b) { return a + b; }, 0);
    var pass = v.filter(function (x) { return x >= 40; }).length;
    var dist = { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0 };
    v.forEach(function (x) { dist[gradeOf(x)]++; });
    return {
      sat: v.length, n: (arguments[1] || v.length), average: pct(sum / v.length),
      highest: Math.max.apply(null, v), lowest: Math.min.apply(null, v),
      pass: pass, passRate: Math.round((pass / v.length) * 100), distribution: dist
    };
  }

  /* ---------------- class broadsheet ---------------- */
  function broadsheet(html, opts) {
    try {
      var text = String(html || '');
      var audit = G.SCSheetAudit;
      if (!audit || !audit.parseBroadsheet) return text;
      var parsed = audit.parseBroadsheet(text);
      if (!parsed || !parsed.subjects.length || !parsed.rows.length) return text;
      var subjectStats = parsed.subjects.map(function (s) {
        var vals = parsed.rows.map(function (r) { return num(r.cells[s.name]); });
        var st = statsFromValues(vals);
        st.subject = s.name;
        st.blank = vals.filter(function (x) { return x === null; }).length;
        return st;
      });
      var learners = parsed.rows.length;
      var classAvg = parsed.rows.reduce(function (a, r) { return a + (r.avg || 0); }, 0) / learners;
      var rowsHtml = subjectStats.map(function (s) {
        return '<tr>'
          + '<td class="left"><b>' + esc(s.subject) + '</b></td>'
          + '<td>' + s.sat + ' of ' + learners + '</td>'
          + '<td>' + (s.average === null ? '—' : s.average + '%') + '</td>'
          + '<td>' + (s.highest === null ? '—' : s.highest) + '</td>'
          + '<td>' + (s.lowest === null ? '—' : s.lowest) + '</td>'
          + '<td>' + s.passRate + '%</td>'
          + '<td>' + (s.blank ? '<b>' + s.blank + '</b>' : '0') + '</td>'
          + '<td>' + ['A', 'B', 'C', 'D', 'E', 'F'].map(function (g) { return s.distribution[g] || 0; }).join(' / ') + '</td>'
          + '</tr>';
      }).join('');

      var block = '<div class="sheet-detail" style="margin-top:12px;break-inside:avoid">'
        + '<h2 style="font-size:.95rem;margin:0 0 4px">Subject analysis — this class, this term</h2>'
        + '<p style="font-size:.76rem;margin:0 0 6px;color:#334155">Read across: how many sat the subject, the class average for it, the highest and lowest figure printed above, the percentage that reached a pass (40%+), how many have no mark at all, and the A–F spread. '
        + 'Class average overall: <b>' + pct(classAvg) + '%</b> over ' + learners + ' learner(s) and ' + parsed.subjects.length + ' subject(s).</p>'
        + '<table style="font-size:.72rem"><thead><tr><th class="left">SUBJECT</th><th>SAT</th><th>AVERAGE</th><th>HIGHEST</th><th>LOWEST</th><th>PASS RATE</th><th>NO MARK</th><th>A / B / C / D / E / F</th></tr></thead><tbody>' + rowsHtml + '</tbody></table>'
        + legendBlock(parsed)
        + '</div>';
      return insertBeforeClose(text, block);
    } catch (e) { return String(html || ''); }
  }

  function legendBlock(parsed) {
    return '<div style="font-size:.72rem;margin-top:8px;line-height:1.7">'
      + '<b>How to read this sheet.</b> One row per learner of THIS class. '
      + 'Each subject column shows that subject&rsquo;s total for the term as a percentage of the maximum obtainable in that subject (100). '
      + '<b>TOTAL</b> is the sum of the subject figures in that row; <b>AVG %</b> is that total divided by the number of subjects the learner sat; '
      + '<b>POS</b> is the learner&rsquo;s place in this class from the highest average down (equal averages share a place); '
      + '<b>GRADE</b> and <b>REMARK</b> follow the school&rsquo;s grading scale printed below this sheet. '
      + 'A dash means the learner has no mark for that subject yet — it is not a zero. '
      + (parsed.meta ? 'Period: ' + esc(parsed.meta) + '. ' : '')
      + '</div>';
  }

  /* ---------------- subject sheet ---------------- */
  function subjectSheet(html, opts) {
    try {
      var text = String(html || '');
      var audit = G.SCSheetAudit;
      if (!audit || !audit.parseBroadsheet) return text;
      var parsed = audit.parseBroadsheet(text);
      if (!parsed || !parsed.subjects.length) return text;
      var s = parsed.subjects[0];
      var vals = parsed.rows.map(function (r) { return num(r.cells[s.name]); });
      var st = statsFromValues(vals);
      if (!st.sat) return text;
      var block = '<div class="sheet-detail" style="margin-top:12px;break-inside:avoid">'
        + '<h2 style="font-size:.95rem;margin:0 0 4px">Analysis — ' + esc(s.name) + '</h2>'
        + '<p style="font-size:.76rem;margin:0 0 6px">' + st.sat + ' learner(s) have a mark · average <b>' + st.average + '%</b> · highest <b>' + st.highest + '</b> · lowest <b>' + st.lowest + '</b> · pass rate <b>' + st.passRate + '%</b> · '
        + 'no mark: <b>' + (parsed.rows.length - st.sat) + '</b></p>'
        + '<p style="font-size:.74rem">Distribution — A ' + (st.distribution.A || 0) + ' · B ' + (st.distribution.B || 0) + ' · C ' + (st.distribution.C || 0) + ' · D ' + (st.distribution.D || 0) + ' · E ' + (st.distribution.E || 0) + ' · F ' + (st.distribution.F || 0) + '</p>'
        + '</div>';
      return insertBeforeClose(text, block);
    } catch (e) { return String(html || ''); }
  }

  /* ---------------- report card ---------------- */
  /* Component names are taken from the card's OWN header row, so a school that
     calls its columns "1st CA / 2nd CA / Exam" gets those words back, and one
     that uses "Assignment / Midterm / CBT" gets those. */
  function card(html, opts) {
    try {
      var text = String(html || '');
      opts = opts || {};
      var headLabels = headerLabels(text);
      var push = G.SCPushMatrix;
      var components = headLabels.map(function (h) {
        var cat = (push && push.categoryOf) ? push.categoryOf(h) : 'other';
        var label = { assignment: 'Assignment score', ca: 'Continuous-assessment score', midterm: 'Midterm score', exam: 'Examination score' }[cat] || 'School-defined score column';
        return { head: h, label: label };
      }).filter(function (c) {
        /* keep only labels that are actually score columns, not names/subjects */
        return !/^(sn|no|subject|subjects|name|student|adm|admission|total|average|avg|position|pos|grade|remark|class|term|session|attendance)$/i.test(k(c.head));
      });
      var textFlat = stripTags(text);
      var obtainable = /out of\s*(\d+)/i.exec(textFlat);
      var avg = /average[^0-9]{0,20}(\d+(?:\.\d+)?)\s*%/i.exec(textFlat);
      var pos = /position[^0-9]{0,20}(\d+)\s*(?:st|nd|rd|th)?\s*(?:of|out of)\s*(\d+)/i.exec(textFlat);
      var att = /(\d+)\s*\/\s*(\d+)\s*session/i.exec(textFlat);

      var lines = [];
      lines.push('<b>How to read this card.</b>');
      if (components.length) {
        lines.push('Score columns on this card: ' + components.map(function (c) { return '<b>' + esc(c.head) + '</b> — ' + esc(c.label); }).join('; ') + '.');
      }
      lines.push('Each subject total is the sum of that subject&rsquo;s score columns, shown as a mark and as a percentage of the maximum obtainable in the subject'
        + (obtainable ? ' (' + esc(obtainable[1]) + ' obtainable)' : '') + '.');
      if (avg) lines.push('The average is the mean of the subject percentages, not a sum.');
      if (pos) lines.push('Position is this learner&rsquo;s place in the class from the highest average down, out of ' + esc(pos[2]) + ' learner(s); equal averages share a place.');
      if (att) {
        var _t = Number(att[2]) || 0, _p = Number(att[1]) || 0;
        lines.push('Attendance is printed as <b>sessions</b>: the register is marked twice each school day (morning and afternoon), so the term\u2019s ' + _t + ' possible sessions are ' + Math.round(_t / 2) + ' school day(s). This learner attended <b>' + _p + ' of ' + _t + '</b> sessions'
          + (_t % 2 === 0 ? ' (' + Math.round(_p / 2) + ' of ' + Math.round(_t / 2) + ' days)' : '') + '.');
      }
      lines.push('A dash (—) means no mark has been recorded for that component. It is not a zero and it is not a punishment.');
      lines.push('Grading scale: A 80–100 Excellent · B 70–79 Very Good · C 60–69 Good · D 50–59 Credit · E 40–49 Pass · F 0–39 Fail.');

      var block = '<div class="sheet-detail card-detail" style="margin-top:10px;font-size:.72rem;line-height:1.65;break-inside:avoid">'
        + lines.map(function (l) { return '<div>' + l + '</div>'; }).join('')
        + '</div>';
      return insertBeforeClose(text, block);
    } catch (e) { return String(html || ''); }
  }

  function headerLabels(html) {
    var out = [];
    var m = /<thead\b[^>]*>([\s\S]*?)<\/thead>/gi, block;
    while ((block = m.exec(String(html || '')))) {
      var c = /<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi, cell;
      while ((cell = c.exec(block[1]))) {
        var label = stripTags(cell[1].replace(/<br\s*\/?>/gi, ' '));
        if (label && out.indexOf(label) < 0) out.push(label);
      }
    }
    return out;
  }

  /* Put the detail block INSIDE the sheet, immediately after the table and before
     the signatures — a statistics footer that prints on the next page is a
     footer nobody reads with the figures it describes. Falls back to appending. */
  var AFTER_TABLE = ['<div class="sig"', '<div class="sig ', 'class="doc-signature"', '<div class="grading-scale"', '<p class="note"', '<div class="note"'];
  function insertBeforeClose(html, block) {
    var at = -1;
    AFTER_TABLE.forEach(function (a) {
      var i = html.indexOf(a);
      if (i >= 0 && (at < 0 || i < at)) at = i;
    });
    if (at >= 0) return html.slice(0, at) + block + html.slice(at);
    var last = html.lastIndexOf('</div>');
    if (last < 0) return html + block;
    return html.slice(0, last) + block + html.slice(last);
  }

  /* ------------------------------------------------------------------
     Auto-install on the document renderers, once. This is a WRAPPER: it does
     not edit renderSubject, it decorates what the engine returns. Any failure
     returns the engine's own document untouched.
     ------------------------------------------------------------------ */
  function install() {
    try {
      var RE = G.ReportEngine;
      if (!RE || RE._sheetDetailInstalled) return;
      RE._sheetDetailInstalled = true;
      var map = { renderClass: broadsheet, renderSubject: subjectSheet, renderStudent: card };
      Object.keys(map).forEach(function (name) {
        var orig = RE[name];
        if (typeof orig !== 'function') return;
        RE[name] = async function () {
          var out = await orig.apply(RE, arguments);
          if (typeof out !== 'string' || !out) return out;
          try { return map[name](out, arguments[0]); } catch (_) { return out; }
        };
      });
    } catch (_) { }
  }
  install();

  return {
    statsFromValues: statsFromValues, broadsheet: broadsheet, subjectSheet: subjectSheet,
    card: card, headerLabels: headerLabels, gradeOf: gradeOf
  };
});
