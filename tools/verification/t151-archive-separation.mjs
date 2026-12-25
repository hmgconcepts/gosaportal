/* t151 — ROUND 100, ITEM 1. ONE ARCHIVE PER DEPLOYMENT, AND NOTHING ELSE IN IT.

   "I uploaded the GoSA portal zip to the GoSA repo and, when I visited it, I saw the
    School Connect site. Fix this bug: each zipped file must contain each repo's files
    correctly. Don't mix things up."

   This file is the gate that makes that impossible to repeat. It opens the three
   archives that are actually shipped and asks, of each one, questions a person would ask:

     · whose front door is this?          (title + h1 of index.html)
     · whose sign-in page is this?        (title of login.html)
     · does ANY page carry another school's name?
     · does the front door carry our own product marketing, or builder-only links?
     · does every local link on the front door exist inside the ZIP?
     · are the debug/edit-time files gone?
     · is each archive recognisably its own deployment (not a byte copy of another)?

   Run: node tools/verification/t151-archive-separation.mjs [buildsDir]
*/
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

const DIR = process.argv[2] || '/home/user/.cache/builds';
const ALT = '/home/user';

let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  PASS ' + m); } else { fail++; console.log('  FAIL ' + m + (x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 300))); } };

/* --- a minimal zip reader: no dependencies, so this gate runs anywhere ------------ */
function readZip(file) {
  const buf = fs.readFileSync(file);
  // find End Of Central Directory
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip: ' + file);
  const n = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('bad central directory in ' + file);
    const method = buf.readUInt16LE(off + 10);
    const csize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const local = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    if (!name.endsWith('/')) {
      const lNameLen = buf.readUInt16LE(local + 26);
      const lExtraLen = buf.readUInt16LE(local + 28);
      const start = local + 30 + lNameLen + lExtraLen;
      const raw = buf.subarray(start, start + csize);
      files.set(name, { method, raw });
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  return {
    size: buf.length,
    names: () => [...files.keys()],
    has: (n) => files.has(n),
    text(n) {
      const f = files.get(n);
      if (!f) return null;
      const data = f.method === 0 ? f.raw : zlib.inflateRawSync(f.raw);
      return data.toString('utf8');
    }
  };
}

const SCHOOLS = {
  gosaportal: { name: 'God of Seed Academy', others: ['God of Seed Academy', 'God of Seed Academy'] },
  schoolconnect: { name: 'God of Seed Academy', others: ['God of Seed Academy', 'God of Seed Academy'] },
  schoolconnectdemo: { name: 'God of Seed Academy', others: ['God of Seed Academy', 'God of Seed Academy'] }
};
const ownPages = {
  gosaportal: ['school_fees.html', 'school_products.html', 'hmg_digital_products.html', 'status_manager.html'],
  schoolconnect: ['builder.html'],
  schoolconnectdemo: ['school_fees.html', 'school_products.html', 'hmg_digital_products.html', 'status_manager.html']
};

const title = (t) => { const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(t || ''); return m ? m[1].replace(/\s+/g, ' ').trim() : ''; };
const localRefs = (t) => {
  const out = new Set();
  const re = /(?:href|src)="([^"]+)"/g;
  let m;
  while ((m = re.exec(t))) {
    const u = m[1];
    if (/^(https?:|mailto:|tel:|data:|javascript:|#)/i.test(u)) continue;
    out.add(u.split('#')[0].split('?')[0]);
  }
  return [...out];
};

const zips = {};
for (const key of Object.keys(SCHOOLS)) {
  const f = [path.join(DIR, key + '-v13.0.zip'), path.join(ALT, key + '-v13.0.zip')].find(p => fs.existsSync(p));
  ok(!!f, key + ': the archive that is actually shipped exists');
  if (f) zips[key] = { file: f, zip: readZip(f), school: SCHOOLS[key] };
}

for (const [key, z] of Object.entries(zips)) {
  console.log('\n— ' + key + ' —');

  /* 1. whose front door is it? */
  const idxText = z.zip.text('index.html');
  ok(idxText != null, key + ': index.html is in the archive');
  if (idxText) {
    const t = title(idxText);
    ok(t.includes(z.school.name), key + ': the front door is named after its own school', t);
    ok(!/School Connect — HMG|HMG Concepts School Platform/.test(t), key + ': the front door is not the vendor product page', t);
    ok(/href="login\.html"/.test(idxText), key + ': the front door has a way to sign in');
    ok(idxText.includes('data-brand="name"'), key + ': the school name is a runtime fact (brand.js), not a hard-coded string');
    ok(!/(^|["'\/])(builder|projects|guide)\.html/.test(idxText), key + ': no link to a page this deployment does not ship');
  }

  /* 2. whose sign-in page is it? */
  const loginText = z.zip.text('login.html');
  ok(loginText != null, key + ': login.html is in the archive');
  if (loginText) {
    const t = title(loginText);
    ok(t.includes(z.school.name), key + ': the sign-in page is named after its own school', t);
    ok(z.school.others.every(o => !t.includes(o)), key + ': and not after another school');
  }

  /* 3. no page carries another school's name */
  /* two files name other schools ON PURPOSE and are therefore not leaks:
       assets/js/brand.js    — its list of foreign names is how it corrects a wrong title
       assets/js/generator.js — the catalogue of school templates the builder offers
     Everything else — every page, every config, every manifest, every template — must
     carry this deployment's name and nobody else's. */
  const BY_DESIGN = new Set(['assets/js/brand.js', 'assets/js/generator.js']);
  const leaked = [];
  for (const n of z.zip.names()) {
    if (BY_DESIGN.has(n)) continue;
    if (!/\.(html|js|json|webmanifest)$/i.test(n)) continue;
    const t = z.zip.text(n) || '';
    for (const other of z.school.others) {
      if (t.includes(other)) leaked.push(n + ' → ' + other);
    }
  }
  ok(leaked.length === 0, key + ': no file carries another school’s name', leaked.slice(0, 6));

  /* 4. the deployment's own pages are present, and nothing builder-only leaked in */
  const names = new Set(z.zip.names());
  ok(ownPages[key].every(p => names.has(p)), key + ': carries its own deployment pages', ownPages[key].filter(p => !names.has(p)));
  if (key !== 'schoolconnect') {
    ok(!names.has('builder.html') && !names.has('projects.html') && !names.has('guide.html'),
      key + ': ships no builder-only page');
  }

  /* 5. every local link on the front door resolves inside the archive */
  if (idxText) {
    const missing = localRefs(idxText).filter(r => r && !names.has(r) && !names.has(r.replace(/^\.\//, '')));
    ok(missing.length === 0, key + ': every local link on the front door exists in the archive', missing);
  }

  /* 6. edit-time junk is gone */
  const junk = z.zip.names().filter(n => /(^|\/)tmp-.*\.mjs$/.test(n) || /\.log$/.test(n) || /__pycache__/.test(n) || /node_modules\//.test(n));
  ok(junk.length === 0, key + ': no workbench files (tmp probes, logs, caches) in a school’s archive', junk.slice(0, 6));

  /* 7. the archive is self-describing */
  ok(names.has('assets/js/config.js'), key + ': carries its own config.js');
  ok(names.has('assets/js/safe-write.js') && names.has('assets/js/data-plane.js'), key + ': carries this round’s new runtime files');
  ok(names.has('database/complete-schema.sql'), key + ': carries the schema it documents');
  ok(names.has('assets/img/logo.png') || [...names].some(n => /^assets\/img\/logo\./.test(n)), key + ': carries its own logo');
}

/* 8. the three archives are genuinely three, not one copied twice */
if (zips.gosaportal && zips.schoolconnect && zips.schoolconnectdemo) {
  console.log('\n— the three, side by side —');
  const idx = {};
  for (const [k, z] of Object.entries(zips)) idx[k] = z.zip.text('index.html') || '';
  ok(idx.gosaportal !== idx.schoolconnect, 'GoSA and School Connect do not ship the same front door');
  ok(idx.gosaportal !== idx.schoolconnectdemo, 'GoSA and the demonstration college do not ship the same front door');
  ok(idx.schoolconnect !== idx.schoolconnectdemo, 'School Connect and the demonstration college do not ship the same front door');
  const t1 = title(idx.gosaportal), t2 = title(idx.schoolconnect), t3 = title(idx.schoolconnectdemo);
  ok(new Set([t1, t2, t3]).size === 3, 'three deployments, three titles', [t1, t2, t3]);
}

console.log('\nARCHIVE SEPARATION — ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
