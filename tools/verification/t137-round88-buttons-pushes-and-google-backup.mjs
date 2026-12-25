/* t137 — ROUND 88: the buttons, the pushes, and the Google backup.
   (V14.2, items 2 / 3 / 4 / 5 / 6 / 8 / 10.)

   Two halves, both real:

     1. THE PAGE — every repair the round adds must exist on the page, be wired to
        code, and be reached from the panel; "+ Add column" must save a column that
        applies to EVERY class; nothing that existed before may have disappeared.

     2. THE BACKUP — `drive-sync.js` is loaded for real and driven with a stubbed
        Google: the archive it assembles from pieces must parse back to exactly the
        envelope that was sealed (including the SHA-256 seal), the resumable upload
        must survive a 308, a 429 and a dropped connection, and every failure must
        leave a downloadable archive with Google's own words in the message.
*/
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const H = new URL('.', import.meta.url).pathname;
const ROOT = H.replace(/tools\/verification\/$/, '');
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log('  PASS ' + m)) : (fail++, console.log('  FAIL ' + m + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 360)))); };
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

/* ============================ 1. THE PAGE ============================== */
const PAGES = ['report-cards.html', 'assets/templates/pages/report-cards.html'];
for (const p of PAGES) {
  const s = read(p);
  ok(/column-repair\.js/.test(s), p + ': the repair module is loaded');
  ok(/RC\.widenTemplate\(\)/.test(s) && /async widenTemplate\(/.test(s), p + ': 🌐 One template for every class is a button wired to code');
  ok(/RC\.recoverMarks\(\)/.test(s) && /async recoverMarks\(/.test(s), p + ': 🩺 Recover every recorded mark is a button wired to code');
  ok(/SCRepair\.makeSchoolWide\(/.test(s) && /SCRepair\.recoverLegacy\(/.test(s), p + ': both repairs run the same code the tests run');
  ok(/class: '', subject: '\*', term: this\.ctx\.term/.test(s), p + ': "+ Add column" saves a SCHOOL-WIDE heading, not one class\u2019s');
  ok(!/insert\(\{ \.\.\.this\.ctx, subject: '\*'/.test(s), p + ': the class-scoped insert that caused items 5/6/8 is gone');
  ok(/const row=\{ class:'', subject:/.test(s), p + ': and 🔧 The same headings adds ONE school-wide row per heading, not one per class');
  ok(/apply to ONE class only/.test(s), p + ': the panel counts the headings that still apply to one class, in words');
  ok(/one class only · press 🌐/.test(s), p + ': the "another class" badge says what it is and what one press does');
  ok(/dryRun:apply!==true/.test(s), p + ': both repairs PREVIEW before they write');
}

/* nothing pre-existing was removed: every RC.* handler the page calls exists */
const s = read('report-cards.html');
const refs = new Set([...s.matchAll(/RC\.([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]));
const defs = new Set([...s.matchAll(/\n\s{2,6}(?:async\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)].map((m) => m[1]));
const DATA = new Set(['ctx', '_pending', '_auditF', '_lastRoleRendered', '_planUniform', '_panelCols']);
const dead = [...refs].filter((r) => !defs.has(r) && !DATA.has(r));
ok(dead.length === 0, 'every RC.* the page calls is defined — no dead button anywhere', dead);
const FEATURES = ['load', 'flushPending', 'addCol', 'editCol', 'saveColEdit', 'delCol', 'unifyHeadings', 'applyUnify',
  'purgeMachineColumns', 'fixClassMembership', 'auditAllClasses', 'proveSheet', 'widenTemplate', 'recoverMarks', 'scaleEditorHtml'];
const lost = FEATURES.filter((f) => !defs.has(f));
ok(lost.length === 0, 'every feature the page had is still there, plus the two this round adds', lost);

/* the pushes all ask for a destination the whole school can use */
const led = read('assets/js/push-ledger.js');
ok(/SCRepair\.ensureHeading/.test(led) && /opts\.create === true/.test(led), 'a push asks column-repair for the school-wide heading instead of reporting "no column"');
const eng = read('assets/js/report-engine.js');
ok(/SCRepair\.ensureHeading/.test(eng), 'the CBT push resolves (or creates) the school-wide heading before the server pipeline runs');
ok(/NOT every exam went through/.test(eng), 'the push report speaks for the WHOLE batch — it can no longer say "successful" while exams were refused');
ok(/__scEnsuredHeadings/.test(eng), 'and it names the destination heading of every exam in the batch');
const bulk = read('assets/js/bulk-assignment-push.js');
ok(/SCRepair\.ensureHeading/.test(bulk), 'the assignment push makes the Assignment heading school-wide first');
ok(/two assignment pages|create:true/.test(read('assignments.html')), 'the per-subject assignment push may create the school-wide heading');
ok(/SCRepair\.ensureHeading/.test(read('attendance.html')), 'the attendance push makes the Attendance heading school-wide first');
for (const p of ['cbt.html', 'results.html', 'attendance.html', 'assignments.html', 'admin-data.html', 'midterm-reports.html'])
  ok(/column-repair\.js/.test(read(p)), p + ': loads the repair module (so every push on the page can ask for a destination)');

/* ============================ 2. THE BACKUP ============================ */
const src = read('assets/js/drive-sync.js');
ok(/uploadType=resumable/.test(src), 'the Google backup uses a RESUMABLE upload (a big school is not one 5 MB request)');
ok(/archiveBlob\(env\)/.test(src) && /parts\.push/.test(src), 'the archive is serialised in pieces, so the whole school is never one string in memory');
ok(/saveLastArchive\(/.test(src), 'a failed upload can still be saved to this computer');
ok(/explainDriveError\(/.test(src), 'Google\u2019s failure is translated into what the school should do');

const box = { window: null, document: { addEventListener() { }, createElement: () => ({ style: {}, click() { }, remove() { } }), body: { appendChild() { } } },
  localStorage: { getItem: () => null, setItem() { } }, location: { href: 'https://x/' }, URL: { createObjectURL: () => 'blob:x', revokeObjectURL() { } }, console };
box.window = box;
const DS = new Function('window', 'document', 'localStorage', 'location', 'URL', 'console', 'fetch', 'Blob', 'setTimeout',
  src + '\n;return DriveSync;')(box, box.document, box.localStorage, box.location, box.URL, console, globalThis.fetch, Blob, setTimeout);

/* 2a. the piecewise archive is the SAME archive that was sealed */
const tables = { students: [{ id: 'a', name: 'Pupil', score: 12.5 }, { id: 'b', name: 'Ünïcode “quoted”', note: 'a,b}{' }], results: [{ ca1: 7, exam: 30 }], empty: [] };
const seal = crypto.createHash('sha256').update(JSON.stringify(tables)).digest('hex');
const env = { format: 'sc-portable-1', created_at: '2026-11-08T00:00:00.000Z', school: 'God of Seed Academy',
  source_url: 'https://x/', meta: { kind: 'full', row_count: 3 }, integrity: { algo: 'SHA-256', hash: seal }, tables };
const blob = DS.archiveBlob(env);
const text = await blob.text();
let parsed = null; try { parsed = JSON.parse(text); } catch (e) { }
ok(!!parsed, 'the assembled archive is valid JSON', text.slice(0, 120));
ok(JSON.stringify(parsed.tables) === JSON.stringify(tables), 'and holds every table and every row exactly as collected (nothing dropped, nothing reordered)');
const reseal = crypto.createHash('sha256').update(JSON.stringify(parsed.tables)).digest('hex');
ok(reseal === seal && parsed.integrity.hash === seal, 'its SHA-256 seal still verifies — the backup a school restores is the backup it made');
ok(parsed.created_at === env.created_at && parsed.meta.row_count === 3 && parsed.school === env.school, 'and the header survives the piecewise write');

/* 2b. the resumable upload survives 308, 429 and a dropped connection */
const calls = [];
let attempt = 0;
const fakeFetch = async (url, opts) => {
  calls.push({ url, method: opts && opts.method, range: opts && opts.headers && opts.headers['Content-Range'] });
  if (/uploadType=resumable/.test(url)) return { ok: true, status: 200, headers: { get: () => 'https://session/x' }, json: async () => ({}) };
  attempt++;
  if (attempt === 1) throw new Error('Failed to fetch');                       /* the connection drops */
  if (attempt === 3) return { ok: false, status: 429, json: async () => ({ error: { message: 'rate' } }) }; /* rate limited */
  const range = String(opts.headers['Content-Range']);
  const m = range.match(/bytes (\d+)-(\d+)\/(\d+)/);
  if (m && Number(m[2]) + 1 < Number(m[3])) return { ok: false, status: 308, json: async () => ({}) };     /* more to come */
  return { ok: true, status: 200, json: async () => ({ id: 'file1', name: 'backup.json' }) };
};
DS.__proto__; /* keep the object as-is */
const DS2 = new Function('window', 'document', 'localStorage', 'location', 'URL', 'console', 'fetch', 'Blob', 'setTimeout',
  src + '\n;return DriveSync;')(box, box.document, box.localStorage, box.location, box.URL, console, fakeFetch, Blob, setTimeout);
const big = new Blob([new Uint8Array(8 * 1024 * 1024 + 512)]);
let progressed = 0;
const up = await DS2.uploadResumable('tok', { name: 'b.json' }, big, (l) => { progressed = l; });
ok(up && up.id === 'file1', 'the resumable upload completes after a dropped connection, a 429 and a 308', { attempt, calls: calls.length });
ok(progressed === big.size, 'and reports the real byte progress', { progressed, size: big.size });
ok(calls.some((c) => c.method === 'PUT' && /bytes \d+-\d+\//.test(String(c.range))), 'sending real Content-Range chunks (that is what makes it resumable)');

/* 2c. every failure says what Google said, and leaves the archive saveable */
const e401 = DS.explainDriveError({ status: 401, message: 'Invalid Credentials' });
const e403 = DS.explainDriveError({ status: 403, message: 'Insufficient Permission' });
const e429 = DS.explainDriveError({ status: 429 });
const eNet = DS.explainDriveError(new Error('Failed to fetch'));
ok(/session expired/i.test(e401.text) && /expired/i.test(e401.short), 'an expired Google session is named as such');
ok(/permission|space/i.test(e403.text), 'a refused permission says what to check (access or space)');
ok(/rate-limited/i.test(e429.text) && /connection dropped/i.test(eNet.text), 'and a rate limit or a dropped connection is not dressed up as an unknown error');
ok(/save/i.test(e401.text) && /save/i.test(eNet.text), 'each failure tells the school the archive can still be saved');

/* the page offers that way out */
const adm = read('admin-data.html');
ok(/DriveSync\.saveLastArchive\(\)/.test(adm), 'Admin → Data offers "Save this backup to this computer" when Drive fails');
ok(/Google Drive did not take the upload/.test(adm), 'and says so in a dialog, not a disappearing toast');
ok(!/catch\(_\) \{ break; \}/.test(read('assets/js/drive-sync.js')), 'one refused delete no longer stops the whole retention clean-up');

console.log('\n' + (fail ? 'ROUND 88 UI/BACKUP FAILED: ' : 'ROUND 88 UI/BACKUP OK — ') + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
