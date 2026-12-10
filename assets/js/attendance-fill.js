/* ====================================================================
   attendance-fill.js — V12.89 · the days the register was never taken
   --------------------------------------------------------------------
   WHY THIS FILE EXISTS
   --------------------
   "Ensure that the days when students' attendance wasn't taken can be easily
   taken. The system should collate those days together, the tutor will then
   select them one by one and mark them."

   The register is the only source of truth for a report card's attendance
   figure, so a day nobody marked is a day a learner is silently penalised
   for. Finding those days used to mean walking the calendar by hand.

   This module:
     · collates every working day in the term that has NO register, from the
       same coverage calculation the report card uses (SCTerm.coverage);
     · lists them newest-last, with the weekday, so a tutor can pick them one
       by one;
     · opens the class roster for the chosen day with P / L / A / E buttons
       and saves the register for that day in one press;
     · marks the day as taken the moment it is saved, and removes it from the
       list — so the count can only fall;
     · writes only what it was told to write (student_id, class, date,
       status, recorded_by) — the same row shape the attendance page writes.

   It is deliberately self-contained: it needs `sb`, `SCTerm` and a class
   select, and nothing else.
   ==================================================================== */
(function (global) {
  'use strict';

  const STATUS = [
    { key: 'present', label: 'P', title: 'Present', colour: '#15803d', bg: '#dcfce7' },
    { key: 'late', label: 'L', title: 'Late', colour: '#b45309', bg: '#fef3c7' },
    { key: 'absent', label: 'A', title: 'Absent', colour: '#b91c1c', bg: '#fee2e2' },
    { key: 'excused', label: 'E', title: 'Excused', colour: '#1d4ed8', bg: '#dbeafe' }
  ];

  function db() { return global.sb || null; }
  function T() { return global.SCTerm || null; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function toastMsg(m, k, ms) {
    try { if (typeof global.toast === 'function') return global.toast(m, k, ms); } catch (_) { }
    try { console.log('[attendance]', m); } catch (_) { }
  }
  function openModal(t, b, btns) {
    try { if (typeof global.openModal === 'function') return global.openModal(t, b, btns); } catch (_) { }
    try { console.warn(t, String(b).replace(/<[^>]+>/g, ' ')); } catch (_) { }
  }
  function dayLabel(iso) {
    try {
      const d = new Date(String(iso) + 'T12:00:00');
      return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    } catch (_) { return iso; }
  }

  const AttFill = {
    /* ---------- the roster for a class ------------------------------- */
    async roster(cls) {
      const d = db();
      if (!d) return [];
      try {
        const r = await d.from('students').select('id,full_name,class,admission_no,status').limit(5000);
        const t = T();
        return ((r && r.data) || [])
          .filter(s => (t ? t.classEq(s.class, cls) : String(s.class || '') === String(cls)) && String(s.status || 'active').toLowerCase() !== 'left')
          .sort((a, b) => String(a.full_name || '').localeCompare(String(b.full_name || '')));
      } catch (_) { return []; }
    },

    /* ---------- every working day with no register ------------------- */
    async missingDays(opts) {
      const o = opts || {};
      const t = T();
      const out = { days: [], schoolDays: 0, taken: 0, start: '', end: '', note: '', error: '' };
      if (!db()) { out.error = 'Database not configured.'; return out; }
      if (!o.class) { out.error = 'Choose a class first.'; return out; }
      if (!t || !t.coverage) { out.error = 'The term module is not loaded on this page.'; return out; }
      try {
        const cur = await t.resolve(db());
        const term = o.term || cur.term, session = o.session || cur.session;
        const cov = await t.coverage({ sb: db(), class: o.class, term, session });
        out.days = (cov.missingDays || []).slice();
        out.schoolDays = (cov.schoolDays || []).length;
        out.taken = (cov.takenDays || []).length;
        out.start = cov.start || ''; out.end = cov.end || '';
        out.term = term; out.session = session;
        if (!out.schoolDays) out.note = 'No term start and end dates are recorded, so the working days cannot be counted. Set them in Settings → Academic periods.';
      } catch (e) { out.error = String(e.message || e); }
      return out;
    },

    /* ---------- the panel the tutor sees ----------------------------- */
    async mount(hostId, opts) {
      const o = opts || {};
      const host = global.document && document.getElementById(hostId);
      if (!host) return;
      const draw = async () => {
        const sel = document.getElementById(o.classSelect || 'ap-class') || document.getElementById('at-class');
        const cls = (sel && sel.value) || o.class || '';
        host.innerHTML = '<div class="card"><h3 style="margin-top:0">📅 Days attendance was NOT taken</h3>'
          + '<p style="color:#64748b;font-size:.85rem;margin:4px 0 8px">Collated from the term calendar. Pick a day and mark it — the roster opens with P / L / A / E.</p>'
          + '<div id="' + hostId + '-body"><span class="pulse">Checking the register…</span></div></div>';
        const body = document.getElementById(hostId + '-body');
        if (!cls) { body.textContent = 'Choose a class above.'; return; }
        const m = await this.missingDays({ class: cls });
        if (m.error) { body.innerHTML = '<div class="notice notice-error"><b>' + esc(m.error) + '</b></div>'; return; }
        const pctDone = m.schoolDays ? Math.round(m.taken / m.schoolDays * 100) : 0;
        let html = '<div class="grid grid-3" style="margin-bottom:8px">'
          + '<div class="card" style="background:#f0f9ff;border-color:#bae6fd;text-align:center"><b style="font-size:1.5rem;color:#0369a1">' + m.schoolDays + '</b><div style="font-size:.78rem;color:#075985">Working days in term</div></div>'
          + '<div class="card" style="background:#f0fdf4;border-color:#bbf7d0;text-align:center"><b style="font-size:1.5rem;color:#15803d">' + m.taken + '</b><div style="font-size:.78rem;color:#166534">Registers taken</div></div>'
          + '<div class="card" style="background:' + (m.days.length ? '#fef2f2' : '#f0fdf4') + ';border-color:' + (m.days.length ? '#fecaca' : '#bbf7d0') + ';text-align:center"><b style="font-size:1.5rem;color:' + (m.days.length ? '#b91c1c' : '#15803d') + '">' + m.days.length + '</b><div style="font-size:.78rem;color:' + (m.days.length ? '#991b1b' : '#166534') + '">Missing</div></div>'
          + '</div>';
        if (m.note) html += '<div class="notice" style="background:#fffbeb;border-color:#fcd34d;color:#78350f">' + esc(m.note) + '</div>';
        if (!m.days.length) {
          html += '<div class="notice" style="background:#f0fdf4;border-color:#86efac;color:#166534"><b>Complete.</b> Every working day in this period has a register for ' + esc(cls) + '.</div>';
        } else {
          html += '<div style="font-size:.84rem;margin:6px 0">' + pctDone + '% of the term is registered. The days below have no register at all — a learner is marked absent on all of them until they are taken.</div>'
            + '<div class="table-wrap" style="max-height:260px;overflow:auto"><table><thead><tr><th>#</th><th>Date</th><th>Day</th><th></th></tr></thead><tbody>'
            + m.days.map((d, i) => '<tr><td>' + (i + 1) + '</td><td><b>' + esc(d) + '</b></td><td>' + esc(dayLabel(d)) + '</td>'
              + '<td><button class="btn btn-sm btn-primary" onclick="AttFill.openDay(\'' + esc(d) + '\',{class:\'' + esc(cls).replace(/'/g, "\\'") + '\'})">✍️ Mark this day</button></td></tr>').join('')
            + '</tbody></table></div>'
            + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">'
            + '<button class="btn btn-outline btn-sm" onclick="AttFill.openDay(\'' + esc(m.days[0]) + '\',{class:\'' + esc(cls).replace(/'/g, "\\'") + '\'})">✍️ Mark the oldest missing day</button>'
            + '<a class="btn btn-outline btn-sm" href="attendance.html?class=' + encodeURIComponent(cls) + '&date=' + encodeURIComponent(m.days[0]) + '">Open the register page</a>'
            + '</div>';
        }
        if (m.start) html += '<p style="font-size:.78rem;color:#64748b">Period: ' + esc(m.start) + ' → ' + esc(m.end) + ' · weekends and holidays excluded.</p>';
        body.innerHTML = html;
      };
      host.addEventListener('change', e => { if (e.target && (e.target.id === (o.classSelect || 'ap-class') || e.target.id === 'at-class')) draw(); }, true);
      this._draw = draw;
      await draw();
      try { setTimeout(draw, 1200); } catch (_) { }
    },

    /* ---------- mark one day, in place ------------------------------- */
    async openDay(date, opts) {
      const o = opts || {};
      const cls = o.class || ((document.getElementById('at-class') || {}).value || '');
      if (!cls) { toastMsg('Choose a class first.', 'warning'); return; }
      if (!date) { toastMsg('Choose the day to mark.', 'warning'); return; }
      const roster = await this.roster(cls);
      if (!roster.length) { toastMsg('No active learners in ' + cls + '.', 'warning'); return; }
      this._day = { date, class: cls, roster };
      const rows = roster.map(s => {
        const id = 'attf-' + String(s.id);
        return '<tr><td><b>' + esc(s.full_name) + '</b><br><small style="color:#64748b">' + esc(s.admission_no || '') + '</small></td>'
          + '<td style="white-space:nowrap">' + STATUS.map(st =>
            '<button type="button" class="btn btn-sm attf-btn" data-student="' + esc(s.id) + '" data-status="' + st.key + '"'
            + ' onclick="AttFill.pick(\'' + esc(s.id) + '\',\'' + st.key + '\')"'
            + ' style="margin-right:4px;background:' + st.bg + ';color:' + st.colour + ';border:1px solid ' + st.colour + '">' + st.label + '</button>').join('')
          + '<input type="hidden" id="' + id + '" class="attf-status" value="present"></td></tr>';
      }).join('');
      openModal('✍️ Register for ' + esc(dayLabel(date)) + ' · ' + esc(cls),
        '<div class="notice" style="background:#f0f9ff;border-color:#bae6fd;color:#075985"><b>This day has no register.</b> '
        + 'Everyone starts as <b>Present</b> — press A / L / E for the exceptions, then save. '
        + 'Saving writes one row per learner for ' + esc(date) + ' and the day disappears from the missing list.</div>'
        + '<div class="table-wrap" style="max-height:380px;overflow:auto"><table><thead><tr><th>Learner</th><th>P / L / A / E</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
        + '<p style="font-size:.8rem;color:#64748b">P present · L late · A absent · E excused</p>',
        '<button class="btn btn-outline" onclick="closeModal()">Cancel</button>'
        + ' <button class="btn btn-primary" onclick="AttFill.saveDay()">💾 Save this register</button>');
      return { date: date, class: cls, roster: roster };
    },

    pick(studentId, status) {
      const el = document.getElementById('attf-' + studentId);
      if (el) el.value = status;
      try {
        document.querySelectorAll('.attf-btn[data-student="' + String(studentId).replace(/"/g, '') + '"]').forEach(b => {
          const on = b.getAttribute('data-status') === status;
          b.style.fontWeight = on ? '800' : '400';
          b.style.opacity = on ? '1' : '.55';
        });
      } catch (_) { }
    },

    async saveDay() {
      const job = this._day;
      if (!job) { toastMsg('That register has already been saved or closed. Open it again.', 'warning'); return { ok: false }; }
      const rows = job.roster.map(s => {
        const el = document.getElementById('attf-' + s.id);
        return {
          student_id: s.id, class: job.class, date: job.date,
          status: (el && el.value) || 'present',
          recorded_by: (global.SC_PROFILE && global.SC_PROFILE.id) || (global.SCHOOL_USER && global.SCHOOL_USER.id) || null
        };
      });
      if (!rows.length) return { ok: false };
      try {
        const r = await db().from('attendance').upsert(rows, { onConflict: 'student_id,date' });
        if (r && r.error) { toastMsg('Not saved: ' + r.error.message, 'danger', 9000); return { ok: false, error: r.error.message }; }
      } catch (e) { toastMsg('Not saved: ' + String(e.message || e), 'danger', 9000); return { ok: false, error: String(e.message || e) }; }
      /* READ IT BACK — the same rule as every other write in this product */
      let confirmed = 0;
      try {
        const back = await db().from('attendance').select('student_id,date,status').eq('date', job.date).limit(2000);
        const ids = new Set(rows.map(r => String(r.student_id)));
        confirmed = ((back && back.data) || []).filter(x => ids.has(String(x.student_id))).length;
      } catch (_) { }
      this._day = null;
      try { if (typeof global.closeModal === 'function') global.closeModal(); } catch (_) { }
      if (confirmed < rows.length) {
        toastMsg('⚠ Saved, but only ' + confirmed + ' of ' + rows.length + ' rows could be read back for ' + job.date + '. Reload the page and check.', 'warning', 12000);
        return { ok: true, confirmed: confirmed, written: rows.length };
      }
      toastMsg('✅ Register saved for ' + job.date + ' · ' + confirmed + ' of ' + rows.length + ' learner(s) confirmed.', 'success', 8000);
      try { if (this._draw) await this._draw(); } catch (_) { }
      return { ok: true, confirmed: confirmed, written: rows.length };
    }
  };

  global.AttFill = AttFill;
  if (typeof module !== 'undefined' && module.exports) module.exports = AttFill;
})(typeof window !== 'undefined' ? window : globalThis);
