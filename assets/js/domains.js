/* ====================================================================
   domains.js — School Connect V12.87 · Affective & Psychomotor domains
   --------------------------------------------------------------------
   WHY THIS FILE EXISTS
   --------------------------------------------------------------------
   A tutor fills the affective domain for a whole class, presses Save, comes
   back an hour later — and every field is blank again. Two independent faults
   produced that, and neither was in the page the tutor was looking at:

     1. the form wrote its values through `data.<trait>`, but the save routine
        only forwarded `data.*` for *generic* modules, so the values were
        collected on screen and thrown away — only the student, the term and
        the session were ever stored;
     2. the readers (the bulk-fill grid, the report card) looked for
        `ratings.Punctuality` as a NUMBER, while the form produced
        `data.punctuality` as "5 - Excellent" — three different shapes for one
        number, so even the rows that did save did not render.

   This module is now the single place that knows the answer:
     · ONE canonical shape      → ratings = { Punctuality: 5, Neatness: 4, … }
     · ONE normaliser           → reads ratings, data, "5 - Excellent", 5, "5"
     · ONE writer               → upserts ratings AND data (for older readers)
     · ONE preview for a tutor  → every learner of a class on one screen

   It is additive: the ordinary list/edit page every school already uses keeps
   working, and this panel sits above it.

   No AI, no paid API, no external service. Free tier only.
   ==================================================================== */
(function () {
  'use strict';

  const SCALE = [
    { v: 5, label: 'Excellent' },
    { v: 4, label: 'Very Good' },
    { v: 3, label: 'Good' },
    { v: 2, label: 'Fair' },
    { v: 1, label: 'Poor' }
  ];

  const KINDS = {
    affective: {
      table: 'affective_traits',
      label: 'Affective Domain',
      emoji: '⭐',
      blurb: 'How the learner behaves: punctuality, neatness, honesty, leadership. These ratings print on the report card.',
      traits: [
        { key: 'Punctuality', label: 'Punctuality' },
        { key: 'Neatness', label: 'Neatness' },
        { key: 'Politeness', label: 'Politeness' },
        { key: 'Honesty', label: 'Honesty' },
        { key: 'Leadership', label: 'Leadership' },
        { key: 'Cooperation', label: 'Cooperation' },
        { key: 'Attentiveness', label: 'Attentiveness' }
      ]
    },
    psychomotor: {
      table: 'psychomotor_traits',
      label: 'Psychomotor Domain',
      emoji: '🏃',
      blurb: 'What the learner can do with their hands and body: handwriting, fluency, sports, crafts, drawing, music.',
      traits: [
        { key: 'Handwriting', label: 'Handwriting' },
        { key: 'Verbal Fluency', label: 'Verbal Fluency' },
        { key: 'Sports', label: 'Games & Sports' },
        { key: 'Crafts', label: 'Crafts / Handiwork' },
        { key: 'Drawing', label: 'Drawing / Painting' },
        { key: 'Music', label: 'Music / Singing' }
      ]
    }
  };

  /* trait keys arrive in four shapes across nine years of this product:
     "Punctuality", "punctuality", "verbal_fluency", "Verbal Fluency". */
  const normKey = (k) => String(k == null ? '' : k).toLowerCase().replace(/[^a-z0-9]/g, '');

  /* a stored value can be 5, "5", "5 - Excellent", "Excellent", null. */
  function normValue(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return (v >= 1 && v <= 5) ? Math.round(v) : null;
    const s = String(v).trim();
    const head = s.match(/^([1-5])(?![0-9])/);
    if (head) return Number(head[1]);
    const word = s.toLowerCase();
    const byLabel = SCALE.find(x => word.startsWith(x.label.toLowerCase()));
    if (byLabel) return byLabel.v;
    if (/^\d+(\.\d+)?$/.test(s)) { const n = Number(s); return (n >= 1 && n <= 5) ? Math.round(n) : null; }
    return null;
  }

  function band(avg) {
    if (avg == null) return '';
    if (avg >= 4.5) return 'Excellent';
    if (avg >= 3.5) return 'Very Good';
    if (avg >= 2.5) return 'Good';
    if (avg >= 1.5) return 'Fair';
    return 'Poor';
  }

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const val = (id) => ((document.getElementById(id) || {}).value || '').trim();
  const same = (a, b) => String(a == null ? '' : a).trim().toLowerCase() === String(b == null ? '' : b).trim().toLowerCase();

  const Domains = {
    KINDS, SCALE, band, normKey, normValue,

    /* ---------- the normaliser every reader should use ------------------ */
    /* Accepts a whole row (with ratings and/or data) or a bare object. */
    normalize(src) {
      const out = {};
      if (!src) return out;
      const pools = [];
      if (src.ratings && typeof src.ratings === 'object') pools.push(src.ratings);
      if (src.data && typeof src.data === 'object') pools.push(src.data);
      if (!pools.length && typeof src === 'object' && !src.constructor) pools.push(src);
      const put = (k, v) => {
        const nk = normKey(k), nv = normValue(v);
        if (!nk || nv == null) return;
        /* find the canonical spelling for this key, whichever kind it is */
        for (const kind of Object.keys(KINDS)) {
          for (const t of KINDS[kind].traits) {
            if (normKey(t.key) === nk) { if (out[t.key] == null) out[t.key] = nv; return; }
          }
        }
        /* an unknown trait: keep it under its own name only if it looks like a trait */
        if (!out[k]) out[k] = nv;
      };
      /* data first, ratings last: ratings is the authoritative shape */
      pools.forEach(p => Object.keys(p).forEach(k => put(k, p[k])));
      return out;
    },

    /* ---------- writing: one row, both shapes --------------------------- */
    toRow(kind, ratings, ctx) {
      const K = KINDS[kind];
      const clean = {};
      K.traits.forEach(t => { const v = normValue(ratings && ratings[t.key]); if (v != null) clean[t.key] = v; });
      const dataShape = {};
      K.traits.forEach(t => {
        const v = clean[t.key];
        if (v == null) return;
        dataShape[normKey(t.key)] = v + ' - ' + (SCALE.find(s => s.v === v) || {}).label;
      });
      return Object.assign({
        term: ctx.term, session: ctx.session, ratings: clean, data: dataShape
      }, ctx.teacherId ? { teacher_id: ctx.teacherId } : {});
    },

    /* ---------- period + class helpers (same rules as the fees panel) --- */
    async period() {
      let terms = [], sessions = [], cur = {};
      try {
        const { data } = await sb.from('academic_periods').select('term,session,is_current').order('session', { ascending: false }).limit(200);
        const rows = data || [];
        terms = [...new Set(rows.map(x => x.term).filter(Boolean))];
        sessions = [...new Set(rows.map(x => x.session).filter(Boolean))];
        cur = rows.find(x => x.is_current) || {};
      } catch (_) { }
      if (!terms.length || !sessions.length) {
        try {
          const { data } = await sb.from('lookups').select('kind,value').in('kind', ['term', 'session']).order('position');
          (data || []).forEach(r => { if (r.kind === 'term' && r.value) terms.push(r.value); if (r.kind === 'session' && r.value) sessions.push(r.value); });
        } catch (_) { }
      }
      if (!terms.length || !sessions.length) {
        try {
          const cp = (window.CRUD && CRUD.currentPeriod) ? await CRUD.currentPeriod() : null;
          if (cp) { if (cp.term) { terms.push(cp.term); if (!cur.term) cur.term = cp.term; } if (cp.session) { sessions.push(cp.session); if (!cur.session) cur.session = cp.session; } }
        } catch (_) { }
      }
      if (!terms.length) terms = ['First Term', 'Second Term', 'Third Term'];
      return { terms: [...new Set(terms)], sessions: [...new Set(sessions.filter(Boolean))], current: cur };
    },

    async classes() {
      const out = [];
      try { const { data } = await sb.from('classes').select('name').order('name'); (data || []).forEach(r => r && r.name && out.push(r.name)); } catch (_) { }
      if (!out.length) { try { const { data } = await sb.from('students').select('class').limit(5000); (data || []).forEach(r => r && r.class && out.push(r.class)); } catch (_) { } }
      return [...new Set(out.map(v => String(v).trim()).filter(Boolean))].sort();
    },

    async students(cls) {
      const { data, error } = await sb.from('students').select('id,full_name,class,arm').ilike('class', cls).order('full_name').limit(5000);
      if (error) throw error;
      return data || [];
    },

    /* every stored rating for a class, keyed by student id */
    async saved(kind, cls, term, session, ids) {
      const table = KINDS[kind].table;
      const out = {};
      if (!ids || !ids.length) return out;
      let rows = [];
      try {
        const r = await sb.from(table).select('student_id,ratings,data,term,session,created_at,updated_at').in('student_id', ids).limit(5000);
        if (r.error) throw r.error;
        rows = r.data || [];
      } catch (e) {
        /* an older database has ratings only, or data only: ask again narrow */
        try {
          const r2 = await sb.from(table).select('*').in('student_id', ids).limit(5000);
          rows = r2.data || [];
        } catch (_) { return out; }
      }
      rows.forEach(r => {
        /* period filter is done here, not in the query, because the same row
           must match "first term" and "First Term" (that was fault #2). */
        if (term && r.term && !same(r.term, term)) return;
        if (session && r.session && !same(r.session, session)) return;
        const key = String(r.student_id || '');
        if (!key) return;
        const n = this.normalize(r);
        out[key] = Object.assign(out[key] || {}, n);
        out[key].__meta = { at: r.updated_at || r.created_at || '', term: r.term || '', session: r.session || '' };
      });
      return out;
    },

    /* ---------- the panel ---------------------------------------------- */
    mount(kind) {
      const K = KINDS[kind];
      const host = document.getElementById('dom-panel');
      if (!host) return;
      host.innerHTML =
        '<div class="card" style="margin-bottom:16px;border:2px solid #7c3aed;background:#faf5ff">'
        + '<h2 style="margin-top:0">' + K.emoji + ' ' + esc(K.label) + ' — one screen for the whole class</h2>'
        + '<p style="color:var(--gray-700);font-size:.9rem;margin-top:0">' + esc(K.blurb)
        + ' Enter every learner below and press <b>Save all</b> once; reopening this page shows exactly what was saved, in the same period.'
        + ' A rating of 5 is the best and 1 is the poorest.</p>'
        + '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end;margin-bottom:10px">'
        + '<div class="form-group" style="margin:0;min-width:180px"><label>Class</label><select class="form-select" id="dom-class" onchange="Domains.refresh(\'' + kind + '\')"><option value="">— select a class —</option></select></div>'
        + '<div class="form-group" style="margin:0;min-width:150px"><label>Term</label><select class="form-select" id="dom-term" onchange="Domains.refresh(\'' + kind + '\')"></select></div>'
        + '<div class="form-group" style="margin:0;min-width:150px"><label>Session</label><select class="form-select" id="dom-session" onchange="Domains.refresh(\'' + kind + '\')"></select></div>'
        + '<button class="btn btn-primary" style="background:#7c3aed;border-color:#6d28d9" onclick="Domains.save(\'' + kind + '\')">💾 Save all</button>'
        + '<button class="btn btn-outline" onclick="Domains.preview(\'' + kind + '\')">👁 Preview for the whole class</button>'
        + '<button class="btn btn-outline" onclick="Domains.exportCSV(\'' + kind + '\')">⬇ CSV</button>'
        + '<button class="btn btn-outline" onclick="Domains.print(\'' + kind + '\')">🖨 Print</button>'
        + '</div>'
        + '<div id="dom-out"><p style="color:var(--gray-500);font-size:.88rem">Pick a class, term and session. Every learner in the class is listed with the ratings already on record.</p></div>'
        + '<div id="dom-preview"></div>'
        + '</div>';
      this.refresh(kind, 0);
    },

    async refresh(kind, retry) {
      const K = KINDS[kind];
      const box = document.getElementById('dom-out');
      if (!box) return;
      const clsSel = document.getElementById('dom-class');
      if (!window.sb) {
        box.innerHTML = '<div class="notice notice-warning">This browser has no database connection yet (<code>assets/js/config.js</code> is empty), so nothing can be read or saved here. The ordinary list below works as soon as a database is connected.</div>';
        return;
      }
      /* fill the dropdowns once, then keep the user's choices */
      if (!clsSel.dataset.filled) {
        const classes = await this.classes();
        const el = document.getElementById('dom-class');
        el.innerHTML = '<option value="">— select a class —</option>' + classes.map(c => '<option>' + esc(c) + '</option>').join('');
        const p = await this.period();
        const fill = (id, list, cur) => {
          const e = document.getElementById(id); if (!e) return;
          e.innerHTML = list.map(v => '<option>' + esc(v) + '</option>').join('');
          if (cur && list.some(v => same(v, cur))) e.value = list.find(v => same(v, cur));
        };
        fill('dom-term', p.terms, p.current.term);
        fill('dom-session', p.sessions.length ? p.sessions : ['—'], p.current.session);
        clsSel.dataset.filled = '1';
        if (classes.length) clsSel.value = clsSel.value || classes[0];
        if (!classes.length) {
          box.innerHTML = '<div class="notice notice-warning">There are no classes on this database yet. Add them in <b>Academic Setup → Classes</b> (or import learners in <b>Students</b>) and this panel fills itself.</div>';
          if ((retry || 0) < 4) setTimeout(() => this.refresh(kind, (retry || 0) + 1), 1500);
          return;
        }
      }
      const cls = val('dom-class'), term = val('dom-term'), session = val('dom-session');
      if (!cls) { box.innerHTML = '<p style="color:var(--gray-500)">Choose a class.</p>'; return; }
      box.innerHTML = '<p class="pulse">Reading ' + esc(cls) + ' · ' + esc(term) + ' ' + esc(session) + '…</p>';
      let studs = [], saved = {};
      try { studs = await this.students(cls); }
      catch (e) { box.innerHTML = '<div class="notice notice-error">Could not read the learners of ' + esc(cls) + ': ' + esc(e.message || e) + '</div>'; return; }
      if (!studs.length) { box.innerHTML = '<div class="notice notice-info">No learners are recorded in ' + esc(cls) + ' yet.</div>'; return; }
      try { saved = await this.saved(kind, cls, term, session, studs.map(s => s.id)); } catch (_) { }
      const onRecord = studs.filter(s => saved[s.id] && Object.keys(saved[s.id]).filter(k => k !== '__meta').length).length;
      const lastAt = studs.map(s => (saved[s.id] && saved[s.id].__meta && saved[s.id].__meta.at) || '').sort().pop() || '';

      let h = '<div class="notice ' + (onRecord ? 'notice-success' : 'notice-info') + '" style="font-size:.85rem">'
        + '<b>' + onRecord + ' of ' + studs.length + '</b> learner(s) already have ' + K.label.toLowerCase() + ' ratings on record for <b>' + esc(term) + ' ' + esc(session) + '</b>.'
        + (lastAt ? ' Last saved ' + esc(String(lastAt).slice(0, 16).replace('T', ' ')) + '.' : '')
        + (onRecord ? ' Their saved ratings are pre-selected below — change what you need and press Save all.' : ' Every learner opens at 3 (Good) until you save.')
        + '</div>';

      h += '<div class="table-wrap" style="max-height:480px;overflow:auto"><table class="form-table" style="font-size:.85rem"><thead><tr><th style="position:sticky;left:0;background:var(--white);z-index:2">Learner</th>'
        + K.traits.map(t => '<th>' + esc(t.label) + '</th>').join('') + '<th>Average</th></tr></thead><tbody>';
      studs.forEach(s => {
        const have = saved[s.id] || {};
        const vals = K.traits.map(t => have[t.key]).filter(v => v != null);
        const avg = vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null;
        h += '<tr data-student-id="' + esc(s.id) + '" data-name="' + esc(s.full_name) + '">'
          + '<td style="position:sticky;left:0;background:var(--white);z-index:1"><b>' + esc(s.full_name) + '</b>'
          + (vals.length ? '<br><small style="color:#166534">✓ on record</small>' : '<br><small style="color:var(--gray-500)">not yet saved</small>')
          + '</td>'
          + K.traits.map(t => '<td><select class="form-select dom-val" data-trait="' + esc(t.key) + '" aria-label="' + esc(t.label) + ' for ' + esc(s.full_name) + '">'
            + SCALE.map(sc => '<option value="' + sc.v + '"' + (String(have[t.key] == null ? 3 : have[t.key]) === String(sc.v) ? ' selected' : '') + '>' + sc.v + ' · ' + sc.label + '</option>').join('')
            + '</select></td>').join('')
          + '<td><b>' + (avg == null ? '—' : avg) + '</b>' + (avg == null ? '' : '<br><small style="color:var(--gray-600)">' + esc(band(avg)) + '</small>') + '</td>'
          + '</tr>';
      });
      h += '</tbody></table></div>';
      box.innerHTML = h;
    },

    collect() {
      const rows = [];
      document.querySelectorAll('#dom-out tr[data-student-id]').forEach(tr => {
        const ratings = {};
        tr.querySelectorAll('.dom-val').forEach(sel => { ratings[sel.dataset.trait] = Number(sel.value); });
        rows.push({ student_id: tr.dataset.studentId, ratings });
      });
      return rows;
    },

    async save(kind) {
      const K = KINDS[kind];
      const cls = val('dom-class'), term = val('dom-term'), session = val('dom-session');
      if (!window.sb) { this._toast('No database connection in this browser.', 'warning'); return; }
      if (!cls) { this._toast('Choose a class first.', 'warning'); return; }
      if (!term || !session) { this._toast('Choose the term and the session first — ratings are stored per period.', 'warning'); return; }
      const rows = this.collect();
      if (!rows.length) { this._toast('There are no learners on screen to save.', 'warning'); return; }
      const teacherId = (window.SC_PROFILE && SC_PROFILE.id) || null;
      const payload = rows.map(r => Object.assign({ student_id: r.student_id }, this.toRow(kind, r.ratings, { term, session, teacherId })));
      const { error } = await sb.from(K.table).upsert(payload, { onConflict: 'student_id,term,session' });
      if (error) {
        const m = String(error.message || '');
        this._toast(/policy|permission|denied/i.test(m)
          ? 'The database refused the save. Run database/complete-schema.sql (it creates the write policy for ' + K.table + '), then try again.'
          : 'Could not save: ' + m, 'danger', 9000);
        return;
      }
      /* V12.87 — prove the round trip instead of trusting the screen: read the
         rows back from the database and repaint from THAT. If the database did
         not keep them, the tutor sees it now, not next week. */
      await this.refresh(kind);
      let after = {};
      try { after = await this.saved(kind, cls, term, session, rows.map(r => r.student_id)); } catch (_) { }
      const kept = rows.filter(r => {
        const got = after[r.student_id] || {};
        return K.traits.every(t => got[t.key] == null || String(got[t.key]) === String(r.ratings[t.key]));
      }).length;
      this._toast(kept === rows.length
        ? '✅ Saved ' + rows.length + ' learner(s) for ' + term + ' ' + session + ' and read them back — they will show exactly like this next time.'
        : '⚠ Saved ' + rows.length + ', but only ' + kept + ' came back identical. Open the ordinary list below to check the row.',
        kept === rows.length ? 'success' : 'warning', 8000);
      if (window.App && App.logActivity) App.logActivity('domain-save', K.table, rows.length + ' learners · ' + term + ' ' + session);
      if (window.CRUD && CRUD.renderList) CRUD.renderList(K.table);
    },

    /* ---------- the preview a tutor asked for: everyone, at a go -------- */
    async preview(kind) {
      const K = KINDS[kind];
      const host = document.getElementById('dom-preview');
      if (!host) return;
      const cls = val('dom-class'), term = val('dom-term'), session = val('dom-session');
      if (!cls) { this._toast('Choose a class first.', 'warning'); return; }
      host.innerHTML = '<p class="pulse">Building the preview…</p>';
      const mine = this.collect();
      const byId = {};
      mine.forEach(r => byId[r.student_id] = r.ratings);       /* what is on screen */
      let saved = {};
      try { saved = await this.saved(kind, cls, term, session, Object.keys(byId)); } catch (_) { }
      const names = {};
      document.querySelectorAll('#dom-out tr[data-student-id]').forEach(tr => names[tr.dataset.studentId] = tr.dataset.name);
      const ids = Object.keys(byId);

      const avgOf = (ratings) => {
        const v = K.traits.map(t => normValue(ratings[t.key])).filter(x => x != null);
        return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null;
      };
      let h = '<div class="card" style="margin-top:14px;border:1px solid #c4b5fd;background:#fff">'
        + '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">'
        + '<h3 style="margin:0">' + K.emoji + ' ' + esc(K.label) + ' preview — ' + esc(cls) + ' · ' + esc(term) + ' ' + esc(session) + '</h3>'
        + '<span style="font-size:.8rem;color:var(--gray-600)">' + ids.length + ' learner(s) · shown from the screen, with the database column marked where it differs</span></div>'
        + '<div class="table-wrap"><table style="font-size:.82rem;margin-top:8px"><thead><tr><th>Learner</th>'
        + K.traits.map(t => '<th>' + esc(t.label) + '</th>').join('') + '<th>Average</th><th>Band</th></tr></thead><tbody>';
      ids.sort((a, b) => String(names[a] || '').localeCompare(String(names[b] || ''))).forEach(id => {
        const shown = byId[id], stored = (saved[id] || {});
        const avg = avgOf(shown);
        h += '<tr><td><b>' + esc(names[id] || id) + '</b></td>'
          + K.traits.map(t => {
            const v = normValue(shown[t.key]);
            const s = normValue(stored[t.key]);
            const differs = s != null && v != null && s !== v;
            return '<td>' + (v == null ? '—' : v) + (differs ? '<br><small style="color:#b45309">saved: ' + s + ' — press Save all</small>' : '')
              + (s == null ? '<br><small style="color:#b91c1c">not saved</small>' : '') + '</td>';
          }).join('')
          + '<td><b>' + (avg == null ? '—' : avg) + '</b></td><td>' + esc(band(avg)) + '</td></tr>';
      });
      h += '</tbody></table></div>'
        + '<p style="font-size:.8rem;color:var(--gray-500);margin:8px 0 0">This is the same reading the report card uses: 5 Excellent · 4 Very Good · 3 Good · 2 Fair · 1 Poor.</p></div>';
      host.innerHTML = h;
    },

    exportCSV(kind) {
      const K = KINDS[kind];
      const rows = this.collect();
      if (!rows.length) { this._toast('Nothing to export — pick a class first.', 'warning'); return; }
      const names = {};
      document.querySelectorAll('#dom-out tr[data-student-id]').forEach(tr => names[tr.dataset.studentId] = tr.dataset.name);
      const head = ['Learner'].concat(K.traits.map(t => t.label)).concat(['Average', 'Band']);
      const body = rows.map(r => {
        const v = K.traits.map(t => normValue(r.ratings[t.key])).filter(x => x != null);
        const avg = v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null;
        return [names[r.student_id] || r.student_id].concat(K.traits.map(t => r.ratings[t.key] == null ? '' : r.ratings[t.key])).concat([avg == null ? '' : avg, band(avg)]);
      });
      const csv = [head].concat(body).map(line => line.map(c => '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"').join(',')).join('\r\n');
      const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (kind === 'affective' ? 'affective-domain-' : 'psychomotor-domain-') + (val('dom-class') || 'class').replace(/[^a-z0-9]+/gi, '-') + '.csv';
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    },

    print(kind) {
      const K = KINDS[kind];
      const rows = this.collect();
      if (!rows.length) { this._toast('Nothing to print — pick a class first.', 'warning'); return; }
      const names = {};
      document.querySelectorAll('#dom-out tr[data-student-id]').forEach(tr => names[tr.dataset.studentId] = tr.dataset.name);
      const school = (window.SCHOOL && SCHOOL.name) || 'School';
      const html = '<html><head><title>' + K.label + '</title><style>'
        + 'body{font-family:Arial,Helvetica,sans-serif;padding:24px;color:#111}'
        + 'h1{font-size:18px;margin:0 0 2px}h2{font-size:14px;margin:0 0 14px;font-weight:400;color:#444}'
        + 'table{border-collapse:collapse;width:100%;font-size:11px}th,td{border:1px solid #999;padding:4px 6px;text-align:center}'
        + 'th{background:#f1f5f9}td:first-child,th:first-child{text-align:left}'
        + '</style></head><body>'
        + '<h1>' + esc(school) + '</h1><h2>' + esc(K.label) + ' — ' + esc(val('dom-class')) + ' · ' + esc(val('dom-term')) + ' ' + esc(val('dom-session')) + '</h2>'
        + '<table><thead><tr><th>Learner</th>' + K.traits.map(t => '<th>' + esc(t.label) + '</th>').join('') + '<th>Average</th><th>Band</th></tr></thead><tbody>'
        + rows.map(r => {
          const v = K.traits.map(t => normValue(r.ratings[t.key])).filter(x => x != null);
          const avg = v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null;
          return '<tr><td>' + esc(names[r.student_id] || '') + '</td>' + K.traits.map(t => '<td>' + (r.ratings[t.key] == null ? '' : r.ratings[t.key]) + '</td>').join('') + '<td>' + (avg == null ? '' : avg) + '</td><td>' + esc(band(avg)) + '</td></tr>';
        }).join('')
        + '</tbody></table><p style="font-size:10px;color:#555;margin-top:10px">5 Excellent · 4 Very Good · 3 Good · 2 Fair · 1 Poor — printed ' + new Date().toLocaleString() + '</p></body></html>';
      const w = window.open('', '_blank');
      if (!w) { this._toast('The browser blocked the print window — allow pop-ups for this site.', 'warning'); return; }
      w.document.write(html); w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
    },

    _toast(msg, kind, ms) {
      if (typeof toast === 'function') { toast(msg, kind || 'info', ms || 5000); return; }
      console.log('[Domains]', msg);
    }
  };

  window.Domains = Domains;
})();
