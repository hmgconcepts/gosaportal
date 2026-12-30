/* ====================================================================
   term-context.js — V12.88 · the school's own words for a term
   --------------------------------------------------------------------
   WHY THIS FILE EXISTS
   --------------------
   Every "I pushed it and the report card does not show it" report this
   school has sent traces back to the same three sentences being compared
   three different ways:

       the bulletin writes      the push wrote        the report read
       ----------------------   -------------------   -------------------
       "First Term"             "first term"          eq('term','First Term')
       "2026/2027"              "2026-2027"           eq('session','2026/2027')
       "JSS 3"                  "jss 3 "              eq('class','JSS 3')

   PostgREST's eq() is byte equality, so any of those differences makes a
   WRITE SUCCEED and a READ RETURN NOTHING. Nothing throws, nothing logs,
   the toast says "pushed 42 scores", and the report card is blank. That is
   exactly the class of bug this module removes at the root:

     · one definition of "the same term" (SCTerm.same)
     · one definition of "the same class" (SCTerm.classEq)
     · one way to find the CURRENT period, with every fallback the school
       actually has (academic_periods → lookups → CRUD → typed-in default)
     · one way to say "I refuse to write without a period", so no push can
       ever again write term='' into the report card

   It is deliberately dependency-free and safe to load on every page: if
   the database is not configured, every method degrades to a local answer
   instead of throwing.
   ==================================================================== */
(function (global) {
  'use strict';

  /* ---------- text normalisers ------------------------------------- */
  /* "First Term", "first  term", "FIRST-TERM", "1st Term" -> "firstterm" */
  const ORDINAL = { '1': 'first', '2': 'second', '3': 'third', '4': 'fourth' };

  function norm(v) {
    let s = String(v == null ? '' : v).trim().toLowerCase();
    if (!s) return '';
    s = s.replace(/&/g, 'and');
    /* 1st/2nd/3rd -> word, so "1st Term" and "First Term" agree */
    s = s.replace(/^(\d)(st|nd|rd|th)\b/, function (m, d) { return ORDINAL[d] || d; });
    s = s.replace(/\bterm\b/g, 'term');
    /* session separators: 2026/2027 == 2026-2027 == 2026 2027 == 2026_2027 */
    s = s.replace(/[/\\\-_.]/g, ' ');
    s = s.replace(/[^a-z0-9]+/g, '');
    return s;
  }

  /* class comparison that ignores spacing, dashes and arm punctuation:
     "JSS 3" == "jss3" == "J.S.S 3" == "JSS-3"; but "JSS 3" != "JSS 3A" */
  function classNorm(v) { return norm(v); }

  function same(a, b) {
    const x = norm(a), y = norm(b);
    if (!x || !y) return false;
    return x === y;
  }
  function classEq(a, b) { return same(a, b); }

  /* A session often arrives as "2026/2027" while a row holds "2026-2027";
     term as "First Term" while a row holds "1st term". Both are covered. */
  function periodEq(row, ctx) {
    if (!row) return false;
    const t = ctx && ctx.term, s = ctx && ctx.session;
    const termOk = !t || same(row.term, t);
    const sessOk = !s || same(row.session, s);
    return termOk && sessOk;
  }
  /* ==================================================================
     ROUND 104 — A HEADING WITH NO PERIOD IS NOT A HEADING FOR ANOTHER TERM.
     ------------------------------------------------------------------
     "Marks per column: 0 / 18 (0%)" on a screen that also said "21,586 cells
     already held a mark" is only possible when the marks are there and the HEADINGS
     are not being counted. periodEq() compared the heading's own term/session with the
     screen's, so a heading whose `term` is blank — made before periods existed, made by
     a push, or made by a repair that did not stamp one — failed every comparison and
     took its marks out of every total. It is not "another term": it is unrecorded, and
     the only honest reading is that it belongs to the period being looked at, which is
     the rule the report card already uses (the column decides the period).
     A heading that names a DIFFERENT term is still excluded — that is real.
     ================================================================== */
  function colPeriodEq(col, ctx) {
    if (!col) return false;
    const t = ctx && ctx.term, s = ctx && ctx.session;
    const ct = String(col.term == null ? '' : col.term).trim();
    const cs = String(col.session == null ? '' : col.session).trim();
    const termOk = !t || !ct || same(ct, t);
    const sessOk = !s || !cs || same(cs, s);
    return termOk && sessOk;
  }
  /* exact → same → same-term-only (used only where a fallback is honest) */
  function score(row, ctx) {
    if (!row) return 0;
    const t = ctx && ctx.term, s = ctx && ctx.session;
    let n = 0;
    if (t && same(row.term, t)) n += 2; else if (t) return 0;
    if (s && same(row.session, s)) n += 2; else if (s) return 0;
    return n || 1;
  }

  /* ---------- the pattern that recognises a report-card period ----- */
  const TERM_WORDS = /^(first|second|third|1st|2nd|3rd)\s*term$/i;

  function cleanTerm(v) {
    const s = String(v == null ? '' : v).trim();
    if (!s) return '';
    if (TERM_WORDS.test(s)) {
      const w = s.match(TERM_WORDS)[1].toLowerCase();
      const word = { '1st': 'First', '2nd': 'Second', '3rd': 'Third' }[w] || (w.charAt(0).toUpperCase() + w.slice(1));
      return word + ' Term';
    }
    return s;
  }
  /* =====================================================================
     ROUND 103 (audit 2) — A TERM IS NOT A HEADING.
     ------------------------------------------------------------------
     "the field (Term) should only contain terms but not something like Assignment and
     Attendance." The dropdowns were filled with every value the school's rows happen to
     hold in a `term` column — and the assignment/CBT screens write their PURPOSE into
     that column ("Assignment", "Attendance", "Midterm", "Test 1"). So the Term box
     offered headings, and choosing one asked for a period that exists nowhere: the
     report card came back empty and the audits said the period had no data.
     A value is now only offered as a term when it IS one — "First/Second/Third Term",
     "1st/2nd/3rd Term", "Term 1/2/3" — or when it came from the school's own period
     records. A session must look like a school year. Nothing else is invented, and a
     value already chosen is never removed from under the person using the page.
     ===================================================================== */
  const TERM_SHAPE = /^(?:(?:first|second|third|fourth|1st|2nd|3rd|4th)\s*term|term\s*[1-4])$/i;
  const SESSION_SHAPE = /^\d{4}\s*[/\\\-_. ]\s*\d{4}$/;
  const NOT_A_PERIOD = /^(assignment|assignments|attendance|test|tests|exam|exams|examination|midterm|mid\s*term|quiz|quizzes|project|projects|homework|classwork|practical|ca|c\.a|c\.a\.|continuous\s*assessment|note|notes|remark|remarks|other|none|n\/a|-+)$/i;
  function isTermish(v) {
    const s = String(v == null ? '' : v).trim();
    if (!s || NOT_A_PERIOD.test(s)) return false;
    if (TERM_SHAPE.test(s)) return true;
    /* "First Term 2026/2027" and the school's own naming are allowed, but only when the
       word TERM is in it — that is the one thing a heading never has. */
    return /\bterm\b/i.test(s) && s.length <= 40;
  }
  function isSessionish(v) {
    const s = String(v == null ? '' : v).trim();
    if (!s || NOT_A_PERIOD.test(s)) return false;
    return SESSION_SHAPE.test(s) || /^\d{4}$/.test(s);
  }
  function periodish(kind, v) { return kind === 'session' ? isSessionish(v) : isTermish(v); }

  function cleanSession(v) {
    let s = String(v == null ? '' : v).trim().replace(/[–—]/g, '-');
    if (!s) return '';
    /* 2026-2027 / 2026 2027 / 2026_2027 -> 2026/2027 (the form the school types) */
    if (/^\d{4}\s*[/\\\-_ ]\s*\d{4}$/.test(s)) {
      const p = s.split(/[^0-9]+/).filter(Boolean);
      if (p.length === 2) return p[0] + '/' + p[1];
    }
    return s;
  }

  /* ---------- finding the current period -------------------------- */
  /* Ordered fallbacks, each one a real source a school has. `notices`
     records which sources were empty so the caller can show the truth
     instead of an empty dropdown. */
  async function resolve(db, opts) {
    const o = opts || {};
    const sb = db || global.sb || null;
    const out = { term: '', session: '', source: '', notices: [], start: '', end: '' };
    const take = (term, session, source) => {
      if (!out.term && term) { out.term = cleanTerm(term); out.source = out.source || source; }
      if (!out.session && session) { out.session = cleanSession(session); out.source = out.source || source; }
    };

    /* 1. the school's own current period row */
    if (sb) {
      try {
        const r = await sb.from('academic_periods').select('*').eq('is_current', true).limit(1);
        const row = (r.data || [])[0];
        if (row) { take(row.term, row.session, 'academic_periods'); out.start = row.starts_on || ''; out.end = row.ends_on || ''; }
      } catch (_) { out.notices.push('academic_periods could not be read'); }
      /* 2. any period row at all — the newest one the school entered */
      if (!out.term || !out.session) {
        try {
          const r2 = await sb.from('academic_periods').select('*').order('created_at', { ascending: false }).limit(1);
          const row2 = (r2.data || [])[0];
          if (row2) take(row2.term, row2.session, 'academic_periods (latest)');
        } catch (_) {}
      }
      /* 3. the lookups table, which many schools fill and never touch again */
      if (!out.term || !out.session) {
        try {
          const lk = await sb.from('lookups').select('kind,value').in('kind', ['term', 'session']).limit(200);
          (lk.data || []).forEach(x => {
            if (x.kind === 'term') take(x.value, '', 'lookups');
            else take('', x.value, 'lookups');
          });
        } catch (_) {}
      }
      /* 4. a column the school already created for this term — it is a period
             the school has definitely used */
      if (!out.term || !out.session) {
        try {
          const ac = await sb.from('assessment_columns').select('term,session').order('created_at', { ascending: false }).limit(1);
          const row3 = (ac.data || [])[0];
          if (row3) take(row3.term, row3.session, 'an existing report column');
        } catch (_) {}
      }
    }
    /* 5. what the page already knows (CRUD.currentPeriod caches the school's
          choice; the caller may pass it in) */
    if (!out.term || !out.session) {
      const local = o.period || (global.CRUD && typeof CRUD.currentPeriod === 'function'
        ? safePeriod(global.CRUD.currentPeriod()) : null)
        || readLocalPeriod();
      if (local) take(local.term, local.session, 'this device');
    }
    /* 6. the calendar term the school set on the report-card page */
    if (!out.term || !out.session) {
      try {
        const st = (global.SCHOOL) || {};
        take(st.current_term || st.term, st.current_session || st.session, 'school settings');
      } catch (_) {}
    }
    out.complete = !!(out.term && out.session);
    if (!out.complete) {
      out.notices.push('No current term/session is recorded anywhere yet. Set it in Settings → Academic periods.');
    }
    return out;
  }

  function safePeriod(p) {
    try {
      if (!p) return null;
      if (typeof p.then === 'function') return null;      /* async: not usable synchronously */
      return { term: p.term || p.current_term || '', session: p.session || p.current_session || '' };
    } catch (_) { return null; }
  }
  function readLocalPeriod() {
    try {
      const raw = global.localStorage && localStorage.getItem('sc-current-period');
      if (!raw) return null;
      const p = JSON.parse(raw);
      return p && (p.term || p.session) ? p : null;
    } catch (_) { return null; }
  }
  function remember(term, session) {
    try {
      if (global.localStorage) localStorage.setItem('sc-current-period', JSON.stringify({ term: cleanTerm(term), session: cleanSession(session), at: Date.now() }));
    } catch (_) {}
  }

  /* ---------- refusing to write a period-less row ------------------ */
  /* A push that cannot name its period must stop and say so. Writing
     term='' is what makes a later report card silently blank, so this is a
     hard stop with the reason in words a bursar can act on. */
  function requirePeriod(ctx) {
    const term = cleanTerm(ctx && ctx.term), session = cleanSession(ctx && ctx.session);
    const missing = [];
    if (!term) missing.push('term');
    if (!session) missing.push('session');
    if (missing.length) {
      const e = new Error('Choose the ' + missing.join(' and ') + ' before pushing. '
        + 'A score written without a period can never appear on a report card, so nothing was written.');
      e.code = 'NO_PERIOD';
      return { ok: false, error: e, term: term, session: session };
    }
    return { ok: true, term: term, session: session };
  }

  /* ---------- why did my column not load? ------------------------- */
  /* Given the rows the database returned and the context the page is
     printing, produce a sentence that explains a mismatch instead of
     leaving the user with an empty report. */
  function diagnose(rows, ctx) {
    const list = rows || [];
    if (!list.length) return { ok: false, message: 'No rows at all for this class.' };
    const termHits = list.filter(r => same(r.term, ctx.term)).length;
    const sessHits = list.filter(r => same(r.session, ctx.session)).length;
    const both = list.filter(r => periodEq(r, ctx)).length;
    if (both) return { ok: true, message: '', counts: { both: both, termHits: termHits, sessHits: sessHits, total: list.length } };
    const terms = [...new Set(list.map(r => String(r.term || '(blank)').trim()))].slice(0, 4);
    const sessions = [...new Set(list.map(r => String(r.session || '(blank)').trim()))].slice(0, 4);
    return {
      ok: false,
      counts: { both: 0, termHits: termHits, sessHits: sessHits, total: list.length },
      message: 'Rows exist but for a different period. This page is showing '
        + (ctx.term || '(no term)') + ' · ' + (ctx.session || '(no session)')
        + '; the saved rows say ' + terms.join(' / ') + ' · ' + sessions.join(' / ') + '.'
    };
  }

  /* ---------- which school days have NO register at all? ----------- */
  /* Item 6 asked for this by name: staff could not tell whether the term's
     attendance was complete, so an 18-of-20 figure and a 18-of-58 figure looked
     identical on the report card. This counts the working days in the period and
     the days a register actually exists for the class. */
  function isoDay(d) {
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function dayList(startIso, endIso, opts) {
    const o = opts || {};
    const out = [];
    if (!startIso || !endIso) return out;
    const a = new Date(startIso + 'T00:00:00'), b = new Date(endIso + 'T00:00:00');
    if (isNaN(a) || isNaN(b) || b < a) return out;
    const holidays = new Set((o.holidays || []).map(String));
    const workDays = o.workDays || [1, 2, 3, 4, 5];     /* Mon–Fri */
    for (let d = new Date(a); d <= b; d.setDate(d.getDate() + 1)) {
      const iso = isoDay(d);
      if (holidays.has(iso)) continue;
      if (!workDays.includes(d.getDay())) continue;
      out.push(iso);
    }
    return out;
  }
  async function coverage(opts) {
    const db = (opts && opts.sb) || global.sb || null;
    const out = { start: '', end: '', schoolDays: [], takenDays: [], missingDays: [], perStudent: {}, ok: false, message: '' };
    if (!db) { out.message = 'Database not configured.'; return out; }
    const ctx = { term: (opts && opts.term) || '', session: (opts && opts.session) || '' };
    /* the period's own dates, wherever the school recorded them */
    let periods = [];
    try { const r = await db.from('academic_periods').select('term,session,starts_on,ends_on').limit(200); periods = r.data || []; } catch (_) {}
    let period = periods.find(x => periodEq(x, ctx));
    if (!period && periods.length) period = periods[0];
    const start = (opts && opts.start) || (period && period.starts_on) || '';
    const end = (opts && opts.end) || (period && period.ends_on) || isoDay(new Date());
    out.start = start || ''; out.end = end || '';
    out.schoolDays = dayList(start, end, { holidays: (global.SCHOOL && SCHOOL.holidays) || [] });
    /* registers actually saved for this class */
    try {
      let q = db.from('attendance').select('date,student_id,status').limit(20000);
      if (opts && opts.class) q = q.eq('class', opts.class);
      const r = await q;
      const rows = r.data || [];
      const days = new Set();
      rows.forEach(row => {
        if (start && row.date < start) return;
        if (end && row.date > end) return;
        days.add(String(row.date).slice(0, 10));
        if (row.student_id) {
          out.perStudent[row.student_id] = out.perStudent[row.student_id] || { present: 0, total: 0 };
          out.perStudent[row.student_id].total++;
          if (['present', 'late'].indexOf(String(row.status || '').toLowerCase()) >= 0) out.perStudent[row.student_id].present++;
        }
      });
      out.takenDays = [...days].sort();
      out.missingDays = out.schoolDays.filter(d => !days.has(d));
      out.ok = true;
    } catch (e) { out.message = String(e.message || e); }
    return out;
  }

  const API = {
    dayList: dayList, isoDay: isoDay, coverage: coverage,
    /* ROUND 103 (audit 2) — one definition of "is this a period?", exported, so the
       report-card page's own dropdowns agree with every other page instead of each
       building its own list from whatever the rows held. */
    isTerm: isTermish, isSession: isSessionish, isPeriod: periodish, colPeriodEq: colPeriodEq,
    cleanTerm: cleanTerm, cleanSession: cleanSession,
    /* ------------------------------------------------------------------
       round 70 (user rule: the term and the session are CHOSEN, never typed).
       Any <select data-period-select="term|session"> on any page is filled from
       the school's own rows — academic_periods first, then whatever the data
       already contains — and an existing value is preserved. Nothing is invented.
       ------------------------------------------------------------------ */
    async fillSelect(el, kind, opts) {
      opts = opts || {};
      if (!el) return [];
      var db = global.sb || null;
      var keep = String(el.value || '').trim();
      var list = [];
      var add = function (v, trusted) {
        v = String(v == null ? '' : v).trim();
        if (!v || v === 'null') return;
        /* from the school's own period table, or shaped like a period — never a heading */
        if (!trusted && !periodish(kind === 'session' ? 'session' : 'term', v)) return;
        if (list.map(function (x) { return x.toLowerCase(); }).indexOf(v.toLowerCase()) < 0) list.push(v);
      };
      try {
        if (db) {
          var rows = [];
          try {
            var r = await db.from('academic_periods').select('id,term,session,is_current').limit(200);
            rows = (r && r.data) || [];
          } catch (_) {
            try { var r2 = await db.from('academic_periods').select('term,session,is_current').limit(200); rows = (r2 && r2.data) || []; } catch (_2) { }
          }
          rows.forEach(function (x) { add(kind === 'term' ? (x.term || x.name) : (x.session || x.name), true); });
          if (!list.length) {
            var col = kind === 'term' ? 'term' : 'session';
            try {
              var r3 = await db.from('assessment_columns').select(col).order('id',{ascending:true}).limit(500);
              ((r3 && r3.data) || []).forEach(function (x) { add(x[col]); });
            } catch (_3) { }
          }
          if (kind === 'term') { try { var r4 = await db.from('report_scores').select('term').limit(500); ((r4 && r4.data) || []).forEach(function (x) { add(x.term); }); } catch (_4) { } }
        }
      } catch (_) { }
      if (keep && list.indexOf(keep) < 0) list.unshift(keep);      /* never lose what was chosen */
      /* ROUND 103 (audit 2) — the value already in the box may itself be a heading
         ("Assignment") because it was chosen before this fix. It stays selectable so the
         page does not silently change what the operator is looking at, but the options
         underneath it are periods only. */
      if (!list.length) {
        if (kind === 'term') list = ['First Term', 'Second Term', 'Third Term'];
        else { try { var cur = await this.resolve(db); if (cur && cur.session) list = [cur.session]; } catch (_5) { } }
      }
      var blank = opts.blank === false ? '' : '<option value="">— ' + (kind === 'term' ? 'all terms' : 'all sessions') + ' —</option>';
      el.innerHTML = blank + list.map(function (v) {
        return '<option value="' + String(v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }) + '"' + (v === keep ? ' selected' : '') + '>' + String(v).replace(/[<>]/g, '') + '</option>';
      }).join('');
      return list;
    },

    async autoFillPeriodSelects(rootEl) {
      var scope = rootEl || (typeof document !== 'undefined' ? document : null);
      if (!scope || !scope.querySelectorAll) return 0;
      var nodes = scope.querySelectorAll('select[data-period-select]');
      var n = 0;
      for (var i = 0; i < nodes.length; i++) {
        var kind = String(nodes[i].getAttribute('data-period-select') || 'term').toLowerCase();
        try { await this.fillSelect(nodes[i], kind === 'session' ? 'session' : 'term'); n++; } catch (_) { }
      }
      return n;
    },

    norm: norm, classNorm: classNorm, same: same, classEq: classEq,
    periodEq: periodEq, score: score, cleanTerm: cleanTerm, cleanSession: cleanSession,
    resolve: resolve, remember: remember, requirePeriod: requirePeriod, diagnose: diagnose
  };
  global.SCTerm = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;

  /* round 70 — fill every period drop-down the moment the page is ready */
  try {
    if (typeof document !== 'undefined') {
      var _boot = function () { try { SCTerm.autoFillPeriodSelects && SCTerm.autoFillPeriodSelects(); } catch (_) { } };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', _boot);
      else setTimeout(_boot, 0);
      window.addEventListener('load', _boot);
    }
  } catch (_) { }
})(typeof window !== 'undefined' ? window : globalThis);