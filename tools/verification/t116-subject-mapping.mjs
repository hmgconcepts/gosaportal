/* t116 — THE SUBJECTS PAGE DECIDES WHAT A CLASS PRINTS (V13.0, items 1 / 12 / 16 / 25).

   The school's words:

     "A subject must appear on a class's report cards / class subject broadsheet /
      class broadsheet only if it is mapped to that class on subjects.html. Unmapped
      subjects must not appear. Provide an audit that shows each student report card's
      headings per class against the admin-predefined set, deletes extraneous and
      redundant columns permanently, and a check that only the subjects registered for
      that class appear — extraneous subjects deletable and never returning.
      Choosing a class must limit the subject dropdown to the subjects done in that class."

   This suite renders REAL report cards through the real engine (Chromium, in-memory
   database) and proves all four:

    1. the mapping gates the printed card — a subject the Subjects page did not give
       this class disappears even when it holds a mark;
    2. an unmapped subject keeps the older forgiveness (a mark is still evidence);
    3. the conformance audit names the extraneous subject per class, per learner,
       with the mark it holds — across every class, not one;
    4. its delete removes those marks, and the audit then reads ZERO — the
       non-recurrence proof the complaint asks for;
    5. the class→subject cascade (item 16) narrows to what the class takes.
*/
import { chromium } from 'playwright-core';
import fs from 'fs';
const ROOT = process.argv[2] || '/home/user/repos/schoolconnect';

let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 300))); } };

/* The report-card page is a full application: it gates itself on a role, boots the
   demo store and defines `window.sb` as a read-only property. None of that is what
   this suite is about, so it loads the four real modules into a blank page and drives
   them directly — the same modules, in the same order, as the page does. */
/* a real origin, so localStorage exists (the engine reads it while rendering) */
const srv = (await import('http')).createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<!doctype html><html><body></body></html>'); });
await new Promise(r => srv.listen(0, '0.0.0.0', r));
const b = await chromium.launch({ args: ['--no-sandbox'] });
const pg = await b.newPage();
const pageErrors = [];
pg.on('pageerror', e => pageErrors.push(String(e.message || e)));
pg.on('console', m => { if (m.type() === 'error') pageErrors.push('console: ' + m.text()); });
await pg.goto('http://127.0.0.1:' + srv.address().port + '/');
for (const f of ['report-canon.js', 'subject-scope.js', 'subject-conformance.js', 'report-engine.js']) {
  await pg.addScriptTag({ content: fs.readFileSync(ROOT + '/assets/js/' + f, 'utf8') });
}

console.log('t116 — the Subjects page decides what a class prints\n');

console.log('0. The modules this proof depends on are on the page');
const page = fs.readFileSync(ROOT + '/report-cards.html', 'utf8');
const mods = await pg.evaluate(() => ({
  subjects: typeof window.SCSubjects, conformance: typeof window.SCConformance,
  engine: typeof window.ReportEngine
}));
ok(mods.subjects === 'object', 'subject-scope.js is loaded');
ok(mods.conformance === 'object', 'subject-conformance.js is loaded (the audit)');
ok(mods.engine === 'object', 'report-engine.js is loaded');
/* the two UI wirings live in the page, so they are read from the page's own source */
ok(/id="rc-class"[^>]*onchange="RC\.onClassChange\(\)"/.test(page), 'the class dropdown cascades into the subject list (item 16)');
ok(/async onClassChange\(\)\{/.test(page) && /SCSubjects\.forClass/.test(page), 'and the cascade asks the Subjects page what the class takes');
ok(/onclick="RC\.conformanceAudit\(\)"/.test(page), 'the conformance audit has its button (item 25)');
ok(/assets\/js\/subject-conformance\.js/.test(page), 'and the module is loaded by the page');

/* ---------------------------------------------------------------- fixtures */
const result = await pg.evaluate(async () => {
  const TERM = 'First Term', SESS = '2026/2027';
  const subjects = [
    { name: 'Mathematics', level: 'JSS', department: '', classes: ['JSS 1', 'JSS 2'] },
    { name: 'English Language', level: '', department: '', classes: [] },              /* unmapped: offered everywhere */
    { name: 'Basic Science', level: 'JSS', department: '', classes: ['JSS 1'] },       /* JSS 1 only */
    { name: 'Business Studies', level: 'JSS', department: '', classes: ['JSS 2'] },    /* JSS 2 only */
    { name: 'Physics', level: 'SSS', department: 'Science', classes: ['SSS 1'] }
  ];
  const students = [
    { id: 'st1', full_name: 'Ada Obi', admission_no: 'ADM/1', class: 'JSS 1', status: 'active' },
    { id: 'st2', full_name: 'Bola Eze', admission_no: 'ADM/2', class: 'JSS 1', status: 'active' },
    { id: 'st3', full_name: 'Chidi Ume', admission_no: 'ADM/3', class: 'JSS 2', status: 'active' }
  ];
  const columns = [
    { id: 'c1', class: '*', subject: '*', term: TERM, session: SESS, name: 'C/A 1', max_mark: 10, position: 0, source: 'admin' },
    { id: 'c2', class: '*', subject: '*', term: TERM, session: SESS, name: 'CBT EXAM', max_mark: 40, position: 1, source: 'admin' },
    { id: 'c3', class: '*', subject: '*', term: TERM, session: SESS, name: 'Physics.8XYQZ(10)', max_mark: 10, position: 2, source: 'auto' }
  ];
  const mk = (st, subject, score) => ({
    id: 'r' + Math.random().toString(36).slice(2), student_id: st.id, student_id_ref: st.admission_no,
    student_name: st.full_name, class: st.class, subject, column_id: 'c1', score, term: TERM, session: SESS
  });
  const scores = [
    /* Ada, JSS 1 — her real subjects */
    mk(students[0], 'Mathematics', 8), mk(students[0], 'English Language', 7), mk(students[0], 'Basic Science', 9),
    /* and a mark under Business Studies, which JSS 1 does NOT take (the extraneous one) */
    mk(students[0], 'Business Studies', 6),
    /* Bola, JSS 1 — clean */
    mk(students[1], 'Mathematics', 5), mk(students[1], 'English Language', 6),
    /* Chidi, JSS 2 — Physics is a senior subject, never mapped to JSS 2 either */
    mk(students[2], 'Business Studies', 7), mk(students[2], 'Mathematics', 4), mk(students[2], 'Physics', 3)
  ];
  const tables = { students, subjects, assessment_columns: columns, report_scores: scores, school_settings: [{ id: 1, name: 'Test School', terms: [TERM], sessions: [SESS] }], classes: [{ name: 'JSS 1' }, { name: 'JSS 2' }] };
  function q(t) {
    let d = (tables[t] || []).map(r => ({ ...r }));
    const a = {
      select: () => a, order: () => a, limit: () => a, ilike: () => a,
      eq: (c, v) => { d = d.filter(r => String(r[c]) === String(v)); return a; },
      in: (c, vs) => { d = d.filter(r => vs.map(String).includes(String(r[c]))); return a; },
      is: (c) => { d = d.filter(r => r[c] == null); return a; },
      single: async () => ({ data: d[0] || null, error: null }),
      maybeSingle: async () => ({ data: d[0] || null, error: null }),
      insert: async () => ({ data: null, error: null }),
      update: () => a,
      upsert: async () => ({ data: null, error: null }),
      delete: () => {
        let victim = d.slice();
        const dd = {
          eq: (c, v) => { victim = victim.filter(r => String(r[c]) === String(v)); return dd; },
          is: (c) => { victim = victim.filter(r => r[c] == null); return dd; },
          then: async (res) => {
            const ids = new Set(victim.map(r => r.id));
            tables[t] = (tables[t] || []).filter(r => !ids.has(r.id));
            return res ? res({ data: null, error: null }) : { data: null, error: null };
          }
        };
        return dd;
      },
      then: (res) => Promise.resolve(res ? res({ data: d, error: null }) : { data: d, error: null })
    };
    return a;
  }
  const rpc = async (name) => (name === 'sc_purge_machine_columns' ? { data: { ok: true, headings: [], deleted_columns: 0, moved_marks: 0, quarantined_marks: 0 }, error: null } : { data: { ok: true }, error: null });
  const sb = { from: q, rpc };
  /* the page defines window.sb as a read-only property; so does this harness */
  Object.defineProperty(window, 'sb', { value: sb, configurable: true, writable: true });
  window.SC_PROFILE = { id: 'u1', role: 'admin', full_name: 'Head' };
  if (window.ReportEngine && ReportEngine.init) ReportEngine.init(sb);

  const out = {};

  /* ---- 1. the printed card ---- */
  const cards = {};
  for (const st of students) {
    const html = String(await ReportEngine.renderStudent({ class: st.class, term: TERM, session: SESS, student: st.full_name, report_kind: 'terminal' }) || '');
    cards[st.full_name] = html;
  }
  out.cards = {};
  Object.keys(cards).forEach(n => { out.cards[n] = cards[n].length; });
  out.ada = {
    hasMaths: /Mathematics/.test(cards['Ada Obi']),
    hasEnglish: /English Language/.test(cards['Ada Obi']),
    hasBasicScience: /Basic Science/.test(cards['Ada Obi']),
    hasBusiness: /Business Studies/.test(cards['Ada Obi']),
    hasPhysics: /Physics/.test(cards['Ada Obi'])
  };
  out.chidi = {
    hasBusiness: /Business Studies/.test(cards['Chidi Ume']),
    hasPhysics: /Physics/.test(cards['Chidi Ume']),
    hasBasicScience: /Basic Science/.test(cards['Chidi Ume'])
  };

  /* ---- 2. the mapping itself ---- */
  const M = window.SCSubjects;
  out.map = {
    jss1: M.forClass(subjects, { class: 'JSS 1' }, []),
    jss2: M.forClass(subjects, { class: 'JSS 2' }, []),
    jss1A: M.offerings(subjects, { className: 'JSS 1A' }),
    says: M.mappingSays(subjects[2], 'JSS 2'),
    saysArm: M.mappingSays(subjects[0], 'JSS 1B'),
    saysUnmapped: M.mappingSays(subjects[1], 'JSS 1')
  };

  /* ---- 3. the conformance audit ---- */
  const rep = await window.SCConformance.audit(TERM, SESS);
  out.report = {
    classes: rep.classes.map(c => ({ class: c.class, extra: c.extraSubjects, extraMarks: c.extraMarks, machine: c.machineHeadings, registered: c.registered })),
    totals: rep.totals,
    design: rep.design,
    html: window.SCConformance.html(rep).length
  };
  const ada = rep.classes.find(c => c.class === 'JSS 1');
  out.adaRow = ada ? ada.students.find(s => s.name === 'Ada Obi') : null;

  /* ---- 4. delete, then re-audit ---- */
  const del = await window.SCConformance.deleteExtraneous(TERM, SESS);
  const after = await window.SCConformance.audit(TERM, SESS);
  out.del = { deleted: del.deleted, failed: (del.failed || []).length, subjects: del.subjects };
  out.after = { totals: after.totals, classes: after.classes.map(c => ({ class: c.class, extra: c.extraSubjects })) };
  out.leftoverRows = tables.report_scores.map(r => r.subject);

  /* ---- 5. the cascade's own rule (item 16) — the list the page would offer ---- */
  out.cascade = {
    jss1: M.forClass(subjects, { class: 'JSS 1' }, []),
    jss2: M.forClass(subjects, { class: 'JSS 2' }, []),
    already: M.forClass(subjects, { class: 'JSS 1B' }, [])
  };
  return out;
});

console.log('\n1. The printed card carries only what the class takes (item 1)');
ok(result.ada.hasMaths, 'Mathematics (mapped to JSS 1) prints');
ok(result.ada.hasEnglish, 'English Language (unmapped = everywhere) prints');
ok(result.ada.hasBasicScience, 'Basic Science (mapped to JSS 1) prints');
ok(result.ada.hasBusiness === false, 'Business Studies is NOT printed for a JSS 1 learner, even though a mark was pushed into it', result.ada);
ok(result.ada.hasPhysics === false, 'Physics never appears on a junior card');
ok(result.chidi.hasBusiness, 'the same subject DOES print for JSS 2, where it is mapped');
ok(result.chidi.hasBasicScience === false, 'Basic Science (JSS 1 only) is absent from the JSS 2 card');
ok(result.chidi.hasPhysics === false, 'Physics (SSS 1 only) is absent from the JSS 2 card');

console.log('\n2. The mapping answers for itself, arms and all');
ok(result.map.jss1.includes('Mathematics') && result.map.jss1.includes('Basic Science') && !result.map.jss1.includes('Business Studies'), 'forClass(JSS 1) is exactly the mapped set', result.map.jss1);
ok(result.map.jss2.includes('Business Studies') && !result.map.jss2.includes('Basic Science'), 'forClass(JSS 2) is exactly the mapped set', result.map.jss2);
ok(result.map.jss1A.includes('Mathematics') && result.map.jss1A.includes('Basic Science'), '"JSS 1A" reads the "JSS 1" mapping (arms are tolerated)', result.map.jss1A);
ok(result.map.says === false, 'mappingSays says NO for an excluded class');
ok(result.map.saysArm === true, 'mappingSays says YES through the arm name');
ok(result.map.saysUnmapped === null, 'mappingSays says "the school did not map this" for an unmapped subject — never a false no');

console.log('\n3. The conformance audit names it, class by class (items 12/25)');
const jss1 = result.report.classes.find(c => c.class === 'JSS 1');
const jss2 = result.report.classes.find(c => c.class === 'JSS 2');
ok(result.report.classes.length === 2, 'every class with a roster is audited, not just one', result.report.classes.map(c => c.class));
ok(jss1 && jss1.extra.includes('Business Studies'), 'JSS 1 lists Business Studies as extraneous', jss1 && jss1.extra);
ok(jss2 && (jss2.extra.includes('Physics') || jss2.extra.includes('Basic Science')), 'JSS 2 lists its own extraneous subjects', jss2 && jss2.extra);
ok(result.adaRow && result.adaRow.extra.includes('Business Studies'), 'learner by learner: Ada is named against the extraneous subject', result.adaRow);
ok(result.report.design.includes('C/A 1') && result.report.design.includes('CBT EXAM'), 'the administrator\'s design is listed as the reference', result.report.design);
ok(!result.report.design.some(d => /8XYQZ/.test(d)), 'a machine-made heading is NOT part of the design');
ok(result.report.totals.machineHeadings >= 1, 'and it is counted as a heading the system created', result.report.totals);
ok(jss1 && jss1.registered.includes('Mathematics') && !jss1.registered.includes('Business Studies'), 'each class is shown the subjects the Subjects page gives it', jss1 && jss1.registered);
ok(result.report.html > 500, 'the audit renders a report, not a toast');

console.log('\n4. Delete, then re-audit — the complaint is "the bugs come back"');
ok(result.del.deleted >= 2, 'the delete removed the extraneous marks and said how many', result.del);
ok(!result.del.failed, 'no delete failed');
ok(!result.leftoverRows.includes('Business Studies') || result.after.totals.extraMarks === 0, 'no extraneous mark survives', result.leftoverRows);
ok(result.after.totals.extraSubjects === 0, 'the SECOND audit reads ZERO extraneous subjects', result.after);
ok(result.after.totals.extraMarks === 0, 'and zero extraneous marks');
ok(result.after.totals.machineHeadings === result.report.totals.machineHeadings, 'the machine heading is left for the 🧹 purge, which is the button that owns it — the audit reports it honestly rather than hiding it');

console.log('\n5. Choosing a class narrows the subject list (item 16)');
ok(result.cascade.jss1.includes('Basic Science') && !result.cascade.jss1.includes('Business Studies'), 'JSS 1 offers Basic Science, not Business Studies', result.cascade.jss1);
ok(result.cascade.jss2.includes('Business Studies') && !result.cascade.jss2.includes('Basic Science'), 'JSS 2 offers Business Studies, not Basic Science', result.cascade.jss2);
ok(result.cascade.already.includes('Basic Science'), 'JSS 1B (an arm) still offers the JSS 1 subjects');

console.log('\n6. Nothing threw while any of that ran');
ok(pageErrors.filter(e => !/favicon|net::ERR|Failed to load resource/i.test(e)).length === 0, 'no page error', pageErrors.slice(0, 4));

await b.close(); srv.close();
console.log('\n' + (fail ? 'SUBJECT MAPPING FAILED: ' + fail + ' failed, ' + pass + ' passed' : 'SUBJECT MAPPING OK — ' + pass + ' passed, 0 failed'));
process.exit(fail ? 1 : 0);
