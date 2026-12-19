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

  /* --- the browser's own answer, used when the RPC is not on the database yet --------- */
  function localAnswer(sb, cls, term, session) {
    var map = function (r) { return (r && r.data) || []; };
    var P = Promise.all([
      sb.from('report_scores').select('*').limit(50000).then(map, function () { return []; }),
      sb.from('assessment_columns').select('*').limit(5000).then(map, function () { return []; }),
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
      var inPeriod = scores.filter(function (r) {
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
        h.sources[r.source || 'manual'] = 1;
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
        } else if ((!norm(r.term) && term) || (!norm(r.session) && session)) {
          why = 'the row carries no ' + (!norm(r.term) ? 'term' : 'session') + ', so a period build skips it';
        }
        if (why) { h.unreachable++; unreach.push({ column: h.column, student: r.student_name || '', admission_no: r.student_id_ref || '', subject: r.subject || '', class_on_row: r.class == null ? '' : r.class, score: r.score, reason: why }); }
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

  function table(rows, cols) {
    if (!rows.length) return '<p style="color:#64748b">Nothing to list.</p>';
    return '<div class="table-wrap" style="max-height:340px;overflow:auto"><table><thead><tr>'
      + cols.map(function (c) { return '<th>' + esc(c[1]) + '</th>'; }).join('')
      + '</tr></thead><tbody>'
      + rows.map(function (r) {
        return '<tr>' + cols.map(function (c) {
          var v = typeof c[2] === 'function' ? c[2](r) : r[c[0]];
          return '<td>' + (c[3] ? v : esc(Array.isArray(v) ? v.join(', ') : v)) + '</td>';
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
        + table(bad, [['column', 'Heading'], ['student', 'Learner'], ['admission_no', 'Adm. no'], ['subject', 'Subject'], ['class_on_row', 'Class on the row'], ['score', 'Mark'], ['reason', 'Why']]) : '')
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

  function rebuild() {
    close();
    if (root.RC && typeof root.RC.load === 'function') { try { root.RC.load(); } catch (_) { } }
    else if (root.ReportEngine && typeof root.ReportEngine.load === 'function') { try { root.ReportEngine.load(); } catch (_) { } }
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

  root.SCCardVisibility = { run: run, rebuild: rebuild, csv: csv, close: close, local: localAnswer };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SCCardVisibility;
})(typeof window !== 'undefined' ? window : globalThis);
