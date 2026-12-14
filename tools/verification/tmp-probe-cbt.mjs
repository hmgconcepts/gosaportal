import { JSDOM } from 'jsdom';
import fs from 'node:fs';
const html = fs.readFileSync('/home/user/repos/schoolconnect/cbt.html','utf8')
  .replace(/<script[^>]*src="[^"]*"[^>]*><\/script>/g,'');   // strip externals
const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://x/cbt.html' });
const w = dom.window;
console.log('inline ReportEngine present:', typeof w.ReportEngine);
// load report-engine.js manually with a stub sb
const stub = { from: () => ({ select: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }),
  eq: () => ({ order: () => ({ limit: async()=>({data:[],error:null}) }) }) }),
  rpc: async () => ({ data: { ok: true }, error: null }) };
w.sb = stub;
const code = fs.readFileSync('/home/user/repos/schoolconnect/assets/js/report-engine.js','utf8');
try { w.eval(code); console.log('report-engine loaded, ReportEngine:', typeof w.ReportEngine); }
catch (e) { console.log('LOAD ERROR:', e.message); process.exit(0); }
try {
  const r = w.ReportEngine.openBulkCBTExportModal();
  if (r && r.catch) r.catch(e => console.log('ASYNC ERROR:', e.message));
  setTimeout(() => console.log('done'), 300);
} catch (e) { console.log('CALL ERROR:', e.message); }
