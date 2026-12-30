/* =====================================================================================
   card-visibility.js — "the push said it worked, so why is the card blank?"
   Round 81 / V13.5 (item 4, and the answer to every "not reflecting" report).

   A mark can be in the database and still be invisible on the report card:
     · the row's class reads 'JSS1' while the card was built for 'JSS 1';
     · the row carries no term or session (an older push), so a period-filtered build
       skips it;
     · the learner is no longer on the roll of that class (moved, re-admitted, name
       spelled differently on the row);
     · the heading belongs to another class/session, so it is not one of the columns the
       card prints;
     · the subject was ticked OFF on Subjects, so its marks are counted and named but not
       printed as a column.
   None of that is guesswork any more: `sc_report_card_visibility()` answers it in the
   database, and this panel prints the answer — heading by heading, learner by learner,
   with the reason. When the RPC is not installed yet, the same question is answered in
   the browser from the same three tables, so the button is never a dead end.

   It writes nothing. It only tells the truth.
   ===================================================================================== */
(function (root) {
  'use strict';

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function norm(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().toLowerCase(); }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function client() {
    return root.sb || (typeof sb !== 'undefined' ? sb : null) || null;
  }
  function pick(ids) {
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (el && String(el.value || '').trim()) return String(el.value).trim();
    }
    return '';
  }

  /* ==================================================================
     ROUND 108 — THE TABLE THAT SAID "cbt:14dbe…" AND "not on the rol…"
     ------------------------------------------------------------------
     The school's screenshot of this audit was unusable for the reason it exists: the
     "From" column was a column of truncated uuids (cbt:14dbee68-0ad2-…), and the "Why"
     column was clamped to 26 characters, so the one sentence that explains the fault
     broke into a vertical ribbon — "not / on / the / roll / of / JSS / 1". The answer was
     on the screen and unreadable.
     A source is now the thing that wrote the mark, in words. A reason is printed in full
     in a wide column, beside the one button that clears it.
     ================================================================== */
  function sourceWord(v) {
    var t = String(v == null ? '' : v).trim().toLowerCase();
    if (!t) return 'typed by hand';
    if (t.indexOf('cbt') === 0) return 'CBT engine';
    if (t.indexOf('attend') === 0) return 'class register';
    if (t.indexOf('excel') === 0 || t.indexOf('import') === 0 || t.indexOf('csv') === 0) return 'spreadsheet import';
    if (t === 'manual' || t === 'hand') return 'typed by hand';
    if (t.indexOf('recover') === 0) return 'recovered';
    if (t.length > 24) return 'another screen';
    return t;
  }
  function fixFor(why) {
    why = String(why || '');
    if (/held out of every build/.test(why)) return 'period';
    if (/not on the roll/.test(why)) return 'roll';
    if (/no longer exists/.test(why)) return 'heading';
    if (/belongs to class/.test(why)) return 'class';
    return '';
  }

    /* --- the browser's own answer, used when the RPC is not on the database yet ---------
       ROUND 109 (item 16) — only the columns this answer reads. `select('*')` here pulled
       every column of up to 50,000 marks and 200,000 headings over a metered link, on a
       free plan that allows 5 GB per cycle; the four reads below are the ones the
       school's own "why is my mark not on the card" press pays for. */
  function localAnswer(sb, cls, term, session) {
    var map = function (r) { return (r && r.data) || []; };
    var P = Promise.all([
      sb.from('report_scores').select('id,column_id,student_id,student_id_ref,student_name,class,subject,term,session,score').limit(50000).then(map, function () { return []; }),
      (window.SCCols&&SCCols.readAll?SCCols.readAll(sb,{select:'id,class,subject,term,session,name,max_mark,position,source',page:1000}).then(function(a){return {data:a};}):sb.from('assessment_columns').select('id,class,subject,term,session,name,max_mark,position,source').order('id').limit(200000)).then(map, function () { return []; }),
      sb.from('students').select('id,full_name,admission_no,class,status').limit(20000).then(map, function () { return []; })
    ]);
    return P.then(function (res) {
      var scores = res[0], cols = res[1], roster = res[2];
      var colById = {}, byName = {};
      cols.forEach(function (c) { colById[String(c.id)] = c; byName[norm(c.name)] = byName[norm(c.name)] || c; });
      var myClass = roster.filter(function (s) {
        return norm(s.class) === norm(cls) && norm(s.status || 'active') !== 'left';
      });
      var onRoll = {}, refs = {}, names = {};
      myClass.forEach(function (s) {
        onRoll[String(s.id)] = 1;
        if (s.admission_no) refs[norm(s.admission_no)] = 1;
        if (s.full_name) names[norm(s.full_name)] = 1;
      });
      /* ROUND 107 — THE HEADING DECIDES THE PERIOD, HERE TOO.
         A row that names another term was filtered out before the reasons were worked out,
         so it was neither printed nor reported: invisible in both directions. Rows are now
         gathered by their HEADING first (the rule the card uses) and only fall back to
         their own period when the heading has none — so a misfiled mark is listed with the
         reason and the repair, instead of quietly disappearing from the count. */
      var inPeriod = scores.filter(function (r) {
        var c = colById[String(r.column_id)] || null;
        if (c && c.id) {
          var ct = norm(c.term), cs = norm(c.session);
          var headingHere = (!term || !ct || ct === norm(term)) && (!session || !cs || cs === norm(session));
          if (headingHere) return true;
        }
        var t = norm(r.term), ss = norm(r.session);
        return (!t || !term || t === norm(term)) && (!ss || !session || ss === norm(session));
      });
      var heads = {}, unreach = [], perHead = 0, learners = {};
      inPeriod.forEach(function (r) {
        var c = colById[String(r.column_id)] || {};
        var key = String(r.column_id);
        heads[key] = heads[key] || {
          column: c.name || '(heading deleted)', column_id: key, max_mark: num(c.max_mark),
          rows: 0, learners: {}, subjects: {}, sources: {}, reachable: 0, unreachable: 0, classes: {}
        };
        var h = heads[key];
        h.rows++;
        h.subjects[r.subject || ''] = 1;
        h.sources[sourceWord(r.source)] = 1;
        h.classes[(r.class == null ? '' : r.class) || '(blank)'] = 1;
        var id = norm(r.student_id_ref || r.student_name || r.student_id || '');
        h.learners[id] = 1;
        learners[id] = 1;
        var owner = (r.student_id && onRoll[String(r.student_id)]) ||
                    (r.student_id_ref && refs[norm(r.student_id_ref)]) ||
                    (r.student_name && names[norm(r.student_name)]);
        var why = '';
        if (!owner) {
          why = 'not on the roll of ' + cls + ' (moved class, re-admitted, or the name on the row differs)';
        } else if (!c.name) {
          why = 'the heading this row points at no longer exists';
        } else if (c.class && norm(c.class) !== '*' && norm(c.class) !== norm(cls)) {
          why = 'the heading belongs to class ' + c.class + ', not ' + cls;
        }
        /* ==================================================================
           ROUND 107 — "5,324 mark(s) are recorded but cannot reach the card" WAS
           PARTLY A LIE, AND A LIE THAT CAME BACK ON EVERY RERUN.
           ------------------------------------------------------------------
           This audit still carried the rule the card no longer uses: a row with a blank
           term/session was reported as "skipped by every period build". The card has
           taken the HEADING's period for those rows since round 105 — 🕒 repairs them in
           one press — so the audit was counting marks that print perfectly as broken, and
           it did it again on every run. A blank on the row is unrecorded, not wrong.
           What IS a fault is a row that names a period its heading does not have: that
           one is held out deliberately, and it is named here with the same wording the
           other screens use.
           ================================================================== */
        else if (c.term && norm(r.term) && norm(r.term) !== norm(c.term)) {
          why = 'the row names ' + r.term + ' but its heading is ' + c.term + ' — held out of every build until the period is repaired';
        } else if (c.session && norm(r.session) && norm(r.session) !== norm(c.session)) {
          why = 'the row names session ' + r.session + ' but its heading is ' + c.session + ' — held out of every build until the period is repaired';
        }
        if (why) { h.unreachable++; unreach.push({ fix: fixFor(why), column: h.column, student: r.student_name || '', admission_no: r.student_id_ref || '', subject: r.subject || '', class_on_row: r.class == null ? '' : r.class, score: r.score, reason: why }); }
        else h.reachable++;
      });
      var columns = Object.keys(heads).map(function (k) {
        var h = heads[k];
        return {
          column: h.column, column_id: h.column_id, max_mark: h.max_mark, rows: h.rows,
          learners: Object.keys(h.learners).length,
          subjects: Object.keys(h.subjects), sources: Object.keys(h.sources),
          classes_on_rows: Object.keys(h.classes), reachable: h.reachable, unreachable: h.unreachable
        };
      }).sort(function (a, b) { return String(a.column).localeCompare(String(b.column)); });
      var totalRows = inPeriod.length;
      return {
        ok: true, source: 'browser', 'class': cls, term: term, session: session,
        roster: myClass.length, columns: columns, total_rows: totalRows,
        total_learners: Object.keys(learners).length, column_count: columns.length,
        unreachable: unreach,
        verdict: !totalRows ? 'no marks are recorded for this class and period'
          : !unreach.length ? 'every mark recorded for this period is reachable from the card'
          : unreach.length + ' mark(s) are recorded but cannot reach the card'
      };
    });
  }

  /* ROUND 99 — THE TABLE THAT PRINTED ITSELF APART.
     "From" carries an identifier like `cbt:14dbee68-0ad2-4a36-8d62-000bae824b8d8` and nine
     of them, comma separated, in a narrow cell with no wrapping: one value stretched the row
     and the heading columns went off the screen. A cell now wraps inside itself, a long list
     is shortened with the full value in the title, and a long single token breaks. */
  function shortCell(v) {
    var t = Array.isArray(v) ? v.join(', ') : String(v == null ? '' : v);
    if (t.length <= 42) return { text: t, full: t };
    var parts = t.split(', ');
    var shown = parts.slice(0, 2).join(', ') + (parts.length > 2 ? ' … +' + (parts.length - 2) : '');
    if (shown.length > 60) shown = shown.slice(0, 58) + '…';
    return { text: shown, full: t };
  }
  function table(rows, cols) {
    if (!rows.length) return '<p style="color:#64748b">Nothing to list.</p>';
    return '<div class="table-wrap" style="max-height:340px;overflow:auto"><table style="table-layout:auto;width:100%"><thead><tr>'
      + cols.map(function (c) { return '<th style="white-space:nowrap">' + esc(c[1]) + '</th>'; }).join('')
      + '</tr></thead><tbody>'
      + rows.map(function (r) {
        return '<tr>' + cols.map(function (c) {
          var v = typeof c[2] === 'function' ? c[2](r) : r[c[0]];
          if (c[3] === 'raw') return '<td style="white-space:nowrap">' + v + '</td>';
          if (c[3] === 'wide') return '<td style="min-width:34ch;max-width:52ch;white-space:normal;line-height:1.35">' + esc(v) + '</td>';
          if (c[3]) return '<td>' + v + '</td>';
          var cell = shortCell(v);
          return '<td style="word-break:break-word;overflow-wrap:anywhere;max-width:26ch;vertical-align:top"'
            + ' title="' + esc(cell.full) + '">' + esc(cell.text) + '</td>';
        }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>';
  }

  function html(a) {
    var bad = a.unreachable || [];
    var heads = a.columns || [];
    var banner = bad.length
      ? '<div class="notice notice-error"><b>' + esc(a.verdict) + '.</b> Each line below names the learner, the heading, the mark and the reason — nothing is guessed and nothing is deleted.</div>'
      : '<div class="notice" style="background:#f0fdf4;border-color:#86efac;color:#166534"><b>' + esc(a.verdict) + '.</b> Every mark above is printed on the card the moment Build runs.</div>';
    return '<div style="font-size:.9rem">'
      + '<p style="margin:0 0 8px;color:#475569">Class <b>' + esc(a['class'] || '(none chosen)') + '</b> · Term <b>' + esc(a.term || '(any)')
      + '</b> · Session <b>' + esc(a.session || '(any)') + '</b> · roll <b>' + num(a.roster) + '</b> learner(s)'
      + ' · <b>' + num(a.total_rows) + '</b> mark(s) in <b>' + num(a.column_count) + '</b> heading(s) for <b>' + num(a.total_learners) + '</b> learner(s)'
      + ' · answered by <b>' + (a.source === 'browser' ? 'the browser (the database function is not installed yet)' : 'the database') + '</b></p>'
      + banner
      + '<h4 style="margin:14px 0 6px">Headings the card will print</h4>'
      + table(heads, [
        ['column', 'Heading'], ['max_mark', 'Max'],
        ['rows', 'Marks'], ['learners', 'Learners'],
        ['subjects', 'Subjects'], ['sources', 'From'],
        ['reachable', 'Reachable'], ['unreachable', 'Not reachable', function (r) { return num(r.unreachable) ? '<b style="color:#b91c1c">' + num(r.unreachable) + '</b>' : '0'; }, true]
      ])
      + (bad.length ? '<h4 style="margin:14px 0 6px">Marks that are stored but cannot reach the card</h4>'
        + table(bad, [['column', 'Heading'], ['student', 'Learner'], ['admission_no', 'Adm. no'], ['subject', 'Subject'], ['class_on_row', 'Class on the row'], ['score', 'Mark'], ['reason', 'Why', null, 'wide'], ['fix', 'Fix it', function (r) {
          if (r.fix === 'period') return '<button class="btn btn-sm btn-outline" onclick="closeModal();SCCardVisibility.repairPeriods()">🕒 Repair the periods</button>';
          if (r.fix === 'roll') return '<button class="btn btn-sm btn-outline" onclick="closeModal();location.href=\'students.html\'">👥 Open the roll</button>';
          if (r.fix === 'heading') return '<button class="btn btn-sm btn-outline" onclick="closeModal();location.href=\'report-cards.html\'">🩺 Recover the marks</button>';
          if (r.fix === 'class') return '<button class="btn btn-sm btn-outline" onclick="closeModal();location.href=\'report-cards.html\'">🔧 Repair the heading</button>';
          return '';
        }, 'raw']]) : '')
      + '<p style="font-size:.82rem;color:#475569;margin-top:12px">A subject ticked off on <b>Subjects</b> is <b>not</b> an error here: its marks are counted and named, never printed, never deleted. A missing row (not an unreachable one) means the push never wrote — that is a push problem, and the push panel now prints the reason it was refused.</p>'
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">'
      + (root.RC && typeof root.RC.load === 'function' ? '<button class="btn btn-primary" onclick="' + (root.closeModal ? 'closeModal();' : '') + 'SCCardVisibility.rebuild()">🔁 Build these cards now</button>' : '')
      + '<button class="btn btn-outline" onclick="SCCardVisibility.csv()">⬇ Download this audit (CSV)</button>'
      + '<button class="btn btn-outline" onclick="' + (root.closeModal ? 'closeModal()' : 'SCCardVisibility.close()') + '">Close</button>'
      + '</div></div>';
  }

  var last = null;

  function show(body) {
    if (typeof root.openModal === 'function') {
      root.openModal('🧭 Why is a pushed mark not on the card?', body, '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
      return;
    }
    var id = 'sc-cardvis';
    var old = document.getElementById(id);
    if (old) old.remove();
    var d = document.createElement('div');
    d.id = id;
    d.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:9999;display:flex;align-items:flex-start;justify-content:center;padding:24px;overflow:auto';
    d.innerHTML = '<div style="background:#fff;max-width:1000px;width:100%;border-radius:12px;padding:18px;box-shadow:0 20px 50px rgba(0,0,0,.3)">'
      + '<h3 style="margin:0 0 10px">🧭 Why is a pushed mark not on the card?</h3>' + body
      + '<div style="text-align:right;margin-top:10px"><button class="btn btn-outline" onclick="SCCardVisibility.close()">Close</button></div></div>';
    document.body.appendChild(d);
  }
  function close() { var d = document.getElementById('sc-cardvis'); if (d) d.remove(); }

  function run(opts) {
    opts = opts || {};
    var sb = client();
    if (!sb) { show('<div class="notice notice-error"><b>No database connection.</b> Open this page from the portal and sign in.</div>'); return Promise.resolve(null); }
    var cls = opts['class'] || pick(['rc-class', 'rc-out-class', 'rp-class']);
    var term = opts.term || pick(['rc-term', 'rc-out-term', 'rp-term']);
    var session = opts.session || pick(['rc-session', 'rc-out-session', 'rp-session']);
    if (!cls) { show('<div class="notice notice-error"><b>Choose a class first.</b> The question is per class and period — a class-wide answer would be a guess.</div>'); return Promise.resolve(null); }
    show('<p style="color:#475569">Reading <code>report_scores</code>, the headings and the roll for ' + esc(cls) + ' …</p>');
    return sb.rpc('sc_report_card_visibility', { p_class: cls, p_term: term, p_session: session })
      .then(function (r) {
        if (r && r.error) {
          /* the function is not installed on this database yet — answer it here */
          return localAnswer(sb, cls, term, session);
        }
        var d = (r && r.data) || {};
        if (d.ok === false) {
          return localAnswer(sb, cls, term, session).then(function (local) {
            local.warning = d.error || 'the database function refused';
            return local;
          });
        }
        d.source = 'database'; return d;
      }, function () { return localAnswer(sb, cls, term, session); })
      .then(function (a) {
        last = a;
        show(html(a));
        return a;
      });
  }

  /* ======================================================================
     ROUND 84 (V13.8) — SCORE ASSURANCE: READ THE SCHOOL'S OWN RECORD, THEN
     PUT IT BACK WHERE EVERY PAGE CAN SEE IT.
     ----------------------------------------------------------------------
     Calls sc_score_assurance(class, term, session, dry_run). Dry run first, always:
     the report says how many authentic `results` rows exist for this class and period,
     which headings the admin designed, and how many marks each already holds. Only
     then does the button offer to copy the missing cells in. Nothing is created and
     no existing mark is overwritten — the SQL function enforces both.
     ====================================================================== */
  function assure(opts) {
    opts = opts || {};
    var sb = client();
    if (!sb) { show('<div class="notice notice-error"><b>No database connection.</b> Open this page from the portal and sign in.</div>'); return Promise.resolve(null); }
    var cls = opts['class'] || pick(['rc-class', 'rc-out-class', 'rp-class']);
    var term = opts.term || pick(['rc-term', 'rc-out-term', 'rp-term']);
    var session = opts.session || pick(['rc-out-session', 'rc-session', 'rp-session']);
    if (!cls) { show('<div class="notice notice-error"><b>Choose a class first.</b></div>'); return Promise.resolve(null); }
    show('<p style="color:#475569">Reading the school\'s own records for <b>' + esc(cls) + '</b> ' + esc(term || '') + ' ' + esc(session || '') + ' …</p>');
    return sb.rpc('sc_score_assurance', { p_class: cls, p_term: term || '', p_session: session || '', p_dry_run: true })
      .then(function (r) {
        var d = (r && r.data) || {};
        if (r && r.error) {
          show('<div class="notice notice-error"><b>The database refused.</b> ' + esc(r.error.message || '') +
            '<div style="margin-top:6px">If this database predates round 84, run <code>database/complete-schema.sql</code> once — it is the only file to paste.</div></div>');
          return null;
        }
        if (d.ok === false) { show('<div class="notice notice-error"><b>' + esc(d.error || 'Refused') + '</b></div>'); return null; }
        return d;
      })
      .then(function (d) {
        if (!d) return null;
        var heads = (d.headings || []).map(function (h) {
          return '<tr><td class="left">' + esc(h.heading) + '</td><td>' + esc(h.class || '*') + '</td><td>' + esc(h.category || '') + '</td><td><b>' + (h.rows || 0) + '</b></td></tr>';
        }).join('');
        var body = '<div class="notice" style="background:#f0fdf4;border-color:#86efac;color:#166534"><b>' + esc(d.message || '') + '</b></div>'
          + '<table style="width:100%;margin-top:8px"><thead><tr><th class="left">Heading</th><th>Column for</th><th>Purpose</th><th>Marks in it now</th></tr></thead><tbody>' + heads + '</tbody></table>'
          + '<p style="font-size:12px;color:#475569;margin-top:8px">Sources read: <b>' + (d.sources && d.sources.results_rows || 0) + '</b> row(s) in <code>results</code> for <b>'
          + (d.sources && d.sources.results_learners || 0) + '</b> learner(s), filed under ' + ((d.class_spellings || []).map(esc).join(', ') || esc(cls)) + '.</p>'
          + '<div style="margin-top:10px"><button class="btn btn-primary" onclick="SCCardVisibility.assure({commit:true})">↧ Copy the missing marks into these columns</button> '
          + '<span style="font-size:12px;color:#475569;margin-left:8px">Creates nothing. Never overwrites a mark that already exists.</span></div>';
        show(body);
        if (opts.commit) {
          return sb.rpc('sc_score_assurance', { p_class: cls, p_term: term || '', p_session: session || '', p_dry_run: false })
            .then(function (r2) {
              var e2 = (r2 && r2.data) || {};
              if (r2 && r2.error) { show('<div class="notice notice-error"><b>Copy failed.</b> ' + esc(r2.error.message || '') + '</div>'); return null; }
              show('<div class="notice" style="background:#eff6ff;border-color:#93c5fd;color:#1e3a8a"><b>' + esc(e2.message || 'Done') + '</b></div>'
                + '<p style="font-size:12px;color:#475569">Now press <b>Load / Build</b> again — the card reads these columns.</p>');
              return e2;
            });
        }
        return d;
      });
  }

  /* ======================================================================
     ROUND 85 (V13.9) — THE ONE-CLICK RE-FILE OF MARKS THAT WERE PUT IN THE
     WRONG CLASS'S COLUMN.
     ----------------------------------------------------------------------
     Before round 84 the push resolvers had a class *preference* but no class
     *filter*, so a heading with no column for this class sent every class's marks
     into the first container of that heading in the table. Round 84 stops it
     happening again; this moves what already happened.

     planRefile() is PURE — it takes the columns, the score rows and the roster and
     returns what it would do. The button shows that plan before anything is written,
     and nothing is deleted: a row whose destination already holds a mark for the
     same learner and subject is reported as a conflict and left exactly where it is.
     ====================================================================== */
  function planRefile(cols, scores, roster, ctx) {
    ctx = ctx || {};
    var k = function (v) { return String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]+/g, ''); };
    var C = root.SCCols || null;
    var same = function (a, b) { return C && C.periodSame ? C.periodSame(a, b) : k(a) === k(b); };
    var mine = {};   /* learner keys of THIS class */
    (roster || []).forEach(function (s) {
      if (ctx['class'] && k(s.class) !== k(ctx['class'])) return;
      if (s.id) mine['id:' + String(s.id)] = s;
      if (s.admission_no) mine['ref:' + k(s.admission_no)] = s;
      if (s.full_name) mine['nm:' + k(s.full_name)] = s;
    });
    var whoever = function (r) {
      return mine['id:' + String(r.student_id || '')] || mine['ref:' + k(r.student_id_ref)] || mine['nm:' + k(r.student_name)] || null;
    };
    var colById = {};
    (cols || []).forEach(function (c) { colById[String(c.id)] = c; });
    /* the destination for a heading: this class's column, else the school-wide one */
    var dest = function (head, subject, rowClass) {
      var list = (cols || []).filter(function (c) {
        if (k(c.name) !== k(head)) return false;
        if (String(c.subject || '').trim() && String(c.subject || '').trim() !== '*'
            && k(c.subject) !== k(subject)) return false;
        if (!same(c.term, ctx.term) || !same(c.session, ctx.session)) return false;
        var cc = String(c.class || '').trim();
        return !cc || cc === '*' || k(cc) === k(rowClass);
      });
      if (!list.length) return null;
      var own = list.filter(function (c) { return k(c.class) === k(rowClass); });
      var any = list.filter(function (c) { return !String(c.class || '').trim() || String(c.class || '').trim() === '*'; });
      var pick2 = own.length ? own : any;
      if (!pick2.length) return null;
      pick2.sort(function (a, b) { return Number(a.position || 0) - Number(b.position || 0); });
      return pick2[0];
    };
    var occupied = {};
    (scores || []).forEach(function (r) {
      occupied[String(r.column_id) + '|' + k(r.student_id_ref || r.student_name) + '|' + k(r.subject)] = r;
    });
    var move = [], conflict = [], keep = [];
    (scores || []).forEach(function (r) {
      var who = whoever(r);
      if (!who) return;                                  /* not this class's learner */
      var c = colById[String(r.column_id)];
      if (!c) { keep.push(r); return; }
      var cc = String(c.class || '').trim();
      var wrongClass = cc && cc !== '*' && k(cc) !== k(who.class || ctx['class']);
      var wrongPeriod = !same(r.term || c.term, ctx.term) || !same(r.session || c.session, ctx.session);
      if (!wrongClass && !wrongPeriod) { keep.push(r); return; }   /* it is already where it belongs */
      var d = dest(c.name, r.subject || c.subject, who.class || ctx['class']);
      if (!d) { conflict.push({ row: r, reason: 'no column of this heading exists for ' + (who.class || ctx['class'] || 'this class') }); return; }
      if (String(d.id) === String(r.column_id)) { keep.push(r); return; }
      var key = String(d.id) + '|' + k(r.student_id_ref || r.student_name) + '|' + k(r.subject);
      if (occupied[key]) { conflict.push({ row: r, to: d, reason: 'the destination already holds a mark (' + occupied[key].score + ')' }); return; }
      move.push({ row: r, from: c, to: d, who: who, score: r.score, subject: r.subject || c.subject });
    });
    return { move: move, conflict: conflict, keep: keep,
      counts: { move: move.length, conflict: conflict.length, keep: keep.length } };
  }

  function refile(opts) {
    opts = opts || {};
    var sb = client();
    if (!sb) { show('<div class="notice notice-error"><b>No database connection.</b></div>'); return Promise.resolve(null); }
    var cls = opts['class'] || pick(['rc-class', 'rc-out-class', 'rp-class']);
    var term = opts.term || pick(['rc-term', 'rc-out-term', 'rp-term']);
    var session = opts.session || pick(['rc-out-session', 'rc-session', 'rp-session']);
    if (!cls) { show('<div class="notice notice-error"><b>Choose a class first.</b> The re-file is per class and period.</div>'); return Promise.resolve(null); }
    var map = function (r) { return (r && r.data) || []; };
    show('<p style="color:#475569">Reading the columns, the marks and the roll for <b>' + esc(cls) + '</b> …</p>');
    return Promise.all([
      (window.SCCols&&SCCols.readAll?SCCols.readAll(sb,{select:'id,class,subject,term,session,name,max_mark,position,source',page:1000}).then(function(a){return {data:a};}):sb.from('assessment_columns').select('id,class,subject,term,session,name,max_mark,position,source').order('id').limit(200000)).then(map, function () { return []; }),
      sb.from('report_scores').select('id,column_id,student_id,student_id_ref,student_name,class,subject,term,session,score').limit(50000).then(map, function () { return []; }),
      sb.from('students').select('id,full_name,admission_no,class,status').limit(20000).then(map, function () { return []; })
    ]).then(function (res) {
      var plan = planRefile(res[0], res[1], res[2], { 'class': cls, term: term, session: session });
      var c = plan.counts;
      var sample = plan.move.slice(0, 40).map(function (m) {
        return '<tr><td class="left">' + esc(m.who.full_name || m.row.student_name || '') + '</td><td class="left">' + esc(m.subject || '') + '</td>'
          + '<td class="left">' + esc(m.from.name) + ' <span style="color:#b91c1c">(' + esc(m.from.class || '*') + ')</span></td>'
          + '<td class="left">→ ' + esc(m.to.name) + ' <span style="color:#15803d">(' + esc(m.to.class || '*') + ')</span></td>'
          + '<td><b>' + esc(String(m.score)) + '</b></td></tr>';
      }).join('');
      var conflicts = plan.conflict.slice(0, 20).map(function (x) {
        return '<li>' + esc(x.row.student_name || '') + ' · ' + esc(x.row.subject || '') + ' — ' + esc(x.reason) + '</li>';
      }).join('');
      var body = '<div class="notice" style="background:' + (c.move ? '#eff6ff' : '#f0fdf4') + ';border-color:' + (c.move ? '#93c5fd' : '#86efac') + '">'
        + '<b>' + c.move + ' mark(s) are filed under another class\'s column or another period.</b> '
        + c.conflict + ' conflict(s), ' + c.keep + ' already correct.</div>'
        + (c.move ? '<table style="width:100%;margin-top:8px"><thead><tr><th class="left">Learner</th><th class="left">Subject</th><th class="left">Filed in</th><th class="left">Will move to</th><th>Mark</th></tr></thead><tbody>' + sample + '</tbody></table>' : '')
        + (conflicts ? '<div style="margin-top:8px;font-size:12px;color:#7c2d12"><b>Left alone (a mark already exists at the destination):</b><ul>' + conflicts + '</ul></div>' : '')
        + (c.move ? '<div style="margin-top:10px"><button class="btn btn-primary" onclick="SCCardVisibility.refile({commit:true})">↪ Move these ' + c.move + ' mark(s) into their own class\'s columns</button>'
          + '<span style="font-size:12px;color:#475569;margin-left:8px">Nothing is deleted. Conflicts stay where they are and are named above.</span></div>' : '');
      show(body);
      if (!opts.commit || !c.move) return plan;
      /* commit: one update per row — column, period and class text all follow the destination */
      var done = 0, failed = [];
      var chain = Promise.resolve();
      plan.move.forEach(function (m) {
        chain = chain.then(function () {
          return sb.from('report_scores').update({
            column_id: m.to.id,
            term: (m.to.term || '').trim() || m.row.term,
            session: (m.to.session || '').trim() || m.row.session,
            ['class']: m.who.class || m.row['class']
          }).eq('id', m.row.id).then(function (r) {
            if (r && r.error) failed.push({ who: m.who.full_name, why: r.error.message }); else done++;
          }, function (e) { failed.push({ who: m.who.full_name, why: (e && e.message) || 'failed' }); });
        });
      });
      return chain.then(function () {
        show('<div class="notice" style="background:#eff6ff;border-color:#93c5fd;color:#1e3a8a"><b>' + done + ' mark(s) moved.</b> '
          + (failed.length ? failed.length + ' could not be moved (permissions or the row changed) — ' + esc(failed[0].why) : 'Nothing was deleted.')
          + '</div><p style="font-size:12px;color:#475569">Press <b>Load / Build</b> again.</p>');
        return { moved: done, failed: failed };
      });
    });
  }

  /* ====================================================================
     ROUND 93 (items 6 / 13) — "🔁 Build these cards now DOES NOTHING."
     --------------------------------------------------------------------
     It did exactly what it said and nothing that could be seen: it closed the panel
     and re-loaded the grid. If the grid had nothing to load (no subject chosen, an
     empty class) the panel vanished and the page looked untouched — the "nothing
     happens" in the report. It now builds, then RE-RUNS the same audit, so the effect
     is visible: the same panel comes back with fresh figures, or it says why it could
     not — with a clock while it works.
     ==================================================================== */
  function rebuild() {
    close();
    var chip = (root.RC && typeof root.RC._chip === 'function') ? root.RC._chip('🔁 Building the cards again') : null;
    var say = function (m) { if (chip && chip.step) chip.step(m); };
    Promise.resolve()
      .then(function () {
        say('Loading the grid from the database…');
        if (root.RC && typeof root.RC.load === 'function') return root.RC.load();
        if (root.ReportEngine && typeof root.ReportEngine.load === 'function') return root.ReportEngine.load();
        return null;
      })
      .then(function () {
        say('Re-reading the card against the marks…');
        return run();
      })
      .then(function () {
        if (chip && chip.done) chip.done('Cards built — the audit below is the fresh one');
      })
      .catch(function (e) {
        var m = String((e && e.message) || e);
        if (chip && chip.fail) chip.fail('Stopped: ' + m);
        if (typeof root.openModal === 'function') {
          root.openModal('⚠ The cards could not be built again',
            '<div class="notice" style="background:#fef2f2;border-color:#fca5a5;color:#991b1b"><b>' + esc(m) + '</b></div>'
            + '<p style="font-size:.85rem;color:#475569">Nothing was deleted. The most common cause is an empty Subject drop-down: '
            + 'a subject sheet needs one, while a class sheet does not.</p>',
            '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
        }
      });
  }

  function csv() {
    if (!last) return;
    var q = function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; };
    var lines = ['section,heading,learner,admission_no,subject,class_on_row,mark,note'];
    (last.columns || []).forEach(function (c) {
      lines.push(['heading', c.column, '', '', (c.subjects || []).join(' / '), (c.classes_on_rows || []).join(' / '), '', 'rows=' + c.rows + ' learners=' + c.learners + ' reachable=' + c.reachable + ' unreachable=' + c.unreachable].map(q).join(','));
    });
    (last.unreachable || []).forEach(function (r) {
      lines.push(['unreachable', r.column, r.student, r.admission_no, r.subject, r.class_on_row, r.score, r.reason].map(q).join(','));
    });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = 'card-visibility-' + String(last['class'] || 'class').replace(/[^\w.-]+/g, '_') + '.csv';
    a.click();
  }

  /* ROUND 108 — THE BUTTON BESIDE THE REASON.
     A mark held out because it names another term is repaired by the pass that already
     exists for exactly that; the school should not have to find it. */
  function repairPeriods() {
    try {
      if (!root.SCFix || typeof root.SCFix.pass !== 'function') { root.toast && root.toast('Open Report Cards → 🔧 Repair everything first.'); return; }
      var sb = root.sb || (root.SCData && root.SCData.client && root.SCData.client());
      root.SCFix.pass('period', sb, {}, { log: function () { } }).then(function (r) {
        root.toast && root.toast((r && r.note) || 'The periods were repaired.');
      }, function (e) { root.toast && root.toast('The repair could not run: ' + ((e && e.message) || e)); });
    } catch (e) { root.toast && root.toast('The repair could not run: ' + ((e && e.message) || e)); }
  }

  root.SCCardVisibility = { run: run, rebuild: rebuild, csv: csv, close: close, local: localAnswer,
    assure: assure, refile: refile, planRefile: planRefile, repairPeriods: repairPeriods,
    sourceWord: sourceWord, fixFor: fixFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SCCardVisibility;
})(typeof window !== 'undefined' ? window : globalThis);
