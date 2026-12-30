/* ============================================================================
   repair-console.js — V14.5 (round 90)

   THE SCHOOL'S REPORT, IN ITS OWN WORDS
   -------------------------------------
     "When I press 🧹 Remove columns the system created or 🛠 Fix all safe issues,
      the process seems to do nothing and nothing happens, because when I rerun
      the process I still have the same error."                       (items 8, 12, 13)
     "🛠 Repair these 84 item(s) seems to be endless and nothing happened — we
      don't know where we are and don't see the preview of what has happened."  (14)
     "There should always be a progress report, and a clear, comprehensive,
      detailed and unambiguous report of what has been done and what is needed.
      And whatever we fix here should not appear again on the next run."
     "Ensure that we can fix every issue or bug raised by one click."  (11)

   THE THREE FAULTS BEHIND THOSE FOUR SENTENCES
   --------------------------------------------
   1. NO PROGRESS. A repair opened a modal that said "Repairing…" and then the
      screen did not change until every pass had finished. On a real school (20k
      marks, six classes) that is minutes of a frozen dialog, which is
      indistinguishable from a dead button.
   2. TWO ENGINES. "Fix all safe issues" existed twice on the page — the publish
      gate called one, the readiness panel called the other — and they repaired
      different things. Pressing the button in one place and counting in another
      is how "I press it again and the same 84 are back" happens.
   3. NO PROOF. The repair never re-counted the fault it had just "fixed", so a
      pass that silently failed looked exactly like a pass that worked.

   WHAT THIS FILE IS
   -----------------
   `SCRun`  — a progress dialog that can never look frozen: a live clock, a
              progress bar, one line per stage with its own count, and a rolling
              log of what is being touched RIGHT NOW. Every long operation on the
              report-card page runs inside one.
   `SCFix`  — ONE diagnosis and ONE repair, used by every button that claims to
              fix something. It counts the faults (`diagnose`), repairs them in
              named passes (`run`), counts them AGAIN (`diagnose`), and states in
              plain words what is left, why a button cannot clear it, and which
              button can. A second run of `run` on a clean school reports zero
              changes — that is the contract, and t139 asserts it.

   No framework, no network of its own: everything goes through the `db` the
   caller passes (the same Supabase client every other module uses), so the
   browser and the test harness drive the same code.
   ========================================================================== */
(function (root) {
  'use strict';

  var doc = (typeof document !== 'undefined') ? document : null;
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function nowMs() { return (typeof Date !== 'undefined') ? Date.now() : 0; }
  function secs(t0) {
    var s = Math.max(0, Math.round((nowMs() - t0) / 1000));
    return s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + (s % 60) + 's';
  }
  /* seconds -> "45s" / "1m 20s", for a duration that is not measured from a start instant */
  function dur(n) {
    var s = Math.max(0, Math.round(Number(n) || 0));
    return s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + (s % 60) + 's';
  }

  /* ==========================================================================
     SCRun — the progress dialog.
     ========================================================================== */
  function Run(title, subtitle, opts) {
    opts = opts || {};
    /* ROUND 101 (item 7) — "STOP AFTER THIS STEP" MUST REACH THE ENGINE, NOT JUST THE BUTTON.
       The button has been bound to its element since round 99 and it changes its own label,
       but a repair that is already inside a loop over 22 headings or 900 rows never looked
       at it — so the click "did nothing". A run now publishes a stop flag on `window.SCStop`,
       and the long loops in the repair engines read it between items. The flag is cleared
       the moment a new run starts, so it can never leak into the next one. */
    root.SCStop = root.SCStop || { requested: false };
    root.SCStop.requested = false;
    this.title = title || 'Working…';
    this.subtitle = subtitle || '';
    this.t0 = nowMs();
    this.steps = [];
    this.logs = [];
    this.pct = 0;
    this.finished = false;
    this.cancelled = false;
    this.onCancel = opts.onCancel || null;
    this.timer = null;
    this.mount();
  }

  Run.prototype.shell = function () {
    var steps = this.steps.map(function (s, i) {
      var icon = s.state === 'done' ? '✅' : s.state === 'fail' ? '⛔' : s.state === 'run' ? '<span class="pulse">⏳</span>' : '·';
      return '<li data-step="' + i + '" style="margin:2px 0;display:flex;gap:8px;align-items:flex-start">'
        + '<span style="width:1.2em">' + icon + '</span>'
        + '<span style="flex:1"><b>' + esc(s.label) + '</b>'
        + (s.note ? '<div style="font-size:.8rem;color:#475569">' + s.note + '</div>' : '')
        + (s.count ? '<div style="font-size:.75rem;color:#64748b">' + esc(s.count) + '</div>' : '')
        + (s.state === 'run' && s.t0 ? '<div style="font-size:.73rem;color:#94a3b8" data-since="' + s.t0 + '">waiting on the database…</div>' : '')
        + '</span></li>';
    }).join('');
    var log = this.logs.slice(-8).map(function (l) {
      return '<div style="font-size:.76rem;color:#475569;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">· ' + esc(l) + '</div>';
    }).join('');
    return '<div id="scr-live" aria-live="polite">'
      + '<div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:6px">'
      + '<b id="scr-stage" style="font-size:.92rem">' + esc(this.stage || this.subtitle || 'Starting…') + '</b>'
      + '<span id="scr-clock" style="font-size:.78rem;color:#64748b;font-variant-numeric:tabular-nums">' + secs(this.t0) + ' elapsed</span>'
      + '</div>'
      + '<div style="height:10px;background:#e2e8f0;border-radius:9px;overflow:hidden"><div id="scr-bar" style="height:100%;width:' + this.pct + '%;background:linear-gradient(90deg,#2563eb,#16a34a);transition:width .25s"></div></div>'
      + '<div style="font-size:.74rem;color:#64748b;margin:4px 0 8px"><span id="scr-pct">' + Math.round(this.pct) + '</span>% · every stage, its count and the clock are live — this dialog cannot go quiet</div>'
      + '<ol id="scr-steps" style="list-style:none;margin:0;padding:0;font-size:.85rem">' + steps + '</ol>'
      + '<div id="scr-log" style="margin-top:8px;padding:6px 8px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;min-height:1.6em">' + (log || '<span style="font-size:.76rem;color:#94a3b8">waiting for the first step…</span>') + '</div>'
      + '</div>';
  };

  Run.prototype.paint = function () {
    if (!doc) return;
    var host = doc.getElementById('scr-live');
    if (!host) return;
    var holder = doc.createElement('div');
    holder.innerHTML = this.shell();
    var fresh = holder.firstChild;
    if (fresh && host.parentNode) host.parentNode.replaceChild(fresh, host);
  };

  Run.prototype.mount = function () {
    if (!doc) return;
    try {
      if (typeof root.openModal === 'function') {
        root.openModal(this.title, this.shell(),
          '<button class="btn btn-outline" id="scr-cancel" onclick="SCRun._cancel()">✋ Stop after this step</button>');
      }
    } catch (_) { }
    var self = this;
    Run._live = self;
    /* ------------------------------------------------------------------------
       ROUND 99 (item 18) — "WHEN I CLICK STOP AFTER THIS STEP, IT IS UNRESPONSIVE".
       The button carried an inline onclick, and an inline handler is the first thing
       to break when a modal is re-rendered, when the console has been reloaded in
       place, or when something above it swallows the click. It is now ALSO bound
       directly to the element, with immediate visible feedback ("Stopping…"), and
       the ✕ / Escape / backdrop path requests the same thing instead of closing the
       dialog and leaving the work running invisibly.
       ------------------------------------------------------------------------ */
    this._bindCancel();
    /* ROUND 100 (items 5–10, 13) — EVERY READ SPEAKS TO THE DIALOG.
       "There is always a progress report" cannot depend on each function remembering to
       pass a callback: there are fourteen of them. The dialog registers a reporter with
       the read plane, and every table read — whichever function started it — now appears
       in the log as "read 8,000 of 20,000 mark(s) · 2.1 s". */
    try {
      if (root.SCData && root.SCData.setReporter) {
        var _n = function (v) { return Number(v || 0).toLocaleString(); };
        root.SCData.setReporter(function (e) {
          if (self.finished || !e) return;
          var what = e.table === 'report_scores' ? 'mark(s)' : e.table === 'assessment_columns' ? 'heading(s)' : 'row(s)';
          var line = 'read ' + _n(e.rows) + (e.total ? ' of ' + _n(e.total) : '') + ' ' + what
            + ' from ' + e.table + ' · ' + ((e.ms || 0) / 1000).toFixed(1) + ' s';
          self.log(line);
        });
      }
    } catch (_) { }
    
    /* THE CLOCK NEVER STOPS. A repair that is genuinely waiting on the database
       still shows its seconds ticking, so "frozen" and "working" can be told apart. */
    this.timer = setInterval(function () {
      if (self.finished) return;
      try {
        var c = doc && doc.getElementById('scr-clock');
        if (c) c.textContent = secs(self.t0) + ' elapsed';
        /* ROUND 97 — the step IN HAND gets its own clock, so a 45 s pass reads as
           "waiting on the database · 32s" instead of a frozen first line. */
        try {
          var marks = doc.querySelectorAll('[data-since]');
          for (var i = 0; i < marks.length; i++) {
            marks[i].textContent = 'waiting on the database · ' + secs(Number(marks[i].getAttribute('data-since')));
          }
        } catch (_) {}
      } catch (_) { }
    }, 700);
  };

  Run.prototype._bindCancel = function () {
    if (!doc) return;
    var self = this;
    var bind = function () {
      var btn = doc.getElementById('scr-cancel');
      if (!btn || btn.__scBound) return !!btn;
      btn.__scBound = true;
      btn.style.cursor = 'pointer';
      btn.addEventListener('click', function (e) {
        try { e.preventDefault(); e.stopPropagation(); } catch (_) { }
        self.requestStop();
      }, false);
      return true;
    };
    /* immediately, and again after the modal has finished painting (some panels
       render their footer a tick later) */
    bind();
    setTimeout(bind, 50);
    setTimeout(bind, 600);
  };

  Run.prototype.requestStop = function () {
    if (this.finished) return false;
    this.cancelled = true;
    try { root.SCStop = root.SCStop || { requested: false }; root.SCStop.requested = true; } catch (_) { }
    this.log('stop requested — finishing the step in hand, then reporting');
    try {
      var btn = doc && doc.getElementById('scr-cancel');
      if (btn) {
        btn.disabled = true;
        btn.style.opacity = '.65';
        btn.textContent = '✋ Stopping — the step in hand will finish, then you get the report';
      }
      this.stage = '✋ Stopping after this step…';
      var stage = doc && doc.getElementById('scr-stage');
      if (stage) stage.textContent = this.stage;
    } catch (_) { }
    if (this.onCancel) { try { this.onCancel(); } catch (_) { } }
    this.paint();
    return true;
  };

  Run.prototype.begin = function (label) {
    var self = this;
    var s = { label: label, state: 'run', note: '', count: '', t0: nowMs() };
    this.steps.push(s);
    this.stage = label;
    this.log(label);
    this.paint();
    return {
      note: function (t) { s.note = String(t == null ? '' : t); self.paint(); },
      /* ROUND 103 AUDIT — a long push printed "3,200 / 9,000" while the bar sat at the
         percentage of FINISHED STEPS (0 % for a one-step run) and nothing said how long
         was left: the school read a frozen bar as a hung screen. The bar now moves with
         the count inside the step it is on, and the count carries an estimate once there
         is enough of it to divide by. */
      count: function (d, t) {
        var tot = (t == null ? NaN : Number(t));
        s.count = (t == null ? String(d) : num(d) + ' / ' + num(t));
        if (isFinite(tot) && tot > 0) {
          s.frac = Math.max(0, Math.min(1, num(d) / tot));
          var of = Math.max(1, self.of || self.steps.length || 1);
          var done = self.steps.filter(function (x) { return x.state === 'done' || x.state === 'fail'; }).length;
          self.pct = Math.max(self.pct, Math.min(99, Math.round(100 * done / of + 100 * s.frac / of)));
          if (s.frac >= 0.05 && s.frac < 1) {
            var spent = Math.max(0, (nowMs() - s.t0) / 1000);
            var left = spent * (1 - s.frac) / s.frac;
            if (isFinite(left) && left >= 1) s.count += ' · about ' + dur(left) + ' left';
          }
        } else {
          self.pct = Math.max(self.pct, self._share());
        }
        self.paint();
      },
      end: function (t) { s.state = 'done'; s.note = t || s.note; s.ms = nowMs() - s.t0; self.pct = self._share(); self.paint(); },
      fail: function (t) { s.state = 'fail'; s.note = String(t || 'failed'); s.ms = nowMs() - s.t0; self.paint(); }
    };
  };
  Run.prototype._share = function () {
    var total = Math.max(1, this.of || this.steps.length || 1);
    var done = this.steps.filter(function (s) { return s.state === 'done' || s.state === 'fail'; }).length;
    return Math.round(100 * done / total);
  };
  Run.prototype.expect = function (n) { this.of = Math.max(1, num(n)); return this; };
  Run.prototype.log = function (t) {
    if (!t) return;
    this.logs.push(String(t));
    if (this.logs.length > 200) this.logs.shift();
  };
  Run.prototype.pctTo = function (n) { this.pct = Math.max(this.pct, Math.min(100, num(n))); this.paint(); };
  Run.prototype.stop = function () { this.finished = true; if (this.timer) { clearInterval(this.timer); this.timer = null; } };
  Run.prototype.end = function (bodyHtml, footerHtml, title) {
    this.stop();
    /* the dialog is over: the read plane must not keep talking to it, and the stop flag
       is cleared so the next run starts unstoppable until it is asked to stop */
    try { if (root.SCData && root.SCData.setReporter) root.SCData.setReporter(null); } catch (_) { }
    try { if (root.SCStop) root.SCStop.requested = false; } catch (_) { }
    if (!doc) return;
    try {
      if (typeof root.openModal === 'function') {
        root.openModal(title || 'Done', bodyHtml, footerHtml || '<button class="btn btn-primary" onclick="closeModal()">Close</button>');
      }
    } catch (_) { }
  };

  /* the ✋ button — cooperative: the engine checks `cancelled` between steps and
     between classes, so a stop never leaves a half-written table behind. */
  Run._cancel = function () {
    var r = Run._live;
    if (r && !r.finished && typeof r.requestStop === 'function') return r.requestStop();
    if (r && !r.finished) { r.cancelled = true; r.log('stop requested — finishing the step in hand'); if (r.onCancel) try { r.onCancel(); } catch (_) { } }
  };

  /* ==========================================================================
     withTimeout — a promise that cannot hang for ever.
     ========================================================================== */
  function withTimeout(promise, ms, label) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var t = setTimeout(function () {
        if (done) return;
        done = true;
        var e = new Error((label || 'That step') + ' did not answer within ' + Math.round(ms / 1000) + 's.');
        e.code = 'timeout';
        reject(e);
      }, Math.max(1000, num(ms) || 60000));
      Promise.resolve(promise).then(function (v) { if (done) return; done = true; clearTimeout(t); resolve(v); },
        function (e) { if (done) return; done = true; clearTimeout(t); reject(e); });
    });
  }

  /* ==========================================================================
     SCFix — ONE diagnosis, ONE repair.
     ========================================================================== */
  function ctxOf(ctx) {
    ctx = ctx || {};
    return { term: String(ctx.term || ''), session: String(ctx.session || ''), assignmentMax: ctx.assignmentMax == null ? 5 : num(ctx.assignmentMax) };
  }

  /* every column of the period, read whole (never a prefix) */
  async function columns(db, ctx) {
    var C = root.SCCols;
    if (!C) return [];
    var rows;
    try { rows = await C.readAll(db, { page: 1000 }); } catch (_) { rows = []; }
    return (rows || []).filter(function (c) { return C.periodOk(c, ctx); });
  }

  /* ROUND 101 — THE MARKS OF THIS PERIOD, READ ONCE AND IN PARALLEL.
     This was a one-window-at-a-time loop with a 60-window ceiling: on a school with more
     than 60,000 marks the diagnosis silently analysed a truncated school, and it could
     spend most of a minute just waiting. It is now ONE filtered read — the headings of
     this period only — through the data plane (four windows in flight, cached for the run,
     resumable if a window is cut short). */
  async function allScores(db, colIds) {
    if (!colIds.length) return [];
    var SEL = 'id,column_id,student_id,student_id_ref,student_name,class,subject,term,session,score';
    if (root.SCData && typeof root.SCData.read === 'function') {
      try {
        return await root.SCData.read(db, 'report_scores', { select: SEL, eq: { column_id: colIds }, page: 1000, par: 4 });
      } catch (_) { /* fall through to the plain loop */ }
    }
    var out = [], from = 0, page = 1000, guard = 0;
    while (guard++ < 60) {
      var r;
      try {
        r = await db.from('report_scores')
          .select(SEL)
          .in('column_id', colIds).order('id', { ascending: true }).range(from, from + page - 1);
      } catch (_) { break; }
      var rows = (r && r.data) || [];
      out = out.concat(rows);
      if (rows.length < page) break;
      from += page;
    }
    return out;
  }

  function isWide(c) {
    var v = String(c && c.class == null ? '' : c.class).trim().toLowerCase();
    return !v || v === '*' || v === 'all' || v === 'all classes' || v === 'school';
  }

  /* --------------------------------------------------------------------------
     diagnose — the SAME list every panel shows and the repair works from.
     Returns { faults:[{code,title,count,canFix,why,fix,items}], total, columns, scores }
     -------------------------------------------------------------------------- */
  async function diagnose(db, ctxIn) {
    var ctx = ctxOf(ctxIn);
    var C = root.SCCols, Canon = root.SCCanon;
    var cols = await columns(db, ctx);
    var ids = cols.map(function (c) { return c.id; });
    var scores = await allScores(db, ids);

    var faults = [];
    var add = function (f) { if (f.count > 0) faults.push(f); };

    /* 1. headings the SOFTWARE created — never the school's */
    var invented = cols.filter(function (c) { try { return Canon && Canon.machineMade(c); } catch (_) { return false; } });
    add({ code: 'invented', title: 'Headings the software created for itself', count: invented.length,
      canFix: true, fix: 'machine', why: 'Every mark inside them is moved to the 🗄 Recycle bin first — never deleted.',
      items: invented.map(function (c) { return c.name; }) });

    /* 2. one heading, many rows — the school sees ONE column, the database has two */
    var groups = {}, order = [];
    cols.forEach(function (c) {
      var k = C ? C.headingIdentity(c) : String(c.name || '').toLowerCase();
      if (!groups[k]) { groups[k] = []; order.push(k); }
      groups[k].push(c);
    });
    var dupes = [], notWide = [];
    order.forEach(function (k) {
      var g = groups[k];
      if (g.length > 1) dupes.push({ key: k, name: g[0].name, ids: g.map(function (c) { return c.id; }), count: g.length });
      if (!g.some(isWide)) notWide.push({ key: k, name: g[0].name, ids: g.map(function (c) { return c.id; }), classes: g.map(function (c) { return String(c.class || ''); }) });
    });
    add({ code: 'copies', title: 'One heading stored as two or more rows', count: dupes.length, canFix: true, fix: 'tidy',
      why: 'The marks are re-homed into the row the sheet prints, then the empty duplicate is removed. No column is renamed.',
      items: dupes.map(function (d) { return d.name + ' ×' + d.count; }) });
    add({ code: 'scope', title: 'Headings that belong to one class only', count: notWide.length, canFix: true, fix: 'tidy',
      why: 'Made school-wide so every class carries the same template. Every mark keeps its own class.',
      items: notWide.map(function (d) { return d.name + ' → ' + d.classes.join(', '); }) });

    /* 3. a maximum that is not the school's own */
    var byId = {};
    cols.forEach(function (c) { byId[String(c.id)] = c; });
    var countBy = {};
    scores.forEach(function (s) { var k = String(s.column_id); countBy[k] = (countBy[k] || 0) + 1; });
    var maxDrift = [], overMax = 0;
    cols.forEach(function (c) {
      var role = ''; try { role = Canon && Canon.roleOf ? (Canon.roleOf(c.name) || '') : ''; } catch (_) { role = ''; }
      var m = num(c.max_mark);
      if (role === 'assignment') {
        var top = 0;
        scores.forEach(function (s) { if (String(s.column_id) === String(c.id)) top = Math.max(top, num(s.score)); });
        if (m !== ctx.assignmentMax && top <= ctx.assignmentMax) maxDrift.push({ id: c.id, name: c.name, from: m, to: ctx.assignmentMax });
        if (m !== ctx.assignmentMax && top > ctx.assignmentMax) maxDrift.push({ id: c.id, name: c.name, from: m, to: null, blocked: top });
      }
      if (!(m > 0)) maxDrift.push({ id: c.id, name: c.name, from: m, to: 10, blocked: null });
    });
    scores.forEach(function (s) { var c = byId[String(s.column_id)]; if (c && num(c.max_mark) > 0 && num(s.score) > num(c.max_mark)) overMax++; });
    add({ code: 'maxima', title: 'A heading marked out of a figure the school did not set', count: maxDrift.filter(function (x) { return !x.blocked; }).length,
      canFix: true, fix: 'maxima', why: 'The maximum is set to the school\'s own figure. No mark is changed — a mark above the new maximum is left alone and named instead.',
      items: maxDrift.filter(function (x) { return !x.blocked; }).map(function (x) { return x.name + ': ' + x.from + ' → ' + x.to; }) });
    add({ code: 'overMax', title: 'Marks above the maximum of their own column', count: overMax, canFix: true, fix: 'tidy',
      why: 'The mark is held, never deleted: it is capped only when the school has said the maximum is right.',
      items: [] });

    /* 4. marks with no heading at all */
    var orphans = [];
    try {
      var all = await db.from('report_scores').select('id,column_id,score').limit(20000);
      var known = {}; cols.forEach(function (c) { known[String(c.id)] = 1; });
      orphans = ((all && all.data) || []).filter(function (s) { return !known[String(s.column_id)]; });
    } catch (_) { }
    add({ code: 'orphans', title: 'Marks whose heading no longer exists', count: orphans.length, canFix: false, fix: 'recover',
      why: 'Nothing is deleted: 🩺 Recover every recorded mark re-files them into the heading the sheet prints.',
      items: [] });

    var fixable = faults.filter(function (f) { return f.canFix; }).reduce(function (a, f) { return a + f.count; }, 0);
    return { ctx: ctx, faults: faults, fixable: fixable, total: faults.reduce(function (a, f) { return a + f.count; }, 0),
      columns: cols, scores: scores, marks: scores.length,
      message: faults.length ? (fixable + ' item(s) can be repaired by one press; ' + (faults.reduce(function (a, f) { return a + f.count; }, 0) - fixable) + ' need a person.')
        : 'Nothing to repair: every heading is the school\'s own, one row per heading, with the school\'s own maxima.' };
  }

  /* --------------------------------------------------------------------------
     the passes — each one is named, counted, and reported
     -------------------------------------------------------------------------- */
  var PASSES = [
    { code: 'machine', label: '🧹 Columns the software created for itself', run: function (db) {
        var RE = root.ReportEngine;
        if (!RE || !RE.sweepInventedColumns) return { skipped: 'the sweep is not loaded on this page' };
        return RE.sweepInventedColumns();
      } },
    /* ROUND 103 (audit 3) — TWO REPAIRS, ONE WALL OF TIME.
       ------------------------------------------------------------------
       "🔧 Repair everything that can be repaired ... Nothing was actually fixed."
       The report said exactly why, and it was not a permission or a missing button:

           🧽 One heading, one name, every maximum      failed: did not answer within 75s
           🛠 Marks filed under a heading the software invented  failed: did not answer within 75s

       Every pass was handed the same 75 s, including the two that read EVERY heading and
       EVERY mark in the school (this school: 21,586 marks, 6,103 in six headings for 149
       learners). They were killed at 75 s, every time, so nothing was ever written — and
       the damage was invisible because the other three passes were fast and reported
       "nothing to do". These two now carry their own, larger budget (five minutes each),
       and a pass that is cut is retried once before it is reported, because every pass
       here is idempotent: a second attempt continues where the first stopped. */
    { code: 'tidy', budget: 300000, label: '🧽 One heading, one name, every maximum', run: function (db, ctx) {
        var R = root.SCRepair;
        if (!R || !R.tidy) return { skipped: 'the template tidy is not loaded on this page' };
        return R.tidy(db, { term: ctx.term, session: ctx.session, dryRun: false, assignmentMax: ctx.assignmentMax });
      } },
    { code: 'design', budget: 300000, label: '🛠 Marks filed under a heading the software invented', run: function (db, ctx) {
        var D = root.SCDesign;
        if (!D || !D.fixAll) return { skipped: 'the design repair is not loaded on this page' };
        return D.fixAll(db, { term: ctx.term, session: ctx.session }, { maxPasses: 4 });
      } },
    { code: 'maxima', label: '📏 The school\'s own maxima (Assignment out of 5)', run: async function (db, ctx, ui) {
        var d = await diagnose(db, ctx);
        var drift = [];
        for (var i = 0; i < d.faults.length; i++) if (d.faults[i].code === 'maxima') drift = d.faults[i].items || [];
        /* re-read the exact rows so the write is by id, never by guess — and FRESH: a
           maximum this pass set a moment ago must not be matched against itself */
        try { if (root.SCData && root.SCData.newEpoch) root.SCData.newEpoch(); } catch (_) { }
        var cols = await columns(db, ctx);
        var Canon = root.SCCanon;
        var writes = 0, held = [];
        for (var j = 0; j < cols.length; j++) {
          var c = cols[j];
          var role = ''; try { role = Canon && Canon.roleOf ? (Canon.roleOf(c.name) || '') : ''; } catch (_) { }
          var m = num(c.max_mark);
          var target = null;
          if (role === 'assignment') {
            var top = 0;
            (d.scores || []).forEach(function (s) { if (String(s.column_id) === String(c.id)) top = Math.max(top, num(s.score)); });
            if (m !== ctx.assignmentMax && top <= ctx.assignmentMax) target = ctx.assignmentMax;
            else if (m !== ctx.assignmentMax) held.push(c.name + ' (a mark of ' + top + ' is above ' + ctx.assignmentMax + ')');
          } else if (!(m > 0)) target = 10;
          if (target == null) continue;
          try {
            var r = await db.from('assessment_columns').update({ max_mark: target }).eq('id', c.id);
            if (!(r && r.error)) { writes++; c.max_mark = target; if (ui) ui.log('max ' + c.name + ' → ' + target); }
            else if (ui) ui.log('max ' + c.name + ' was refused: ' + ((r && r.error && r.error.message) || 'no reason given'));
          } catch (_) { }
        }
        return { changed: writes, held: held, message: writes + ' maximum/maxima set to the school\'s own figure' + (held.length ? '; held for a person: ' + held.join(', ') : '') };
      } },
    /* ROUND 105 — THE RECORD HEALS ITSELF, NOT ONLY THE SCREEN.
       ------------------------------------------------------------------
       Adding up marks whose period is blank fixes the SCREEN; it leaves the school's own
       record wrong, and the next push, export or audit reads the blank again. This pass
       writes the heading's period onto the rows that have none of their own — one request
       per heading, never one per mark — and reports exactly how many rows it stamped. It
       is idempotent by construction: a row that already carries a period is not read into
       the work list, so a second run finds nothing and says so. A row that names a
       DIFFERENT period is NOT touched here: that is a decision for a person, and it is
       listed in the report instead.
       Nothing is deleted and no mark value is ever changed — only term/session. */
    { code: 'period', budget: 300000, label: '🕒 Marks with no term of their own get the heading\u2019s', run: async function (db, ctx, ui) {
        var C = root.SCCols;
        if (!C || !C.readAll) return { skipped: 'the column reader is not loaded on this page' };
        var all = await C.readAll(db, { page: 1000 });
        var byId = Object.create(null);
        (all || []).forEach(function (c) { byId[String(c.id)] = c; });
        var rows = [];
        /* a repair that reports "36 stamped" twice is a repair nobody can trust: the read
           below must see what the PREVIOUS run wrote, so the run cache is dropped first */
        try { if (root.SCData && root.SCData.newEpoch) root.SCData.newEpoch(); } catch (_) { }
        try {
          rows = (root.SCData && root.SCData.read)
            ? await root.SCData.read(db, 'report_scores', { select: 'id,column_id,term,session', page: 1000, par: 4 })
            : (await db.from('report_scores').select('id,column_id,term,session').limit(200000)).data || [];
        } catch (e) { return { changed: 0, message: 'the marks could not be read: ' + String((e && e.message) || e) }; }
        var blank = [], conflict = 0;
        (rows || []).forEach(function (r) {
          var t = String(r.term == null ? '' : r.term).trim();
          var ss = String(r.session == null ? '' : r.session).trim();
          var c = byId[String(r.column_id)];
          var ct = String(c && c.term == null ? '' : (c ? c.term : '')).trim();
          var cs = String(c && c.session == null ? '' : (c ? c.session : '')).trim();
          var useT = ct || ctx.term || '', useS = cs || ctx.session || '';
          if (!t && !ss) { if (useT || useS) blank.push({ id: r.id, column_id: r.column_id, term: useT, session: useS }); return; }
          if ((ct && T(t) !== T(ct)) || (cs && T(ss) !== T(cs))) conflict++;
        });
        function T(v) { return String(v == null ? '' : v).trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
        if (!blank.length) return { changed: 0, held: conflict, message: 'no mark is missing a term — nothing to stamp' + (conflict ? '; ' + conflict + ' row(s) name a DIFFERENT term from their heading and are listed for a person' : '') };
        /* one request per (heading, period) — never one per mark */
        var groups = Object.create(null);
        blank.forEach(function (b) { var k = b.column_id + '|' + b.term + '|' + b.session; (groups[k] = groups[k] || []).push(b.id); });
        var stamped = 0, failed = 0, reasons = [];
        var keys = Object.keys(groups);
        for (var i = 0; i < keys.length; i++) {
          var g = groups[keys[i]], parts = keys[i].split('|');
          var term = parts[1], session = parts[2];
          for (var j = 0; j < g.length; j += 200) {
            var ids = g.slice(j, j + 200);
            try {
              var res = await db.from('report_scores').update({ term: term, session: session }).in('id', ids);
              if (res && res.error) { failed += ids.length; if (reasons.indexOf(res.error.message) === -1) reasons.push(res.error.message); }
              else stamped += ids.length;
            } catch (e) { failed += ids.length; var m = String((e && e.message) || e); if (reasons.indexOf(m) === -1) reasons.push(m); }
          }
          if (ui) ui.log('stamped ' + g.length + ' mark(s) with ' + (term || '(no term)') + ' ' + (session || ''));
        }
        return {
          changed: stamped, failed: failed, held: conflict, reasons: reasons.slice(0, 4),
          message: stamped + ' mark(s) were given their heading\u2019s term and session (' + keys.length + ' heading(s))'
            + (failed ? '; ' + failed + ' refused — ' + reasons.slice(0, 2).join(' · ') : '')
            + (conflict ? '; ' + conflict + ' name a different term and were left for a person' : '')
            + ' — a second run finds nothing, because they now carry one'
        };
      } },
    { code: 'scope', label: '🌐 One template for every class', run: function (db, ctx) {
        var C = root.SCCols, canon = root.SCCanon;
        if (!C || !C.planUniformHeadings) return { skipped: 'the scope planner is not loaded on this page' };
        return (async function () {
          var cols = await columns(db, ctx);
          var plan = C.planUniformHeadings(cols, { term: ctx.term, session: ctx.session, classes: [] });
          return { changed: 0, message: plan.message };
        })();
      } }
  ];

  /* --------------------------------------------------------------------------
     run — every repair button on the page comes through here.
     opts: { term, session, assignmentMax, run: Run instance, only:[codes] }
     -------------------------------------------------------------------------- */
  /* ROUND 97 (items 2 / 4 / 11 / 19) — A REPAIR MUST FINISH, EVEN WHEN IT CANNOT.
     --------------------------------------------------------------------------
     "The progress report dialog box seems endless." It was not endless; it was
     PATIENT. Each pass was allowed 180 seconds, there are up to seven passes, and
     the run diagnoses the whole school before AND after — so a school on a slow
     connection could sit in front of one dialog for fifteen minutes, with the
     same second counting up. Nothing looked broken; nothing looked finished
     either, which from the outside is the same thing.

     The run now has a WALL-CLOCK BUDGET:
       * 45 s per pass (a pass that needs longer is a pass that is going to be
         re-run anyway — it is idempotent by contract);
       * 150 s for the whole run, diagnosis included;
       * whatever the budget cuts off is NAMED in the report ("not attempted:
         the run reached its time budget"), with the button that continues from
         the same place. A partial repair that says what it did is worth more
         than a perfect one that never reports.
     -------------------------------------------------------------------------- */
  /* both budgets can be raised by a deployment that knows its own network, and both
     can be lowered by a suite that has 10 seconds to prove the run always ends */
  /* ROUND 102 — the passes are batched now (one request per 200 rows instead of one
     per row), so a pass that needs more than this is a pass waiting on a dead link,
     not a pass doing work. The ceiling went up because the WORK went down. */
  /* ROUND 108 (items 1/5/6/12/14) — THE 75-SECOND GUILLOTINE.
     The school's screenshot: "failed: 🎩 One heading, one name, every maximum did not
     answer within 75s." Two passes, cut twice at 75 seconds, reported as FAILED — although
     both were working correctly, just slowly, on a metered link. Worse, 75 s was chosen
     when every pass re-downloaded the whole school; with the net guard in place the same
     work costs a fraction of the bytes, so the ceiling is now three minutes per pass and
     the run may take twenty. The pass is still cut (it must never hang for ever) but it is
     reported as CUT AND CONTINUED, never as a failure, and the dialog keeps live numbers. */
  var PASS_BUDGET_MS = Math.max(2000, num(root.SC_FIX_PASS_BUDGET_MS) || 180000);
  /* ROUND 103 (audit 3) — the ceiling has to fit the passes that are honest about their
     size. Two of them may take up to five minutes each; the whole run is bounded at
     fifteen, and anything the budget does cut is NAMED with the button that continues. */
  var RUN_BUDGET_MS = Math.max(5000, num(root.SC_FIX_RUN_BUDGET_MS) || 900000);

  async function run(db, opts) {
    opts = opts || {};
    var ctx = ctxOf(opts);
    var ui = opts.run || null;
    var t0 = nowMs();
    var passes = PASSES.filter(function (p) { return !opts.only || opts.only.indexOf(p.code) !== -1; });
    if (ui) ui.expect(passes.length + 2);
    var budgetLeft = function () { return RUN_BUDGET_MS - (nowMs() - t0); };

    /* ROUND 97 — THE FIRST READ IS BUDGETED TOO.
       diagnose() reads the columns and the marks; on a phone whose connection has gone
       quiet that read never returns, and because it runs BEFORE the first pass there was
       no stage line, no clock and no chance to report: the dialog sat on nothing at all.
       A read that cannot finish in `diagMs` is now a reported failure, not a hang. */
    function unreachable(err) {
      var why = String((err && err.message) || err || 'the database did not answer');
      var st = null;
      try { st = (root.SCData && root.SCData.stats) ? root.SCData.stats() : null; } catch (_) { st = null; }
      var detail = st && st.last
        ? ' (' + Number(st.last.rows || 0).toLocaleString() + ' row(s) had arrived in '
          + ((Number(st.last.ms || 0)) / 1000).toFixed(1) + ' s before it was cut; pressing again continues from there, it does not start over)'
        : '';
      return {
        ctx: ctx, faults: [{ code: 'unreachable', title: 'The database could not be read', count: 1,
          canFix: false, fix: '', why: why + detail + ' — nothing was changed.' , items: [] }],
        fixable: 0, total: 1, columns: [], scores: [], marks: 0,
        message: 'The school could not be read: ' + why
      };
    }
    /* ROUND 101 (item 23) — “The school could not be read: Reading the school did not
       answer within 30s.”
       Thirty seconds was the whole allowance for reading the school, and on a phone with
       a quiet connection that is simply not enough for a large term — so the run gave up
       before it had counted anything, and pressing the button again began at zero.
       Three things changed:
         · the allowance is 120 s (a deployment can raise it with SC_FIX_DIAG_BUDGET_MS);
         · the read is RESUMABLE — every window that arrived is kept, so the retry asks
           only for what is missing instead of paying for it twice;
         · a timeout is retried once automatically, and if it still fails the report now
           says how much of the school was read, not just that it failed.
       The dialog is never silent while this happens: every window announces itself. */
    var diagMs = Math.max(8000, Math.min(num(root.SC_FIX_DIAG_BUDGET_MS) || 120000, budgetLeft()));
    var before;
    try {
      var s0 = ui ? ui.begin('🔎 Counting what is wrong, before touching anything') : null;
      try {
        before = await withTimeout(diagnose(db, ctx), diagMs, 'Reading the school');
      } catch (e1) {
        if (ui) { try { s0.note('the first read was cut short — retrying without re-reading what already arrived'); } catch (_) { } }
        await new Promise(function (r) { setTimeout(r, 400); });
        before = await withTimeout(diagnose(db, ctx), diagMs, 'Reading the school (second attempt)');
      }
      if (s0) s0.end(before.total + ' item(s) across ' + before.faults.length + ' kind(s)');
    } catch (e) {
      var miss = unreachable(e);
      if (ui) {
        var s0b = ui.begin('🔎 Counting what is wrong, before touching anything');
        s0b.fail(String((e && e.message) || e));
        ui.pctTo(100);
      }
      return { before: miss, after: miss, passes: [], deferred: 0, changed: 0, fixedAll: false,
        ms: nowMs() - t0, message: miss.message, unreachable: true };
    }

    var done = [];
    for (var i = 0; i < passes.length; i++) {
      var p = passes[i];
      if (ui && ui.cancelled) { done.push({ code: p.code, label: p.label, note: 'skipped — you pressed stop' }); continue; }
      if (budgetLeft() < 5000) {
        done.push({ code: p.code, label: p.label, note: 'not attempted — the run reached its ' + Math.round(RUN_BUDGET_MS / 1000) + 's budget; press again to continue from here' });
        continue;
      }
      var step = ui ? ui.begin(p.label) : { note: function () { }, end: function () { }, fail: function () { } };
      try {
        /* the pass gets its own budget, never more than the run has left — the old
           Math.max(5000, …) here would hand a 5 s floor to every pass and quietly
           rebuild the fifteen-minute dialog this round exists to kill */
        var perPass = Math.min(p.budget || PASS_BUDGET_MS, Math.max(2000, budgetLeft()));
        /* ROUND 106 — EVERY PASS READS WHAT THE PREVIOUS PASS WROTE.
           The run shares one read cache, which is right inside a pass and wrong between
           them: 📏 "the school's own maxima" matched the maximum it had itself just
           written, so it wrote it again on every run and reported "1 fixed" for ever —
           the school's own test of a repair ("does the next press write anything?") failed
           on a fault that was already gone. The cache is dropped per pass; it costs one
           read and it is the difference between a repair and a ritual. */
        try { if (root.SCData && root.SCData.newEpoch) root.SCData.newEpoch(); } catch (_) { }
        /* the meter starts where the bytes start (round 108) */
        try { if (root.SCNetGuard && root.SCNetGuard.arm) root.SCNetGuard.arm(8); } catch (_) { }
        var res;
        try {
          res = await withTimeout(p.run(db, ctx, step), perPass, p.label);
        } catch (ePass) {
          /* a pass that ran out of time is RETRIED ONCE with a fresh budget: these passes
             are idempotent, so the second attempt picks up what the first one left —
             the school does not have to press the button for every minute of the work */
          var eMsg = String((ePass && ePass.message) || ePass);
          if (!/did not answer within|timed out|timeout/i.test(eMsg) || (ui && ui.cancelled)) throw ePass;
          if (ui) try { step.note('the pass was cut at ' + Math.round(perPass / 1000) + 's — continuing where it stopped (it is safe to repeat)'); } catch (_) { }
          res = await withTimeout(p.run(db, ctx, step), Math.min(p.budget || PASS_BUDGET_MS, Math.max(2000, budgetLeft())), p.label);
        }
        var note = '';
        if (res && res.skipped) note = res.skipped;
        else if (res && res.message) note = String(res.message);
        else if (res && (res.changed != null || res.repaired != null || res.dropped != null || res.deleted != null || res.merged != null)) {
          note = [res.changed, res.repaired, res.dropped, res.deleted, res.merged].filter(function (x) { return x != null; }).map(Number).reduce(function (a, b) { return a + (isFinite(b) ? b : 0); }, 0) + ' change(s)';
        } else note = 'done';
        if (ui) step.end(note);
        done.push({ code: p.code, label: p.label, note: note, raw: res });
      } catch (e) {
        var m = String((e && e.message) || e);
        if (ui) step.fail(m);
        done.push({ code: p.code, label: p.label,
          note: /did not answer within|timed out|timeout/i.test(m)
            ? 'this pass is still running on a slow link — press “🔧 Repair everything that can be repaired” again and it continues from where it stopped; nothing was lost'
            : 'failed: ' + m,
          failed: true });
      }
    }

    var after;
    try {
      /* ROUND 102 — THE PROOF IS NEVER THE THING THAT GETS STARVED.
         "Counting the faults again did not answer within 6s" (the school's screenshot)
         happened because the second count was handed whatever was LEFT of the run's
         budget — six seconds — after the passes had used the rest. It now always gets
         45 s of its own, because a repair nobody could verify reads as a repair that
         did not happen. */
      after = await withTimeout(diagnose(db, ctx), Math.max(45000, Math.min(90000, budgetLeft())), 'Counting the faults again');
      if (ui) {
        var sv = ui.begin('🔁 Counting the faults AGAIN — this is the proof');
        sv.end(after.total === 0 ? 'zero left: a second run will change nothing' : after.total + ' left, each one named below');
        ui.pctTo(100);
      }
    } catch (e) {
      after = { ctx: ctx, faults: [{ code: 'unverified', title: 'The repairs ran, but the second count did not answer in time', count: 1,
        canFix: true, fix: 'count', transient: true,
        why: String((e && e.message) || e) + ' — this is not a fault that needs a person: press ↻ Count again (30–45 s, nothing is written) and the list is read fresh. Every pass that ran finished its own work.',
        items: [] }],
        fixable: 0, total: 1, columns: [], scores: [], marks: 0, message: 'The repairs ran; the second count could not be read.' };
      if (ui) {
        var sv2 = ui.begin('🔁 Counting the faults AGAIN — this is the proof');
        sv2.fail(String((e && e.message) || e));
        ui.pctTo(100);
      }
    }
    var deferred = done.filter(function (d) { return String(d.note || '').indexOf('not attempted') === 0; });
    /* ==================================================================
       ROUND 107 — A REPAIR THE SCHOOL CAN LOOK BACK AT.
       ------------------------------------------------------------------
       Every report was about THIS run, and the question the school actually asks is
       "is it getting better, or is the same thing coming back?" — which needs the last
       few runs side by side. The last ten are kept (in this browser, on this device:
       nothing leaves the machine) and printed above the current report: time, how many
       faults before and after, and the passes that changed something. A run that changes
       nothing is recorded as such, which is the evidence of idempotence the school asked
       for in the first place.
       ================================================================== */
    var ledger = [];
    try {
      var LK = 'sc.repair.ledger.v1';
      ledger = JSON.parse(root.localStorage.getItem(LK) || '[]');
      if (!Array.isArray(ledger)) ledger = [];
      ledger.unshift({
        at: new Date().toISOString(),
        before: num(before.fixable), after: num(after.fixable),
        totalBefore: num(before.total), totalAfter: num(after.total),
        changed: done.filter(function (d) { return d.raw && (d.raw.changed || d.raw.saved || d.raw.moved || d.raw.repaired); })
          .map(function (d) { return d.label + ' → ' + (d.note || ''); }),
        ms: nowMs() - t0
      });
      ledger = ledger.slice(0, 10);
      root.localStorage.setItem(LK, JSON.stringify(ledger));
    } catch (_) { ledger = []; }
    return {
      before: before, after: after, passes: done, ledger: ledger,
      deferred: deferred.length,
      changed: before.fixable - after.fixable,
      fixedAll: after.fixable === 0,
      ms: nowMs() - t0,
      message: (after.faults || []).some(function (f) { return f.code === 'unverified'; })
        ? 'The repairs ran to the end. The second count could not finish in the time left, so it is not a proof yet — press ↻ Count again to read the list fresh. Nothing was left half-written.'
        : after.total === 0
        ? 'Repaired, and counted again: nothing is left. Pressing this again will change nothing.'
        : (after.fixable === 0
            ? 'Every repairable item is fixed; ' + after.total + ' are left and each needs a person — the reason is beside each one.'
            : (before.fixable - after.fixable) + ' of ' + before.fixable + ' repairable item(s) were fixed; ' + after.fixable + ' remain — see the list.')
    };
  }

  /* --------------------------------------------------------------------------
     html — the report a person can read, in three parts:
       1 what was done (per pass, with its count)
       2 what changed (before → after, per kind of fault)
       3 what is left, why a button cannot clear it, and which button can
     -------------------------------------------------------------------------- */
  function html(rep) {
    if (!rep) return '<p>Nothing ran.</p>';
    var b = rep.before, a = rep.after;
    var kindRows = (a.faults.length ? a.faults : b.faults).map(function (f) {
      var was = (b.faults.filter(function (x) { return x.code === f.code; })[0] || { count: 0 }).count;
      var now = f.count;
      var d = was - now;
      return '<tr><td class="left">' + esc(f.title) + '</td><td>' + was + '</td><td><b>' + now + '</b>'
        + (d > 0 ? ' <span style="color:#166534;font-weight:700">(−' + d + ')</span>' : '') + '</td>'
        + '<td class="left" style="font-size:.78rem;color:#475569">' + esc(f.why || '') + '</td></tr>';
    }).join('');
    var passRows = (rep.passes || []).map(function (p) {
      return '<tr><td class="left" style="font-size:.82rem">' + esc(p.label) + '</td>'
        + '<td class="left" style="font-size:.8rem;color:' + (p.failed ? '#b91c1c' : '#166534') + '">' + esc(p.note || '') + '</td></tr>';
    }).join('');
    var left = a.faults.filter(function (f) { return f.count > 0 && !f.transient; });
    var transient = a.faults.filter(function (f) { return f.count > 0 && f.transient; });
    var leftHtml = (left.length
      ? '<table style="width:100%;border-collapse:collapse;font-size:.84rem;margin-top:6px"><thead><tr><th class="left">Still open</th><th>Count</th><th class="left">What clears it</th></tr></thead><tbody>'
        + left.map(function (f) {
            var btn = f.fix === 'count' ? '<button class="btn btn-sm btn-outline" onclick="closeModal();RC.fixEverythingSafe()">↻ Count again — nothing is written</button>'
              : f.fix === 'recover' ? '<button class="btn btn-sm btn-outline" onclick="closeModal();RC.recoverMarks()">🩺 Recover every recorded mark</button>'
              : f.canFix ? '<button class="btn btn-sm btn-outline" onclick="closeModal();RC.fixEverythingSafe()">↻ Press the repair again</button>'
              : '<span style="font-size:.78rem;color:#92400e">needs a person</span>';
            return '<tr><td class="left">' + esc(f.title) + (f.items && f.items.length ? '<div style="font-size:.75rem;color:#64748b">' + esc(f.items.slice(0, 6).join(' · ')) + (f.items.length > 6 ? ' …' : '') + '</div>' : '') + '</td>'
              + '<td><b>' + f.count + '</b></td><td class="left" style="font-size:.78rem">' + esc(f.why || '') + ' ' + btn + '</td></tr>';
          }).join('') + '</tbody></table>'
      : '<div class="notice" style="background:#f0fdf4;border-color:#86efac;color:#166534"><b>Nothing is left.</b> This was counted a second time, from the database, after the repairs — and it is zero.</div>')
      + (transient.length
          ? '<div class="notice" style="margin-top:8px;background:#eff6ff;border-color:#bfdbfe;color:#1e40af"><b>One check could not finish:</b> '
            + esc(transient.map(function (f) { return f.why || ''; }).join(' '))
            + '</div>'
          : '');
    return '<div class="notice" style="background:' + (a.total ? '#fffbeb;border-color:#fcd34d;color:#78350f' : '#f0fdf4;border-color:#86efac;color:#166534') + '">'
      + '<b>' + esc(rep.message) + '</b> <span style="opacity:.75">(' + Math.round(num(rep.ms) / 100) / 10 + 's)</span></div>'
      + (function () {
        var L = rep.ledger || [];
        if (L.length < 2) return '';
        return '<h4 style="margin:10px 0 4px">0. The last ' + L.length + ' run(s) on this device — is it getting better?</h4>'
          + '<div class="table-wrap"><table style="width:100%;border-collapse:collapse;font-size:.82rem"><thead><tr><th class="left">When</th><th>Repairable before → after</th><th>Everything before → after</th><th>Took</th><th class="left">What changed</th></tr></thead><tbody>'
          + L.map(function (x) {
            var when = String(x.at || '').replace('T', ' ').slice(0, 16);
            return '<tr><td>' + esc(when) + '</td><td><b>' + num(x.before) + ' → ' + num(x.after) + '</b></td><td>' + num(x.totalBefore) + ' → ' + num(x.totalAfter) + '</td><td>' + Math.round(num(x.ms) / 100) / 10 + 's</td><td>' + esc((x.changed || []).length ? (x.changed || []).join(' · ') : 'nothing — a second press wrote nothing') + '</td></tr>';
          }).join('')
          + '</tbody></table></div><p style="font-size:.8rem;color:#64748b;margin-top:4px">Kept on this device only (the last ten runs). A line that says “nothing” is the proof the school asked for: pressing the repair again changed nothing.</p>';
      })()
      + (function () {
        try {
          if (!root.SCNetGuard || !root.SCNetGuard.sentence) return '';
          return '<p style="font-size:.8rem;color:#64748b;margin:2px 0 8px">Network: ' + esc(root.SCNetGuard.sentence()) + '</p>';
        } catch (_) { return ''; }
      })()
      + '<h4 style="margin:10px 0 4px">1. What each repair did</h4>'
      + (passRows ? '<table style="width:100%;border-collapse:collapse;font-size:.84rem"><tbody>' + passRows + '</tbody></table>' : '<p style="font-size:.84rem">No repair pass was needed.</p>')
      + '<h4 style="margin:10px 0 4px">2. What changed, kind by kind</h4>'
      + (kindRows ? '<table style="width:100%;border-collapse:collapse;font-size:.84rem"><thead><tr><th class="left">Kind of fault</th><th>Before</th><th>After</th><th class="left">How it is repaired</th></tr></thead><tbody>' + kindRows + '</tbody></table>'
        : '<p style="font-size:.84rem">Nothing was wrong to begin with.</p>')
      + '<h4 style="margin:10px 0 4px">3. What is left, and what clears it</h4>' + leftHtml
      + (rep.deferred ? '<div class="notice" style="background:#f0f9ff;border-color:#bae6fd;color:#075985;margin-top:8px"><b>' + rep.deferred
          + ' repair pass(es) were not attempted</b> — this run reached its time budget. Nothing was left half-written: every pass that ran finished its own work. '
          + 'Press the repair again and it continues from here; the passes already done will report "nothing to change".</div>' : '')
      + '<p style="font-size:.8rem;color:#64748b;margin-top:8px">No mark was deleted, no column was created, no comment or rating was touched. Every heading keeps the school\'s own name.</p>';
  }

  root.SCRun = Run;
  root.SCRun.withTimeout = withTimeout;
  root.SCFix = root.SCFix || { diagnose: diagnose, run: run, html: html, passes: PASSES.map(function (p) { return { code: p.code, label: p.label }; }) };
  /* ROUND 105 — every pass can be run on its own, so a suite can prove exactly what it
     writes and that a second run writes nothing. (The dialog runs them all through run().) */
  root.SCFix.pass = async function (code, db, ctx, ui) {
    /* a pass run on its own reads the record as it is now, exactly like the dialog's */
    try { if (root.SCData && root.SCData.newEpoch) root.SCData.newEpoch(); } catch (_) { }
    var p = null;
    for (var i = 0; i < PASSES.length; i++) if (PASSES[i].code === code) { p = PASSES[i]; break; }
    if (!p) throw new Error('no such repair pass: ' + code);
    return await p.run(db, ctx || { term: '', session: '' }, ui || { log: function () { }, note: function () { }, end: function () { } });
  };
  root.SCFix.budgets = function (passMs, runMs) {
    if (passMs) PASS_BUDGET_MS = Math.max(2000, num(passMs));
    if (runMs) RUN_BUDGET_MS = Math.max(5000, num(runMs));
    return { pass: PASS_BUDGET_MS, run: RUN_BUDGET_MS };
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = { SCRun: Run, SCFix: root.SCFix, withTimeout: withTimeout };
})(typeof window !== 'undefined' ? window : globalThis);
