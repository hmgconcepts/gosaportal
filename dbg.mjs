import { JSDOM, ResourceLoader } from 'jsdom';
import fs from 'node:fs'; import path from 'node:path';
const ROOT='/home/user/repos/schoolconnect';
const html=fs.readFileSync(path.join(ROOT,'school-fees.html'),'utf8');
class L extends ResourceLoader{ fetch(url){ const rel=String(url).replace('https://school.test/','').split('?')[0]; if(!rel) return null; if(rel.startsWith('assets/vendor/')) return Promise.resolve(Buffer.from('')); const f=path.join(ROOT,rel); return fs.existsSync(f)?Promise.resolve(Buffer.from(fs.readFileSync(f))):null; } }
const dom=new JSDOM(html,{url:'https://school.test/school-fees.html',runScripts:'dangerously',pretendToBeVisual:true,resources:new L(),
  beforeParse(win){ if(!win.Notification) win.Notification={permission:'denied',requestPermission:()=>Promise.resolve('denied')}; }});
const {window}=dom;
await new Promise(r=>window.addEventListener('load',r,{once:true}));
console.log('ids after load:', [...window.document.querySelectorAll('[id^=ftype]')].map(e=>e.id));
console.log('panel present:', window.document.body.innerHTML.includes('New and returning learners'));
console.log('body length:', window.document.body.innerHTML.length);
