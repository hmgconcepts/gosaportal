/* School Connect V5.4 Data Portability Center
   Re-importable JSON archives + round-trip CSV. No uploaded files are retained. */
const DataPortability={
  sb:null,
  VERSION:'school-connect-portable-v1',
  TABLES:['schools','school_settings','profiles','students','staff','parents','parent_child','classes','subjects','departments','lookups','academic_periods','assessment_columns','report_scores','report_cards','report_comments','affective_traits','psychomotor_traits','student_term_metrics','results','attendance','student_clock','staff_clock','attendance_checkins','cbt_exams','cbt_roster','cbt_results','fee_structures','class_fee_structure','fee_payments','payment_intents','finance_entries','payroll','staff_loans','staff_bonus','staff_appraisals','assignments','scheme_of_work','lesson_plans','timetable_config','teacher_availability','timetable_requirements','timetable','timetable_runs','exam_timetable','promotions','health','conduct','behaviour_points','support_plans','student_diary','library','digital_library','reading_scores','lms_courses','lms_lessons','lms_submissions','announcements','events','messages','notifications','complaints','polls','poll_votes','surveys','survey_responses','gallery','eresources','admissions','admission_links','admission_letters','exam_registrations','certificates','certificate_designs','idcards','leave_requests','hostel_allocations','transport','visitors','inventory','donations','alumni','birthdays','helpdesk_tickets','menu_planner','substitutions','reports','academic_print_records','module_records','role_status_log','activity_log','login_audit','security_prefs','i18n_strings','punctuality_config','punctuality_awards','push_subscriptions','school_products','site_license','license_events','sc_ai_settings','sc_module_editors','sc_module_access'],
  // Parent rows precede child rows. Reverse this list only for deliberate deletion.
  IMPORT_ORDER:['schools','school_settings','profiles','classes','subjects','departments','lookups','academic_periods','students','staff','parents','parent_child','assessment_columns','report_scores','report_cards','report_comments','affective_traits','psychomotor_traits','student_term_metrics','results','attendance','cbt_exams','cbt_roster','cbt_results','fee_structures','class_fee_structure','fee_payments','payment_intents','finance_entries','assignments','scheme_of_work','lesson_plans','teacher_availability','timetable_requirements','timetable_config','timetable','timetable_runs','exam_timetable','promotions'],
  GENERATED:{results:['total'],library:['available'],payroll:['net_pay'],staff_appraisals:['total_score']},
  init(client){this.sb=client||(typeof sb!=='undefined'?sb:null);},

  /* ---- V5.9 FILE-STORAGE ARCHIVE VAULT ------------------------------------
     Moves cold rows out of the 500 MB database into the 1 GB Supabase FILE
     STORAGE (private "archives" bucket, owner-only; created by
     database/complete-schema.sql). Archives are portable envelopes, so they
     can be restored with the normal importArchive() path at any time. */
  VAULT_BUCKET:'archives',
  PURGE_COLS:{attendance_checkins:'checkin_at',activity_log:'created_at',login_audit:'created_at',notifications:'created_at',staff_clock:'created_at',student_clock:'created_at',cbt_results:'created_at',reading_scores:'created_at'},
  async fetchOlder(table,days){if(!this.sb)throw Error('Database not configured');const col=this.PURGE_COLS[table]||'created_at',cutoff=new Date(Date.now()-Math.max(1,days)*86400000).toISOString(),rows=[];for(let from=0;;from+=1000){const r=await this.sb.from(table).select('*').lt(col,cutoff).range(from,from+999);if(r.error)throw r.error;rows.push(...(r.data||[]));if(!r.data||r.data.length<1000)break;}return rows;},
  async archiveToVault(table,days){const rows=(days==null||days==='')?await this.fetchAll(table):await this.fetchOlder(table,Number(days));if(!rows.length)throw Error('No matching rows to archive in '+table+'.');const env=await this.seal(this.envelope({[table]:rows},{kind:'vault',table,older_than_days:days==null?null:Number(days),row_count:rows.length}));const path=table+'/'+new Date().toISOString().replace(/[:.]/g,'-')+'-'+rows.length+'rows.json';const up=await this.sb.storage.from(this.VAULT_BUCKET).upload(path,new Blob([JSON.stringify(env)],{type:'application/json'}),{contentType:'application/json',upsert:false});if(up.error)throw Error('Vault upload failed: '+up.error.message+'. Run database/complete-schema.sql once to create the private "archives" bucket.');return{path,rows:rows.length};},
  async listVault(){const out=[],top=await this.sb.storage.from(this.VAULT_BUCKET).list('',{limit:100,sortBy:{column:'name',order:'desc'}});if(top.error)throw Error(top.error.message+'. Run database/complete-schema.sql once to create the private "archives" bucket.');for(const e of(top.data||[])){if(e.id){out.push({path:e.name,size:(e.metadata||{}).size||0,created:e.created_at||''});}else{const sub=await this.sb.storage.from(this.VAULT_BUCKET).list(e.name,{limit:500});for(const s2 of(sub.data||[]))if(s2.id)out.push({path:e.name+'/'+s2.name,size:(s2.metadata||{}).size||0,created:s2.created_at||''});}}return out.sort((a,b)=>String(b.created).localeCompare(String(a.created)));},
  async readVault(path){const r=await this.sb.storage.from(this.VAULT_BUCKET).download(path);if(r.error)throw Error(r.error.message);return JSON.parse(await r.data.text());},
  async restoreFromVault(path,mode){const env=await this.readVault(path);return this.importArchive(env,mode||'upsert');},
  async downloadVault(path){const env=await this.readVault(path);this.download(path.replace(/\//g,'__'),JSON.stringify(env,null,2));},
  async deleteVault(path){const r=await this.sb.storage.from(this.VAULT_BUCKET).remove([path]);if(r.error)throw Error(r.error.message);},

  esc(v){return String(v==null?'':v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');},
  download(name,content,type='application/json'){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([content],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);},
  /* ROUND 89 (item 4) — READ IN PAGES, AND SAY SO ON EVERY PAGE.
     `onPage(table, rowsSoFar)` is called after each page, so a caller can show real
     progress instead of a number that never moves while a big table is read. */
  async fetchAll(table,filter,onPage){if(!this.sb)throw Error('Database not configured');const rows=[];for(let from=0;;from+=1000){let q=this.sb.from(table).select('*').range(from,from+999);if(filter&&filter.column)q=q.eq(filter.column,filter.value);const r=await q;if(r.error)throw r.error;rows.push(...(r.data||[]));if(onPage){try{onPage(table,rows.length,!!(r.data&&r.data.length===1000));}catch(_){}}
      if(!r.data||r.data.length<1000)break;if(from>=199000)throw Error('Safety stop: '+table+' exceeds 200,000 rows; export it in date ranges.');}return rows;},
  /* V6.0 tamper-evident archives: every exported envelope is sealed with a
     SHA-256 checksum of its table payload; imports verify the seal so a school
     can PROVE a backup was not corrupted or altered in Drive/email/USB transit. */
  async hash(str){try{const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(str));return[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');}catch(_){return null;}},
  async seal(env){const h=await this.hash(JSON.stringify(env.tables));if(h)env.integrity={algo:'SHA-256',hash:h,sealed_at:new Date().toISOString()};return env;},
  async verifySeal(env){if(!env||!env.integrity||!env.integrity.hash)return{ok:true,sealed:false};const h=await this.hash(JSON.stringify(env.tables));return{ok:h===env.integrity.hash,sealed:true};},
  envelope(tables,meta={}){return{format:this.VERSION,created_at:new Date().toISOString(),school:(window.SCHOOL&&window.SCHOOL.name)||'',source_url:location.href,meta,tables};},
  async exportTable(table,filter){const rows=await this.fetchAll(table,filter),env=await this.seal(this.envelope({[table]:rows},{kind:'table',table,filter:filter||null,row_count:rows.length}));this.download(table+'-portable-'+scDay(new Date())+'.json',JSON.stringify(env,null,2));return rows.length;},
  /* V5.9: collectFull() builds the full portable envelope WITHOUT downloading — shared by exportFull (local file) and DriveSync (Google Drive upload). */
  /* ==================================================================
     ROUND 89 (item 4) — “STAGE: FOLDER · 5%” SAT THERE WHILE THE SCHOOL WAS READ.
     ------------------------------------------------------------------
     This function took ONE argument. The caller in drive-sync.js has always passed
     a progress callback as the second — it was silently dropped, so the bar froze at
     5% (the last event was “backup folder ready”) for the whole collection, which on
     a real school is the longest part of the backup. And a toast fired only every
     tenth table, so the screen had nothing to show at all while “students” or
     “report_scores” were being read page by page.

     Now: the callback fires BEFORE each table is read (with its name), after every
     page of that table (with the running row count), and after it finishes — so the
     figure on screen is the table being read and the rows already in hand, and it
     never looks stuck.
     ================================================================== */
  async collectFull(selected,onProgress){
    const names=(selected&&selected.length?selected:this.TABLES),tables={},errors={};
    const say=(i,n,t,rows,phase)=>{ if(typeof onProgress!=='function')return; try{onProgress(i,n,t,rows||0,phase||'read');}catch(_){} };
    let done=0;
    for(let i=0;i<names.length;i++){
      const t=names[i];
      say(i,names.length,t,0,'start');
      try{tables[t]=await this.fetchAll(t,null,(tb,n)=>say(i,names.length,tb,n,'page'));}
      catch(e){errors[t]=e.message||String(e);tables[t]=[];}
      done++;
      say(i+1,names.length,t,(tables[t]||[]).length,'done');
      if(typeof toast==='function'&&done%10===0)toast('Archive progress: '+done+'/'+names.length,'info',1200);
    }
    const count=Object.values(tables).reduce((a,r)=>a+r.length,0);
    return await this.seal(this.envelope(tables,{kind:'full',table_count:names.length,row_count:count,errors}));
  },
  async exportFull(selected){const env=await this.collectFull(selected);this.download('school-connect-portable-'+scDay(new Date())+'.json',JSON.stringify(env,null,2));return env;},
  csvEscape(v){if(v==null)return '';const s=typeof v==='object'?JSON.stringify(v):String(v);return '"'+s.replace(/"/g,'""')+'"';},
  async exportCSV(table,filter){const rows=await this.fetchAll(table,filter);if(!rows.length)throw Error('Nothing to export');const keys=[...new Set(rows.flatMap(Object.keys))],csv=[keys.map(k=>this.csvEscape(k)).join(',')].concat(rows.map(r=>keys.map(k=>this.csvEscape(r[k])).join(','))).join('\n');this.download(table+'-'+scDay(new Date())+'.csv',csv,'text/csv;charset=utf-8');return rows.length;},
  parseCSV(text){const rows=[];let row=[],field='',quoted=false;text=String(text||'').replace(/^\uFEFF/,'');for(let i=0;i<text.length;i++){const ch=text[i],nx=text[i+1];if(ch==='"'&&quoted&&nx==='"'){field+='"';i++;}else if(ch==='"')quoted=!quoted;else if(ch===','&&!quoted){row.push(field);field='';}else if((ch==='\n'||ch==='\r')&&!quoted){if(ch==='\r'&&nx==='\n')i++;row.push(field);if(row.some(x=>x!==''))rows.push(row);row=[];field='';}else field+=ch;}if(field||row.length){row.push(field);rows.push(row);}return rows;},
  coerce(v){if(v==='')return null;if(v==='true')return true;if(v==='false')return false;if(v==='null')return null;if(/^-?(?:\d+\.?\d*|\.\d+)$/.test(v)&&!/^0\d+/.test(v))return Number(v);if(/^[\[{]/.test(v)){try{return JSON.parse(v);}catch(_){}}return v;},
  csvRecords(text){const matrix=this.parseCSV(text);if(matrix.length<2)throw Error('CSV has no data rows');const head=matrix[0].map(x=>x.trim());return matrix.slice(1).filter(r=>r.some(x=>String(x).trim()!=='')).map(r=>{const o={};head.forEach((h,i)=>{if(h&&r[i]!==undefined&&r[i]!=='')o[h]=this.coerce(r[i]);});return o;});},
  /* V6.1 DISASTER RECOVERY MODE ("recovery"):
     For restoring a backup into a BRAND-NEW Supabase project (old project
     paused/deleted forever). On a fresh project the old auth user accounts no
     longer exist, so any column referencing profiles would break foreign keys
     and reject whole tables. Recovery mode:
       1. strips user-account reference columns (ownership metadata only —
          never school data like names, scores or amounts);
       2. skips the profiles table itself (accounts are re-created via signup
          and re-approved on approvals.html);
       3. if a 200-row chunk still fails, retries row-by-row so ONE bad row
          can no longer sink the other 199.
     Result: maximum possible data is salvaged into the fresh project. */
  RECOVERY_SKIP:['profiles','login_audit','push_subscriptions','security_prefs'],
  RECOVERY_STRIP:['created_by','user_id','recipient_id','submitted_by','updated_by','approved_by','reviewed_by','resolved_by','author_id','sender_id','assigned_by','locked_by'],
  sanitize(table,row,mode){const out={...row};(this.GENERATED[table]||[]).forEach(k=>delete out[k]);if(mode==='recovery')this.RECOVERY_STRIP.forEach(k=>{if(k in out)out[k]=null;});Object.keys(out).forEach(k=>{if(out[k]===undefined)delete out[k];});return out;},
  conflictKey(table,rows){if(rows[0]&&rows[0].id!=null)return'id';return{security_prefs:'user_id',punctuality_config:'id',site_license:'id'}[table]||null;},
  async importRows(table,rows,mode='upsert'){if(!this.TABLES.includes(table))throw Error('Table is not in the portable allow-list: '+table);if(mode==='recovery'&&this.RECOVERY_SKIP.includes(table))return{table,saved:0,failed:0,errors:['skipped in recovery mode (user accounts are re-created via sign-up, then re-approved)']};const clean=(rows||[]).map(r=>this.sanitize(table,r,mode)).filter(r=>Object.keys(r).length);if(!clean.length)return{table,saved:0,failed:0};const key=this.conflictKey(table,clean);const send=(batch)=>{return (mode==='insert'||!key)?this.sb.from(table).insert(batch):this.sb.from(table).upsert(batch,{onConflict:key});};let saved=0,failed=0,errors=[];for(let i=0;i<clean.length;i+=200){const chunk=clean.slice(i,i+200);const r=await send(chunk);if(!r.error){saved+=chunk.length;continue;}
   if(mode==='recovery'){for(const row of chunk){const r1=await send([row]);if(r1.error){failed++;if(errors.length<5)errors.push(r1.error.message);}else saved++;}}
   else{failed+=chunk.length;errors.push(r.error.message);}}
  return{table,saved,failed,errors};},
  async inspectFile(file,tableHint){const text=await file.text();if(file.name.toLowerCase().endsWith('.csv')){if(!tableHint)throw Error('Select the destination table before importing CSV.');const rows=this.csvRecords(text);return{format:'csv',tables:{[tableHint]:rows},meta:{table:tableHint,row_count:rows.length}};}const obj=JSON.parse(text);if(obj&&obj.format===this.VERSION&&obj.tables)return obj;if(Array.isArray(obj)&&tableHint)return this.envelope({[tableHint]:obj},{kind:'legacy-array'});if(obj&&tableHint&&Array.isArray(obj[tableHint]))return this.envelope({[tableHint]:obj[tableHint]},{kind:'legacy-table'});if(obj&&obj._meta){const tables={};Object.keys(obj).forEach(k=>{if(Array.isArray(obj[k]))tables[k]=obj[k];});return this.envelope(tables,{kind:'legacy-full',original_meta:obj._meta});}throw Error('Unrecognised archive. Use a School Connect portable JSON or select a table for CSV.');},
  orderTables(tables){const keys=Object.keys(tables);return[...this.IMPORT_ORDER.filter(x=>keys.includes(x)),...keys.filter(x=>!this.IMPORT_ORDER.includes(x)).sort()];},
  async importArchive(archive,mode='upsert',onlyTables){const chk=await this.verifySeal(archive);if(!chk.ok)throw Error('INTEGRITY CHECK FAILED: this archive\'s SHA-256 seal does not match its contents — the file was corrupted or modified after export. Refusing to import. Use a clean copy of the backup.');if(chk.sealed&&typeof toast==='function')toast('🔏 Archive integrity verified (SHA-256 seal intact).','success',4000);const names=this.orderTables(archive.tables).filter(t=>!onlyTables||onlyTables.includes(t)),report=[];for(const t of names){try{report.push(await this.importRows(t,archive.tables[t],mode));}catch(e){report.push({table:t,saved:0,failed:(archive.tables[t]||[]).length,errors:[e.message||String(e)]});}if(typeof toast==='function')toast('Import progress: '+report.length+'/'+names.length,'info',900);}return report;},
  reportHTML(report){const saved=report.reduce((a,x)=>a+x.saved,0),failed=report.reduce((a,x)=>a+x.failed,0);return'<div class="stats-grid"><div class="stat-card"><div class="stat-value">'+saved+'</div><div class="stat-label">Rows imported</div></div><div class="stat-card"><div class="stat-value">'+failed+'</div><div class="stat-label">Rows failed</div></div></div><div class="table-wrap"><table><thead><tr><th>Table</th><th>Saved</th><th>Failed</th><th>Error</th></tr></thead><tbody>'+report.map(x=>'<tr><td>'+this.esc(x.table)+'</td><td>'+x.saved+'</td><td>'+x.failed+'</td><td>'+this.esc((x.errors||[]).join(' | '))+'</td></tr>').join('')+'</tbody></table></div>';}
};
window.DataPortability=DataPortability;
document.addEventListener('DOMContentLoaded',()=>DataPortability.init(typeof sb!=='undefined'?sb:window.sb));
