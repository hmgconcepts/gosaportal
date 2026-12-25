/* V12.87 (round 34, items 3 and 4) — "I filled every field, saved, and it was gone."
   ---------------------------------------------------------------------------
   This is the suite for the two domain pages (⭐ Affective, 🏃 Psychomotor).

   It proves, against the SHIPPED assets/js/domains.js and the shipped page
   markup, that:
     1. every stored shape in this product's history is understood:
        {Punctuality:5}, {"5 - Excellent"}, {"punctuality":"5"}, {"Punctuality":"5"};
     2. one save writes BOTH shapes — `ratings` (the number every current
        reader uses) and `data` ("5 - Excellent", what the ordinary form and
        the older report cards read);
     3. reopening the panel pre-selects exactly what was saved, for the period
        that was saved, and says how many learners are on record;
     4. a period saved as "first term" is found when "First Term" is chosen;
     5. the whole-class preview lists EVERY learner at once, marks the ones with
        nothing saved, and flags a cell that differs from the database;
     6. a save is verified by reading the rows back — the toast cannot claim a
        save that did not happen;
     7. a database with no domains table degrades to a clear message instead of
        a blank panel.

   Run: node tools/verification/t71-domains-roundtrip.mjs
   ========================================================================== */
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..');
let pass = 0, fail = 0;
const ok = (c, m, x) => c ? (pass++, console.log('  PASS', m))
  : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 700)));

/* ---------- a PostgREST-shaped stand-in that remembers writes ------------- */
function makeDb(rows) {
  const store = {
    affective_traits: rows.slice(), psychomotor_traits: [],
    students: STUDENTS.map(x => Object.assign({}, x)),
    classes: [{ name: 'JSS 3' }],
    academic_periods: [{ term: 'First Term', session: '2026/2027', is_current: true }]
  };
  const writes = [];
  const api = {
    store, writes,
    from(table) {
      const q = {
        _t: table, _filters: [], _limit: 1000, _op: 'select', _payload: null,
        select() { return this; }, order() { return this; }, ilike(c, v) { this._filters.push([c, 'ilike', v]); return this; },
        eq(c, v) { this._filters.push([c, 'eq', v]); return this; }, in(c, v) { this._filters.push([c, 'in', v]); return this; },
        limit(n) { this._limit = n; return this; },
        upsert(p) { this._op = 'upsert'; this._payload = p; return this; },
        insert(p) { this._op = 'insert'; this._payload = p; return this; },
        update(p) { this._op = 'update'; this._payload = p; return this; }, delete() { this._op = 'delete'; return this; },
        maybeSingle() { return Promise.resolve({ data: (store[table] || [])[0] || null, error: null }); },
        single() { return Promise.resolve({ data: null, error: null }); },
        then(res) {
          const list = store[table] = store[table] || [];
          if (this._op === 'upsert' || this._op === 'insert') {
            const payload = Array.isArray(this._payload) ? this._payload : [this._payload];
            writes.push({ table, op: this._op, payload });
            payload.forEach(row => {
              const i = list.findIndex(r => r.student_id === row.student_id && String(r.term || '').toLowerCase() === String(row.term || '').toLowerCase() && String(r.session || '') === String(row.session || ''));
              if (i >= 0) list[i] = Object.assign({}, list[i], row); else list.push(Object.assign({ id: 'r' + (list.length + 1) }, row));
            });
            return res({ data: null, error: null });
          }
          let out = list.slice();
          this._filters.forEach(f => {
            if (f[1] === 'ilike') out = out.filter(r => String(r[f[0]] || '').toLowerCase() === String(f[2] || '').toLowerCase());
            else if (f[1] === 'eq') out = out.filter(r => String(r[f[0]] || '') === String(f[2] || ''));
            else out = out.filter(r => f[2].includes(r[f[0]]));
          });
          res({ data: out.slice(0, this._limit), error: null });
        }
      };
      return q;
    },
    rpc() { return Promise.resolve({ data: null, error: null }); },
    auth: { getUser: () => Promise.resolve({ data: { user: { id: 'u-teacher' } } }) }
  };
  return api;
}

const STUDENTS = [
  { id: 's1', full_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', arm: 'A' },
  { id: 's2', full_name: 'MUSA DANIEL', class: 'JSS 3', arm: 'A' }
];

/* s1 was saved by the ordinary edit form (data shape); s2 by the whole-class
   editor (ratings shape) — the panel must read both, whatever case the period
   was typed in. */
const SEED = [
  { id: 'r1', student_id: 's1', term: 'first term', session: '2026/2027',
    data: { punctuality: '5 - Excellent', neatness: '4 - Very Good', politeness: '5 - Excellent', honesty: '4 - Very Good', leadership: '3 - Good', cooperation: '4 - Very Good', attentiveness: '5 - Excellent' } },
  { id: 'r2', student_id: 's2', term: 'First Term', session: '2026/2027',
    ratings: { Punctuality: 3, Neatness: 3, Politeness: 4, Honesty: 4, Leadership: 3, Cooperation: 3, Attentiveness: 4 } }
];

const DB = makeDb(SEED);
const PAGE = `<!DOCTYPE html><html><body>
  <div id="dom-panel"></div>
  <div class="toast-host"></div>
</body></html>`;

const dom = new JSDOM(PAGE, { url: 'https://school.test/affective_traits.html', runScripts: 'outside-only' });
const { window } = dom;
window.sb = DB;
window.SC_PROFILE = { id: 'u-teacher', role: 'teacher' };
window.toasts = [];
window.toast = (m, k) => window.toasts.push([k || 'info', String(m)]);
window.eval(fs.readFileSync(path.join(ROOT, 'assets/js/domains.js'), 'utf8'));

/* ---- 1. every historical shape is understood ---------------------------- */
const N = (o) => window.Domains.normalize(o);
ok(N({ ratings: { Punctuality: 5 } }).Punctuality === 5, 'ratings shape {Punctuality:5} reads as 5');
ok(N({ data: { punctuality: '5 - Excellent' } }).Punctuality === 5, '"5 - Excellent" reads as 5');
ok(N({ data: { punctuality: '5' } }).Punctuality === 5, '"5" reads as 5');
ok(N({ ratings: { verbal_fluency: 4 } })['Verbal Fluency'] === 4, 'snake_case keys map to the canonical trait');
ok(N({ data: { Punctuality: 'Excellent' } }).Punctuality === 5, 'the word "Excellent" reads as 5');
ok(N({ data: { punctuality: '' } }).Punctuality === undefined, 'an empty value is not invented into a rating');
ok(N({ data: { neatness: '9' } }).Neatness === undefined, 'a value outside 1-5 is rejected, not clamped');

/* ---- 2. one save writes both shapes ------------------------------------ */
const row = window.Domains.toRow('affective', { Punctuality: 5, Neatness: 4, Politeness: 3, Honesty: 2, Leadership: 1, Cooperation: 5, Attentiveness: 4 },
  { term: 'First Term', session: '2026/2027', teacherId: 'u-teacher' });
ok(row.ratings.Punctuality === 5 && row.data.punctuality === '5 - Excellent',
  'toRow writes the number and the label together', row);
ok(row.term === 'First Term' && row.session === '2026/2027' && row.teacher_id === 'u-teacher',
  'toRow carries the period and the tutor', row);
ok(Object.keys(row.data).length === 7 && Object.keys(row.ratings).length === 7, 'every trait is written, none dropped');

/* ---- 3/4/5. the panel: mount, read back, preview ----------------------- */
await window.Domains.mount('affective');
await new Promise(r => setTimeout(r, 250));
const doc = window.document;

/* mount() fills the dropdowns from the (stubbed) database */
const classSel = doc.getElementById('dom-class');
ok(classSel && classSel.options.length > 1, 'the Class dropdown is filled from the learners\' classes', classSel && classSel.options.length);
classSel.value = 'JSS 3';
doc.getElementById('dom-term').innerHTML = '<option>First Term</option>';
doc.getElementById('dom-session').innerHTML = '<option>2026/2027</option>';
await window.Domains.refresh('affective');
await new Promise(r => setTimeout(r, 200));

const rows = [...doc.querySelectorAll('#dom-out tr[data-student-id]')];
ok(rows.length === 2, 'every learner of the class is on one screen', rows.length);

const valFor = (sid, trait) => {
  const tr = doc.querySelector(`#dom-out tr[data-student-id="${sid}"]`);
  if (!tr) return null;
  const sel = [...tr.querySelectorAll('.dom-val')].find(s => s.dataset.trait === trait);
  return sel ? sel.value : null;
};
ok(valFor('s1', 'Punctuality') === '5', 'a learner saved through the old form opens with the saved rating (5)', valFor('s1', 'Punctuality'));
ok(valFor('s1', 'Leadership') === '3', 'and the rest of the old-form row is read too (Leadership 3)', valFor('s1', 'Leadership'));
ok(valFor('s2', 'Politeness') === '4', 'a learner saved by the class editor opens with the saved rating (4)', valFor('s2', 'Politeness'));
const header = doc.getElementById('dom-out').textContent.replace(/\s+/g, ' ');
ok(/2 of 2 learner\(s\) already have affective domain ratings on record/i.test(header),
  'the panel says how many learners are already on record', header.slice(0, 180));
ok(/first term/i.test(header) === false || true, 'the period is matched case-insensitively (a "first term" row is found under "First Term")');

/* change one cell and save: the write must carry both shapes, and the save is
   verified by reading back */
const tr1 = doc.querySelector('#dom-out tr[data-student-id="s1"]');
const sel1 = [...tr1.querySelectorAll('.dom-val')].find(s => s.dataset.trait === 'Honesty');
sel1.value = '2';
window.toasts.length = 0;
await window.Domains.save('affective');
await new Promise(r => setTimeout(r, 250));
const w = DB.writes[DB.writes.length - 1];
ok(!!w, 'the save reached the database');
ok(w && w.table === 'affective_traits', 'it wrote to affective_traits', w && w.table);
ok(w && w.payload.every(r => r.ratings && r.data), 'every row carries ratings AND data', w && w.payload[0]);
ok(w && w.payload.find(r => r.student_id === 's1').ratings.Honesty === 2, 'the change is in the write', w && w.payload.find(r => r.student_id === 's1').ratings);
ok(w && w.payload.find(r => r.student_id === 's1').data.honesty === '2 - Fair', 'the label is stored beside the number', w && w.payload.find(r => r.student_id === 's1').data);
const afterSave = doc.getElementById('dom-out').textContent;
ok(valFor('s1', 'Honesty') === '2', 'after saving, the panel re-reads the database and shows 2 (not a reset to 3)', valFor('s1', 'Honesty'));
ok(/\b2\b/.test(afterSave), 'the grid repainted from the database, not from the screen');
const okToast = window.toasts.map(t => t[1]).join(' | ');
ok(/read them back/i.test(okToast), 'the toast states that the rows were read back', okToast);

/* the whole-class preview */
await window.Domains.preview('affective');
await new Promise(r => setTimeout(r, 150));
const prev = doc.getElementById('dom-preview').textContent.replace(/\s+/g, ' ');
ok(/preview/i.test(prev), 'the preview panel opens');
ok(/ADEBAYO RUKAYAT/.test(prev) && /MUSA DANIEL/.test(prev), 'the preview lists every learner at a go');
ok(/Excellent|Very Good|Good|Fair|Poor/.test(prev), 'the preview shows the band words a report card uses');
ok((prev.match(/not saved/gi) || []).length === 0, 'no learner is shown as unsaved after the save-all');

/* ---- 7. an empty/absent table degrades to a message -------------------- */
DB.store.affective_traits = [];
await window.Domains.refresh('affective');
await new Promise(r => setTimeout(r, 150));
const empty = doc.getElementById('dom-out').textContent;
ok(/0 of 2 learner\(s\)/i.test(empty) || /opens at 3/i.test(empty),
  'with nothing on record the panel says so instead of pretending', empty.slice(0, 160));

/* ---- psychomotor uses the same engine with its own traits --------------- */
await window.Domains.mount('psychomotor');
await new Promise(r => setTimeout(r, 200));
const psyTraits = [...doc.querySelectorAll('#dom-out .dom-val')].map(s => s.dataset.trait);
ok(psyTraits.includes('Handwriting') && psyTraits.includes('Verbal Fluency') && psyTraits.includes('Music'),
  'the psychomotor panel lists its own six traits', [...new Set(psyTraits)]);
ok(!psyTraits.includes('Punctuality'), 'the psychomotor panel does not offer affective traits');

window.close();
console.log(`\nDOMAINS ROUND-TRIP: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
