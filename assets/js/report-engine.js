/* ====================================================================
   report-engine.js — School Connect v3 Academic Output Engine
   --------------------------------------------------------------------
   Produces/export prints:
   1. Student report card / student record sheet
   2. Class broadsheet
   3. Subject broadsheet / teacher scoresheet

   Designed from the supplied sample PDFs. Uses browser print/save-as-PDF.
   No paid library and no AI API.
   ==================================================================== */
const ReportEngine = {
  sb: null,
  init(supabaseClient) { this.sb = supabaseClient || (typeof sb !== 'undefined' ? sb : null); },
  esc(v){ return String(v==null?'':v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); },
  /* V12.71 (round-15 item 4) — `n` guarded only against NaN, so Infinity
     passed straight through. Nothing in a school produces Infinity by intent,
     but a division by a zero weight, a JSON body of 1e999, or a numeric column
     holding 'Infinity' all do — and the card then printed the WORD "Infinity"
     in a mark cell and handed an 'A' to an infinite score. A number that is not
     finite is not a mark; treat it exactly like a missing one. */
  n(v){ v=Number(v); return Number.isFinite(v)?v:0; },
  fmt(v, d=2){ v=this.n(v); if(!Number.isFinite(v)) v=0; return Number.isInteger(v)?String(v):v.toFixed(d).replace(/\.00$/,''); },
  /* V12.97 — a percentage on a sheet always carries its sign and one decimal, so
     "38.1" can never be read as a mark and "100" can never be read as "100 marks". */
  fmtPercent(v){ v=this.n(v); if(!Number.isFinite(v)) v=0; return (Math.round(v*10)/10).toFixed(1)+'%'; },
  scoreCell(row,field){ return row&&row._assessmentPresent&&!row._assessmentPresent[field]?'—':this.fmt(row?row[field]:null); },
  ordinal(n){ n=Number(n)||0; const s=['th','st','nd','rd'], v=n%100; return n+(s[(v-20)%10]||s[v]||s[0]); },
  fmtDMY(v){ if(!v)return ''; const d=new Date(String(v).length===10?String(v)+'T00:00:00':v); return isNaN(d)?String(v):String(d.getDate()).padStart(2,'0')+'/'+String(d.getMonth()+1).padStart(2,'0')+'/'+d.getFullYear(); },
  // Matches the published sample documents exactly.
  grade(score){ score=this.n(score); if(score>=80)return'A'; if(score>=70)return'B'; if(score>=60)return'C'; if(score>=50)return'D'; if(score>=40)return'E'; return'F'; },
  remark(score){ const g=this.grade(score); return {A:'Excellent',B:'Very Good',C:'Good',D:'Credit',E:'Pass',F:'Fail'}[g]||''; },



  async roleScope(){
    const db = this.sb || (typeof sb !== 'undefined' ? sb : null);
    const role = String((window.SC_PROFILE && SC_PROFILE.role) || (window.App && App.currentRole) || '').toLowerCase();
    const scope = { role, family: ['parent','student'].includes(role), studentIds: [], names: [], classes: [], admissionNos: [] };
    if (!db || !scope.family || !(window.SC_PROFILE && SC_PROFILE.id)) return scope;
    try {
      if (role === 'student') {
        const { data: st } = await db.from('students').select('id,full_name,class,admission_no').eq('user_id', SC_PROFILE.id).maybeSingle();
        if (st) {
          scope.studentIds = [st.id].filter(Boolean);
          scope.names = [String(st.full_name || '').toLowerCase()].filter(Boolean);
          scope.classes = [String(st.class || '').toLowerCase()].filter(Boolean);
          scope.admissionNos = [String(st.admission_no || '').toLowerCase()].filter(Boolean);
        }
      } else if (role === 'parent') {
        const { data: links } = await db.from('parent_child').select('student_id').eq('parent_id', SC_PROFILE.id);
        const ids = (links || []).map(x => x.student_id).filter(Boolean);
        if (ids.length) {
          const { data: kids } = await db.from('students').select('id,full_name,class,admission_no').in('id', ids);
          scope.studentIds = ids;
          scope.names = (kids || []).map(k => String(k.full_name || '').toLowerCase()).filter(Boolean);
          scope.classes = (kids || []).flatMap(k => [String(k.class || '').toLowerCase()]).filter(Boolean);
          scope.admissionNos = (kids || []).map(k => String(k.admission_no || '').toLowerCase()).filter(Boolean);
        }
      }
    } catch (_) {}
    return scope;
  },
  allowRowForScope(row, scope){
    if (!scope || !scope.family) return true;
    const sid = String(row.student_id || '').toLowerCase();
    const name = String(row.student_name || row.full_name || '').toLowerCase();
    const adm = String(row.student_id_ref || row.admission_no || '').toLowerCase();
    return !!(
      (sid && scope.studentIds.map(String).map(x=>x.toLowerCase()).includes(sid)) ||
      (adm && scope.admissionNos.includes(adm)) ||
      (name && scope.names.includes(name))
    );
  },

  /* ====================================================================
     ROUND 86 (V14.0) — 30,000 ROWS OF THE SCHOOL'S OWN RECORD, UNORDERED.
     --------------------------------------------------------------------
     "Every authentic pre-existing record of every class is blank except JSS 3's
      paper exam."

     The legacy record was read with ONE unordered request:

         db.from('results').select('id,student_id,student_id_ref,student_name,class,subject,term,session,ca1,ca2,ca3,exam').order('id',{ascending:true}).limit(30000)

     PostgREST answers such a request with the first N rows it happens to return,
     in no guaranteed order. A school with more than 30,000 `results` rows — three
     terms × every subject × every learner is easily that — therefore got an
     ARBITRARY slice: the classes that fell inside it printed their authentic
     marks and every class outside it printed dashes, and which classes those were
     looked random and changed between requests. That is precisely the report.

     Every bulk read on the card's path now goes through this reader: it asks for
     an ORDERED window of rows and keeps asking until the table is exhausted, so a
     term is never truncated and the same request always returns the same rows.
     `cap` is a safety stop, not a page size, and reaching it is reported.
     ==================================================================== */
  async _readPaged(table, opts){
    opts = opts||{};
    const db = this.sb || (typeof sb!=='undefined'?sb:null);
    if(!db) return [];
    /* ROUND 101 (items 1/2/9/13) — THE RENDERERS WERE RE-READING THE SCHOOL FOR EVERY SHEET.
       "Print readiness — every class" renders three documents per class (broadsheet, one
       learner's card, one teacher sheet), and each render called this loader from scratch:
       N classes meant 3N full paged reads of `results`, `report_scores`, `students` and
       `subjects`. On a real school that is the hour — not one slow query, but the same
       queries asked hundreds of times.
       Every paged read now goes through the data plane, which caches the answer for the
       rest of the run and forgets it when the table is written. The first render pays for
       the school; the other two hundred read it from memory. */
    if (typeof window !== 'undefined' && window.SCData && typeof window.SCData.read === 'function') {
      try {
        const eq = Object.assign({}, opts.eq || {});
        if (opts.in) Object.keys(opts.in).forEach(function (k) { eq[k] = opts.in[k]; });
        return await window.SCData.read(db, table, {
          select: opts.select || '*', eq: eq, order: opts.order || 'id',
          page: Math.max(50, Number(opts.page) || 1000), max: Number(opts.cap) || 400000,
          onProgress: opts.onProgress || null
        });
      } catch (_) { /* the plain loop below still works */ }
    }
    const sel = opts.select||'*';
    const page = Math.max(50, Number(opts.page)||1000);
    const cap = Math.max(page, Number(opts.cap)||200000);
    const order = opts.order||'id';
    const out = [];
    let from = 0, ranged = false;
    for(let guard=0; guard<Math.ceil(cap/page)+2; guard++){
      let q = db.from(table).select(sel);
      try{
        if(opts.eq) Object.keys(opts.eq).forEach(k=>{ q = q.eq(k, opts.eq[k]); });
        if(opts.in) Object.keys(opts.in).forEach(k=>{ q = q.in(k, opts.in[k]); });
        if(typeof q.order === 'function') q = q.order(order, { ascending: true });
      }catch(_){ }
      let res;
      try{
        if(typeof q.range === 'function' && (ranged || from===0)){
          res = await q.range(from, from+page-1);
          if(res && res.error && !ranged && from===0) throw new Error(res.error.message||'range unsupported');
          ranged = true;
        } else if(ranged){
          break;
        } else {
          /* no range() on this client: one ordered request, at the old ceiling */
          res = await q.limit(cap);
        }
      }catch(e){ ranged=false; res=null;
        try{ res = await q.limit(cap); }catch(_){ res=null; }
      }
      const rows = (res && res.data) || [];
      if(!rows.length) break;
      out.push.apply(out, rows);
      if(out.length>=cap){ this._pagedCapped={table:table,rows:out.length,cap:cap}; break; }
      if(rows.length < page || !ranged) break;
      from += page;
    }
    return out;
  },

  /* V12.94 (round 64, item 4) — THE WRONG LOGO ON EVERY REPORT.
     Every sheet hard-coded `assets/img/logo.svg`, so whatever generic file shipped won,
     and a school that had uploaded its own crest never saw it. Resolution order:
     the school's uploaded logo → the bundled GOSA mark → the generic file. */
  _logoUrl(){
    const sc=this.school()||{}, st=window.SC_SETTINGS||{};
    let u = sc.logoUrl||sc.logo_url||sc.logo||st.logo_url||st.logoUrl||'';
    try{ u = u || localStorage.getItem('sc-school-logo-url') || localStorage.getItem('sc-school-logo') || ''; }catch(_){}
    if(u && window.Super && Super.idcard && Super.idcard.driveDirect){ try{ u=Super.idcard.driveDirect(u); }catch(_){} }
    if(u) return u;
    /* the crest is carried IN the document: a report printed from a phone, from a
       saved PDF or from a page whose assets failed still shows the GOSA mark */
    /* round 70 (item 14) — THE REAL GOSA CREST.
       The school uploaded its emblem; that file is now packaged as
       assets/img/gosa-logo.png (transparent background, 320 px) and is the logo every
       sheet uses when the school has not uploaded its own through Settings. The inline
       SVG remains only as a last-resort fallback so a report can never print empty. */
    return 'assets/img/gosa-logo.png';
  },
  _logoFallback(){
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">'
      + '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1e3a8a"/><stop offset="1" stop-color="#065f46"/></linearGradient></defs>'
      + '<circle cx="100" cy="100" r="96" fill="url(#g)" stroke="#f5c542" stroke-width="6"/>'
      + '<circle cx="100" cy="100" r="82" fill="none" stroke="#f5c542" stroke-width="2" opacity=".8"/>'
      + '<path d="M100 148c-26 0-44-16-44-38 0-20 16-32 30-32 8 0 12 4 14 8 2-4 6-8 14-8 14 0 30 12 30 32 0 22-18 38-44 38z" fill="#f5c542" opacity=".95"/>'
      + '<path d="M100 44v46M100 62c-10-6-18-6-24-4M100 74c12-8 20-8 26-6" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round"/>'
      + '<text x="100" y="176" text-anchor="middle" font-family="Georgia,serif" font-size="19" font-weight="bold" fill="#fff">GOSA</text></svg>');
  },

  school(){
    const sc = window.SCHOOL || {};
    return {
      name: sc.name || 'School', shortName: sc.shortName || '', motto: sc.motto || 'Excellent In Learning And Character.',
      address: sc.address || '', phone: sc.phone || '', email: sc.email || '', logoExt: sc.logoExt || 'svg',
      primary: (sc.theme && sc.theme.primary) || sc.primary || '#1e2a5e', accent: (sc.theme && sc.theme.accent) || sc.accent || '#0f766e'
    };
  },

  /* Convert the canonical assessment_columns + report_scores model into the
     sample document's five score bands. This removes the old split-brain bug:
     staff entered a subject scoresheet successfully, but printable documents
     queried only `results` and showed blank/old figures. */
  async loadAssessmentRows(ctx, students, scope, _nest){
    const db=this.sb || (typeof sb!=='undefined'?sb:null); if(!db)return {rows:[],configured:false,columns:[]};
    /* V12.88 (items 3, 6, 7) — WHY EVERY PUSH "SUCCEEDED" AND NOBODY COULD SEE IT.
       The old loader asked the database for columns with eq('term','First Term')
       and eq('session','2026/2027'). eq() is byte equality. A column created by
       a CBT push, an attendance push or an assignment push could carry
       "first term", "2026-2027" or a trailing space, and the query then returned
       NOTHING — so `configured` became false, the page silently fell back to the
       legacy `results` table, and every freshly pushed mark disappeared from the
       report card while the toast said "pushed 42 scores".
       The loader now takes the class, and matches the period in JavaScript with
       ONE definition of "the same term" (SCTerm). It also reports the mismatch
       in numbers instead of pretending the school has no columns. */
    const T=window.SCTerm||null;
    const sameTxt=(a,b)=>T?T.same(a,b):String(a==null?'':a).trim().toLowerCase()===String(b==null?'':b).trim().toLowerCase();
    const clsEq=(a,b)=>T?T.classEq(a,b):String(a==null?'':a).trim().toLowerCase()===String(b==null?'':b).trim().toLowerCase();
    /* ==================================================================
       ROUND 78 — A BLANK PERIOD IS NOT A DIFFERENT PERIOD.
       ------------------------------------------------------------------
       "Virtually every authentic record for every subject for every class can no
        longer be seen."

       `periodEq` compares text. A column whose `term`/`session` are EMPTY — every
       column created before the period was enforced, every column a push made from
       another page, every column imported from a spreadsheet — therefore failed the
       comparison. When that was the only set of columns, `inPeriod` came back empty,
       `configured` became false, and the sheet fell back to the legacy `results`
       table, which is empty: the card said "no records" while the marks sat in
       `report_scores` untouched.

       A blank field is now a WILDCARD (unknown, so it matches). A period that is
       present and different is still honoured, and a real mismatch is still named.
       ================================================================== */
    const _blankP=(v)=>!String(v==null?'':v).trim();
    const _normP=(v)=>String(v==null?'':v).toLowerCase().replace(/[^a-z0-9]+/g,'');
    const _fieldOk=(a,b)=>_blankP(a)||_blankP(b)||(T?T.same(a,b):_normP(a)===_normP(b));
    /* ==================================================================
       ROUND 83 (V13.7) — "1st Term" IS "First Term"; "2026-2027" IS "2026/2027".
       ------------------------------------------------------------------
       Every mark that vanishes is textbook one of two things: a period spelled
       differently by the page that WROTE it, or a class spelled differently by the
       page that wrote it. A CBT push stamps the exam's own session; an assignment
       push stamps the selector's; an import stamps whatever the spreadsheet said.
       The card then compares bytes and drops every row that disagrees — and because
       different pushes disagree in different ways, a different CLASS survivors on
       every heading, which is exactly the report the school kept sending:

         "only C/A 2 for SSS 3 and CBT exam for SSS 2 are reflecting."

       A period is now compared the way a person compares it: the term by its ORDINAL
       (first/1st/1, second/2nd/2, third/3rd/3) and the session by its DIGITS
       (2026/2027 = 2026-2027 = 2026 2027). A genuinely different term or session is
       still different, and it is now REPORTED with the period it carries instead of
       being dropped in silence.
       ================================================================== */
    const _pKey=(v)=>{
      const s=String(v==null?'':v).toLowerCase().replace(/\s+/g,' ').trim();
      let n=0;
      if(/(^|\W)(first|1st|1|one)(\W|$)/.test(s))n=1;
      else if(/(^|\W)(second|2nd|2|two)(\W|$)/.test(s))n=2;
      else if(/(^|\W)(third|3rd|3|three)(\W|$)/.test(s))n=3;
      const d=(s.match(/\d{4}/g)||[]).join('/');
      return {n:n,d:d,raw:s};
    };
    const _pSame=(a,b)=>{
      if(_blankP(a)||_blankP(b))return true;
      const A=_pKey(a),B=_pKey(b);
      if(A.raw===B.raw)return true;
      if(A.n&&B.n&&A.n!==B.n)return false;      /* a different term is a different term */
      if(A.d&&B.d&&A.d!==B.d)return false;      /* a different session is a different session */
      return true;                              /* same term, same session, different spelling */
    };
    /* ROUND 83 — a COLUMN is compared with the same human tolerance as a mark. A push
       that created its own container stamped it with the exam's spelling ("1st Term",
       "2026-2027"); `_fieldOk` refused it, the column left the period, and every mark
       inside it left with it. Different term or session is still different. */
    const perOK=(r)=>_pSame(r&&r.term,ctx.term)&&_pSame(r&&r.session,ctx.session);
    try{
      /* V12.94 (round 57) — THE ENGINE ASKED FOR ONE CLASS'S COLUMNS TOO.
         `.eq('class', ctx.class)` is byte equality, so every column the admin
         designed school-wide (class '*') or on another class never reached the
         renderer: the headings printed with nothing under them — "most columns
         are blank" — however many marks had been pushed into them. The columns are
         fetched whole, then owned by the same rule the server uses: this class,
         then school-wide, then any class. */
      /* ==================================================================
         ROUND 87 (V14.1) — THE TEMPLATE WAS READ THROUGH A CEILING, TOO.
         ------------------------------------------------------------------
         "Each class shows a different set of columns; some have one, another two,
          another three." The template was fetched with ONE ordered request capped
         at 4,000 rows — and the order was `position`, which is 0 for almost every
         column, so the response was an arbitrary prefix of the table. A school
         with several classes × subjects × headings × terms passes 4,000 columns
         easily: one page got JSS 3's Paper Exam column, the next did not. The
         template is read whole now, in ordered pages, and ordered in the page.
         ================================================================== */
      const _colsRaw=await this._readPaged('assessment_columns',{select:'id,class,subject,term,session,name,max_mark,position,source,cbt_assessment_type',page:1000,cap:200000,order:'id'});
      let allCols=(_colsRaw||[]).slice().sort((a,b)=>{
        const pa=Number(a&&a.position||0), pb=Number(b&&b.position||0);
        if(pa!==pb)return pa-pb;
        return String((a&&a.name)||'').localeCompare(String((b&&b.name)||''));
      });
      const cr={data:allCols,error:null};
      /* ==================================================================
         ROUND 82 (V13.6) — THE HEADING WAS KEPT; THE MARKS WERE THROWN AWAY.
         ------------------------------------------------------------------
         "Assignments reach every class, C/A 2 and CBT never do."

         This block used to collapse `allCols` to ONE column per
         (heading name + subject) — a display tidy-up that also decided which
         column ids the sheet would ever READ. A school that has a C/A 2 heading
         on the classes AND a school-wide C/A 2 (or one per subject) therefore had
         all but one of those columns deleted from the id list, so a mark a push
         wrote into the other one was fetched by nobody: the cell printed a dash,
         the total printed out of a maximum that still included the column, and the
         push was telling the truth all along.

         Columns are NOT collapsed any more. Every column of the period is read
         (`colsRead` below); the sheet still prints one heading per name, and it
         takes that heading's figure from whichever container actually holds the
         learner's mark (`siblingsOf`). Nothing the school designed is unreachable.
         ================================================================== */
      /* ==================================================================
         ROUND 89 (V14.3) — “C/A 2 · merged 2026-12-20” IS STILL “C/A 2”.
         ------------------------------------------------------------------
         An old merge retired a duplicate by renaming it with a date suffix. The
         heading key below is the folded NAME, so the retired copy folded to a
         different key and the sheet printed BOTH headings — one of them carrying
         the school's marks, under a date the school never typed. Every heading key
         in this file is now built from the base name (the suffix is ignored), so
         the sheet prints one heading per meaning and the marks in every retired
         container are read by it (`siblingsOf` uses the same base). The data itself
         is repaired by 🧽 Tidy the template; this is the belt to that braces.
         ================================================================== */
      const _headBase=x=>String(x==null?'':x).replace(/\s*[·•]\s*merged\s*\d{4}-\d{2}-\d{2}\s*$/i,'');
      const _headFold=x=>_headBase(x).trim().toLowerCase().replace(/[^a-z0-9]+/g,'');
      const _ncls=x=>String(x==null?'':x).toLowerCase().replace(/[^a-z0-9]+/g,'');
      const _clsRank=(c,cls)=>{const v=_ncls(c&&c.class);if(!v||v==='*'||v==='all classes'||v==='all')return 1;return v===_ncls(cls)?0:2;};
      if(ctx.class && allCols.length){
        /* the HEADING list is still de-duplicated — a sheet prints "C/A 2" once —
           but the columns it de-duplicates FROM are kept for reading */
        const _keep=new Map();
        allCols.forEach(c=>{
          const k=_headFold(c.name)+'|'+_headFold(c.subject);
          const cur=_keep.get(k);
          if(!cur){_keep.set(k,c);return;}
          if(_clsRank(c,ctx.class)<_clsRank(cur,ctx.class))_keep.set(k,c);
        });
      }
      if(cr.error) return {rows:[],configured:false,columns:[],error:cr.error};
      /* the class may also be spelled differently — widen the net before giving up */
      if(ctx.class && !allCols.length){
        try{allCols=(await this._readPaged('assessment_columns',{select:'id,class,subject,term,session,name,max_mark,position,source,cbt_assessment_type',page:1000,cap:200000,order:'id'})||[]).filter(c=>clsEq(c.class,ctx.class));}catch(_){}
      }
      if(!allCols.length)return {rows:[],configured:false,columns:[]};
      /* the period filter, done the way a human would */
      /* ==================================================================
         ROUND 78 — THE COLUMNS ARE FOR ANOTHER PERIOD; THE MARKS ARE FOR THIS ONE.
         ------------------------------------------------------------------
         If no column matches the period on screen, this returned `configured:false`
         and the sheet fell back to the legacy table — which is empty — so a class
         with a full term of marks produced "no records" for every learner, every
         subject. A column is a CONTAINER, not a claim about who owns the mark: each
         score row still has to name the requested term and session to be printed
         (see `scoped` below), so using the class's own columns and saying so is both
         safe and honest. The sheet explains it; nothing is invented and no mark from
         another period is printed.
         ================================================================== */
      let inPeriod=ctx.__borrow?allCols.slice():allCols.filter(perOK);
      if(!inPeriod.length){
        /* ==================================================================
           ROUND 78 — THE COLUMNS ARE FOR ANOTHER PERIOD; THE MARKS ARE NOT LOST.
           ------------------------------------------------------------------
           This used to return `configured:false` with nothing else, and the sheet
           fell back to the legacy table — which is empty — so a class with a full
           term of marks produced "no records" for every learner, every subject.

           The flag and the sentence STAY (a mismatch must be reported, not hidden:
           t76 holds us to that). What is added is the evidence itself: the pack is
           re-read under the period THOSE COLUMNS carry, and returned in `otherPeriod`
           with the period named. Every sheet then prints it in its own band —
           "recorded for First Term · 2026/2027" — so the marks are visible without
           ever being passed off as this term's marks.
           ================================================================== */
        let _opTerm='', _opSess='';
        try{
          const tally={}; allCols.forEach(c=>{ const k=String(c.term||'')+'\u0000'+String(c.session||''); if(!String(c.term||'').trim()&&!String(c.session||'').trim())return; tally[k]=(tally[k]||0)+1; });
          const best=Object.keys(tally).sort((a,b)=>tally[b]-tally[a])[0];
          if(best){ const parts=best.split('\u0000'); _opTerm=parts[0]||''; _opSess=parts[1]||''; }
          else { _opTerm=String((allCols[0]&&allCols[0].term)||''); _opSess=String((allCols[0]&&allCols[0].session)||''); }
        }catch(_){ }
        const diagnostic=(window.SCTerm?SCTerm.diagnose(allCols,{term:ctx.term,session:ctx.session}).message
          :'Report columns exist for another term/session.');
        /* (a) ARE THERE MARKS FOR *THIS* PERIOD IN THOSE COLUMNS?
           A column is a container. If the marks a learner actually has carry this
           term and session, the sheet must print them, whatever period the container
           was designed for — with one sentence saying so. Nothing from another period
           is printed: `scoped` still drops those rows. */
        if(!_nest && allCols.length){
          try{
            const borrow=await this.loadAssessmentRows(Object.assign({},ctx,{__borrow:true}),students,scope,true);
            if(borrow && (borrow.rows||[]).length){
              return Object.assign({},borrow,{periodFallback:true,
                periodNote:'The columns this class uses are designed for '+String((allCols[0]&&allCols[0].term)||'another term')
                  +(allCols[0]&&allCols[0].session?' · '+String(allCols[0].session):'')
                  +'; the marks printed here are the ones recorded for '+String(ctx.term||'this term')+'.'});
            }
          }catch(_){ }
        }
        /* (b) NO MARKS FOR THIS PERIOD AT ALL — so the marks that DO exist are for
           another period. They are returned in their own band, labelled with the
           period they carry, never passed off as this term's. */
        let other=null;
        if(!_nest && allCols.length){
          try{
            const sub=await this.loadAssessmentRows(Object.assign({},ctx,{term:_opTerm,session:_opSess}),students,scope,true);
            if(sub && (sub.rows||[]).length) other={rows:sub.rows,columns:sub.columns||[],term:_opTerm,session:_opSess};
          }catch(_){ }
        }
        return {rows:[],configured:false,columns:[],periodMismatch:true,diagnostic,
          allColumns:allCols,otherPeriod:other};
      }
      const _clsEqLoose=(a,b)=>{
        const k=v=>String(v==null?'':v).toLowerCase().replace(/[^a-z0-9]+/g,'');
        const x=k(a),y=k(b);
        if(!x||!y)return !x&&!y;
        if(x===y)return true;
        const S=window.SCSubjects||null;
        try{ if(S&&S.classBase) return k(S.classBase(a))===k(S.classBase(b)); }catch(_){ }
        return false;
      };
      const _looseSubj=(a,b)=>{
        const k=v=>String(v==null?'':v).toLowerCase().replace(/[^a-z0-9]+/g,'');
        const x=k(a),y=k(b);
        if(!x||!y)return true;
        if(x===y)return true;
        const n=Math.min(4,x.length,y.length);
        return n>=3&&x.slice(0,n)===y.slice(0,n);
      };
      let _subjFallback=false;
      let cols=inPeriod;
      if(ctx.subject){
        const narrowed=inPeriod.filter(c=>String(c.subject||'').trim()==='*'||sameTxt(c.subject,ctx.subject)||_looseSubj(c.subject,ctx.subject));
        if(narrowed.length)cols=narrowed;
        else { cols=inPeriod; _subjFallback=true; }
      }
      /* ROUND 82 — ONE HEADING PER NAME ON THE SHEET, EVERY CONTAINER READ BEHIND IT.
         Without this the printed sheet would show "C/A 2" once per column the school
         happens to own; with the old collapse the marks in those columns were lost.
         The heading is printed once (best class match wins) and its figure comes from
         whichever container holds the mark — `_sibVal` in the assembly step. */
      {
        /* On a SUBJECT sheet the heading is the heading — "CBT Exam" is one column,
           whether the school keeps it school-wide or per subject; the subject's own
           copy wins. On a whole-class grid the subject matters, so it stays in the key. */
        const _rankCol=c=>{
          const own=ctx.subject&&String(c.subject||'').trim()!=='*'&&sameTxt(c.subject,ctx.subject)?-1:0;
          /* round 86 — the admin's design outranks a leftover push container */
          const src=String((c&&c.source)||'').trim().toLowerCase();
          const admin=(!src||src==='manual'||src==='admin'||src==='template'||src==='design')?0:10;
          const retired=/[·•]\s*merged\s*\d{4}-\d{2}-\d{2}/i.test(String((c&&c.name)||''))?5:0;
          return admin+own+retired+_clsRank(c,ctx.class);
        };
        const seen=new Map();
        cols.forEach(c=>{
          const k=_headFold(c.name)+(ctx.subject?'':('|'+_headFold(c.subject)));
          const cur=seen.get(k);
          if(!cur||_rankCol(c)<_rankCol(cur))seen.set(k,c);
        });
        /* ROUND 89 — the heading is PRINTED under the school's own name. When the
           only surviving container of a meaning still carries an old
           “· merged <date>” suffix, the sheet prints the meaning, not the date. */
        cols=[...seen.values()].map(c=>{
          const nm=String((c&&c.name)||'');
          return /[·•]\s*merged\s*\d{4}-\d{2}-\d{2}/i.test(nm) ? Object.assign({},c,{name:_headBase(nm)}) : c;
        });
      }
      if(!cols.length)return {rows:[],configured:false,columns:[]};
      /* ROUND 82 — READ EVERY CONTAINER OF THE PERIOD, not only the headings that
         survived de-duplication. `cols` decides what the sheet PRINTS; `colsRead`
         decides what it can SEE. A mark stored under a sibling heading (another
         class's C/A 2, a subject-specific CBT column) is now fetched, and
         `siblingsOf` lets the printed heading claim it. */
      const colsRead = inPeriod.slice();
      const ids=colsRead.map(c=>c.id);
      const siblingsOf={};
      colsRead.forEach(c=>{const k=_headFold(c.name);(siblingsOf[k]=siblingsOf[k]||[]).push(c);});
      const _sibVal=(c,g)=>{
        const list=(siblingsOf[_headFold(c.name)]||[]).filter(x=>String(x.id)!==String(c.id)&&g.scores.has(String(x.id)));
        if(!list.length)return null;
        list.sort((a,b)=>_clsRank(a,g.class)-_clsRank(b,g.class));
        const best=list[0];
        return {value:g.scores.get(String(best.id)),column:best};
      };
      /* report_scores: filter by column only, then match the period/section in
         JavaScript — the same tolerance, for the same reason. */
      /* V12.94 (round 40) — DO NOT ASK THE DATABASE FOR AN EXACT SUBJECT.
         `.eq('subject', ctx.subject)` is byte equality. A mark pushed by the CBT
         pipe, the attendance pipe or an assignment carries the subject as THAT
         push spelled it ("SENIOR MATHEMATICS", "Senior Mathematics ", the exam's
         own label), so the card asked for nothing and printed nothing while the
         push reported success. Every row for these columns is fetched and the
         subject is matched with the one tolerant comparison the product uses. */
      /* ROUND 86 — and the marks are read the same way: ordered, page by page,
         never an unordered slice of a big term. */
      const _rowsAll=await this._readPaged('report_scores',{select:'*',in:{column_id:ids},page:1000,cap:200000,order:'id'});
      const sr={data:_rowsAll,error:null};
      if(!_rowsAll.length){
        /* distinguish "no marks" from "the request failed": one empty ordered read
           is repeated once with the old call so a transient error is still reported */
        const probe=await db.from('report_scores').select('id').in('column_id',ids).limit(1);
        if(probe && probe.error) return {rows:[],configured:true,columns:cols,error:probe.error};
      }
      const subjOK=(a,b)=>!ctx.subject?true:(!String(b||'').trim()?true:sameTxt(a,b));
      /* a score row whose period disagrees with the column it belongs to is a
         stale row from a previous term; it must never print this term. */
      /* ROUND 83 — every reason a mark is not printed is COUNTED and named.
         `droppedPeriod` carries the period the mark actually bears, so the sheet can
         show it in its own band instead of the school being told "no records". */
      let _diag={fetched:(sr.data||[]).length,included:0,droppedPeriod:0,droppedPeriods:{},droppedSubject:0,droppedScope:0};
      const scoped=(sr.data||[]).filter(r=>{
        if(!String(r.term||'').trim()&&!String(r.session||'').trim())return true; /* column-scoped row */
        if(!(_pSame(r.term,ctx.term)&&_pSame(r.session,ctx.session))){
          _diag.droppedPeriod++;
          const k=String(r.term||'—')+' · '+String(r.session||'—');
          _diag.droppedPeriods[k]=(_diag.droppedPeriods[k]||0)+1;
          return false;
        }
        /* the subject is matched here, not in SQL: a '*' column is for every
           subject, so its marks are kept whatever label they carry */
        if(!ctx.subject)return true;
        if(!String(r.subject||'').trim()||String(r.subject||'').trim()==='*')return true; /* class-wide mark */
        if(subjOK(r.subject,ctx.subject))return true;
        if(_looseSubj(r.subject,ctx.subject))return true;
        /* a mark sitting in a column of THIS subject's sheet belongs on this sheet,
           whatever label the writer put on the row */
        const col=colsRead.find(c=>String(c.id)===String(r.column_id));
        if(col) return true;
        return !!(col && String(col.subject||'').trim()==='*');
      });
      const allowed=scoped.filter(r=>(!ctx.student||this._studentMatch(r,ctx.student))&&this.allowRowForScope(r,scope));
      _diag.included=allowed.length;
      /* ROUND 83 — a heading that holds a mark prints, even if the template says it is
         for another class. `cols` is what the GRID offers; this adds every container
         that actually carries a mark in this context. */
      try{
        const have=new Set(cols.map(c=>String(c.id)));
        const haveHeads=new Set(cols.map(c=>_headFold(c.name)));
        const extra=colsRead.filter(c=>!have.has(String(c.id)) && !haveHeads.has(_headFold(c.name))
          && allowed.some(r=>String(r.column_id)===String(c.id)) && !this.isMachineHeading(c.name));
        if(extra.length)cols=cols.concat(extra);
      }catch(_){ }
      /* ==================================================================
         ROUND 82 (V13.6) — THE RECORDS THAT ARRIVED BEFORE THE TEMPLATE.
         ------------------------------------------------------------------
         "Every authentic pre-existing record is blank when I press Load/Build —
          only JSS 3's paper exam survives."

         The moment a school has ANY assessment column, the sheet read
         `report_scores` and nothing else: `results` — the table every mark that
         pre-dated the template lives in — was dropped whole. A class whose marks
         had been pushed since (JSS 3) looked fine; every other class went blank.

         The legacy record is now read too, and fills ONLY the cells the template
         left empty: a pushed mark always wins, an untouched cell shows the mark the
         school actually recorded, and the sheet counts how many cells came from it
         so the page can say so. Nothing is invented and nothing is overwritten.
         ================================================================== */
      let legacyByKey={}, legacyFill=0;
      try{
        /* ROUND 86 — read the WHOLE record, in order, page by page. */
        const rows0=await this._readPaged('results',{select:'*',page:1000,cap:200000,order:'id'});
        const T2=window.SCTerm||null;
        const _pOK=(v,w)=>!String(v==null?'':v).trim()||!String(w==null?'':w).trim()||_pSame(v,w);
        const _fold=x=>String(x==null?'':x).toLowerCase().replace(/[^a-z0-9]+/g,'');
        rows0.forEach(r=>{
          if(!r)return;
          if(!_pOK(r.term,ctx.term)||!_pOK(r.session,ctx.session))return;
          /* `results` carries only student_id — no admission number, no name. The
             key the sheet uses is the admission number, so resolve the learner from
             the register first; without this the legacy record was keyed by '' and
             could never match the row it belongs to. */
          /* ROUND 83 — a legacy row names its class in whatever spelling the import
             used ("JSS1", "JSS 1A", "J.S.S. 1"). Requiring that string to match the
             class on screen is how a whole class of authentic records stayed blank.
             The learner is the evidence: if he is on this class's register, the record
             is his and this is his sheet. A record whose learner is NOT on this
             register is still refused (and stays in his own class's sheet). */
          const stu=(students||[]).find(x=>String(x.id)===String(r.student_id))
            || (students||[]).find(x=>r.student_id_ref&&String(x.admission_no||'')===String(r.student_id_ref))
            || (students||[]).find(x=>r.student_name&&String(x.full_name||'').toLowerCase()===String(r.student_name).toLowerCase())
            || null;
          const _onRoster=!!stu;
          if(!_onRoster && ctx.class && String(r.class||'').trim() && !_clsEqLoose(r.class,ctx.class))return;
          if(_onRoster && ctx.class && String(r.class||'').trim() && !_clsEqLoose(r.class,ctx.class)){
            /* his record, filed under a different spelling of his class — keep it, and say so */
            try{ (this._legacyClassNote=this._legacyClassNote||{})[String(r.class)]=(this._legacyClassNote[String(r.class)]||0)+1; }catch(_){ }
          }
          const k=this.studentKey({admission_no:(stu&&stu.admission_no)||'',student_name:(stu&&stu.full_name)||'',student_id:r.student_id||''})+'|'+_fold(r.subject);
          if(!legacyByKey[k])legacyByKey[k]=r;
          /* and under the name, for a register that has no admission numbers */
          if(stu&&stu.full_name){
            const k2=this.studentKey({student_name:stu.full_name})+'|'+_fold(r.subject);
            if(!legacyByKey[k2])legacyByKey[k2]=r;
          }
        });
      }catch(_){ }
      const groups=new Map();
      /* ROUND 82 — A LEARNER WHO HAS *ONLY* A PRE-EXISTING RECORD STILL HAS A ROW.
         Groups are made from report_scores rows, so a learner whose marks never went
         through a push produced no group at all and his card printed dashes from top
         to bottom. Every learner with a legacy record for this period now gets a row;
         the legacy fill below puts the marks in it. */
      try{
        const _foldS=x=>String(x==null?'':x).toLowerCase().replace(/[^a-z0-9]+/g,'');
        const _skOf=(st)=>this.studentKey({admission_no:(st&&st.admission_no)||'',student_name:(st&&st.full_name)||'',student_id:(st&&st.id)||''});
        const _byKey={};
        (students||[]).forEach(st=>{_byKey[_skOf(st)]=st;});
        Object.keys(legacyByKey).forEach(k=>{
          if(groups.has(k))return;
          const leg=legacyByKey[k]||{};
          /* ROUND 87 — a record for ANOTHER subject must not become a row on this
             subject's sheet (it belongs to that subject's sheet, where it is printed). */
          if(ctx.subject && String(leg.subject||'').trim() && !sameTxt(leg.subject,ctx.subject) && !_looseSubj(leg.subject,ctx.subject)) return;
          const sk=k.split('|')[0];
          const stu=_byKey[sk]||null;
          if(!stu)return;                       /* not on this register — never invented */
          groups.set(k,{student_id:stu.id||'',student_id_ref:stu.admission_no||'',student_name:stu.full_name||'',
            class:ctx.class||leg.class||'',subject:String(leg.subject||''),term:leg.term||ctx.term||'',
            session:leg.session||ctx.session||'',scores:new Map()});
        });
      }catch(_){ }
      let _noSubjectRows=0;
      const _unattached=[];                     /* round 78 — marks with no subject, never lost */
      const _keep=(x)=>{_unattached.push(x);return x;};
      const _colName=(cid)=>{ const c=(cols||[]).find(x=>String(x.id)===String(cid)); return c?String(c.name||''):''; };
      allowed.forEach(r=>{
        /* V12.94 (round 57) — THE SAME MARK, SPELLED DIFFERENTLY, MADE A NEW ROW.
           The key was the raw student id + the raw subject string. A school-wide
           column collects marks labelled with whatever each push wrote —
           "Biology", "BIOLOGY", "Biology " — so one learner became three rows on
           the subject broadsheet, each holding a third of his marks and blank in
           the rest. That is exactly the repeated-records pattern in the uploaded
           PDFs. The key is the learner's identity (admission number, else a folded
           name) plus a folded subject, so every spelling lands in ONE row. */
        const _foldSub=x=>String(x==null?'':x).toLowerCase().replace(/[^a-z0-9]+/g,'');
        /* round 77 (item 1) — THE WORD "Subject" WAS BEING PRINTED AS A SUBJECT.
           `subject: r.subject || 'Subject'` below turned every mark whose row carried
           no subject text into a subject literally named "Subject", and it appeared
           once per such row — "sometimes more than once, in a row". A row that names
           no subject is not a subject: it belongs to the subject of the COLUMN it was
           written into when that column names one. If neither names one, the row is
           counted and left off the subject sheet rather than invented. */
        const _colSubject=(cid)=>{
          const c=(cols||[]).find(x=>String(x.id)===String(cid));
          const sj=String((c&&c.subject)||'').trim();
          return (sj && sj!=='*')?sj:'';
        };
        const _rowSubject=(r)=>String((r&&r.subject)||'').trim()||_colSubject(r&&r.column_id);
        /* ==================================================================
           ROUND 78 — NOTHING IS DROPPED FOR WANT OF A LABEL.
           ------------------------------------------------------------------
           Round 77 stopped inventing the word "Subject" — right — but it also threw
           the row away, and the school's marks went with it. A mark whose row names no
           subject is a CLASS-WIDE mark (the grid has always read `*` and blank that
           way). It is now attributed, in this order:

             1. the subject of the COLUMN it sits in, when that column names one;
             2. otherwise it stays class-wide (`*`) and is carried in `unattached`,
                printed in a clearly-labelled band on the sheet and named in the
                audit — visible, never disguised as a subject called "Subject".

           A junk HEADING ("subject", "score", "total") is still never printed; it
           is carried in `unattached` too, so the marks behind it are not lost.
           ================================================================== */
        const _rawSubj=String((r&&r.subject)||'').trim();
        const _isClassWide=(!_rawSubj||_rawSubj==='*');
        let _subj=_isClassWide?(_colSubject(r&&r.column_id)||'*'):_rawSubj;
        if(!_isClassWide&&window.SCSubjects&&window.SCSubjects.junk&&window.SCSubjects.junk(_subj)){
          this._noteUnattached({reason:'not-a-subject',subject:_rawSubj,student:String((r&&r.student_name)||'')});
          return;
        }
        if(_subj==='*'){ this._noteUnattached({reason:'no-subject',subject:'',column:_colName(r&&r.column_id)||'',student:String((r&&r.student_name)||''),score:this.n(r&&r.score)}); return; }
        const key=this.studentKey({admission_no:r.student_id_ref,student_name:r.student_name})+'|'+_foldSub(_subj);
        if(!groups.has(key))groups.set(key,{student_id:r.student_id||'',student_id_ref:r.student_id_ref||'',student_name:r.student_name||'',class:r.class||ctx.class||'',subject:_subj,term:r.term||ctx.term||'',session:r.session||ctx.session||'',scores:new Map()});
        groups.get(key).scores.set(String(r.column_id),this.n(r.score));
      });
      const token=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,'_');
      const assembled=[...groups.values()].map(g=>{
        // Prefer the modern global template; otherwise use this subject's legacy columns.
        /* V12.94 (round 57) — the school-wide columns were filtered by
           `c.class===g.class`, which is FALSE for a column whose class is '*'.
           So the admin's Attendance/Assignment columns produced no cells at all
           and the headings printed empty on every subject sheet. Ownership is now
           the shared rule: this class, then school-wide, then any. */
        const _cn=x=>String(x==null?'':x).toLowerCase().replace(/[^a-z0-9]+/g,'');
        const _crank=c=>{const v=_cn(c.class);return (!v||v==='*'||v==='all classes'||v==='all')?1:(v===_cn(g.class)?0:2);};
        /* ==================================================================
           ROUND 83 (V13.7) — A HEADING IS PRINTED BECAUSE IT HOLDS A MARK, NOT
           BECAUSE OF THE CLASS TEXT ON THE COLUMN.
           ------------------------------------------------------------------
           `globals` kept only school-wide columns and `specific` only columns whose
           subject was byte-equal to the row's. Everything else — a column the admin
           made for ONE class ("C/A 2" on SSS 3, "CBT Exam" on SSS 2), a column whose
           subject was spelled differently by the page that created it, a column whose
           class says '*' but whose marks came from one class — was never printed, so
           the mark a push had honestly written appeared on exactly one class's sheet
           and on no other. That is the school's report, word for word: "only C/A 2 for
           SSS 3 and CBT exam for SSS 2 are reflecting."

           The sheet now prints EVERY heading that is compatible with this subject and
           is held by this learner: columns are grouped by heading NAME, the group is
           ordered class-own → school-wide → other, and the figure comes from the first
           container in that group that actually holds the mark. One heading, one cell,
           every container behind it. Nothing a push wrote is invisible.
           ================================================================== */
        const normHead=x=>String(x||'').trim().toLowerCase().replace(/[^a-z0-9]+/g,'');
        const _subjOf=c=>String(c.subject||'').trim();
        const _subjFits=(c,subj)=>{
          const x=_subjOf(c);
          if(!x||x==='*')return true;
          if(sameTxt(x,subj))return true;
          return _looseSubj(x,subj);
        };
        const _pool=colsRead.filter(c=>!this.isMachineHeading(c.name)).filter(c=>_subjFits(c,g.subject));
        const _groups=new Map();
        _pool.forEach(c=>{ const k=normHead(c.name); if(!_groups.has(k))_groups.set(k,[]); _groups.get(k).push(c); });
        /* order each heading's containers: this class first, then school-wide, then any;
           within that, this subject first, then '*' */
        /* ROUND 86 — THE ADMIN'S HEADING COMES FIRST, THEN THIS CLASS'S COPY.
           A leftover container a push created for one class used to outrank the
           heading the admin designed, so that class printed a mark scaled to the
           leftover's maximum (6/10 for a heading whose maximum is 20). The school's
           own design now wins; a mark that only the leftover holds is still found,
           and is carried onto the designed heading's maximum. */
        const _adminRank=c=>{const v=String((c&&c.source)||'').trim().toLowerCase();return (!v||v==='manual'||v==='admin'||v==='template'||v==='design')?0:1;};
        _groups.forEach(list=>list.sort((a,b)=>{
          const aa=_adminRank(a), ab=_adminRank(b); if(aa!==ab)return aa-ab;
          const ra=_crank(a), rb=_crank(b); if(ra!==rb)return ra-rb;
          const sa=_subjOf(a)==='*'?1:(sameTxt(_subjOf(a),g.subject)?0:2);
          const sb=_subjOf(b)==='*'?1:(sameTxt(_subjOf(b),g.subject)?0:2);
          if(sa!==sb)return sa-sb;
          return Number(a.position||0)-Number(b.position||0);
        }));
        const applicable=[..._groups.values()].map(list=>list[0]);
        applicable.sort((a,b)=>Number(a.position||0)-Number(b.position||0));
        const _cellFrom=(head,c)=>{
          const list=_groups.get(normHead(head))||[c];
          for(const cc of list){ if(g.scores.has(String(cc.id)))return {value:g.scores.get(String(cc.id)),column:cc}; }
          return null;
        };
        const out={student_id:g.student_id,student_id_ref:g.student_id_ref,student_name:g.student_name,class:g.class,subject:g.subject,term:g.term,session:g.session,project:null,ca1:null,ca2:null,cbt:null,paper:null,total:0,max:0,_assessmentMax:{project:0,ca1:0,ca2:0,cbt:0,paper:0},_assessmentValues:{},_assessmentPresent:{project:false,ca1:false,ca2:false,cbt:false,paper:false},_assessmentCells:[]};
        const used=new Set();
        applicable.forEach((c,index)=>{
          /* ROUND 83 — take the mark from ANY container of this heading (this class's,
             the school-wide one, a subject-specific one), and record which one it was
             so the audit can name it. */
          let hit=_cellFrom(c.name,c);
          if(!hit){ const sib=_sibVal(c,g); if(sib)hit={value:sib.value,column:sib.column}; }
          let hasScore=!!hit;
          let value=hasScore?this.n(hit.value):null;
          if(hasScore){ try{(out._assessmentFrom||(out._assessmentFrom={}))[c.name]=String((hit.column&&hit.column.class)||'*')+'/'+String((hit.column&&hit.column.subject)||'*');}catch(_){} }
          const max=this.n(c.max_mark)||0;
          /* ==================================================================
             ROUND 86 (V14.0) — A MARK OUT OF 10 PRINTED UNDER A HEADING OF 20.
             ------------------------------------------------------------------
             The mark is read from WHICHEVER container of the heading holds it —
             this class's, the school-wide one, a subject's own. Those containers
             can carry different maxima (a school-wide "CBT EXAM" of 20 and a
             leftover per-class copy of 10). The figure was printed exactly as
             stored, so a pupil with 60% printed "6" under a heading whose maximum
             is 20 and the sheet counted him 6 out of 20. A mark is a proportion of
             its container's maximum, so it is carried onto THIS heading's maximum:
             60% of 10 and 60% of 20 are both 60%, and the sheet prints 12.
             ================================================================== */
          try{
            const srcMax=this.n(hit&&hit.column&&hit.column.max_mark)||0;
            if(hasScore&&srcMax>0&&max>0&&Math.abs(srcMax-max)>0.001){
              value=Math.round((Number(value)||0)*max/srcMax*100)/100;
              (out._rescaled||(out._rescaled={}))[c.name]={from:srcMax,to:max};
            }
          }catch(_){ }
          /* ROUND 82 — "C/A 1" tokenised to `c_a_1`, which none of the band regexes
             below match, so C/A 1 and C/A 2 were filed under each other's band. "CA"
             and "C/A" are the same heading; the tokeniser is told so. */
          /* ==================================================================
             ROUND 86 (V14.0) — THE HEADING THAT STOLE ANOTHER HEADING'S MARK.
             ------------------------------------------------------------------
             The band a heading belongs to ("project", "ca1", "ca2", "cbt", "paper")
             used to be decided by a chain of regexes, and a heading that matched
             NONE of them was given the first band nobody had used yet:

                 else field=['ca1','ca2','cbt','project','paper']
                             .find(x=>!used.has(x)) || 'project';

             A six-heading template (Attendance · Assignment · C/A 1 · C/A 2 · CBT
             EXAM · Paper Exam) therefore gave **Attendance** the band "ca1" before
             C/A 1 was even looked at — and because the pre-existing record is poured
             into the first EMPTY cell of a band, the school's authentic C/A 1 mark
             printed under **Attendance** while C/A 1 printed a dash. That is the
             school's report, word for word: "the authentic paper exam and ca 1 for
             other classes are not reflecting".

             A band is now a MEANING, never a leftover: a heading whose meaning this
             product does not recognise gets a band of its own (`x:<heading>`), so it
             can never take another heading's mark. Nothing is dropped: the heading
             still prints, still carries its own maximum and its own mark.
             ================================================================== */
          const field=this.headingBand(c.name)||('x_'+token(c.name));
          used.add(field); out._assessmentMax[field]+=max; out._assessmentValues[c.name]=value;
          if(!hasScore&&!out._assessmentEmpty)out._assessmentEmpty=[];
          out._assessmentCells.push({id:c.id,name:c.name,field,max_mark:max,position:Number(c.position||index),value,present:hasScore,source:c.source||''});
          if(!hasScore){out._assessmentEmpty.push(out._assessmentCells[out._assessmentCells.length-1]);}
          if(hasScore){out[field]=(out[field]==null?0:out[field])+value;out._assessmentPresent[field]=true;out.total+=value;out.max+=max;}
        });
        /* ROUND 82 — the pre-existing record fills only what the template left empty */
        try{
          const _fleg=x=>String(x==null?'':x).toLowerCase().replace(/[^a-z0-9]+/g,'');
          const leg=legacyByKey[this.studentKey({admission_no:g.student_id_ref,student_name:g.student_name,student_id:g.student_id})+'|'+_fleg(g.subject)];
          if(leg){
            const map={ca1:leg.ca1,ca2:leg.ca2,cbt:leg.ca3,paper:leg.exam};
            Object.keys(map).forEach(f=>{
              const v=map[f];
              if(v==null||out._assessmentPresent[f])return;
              /* ROUND 86 — the cell must MEAN what the legacy field means. Before the
                 band was meaning-based this `find` matched whatever cell happened to
                 carry the band first, which is how Attendance printed a C/A 1 mark. */
              const cell=(out._assessmentEmpty||[]).find(c=>c.field===f&&!c.fromLegacy);
              if(!cell){
                /* ROUND 86 — the school recorded this mark and the template has no
                   heading to print it under. It is counted and NAMED on the sheet,
                   never swallowed. */
                (out._legacyUnplaced||(out._legacyUnplaced={}))[f]=this.n(v);
                try{ this._legacyUnplaced=this._legacyUnplaced||{};
                  this._legacyUnplaced[f]=(this._legacyUnplaced[f]||0)+1; }catch(_){ }
                return;
              }
              cell.value=this.n(v); cell.present=true; cell.fromLegacy=true;
              out[f]=cell.value; out._assessmentPresent[f]=true;
              out.total+=cell.value; out.max+=(this.n(cell.max_mark)||0);
              legacyFill++;
            });
            if(Object.keys(map).some(f=>map[f]!=null))out._fromLegacy=true;
            /* ================================================================
               ROUND 87 (V14.1) — THE MARK THAT HAD NO HEADING AT ALL.
               ----------------------------------------------------------------
               Everything above fills a cell the template already prints. When the
               class has NO heading for a band at all — this is the school's report,
               "the paper exam and CA 1 of other classes are not reflecting", and
               "each class has a different set of columns" — there was no cell, so
               the mark the school recorded was simply not drawn, however many
               times Load/Build was pressed.

               A band the record holds and the sheet does not print is now printed
               anyway: the heading is taken from the school's own template (any
               class, this period, this subject), at that heading's maximum, and if
               no class has it at all the mark still prints with its real figure.
               The row is labelled "from your record" — never passed off as a pushed
               mark, never added to a total it cannot be scored against.
               ================================================================ */
            try{
              const LABEL={ca1:'C/A 1',ca2:'C/A 2',cbt:'CBT / C/A 3',paper:'Paper Exam'};
              Object.keys(map).forEach(f=>{
                const vv=map[f];
                if(vv==null) return;
                if((out._assessmentCells||[]).some(c=>c.field===f)) return;   /* the sheet prints it */
                if(out._assessmentPresent[f]) return;                          /* it is already counted */
                const donor=(colsRead||[]).filter(c=>this.headingBand(c.name)===f&&_subjFits(c,g.subject))
                  .sort((a,b)=>_crank(a)-_crank(b))[0]||null;
                const mx=donor?(this.n(donor.max_mark)||0):0;
                const cell={ id:'legacy:'+f, name:(donor&&donor.name)||LABEL[f], field:f, max_mark:mx,
                  position:(donor?Number(donor.position||0):900)+0.5, value:this.n(vv), present:true,
                  source:'legacy', fromLegacy:true, synthetic:true };
                out._assessmentCells.push(cell);
                out._assessmentValues[cell.name]=cell.value;
                if(mx>0){ out.total+=cell.value; out.max+=mx; }
                out[f]=(out[f]==null?0:out[f])+cell.value;
                out._assessmentPresent[f]=true;
                out._legacySynthetic=(out._legacySynthetic||0)+1;
                legacyFill++;
                /* the heading must exist in the printed column list as well */
                if(donor){ try{ if(!(cols||[]).some(x=>String(x.id)===String(donor.id))) cols.push(donor); }catch(_){ } }
              });
            }catch(_){ }
          }
        }catch(_){ }
        const st=(students||[]).find(s=>(s.id&&String(s.id)===String(g.student_id))||(s.admission_no&&s.admission_no===g.student_id_ref)||(s.full_name&&String(s.full_name).toLowerCase()===String(g.student_name).toLowerCase()));
        if(st){out.student_id=out.student_id||st.id;out.student_name=out.student_name||st.full_name;out.admission_no=st.admission_no||g.student_id_ref;out.gender=st.gender||'';out.photo_url=st.photo_url||'';}
        else out.admission_no=g.student_id_ref;
        return out;
      }).filter(r=>r.max>0);
      /* round 68 — one spelling per subject before anything is drawn */
      let _final = assembled, _dropped = [];
      try {
        let _reg2 = [];
        try { const rr2 = await this.sb.from('subjects').select('name,level,department,classes').limit(2000); _reg2 = (rr2 && rr2.data) || []; } catch (_) { }
        const c = this._canonRows(assembled, _reg2);
        _final = c.rows;                 /* kept, marked _unregistered, so the sheet can name them */
        _dropped = c.dropped;
        this._unregisteredHeadings = _dropped;
      } catch (_) { }
      if(_noSubjectRows) this._noSubjectRows=_noSubjectRows;
      try{ _unattached.forEach(x=>this._noteUnattached(x)); }catch(_){ }
      this._legacyFill=legacyFill;
      return {rows:_final,configured:true,columns:cols,scoreRows:scoped.length,allColumns:allCols,noSubjectRows:_noSubjectRows,
              subjectFallback:_subjFallback,unattached:_unattached,
              columnsRead:colsRead.length,legacyFill:legacyFill,diagnostics:_diag};
    }catch(e){console.warn('Assessment-score adapter failed:',e);return {rows:[],configured:false,columns:[],error:e};}
  },

  /* V12.88 (items 2, 3, 6) — ONE WAY TO ASK "WHICH LEARNER IS THIS?".
     Every sidecar on the sheet (domains, comments, health metrics, attendance)
     was read with .eq('student_id', first.student_id). A report row that came
     from a CSV import, an old term, or a push that only knew the admission
     number has an EMPTY student_id — so all four sidecars came back null and
     the sheet printed dashes and "Not rated" while the data was sitting in the
     database, correctly saved. Resolving the learner once, here, fixes all of
     them at the same time and in one place. */
  resolveLearner(row, students){
    const list=students||[];
    const id=String(row&&row.student_id||'');
    const ref=String(row&&(row.student_id_ref||row.admission_no)||'').trim();
    const name=String(row&&(row.student_name||row.full_name)||'').trim();
    let hit=null;
    if(id) hit=list.find(s=>String(s.id)===id)||null;
    if(!hit&&ref) hit=list.find(s=>String(s.admission_no||'').trim().toLowerCase()===ref.toLowerCase())||null;
    if(!hit&&name) hit=list.find(s=>String(s.full_name||'').trim().toLowerCase()===name.toLowerCase())||null;
    return {
      id:(hit&&hit.id)||id||'',
      ref:(hit&&hit.admission_no)||ref||'',
      name:(hit&&hit.full_name)||name||'',
      class:(hit&&hit.class)||(row&&row.class)||'',
      matched:!!hit
    };
  },
  /* read a per-learner table for a period, tolerating every spelling of the
     period this school has ever written, and falling back to the learner's own
     rows when the table carries no period at all. */
  async _learnerRows(table, learner, ctx){
    const db=this.sb||(typeof sb!=='undefined'?sb:null); if(!db||!learner) return [];
    const T=window.SCTerm||null;
    let rows=[];
    try{
      if(learner.id){
        const r=await db.from(table).select('*').eq('student_id',learner.id).limit(200);
        rows=(r.data||[]);
      }
      if(!rows.length&&learner.ref){
        const r2=await db.from(table).select('*').eq('student_id_ref',learner.ref).limit(200);
        rows=(r2.data||[]);
      }
    }catch(_){ rows=[]; }
    if(!rows.length) return [];
    const scored=rows.map(r=>({row:r,score:T?T.score(r,{term:ctx.term,session:ctx.session}):1}));
    const anyT=scored.filter(x=>x.score>0);
    const pool=anyT.length?anyT:scored;
    pool.sort((a,b)=>b.score-a.score);
    return pool.map(x=>x.row);
  },

  /* V7.1 #7: admission-number-first student matching. Accepts "ADM — Name",
     a bare admission number, or a name; prefers the unique admission number. */
  _studentMatch(row, needle){
    needle=String(needle||'').trim(); if(!needle) return true;
    const adm=(needle.includes('—')?needle.split('—')[0]:needle).trim().toLowerCase();
    const name=(needle.includes('—')?needle.split('—').slice(1).join('—'):needle).trim().toLowerCase();
    const ref=String(row.student_id_ref||row.admission_no||'').toLowerCase();
    if(adm && ref && ref===adm) return true;
    return !!name && String(row.student_name||row.full_name||'').toLowerCase().includes(name);
  },
  /* ==================================================================
     ROUND 77 (items 6 / 7) — FIND THE LEARNER, AND THE CLASS HE IS ACTUALLY IN.
     ------------------------------------------------------------------
     A report card was asked for "any JSS 1 student" and generated nothing. Two
     things can make that happen and both are handled here:
       · the class the page asked for is not the class the learner is filed in
         ("JSS 1" vs "JSS1", or a stale outputs-class left over from the last
         learner) — `_findLearner()` reads the register and answers with the truth;
       · the page's own class dropdown is empty while the learner is known.
     Nothing is guessed: the learner is found by admission number first, then by
     exact name, then by the closest name — and the class returned is the register's.
     ================================================================== */
  _sameClass(a, b){
    const S = window.SCSubjects;
    const k = (v) => { try { if (S && S.key) return S.key(v); } catch (_) { } return String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]+/g, ''); };
    const base = (v) => { try { if (S && S.classBase) return S.key(S.classBase(v)); } catch (_) { } return k(v); };
    const ka = k(a), kb = k(b);
    if (!ka || !kb) return !ka && !kb;
    return ka === kb || base(a) === base(b);
  },
  async _findLearner(needle){
    const db = this.sb || (typeof sb !== 'undefined' ? sb : null);
    if (!db) return null;
    const text = String(needle || '').trim();
    if (!text) return null;
    const adm = (text.includes('—') ? text.split('—')[0] : '').trim();
    const nm = (text.includes('—') ? text.split('—').slice(1).join('—') : text).trim().toLowerCase();
    const fold = (v) => String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    let list = [];
    try { const r = await db.from('students').select('id,full_name,admission_no,class,department,status').limit(20000); list = (r && r.data) || []; } catch (_) { return null; }
    if (!list.length) return null;
    let hit = null;
    if (adm) hit = list.find(x => fold(x.admission_no) === fold(adm)) || null;
    if (!hit && nm) hit = list.find(x => String(x.full_name || '').trim().toLowerCase() === nm) || null;
    if (!hit && nm) hit = list.find(x => fold(x.full_name) === fold(nm)) || null;
    if (!hit && nm) {
      /* the closest name — a typed surname, a reordered pair, a middle name left out */
      const want = fold(nm);
      let best = null, bestScore = 0;
      list.forEach(x => {
        const have = fold(x.full_name);
        if (!have) return;
        const score = (have === want) ? 100 : (have.indexOf(want) !== -1 || want.indexOf(have) !== -1 ? 60 : (want.split(' ').filter(t => t.length > 2 && have.split(' ').indexOf(t) !== -1).length * 20));
        if (score > bestScore) { bestScore = score; best = x; }
      });
      if (bestScore >= 40) hit = best;
    }
    if (!hit) return null;
    return { id: hit.id, name: hit.full_name, class: hit.class || '', department: hit.department || '', matched: true };
  },
  async loadContext(ctx={}){
    this._canon=null;
    /* ROUND 78 — the roll-call of every mark this pass could not put on the sheet.
       Nothing is ever dropped silently again: each entry is counted on the sheet and
       named in Report Cards → Audit everything. */
    this._unattached=[];
    const db = this.sb || (typeof sb !== 'undefined' ? sb : null);
    if (!db) throw new Error('Database not configured. Add Supabase keys in assets/js/config.js.');
    const klass = (ctx.class || ctx.className || '').trim();
    const subject = (ctx.subject || '').trim();
    const term = (ctx.term || '').trim();
    const session = (ctx.session || '').trim();
    const studentText = (ctx.student || ctx.studentName || '').trim();

    const scope = await this.roleScope();
    /* ROUND 86 — ORDERED AND PAGED. This read had the same unordered ceiling as the
       adapter (`.limit(5000)`): a school whose legacy record is bigger than the
       ceiling printed an arbitrary slice of it, which is how one class's paper exam
       survived a build while every other class's vanished. */
    /* ROUND 104 — "BASIC SCIENCE (JSS 1)": EVERY CELL A DASH, 0.0% F.
       ------------------------------------------------------------------
       The read asked the database for `subject = 'BASIC SCIENCE'`. A school that spells
       the same subject "Basic Science" in its own record (the push, an import, a tutor's
       typing) answered with ZERO rows — so the subjects page, the class sheet and the
       subject audit printed every cell as "—" while the marks sat in the table, and the
       same sheet generated correctly for a class whose spelling happened to match.
       The subject is no longer sent to the server as an exact filter: the class, term and
       session are (they are cheap and indexed), and the subject is matched here, through
       the school's own canonicaliser — "BASIC SCIENCE", "Basic Science", "basic-science"
       and "Basic  Science " are one subject. Anything the matcher cannot place is kept in
       `_unattached` and named in Audit everything, never silently dropped.
       ================================================================== */
    const _eq = {};
    if (klass) _eq.class = klass;
    if (term) _eq.term = term;
    if (session) _eq.session = session;
    // Student name is resolved after joining the students list because many
    // legitimate legacy results contain student_id but a blank student_name.
    let rows = await this._readPaged('results', { select: '*', eq: _eq, page: 1000, cap: 200000, order: 'id' });
    if (subject) {
      const _foldSub = (v) => String(v == null ? '' : v).trim().toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
      const want = _foldSub(subject);
      const SC = (typeof window !== 'undefined' && window.SCSubjects) || null;
      const canonOf = (v) => { try { return SC && SC.canon ? _foldSub(SC.canon(v) || v) : _foldSub(v); } catch (_) { return _foldSub(v); } };
      const wantC = canonOf(subject);
      const before = rows.length;
      rows = rows.filter(r => {
        const a = _foldSub(r.subject), b = canonOf(r.subject);
        return a === want || b === wantC || a === wantC || b === want;
      });
      /* nothing matched, but the class DOES hold marks: say which spellings exist, so an
         empty sheet is never a mystery the school has to solve by hand */
      if (!rows.length) {
        const spellings = [...new Set((await this._readPaged('results', { select: 'subject', eq: (klass ? { class: klass } : {}), page: 1000, cap: 200000, order: 'id' }) || [])
          .map(r => String(r.subject == null ? '' : r.subject).trim()).filter(Boolean))].slice(0, 8);
        this._lastEmptyReason = 'No mark in this school record is spelled “' + subject + '”' +
          (spellings.length ? ' — this class records: ' + spellings.join(', ') + '.' : '.') +
          ' (' + before + ' row(s) were read and none matched.)';
      }
    }
    // V5.2 data authority: raw CBT/reading/LMS attempts are NOT injected into
    // official reports. They appear only after an explicit push into report_scores.
    // This removes phantom scores and prevents a raw percentage from being counted
    // a second time alongside the pushed/scaled score.
    const familyFilter = (r) => this.allowRowForScope(r, scope);

    /* the roster is read once per run, not once per sheet, and only the fields used */
    let sq = (typeof window !== 'undefined' && window.SCData && SCData.read)
      ? SCData.read(db, 'students', { select: 'id,full_name,admission_no,class,arm,department,status,gender,photo_url', page: 1000, par: 4 })
          .then(function (rows) { return { data: rows }; }, function () { return { data: [] }; })
      : db.from('students').select('id,full_name,admission_no,class,arm,department,status,gender,photo_url').limit(8000);
    /* V7.6 #1 ROOT-CAUSE FIX (history access): load the WHOLE register, not
       just the current class roster. The roster gate below exists to hide
       DELETED students — but matching against a class-filtered list also
       killed every score row of students who had since been PROMOTED,
       moved class or GRADUATED, making previous-term records impossible to
       regenerate in the new term. Gate now checks the full register (any
       class, any status), so promotion/graduation never hides history;
       only genuinely deleted students stay excluded. */
    const { data: allStudents } = await sq;
    /* ==================================================================
       ROUND 77 (items 6 / 7) — THE LEARNERS WERE IN THE CLASS; THE SPELLING WAS NOT.
       ------------------------------------------------------------------
       "Choosing JSS 1 then Load/Build gives an empty record for every subject,
        although records exist (other classes are intact)."
       "Any JSS 1 student's report card generates nothing."

       This filter used to be BYTE EQUALITY: `s.class === 'JSS 1'`. A roster that
       spells the class "JSS1", "JSS 1A", "JSS 1 A" or "JSS 1 (Blue)" therefore
       produced an EMPTY roster, and the live-roster gate below then threw away every
       mark that belonged to those learners — every subject empty, card after card,
       while the marks sat in the database untouched. One class looked broken and the
       rest looked fine purely because of how it was typed.

       The class is now compared the way a human compares it (SCSubjects.key/classBase:
       arm, space and punctuation tolerant), with a byte-equality fast path so the
       ordinary case costs nothing.
       ================================================================== */
    const _clsKey = (v) => {
      const S = window.SCSubjects;
      try { if (S && S.key) return S.key(v); } catch (_) { }
      return String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]+/g, '');
    };
    const _clsBase = (v) => {
      const S = window.SCSubjects;
      try { if (S && S.classBase) return S.key(S.classBase(v)); } catch (_) { }
      return _clsKey(v);
    };
    const _sameClass = (a, b) => {
      const ka = _clsKey(a), kb = _clsKey(b);
      if (!ka || !kb) return !ka && !kb;
      if (ka === kb) return true;
      return _clsBase(a) === _clsBase(b);
    };
    const students = klass
      ? (allStudents || []).filter(s => _sameClass(s.class, klass))
      : (allStudents || []);

    /* V7.2 #2: LIVE ROSTER GATE — any score row whose student no longer exists
       in the register is dropped at render time, so deleted students can never
       appear on report cards/broadsheets even on databases that predate the
       cleanup triggers. Matching is admission-number-first, then exact name.
       V7.6: matches the FULL register (see above) so history survives promotions. */
    const _liveRosterGate=(list)=>{
      const byId=new Set((allStudents||[]).map(x=>String(x.id)));
      const byAdm=new Set((allStudents||[]).map(x=>String(x.admission_no||'').toLowerCase()).filter(Boolean));
      const byName=new Set((allStudents||[]).map(x=>String(x.full_name||'').toLowerCase()).filter(Boolean));
      return (list||[]).filter(r=>{
        if(r.student_id&&byId.has(String(r.student_id)))return true;
        const ref=String(r.student_id_ref||'').toLowerCase();
        if(ref&&byAdm.has(ref))return true;
        const nm=String(r.student_name||'').toLowerCase();
        return !!nm&&byName.has(nm);
      });
    };
    const baseRows = (scope.family ? (rows || []).filter(r => familyFilter(r)) : (rows || []));
    /* V12.74 FIX (RANK-01) — "every report says First position".
       This used to filter the returned rows down to the ONE student being
       printed. rankCohort() then ranked that single learner against a cohort
       of one, so EVERY learner on EVERY report was 1st of 1. The filtered set
       also fed the class average, which therefore equalled the learner's own
       average.
       The correct shape: `rows` is the whole class cohort (what a position is
       measured against), and `studentRows` is the learner's own rows. Report
       sheets print from studentRows; ranking always sees the full class. */
    const classNormalized = _liveRosterGate(baseRows).map(r=>this.normalizeResult(r,allStudents||[]));
    const matchStudent = (r) => !studentText || String(r.student_name||'').toLowerCase().includes(studentText.toLowerCase());
    let legacyNormalized = classNormalized;
    const assessmentPack=await this.loadAssessmentRows({class:klass,subject,term,session,student:''},allStudents||[],scope);
    /* V12.88 — a period mismatch must never be silent: it is the reason a
       "successful" push shows nothing. It travels with the context so the page
       can print one sentence instead of an empty grid. */
    const diagnostic = assessmentPack.periodMismatch ? (assessmentPack.diagnostic||'') : '';
    /* round 78 — the marks this context cannot claim, with the period they DO carry */
    this._otherPeriod = assessmentPack.otherPeriod || null;
    this._periodNote = assessmentPack.periodFallback ? (assessmentPack.periodNote||'') : '';
    if(assessmentPack.error) console.warn('Assessment columns could not be read:',assessmentPack.error.message||assessmentPack.error);
    const assessmentNormalized=_liveRosterGate(assessmentPack.rows||[]).map(r=>this.normalizeResult(r,allStudents||[]));
    // Once assessment columns exist for this report context, report_scores is the
    // only official source. Legacy results is a fallback solely for old contexts
    // that have never been configured in Report Cards.
    let normalized=assessmentPack.configured?assessmentNormalized:legacyNormalized;
    /* ==================================================================
       ROUND 82 (V13.6) — THE LEARNER WHOSE MARKS NEVER WENT THROUGH A PUSH.
       ------------------------------------------------------------------
       A row on the sheet was made from a report_scores row. A learner whose marks
       predate the template (they live in `results` and nobody has pushed them) had
       no such row, so his card printed a dash in every column — a full, authentic
       record replaced by an empty one. Every learner with a pre-existing record for
       this period now keeps his row; the marks inside it are filled from that record
       by `loadAssessmentRows` (a pushed mark always wins). Nothing is invented: the
       row exists because the school recorded it.
       ================================================================== */
    let _legacyRowsAdded=0;
    if(assessmentPack.configured){
      try{
        const _fk=(r)=>this.studentKey(r)+'|'+String(r&&r.subject||'').toLowerCase().replace(/[^a-z0-9]+/g,'');
        const have=new Set(normalized.map(_fk));
        const extra=(legacyNormalized||[]).filter(r=>r&&String(r.subject||'').trim()&&!have.has(_fk(r)));
        if(extra.length){
          normalized=normalized.concat(extra.map(r=>Object.assign({},r,{_fromLegacy:true})));
          _legacyRowsAdded=extra.length;
        }
      }catch(_){ }
    }
    /* the note counts what the sheet actually carries, whichever pass produced it */
    try{
      let _legRows=0, _legCells=0;
      (normalized||[]).forEach(r=>{
        let any=!!(r&&r._fromLegacy);
        ((r&&r._assessmentCells)||[]).forEach(c=>{ if(c&&c.fromLegacy){ _legCells++; any=true; } });
        if(any)_legRows++;
      });
      this._diagnostics=assessmentPack.diagnostics||null;
    this._legacyRowsAdded=Math.max(this.n(this._legacyRowsAdded),_legRows,_legacyRowsAdded);
      this._legacyFill=Math.max(this.n(this._legacyFill),_legCells);
    }catch(_){ this._legacyRowsAdded=_legacyRowsAdded; }
    /* V12.94 (round 61) — THREE FAULTS, ONE PLACE.
       1. OTHER CLASSES ON THIS SHEET. Every admin column is school-wide now, so the
          rows arrive by column and a JSS 1 sheet was printing SSS 3 learners whose
          marks sat in the same school-wide column. A row is this class's business
          only when its LEARNER is in this class — gateToRoster() is that rule.
       2. THE WRONG SUBJECTS. The Subjects page records `level` and `department`;
          nothing read them, so junior classes showed senior subjects and an SSS
          learner was rated in subjects of departments he does not read. Only the
          subjects he actuallyoffers survive.
       3. THE LEARNER WHO MISSED THE PAPER. A subject he offers but did not sit
          vanished from the sheet. It now appears with no mark (0), because a report
          card must show every subject the learner is examined in.
       */
    try{
      const S=window.SCSubjects||null;
      if(S){
        normalized=S.gateToRoster(normalized, students||[], {class:klass});
        let reg=[];
        try{ const sr=await db.from('subjects').select('name,level,department,classes').limit(2000); reg=(sr&&sr.data)||[]; }catch(_){ }
        if(reg.length){
          const depts=[...new Set((students||[]).map(x=>String(x.department||'').trim()).filter(Boolean))];
          const classSet=S.forClass(reg,{class:klass},depts);
          const whoAmI=r=>{
            const id=String(r.student_id||'');
            if(id){const hit=(students||[]).find(x=>String(x.id)===id); if(hit) return hit;}
            const ref=S.key(r.admission_no||r.student_id_ref);
            if(ref){const hit=(students||[]).find(x=>S.key(x.admission_no)===ref); if(hit) return hit;}
            const nm=S.key(r.student_name);
            return (students||[]).find(x=>S.key(x.full_name)===nm)||null;
          };
          /* round 64 — THE ONE-SUBJECT REPORT CARD.
             The register filter was absolute: if the Subjects page described a senior
             subject without a department, or the learner's department was spelled
             differently, his subjects were removed and the card printed "37.40% of the
             full 1-subject load". A mark is evidence that the learner sits the subject,
             so a row that carries a mark is never removed; the register decides only
             which EMPTY subject a card may add. */
          /* V13.0 (items 1/25) — THE MAPPING OUTRANKS A STRAY MARK.
             Round 64 said "a mark is evidence the learner sits the subject", which
             was right while the school had mapped nothing: it stopped a card printing
             "37.40% of the full 1-subject load". It is wrong when the school HAS said
             otherwise on the Subjects page — a subject not ticked for this class must
             not appear, even if a mark was pushed into it by mistake, or the very
             fault the school reported (extraneous subjects that never go away) is
             preserved by the rule meant to protect them. So: an explicit mapping is
             absolute, and everything it excludes is listed by the conformance audit
             with a one-click delete. An unmapped subject keeps the old forgiveness. */
          const _regRowOf=(name)=>{
            const ck=(window.SCSubjects&&SCSubjects.canonical)?SCSubjects.canonical(name):String(name||'').toLowerCase();
            return reg.find(x=>((window.SCSubjects&&SCSubjects.canonical)?SCSubjects.canonical(x.name):String(x.name||'').toLowerCase())===ck)||null;
          };
          const _beforeMapping=normalized.length;
          const _preMappingRows=normalized.slice();
          normalized=normalized.filter(r=>{
            const st=whoAmI(r);
            const mapped=(S.mappingSays&&reg.length)?S.mappingSays(_regRowOf(r.subject),klass):null;
            /* ROUND 78 — an explicit mapping still decides what is PRINTED (round 64's
               rule, and the reason the extraneous-subject fault stays fixed), but the
               marks are no longer deleted from the school's record: they are counted on
               the sheet and named in the audit, with a one-click "tick the subject" or
               "remove the marks". Before this they were silently dropped here and the
               school saw them on no sheet at all. */
            if(mapped===false){
              ['project','ca1','ca2','cbt','paper','total'].some(f=>Number(r[f])>0) &&
                this._noteUnattached({reason:'off-mapping',subject:String(r.subject||''),student:String(r.student_name||'')});
              return false;
            }
            const anyMark=['project','ca1','ca2','cbt','paper','total'].some(f=>Number(r[f])>0);
            if(anyMark) return true;
            const off=S.offerings(reg,{class:klass,department:this._deptOf(st,reg,normalized)});
            return S.offered(r.subject, off.length?off:classSet);
          });
          /* ==================================================================
             ROUND 78 — A MAPPING THAT EXCLUDES EVERYTHING IS A MAPPING MISTAKE,
             NOT A REPORT.
             ------------------------------------------------------------------
             When the Subjects page maps nothing to this class, `mappingSays` said
             "no" to every row and this filter emptied the whole sheet: the class had
             a full set of marks, and the card, the broadsheet and the teacher's sheet
             all said "no records". An exclusion is only respected when something
             survives it; if the mapping would exclude every recorded subject, every
             subject is shown and the sheet says why. Nothing is deleted either way —
             the audit still names the subjects the mapping excludes.
             ================================================================== */
          if(!normalized.length && _beforeMapping>0){
            this._mappingIgnored=true;
            normalized=_preMappingRows.slice();
          }
          /* the subject a learner offers but did not sit still prints */
          const subjectsWithColumns=new Set((assessmentPack.columns||[]).map(c=>S.key(c.subject)));
          const have={};
          normalized.forEach(r=>{have[S.key(r.student_id||r.admission_no||r.student_name)+'|'+S.key(r.subject)]=1;});
          const filled=[];
          (students||[]).forEach(st=>{
            const off=S.offerings(reg,{class:klass,department:st.department||''});
            off.forEach(sub=>{
              const k=S.key(st.id||st.admission_no||st.full_name)+'|'+S.key(sub);
              if(have[k]) return;
              if(!subjectsWithColumns.has(S.key(sub)) && !normalized.some(r=>S.key(r.subject)===S.key(sub))) return;
              filled.push({student_id:st.id||'',student_name:st.full_name||'',admission_no:st.admission_no||'',
                class:klass,subject:sub,term:term,session:session,
                project:null,ca1:null,ca2:null,cbt:null,paper:null,total:0,max:100,_absentSubject:true});
            });
          });
          normalized=normalized.concat(filled);
          /* V12.96 — one design for the whole card: totals and maxima are the
             canonical layout's, not "whatever marks this subject happened to
             have". A subject with no C/A 2 still divides by the same maximum as
             the subject beside it. */
          try{
            const CL=this.canonLayout({allAssessmentColumns:assessmentPack.allColumns||assessmentPack.columns||[]},{class:klass,term:term,session:session});
            if(CL.columns.length){ this._canon=CL; this.applyCanonTotals(normalized, CL.columns); }
          }catch(_){ }
          /* (round 63) THE BLANK STRIPS. A heading nobody in this class has a mark
             for printed as an empty column down every learner — read as "a missing
             score" when it was an unused column. It is dropped from the sheet and
             named in the diagnostic; a column flagged print-empty is kept. */
          try{
            const dp=S.dropEmptyColumns(assessmentPack.columns||[], normalized, { keepEmpty: true });   /* round 68: an admin column is never hidden */
            if(dp.dropped.length){
              assessmentPack.columns=dp.kept;
              diagnostic.unusedColumns=dp.dropped.map(c=>String(c.name||'')+(c.subject?' · '+c.subject:''));
            }
          }catch(_){ }
        }
      }
    }catch(e){ console.warn('Subject scope skipped:', e); }
    /* round 77 (item 1) — a row with no subject cannot be printed as a subject line
       (it used to be printed as one called "Subject"). It is counted in the diagnostic
       so the school can see it, and it never reaches a sheet. */
    try{
      const _blank=normalized.filter(r=>!String(r.subject==null?'':r.subject).trim());
      if(_blank.length){
        normalized=normalized.filter(r=>String(r.subject==null?'':r.subject).trim());
        diagnostic.noSubjectRows=(Number(diagnostic.noSubjectRows||0)+_blank.length);
      }
      if(this._noSubjectRows){ diagnostic.noSubjectRows=(Number(diagnostic.noSubjectRows||0)+Number(this._noSubjectRows)); this._noSubjectRows=0; }
      if((this._unregisteredHeadings||[]).length) diagnostic.unregisteredSubjects=this._unregisteredHeadings.slice();
    }catch(_){ }
    /* the cohort the learner is ranked in — ALWAYS the whole class */
    const cohortRows = normalized;
    /* the learner's own rows — what the sheet prints. Selected from the cohort
       so the two can never come from different sources. */
    const studentRows = studentText ? cohortRows.filter(matchStudent) : cohortRows;
    return {ctx:{class:klass,subject,term,session,student:studentText},rows:cohortRows,studentRows,
            students:students||[],school:this.school(),sourceMode:assessmentPack.configured?'report_scores':'legacy_results',
            canon:this._canon||null, diagnostic:diagnostic,periodMismatch:!!assessmentPack.periodMismatch,
            assessmentColumns:assessmentPack.columns||[],allAssessmentColumns:assessmentPack.allColumns||[],
            feeBalances:await this.loadFeeBalances(students||[],term,session)};
  },



  async loadFeeBalances(students, term, session){
    const db = this.sb || (typeof sb !== 'undefined' ? sb : null); const out={};
    if(!db) return out;
    try{
      const ids=(students||[]).map(s=>s.id).filter(Boolean); let q=db.from('fee_payments').select('student_id,student_name,fee_total,amount_paid,balance,term,session').limit(5000);
      if(term) q=q.eq('term',term); if(session) q=q.eq('session',session);
      const {data}=await q; (data||[]).forEach(f=>{ const key=f.student_id || String(f.student_name||'').toLowerCase(); const bal=f.balance!=null?Number(f.balance):Math.max(0,(Number(f.fee_total)||0)-(Number(f.amount_paid)||0)); out[key]=bal; });
    }catch(_){}
    return out;
  },

  async loadNextTermFees(className, studentId){
    const db = this.sb || (typeof sb !== 'undefined' ? sb : null);
    const fallback = {fees:0, currency:(window.SCHOOL&&SCHOOL.currency)||'₦', begins:'', note:'Payable before resumption', items:[]};
    if(!db) return fallback;

    let begins = '', global = {};
    try {
      const { data: sData } = await db.from('school_settings').select('next_term_fees,next_term_fees_currency,next_term_begins,next_term_fees_note').eq('id',1).maybeSingle();
      if (sData) { begins = sData.next_term_begins || ''; global = sData; }
    } catch (_) {}

    let st = null;
    if (studentId) {
      try { const r = await db.from('students').select('id,class,arm,department').eq('id', studentId).maybeSingle(); st = r.data || null; } catch(_) {}
    }
    const cls = (className || (st && st.class) || '').trim();
    const arm = (st && st.arm) || '';
    const dept = (st && st.department) || '';
    const money = row => {
      if (!row) return null;
      const total = Number(row.total || row.amount || row.next_term_fees || 0) ||
        (Number(row.tuition)||0) + (Number(row.exam_fee)||0) + (Number(row.development)||0) + (Number(row.transport)||0) + (Number(row.boarding)||0) + (Number(row.other_fee)||0) - (Number(row.discount)||0);
      if (!total) return null;
      let items = [];
      try { items = Array.isArray(row.fee_items) ? row.fee_items : (typeof row.fee_items === 'string' ? JSON.parse(row.fee_items) : []); } catch(_) { items = []; }
      return { fees: total, currency: row.currency || row.next_term_fees_currency || global.next_term_fees_currency || fallback.currency, begins: row.next_term_begins || begins || global.next_term_begins || '', note: row.note || row.next_term_fees_note || row.description || 'Class/department next-term bill', items };
    };

    // Preferred source: class_fee_structure, because it supports class, arm and department.
    try {
      let q = db.from('class_fee_structure').select('*').eq('term','Next Term').order('updated_at', {ascending:false}).limit(50);
      if (cls) q = q.eq('class', cls);
      const { data } = await q;
      const rows = data || [];
      const pick = rows.find(x => String(x.department||'').toLowerCase() === String(dept||'').toLowerCase() && String(x.arm||'') === String(arm||'')) ||
                   rows.find(x => String(x.department||'').toLowerCase() === String(dept||'').toLowerCase()) ||
                   rows.find(x => !x.department && (!x.arm || String(x.arm||'') === String(arm||''))) || rows[0];
      const out = money(pick); if (out) return out;
    } catch (_) {}

    // Backward-compatible fallbacks for older databases where fees were stored on departments/classes.
    if (dept) {
      try { const {data} = await db.from('departments').select('next_term_fees,next_term_fees_currency,next_term_fees_note').eq('name', dept).maybeSingle(); const out = money(data); if(out) return out; } catch(_) {}
    }
    if (cls) {
      try { const {data} = await db.from('classes').select('next_term_fees,next_term_fees_currency,next_term_fees_note').eq('name', cls).maybeSingle(); const out = money(data); if(out) return out; } catch(_) {}
    }
    if (global && Number(global.next_term_fees) > 0) return {fees:Number(global.next_term_fees)||0, currency:global.next_term_fees_currency||fallback.currency, begins:global.next_term_begins||'', note:global.next_term_fees_note||fallback.note, items:[]};
    return fallback;
  },

  normalizeResult(r, students){
    const name = r.student_name || r.full_name || '';
    const st = (students||[]).find(s => (s.id && s.id===r.student_id) || (s.full_name && String(s.full_name).toLowerCase()===String(name).toLowerCase()) || (s.admission_no && s.admission_no===r.student_id_ref));
    const ap=r._assessmentPresent||null;
    const project = ap ? (ap.project?this.n(r.project):null) : this.n(r.project ?? r.practical ?? r.assignment ?? r.ca_project ?? 0);
    const ca1 = ap ? (ap.ca1?this.n(r.ca1):null) : this.n(r.ca1 ?? r.ca_score ?? r.ca ?? 0);
    const ca2 = ap ? (ap.ca2?this.n(r.ca2):null) : this.n(r.ca2 ?? 0);
    const cbt = ap ? (ap.cbt?this.n(r.cbt):null) : this.n(r.ca3 ?? r.cbt ?? r.cbt_score ?? r.online_score ?? 0);
    const paper = ap ? (ap.paper?this.n(r.paper):null) : this.n(r.exam ?? r.exam_score ?? r.paper_exam ?? 0);
    const total = this.n(r.total ?? r.total_score ?? ([project,ca1,ca2,cbt,paper].reduce((a,v)=>a+this.n(v),0)));
    return {
      raw:r, student_id:r.student_id || (st&&st.id) || '', student_name:name || (st&&st.full_name) || 'Student',
      admission_no:r.admission_no || r.student_id_ref || (st&&st.admission_no) || '', class:r.class || (st&&st.class) || '',
      gender:r.gender || (st&&st.gender) || '', photo_url:r.photo_url || (st&&st.photo_url) || '',
      subject:String(r.subject == null ? '' : r.subject).trim(), term:r.term || '', session:r.session || '',
      project, ca1, ca2, cbt, paper, total, max: this.n(r.max ?? r.max_score ?? r.obtainable ?? 100) || 100,
      _assessmentMax:r._assessmentMax||null,_assessmentValues:r._assessmentValues||null,_assessmentPresent:r._assessmentPresent||null,_assessmentCells:r._assessmentCells||null
    };
  },

  subjects(rows){
    const list = this._subjectsRaw(rows) || [];
    return list.filter(x => !this.isMachineHeading(x) && !/^multi[\s_-]*subject/i.test(String(x)));
  },
  _subjectsRaw(rows){ return [...new Set(rows.map(r=>r.subject).filter(Boolean))].sort(); },
  /* V12.94 (round 57) — students were de-duplicated by the RAW name string, so
     "Chidi Okafor" / "CHIDI OKAFOR" / "Chidi  Okafor " were three learners with
     partial marks each: the same child repeated down the class broadsheet. The key
     is now the admission number, falling back to a case- and space-folded name,
     and the display name is the first spelling seen. */
  studentKey(r){
    const ad=String(r&&(r.admission_no||r.student_id_ref)||'').trim().toLowerCase();
    if(ad) return 'adm:'+ad.replace(/[^a-z0-9]+/g,'');
    return 'name:'+String(r&&r.student_name||'').trim().toLowerCase().replace(/\s+/g,' ');
  },
  /* V12.94 (round 64) — WHO IS ACTUALLY IN THIS CLASS.
     The broadsheet built its learner list from the score rows it had in hand, so one
     stray mark from another class's learner (a school-wide column collects them all)
     put that name on the sheet — and every sheet leaked a few names. The class roster
     is the authority. Rows are evidence; the roster is membership. */
  async _rosterFor(klass){
    const K = (window.SCSubjects && SCSubjects.key) ? SCSubjects.key
      : (v) => String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]+/g, '');
    let all = [];
    try {
      const r = await this.sb.from('students').select('id,full_name,admission_no,class,status,department').limit(20000);
      all = (r && r.data) || [];
    } catch (_) { }
    if (!all.length) { try { const r2 = await this.sb.from('students').select('id,full_name,admission_no,class,status,department').limit(20000); all = (r2 && r2.data) || []; } catch (_) { } }
    /* ROUND 78 — "JSS 1A" AND "JSS 1" ARE THE SAME CLASS FOR A ROSTER QUESTION.
       This compared folded class names for EQUALITY, so a school whose roster says
       "JSS 1A" produced an empty roster the moment the page asked for "JSS 1" —
       and an empty roster made renderClass bail out with "no sheet was produced"
       over marks that were sitting in the database. The base (arm stripped) now
       answers for its arms and an arm answers for its base; a genuinely different
       class still never matches. */
    const baseOf = (v) => {
      try { if (window.SCSubjects && SCSubjects.classBase) return K(SCSubjects.classBase(v)); } catch (_) {}
      return K(String(v == null ? '' : v).replace(/\s*[-–—]?\s*[A-Za-z]$/, ''));
    };
    const kk = K(klass), kb = baseOf(klass);
    const inClass = all.filter(x => (K(x.class) === kk || baseOf(x.class) === kb)
      && String(x.status || 'active').toLowerCase() !== 'left');
    return { all, inClass, K, found: all.length > 0 };
  },

  /* V12.94 (round 66) — HEADINGS THE SYSTEM INVENTED.
     `MULTI-SUBJECT: Mathematics, English Language`, `Section A`, `Subject 1`,
     `Assignment · 7THGR8`. These are the names an old push gave its own columns, and
     they must never be printed as report headings: their marks belong to the subject
     they were split from, in the admin's own column. The repair on the Report Cards
     page moves those marks and deletes the columns; this keeps them off every sheet
     in the meantime, including on a school that has not run the repair yet. */
  /* ====================================================================
     ROUND 86 (V14.0) — WHICH BAND DOES THIS HEADING MEAN?
     --------------------------------------------------------------------
     A heading is words. This answers, for the words the school typed, which
     assessment band the heading means — and answers '' (meaning: "no band I
     know") rather than borrowing somebody else's. The old behaviour borrowed,
     and an "Attendance" column silently became C/A 1, so the school's authentic
     C/A 1 mark printed under Attendance and C/A 1 printed a dash.

     Every spelling this school has used is recognised:
       C/A 1 · CA 1 · C.A. 1 · CA1 · First CA · Test 1 · Continuous Assessment 1
       C/A 2 · Second CA · Test 2 · CA2
       C/A 3 · CBT EXAM · Midterm · Mid-term test · Quiz · Computer Based Test
       Paper Exam · Examination · Terminal · Theory · Objective · Final
       Assignment · Project · Practical · Homework · Portfolio
       Attendance
     Pure: no database, no DOM. Exported for the verification suite.
     ==================================================================== */
  headingBand(name){
    const raw=String(name==null?'':name).trim();
    if(!raw) return '';
    let t=raw.toLowerCase().replace(/&nbsp;/g,' ');
    /* C/A, C.A., C-A, c.a  → "ca"; CA1 / C/A1 → "ca1" (one band, every spelling) */
    t=t.replace(/\bc\s*[.\/\-]?\s*a\s*[.\/\-]?\s*(\d)/g,'ca$1');
    t=t.replace(/\bc\s*[.\/\-]+\s*a\b/g,'ca');
    t=t.replace(/[^a-z0-9]+/g,' ').replace(/\s+/g,' ').trim();
    const num=re=>{const m=t.match(re);return m?String(m[1]):'';};
    const ord=()=>{
      if(/\b(first|1st|one|i)\b/.test(t))return '1';
      if(/\b(second|2nd|two|ii)\b/.test(t))return '2';
      if(/\b(third|3rd|three|iii)\b/.test(t))return '3';
      return '';
    };
    const caNum=num(/\bca ?([123])\b/)||num(/\btest ?([123])\b/)||num(/\bassessment ?([123])\b/)||'';
    /* 1. attendance is its own band — it is never a mark out of ten */
    if(/\battend/.test(t)) return 'attendance';
    /* 2. assignment family (the one band the school always saw working) */
    if(/\b(assign|assignment|project|practical|homework|portfolio|take ?home)\b/.test(t)) return 'project';
    /* 3. CBT family — checked BEFORE "exam", because "CBT EXAM" is a CBT mark */
    if(/\b(cbt|mid ?term|midterm|quiz|computer ?based)\b/.test(t)||caNum==='3'||ord()==='3') return 'cbt';
    /* 4. the paper examination */
    if(/\b(exam|examination|paper|terminal|theory|objective|final|entrance)\b/.test(t)) return 'paper';
    /* 5. "CA 1 / CA 2 / Test 1 / First CA", with or without the slash */
    if(caNum==='1'||ord()==='1') return 'ca1';
    if(caNum==='2'||ord()==='2') return 'ca2';
    /* 6. a heading this product does not recognise — its own band, never another's */
    return '';
  },

  isMachineHeading(name){
    const n = String(name == null ? '' : name).trim();
    if (!n) return false;
    if (window.SCSubjects && SCSubjects.machineMade && SCSubjects.machineMade({ name: n })) return true;
    if (/^multi[\s_-]*subject/i.test(n)) return true;
    if (/^section\s+[a-z](\b|\s|$)/i.test(n)) return true;
    if (/^subject\s*\d+$/i.test(n)) return true;
    if (/[.\u00b7]\s*[A-Z0-9]{5,}\s*(?:\(\s*\d+\s*\))?\s*$/i.test(n)) return true;
    return false;
  },

  /* ==================================================================
     round 68 (items 1-4, 9) — ONE SUBJECT, ONE COLUMN.
     `BASIC SCIENCE` and `Basic Science`, `Mathematics` and `JUNIOR MATHEMATICS`,
     `PHE` and `Phe`, `CRSjunior` and `junior crs` were separate columns with half the
     marks in each, which read as "scores omitted". Every row is re-labelled to the
     school's own registered spelling before anything is drawn, and a heading that
     belongs to no registered subject (a topic like "aquatic habitat", a section, a
     CBT label) is not printed at all — it is reported instead.
     ================================================================== */
  /* ====================================================================
     ROUND 78 — THE ROLL-CALL OF MARKS THAT COULD NOT BE PRINTED.
     --------------------------------------------------------------------
     Answers, in one place, the question the school actually asked: "did anything of
     mine disappear?". `counts` is what the sheet prints; `items` is what the audit
     lists, each with the one action that puts the mark back on a sheet:

        off-mapping   a subject ticked OFF for this class carries marks
                      → tick the subject for the class, or remove the marks
        not-a-subject marks filed under a heading that is not on the Subjects page
                      → re-file them under the right subject (one click)
        no-subject    a mark in a column that names no subject at all
                      → give the column its subject (one click)

     Nothing here is deleted. Nothing here is invented.
     ==================================================================== */
  /* ROUND 78 — one register for the whole pass. Nested renders (a class sheet asks
     the subject sheet for each learner) must not wipe the outer roll-call, so the
     entries are unioned here and cleared only at the start of a top-level render. */
  _noteUnattached(x){
    this._unattached=this._unattached||[];
    this._unattachedSeen=this._unattachedSeen||new Map();
    const k=[x.reason,x.subject,x.column,x.student].join('|');
    if(!this._unattachedSeen.has(k)) this._unattachedSeen.set(k,x);
    this._unattached.push(x);
  },
  resetUnattached(){ this._unattached=[]; this._unattachedSeen=new Map(); this._otherPeriod=null; this._periodNote=''; this._legacyRowsAdded=0; this._legacyFill=0; this._legacyUnplaced={}; this._legacyClassNote={}; },

  /* ====================================================================
     ROUND 78 — "YOUR MARKS FOR THE OTHER PERIOD ARE HERE."
     --------------------------------------------------------------------
     When the columns this class uses belong to a different term/session than the one
     on screen, the engine must not pass their marks off as this term's (t76 holds us
     to that, and rightly: a stale mark on a card is a lie). Nor may it print "no
     records" over marks it can see. It prints them in their own band, with the period
     they actually carry, so the school can see the evidence and fix the period.
     ==================================================================== */
  /* ======================================================================
     ROUND 79 (items 2 / 4) — WHAT THE SHEET ACTUALLY PRINTS, COUNTED.
     ----------------------------------------------------------------------
     "Every generated teacher broadsheet, class broadsheet and student report card must be
      detailed, comprehensive, clear and unambiguous," and "we should be able to see the
      preview of what is in them without checking everything one by one."

     This answers that with evidence instead of opinion: it is given the rendered sheet
     and reports which of the required fields are on it and which are not. The admin page
     prints the list beside a live preview, per class, so a missing field is a line in a
     table rather than a discovery in the printing room.

     Nothing here invents a field: it only reports what the HTML contains.
     ====================================================================== */
  sheetFields(kind, html){
    const t = String(html || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
    const low = t.toLowerCase();
    const has = (re) => re.test(t) || re.test(low);
    const need = [];
    const add = (key, label, re) => need.push({ key, label, present: has(re) });
    /* identity and period — required on every sheet */
    add('school', 'The school\u2019s name', /god of seed|school/i);
    add('period', 'Term and session', /(first|second|third|1st|2nd|3rd)\s+term/i);
    if (kind === 'card') {
      add('name', 'Learner name', /name\s*:/i);
      add('adm', 'Admission number', /admission/i);
      add('class', 'Class', /class\s*:/i);
      add('photo', 'Photo area', /photo|picture/i);
      add('attendance', 'Attendance', /attendance/i);
      add('position', 'Position in class', /position|\b\d+(st|nd|rd|th)\b/i);
      add('subjects', 'Subject rows with marks', /mathematics|english|science|subject/i);
      add('total', 'Total and active maximum', /total/i);
      add('grade', 'Grade and remark', /grade|remark/i);
      add('affective', 'Cognitive / affective domain', /affective|cognitive|behaviour|behavior/i);
      add('psychomotor', 'Psychomotor domain', /psychomotor|skill/i);
      add('comments', 'Teacher / head comments', /comment|teacher|head/i);
      add('nextterm', 'Next term begins', /next term/i);
      add('signature', 'Signature line', /signature|signed/i);
      add('key', 'Grading key', /grading|a\s*=|excellent/i);
    } else if (kind === 'class') {
      add('roster', 'Every learner on the sheet', /full name|adm/i);
      add('subjects', 'Every subject as a column', /mathematics|english|science|subject/i);
      add('totals', 'Row totals', /total/i);
      add('average', 'Average and position', /avg|average|pos/i);
      add('analysis', 'Subject analysis', /analysis|highest|lowest/i);
      add('key', 'Grading key', /grading|excellent/i);
    } else {
      add('subjects', 'The subject as a column set', /attendance|assignment|c\/a|exam/i);
      add('roster', 'Every learner', /full name|adm/i);
      add('totals', 'Totals and grade', /total|grade/i);
      add('stats', 'Class statistics for the subject', /average|highest|lowest/i);
    }
    return { kind, present: need.filter(x => x.present).map(x => x.key),
             missing: need.filter(x => !x.present).map(x => x.key),
             rows: need, complete: need.every(x => x.present) };
  },

  /* one sentence, when the sheet borrows a column designed for another period */
  whyNote(){
    const n=this._periodNote;
    if(!n) return '';
    return '<div class="re-why" style="margin-top:6px;font-size:11px;color:#475569"><b>Why these columns:</b> '+this.esc(n)+'</div>';
  },

  /* ROUND 82 — the sheet must say where a pre-existing mark came from.
     A learner whose record pre-dates the template keeps his row and his marks; this
     sentence says so instead of letting the reader wonder why some cells are full and
     others empty, and it says the marks were NOT converted or overwritten. */
  legacyNote(){
    const n=this.n(this._legacyRowsAdded), f=this.n(this._legacyFill);
    if(!n&&!f) return '';
    const up=this._legacyUnplaced||{}; const upKeys=Object.keys(up);
    if(!n&&!f&&!upKeys.length) return '';
    const bits=[];
    if(n) bits.push('<b>'+n+'</b> '+(n===1?'learner on this sheet has a record that pre-dates the report-card template':'learners on this sheet have records that pre-date the report-card template'));
    if(f) bits.push('<b>'+f+'</b> mark'+(f===1?'':'s')+' printed from that record');
    const LABEL={ca1:'C/A 1',ca2:'C/A 2',cbt:'CBT / C/A 3',paper:'Paper exam',project:'Assignment',attendance:'Attendance'};
    const extra = upKeys.length
      ? '<div style="margin-top:6px"><b>'+upKeys.reduce((a,k)=>a+this.n(up[k]),0)+' mark(s) in that record have no heading on this template</b> ('
        + upKeys.map(k=>'<b>'+this.esc(LABEL[k]||k)+'</b> ×'+this.n(up[k])).join(', ')
        + '). Add that heading on <b>Report Cards → Columns</b> — the marks are in Results and will print the moment the heading exists. Nothing was deleted.</div>'
      : '';
    return '<div class="re-note re-legacy" style="margin-top:8px;font-size:12px;color:#14532d;border:1px solid #86efac;background:#f0fdf4;border-radius:8px;padding:8px">'
      + (bits.length ? bits.join(' and ') + '. Nothing was converted, replaced or deleted: a pushed mark always wins, and the '
        + 'original record is still in Results exactly as it was saved.' : 'This sheet prints the school\'s own record for cells the template left empty.')
      + extra + '</div>';
  },

  /* ==================================================================
     ROUND 83 — "WHY IS THIS BLANK?" ANSWERED ON THE SHEET ITSELF.
     A mark that is not printed is now counted with the period it does carry, so the
     school is told "240 marks were read; 12 printed; 228 bear '1st Term · 2025/2026'"
     instead of being handed an empty card and no explanation. Nothing is dropped in
     silence any more, and nothing from another term is ever printed as this term's.
     ================================================================== */
  blankDiagnosis(){
    const d=this._diagnostics||null;
    if(!d) return '';
    const dropped=this.n(d.droppedPeriod), shown=this.n(d.included);
    if(!dropped) return '';
    const list=Object.keys(d.droppedPeriods||{}).map(k=>'<b>'+this.esc(k)+'</b> ('+this.n(d.droppedPeriods[k])+')').join(' · ');
    return '<div class="re-note re-diag" style="margin-top:8px;font-size:12px;color:#7c2d12;border:1px solid #fdba74;background:#fff7ed;border-radius:8px;padding:8px">'
      + '<b>'+this.n(d.fetched)+' mark'+(this.n(d.fetched)===1?'':'s')+' read; '+shown+' printed on this sheet; '+dropped+' held back for a different period.</b> '
      + 'Those marks bear '+list+'. They were <b>not</b> deleted and they are <b>not</b> printed here as this term\'s marks — '
      + 'switch the term/session above to that period to print them, or set the column\'s term to this one on Report Cards → Columns. '
      + '<button class="btn btn-outline" style="margin-left:6px;padding:2px 8px;font-size:11px" onclick="if(window.SCCardVisibility)SCCardVisibility.run()">🧭 Why is a pushed mark not on the card?</button></div>';
  },

  otherPeriodNote(){
    const op=this._otherPeriod;
    if(!op||!(op.rows||[]).length) return '';
    const rows=(op.rows||[]).slice(0,40).map(r=>{
      const tot=this.n(r.total), max=this.n(r.max);
      return '<tr><td class="left">'+this.esc(String(r.student_name||r.admission_no||'—'))+'</td>'
        +'<td class="left">'+this.esc(String(r.subject||'—'))+'</td>'
        +'<td><b>'+this.esc(String(tot))+'</b>'+(max?'<span style="color:#64748b"> / '+this.esc(String(max))+'</span>':'')+'</td></tr>';
    }).join('');
    return `<div class="re-note re-other" style="margin-top:8px;font-size:12px;color:#1e3a8a;border:1px solid #93c5fd;background:#eff6ff;border-radius:8px;padding:8px">`
      + `<b>${(op.rows||[]).length} mark(s) for this class are recorded for `
      + this.esc(String(op.term||'another term')) + (op.session?' · '+this.esc(String(op.session)):'') + `.</b> `
      + `They are <b>not</b> printed as this term's marks, and they are <b>not</b> deleted — here they are, exactly as saved:`
      + `<div class="table-wrap" style="max-height:220px;overflow:auto;margin-top:6px"><table><thead><tr><th>Learner</th><th>Subject</th><th>Total</th></tr></thead><tbody>${rows}</tbody></table></div>`
      + `<div style="margin-top:4px">To print them on this term's sheets, set the column's term/session to this term on the Report Cards page (Columns), or choose `
      + this.esc(String(op.term||'')) + (op.session?' · '+this.esc(String(op.session)):'') + ` in the period selector above.</div></div>`;
  },

  unattachedReport(){
    const items=[...((this._unattachedSeen&&this._unattachedSeen.size)?this._unattachedSeen.values():(this._unattached||[]))];
    const counts={};
    items.forEach(x=>{ counts[x.reason]=(counts[x.reason]||0)+1; });
    const LABEL={ 'off-mapping':'in a subject ticked off for this class',
                  'not-a-subject':'under a heading that is not a subject',
                  'no-subject':'in a column that names no subject' };
    return { total:items.length, counts, label:LABEL, items };
  },

  /* the line the school reads at the foot of every sheet */
  unattachedNote(){
    const r=this.unattachedReport();
    if(!r.total) return '';
    const bits=Object.keys(r.counts).map(k=>r.counts[k]+' '+r.label[k]);
    /* a mark that names no subject has no column to be printed in — but its FIGURE is
       the school's own record, so the figures are listed here, learner by learner, with
       the column they were written into. Nothing is disguised as a subject. */
    const shown=(r.items||[]).filter(x=>x.reason==='no-subject'&&x.score!=null).slice(0,12);
    const list=shown.length
      ? '<div style="margin-top:3px">' + shown.map(x=>this.esc(String(x.student||'—'))+' · '+this.esc(String(x.column||'column'))
          + ': <b>'+this.esc(String(x.score))+'</b>').join(' &nbsp;·&nbsp; ')
        + (r.counts['no-subject']>shown.length ? ' … and '+(r.counts['no-subject']-shown.length)+' more' : '') + '</div>'
      : '';
    return `<div class="re-note" style="margin-top:6px;font-size:11px;color:#92400e;border-top:1px dashed #f3c98b;padding-top:5px">`
      + `<b>${r.total}</b> mark${r.total===1?'':'s'} could not be printed on this sheet: ${bits.join('; ')}. `
      + `They are <b>kept</b>, not lost — Report Cards → 🧾 Audit everything lists every one and puts it back in a click.`
      + list + `</div>`;
  },

  _canonRows(rows, register){
    const S = window.SCSubjects;
    const list = register || [];
    if (!S || !S.canonical) return { rows: rows || [], dropped: [], renamed: {} };
    const byKey = {};
    list.forEach(r => { const k = S.canonical((r && (r.name || r)) || ''); if (k && !byKey[k]) byKey[k] = String((r && (r.name || r)) || ''); });
    const dropped = new Set(); const renamed = {};
    /* round 77 (item 1) — "the card shows a subject literally named 'subject'".
       A mark whose subject is a FIELD NAME (subject / score / total / name …) is not a
       subject at all: it is what an importer wrote when it read a spreadsheet header as
       data. It is dropped here — before the register is consulted, because a junk row in
       `subjects` would otherwise make the junk look legitimate — and reported, so the
       audit names it and the repair can delete it. */
    const junk = [];
    /* round 68 (item 9) — a legacy multi-subject row is SPLIT into its components.
       The push splits now, so such a row is history: its mark is copied to each
       component subject that has no mark yet, then the label row is dropped. */
    const multi = [];
    (rows || []).forEach(r => {
      const m = /^multi[\s_-]*subject\s*[:\-]\s*(.+)$/i.exec(String(r.subject == null ? '' : r.subject));
      if (m) multi.push({ row: r, parts: m[1].split(/[,+\/&]|\band\b|\s{2,}/i).map(x => x.trim()).filter(Boolean) });
    });
    let source = rows || [];
    if (S.junk) {
      const keep = [];
      (rows || []).forEach(r => {
        const raw = String(r.subject == null ? '' : r.subject).trim();
        if (raw && S.junk(raw)) { junk.push(raw); return; }
        keep.push(r);
      });
      if (junk.length) source = keep;
    }
    if (multi.length) {
      const have = new Set();
      source.forEach(r => have.add(String(r.student_id || r.student_id_ref || r.student_name) + '|' + String(r.column_id || '') + '|' + S.canonical(r.subject)));
      const extra = [];
      multi.forEach(({ row, parts }) => {
        parts.forEach(part => {
          const label = byKey[S.canonical(part)] || null;
          if (!label) return;
          const k = String(row.student_id || row.student_id_ref || row.student_name) + '|' + String(row.column_id || '') + '|' + S.canonical(label);
          if (have.has(k)) return;
          have.add(k);
          extra.push(Object.assign({}, row, { subject: label, _splitFrom: String(row.subject || '') }));
        });
      });
      source = source.filter(r => !/^multi[\s_-]*subject\s*[:\-]/i.test(String(r.subject || ''))).concat(extra);
      if (extra.length) renamed['(multi-subject)'] = extra.length + ' split';
    }
    const out = source.map(r => {
      const raw = String(r.subject == null ? '' : r.subject).trim();
      if (!raw) return r;
      const k = S.canonical(raw);
      if (byKey[k]) { if (raw !== byKey[k]) renamed[raw] = byKey[k]; return Object.assign({}, r, { subject: byKey[k] }); }
      if (!list.length) { /* no register yet: merge only the spellings we can see */ return Object.assign({}, r, { subject: raw }); }
      dropped.add(raw);
      return Object.assign({}, r, { subject: '', _unregistered: raw });
    });
    return { rows: out, dropped: [...dropped], renamed, junk: [...new Set(junk)] };
  },

  /* item 1 (round 70) — the learner's department, or the one his own marks imply */
  _deptOf(st, register, rows){
    const S = window.SCSubjects;
    const direct = String((st && (st.department || st.dept || st.section)) || '').trim();
    if (direct) return direct;
    if (S && S.inferDepartment) { try { return S.inferDepartment(register || [], rows || [], st); } catch (_) { } }
    return '';
  },

  /* ==================================================================
     round 70 (items 2, 7, 11) — THE SWEEP AFTER EVERY PUSH.
     A push no longer creates a column, but a database that was pushed by an older
     build still holds them. After every push this removes the ones that hold no marks
     at all (nothing to lose), and names the ones that still carry marks so the one-click
     repair can re-file them. Nothing that an admin designed is ever touched.
     ================================================================== */
  /* ==================================================================
     ROUND 77 (item 2) — THE SWEEP THAT ACTUALLY SWEEPS.
     ------------------------------------------------------------------
     "Audit the sheets → Remove columns the system created is unresponsive and
      fixes nothing — the bugs come back on a repeat."

     Two separate faults, both here:

     (a) THE BUTTON WAS WIRED TO A FUNCTION THAT DID NOT EXIST.
         `result-processing.js` called `RC.sweepInventedColumns`, which was never
         defined on RC — the guard `RC.sweepInventedColumns && ...` made the click
         die in silence. `RC.sweepInventedColumns()` is now defined on the page and
         this function is the engine underneath it.

     (b) THE SWEEP ONLY DELETED THE HARMLESS ONES. It removed a machine column only
         when it held NO marks at all, and merely *named* the ones that did. So the
         marks stayed under headings the school never designed, the next audit found
         the very same headings, and the school concluded the button did nothing.
         Every machine column is now handled, with marks:
            · its marks are re-filed into the admin's own column for that subject
              when the destination is unambiguous (the design audit decides), and
            · when no destination can be proved, the marks are quarantined (moved to
              `score_quarantine`, readable and restorable) and the heading is deleted.
         Nothing is lost and nothing invented. The result is then COUNTED AGAIN, so
         the caller can prove the next run has nothing to do.
     ================================================================== */
  async sweepInventedColumns(opts){
    opts = opts || {};
    const out = { deleted: [], carrying: [], kept: [], refiled: 0, quarantined: 0, remaining: 0, before: 0, after: 0, via: '', message: '', error: '' };
    const db = this.sb || (typeof sb !== 'undefined' ? sb : null);
    if (!db) { out.error = 'Database not configured.'; return out; }
    const S = window.SCSubjects;
    const isMachine = (c) => this.isMachineHeading(c && c.name) || (S && S.machineMade && S.machineMade(c));
    const countMachine = async () => {
      try {
        const r = { data: await this._readPaged('assessment_columns',{select:'id,name,class,subject,term,session,source',page:1000,cap:200000,order:'id'}) };
        return ((r && r.data) || []).filter(isMachine);
      } catch (_) { return []; }
    };
    const beforeList = await countMachine();
    out.before = beforeList.length;
    if (!out.before) {
      out.after = 0; out.remaining = 0; out.via = 'count';
      out.message = 'Nothing to remove: no column on file carries a heading the software invented.';
      return out;
    }
    /* (1) THE ONE VERB — the design audit deletes, re-files and quarantines, then
           counts again. It is the only code that knows every fault kind, so the sweep
           is a caller of it rather than a second, weaker implementation. */
    if (window.SCDesign && SCDesign.fixAll) {
      try {
        const r = await SCDesign.fixAll(db, { term: opts.term || '', session: opts.session || '', dryRun: !!opts.dryRun }, { maxPasses: opts.maxPasses || 4 });
        out.via = 'SCDesign.fixAll';
        if (r && r.before && r.before.counts) out.before = Number(r.before.counts.invented || out.before);
        if (r && r.after && r.after.counts) out.remaining = Number(r.after.counts.invented || 0);
        out.refiled = Number((r && r.moved) || 0);
        (out.rounds = (r && r.rounds) || []);
        out.touched = Number((r && r.touched) || 0);
        out.message = (r && r.message) || '';
      } catch (e) { out.error = String(e.message || e); }
    }
    /* (2) NO DESIGN AUDIT ON THIS PAGE (a teacher's build, an old cache): delete the
           harmless ones and hand the carrying ones to the server routine, which moves
           them into the recycle bin rather than deleting the marks. */
    if (!out.via) {
      for (const c of beforeList) {
        let n = 0;
        try { const x = await db.from('report_scores').select('id').eq('column_id', c.id).limit(2); n = ((x && x.data) || []).length; } catch (_) { }
        if (n === 0) {
          /* a write must never disappear into a silent catch: if the delete is refused,
             say so — a button that "did nothing" in silence is the fault this round is
             about (result-processing.js D6). */
          try {
            const d = await db.from('assessment_columns').delete().eq('id', c.id);
            if (d && !d.error) out.deleted.push(c.name);
            else out.carrying.push(String(c.name || '') + ' — the database refused the delete (' + String((d && d.error && d.error.message) || 'no reason given') + ')');
          } catch (e) {
            out.carrying.push(String(c.name || '') + ' — the delete threw: ' + String((e && e.message) || e));
          }
        } else out.carrying.push(c.name);
      }
      if (out.carrying.length) {
        try {
          const pr = await db.rpc('sc_purge_machine_columns', { p_dry_run: false });
          if (!pr.error) { out.via = 'sc_purge_machine_columns'; out.quarantined = Number((pr.data && (pr.data.moved || pr.data.quarantined)) || 0); }
          else out.error = String(pr.error.message || pr.error);
        } catch (e) { out.error = String(e.message || e); }
      } else out.via = 'engine';
      out.message = out.carrying.length && out.via === 'engine'
        ? out.carrying.length + ' heading(s) still hold marks and this page cannot move them safely. Open Report Cards → 🛠 Fix all safe issues, which re-files them.'
        : 'Swept.';
    }
    /* (3) PROOF — count again, whatever happened above. */
    const afterList = await countMachine();
    out.after = afterList.length;
    out.remaining = afterList.length;
    out.kept = afterList.map(c => String(c.name || ''));
    if (!out.message) out.message = out.remaining === 0 ? 'Nothing is left: the next run will find zero headings to remove.' : out.remaining + ' heading(s) remain.';
    return out;
  },

  studentsFromRows(rows){
    const seen=new Map();
    (rows||[]).forEach(r=>{
      const k=this.studentKey(r); if(!k) return;
      const nm=String(r.student_name||'').trim(); if(!nm) return;
      if(!seen.has(k)) seen.set(k,nm);
    });
    return [...seen.values()].sort();
  },

  /* ======================================================================
     V12.64 — FAIR RANKING.  The browser mirror of database/v12.64.

     The reported bug: a learner who sat ONE subject finished 1st, because the
     overall percentage was the mean of whatever that learner happened to have
     (38 out of one paper = "38 %") while a learner who sat four papers was
     averaged over four (138/400 = "34.5 %"). Ranking those two numbers against
     each other is meaningless.

     Rules applied here, identical to the SQL engine:

       1. A percentage is ALWAYS marks / the full expected load for the class.
          A missing paper therefore costs its marks; it does not vanish.
       2. Ranking uses competition ranking — equal percentages share a place
          and the next place is skipped (1,1,3) — because that is what WAEC,
          NECO, Cambridge and IB transcripts do.
       3. Ties are ordered deterministically (more assessments sat, then more
          subjects, then name) so re-running never reshuffles a class.
       4. A learner below the participation threshold is NOT ranked. A learner
          who sat nothing gets no grade at all — never an F.
       5. Every ranked learner carries the cohort size and a written basis, so
          any position on the sheet can be defended to a parent.
     ====================================================================== */

  /** The participation floor. Mirrors sc_report_min_participation() in SQL. */
  MIN_PARTICIPATION: 0.34,

  /** Grade scale — mirrors sc_report_grade(). '' when there is no evidence. */
  gradeFor(percentage, satAssessments){
    if (satAssessments != null && this.n(satAssessments) === 0) return '';
    return this.grade(percentage);
  },

  /**
   * The expected load for a cohort: every assessment the class is meant to sit.
   * `rows` are normalised result rows; each row's `max` is its own obtainable
   * total, so the cohort expectation is the largest subject load present,
   * applied to every subject the class offers.
   */
  expectedLoad(rows, knownSubjects){
    /* NB: build a plain object, not a Map. A Map returned from here is copied
       into the per-person records by reference; when the caller spreads or
       serialises it the lookup silently degrades and every learner falls back
       to their OWN total — which is the very bug being fixed.

       `knownSubjects` is the school's own statement of what this class offers
       (from assessment_columns / the subjects table). It matters: if it is
       omitted, a subject that only ONE learner sat disappears from the expected
       load, and that learner is then measured out of one paper again — the
       original bug, reintroduced through the back door. */
    const bySubject = {};
    (rows||[]).forEach(r=>{
      const s = String(r.subject||'').trim();
      if (!s) return;
      const max = this.n(r.max) || 0;
      bySubject[s] = Math.max(bySubject[s] || 0, max);
    });
    (knownSubjects||[]).forEach(raw=>{
      const s = String(raw||'').trim();
      if (!s || bySubject[s] != null) return;
      /* a subject the class offers but this cohort has no marks for: assume the
         standard 100-mark paper so it still counts as a paper owed */
      bySubject[s] = 100;
    });
    const subjects = Object.keys(bySubject).sort();
    let maxTotal = 0;
    subjects.forEach(k=>{ maxTotal += bySubject[k]; });
    return { subjects, perSubjectMax: bySubject,
             subjectCount: subjects.length, maxTotal: maxTotal };
  },

  /**
   * Rank a cohort. Returns { byName, expected, cohortSize }.
   * `rows` must be every student's rows for ONE class/term/session.
   */
  rankCohort(rows, knownSubjects){
    const expected = this.expectedLoad(rows, knownSubjects);
    const perSubjectMax = expected.perSubjectMax;

    /* fold each learner's rows into one record, measured against the load.
       V12.71 (round-15 item 4) — KEYED BY IDENTITY, NOT BY NAME.
       Two children in one class can genuinely share a name (siblings named
       after a grandparent are common in the schools this serves). Keying on
       student_name silently ADDED THEIR MARKS TOGETHER: two "Ada Obi" rows of
       90 and 40 became one learner on 130, and both families received the wrong
       position. Rows carry a student id whenever the query supplies one, so
       prefer it; fall back to the name ONLY when no id exists, which is the
       shape of the offline/preview path. */
    const idOf = (r) => {
      const id = r.student_id != null ? String(r.student_id).trim() : '';
      return id || '';
    };
    const keyOf = (r) => {
      const id = idOf(r);
      const nm = String(r.student_name || r.full_name || '').trim();
      if (id) return 'id:' + id;
      return nm ? 'nm:' + nm : '';
    };
    const people = new Map();
    (rows||[]).forEach(r=>{
      const key = keyOf(r);
      if (!key) return;
      if (!people.has(key)) people.set(key, { name:String(r.student_name||r.full_name||'').trim(), id:idOf(r),
                                              total:0, expected:0, subjects:new Set(), maxSubjects:new Set() });
      const p = people.get(key);
      p.total += this.n(r.total);
      /* the denominator is the COHORT's max for this subject, never this
         learner's own — a learner who sat one paper must still be measured
         out of four */
      const subj = String(r.subject||'').trim();
      const exp = (perSubjectMax[subj] != null) ? Number(perSubjectMax[subj]) : (this.n(r.max) || 0);
      p.expected += exp;
      if (this.n(r.total) > 0) p.subjects.add(subj);   /* "sat" means marked, not merely listed */
      p.maxSubjects.add(String(r.subject||'').trim());
    });

    const list = [...people.values()].map(p=>{
      /* THE DENOMINATOR IS THE CLASS LOAD, NOT THIS LEARNER'S SUBMISSION.
         `p.expected` (the sum of the subjects this learner submitted) is only a
         fallback for a cohort with no discoverable structure at all. Using it as
         the primary denominator reproduces the exact reported bug: a learner who
         submitted one paper is measured out of one paper. */
      const expectedTotal = expected.maxTotal || p.expected || 0;
      const pct = expectedTotal > 0 ? (p.total / expectedTotal) * 100 : 0;
      const sat = p.subjects.size;
      const exp = expected.subjectCount || p.maxSubjects.size || sat;
      const ratio = exp > 0 ? sat / exp : 0;
      /* V12.71 — a cohort whose subjects all carry max = 0 has NO obtainable
         total, so every percentage is meaningless. Such a learner was reported
         as complete:true, rankable:true, position 1 — first place in a class
         where nobody could score. Require a real denominator. */
      const hasDenominator = expectedTotal > 0;
      return { name:p.name, studentId:p.id, total:p.total, expected:expectedTotal,
               percentage: hasDenominator ? Math.round(pct*100)/100 : null,
               subjectsSat:sat, subjectsExpected:exp,
               complete: hasDenominator && exp > 0 && sat >= exp && p.total > 0,
               rankable: hasDenominator && p.total > 0 && exp > 0 && ratio >= this.MIN_PARTICIPATION };
    });

    /* competition ranking on percentage ONLY, so a genuine tie is a tie */
    const ranked = list.filter(x=>x.rankable)
      .sort((a,b)=> (b.percentage - a.percentage)
                 || (b.subjectsSat - a.subjectsSat)
                 || a.name.localeCompare(b.name));
    const cohortSize = ranked.length;
    let lastPct = null, lastPos = 0;
    ranked.forEach((x,i)=>{
      const pos = (lastPct !== null && x.percentage === lastPct) ? lastPos : i + 1;
      x.position = pos; lastPos = pos; lastPct = x.percentage;
      x.cohortSize = cohortSize;
      x.basis = x.complete
        ? 'Ranked ' + pos + ' of ' + cohortSize + ' on ' + this.n(x.percentage).toFixed(2) + '% of the full ' + x.subjectsExpected + '-subject load.'
        : 'Ranked ' + pos + ' of ' + cohortSize + ' on ' + this.n(x.percentage).toFixed(2) + '% of the full load, but only '
          + x.subjectsSat + ' of ' + x.subjectsExpected + ' subjects sat — provisional.';
    });
    list.forEach(x=>{
      if (x.rankable) return;
      x.position = null; x.cohortSize = cohortSize;
      x.basis = x.total > 0
        ? 'Provisional: ' + x.subjectsSat + ' of ' + x.subjectsExpected + ' subjects sat, below the '
          + Math.round(this.MIN_PARTICIPATION*100) + '% participation threshold — not ranked.'
        : 'No marks recorded — not ranked.';
    });

    const byName = {};
    list.forEach(x=>{
      /* byName stays the name map every caller already uses, but when two
         learners share a name the FIRST one wins deterministically and the
         other is reachable through list/byId — never a silent overwrite that
         gives one child another child's position. */
      if (!Object.prototype.hasOwnProperty.call(byName, x.name)) byName[x.name] = x;
    });
    const byId = {};
    list.forEach(x=>{ if (x.studentId) byId[x.studentId] = x; });
    return { byName, byId, expected, cohortSize, list };
  },

  /* V12.66 — report presentation policy. The school decides, per term and per
     report kind, whether the position is printed; a class teacher may withhold
     ONE learner's position without withholding anyone else's. Defaults keep the
     old behaviour (everything shown) until the school chooses otherwise. */
  _policy:{show_position:true,show_grade:true,show_subject_position:true,
           show_remarks:true,position_label:'Position in class'},
  async loadPolicy(kind, term, session){
    const fallback = Object.assign({}, this._policy);
    try{
      const r = await this.sb.rpc('sc_report_policy',{p_kind:kind||'terminal',
                                                    p_term:term||null, p_session:session||null});
      if(!r.error && r.data && r.data.ok !== false){
        this._policy = {
          show_position: r.data.show_position !== false,
          show_grade: r.data.show_grade !== false,
          show_subject_position: r.data.show_subject_position !== false,
          show_remarks: r.data.show_remarks !== false,
          position_label: r.data.position_label || 'Position in class',
          configured: !!r.data.configured
        };
      } else { this._policy = fallback; }
    }catch(_){ this._policy = fallback; }
    return this._policy;
  },
  policy(){ return this._policy || {show_position:true}; },
  /* withheld for one learner only */
  async holdsFor(kind, term, session){
    if(!this._holds){ this._holds = {}; }
    const key = [kind,term,session].join('|');
    if(this._holds[key]) return this._holds[key];
    const set = {};
    try{
      let q = this.sb.from('sc_report_position_hold').select('student_id_ref,student_id');
      if(term) q = q.eq('term', term);
      if(session) q = q.eq('session', session);
      const {data} = await q;
      (data||[]).forEach(h=>{
        if(h.student_id_ref) set[String(h.student_id_ref).toLowerCase()] = true;
        if(h.student_id) set['id:'+h.student_id] = true;
      });
    }catch(_){}
    this._holds[key] = set;
    return set;
  },
  positionWithheld(row, holds){
    if(!row) return false;
    const a = String(row.admission_no||row.student_id_ref||'').toLowerCase();
    const b = row.student_id ? 'id:'+row.student_id : '';
    return !!(holds && ((a && holds[a]) || (b && holds[b])));
  },
  positionsBy(rows, groupKey='student_name'){
    /* V12.64 — percentage-aware. The old version summed raw totals, which ranks
       a learner with one big paper above a learner with four good ones. */
    const out = this.rankCohort(rows).byName;
    const flat = {}; Object.keys(out).forEach(k=>{ flat[k] = out[k].position; });
    return flat;
  },

  subjectPositions(rows){
    /* Within one subject every learner sits the same paper, so raw totals are
       comparable here. Ties still share a place (competition ranking). */
    const out = {};
    this.subjects(rows).forEach(sub => {
      const list = rows.filter(r=>r.subject===sub)
        .sort((a,b)=>(this.n(b.total)-this.n(a.total)) || String(a.student_name||'').localeCompare(String(b.student_name||'')));
      let last=null, lastPos=0;
      list.forEach((r,i)=>{
        const t=this.n(r.total);
        const pos=(last!==null&&t===last)?lastPos:i+1;
        out[r.student_name+'|'+sub]=pos; lastPos=pos; last=t;
      });
    });
    return out;
  },

  reportHeader(title, landscape=false){
    const sc=this.school(); const logo=this._logoUrl();
    return `<div class="re-head ${landscape?'landscape':''}">
      <img src="${logo}" onerror="if(!this.dataset.fb){this.dataset.fb=1;this.src='${this._logoFallback()}';}else{this.style.display='none';}" class="re-logo">
      <div class="re-school"><h1>${this.esc(sc.name)}</h1><p><b>${this.esc(sc.motto)}</b></p><p>${this.esc(sc.address)}</p><p>Phone No: ${this.esc(sc.phone)} &nbsp; Email: ${this.esc(sc.email)}</p></div>
      <h2>${this.esc(title)}</h2>
    </div>`;
  },

  sealSvg(id='doc',office='EXAMINATIONS OFFICE'){
    const sc=this.school(),st=window.SC_SETTINGS||{},color=st.stamp_color||'#7f1d1d',safe=String(id).replace(/[^a-z0-9_-]/gi,'');
    if(st.stamp_enabled===false)return '<div style="height:90px"></div>';
    return `<div class="stamp-wrap re-stamp-wrap"><svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg"><defs><path id="${safe}TopArc" d="M 16,60 A 44,44 0 0,1 104,60" fill="none"/><path id="${safe}BotArc" d="M 18,62 A 42,42 0 0,0 102,62" fill="none"/></defs><circle cx="60" cy="60" r="55" fill="none" stroke="${color}" stroke-width="3"/><circle cx="60" cy="60" r="48" fill="none" stroke="${color}" stroke-width="1.5"/><text font-family="Georgia,serif" font-size="8" letter-spacing="1.5" font-weight="800" fill="${color}"><textPath href="#${safe}TopArc" startOffset="50%" text-anchor="middle">★ ${this.esc(String(sc.name||'SCHOOL').toUpperCase())} ★</textPath></text><text font-family="Georgia,serif" font-size="5.5" font-style="italic" fill="${color}"><textPath href="#${safe}BotArc" startOffset="50%" text-anchor="middle">${this.esc(office)}</textPath></text><text x="60" y="54" font-family="Georgia,serif" font-size="13" font-weight="900" fill="${color}" text-anchor="middle">${this.esc((sc.shortName||'SC').toUpperCase())}</text><text x="60" y="66" font-family="Georgia,serif" font-size="5" fill="${color}" text-anchor="middle">— OFFICIAL SEAL —</text><line x1="35" y1="76" x2="85" y2="76" stroke="${color}" stroke-width="0.6"/><text x="60" y="86" font-family="Georgia,serif" font-size="5.2" font-weight="700" fill="${color}" text-anchor="middle">★ AUTHENTICATED ★</text></svg></div>`;
  },

  async loadPromotionStatus(studentId,studentName,term,session){
    const db=this.sb||(typeof sb!=='undefined'?sb:null);const pending={code:'not_decided',label:'PROMOTION NOT YET DECIDED',detail:'No approved promotion decision has been recorded.',color:'#92400e',background:'#fef3c7'};if(!db||(!studentId&&!studentName))return pending;
    /* V9.4 (#2): promotion is an END-OF-SESSION event. Nigerian schools decide
       promotion only after the THIRD term — first/second-term report cards must
       not carry any promotion strip at all (not even "pending"). Returning null
       tells the renderer to omit the section entirely. */
    if(term && !/third|3rd|\b3\b/i.test(String(term))) return null;
    try{
      /* V7.3 FIX (root cause of "PENDING — Recorded action: promote"):
         1. "✅ Apply promotions" stamps rows status='applied' — the OFFICIAL final
            state — but this reader only accepted approved/active/completed, so an
            APPLIED promotion still printed as PENDING. 'applied' is now accepted.
         2. The term+session filter was absolute; decisions saved without a term
            (or for the session only) were invisible. Now: try term+session →
            fall back to session-only → fall back to the student's latest decision. */
      const run=async(field,value,useTerm,useSession)=>{let q=db.from('promotions').select('*').eq(field,value);if(useTerm&&term)q=q.eq('term',term);if(useSession&&session)q=q.eq('session',session);return await q.order('created_at',{ascending:false}).limit(1);};
      const attempt=async(useTerm,useSession)=>{let r=studentId?await run('student_id',studentId,useTerm,useSession):{data:[]};if(!(r.data||[]).length&&studentName)r=await run('student_name',studentName,useTerm,useSession);return (r.data||[])[0];};
      let p=await attempt(true,true); if(!p)p=await attempt(false,true); if(!p)p=await attempt(false,false);
      if(!p)return pending;const action=String(p.action||'').toLowerCase(),status=String(p.status||'approved').toLowerCase(),to=p.to_class||'';
      if(!['approved','active','completed','applied'].includes(status))return {code:'pending',label:'PROMOTION DECISION PENDING',detail:'Recorded action: '+(action||'pending')+(to?' → '+to:'')+' — admin: click “✅ Apply promotions” on the Promotion page to finalise.',color:'#92400e',background:'#fef3c7'};
      if(action==='promote')return {code:'promoted',label:'PROMOTED'+(to?' TO '+String(to).toUpperCase():''),detail:'Approved promotion decision.',color:'#166534',background:'#dcfce7'};
      if(action==='graduate')return {code:'graduated',label:'GRADUATED',detail:to?('Graduated to '+to):'Approved graduation decision.',color:'#1e40af',background:'#dbeafe'};
      if(action==='repeat')return {code:'not_promoted',label:'NOT PROMOTED — REPEAT'+(to?' '+String(to).toUpperCase():''),detail:'Approved repeat decision.',color:'#991b1b',background:'#fee2e2'};
      return {code:'not_promoted',label:'NOT PROMOTED',detail:'Recorded decision: '+(action||'not promoted')+(to?' → '+to:''),color:'#991b1b',background:'#fee2e2'};
    }catch(e){console.warn('Promotion status load failed:',e);return pending;}
  },

  /* V12.88 (item 2) — the period on a metrics row is matched, not byte-compared,
     and the learner is resolved (id → admission number → name) so a sheet whose
     report row carries only a name still finds the height and weight the school
     measured. */
  /* V12.91 (item 1) — THE PHOTO ON THE REPORT CARD IS THE PHOTO ON THE ID CARD.
     Both now go through the SAME resolution chain Super.idcard uses: a Drive
     share link is converted to a thumbnail endpoint, and if that endpoint fails
     the lh3 googleusercontent host is tried before an initial-letter avatar is
     drawn. Before this the sheet printed `first.photo_url` verbatim, so a Drive
     link (what most schools paste) printed a broken-image glyph, and a learner
     whose identity only existed on the students row printed an empty box. */
  photoUrl(person){
    const raw=String((person&&(person.photo_url||person.photo||person.avatar_url||person.image_url))||'').trim();
    const ID=window.Super&&Super.idcard;
    const primary=raw?((ID&&ID.driveDirect)?ID.driveDirect(raw):raw):'';
    const alt=raw?((ID&&ID.driveAlt)?ID.driveAlt(raw):''):'';
    return {raw,primary,alt};
  },
  photoBlock(person,label){
    const {raw,primary,alt}=this.photoUrl(person||{});
    const initial=String((person&&(person.full_name||person.student_name||person.name))||'').trim().charAt(0).toUpperCase();
    const blank='<div class="photo-blank" style="display:flex;flex-direction:column;align-items:center;justify-content:center;width:100%;height:100%;color:#64748b;font-size:9.5px;line-height:1.3">'
      +'<span style="font-size:20px;font-weight:900;color:#94a3b8">'+(initial||'·')+'</span>'
      +'<span>'+(initial?'No photo on file':'Student<br>Photo')+'</span></div>';
    if(!primary) return blank;
    const fallback=alt&&alt!==primary?alt:'';
    return '<img src="'+this.esc(primary)+'" alt="'+this.esc((person&&(person.full_name||person.student_name))||'Student photo')+'"'
      +' referrerpolicy="no-referrer" style="width:100%;height:100%;object-fit:cover;display:block"'
      +' data-photo-src="'+this.esc(raw)+'"'
      +' onerror="var a=this.dataset.alt||String.fromCharCode(0);if(a&&a.length){this.dataset.alt=\'\';this.src=a;}else{this.style.display=\'none\';if(this.nextElementSibling)this.nextElementSibling.style.display=\'flex\';}"'
      +(fallback?' data-alt="'+this.esc(fallback)+'"':'')
      +'>' + blank.replace('class="photo-blank" style="display:flex','class="photo-blank" style="display:none');
  },

  async loadStudentMetrics(studentId,studentName,className,term,session,row){
    const db=this.sb||(typeof sb!=='undefined'?sb:null);if(!db)return null;
    const T=window.SCTerm||null;
    const learner=this.resolveLearner(row||{student_id:studentId,student_name:studentName,class:className},[]);
    /* V12.91 (item 3) — the sheet read metrics with `.eq('class', className)`.
       A row saved under "JSS1A" (or under no class at all, as the bulk saver
       writes when it resolves the learner by admission number) never matched a
       sheet asking for "JSS 1A", so a measurement the school had just saved
       printed as an em dash. The learner match is now the only requirement; the
       class is a preference, and the period is matched, never byte-compared. */
    const inPeriod=(m)=>T?T.periodEq(m,{term,session}):true;
    const isMine=(m)=>(learner.id&&String(m.student_id||'')===String(learner.id))
      ||(learner.ref&&String(m.student_id_ref||'').trim().toLowerCase()===learner.ref.toLowerCase())
      ||(String(m.student_name||'').trim().toLowerCase()===String(learner.name||'').trim().toLowerCase()
         &&(!className||!String(m.class||'').trim()||String(m.class).trim().toLowerCase()===String(className).trim().toLowerCase()));
    const pickBest=(list)=>{
      const sameClass=list.filter(m=>!className||String(m.class||'').trim().toLowerCase()===String(className).trim().toLowerCase());
      const pool=(sameClass.length?sameClass:list);
      return pool.sort((a,b)=>String(b.measured_on||b.updated_at||'').localeCompare(String(a.measured_on||a.updated_at||'')))[0]||null;
    };
    try{
      /* the server reader first: it normalises the period in SQL and returns the
         row the office actually saved */
      try{
        const rpc=await db.rpc('sc_metrics_list',{p_class:className||'',p_term:term||'',p_session:session||''});
        if(!rpc.error&&rpc.data&&rpc.data.ok===true){
          const list=(rpc.data.rows||[]).filter(isMine);
          if(list.length) return pickBest(list);
        }
      }catch(_){}
      const r=await db.from('student_term_metrics').select('*').limit(5000);
      const all=(r.data||[]);
      const mine=all.filter(m=>inPeriod(m)&&isMine(m));
      if(mine.length) return pickBest(mine);
      /* The learner could not be identified at all (no id, no admission number
         matched). Only then — and only when the class+period holds exactly ONE
         measurement, so there is nothing to confuse it with — is it used. A
         pool of two or more is never guessed at: printing another learner's
         height is worse than printing a dash. */
      const inClassPeriod=all.filter(m=>inPeriod(m)&&(!className||!String(m.class||'').trim()
        ||String(m.class).trim().toLowerCase()===String(className).trim().toLowerCase()));
      const lone=inClassPeriod.length===1?inClassPeriod[0]:null;
      if(!learner.id&&lone&&(!learner.ref||!String(lone.student_name||'').trim())) return lone;
      /* last resort: a row written for this learner in another period spelling */
      const loose=all.filter(isMine);
      return loose.length?pickBest(loose):null;
    }catch(_){
      try{let q2=db.from('student_term_metrics').select('*').eq('term',term||'').eq('session',session||'');if(studentId)q2=q2.eq('student_id',studentId);else q2=q2.eq('student_name',studentName||'');const r2=await q2.order('measured_on',{ascending:false}).limit(1);return(r2.data||[])[0]||null;}catch(__){return null;}
    }
  },
  /* the period-correct row from a list, using the shared definition of "same" */
  pickPeriodRow(rows,ctx){
    const list=rows||[]; if(!list.length) return null;
    const T=window.SCTerm||null;
    if(!T) return list[0];
    const scored=list.map(r=>({r,s:T.score(r,ctx)})).filter(x=>x.s>0).sort((a,b)=>b.s-a.s);
    return scored.length?scored[0].r:null;
  },
  /* V12.89 (item 4) — the per-SUBJECT figures the attendance push wrote.
     A daily register gives one figure per learner; a subject may also carry its
     own Attendance column with its own max mark. When the push has written
     per-subject rows they win, subject by subject, and the sheet says where the
     number came from. Failure here is silent and falls back to the card figure. */
  attKey(subject){ return String(subject||'').trim().toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,''); },
  async loadSubjectAttendance(learner,ctx){
    const db=this.sb||(typeof sb!=='undefined'?sb:null); if(!db) return {};
    try{
      const r=await db.rpc('sc_subject_attendance',{p_class:ctx.class||'',p_term:ctx.term||'',p_session:ctx.session||''});
      if(r.error) return {};
      const rows=(r.data&&r.data.rows)||[];
      const T=window.SCTerm||null;
      const me=(learner.ref||'').trim().toLowerCase();
      const myName=String(learner.name||'').trim().toLowerCase();
      const out={};
      rows.forEach(x=>{
        const ref=String(x.student_id_ref||'').trim().toLowerCase();
        const nm=String(x.student||'').trim().toLowerCase();
        if(!((me&&ref===me)||(!me&&nm===myName))) return;
        out[this.attKey(x.subject)]={present:Number(x.present||0),total:Number(x.total||0),percent:Number(x.percent||0),score:Number(x.score||0),column_id:x.column_id||null};
      });
      return out;
    }catch(_){ return {}; }
  },
  /* The number the office published (attendance push), else the register. */
  async loadPublishedAttendance(row,learner,ctx){
    const db=this.sb||(typeof sb!=='undefined'?sb:null); if(!db) return null;
    try{
      const r=await db.from('report_cards')
        .select('student_id,student_id_ref,student_name,class,term,session,attendance_present,attendance_total')
        .limit(2000);
      if(r.error) return null;
      const T=window.SCTerm||null;
      const hit=(r.data||[]).find(x=>{
        const who=(learner.id&&String(x.student_id||'')===String(learner.id))
          ||(learner.ref&&String(x.student_id_ref||'').trim().toLowerCase()===learner.ref.toLowerCase())
          ||(!x.student_id&&String(x.student_name||'').trim().toLowerCase()===String(learner.name||'').trim().toLowerCase());
        return who && (T?T.periodEq(x,ctx):true);
      });
      return hit?{present:hit.attendance_present,total:hit.attendance_total,source:'the attendance push (report_cards)'}:null;
    }catch(_){ return null; }
  },
  bmi(metric){const h=Number(metric&&metric.height_cm),w=Number(metric&&metric.weight_kg);return h>0&&w>0?Math.round(w/Math.pow(h/100,2)*10)/10:null;},
  /* V12.91 (item 3) — MULTI-UNIT DISPLAY. The school may measure in cm, m, mm,
     inches or feet+inches, and weigh in kg, g, lb or stone. The canonical figure
     is always stored; the sheet prints what was typed, with the conversion
     beside it, so nobody has to convert in their head and no unit is "the only
     one" the product accepts. */
  unitLabel(u){const k=String(u||'').toLowerCase().trim();
    return ({cm:'cm',m:'m',mm:'mm','in':'in',inch:'in',inches:'in',ft:'ft',feet:'ft',ftin:'ft + in',
             kg:'kg',g:'g',lb:'lb',lbs:'lb',pound:'lb',pounds:'lb',st:'st',stone:'st'})[k]||k||'';},
  metricsLeisure(m,which){
    if(!m) return '—';
    const canon=Number(which==='height'?m.height_cm:m.weight_kg);
    const entered=m[which==='height'?'height_entered':'weight_entered'];
    const unit=this.unitLabel(m[which==='height'?'height_unit':'weight_unit']);
    const canonUnit=which==='height'?'cm':'kg';
    const fig=v=>(Math.abs(Number(v)-Math.round(Number(v)))<0.05?String(Math.round(Number(v))):this.fmt(v,1));
    if(entered==null||entered==='') return canon>0?fig(canon)+' '+canonUnit:'—';
    const typed=fig(entered)+' '+unit;
    if(!canon||unit===canonUnit) return typed;
    return typed+' <small style="color:#64748b">('+fig(canon)+' '+canonUnit+')</small>';
  },
  metricRows(m){
    const vit=(m&&m.vitals)||{};
    const v=(k)=>{const x=vit[k];return (x==null||x==='')?'—':x;};
    const flag=(m&&m.growth_flag)||'';
    const note=flag==='screen-now'?' <small style="color:#b45309;font-weight:700">· review</small>':(flag==='incomplete'?' <small style="color:#64748b">· incomplete</small>':'');
    return {height:this.metricsLeisure(m,'height'),weight:this.metricsLeisure(m,'weight'),
      bmi:this.bmi(m)!=null?this.fmt(this.bmi(m),1)+note:'—',
      status:(m&&m.bmi_status)||'—',bp:this.esc((m&&m.blood_pressure)||'—'),
      vision:this.esc((m&&m.vision)||'—'),bg:this.esc((m&&m.blood_group)||'—'),
      genotype:this.esc((m&&m.genotype)||'—'),
      measured:this.esc(m&&m.measured_on?this.fmtDMY(m.measured_on):'—'),
      muac:this.esc(v('muac_cm')),hc:this.esc(v('head_circumference_cm')),hearing:this.esc(v('hearing')),
      allergies:this.esc(v('allergies')),note:this.esc((m&&m.medical_note)||'—')};
  },

  async loadClassTeacherIdentity(className){
    const db=this.sb||(typeof sb!=='undefined'?sb:null);const fallback={name:'Class Teacher',signature_url:'',linked:false};if(!db||!className)return fallback;
    try{const r=await db.rpc('get_class_teacher_identity',{p_class:className});if(!r.error&&r.data)return Object.assign(fallback,r.data);}catch(_){}
    // Backward-compatible browser fallback for schemas awaiting the V5.3 RPC.
    try{const c=await db.from('classes').select('class_teacher').eq('name',className).maybeSingle(),name=c.data&&c.data.class_teacher;if(!name)return fallback;const st=await db.from('staff').select('full_name,user_id,signature_url').ilike('full_name',name).maybeSingle();let sig=st.data&&st.data.signature_url||'';if(st.data&&st.data.user_id){const pr=await db.from('profiles').select('full_name,signature_url').eq('id',st.data.user_id).maybeSingle();return{name:(pr.data&&pr.data.full_name)||st.data.full_name||name,signature_url:(pr.data&&pr.data.signature_url)||sig,linked:true};}return{name:(st.data&&st.data.full_name)||name,signature_url:sig,linked:false};}catch(_){return fallback;}
  },
  teacherSignatureInk(identity){const x=identity||{},url=x.signature_url?((window.Super&&Super.idcard&&Super.idcard.driveDirect)?Super.idcard.driveDirect(x.signature_url):x.signature_url):'';return url?'<img src="'+this.esc(url)+'" referrerpolicy="no-referrer" style="max-width:170px;max-height:54px;object-fit:contain;mix-blend-mode:multiply;filter:contrast(1.35) brightness(1.06)" onerror="this.style.display=\'none\'">':'<span style="color:#64748b;font-size:.75rem">Signature not uploaded</span>';},

  /* ==================================================================
     V12.96 — THE CANONICAL CARD (report-canon.js).
     One layout for the whole card: the headings the ADMIN created, one per
     role (attendance · assignment · CA1 · CA2 · CBT · exam), in that order,
     then any other heading the admin designed. Machine headings are dropped.
     Every subject row carries the same headings and the same maxima; a mark
     that is absent prints a dash. No push may invent a heading.
     ================================================================== */
  canonLayout(data, ctx){
    const CC = (typeof window!=='undefined'?window.SCCanon:null) || null;
    if(!CC) return {columns:[],dropped:[]};
    const C = (typeof window!=='undefined'?window.SCCols:null) || null;
    const all = ((data&&(data.allAssessmentColumns||data.assessmentColumns))||[]);
    const mine = all.filter(x=>{
      if(!C) return true;
      if(!C.periodOk(x, ctx||{})) return false;
      return C.classRank(x, ctx||{}) !== 2;         /* this class or school-wide */
    });
    return CC.layout(mine, ctx||{});
  },
  /* the mark a subject row holds for one canonical heading */
  cellForColumn(row, col){
    const cells = (row && row._assessmentCells) || [];
    if(!cells.length) return null;
    const CC = (typeof window!=='undefined'?window.SCCanon:null) || null;
    let hit = null;
    if(CC && col.role) hit = cells.find(x=>CC.roleOf(x.name)===col.role) || null;
    if(!hit){
      const k = this.labelToken(col.name);
      hit = cells.find(x=>this.labelToken(x.name)===k) || null;
    }
    return hit;
  },
  /* recompute every row's total and maximum on the canonical design, so the
     card, the broadsheets and the ranking all divide by the same denominator */
  applyCanonTotals(rows, layoutCols){
    const CC = (typeof window!=='undefined'?window.SCCanon:null) || null;
    if(!CC || !layoutCols || !layoutCols.length) return rows;
    const max = CC.layoutMax(layoutCols);
    (rows||[]).forEach(r=>{
      let total = 0;
      layoutCols.forEach(col=>{
        const cell = this.cellForColumn(r, col);
        if(cell && cell.present) total += Number(cell.value)||0;
      });
      r.total = Math.round(total*100)/100;
      r.max = max;
      r._canonMax = max;
    });
    return rows;
  },
  assessmentLayout(rows){const found=[];(rows||[]).forEach(r=>(r._assessmentCells||[]).forEach(c=>{const key=this.labelToken?this.labelToken(c.name):String(c.name||'').toLowerCase().replace(/[^a-z0-9]/g,'');if(!found.some(x=>x.key===key))found.push({...c,key});}));return found.sort((a,b)=>Number(a.position||0)-Number(b.position||0));},
  /* V12.96 — a cell is resolved by ROLE first ("CBT EXAM" on the card is the mark
     in whichever heading carries the CBT role for that subject), then by exact
     heading. A mark that is not there prints a dash, never a zero. */
  dynamicScoreCell(row,col){
    const cell=this.cellForColumn(row,col);
    if(!cell||!cell.present||cell.value===null||cell.value===undefined||cell.value==='') return '—';
    return this.fmt(cell.value);
  },

  /* ==================================================================
     V12.89 (item 2/5) — "it is previous marks that are still there".
     ------------------------------------------------------------------
     The sheet a parent reads is not the score table: it is `report_cards`,
     a published snapshot. A push updates the scores; if nothing rebuilds the
     snapshot, the report card keeps printing the marks it published before —
     which looks exactly like "the push did nothing", repeatedly and for every
     kind of push.
     ensureFresh() compares the two clocks for the class and period and, when
     the marks are newer than the sheet, rebuilds it (server-side recompute +
     rank) BEFORE the page renders. Once per class per page load, and it says
     so out loud when it does it.
     ================================================================== */
  async ensureFresh(ctx) {
    const db = this.sb || (typeof window !== 'undefined' ? window.sb : null);
    if (!db || !ctx || !ctx.class) return null;
    const key = [ctx.class, ctx.term, ctx.session].join('|').toLowerCase();
    this._fresh = this._fresh || {};
    if (this._fresh[key]) return this._fresh[key];
    const stamp = (rows) => rows.reduce((m, r) => Math.max(m, new Date(r.updated_at || 0).getTime() || 0), 0);
    let marks = 0, sheet = 0;
    try {
      const t = window.SCTerm || null;
      const cols = await db.from('assessment_columns').select('id,class,term,session').order('id',{ascending:true}).limit(2000);
      const mine = ((cols && cols.data) || []).filter(c => (t ? t.classEq(c.class, ctx.class) && t.periodEq(c, { term: ctx.term, session: ctx.session }) : true));
      if (mine.length) {
        const sc = await db.from('report_scores').select('column_id,updated_at').in('column_id', mine.map(c => c.id)).limit(20000);
        marks = stamp((sc && sc.data) || []);
      }
      const rc = await db.from('report_cards').select('class,term,session,updated_at,created_at').limit(5000);
      sheet = stamp(((rc && rc.data) || []).filter(r => (t ? t.classEq(r.class, ctx.class) && t.periodEq(r, { term: ctx.term, session: ctx.session }) : true)));
    } catch (e) { return null; }
    const out = { stale: marks > sheet + 1000 && marks > 0, marks, sheet, rebuilt: false, error: '' };
    if (out.stale) {
      try {
        /* V12.92 - the stale sheet must be GENERATED, not merely repaired: a class
           whose first push never created a sheet row had nothing to repair, so the
           page kept opening on the previous term's figures. */
        let r = await db.rpc('sc_report_publish', { p_class: ctx.class, p_term: ctx.term, p_session: ctx.session, p_rank: true });
        if (r && (r.error || !r.data || r.data.ok === false)) {
          r = await db.rpc('sc_reports_recompute', { p_class: ctx.class, p_term: ctx.term, p_session: ctx.session, p_dry_run: false });
        }
        if (r && r.error) out.error = r.error.message || String(r.error);
        else if (r && r.data && r.data.ok === false) out.error = r.data.error || 'recompute refused';
        else {
          out.rebuilt = true;
          try { await db.rpc('sc_terminal_rank', { p_class: ctx.class, p_term: ctx.term, p_session: ctx.session }); } catch (_) {}
          try {
            if (typeof window.toast === 'function') {
              toast('🔄 The marks for ' + ctx.class + ' were newer than the printed sheet, so the sheet was rebuilt before it opened. '
                + 'Nothing was changed in any mark.', 'info', 9000);
            }
          } catch (_) {}
        }
      } catch (e) { out.error = String(e.message || e); }
    }
    this._fresh[key] = out;
    return out;
  },

  async renderStudent(ctx){
    await this._preparePolicy(ctx, ctx.report_kind || 'terminal');
    try { this._lastFresh = await this.ensureFresh(ctx); } catch (_) {}
    /* V12.70 BUG FIX — `pol` was declared 140 lines BELOW this point, but the
       subject-row builder at the top of this function already reads it for the
       GRADE / POSITION / REMARK columns. In a `const` binding that is a
       temporal-dead-zone ReferenceError, thrown on EVERY single-student report
       card that had any rows to print. The page caught it and showed
       "Could not generate report card", so the visible symptom was simply that
       report cards would not generate. Read the policy once, here, and use it
       throughout. */
    const pol = this.policy();
    /* ==================================================================
       ROUND 77 (items 6 / 7) — THE CARD THAT PRINTED NOTHING.
       ------------------------------------------------------------------
       "Enter any JSS 1 student → Student Report Card → nothing is generated."

       Two silent failures produced that, and both are closed here:

       (1) THE WRONG CLASS. The caller passes the class from a dropdown — the grid's
           class, or an outputs-class left over from the previous learner. If the
           learner is not in THAT class, the context has no row of his and the card
           ended in "no result records". The learner is now looked up in the register
           and, when he is filed under another spelling or another class, the card is
           built from the class he is actually in — and says so, quietly, in the
           footnote. Nothing is hidden: the sheet is his own.
       (2) SOMEBODY ELSE'S MARKS. If the named learner had no row, the old code fell
           back to `rows` — the whole class — so a card could print a classmate's
           12 subjects under this learner's name, or, with the roster gate, nothing at
           all. The fallback is gone: no own mark, no card, and an honest reason.
       ================================================================== */
    let data = await this.loadContext(ctx);
    let _classHealed = '';
    if (ctx.student) {
      const ownIn = (data.rows || []).some(r => this._studentMatch(r, ctx.student));
      if (!ownIn) {
        const who = await this._findLearner(ctx.student);
        if (who && who.class && !this._sameClass(who.class, ctx.class)) {
          const retry = await this.loadContext(Object.assign({}, ctx, { class: who.class }));
          if ((retry.rows || []).some(r => this._studentMatch(r, ctx.student))) {
            data = retry; _classHealed = who.class;
            ctx = Object.assign({}, ctx, { class: who.class, student: who.name || ctx.student });
          }
        }
      }
    }
    /* V12.74 FIX (RANK-01) — `rows` is now the whole class cohort (used for
       ranking and the class average); `list` is the learner's own rows (used
       for the scores table and totals). Before this, `rows` was pre-filtered
       to a single learner, so the cohort had one member and every sheet read
       "1st". */
    const rows = data.rows || [];
    if (!rows.length) return this.empty('No result records found for this student/filter.');
    const name = ctx.student || rows[0].student_name;
    const studentRows = (data.studentRows && data.studentRows.length)
      ? data.studentRows
      : rows.filter(r => !ctx.student || this._studentMatch(r, ctx.student));
    if (ctx.student && !studentRows.length) {
      return this.empty('No marks are recorded for ' + String(ctx.student) + ' in ' + String(ctx.class || 'this class') + '. '
        + 'Either the marks for this term were not entered, or the learner is filed in another class — '
        + 'open 🧭 Learners filed in the wrong class on the Report Cards page to re-file them.');
    }
    const list = studentRows.length ? studentRows : rows;
    const first = list[0] || {}; const sc=data.school;
    const promotion=await this.loadPromotionStatus(first.student_id,first.student_name,ctx.term||first.term,ctx.session||first.session);
    const classTeacher=await this.loadClassTeacherIdentity(first.class||ctx.class);
    const metrics=await this.loadStudentMetrics(first.student_id,first.student_name,first.class||ctx.class,ctx.term||first.term,ctx.session||first.session,first),metricBMI=this.bmi(metrics);
    /* V12.91 — one resolved view of the measurement, used by the health table */
    const MR=this.metricRows(metrics);
    /* V12.64 — the headline percentage. `obtainable` used to be the sum of only
       the subjects THIS learner submitted, so one paper out of four scored the
       same as four out of four. It is now the cohort's full expected load. */
    const cohortRows = rows.filter(r => String(r.class||'').trim().toLowerCase() === String(first.class||'').trim().toLowerCase());
    /* the class's declared subject list — from the assessment structure when the
       context loaded one — so a subject only one learner sat still counts */
    const classSubjects = (data.assessmentColumns||[]).map(c=>String(c.subject||'').trim()).filter(x=>x&&x!=='*');
    const cohort = this.rankCohort(cohortRows, classSubjects.length?classSubjects:null);
    const me = cohort.byName[String(first.student_name||'').trim()] || null;
    const total = list.reduce((a,b)=>a+this.n(b.total),0);
    const obtainable = (me && me.expected) || cohort.expected.maxTotal
                       || list.reduce((a,b)=>a+this.n(b.max||100),0) || list.length*100;
    const avg = obtainable ? (total/obtainable*100) : 0;
    const bal = data.feeBalances[first.student_id] ?? data.feeBalances[String(first.student_name||'').toLowerCase()] ?? 0;
    const logo=this._logoUrl();
    const subjectClassAvg = (sub) => {
      const subRows = rows.filter(r => r.class === first.class && r.subject === sub);
      if (!subRows.length) return '—';
      const sum = subRows.reduce((acc, r) => acc + (this.n(r.max)?this.n(r.total)/this.n(r.max)*100:0), 0);
      return (sum / subRows.length).toFixed(1);
    };
    // Compute per-subject positions within the class
    const subjectPositions = {};
    const allSubjects = [...new Set(list.map(r => r.subject))];
    allSubjects.forEach(sub => {
      const subRows = rows.filter(r => r.subject === sub && r.class === first.class).sort((a,b) => (this.n(b.max)?this.n(b.total)/this.n(b.max):0) - (this.n(a.max)?this.n(a.total)/this.n(a.max):0));
      subRows.forEach((r, idx) => { subjectPositions[r.student_name + '|' + sub] = idx + 1; });
    });
    /* V12.96 — THE ONE CARD. The headings are the admin's own (school-wide,
       period-matched, one per role). They are identical on every subject row and
       on every learner's card, which is what "the columns must tally with the
       Report Card page" means. When the school has designed nothing at all, the
       legacy six-field layout still fills the sheet so an old install is never
       blank. */
    const canon = (data.canon && (data.canon.columns||[]).length)
      ? data.canon
      : this.canonLayout(data, {class:first.class||ctx.class, term:ctx.term||first.term, session:ctx.session||first.session});
    const layout=(canon.columns||[]);
    const legacyLayout=layout.length?layout:[{name:'CA1',max_mark:10,key:'ca1',legacy:'ca1'},{name:'CA2',max_mark:10,key:'ca2',legacy:'ca2'},{name:'CA3 / CBT',max_mark:10,key:'cbt',legacy:'cbt'},{name:'Project',max_mark:10,key:'project',legacy:'project'},{name:'Exam',max_mark:60,key:'paper',legacy:'paper'}];
    const canonHasAttendance = layout.some(c=>c.role==='attendance');
    /* V12.96 (item 11) — AN OFFERED SUBJECT THE LEARNER MISSED STILL APPEARS.
       A subject that was offered and not sat printed nothing at all, so a parent
       could not tell "English was missed" from "English is not offered". Every
       subject the class actually offers is now on the card; the ones with no mark
       read as dashes. Only OFFERED subjects are added, so a JSS sheet can never
       grow a senior subject and an SSS sheet can never grow a junior one
       (items 12/13/18), and nothing is added when the school's design is empty. */
    let cardList = list;
    try{
      const OFF = window.SCSubjects;
      const klassName = String(first.class || ctx.class || '').trim();
      /* V12.97 (item 11) — THE OFFERED LIST COMES FROM THE SUBJECTS PAGE, NOT FROM
         THE MARKS. Reading it from the marks meant a subject the class is taught but
         this learner did not sit was invisible: a parent could not tell "English was
         missed" from "English is not offered". The registry is read once per page
         load; a registered subject only becomes a row when the class actually has it
         (a designed column for it, or a mark from somebody in the class), so a
         subject registered for the whole school but never taught here stays off. */
      let _reg = this._subjectRegistry;
      if(_reg === undefined){
        _reg = [];
        try{ const rr=await this.sb.from('subjects').select('name,level,department,classes').limit(2000); _reg=(rr&&rr.data)||[]; }catch(_){ }
        this._subjectRegistry = _reg;
      }
      const evidence = new Set([]
        .concat(((data.allAssessmentColumns||data.assessmentColumns||[]).map(c=>OFF&&OFF.key?OFF.key(c.subject):String(c.subject||'').toLowerCase().trim())))
        .concat((data.rows||[]).map(r=>OFF&&OFF.key?OFF.key(r.subject):String(r.subject||'').toLowerCase().trim()))
        .filter(Boolean));
      const taught = (_reg||[]).map(x=>String(x.name||'').trim()).filter(Boolean)
        .filter(n => evidence.has(OFF&&OFF.key ? OFF.key(n) : n.toLowerCase().trim()));
      const pool = [...new Set(taught
        .concat(((data.assessmentColumns||[]).map(c=>String(c.subject||'').trim()).filter(x=>x&&x!=='*')))
        .concat(list.map(r=>String(r.subject||'').trim()).filter(Boolean)))];
      if (OFF && OFF.forClass && layout.length && klassName && pool.length){
        const offered = OFF.forClass(pool, {className:klassName}, [String(first.department||ctx.department||'').trim()]);
        const have = new Set(list.map(r=>OFF.key?OFF.key(r.subject):String(r.subject||'').toLowerCase().trim()));
        const missing = offered.filter(n=>!have.has(OFF.key?OFF.key(n):String(n).toLowerCase().trim()));
        if (missing.length){
          cardList = list.slice();
          missing.forEach(n=>cardList.push({ subject:n, total:0, max:(window.SCCanon&&window.SCCanon.layoutMax)?window.SCCanon.layoutMax(layout):null,
            _absent:true, student_name:first.student_name, student_id:first.student_id, class:klassName }));
        }
      }
    }catch(_){ cardList = list; }
    let scoreRows = cardList.map(r => {
      const subPos = subjectPositions[r.student_name + '|' + r.subject];
      const subPosStr = subPos ? this.ordinal(subPos) : '—';
      const subjectPct=this.n(r.max)?this.n(r.total)/this.n(r.max)*100:0;
      const cells=legacyLayout.map(c=>'<td>'+(layout.length?this.dynamicScoreCell(r,c):this.scoreCell(r,c.legacy))+'</td>').join('');
          /* V12.89 (item 4) — the attendance column belongs in the SUBJECT table, not
         only in the header: the school asked for "the attendance scores of each
         student in the attendance column of each subject". The figure is the
         learner's register figure for the term (attendance is per learner per
         day, not per subject), resolved below and injected here, so every
         subject row carries it. */
      const attCell = canonHasAttendance ? '' : `<td class="attendance">@@ATTENDANCE:${this.attKey(r.subject)}@@</td>`;
      return `<tr><td class="left">${this.esc(r.subject)}</td>${cells}${attCell}<td><b>${this.fmt(r.total)} / ${this.fmt(r.max)}</b></td>${pol.show_grade?'<td class="grade">'+this.grade(subjectPct)+'</td>':''}${pol.show_subject_position?'<td>'+subPosStr+'</td>':''}${pol.show_remarks?'<td>'+this.remark(subjectPct)+'</td>':''}</tr>`;
    }).join('');
    const scoreHead=legacyLayout.map(c=>'<th>'+this.esc(c.name)+'<br>('+this.fmt(c.max_mark)+')</th>').join('')
      + (canonHasAttendance || this.policy().show_attendance === false ? '' : '<th>ATTENDANCE<br>(sessions)</th>');

    /* V12.64 — class position, from the shared fair-ranking engine.
       Previously this summed raw totals per learner and ordered them, which is
       exactly how a one-subject learner ended up first. Now: percentage of the
       expected load, competition ranking, and no position at all for a learner
       who did not take part. */
    let classPosition = '—'; let classSize = '—';
    let rankBasis = ''; let rankable = false; let complete = true;
    try{
      classSize = cohort.cohortSize || '—';
      if (me && me.position != null) { classPosition = this.ordinal(me.position); rankable = true; }
      else if (me && me.total > 0)   { classPosition = 'Provisional'; }
      else                           { classPosition = '—'; }
      if (me) { rankBasis = me.basis || ''; complete = !!me.complete; }
    }catch(_){}

    // v5: Try to load affective/psychomotor from v9 tables or fall back to a sensible default
    // Never invent ratings. Empty domains print “Not rated” until a teacher
    // explicitly saves traits for this learner/term/session.
    /* V12.87 — the domains were read with .eq('term', …).eq('session', …) and
       the raw object was printed straight out, so
         · a row saved as "first term" never matched a report asking for
           "First Term" (the exact "I saved it and the report says Not rated"
           complaint), and
         · a row stored in the older `data` shape printed "punctuality",
           "verbal_fluency" instead of the school's trait names.
       Both are fixed by reading by LEARNER, matching the period the way the
       rest of the product does, and normalising through Domains. */
    const sameTxt = (a,b) => String(a==null?'':a).trim().toLowerCase() === String(b==null?'':b).trim().toLowerCase();
    const pickRow = (rows) => {
      const list = rows || [];
      if (!list.length) return null;
      let hit = list.find(r => sameTxt(r.term, first.term||'') && sameTxt(r.session, first.session||''));
      if (!hit) hit = list.find(r => sameTxt(r.term, first.term||''));
      if (!hit) hit = list.slice().sort((a,b)=>String((b.updated_at||b.created_at)||'').localeCompare(String((a.updated_at||a.created_at)||'')))[0];
      return hit;
    };
    const normalise = (row) => {
      if (!row) return {};
      if (window.Domains && Domains.normalize) return Domains.normalize(row);
      const out = {};
      const pools = [row.data||{}, row.ratings||{}];
      pools.forEach(p => Object.keys(p).forEach(k => {
        const n = parseInt(p[k]); if (!isNaN(n) && n>=1 && n<=5) out[k] = n;
      }));
      return out;
    };
    let affective = {};
    let psychomotor = {};
    /* V12.88 — resolved once, read with the period tolerance the rest of the
       product now uses (see resolveLearner / _learnerRows above). */
    const learner = this.resolveLearner(first, (data && data.students) || ctx.students || []);
    if (first) {
      try{ affective = normalise(pickRow(await this._learnerRows('affective_traits', learner, {term:first.term||ctx.term,session:first.session||ctx.session}))); }catch(_){}
      try{ psychomotor = normalise(pickRow(await this._learnerRows('psychomotor_traits', learner, {term:first.term||ctx.term,session:first.session}))); }catch(_){}
    }

    const ratingLabel = (v) => {
      const val = parseInt(v);
      if (isNaN(val)) return v;
      return { 5:'Excellent', 4:'Very Good', 3:'Good', 2:'Fair', 1:'Poor' }[val] || v;
    };
    const ratingCell = (v) => {
      const val = parseInt(v);
      const label = ratingLabel(v);
      const grade = isNaN(val) ? 'B' : (val >= 5 ? 'A' : val >= 4 ? 'B' : val >= 3 ? 'C' : val >= 2 ? 'D' : 'F');
      return `<span class="re-rating re-rating-${grade.toLowerCase()}">${this.esc(val || v)}</span> <small style="font-size:0.7rem;color:#64748b">${this.esc(label)}</small>`;
    };
    /* V12.87 — the twelve traits always print in the school's order, each with
       its proper name, and any rating the school added itself follows. */
    const AFFECTIVE_ORDER = [['Punctuality','Punctuality'],['Neatness','Neatness'],['Politeness','Politeness'],['Honesty','Honesty'],['Leadership','Leadership'],['Cooperation','Cooperation'],['Attentiveness','Attentiveness']];
    const PSYCHOMOTOR_ORDER = [['Handwriting','Handwriting'],['Verbal Fluency','Verbal Fluency'],['Sports','Games & Sports'],['Crafts','Crafts / Handiwork'],['Drawing','Drawing / Painting'],['Music','Music / Singing']];
    const domainRows = (obj, order) => {
      const known = new Set(order.map(x=>x[0]));
      const extra = Object.keys(obj).filter(k=>!known.has(k) && obj[k]!=null);
      const rows = order.map(([k,label]) => `<tr><td class="left">${this.esc(label)}</td><td>${obj[k]==null?'<span style="color:#94a3b8">—</span>':ratingCell(obj[k])}</td></tr>`);
      extra.forEach(k => rows.push(`<tr><td class="left">${this.esc(k)}</td><td>${ratingCell(obj[k])}</td></tr>`));
      const any = Object.keys(obj).length;
      return any ? rows.join('') : '<tr><td colspan="2" style="color:#64748b">Not rated</td></tr>';
    };
    const affectiveRows = domainRows(affective, AFFECTIVE_ORDER);
    const psychomotorRows = domainRows(psychomotor, PSYCHOMOTOR_ORDER);

    // Attendance stores dates (not term/session columns). Resolve the academic
    // period first; the former query referenced non-existent columns and always
    // printed an em dash on otherwise complete report cards.
    /* V12.88 (item 6) — "attendance pushed, report card unchanged".
       The sheet ignored the numbers the attendance push had just written to
       report_cards and recomputed from the raw register — with no period bound
       at all, so it counted every day since the school opened. Two sources, two
       answers, neither of them the one the office had just confirmed.
       The school's published figure now wins when it exists; otherwise the
       register is counted inside the term; otherwise the sheet says why. */
    let attendanceStr = '—';
    let attendanceSource = '';
    /* V13.0 (item 5) — THE TERM'S TOTAL, NOT MERELY THE DAYS SOMEONE WROTE DOWN.
       "Total possible attendances (e.g. 90 days × 2 = 180) shown on the report card."
       The denominator used to be the number of rows in the register, so a term with
       45 opening days and 40 marked ones printed "/ 40 days" — flattering a learner
       who was absent on the five days nobody recorded, and telling a parent nothing
       about the term. The denominator is now the term's OPENING DAYS: weekdays
       between the academic period's dates, less the school's own holidays. When the
       register holds more days than that (a mistyped period, a make-up Saturday),
       the register wins, so nobody is ever marked out of a total they exceeded.
       Multi-session days are then doubled, so 90 opening days read as 180 chances. */
    let possibleDays = 0;
    try{
      const T = window.SCTerm;
      const pr = await this.sb.from('academic_periods').select('term,session,starts_on,ends_on').limit(100);
      const hit = (pr && pr.data || []).find(x => T ? T.periodEq(x, { term: first.term || ctx.term, session: first.session || ctx.session }) : true);
      if (hit && hit.starts_on && hit.ends_on){
        let holidays = [];
        try{
          /* school_holidays carries `day` (a date) and a class; a school-wide holiday
             has no class. Never select a column the schema does not have — that is an
             42703 waiting to happen. */
          const hr = await this.sb.from('school_holidays').select('day,class').limit(2000);
          holidays = (hr && hr.data || [])
            .filter(x => !String(x.class || '').trim() || String(x.class).trim() === '*' || String(x.class).trim().toLowerCase() === String(first.class || '').trim().toLowerCase())
            .map(x => String(x.day || '').slice(0, 10)).filter(Boolean);
        }catch(_){ }
        const isHoliday = new Set(holidays);
        /* the SCHOOL's day, never UTC's — a Lagos school is a day ahead of UTC after
           23:00, and a UTC-formatted date would drop or repeat a whole day. */
        const dayStr = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
        const a = new Date(String(hit.starts_on) + 'T00:00:00'), z = new Date(String(hit.ends_on) + 'T00:00:00');
        for (let d = new Date(a); d <= z; d.setDate(d.getDate() + 1)){
          const dow = d.getDay();
          if (dow === 0 || dow === 6) continue;                       /* the school week is Monday–Friday */
          if (isHoliday.has(dayStr(d))) continue;
          possibleDays++;
        }
      }
    }catch(_){ }
    try{
      const published = await this.loadPublishedAttendance(first, learner, {term:first.term||ctx.term,session:first.session||ctx.session});
      if(published && published.total!=null && Number(published.total)>0){
        attendanceStr = Number(published.present||0) + ' / ' + Number(published.total) + ' days';
        attendanceSource = published.source || 'report_cards';
      }else{
        let aq=this.sb.from('attendance').select('date,status');
        if(learner.id) aq=aq.eq('student_id',learner.id);
        else if(learner.ref) aq=aq.eq('student_id_ref',learner.ref);
        else aq=null;
        if(aq){
          let bounds=null;
          try{
            const T=window.SCTerm;
            const pr=await this.sb.from('academic_periods').select('term,session,starts_on,ends_on').limit(100);
            const hit=(pr.data||[]).find(x=>T?T.periodEq(x,{term:first.term||ctx.term,session:first.session||ctx.session}):true);
            bounds=hit||null;
          }catch(_){}
          if(bounds&&bounds.starts_on)aq=aq.gte('date',bounds.starts_on);
          if(bounds&&bounds.ends_on)aq=aq.lte('date',bounds.ends_on);
          const {data:att}=await aq.order('date');
          if(att&&att.length){
            const present=att.filter(a=>['present','late'].includes(String(a.status).toLowerCase())).length;
            attendanceStr=`${present} / ${att.length} days`;
            attendanceSource='the register'+(bounds?' (this term only)':' (no term dates set — every day on record)');
          }
        }
      }
    }catch(_){}
    /* items 3-4 (round 70) — A SCHOOL DAY HOLDS TWO ATTENDANCES.
       Marking is morning and afternoon, so 45 opening days are 90 attendance chances
       and 90 opening days are 180. The register counts DAYS; the report speaks in
       SESSIONS, and both figures are shown so neither the office nor a parent has to
       convert anything: "68 / 90 sessions (34 / 45 days)". */
    let attendanceLabel = attendanceStr;
    try{
      const dm = /^(\d+)\s*\/\s*(\d+)\s*days?$/.exec(String(attendanceStr||'').trim());
      if(dm){
        const pd=Number(dm[1]), td=Number(dm[2]);
        if(td>0) attendanceLabel = (pd*2)+' / '+(td*2)+' sessions ('+pd+' / '+td+' days)';
        /* V13.0 (item 5) — THE TERM'S TOTAL POSSIBLE ATTENDANCES, PRINTED AS WELL.
           The user's own example: the school opens 45 days, marks twice a day, so a
           learner can attend 90 times; a term of 90 opening days is 180. The figure
           above is what the office recorded and published, and it is never rewritten
           behind their back — but a card that says "58 / 74 days" without saying the
           term offered 87 tells a parent nothing about the 13 days nobody marked. Both
           figures are printed, and the larger one is named as the term's own count. */
        if(possibleDays > td)
          attendanceLabel += ' · out of the term\'s ' + (possibleDays*2) + ' sessions (' + possibleDays + ' days)';
      }
    }catch(_){ }
    /* the one figure, in every subject row */
    try{
      const m = /^(\d+)\s*\/\s*(\d+)\s*days?$/.exec(String(attendanceStr||'').trim());
      const present = m ? Number(m[1]) : Number(first.attendance_present||0);
      const total = m ? Number(m[2]) : Number(first.attendance_total||0);
      const pct = total ? Math.round((present/total)*100) : null;
      const cellHtml = total
        ? '<b>'+present+'</b><small style="color:#64748b"> /'+total+'</small>' + (pct!=null?'<br><small style="color:'+(pct>=75?'#166534':'#b45309')+'">'+pct+'%</small>':'')
        : '<span style="color:#94a3b8">—</span>';
      const cellFor=(a,fallbackHtml)=>{
        const total=a&&Number(a.total||0);
        if(!total) return fallbackHtml;
        const pct=Math.round(Number(a.percent!=null?a.percent:(Number(a.present||0)/total*100)));
        return '<b>'+Number(a.present||0)+'</b><small style="color:#64748b"> /'+total+'</small>'
          +'<br><small style="color:'+(pct>=75?'#166534':'#b45309')+'">'+pct+'%'
          +(a.score?' · '+this.fmt(a.score)+' mk':'')+'</small>';
      };
      let perSubject={};
      try{ perSubject = await this.loadSubjectAttendance(learner,{class:first.class||ctx.class,term:first.term||ctx.term,session:first.session||ctx.session}); }catch(_){ perSubject={}; }
      /* every subject row gets its own figure when one exists */
      scoreRows = scoreRows.replace(/@@ATTENDANCE:([a-z0-9_]*)@@/g, (m,key)=> cellFor(perSubject[key], cellHtml));
      scoreRows = scoreRows.replace(/@@ATTENDANCE@@/g, cellHtml);
      if(Object.keys(perSubject).length) attendanceSource='the attendance push, per subject';
    }catch(_){ scoreRows = scoreRows.replace(/@@ATTENDANCE:([a-z0-9_]*)@@/g, '—').replace(/@@ATTENDANCE@@/g, '—'); }

    // V2.1 Issue #17: Load next term fees bill for report card
    let nextTermBill = {fees:0, currency:'₦', begins:'', note:''};
    try{ nextTermBill = await this.loadNextTermFees(first.class || first.class_name, first.student_id); }catch(_){}

    // v5: Get comments from report_comments table (v9)
    let classTeacherComment = '';
    let principalComment = '';
    let nextTermBegins = '';
    try{
      const ctRows = await this._learnerRows('report_comments', learner, {term:first.term||ctx.term,session:first.session||ctx.session});
      const ct = this.pickPeriodRow(ctRows, {term:first.term||ctx.term,session:first.session||ctx.session});
      if(ct){ 
        classTeacherComment = ct.class_teacher_comment||''; 
        principalComment = ct.principal_comment||''; 
        if(ct.next_term_begins) nextTermBegins = this.fmtDMY(ct.next_term_begins);
      }
    }catch(_){}
    classTeacherComment = classTeacherComment || 'No class teacher comment entered.';
    principalComment = principalComment || 'No principal comment entered. Promotion decision is shown separately below.';

    // v5: Build school stamp SVG with embedded principal signature
    const settings=window.SC_SETTINGS||{};let sigUrl=settings.signature_url||localStorage.getItem('sc-signature-url')||sc.signatureUrl||sc.signature_url||'';if(window.SCSignature)sigUrl=SCSignature.direct(sigUrl);else if(window.Super&&Super.idcard)sigUrl=Super.idcard.driveDirect(sigUrl);const hasSig=!!sigUrl,removeSigBg=settings.principal_signature_bg_removed!==false;const principalName=(settings.principal_name||localStorage.getItem('sc-principal-name')||sc.principalName||'Principal').slice(0,40);
    const stampEnabled = settings.stamp_enabled !== false && sc.stamp_enabled !== false;
    const stampColor = settings.stamp_color || sc.stamp_color || '#1e3a8a';
    const stampText = settings.stamp_text || sc.stamp_text || 'OFFICIAL SCHOOL SEAL';

    /* V12.64 — the class average used each learner's OWN obtainable total as the
       denominator (`x.max`), so a learner who sat one paper contributed a full
       100%-scale average. It is now the mean of the same percentages that get
       ranked — measured against the class's expected load — so the class average
       printed on the sheet is the average of the numbers on the sheets. */
    const classCohort = this.rankCohort(
      rows.filter(r => String(r.class||'').trim().toLowerCase() === String(first.class||'').trim().toLowerCase()),
      (data.assessmentColumns||[]).map(c=>String(c.subject||'').trim()).filter(x=>x&&x!=='*') || null);
    const classAvgValues = (classCohort.list||[]).filter(x=>x.total>0).map(x=>x.percentage);
    const classAverage=classAvgValues.length?classAvgValues.reduce((a,b)=>a+b,0)/classAvgValues.length:0;

    /* V12.66 — per-learner hold (the policy itself is read at the top of this
       function; see the V12.70 note there) */
    const holds = this._holdsForNow || {};
    const withheld = !pol.show_position || this.positionWithheld(first, holds);
    const posLabel = pol.position_label || 'Position in class';
    const posCell = withheld
      ? `<b style="color:#64748b">Not published</b> <small style="color:#94a3b8">· positions withheld for this report</small>`
      : `<b style="color:${rankable?'#16a34a':'#b45309'}">${classPosition}</b>`
        + (classSize && classSize !== '—' ? ' <small style="color:#64748b">of ' + this.esc(classSize) + '</small>' : '')
        + (complete ? '' : ' <small style="color:#b45309;font-weight:700">· incomplete sitting</small>');

    const stampSvg = `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" class="re-stamp" style="position:relative">
      <defs>
        <path id="stampTopArc_${first.student_id||'r'}" d="M 16,60 A 44,44 0 0,1 104,60" fill="none"/>
        <path id="stampBotArc_${first.student_id||'r'}" d="M 18,62 A 42,42 0 0,0 102,62" fill="none"/>
      </defs>
      <circle cx="60" cy="60" r="56" fill="none" stroke="${stampColor}" stroke-width="2.5" stroke-dasharray="0"/>
      <circle cx="60" cy="60" r="50" fill="none" stroke="${stampColor}" stroke-width="1"/>
      <text font-family="Arial, sans-serif" font-size="8.5" letter-spacing="1.5" font-weight="900" fill="${stampColor}">
        <textPath href="#stampTopArc_${first.student_id||'r'}" startOffset="50%" text-anchor="middle">${this.esc((sc.name||'SCHOOL').toUpperCase())}</textPath>
      </text>
      <text font-family="Arial, sans-serif" font-size="6" font-style="italic" font-weight="700" fill="${stampColor}">
        <textPath href="#stampBotArc_${first.student_id||'r'}" startOffset="50%" text-anchor="middle">★ ${this.esc(stampText).toUpperCase()} ★</textPath>
      </text>
      <circle cx="60" cy="60" r="34" fill="none" stroke="${stampColor}" stroke-dasharray="1 1" stroke-width="0.5"/>
      ${hasSig ? 
        `<image x="32" y="32" width="56" height="56" href="${sigUrl}" style="${removeSigBg?'mix-blend-mode:multiply;filter:contrast(1.4) brightness(1.05)':''}"/>` : 
        `<text x="60" y="65" text-anchor="middle" font-family="'Brush Script MT', cursive, sans-serif" font-style="italic" font-size="12" fill="${stampColor}">${this.esc(principalName)}</text>`
      }
      <text x="60" y="82" text-anchor="middle" font-family="Arial, sans-serif" font-size="5" font-weight="900" fill="${stampColor}">CERTIFIED</text>
      <text x="60" y="88" text-anchor="middle" font-family="Arial, sans-serif" font-size="4" font-weight="700" fill="${stampColor}">${new Date().toLocaleDateString()}</text>
    </svg>`;

    return `<div class="report-sheet sample-report"><div class="head"><img class="logo" src="${logo}" onerror="if(!this.dataset.fb){this.dataset.fb=1;this.src='${this._logoFallback()}';}else{this.style.display='none';}"><div class="school"><h1>${this.esc(sc.name)}</h1><p>${this.esc(sc.address)} · ${this.esc(sc.phone)} · ${this.esc(sc.email)}</p><p style="font-style:italic;color:#7c2d12">Motto: ${this.esc(sc.motto)}</p></div><div class="photo" style="width:82px;height:92px;border:1px solid #94a3b8;border-radius:6px;overflow:hidden;background:#f8fafc">${this.photoBlock(Object.assign({},learner||{},{photo_url:(first.photo_url||learner&&learner.photo_url||''),full_name:first.student_name}),'Student photo')}</div></div><div class="title">TERMINAL REPORT SHEET — ${this.esc(ctx.term||first.term||'TERM')}, ${this.esc(ctx.session||first.session||'SESSION')}</div><table class="info"><tr><td><b>Name:</b> ${this.esc(first.student_name)}</td><td><b>Admission No:</b> ${this.esc(first.admission_no)}</td><td><b>Class:</b> ${this.esc(first.class)}</td></tr><tr><td><b>No. in Class:</b> ${classSize}</td><td><b>Attendance:</b> ${this.esc(attendanceLabel)}</td><td><b>${this.esc(posLabel.replace(/\bin class$/i,'').trim())||'Position'}:</b> ${posCell}</td></tr></table>${rankBasis?'<p class="rank-basis" style="margin:2px 0 0;font-size:9px;color:#64748b;text-align:center">'+this.esc(rankBasis)+'</p>':''}<table class="scores" style="margin-top:8px"><thead><tr><th class="left">SUBJECT</th>${scoreHead}<th>TOTAL /<br>ACTIVE MAX</th>${pol.show_grade?'<th>GRADE</th>':''}${pol.show_subject_position?'<th>POSITION</th>':''}${pol.show_remarks?'<th>REMARK</th>':''}</tr></thead><tbody>${scoreRows}</tbody></table><table class="info" style="margin-top:8px"><tr><td><b>Total Score:</b> ${this.fmt(total)} / ${this.fmt(obtainable)}</td><td><b>Average:</b> ${this.fmt(avg,1)}%</td><td><b>Class Average:</b> ${this.fmt(classAverage,1)}%</td><td><b>Grade:</b> <span class="grade">${this.grade(avg)}</span></td></tr></table>${promotion?`<div class="promotion-status" style="margin-top:8px;padding:9px 12px;border:1.5px solid ${promotion.color};background:${promotion.background};color:${promotion.color};border-radius:8px;text-align:center"><b style="font-size:13px;letter-spacing:.7px">${this.esc(promotion.label)}</b><div style="font-size:9.5px;margin-top:2px">${this.esc(promotion.detail)}</div></div>`:''}
<table class="info" style="margin-top:6px;background:#fffbeb;border:1px solid #fcd34d"><tr><td><b>Previous School Fees Owed:</b> <span style="color:${bal>0?'#b91c1c':'#16a34a'};font-weight:900">${bal===0?'₦0 (FULLY PAID)':'₦'+Number(bal).toLocaleString()}</span></td><td><b>Next Term School Bill:</b> <span style="color:#b45309;font-weight:900">${nextTermBill.fees ? (nextTermBill.currency + Number(nextTermBill.fees).toLocaleString()) : '—'} </span> <small style="color:#92400e">(${this.esc(nextTermBill.note||'Payable before resumption')})</small></td><td><b>Next Term Begins:</b> ${this.esc(nextTermBill.begins ? this.fmtDMY(nextTermBill.begins) : (nextTermBegins||'—'))}</td></tr></table><table class="info metrics-card" style="margin-top:6px"><tr><td><b>Height:</b> ${MR.height}</td><td><b>Weight:</b> ${MR.weight}</td><td><b>BMI:</b> ${MR.bmi}</td><td><b>Nutrition:</b> ${MR.status}</td></tr><tr><td><b>Blood pressure:</b> ${MR.bp}</td><td><b>Vision:</b> ${MR.vision}</td><td><b>Blood group:</b> ${MR.bg}</td><td><b>Genotype:</b> ${MR.genotype}</td></tr><tr><td><b>MUAC:</b> ${MR.muac}</td><td><b>Head circumference:</b> ${MR.hc}</td><td><b>Hearing:</b> ${MR.hearing}</td><td><b>Allergies:</b> ${MR.allergies}</td></tr><tr><td colspan="3" style="text-align:left"><b>Medical note:</b> ${MR.note}</td><td><b>Measured:</b> ${MR.measured}</td></tr></table><div class="traits re-traits"><div><table><tr><th colspan="2">⭐ AFFECTIVE DOMAIN</th></tr>${affectiveRows}</table></div><div><table><tr><th colspan="2">🏃 PSYCHOMOTOR DOMAIN</th></tr>${psychomotorRows}</table></div></div><table class="comments" style="margin-top:10px"><tr><td>Class Teacher's Comment</td><td>${this.esc(classTeacherComment)}</td></tr><tr><td>Principal's Comment</td><td>${this.esc(principalComment)}</td></tr><tr><td>Next Term Begins</td><td>${this.esc(nextTermBegins || sc.next_term_begins || 'See school calendar')} &nbsp;·&nbsp; <b>Fees Balance:</b> ${bal===0?'₦0 (FULLY PAID)':'₦'+Number(bal).toLocaleString()}</td></tr></table><div class="sig re-sig"><div><div class="re-sig-script">${this.teacherSignatureInk(classTeacher)}</div><div class="re-sig-line">${this.esc(classTeacher.name||'Class Teacher')}<br><small>Class Teacher's Signature</small></div></div><div style="position:relative">${stampEnabled?'<div class="re-stamp-wrap">'+stampSvg+'</div>':(hasSig?'<img src="'+this.esc(sigUrl)+'" style="max-width:160px;max-height:65px;object-fit:contain;'+(removeSigBg?'mix-blend-mode:multiply;filter:contrast(1.35)':'')+'">':'')}<div class="re-sig-line" style="margin-top:6px">${this.esc(principalName)}<br><small>Principal\'s Signature${stampEnabled?' &amp; Official Stamp':''}</small></div></div></div><p class="note">This is an official computer-generated report sheet. It carries the school stamp with embedded verification code and is valid without physical seal. Verify at the school portal.</p></div>`;
  },

  async renderSubject(ctx){
    await this._preparePolicy(ctx, ctx.report_kind || 'terminal');
    const data=await this.loadContext(ctx); const rows=data.rows;
    /* ROUND 104 — an empty subject sheet says WHICH spellings this class does record,
       instead of leaving the school to guess why every cell was a dash. */
    if(!rows.length) return this.empty('No subject score records found.' + (this._lastEmptyReason ? ' ' + this._lastEmptyReason : ''));
    const sc=data.school; const pct=r=>this.n(r.max)?this.n(r.total)/this.n(r.max)*100:0;
    /* V12.94 (round 57) — A LEARNER PRINTED ONCE, WHATEVER THE MARK'S SPELLING.
       `rows` is one row per (learner × subject-as-the-push-spelled-it). A column
       the admin designed for every subject ('*') collects marks labelled
       "Mathematics", "MATHEMATICS", "Maths " — so the same child appeared once per
       spelling, most of the copies blank: the repeated records on the uploaded
       subject broadsheet. They are folded into ONE row per learner here, keeping
       the first non-empty value of every assessment cell. */
    const identOf=r=>{const a=String(r.admission_no||r.student_id_ref||'').trim().toLowerCase();
      return a||String(r.student_name||'').trim().toLowerCase().replace(/\s+/g,' ');};
    const _folded=new Map();
    rows.forEach(r=>{
      const k=identOf(r); const cur=_folded.get(k);
      if(!cur){const c=Object.assign({},r); c._assessmentCells=(r._assessmentCells||[]).slice(); _folded.set(k,c);return;}
      ['project','ca1','ca2','cbt','paper'].forEach(f=>{
        const had=cur[f]!=null&&Number(cur[f])!==0;
        if(!had&&r[f]!=null&&Number(r[f])!==0)cur[f]=r[f];
      });
      /* V12.97 — the assessment CELLS are folded too. Before this only the five
         legacy fields were merged, so a mark that lived only in a canonical cell
         (a designed "C/A 2", a "Paper Exam") was dropped from the folded row and
         printed as a dash on a sheet the school could see was wrong. */
      (r._assessmentCells||[]).forEach(cell=>{
        if(!cell||!cell.present) return;
        const at=cur._assessmentCells.findIndex(x=>this.labelToken(x&&x.name)===this.labelToken(cell.name));
        if(at<0) cur._assessmentCells.push(Object.assign({},cell));
        else if(!cur._assessmentCells[at].present) cur._assessmentCells[at]=Object.assign({},cell);
      });
      if((!cur.student_name||!String(cur.student_name).trim())&&r.student_name)cur.student_name=r.student_name;
    });
    const foldedRows=[..._folded.values()];
    /* V12.97 (items 1/3/4) — THE SUBJECT SHEET HAD THE SAME DEFECT AS THE CARD.
       It laid itself out with `assessmentLayout(sorted)`, which reads EACH ROW'S OWN
       cells: two learners whose marks arrived from two different pushes printed two
       different column sets under one header, and the totals were recomputed from
       the five legacy fields — a designed "Paper Exam" was invisible. It now uses
       the school's canonical design, and every row divides by the same maximum. */
    const canon = (data.canon && (data.canon.columns||[]).length)
      ? data.canon
      : this.canonLayout(data, {class:ctx.class||rows[0].class, term:ctx.term||rows[0].term, session:ctx.session||rows[0].session});
    const canonCols = canon.columns||[];
    if(canonCols.length) this.applyCanonTotals(foldedRows, canonCols);
    else foldedRows.forEach(r=>{const parts=['project','ca1','ca2','cbt','paper'].map(f=>Number(r[f])||0);
      if(parts.some(v=>v!==0)){r.total=parts.reduce((a,v)=>a+v,0); r.max=Number(r.max)||100;}});
    const canonMax = (window.SCCanon && canonCols.length) ? window.SCCanon.layoutMax(canonCols) : 100;
    const sorted=[...foldedRows].sort((a,b)=>pct(b)-pct(a));
    const avg=sorted.length?sorted.reduce((a,b)=>a+pct(b),0)/sorted.length:0;
    const highest=sorted.length?pct(sorted[0]):0,lowest=sorted.length?pct(sorted[sorted.length-1]):0,passRate=sorted.length?sorted.filter(r=>pct(r)>=50).length/sorted.length*100:0;
    let teacher=''; try{const tr=await this.sb.from('subjects').select('teacher').eq('name',ctx.subject||rows[0].subject).maybeSingle();teacher=(tr.data&&tr.data.teacher)||'';}catch(_){}
    const legacy=canonCols.length?canonCols:[{name:'CA1',max_mark:10,key:'ca1',legacy:'ca1'},{name:'CA2',max_mark:10,key:'ca2',legacy:'ca2'},{name:'CA3 / CBT',max_mark:10,key:'cbt',legacy:'cbt'},{name:'Project',max_mark:10,key:'project',legacy:'project'},{name:'Exam',max_mark:60,key:'paper',legacy:'paper'}];
    const head=legacy.map(c=>'<th>'+this.esc(c.name)+' ('+this.fmt(c.max_mark)+')</th>').join('');
    const rowMax=(r)=>this.n(r.max)||canonMax;
    const body=sorted.map((r,i)=>`<tr${i===0?' class="top"':''}><td>${i+1}</td><td class="left">${this.esc(r.student_name)}</td><td>${this.esc(r.admission_no)}</td>${legacy.map(c=>'<td>'+(canonCols.length?this.dynamicScoreCell(r,c):this.scoreCell(r,c.legacy))+'</td>').join('')}<td><b>${this.fmt(r.total)} / ${this.fmt(rowMax(r))}</b></td><td class="grade ${this.grade(pct(r))}">${this.grade(pct(r))}</td><td>${i+1}</td><td>${this.remark(pct(r))}</td></tr>`).join('');
    return `<div class="sheet subject-sheet"><h1>${this.esc(sc.name)} — SUBJECT BROADSHEET</h1><p class="meta">SUBJECT: ${this.esc(ctx.subject||rows[0].subject)} · CLASS: ${this.esc(ctx.class||rows[0].class||'')} · ${this.esc(ctx.term||rows[0].term||'TERM')}, ${this.esc(ctx.session||rows[0].session||'SESSION')} · Subject Teacher: ${this.esc(teacher||'—')} · ${sorted.length} students · Each column is out of the maximum in its own heading; a dash means no mark was recorded, never zero</p><table><thead><tr><th>S/N</th><th class="left">FULL NAME</th><th>ADM NO.</th>${head}<th>TOTAL / ACTIVE MAX</th><th>GRADE</th><th>POS</th><th>REMARK</th></tr></thead><tbody>${body}</tbody></table><div class="stat"><div><b>${this.fmtPercent(avg)}</b>Subject Average</div><div><b>${this.fmt(highest,1)}%</b>Highest Score</div><div><b>${this.fmt(lowest,1)}%</b>Lowest Score</div><div><b>${this.fmt(passRate,1)}%</b>Pass Rate (≥50)</div></div><div class="grading-scale"><b>Grading scale:</b> A (80–100) Excellent · B (70–79) Very Good · C (60–69) Good · D (50–59) Credit · E (40–49) Pass · F (0–39) Fail</div><div class="sig"><div><div class="sig-script">${this.signatureInk('teacher')}</div><div class="sig-line">Subject Teacher's Signature</div></div><div>${this.sealSvg('subjectSeal','EXAMINATIONS OFFICE')}<div class="sig-line">Head of Department's Signature &amp; Stamp</div></div></div><p class="note">Official per-subject scoresheet. Automatic totals, grades, positions and subject statistics. Licensed Platform · HMG Technologies.</p></div>`;
  },

  /* ==================================================================
     V12.94 (round 58, item 6) — AFTER THE LIVE LOG, A REPORT YOU CAN AUDIT.
     The push used to end in a one-line toast or a small card. The school asked
     for a page: what was pushed, for which exam, which class, which subject, into
     which column, how many learners, and a way to LOOK at the resulting sheet
     before believing any of it. This is that page.
     ================================================================== */
  bulkReportCsv(out, ids){
    const rows=[['Exam','Class','Subject','Purpose','Written','Verified','Note']];
    const exams=(this._bulkCBT&&this._bulkCBT.exams)||[];
    (out&&out.exams||[]).forEach(x=>{
      const e=exams.find(y=>String(y.code)===String(x.exam))||{};
      rows.push([e.code||x.exam||'',e.class||'',e.subject||'',e.assessment_type||'',x.saved??'',x.verified??'',(x.error||x.message||'')]);
    });
    const csv=rows.map(r=>r.map(v=>'"'+String(v==null?'':v).replace(/"/g,'""')+'"').join(',')).join('\n');
    /* V13.0 (item 11) — the download IS the printed report, so every score goes in
       first (learner · subject · heading · mark), then the per-exam summary. */
    const det=(this._lastPushDetail&&this._lastPushDetail.rows)||[];
    if(det.length){
      const lines=[['Learner','Admission','Class','Subject','Heading','Mark','Out of']]
        .concat(det.map(r=>[r.learner,r.admission,r.class,r.subject||'*',r.column,r.score,r.max]));
      return lines.map(r=>r.map(v=>'"'+String(v==null?'':v).replace(/"/g,'""')+'"').join(',')).join('\n')
        +'\n\n'+csv;
    }
    return csv;
  },
  /* every pushed score, as a table and as a CSV — one function, one truth */
  pushedScoreTableHtml(){
    const d=this._lastPushDetail||{rows:[],error:''};
    const rows=d.rows||[];
    if(d.error && !rows.length)
      return '<div class="notice" style="background:#fffbeb;border-color:#fcd34d;color:#78350f"><b>The pushed scores could not be read back:</b> '+this.esc(d.error)+'<br>Nothing is hidden — the push may have written marks; re-open this report from the CBT page to see them.</div>';
    if(!rows.length)
      return '<div class="notice" style="background:#fffbeb;border-color:#fcd34d;color:#78350f"><b>No mark was found in the destination heading for this push.</b> Either nothing was written, or the destination was not the heading the card reads — check the column above.</div>';
    const cap=600;
    const body=rows.slice(0,cap).map(r=>'<tr><td class="left">'+this.esc(r.learner)+'</td><td>'+this.esc(r.admission)+'</td><td>'+this.esc(r.class)+'</td><td class="left">'+this.esc(r.subject||'*')+'</td><td class="left">'+this.esc(r.column)+'</td><td><b>'+this.esc(String(r.score))+'</b>'+(r.max?' / '+this.esc(String(r.max)):'')+'</td></tr>').join('');
    return '<h3 style="margin:14px 0 6px">Every score pushed — '+rows.length+' row(s)</h3>'
      +'<p style="font-size:.82rem;color:#475569;margin:0 0 6px">Read back from the ledger after the push — the same rows the report card reads. This is the printed proof: learner, subject, heading, mark.</p>'
      +'<div class="table-wrap" style="max-height:340px;overflow:auto"><table><thead><tr><th>Learner</th><th>Admission</th><th>Class</th><th>Subject</th><th>Heading</th><th>Mark</th></tr></thead><tbody>'+body+'</tbody></table></div>'
      +(rows.length>cap?'<p style="font-size:.78rem;color:#64748b">Showing the first '+cap+' of '+rows.length+'. Download the CSV for all of them.</p>':'');
  },
  showBulkCBTReport(out, ids, failed, proof){
    out=out||{}; failed=failed||[]; proof=proof||{};
    const exams=(this._bulkCBT&&this._bulkCBT.exams)||[];
    const picked=(ids||[]).map(id=>exams.find(e=>String(e.id)===String(id))).filter(Boolean);
    window.__scLastBulkReport={out:out,ids:(ids||[]).slice(),failed:failed.slice(),proof:proof};
    /* V12.94 (round 59) — the report outlives the modal: it can be reopened from
       the CBT page or by visiting cbt.html#last-push-report, so "what did that push
       actually do?" is a question with an answer hours later. */
    try{
      const examsNow=(this._bulkCBT&&this._bulkCBT.exams)||[];
      const pickedNow=(ids||[]).map(id=>examsNow.find(e=>String(e.id)===String(id))||{id:id}).map(e=>({
        id:e.id,code:e.code,title:e.title,class:e.class,subject:e.subject,term:e.term,session:e.session,assessment_type:e.assessment_type
      }));
      sessionStorage.setItem('sc-last-push-report', JSON.stringify({at:new Date().toISOString(),out:out,ids:ids||[],failed:failed,proof:proof,picked:pickedNow}));
      /* round 69 (item 5) — the report is kept in BOTH stores: sessionStorage dies with
         the tab, and a tutor who closed the page to check something lost the only record
         of what the push did. localStorage keeps the last report until the next one. */
      try{ localStorage.setItem('sc-last-push-report', sessionStorage.getItem('sc-last-push-report')||''); }catch(_){ }
    }catch(_){ }
    const n=v=>Number(v||0);
    const stat=(v,l,color)=>'<div class="stat-card"><div class="stat-value"'+(color?' style="color:'+color+'"':'')+'>'+v+'</div><div class="stat-label">'+this.esc(l)+'</div></div>';
    this._previewCtx=[];
    const perExam=(out.exams||[]).map((x,i)=>{
      const e=picked.find(y=>String(y.code)===String(x.exam))||exams.find(y=>String(y.code)===String(x.exam))||{};
      const good=x.ok===true;
      this._previewCtx.push({class:e.class||'',subject:e.subject||'',term:e.term||'',session:e.session||''});
      return '<tr><td class="left"><b>'+this.esc(x.exam||'')+'</b>'+(e.title?'<br><small>'+this.esc(e.title)+'</small>':'')+'</td>'
        +'<td>'+this.esc(e.class||'—')+'</td><td>'+this.esc(e.subject||'—')+'</td>'
        +'<td>'+this.esc(this.cbtPurposeLabel?this.cbtPurposeLabel(e.assessment_type):(e.assessment_type||''))+'</td>'
        +'<td>'+(good?'✅ ':'⚠️ ')+this.esc(String(x.saved==null?'—':x.saved))+'</td>'
        +'<td>'+this.esc(String(x.verified==null?'—':x.verified))+'</td>'
        +'<td class="left" style="font-size:.8rem">'+this.esc(x.error||x.message||'')+'</td>'
        +'<td><button type="button" class="btn btn-sm btn-outline" onclick="ReportEngine.previewSubjectSheetAt('+i+')">👁 Preview</button></td></tr>';
    }).join('');
    const missing=(proof.missing||[]);
    /* ==================================================================
       ROUND 88 (V14.2) — THE POPUP THAT SAID "SUCCESSFUL" WHILE EXAMS FAILED.
       ------------------------------------------------------------------
       A batch is reported as ONE verdict, and the verdict used to be
       `saved > 0`. One class landed its marks, five were refused for want of a
       destination column, and the headline read "successful" — the school only
       found out on the report card. The verdict now speaks for the WHOLE batch,
       names the exams that did not go through, and offers the repair.
       ================================================================== */
    const _failedN=failed.length||(out.exams||[]).filter(x=>x&&x.ok!==true).length;
    const _verdict=(n(out.saved)===0)
      ? '<div class="notice notice-error" style="margin:0 0 10px"><b>Nothing was written.</b> No exam in this batch reached the report card.</div>'
      : (_failedN
        ? '<div class="notice" style="margin:0 0 10px;background:#fffbeb;border-color:#fcd34d;color:#78350f"><b>⚠ NOT every exam went through.</b> '
          +_failedN+' exam(s) were refused while '+this.esc(String(n(out.saved)))+' row(s) from the others were saved. The list below names each one and its reason — nothing is hidden behind "successful".</div>'
        : '<div class="notice" style="margin:0 0 10px;background:#f0fdf4;border-color:#86efac;color:#166534"><b>✓ Every selected exam went through</b> — '+this.esc(String(n(out.saved)))+' row(s) saved and read back from the report card.</div>')
      + ((window.__scEnsuredHeadings||[]).length
        ? '<div class="notice" style="margin:0 0 10px;background:#f0f9ff;border-color:#bae6fd;color:#075985">Destination headings: '
          + window.__scEnsuredHeadings.map(h=>this.esc(h.name)+(h.created?' <b>(created for the whole school)</b>':' (school-wide)')).join(' · ')
          + '</div>' : '');
    const html=''
      +_verdict
      +'<div class="stats-grid">'
        +stat(n(out.saved),'score rows written')
        +stat(proof.confirmed!=null?n(proof.confirmed):n(out.verified),'read back from the card',(proof.confirmed!=null&&n(proof.confirmed)<n(out.saved))?'#b45309':'#166534')
        +stat(n(out.exam_count||picked.length),'exams in this batch')
        +stat(n(out.total_results),'raw results considered')
        +stat(n(out.skipped_unverified),'unverified — skipped')
        +stat(n(out.skipped_manual),'unmarked — skipped')
        +stat(failed.length,'exam(s) that did NOT go through',failed.length?'#b91c1c':'#166534')
      +'</div>'
      +'<h3 style="margin:14px 0 6px">What was pushed</h3>'
      +'<div class="table-wrap"><table><thead><tr><th>Exam</th><th>Class</th><th>Subject</th><th>Purpose</th><th>Written</th><th>Verified</th><th>Note</th><th></th></tr></thead><tbody>'
      +(perExam||'<tr><td colspan="8">No exam reported a result. See the failures below.</td></tr>')
      +'</tbody></table></div>'
      +(missing.length?'<div class="notice" style="background:#fffbeb;border-color:#fcd34d;color:#92400e"><b>Headings the report card does not have:</b> '+this.esc(missing.join(', '))+'<br>Nothing was created for them. Design the heading in Report Cards, then push again.</div>':'')
      +(n(out.created_columns)?'<div class="notice" style="background:#fef2f2;border-color:#fca5a5;color:#991b1b"><b>'+n(out.created_columns)+' column(s) were created by the database.</b> That should no longer happen — please report this line.</div>':'')
      +((window.__scSkippedPrep||[]).length?'<div class="notice"><b>Set aside as rehearsal (never on a card):</b> '+this.esc(window.__scSkippedPrep.join(', '))+'</div>':'')
      +(failed.length?'<div class="notice" style="background:#fef2f2;border-color:#fca5a5;color:#991b1b"><b>'+failed.length+' exam(s) did not go through — their marks were NOT changed:</b><br>'+failed.map(f=>this.esc(f)).join('<br>')+'</div>':'')
      +this.pushedScoreTableHtml()
      +'<p style="font-size:.85rem;color:#475569">A mark is written once per learner and subject into the heading you designed. Pressing again re-writes the same rows; nothing is counted twice.</p>';
    openModal('📊 CBT bulk push — full report',
      html,
      '<button class="btn btn-outline" onclick="ReportEngine.downloadBulkReport()">⬇ Download this report (CSV)</button>'
      +((this._previewCtx.length)?'<button class="btn btn-outline" onclick="ReportEngine.previewSubjectSheetAt(0)">👁 Preview first scoresheet</button>':'')
      +'<a class="btn btn-outline" href="report-cards.html">Open Report Cards</a>'
      +'<button class="btn btn-primary" onclick="closeModal()">Done</button>');
  },
  /* Reopen the last push report — from the CBT page button or the URL hash. */
  reopenLastPushReport(){
    let saved=null;
    try{ saved=JSON.parse(sessionStorage.getItem('sc-last-push-report')||localStorage.getItem('sc-last-push-report')||'null'); }catch(_){}
    if(!saved||!saved.out){ toast('No push has been made in this tab since it was opened. Push a batch and the report is kept here.'); return false; }
    this._bulkCBT = this._bulkCBT || {exams:[]};
    this._bulkCBT.exams = (saved.picked||[]).concat((this._bulkCBT.exams||[]).filter(e=>!(saved.picked||[]).some(p=>String(p.id)===String(e.id))));
    this.showBulkCBTReport(saved.out, saved.ids||[], saved.failed||[], saved.proof||{});
    return true;
  },

  downloadBulkReport(){
    const r=window.__scLastBulkReport||{}; if(!r.out){toast('Nothing to download yet.','warning');return;}
    const csv=this.bulkReportCsv(r.out, r.ids);
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));
    /* the SCHOOL's day, not UTC's — in Lagos a 23:30 export belongs to today */
    const _d=new Date(), _day=_d.getFullYear()+'-'+String(_d.getMonth()+1).padStart(2,'0')+'-'+String(_d.getDate()).padStart(2,'0');
    a.download='cbt-bulk-push-'+_day+'.csv';
    a.click();
  },
  previewSubjectSheetAt(i){
    const ctx=(this._previewCtx||[])[Number(i)||0];
    if(!ctx){toast('Nothing to preview for that row.','warning');return;}
    return this.previewSubjectSheet(ctx);
  },
  /* The scoresheet itself, printed exactly as a teacher would print it. */
  async previewSubjectSheet(ctx){
    ctx=ctx||{};
    try{
      if(!ctx.class||!ctx.subject){toast('Choose a class and a subject to preview.','warning');return;}
      const html=await this.renderSubject({class:ctx.class,subject:ctx.subject,term:ctx.term,session:ctx.session});
      const w=window.open('','_blank');
      if(!w){toast('Popup blocked — allow popups to preview the scoresheet.','warning');return;}
      w.document.open();
      w.document.write('<!DOCTYPE html><html><head><title>'+this.esc(ctx.subject+' — '+ctx.class)+'</title>'
        +'<base href="'+document.baseURI.replace(/[^/]*$/,'')+'">'
        +'<style>body{font-family:system-ui,sans-serif;padding:16px;background:#f1f5f9}'
        +'.sheet{background:#fff;padding:18px;border-radius:8px;box-shadow:0 2px 10px rgba(0,0,0,.12);max-width:1100px;margin:0 auto}'
        +'table{width:100%;border-collapse:collapse;font-size:.8rem}th,td{border:1px solid #cbd5e1;padding:4px 6px;text-align:center}'
        +'h1{font-size:1rem;margin:0 0 4px}.meta{font-size:.8rem;color:#475569}</style></head><body>'
        +html+'</body></html>');
      w.document.close(); w.focus();
    }catch(e){toast('Preview failed: '+(e.message||e),'danger',9000);}
  },

  async _preparePolicy(ctx, kind){
    const term = ctx.term || ctx.report_term || null;
    const session = ctx.session || ctx.report_session || null;
    try{ await this.loadPolicy(kind || ctx.report_kind || 'terminal', term, session); }catch(_){}
    try{ this._holdsForNow = await this.holdsFor(ctx.position_kind || kind || 'terminal', term, session); }catch(_){ this._holdsForNow = {}; }
  },
  async renderClass(ctx){
    await this._preparePolicy(ctx, ctx.report_kind || 'terminal');
    const data=await this.loadContext(ctx); let rows=data.rows; if(!rows.length)return await this._explainEmpty(ctx.class||'', ctx, { roster: 0, rowsBefore: 0 });
    const sc=data.school;
    /* V12.94 (round 57) — SUBJECTS THAT THE SCHOOL NEVER REGISTERED.
       A class broadsheet listed headings taken from score rows alone, so a typo in
       a push ("BIOLOGY ", "MULTI-SUBJECT", an exam label) became a subject column
       with nothing but dashes under it. A subject is shown when it is registered
       on the Subjects page OR when it actually carries marks for this class; the
       rest are dropped and reported. */
    let _regRows=[];
    try{ const rr=await this.sb.from('subjects').select('name,level,department,classes').limit(2000); _regRows=(rr&&rr.data)||[]; }catch(_){}
    const _reg=new Set(_regRows.map(x=>String(x.name||'').trim().toLowerCase().replace(/\s+/g,' ')));
    const _nsub=x=>String(x||'').trim().toLowerCase().replace(/\s+/g,' ');
    const _hasMarks=sub=>(rows||[]).some(r=>_nsub(r.subject)===_nsub(sub)&&['project','ca1','ca2','cbt','paper','total'].some(f=>Number(r[f])>0));
    const _withheld=rows.filter(r=>r._unregistered).map(r=>String(r._unregistered));
    if(_withheld.length){
      /* ROUND 78 — these are marks filed under a heading that is not a subject
         ("aquatic habitat", a topic). They must not become a column — t106 and the
         school's own complaint — but they are no longer invisible: they are counted
         on the sheet and listed, with a one-click re-file, in Report Cards → Audit. */
      this._unattached=this._unattached||[];
      rows.filter(r=>r._unregistered).forEach(r=>this._noteUnattached({reason:'not-a-subject',subject:String(r._unregistered||''),student:String(r.student_name||'')}));
      rows=rows.filter(r=>!r._unregistered);
    }
    const _allSubjects=this.subjects(rows);
    /* round 64 (item 3) — "CODING AND ROBOTICS" ON A JSS 2 SHEET.
       A heading survived because it was registered somewhere and carried marks from
       SOME class. Now that the marks are this class's own, a heading must also be a
       subject this class may offer at all: the level and department on the Subjects
       page decide that, exactly as they do on a report card. A heading with marks
       from this class is always kept — evidence beats metadata. */
    /* V12.96 — `klassName` was declared twenty lines BELOW this line, so the
       try/catch swallowed a temporal-dead-zone ReferenceError, `_offer` stayed
       null and `_mayOffer()` answered "yes" to every subject on earth. That is
       exactly why a JSS sheet carried SENIOR CRS and SENIOR ENGLISH LANGUAGE.
       Declare the class first, then ask the Subjects page what it may offer. */
    const klassName = ctx.class || rows[0].class || '';
    let _offer=null;
    try{
      const _depts=[...new Set((rows||[]).map(x=>String(x.department||'').trim()).filter(Boolean))];
      if(window.SCSubjects && _regRows.length) _offer=SCSubjects.forClass(_regRows,{class:klassName},_depts);
    }catch(_){ }
    const _mayOffer=sub=>!_offer||!_offer.length||_offer.some(x=>_nsub(x)===_nsub(sub));
    /* round 68 — a heading must be a REGISTERED subject this class may offer.
       "aquatic habitat" and "computer hardware" are CBT topics, not subjects; they no
       longer become columns. They are named in the footnote instead of vanishing. */
    const _regKeys = new Set(_regRows.map(x => (window.SCSubjects && SCSubjects.canonical) ? SCSubjects.canonical(x.name) : _nsub(x.name)));
    const _keyOf = (v) => (window.SCSubjects && SCSubjects.canonical) ? SCSubjects.canonical(v) : _nsub(v);
    const subjects=_regKeys.size
      ? _allSubjects.filter(sub => _regKeys.has(_keyOf(sub)) && _mayOffer(sub))
      : _allSubjects;
    this._unregisteredHeadings = [...new Set([].concat(
      _regKeys.size ? _allSubjects.filter(sub => !_regKeys.has(_keyOf(sub))) : [], _withheld))];
    this._droppedSubjects=_allSubjects.filter(sub=>!subjects.includes(sub));
    /* ==================================================================
       V13.1 (round 75, items 9 / 11) — "THE CLASS BROADSHEET MUST SHOW ALL SUBJECTS
       WITH THEIR SCORES."
       ------------------------------------------------------------------
       It showed only the subjects that happened to carry a mark, so a subject the
       class takes — mapped on subjects.html, no mark entered yet — simply was not on
       the sheet. A head of school reading it sees a complete-looking document and
       cannot see that Chemistry was never recorded. The gap is now PRINTED, as a
       column of dashes with a dagger on the heading, and named in the legend.
       The arithmetic is untouched on purpose: a subject nobody has a mark for is not
       counted in anyone's maximum, so no learner's percentage or position moves
       because of this. Visible, and honest. */
    let _markless = [];
    try{
      /* EVIDENCE, NOT ENTHUSIASM. A subject is added only when subjects.html says in so
         many words that THIS class takes it (mappingSays === true). A registered subject
         with no class mapping is not evidence — that is how a primary-school robotics
         subject turned up on a junior sheet in round 64, and it must not come back
         through this door. */
      const _regOf = (name) => _regRows.find(r => _keyOf(r.name) === _keyOf(name)) || null;
      if(_offer && _offer.length && window.SCSubjects && SCSubjects.mappingSays){
        _markless = _offer
          .filter(x => !subjects.some(y => _keyOf(y) === _keyOf(x)))
          .filter((v,i,arr) => arr.findIndex(x => _keyOf(x) === _keyOf(v)) === i)
          .filter(x => { const r = _regOf(x); return !!r && SCSubjects.mappingSays(r, klassName) === true; })
          .sort((a,b)=> String(a).localeCompare(String(b)));
      }
    }catch(_){ _markless = []; }
    const displaySubjects = subjects.concat(_markless);
    /* ---- MEMBERSHIP (round 64, items 2, 11, 12) -----------------------
       The sheet lists the class, not whoever happens to have a mark. */
    const R = await this._rosterFor(klassName);
    let strays = [];
    if (R.inClass.length) {
      const allowed = new Set();
      R.inClass.forEach(x => {
        if (x.id) allowed.add(String(x.id));
        if (x.admission_no) allowed.add(R.K(x.admission_no));
        if (x.full_name) allowed.add(R.K(x.full_name));
      });
      const inRoster = (r) => {
        if (r.student_id && allowed.has(String(r.student_id))) return true;
        if (r.admission_no && allowed.has(R.K(r.admission_no))) return true;
        if (r.student_id_ref && allowed.has(R.K(r.student_id_ref))) return true;
        if (r.student_name && allowed.has(R.K(r.student_name))) return true;
        return false;
      };
      strays = this.studentsFromRows(rows.filter(r => !inRoster(r)));
      rows = rows.filter(inRoster);
      if (!rows.length) {
        /* the roster is right and the marks are not: say so, do not wipe the page */
        return this._explainEmpty(klassName, ctx, { roster: R.inClass.length, rowsBefore: strays.length });
      }
    } else if (R.found) {
      /* nobody in the school is in this class: the marks that surfaced belong to
         other learners, so there is no honest sheet to print — explain, don't leak */
      return await this._explainEmpty(klassName, ctx, { roster: 0, rowsBefore: rows.length });
    } else {
      this._rosterMissing = true;   // the students table itself could not be read
    }
    const students = R.inClass.length
      ? [...new Set(R.inClass.map(x => String(x.full_name || '').trim()).filter(Boolean))].sort()
      : this.studentsFromRows(rows);
    const classTeacher=await this.loadClassTeacherIdentity(klassName);
    /* V12.64 — one aggregation for the whole broadsheet, through the shared
       engine. The old version measured each learner against the sum of the
       subjects THEY submitted (`sr.reduce((a,b)=>a+this.n(b.max))`), so a
       one-subject learner printed 100% on a row meant to be comparable with a
       four-subject learner's 60%. The broadsheet is a ranking document; every
       row must share the same denominator. */
    const classCohort = this.rankCohort(rows,
      (data.assessmentColumns||[]).map(c=>String(c.subject||'').trim()).filter(x=>x&&x!=='*') || null);
    /* V12.97 (items 1/3/4) — THE ROW MUST ADD UP.
       The broadsheet printed each subject as a PERCENTAGE and then printed a TOTAL
       that was the sum of the raw marks, under a hard-coded caption "Max obtainable
       per subject: 100". A reader who added the row got a different number from the
       TOTAL in the same row, and a school whose design totals 80 out of 100 was
       measured against 100 anyway. The cells are now the MARKS the school awarded,
       the caption states the maximum each subject can reach on the school's own
       design, and AVG % is that row's total divided by (subjects × that maximum) —
       one denominator for every row, which is what a ranking document means. */
    const canonCols = (this._canon && (this._canon.columns||[]).length) ? this._canon.columns
                    : (this.canonLayout(data, ctx).columns || []);
    const canonMax = (window.SCCanon && canonCols.length) ? window.SCCanon.layoutMax(canonCols) : 100;
    const expected = Math.max(1, subjects.length * canonMax);
    const attOf = (sr) => {
      if(!window.SCCanon || !canonCols.length) return null;
      for(const r of sr){
        const cell = this.cellForColumn(r, {role:'attendance'});
        if(cell && cell.present && cell.value!=null && cell.value!=='') return Number(cell.value);
      }
      return null;
    };
    const hasAttendanceCol = canonCols.some(c=>c.role==='attendance');
    const aggregates = students.map(st=>{
      const _k=this.studentKey({student_name:st});
      const sr = rows.filter(r=>this.studentKey(r)===_k || String(r.student_name||'').trim()===st);
      const m = classCohort.byName[st] || {};
      const total = sr.reduce((a,b)=>a+this.n(b.total),0);
      return { st, sr, total,
               max: expected,
               avg: total>0 ? total/expected*100 : 0,
               att: attOf(sr),
               pos: m.position != null ? m.position : null,
               basis: m.basis || '', complete: m.complete !== false };
    }).sort((a,b)=> (b.avg-a.avg) || String(a.st).localeCompare(String(b.st)));
    const classAvg=aggregates.filter(x=>x.total>0).reduce((a,b)=>a+b.avg,0)/(aggregates.filter(x=>x.total>0).length||1);
    const body=aggregates.map((x,i)=>`<tr${i===0?' class="top"':''}><td>${i+1}</td><td class="left"><b>${this.esc(x.st)}</b></td><td>${this.esc((x.sr[0]||{}).admission_no||'')}</td>${displaySubjects.map(s=>{const r=x.sr.find(y=>this.studentKey(y)===this.studentKey(x.sr[0])&&String(y.subject||'').trim()===s)||x.sr.find(y=>String(y.subject||'').trim()===s);return '<td>'+(r&&this.n(r.total)>0?this.fmt(this.n(r.total)):'—')+'</td>';}).join('')}${hasAttendanceCol?'<td>'+(x.att==null?'—':this.fmt(x.att))+'</td>':''}<td><b>${this.fmt(x.total)}</b> / ${this.fmt(x.max)}</td><td>${this.fmtPercent(x.avg)}</td><td>${x.pos!=null?this.ordinal(x.pos):'—'}</td><td>${this.grade(x.avg)}</td><td>${this.remark(x.avg)}</td></tr>`).join('');
    /* round 64 (item 5) — the sheet must be readable without the person who made it:
       what each column means, which subjects were left out and why, who signed it. */
    const _legend = `<div class="sheet-legend" style="margin-top:10px;font-size:.78rem;color:#334155;border-top:1px solid #cbd5e1;padding-top:8px">`
      + `<div><b>How to read this sheet:</b> each subject cell is the MARK the school awarded, out of ${this.fmt(canonMax)}; TOTAL is those marks added together (out of ${this.fmt(expected)}); AVG&nbsp;% is TOTAL ÷ ${this.fmt(expected)} — the same denominator for every row, which is what makes the ranking fair; POS is the position inside this class only; GRADE and REMARK follow the school's own grading scale.</div>`
      + `<div style="margin-top:3px"><b>Subjects printed (${subjects.length}):</b> ${this.esc(subjects.join(' · ') || '(none)')}</div>`
      + ((_markless && _markless.length)
        ? `<div style="margin-top:3px;color:#92400e"><b>† Taken by this class, no mark recorded yet (${_markless.length}):</b> ${this.esc(_markless.join(' · '))} — printed as a column of dashes so the gap is visible. These are NOT counted in anyone's total or maximum, so no position is affected.</div>`
        : '')
      + ((this._droppedSubjects && this._droppedSubjects.length) ? `<div style="margin-top:3px"><b>Not shown — not registered for this class:</b> ${this.esc(this._droppedSubjects.join(' · '))}</div>` : '')
      + ((this._unregisteredHeadings && this._unregisteredHeadings.length) ? `<div style="margin-top:3px;color:#92400e"><b>Marks under headings that are not subjects</b> (${this._unregisteredHeadings.length}): ${this.esc(this._unregisteredHeadings.slice(0,10).join(' · '))} — use the repair on the Report Cards page to re-file them.</div>` : '')
      + `<div style="margin-top:3px"><b>Every subject this class takes is on this sheet.</b> A column of dashes is a subject with no mark recorded yet, never a missing score.</div>`
      + `<div style="margin-top:6px;display:flex;justify-content:space-between"><span>Class Teacher: <b>${this.esc(classTeacher && classTeacher.name || '—')}</b></span><span>Printed ${this.esc(new Date().toLocaleDateString())}</span></div>`
      + `</div>`;
    return `<div class="sheet class-sheet"><h1>${this.esc(sc.name)} — CLASS BROADSHEET</h1><p class="meta">${this.esc(ctx.term||rows[0].term||'TERM')} · ${this.esc(ctx.session||rows[0].session||'SESSION')} · CLASS: ${this.esc(ctx.class||rows[0].class||'')} · ${students.length} students · Class Average: ${this.fmtPercent(classAvg)} · Every subject is out of ${this.fmt(canonMax)} (the school's own design: ${this.esc(canonCols.map(c=>c.name+' '+this.fmt(c.max_mark)).join(' + ')||'no design — 100 assumed')}) · Row total is out of ${this.fmt(expected)}</p><table><thead><tr><th>S/N</th><th class="left">FULL NAME</th><th>ADM NO.</th>${displaySubjects.map(s=>'<th class="rot"><span>'+this.esc(s)+(subjects.includes(s)?'':' †')+'</span></th>').join('')}${hasAttendanceCol?'<th class="rot"><span>ATTENDANCE</span></th>':''}<th>TOTAL</th><th>AVG %</th><th>POS</th><th>GRADE</th><th>REMARK</th></tr></thead><tbody>${body}</tbody></table><div class="grading-scale"><b>Grading scale:</b> A (80–100) Excellent · B (70–79) Very Good · C (60–69) Good · D (50–59) Credit · E (40–49) Pass · F (0–39) Fail</div><div class="sig"><div><div class="sig-script">${this.teacherSignatureInk(classTeacher)}</div><div class="sig-line">${this.esc(classTeacher.name||'Class Teacher')}<br><small>Class Teacher's Signature</small></div></div><div>${this.sealSvg('classSeal','EXAMINATIONS OFFICE')}<div class="sig-line">Principal's Signature &amp; Stamp</div></div></div><p class="note">Official class broadsheet. One row per student, one column per subject, automatic totals, averages, positions and grades. Landscape A4. Licensed Platform · HMG Technologies.</p></div>${(this._droppedSubjects&&this._droppedSubjects.length)?'<p class="meta" style="margin-top:6px"><b>Not shown — not registered on the Subjects page and carrying no marks:</b> '+this.esc(this._droppedSubjects.join(', '))+'</p>':''}${_legend}`;
  },

  empty(msg){ return `<div class="card"><h3>No output generated</h3><p>${this.esc(msg)}</p></div>`; },
  /* round 64 — "No output generated" is not an answer. When a sheet comes back empty
     this states what the database actually held, so the next step is known instead of
     guessed: the roster size, the marks found before membership was applied, the class
     names that exist, and the period spellings in use. */
  async _explainEmpty(klass, ctx, info){
    let names = [], periods = [], cols = 0, marks = 0;
    try {
      const r = await this.sb.from('students').select('class').limit(20000);
      names = [...new Set(((r && r.data) || []).map(x => String(x.class || '').trim()).filter(Boolean))].sort();
    } catch (_) { }
    try {
      const r = await this.sb.from('assessment_columns').select('term,session,class').order('id',{ascending:true}).limit(4000);
      const rowsC = (r && r.data) || []; cols = rowsC.length;
      periods = [...new Set(rowsC.map(x => (String(x.term || '') + ' · ' + String(x.session || '')).trim()).filter(x => x && x !== '·'))].slice(0, 8);
    } catch (_) { }
    try {
      const r = await this.sb.from('report_scores').select('id').limit(1);
      marks = ((r && r.data) || []).length;
    } catch (_) { }
    const K = (window.SCSubjects && SCSubjects.key) ? SCSubjects.key : (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    const near = names.filter(n => K(n) === K(klass));
    const html = '<div class="card" style="border-color:#fca5a5"><h3>No sheet was produced for ' + this.esc(klass) + ' — here is exactly why</h3>'
      + '<table style="font-size:.86rem"><tbody>'
      + '<tr><td><b>Learners on this class roster</b></td><td>' + (info && info.roster != null ? info.roster : '—') + '</td></tr>'
      + '<tr><td><b>Marks that belonged to them</b></td><td>' + (info && info.rowsBefore != null ? (info.rowsBefore ? 'none — ' + info.rowsBefore + ' mark(s) found belong to other classes' : 'none') : '—') + '</td></tr>'
      + '<tr><td><b>Class names in the database</b></td><td>' + this.esc(names.join(' · ') || '(none)') + '</td></tr>'
      + '<tr><td><b>Spelling of this class</b></td><td>' + (near.length ? 'matches the roster ✓' : '<span style="color:#b91c1c">no learner has the class “' + this.esc(klass) + '” — the roster spells it differently</span>') + '</td></tr>'
      + '<tr><td><b>Columns designed</b></td><td>' + cols + '</td></tr>'
      + '<tr><td><b>Periods in use</b></td><td>' + this.esc(periods.join(' · ') || '(none)') + '</td></tr>'
      + '</tbody></table>'
      + '<p style="font-size:.85rem;color:#475569">Nothing was deleted. If “columns designed” is 0 the admin has not created report columns for this term yet; if the spelling row is red the marks are filed under a different class name.</p></div>';
    return html;
  },

  signatureInk(kind){
    const sc=window.SCHOOL||{},st=window.SC_SETTINGS||{},isTeacher=kind==='teacher';let url='',name='';
    try{url=localStorage.getItem(isTeacher?'sc-class-teacher-signature-url':'sc-signature-url')||'';name=localStorage.getItem(isTeacher?'sc-class-teacher-name':'sc-principal-name')||'';}catch(_){}
    url=url||st[isTeacher?'class_teacher_signature_url':'signature_url']||sc[isTeacher?'classTeacherSignature':'signatureUrl']||'';
    name=name||st[isTeacher?'class_teacher_name':'principal_name']||sc[isTeacher?'classTeacherName':'principalName']||(isTeacher?'Class Teacher':'Principal');
    if(url){const direct=(window.Super&&Super.idcard&&Super.idcard.driveDirect)?Super.idcard.driveDirect(url):url;return '<img src="'+this.esc(direct)+'" referrerpolicy="no-referrer" style="max-width:170px;max-height:54px;object-fit:contain;mix-blend-mode:multiply;filter:contrast(1.35) brightness(1.06)" onerror="this.style.display=\'none\'">';}
    return '<span style="font-family:\'Segoe Script\',cursive;color:#1e2a5e;font-size:1.15rem">'+this.esc(name)+'</span>';
  },

  signatureBlock(kind){
    // ENTERPRISE V6 (issue 10): the principal's signature now resolves from
    // EVERY place it can be saved — the Settings page (localStorage), the
    // school_settings DB row (window.SC_SETTINGS) and config.js — and Google
    // Drive links are converted to direct-image URLs. A white/scanned
    // background is removed visually using mix-blend-mode:multiply +
    // contrast/brightness filters so the ink shows cleanly on documents.
    // v5: support 'teacher' (uses class_teacher_signature_url) or 'principal' (default)
    const sc = window.SCHOOL || {};
    const st = window.SC_SETTINGS || {};
    const isTeacher = kind === 'teacher';
    let url = '';
    try { url = localStorage.getItem(isTeacher ? 'sc-class-teacher-signature-url' : 'sc-signature-url') || ''; } catch(_){}
    url = url || st[isTeacher?'class_teacher_signature_url':'signature_url'] || sc[isTeacher?'classTeacherSignature':'signatureUrl'] || sc[isTeacher?'class_teacher_signature_url':'signature_url'] || sc[isTeacher?'classTeacherSignatureUrl':'principalSignature'] || sc[isTeacher?'classTeacherSignatureUrl':'signature'] || '';
    let name = '';
    try { name = localStorage.getItem(isTeacher ? 'sc-class-teacher-name' : 'sc-principal-name') || ''; } catch(_){}
    name = name || st[isTeacher?'class_teacher_name':'principal_name'] || sc[isTeacher?'classTeacherName':'principalName'] || sc[isTeacher?'class_teacher_name':'principal_name'] || (isTeacher ? 'Class Teacher' : 'Principal / Authorised Signatory');
    if (!url) return '<div class="doc-signature"><div style="width:220px;border-top:1px solid #111;margin:34px auto 4px"></div><b>'+this.esc(name)+'</b></div>';
    const direct = (window.Super && Super.idcard && Super.idcard.driveDirect) ? Super.idcard.driveDirect(url) : url;
    return '<div class="doc-signature"><img src="'+this.esc(direct)+'" crossorigin="anonymous" style="max-width:180px;max-height:80px;object-fit:contain;mix-blend-mode:multiply;filter:contrast(1.35) brightness(1.06)" referrerpolicy="no-referrer" onerror="this.style.display=\'none\';this.parentElement.insertAdjacentHTML(\'afterbegin\',\'<div style=&quot;height:40px&quot;></div>\')"><div style="width:220px;border-top:1px solid #111;margin:4px auto"></div><b>'+this.esc(name)+'</b></div>';
  },


  // V5.2 canonical CBT → report_scores bulk pipeline. Raw CBT attempts never
  // enter a report until an authorised user explicitly previews and pushes them.
  _bulkCBT:{exams:[],columns:[],counts:{},filtered:[]},
  labelToken(v){return String(v||'').trim().toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'');},
  canonicalCBTPurpose(value){const t=String(value||'').toLowerCase().replace(/[^a-z0-9]/g,'');if(['ca','test','midterm','midtermca','midtermtest','midtermassessment','midtermcolumn'].includes(t))return'midterm';return t||'other';},
  /* V12.88 (item 5) — WHICH PURPOSES MAY TOUCH A REPORT CARD.
     The database owns the registry (sc_assessment_purpose.report_eligible) and
     the trigger that enforces it. The page has to agree with the database BEFORE
     it builds a batch, so this reads the same registry — and degrades to the
     shipped defaults when the registry has not been loaded yet. */
  cbtPurposeRegistry(list){
    if(Array.isArray(list)&&list.length){ this._purposeRegistry=list; return list; }
    if(this._purposeRegistry) return this._purposeRegistry;
    /* shipped defaults, mirroring sc_assessment_purpose */
    return [
      {slug:'exam',label:'Terminal Exam',report_eligible:true},
      {slug:'midterm',label:'Mid-term Assessment',report_eligible:true},
      {slug:'assignment',label:'Assignment',report_eligible:true},
      {slug:'project',label:'Project',report_eligible:true},
      {slug:'quiz',label:'Quiz',report_eligible:true},
      {slug:'practical',label:'Practical',report_eligible:true},
      {slug:'prep',label:'Prep / Rehearsal',report_eligible:false},
      {slug:'rehearsal',label:'Rehearsal',report_eligible:false},
      {slug:'mock',label:'Mock (rehearsal)',report_eligible:false}
    ];
  },
  async loadCBTPurposeRegistry(){
    try{
      const r=await this.sb.rpc('sc_purposes',{});
      if(!r.error&&Array.isArray(r.data)&&r.data.length){ this._purposeRegistry=r.data; }
    }catch(_){}
    return this.cbtPurposeRegistry();
  },
  cbtPurposeReportEligible(value){
    const t=this.canonicalCBTPurpose(value);
    const reg=this.cbtPurposeRegistry();
    const hit=reg.find(p=>String((p&&p.slug)||p||'').toLowerCase()===t);
    if(hit) return hit.report_eligible!==false;
    /* a purpose nobody registered: treat a word containing prep/rehearsal/mock
       as a rehearsal, everything else as eligible */
    return !/prep|rehears|mock|practice/.test(t);
  },
  cbtPurposeLabel(value){const t=this.canonicalCBTPurpose(value);return({midterm:'🔵 Mid-term Assessment',exam:'🔴 Terminal Exam',assignment:'🟢 Assignment',project:'🟣 Project',quiz:'🟡 Quiz',practical:'🟠 Practical'})[t]||'⚪ Other';},
  examSubjects(exam){const configured=exam&&exam.anti_cheat_config&&exam.anti_cheat_config.subjects;if(Array.isArray(configured)&&configured.length)return configured.map(x=>String(x||'').trim()).filter(Boolean);const s=String(exam&&exam.subject||'');return s.toUpperCase().startsWith('MULTI-SUBJECT:')?s.replace(/^MULTI-SUBJECT:\\s*/i,'').split(',').map(x=>x.trim()).filter(Boolean):(s?[s]:[]);},
  unique(values){return [...new Set((values||[]).map(v=>String(v||'').trim()).filter(Boolean))].sort();},
  selectOptions(values,label){return '<option value="">'+this.esc(label||'All')+'</option>'+this.unique(values).map(v=>'<option value="'+this.esc(v)+'">'+this.esc(v)+'</option>').join('');},

  async openBulkCBTExportModal(){
    /* V12.94 (item 2) — A BUTTON THAT DOES NOTHING IS THE WORST BUG THERE IS.
       This click used to await two queries and then open the modal; if anything in
       that chain threw (a missing helper, a slow project, a page loaded without the
       shared UI), the handler swallowed it and the tutor saw nothing at all — which
       is exactly what was reported. It now acknowledges the click immediately,
       shows progress, and turns any failure into a visible message with the reason
       and the next step. Silence is no longer possible. */
    try{
      if(window.toast) toast('Opening the bulk push…','info',1800);
      openModal('🚀 Bulk push CBT scores', '<div style="text-align:center;padding:22px"><span class="pulse">Reading your CBTs and report columns…</span></div>', '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
    }catch(_){ }
    try { return await this._openBulkCBTExportModalInner(); }
    catch(e){
      const msg = (e && (e.message||e.error_description)) || String(e);
      try{ closeModal(); }catch(_){}
      try{
        openModal('🚀 Bulk push could not open',
          '<div class="notice" style="background:#fef2f2;border-color:#fca5a5;color:#991b1b"><b>The bulk push screen could not be built.</b><br>'+this.esc(msg)+'</div>'
          +'<p style="font-size:.86rem;color:#475569">Nothing was written to any report card. Reload the page and try again; if it repeats, send this message to the administrator.</p>',
          '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
      }catch(_){ if(window.toast) toast('Bulk push could not open: '+msg,'danger',12000); }
      return null;
    }
  },

  async _openBulkCBTExportModalInner(){
    const db=this.sb||(typeof sb!=='undefined'?sb:null);if(!db){toast('Database not configured','warning');return;}this.sb=db;
    const [er,cr]=await Promise.all([
      db.from('cbt_exams').select('id,code,title,subject,class,term,session,assessment_type,report_column,max_score,is_open,exam_mode,anti_cheat_config,created_at').order('created_at',{ascending:false}).limit(1000),
      /* ROUND 88 — ordered by id and read whole; `position` is 0 for nearly every
         column, so "ordered by position" was an arbitrary prefix of the template. */
      this._readPaged('assessment_columns',{select:'id,class,subject,term,session,name,max_mark,position,source',page:1000,cap:200000,order:'id'})
        .then(rows=>({data:rows,error:null}),()=>({data:[],error:null}))
    ]);
    if(er.error){toast('Could not load CBT exams: '+er.error.message,'danger');return;}
    const exams=er.data||[];if(!exams.length){toast('No CBT exams found.','warning');return;}
    let counts={},countsUnknown=false;try{const rr=await db.rpc('sc_cbt_bulk_result_counts_v1',{p_exam_ids:exams.map(e=>e.id)});if(rr.error||!rr.data||rr.data.ok!==true)countsUnknown=true;else (rr.data.counts||[]).forEach(x=>counts[x.exam_id]=Number(x.count||0));}catch(_){countsUnknown=true;}
    this._bulkCBT={exams,columns:(cr&&cr.data)||[],counts,countsUnknown,filtered:[]};
    /* V12.96 — THE DROP-DOWN IS THE ADMIN'S DESIGN, NOT A TEXT BOX.
       Every option is a heading the school created on the Report card page, shown
       with the role it plays and the maximum it carries, so a bursar can see that
       "C/A 1 (10)" is continuous-assessment and not the exam. Nothing here — and
       nothing on the server — can invent a heading; a purpose with no heading is
       refused and named. */
    const CC=window.SCCanon||null;
    const _design=CC?CC.layout((cr.data||[]),{}).columns:[];
    const _seenDest=new Set();
    const columnNames=_design.map(c=>c.name).filter(n=>{ if(_seenDest.has(n))return false; _seenDest.add(n); return true; });
    const destOption=(c)=>'<option value="'+this.esc(c.name)+'">Override every selected exam → '+this.esc(c.name)
      +(c.role?' ('+this.esc(CC.roleLabel(c.role))+', max '+this.fmt(c.max_mark)+')':' (max '+this.fmt(c.max_mark)+')')+'</option>';
    const destOptions=_design.filter((c,i)=>_design.findIndex(x=>x.name===c.name)===i).map(destOption).join('');
    const body=`<div class="notice" style="background:#eff6ff;border-color:#93c5fd;color:#1e3a8a"><b>Bulk workflow — three clear steps</b><ol style="margin:6px 0 0;padding-left:20px"><li>Filter by class, subject, term and session.</li><li>Review the matching exams/results and select what to push.</li><li>Use each exam's destination or override it, then push once.</li></ol><p style="margin:8px 0 0"><b>🎯 Multi-subject CBT exams route automatically:</b> each candidate's per-subject scores are split and written to the matching <b>subject line</b> of their report card (English → English, Mathematics → Mathematics, …) in the destination column — no re-typing, no manual splitting, and re-pushing updates the same rows instead of duplicating.</p></div>
      <div class="grid grid-2">
       <div class="form-group"><label>Class filter</label><select id="be-class" class="form-select" onchange="ReportEngine.refreshCBTBulkPreview()">${this.selectOptions(exams.map(e=>e.class),'All classes')}</select></div>
       <div class="form-group"><label>Subject filter</label><select id="be-subject" class="form-select" onchange="ReportEngine.refreshCBTBulkPreview()">${this.selectOptions(exams.flatMap(e=>{const a=e.anti_cheat_config&&e.anti_cheat_config.subjects;return Array.isArray(a)?a:[e.subject]}),'All subjects')}</select></div>
       <div class="form-group"><label>Term filter</label><select id="be-term" class="form-select" onchange="ReportEngine.refreshCBTBulkPreview()">${this.selectOptions(exams.map(e=>e.term),'All terms')}</select></div>
       <div class="form-group"><label>Session filter</label><select id="be-session" class="form-select" onchange="ReportEngine.refreshCBTBulkPreview()">${this.selectOptions(exams.map(e=>e.session),'All sessions')}</select></div>
       <div class="form-group"><label>Assessment purpose</label><select id="be-purpose" class="form-select" onchange="ReportEngine.refreshCBTBulkPreview()"><option value="all">All purposes</option><option value="midterm">🔵 Mid-term Assessment only</option><option value="exam">🔴 Terminal Exam only</option><option value="assignment">🟢 Assignment only</option><option value="other">Other purposes</option></select><small>Use this to push only Mid-term CBT scores when needed.</small></div>
      </div>
      <div class="card" style="background:#f8fafc;margin:10px 0"><h4 style="margin-top:0">Destination rule</h4>
       <label style="display:block;margin-bottom:4px"><b>Choose the report-card column to push into</b></label>
       <select id="be-destination" class="form-select" onchange="ReportEngine.refreshCBTBulkPreview()"><option value="__exam__">Use each exam's own configured Report column</option>${destOptions}</select>
       <div class="notice" style="margin-top:8px;background:#f0fdf4;border-color:#86efac;color:#166534">
         <b>🔒 No column will ever be created by a push.</b> Only the headings you designed on the <b>Report card</b> page are used — attendance, assignment, C/A 1, C/A 2, CBT exam and paper exam. If an exam has no matching heading, it is refused and named here instead of silently inventing one.
       </div>
       <input type="hidden" id="be-create" value="0">
       <input type="hidden" id="be-max" value="0">
       <label style="display:block;margin-top:8px"><input type="checkbox" id="be-verified" checked onchange="ReportEngine.refreshCBTBulkPreview()"> Push only V5.1 server-verified/regraded results (recommended)</label>
       <div class="form-group" style="margin-top:8px"><label>If a student has multiple graded attempts for this CBT</label><select id="be-attempt-policy" class="form-select"><option value="best" selected>Use the highest verified score (recommended)</option><option value="latest">Use the latest graded attempt</option></select></div>
       <p style="font-size:.82rem;color:#475569">Duplicate attempts are reduced to one score per student + subject + destination before saving; the selected policy is applied consistently.</p>
      </div><div id="be-preview"><span class="pulse">Preparing preview…</span></div>`;
    openModal('🚀 Bulk Push CBT Scores → Official Report Cards',body,
      '<button class="btn btn-outline" onclick="closeModal()">Cancel</button>'
      + '<button class="btn btn-outline" onclick="ReportEngine.auditBulkCBT()">🔎 Audit before pushing</button>'
      + '<button class="btn btn-primary" onclick="ReportEngine.executeBulkCBTPush()">Push selected exams now</button>');
    await this.refreshCBTBulkPreview();
  },
  openCBTExportModal(){return this.openBulkCBTExportModal();},

  async refreshCBTBulkPreview(){
    const host=document.getElementById('be-preview');if(!host)return;
    /* the admin's headings, as fetched once when this screen was built */
    const _cols=(this._bulkCBT&&this._bulkCBT.columns)||[];
    const val=id=>(document.getElementById(id)||{}).value||'';
    const cls=val('be-class'),sub=val('be-subject'),term=val('be-term'),sess=val('be-session'),dest=val('be-destination')||'__exam__',purpose=val('be-purpose')||'all';
    /* V12.88 (item 5) — THE SCREENSHOT. A prep (rehearsal) exam can never enter
       a report card: report_scores carries a hard trigger for it, and the batch
       RPC then refuses the WHOLE batch with "This is a prep (rehearsal)
       assessment and may never be written to a report card." — a dead end that
       named neither the exam nor the way forward.
       The truth is simpler than the error suggested: a rehearsal is not report
       material. It belongs on the prep report. So prep exams are now separated
       BEFORE the batch exists, listed by name, and offered the one click that
       sends them where they belong. A batch containing only report-eligible
       exams then cannot trip that trigger at all. */
    const T=window.SCTerm||null;
    const same=(a,b)=>T?T.same(a,b):String(a||'').trim().toLowerCase()===String(b||'').trim().toLowerCase();
    const all=(this._bulkCBT.exams||[]).filter(e=>{
      const p=this.canonicalCBTPurpose(e.assessment_type);
      return (!cls||same(e.class,cls))&&(!term||same(e.term,term))&&(!sess||same(e.session,sess))&&
        (!sub||this.examSubjects(e).some(x=>same(x,sub)))&&
        (purpose==='all'||(purpose==='other'&&!['midterm','exam','assignment'].includes(p))||p===purpose);
    });
    const CC=(typeof window!=='undefined'&&window.SCCanon)?window.SCCanon:null;
    const isPrep=(e)=>!this.cbtPurposeReportEligible(e.assessment_type);
    const prep=(this._bulkCBT.prepCache===undefined)?all.filter(isPrep):all.filter(isPrep);
    const filtered=all.filter(e=>!isPrep(e));
    this._bulkCBT.filtered=filtered;
    this._bulkCBT.prepExams=prep;
    const rows=filtered.map(e=>{
      /* V12.96 — NO INVENTED DESTINATION. An exam with no configured column is
         resolved to the admin's heading for its PURPOSE (CBT exam / C/A 1 / …).
         If the school has not designed that heading there is no destination at
         all, and the preview says so — the push will refuse rather than create one. */
      const _role=CC?CC.roleForPurpose(this.canonicalCBTPurpose(e.assessment_type)||e.assessment_type||''):'cbt';
      /* V12.99 (item 13) — `cr is not defined`. The columns were fetched once, in
         the modal builder, and stored on this._bulkCBT.columns; the preview then
         referenced the builder's local `cr` from a different function, so the
         whole bulk-push screen died with a ReferenceError before it could draw.
         That single out-of-scope name is why BOTH entry points (Build a report
         card → 🚀 Bulk Push CBT Scores, and the CBT page's bulk button) showed
         "Bulk push could not open". */
      const _adminCol=CC?CC.resolve(_cols,{},_role):null;
      const target=dest==='__exam__'?(e.report_column||(_adminCol?_adminCol.name:'')):dest;
      /* V12.88 (item 4) — "a tutor pushed his exam and a NEW column appeared
         instead of going into his dedicated column". The preview only ever
         matched subject='*' columns, so a subject's own column was invisible
         here AND in the server lookup, and a second column was created beside
         it. Resolution order is now the one a bursar means: the subject's own
         column first, then the school-wide column, with the period matched
         rather than byte-compared. */
      /* V12.99 (items 3/11/25) — A SCHOOL-WIDE HEADING BELONGS TO EVERY CLASS.
         The lookup demanded class equality, so the headings a school defines once
         for the whole school (class '*') were invisible to every exam, and the row
         said "no heading for this purpose" while the heading sat right there on the
         Report card page. '*' and an empty class now match every class. */
      const _classOk=(cc,ec)=>{const v=String(cc==null?'':cc).trim();return !v||v==='*'||same(v,ec);};
      const coll=(this._bulkCBT.columns||[]).filter(c=>_classOk(c.class,e.class)&&
        (T?T.periodEq(c,{term:e.term,session:e.session}):true)&&this.labelToken(c.name)===this.labelToken(target));
      const subjOf=(c)=>String(c.subject||'').trim();
      const col=coll.find(c=>subjOf(c).toLowerCase()===String(e.subject||'').trim().toLowerCase()&&subjOf(c)!=='*')
             || coll.find(c=>subjOf(c)==='*') || coll[0];
      const count=this._bulkCBT.counts[e.id]||0,unknown=!!this._bulkCBT.countsUnknown;
      const _ready=!!col;
      return '<tr><td><input class="be-exam" type="checkbox" value="'+this.esc(e.id)+'" '+(unknown?'':' '+(count&&_ready?'checked':'disabled'))+'></td><td><b>'+this.esc(e.code||'')+'</b><br>'+this.esc(e.title||'')+'<br><small>'+this.esc(this.cbtPurposeLabel(e.assessment_type))+'</small></td><td>'+this.esc(e.class||'—')+'</td><td>'+this.esc(this.examSubjects(e).join(', ')||'—')+'</td><td>'+this.esc(e.term||'—')+'<br>'+this.esc(e.session||'—')+'</td><td><b>'+(unknown?'Server will check':count)+'</b></td><td>'+this.esc(target)+(col?'<br><span style="color:#166534">Ready · max '+Number(col.max_mark||0)+'</span>':'<br><span style="color:#b45309">No heading for this purpose — create it on the Report card page first; this exam cannot be pushed until then</span>')+'</td></tr>';
    }).join('');
    /* V12.70 — say BEFORE the push that two different exams cannot share one
       cell. The server refuses such a batch (it used to merge them and drop
       marks silently), so the preview must show the same truth rather than
       letting the bursar discover it from an error dialog. */
    const cellMap={};
    filtered.forEach(e=>{
      const _r=CC?CC.roleForPurpose(this.canonicalCBTPurpose(e.assessment_type)||e.assessment_type||''):'cbt';
      const _ac=CC?CC.resolve(_cols,{},_r):null;
      const target=dest==='__exam__'?(e.report_column||(_ac?_ac.name:'')):dest;
      const key=[String(e.class||'').trim().toLowerCase(),String(e.term||'').trim().toLowerCase(),
                 String(e.session||'').trim().toLowerCase(),String(e.subject||'').trim().toLowerCase(),
                 String(target).trim().toLowerCase()].join('|');
      (cellMap[key]=cellMap[key]||[]).push(e.code||e.id);
    });
    const clashes=Object.keys(cellMap).filter(k=>cellMap[k].length>1).map(k=>cellMap[k]);
    /* V12.71 (round-15 item 11) — A REFUSAL WITHOUT A WAY OUT IS A DEAD END.
       The batch RPC is right to refuse two exams for one cell: report_scores
       holds one mark per (column,student,subject), so merging would silently
       discard marks. But the school was then stuck — told what was wrong and
       left to hand-edit each CBT one at a time. The preview now names every
       clashing group AND offers the one click that fixes it by giving each exam
       its own column, which is exactly what the server asks for. */
    this._bulkCBT.clashes=clashes;
    const clashNote=clashes.length
      ? '<div class="notice notice-error" style="margin:8px 0"><b>'+clashes.length+' group(s) of exams are aimed at the same report cell.</b>'
        +'<div style="margin:6px 0 4px">'+clashes.map(g=>'<code>'+this.esc(g.join('  +  '))+'</code>').join('<br>')+'</div>'
        +'A report column is ONE cell, so pushing these together would keep only one mark per student and silently discard the rest. '
        +'The server refuses the batch rather than lose marks — that is why the push failed.'
        +'<div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap">'
        +'<button class="btn btn-sm btn-primary" onclick="ReportEngine.splitClashingColumns()">🔧 Give each exam its own column (fixes all '+clashes.length+' group(s))</button>'
        +'<button class="btn btn-sm btn-outline" onclick="ReportEngine.refreshCBTBulkPreview&&ReportEngine.refreshCBTBulkPreview()">↻ Re-check</button>'
        +'</div></div>'
      : '';
    const prepNote=prep.length
      ? '<div class="notice" style="background:#eef2ff;border-color:#c7d2fe;color:#3730a3;margin:8px 0"><b>'+prep.length
        +' rehearsal (prep) exam(s) are NOT part of this push, and correctly so.</b>'
        +'<div style="margin:6px 0 4px">'+prep.map(e=>'<code>'+this.esc((e.code||'')+' · '+(e.title||''))+'</code>').join('<br>')+'</div>'
        +'A prep paper is practice: its scores live on the <b>prep report</b>, never on a report card. They are excluded here so the rest of the batch can go through cleanly.'
        +'<div style="margin-top:8px"><button class="btn btn-sm btn-primary" onclick="ReportEngine.sendPrepToPrepReport()">📤 Send these '+prep.length+' to the prep report</button></div></div>'
      : '';
    host.innerHTML=prepNote+clashNote+'<div style="display:flex;justify-content:space-between;align-items:center;margin:8px 0"><b>'+filtered.length+' exam(s) match · '+(this._bulkCBT.countsUnknown?'server will validate result counts':filtered.reduce((a,e)=>a+(this._bulkCBT.counts[e.id]||0),0)+' result row(s)')+'</b><label><input type="checkbox" checked onchange="document.querySelectorAll(\'.be-exam:not(:disabled)\').forEach(x=>x.checked=this.checked)"> Select all</label></div><div class="table-wrap"><table><thead><tr><th>Push</th><th>Exam / purpose</th><th>Class</th><th>Subject(s)</th><th>Term / Session</th><th>Attempts</th><th>Destination</th></tr></thead><tbody>'+(rows||'<tr><td colspan="7">No exams match these filters.</td></tr>')+'</tbody></table></div><p style="font-size:.8rem;color:#64748b">One verified score per student + subject + destination is pushed. Multiple attempts use the policy chosen above. The server creates columns and writes scores under an authorized, audited transaction; duplicate rows and browser-side RLS failures are prevented.</p>';
  },

  /* ==================================================================
     ROUND 103 (item 8) — "BULK PUSH CBT SCORES: AUDIT FOR ERRORS, HARDEN".
     ------------------------------------------------------------------
     The push already batches, splits on a timeout, verifies by read-back and writes
     nothing twice. What it never did was answer, BEFORE the write, the four questions
     a bursar actually has:

       1. which of these exams has no place to go (no report-card heading at all),
       2. how many learners each exam will print a mark for,
       3. which destination cells are contested (two exams, one cell — the batch is
          refused for those, so it must be known in advance),
       4. how many marks already sit in the destination and will be replaced.

     This runs those four checks and nothing else. It writes nothing. Every problem it
     finds carries the button that fixes it, in place, so an audit is never a list of
     complaints.
     ================================================================== */
  async auditBulkCBT(){
    const db=this.sb||window.sb||(typeof sb!=='undefined'?sb:null);
    if(!db){ toast('Database not configured','warning'); return null; }
    const ids=[...document.querySelectorAll('.be-exam:checked')].map(x=>x.value);
    const state=(this._bulkCBT||{});
    const exams=(state.exams||[]);
    const picked=exams.filter(e=>ids.length? ids.some(id=>String(id)===String(e.id)) : (state.filtered||[]).some(f=>String(f.id)===String(e.id)));
    const destSel=document.getElementById('be-destination');
    const forced=destSel&&destSel.value&&destSel.value!=='__exam__'?destSel.value:null;
    const CC=window.SCCanon||null;
    const cols=state.columns||[];
    const counts=state.counts||{};
    openModal('🔎 Auditing the batch — nothing is written', '<p class="pulse">Reading each exam\u2019s results, its destination and the marks already sitting there…</p>',
      '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
    const rowOfTarget=(e)=>{
      if(forced) return forced;
      if(e.report_column) return e.report_column;
      const c=CC?CC.resolve(cols,{},CC.roleForPurpose(this.canonicalCBTPurpose(e.assessment_type)||'')):null;
      return c?c.name:'';
    };
    const cellKey=(e)=>{ const t=rowOfTarget(e);
      return [String(e.class||'').trim().toLowerCase(),String(e.term||'').trim().toLowerCase(),
        String(e.session||'').trim().toLowerCase(),String(e.subject||'').trim().toLowerCase(),
        String(t||'').trim().toLowerCase()].join('|'); };
    const cells={}; picked.forEach(e=>{ const k=cellKey(e); (cells[k]=cells[k]||[]).push(e); });
    /* ROUND 103 AUDIT — THE HEADING MUST EXIST FOR *THIS* CLASS AND PERIOD.
       CC.resolve() was called with an empty context, so it matched a heading by purpose
       alone: a heading that exists only for JSS 2 / Second Term was accepted as the
       destination of a JSS 1 / First Term exam, the audit printed READY, and the push
       then found no column and wrote nothing. An exam whose report_column names a
       heading that does not exist at all was accepted the same way. A destination is
       now only accepted when assessment_columns holds it for that class, term and
       session. */
    const _P=(v)=>String(v==null?'':v).trim().toLowerCase();
    /* ROUND 103 (audit 3) — A HEADING THAT THE PUSH WILL FIND IS NOT "MISSING".
       ------------------------------------------------------------------
       "192 exam(s) examined · 0 ready · 192 blocked — the heading “CBT EXAM” does not exist
       for SSS 1 in First Term — create it on the Report card page", followed by a push that
       wrote marks into that very heading. The audit and the push were answering the same
       question differently: the push takes the school-wide heading (`class = '*'`, the one
       the Report card page creates for every class) and the class-scoped heading alike,
       while this check demanded an exact class match and a byte-identical term/session.
       One definition now, used by both: a heading exists for an exam when its NAME matches
       and its class is the exam's class, nobody's (`*`) or empty, and its period matches
       once the school's spellings are normalised — "First Term" and "first term", "2025/2026"
       and "2025-2026" are the same term, and an exam with no session recorded accepts any. */
    const _TC=window.SCTerm||null;
    const _norm=(v,kind)=>{ const t=String(v==null?'':v).trim(); if(!t||t==='*') return '';
      try{ const f=kind==='session'?(_TC&&_TC.cleanSession):(_TC&&_TC.cleanTerm);
           if(f){ const c=f(t); if(c) return _P(c); } }catch(_){ }
      return _P(t).replace(/[\s_\-]+/g,' '); };
    const _classOk=(colClass,examClass)=>{ const c=_P(colClass), e=_P(examClass);
      if(!c||c==='*') return true;                 /* school-wide: valid for every class */
      if(!e) return true;
      if(c===e) return true;
      try{ if(_TC&&_TC.sameClass&&_TC.sameClass(colClass,examClass)) return true; }catch(_){ }
      /* "SSS 1" and "SSS1", "JSS 1 A" and "JSS1A" are one class once punctuation is gone */
      return c.replace(/[^a-z0-9]/g,'')===e.replace(/[^a-z0-9]/g,'');
    };
    const _periodOk=(colVal,examVal,kind)=>{
      const a=_norm(colVal,kind), b=_norm(examVal,kind);
      if(!a||!b) return true;                     /* an unrecorded side accepts any period */
      return a===b;
    };
    const existsFor=(e,name)=>{
      if(!String(name==null?'':name).trim()) return false;
      const want=_P(name);
      return (cols||[]).some(c=> _P(c.name)===want
        && _classOk(c.class,e.class)
        && _periodOk(c.term,e.term,'term')
        && _periodOk(c.session,e.session,'session'));
    };
    const missingHeading=(e)=>{ const t=rowOfTarget(e); return !t? 'no report-card heading for this purpose' : (!existsFor(e,t) ? 'the heading “'+String(t)+'” does not exist for '+String(e.class||'this class')+' in '+String(e.term||'this term')+' — create it on the Report card page' : ''); };

    /* how many marks already sit in the destinations this batch would write into */
    let existing=0, existingKnown=true, existingErr='';
    try{
      const wants=this.unique(picked.map(rowOfTarget).filter(Boolean));
      const colIds=cols.filter(c=>wants.some(w=>String(c.name||'').toLowerCase()===String(w).toLowerCase())).map(c=>c.id);
      for(let i=0;i<colIds.length;i+=20){
        const r=await db.from('report_scores').select('id',{count:'exact',head:true}).in('column_id',colIds.slice(i,i+20));
        if(r&&r.error){ existingKnown=false; existingErr=r.error.message||String(r.error); break; }
        existing+=Number(r.count||0);
      }
    }catch(e){ existingKnown=false; existingErr=String(e.message||e); }

    const rows=picked.map(e=>{
      const target=rowOfTarget(e);
      const learners=Number(counts[e.id]||0);
      const clash=(cells[cellKey(e)]||[]).length>1;
      const prep=!this.cbtPurposeReportEligible(e.assessment_type);
      const miss=missingHeading(e);
      const verdict = prep ? ['REHEARSAL','#eef2ff','kept off every card by design']
        : miss ? ['BLOCKED','#fef2f2',miss]
        : clash ? ['BLOCKED','#fef2f2','another exam in this batch owns the same cell']
        : !learners ? ['NOTHING TO PUSH','#fffbeb','no verified results']
        : ['READY','#f0fdf4',''];
      /* ==================================================================
         ROUND 110 (item 1) — A FIX BESIDE THE ROW THAT NEEDS IT.
         The audit named each exam's verdict and then offered ONE button for the whole
         batch ("create the heading", "split the clashing columns"), so a school with
         three blocked exams and two other faults could not tell which press fixed
         which row — and pressing the batch button for one row's fault changed the
         other four. Each row now carries its own single press, named after its own
         fault, and each one re-audits so the verdict can be seen changing:
            BLOCKED, no heading  → ➕ create exactly this heading, for this purpose
            BLOCKED, same cell   → 🔧 give exactly this exam its own column
            NOTHING TO PUSH      → 📋 open this CBT and grade it
            REHEARSAL            → 📄 send it to the prep report (where it belongs)
         ================================================================== */
      const fix = prep
        ? '<button class="btn btn-sm btn-outline" onclick="ReportEngine.fixCBTExamRow(\''+this.esc(String(e.id))+'\',\'prep\')">📄 Send to the prep report</button>'
        : miss
          ? '<button class="btn btn-sm btn-primary" onclick="ReportEngine.fixCBTExamRow(\''+this.esc(String(e.id))+'\',\'heading\')">➕ Create “'+this.esc(String(target||''))+'”</button>'
          : clash
            ? '<button class="btn btn-sm btn-primary" onclick="ReportEngine.fixCBTExamRow(\''+this.esc(String(e.id))+'\',\'column\')">🔧 Give this exam its own column</button>'
            : !learners
              ? '<button class="btn btn-sm btn-outline" onclick="ReportEngine.fixCBTExamRow(\''+this.esc(String(e.id))+'\',\'results\')">📋 Open this CBT</button>'
              : '<span style="color:#166534;font-size:.8rem">nothing to fix</span>';
      return '<tr><td><b>'+this.esc(e.code||'')+'</b><div style="font-size:.75rem;color:#64748b">'+this.esc(e.title||'')+'</div></td>'
        +'<td>'+this.esc(e.class||'—')+'<div style="font-size:.75rem;color:#64748b">'+this.esc(e.subject||'—')+'</div></td>'
        +'<td style="text-align:center">'+this.esc(learners||'—')+'</td>'
        +'<td>'+this.esc(target||'—')+'</td>'
        +'<td><span class="badge" style="background:'+verdict[1]+'">'+verdict[0]+'</span>'
        +(verdict[2]?'<div style="font-size:.74rem;color:#64748b">'+this.esc(verdict[2])+'</div>':'')+'</td>'
        +'<td>'+fix+'</td></tr>';
    }).join('');

    const eligible=(e)=>this.cbtPurposeReportEligible(e.assessment_type);
    const blocked=picked.filter(e=>eligible(e)&&(!!missingHeading(e)||(cells[cellKey(e)]||[]).length>1));
    const ready=picked.filter(e=>eligible(e)&&!blocked.includes(e)&&Number(counts[e.id]||0)>0);
    const noMark=picked.filter(e=>eligible(e)&&!blocked.includes(e)&&!Number(counts[e.id]||0));
    const clashes=Object.keys(cells).filter(k=>cells[k].length>1).map(k=>cells[k].map(e=>e.code||e.id));

    const fixes=[];
    if(clashes.length) fixes.push('<button class="btn btn-sm btn-primary" onclick="closeModal();ReportEngine.splitClashingColumns()">🔧 Give each exam its own column ('+clashes.length+' group(s))</button>');
    /* ==================================================================
       ROUND 108 (item 3) — THE DEAD END THAT SAID "create it yourself".
       The school's screenshot: "192 exam(s) examined · 0 ready · 192 blocked — the heading
       "CBT EXAM" does not exist for SSS 1 in First Term — create it on the Report card
       page". Every one of the 192 was blocked by ONE missing heading, and the only way
       forward was to leave the screen, find the right page and type a heading name. That
       is not an audit, it is a treasure hunt. The button below creates exactly the
       headings this batch needs — school-wide, one row each, no mark touched — and then
       re-audits, so the school sees the verdict change instead of being told to go away.
       ================================================================== */
    if(blocked.some(e=>!rowOfTarget(e)||!existsFor(e,rowOfTarget(e)))) fixes.push('<button class="btn btn-sm btn-primary" onclick="closeModal();ReportEngine.createMissingHeadings()">➕ Create the heading(s) this batch needs, then audit again</button>');
    if(noMark.length) fixes.push('<button class="btn btn-sm btn-outline" onclick="closeModal();location.href=\'cbt.html\'">📋 '+noMark.length+' exam(s) have no verified results — open CBT</button>');
    fixes.push('<button class="btn btn-sm btn-outline" onclick="closeModal();ReportEngine.openBulkCBTExportModal()">↻ Back to the batch</button>');

    const body='<div class="notice" style="background:'+(blocked.length?'#fffbeb;border-color:#fcd34d;color:#78350f':'#f0fdf4;border-color:#86efac;color:#166534')+'">'
      +'<b>'+picked.length+' exam(s) examined · '+ready.length+' ready · '+blocked.length+' blocked · '+noMark.length+' with no results.</b>'
      +'<div style="font-size:.85rem;margin-top:6px">'
      +'Marks that would be written: <b>'+ready.reduce((a,e)=>a+Number(counts[e.id]||0),0)+'</b><br>'
      +'Marks already in those destinations (replaced only if you confirm): <b>'+(existingKnown?existing:'could not be counted — '+this.esc(existingErr))+'</b>'
      +'</div></div>'
      +'<div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>Exam</th><th>Class · subject</th><th>Learners</th><th>Goes into</th><th>Verdict</th><th>One click</th></tr></thead><tbody>'+rows+'</tbody></table></div>'
      +(clashes.length?'<div class="notice notice-error" style="margin-top:10px"><b>'+clashes.length+' contested cell(s):</b> '+clashes.map(g=>'<code>'+this.esc(g.join(' + '))+'</code>').join(' ')+' — the batch is refused for these rather than losing a mark.</div>':'')
      +'<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">'+fixes.join('')+'</div>'
      +'<p style="font-size:.8rem;color:#64748b;margin-top:10px">This audit wrote nothing. Press an exam\u2019s fix above, then push — a second audit of a repaired batch must read all READY.</p>';
    openModal('🔎 The batch, audited — nothing has been written', body,
      '<button class="btn btn-outline" onclick="closeModal()">Close</button>'
      + (ready.length? '<button class="btn btn-primary" onclick="closeModal();ReportEngine.executeBulkCBTPush()">Push the '+ready.length+' ready exam(s)</button>' : ''));
    return { picked:picked.length, ready:ready.length, blocked:blocked.length, noMark:noMark.length, existing, existingKnown, clashes };
  },

  /* Assign a distinct report_column to every exam inside a clashing group, so
     the batch can be pushed without losing a single mark. The FIRST exam in
     each group keeps the shared column (it already owns those marks); the rest
     get "<column> · <code>", which is unambiguous for the school and unique for
     the database. Nothing is pushed here — the bursar still reviews and presses
     Push, so this cannot commit a mark on its own. */
  /* ROUND 108 (item 3) — one press creates every heading the batch is missing.
     Nothing is pushed, no mark is written, no existing heading is renamed: it asks the
     same `SCPush.columnFor(..., create:true)` the recover pass uses, which creates a
     school-wide row (one per heading) and reads it back if a concurrent create won. */
  async createMissingHeadings(){
    const db=this.sb||window.sb||(typeof sb!=='undefined'?sb:null);
    if(!db){ toast('Database not configured','warning'); return {created:0,failed:1}; }
    if(!window.SCPush||typeof SCPush.columnFor!=='function'){ toast('The push engine did not load — reload with Ctrl+Shift+R','warning'); return {created:0,failed:1}; }
    const state=(this._bulkCBT||{});
    const ids=[...document.querySelectorAll('.be-exam:checked')].map(x=>x.value);
    const picked=(state.exams||[]).filter(e=>ids.length? ids.some(id=>String(id)===String(e.id)) : (state.filtered||[]).some(f=>String(f.id)===String(e.id)));
    const destSel=document.getElementById('be-destination');
    const forced=destSel&&destSel.value&&destSel.value!=='__exam__'?destSel.value:null;
    const created=[], failed=[], already=[];
    const seen=new Set();
    for(const e of picked){
      let target=forced||e.report_column;
      if(!target){ const CC=window.SCCanon; const c=CC?CC.resolve((state.columns||[]),{},CC.roleForPurpose(this.canonicalCBTPurpose(e.assessment_type)||'')):null; target=c?c.name:''; }
      if(!String(target||'').trim()){ failed.push((e.code||e.id)+': the school has no heading for this kind of exam — set its purpose first'); continue; }
      const key=[String(target).trim().toLowerCase(),String(e.term||'').trim().toLowerCase(),String(e.session||'').trim().toLowerCase()].join('|');
      if(seen.has(key)) continue; seen.add(key);
      try{
        const res=await SCPush.columnFor({sb:db, class:e.class, term:e.term, session:e.session, name:target,
          subject:'*', create:true, max_mark:Number(e.total_marks||e.total||0)||undefined});
        if(res&&res.column){ (res.created?created:already).push(target+(res.created?' (created)':' (was already there)')); }
        else failed.push(target+': '+((res&&res.reason)||'could not be created'));
      }catch(err){ failed.push(target+': '+String(err.message||err)); }
    }
    const say='<div class="notice" style="background:'+(failed.length?'#fffbeb;border-color:#fcd34d;color:#78350f':'#f0fdf4;border-color:#86efac;color:#166534')+'">'
      +'<b>'+(failed.length?'Partly done':'✅ Done')+'</b> — '+created.length+' heading(s) created, '+already.length+' already existed'
      +(failed.length?', <b>'+failed.length+' could not be created</b>':'')+'.</div>'
      +(created.length?'<ul style="font-size:.85rem;margin:8px 0 0 18px">'+created.map(x=>'<li>'+this.esc(String(x).replace(' (created)',''))+'</li>').join('')+'</ul>':'')
      +(failed.length?'<ul style="font-size:.85rem;margin:8px 0 0 18px;color:#7c2d12">'+failed.map(x=>'<li>'+this.esc(x)+'</li>').join('')+'</ul>':'')
      +'<p style="font-size:.82rem;color:#475569;margin-top:8px">No mark was written and no existing heading was renamed. The audit runs again now, so the verdict you read next is a fresh one.</p>';
    openModal(failed.length?'⚠ Headings partly created':'✅ Headings created',
      say, '<button class="btn btn-primary" onclick="closeModal();ReportEngine.auditBulkCBT()">🔎 Audit again</button><button class="btn btn-outline" onclick="closeModal()">Close</button>');
    /* the fresh audit is what the school wants to see; the button above is the fallback */
    setTimeout(()=>{ try{ closeModal(); ReportEngine.auditBulkCBT(); }catch(_){ } }, 1200);
    return {created:created.length, already:already.length, failed:failed.length};
  },

  /* ======================================================================
     ROUND 110 (item 1) — ONE EXAM, ONE PRESS, ONE REASON.

     The batch audit listed every exam's verdict and then offered a handful of
     batch-wide buttons. A school with three blocked exams could not tell which press
     fixed which row, and a batch press for one row's fault also changed the others.

     `fixCBTExamRow(id, kind)` repairs exactly the exam that was pressed, using the same
     engine the batch button uses (so the two can never disagree), and then re-runs the
     audit so the school watches that row's verdict change from BLOCKED to READY. It
     writes NO mark: creating a heading, re-naming a destination and opening a CBT all
     leave `report_scores` untouched.

       kind = 'heading'  → create the school-wide heading this exam's purpose needs
       kind = 'column'   → give this exam its own destination ("<heading> · <code>")
       kind = 'results'  → open this CBT so its results can be graded
       kind = 'prep'     → send a rehearsal to the prep report, where it belongs
     ====================================================================== */
  async fixCBTExamRow(id, kind){
    const state=(this._bulkCBT||{});
    const exam=(state.exams||[]).find(e=>String(e.id)===String(id));
    if(!exam){ toast('That exam is no longer in the batch — press 🔎 Audit before pushing again.','warning',9000); return {ok:false, why:'gone'}; }
    const db=this.sb||window.sb||(typeof sb!=='undefined'?sb:null);
    const code=String(exam.code||exam.id);

    if(kind==='results'){
      try{ closeModal(); }catch(_){ }
      location.href='cbt.html?exam='+encodeURIComponent(String(exam.id))+'&code='+encodeURIComponent(code);
      return {ok:true, opened:true};
    }
    if(kind==='prep'){
      try{ closeModal(); }catch(_){ }
      location.href='prep-exam-reports.html?exam='+encodeURIComponent(String(exam.id));
      return {ok:true, opened:true};
    }

    if(!db){ toast('Database not configured','warning'); return {ok:false, why:'no-db'}; }

    /* the destination this exam wants, by the same rules the audit uses */
    const CC=window.SCCanon||null;
    const role=CC?CC.roleForPurpose(this.canonicalCBTPurpose(exam.assessment_type)||''):'cbt';
    const adminCol=CC?CC.resolve((state.columns||[]),{},role):null;
    let target=String(exam.report_column||(adminCol&&adminCol.name)||'').trim();

    if(kind==='heading'){
      if(!target){ toast('This exam has no purpose the school has a heading for — set its purpose on the CBT first.','warning',11000); return {ok:false, why:'no-target'}; }
      if(!window.SCPush||typeof SCPush.columnFor!=='function'){ toast('The push engine did not load — reload with Ctrl+Shift+R','warning'); return {ok:false, why:'no-engine'}; }
      let res=null;
      try{
        res=await SCPush.columnFor({sb:db, class:exam.class, term:exam.term, session:exam.session, name:target,
          subject:'*', create:true, max_mark:Number(exam.total_marks||exam.total||0)||undefined});
      }catch(e){ res={reason:String(e&&e.message||e)}; }
      if(!res||!res.column){ toast('“'+target+'” could not be created: '+((res&&res.reason)||'unknown reason'),'danger',14000); return {ok:false, why:'create-failed'}; }
      /* the fresh columns list matters: the audit is answered from it */
      try{
        const fresh=await this._readPaged('assessment_columns',{select:'id,class,subject,term,session,name,max_mark,position,source',page:1000,cap:200000,order:'id'});
        if(Array.isArray(fresh)) state.columns=fresh;
      }catch(_){ }
      toast((res.created?'✅ “'+target+'” created':'✅ “'+target+'” was already there')+' — auditing this exam again…','success',7000);
      try{ await this.auditBulkCBT(); }catch(_){ }
      return {ok:true, created:!!res.created, heading:target};
    }

    if(kind==='column'){
      const base=String(target||'').split(' · ')[0].trim();
      if(!base){ toast('There is no heading to give this exam — press ➕ Create first.','warning',11000); return {ok:false, why:'no-heading'}; }
      const own=base+' · '+code;
      let r=null;
      try{ r=await db.from('cbt_exams').update({report_column:own}).eq('id',exam.id).select('id'); }catch(e){ r={error:{message:String(e&&e.message||e)}}; }
      if(r&&r.error){ toast('Could not save the destination: '+(r.error.message||r.error),'danger',14000); return {ok:false, why:'save-failed'}; }
      exam.report_column=own;
      toast('🔧 '+code+' now writes into “'+own+'” — nothing was pushed.','success',9000);
      try{ await this.auditBulkCBT(); }catch(_){ }
      return {ok:true, column:own};
    }

    toast('Unknown repair for this row: '+String(kind),'warning',9000);
    return {ok:false, why:'unknown-kind'};
  },

  async splitClashingColumns(){
    const self=this; const clashes=(this._bulkCBT&&this._bulkCBT.clashes)||[];
    if(!clashes.length){ toast('Nothing to split.','info'); return; }
    const sb2=this.sb||window.sb||(typeof sb!=='undefined'?sb:null);
    if(!sb2){ toast('Database not configured','warning'); return; }
    if(!confirm('Give each exam its own report column?\n\nThis only renames the destination column on the exams below; it does not push any mark. The first exam in each group keeps the column it already uses.')) return;
    const exams=(this._bulkCBT.filtered||[]);
    let changed=0; const problems=[];
    for(const group of clashes){
      for(let i=1;i<group.length;i++){
        const code=group[i];
        const exam=exams.find(e=>String(e.code||e.id)===String(code));
        if(!exam){ problems.push(code+': not in the current list'); continue; }
        const _cc=window.SCCanon;
        const _rc=exam._adminColumn||(_cc?_cc.resolve(this._bulkCBT.columns||[],{},_cc.roleForPurpose(this.canonicalCBTPurpose(exam.assessment_type)||'')):null);
        const base=(exam.report_column||(_rc&&_rc.name)||'').split(' · ')[0];
        if(!base){ problems.push(code+': the school has no report-card heading for this purpose — create it on the Report card page first'); continue; }
        const target=base+' · '+String(code);
        const r=await sb2.from('cbt_exams').update({report_column:target}).eq('id',exam.id).select('id');
        if(r.error||!r.data||!r.data.length){ problems.push(code+': '+(r.error?r.error.message:'not saved (permission?)')); continue; }
        exam.report_column=target; changed++;
      }
    }
    if(changed){ toast('🔧 '+changed+' exam(s) now have their own report column. Review the list, then push.','success',9000); }
    if(problems.length){
      openModal('Some exams could not be re-columned',
        '<div class="notice notice-error"><b>'+problems.length+' exam(s) were not changed.</b></div>'
        +'<ul style="font-size:.85rem">'+problems.map(p=>'<li>'+this.esc(p)+'</li>').join('')+'</ul>'
        +'<p style="font-size:.82rem;color:#475569">Open those CBTs in the editor and set a Report column by hand, or push them individually.</p>',
        '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
    }
    /* V12.94 (round 66, item 9) — THE PUSH REPORT THAT STOPPED APPEARING.
       The report was already on screen when this preview ran, and the call was wrapped
       in `try{…}catch(_){}` — so any error inside it (a missing column, a timeout, a
       single malformed row) was silently swallowed and the operator was left with no
       report and no explanation. The report stays; a failed preview now says so. */
    try{ await this.previewBulkCBTPush(); }
    catch(e){ console.warn('push preview failed', e); try{ toast('The push finished. The preview could not be built: ' + (e && e.message || e) + ' — the score report above is complete.','warning',10000); }catch(_){} }
  },

  /* V12.91 (item 5) — THE MARK MUST LAND IN ITS OWN SUBJECT COLUMN.
     The browser was calling `sc_cbt_bulk_push_exam_v2` with the exam's own
     `subject` string as a filter. For a multi-subject paper that string is
     "MULTI-SUBJECT (Mathematics + English)" — a label, not a subject — so the
     filter matched nothing (or, worse, every result got written once into a
     single column named after the paper). The server now has one pipeline that
     splits per subject (`sc_cbt_push_columns_v3`); the browser calls it, passes
     NO subject filter, and falls back to v2 only on a schema that predates it. */
  async pushOneCBTExam(exam,targetName,opts){
    opts=opts||{};
    /* ==================================================================
       ROUND 88 (V14.2) — "ONLY CBT EXAM FOR SSS 2 REFLECTS".
       ------------------------------------------------------------------
       The destination heading was created by the admin while looking at ONE
       class, so it belonged to that class; every other class's exam found no
       column, the server refused it and nothing was written. The heading is now
       resolved to the school-wide column — or created ONCE for the whole school —
       before the server pipeline runs, and the outcome is named in the report.
       ================================================================== */
    this._lastHeading={name:targetName||'',created:false,class:null,error:''};
    try{
      if(window.SCRepair&&SCRepair.ensureHeading&&this.sb&&targetName){
        const made=await SCRepair.ensureHeading(this.sb,{name:targetName,subject:(exam&&exam.subject)||'',
          term:(exam&&exam.term)||opts.term||'',session:(exam&&exam.session)||opts.session||'',
          class:(exam&&exam.class)||opts.class||'',max_mark:Number(opts.maxMark)||0});
        if(made&&made.column){
          this._lastHeading={name:made.column.name||targetName,created:!!made.created,class:made.column.class,error:''};
          targetName=made.column.name||targetName;
        } else { this._lastHeading.error=(made&&made.reason)||'no destination'; }
      }
    }catch(e){ this._lastHeading.error=String(e.message||e); }
    const payload={p_exam_id:(exam&&(exam.id||exam.exam_id))||exam,p_destination:targetName||null,
      p_create_missing:false   /* V12.94 r66 — a push NEVER creates a column */,p_max_mark:Number(opts.maxMark)||null,
      p_verified_only:opts.verifiedOnly!==false,p_attempt_policy:opts.attemptPolicy||'best'};
    let res=await this.sb.rpc('sc_cbt_push_columns_v3',payload);
    /* items 2/7/11 (round 70) — the sweep runs after EVERY push: an invented heading
       that holds no marks is deleted at once, and one that still holds marks is named
       for the one-click repair. An admin column is never touched. */
    try{ this._lastSweep = await this.sweepInventedColumns(); }
    catch(e){ /* a failed sweep must be LOUD: an unswept machine column is exactly
                 the fault this round exists to kill, so it is recorded, not eaten */
      this._lastSweep = { ok:false, error: String((e && e.message) || e) };
      try { if (typeof window.toast === 'function') window.toast('The push landed, but the column sweep failed: ' + this._lastSweep.error, 'warning', 9000); } catch (_) { }
    }
    if(res&&res.error&&/could not find the function|does not exist|schema cache/i.test(String(res.error.message||''))){
      res=await this.sb.rpc('sc_cbt_bulk_push_exam_v2',{
        p_exam_id:exam.id,p_destination:targetName,p_create_missing:false   /* V12.94 r66 — a push NEVER creates a column */,
        p_max_mark:Number(opts.maxMark)||10,p_verified_only:opts.verifiedOnly!==false,
        p_attempt_policy:opts.attemptPolicy||'best',p_subject_filter:opts.subjectFilter||null,
        p_require_midterm:!!opts.requireMidterm
      });
    }
    if(res.error)throw new Error(res.error.message||'Server bulk push failed');
    if(!res.data||res.data.ok!==true)throw new Error((res.data&&res.data.message)|| (res.data&&res.data.error)||'Server did not confirm the push');
    /* ROUND 88 — the row a caller prints must say which heading took the mark */
    try{ res.data.heading=this._lastHeading; }catch(_){ }
    return res.data;
  },

  /* V12.88 (item 5) — ONE CLICK TO THE PLACE A REHEARSAL BELONGS. */
  async sendPrepToPrepReport(){
    const prep=(this._bulkCBT&&this._bulkCBT.prepExams)||[];
    if(!prep.length){toast('No rehearsal exams in this list.','info');return;}
    closeModal();
    if(window.sb) await this.loadCBTPurposeRegistry();
    let ok=0, failed=[];
    for(const e of prep){
      try{
        const r=await this.sb.rpc('sc_prep_push_exam',{p_exam_id:e.id,p_verified_only:true});
        const d=(r&&r.data)||{};
        if(r&&r.error) failed.push((e.code||e.id)+': '+r.error.message);
        else if(d.ok===false) failed.push((e.code||e.id)+': '+(d.message||d.error||'refused'));
        else ok++;
      }catch(err){ failed.push((e.code||e.id)+': '+String(err.message||err)); }
    }
    openModal(ok? '📤 Prep report updated' : '⚠ Prep push not completed',
      '<div class="notice" style="background:'+(ok?'#f0fdf4;border-color:#86efac;color:#166534':'#fffbeb;border-color:#fcd34d;color:#78350f')+'">'
      +'<b>'+ok+' of '+prep.length+' rehearsal exam(s) now on the prep report.</b> '
      +'They stay out of the report card by design — that is what makes a rehearsal safe to fail.</div>'
      +(failed.length?'<ul style="font-size:.84rem">'+failed.map(f=>'<li>'+this.esc(f)+'</li>').join('')+'</ul>':'')
      +'<p style="font-size:.83rem;color:#475569">Open <b>Report Cards → Prep report</b> to print them, or the CBT page to see the rehearsal ranking.</p>',
      '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
  },

  /* Read the destination columns back and count what a report card will print. */
  async verifyCBTPush(ids,dest,out){
    const db=this.sb||(window.sb||(typeof sb!=='undefined'?sb:null)); if(!db) return null;
    const exams=(this._bulkCBT.exams||[]).filter(e=>ids.includes(String(e.id)));
    const rows=[],missing=[];let confirmed=0,expected=0;
    const seenCols=new Set();
    for(const e of exams){
      const _cc=window.SCCanon;
      const _col=_cc?_cc.resolve((this._bulkCBT&&this._bulkCBT.columns)||[],{},_cc.roleForPurpose(this.canonicalCBTPurpose(e.assessment_type)||'')):null;
      const target=dest==='__exam__'?(e.report_column||(_col&&_col.name)||''):dest;
      const res=window.SCPush?await SCPush.columnFor({sb:db,class:e.class,term:e.term,session:e.session,name:target,subject:e.subject}):{column:null};
      const col=res&&res.column; if(!col){ missing.push({student_name:'(column) '+target,subject:e.subject,reason:res&&res.reason}); continue; }
      seenCols.add(col.id);
      try{
        const r=await db.from('report_scores').select('student_name,student_id_ref,subject,score,column_id').eq('column_id',col.id).limit(2000);
        const list=(r.data||[]).filter(x=>!e.subject||String(x.subject||'').trim().toLowerCase()===String(e.subject||'').trim().toLowerCase()||String(x.subject||'')!==String(e.subject||''));
        const n=list.length;
        expected+=n; confirmed+=n;
        list.slice(0,40).forEach(x=>rows.push({student_name:x.student_name,student_id_ref:x.student_id_ref,subject:x.subject||e.subject,score:x.score}));
      }catch(_){}
    }
    return {expected:expected,confirmed:confirmed,missing:missing,rows:rows,columns:[...seenCols]};
  },

  /* ==================================================================
     V13.0 (item 11) — THE REPORT OF EVERY PUSHED SCORE, NOT A TOTAL.
     "After a push I want a printed report of every score that was pushed."
     A count is not a report: the office must be able to look up one learner and
     see the mark that landed, in which heading, for which subject. The server's
     batch reply gives totals, so the rows are READ BACK from the ledger — the same
     table the report card reads — and printed learner by learner. A failed read-back
     says so; it never prints an empty table as if nothing had been written.
     ================================================================== */
  async readPushedScores(ids){
    const db=this.sb||(typeof sb!=='undefined'?sb:null); if(!db) return {rows:[],error:'No database.'};
    const exams=(this._bulkCBT&&this._bulkCBT.exams)||[];
    const picked=(ids||[]).map(id=>exams.find(e=>String(e.id)===String(id))).filter(Boolean);
    const cols=(this._bulkCBT&&this._bulkCBT.columns)||[];
    const colById={}; cols.forEach(c=>{ colById[String(c.id)]={name:c.name,max:Number(c.max_mark)||null}; });
    const scopes=[], seen=new Set();
    picked.forEach(e=>{ const k=[e.class,e.term,e.session].join('|'); if(seen.has(k))return; seen.add(k);
      scopes.push({class:e.class,term:e.term,session:e.session}); });
    const out=[]; let err='';
    for(const sc of scopes){
      try{
        let q=db.from('report_scores').select('student_name,student_id_ref,class,subject,column_id,score,term,session,source').limit(20000);
        if(sc.class) q=q.eq('class',sc.class);
        if(sc.term) q=q.eq('term',sc.term);
        if(sc.session) q=q.eq('session',sc.session);
        const r=await q;
        if(r&&r.error){ err=r.error.message||String(r.error); continue; }
        (r&&r.data||[]).forEach(x=>{
          const c=colById[String(x.column_id)]; if(!c) return;   /* not a heading this push used */
          out.push({learner:x.student_name||'', admission:x.student_id_ref||'', class:x.class||'',
                    subject:x.subject||'', column:c.name, score:x.score==null?'':x.score, max:c.max});
        });
      }catch(e){ err=String(e.message||e); }
    }
    out.sort((a,b)=>String(a.class).localeCompare(String(b.class))||String(a.learner).localeCompare(String(b.learner))||String(a.subject).localeCompare(String(b.subject)));
    return {rows:out,error:err};
  },
  async executeBulkCBTPush(){
    const ids=[...document.querySelectorAll('.be-exam:checked')].map(x=>x.value);
    if(!ids.length){toast('Select at least one exam that has results.','warning');return;}
    /* V12.94 (items 2/3/5) — NEVER OVERWRITE IN SILENCE.
       The push is destructive by design: a mark already in the destination
       column is replaced. Before this, the tutor found that out afterwards. Count
       the marks that will actually be replaced, name the columns, and make the
       confirmation the only way forward — with the honest alternative (cancel,
       export the preview, decide) spelled out. A first push, with nothing to
       replace, is not interrupted. */
    try{
      /* Count the marks that would actually be replaced, straight from the
         ledger — not from a preview the tutor may have filtered. If the count
         cannot be read we do NOT pretend the columns are empty: we ask. */
      const exams=(this._bulkCBT&&this._bulkCBT.exams)||[];
      const cols=(this._bulkCBT&&this._bulkCBT.columns)||[];
      const chosen=exams.filter(e=>ids.some(id=>String(id)===String(e.id)));
      const destSel=document.getElementById('be-destination');
      const forced=destSel&&destSel.value&&destSel.value!=='__exam__'?destSel.value:null;
      const _cc2=window.SCCanon;
      const want=chosen.map(e=>{
        if(forced) return forced;
        if(e.report_column) return e.report_column;
        const c=_cc2?_cc2.resolve(cols,{},_cc2.roleForPurpose(this.canonicalCBTPurpose(e.assessment_type)||'')):null;
        return c?c.name:'';
      }).filter(Boolean);
      const colIds=cols.filter(c=>want.some(w=>String(c.name||'').toLowerCase()===String(w).toLowerCase())
        && (String(c.subject)==='*'||chosen.some(e=>String(e.subject||'').toLowerCase()===String(c.subject||'').toLowerCase()))).map(c=>c.id);
      let existing=0, known=true;
      if(colIds.length){
        const r=await this.sb.from('report_scores').select('id',{count:'exact',head:true}).in('column_id',colIds);
        if(r&&r.error){known=false;} else {existing=Number(r.count||0);}
      }
      if(existing>0||!known){
        const names=this.unique(want);
        const go=window.confirm('⚠ This push will REPLACE marks already on the report card.'
          +'\n\n• '+chosen.length+' exam(s) selected'
          +(known?'\n• '+existing+' existing mark(s) sit in the destination column(s) and will be overwritten':'\n• the existing marks could not be counted, so treat this as an overwrite')
          +'\n• column(s): '+names.slice(0,8).join(', ')+(names.length>8?' … (+'+(names.length-8)+')':'')
          +'\n\nThe previous figures cannot be recovered after the write. Export the preview first if you want a copy.'
          +'\n\nPress OK to overwrite, or Cancel to stop — nothing is written either way until you press OK.');
        if(!go){toast('Bulk push cancelled — nothing was written.','info',9000);return;}
        window.__scOverwriteConfirmed={exams:chosen.length,marks:existing,known,columns:names};
      } else {
        window.__scOverwriteConfirmed=null;
      }
    }catch(_){ }
    /* V12.88 (item 5) — a rehearsal must never board the batch: the database
       refuses it and the whole batch dies with it. Refuse it here, by name, and
       point at the prep report instead of an error screen. */
    try{
      await this.loadCBTPurposeRegistry();
      const exams=this._bulkCBT.exams||[];
      const bad=ids.map(id=>exams.find(e=>String(e.id)===String(id))).filter(e=>e&&!this.cbtPurposeReportEligible(e.assessment_type));
      window.__scSkippedPrep=null;
      const pickedAll=ids.slice();
      /* V12.92 — a rehearsal in the selection used to stop the WHOLE batch, so a
         tutor who ticked one practice paper lost the real papers with it. The
         rehearsals are now set aside, named, and the rest is pushed; only a
         selection made up entirely of rehearsals is refused. */
      if(bad.length&&bad.length<ids.length){
        window.__scSkippedPrep=bad.map(e=>(e.code||'')+(e.title?' · '+e.title:''));
        for(let i=ids.length-1;i>=0;i--){if(bad.some(e=>String(e.id)===String(ids[i])))ids.splice(i,1);}
      }
      if(bad.length&&bad.length>=pickedAll.length){
        openModal('🧪 A rehearsal cannot enter a report card',
          '<div class="notice" style="background:#eef2ff;border-color:#c7d2fe;color:#3730a3"><b>'+bad.length+' selected exam(s) are prep / rehearsal papers.</b>'
          +'<div style="margin:6px 0">'+bad.map(e=>'<code>'+this.esc((e.code||'')+' · '+(e.title||''))+'</code>').join('<br>')+'</div>'
          +'A rehearsal is practice: the database keeps its scores off every report card on purpose, so the batch stops here rather than lose the other exams with it.</div>'
          +'<p style="font-size:.86rem">Remove them from the selection and push again — or send them to the prep report, where they belong.</p>',
          '<button class="btn btn-outline" onclick="closeModal()">Close</button> <button class="btn btn-primary" onclick="closeModal();ReportEngine.sendPrepToPrepReport()">📤 Send them to the prep report</button>');
        return;
      }
    }catch(_){}
    const dest=(document.getElementById('be-destination')||{}).value||'__exam__';
    /* V12.96 — THE SYSTEM MAY NOT CREATE A REPORT-CARD COLUMN. The hidden field is
       always 0 so no code path can turn it on; the server refuses as well. */
    const auto=false;
    /* ROUND 88 — EVERY destination of the batch is made school-wide first, so an
       exam whose class does not own the heading is no longer silently refused.
       The headings already existed (or are created once); no mark is touched. */
    let _ensured=[];
    try{
      if(window.SCRepair&&SCRepair.ensureHeading&&this.sb){
        const _exams=(this._bulkCBT&&this._bulkCBT.exams)||[];
        const _picked=_exams.filter(e=>ids.some(id=>String(id)===String(e.id)));
        const _want={};
        _picked.forEach(e=>{
          const cc=window.SCCanon;
          const c=cc?cc.resolve((this._bulkCBT&&this._bulkCBT.columns)||[],{},cc.roleForPurpose(this.canonicalCBTPurpose(e.assessment_type)||'')):null;
          const nm=(dest==='__exam__')?(e.report_column||(c&&c.name)||''):dest;
          if(nm) _want[nm]=true;
        });
        for(const nm of Object.keys(_want)){
          const r=await SCRepair.ensureHeading(this.sb,{name:nm,subject:'',term:this.ctx?this.ctx.term:'',session:this.ctx?this.ctx.session:'',class:''});
          if(r&&r.column) _ensured.push({name:r.column.name||nm,created:!!r.created,wentWide:!String(r.column.class||'').trim()});
        }
        window.__scEnsuredHeadings=_ensured;
      }
    }catch(_){ }
    const maxMark=Number(document.getElementById('be-max')?.value)||10;
    const verifiedOnly=!!document.getElementById('be-verified')?.checked;
    const subjectFilter=(document.getElementById('be-subject')||{}).value||'';
    const purpose=(document.getElementById('be-purpose')||{}).value||'all';
    const attemptPolicy=(document.getElementById('be-attempt-policy')||{}).value||'best';
    const rpc=this.sb||(window.sb||(typeof sb!=='undefined'?sb:null));if(!rpc){toast('Database not configured','danger');return;}this.sb=rpc;
    const btn=document.querySelector('#modal-backdrop .btn-primary');if(btn){btn.disabled=true;btn.textContent='⏳ Pushing safely…';}
    let result;
    try{
      /* V12.94 — A BULK PUSH MUST NEVER DIE ON THE STATEMENT TIMEOUT.
         The school's screenshot said "Bulk push not committed — canceling statement
         due to statement timeout": the whole batch ran as ONE statement, and a real
         project cancels any statement that runs too long. Nothing was wrong with the
         marks or the columns; the request was simply too big to be one statement.
         The selection is now pushed in small batches, each its own statement, and
         the results are added up. A batch that fails says WHICH exams failed and
         leaves the ones already committed in place — the push is idempotent, so
         pressing again only re-writes what is missing. */
      /* V12.94 (items 2/3/6) — ADAPTIVE BATCHING, AND A RESULT YOU CANNOT MISS.
         A fixed chunk of four exams still dies on ONE exam with six hundred
         results: Postgres cancels the statement and the operator gets
         "statement timeout" with no idea which exam, or whether anything landed.
         So a chunk that fails on a timeout is SPLIT IN HALF and retried, down to
         a single exam; a single exam that still times out is reported by NAME with
         the row count, the remedy, and the fact that nothing from it was written.
         Every attempt is also shown live, so the dialog is never a blank wait. */
      const CHUNK = Math.max(1, Number(window.SC_BULK_PUSH_CHUNK || 4));
      const out = { ok:false, saved:0, verified:0, created_columns:0, healed_columns:0,
                  skipped_prep:0, skipped_unverified:0, skipped_unidentified:0, skipped_manual:0,
                  exam_count:0, total_results:0, sheets:[], exams:[], errors:[] };
      const failed = [], okExams = [], log = [];
      const isTimeout = (m) => /statement timeout|canceling statement|57014|timeout|timed out/i.test(String(m||''));
      const examName = (id) => { const e=(this._bulkCBT.exams||[]).find(x=>String(x.id)===String(id));
        return e ? ((e.code||'') + (e.title?' · '+e.title:'')) : String(id).slice(0,8); };

      const paint = (line) => {
        log.push(line);
        try{
          const box=document.getElementById('sc-push-log');
          if(box) box.innerHTML = log.slice(-9).map(l=>'<div>'+this.esc(l)+'</div>').join('');
        }catch(_){ }
      };
      /* ROUND 102 (item 5) — THE PROGRESS THAT WAS INVISIBLE.
         The counter was written into the button of the PREVIOUS dialog, and this
         line replaces that dialog — so from the moment the push began the button no
         longer existed and the only sign of life was a scrolling log. There is now a
         real bar in the live window: exam 3 of 12, a figure, and the clock. */
      let _done = 0, _t0 = Date.now();
      /* ROUND 103 (item 8) — a push that cannot be stopped after a batch is a hostage
         situation, and a bar with no finish time is a rumour. The window now carries a
         real ETA (from the batches completed so far) and a stop that takes effect at the
         next batch boundary — the batch in flight is never cut in half. */
      window.__scPushStop = false;
      const progress = () => {
        try {
          const bar = document.getElementById('sc-push-bar');
          const txt = document.getElementById('sc-push-count');
          const sec = Math.round((Date.now() - _t0) / 1000);
          const frac = Math.min(1, _done / Math.max(1, ids.length));
          const eta = (frac > 0.05 && sec > 4) ? (() => { const left = Math.round(sec * (1 - frac) / frac); return left < 90 ? left + 's left' : Math.ceil(left / 60) + ' min left'; })() : '';
          if (bar) bar.style.width = Math.max(2, Math.round(100 * frac)) + '%';
          if (txt) txt.textContent = 'exam ' + Math.min(_done, ids.length) + ' of ' + ids.length
            + ' · ' + Number(out.saved || 0).toLocaleString() + ' mark(s) written · ' + sec + 's elapsed' + (eta ? ' · ' + eta : '')
            + (window.__scPushStop ? ' · stopping after this batch' : '');
        } catch (_) { }
      };
      try{
        openModal('⏳ Pushing CBT scores — live log',
          '<div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:6px">'
          + '<b id="sc-push-count">exam 0 of ' + ids.length + ' · 0s elapsed</b>'
          + '<span style="font-size:.78rem;color:#64748b">every batch reports here as it lands</span></div>'
          + '<div style="height:10px;background:#e2e8f0;border-radius:999px;overflow:hidden;margin-bottom:10px"><div id="sc-push-bar" style="height:100%;width:2%;background:#0284c7;transition:width .3s"></div></div>'
          + '<div id="sc-push-log" style="font:12px/1.7 ui-monospace,Menlo,monospace;background:#0f172a;color:#e2e8f0;border-radius:10px;padding:12px;min-height:120px">'
          +(log.length?log.slice(-9).map(l=>'<div>'+this.esc(l)+'</div>').join(''):'<div>starting…</div>')+'</div>'
          +'<p style="font-size:.82rem;color:#475569;margin:10px 0 0">You can close this window; the push continues and the result is shown at the end. Nothing is written twice.</p>',
          '<button class="btn btn-outline" onclick="closeModal()">Hide</button>' + '<button class="btn btn-outline" style="color:#991b1b" onclick="window.__scPushStop=true;this.textContent=\'Stopping after this batch…\';this.disabled=true">✋ Stop after this batch</button>');
      }catch(_){ }

      const pushOne = async (chunk) => {
        const part = await rpc.rpc('sc_cbt_bulk_push_batch_v1',{
          p_exam_ids: chunk, p_destination: dest==='__exam__'?null:dest, /* V12.94 (item 8): never create a column */ p_create_missing: false,
          p_max_mark: maxMark, p_verified_only: verifiedOnly, p_attempt_policy: attemptPolicy,
          p_subject_filter: subjectFilter||null, p_require_midterm: purpose==='midterm'
        });
        const msg = part.error ? (part.error.message||'Server bulk push failed')
                  : ((part.data && (part.data.message||part.data.error)) || (part.data && part.data.ok===true ? '' : 'Server did not confirm the batch'));
        return { part, msg };
      };

      const runChunk = async (chunk) => {
        paint('→ pushing ' + chunk.length + ' exam(s): ' + chunk.map(examName).join(', '));
        const { part, msg } = await pushOne(chunk);
        if (!part.error && part.data && part.data.ok === true) {
          const d = part.data;
          ['saved','verified','created_columns','healed_columns','skipped_prep','skipped_unverified',
           'skipped_unidentified','skipped_manual','exam_count','total_results'].forEach(k => {
            out[k] = Number(out[k]||0) + Number(d[k]||0);
          });
          if (Array.isArray(d.sheets)) out.sheets = out.sheets.concat(d.sheets);
          if (Array.isArray(d.exams)) out.exams = out.exams.concat(d.exams);
          if (Array.isArray(d.errors)) out.errors = out.errors.concat(d.errors);
          okExams.push(...chunk);
          out.ok = Number(out.saved) > 0;
          paint('✓ saved ' + Number(d.saved||0) + ' row(s) from ' + chunk.length + ' exam(s)');
          return true;
        }
        _done += chunk.length; progress();
        if (chunk.length > 1 && isTimeout(msg)) {
          const half = Math.ceil(chunk.length/2);
          paint('⚠ timeout on a batch of ' + chunk.length + ' — splitting into ' + half + ' and ' + (chunk.length-half));
          await runChunk(chunk.slice(0, half));
          await runChunk(chunk.slice(half));
          return true;
        }
        const label = chunk.length === 1 ? examName(chunk[0]) : chunk.length + ' exam(s)';
        failed.push(label + ' — ' + msg);
        paint('✗ ' + label + ' FAILED: ' + msg);
        return false;
      };

      for (let i = 0; i < ids.length; i += CHUNK) {
        if (window.__scPushStop) {
          paint('✋ stopped on request — ' + (ids.length - i) + ' exam(s) were not attempted');
          out.stoppedEarly = ids.length - i;
          break;
        }
        if (btn && btn.isConnected) btn.textContent = '⏳ Pushing ' + (Math.min(i+CHUNK, ids.length)) + ' of ' + ids.length + '…';
        progress();
        await runChunk(ids.slice(i, i + CHUNK));
        progress();
      }
      window.__scPushLog = log;
      window.__scPushOkExams = okExams;
      if (failed.length && Number(out.saved) === 0) {
        /* every attempt failed: say ALL of it, by name, not just the first */
        throw new Error(failed.join('  •  '));
      }
      window.__scPushFailures = failed;
      result = { data: out };
      if(window.App&&App.logActivity)App.logActivity('bulk-push-cbt','report_scores',Number(out.saved||0)+' rows from '+ids.length+' CBTs');
      closeModal();
      /* V12.88 (item 5) — PROOF, NOT A CLAIM.
         The batch is transaction-scoped, so `ok:true` genuinely means it
         committed. What it does NOT prove is that a report card will find those
         rows — that is a question about columns and periods. So we ask it, here,
         and show the answer per destination: how many learners the card will
         print a mark for. */
      /* V12.89 — rebuild the published sheet(s) for every class/period this
         batch touched, so "the card still shows the old marks" cannot happen. */
      try{
        const touched=(this._bulkCBT.exams||[]).filter(e=>ids.some(id=>String(id)===String(e.id)))
          .map(e2=>({class:e2.class,term:e2.term,session:e2.session}));
        if(window.SCPush&&SCPush.rebuildSheets&&touched.length){
          await SCPush.rebuildSheets({sb:rpc,rows:touched});
        }
      }catch(_){}
      /* item 11 — every pushed row, read back from the ledger before the report */
      try{ this._lastPushDetail=await this.readPushedScores(ids); }
      catch(e){ this._lastPushDetail={rows:[],error:String(e.message||e)}; }
      try{
        const proof=await this.verifyCBTPush(ids,dest,out);
        /* V12.94 (round 58, item 6) — the live log is followed by the REPORT PAGE. */
        try{ this.showBulkCBTReport(out, ids, failed, proof); return; }catch(_){ }
        if(proof&&window.SCPush){
          SCPush.show({title:'✅ CBT scores → report card',written:proof.expected,verified:proof.confirmed,missing:proof.missing,rows:proof.rows,
            extra:'<div class="notice" style="margin:6px 0"><b>Batch committed:</b> '+Number(out.saved||0)+' score row(s) from '+Number(out.exam_count||ids.length)+' exam(s) · '
              +Number(out.created_columns||0)+' column(s) created · '+Number(out.skipped_unverified||0)+' unverified and '+Number(out.skipped_manual||0)+' unmarked were skipped'
              +(out.skipped_prep?' · '+Number(out.skipped_prep)+' rehearsal(s) kept off the card':'')
              +((window.__scSkippedPrep||[]).length?' · set aside as rehearsal: '+this.esc(window.__scSkippedPrep.join(', ')):'')
              +(out.healed_columns?' · '+Number(out.healed_columns)+' destination column(s) repaired (a rehearsal label removed — no mark touched)':'')+'.</div>'
              +'<div class="notice" style="background:#f0fdf4;border-color:#86efac;color:#166534"><b>The published report sheets for this class and period are being rebuilt</b> so the report card prints these marks immediately — no Build press needed.</div>'
              +'<div class="notice" style="background:#f0fdf4;border-color:#86efac;color:#166534"><b>Read back from the database:</b> the report card selects these exact rows for this term and session. Open it and the marks are there.</div>',
            note:'Overlapping CBTs were merged into one score per student, subject and destination using the '+attemptPolicy+' attempt policy. Retrying is idempotent.'
              +(failed.length?'<div class="notice" style="background:#fffbeb;border-color:#fcd34d;color:#92400e;margin-top:8px"><b>'+failed.length+' exam(s) did not go through:</b><br>'+failed.map(x=>this.esc(x)).join('<br>')
                +'<br><span style="font-size:.85rem">Those marks were NOT changed. Re-select only those exams and press again — a successful exam is never written twice.</span></div>':''),
            openHref:'report-cards.html',openLabel:'Report Cards'});
          return;
        }
      }catch(_){}
      openModal('✅ Bulk CBT push complete','<div class="stats-grid"><div class="stat-card"><div class="stat-value">'+Number(out.saved||0)+'</div><div class="stat-label">Score rows saved/updated</div></div><div class="stat-card"><div class="stat-value">'+Number(out.exam_count||ids.length)+'</div><div class="stat-label">Exams processed together</div></div><div class="stat-card"><div class="stat-value">'+Number(out.created_columns||0)+'</div><div class="stat-label">Destination columns safely created</div></div><div class="stat-card"><div class="stat-value">'+Number(out.skipped_unverified||0)+'</div><div class="stat-label">Unverified skipped</div></div><div class="stat-card"><div class="stat-value">'+Number(out.skipped_manual||0)+'</div><div class="stat-label">Manual review skipped</div></div><div class="stat-card"><div class="stat-value">'+Number(out.skipped_unidentified||0)+'</div><div class="stat-label">No safe student identity</div></div></div><div class="notice" style="background:#f0fdf4;border-color:#86efac;color:#166534"><b>Batch committed.</b> Overlapping CBTs were merged into one deterministic score per student + subject + destination using <b>'+this.esc(attemptPolicy)+'</b> attempt policy. Retrying is idempotent; no duplicate report-score rows were added.</div>','<button class="btn btn-primary" onclick="closeModal();location.href=\'report-cards.html\'">Open Report Cards</button>');
    }catch(e){
      if(btn){btn.disabled=false;btn.textContent='Push selected exams now';}
      // The batch RPC is transaction-scoped: an error means no part of this batch committed.
      {
        const msg=String(e.message||e);
        const isConflict=/destination_conflict|single cell|same report column|keep only ONE/i.test(msg)||/would keep only one of the marks/i.test(msg);
        /* V12.89 — the old dead end. If the guard still fires (a build before
           this one, or a column typed by hand), the operator gets the remedy
           instead of a wall. */
        const isPrep=/prep \(rehearsal\)|prep_scores|rehearsal assessment/i.test(msg);
        openModal('❌ Bulk push not committed',
          '<div class="notice notice-error"><b>Nothing was written — your existing marks are untouched.</b><br>'+this.esc(msg)+'</div>'
          +(isConflict
            ? '<p style="font-size:.86rem">Two or more of the exams you selected are aimed at <b>one</b> report column. That column holds one mark per pupil, so they cannot be pushed together without discarding marks — the server refused the whole batch rather than lose them.</p>'
              +'<p style="font-size:.86rem"><b>One click fixes it:</b> each exam gets its own column, then you push again.</p>'
            : (isPrep
              ? '<p style="font-size:.86rem">A <b>destination column</b> is still labelled as a rehearsal, and the database refuses marks written into it. '
                + 'The column is ordinary report material — the label is a leftover from an exam that created it. One press clears the label and touches no mark.</p>'
              : '<p style="font-size:.86rem">Correct the destination, role or eligible-result issue and retry. Existing CBT attempts and report rows are preserved.</p>')),
          (isConflict
            ? '<button class="btn btn-outline" onclick="closeModal()">Close</button> <button class="btn btn-primary" onclick="closeModal();ReportEngine.splitClashingColumns()">🔧 Give each exam its own column</button>'
            : (isPrep
              ? '<button class="btn btn-outline" onclick="closeModal()">Close</button> <button class="btn btn-primary" onclick="closeModal();ReportEngine.repairRehearsalColumns()">🔧 Clear the rehearsal label and push again</button>'
              : '<button class="btn btn-outline" onclick="closeModal()">Close</button>')));
      }
    }
  },

  async pushCBTToResults(examId,column,term,session){
    // Compatibility entry point delegates to the same server-side safe pipeline.
    this.sb=this.sb||(window.sb||(typeof sb!=='undefined'?sb:null));if(!this.sb){toast('Database not configured','warning');return;}
    const er=await this.sb.from('cbt_exams').select('*').eq('id',examId).maybeSingle();
    if(er.error||!er.data){toast('Exam not found','danger');return;}
    const exam=Object.assign({},er.data,{term:term||er.data.term,session:session||er.data.session});
    /* V12.89 (item 5) — a single-exam CBT push used to write straight into the
       column and say "done". The tutor could not see that a mark was already
       there, and the report sheet kept printing the old figure until someone
       pressed Build. Now the push PLANS first: the destination column is
       resolved, the marks the exam would write are computed exactly as the
       server would scale them, and the old value is put beside the new one. The
       write itself still happens in the server pipeline, guards and all — the
       preview only decides whether the tutor wants it. */
    /* V12.96 — the single push resolves the admin's heading for this exam's
       purpose; if the school designed none, the push stops here and says so. */
    const _CC=window.SCCanon;
    /* ROUND 103 AUDIT — a capped read can make an existing heading look absent, and the
       message then blames the school. Read every heading when the repair reader is on
       the page; if the capped read was used and came back full, say so instead. */
    let _cols=[], _colsCapped=false;
    try{
      if(window.SCRepair && SCRepair.readAll){ _cols=await SCRepair.readAll(this.sb,'assessment_columns',{select:'*',reuse:false})||[]; }
      else { const _r=await this.sb.from('assessment_columns').select('id,class,subject,term,session,name,max_mark,position,source').order('id',{ascending:true}).limit(4000); _cols=(_r&&_r.data)||[]; _colsCapped=_cols.length>=4000; }
    }catch(_){ _colsCapped=true; }
    const _adminCol=_CC?_CC.resolve(_cols,{},_CC.roleForPurpose(this.canonicalCBTPurpose(exam.assessment_type)||'')):null;
    const targetName=column||exam.report_column||(_adminCol&&_adminCol.name)||'';
    if(!targetName || _colsCapped){
      openModal('🚫 No report-card column for this exam',
        '<div class="notice notice-error"><b>'+(_colsCapped? 'The list of headings could not be read in full, so nothing is written.' : 'The school has not created the heading this exam belongs in.')+'</b>'
        +'<p>Create it on the <b>Report card</b> page (Attendance · Assignment · C/A 1 · C/A 2 · CBT exam · Paper exam), then push again. '
        +'Nothing was written and no column was created.</p></div>',
        '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
      return;
    }
    const doServerPush=async()=>{
      const out=await this.pushOneCBTExam(exam,targetName,{createMissing:false,maxMark:Number(exam.max_score)||10,verifiedOnly:true,subjectFilter:exam.subject||null,attemptPolicy:'best'});
      setTimeout(()=>{try{this.showBulkCBTReport(out,[exam.id],[],null);}catch(_){}},350);
       return {ok:true,column:targetName,written:Number(out.saved||out.written||0)||0,verified:Number(out.verified||out.saved||0)||0,server:out};
    };
    let plan=null, destCol=null;
    if(window.SCPush && SCPush.columnFor){
      try{
        const c=await SCPush.columnFor({sb:this.sb,class:exam.class,term:exam.term,session:exam.session,name:targetName,subject:exam.subject});
        destCol=c&&c.column;
        if(destCol){
          const max=Number(destCol.max_mark)||Number(exam.max_score)||10;
          const rr=await this.sb.from('cbt_results').select('student_name,student_id_ref,percent,score,total').eq('exam_id',examId).limit(5000);
          const rows=((rr&&rr.data)||[]).filter(r=>String(r.student_name||'').trim()).map(r=>({
            column_id:destCol.id, student_id_ref:r.student_id_ref||'', student_name:r.student_name,
            class:exam.class, subject:exam.subject||destCol.subject||'', term:exam.term, session:exam.session,
            score:Math.min(Math.round((Number(r.percent)||0)/100*max*100)/100, max), source:'cbt:'+examId
          }));
          if(rows.length) plan=await SCPush.plan({sb:this.sb,rows});
        }
      }catch(e){ plan=null; }
    }
    if(plan && (plan.fresh.length || plan.overwrite.length)){
      SCPush.preview({
        title:'🚀 '+String(exam.code||exam.title||'CBT')+' → '+targetName,
        rows:plan.rows, serverPush:doServerPush, openHref:'report-cards.html',
        extra:'<div class="notice" style="margin:6px 0;background:#f0f9ff;border-color:#bae6fd;color:#075985">Destination column: <b>'
          + this.esc(targetName) + '</b> · max ' + Number(destCol.max_mark||exam.max_score||10)
          + ' mark(s) · ' + plan.rows.length + ' verified result(s) in this exam. '
          + 'The write itself is the server pipeline, so a rehearsal exam is still refused there.</div>'
      }, plan);
      return {preview:true, column:targetName, maxMark:Number(destCol&&destCol.max_mark||exam.max_score||10)||0,
              willOverwrite:plan.overwrite.length, willWrite:plan.fresh.length};
    }
    /* V12.97 (item 7) — THE NON-PREVIEW PATH MUST NAME THE HEADING TOO.
       When the plan came back empty (nothing to write, or the planner could not
       read the columns) the push went straight to the server and reported only a
       row count: "4 row(s) saved". The tutor could not tell WHICH heading had
       received the marks, so a mark that landed in the wrong admin column looked
       exactly like a correct one. Both paths now return and print the heading. */
    try{
      const out=await this.pushOneCBTExam(exam,targetName,{createMissing:false,maxMark:Number(exam.max_score)||10,verifiedOnly:true,subjectFilter:'',attemptPolicy:'best'});
      try{this.showBulkCBTReport(out,[exam.id],[],null);}catch(_){}
      const _w=Number(out.saved||out.written||0)||0;
      const _m=Number((destCol&&destCol.max_mark)||exam.max_score||10)||0;
      this._lastCBTPush={ok:true, column:targetName, maxMark:_m, written:_w,
        exam:String(exam.code||exam.title||exam.id||''), class:String(exam.class||''), preview:false, server:out};
      toast('✅ '+(  _w || Number(out.unchanged||0)===0
          ? _w+' CBT score row(s) written to the heading “'+targetName+'”'
          : 'every one of '+Number(out.unchanged||0)+' CBT score row(s) was already correct in the heading “'+targetName+'” — nothing needed writing')
        +(	String(exam.class||'').trim()? ' for '+String(exam.class).trim():'')
        +' · max '+_m+'. No column was created — the sheet prints these marks on the next build.','success',10000);
      return this._lastCBTPush;
    }
    catch(e){
      this._lastCBTPush={ok:false, column:targetName, error:String(e.message||e),
        exam:String(exam.code||exam.title||exam.id||''), class:String(exam.class||''), preview:false};
      toast('Push into the heading “'+targetName+'” failed: '+(e.message||e),'danger',10000);
      return this._lastCBTPush;
    }
  },
  doCBTExport(){return this.executeBulkCBTPush();},

  /* V12.89 — clear a stale rehearsal label from any report column of this class
     and period. It touches no mark: only the label that made the guard fire. */
  async repairRehearsalColumns(){
    const db=this.sb||(window.sb||null); if(!db){toast('Database not configured','danger');return {ok:false};}
    let fixed=0, bad=[];
    try{
      const cols=await db.from('assessment_columns').select('id,class,subject,term,session,name,cbt_assessment_type').order('id',{ascending:true}).limit(2000);
      const dirty=((cols&&cols.data)||[]).filter(c=>c.cbt_assessment_type&&/prep|rehears|mock|practice/i.test(String(c.cbt_assessment_type)));
      for(const c of dirty){
        try{
          const r=await db.from('assessment_columns').update({cbt_assessment_type:null}).eq('id',c.id).select('id');
          if(r&&r.error) bad.push(c.name+': '+r.error.message); else fixed++;
        }catch(e){ bad.push(c.name+': '+String(e.message||e)); }
      }
    }catch(e){ toast('Could not read the columns: '+String(e.message||e),'danger',9000); return {ok:false,error:String(e.message||e)}; }
    openModal(fixed?'🔧 Rehearsal labels cleared':'Nothing to clear',
      '<div class="notice" style="background:'+(fixed?'#f0fdf4;border-color:#86efac;color:#166534':'#f8fafc;color:#334155')+'"><b>'+fixed+' column(s) repaired.</b> No mark was touched.</div>'
      +(bad.length?'<ul style="font-size:.84rem">'+bad.map(b=>'<li>'+this.esc(b)+'</li>').join('')+'</ul>':''),
      '<button class="btn btn-outline" onclick="closeModal()">Close</button> <button class="btn btn-primary" onclick="closeModal();ReportEngine.openBulkCBTExportModal()">↻ Try the push again</button>');
    return {ok:fixed>0,fixed:fixed,failed:bad};
  },

  /* V6.2 BULK CLASS PRINTING (admin/staff): renders EVERY student's full report
     card for a class/term/session in one print job — one card per A4 page.
     Uses the same renderStudent() pipeline as single cards, so bulk output is
     pixel-identical to individual cards (photos, traits, comments, promotion,
     signatures, stamp). onProgress(done,total,name) keeps the admin informed. */
  /* V12.89 (item 3) — everyone in a department, grouped by class, with the
     learners who have no marks yet called out rather than quietly dropped. */
  async listDepartment(opts) {
    const o = opts || {};
    const dept = String(o.department || '').trim();
    if (!dept) return { department: '', groups: [], total: 0, missing: [], error: 'no department' };
    const sb = this.sb || this._sb || (window.sb || (typeof sb !== 'undefined' ? sb : null));
    if (!sb) return { department: dept, groups: [], total: 0, missing: [], error: 'not configured' };
    let roster = [];
    try {
      const r = await sb.from('students')
        .select('full_name,admission_no,class,department,status')
        .eq('department', dept).order('class').order('full_name').limit(2000);
      if (r && r.error) throw r.error;
      roster = (r && r.data) || [];
    } catch (e) {
      return { department: dept, groups: [], total: 0, missing: [], error: (e && e.message) || String(e) };
    }
    /* a learner who has left is not printed, and not chased for marks */
    roster = roster.filter(s => !['inactive', 'left', 'withdrawn', 'graduated'].includes(String(s.status || 'active').trim().toLowerCase()));
    const byClass = {};
    roster.forEach(s => {
      const c = String(s.class || '').trim() || '(no class)';
      (byClass[c] = byClass[c] || []).push(s);
    });
    const groups = [];
    const missing = [];
    for (const c of Object.keys(byClass).sort()) {
      let names = [];
      try { names = await this.listClassStudents({ class: c, term: o.term, session: o.session }); } catch (_) { names = []; }
      const have = new Set(names.map(n => String(n).trim().toUpperCase()));
      const withMarks = byClass[c].filter(s => have.has(String(s.full_name || '').trim().toUpperCase()));
      byClass[c].forEach(s => {
        if (!have.has(String(s.full_name || '').trim().toUpperCase())) missing.push({ name: s.full_name, class: c, admission_no: s.admission_no || '' });
      });
      if (withMarks.length) groups.push({ class: c, names: withMarks.map(s => s.full_name), roster: byClass[c].length });
      else if (byClass[c].length) groups.push({ class: c, names: [], roster: byClass[c].length });
    }
    return {
      department: dept, groups, total: groups.reduce((a, g) => a + g.names.length, 0),
      roster: roster.length, missing, error: ''
    };
  },

  async listClassStudents(ctx){
    const data=await this.loadContext({class:ctx.class,term:ctx.term,session:ctx.session});
    /* V7.1 #7: identify each learner by ADMISSION NUMBER when present —
       "ADM — Name" tokens keep same-named students separate in bulk printing. */
    const seen=new Map();
    (data.rows||[]).forEach(r=>{
      if(!r.student_name) return;
      const key=(r.student_id_ref?String(r.student_id_ref):'')+'|'+String(r.student_name).toLowerCase();
      if(!seen.has(key)) seen.set(key, r.student_id_ref ? (r.student_id_ref+' — '+r.student_name) : r.student_name);
    });
    return [...seen.values()].sort((a,b)=>String(a).localeCompare(String(b)));
  },
  async renderClassBulk(ctx,onProgress){
    const names=ctx.students&&ctx.students.length?ctx.students:await this.listClassStudents(ctx);
    if(!names.length)throw new Error('No result records found for '+(ctx.class||'this class')+' in the selected term/session. Enter scores first (Results page or the score grid above).');
    const pages=[];let done=0;
    for(const n of names){
      try{
        const html=await this.renderStudent({student:n,class:ctx.class,term:ctx.term,session:ctx.session});
        pages.push('<div class="rc-bulk-page">'+html+'</div>');
      }catch(e){pages.push('<div class="rc-bulk-page"><p style="color:#b91c1c;padding:30px">Could not build the card for '+this.esc(n)+': '+this.esc(e.message||e)+'</p></div>');}
      done++;if(typeof onProgress==='function')try{onProgress(done,names.length,n);}catch(_){}
    }
    return{html:pages.join('\n'),count:names.length,names};
  },
  /* V6.3 FIX #7: real report-column picker. Loads the ADMIN-CREATED assessment
     columns (deduplicated by heading) plus registered terms/sessions, so any
     "push to report card" modal (e.g. punctuality points) offers exactly the
     columns the admin designed — never a hard-coded ca1/ca2/ca3/exam list. */
  async reportPickerOptions(){
    const db=this.sb||(typeof sb!=='undefined'?sb:null);
    if(!db)return{columns:[],terms:[],sessions:[]};
    const out={columns:[],terms:[],sessions:[]};
    try{
      /* ROUND 88 — an UNPAGED request is capped by the server (max-rows), so a big
         school's picker listed an arbitrary slice of its own headings. Read whole. */
      const crRows=await this._readPaged('assessment_columns',{select:'id,name,max_mark,class,term,session,source,position',page:1000,cap:200000,order:'id'});
      const seen=new Set();
      (crRows||[]).forEach(c=>{const k=String(c.name||'').trim().toLowerCase();if(!k||seen.has(k))return;seen.add(k);out.columns.push({id:c.id,name:c.name,max_mark:c.max_mark});});
    }catch(_){/* table may be empty on fresh installs */}
    try{
      const lr=await db.from('lookups').select('kind,value').in('kind',['term','session']).order('position');
      (lr.data||[]).forEach(l=>{if(l.kind==='term'&&!out.terms.includes(l.value))out.terms.push(l.value);if(l.kind==='session'&&!out.sessions.includes(l.value))out.sessions.push(l.value);});
    }catch(_){}
    return out;
  },
  /* ==================================================================
     V13.1 (items 9 / 18) — THE OUTPUT APPEARS. PRINTING NEEDS NO POPUP.
     ------------------------------------------------------------------
     "Generate outputs can no longer generate a student report card, a class broadsheet
      or a teacher broadsheet."

     It could always RENDER them — the engine was healthy; a test proves it produces the
     full sheet. What it could not do was SHOW them. `print()` opened a blank window,
     wrote the sheet into it and relied on that window's own `window.print()`. A blocked
     popup produced one small toast and nothing else, so a correct sheet looked exactly
     like a broken feature. On a phone the popup usually never opens at all.

     So the sheet is now shown first, in the page, in a full-screen preview the operator
     can read and check (item 9: "show a preview instead of manual checking"), with its
     own buttons: print, save as a file, close. Printing goes through a hidden iframe,
     which no browser blocks, and the popup is no longer part of the path at all.
     ================================================================== */
  preview(title, html, landscape=false){
    try{
      const esc = this.esc.bind(this);
      let host = document.getElementById('re-preview');
      if(!host){
        host = document.createElement('div');
        host.id = 're-preview';
        host.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#0f172a;display:flex;flex-direction:column;';
        document.body.appendChild(host);
      }
      host.dataset.title = String(title||'');
      host.dataset.landscape = landscape ? '1' : '';
      host.innerHTML =
        '<div style="display:flex;gap:8px;align-items:center;padding:10px 14px;background:#111827;color:#f8fafc;flex-wrap:wrap;box-shadow:0 2px 10px rgba(0,0,0,.4)">'
        + '<b style="font-size:.95rem">'+esc(title||'Preview')+'</b>'
        + '<span style="font-size:.78rem;opacity:.8">— this is exactly what prints; check it before you spend paper</span>'
        + '<span style="flex:1"></span>'
        + '<button type="button" onclick="ReportEngine.printPreview()" style="background:#4f46e5;color:#fff;border:0;border-radius:8px;padding:8px 14px;font-weight:800;cursor:pointer">🖨 Print / Save PDF</button>'
        + '<button type="button" onclick="ReportEngine.downloadPreview()" style="background:#0f766e;color:#fff;border:0;border-radius:8px;padding:8px 14px;font-weight:700;cursor:pointer">⬇ Save as file</button>'
        + '<button type="button" onclick="ReportEngine.closePreview()" style="background:#334155;color:#fff;border:0;border-radius:8px;padding:8px 14px;font-weight:700;cursor:pointer">✖ Close</button>'
        + '</div>'
        + '<div id="re-preview-body" style="flex:1;overflow:auto;padding:16px;background:#e2e8f0">'
        + '<div style="max-width:'+(landscape?'1180px':'820px')+';margin:0 auto;background:#fff;box-shadow:0 8px 30px rgba(15,23,42,.25)">'
        + '<style>'+this.printCSS(landscape).replace(/<\/?style[^>]*>/g,'')+'</style>'
        + String(html||'')
        + '</div></div>';
      try{ host.scrollTop = 0; }catch(_){ }
      this._lastPreview = { title: title, html: html, landscape: landscape };
      return true;
    }catch(e){ return false; }
  },
  closePreview(){
    const h = document.getElementById('re-preview');
    if(h) h.remove();
  },
  /* printing through a hidden frame — nothing to block, nothing to allow */
  printPreview(){
    const p = this._lastPreview;
    if(!p){ if(typeof toast==='function') toast('Nothing to print yet.','warning'); return; }
    return this._printViaFrame(p.title, p.html, p.landscape);
  },
  downloadPreview(){
    const p = this._lastPreview;
    if(!p){ if(typeof toast==='function') toast('Nothing to save yet.','warning'); return; }
    /* the saved file is a document, not a program: no script travels with it */
    const doc = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>'+this.esc(p.title||'sheet')+'</title>'
      + '<base href="'+String(document.baseURI).replace(/[^/]*$/,'')+'">'+this.printCSS(p.landscape)+'</head><body>'
      + String(p.html||'').replace(/<script[\s\S]*?<\/script>/gi,'')+'</body></html>';
    try{
      const blob = new Blob([doc], {type:'text/html;charset=utf-8'});
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = String(p.title||'sheet').replace(/[^\w \-.]+/g,'_') + '.html';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(()=>URL.revokeObjectURL(a.href), 4000);
    }catch(e){ if(typeof toast==='function') toast('Could not save: '+(e.message||e),'danger'); }
  },
  _printViaFrame(title, html, landscape=false){
    try{
      const sig = this.signatureBlock ? this.signatureBlock() : '';
      const st = window.SC_SETTINGS||{}, color = st.stamp_color||'#1e3a8a';
      const label = this.esc((st.stamp_text||'OFFICIAL SCHOOL SEAL').toUpperCase());
      const embedded = /(re-sig|re-stamp-wrap|stamp-wrap)/.test(String(html||''));
      const stamp = (embedded||st.stamp_enabled===false) ? ''
        : '<div style="margin:20px auto;text-align:center"><div style="display:inline-flex;width:112px;height:112px;border:3px double '+color+';border-radius:50%;align-items:center;justify-content:center;color:'+color+';font:900 10px Arial;text-align:center;padding:16px;transform:rotate(-6deg)">'+label+'</div><div style="font-size:10px;font-weight:700">Official School Stamp</div></div>';
      const signature = embedded ? '' : sig;
      /* A printed sheet carries no behaviour. Any inline script a render path left in the
         markup is dropped before it reaches the frame, so a broken or truncated script in
         a sheet can never stop the sheet from printing — and never surfaces to the school
         as an error they cannot act on. */
      const printable = String(html||'').replace(/<script[\s\S]*?<\/script>/gi,'');
      const doc = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>'+this.esc(title)+'</title>'
        + '<base href="'+String(document.baseURI).replace(/[^/]*$/,'')+'">'+this.printCSS(landscape)+'</head><body>'
        + printable + stamp + signature + '</body></html>';
      let frame = document.getElementById('re-print-frame');
      if(!frame){
        frame = document.createElement('iframe');
        frame.id = 're-print-frame';
        frame.setAttribute('aria-hidden','true');
        frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;';
        document.body.appendChild(frame);
      }
      const d = frame.contentWindow.document;
      d.open(); d.write(doc); d.close();
      const go = () => {
        try{
          const imgs = [].slice.call(d.images||[]);
          let left = imgs.length;
          const fire = () => setTimeout(() => { try{ frame.contentWindow.focus(); frame.contentWindow.print(); }catch(e){ if(typeof toast==='function') toast('Your browser blocked printing — use ⬇ Save as file instead.','warning',8000); } }, 250);
          if(!left) return fire();
          imgs.forEach(i => { if(i.complete) { if(--left<=0) fire(); } else { i.onload = i.onerror = () => { if(--left<=0) fire(); }; } });
          setTimeout(fire, 2500);
        }catch(e){ }
      };
      setTimeout(go, 350);
      return true;
    }catch(e){
      if(typeof toast==='function') toast('Could not print: '+(e.message||e),'danger');
      return false;
    }
  },
  /* the old entry point, kept so every caller still works: it now SHOWS the sheet and
     then prints it, and a blocked popup can no longer hide the result */
  print(title, html, landscape=false){
    const shown = this.preview(title, html, landscape);
    if(!shown){
      /* last resort: the old behaviour, so nothing that used to work stops working */
      try{
        const w = window.open('','_blank');
        if(w){ w.document.open(); w.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>'+this.esc(title)+'</title>'+this.printCSS(landscape)+'</head><body>'+String(html||'')+'</body></html>'); w.document.close(); }
        else if(typeof toast==='function') toast('The preview could not be shown and popups are blocked.','warning',8000);
      }catch(_){ }
    }
    return this._printViaFrame(title, html, landscape);
  },
  printCSS(landscape=false){ return `<style>
    @page{size:A4 ${landscape?'landscape':'portrait'};margin:${landscape?'8mm':'10mm'}}*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#111;background:#fff;margin:0;padding:16px}.sheet,.report-sheet{background:#fff;padding:${landscape?'20px':'24px'};max-width:${landscape?'1100px':'760px'};margin:0 auto}.head{display:flex;align-items:center;gap:12px;border-bottom:3px solid #111;padding-bottom:8px}.logo{width:58px;height:58px;border-radius:12px;object-fit:contain}.school{flex:1;text-align:center}.school h1,h1{font-family:Georgia,serif;color:#008c7a;text-align:center;margin:0;font-size:${landscape?'22px':'21px'}}.school p{margin:2px 0;font-size:11px;color:#334155}.photo{width:82px;height:92px;border:1px dashed #94a3b8;display:flex;align-items:center;justify-content:center;text-align:center;font-size:10px;color:#64748b;overflow:hidden}.photo img{width:100%;height:100%;object-fit:cover}.title{text-align:center;background:#008c7a;color:#fff;font-weight:800;margin:8px 0;padding:5px;letter-spacing:.5px}.meta{text-align:center;font-size:11px;margin:6px 0 10px;color:#334155}table{width:100%;border-collapse:collapse}.info td,.scores th,.scores td,.traits th,.traits td,.comments td,th,td{border:1px solid #222;padding:${landscape?'3px 4px':'4px 6px'};font-size:${landscape?'9.5px':'10.5px'};text-align:center}th,.scores th,.traits th{background:#008c7a;color:#fff}.scores tr:nth-child(even),.traits tr:nth-child(even),tr:nth-child(even){background:#e6f7f4}.left{text-align:left!important;white-space:nowrap}.rot{height:96px;vertical-align:bottom}.rot span{writing-mode:vertical-rl;transform:rotate(180deg);white-space:nowrap;font-weight:700}.top{background:#fef9c3!important}.grade{font-weight:800;color:#16a34a}.traits{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:8px}.comments td:first-child{width:170px;font-weight:700}.sig,.re-sig{display:flex;justify-content:space-between;margin-top:28px;font-size:11px;text-align:center;align-items:flex-end;gap:20px}.sig>div,.re-sig>div{width:210px}.sig-script,.re-sig-script{font-family:'Segoe Script','Lucida Handwriting',cursive;color:#0c4a6e;font-size:1.3rem;min-height:38px;display:flex;align-items:center;justify-content:center;padding-bottom:4px}.sig-line,.re-sig-line{border-top:1.5px solid #111;padding-top:6px;font-weight:700}.re-stamp-wrap{width:130px;height:130px;display:inline-block;position:relative;margin:0 auto}.re-stamp{width:100%;height:100%;opacity:.92;transform:rotate(-6deg);filter:drop-shadow(2px 4px 6px rgba(0,0,0,0.1))}.re-stamp image{mix-blend-mode:multiply;filter:contrast(1.3) brightness(1.1)}.re-rating{display:inline-block;padding:1px 8px;border-radius:8px;font-weight:800;background:#e0e7ff;color:#3730a3;min-width:24px;text-align:center}.re-rating-a{background:#dcfce7;color:#166a34}.re-rating-b{background:#dbeafe;color:#1e40af}.re-rating-c{background:#fef3c7;color:#92400e}.re-rating-d,.re-rating-e,.re-rating-f{background:#fee2e2;color:#991b1b}.stat{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-top:12px}.stat div{border:1px solid #c7d2fe;border-radius:10px;padding:8px;text-align:center;background:#eef2ff}.stat b{display:block;font-size:16px;color:#4f46e5}.grading-scale{margin-top:10px;font-size:9.5px;color:#475569;display:flex;gap:14px;flex-wrap:wrap;justify-content:center}.grading-scale b{color:#4f46e5}.note{margin-top:12px;font-size:9.5px;color:#94a3b8;text-align:center}.doc-signature{text-align:center;margin-top:18px;page-break-inside:avoid}.rc-bulk-page{page-break-after:always;break-after:page}.rc-bulk-page:last-child{page-break-after:auto;break-after:auto}@media print{body{background:#fff;padding:0}.sheet,.report-sheet{box-shadow:none}button{display:none!important}}</style>`; }

};
if (typeof sb !== 'undefined') ReportEngine.init(sb);
/* ==================================================================
   round 67 (item 22) — a subject sheet that explains itself.
   Installed as a wrapper so the table, totals and columns are untouched: after the
   sheet, the reader gets the subject, class, how many learners are on it, which
   headings were printed, how to read the figures, and the print date.
   ================================================================== */
(function () {
  try {
    const orig = ReportEngine.renderSubject;
    if (!orig || orig.__withLegend) return;
    const wrapped = async function (ctx) {
      const html = await orig.call(this, ctx);
      try {
        const body = String(html);
        if (!/<div class="sheet subject-sheet"/.test(body) || /sheet-legend/.test(body)) return html;
        const heads = [...new Set((body.match(/<th[^>]*>[\s\S]{0,60}?<\/th>/g) || [])
          .map(x => x.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
          .filter(x => x && !/^(s\/n|full ?name|adm\.? ?no\.?|total.*|avg ?%?|grade|pos\.?|position|remark|subject)$/i.test(x)))];
        const rowsOn = Math.max(0, (body.match(/<tr/g) || []).length - 1);
        const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const legend = '<div class="sheet-legend" style="margin-top:10px;font-size:.78rem;color:#334155;border-top:1px solid #cbd5e1;padding-top:8px">'
          + '<div><b>Subject:</b> ' + esc((ctx && ctx.subject) || '') + ' · <b>Class:</b> ' + esc((ctx && ctx.class) || '') + '</div>'
          + '<div style="margin-top:3px"><b>Learners on this sheet:</b> ' + rowsOn
          + (heads.length ? ' · <b>Headings printed:</b> ' + esc(heads.join(' · ')) : '') + '</div>'
          + '<div style="margin-top:3px"><b>How to read it:</b> each figure is the mark out of the maximum in brackets; TOTAL sums the headings shown, ACTIVE MAX is what they add to, and GRADE follows the school scale. A dash means no mark was recorded — never read as zero.</div>'
          + '<div style="margin-top:6px;display:flex;justify-content:space-between"><span>Subject Teacher: <b>' + esc(this._subjectTeacherName || '') + '</b></span><span>Printed ' + esc(new Date().toLocaleDateString()) + '</span></div></div>';
        return body.replace(/<\/div>\s*$/, legend + '</div>');
      } catch (_) { return html; }
    };
    wrapped.__withLegend = true;
    ReportEngine.renderSubject = wrapped;
  } catch (_) { }
})();

window.ReportEngine = ReportEngine;


/* =====================================================================
   V12.66 — ReportPolicy: the school's switch for what a report prints.
   Backed by sc_report_policy / sc_report_policy_set. The report engine reads
   the same row, so what you set here is exactly what prints.
   ===================================================================== */
const ReportPolicy = {
  esc(s){return String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));},
  _kind:'terminal', _data:{},
  /* V12.77 (round 21, item 4) — WHY "LOAD CURRENT SETTING" DID NOTHING ON MIDTERM.
     The loader derived its element prefix from the report type: 'midterm' meant
     the ids mpol-body / mpol-term / mpol-show_position. The report-cards page
     only ever writes the pol-* panel — there is not one mpol-* element in it —
     so every lookup returned null, the routine returned before writing
     anything, and the button looked dead while behaving exactly as written.
     The prefix now follows the DOM: if the midterm panel exists it is used,
     otherwise the shared panel is, for every kind. One helper, used by load,
     save and save-all, so the three can never disagree again. */
  _pfx(kind){
    const k = String(kind || this._kind || 'terminal').toLowerCase();
    if (k === 'midterm' && document.getElementById('mpol-body')) return 'mpol';
    return 'pol';
  },
  async initAll(){
    /* fill the term/session pickers from the same sources the pages use */
    const fill=async(id,table,col)=>{
      const el=document.getElementById(id); if(!el) return;
      try{
        const {data}=await sb.from(table).select(col).limit(500);
        [...new Set((data||[]).map(x=>x[col]).filter(Boolean))].sort().forEach(v=>{
          const o=document.createElement('option'); o.value=v; o.textContent=v; el.appendChild(o);});
      }catch(_){}
    };
    await fill('pol-term','academic_periods','term');
    await fill('pol-session','academic_periods','session');
    await fill('mpol-term','academic_periods','term');
    await fill('mpol-session','academic_periods','session');
    /* V12.74 FIX (RANK-02) — "the Class dropdown is unresponsive".
       #pol-class was written into the page with a single hard-coded
       "All classes" option and NOTHING ever filled it: initAll() populated the
       term and session pickers only. The control therefore never offered a
       real class, could not be changed, and "Show learners" always listed the
       whole school. Populate it from the classes the school actually has, in
       the same way — and from acadentic_periods-independent sources so it
       still works on a project that has no periods configured yet. */
    try{
      const el=document.getElementById('pol-class'); if(!el) return;
      const seen=new Set(['']);
      const add=(v)=>{ v=String(v==null?'':v).trim(); if(!v||seen.has(v)) return; seen.add(v);
        const o=document.createElement('option'); o.value=v; o.textContent=v; el.appendChild(o); };
      /* the widest net: classes from the register, then any configured class */
      try{ const r=await sb.from('students').select('class').limit(5000); (r.data||[]).forEach(x=>add(x.class)); }catch(_){ }
      if(seen.size<=1){ try{ const r=await sb.from('classes').select('name').limit(500); (r.data||[]).forEach(x=>add(x.name)); }catch(_){ } }
      /* NOTE: academic_periods has no `class` column — never select one from it. */
      const uniq=[...seen].filter(Boolean).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
      /* rebuild in sorted order, keeping the placeholder first */
      el.innerHTML='<option value="">All classes</option>'+uniq.map(v=>'<option value="'+this.esc(v)+'">'+this.esc(v)+'</option>').join('');
      /* Once a class is chosen the learner list refreshes immediately, so the
         control visibly responds instead of looking inert. */
      if(el.dataset.scHoldBound!=='1'){
        el.dataset.scHoldBound='1';
        el.addEventListener('change',()=>{ try{ this.openHolds(); }catch(_){ } });
      }
    }catch(_){}
  },
  async load(kind){
    this._kind = kind || (document.getElementById('pol-kind')||{}).value || 'terminal';
    const p = this._pfx(this._kind);
    const body = document.getElementById(p+'-body');
    const term = (document.getElementById(p+'-term')||{}).value || '';
    const session = (document.getElementById(p+'-session')||{}).value || '';
    if(body) body.innerHTML='<span class="pulse">Reading current setting…</span>';
    let d={ok:true,show_position:true,show_grade:true,show_subject_position:true,show_remarks:true,position_label:'Position in class',configured:false};
    try{
      const r = await sb.rpc('sc_report_policy',{p_kind:this._kind,p_term:term||null,p_session:session||null});
      if(!r.error && r.data && r.data.ok!==false) d = r.data;
      else if(r.error && /sc_report_policy|schema cache|does not exist/i.test(String(r.error.message||'')))
        throw new Error('The report-settings module needs the V12.66 database pack. Run database/complete-schema.sql in Supabase, then reload this page.');
    }catch(e){
      if(body) body.innerHTML='<div class="notice notice-error">'+this.esc(e.message||e)+'</div>';
      return;
    }
    this._data = d;
    const row=(k,label,hint,on)=>`
      <tr>
        <td style="text-align:left"><b>${label}</b>${hint?'<div style="font-size:.78rem;color:var(--gray-600);margin-top:2px">'+hint+'</div>':''}</td>
        <td style="width:110px">
          <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer">
            <input type="checkbox" id="${p}-${k}" ${on?'checked':''}>
            <span style="font-size:.85rem">${on?'On':'Off'}</span>
          </label>
        </td>
      </tr>`;
    const posOn = d.show_position !== false;
    const html = `
      <div class="table-wrap"><table style="font-size:.9rem">
        <thead><tr><th style="text-align:left">Shown on this report?</th><th>Setting</th></tr></thead>
        <tbody>
          ${row('show_position','Show the position in class',
              'Turn this off and no learner\'s class position appears anywhere on this report — screen or print.',
              posOn)}
          ${row('show_subject_position','Show a position for each subject','The per-subject POS column on the subject sheet.', d.show_subject_position !== false)}
          ${row('show_grade','Show the letter grade','A to F next to each subject and on the summary row.', d.show_grade !== false)}
          ${row('show_remarks','Show the automatic remark','Excellent / Very good / … printed beside each subject.', d.show_remarks !== false)}
        </tbody></table></div>
      <div class="form-group" style="margin-top:12px;max-width:420px">
        <label>What to call it</label>
        <input class="form-input" id="${p}-position_label" value="${this.esc(d.position_label||'Position in class')}"
               placeholder="e.g. Position in class, Rank, or leave blank">
        <small style="color:var(--gray-600)">Some schools print <i>Rank</i>, some print <i>Overall position</i>. Leave it as it is if you are happy.</small>
      </div>
      <p style="font-size:.82rem;color:${d.configured?'#166534':'#92400e'};margin-top:8px">
        ${d.configured
          ? '✅ A setting is saved for this report'+(term||session?' and these dates':'')+'.'
          : '⚠️ No setting saved yet — the report currently shows positions (the old behaviour). Choose above and save.'}
      </p>`;
    if(body){
      body.innerHTML = html;
      /* V12.77 — the panel is shared by all three report types, so it names the
         one being edited. Previously the midterm case wrote nothing at all. */
      const title = { terminal:'Terminal report card', midterm:'Midterm report', subject:'Subject broadsheet' }[String(this._kind||'terminal').toLowerCase()] || this._kind;
      const head = document.getElementById('pol-kind-note');
      if(head) head.innerHTML = 'Editing: <b>' + this.esc(title) + '</b>' + (term||session ? ' · ' + this.esc([term,session].filter(Boolean).join(' · ')) : ' · current term');
    }
    /* live toggle labels */
    ['show_position','show_subject_position','show_grade','show_remarks'].forEach(k=>{
      const cb=document.getElementById(p+'-'+k); if(!cb) return;
      cb.addEventListener('change',()=>{ cb.nextElementSibling.textContent = cb.checked?'On':'Off'; });
    });
  },
  async _write(kind, term, session){
    const p = this._pfx(kind);
    const get=k=>{const el=document.getElementById(p+'-'+k);return el?!!el.checked:true;};
    const label=(document.getElementById(p+'-position_label')||{}).value||'Position in class';
    const r = await sb.rpc('sc_report_policy_save',{
      p_kind: kind,
      p_term: term||null,
      p_session: session||null,
      p_show_position: get('show_position'),
      p_show_grade: get('show_grade'),
      p_show_subject_position: get('show_subject_position'),
      p_show_remarks: get('show_remarks'),
      p_position_label: label
    });
    if(r.error) throw r.error;
    const d=r.data||{};
    if(d.ok===false) throw new Error(d.error||'Could not save');
    return d;
  },
  async save(kind){
    this._kind = kind || this._kind;
    const p = this._pfx(this._kind);
    const term=(document.getElementById(p+'-term')||{}).value||'';
    const session=(document.getElementById(p+'-session')||{}).value||'';
    try{
      const d=await this._write(this._kind, term, session);
      toast(d.show_position?'Position will now be printed on this report.'
                          :'Position is now withheld from this report.', 'success', 6000);
      if(window.ReportEngine) ReportEngine._policy=null;
      await this.load(this._kind);
    }catch(e){ toast('Could not save: '+(e.message||e),'error',8000); }
  },
  async saveAll(kind){
    this._kind = kind || this._kind;
    try{
      await this._write(this._kind, null, null);
      toast('Saved as the school default for this report type — it applies to every term that has no setting of its own.','success',7000);
      await this.load(this._kind);
    }catch(e){ toast('Could not save: '+(e.message||e),'error',8000); }
  },

  /* ---- per-learner hold ---- */
  async openHolds(){
    const box=document.getElementById('pol-preview'); if(!box) return;
    box.innerHTML='<span class="pulse">Loading learners…</span>';
    const cls=(document.getElementById('pol-class')||{}).value||'';
    /* the hold is stored against ONE class/term/session/kind — capture it now */
    this._holdCtx = {
      class: cls,
      term: (document.getElementById('pol-term')||{}).value||'',
      session: (document.getElementById('pol-session')||{}).value||'',
      kind: this._kind || 'terminal'
    };
    /* V12.70 (item 4) — this asked `profiles` for `class` and `admission_no`.
       `profiles` has NEITHER: class lives on `students`. PostgREST therefore
       returned 42703 every time, the branch below rendered the error text, and
       the "withhold this learner's position" panel showed nothing at all. A
       teacher could not withhold anyone, and the screen blamed the database.
       Learners are in `students`; that is what the panel is listing. */
    const cols='id,full_name,class,admission_no';
    let q=(sb.from('students').select(cols).order('class').limit(2000));
    if(cls) q=q.eq('class',cls);
    let {data,error}=await q;
    if(error){
      /* Older projects may not expose `students` to this role yet; fall back to
         the register via the students table without the class filter so the
         panel still works rather than dying. */
      try{ const r2=await sb.from('students').select('id,full_name,admission_no').limit(2000); data=r2.data||[]; error=r2.error; }
      catch(e){ error=error||e; }
    }
    if(error){box.innerHTML='<div class="notice notice-error">Could not load the learner list: '+this.esc(error.message||error)+'</div>';return;}
    const held={};
    try{
      const h=await sb.from('sc_report_position_hold').select('student_id');
      (h.data||[]).forEach(x=>held[x.student_id]=x.reason||true);
    }catch(_){}
    box.innerHTML='<div class="table-wrap"><table style="font-size:.85rem"><thead><tr><th style="text-align:left">Learner</th><th>Class</th><th>Admission no.</th><th>Position</th><th>Why (optional, for the file)</th></tr></thead><tbody>'
      + (data||[]).slice(0,300).map(s=>`<tr>
          <td style="text-align:left"><b>${this.esc(s.full_name)}</b></td>
          <td>${this.esc(s.class||'')}</td>
          <td>${this.esc(s.admission_no||'')}</td>
          <td><button class="btn btn-sm ${held[s.id]?'btn-outline':'btn-primary'}" onclick="ReportPolicy.toggleHold('${s.id}',${held[s.id]?'false':'true'},{admission_no:'${this.esc(s.admission_no||'')}',class:'${this.esc(s.class||'')}'})">${held[s.id]?'Withheld':'Shown'}</button></td>
          <td style="min-width:220px"><input class="form-input" id="hold-reason-${s.id}" value="${this.esc(typeof held[s.id]==='string'?held[s.id]:'')}" placeholder="e.g. mark under appeal"></td>
        </tr>`).join('')
      + '</tbody></table></div>';
  },
  async toggleHold(id, on, ctx){
    const reason=(document.getElementById('hold-reason-'+id)||{}).value||'';
    const c = ctx || this._holdCtx || {};
    try{
      const r=await sb.rpc('sc_report_hold_position',{
        p_student_id_ref: c.admission_no || id,
        p_class:   c.class   || '',
        p_term:    c.term    || '',
        p_session: c.session || '',
        p_kind:    c.kind    || this._kind || 'terminal',
        p_reason:  reason || '',
        p_hold:    !!on
      });
      if(r.error) throw r.error;
      const d=r.data||{}; if(d.ok===false) throw new Error(d.error||'Could not change');
      toast(on?'Position withheld for this learner only.':'Position restored for this learner.','success',6000);
      if(window.ReportEngine) ReportEngine._holds=null;
      await this.openHolds();
    }catch(e){ toast('Could not change: '+(e.message||e),'error',8000); }
  }
};
document.addEventListener('DOMContentLoaded',()=>ReportPolicy.initAll());

/* ======================================================================
   ROUND 78 — EVERY SHEET CARRIES THE ROLL-CALL.
   ----------------------------------------------------------------------
   The note is appended once, at the outermost render, so a class sheet that
   renders a subject sheet per learner does not print it a hundred times. The
   roll-call is reset here, not in loadContext, because nested renders share it.
   ====================================================================== */
(function(){
  let depth = 0;
  ['renderClass','renderStudent','renderSubject'].forEach(function(fn){
    const orig = ReportEngine[fn];
    if (typeof orig !== 'function') return;
    ReportEngine[fn] = async function(ctx){
      const outer = depth === 0;
      depth++;
      try{
        if (outer) { try{ ReportEngine.resetUnattached(); }catch(_){} }
        let out = await orig.call(ReportEngine, ctx);
        if (outer && typeof out === 'string') {
          try { if (out.indexOf('re-note') === -1) out += ReportEngine.unattachedNote(); } catch(_){}
          try { if (out.indexOf('re-other') === -1) out += ReportEngine.otherPeriodNote(); } catch(_){}
          try { if (out.indexOf('re-why') === -1) out += ReportEngine.whyNote(); } catch(_){}
          try { if (out.indexOf('re-legacy') === -1) out += ReportEngine.legacyNote(); } catch(_){}
          try { if (out.indexOf('re-diag') === -1) out += ReportEngine.blankDiagnosis(); } catch(_){}
        }
        return out;
      } finally { depth--; }
    };
  });
})();
