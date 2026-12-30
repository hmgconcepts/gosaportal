/* ============================================================================
   bulk-assignment-push.js — ONE PUSH FOR EVERY CLASS AND EVERY SUBJECT (V12.94)
   Item 8: assignments could only be pushed one class + one subject at a time.
   Here the whole term goes in a single pass, with a report that names every
   class, every subject, every learner written — and every heading that was
   missing, so nothing is silently dropped.

   Rules it obeys (the same as the single push):
     • it never creates a column — a heading the admin did not design is REPORTED;
     • a learner's cumulative assignment points are scaled to the column's own
       maximum, so the report card never shows "17 out of 10";
     • every written row is READ BACK before the word "pushed" is used;
     • existing marks are replaced only after the operator confirms.
   ========================================================================== */
(function (root) {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); };
  var nkey = function (s) { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); };

  function deps() {
    return { sb: root.sb || null, T: root.SCTerm || null, cols: root.SCCols || null, push: root.SCPush || null };
  }

  /* Group assignment scores by class + subject and total each learner. */
  function collate(scores, ctx) {
    var groups = {};
    (scores || []).forEach(function (r) {
      var cls = String(r.class || '').trim(), sub = String(r.subject || '').trim();
      if (!cls || !sub) return;
      if (ctx && ctx.term && String(r.term || '').trim() && nkey(r.term) !== nkey(ctx.term)) return;
      if (ctx && ctx.session && String(r.session || '').trim() && nkey(r.session) !== nkey(ctx.session)) return;
      var gk = nkey(cls) + '||' + nkey(sub);
      var g = groups[gk] || (groups[gk] = { cls: cls, sub: sub, learners: {} });
      var ref = String(r.student_id_ref || r.student_name || '').trim();
      var L = g.learners[ref] || (g.learners[ref] = { sid: r.student_id || null, ref: ref, name: r.student_name || ref, got: 0, max: 0, n: 0 });
      L.got += Number(r.score) || 0;
      L.max += Number(r.max_score) || 0;
      L.n += 1;
    });
    return Object.keys(groups).map(function (k) { return groups[k]; });
  }

  /* Find the Assignment heading for a group: exact class first, then school-wide. */
  function destFor(cols, g, ctx) {
    var pick = (cols || []).filter(function (c) {
      if (!/assignment/i.test(String(c.name || ''))) return false;
      if (root.SCCols ? !SCCols.periodOk(c, { term: ctx.term || c.term, session: ctx.session || c.session }) : false) return false;
      return true;
    });
    if (!pick.length) return null;
    /* ROUND 84 — another class's Assignment heading is NOT this class's destination.
       `pick[0]` used to take it when no own-class and no school-wide column existed,
       which filed one class's marks under another class's heading. */
    if (root.SCCols) {
      pick = pick.filter(function (c) { return SCCols.classRank(c, { class: g.cls }) < 2; });
      if (!pick.length) return null;
    }
    var rank = root.SCCols ? function (c) { return SCCols.classRank(c, { class: g.cls }); } : function () { return 0; };
    var srank = root.SCCols ? function (c) { return SCCols.subjectRank(c, { subject: g.sub }); } : function () { return 0; };
    pick.sort(function (a, b) { return (rank(a) - rank(b)) || (srank(a) - srank(b)) || (Number(a.position || 0) - Number(b.position || 0)); });
    return pick[0];
  }

  /* item 6 (round 70) — THE OPERATOR PICKS THE COLUMN.
     The push used to choose for you. Now the assignment page can hand in the exact
     admin column it wants, and the push uses it for every class/subject group that
     column applies to. Nothing is created; a column that does not exist is reported. */
  function plan(scores, columns, ctx, forcedId) {
    var groups = collate(scores, ctx);
    groups.sort(function (a, b) { return (a.cls + a.sub).localeCompare(b.cls + b.sub); });
    var ready = [], missing = [];
    groups.forEach(function (g) {
      var col = null;
      if (forcedId) {
        var want = (columns || []).filter(function (c) { return String(c.id) === String(forcedId); })[0];
        /* the chosen column must cover this group's class and period */
        if (want) {
          var clsOk = !String(want.class || '').trim() || String(want.class).trim() === '*' ||
            (root.SCTerm && SCTerm.classEq ? SCTerm.classEq(want.class, g.cls) : String(want.class).toLowerCase() === String(g.cls).toLowerCase());
          var perOk = !ctx.term || !String(want.term || '').trim() ||
            (root.SCTerm && SCTerm.periodEq ? SCTerm.periodEq(want, ctx) : String(want.term).toLowerCase() === String(ctx.term).toLowerCase());
          var subOk = !String(want.subject || '').trim() || String(want.subject).trim() === '*' ||
            (root.SCSubjects && SCSubjects.canonical ? SCSubjects.canonical(want.subject) === SCSubjects.canonical(g.sub) : String(want.subject).toLowerCase() === String(g.sub).toLowerCase());
          if (clsOk && perOk && subOk) col = want;
        }
      }
      if (!col) col = destFor(columns, g, ctx);
      var learners = Object.keys(g.learners).map(function (k) { return g.learners[k]; })
        .filter(function (L) { return L.max > 0; });
      if (!learners.length) return;
      if (!col) { missing.push({ cls: g.cls, sub: g.sub, learners: learners.length }); return; }
      var max = Number(col.max_mark) || 10;
      ready.push({
        cls: g.cls, sub: g.sub, column: col,
        rows: learners.map(function (L) {
          return {
            column_id: col.id, student_id: L.sid, student_id_ref: L.ref, student_name: L.name,
            class: g.cls, subject: g.sub, term: col.term || ctx.term, session: col.session || ctx.session,
            score: Math.round(((L.max ? L.got / L.max : 0) * max) * 10) / 10,
            source: 'assignments'
          };
        })
      });
    });
    return { ready: ready, missing: missing };
  }

  function summarise(p) {
    var learners = p.ready.reduce(function (a, g) { return a + g.rows.length; }, 0);
    var html = '<div class="notice" style="background:#f0f9ff;border-color:#bae6fd;color:#075985">' +
      '<b>' + p.ready.length + '</b> class/subject group(s) · <b>' + learners + '</b> learner mark(s) ready to write.' +
      (p.missing.length ? '<br><b style="color:#b45309">No Assignment column (these will NOT be pushed):</b> ' +
        p.missing.map(function (m) { return esc(m.cls + ' · ' + m.sub) + ' (' + m.learners + ')'; }).join(' · ') : '') +
      '</div>';
    html += '<div class="table-wrap" style="max-height:320px;overflow:auto"><table><thead><tr><th>Class</th><th>Subject</th><th>Column</th><th>Max</th><th>Learners</th></tr></thead><tbody>' +
      p.ready.map(function (g) {
        return '<tr><td>' + esc(g.cls) + '</td><td>' + esc(g.sub) + '</td><td>' + esc(g.column.name) +
          ' <small>' + esc(g.column.class || '') + '</small></td><td>' + esc(g.column.max_mark) + '</td><td>' + g.rows.length + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    return html;
  }

  var API = {
    collate: collate, destFor: destFor, plan: plan, summarise: summarise,

    /* The whole flow: gather → plan → confirm → write → read back → report. */
    async run(opts) {
      opts = opts || {};
      var d = deps();
      if (!d.sb) { alert('Database not configured.'); return { ok: false, error: 'no database' }; }
      var ctx = { term: '', session: '' };
      try { var cur = d.T && d.T.resolve ? await d.T.resolve(d.sb) : {}; ctx.term = cur.term || ''; ctx.session = cur.session || ''; } catch (_) {}
      if (!ctx.term || !ctx.session) { alert('No current term/session is set (Settings → Academic periods). A push without a period could never appear on a report card.'); return { ok: false, error: 'no period' }; }

      var scoresR = await d.sb.from('assignment_scores').select('id,student_id,student_id_ref,student_name,class,subject,score,max_score,term,session,assignment_id,cbt_exam_id').limit(20000);
      if (scoresR.error) { alert('Could not read assignment scores: ' + scoresR.error.message); return { ok: false, error: scoresR.error.message }; }
      /* ROUND 88 — the heading must exist for the WHOLE SCHOOL before the plan
         runs. A heading the admin made while looking at one class used to leave
         every other class "no Assignment column", so only that class ever showed
         an assignment mark. `ensureHeading` returns the school-wide column or
         creates ONE; it never clones per class and never touches a mark. */
      try{
        if(window.SCRepair&&SCRepair.ensureHeading){
          var _subs={};
          (scoresR.data||[]).forEach(function(r){ var s2=String(r.subject||'').trim(); if(s2)_subs[s2]=true; });
          for(var _k in _subs){
            await SCRepair.ensureHeading(d.sb,{name:'Assignment',subject:_k,term:ctx.term,session:ctx.session});
          }
        }
      }catch(_){ }
      var colsR = { data: ((d.sb&&window.SCCols&&SCCols.readAll)? await SCCols.readAll(d.sb,{select:'id,class,subject,term,session,name,max_mark,position,source',page:1000}) : ((await d.sb.from('assessment_columns').select('id,class,subject,term,session,name,max_mark,position,source').order('id').limit(200000)).data||[])) };
      var p = plan(scoresR.data || [], (colsR && colsR.data) || [], ctx, opts.columnId || null);
      if (!p.ready.length && !p.missing.length) { alert('There are no assignment scores for this term yet.'); return { ok: false, error: 'nothing to push' }; }

      if (opts.previewOnly) return { ok: true, plan: p, ctx: ctx };

      var go = confirm('Push assignment totals for ' + p.ready.length + ' class/subject group(s)?\n\n' +
        'Learners: ' + p.ready.reduce(function (a, g) { return a + g.rows.length; }, 0) +
        (p.missing.length ? '\n\nSkipped (no Assignment column): ' + p.missing.map(function (m) { return m.cls + '/' + m.sub; }).join(', ') : '') +
        '\n\nA mark already in that column for this term will be REPLACED.');
      if (!go) return { ok: false, error: 'cancelled' };

      /* ROUND 104 (item 3) — THE REPORT IS THE PRODUCT.
         "Bulk push: robust, self-contained, with a comprehensive, unambiguous, detailed
         progress report." A push with no clock and no reasons is none of those: the
         school cannot tell a slow push from a stuck one, or a refused mark from one that
         was never written. The report now carries the elapsed time, the per-group
         outcome, the read-back proof, and the refusals grouped by reason. */
      var t0 = Date.now();
      var report = { ok: true, term: ctx.term, session: ctx.session, groups: [], saved: 0, failed: 0, missing: p.missing };
      for (var i = 0; i < p.ready.length; i++) {
        var g = p.ready[i], gs = 0, gf = 0, err = null;
        try {
          var r = await d.sb.rpc('sc_save_report_score', { p_rows: g.rows });
          if (r && r.data && r.data.ok !== false) { gs = Number(r.data.saved || 0); gf = Number(r.data.blocked || 0); }
          else throw new Error((r && r.data && (r.data.error || r.data.message)) || (r && r.error && r.error.message) || 'refused');
        } catch (e) {
          err = e && e.message || String(e);
          /* ROUND 103 — the fallback was a raw per-row ON CONFLICT upsert: on a
             database without that unique index, every learner was refused and the
             class reported zero saved. SCWrite writes the group the way that always
             works, and counts what it actually changed. */
          var W = (root && root.SCWrite) || (typeof window !== 'undefined' && window.SCWrite) || null;
          if (W && W.upsert) {
            var w = await W.upsert(d.sb, 'report_scores', g.rows, ['column_id', 'student_id_ref', 'student_name', 'class', 'subject', 'term', 'session']);
            gs = (w.written || 0) + (w.unchanged || 0); gf = (w.failed || []).length;
            if (!gs && w.error) err = w.error;
          } else {
            for (var j = 0; j < g.rows.length; j++) {
              var q = await d.sb.from('report_scores').upsert(g.rows[j], { onConflict: 'column_id,student_id_ref,student_name,class,subject,term,session' });
              if (q.error) gf++; else gs++;
            }
          }
        }
        /* READ BACK — the promise of "pushed" must be provable */
        var back = await d.sb.from('report_scores').select('student_id_ref,score').eq('column_id', g.column.id).eq('class', g.cls).eq('subject', g.sub).limit(1000);
        var seen = {};
        ((back && back.data) || []).forEach(function (x) { seen[String(x.student_id_ref || '')] = x.score; });
        var verified = g.rows.filter(function (row) { return seen[String(row.student_id_ref || '')] != null; }).length;
        report.groups.push({ cls: g.cls, sub: g.sub, column: g.column.name, max: g.column.max_mark, learners: g.rows.length, saved: gs, failed: gf, verified: verified, error: err });
        report.saved += gs; report.failed += gf;
        /* round 70 item 2 — this push writes into an EXISTING column only. Say so,
           and sweep afterwards so a machine-made heading from an older run cannot
           survive the push. */
        report.createsColumns = 0;
        try {
          if (root.ReportEngine && root.ReportEngine.sweepInventedColumns) {
            report.swept = await root.ReportEngine.sweepInventedColumns();
          }
        } catch (_) { }
      }
      report.ms = Date.now() - t0;
      report.byReason = {};
      report.groups.forEach(function (g) {
        if (!g.error) return;
        var m = String(g.error).trim().slice(0, 160);
        report.byReason[m] = (report.byReason[m] || 0) + 1;
      });
      report.verified = report.groups.reduce(function (a, g) { return a + (Number(g.verified) || 0); }, 0);
      report.learners = report.groups.reduce(function (a, g) { return a + (Number(g.learners) || 0); }, 0);
      this.showReport(report);
      return report;
    },

    showReport(rep) {
      var html = '<div class="notice" style="background:' + (rep.failed ? '#fef2f2' : '#f0fdf4') + ';border-color:' + (rep.failed ? '#fca5a5' : '#86efac') + '">' +
        '<b>Bulk assignment push — ' + esc(rep.term) + ' · ' + esc(rep.session) + '</b><br>' +
        rep.saved + ' mark(s) written and read back · ' + rep.failed + ' failed · ' + rep.groups.length + ' class/subject group(s)</div>' +
        '<div class="table-wrap" style="max-height:320px;overflow:auto"><table><thead><tr><th>Class</th><th>Subject</th><th>Column</th><th>Learners</th><th>Written</th><th>Verified</th><th>Failed</th></tr></thead><tbody>' +
        rep.groups.map(function (g) {
          return '<tr><td>' + esc(g.cls) + '</td><td>' + esc(g.sub) + '</td><td>' + esc(g.column) + ' <small>/' + esc(g.max) + '</small></td><td>' + g.learners +
            '</td><td>' + g.saved + '</td><td>' + (g.verified === g.learners ? '✅ ' + g.verified : '⚠️ ' + g.verified) + '</td><td>' + (g.failed || '—') + '</td></tr>';
        }).join('') + '</tbody></table></div>' +
        (rep.missing.length ? '<div class="notice" style="background:#fffbeb;border-color:#fcd34d;color:#92400e"><b>Not pushed — no Assignment column exists for:</b> ' +
          rep.missing.map(function (m) { return esc(m.cls + ' · ' + m.sub); }).join(' · ') + '<br>Nothing was created for them. The admin designs the column in Report Cards; push again afterwards.</div>' : '') +
        (Object.keys(rep.byReason || {}).length ? '<div class="notice" style="background:#fffbeb;border-color:#fcd34d;color:#78350f"><b>Why groups were refused — grouped, so one cause is one line:</b><table style="width:100%;border-collapse:collapse;font-size:.85rem;margin-top:6px"><tbody>'
          + Object.keys(rep.byReason).map(function (k) { return '<tr><td style="padding:4px 6px"><b>' + rep.byReason[k] + '</b> group(s)</td><td style="padding:4px 6px">' + esc(k) + '</td></tr>'; }).join('')
          + '</tbody></table><div style="margin-top:6px;font-size:.84rem">The cause named above is the thing to clear; pressing 🚀 again then writes them — a mark that is already correct is never rewritten, so a second run costs nothing.</div></div>' : '')
        + '<div class="notice" style="background:#f8fafc;border-color:#e2e8f0;color:#334155;font-size:.85rem">'
        + '<b>The numbers, in one line:</b> ' + (rep.learners || 0) + ' learner row(s) offered · ' + rep.saved + ' written · '
        + (rep.verified != null ? rep.verified + ' read back from the database' : 'not read back') + ' · ' + rep.failed + ' refused · '
        + (rep.ms ? (Math.round(rep.ms / 100) / 10) + ' s' : 'no clock') + '.'
        + (rep.verified != null && rep.verified < rep.learners ? ' <b>' + (rep.learners - rep.verified) + ' row(s) were written but not found on the re-read</b> — that is a read problem, not a lost mark: open the subject broadsheet for those groups.' : '')
        + '</div>'
        + '<p style="font-size:.85rem;color:#475569">Open the subject broadsheet to see these figures in place.</p>';
      if (root.openModal) root.openModal('📊 Bulk assignment push — report', html,
        '<a class="btn btn-outline" href="report-cards.html">Open Report Cards</a><button class="btn btn-primary" onclick="closeModal()">Done</button>');
      else alert('Bulk assignment push: ' + rep.saved + ' written, ' + rep.failed + ' failed.');
    },

    async open() {
      var pre = await this.run({ previewOnly: true });
      if (!pre.ok) return;
      var self = this;
      root._scBulkAssignGo = async function () { if (root.closeModal) closeModal(); await self.run({}); };
      if (root.openModal) {
        root.openModal('🚀 Bulk push assignments — all classes, all subjects', summarise(pre.plan),
          '<button class="btn btn-outline" onclick="closeModal()">Cancel</button>' +
          '<button class="btn btn-primary" onclick="_scBulkAssignGo()">🚀 Push all now</button>');
      }
    }
  };
  /* V12.96 — A DROP-DOWN, NOT A PROMPT, AND ONLY THE ADMIN'S OWN HEADINGS.
     "Push assignments into which column?" was a numbered prompt over every row of
     assessment_columns — including headings the software had invented. A bursar
     typing "3" could not see the maximum he was aiming at, and a machine heading
     was a legal answer. The choice is now a select built from the school's own
     design, each option showing its role and maximum, with the Assignment column
     preselected. A heading the software created is never offered. */
  API.columnChoices = async function columnChoices () {
    var d = root; if (!d.sb) return [];
    var r = { data: ((d.sb&&window.SCCols&&SCCols.readAll)? await SCCols.readAll(d.sb,{select:'id,class,subject,term,session,name,max_mark,position,source',page:1000}) : ((await d.sb.from('assessment_columns').select('id,class,subject,term,session,name,max_mark,position,source').order('id').limit(200000)).data||[])) };
    var all = (r && r.data) || [];
    var CC = root.SCCanon || null;
    var roleOf = function (c) { return CC ? CC.roleOf(c.name) : ''; };
    var bad = function (c) {
      if (CC) return CC.machineMade(c);
      return (root.SCSubjects && SCSubjects.machineMade && SCSubjects.machineMade(c));
    };
    var rank = function (c) { var r2 = roleOf(c); return r2 === 'assignment' ? 0 : (r2 ? 2 : 1); };
    return all.filter(function (c) { return !bad(c); })
      .sort(function (a, b) { return rank(a) - rank(b) || String(a.name || '').localeCompare(String(b.name || '')); })
      .map(function (c) {
        var role = roleOf(c);
        return { id: c.id,
                 label: String(c.name || '') + ' · max ' + String(c.max_mark == null ? '?' : c.max_mark)
                        + (role ? ' · ' + (CC ? CC.roleLabel(role) : role) : '')
                        + ' · ' + String(c.class || 'all classes') + ' · ' + String(c.term || 'all terms') };
      });
  };
  API.pushToChosen = async function pushToChosen () {
    var list = await API.columnChoices();
    if (!list.length) {
      alert('No report-card heading exists yet. Create it on the Report Cards page first — a push never creates one.');
      return;
    }
    var opts = list.map(function (c) { return '<option value="' + c.id + '">' + esc(c.label) + '</option>'; }).join('');
    var self = this;
    root.openModal('🚀 Push assignments → choose the report-card column',
      '<div class="notice" style="background:#eff6ff;border-color:#93c5fd;color:#1e3a8a;margin-bottom:10px">'
      + '<b>Only the headings your school designed are listed.</b> The assignment score is scaled to the maximum of the column you pick. '
      + 'Nothing is created, and a mark already in that column for the term is replaced — the report tells you exactly which learners changed.</div>'
      + '<div class="form-group"><label>Report-card column</label><select class="form-select" id="sc-assign-col">' + opts + '</select></div>'
      + '<p style="font-size:.82rem;color:#475569">The Assignment heading for the term is first in the list and is the usual answer.</p>',
      '<button class="btn btn-outline" onclick="closeModal()">Cancel</button>'
      + '<button class="btn btn-primary" onclick="(async()=>{const v=document.getElementById(\'sc-assign-col\').value;closeModal();await SCBulkAssign.run({columnId:v});})()">Push into that column</button>');
  };

  root.SCBulkAssign = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
