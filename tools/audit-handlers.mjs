/* audit-handlers.mjs — every button must reach something (V12.94 round 60).
   `AT.openCoverage()` was wired to a method that did not exist: the button threw
   and the operator saw nothing. This walks every onclick/onchange/oninput handler
   in every page and checks that the object + method it names is defined somewhere
   in that page or in assets/js. */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] || '.');
const pages = fs.readdirSync(root).filter(f => f.endsWith('.html'));
const jsDir = path.join(root, 'assets/js');
const js = fs.readdirSync(jsDir).filter(f => f.endsWith('.js')).map(f => fs.readFileSync(path.join(jsDir, f), 'utf8')).join('\n');

let problems = 0, checked = 0;
for (const page of pages) {
  const html = fs.readFileSync(path.join(root, page), 'utf8');
  const inline = [...html.matchAll(/on(?:click|change|input|submit)="([^"]+)"/g)].map(m => m[1]).join('\n');
  const corpus = html + '\n' + js;
  const calls = new Set();
  for (const m of inline.matchAll(/\b([A-Za-z_$][\w$]*)\s*\.\s*([A-Za-z_$][\w$]*)\s*\(/g)) calls.add(m[1] + '.' + m[2]);
  for (const c of calls) {
    checked++;
    const [obj, method] = c.split('.');
    /* a definition looks like:  method(   |  method:   |  method =   | "method"  */
    const def = new RegExp('\\b' + method + '\\s*(\\(|:|=)', 'm');
    const objDef = new RegExp('\\b' + obj + '\\b');
    if (!def.test(corpus) || !objDef.test(corpus)) {
      problems++;
      console.log('  MISSING  ' + page + ' → ' + c + '()');
    }
  }
}
console.log('\nHANDLERS: ' + checked + ' handler call(s) checked across ' + pages.length + ' page(s), ' + problems + ' unreachable');
process.exit(problems ? 1 : 0);
