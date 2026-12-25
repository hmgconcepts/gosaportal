/* School Connect — comment library (V12.94, item 4)
 * =============================================================================
 * WHAT THIS IS
 *   A curated set of report-card remarks a school can insert, edit or ignore,
 *   kept beside the report_comments table rather than inside it, so it is usable
 *   before a single row exists and cannot ever be printed by accident.
 *
 * WHY IT IS BUILT THIS WAY
 *   • Stored in localStorage, keyed per school (`sc-comment-library`), because a
 *     new admin needs it on day one and a school must be able to share its own
 *     wording between staff without a schema change.
 *   • Nothing is inserted automatically. A click copies the text and, when a
 *     report-comments form is already open, drops it into the field the tutor is
 *     editing. Nothing is saved until they save the record.
 *   • The defaults are written against the platform's own grading bands
 *     (A 80+, B 70–79, C 60–69, D 50–59, E 40–49, F below 40) so a comment
 *     cannot contradict the percentage printed beside it.
 * ========================================================================== */
(function () {
  'use strict';

  var KEY = 'sc-comment-library';

  var DEFAULTS = [
    /* ---- band A ---- */
    { role: 'teacher', band: 'A', text: 'An excellent term. {name} understands the work deeply, explains it clearly to others and treats every lesson as an opportunity. Keep this standard and take on wider reading next term.' },
    { role: 'teacher', band: 'A', text: '{name} produced outstanding work across the term and led group tasks with patience. Continued practice in written expression will keep this result at the top.' },
    { role: 'principal', band: 'A', text: 'A first-class result and a credit to the school. We are proud of this learner.' },
    { role: 'principal', band: 'A', text: 'Excellent performance sustained all term. We expect this learner to represent the school well in competitions next term.' },
    /* ---- band B ---- */
    { role: 'teacher', band: 'B', text: 'A very good term. {name} works steadily and asks useful questions. With closer checking of written work before submission, the top band is within reach.' },
    { role: 'teacher', band: 'B', text: '{name} has a sound grasp of the term\u2019s work and contributed well in class. More consistent revision at home would move this result higher.' },
    { role: 'principal', band: 'B', text: 'A very good result. Keep working with the same discipline.' },
    { role: 'principal', band: 'B', text: 'Encouraging performance. With steadier effort next term this learner can reach the top band.' },
    /* ---- band C ---- */
    { role: 'teacher', band: 'C', text: 'A fair term. {name} understands the basics but loses marks through unfinished homework and hurried answers. Completing every assignment on time is the single change that will raise this result.' },
    { role: 'teacher', band: 'C', text: '{name} is capable of more than this result shows. Class participation is growing; the next step is to revise weekly rather than the night before a test.' },
    { role: 'principal', band: 'C', text: 'An average result with clear room to improve. We will monitor progress next term.' },
    { role: 'principal', band: 'C', text: 'More consistency in class work will bring a better result next term.' },
    /* ---- band D ---- */
    { role: 'teacher', band: 'D', text: '{name} needs support to close gaps in this subject. Attendance and homework have been uneven, and both must improve. I have listed the topics to revisit; please check the notebook weekly.' },
    { role: 'teacher', band: 'D', text: 'Below the expected standard this term. {name} can do better with regular reading at home and a settled seat in class. I am available after school on Wednesdays to help.' },
    { role: 'principal', band: 'D', text: 'This result is below expectation. Parents are asked to work with the school next term.' },
    { role: 'principal', band: 'D', text: 'We expect a marked improvement next term and will provide the necessary support.' },
    /* ---- band E ---- */
    { role: 'teacher', band: 'E', text: '{name} struggled with much of this term\u2019s work, largely because lessons were missed and assignments were not submitted. A meeting with the school is requested so a support plan can be agreed.' },
    { role: 'teacher', band: 'E', text: 'Considerable gaps remain in the foundations of this subject. Extra lessons and daily reading practice are strongly advised before the next term begins.' },
    { role: 'principal', band: 'E', text: 'A weak result. Parents are invited to see the principal to agree a support plan.' },
    /* ---- band F ---- */
    { role: 'teacher', band: 'F', text: '{name} did not reach the minimum standard this term. Attendance, class work and homework all need attention, and I would like to speak with the parents before the new term starts.' },
    { role: 'teacher', band: 'F', text: 'Serious gaps in this subject. A structured remedial plan and daily supervised study are needed; without them the next term will be harder still.' },
    { role: 'principal', band: 'F', text: 'This result requires immediate attention. A meeting with the school is requested before resumption.' },
    /* ---- work for any result ---- */
    { role: 'teacher', band: 'any', text: '{name} is punctual, polite and cooperative, and contributes positively to the life of the class. Keep it up.' },
    { role: 'teacher', band: 'any', text: '{name} has shown genuine improvement in confidence this term and now volunteers answers in class. Steady progress worth protecting.' },
    { role: 'principal', band: 'any', text: 'Thank you for your support of the school this term. We wish the family a restful holiday.' }
  ];

  var CM = window.CM = window.CM || {};

  function slugBand(b) { return String(b || 'any').toUpperCase(); }

  CM.lib = {
    _items: null,

    all: function () {
      if (this._items) return this._items;
      var raw = null;
      try { raw = localStorage.getItem(KEY); } catch (_) {}
      if (raw) {
        try {
          var parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length) { this._items = parsed; return this._items; }
        } catch (_) {}
      }
      this._items = DEFAULTS.map(function (d, i) {
        return { id: 'def-' + i, role: d.role, band: d.band, text: d.text, builtin: true };
      });
      this._save();
      return this._items;
    },

    _save: function () {
      try { localStorage.setItem(KEY, JSON.stringify(this._items || [])); } catch (_) {}
    },

    filtered: function () {
      var role = (document.getElementById('cm-lib-role') || {}).value || '';
      var band = (document.getElementById('cm-lib-band') || {}).value || '';
      var q = ((document.getElementById('cm-lib-q') || {}).value || '').toLowerCase().trim();
      return this.all().filter(function (c) {
        if (role && c.role !== role) return false;
        if (band && String(c.band) !== band) return false;
        if (q && c.text.toLowerCase().indexOf(q) === -1) return false;
        return true;
      });
    },

    render: function () {
      var host = document.getElementById('cm-lib-list');
      if (!host) return;
      var items = this.filtered();
      var empty = document.getElementById('cm-lib-empty');
      if (empty) empty.style.display = items.length ? 'none' : '';
      host.innerHTML = items.map(function (c) {
        var bandLabel = (c.band === 'any') ? 'any result' : ('band ' + slugBand(c.band));
        var badgeBg = c.role === 'principal' ? '#ede9fe' : '#e0f2fe';
        var badgeFg = c.role === 'principal' ? '#5b21b6' : '#075985';
        return '<div class="card" style="margin:0;padding:12px;border:1px solid #e2e8f0;background:#fff">'
          + '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">'
          + '<span class="badge" style="background:' + badgeBg + ';color:' + badgeFg + '">' + (c.role === 'principal' ? 'Principal' : 'Class teacher') + '</span>'
          + '<span class="badge" style="background:#f1f5f9;color:#334155">' + bandLabel + '</span>'
          + (c.builtin ? '' : '<span class="badge" style="background:#dcfce7;color:#166534">school</span>')
          + '</div>'
          + '<p style="margin:0 0 8px;font-size:.86rem;line-height:1.55;color:#0f172a">' + c.text.replace(/</g, '&lt;').replace(/\{name\}/g, '<b>{name}</b>') + '</p>'
          + '<div style="display:flex;gap:6px;flex-wrap:wrap">'
          + '<button type="button" class="btn btn-sm btn-primary" data-use="' + c.id + '">Use this</button>'
          + '<button type="button" class="btn btn-sm btn-outline" data-edit="' + c.id + '">✎ Edit</button>'
          + (c.builtin ? '' : '<button type="button" class="btn btn-sm btn-outline" data-del="' + c.id + '" style="color:#b91c1c;border-color:#fca5a5">Delete</button>')
          + '</div></div>';
      }).join('');
      var self = this;
      host.querySelectorAll('[data-use]').forEach(function (b) { b.addEventListener('click', function () { self.use(b.dataset.use); }); });
      host.querySelectorAll('[data-edit]').forEach(function (b) { b.addEventListener('click', function () { self.edit(b.dataset.edit); }); });
      host.querySelectorAll('[data-del]').forEach(function (b) { b.addEventListener('click', function () { self.remove(b.dataset.del); }); });
    },

    byId: function (id) { return this.all().filter(function (c) { return c.id === id; })[0] || null; },

    /* Copy the remark and, if a report-comments form is open, place it in the
       field the tutor is working in. {name} is replaced by the learner's name
       when the form already knows it, so the remark never prints a placeholder. */
    use: function (id) {
      var c = this.byId(id); if (!c) return;
      var student = '';
      var nameEl = document.querySelector('#modal-body [name="student_name"], #modal-body input[data-field="student_name"]');
      if (nameEl && nameEl.value) student = String(nameEl.value).trim().split(' ')[0];
      var text = c.text.replace(/\{name\}/g, student || 'This learner');

      var target = null;
      if (c.role === 'principal') target = document.querySelector('#modal-body [name="principal_comment"], #modal-body textarea[data-field="principal_comment"]');
      else target = document.querySelector('#modal-body [name="class_teacher_comment"], #modal-body textarea[data-field="class_teacher_comment"]');
      if (!target) target = document.querySelector('.cm-' + (c.role === 'principal' ? 'principal' : 'teacher'));

      if (target) {
        target.value = text;
        try { target.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) {}
        target.focus();
        if (window.toast) toast('Comment inserted — edit it to match this learner before saving.', 'success', 6000);
      } else if (navigator.clipboard) {
        navigator.clipboard.writeText(text).then(function () {
          if (window.toast) toast('Copied. Open a record with “+ Add new” and paste it in.', 'success', 6000);
        }).catch(function () { if (window.toast) toast('Copy failed — select the text and copy manually.', 'warning'); });
      } else if (window.toast) {
        toast('Open a record with “+ Add new”, then click the comment again to insert it.', 'info', 6000);
      }
    },

    edit: function (id) {
      var c = this.byId(id); if (!c) return;
      var next = window.prompt('Edit this comment (keep {name} where the learner\u2019s name should appear):', c.text);
      if (next == null) return;
      next = String(next).trim();
      if (!next) { if (window.toast) toast('A comment cannot be empty.', 'warning'); return; }
      /* editing a default FORKS it: the original stays available under
         “Restore defaults”, and the school's wording is what the page shows. */
      if (c.builtin) {
        this.all().push({ id: 'own-' + Date.now(), role: c.role, band: c.band, text: next, builtin: false });
      } else {
        c.text = next;
      }
      this._save(); this.render();
      if (window.toast) toast('Library updated for this school.', 'success');
    },

    add: function () {
      var text = window.prompt('New class-teacher comment (use {name} for the learner\u2019s name):', '');
      if (text == null) return;
      text = String(text).trim(); if (!text) return;
      var band = window.prompt('Which band does it fit? A, B, C, D, E, F, or "any":', 'any') || 'any';
      band = /^[A-Fa-f]$/.test(band) ? band.toUpperCase() : 'any';
      var role = (window.prompt('Signed by? type "teacher" or "principal":', 'teacher') || 'teacher').toLowerCase();
      role = role === 'principal' ? 'principal' : 'teacher';
      this.all().push({ id: 'own-' + Date.now(), role: role, band: band, text: text, builtin: false });
      this._save(); this.render();
      if (window.toast) toast('Added to the school\u2019s library.', 'success');
    },

    remove: function (id) {
      if (!window.confirm('Delete this school comment? The built-in ones are unaffected.')) return;
      this._items = this.all().filter(function (c) { return c.id !== id; });
      this._save(); this.render();
    },

    resetDefaults: function () {
      if (!window.confirm('Restore the 24 built-in comments and DISCARD every comment this school added?')) return;
      this._items = null;
      try { localStorage.removeItem(KEY); } catch (_) {}
      this.all(); this.render();
      if (window.toast) toast('Built-in library restored.', 'success');
    },

    exportJSON: function () {
      var blob = new Blob([JSON.stringify(this.all(), null, 2)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'comment-library.json';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
    },

    importJSON: function (input) {
      var file = input.files && input.files[0]; if (!file) return;
      var reader = new FileReader();
      var self = this;
      reader.onload = function () {
        try {
          var data = JSON.parse(String(reader.result || '[]'));
          if (!Array.isArray(data) || !data.length) throw new Error('That file has no comments in it.');
          var clean = data.filter(function (c) { return c && c.text; }).map(function (c, i) {
            return { id: 'imp-' + Date.now() + '-' + i, role: c.role === 'principal' ? 'principal' : 'teacher',
                     band: /^[A-Fa-f]$/.test(c.band) ? String(c.band).toUpperCase() : 'any',
                     text: String(c.text).slice(0, 500), builtin: false };
          });
          if (!clean.length) throw new Error('No usable comments in that file.');
          self._items = self.all().concat(clean);
          self._save(); self.render();
          if (window.toast) toast('Imported ' + clean.length + ' comment(s).', 'success');
        } catch (e) {
          if (window.toast) toast('Import failed: ' + (e.message || e), 'danger', 8000);
        }
      };
      reader.readAsText(file);
      input.value = '';
    },

    init: function () {
      if (!document.getElementById('cm-lib-list')) return;
      var self = this;
      ['cm-lib-role', 'cm-lib-band'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.addEventListener('change', function () { self.render(); });
      });
      var q = document.getElementById('cm-lib-q');
      if (q) {
        var t = null;
        q.addEventListener('input', function () { clearTimeout(t); t = setTimeout(function () { self.render(); }, 200); });
      }
      this.render();
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { CM.lib.init(); });
  else CM.lib.init();
})();
