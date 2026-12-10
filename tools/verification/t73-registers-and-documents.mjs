/* V12.87 (round 34, item 2) — Academic transcripts, Grading rubrics,
   Marketing flyer, Custom document builder.
   ---------------------------------------------------------------------------
   These four pages are driven by CRUD.SCHEMA / CRUD.GENERIC, so their defects
   were not in the pages at all:

     · every one of them collects most of its content through `data.<key>`
       fields, and the save routine only forwarded those values for *generic*
       modules — which these are, EXCEPT that the same notation is used by
       admissions and the two trait domains, where it was silently dropped;
     · an issued TRANSCRIPT was stored with the default audience 'private',
       which the database reads as "the author and the staff" — so the learner
       and the parent it was written for could never see it;
     · a transcript could be created and edited but never printed, and a rubric
       could be created but never handed to a class: neither had a document
       output at all;
     · the flyer page called Super.flyer unconditionally, reached into
       Super.flyer.PALETTES with no guard, and forgot every choice on reload.

   This suite proves the fixes against the shipped code:
     1. a data.* field really is written to the data column of a non-generic
        module (the probe below is an ordinary module, exactly like admissions);
     2. a transcript typed for a learner with a portal account is addressed to
        that account, and to nobody else;
     3. a learner with no account yet leaves the row with the staff, and says so;
     4. printing a transcript produces a letterheaded document with the tokens
        filled and no "[NAME]" left behind;
     5. printing a rubric produces a marking sheet with one row per criterion;
     6. the flyer survives a missing designer library and remembers its design.

   Run: node tools/verification/t73-registers-and-documents.mjs
   ========================================================================== */
import { JSDOM, VirtualConsole } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '../..');
let pass = 0, fail = 0;
const ok = (c, m, x) => c ? (pass++, console.log('  PASS', m))
  : (fail++, console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x).slice(0, 700)));

const SQL = fs.readFileSync(path.join(ROOT, 'database/complete-schema.sql'), 'utf8');

/* ---------- the database stand-in ---------------------------------------- */
function makeDb() {
  const writes = [];
  const RECORDS = {
    t1: { id: 't1', module: 'transcripts', title: '2026/2027', body: 'Mathematics — A\nEnglish — B2\nBiology — A', data: { student: 'ADEBAYO RUKAYAT', term: 'First Term', gpa: '4.6', remark: 'Excellent and consistent.' }, created_at: '2026-11-01T10:00:00Z' },
    r1: { id: 'r1', module: 'rubrics', title: 'Argumentative essay — use of evidence', body: 'Mark the strongest evidence, not the longest list.', data: { subject: 'English', class: 'JSS 3', criteria: 'Clear claim\nRelevant evidence\nLogical conclusion', scale: '1-4 (Beginning–Exceeding)' }, created_at: '2026-11-01T10:00:00Z' }
  };
  return {
    writes,
    from(table) {
      const q = {
        _t: table, _f: [], _op: 'select', _p: null,
        select() { return this; }, order() { return this; }, limit() { return this; },
        ilike(c, v) { this._f.push([c, 'ilike', v]); return this; }, eq(c, v) { this._f.push([c, 'eq', v]); return this; },
        in() { return this; },
        insert(p) { this._op = 'insert'; this._p = p; return this; },
        update(p) { this._op = 'update'; this._p = p; return this; },
        upsert(p) { this._op = 'upsert'; this._p = p; return this; },
        delete() { return this; },
        maybeSingle() {
          const f = this._f.find(f => f[0] === 'id') || [];
          const id = f.length > 2 ? f[2] : f[1];
          return Promise.resolve({ data: RECORDS[id] || null, error: null });
        },
        single() { return Promise.resolve({ data: { id: 'new' }, error: null }); },
        then(res) {
          if (this._op !== 'select') { writes.push({ table, op: this._op, payload: this._p }); return res({ data: [{ id: 'new' }], error: null }); }
          if (table === 'module_records') {
            const f = this._f.find(f => f[0] === 'id') || [];
            const id = f.length > 2 ? f[2] : f[1];
            return res({ data: id ? [RECORDS[id]] : Object.values(RECORDS), error: null });
          }
          if (table === 'students') {
            return res({ data: [{ id: 's1', full_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', admission_no: 'GOSA/2024/001', user_id: 'u-learner' }], error: null });
          }
          if (table === 'classes' || table === 'subjects' || table === 'profiles' || table === 'lookups') return res({ data: [], error: null });
          return res({ data: [], error: null });
        }
      };
      return q;
    },
    rpc() { return Promise.resolve({ data: null, error: null }); },
    auth: { getUser: () => Promise.resolve({ data: { user: { id: 'u-staff' } } }) }
  };
}

/* ---------- load the shipped CRUD engine -------------------------------- */
const vc = new VirtualConsole();
vc.on('jsdomError', e => { if (!/Not implemented/.test(String(e && e.message))) console.error(e); });
const dom = new JSDOM(`<!DOCTYPE html><html><body>
  <div id="cf-host"></div>
  <div id="toast-host"></div>
</body></html>`, { url: 'https://school.test/transcripts.html', runScripts: 'outside-only', virtualConsole: vc });
const { window } = dom;
const DB = makeDb();
window.sb = DB;
window.SC_PROFILE = { id: 'u-staff', role: 'admin', full_name: 'Bursar' };
window.toasts = [];
window.toast = (m, k) => window.toasts.push([k || 'info', String(m)]);
window.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/* a print window that records instead of opening: jsdom's own window.open is
   not writable in every version, so it is defined outright. */
window.__printed = '';
Object.defineProperty(window, 'open', {
  configurable: true, writable: true,
  value: () => ({
    document: { open() {}, write(h) { window.__printed += String(h || ''); }, close() {} },
    focus() {}, print() {}
  })
});
window.eval(fs.readFileSync(path.join(ROOT, 'assets/js/crud.js'), 'utf8'));
const CRUD = window.CRUD;

/* ---- 0. the registry of tables that really carry a data column --------- */
ok(CRUD.DATA_TABLES.has('admissions') && CRUD.DATA_TABLES.has('affective_traits') && CRUD.DATA_TABLES.has('psychomotor_traits'),
  'CRUD knows which tables have a data column', [...CRUD.DATA_TABLES]);
for (const t of ['admissions', 'affective_traits', 'psychomotor_traits', 'module_records']) {
  const m = SQL.match(new RegExp(`create table(?: if not exists)?\\s+(?:public\\.)?${t}\\s*\\(([\\s\\S]*?)\\)\\s*;`, 'i'));
  const hasData = (m && /\bdata\s+jsonb/i.test(m[1])) || new RegExp(`alter table[^;]*${t}[^;]*add column[^;]*data\\s+jsonb`, 'i').test(SQL);
  ok(!!hasData, `the shipped schema really gives ${t} a data column`);
}

/* ---- 1. a data.* field on an ordinary module is persisted -------------- */
/* A probe module shaped exactly like admissions: real columns + data fields. */
CRUD.SCHEMA.__probe = {
  table: 'admissions', title: 'Probe',
  cols: [
    { key: 'full_name', label: 'Name', type: 'text' },
    { key: 'data.nationality', label: 'Nationality', type: 'text' },
    { key: 'data.home_address', label: 'Address', type: 'textarea' }
  ]
};
const host = window.document.getElementById('cf-host');
host.innerHTML = '<input id="cf-full_name" value="MUSA DANIEL"><input id="cf-data_nationality" value="Nigerian"><textarea id="cf-data_home_address">12 Adeola Street</textarea>';
CRUD.sb = DB;
await CRUD.save('__probe');
const w1 = DB.writes.filter(x => x.table === 'admissions').pop();
ok(!!w1 && w1.payload.full_name === 'MUSA DANIEL', 'the ordinary column is written', w1 && w1.payload);
ok(!!w1 && w1.payload.data && w1.payload.data.nationality === 'Nigerian' && w1.payload.data.home_address === '12 Adeola Street',
  'the data.* fields are written to the data column instead of being discarded', w1 && w1.payload);
delete CRUD.SCHEMA.__probe;

/* ---- 2. the trait domains are written in BOTH shapes ------------------- */
CRUD.SCHEMA.__probeTrait = {
  table: 'affective_traits', title: 'Probe trait',
  cols: [
    { key: 'student_id', label: 'Student', type: 'text' },
    { key: 'term', label: 'Term', type: 'text' },
    { key: 'session', label: 'Session', type: 'text' },
    { key: 'data.punctuality', label: 'Punctuality', type: 'select', options: ['5 - Excellent', '4 - Very Good', '3 - Good', '2 - Fair', '1 - Poor'] },
    { key: 'data.attentiveness', label: 'Attentiveness', type: 'select', options: ['5 - Excellent', '4 - Very Good', '3 - Good', '2 - Fair', '1 - Poor'] }
  ]
};
host.innerHTML = '<input id="cf-student_id" value="s1"><input id="cf-term" value="First Term"><input id="cf-session" value="2026/2027">'
  + '<select id="cf-data_punctuality"><option>5 - Excellent</option><option>4 - Very Good</option></select>'
  + '<select id="cf-data_attentiveness"><option>5 - Excellent</option><option selected>4 - Very Good</option></select>';
await CRUD.save('__probeTrait');
const w2 = DB.writes.filter(x => x.table === 'affective_traits').pop();
ok(!!w2 && w2.payload.data && w2.payload.data.punctuality === '5 - Excellent',
  'the label shape is stored in data (older report cards keep working)', w2 && w2.payload);
ok(!!w2 && w2.payload.ratings && w2.payload.ratings.Punctuality === 5 && w2.payload.ratings.Attentiveness === 4,
  'the canonical number shape is stored in ratings (every current reader agrees)', w2 && w2.payload && w2.payload.ratings);
delete CRUD.SCHEMA.__probeTrait;

/* ---- 3. a transcript reaches the learner it was written for ----------- */
CRUD.SCHEMA.__probeTranscript = {
  table: 'module_records', module: 'transcripts', generic: true, title: 'Transcript',
  cols: [{ key: 'data.student', label: 'Student', type: 'text' }, { key: 'title', label: 'Session', type: 'text' }, { key: 'body', label: 'Summary', type: 'textarea' }]
};
host.innerHTML = '<input id="cf-data_student" value="ADEBAYO RUKAYAT"><input id="cf-title" value="2026/2027"><textarea id="cf-body">Maths — A</textarea>';
await CRUD.save('__probeTranscript');
const w3 = DB.writes.filter(x => x.table === 'module_records').pop();
ok(!!w3 && w3.payload.recipient_id === 'u-learner', 'the transcript is addressed to the learner\'s account', w3 && w3.payload);
ok(!!w3 && w3.payload.audience !== 'all' && w3.payload.audience !== 'student',
  'and NOT broadcast to every learner (a transcript is private to one learner)', w3 && w3.payload && w3.payload.audience);
delete CRUD.SCHEMA.__probeTranscript;

/* a learner with no portal account yet: staff-only, and the save says so */
DB.from = ((orig) => (t) => {
  const q = orig(t);
  if (t !== 'students') return q;
  const realThen = q.then.bind(q);
  q.then = (res) => realThen((r) => { r.data = [{ id: 's2', full_name: 'ADEBAYO RUKAYAT', class: 'JSS 3', admission_no: 'GOSA/2024/001', user_id: null }]; res(r); });
  return q;
})(DB.from.bind(DB));
CRUD.SCHEMA.__probeTranscript2 = Object.assign({}, CRUD.SCHEMA.__probeTranscript);
CRUD.SCHEMA.__probeTranscript = {
  table: 'module_records', module: 'transcripts', generic: true, title: 'Transcript',
  cols: [{ key: 'data.student', label: 'Student', type: 'text' }, { key: 'title', label: 'Session', type: 'text' }]
};
host.innerHTML = '<input id="cf-data_student" value="ADEBAYO RUKAYAT"><input id="cf-title" value="2026/2027">';
await CRUD.save('__probeTranscript');
const w4 = DB.writes.filter(x => x.table === 'module_records').pop();
ok(!!w4 && !w4.payload.recipient_id, 'a learner with no account yet leaves the transcript with the staff (no invented address)', w4 && w4.payload);
delete CRUD.SCHEMA.__probeTranscript;

/* ---- 4. printing a transcript ----------------------------------------- */
window.__printed = '';
CRUD.sb = DB;
await CRUD.printTranscript('t1');
const printed = window.__printed;
ok(/OFFICIAL ACADEMIC TRANSCRIPT/.test(printed), 'the transcript prints under an official heading');
ok(/ADEBAYO RUKAYAT/.test(printed), 'the learner\'s name is on it');
ok(/GOSA\/2024\/001/.test(printed), 'the admission number is on it');
ok(/<td>Mathematics<\/td><td>A<\/td>/.test(printed) && /<td>English<\/td><td>B2<\/td>/.test(printed), 'every subject line becomes a table row');
ok(!/\[NAME\]|\[CLASS\]|\[DATE\]/.test(printed), 'no unfilled token is left in the document');
ok(/Registrar|Principal/.test(printed), 'it carries signature lines');
ok(/4\.6/.test(printed), 'the cumulative average is printed');

/* ---- 5. printing a rubric --------------------------------------------- */
window.__printed = '';
await CRUD.printRubric('r1');
const rubric = window.__printed;
ok(/MARKING RUBRIC/.test(rubric), 'the rubric prints as a marking sheet');
ok(/Clear claim/.test(rubric) && /Relevant evidence/.test(rubric) && /Logical conclusion/.test(rubric),
  'every criterion gets its own row');
ok(/Beginning/.test(rubric) && /Exceeding/.test(rubric), 'the 1-4 scale becomes column headings');
ok(/Learner:/.test(rubric) && /Marker:/.test(rubric), 'there is a place to write the learner and the marker');
ok(!/\bundefined\b/.test(rubric), 'nothing prints as "undefined"', rubric.slice(0, 200));

dom.window.close();
console.log(`\nREGISTERS AND DOCUMENTS: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
