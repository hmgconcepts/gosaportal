/* ====================================================================
   notifications.js — School Connect V12.22 Robust Notifications
   ----------------------------------------------------------------------------
   BEFORE: bell worked but no clear, no auto-popup on new notifications,
   push popup only via SW, no cleared_by handling.

   AFTER (from Adewale Classroom V49, adapted to School Connect):
   - clearOne(id) and clearAll() via RPC notif_clear(p_ids)
     Own rows deleted, shared broadcast hidden for me only via cleared_by
   - Auto-popup: when new notification arrives (realtime or 30s poll),
     bell dropdown opens by itself so impossible to miss, even on fresh
     install — via _seenKey + _maybeAutoPopup + openDropdown
   - In-app live tray + SW push popup when installed and tab not visible
   - Every notification clickable and leads somewhere (linkFor)
   - Per-item clear buttons in dropdown + page list
   - Page list has Mark all read + Clear all buttons
   - Push notifications automatically pop up on devices when installed:
     via service worker showNotification + broadcast() + ensure subscription
     re-registered on init if permission granted (idempotent)
   - Message badge also refreshed (sc_message_unread)

   Robust, self-contained, all-inclusive, seamless — free-tier only.
   ==================================================================== */
const Notifications = {
  sb: null,
  sw: null,
  permission: 'default',
  bellBound: false,
  _uid: '',
  _esc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); },

  async init(supabaseClient, serviceWorkerRegistration){
    this.sb = supabaseClient;
    this.sw = serviceWorkerRegistration||null;
    if('Notification' in window) this.permission = Notification.permission;
    this.bindBell();
    /* V12.82 — the local session names the user; ask the network only if there is none. */
    try{
      if(window.SCNet&&SCNet.session){ const r=await SCNet.session(this.sb);
        this._uid=(r&&((r.user&&r.user.id)||(r.session&&r.session.user&&r.session.user.id)))||''; }
      if(!this._uid){ const r=await this.sb.auth.getUser(); this._uid=(r.data&&r.data.user&&r.data.user.id)||''; }
    }catch(_){ this._uid=this._uid||''; }
    await this.startRealtimeListener();
    /* V12.87 — the badge counts notifications AND announcements, otherwise a
       learner with three unread school notices saw no badge at all. */
    try{ await this.unreadTotal(); }catch(_){ await this.refreshUnreadCount(); }
    /* V12.82 — ONE scheduler, ONE small query, every two minutes, and none of
       it while the tab is hidden or the exam page is telling us to be quiet.
       (This was a 50-row select plus a /user round trip every 30 seconds for
       every signed-in learner — the largest single consumer of the free tier's
       disk-IO budget during an evening of home prep exams.) */
    /* The 2-minute tick stays on the one-call bundle for the notification
       count (that is the cheap path on a free-tier project); the announcements
       count joins it only while the tab is actually visible, and never on the
       exam page. */
    const tick=()=>{ if(document.visibilityState==='hidden') return;
      /* never poll while a paper is being sat: cbt-exam.html raises SCNet's
         exam mode, and the 60-second marker keeps it quiet across a reload. */
      try{ if(window.SCNet&&SCNet.isExamMode&&SCNet.isExamMode()) return; }catch(_){}
      try{ const t=Number(localStorage.getItem('sc-exam-mode')||0); if(t&&Date.now()-t<3600000) return; }catch(_){}
      this.unreadTotal().catch(()=>{}); };
    if(window.SCNet&&SCNet.poll){ SCNet.poll('bell', tick, 120000); }
    else if(!this._pollTimer) this._pollTimer=setInterval(tick,120000);
    if(this.permission==='granted'){ try{ await this.subscribeToPush(); }catch(_){} }
    try{ this.loadDropdownItems(); }catch(_){}
    try{ await this.renderPageList(); }catch(_){}
    return this;
  },

  async requestPermission(){
    if(!('Notification' in window)){ toast('Push notifications not supported on this browser.','warning'); return false; }
    if(this.permission==='granted') return true;
    if(this.permission==='denied'){ toast('Notifications are blocked. Enable them in browser settings.','warning'); return false; }
    const res=await Notification.requestPermission();
    this.permission=res;
    if(res==='granted'){ await this.subscribeToPush(); toast('🔔 Notifications enabled!','success'); return true; }
    return false;
  },

  async subscribeToPush(){
    if(!this.sw||!this.sw.pushManager) return;
    try{
      const VAPID_PUBLIC=(window.SC&&window.SC.VAPID_PUBLIC)||'BAd-default-Pub-Key-Replaced-At-Deploy';
      let sub=await this.sw.pushManager.getSubscription();
      if(!sub) sub=await this.sw.pushManager.subscribe({userVisibleOnly:true, applicationServerKey:urlBase64ToUint8Array(VAPID_PUBLIC)});
      if(this.sb){
        const {data:{user}}=await this.sb.auth.getUser();
        if(user){
          await this.sb.from('push_subscriptions').upsert({
            user_id:user.id,
            subscription:JSON.stringify(sub),
            user_agent:navigator.userAgent.slice(0,200),
            updated_at:new Date().toISOString()
          });
        }
      }
    }catch(e){ console.warn('[Notifications] push subscribe failed:',e.message); }
  },

  bindBell(){
    if(this.bellBound) return;
    const bell=document.getElementById('notif-bell');
    if(!bell) return;
    this.bellBound=true;
    bell.style.cursor='pointer';
    bell.setAttribute('role','button');
    bell.setAttribute('aria-label','Open notifications');
    bell.setAttribute('tabindex','0');
    const onToggle=e=>{
      e.preventDefault(); e.stopPropagation();
      this.toggleDropdown();
      this._dropdownJustOpened=true;
      setTimeout(()=>{ this._dropdownJustOpened=false; },200);
    };
    bell.addEventListener('mousedown',e=>{
      if(e.target.closest&&e.target.closest('#notif-bell')){
        e.preventDefault();
        this.toggleDropdown();
        this._dropdownJustOpened=true;
        setTimeout(()=>{ this._dropdownJustOpened=false; },200);
      }
    });
    bell.addEventListener('click',e=>{
      e.preventDefault(); e.stopPropagation();
      if(this._dropdownJustOpened) return;
      this.toggleDropdown();
    });
    bell.addEventListener('keydown',e=>{ if(e.key==='Enter'||e.key===' ') onToggle(e); });
    const dd=document.getElementById('notif-dropdown');
    if(dd){
      dd.addEventListener('click',e=>e.stopPropagation());
      dd.addEventListener('mousedown',e=>e.stopPropagation());
      dd.style.zIndex='2147483000';
    }
    if(!window.__scNotifOutsideBound){
      window.__scNotifOutsideBound=true;
      document.addEventListener('mousedown',e=>{
        if(this._dropdownJustOpened) return;
        const target=e.target;
        if(target.closest&&(target.closest('#notif-dropdown')||target.closest('#notif-bell'))) return;
        this.closeDropdown();
      },true);
    }
  },

  toggleDropdown(){
    const dd=document.getElementById('notif-dropdown');
    if(!dd) return;
    const isOpen=dd.classList.contains('show');
    if(isOpen){ this.closeDropdown(); return; }
    dd.classList.add('show');
    this.loadDropdownItems();
    try{ if(window.SCLegibility) setTimeout(()=>window.SCLegibility.rescan(), 50); }catch(e){}
  },

  openDropdown(){
    const dd=document.getElementById('notif-dropdown');
    if(!dd||dd.classList.contains('show')) return;
    dd.classList.add('show');
    this.loadDropdownItems();
    try{ if(window.SCLegibility) setTimeout(()=>window.SCLegibility.rescan(), 50); }catch(e){}
  },

  _seenKey(){ return 'sc_notif_last_seen_'+(this._uid||(window.SC_PROFILE&&SC_PROFILE.id)||'anon'); },

  _maybeAutoPopup(items){
    try{
      if(!items||!items.length) return;
      const key=this._seenKey();
      const latest=String(items[0].id||'');
      if(!latest) return;
      const stored=localStorage.getItem(key);
      localStorage.setItem(key,latest);
      if(stored===null) return;
      if(stored===latest) return;
      if(document.visibilityState==='hidden') return;
      this.openDropdown();
      const fresh=items.filter(n=>String(n.id)!==stored).slice(0,2);
      fresh.forEach(n=>this.showInApp(n.title||'Notification', n.body||'', 'info', n.url||'notifications.html'));
    }catch(_){}
  },

  async clearOne(id){
    if(!this.sb||!id) return;
    if(String(id).startsWith('ann:')){ this._markLocalRead(String(id)); this.loadDropdownItems().catch(()=>{}); this.unreadTotal().catch(()=>{}); return; }
    try{
      const {data,error}=await this.sb.rpc('notif_clear',{p_ids:[id]});
      if(error) throw error;
      if(typeof toast==='function') toast('Cleared','success');
    }catch(e){
      try{ await this.sb.from('notifications').delete().eq('id',id); }catch(_){}
    }
    this.refreshUnreadCount().catch(()=>{});
    this.loadDropdownItems().catch(()=>{});
  },

  async clearAll(){
    if(!this.sb) return;
    if(!confirm('Clear all notifications for you? Your own items are deleted; shared announcements are hidden from your bell only (other users keep theirs).')) return;
    try{
      const {data,error}=await this.sb.rpc('notif_clear',{});
      if(error) throw error;
      if(typeof toast==='function') toast('All notifications cleared ✅','success');
    }catch(e){
      if(typeof toast==='function') toast('Could not clear: '+(e.message||e),'danger');
      return;
    }
    this.refreshUnreadCount().catch(()=>{});
    this.loadDropdownItems().catch(()=>{});
  },

  closeDropdown(){
    const dd=document.getElementById('notif-dropdown');
    if(dd) dd.classList.remove('show');
  },

  async loadDropdownItems(){
    const list=document.getElementById('notif-list');
    if(!list) return;
    list.innerHTML='<div class="toast-msg" style="padding:24px;text-align:center"><span class="pulse">Loading…</span></div>';
    try{
      if(!this.sb){
        list.innerHTML='<div class="toast-msg" style="padding:24px;text-align:center;color:var(--gray-500)">Connect to database to see notifications.<br><small>Add Supabase keys in config.js</small></div>';
        return;
      }
      /* V12.87 — the dropdown now shows the merged feed (notifications +
         announcements) and never lies about an error being an empty inbox. */
      const items=await this.fetchFeed(12);
      if(!items.length){
        list.innerHTML=this._lastError
          ? '<div class="toast-msg" style="padding:20px;text-align:center;color:#b91c1c">Could not load notifications.<br><small>'+this._esc(this._lastError)+'</small><br><small style="color:var(--gray-500)">Messages and announcements will appear here as soon as the connection is back.</small></div>'
          : '<div class="toast-msg" style="padding:22px;text-align:center;color:var(--gray-600)">'
            + '<div style="font-size:1.6rem;line-height:1">🔔</div>'
            + '<b style="display:block;margin:6px 0 2px">Nothing new right now</b>'
            + '<small>School announcements, messages from your tutors, results and fee notices all appear here. Nothing has been posted to you yet.</small>'
            + '<div style="margin-top:10px"><a class="btn btn-sm btn-outline" href="announcements.html">📢 Read school announcements</a></div>'
            + '</div>';
        try{ this._paintBadge(0); }catch(_){}
        return;
      }
      /* keep the badge honest the moment the bell is opened */
      try{ this._paintBadge(items.filter(n=>!(n.read_by||[]).includes(this._uid||'')).length); }catch(_){}
      const uid=(window.SC_PROFILE&&SC_PROFILE.id)||'';
      list.innerHTML=items.map(n=>{
        const target=this.linkFor(n);
        const unread=!(n.read_by||[]).includes(uid);
        return `
        <div class="notif-item${unread?' notif-unread':''}" data-id="${this._esc(n.id)}" data-url="${this._esc(target)}" tabindex="0" role="button" title="${target?'Open':'Notification centre'}" style="position:relative;padding-right:30px">
          <button type="button" data-clear="${this._esc(n.id)}" title="Clear this notification" aria-label="Clear this notification" style="position:absolute;right:6px;top:6px;border:0;background:transparent;color:#94a3b8;font-size:14px;line-height:1;cursor:pointer;padding:4px;border-radius:6px">✕</button>
          <div class="notif-item-title">${unread?'<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#dc2626;margin-right:6px;vertical-align:1px"></span>':''}${n.source==='announcement'?'<span class="badge" style="background:#0d9488;color:#fff;font-size:.62rem;margin-right:5px">'+(n.pinned?'📌 pinned':'📢 announcement')+'</span>':''}${(typeof esc==='function'?esc:this._esc)(n.title)}</div>
          <div class="notif-item-msg">${(typeof esc==='function'?esc:this._esc)(n.body||'')}</div>
          <div class="notif-item-time">${timeAgo(n.created_at)}${target?' · tap to open '+this.linkIcon(target):''}</div>
        </div>`;
      }).join('');
      list.querySelectorAll('.notif-item').forEach(el=>{
        el.addEventListener('click',e=>{
          e.preventDefault(); e.stopPropagation();
          const id=el.getAttribute('data-id');
          this._lastClicked=items.find(x=>String(x.id)===String(id))||null;
          this.openItem(id, el.getAttribute('data-url'));
        });
      });
      list.querySelectorAll('[data-clear]').forEach(btn=>{
        btn.addEventListener('click',e=>{
          e.preventDefault(); e.stopPropagation();
          this.clearOne(btn.getAttribute('data-clear'));
        });
      });
    }catch(err){
      console.warn('[Notifications] loadDropdownItems error:',err.message||err);
      list.innerHTML='<div class="toast-msg" style="padding:24px;text-align:center;color:var(--gray-500)">Could not load notifications.<br><small>'+(typeof esc==='function'?esc:this._esc)(err.message||'Check database connection')+'</small></div>';
    }
    try{ if(window.SCLegibility) setTimeout(()=>window.SCLegibility.rescan(), 100); }catch(e){}
  },

  async openItem(id,url){
    /* V12.87 — an announcement is not a notifications row: marking it read
       must not call notif_mark_read with a foreign id. It is remembered on
       this device instead (no extra table, no extra write). */
    if(String(id||'').startsWith('ann:')){
      this._markLocalRead(String(id));
      this.closeDropdown();
      this.unreadTotal().catch(()=>{});
      const t=String(url||'').trim()||'announcements.html';
      location.href=t;
      return;
    }
    try{
      if(this.sb&&id){
        const {data:{user}}=await this.sb.auth.getUser();
        if(user){
          try{ await this.sb.rpc('notif_mark_read',{p_id:id}); }
          catch(_){
            const {data:n}=await this.sb.from('notifications').select('read_by').eq('id',id).maybeSingle();
            const read_by=(n&&Array.isArray(n.read_by))?n.read_by:[];
            if(!read_by.includes(user.id)){ read_by.push(user.id); await this.sb.from('notifications').update({read_by}).eq('id',id).then(r=>r,()=>{}); }
          }
        }
      }
    }catch(e){}
    this.closeDropdown();
    this.refreshUnreadCount().catch(()=>{});
    let target=String(url||'').trim();
    if(!target||!/^[a-z0-9-]+\.html/i.test(target)) target=this.linkFor(this._lastClicked||null)||target;
    if(target) location.href=target;
  },

  linkFor(n){
    const t=x=>String(x==null?'':x).trim();
    if(n&&t(n.url)) return t(n.url);
    if(n&&t(n.link)) return t(n.link);
    const title=n?t(n.title).toLowerCase():'';
    if(!title) return '';
    if(/^new message from|message|reply/.test(title)) return 'messages.html';
    if(/cbt submitted|quiz submitted|scored/.test(title)) return 'cbt.html';
    if(/invoice|payment|receipt|fee/.test(title)) return 'fees.html';
    if(/booking|session|class (starting|reminder)|reminder/.test(title)) return 'timetable.html';
    if(/homework|assignment/.test(title)) return 'assignments.html';
    if(/complaint|concern/.test(title)) return 'complaints.html';
    if(/suggestion/.test(title)) return 'suggestions.html';
    if(/birthday/.test(title)) return 'dashboard.html';
    return 'notifications.html';
  },

  linkIcon(href){
    const h=String(href||'');
    if(h.startsWith('messages.html')) return '💬';
    if(h.startsWith('cbt')) return '🧪';
    if(h.startsWith('fees.html')) return '🧾';
    if(h.startsWith('timetable')) return '📅';
    if(h.startsWith('assignments')) return '📚';
    return '➜';
  },

  async fetchRecent(limit=20){
    if(!this.sb) return [];
    try{
      const {data,error}=await this.sb.from('notifications').select('*').order('created_at',{ascending:false}).limit(limit);
      if(error){ this._lastError = error.message||String(error); return []; }
      this._lastError = '';
      const uid=this._uid||(window.SC_PROFILE&&SC_PROFILE.id)||'';
      // V10.6: audience filter BEFORE limit (badge == dropdown) — keep for audit parity
      const scan = (data||[]).filter(n => Notifications.allowedForMe(n)).slice(0, limit);
      // V12.22: also filter cleared_by for clear feature
      return scan.filter(n=>!uid||!Array.isArray(n.cleared_by)||!n.cleared_by.includes(uid));
    }catch(e){ this._lastError = e && e.message ? e.message : String(e); return []; }
  },

  /* ==================================================================
     V12.87 — “The bell says No notifications yet for a learner.”
     ------------------------------------------------------------------
     It was true, and it was the wrong answer. A learner's bell only ever
     showed the `notifications` table, and NOTHING in the product writes
     there for a learner except a direct message from a member of staff:
     announcements, broadcasts and calendar notices go to their own
     tables and were never mirrored. So a school that posts three
     announcements a week still shows its learners an empty bell.

     The feed below merges, for the signed-in learner:
       · notifications  (messages, personal notices, results, votes)
       · announcements  (school notices, honouring `audience`)
     Audience rules are the same ones the database uses, so a learner
     still never sees a staff-only notice. Announcements are marked read
     on this device only (no extra table, no extra write, free tier).

     Nothing here changes what a teacher sees, and if the announcements
     table cannot be read the bell behaves exactly as before.
     ================================================================== */
  _localReadKey(){ return 'sc_notif_local_read_'+(this._uid||(window.SC_PROFILE&&SC_PROFILE.id)||'anon'); },
  _localRead(){
    try{ const a=JSON.parse(localStorage.getItem(this._localReadKey())||'[]'); return Array.isArray(a)?a:[]; }catch(_){ return []; }
  },
  _markLocalRead(id){
    try{
      const key=this._localReadKey(); const a=this._localRead();
      if(!a.includes(String(id))){ a.push(String(id)); localStorage.setItem(key, JSON.stringify(a.slice(-400))); }
    }catch(_){}
  },
  async fetchAnnouncements(limit=20){
    if(!this.sb) return [];
    try{
      const {data,error}=await this.sb.from('announcements').select('*').order('created_at',{ascending:false}).limit(limit);
      if(error){ return []; }
      const read=this._localRead();
      return (data||[])
        .filter(a => this.allowedForMe({audience:a.audience, title:a.title, body:a.body}))
        .filter(a => !read.includes('ann:'+a.id))
        .map(a => ({
          id:'ann:'+a.id, source:'announcement', title:a.title||'School announcement', body:a.body||'',
          url:'announcements.html', audience:a.audience||'all', priority:a.priority||'normal',
          pinned:!!a.pinned, created_at:a.created_at, read_by:[]
        }));
    }catch(_){ return []; }
  },
  /* one list, newest first, pinned announcements on top */
  async fetchFeed(limit=15){
    const [notifs, announcements] = await Promise.all([this.fetchRecent(limit), this.fetchAnnouncements(limit)]);
    const merged = (notifs||[]).concat(announcements||[]);
    merged.sort((a,b)=>{
      const pa = a.pinned?1:0, pb = b.pinned?1:0;
      if(pa!==pb) return pb-pa;
      return String(b.created_at||'').localeCompare(String(a.created_at||''));
    });
    return merged.slice(0, limit);
  },
  /* the number under the bell: unread notifications + unread announcements */
  async unreadTotal(){
    let n = null;
    const base = await this.refreshUnreadCount();
    if(typeof base === 'number') n = base;
    try{
      const anns = await this.fetchAnnouncements(50);
      const unreadAnns = anns.filter(a => !(a.read_by||[]).includes(this._uid||'')).length;
      const total = (n==null?0:n) + unreadAnns;
      this._paintBadge(total);
      return total;
    }catch(_){ return n==null?0:n; }
  },
  _paintBadge(n){
    const badge=document.getElementById('notif-badge');
    if(!badge) return;
    if(n>0){ badge.textContent=n>99?'99+':String(n); badge.style.display='flex'; }
    else badge.style.display='none';
  },

  allowedForMe(n){
    try{
      if(!n) return false;
      const uid=(window.SC_PROFILE&&SC_PROFILE.id)||'';
      /* V12.87 — the role can arrive from the profile, from App, or from the
         poll bundle. On a cold load the profile is often still empty, and an
         empty role used to make every audience-filtered row invisible. */
      const role=String((window.SC_PROFILE&&SC_PROFILE.role)||(window.App&&App.currentRole)||this._role||'').toLowerCase();
      const aud=String(n.audience==null?'all':n.audience).toLowerCase().trim();
      const isAdmin=window.App&&App.isAdminRole&&App.isAdminRole(role);
      if(isAdmin) return true;
      if(n.recipient_id&&uid&&n.recipient_id===uid) return true;
      if(n.user_id&&uid&&n.user_id===uid) return true;
      if(!aud||aud==='all'||aud==='everyone'||aud==='any') return true;
      if(aud==='private') return !!(uid&&(n.created_by===uid||n.recipient_id===uid||n.user_id===uid));
      if(aud===role) return true;
      if((aud==='staff'||aud==='teachers')&&(role==='staff'||role==='teacher')) return true;
      if((aud==='parents')&&role==='parent') return true;
      if((aud==='students')&&role==='student') return true;
      return false;
    }catch(e){ return true; }
  },

  async refreshMessageBadge(){
    try{
      if(!this.sb||!this.sb.rpc) return;
      const {data,error}=await this.sb.rpc('sc_message_unread');
      if(error) return;
      const n=Number(data)||0;
      document.querySelectorAll('a[href="messages.html"]').forEach(a=>{
        let b=a.querySelector('.mc-nav-badge');
        if(n>0){
          if(!b){
            b=document.createElement('span'); b.className='mc-nav-badge';
            const st=document.getElementById('mc-badge-styles')||(()=>{
              const s=document.createElement('style'); s.id='mc-badge-styles';
              s.textContent='.mc-nav-badge{margin-left:6px;background:#dc2626;color:#fff;border-radius:999px;font-size:.66rem;font-weight:800;padding:1px 6px;display:inline-block}';
              document.head.appendChild(s); return s;
            })();
            void st; a.appendChild(b);
          }
          b.textContent=n>99?'99+':String(n);
        }else if(b) b.remove();
      });
    }catch(_){}
  },

  /* V12.82 — THE BADGE IS A COUNT, NOT A LIST.
     The old version pulled the 50 newest notification rows, asked the auth
     service who the user was (a second network request) and then filtered in
     the browser — every 30 seconds, on every open tab, for every learner. The
     database now answers bell + message badge + licence in ONE call. The list is
     still fetched, but only when the bell is actually opened. */
  async refreshUnreadCount(){
    const badge=document.getElementById('notif-badge');
    if(!this.sb){ if(badge) badge.style.display='none'; return; }
    let n=null, msgs=null;
    try{
      const {data,error}=await this.sb.rpc('sc_poll_bundle');
      if(error) throw error;
      if(data&&data.ok){ n=Number(data.notif)||0; msgs=Number(data.msgs)||0; if(data.role) this._role=String(data.role).toLowerCase(); }
    }catch(_){}
    if(n===null){
      /* the bundle is not installed yet on an older database: fall back, but
         still without the /user round trip */
      try{
        const items=await this.fetchRecent(50);
        const uid=this._uid||'';
        n=items.filter(x=>!(x.read_by||[]).includes(uid)).length;
      }catch(_){ n=0; }
    }
    if(badge){
      if(n>0){ badge.textContent=n>99?'99+':String(n); badge.style.display='flex'; }
      else{ badge.style.display='none'; }
    }
    if(msgs!==null) this._paintMessageBadge(msgs);
    return n;
  },

  /* same badge markup as refreshMessageBadge(), without the second RPC */
  _paintMessageBadge(n){
    try{
      document.querySelectorAll('a[href="messages.html"]').forEach(a=>{
        let b=a.querySelector('.mc-nav-badge');
        if(n>0){
          if(!b){ b=document.createElement('span'); b.className='mc-nav-badge';
            if(!document.getElementById('mc-badge-styles')){
              const s=document.createElement('style'); s.id='mc-badge-styles';
              s.textContent='.mc-nav-badge{margin-left:6px;background:#dc2626;color:#fff;border-radius:999px;font-size:.66rem;font-weight:800;padding:1px 6px;display:inline-block}';
              document.head.appendChild(s);
            }
            a.appendChild(b);
          }
          b.textContent=n>99?'99+':String(n);
        }else if(b) b.remove();
      });
    }catch(_){}
  },

  async renderPageList(prefetchedItems=null, currentUserId=''){
    const list=document.getElementById('notif-page-list');
    if(!list) return;
    if(!this.sb){
      list.innerHTML='<div class="card"><h3 style="margin-top:0">Notifications</h3><p>Connect this portal to Supabase in <code>assets/js/config.js</code> to load live notifications here.</p></div>';
      return;
    }
    let items=Array.isArray(prefetchedItems)?prefetchedItems:await this.fetchFeed(50);
    let uid=currentUserId;
    if(!uid){ try{ const {data:{user}}=await this.sb.auth.getUser(); uid=user?.id||''; }catch(_){} }
    if(!items.length){
      list.innerHTML='<div class="card"><h3 style="margin-top:0">Nothing new right now</h3>'
        + '<p>School announcements, messages from your tutors, results and fee notices all appear here.</p>'
        + '<p style="color:var(--gray-500);font-size:.88rem">If you expect to see something, check that you are signed in as the learner or parent this notice was sent to — each notice carries an audience, and the bell only shows the ones addressed to you.</p>'
        + '<a class="btn btn-sm btn-outline" href="announcements.html">📢 Read school announcements</a></div>';
      return;
    }
    list.innerHTML=
      '<div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap">'+
        '<button type="button" id="notif-page-markread" class="btn btn-outline btn-sm">✓ Mark all read</button>'+
        '<button type="button" id="notif-page-clearall" class="btn btn-outline btn-sm">🗑 Clear all</button>'+
        '<span class="muted" style="font-size:.82rem;align-self:center">Clearing removes your own items and hides shared announcements for you only.</span>'+
      '</div>'+
      items.map(n=>{
      const unread=!uid||!Array.isArray(n.read_by)?true:!n.read_by.includes(uid);
      const channels=(()=>{ try{ const c=JSON.parse(n.channels||'[]'); return Array.isArray(c)?c:[]; }catch(_){ return []; } })();
      const icon=n.priority==='high'||n.priority==='urgent'?'🚨':(n.audience==='student'||n.audience==='students'?'🎓':(n.audience==='parent'||n.audience==='parents'?'👨‍👩‍👧':'📢'));
      return `
        <div class="notif-entry ${unread?'unread':''}" data-id="${this._esc(n.id)}" data-url="${this._esc(n.url||'')}" tabindex="0" role="button" style="position:relative;padding-right:34px">
          <button type="button" data-clear="${this._esc(n.id)}" title="Clear this notification" aria-label="Clear this notification" style="position:absolute;right:8px;top:8px;border:0;background:transparent;color:#94a3b8;font-size:14px;line-height:1;cursor:pointer;padding:4px;border-radius:6px">✕</button>
          <div class="notif-entry-icon">${icon}</div>
          <div class="notif-entry-body">
            <div class="notif-entry-title">${this._esc(n.title||'Notification')} ${unread?'<span class="badge badge-success">new</span>':''}</div>
            <div class="notif-entry-msg">${this._esc(n.body||'')}</div>
            <div class="notif-entry-time">${timeAgo(n.created_at)}</div>
            <div class="notif-entry-channels">${channels.map(ch=>`<span class="channel-pill">${this._esc(ch)}</span>`).join('')}</div>
          </div>
        </div>`;
    }).join('');
    list.querySelectorAll('.notif-entry').forEach(el=>{
      el.addEventListener('click',e=>{
        e.preventDefault(); e.stopPropagation();
        this.openItem(el.getAttribute('data-id'), el.getAttribute('data-url'));
      });
    });
    list.querySelectorAll('[data-clear]').forEach(btn=>{
      btn.addEventListener('click',e=>{
        e.preventDefault(); e.stopPropagation();
        this.clearOne(btn.getAttribute('data-clear'));
      });
    });
    const markAll=list.querySelector('#notif-page-markread');
    if(markAll) markAll.onclick=()=>this.markAllRead();
    const clearAll=list.querySelector('#notif-page-clearall');
    if(clearAll) clearAll.onclick=()=>this.clearAll();
    try{ if(window.SCLegibility) setTimeout(()=>window.SCLegibility.rescan(), 100); }catch(e){}
  },

  async markAllRead(){
    if(!this.sb) return;
    const {data:{user}}=await this.sb.auth.getUser();
    if(!user) return;
    const items=await this.fetchRecent(50);
    for(const n of items){
      const read_by=n.read_by||[];
      if(read_by.includes(user.id)) continue;
      try{ await this.sb.rpc('notif_mark_read',{p_id:n.id}); }
      catch(_){ read_by.push(user.id); await this.sb.from('notifications').update({read_by}).eq('id',n.id).then(r=>r,()=>{}); }
    }
    await this.refreshUnreadCount();
  },

  async create({title,body,url,audience='all',priority='normal',channels=['inapp'],recipient_id=null}){
    if(!this.sb) return {error:'No database'};
    const row={
      title:(title||'').trim(),
      body:(body||'').trim(),
      url:url||null,
      audience,
      priority,
      channels:JSON.stringify(channels),
      read_by:[],
      created_at:new Date().toISOString()
    };
    if(recipient_id) row.recipient_id=recipient_id;
    if(window.SC_PROFILE&&SC_PROFILE.id) row.created_by=SC_PROFILE.id;
    const {data,error}=await this.sb.from('notifications').insert(row).select().single();
    if(error) return {error:error.message};
    if(channels.includes('inapp')){
      this.refreshUnreadCount();
      try{ this.showInApp(title||'Notification', body||'', 'info', url||'notifications.html'); }catch(_){}
    }
    if(channels.includes('push')&&document.visibilityState!=='visible') this.broadcast({title,body,url});
    if(channels.includes('email')) this.composeEmail({title,body,url});
    if(channels.includes('whatsapp')) this.composeWhatsApp({title,body});
    if(channels.includes('sms')) this.composeSMS({title,body});
    return {data};
  },

  async broadcast({title,body,url,tag}){
    if(this.permission!=='granted') return;
    const logoExt=(window.SCHOOL&&window.SCHOOL.logoExt)||'svg';
    const logo='assets/img/logo.'+logoExt;
    try{
      if(this.sw&&this.sw.showNotification){
        await this.sw.showNotification(title,{body,icon:logo,badge:logo,data:{url:url||'/'},tag:tag||('sc-'+Date.now()),requireInteraction:false,vibrate:[200,100,200]});
      }else if('Notification' in window){
        const n=new Notification(title,{body,icon:logo,tag});
        n.onclick=()=>{ if(url) location.href=url; n.close(); };
      }
    }catch(e){}
  },

  ensureLiveTray(){
    if(typeof document==='undefined') return null;
    let tray=document.getElementById('sc-live-notification-tray');
    if(!tray){
      tray=document.createElement('div');
      tray.id='sc-live-notification-tray';
      tray.setAttribute('aria-live','polite');
      tray.style.cssText='position:fixed;right:18px;bottom:18px;z-index:2147482500;display:flex;flex-direction:column;gap:10px;max-width:min(420px,calc(100vw - 36px));pointer-events:none';
      document.body.appendChild(tray);
    }
    return tray;
  },

  showInApp(title,body,type='info',url='notifications.html'){
    const tray=this.ensureLiveTray();
    const safe=(typeof esc==='function'?esc:this._esc).bind(this);
    if(!tray){ try{ toast(`${title} — ${body}`,type,12000); }catch(_){} return; }
    const card=document.createElement('div');
    card.className='sc-live-notification-card';
    card.style.cssText='pointer-events:auto;background:#fff;border:1px solid #dbeafe;border-left:5px solid #2563eb;border-radius:14px;box-shadow:0 18px 45px rgba(15,23,42,.22);padding:12px 14px;color:#0f172a;font-family:system-ui,sans-serif';
    card.innerHTML='<div style="display:flex;gap:10px;align-items:flex-start"><div style="font-size:1.35rem">🔔</div><div style="flex:1;min-width:0"><div style="font-weight:900;margin-bottom:3px">'+safe(title||'Notification')+'</div><div style="font-size:.88rem;color:#475569;line-height:1.35">'+safe(body||'')+'</div><div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap"><button type="button" data-open style="border:0;background:#2563eb;color:white;border-radius:8px;padding:6px 10px;font-weight:800;cursor:pointer">Open notifications</button><button type="button" data-dismiss style="border:1px solid #cbd5e1;background:white;color:#334155;border-radius:8px;padding:6px 10px;font-weight:700;cursor:pointer">Dismiss</button></div></div></div>';
    tray.prepend(card);
    card.querySelector('[data-dismiss]').onclick=()=>card.remove();
    card.querySelector('[data-open]').onclick=()=>{ location.href=url||'notifications.html'; };
    while(tray.children.length>5) tray.lastElementChild.remove();
  },

  composeEmail({title,body,url}){
    const subject=encodeURIComponent(title);
    const text=encodeURIComponent(body+(url?'\n\nOpen: '+location.origin+'/'+url:''));
    const href=`mailto:?subject=${subject}&body=${text}`;
    if(window.SC_CONFIRM_FREE_EMAIL) window.open(href);
  },
  composeWhatsApp({title,body}){
    const text=encodeURIComponent('*'+title+'*\n\n'+body);
    const href=`https://wa.me/?text=${text}`;
    if(window.SC_CONFIRM_FREE_WA) window.open(href);
  },
  composeSMS({title,body}){
    const text=encodeURIComponent(title+' — '+body);
    const href=`sms:?body=${text}`;
    if(window.SC_CONFIRM_FREE_SMS) window.open(href);
  },

  async startRealtimeListener(){
    if(!this.sb||!this.sb.channel) return;
    /* V12.82 — two Realtime channels per open tab is a connection and a WAL
       stream per learner on a free-tier instance. During a sitting the exam
       page turns this off; everywhere else the badge poll (one small query per
       two minutes) is enough, so the live channels are only used when the
       school has <= 60 signed-in devices and the browser is not already idle. */
    try{ if(window.SCNet&&SCNet.state&&(SCNet.state.exam||SCNet.state.online===false)) return; }catch(_){}
    /* ROUND 111 — realtime is egress too, and it counts against the Free plan's 2M
       messages / 200 peak connections as well as the monthly allowance. When the
       month is nearly spent (guard and beyond) the badge poll is enough: the live
       channels stay closed until the allowance refills. */
    try{ if(window.SCBudget&&SCBudget.lite&&SCBudget.lite()) return; }catch(_){}
    /* …and a hidden tab has no badge to light. Subscribe when it becomes visible. */
    try{
      if(document.hidden){
        document.addEventListener('visibilitychange', function once(){
          document.removeEventListener('visibilitychange', once);
          if(!document.hidden) Notifications.startRealtimeListener && Notifications.startRealtimeListener();
        });
        return;
      }
    }catch(_){}
    try{
      this.sb.channel('notifications-live')
        .on('postgres_changes',{event:'INSERT',schema:'public',table:'notifications'},payload=>{
          const n=payload.new;
          this.refreshUnreadCount();
          this.renderPageList().catch(()=>{});
          if(Notifications.allowedForMe(n)) this.showInApp(n.title||'Notification', n.body||'', 'info', n.url||'notifications.html');
          this.broadcast({title:n.title,body:n.body,url:n.url,tag:'n-'+n.id});
        })
        .subscribe();
      // Also listen for messages for badge
      this.sb.channel('messages-live')
        .on('postgres_changes',{event:'INSERT',schema:'public',table:'messages'},payload=>{
          this.refreshMessageBadge().catch(()=>{});
          // If message for me, also show in-app popup
          const m=payload.new;
          const me=this._uid||(window.SC_PROFILE&&SC_PROFILE.id)||'';
          if(m.recipient===me||m.to_id===me){
            this.showInApp('New message from '+(m.sender_name||'Member'), (m.body||'').slice(0,120), 'info', 'messages.html');
            this.broadcast({title:'New message from '+(m.sender_name||'Member'), body:(m.body||'').slice(0,120), url:'messages.html', tag:'msg-'+m.id});
          }
        })
        .subscribe();
    }catch(e){}
  }
};

function urlBase64ToUint8Array(base64String){
  const padding='='.repeat((4-base64String.length%4)%4);
  const base64=(base64String+padding).replace(/-/g,'+').replace(/_/g,'/');
  const raw=atob(base64);
  const out=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;++i) out[i]=raw.charCodeAt(i);
  return out;
}
function timeAgo(iso){
  if(!iso) return '';
  const diff=Date.now()-new Date(iso).getTime();
  const sec=Math.floor(diff/1000);
  if(sec<60) return 'just now';
  const min=Math.floor(sec/60);
  if(min<60) return min+'m ago';
  const hr=Math.floor(min/60);
  if(hr<24) return hr+'h ago';
  const day=Math.floor(hr/24);
  if(day<30) return day+'d ago';
  const d=new Date(iso); return String(d.getDate()).padStart(2,'0')+'/'+String(d.getMonth()+1).padStart(2,'0')+'/'+d.getFullYear();
}
window.Notifications=Notifications;
window.timeAgo=timeAgo;
console.log('%c[School Connect V12.22] Notifications ready — bulletproof bell + clear + auto-popup + push + WhatsApp messages badge.','color:#10b981;font-weight:bold');
