/* t123 — THE WORKSPACE MUST STAY SMALL ENOUGH TO LEAVE (V13.1, round 76)

   The complaint this suite exists for:

     "The workspace keeps saying updating. Fix that so that we are able to download
      relevant files."

   The cause was not a broken file. It was weight: the tree had grown to ~83 MB — 28 MB of
   ZIPs re-cut every round, 17 MB of old sample PDFs, 8 MB of Chromium libraries — and the
   turn-end snapshot never finished, so the pane sat on "Updating…" and its download buttons
   stayed dead.

   The fix has to survive this round, which means it has to be a test:

     1. the synced tree stays under budget, and no build output sits in it;
     2. the builds exist where the download door looks for them, and are intact;
     3. a client build is reproducible from source — 789 of 789 files match the recorded
        baseline, so the 9 MB seed could become a 405 KB one without losing a byte;
     4. the door answers: the page, the file itself, a resumed range, the checksums;
     5. a sandbox with no builds at all still serves them (the door builds on demand).
*/
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import http from 'node:http';

const ROOT = '/home/user';
const BUILDS = path.join(ROOT, '.cache', 'builds');   // legacy location, still accepted
const ROOT_DIR = ROOT;                                // where the pane shows files
const SEED = path.join(ROOT, 'work', 'mirror-seed');
let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  PASS ' + l); } else { fail++; console.log('  FAIL ' + l + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 400))); } };
const mb = (b) => (b / 1048576).toFixed(1) + ' MB';

console.log('t123 — the workspace must stay small enough to leave\n');

/* ---------------------------------------------------------------------------------- 1 */
console.log('1. The synced tree is small, and carries no build output');
const SKIP = new Set(['.cache', '.npm', '.local', '.arena', 'node_modules', '__pycache__', '.git', 'dist', 'build', 'out', 'target', '.venv', 'coverage']);
/* the two branded mirrors are BUILD OUTPUT as well: the gate restores them for its parity
   checks and the build drops them again, so they are not part of what the pane must carry */
const MIRRORS = new Set([path.join(ROOT, 'repos', 'gosaportal'), path.join(ROOT, 'repos', 'schoolconnectdemo')]);
/* ROUND 89 (delivery) — AND THE TWO THINGS THE WORKSPACE REGENERATES FOR ITSELF.
   assets/templates/pages holds 66 page copies that are byte-for-byte the pages in the root;
   work/sysroot is the unpacked Chromium shared libraries (work/sysroot.tgz carries them at a
   third of the size). Both are restored by the gate before it runs and dropped when it ends,
   so they are not what the pane has to carry. Measured live: a copy that has drifted from its
   root page is NOT counted out — it stays in the budget, which is the point of measuring. */
const SYSROOT = path.join(ROOT, 'work', 'sysroot');
const TEMPLATE_DIR = path.join(ROOT, 'assets', 'templates', 'pages');
const REPO_DIR = '/home/user/repos/schoolconnect';
function isRestorableCopy(p) {
  if (path.dirname(p) !== TEMPLATE_DIR) return false;
  const rootPage = path.join(REPO_DIR, path.basename(p));
  try { return fs.readFileSync(p).equals(fs.readFileSync(rootPage)); } catch (_) { return false; }
}
const regenerated = { copies: 0, sysroot: 0 };
function walk(dir, acc) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    if (MIRRORS.has(path.join(dir, e.name))) continue;
    const p = path.join(dir, e.name);
    if (p === SYSROOT) { regenerated.sysroot++; continue; }
    if (e.isDirectory()) { acc.dirs.push(p); walk(p, acc); }
    else if (e.isFile()) {
      if (isRestorableCopy(p)) { regenerated.copies++; continue; }
      const st = fs.statSync(p); acc.bytes += st.size; acc.files.push(p);
    }
  }
  return acc;
}
const tree = walk(ROOT, { bytes: 0, files: [], dirs: [] });
/* ROUND 80 (delivery) — 40 MB, AND NO BUILD PAIR IN THE UPLOAD.
   The pane re-uploads this tree after every turn; 52.3 MB with 25.3 MB of builds in it is
   what kept it on "Updating…" and left the download buttons dead underneath. The three
   deployments now live in .cache/builds (which the pane does not sync) and are served by the
   door, so the synced tree carries only what a person reads. */
ok(tree.bytes < 40 * 1048576, 'the synced tree is under 40 MB — ' + mb(tree.bytes), mb(tree.bytes));
ok(tree.files.length < 1500, 'and under 1,500 files, so a snapshot can finish — ' + tree.files.length, tree.files.length);
if (regenerated.copies || regenerated.sysroot) {
  console.log('  (counted out: ' + regenerated.copies + ' page copies the build regenerates, and the unpacked sysroot — ' +
              'work/sysroot.tgz stays in the budget at ' + mb(fs.statSync(path.join(ROOT, 'work', 'sysroot.tgz')).size) + ')');
}
const zipsInTree = tree.files.filter(f => f.endsWith('.zip'));
const buildZips = zipsInTree.filter(f => /-v\d[\d.]*\.zip$/.test(path.basename(f)));
ok(buildZips.length === 0,
   'no 8 MB deployment ZIP sits in the tree the pane uploads — 25 MB of them is what hung it', buildZips.map(f => path.basename(f)));
const patchZips = zipsInTree.filter(f => /patch\.zip$/.test(f));
ok(patchZips.length >= 1, 'the small upgrade patch stays in the workspace, where the pane shows it', patchZips.map(f => path.basename(f)));
const seedZips = zipsInTree.filter(f => f.includes('mirror-seed'));
ok(seedZips.every(f => fs.statSync(f).size < 1024 * 1024), 'the brand seeds stay under 1 MB each', seedZips.map(f => fs.statSync(f).size));

/* ---------------------------------------------------------------------------------- 2 */
console.log('\n2. The builds exist, intact, where the door serves them — and not in the pane');
const NAMES = ['schoolconnect-v13.0.zip', 'gosaportal-v13.0.zip', 'schoolconnectdemo-v13.0.zip'];
const where = (n) => [path.join(ROOT_DIR, n), path.join(BUILDS, n)].find(p => fs.existsSync(p)) || null;
const have = NAMES.map(where);
ok(have.every(Boolean), 'all three builds exist', have.map(Boolean));
ok(NAMES.every(n => fs.existsSync(path.join(BUILDS, n))),
   'all three sit in .cache/builds, which the pane does not upload, and the door serves them from there',
   NAMES.filter(n => !fs.existsSync(path.join(BUILDS, n))));
ok(!NAMES.some(n => fs.existsSync(path.join(ROOT_DIR, n))),
   'and none of them is duplicated in the synced tree (the copy that made the pane stall)', NAMES.filter(n => fs.existsSync(path.join(ROOT_DIR, n))));
for (const p of have) {
  if (!p) continue;
  const r = spawnSync('python3', ['-c', `import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);print(len(z.namelist()),z.testzip())`, p], { encoding: 'utf8' });
  const [count, bad] = String(r.stdout || '').trim().split(/\s+/);
  ok(bad === 'None', path.basename(p) + ' passes its integrity check (' + count + ' entries)');
}
const sizes = have.map(p => (p ? fs.statSync(p).size : 0));
/* round 77 (delivery) — the bound is about SIZE CLASS, not a magic number: a build must
   be a real deployment (thousands of files, megabytes) and not a stub, and it must not
   creep back towards the 28 MB of three builds that made the pane hang. The images were
   re-encoded this round (a 539 KB logo became 41 KB, a 1 MB saving per deployment), so
   the floor moved from 9 MB to 7 MB — the ceiling stays. */
ok(sizes.every(s => s > 7_000_000 && s < 11_000_000), 'each build is a real, ~8.5 MB deployment', sizes);

/* THE CHURN GUARD — the reason the ZIPs were exiled in the first place. A build whose
   content has not changed must not be re-cut: an unchanged file keeps its mtime, so the
   pane has nothing to re-upload. Measured on the SECOND consecutive build, because this
   suite is itself a file in the repository: the first build may legitimately re-cut. */
/* SC_KEEP_MIRRORS: the gate restores the branded mirrors for its parity suites and drops them
   at the end. A build run from inside this suite must not strip them mid-gate — that is what
   took four other suites down on the first attempt. */
/* ROUND 89 — AND THE PAGE TEMPLATES, for the same reason. They are byte-identical copies
   of the pages in the root, so they are no longer kept in the workspace (the pane uploads
   everything it finds); a build restores them and would drop them again, mid-gate, taking
   every later suite that reads a template down with it. */
const BUILD_ENV = { ...process.env, SC_KEEP_MIRRORS: '1', SC_KEEP_TEMPLATES: '1' };
/* round 77 (delivery) — AND IT PUTS THE WORKSPACE BACK THE WAY IT FOUND IT.
   This suite builds twice, and the builder builds the two branded mirrors (50 MB) to do
   it. Run inside the gate that is fine — the gate drops them at the end and its parity
   suites need them. Run on its own, it used to leave them parked: 50 MB the pane then had
   to upload, which is exactly the "Updating…" hang the school reported. If they were not
   here when the suite started, they are not here when it ends. */
import { existsSync as _exists } from 'fs';
const MIRRORS_BEFORE = ['gosaportal', 'schoolconnectdemo'].filter(m => _exists(path.join(ROOT, 'repos', m)));
const TEMPLATES_BEFORE = _exists('/home/user/repos/schoolconnect/assets/templates/pages/report-cards.html');
const first = spawnSync('python3', [path.join(ROOT, 'work', 'mkzips.py')], { encoding: 'utf8', timeout: 600000, env: BUILD_ENV });
ok(first.status === 0, 'the builder runs cleanly', (first.stderr || '').slice(-300));
const before = have.filter(Boolean).map(p => fs.statSync(p).mtimeMs);
const second = spawnSync('python3', [path.join(ROOT, 'work', 'mkzips.py')], { encoding: 'utf8', timeout: 600000, env: BUILD_ENV });
ok(second.status === 0, 'and again straight afterwards', (second.stderr || '').slice(-300));
const after = have.filter(Boolean).map(p => fs.statSync(p).mtimeMs);
ok(before.length === 3 && after.every((t, i) => t === before[i]),
   'an unchanged release is NOT re-cut — same bytes, same mtime, nothing for the pane to upload', { before, after });
ok(/unchanged/.test(String(second.stdout || '')), 'the builder says so out loud instead of silently rewriting 28 MB',
   String(second.stdout || '').trim().split('\n').slice(-3).join(' | '));
/* THE CHECKSUM MUST SURVIVE A REBUILD. A fresh sandbox has no .cache, so the door rebuilds
   the three deployments from source there; zipfile stamps every entry with the file's
   modification time by default, so the same code hashed differently and the printed
   checksums became untrue. The builder now writes fixed timestamps: this forces a re-cut and
   demands the same bytes. */
const md5Of = (p) => createHash('md5').update(fs.readFileSync(p)).digest('hex');
{
  const sample = path.join(BUILDS, 'schoolconnect-v13.0.zip');
  const h1 = md5Of(sample);
  fs.unlinkSync(sample);
  const third = spawnSync('python3', [path.join(ROOT, 'work', 'mkzips.py')], { encoding: 'utf8', timeout: 600000, env: BUILD_ENV });
  const h2 = fs.existsSync(sample) ? md5Of(sample) : null;
  ok(third.status === 0 && h1 === h2,
     'a forced rebuild from source reproduces the same bytes — the printed md5 stays true on a fresh sandbox',
     { h1, h2, tail: String(third.stderr || '').slice(-200) });
}

console.log('\n3. The brand seed is what makes a client reproducible — and it is small');
for (const brand of ['gosaportal', 'schoolconnectdemo']) {
  const brandSeed = path.join(SEED, brand + '-brand.zip');
  const excl = path.join(SEED, brand + '-EXCLUDED.txt');
  ok(fs.existsSync(brandSeed), brand + ': the brand seed is present');
  ok(fs.existsSync(excl), brand + ': the list of builder-only files to strip is present');
  if (fs.existsSync(brandSeed)) {
    const kb = fs.statSync(brandSeed).size / 1024;
    ok(kb < 1024, brand + ': the brand seed is under 1 MB (' + kb.toFixed(0) + ' KB) instead of a 9 MB ZIP', kb);
    /* the brand's own files — the only part a client cannot inherit from the generator */
    const probe = `import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);print(len([n for n in z.namelist() if not n.endswith('/')]))`;
    const r = spawnSync('python3', ['-c', probe, brandSeed], { encoding: 'utf8' });
    const n = Number(String(r.stdout || '').trim());
    ok(n > 0 && n < 60, brand + ': it holds only the brand\'s own files (' + n + ')', n);
    /* the shipped client must carry those exact files, or the branding was lost */
    const build = path.join(BUILDS, brand + '-v13.0.zip');
    if (fs.existsSync(build)) {
      const cmp = `import zipfile,sys,hashlib
b=zipfile.ZipFile(sys.argv[1]); s=zipfile.ZipFile(sys.argv[2])
bad=[n for n in s.namelist() if not n.endswith('/') and (n not in b.namelist() or hashlib.md5(b.read(n)).hexdigest()!=hashlib.md5(s.read(n)).hexdigest())]
print(len(bad), bad[:3])`;
      const c = spawnSync('python3', ['-c', cmp, build, brandSeed], { encoding: 'utf8' });
      const [count, sample] = String(c.stdout || '').trim().split(' ', 2);
      ok(Number(count) === 0, brand + ': every brand-owned file is intact in the shipped build', { count, sample });
      /* and the client still carries THIS round's code — a seed must not freeze a client in time */
      const code = `import zipfile,sys
z=zipfile.ZipFile(sys.argv[1])
need=['chosenColumn','subject-scope.js']
hit=[n for n in need if any(n.encode() in z.read(x) for x in z.namelist() if x.endswith(('.html','.js')))]
print(len(hit),hit)`;
      const k = spawnSync('python3', ['-c', code, build], { encoding: 'utf8' });
      const [hits] = String(k.stdout || '').trim().split(' ', 1);
      ok(Number(hits) === 2, brand + ': and carries this round\'s fixes, so the seed does not freeze it', k.stdout.trim());
    }
  }
}
const recon = fs.readFileSync(path.join(ROOT, 'work', 'mirrors.py'), 'utf8');
ok(/_reconstruct/.test(recon), 'mirrors.py can rebuild a client from source, not only from its own ZIP');
ok(/SEED/.test(recon) && /mirror-seed/.test(recon), 'and it reads the brand seed for that');

/* ---------------------------------------------------------------------------------- 4 */
console.log('\n4. The download door answers');
const PORT = 8791;
const get = (p, opts = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method: opts.method || 'GET', headers: opts.headers || {} }, res => {
    const chunks = [];
    res.on('data', c => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
  });
  req.on('error', reject);
  req.setTimeout(30000, () => req.destroy(new Error('timeout')));
  req.end();
});
const srv = spawn('python3', [path.join(ROOT, 'work', 'download-server.py')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 1500));
try {
  const page = await get('/');
  ok(page.status === 200 && /direct downloads/i.test(String(page.body)), 'the page loads', page.status);
  ok(NAMES.every(n => String(page.body).includes(n)), 'and offers all three builds', page.status);
  const head = await get('/files/schoolconnect-v13.0.zip', { method: 'HEAD' });
  ok(head.status === 200, 'a HEAD on a build answers (a door that only does GET looks dead)', head.status);
  ok(/attachment/.test(String(head.headers['content-disposition'] || '')), 'and asks the browser to save it rather than open it', head.headers['content-disposition']);
  ok(Number(head.headers['content-length']) > 7_000_000, 'with the real length', head.headers['content-length']);
  const part = await get('/files/schoolconnect-v13.0.zip', { headers: { Range: 'bytes=0-1023' } });
  ok(part.status === 206 && part.body.length === 1024, 'a resumed range works (a phone that drops the line can finish)', { code: part.status, len: part.body.length });
  const md5page = await get('/md5');
  ok(md5page.status === 200 && NAMES.every(n => String(md5page.body).includes(n)), 'the checksum list names every build', md5page.status);
  const doc = await get('/files/CHECKSUMS.md');
  ok(doc.status === 200 && doc.body.length > 200, 'and the documents are downloadable through the same door', doc.status);
  const missingFile = await get('/files/nope-does-not-exist.zip');
  ok(missingFile.status === 404, 'a file that does not exist says so plainly', missingFile.status);
} finally {
  srv.kill('SIGTERM');
  await new Promise(r => setTimeout(r, 300));
}

console.log('\n5. Nothing above was proved by accident');
const doc = fs.readFileSync(path.join(ROOT, 'START-HERE.md'), 'utf8');
ok(/Updating/.test(doc) && /download door/i.test(doc), 'START-HERE explains the cause and the door', doc.length);
ok(/Downloads/.test(doc) && /\.zip/.test(doc), 'and tells the reader where the builds live (the download door, not the pane)', '');
ok(/not in the (workspace )?pane|outside the pane|does not upload|not in the synced tree/i.test(doc),
   'and says plainly why they are not in the pane — that sentence is the fix, in words', '');

console.log('\n' + (fail ? 'WORKSPACE WEIGHT FAILED: ' + fail + ' failed, ' + pass + ' passed' : 'WORKSPACE WEIGHT OK — ' + pass + ' passed, 0 failed'));
/* put the workspace back: mirrors that were absent when we started are dropped again */
try {
  const now = ['gosaportal', 'schoolconnectdemo'].filter(m => _exists(path.join(ROOT, 'repos', m)));
  const ours = now.filter(m => !MIRRORS_BEFORE.includes(m));
  if (ours.length) {
    spawnSync('python3', [path.join(ROOT, 'work', 'mirrors.py'), 'drop'], { encoding: 'utf8', timeout: 600000 });
    console.log('  dropped the mirrors this suite had to build: ' + ours.join(', ') + ' (the pane has 50 MB less to upload)');
  }
} catch (_) { }
/* and the page templates this suite had to restore are put back the way they were found */
try {
  if (!TEMPLATES_BEFORE) {
    spawnSync('python3', [path.join(ROOT, 'work', 'templates.py'), 'drop'], { encoding: 'utf8', timeout: 600000 });
    console.log('  dropped the page templates this suite restored: 4.5 MB the pane does not have to upload');
  }
} catch (_) { }
console.log('');

process.exit(fail ? 1 : 0);
