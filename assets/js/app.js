/* ====================================================================
   app.js — School Connect v15 (Final & Stable Edition)
   ====================================================================
   This is the AUTHORITATIVE runtime. Every page on every generated
   school site loads this file. It is responsible for:

     • Auth state + session bootstrapping (Supabase)
     • Role-Based Access Control (admin / staff / teacher / parent / student)
     • Navigation filtering, ordering, search, and role-aware visibility
     • Dashboard rendering for every role
     • Global "Add" modal (every page can open the right form)
     • Universal date / escape / toast / modal helpers
     • Live dashboard feed (events, polls, broadcasts, surveys, lost & found,
       PTA meetings, cafeteria, hostel)
     • Family-safe report-card / result / payment access
     • Real-time notification badge + bell dropdown
     • 100% of bugs reported in audit fixed here, in CRUD engine, and in
       every per-page override.

   v15 — comprehensive fix:
     • Notification bell: solid event isolation, persistent dropdown,
       no "appears and disappears" regression
     • Family mode: parents see only their children; students only their
       own record; everything is read-only via data-readonly-role tokens
     • Admin/finance-only modules removed from student/parent nav
     • Transport, health, financial_aid, transcripts hidden from
       students/parents permanently
     • Report-card dropdowns: graceful fallback to demo data when the
       lookups table is empty (very common on fresh installs)
     • Defensive error handling everywhere
   ==================================================================== */

const PUBLIC_PAGES = ['login','index','about','contact','apply','register','signup','cbt-exam','exam-register','offline',''];

/* ====================================================================
   V7.7 ROOT-CAUSE FIX — "my fixes never show up" / stale-version pattern.
   The service worker serves assets CACHE-FIRST, so after every deployment
   the first page load still runs the PREVIOUS crud.js/report-engine.js;
   the new build only appeared after a second manual reload users never
   knew to do — which is why already-fixed issues kept being re-reported.
   Fix: the moment an updated service worker takes control, reload ONCE
   (guarded against loops). Every deployment now reaches every open tab
   automatically within seconds.
   ==================================================================== */
(function(){
  if (!('serviceWorker' in navigator)) return;
  // Snapshot BEFORE any event: was a worker already controlling this page?
  // First-ever install (controller was null) must NOT reload — nothing stale.
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  try {
    navigator.serviceWorker.addEventListener('controllerchange', function(){
      if (reloaded || !hadController) return; reloaded = true;
      try { if (sessionStorage.getItem('sc-sw-reloaded') === '1') return; sessionStorage.setItem('sc-sw-reloaded','1'); } catch(_) {}
      location.reload();
    });
    // Clear the guard after the reloaded page settles so FUTURE updates can also reload.
    window.addEventListener('load', function(){ setTimeout(function(){ try { sessionStorage.removeItem('sc-sw-reloaded'); } catch(_) {} }, 5000); });
    // Proactively check for a new SW on every page load (the browser's own check can lag).
    navigator.serviceWorker.getRegistration().then(function(reg){ if (reg) reg.update().catch(function(){}); });
  } catch(_) {}
})();


/* ---- Global date helpers (school standard: dd/mm/yyyy) ---- */
function fmtDMY(v){ if(!v) return ''; const d=new Date(v); if(isNaN(d)) return String(v);
  return String(d.getDate()).padStart(2,'0')+'/'+String(d.getMonth()+1).padStart(2,'0')+'/'+d.getFullYear(); }
function fmtDMYT(v){ if(!v) return ''; const d=new Date(v); if(isNaN(d)) return String(v);
  return fmtDMY(d)+' '+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0'); }
window.fmtDMY = fmtDMY; window.fmtDMYT = fmtDMYT;

/* ---------------------------------------------------------------------------
   V12.81 — SCHOOL TIME, WRITTEN DOWN ONCE.
   ---------------------------------------------------------------------------
   A `<input type="datetime-local">` hands the page a string with NO timezone:
   "2026-11-20T10:00". What that string means depends on who reads it:

     · `new Date("2026-11-20T10:00")`  → the DEVICE's local time (ES2016+; older
       WebKit read it as UTC, so the same page meant two different times);
     · a text column posted straight to Postgres → the DATABASE's session
       timezone, which on Supabase is UTC. A tutor in Lagos typing 10:00 was
       therefore writing 10:00Z = 11:00 school time, and the learner could not
       start until 11:00.

   One conversion, used by every page that reads or writes a timetable instant.
   `toIso` reads the parts and builds a local Date, so the meaning never depends
   on the browser's parser; `toLocalInput` is its exact inverse, so opening a
   form and saving it unchanged can never move the exam.
   --------------------------------------------------------------------------- */
const SCTime = {
  TZ: 'Africa/Lagos',
  parts(v) {
    const m = String(v == null ? '' : v).trim().match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
    if (!m) return null;
    const p = { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: +(m[6] || 0) };
    if (!(p.mo >= 1 && p.mo <= 12 && p.d >= 1 && p.d <= 31 && p.h <= 23 && p.mi <= 59)) return null;
    return p;
  },
  /* datetime-local text → the instant it names, as UTC ISO. Null when empty. */
  toIso(v) {
    const p = this.parts(v);
    if (!p) return null;
    const d = new Date(p.y, p.mo - 1, p.d, p.h, p.mi, p.s, 0);
    if (isNaN(d)) return null;
    /* a wall-clock the device does not have (DST gap) still has to mean
       something: the nearest real instant is better than silently null */
    if (d.getFullYear() !== p.y && p.y > 1970) {
      const alt = new Date(p.y, p.mo - 1, p.d, p.h, p.mi + 60, 0, 0);
      return isNaN(alt) ? d.toISOString() : alt.toISOString();
    }
    return d.toISOString();
  },
  /* an instant (ISO / timestamptz) → datetime-local text in the SAME clock */
  toLocalInput(v) {
    if (!v) return '';
    const d = new Date(v);
    if (isNaN(d)) return typeof v === 'string' ? String(v).slice(0, 16) : '';
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  },
  /* "HH:MM" of an instant, on this device's clock */
  hhmm(v) { const t = this.toLocalInput(v); return t ? t.slice(11, 16) : ''; },
  /* is the text a bare wall-clock with no zone/offset? (the dangerous kind) */
  isNaive(v) {
    const s = String(v == null ? '' : v).trim();
    return !!s && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s);
  }
};
window.SC = window.SC || {};
window.SC.time = SCTime;
window.SCTime = SCTime;

function currentPage() {
  return (location.pathname.split('/').pop() || 'index.html').replace('.html','');
}

function esc(s) {
  return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
if (typeof window.SC !== 'undefined' && !window.SC.esc) window.SC.esc = esc;

/* ====================================================================
   App
   ==================================================================== */
const App = {
  sb: null,
  currentRole: 'guest',
  currentUserName: '',
  currentProfile: {},

  init() {
    if (window.sb && !this.sb) this.sb = window.sb;
    App.bindUI();
    App.installSelectDedupe();
    App.dedupeAllSelects();
    App.applyStoredTheme();
    App.hydrateBrandAssets();
    App.loadRoleAccessMap();

    const page = currentPage();

    if (PUBLIC_PAGES.includes(page)) {
      App.initAuthTabs();
      try { if (window.PWAInstall) PWAInstall.init(); } catch(_) {}
      try { if (window.Notifications) {
        const currentSb = window.sb || this.sb || null;
        if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then(reg => Notifications.init(currentSb, reg));
        else Notifications.init(currentSb);
      } } catch(_) {}
      try { if (window.Super) Super.init(window.sb || this.sb || null, window.SCHOOL); } catch(_) {}
      try { if (window.Enterprise) Enterprise.init(window.sb || this.sb || null); } catch(_) {}
      try { if (window.CRUD) CRUD.init(window.sb || this.sb || null); } catch(_) {}
      return;
    }

    App.applyRoleVisibility();
    App.loadSchoolSettings();
  },

  async loadSchoolSettings() {
    try {
      const supabase = window.sb || this.sb || null; if (!supabase) return;
      // V12.68 — `select('*')` is all-or-nothing: ONE missing column and the
      // whole settings row fails, so branding, terms, sessions, geofence and the
      // currency symbol all vanish at once. Ask for the columns we actually use;
      // if the API still refuses, drop to an empty select so the id row is still
      // readable, and finally surface the reason instead of swallowing it.
      let data = null;
      {
        const COLS = ['id','school_name','short_name','motto','address','phone','email','logo_url',
          'currency','terms','sessions','principal_name','signature_url','principal_signature_bg_removed',
          'proprietor_name','proprietor_signature_url','proprietor_signature_bg_removed',
          'examination_officer_name','examination_officer_signature_url','examination_officer_signature_bg_removed',
          'latitude','longitude','geo_radius_m','enforce_geofence','stamp_text','stamp_color',
          'stamp_enabled','signature_enabled','class_teacher_signature_url','hmg_link'].join(',');
        const r = await supabase.from('school_settings').select(COLS).eq('id', 1).maybeSingle();
        if (!r.error) data = r.data;
        else {
          console.warn('[settings] named columns refused, retrying with id only:', r.error.message);
          const r2 = await supabase.from('school_settings').select('id').eq('id', 1).maybeSingle();
          if (r2.error) throw r2.error;
          data = r2.data;                 // the row exists; other fields use defaults
        }
      }
      if (data) {
        window.SC_SETTINGS = data;
        try {
          if (data.signature_url && !localStorage.getItem('sc-signature-url')) localStorage.setItem('sc-signature-url', data.signature_url);
          if(data.principal_name)localStorage.setItem('sc-principal-name',data.principal_name);if(data.signature_url)localStorage.setItem('sc-signature-url',data.signature_url);if(data.proprietor_name)localStorage.setItem('sc-proprietor-name',data.proprietor_name);if(data.proprietor_signature_url)localStorage.setItem('sc-proprietor-signature',data.proprietor_signature_url);if(data.examination_officer_name)localStorage.setItem('sc-exam-officer-name',data.examination_officer_name);if(data.examination_officer_signature_url)localStorage.setItem('sc-exam-officer-signature',data.examination_officer_signature_url);
          if (data.terms)        window.SC_TERMS    = data.terms;
          if (data.sessions)     window.SC_SESSIONS = data.sessions;
          // V12: expose admin-configured geofence to check-in pages.
          window.SCHOOL = window.SCHOOL || {};
          if (data.latitude != null)  window.SCHOOL.latitude = Number(data.latitude);
          if (data.longitude != null) window.SCHOOL.longitude = Number(data.longitude);
          if (data.geo_radius_m != null) window.SCHOOL.geoRadius = Number(data.geo_radius_m);
          window.SCHOOL.enforceGeofence = data.enforce_geofence !== false;
        } catch (_) {}
      }
    } catch (e) {
      console.warn('[settings] school_settings could not be read:', e && e.message ? e.message : e);
    }
  },

  hydrateBrandAssets() {
    try {
      const school = window.SCHOOL || {};
      const ext = String(school.logoExt || 'svg').toLowerCase();
      const logoPath = 'assets/img/logo.' + ext;
      // Many older generated pages hard-coded logo.svg. Always hydrate the
      // app shell, install banner and HMG/public nav to the actual uploaded
      // school logo. If the file is missing, the existing onerror fallback remains.
      document.querySelectorAll('.app-brand img, .pwa-install-icon, .nav-logo img, img[data-school-logo]').forEach(img => {
        if (!img) return;
        const src = img.getAttribute('src') || '';
        if (!src || /assets\/img\/logo\.(svg|png|jpe?g|webp)$/i.test(src)) {
          img.setAttribute('src', logoPath);
          img.setAttribute('alt', school.name || img.getAttribute('alt') || 'School logo');
          if (!img.getAttribute('onerror')) img.setAttribute('onerror', "this.onerror=null;this.src='assets/img/logo.svg'");
        }
      });
      document.querySelectorAll('.app-brand strong').forEach(el => { if (school.name) el.textContent = school.name; });
    } catch (e) { console.warn('Brand hydration skipped:', e.message || e); }
  },

  markActiveNav() {
    try {
      const pageFile = (location.pathname.split('/').pop() || 'index.html').split('?')[0];
      const pageId = App.normalizeModuleId(pageFile.replace(/\.html$/,''));
      const aliases = new Set([pageId, pageFile.replace(/\.html$/,'')]);
      document.querySelectorAll('.app-nav a[data-module-id]').forEach(a => {
        const hrefFile = ((a.getAttribute('href') || '').split('/').pop() || '').split('?')[0];
        const mid = App.normalizeModuleId(a.getAttribute('data-module-id') || hrefFile.replace(/\.html$/,''));
        const hrefId = App.normalizeModuleId(hrefFile.replace(/\.html$/,''));
        const active = aliases.has(mid) || aliases.has(hrefId) || hrefFile === pageFile;
        a.classList.toggle('active', !!active);
        if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      });
    } catch (_) {}
  },

  applyStoredTheme() {
    const saved = localStorage.getItem('sc-theme');
    if (saved) document.body.dataset.theme = saved;
  },

  initAuthTabs() {
    if (document.getElementById('signin-form')) App.switchAuthTab('signin');
  },

  /* =================================================================
     RBAC — apply visibility based on the signed-in user
     ================================================================= */
  /* =================================================================
     v2 — Race-free async role resolution.
     Old v15 had a race: getUser() returned before profiles loaded,
     so enforceCurrentPageAccess ran with role="guest" and showed
     "Your role (guest) does not have permission" for every page.

     This wrapper awaits getUser + profile fetch, THEN applies the role
     to nav, dashboard tokens, and access checks. Safe to call from
     App.init() because it self-gates on the global App._roleResolved.
     ================================================================= */

  // === v5 FIX: Network resilience & guest flash bug ===
  // Cache profile to avoid guest flash on slow network
  getCachedProfile() {
    try {
      const c = localStorage.getItem('sc-cached-profile');
      if (c) return JSON.parse(c);
    } catch(_) {}
    return null;
  },
  setCachedProfile(p) {
    try { localStorage.setItem('sc-cached-profile', JSON.stringify(p)); } catch(_) {}
  },
  showDashboardLoading(show) {
    let el = document.getElementById('sc-dash-loading');
    if (!el) {
      el = document.createElement('div');
      el.id = 'sc-dash-loading';
      el.style.cssText = 'position:fixed;inset:0;background:rgba(255,255,255,0.9);display:flex;align-items:center;justify-content:center;z-index:9999;flex-direction:column;gap:16px';
      el.innerHTML = '<div style="width:48px;height:48px;border:4px solid #e2e8f0;border-top-color:#4f46e5;border-radius:50%;animation:spin 1s linear infinite"></div><div style="color:#475569;font-weight:700">Loading your dashboard…</div><div style="font-size:.85rem;color:#94a3b8">Slow network detected — using cached session</div><style>@keyframes spin{to{transform:rotate(360deg)}}</style>';
      document.body.appendChild(el);
    }
    el.style.display = show ? 'flex' : 'none';
  },


  /* V6.3 FIX #4: on every page, populate the user chip instantly from the cached
     profile so a slow/bad network never shows a "Guest / not signed in" flash. */
  primeUserChip() {
    try {
      const cached = this.getCachedProfile && this.getCachedProfile();
      const nameEl = document.getElementById('user-display-name');
      const roleEl = document.getElementById('user-display-role');
      if (cached && cached.full_name) {
        if (nameEl) nameEl.textContent = cached.full_name;
        if (roleEl) roleEl.textContent = String(cached.role || '').replace(/_/g, ' ');
      }
    } catch (_) {}
  },
  async resolveAndApplyRole() {
    App.primeUserChip();
    const currentSb = window.sb || this.sb || null;
    const page = currentPage();
    // Show loading immediately on dashboard to prevent guest flash
    if (page === 'dashboard') this.showDashboardLoading(true);
    // Try to use cached profile for instant UI while network resolves
    const cached = this.getCachedProfile();
    if (cached && cached.role && page === 'dashboard') {
      try {
        App.currentRole = String(cached.role).toLowerCase();
        window.SC_PROFILE = cached;
        App.applyRoleDashboard(App.currentRole, cached);
        App.applyRoleNav(App.currentRole);
      } catch(_) {}
    }

    if (!currentSb) {
      const setupBanner = document.getElementById('sc-setup-required');
      if (setupBanner) setupBanner.style.display = 'flex';
      const setupDetail = document.getElementById('sc-setup-detail');
      if (setupDetail) setupDetail.textContent = ' Edit assets/js/config.js with your Supabase URL and anon key.';
      const effectiveRole = (page === 'dashboard') ? (cached ? cached.role : 'guest') : 'demo';
      App.currentRole = effectiveRole;
      App.applyRoleDashboard(effectiveRole, cached || { full_name: 'Guest', role: effectiveRole });
      App.applyRoleNav(effectiveRole);
      App.loadPageData();
      this.showDashboardLoading(false);
      return;
    }
    /* V12.82 — LOCAL SESSION FIRST, NETWORK SECOND.
       This used to call auth.getUser() up to four times. getUser() is an HTTP
       request to the auth service, so on a bad connection (or when the auth
       service rate-limits the shared IP address a whole class sits behind) all
       four attempts failed, `user` stayed null, and the portal sent a signed-in
       learner to the login page: the "sudden logout" the school reported during
       home prep exams. The session is already in this browser; read it there.
       Only fall back to the network when there is no local session at all. */
    let user = null;
    try {
      if (window.SCNet && window.SCNet.session) {
        const r = await window.SCNet.session(currentSb);
        user = (r && r.user) || (r && r.session && r.session.user) || null;
        if (!user && r && r.stale) user = cached || null;   /* keep a stale-but-real session */
      }
    } catch (_) {}
    if (!user) {
      /* no local session at all: ask the network, generously. This path is only
         reached when the browser holds nothing, so a slow answer here is a slow
         sign-in, not a session being thrown away. */
      let retries = 3;
      for (let attempt=0; attempt<=retries; attempt++) {
        try {
          const u = await currentSb.auth.getUser();
          user = u && u.data && u.data.user;
          if (user) break;
        } catch (e) {
          if (attempt < retries) {
            await new Promise(r => setTimeout(r, 600 * Math.pow(2, attempt)));
            continue;
          }
        }
      }
    }
    if (!user) {
      // If we have cached profile, keep it instead of forcing login
      if (cached && cached.id) {
        console.warn('[Auth] getUser failed, using cached profile');
        App.currentRole = String(cached.role||'student').toLowerCase();
        window.SC_PROFILE = cached;
        App.applyRoleDashboard(App.currentRole, cached);
        App.applyRoleNav(App.currentRole);
        App.loadPageData();
        this.showDashboardLoading(false);
        return;
      }
      location.href = 'login.html';
      return;
    }

    let role = '', status = 'active', name = '', profile = null;

    /* V12.83 — WHO AM I IS NOT A QUESTION YOU ASK ONCE.
       ------------------------------------------------------------------
       The role came from ONE call to sc_current_role, with a profile select
       and then `|| 'student'` behind it. On the connection this platform is
       actually used over — a phone at home, a shared hostel line — that one
       call is exactly the one that times out, and the result was that a
       TEACHER was rendered as a student: their classes vanished, their prep
       diary came up empty, and nothing on the screen said why. The page was
       not broken; it had been told the wrong thing and believed it.

       Now: ask with backoff (a timeout is not an answer), prefer the role this
       device already proved, and if neither is available say so plainly
       instead of impersonating a learner. */
    const cachedRole = (() => {
      try { return String(localStorage.getItem('sc-last-role') || '').toLowerCase(); } catch (_) { return ''; }
    })();
    const askRole = () => {
      const call = () => currentSb.rpc('sc_current_role').then(r => {
        /* a transient failure is not an empty answer — retry() must see it */
        if (r && r.error && window.SCNet && SCNet.transient && SCNet.transient(r.error)) throw r.error;
        return r;
      });
      return (window.SCNet && SCNet.retry)
        ? SCNet.retry(call, { attempts: 4, base: 900, label: 'role' })
        : call();
    };
    try {
      const rpc = await askRole();
      if (rpc && rpc.data && !rpc.error) {
        profile = rpc.data;
        role = String(profile.role || '').toLowerCase();
        status = String(profile.status || 'active').toLowerCase();
        name = profile.full_name || user.email || 'User';
      }
    } catch (_) {}
    if (!role) {
      for (let attempt=0; attempt<3; attempt++) {
        try {
          const { data, error } = await currentSb.from('profiles').select('full_name,email,role,status,photo_url,phone').eq('id', user.id).maybeSingle();
          if (error) throw error;
          profile = data || profile;
          role = (profile && profile.role) || user.user_metadata?.role || 'student';
          status = (profile && profile.status) || 'active';
          name = (profile && profile.full_name) || user.user_metadata?.full_name || user.email || 'User';
          break;
        } catch (err) {
          await new Promise(r=>setTimeout(r, 700 * (attempt + 1)));
        }
      }
      if (!role) {
        role = String(user.user_metadata?.role || cached?.role || cachedRole || '').toLowerCase();
        status = 'active';
        name = user.user_metadata?.full_name || cached?.full_name || user.email || 'User';
      }
      /* Still nothing? Do NOT invent 'student'. A teacher shown a learner's
         portal is worse than a page that says it is still connecting. */
      if (!role) {
        App.showReconnectPanel();
        return;
      }
    }
    if (status === 'pending') {
      document.body.innerHTML = '<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:40px"><div style="max-width:440px;text-align:center;background:white;padding:40px;border-radius:16px"><h2 style="margin-bottom:12px">⏳ Account pending approval</h2><p>Your account is awaiting admin approval.</p><a href="login.html" class="btn btn-primary" style="margin-top:16px">Back to Login</a></div></div>';
      return;
    }
    if (status === 'suspended') {
      document.body.innerHTML = '<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:40px"><div style="max-width:440px;text-align:center;background:white;padding:40px;border-radius:16px"><h2>🚫 Account suspended</h2><p>Please contact the school administrator.</p><a href="login.html" class="btn btn-outline" style="margin-top:16px">Back to Login</a></div></div>';
      return;
    }
    App.currentRole = String(role).toLowerCase();
    App.currentUserName = name;
    App.currentProfile = profile || {};
    window.SC_PROFILE = Object.assign({ id: user.id, email: user.email }, profile || {}, { role: role, status, full_name: name });
    /* V10.7 (#6): FEE-DISCIPLINE ACCESS GATE. Students/parents flagged
       portal_locked by the admin are stopped here with the school's bold
       message — before any page content loads. Server-side RLS additionally
       hides report data even from direct REST calls, so this screen is the
       friendly layer of a two-layer enforcement. Fails open when the RPC is
       missing (database not yet on v10.7). */
    if (['student','parent'].includes(App.currentRole)) {
      try {
        const gate = await (window.sb || this.sb).rpc('sc_my_access_state');
        const g = (gate && gate.data) || {};
        window.SC_ACCESS_STATE = g;
        if (g && g.portal_locked === true) {
          document.body.innerHTML =
            '<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#fef2f2">' +
            '<div style="max-width:560px;text-align:center;background:#fff;padding:44px 36px;border-radius:20px;border:3px solid #dc2626;box-shadow:0 24px 60px rgba(153,27,27,.25)">' +
            '<div style="font-size:3rem">🔒</div>' +
            '<h1 style="color:#b91c1c;margin:10px 0;font-size:1.5rem;letter-spacing:-.01em">Portal access suspended</h1>' +
            '<p style="font-size:1.05rem;font-weight:800;color:#7f1d1d;background:#fee2e2;border:1px solid #fca5a5;border-radius:12px;padding:14px 16px;line-height:1.6">' + esc(g.portal_lock_message || 'Access to the school portal has been suspended. Please contact the school bursary to resolve outstanding school fees.') + '</p>' +
            '<p style="color:#64748b;font-size:.9rem;margin-top:14px">Once the matter is resolved, the school will restore your access immediately — no new account is needed.</p>' +
            '<div style="margin-top:18px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap">' +
            ((window.SCHOOL && (SCHOOL.phone || SCHOOL.email)) ? '<a class="btn btn-primary" href="' + (SCHOOL.phone ? 'tel:' + esc(SCHOOL.phone) : 'mailto:' + esc(SCHOOL.email)) + '">📞 Contact the school</a>' : '') +
            '<a class="btn btn-outline" href="login.html" onclick="try{if(window.sb)sb.auth.signOut()}catch(_){}">Sign out</a>' +
            '</div></div></div>';
          return;
        }
      } catch(_) { /* RPC not installed yet — fail open, RLS still guards report data */ }
      /* V10.8 (#1): REPORT LOCK NOW BLOCKS THE WHOLE PAGE. V10.7 showed a
         banner above the page; the user rightly demands that a report-locked
         family must not see ANYTHING on results/report pages at all. When
         EVERY linked student is report-locked, the page body is replaced by
         the bold lock screen (nothing loads underneath — same treatment as
         the portal lock). When only SOME children are locked (parent with a
         mixed set), the page stays usable for the unlocked children and each
         locked child gets the bold per-child notice; RLS keeps the locked
         children's rows blanked server-side either way. */
      try {
        const g2 = window.SC_ACCESS_STATE || {};
        const kids = g2.students || [];
        const lockedKids = kids.filter(k => k.report_locked);
        const page = (location.pathname.split('/').pop() || '').replace('.html','');
        const reportPages = ['report-cards','results','academic-records','academic_records','transcripts','broadsheet','report_comments'];
        if (lockedKids.length && reportPages.includes(page)) {
          if (kids.length && lockedKids.length === kids.length) {
            // ALL students locked → full-page bold lock screen; nothing renders.
            document.body.innerHTML =
              '<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#fef2f2">' +
              '<div style="max-width:560px;text-align:center;background:#fff;padding:44px 36px;border-radius:20px;border:3px solid #dc2626;box-shadow:0 24px 60px rgba(153,27,27,.25)">' +
              '<div style="font-size:3rem">🔒</div>' +
              '<h1 style="color:#b91c1c;margin:10px 0;font-size:1.45rem;letter-spacing:-.01em">Report card unavailable</h1>' +
              '<p style="font-size:1.05rem;font-weight:800;color:#7f1d1d;background:#fee2e2;border:1px solid #fca5a5;border-radius:12px;padding:14px 16px;line-height:1.6">' + esc(lockedKids[0].report_lock_message || 'Your report card is temporarily unavailable because of outstanding school fees. Please contact the school bursary to resolve this.') + '</p>' +
              '<p style="color:#64748b;font-size:.9rem;margin-top:14px">Once the matter is resolved, the school will restore access immediately.</p>' +
              '<div style="margin-top:18px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap">' +
              ((window.SCHOOL && (SCHOOL.phone || SCHOOL.email)) ? '<a class="btn btn-primary" href="' + (SCHOOL.phone ? 'tel:' + esc(SCHOOL.phone) : 'mailto:' + esc(SCHOOL.email)) + '">📞 Contact the school</a>' : '') +
              '<a class="btn btn-outline" href="dashboard.html">← Back to dashboard</a>' +
              '</div></div></div>';
            return;
          }
          // Mixed set: bold per-child notice, page continues for unlocked children.
          const content = document.querySelector('.app-content');
          if (content && !document.getElementById('sc-report-lock-banner')) {
            const div = document.createElement('div');
            div.id = 'sc-report-lock-banner';
            div.innerHTML = lockedKids.map(k =>
              '<div style="background:#fef2f2;border:3px solid #dc2626;border-radius:14px;padding:18px 20px;margin-bottom:14px">' +
              '<div style="font-size:1.05rem;font-weight:900;color:#b91c1c">🔒 Report card unavailable — ' + esc(k.name || 'student') + '</div>' +
              '<p style="margin:8px 0 0;font-weight:800;color:#7f1d1d;line-height:1.6">' + esc(k.report_lock_message || 'This report card is temporarily unavailable because of outstanding school fees. Please contact the school bursary to resolve this.') + '</p>' +
              '</div>').join('');
            content.insertBefore(div, content.firstChild);
          }
        }
        /* Nav honesty: when every linked student is report-locked, hide the
           report-page links from the sidebar so the family is not invited
           into pages that will refuse them. */
        if (kids.length && lockedKids.length === kids.length) {
          document.querySelectorAll('.app-nav a').forEach(a => {
            const href = (a.getAttribute('href') || '').replace('.html','');
            if (reportPages.includes(href)) a.style.display = 'none';
          });
        }
      } catch(_) {}
    }
    this.setCachedProfile(window.SC_PROFILE);
    App.applyVisibilityTokens(App.currentRole);
    App.applyRoleDashboard(App.currentRole, { full_name: name, email: user.email, role: App.currentRole });
    App.applyRoleNav(App.currentRole);
    App.loadPageData();
    this.showDashboardLoading(false);
    try { localStorage.setItem('sc-last-role', App.currentRole); } catch(_){}
    App._roleResolved = true;
    /* V12.83 — TELL THE PAGE. A page that asked the database for "my classes"
       a moment before the shell finished resolving the role was told "none",
       and nothing ever asked again. Any page can now re-run its own loader
       when the identity finally lands. */
    try {
      window.dispatchEvent(new CustomEvent('sc-role-ready', { detail: { role: App.currentRole } }));
      document.documentElement.setAttribute('data-sc-role', App.currentRole);
    } catch (_) {}
  },

  /* v15 compatibility wrapper. Now delegates to resolveAndApplyRole
     so existing pages that call applyRoleVisibility() still work. */
  applyRoleVisibility() {
    try { return Promise.resolve(App.resolveAndApplyRole()); } catch (e) { console.warn('applyRoleVisibility failed:', e); }
  },

  applyRoleDashboard(role, profile) {
    const name = (profile && (profile.full_name || profile.email)) || 'User';
    const prettyRole = String(role || 'user').replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());

    const roleMap = {
      super_admin: ['admin'], admin: ['admin'], principal: ['admin'], proprietor: ['admin'],
      head_teacher: ['admin'], bursar: ['admin'],
      staff: ['staff'], teacher: ['staff'],
      parent: ['parent'], student: ['student'],
      demo: ['admin'], guest: ['guest']
    };
    const effectiveRoles = new Set(roleMap[role] || [role]);

    ['user-display-name','dash-user-name'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = name;
    });
    ['user-display-role','dash-user-role'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = prettyRole;
    });

    const groups = document.querySelectorAll('[data-dash-role]');
    if (groups.length) {
      groups.forEach(el => {
        const roles = (el.getAttribute('data-dash-role') || '').split(/\s+/).filter(Boolean);
        const show = roles.some(r => effectiveRoles.has(r));
        el.style.display = show ? '' : 'none';
      });
      if (![...groups].some(el => el.style.display !== 'none')) {
        const fallback = role === 'guest' ? document.querySelector('[data-dash-role="guest"]') : document.querySelector('[data-dash-role="student"]');
        if (fallback) fallback.style.display = '';
      }
    }

      const q = document.getElementById('dash-quick-links');
      if (q) {
        const links = role === 'parent' ? [
        ['My Children','student-profile.html'],['Fees','fees.html'],['Results','results.html'],
        ['Report Cards','report-cards.html'],['Attendance','attendance.html'],
        ['Assignments','assignments.html'],['Diary','diary.html'],['Timetable','timetable.html'],
        ['Announcements','announcements.html']
      ] : role === 'student' ? [
        ['Take CBT','cbt-exam.html'],['Assignments','assignments.html'],['Timetable','timetable.html'],
        ['My Results','results.html'],['Report Cards','report-cards.html'],
        ['My Profile','student-profile.html'],['Announcements','announcements.html'],
        ['Certificates','certificates.html']
      ] : (['staff','teacher'].includes(role)) ? [
        ['Attendance','attendance.html'],['Results','results.html'],['CBT Manager','cbt.html'],
        ['Report Cards','report-cards.html'],['Broadsheets','academic-records.html'],
        ['Lesson Plans','lesson_plans.html'],['Scheme of Work','sow.html'],
        ['Timetable','timetable.html'],['Digital Library','digital_library.html'],
        ['Announcements','announcements.html'],['Inbox','inbox.html'],['Complaints','complaints.html']
      ] : [
        ['Students','students.html'],['Staff','staff.html'],['Parents','parents.html'],['Parent–Child','parents.html'],
        ['Classes','classes.html'],['Fees','fees.html'],['Results','results.html'],
        ['Attendance','attendance.html'],['Academic Records','academic-records.html'],
        ['Announcements','announcements.html'],['Analytics','analytics.html'],
        ['Access Manager','#role-access-manager'],['Admin Data','admin-data.html']
      ];
      const filteredLinks = links.filter(link => {
        const href = link[1];
        if(href.startsWith('#'))return App.isOwnerRole(role);
        return App.canAccessPage(href, role);
      });
      q.innerHTML = filteredLinks.map(x => '<a class="btn btn-outline btn-sm" href="'+x[1]+'">'+x[0]+'</a>').join('');
    }
    App.injectAccessManager(role);
    if (String(role || '').toLowerCase() === 'parent' || App.isAdminRole(role)) {
      setTimeout(() => App.renderParentChildrenDashboard(role), 50);
    }
  },

  async renderParentChildrenDashboard(role) {
    const box = document.getElementById('dash-parent-kids');
    if (!box) return;
    const supabase = window.sb || this.sb || null;
    const profile = window.SC_PROFILE || {};
    if (!supabase || !supabase.from) {
      box.innerHTML = '<div style="color:var(--gray-500)">Connect Supabase to display linked children.</div>';
      return;
    }
    try {
      const isParent = String(profile.role || role || '').toLowerCase() === 'parent';
      if (!isParent || !profile.id) {
        box.innerHTML = '<div style="color:var(--gray-500)">Admin inspection mode: sign in as a parent to see real linked children here.</div>';
        return;
      }
      const { data: links, error: linkErr } = await supabase.from('parent_child').select('student_id,relationship,verified').eq('parent_id', profile.id);
      if (linkErr) throw linkErr;
      const ids = (links || []).map(x => x.student_id).filter(Boolean);
      if (!ids.length) {
        box.innerHTML = '<div class="card" style="background:#fff7ed;border-color:#fed7aa"><b>No child linked yet.</b><br><span style="color:#9a3412">Please ask the school administrator to link your parent account to your child on the Parents page.</span></div>';
        return;
      }
      const { data: kids, error: kidErr } = await supabase.from('students').select('id,full_name,class,arm,admission_no,photo_url').in('id', ids).order('full_name');
      if (kidErr) throw kidErr;
      const rel = {}; (links || []).forEach(l => rel[l.student_id] = l.relationship || 'Parent');
      box.innerHTML = (kids || []).map(k => {
        const klass = [k.class, k.arm].filter(Boolean).join(' ') || 'Class not set';
        const photo = k.photo_url ? '<img src="'+esc(k.photo_url)+'" referrerpolicy="no-referrer" style="width:48px;height:48px;border-radius:14px;object-fit:cover;border:1px solid var(--gray-200)">' : '<div style="width:48px;height:48px;border-radius:14px;background:#eef2ff;display:flex;align-items:center;justify-content:center;font-size:1.5rem">👤</div>';
        return '<div style="display:flex;gap:12px;align-items:flex-start;border:1px solid var(--gray-200);border-radius:14px;padding:12px;background:#fff">'+photo+
          '<div style="flex:1;min-width:0"><b>'+esc(k.full_name || 'Student')+'</b><div style="font-size:.82rem;color:var(--gray-500)">'+esc(klass)+' · '+esc(k.admission_no || '')+' · '+esc(rel[k.id] || 'Parent')+'</div>'+
          '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">'+
          '<a class="btn btn-outline btn-sm" href="student-profile.html?student='+encodeURIComponent(k.id)+'">Dashboard</a>'+
          '<a class="btn btn-outline btn-sm" href="attendance.html?student='+encodeURIComponent(k.id)+'">Attendance</a>'+
          '<a class="btn btn-outline btn-sm" href="report-cards.html?student='+encodeURIComponent(k.id)+'">Report Card</a>'+
          '<a class="btn btn-outline btn-sm" href="idcards.html?student='+encodeURIComponent(k.id)+'">ID Card</a>'+
          '</div></div></div>';
      }).join('') || '<div style="color:var(--gray-500)">No linked student record was found.</div>';
    } catch (e) {
      box.innerHTML = '<div style="color:#b91c1c">Could not load linked children: '+esc(e.message || e)+'</div>';
    }
  },

  isOwnerRole(role){return ['super_admin','superadmin','admin','administrator','owner','director','proprietor'].includes(String(role||'').toLowerCase().replace(/\s+/g,'_'));},
  isAdminRole(role) {return ['super_admin','superadmin','admin','administrator','owner','director','principal','proprietor','head_teacher','headteacher','bursar'].includes(String(role || '').toLowerCase().replace(/\s+/g,'_'));},
  isManagerRole(role){return App.isAdminRole(role);},

  roleSet(role) {
    const r = String(role || '').toLowerCase();
    const set = new Set([r]);
    if (r === 'teacher') set.add('staff');
    if (r === 'staff') set.add('teacher');
    if(App.isOwnerRole(r))['admin','staff','teacher','parent','student'].forEach(x=>set.add(x));
    return set;
  },

  normalizeModuleId(id) {
    id = String(id || '').replace(/\.html(\?.*)?$/,'').replace(/^.*\//,'').trim();
    const map = {
      'academic-records':'academic_records', 'academic_records':'academic_records',
      'admin-data':'admin_data', 'admin_data':'admin_data',
      'report-cards':'report_cards', 'report_cards':'report_cards', 'midterm-reports':'midterm_reports', 'midterm_reports':'midterm_reports',
      'prep-exam-reports':'prep_exam_reports', 'prep_exam_reports':'prep_exam_reports',
      'cbt-prompts':'cbt_prompts', 'cbt_prompts':'cbt_prompts',
      'cbt-exam':'cbt_exam', 'cbt_exam':'cbt_exam',
      'timetable-generator':'timetable_generator', 'timetable_generator':'timetable_generator',
      'student-profile':'student_profile', 'student_profile':'student_profile',
      'school-fees':'school_fees', 'school_fees':'school_fees', 'school-products':'school_products', 'school_products':'school_products',
      'status-manager':'status_manager', 'status_manager':'status_manager', 'ecosystem-products':'ecosystem', 'ecosystem_products':'ecosystem', 'ecosystem':'ecosystem',
      'hmg-digital-products':'hmg_digital_products', 'hmg_digital_products':'hmg_digital_products',
      'feature-guide':'feature_guide', 'feature_guide':'feature_guide',
      'verify-certificate':'verify_certificate', 'verify_certificate':'verify_certificate',
      'payment-history':'payment_history',
      'school-fees':'school_fees', 'school-products':'school_products', 'status-manager':'status_manager',
      'payment-history':'payment_history',
      'school-fees':'school_fees', 'school-products':'school_products', 'status-manager':'status_manager',
      'hmg-digital-products':'hmg_digital_products', 'ecosystem-products':'ecosystem_products'
    };
    return map[id] || id.replace(/-/g,'_');
  },

  ROLE_GROUPS: {
    staff: ['staff','teacher'],
    parent: ['parent'],
    student: ['student']
  },
  BURSAR_WHITELIST:new Set(['dashboard','profile','change_password','notifications','students','parents','classes','fees','school_fees','school_products','payment_history','payments_online','finance','payroll','financial_aid','donations','reports','analytics','inbox','messages','directory','feature_guide','about','contact']),
  /* V9.6 (#1): principal, head teacher and bursar are ADMIN-TIER — school
     leadership needs the whole platform. The old deny-lists/whitelist locked
     them out of most pages (bursar saw ~20 pages; principal/head teacher were
     blocked from settings, approvals, finance and more). Policy now:
     • Full READ+WRITE everywhere for all three roles (same as admin).
     • The ONLY exception: the owner-tier super-admin cockpit modules
       (site license, developer, admin-data restore, status manager) stay
       owner-only — they can break the whole site. Everything operational is
       open. The old lists are kept as named constants for the Access-Manager
       UI but are NO LONGER enforced by default. */
  PRINCIPAL_DENY:new Set([]),
  HEADTEACHER_DENY:new Set([]),
  /* V10.2 (#8): status_manager moved OUT of the hard owner-only set — it is
     now governed by Module Access Control (default 'none' seeded by v10.2
     SQL, so behaviour is unchanged until the owner flips it). */
  /* V11.5 (#2): 'developer' removed — it is the About-the-Developer BRAND page
     (founder bio + ecosystem links, no controls). Every role may see it; the
     owner cockpit remains site_license/license only. */
  LEADERSHIP_OWNER_ONLY:new Set(['site_license','license']),

  /* V11.8 ROOT CAUSE (gosa staff missing ID card / About the Developer while
     demo showed them, IDENTICAL code on both): a school admin who saved the
     Page Access Manager BEFORE a page allowed a role stores that stale role
     list in school_settings.role_access — and the saved map overrode code
     defaults forever. Fix: brand/identity/self-service pages are MAP-IMMUNE —
     saved access maps and nav-show maps may ADD roles to them but can never
     hide them from the roles the generator ships. Real operational modules
     stay fully governable by the Access Manager as before. */
  MAP_IMMUNE:new Set(['developer','idcards','profile','change_password','feature_guide',
    'hmg_digital_products','ecosystem_products','notifications','dashboard','about','midterm_reports','midterm-reports']),

  /* Modules that parents/students should NEVER see. The whitelist
     (PARENT_WHITELIST / STUDENT_WHITELIST) handles everything else.
     Only put truly admin/finance/HR-only modules here. Modules that
     parents/students ARE allowed to see (results, report-cards, cbt,
     inbox, messages, payments_online, digital_library, voting,
     surveys, lms, gamification, cbt-multi) are NOT in this list —
     they are checked against the whitelist which is the source of
     truth for family-allowed modules. */
  /* v4: FAMILY_BLACKLIST — every module that should NEVER appear in
     the parent or student sidebar. This is the SECOND safety net after
     the data-role-allow attribute. Any module in this list is BLOCKED
     for parent/student even if accidentally added to a whitelist.
     The list combines truly admin/HR/finance-only modules AND the
     student-management / exam-management / messaging modules that the
     user explicitly said should not be in the family nav. */
  FAMILY_BLACKLIST: new Set([
    // Truly admin/HR/finance only — never visible to parents or students.
    'transport','health','financial_aid','transcripts',
    'admin_data','admin-data','analytics','finance','hr','payroll',
    'staff_loans','staff_bonus','appraisals','inventory','storage',
    'compliance','activity_log','activity-log','settings','promotion',
    'alumni','departments','admissions','approvals','storage_manager',
    'rubrics','career_counseling','career-counseling','front_desk',
    'front-desk','fleet_tracking','fleet-tracking','facility_booking',
    'facility-booking','exam_registrations','exam-registrations',
    'donations','timetable_generator','timetable-generator',
    'parent_child','parent-child','cbt_prompts','cbt-prompts',
    'transfer_cert','transfer-cert','substitutions','lesson_plans',
    'lesson-plans','behaviour','support_plans','support-plans',
    'cafeteria','menu','hostel','broadcast','document_builder',
    'document-builder','helpdesk','visitors','leave','checkin',
    'book_request','book-request','reports',
    // v4: user explicitly said these should NOT be in parent or student nav.
    // Parents/students have alternative pages for their data
    // (student-profile.html, fees.html, results.html, report-cards.html, etc.)
    'payments_online','payments-online',
    'payment_history','payment-history',
    'cbt','cbt-multi','cbt_multi',
    // 'cbt-exam' is intentionally NOT blacklisted — students/parents
    // enter an exam code to take a CBT (see STUDENT/PARENT_WHITELIST).
    'messages',
    
    'surveys',
    'lms','gamification',
    'broadcast','document_builder','document-builder'
  ]),

  /* Role-friendly modules that STUDENTS can see (separate from allow list) */
  /* v4: STUDENT_WHITELIST — what a STUDENT can see in the sidebar.
     A student is allowed to see their own dashboard, their profile,
     their own results, their own report card (read-only), their
     attendance, their timetable, their assignments, their fees, and
     basic public pages. They cannot manage CBT or school administration; family-safe pages remain read-only.
     Students CAN take a CBT exam (cbt-exam) by entering the code. */
  STUDENT_WHITELIST: new Set([
    'dashboard','profile','change-password','notifications',
    'student-profile','student_profile',
    'results','report-cards','report_cards','midterm-reports','midterm_reports','prep-exam-reports','prep_exam_reports',
    'attendance','timetable','assignments','idcards','inbox','complaints','eresources','digital_library','digital-library','e-resources','certificates',
    'fees','idcards',
    'voting',
    'announcements','events','school_calendar','school-calendar',
    'gallery','helpdesk','lost_found','lost-found',
    'diary','parent_meeting','parent-meeting',
    
    'feature-guide','feature_guide','about','contact',
    'index','login','apply',
    'cbt-exam','cbt_exam','ecosystem','ecosystem_products','hmg_digital_products','developer'
  ]),

  /* Role-friendly modules that PARENTS can see (no admin/finance/HR) */
  /* v4: PARENT_WHITELIST — what a PARENT can see in the sidebar.
     A parent is allowed to see their own dashboard, their profile,
     their children's results, their children's report card (read-only),
     their children's attendance, the announcements, events, and basic
     public pages. They CANNOT see CBT manager, multi-subject CBT,
     online pay (payments_online) or administrative modules. Family-safe pages are read-only. Parents CAN take a CBT exam
     (cbt-exam) by entering the code. */
  PARENT_WHITELIST: new Set([
    'dashboard','profile','change-password','notifications',
    'student-profile','student_profile',
    'fees','idcards',
    'results','report-cards','report_cards','midterm-reports','midterm_reports','prep-exam-reports','prep_exam_reports',
    'attendance','assignments','timetable','idcards','inbox','complaints','eresources','e-resources','certificates',
    'announcements','events','school_calendar','school-calendar',
    'gallery','helpdesk','lost_found','lost-found',
    'diary','parent_meeting','parent-meeting',
    'certificates',
    'voting',
    'feature-guide','feature_guide','about','contact',
    'index','login','apply',
    'cbt-exam','cbt_exam','ecosystem','ecosystem_products','hmg_digital_products','developer'
  ]),

  /* denyParent ... financial_aid, denyStudent ... transport — second safety net
     to ensure the FAMILY_BLACKLIST always hides admin-only modules from
     family accounts even if a future change accidentally grants them via
     the data-role-allow attribute. */
  moduleAllowedForRole(moduleId, role) {
    const id = App.normalizeModuleId(moduleId);
    const r = String(role || '').toLowerCase();
    if (r === 'parent') {
      // Parents: blacklist takes priority, then whitelist
      if (App.FAMILY_BLACKLIST.has(id)) return false;
      if (App.PARENT_WHITELIST.has(id)) return true;
      // Anything not whitelisted for parents is hidden by default
      return false;
    }
    if (r === 'student') {
      if (App.FAMILY_BLACKLIST.has(id)) return false;
      if (App.STUDENT_WHITELIST.has(id)) return true;
      return false;
    }
    /* V9.6 (#1): leadership tier = admin-wide access; only the owner cockpit
       stays owner-only. */
    if(['bursar','principal','head_teacher','headteacher'].includes(r)){
      if(App.LEADERSHIP_OWNER_ONLY.has(id))return false;
      /* V10.1 (#8): 'none' hides the module from leadership entirely */
      try{if((App._moduleAccess||{})[id]==='none'){const g=App._myModuleGrants||new Set();return g.has(id);}}catch(_){}
      return true;
    }
    if(['staff','teacher'].includes(r))return true;return true;
  },

  /* Can the role WRITE (add/edit/delete) on this module? */
  canWriteModule(moduleId,role){const id=App.normalizeModuleId(moduleId),r=String(role||'').toLowerCase();if(App.isOwnerRole(r))return true;
    /* V9.6 (#1): leadership tier writes everywhere except the owner cockpit.
       V9.9 (#7): unless the owner flipped this module to READ-ONLY for
       leadership in Settings → Module Access Control (sc_module_access,
       cached below; per-user grants in sc_module_editors override). */
    if(['bursar','principal','head_teacher','headteacher'].includes(r)){
      if(App.LEADERSHIP_OWNER_ONLY.has(id))return false;
      try{const m=App._moduleAccess||{};if(m[id]==='readonly'||m[id]==='none'){const g=App._myModuleGrants||new Set();return g.has(id);}}catch(_){}
      return true;
    }
    if (r === 'parent' || r === 'student') return false; // family-safe
    if (['staff','teacher'].includes(r)) {
      // Staff can write the academic modules they own. CRUD.remove checks
      // individual record ownership. CRUD.add is allowed by default for
      // write-tagged modules.
      return true;
    }
    return false;
  },

  canAccessAllowList(allowText, role) {
    const allow = String(allowText || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!allow.length) return App.isAdminRole(role);
    if (allow.some(x => ['any','all','public'].includes(x))) return true;
    const roles = App.roleSet(role);
    return allow.some(a => roles.has(a));
  },

  roleAccessMap: null,
  roleWriteMap: null,

  canAccessPage(pageFileName,role){if(App.isOwnerRole(role))return true;const id=this.normalizeModuleId(pageFileName);
    /* V9.7: leadership tier (principal/head_teacher/bursar) is admin-wide —
       the staff/parent/student access maps below must never restrict them. */
    if(App.isAdminRole(role)){
      if(App.LEADERSHIP_OWNER_ONLY.has(id))return false;
      if(!App.isOwnerRole(role)){try{if((App._moduleAccess||{})[id]==='none'){const g=App._myModuleGrants||new Set();return g.has(id);}}catch(_){}}
      return true;
    }
    if(!App.moduleAllowedForRole(id,role))return false;
    const map = this.roleAccessMap || {};
    if (map[id] && Array.isArray(map[id]) && !App.MAP_IMMUNE.has(id)) {
      return map[id].includes(role) || (role === 'teacher' && map[id].includes('staff')) || (role === 'staff' && map[id].includes('teacher'));
    }
    if (typeof T !== 'undefined' && T.roleAllow) {
      const allow = T.roleAllow(id).toLowerCase().split(/\s+/).filter(Boolean);
      return allow.some(a => ['any','all','public', role].includes(a) || (role === 'teacher' && a === 'staff') || (role === 'staff' && a === 'teacher'));
    }
    return true;
  },

  /* V9.9 (#7): cache the per-module leadership switch + my personal grants. */
  async loadModuleAccess() {
    try {
      const supabase = window.sb || this.sb; if (!supabase) return;
      const r = await supabase.from('sc_module_access').select('module,leadership');
      if (!r.error && r.data) { const m={}; r.data.forEach(x=>m[x.module]=x.leadership); App._moduleAccess=m; }
      const me = (window.SC_PROFILE && SC_PROFILE.id) || null;
      if (me) { const g = await supabase.from('sc_module_editors').select('module').eq('user_id', me);
        if (!g.error && g.data) App._myModuleGrants = new Set(g.data.map(x=>x.module)); }
    } catch(_){}
  },
  /* V12.4 ROOT CAUSE (pass 72): crud.js has consulted App.canWriteByAccess
     since V9 — but the function NEVER EXISTED (called behind an existence
     guard, so it silently never ran). The Page Access Manager saved the
     write map faithfully; nothing ever read it. Implemented at last:
     returns true/false when the admin has saved a decision for this module,
     null when the defaults should apply. staff⇄teacher are interchangeable,
     and the owner cockpit can never be opened from a browser map. */
  WRITE_MAP_NEVER: new Set(['site_license','license']),
  canWriteByAccess(moduleId, role) {
    const id = this.normalizeModuleId(moduleId);
    if (App.WRITE_MAP_NEVER.has(id)) return false;
    const map = this.roleWriteMap || {};
    if (!(map[id] && Array.isArray(map[id]))) return null;
    const r = String(role || '').toLowerCase().replace(/\s+/g, '_');
    return map[id].includes(r)
      || (r === 'teacher' && map[id].includes('staff'))
      || (r === 'staff' && map[id].includes('teacher'));
  },

  loadRoleAccessMap() {
    try { App.loadModuleAccess(); } catch(_){}
    try {
      const saved = localStorage.getItem('sc-role-access-map');
      this.roleAccessMap = saved ? JSON.parse(saved) : null;
      const wsaved = localStorage.getItem('sc-role-write-map');
      this.roleWriteMap = wsaved ? JSON.parse(wsaved) : null;
    } catch (e) { this.roleAccessMap = null; }
    const supabase = window.sb || this.sb;
    if (supabase && supabase.from) {
      try {
        supabase.from('school_settings').select('role_access,role_write').eq('id', 1).maybeSingle().then(({data}) => {
          if (data) {
            if(data.role_access&&typeof data.role_access==='object'){this.roleAccessMap=data.role_access;localStorage.setItem('sc-role-access-map',JSON.stringify(data.role_access))}else{this.roleAccessMap=null;localStorage.removeItem('sc-role-access-map')}if(data.role_write&&typeof data.role_write==='object'){this.roleWriteMap=data.role_write;localStorage.setItem('sc-role-write-map',JSON.stringify(data.role_write))}else{this.roleWriteMap=null;localStorage.removeItem('sc-role-write-map')}
            if (this.currentRole) { 
              this.applyRoleNav(this.currentRole); 
              this.applyRoleDashboard(this.currentRole, this.currentProfile);
            }
          }
        }).catch(()=>{});
      } catch(e) {}
    }
  },

  allowTextForElement(el) {
    const rawId = el && (el.getAttribute('data-module-id') || el.getAttribute('href') || '');
    const id = this.normalizeModuleId(rawId);
    const map = this.roleAccessMap || {};
    if (map[id] && Array.isArray(map[id]) && !App.MAP_IMMUNE.has(id)) {
      /* V9.7: a saved access map must never strip the admin tier — principal,
         head teacher and bursar are always included. */
      return ['super_admin','admin','proprietor','principal','head_teacher','bursar'].concat(map[id]).join(' ');
    }
    return (el && el.getAttribute('data-role-allow')) || '';
  },

  collectAccessRows() {
    const seen = new Map();
    document.querySelectorAll('.app-nav a[data-module-id]').forEach(a => {
      const id = this.normalizeModuleId(a.getAttribute('data-module-id') || a.getAttribute('href'));
      if (!id || seen.has(id)) return;
      seen.set(id, {
        id,
        label: a.textContent.trim().replace(/\s+/g,' '),
        href: a.getAttribute('href') || '#',
        allow: this.allowTextForElement(a)
      });
    });
    return [...seen.values()].sort((a,b)=>a.label.localeCompare(b.label));
  },

  injectAccessManager(role) {
    if(!App.isOwnerRole(role)||currentPage()!=='dashboard')return;
    const content = document.querySelector('.app-content');
    if (!content || document.getElementById('role-access-manager')) return;
    const rows = this.collectAccessRows();
    const readHas = (allow, r) => this.canAccessAllowList(allow, r);
    const writeMap = this.roleWriteMap || {};
    const writeHas = (id, r) => {
      if (writeMap[id] && Array.isArray(writeMap[id])) return writeMap[id].includes(r) || (r === 'staff' && writeMap[id].includes('teacher'));
      try {
        const rules = (window.CRUD && CRUD.WRITE_RULES) || {};
        const allow = rules[id] || rules[App.normalizeModuleId(id)] || [];
        if (r === 'staff') return allow.includes('staff') || allow.includes('teacher');
        return allow.includes(r);
      } catch(e) { return false; }
    };
    /* v5: read-only-by-default map (which pages are in the sidebar for each role) */
    const navShowMap = JSON.parse(localStorage.getItem('sc-nav-show-map') || '{}');
    const navShows = (id, roleKey) => {
      if (navShowMap[id] && Array.isArray(navShowMap[id])) return navShowMap[id].includes(roleKey);
      return true; // default: visible
    };
    const html = '<section id="role-access-manager" class="card" style="margin-top:18px;border:2px solid rgba(79,70,229,.25)">' +
      '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">' +
      '<div><h2 style="margin:0 0 6px">🔐 Page Access & Permission Manager <span style="font-size:.7rem;background:#dcfce7;color:#166534;padding:2px 8px;border-radius:99px;font-weight:800">v5</span></h2>' +
      '<p style="margin:0;color:var(--gray-600);max-width:920px">Admin controls which portal pages appear in the sidebar for Staff, Parents and Students, and which roles can read/write. <b>Nav</b> = show in sidebar, <b>Read</b> = open the page (also via direct URL), <b>Write</b> = Add/Edit/Delete buttons enabled. Admin/Super Admin always keeps full access to every page.</p></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-primary" onclick="App.saveAccessManager()">💾 Save all</button><button class="btn btn-outline" onclick="App.resetAccessManager()">↺ Reset to defaults</button></div></div>' +
      /* V12.4 (pass 72 #1b): search pane — find any page instantly. */
      '<div style="margin-top:12px;display:flex;gap:10px;align-items:center;flex-wrap:wrap">' +
      '<input class="form-input" id="am-search" placeholder="🔍 Search pages… (e.g. students, fees, ID card)" style="max-width:340px" oninput="App.filterAccessManager(this.value)">' +
      '<span id="am-search-count" style="font-size:.8rem;color:var(--gray-500)"></span>' +
      '<span style="font-size:.76rem;color:var(--gray-500)">💡 Brand/self-service pages (Profile, ID Cards, Developer…) are always visible to their roles; the manager can add but never remove them.</span></div>' +
      '<div class="table-wrap" style="margin-top:14px;max-height:560px;overflow:auto"><table><thead><tr><th>Page / Module</th><th colspan="3">Staff</th><th colspan="3">Parent</th><th colspan="3">Student</th><th>File</th></tr><tr><th></th><th>Nav</th><th>Read</th><th>Write</th><th>Nav</th><th>Read</th><th>Write</th><th>Nav</th><th>Read</th><th>Write</th><th></th></tr></thead><tbody>' +
      rows.map(r => '<tr data-access-row="'+esc(r.id)+'"><td><strong>'+esc(r.label)+'</strong><br><small>'+esc(r.id)+'</small></td>' +
        // Staff: nav + read + write
        '<td style="text-align:center"><input type="checkbox" data-nav-role="staff" '+(navShows(r.id,'staff')?'checked':'')+'></td>'+
        '<td style="text-align:center"><input type="checkbox" data-access-role="staff" '+(readHas(r.allow,'staff')?'checked':'')+'></td>'+
        '<td style="text-align:center"><input type="checkbox" data-write-role="staff" '+(writeHas(r.id,'staff')?'checked':'')+'></td>'+
        // Parent
        '<td style="text-align:center"><input type="checkbox" data-nav-role="parent" '+(navShows(r.id,'parent')?'checked':'')+'></td>'+
        '<td style="text-align:center"><input type="checkbox" data-access-role="parent" '+(readHas(r.allow,'parent')?'checked':'')+'></td>'+
        '<td style="text-align:center"><input type="checkbox" data-write-role="parent" '+(writeHas(r.id,'parent')?'checked':'')+'></td>'+
        // Student
        '<td style="text-align:center"><input type="checkbox" data-nav-role="student" '+(navShows(r.id,'student')?'checked':'')+'></td>'+
        '<td style="text-align:center"><input type="checkbox" data-access-role="student" '+(readHas(r.allow,'student')?'checked':'')+'></td>'+
        '<td style="text-align:center"><input type="checkbox" data-write-role="student" '+(writeHas(r.id,'student')?'checked':'')+'></td>'+
        '<td><small>'+esc(r.href)+'</small></td></tr>').join('') +
      '</tbody></table></div></section>';
    content.insertAdjacentHTML('beforeend', html);
    /* V10.6 (#5): the Permission Manager is a long, wide matrix — freeze its
       two-row header at the top and the Page/Module column at the left so
       admins always see WHICH page and WHICH role a checkbox belongs to,
       on desktop and mobile alike. */
    try { const t = document.querySelector('#role-access-manager table'); if (t && window.CRUD && CRUD.applyStickyTable) CRUD.applyStickyTable(t); } catch(_) {}
  },

  /* V12.4: live search filter for the Access Manager rows. */
  filterAccessManager(q) {
    q = String(q || '').trim().toLowerCase();
    let shown = 0, total = 0;
    document.querySelectorAll('#role-access-manager [data-access-row]').forEach(row => {
      total++;
      const id = (row.getAttribute('data-access-row') || '').toLowerCase();
      const label = (row.querySelector('td strong') ? row.querySelector('td strong').textContent : '').toLowerCase();
      const hit = !q || id.includes(q) || label.includes(q);
      row.style.display = hit ? '' : 'none';
      if (hit) shown++;
    });
    const c = document.getElementById('am-search-count');
    if (c) c.textContent = q ? (shown + ' of ' + total + ' pages match') : '';
  },

  async saveAccessManager() {
    const readMap = {}, writeMap = {}, navShowMap = {};
    document.querySelectorAll('#role-access-manager [data-access-row]').forEach(row => {
      const id = row.getAttribute('data-access-row');
      readMap[id] = [...row.querySelectorAll('[data-access-role]:checked')].map(c => c.getAttribute('data-access-role'));
      writeMap[id] = [...row.querySelectorAll('[data-write-role]:checked')].map(c => c.getAttribute('data-write-role'));
      navShowMap[id] = [...row.querySelectorAll('[data-nav-role]:checked')].map(c => c.getAttribute('data-nav-role'));
    });
    this.roleAccessMap = readMap;
    this.roleWriteMap = writeMap;
    try { localStorage.setItem('sc-nav-show-map', JSON.stringify(navShowMap)); } catch (e) {}
    try { localStorage.setItem('sc-role-access-map', JSON.stringify(readMap)); localStorage.setItem('sc-role-write-map', JSON.stringify(writeMap)); } catch(e) {}
    const supabase = window.sb || this.sb;
    if (supabase && supabase.from) {
      try { await supabase.from('school_settings').upsert({ id: 1, role_access: readMap, role_write: writeMap }, { onConflict: 'id' }); } catch(e) { console.warn('Access map Supabase sync skipped:', e.message || e); }
    }
    toast('Access and write permissions saved. Navigation and Add/Edit/Delete permissions will update immediately.', 'success', 6000);
    this.applyRoleNav(this.currentRole || 'admin');
  },

  async resetAccessManager() {
    if (!confirm('Reset page access to the generator defaults?')) return;
    this.roleAccessMap = null;
    try { localStorage.removeItem('sc-role-access-map'); localStorage.removeItem('sc-role-write-map'); } catch(e) {}
    const supabase = window.sb || this.sb;
    if (supabase && supabase.from) {
      try { await supabase.from('school_settings').upsert({ id: 1, role_access: null, role_write: null }, { onConflict: 'id' }); } catch(e) {}
    }
    toast('Default role access restored. Reloading…', 'info');
    setTimeout(()=>location.reload(), 700);
  },

  /* =================================================================
     NAVIGATION
     ================================================================= */
  NAV_ORDER: ['dashboard','profile','student-profile','change-password','notifications','academic_setup','students','staff','parents','classes','subjects','departments','attendance','timetable','timetable-generator','sow','lesson_plans','results','report-cards','midterm-reports','prep-exam-reports','affective_traits','psychomotor_traits','report_comments','academic-records','transcripts','rubrics','cbt','cbt-prompts','cbt-multi','cbt-exam','entrance','assignments','digital_library','library','book_request','eresources','lms','announcements','events','school_calendar','messages','inbox','broadcast','complaints','voting','surveys','gallery','birthdays','fees','school-fees','school-products','payment-history','payments_online','finance','financial_aid','donations','hr','payroll','staff_loans','staff_bonus','appraisals','leave','substitutions','admissions','exam_registrations','promotion','alumni','certificates','transfer_cert','idcards','flyer','document_builder','conduct','behaviour','health','counselling','support_plans','diary','gamification','hostel','cafeteria','menu','transport','fleet_tracking','visitors','checkin','front_desk','lost_found','parent_meeting','facility_booking','library_borrowers','career_counseling','helpdesk','directory','reports','analytics','inventory','storage','compliance','activity_log','admin-data','approvals','settings','teacher-overview','feature-guide','hmg-digital-products','status-manager','developer'],

  // v2 NAV-01: Pages may be generated from older static templates whose
  // hand-written sidebars do not contain later modules. Inject these canonical
  // links at runtime so navigation is complete, then apply the normal role/RLS
  // visibility rules. This avoids relying on one stale page template.
  ESSENTIAL_NAV: [
    ['affective_traits','⭐','Affective Domain','affective_traits.html','super_admin admin principal proprietor head_teacher bursar staff teacher'],
    ['psychomotor_traits','🏃','Psychomotor Domain','psychomotor_traits.html','super_admin admin principal proprietor head_teacher bursar staff teacher'],
    ['report_comments','💬','Report Card Comments','report_comments.html','super_admin admin principal proprietor head_teacher bursar staff teacher'],
    /* V12.74 (item 2): the Prep Exam Results page existed with a full backend but
       NOTHING linked to it — no sidebar entry on any page — so the feature was
       unreachable and looked missing. Injected for every page here. */
    ['prep_exam_reports','🧪','Prep Exam Results','prep-exam-reports.html','super_admin admin principal proprietor head_teacher bursar staff teacher'],
    ['school_fees','💳','School Fee Structure','school-fees.html','super_admin admin principal proprietor head_teacher bursar'],
    ['school_products','🛍️','School Products','school-products.html','super_admin admin principal proprietor head_teacher bursar'],
    ['status_manager','🔐','Role & Status Manager','status-manager.html','super_admin admin principal proprietor head_teacher bursar'],
    ['ecosystem','🌐','HMG Ecosystem','ecosystem.html','super_admin admin principal proprietor head_teacher bursar staff teacher parent student'],
    ['hmg_digital_products','🏢','HMG Digital Products','hmg-digital-products.html','super_admin admin principal proprietor head_teacher bursar staff teacher parent student']
  ],
  ensureEssentialNav() {
    const nav=document.querySelector('.app-nav'); if(!nav) return;
    this.ESSENTIAL_NAV.forEach(([id,icon,label,href,allow]) => {
      if(nav.querySelector('[data-module-id="'+id+'"]')) return;
      const a=document.createElement('a'); a.href=href; a.dataset.moduleId=id; a.dataset.roleAllow=allow;
      a.innerHTML='<span class="app-nav-icon">'+icon+'</span><span>'+label+'</span>';
      nav.appendChild(a);
    });
  },

  injectNavSearch() {
    try {
      const nav = document.querySelector('.app-nav'); if (!nav) return;
      if (document.getElementById('nav-search-box')) return;
      const wrap = document.createElement('div');
      wrap.id = 'nav-search-box';
      wrap.style.cssText = 'padding:8px 10px 4px;position:sticky;top:0;background:inherit;z-index:5';
      wrap.innerHTML = '<div style="position:relative">' +
        '<input id="nav-search" type="search" placeholder="🔎 Search pages…" autocomplete="off" ' +
        'style="width:100%;padding:8px 30px 8px 12px;border:1px solid var(--gray-200,#e2e8f0);border-radius:10px;font-size:.85rem;background:var(--white,#fff);color:inherit">' +
        '<button id="nav-search-clear" title="Clear" style="position:absolute;right:6px;top:50%;transform:translateY(-50%);border:0;background:none;cursor:pointer;font-size:.9rem;display:none">✕</button></div>' +
        '<div id="nav-search-empty" style="display:none;font-size:.75rem;color:var(--gray-500,#64748b);padding:6px 2px">No pages match.</div>';
      nav.insertBefore(wrap, nav.firstChild);
      const inp = wrap.querySelector('#nav-search');
      const clr = wrap.querySelector('#nav-search-clear');
      const empty = wrap.querySelector('#nav-search-empty');
      const apply = () => {
        const q = inp.value.trim().toLowerCase();
        clr.style.display = q ? '' : 'none';
        let shown = 0;
        nav.querySelectorAll('a[data-module-id]').forEach(a => {
          const roleHidden = a.dataset.navRoleHidden === '1';
          const match = !q || a.textContent.toLowerCase().includes(q) || (a.getAttribute('data-module-id') || '').replace(/[-_]/g, ' ').includes(q);
          a.style.display = (roleHidden || !match) ? 'none' : '';
          if (!roleHidden && match) shown++;
        });
        empty.style.display = (q && !shown) ? '' : 'none';
      };
      inp.addEventListener('input', apply);
      inp.addEventListener('keydown', e => { if (e.key === 'Escape') { inp.value = ''; apply(); inp.blur(); } });
      clr.addEventListener('click', () => { inp.value = ''; apply(); inp.focus(); });
    } catch (e) {}
  },

  normalizeNavOrder() {
    try {
      const nav = document.querySelector('.app-nav'); if (!nav) return;
      const links = [...nav.querySelectorAll('a[data-module-id]')];
      if (links.length < 2) return;
      // FIX NAV-01: dedupe by NORMALIZED module id, not the raw data-module-id.
      // The codebase uses both 'school_fees' and 'school-fees' as ids (e.g.
      // ESSENTIAL_NAV injects 'school_fees' while hand-written nav uses
      // 'school-fees'); without normalization both links survived and the
      // sidebar showed every aliased module twice.
      const seen = new Set();
      links.forEach(a => {
        const id = App.normalizeModuleId(a.getAttribute('data-module-id'));
        if (seen.has(id)) a.remove(); else seen.add(id);
      });
      const order = App.NAV_ORDER;
      const remaining = [...nav.querySelectorAll('a[data-module-id]')];
      const rank = (a) => { const i = order.indexOf(a.getAttribute('data-module-id')); return i === -1 ? order.length + remaining.indexOf(a) : i; };
      remaining.sort((a, b) => rank(a) - rank(b)).forEach(a => nav.appendChild(a));
    } catch (e) {}
  },

  applyRoleNav(role) {
    document.body.dataset.roleReady = '1';
    document.body.dataset.currentRole = String(role || '').toLowerCase();
    App.ensureEssentialNav();
    App.normalizeNavOrder();
    App.markActiveNav();
    App.injectNavSearch();
    const links = [...document.querySelectorAll('[data-role-allow]')];
    const isAdmin=App.isOwnerRole(role);
    /* V9.7 ROOT CAUSE (leadership nav shrank to ONE page): principal/
       head_teacher/bursar fell into the generic branch below, where the
       Page Access Manager maps (sc-nav-show-map / role_access) apply — and
       those maps only carry staff/parent/student columns. Every page the
       admin ever saved in the manager got HIDDEN for leadership roles;
       exam-timetable only survived because it was added AFTER the map was
       last saved (no entry → default visible). Leadership is admin-tier:
       the maps must never apply to them. */
    const isLeader=!isAdmin&&['principal','head_teacher','headteacher','bursar'].includes(String(role||'').toLowerCase());
    /* v5: per-role nav-visibility map (admin can override per-page per-role) */
    let navShowMap = {};
    try { navShowMap = JSON.parse(localStorage.getItem('sc-nav-show-map') || '{}'); } catch(_){}

    links.forEach(el => {
      const moduleId = el.getAttribute('data-module-id') || el.getAttribute('href') || '';
      // Three-layer permission check:
      //  1. data-role-allow: explicit role list
      //  2. App.canAccessAllowList: expands role inheritance (admin -> staff -> teacher etc.)
      //  3. App.moduleAllowedForRole: family blacklist/whitelist + page-specific deny
      const familyReadOnly = ['parent','student'].includes(String(role||'').toLowerCase()) && App.moduleAllowedForRole(moduleId, role);
      const allowOk = familyReadOnly || (App.canAccessAllowList(App.allowTextForElement(el), role) && App.moduleAllowedForRole(moduleId, role));
      let ok = allowOk;
      /* v5: if the page is in the nav-show map and the role is NOT in it, hide it (even if allowOk=true) */
      if (ok && navShowMap[moduleId] && Array.isArray(navShowMap[moduleId]) && !isAdmin && !App.MAP_IMMUNE.has(App.normalizeModuleId(moduleId))) {
        // Use the roleSet to expand admin/staff/teacher inheritance
        const roles = App.roleSet(role);
        const visible = navShowMap[moduleId].some(r => roles.has(r));
        if (!visible) {
          ok = false;
          // but the page itself is still readable — just don't show in sidebar
        }
      }
      if (isAdmin) {
        el.style.display = '';
        el.dataset.navRoleHidden = '0';
        el.classList.remove('nav-locked');
      } else if (isLeader) {
        /* V9.7: full nav for the leadership tier — only the owner cockpit hides.
           V10.1 (#8): modules set to 'none' hide too (per-user grants override). */
        const mid=App.normalizeModuleId(moduleId);
        let show=!App.LEADERSHIP_OWNER_ONLY.has(mid);
        try{if(show&&(App._moduleAccess||{})[mid]==='none'){const g=App._myModuleGrants||new Set();show=g.has(mid);}}catch(_){}
        el.style.display = show ? '' : 'none';
        el.dataset.navRoleHidden = show ? '0' : '1';
        el.classList.remove('nav-locked');
        ok = show;
      } else {
        // ENTERPRISE V9 (issue 3 — policy update by client): admin-only pages
        // must NOT appear on student/parent/staff navigation at all. Restricted
        // links are now REMOVED from the menu for non-admin roles.
        el.style.display = ok ? '' : 'none';
        el.dataset.navRoleHidden = ok ? '0' : '1';
        el.classList.remove('nav-locked');
      }
      if (!ok) {
        el.setAttribute('aria-disabled', 'true');
        el.setAttribute('title', 'Hidden in your sidebar (admin disabled it)');
      } else {
        el.removeAttribute('aria-disabled');
        el.removeAttribute('title');
      }
    });

    App.applyVisibilityTokens(role);
    App.ensureNavNotBlank(role);
    App.enforceCurrentPageAccess(role);
    App.refreshCurrentCrudAfterRole(role);
  },

  refreshCurrentCrudAfterRole(role) {
    try {
      const page = currentPage();
      if (window.CRUD && CRUD.def && CRUD.def(page)) {
        clearTimeout(App._crudRoleTimer);
        // FIX #1: Increased debounce from 150ms to 600ms to prevent race
        // condition where the initial renderList (from loadPageData) is
        // overridden by this role-refresh before data arrives from Supabase.
        // The 600ms window gives the first render time to complete.
        App._crudRoleTimer = setTimeout(() => {
          if (typeof CRUD.renderList === 'function') {
            try { CRUD.renderList(page, { roleRefresh: true }); } catch(e) {}
          }
          // Apply read-only role enforcement to the form fields
          try { App.enforceReadOnlyForm(role, page); } catch(e) {}
        }, 600);
      }
    } catch(e) {}
  },

  /* Enforce read-only on forms for parent/student roles. */
  enforceReadOnlyForm(role, page) {
    const r = String(role || '').toLowerCase();
    if (!['parent','student'].includes(r)) return;
    // Disable every Add/Edit/Delete button on the page
    document.querySelectorAll('[data-admin-only],[data-staff-only]').forEach(el => {
      if (el.tagName === 'BUTTON' || el.tagName === 'A' || el.tagName === 'INPUT') {
        el.style.display = 'none';
      } else {
        el.style.display = 'none';
      }
    });
    // Disable any input/select inside the main content that isn't already readonly
    const content = document.querySelector('.app-content');
    if (!content) return;
    content.querySelectorAll('input:not([type=checkbox]):not([type=radio]), textarea, select').forEach(el => {
      if (el.closest('#nav-search-box')) return;
      if (el.readOnly || el.disabled) return;
      el.setAttribute('readonly', 'readonly');
      el.setAttribute('aria-readonly', 'true');
      el.style.backgroundColor = '#f8fafc';
    });
  },

  applyVisibilityTokens(role) {
    const allow = (selector, yes) => document.querySelectorAll(selector).forEach(el => el.style.display = yes ? '' : 'none');
    const r = String(role || '').toLowerCase();
    const isAdmin=App.isManagerRole(r),isOwner=App.isOwnerRole(r);
    const isStaff = ['staff','teacher'].includes(r);
    const isParent = r === 'parent';
    const isStudent = r === 'student';

    allow('[data-admin-only]',isAdmin);allow('[data-owner-only]',isOwner);
    allow('[data-staff-only]', isAdmin || isStaff);
    allow('[data-parent-only]', isParent);
    allow('[data-student-only]', isStudent);
    allow('[data-family-only]', isAdmin || isStaff || isParent || isStudent);
    allow('[data-nonadmin-only]', !isAdmin);

    document.querySelectorAll('[data-signout]').forEach(el => {
      el.style.display = (r === 'guest' || r === 'demo') ? 'none' : '';
    });

    document.querySelectorAll('[data-readonly-role]').forEach(el => {
      const list = String(el.getAttribute('data-readonly-role') || '').split(/\s+/).filter(Boolean);
      const yes = !isAdmin && (list.includes(r) || (isStaff && list.includes('staff')));
      el.disabled = !!yes;
      el.setAttribute('aria-disabled', yes ? 'true' : 'false');
      if (yes) el.title = 'Read-only for your role';
      else el.removeAttribute('title');
    });
  },

  ensureNavNotBlank(role) {
    const nav = document.querySelector('.app-nav');
    if (!nav) return;
    const links = [...nav.querySelectorAll('a')].filter(a => a.style.display !== 'none');
    if (links.length) return;
    const safe = new Set(['dashboard.html','notifications.html','feature-guide.html','about.html','contact.html']);
    [...nav.querySelectorAll('a')].forEach(a => {
      if (safe.has((a.getAttribute('href') || '').toLowerCase())) {
        a.style.display = '';
        a.classList.remove('nav-locked');
      }
    });
  },

  enforceCurrentPageAccess(role) {
    // v2 — BUG #1 FIX: if role hasn't been resolved yet (e.g. Supabase
    // profile fetch is still in flight, or auth getUser() rejected), do
    // NOT show the "guest" error. Bail out silently and let the async
    // resolveAndApplyRole() finish — the page will then re-render with
    // the correct role. Without this guard, every page rendered the
    // "Your role (guest) does not have permission" error on first paint.
    if (!role || role === 'guest' || role === 'demo' || role === 'pending') {
      // Only block for demo/guest when the page has data-require-role
      const shell = document.querySelector('.app-layout[data-require-role]');
      if (shell) {
        // If Supabase is not configured, show a friendly setup message.
        if (!window.sb) {
          const content = document.querySelector('.app-content');
          if (content && !document.getElementById('sc-setup-required')) {
            content.innerHTML = '<div class="card" style="max-width:720px;margin:30px auto;text-align:center;border-color:#fde68a;background:#fffbeb;padding:40px;border-radius:18px">' +
              '<div style="font-size:3rem;margin-bottom:14px">🛠️</div>' +
              '<h2 style="margin-bottom:10px">Setup required</h2>' +
              '<p style="color:var(--gray-700);margin-bottom:14px">The portal is not yet connected to a database. To finish setup:</p>' +
              '<ol style="text-align:left;color:var(--gray-700);max-width:520px;margin:0 auto 14px;line-height:1.7">' +
              '<li>Open <code>assets/js/config.js</code> in your editor.</li>' +
              '<li>Paste your Supabase URL and anon key.</li>' +
              '<li>Run <code>database/complete-schema.sql</code> in Supabase SQL editor.</li>' +
              '<li>Reload this page.</li></ol>' +
              '<a class="btn btn-primary" href="login.html">Go to login</a></div>';
          }
          return;
        }
        // Otherwise (Supabase configured, but role not yet resolved)
        // let the page continue loading. resolveAndApplyRole() will
        // run enforceCurrentPageAccess again when the real role is set.
        return;
      }
      // No data-require-role and not authed → let the page render
      // its own public state.
      return;
    }
    if(App.isOwnerRole(role))return;
    const shell=document.querySelector('.app-layout[data-require-role]');
    if (!shell) return;
    const active = document.querySelector('.app-nav a.active');
    const required = active ? App.allowTextForElement(active) : shell.getAttribute('data-require-role');
    /* V12.79 (round 24, item 5) — A PAGE THAT NAMES A ROLE MAY BE READ BY IT.
       ------------------------------------------------------------------
       The Exam Timetable is where a learner finds their prep sittings and the
       "Sit now" door, and its own navigation entry names parent and student as
       readers. The check below consulted the module maps INSTEAD of that list,
       so a student who opened the page was shown "🔒 Restricted Page" — locked
       out of the one screen that tells them when to sit their rehearsal, while
       the dashboard happily linked them to it. That is why the page looked
       broken from a phone at home.
       A role written literally in the page's own data-role-allow list is now
       believed: the page is served read-only (its edit buttons are stripped by
       enforceReadOnlyForm, and RLS still guards every row), instead of being
       replaced by a lock screen. Pages that do not name the role are unchanged. */
    {
      const literal = String(App.allowTextForElement(active) || shell.getAttribute('data-require-role') || '')
        .toLowerCase().split(/\s+/).filter(Boolean);
      const r0 = String(role || '').toLowerCase();
      if (literal.includes(r0) || (r0 === 'teacher' && literal.includes('staff'))) return;
    }
    const blockedByNav = active && active.style.display === 'none';
    const activeId = active ? (active.getAttribute('data-module-id') || active.getAttribute('href') || '') : currentPage();
    const familyReadOnly = ['parent','student'].includes(String(role||'').toLowerCase()) && App.moduleAllowedForRole(activeId, role);
    const blockedByRole = (!familyReadOnly && required && !App.canAccessAllowList(required, role)) || !App.moduleAllowedForRole(activeId, role);

    if (!blockedByNav && !blockedByRole && !(active && active.classList.contains('nav-locked'))) return;

    const pageTitle = (active && active.textContent.trim()) || document.title || 'this page';
    const content = document.querySelector('.app-content');
    if (content) {
      content.innerHTML = '<div class="card" style="max-width:760px;margin:30px auto;text-align:center;border-color:#fecaca;background:#fff7f7;padding:40px;border-radius:18px">' +
        '<div style="font-size:3rem;margin-bottom:16px">🔒</div>' +
        '<h2 style="margin-bottom:12px">Restricted Page</h2>' +
        '<p style="color:var(--gray-700);margin-bottom:16px">Your role (<strong>'+esc(role)+'</strong>) does not have permission to access <strong>'+esc(pageTitle)+'</strong>.</p>' +
        '<div style="display:flex;gap:12px;justify-content:center;flex-wrap:wrap">' +
        '<a class="btn btn-primary" href="dashboard.html">Return to Dashboard</a>' +
        '<a class="btn btn-outline" href="login.html">Sign In</a></div></div>';
    }
  },

  /* ----- Auth ----- */
  async handleSignIn(e) {
    e.preventDefault();
    if (e.target.dataset.signingIn === '1') return;
    e.target.dataset.signingIn = '1';
    const fd = new FormData(e.target);
    let email = (fd.get('email') || '').trim().toLowerCase();
    const password = String(fd.get('password') || '').trim();
    let supabase = window.sb || this.sb || null;
    /* ==================================================================
       ROUND 94 — "I was unable to log in" (the screenshot: an alert saying
       "Database not configured. Please edit assets/js/config.js with your
       Supabase URL and anon key.").
       ------------------------------------------------------------------
       The sentence was true and useless: it named a file the person reading it
       cannot edit, it arrived as an alert that cannot be read twice, and it left
       the site dead until somebody redeployed. The page now opens the connection
       panel, the two values are tested against the project and saved for this
       browser, and the SAME sign-in is retried without a reload.
       ================================================================== */
    if (!supabase && window.SCDB) {
      e.target.dataset.signingIn = '0';
      const btn0 = e.target.querySelector('button[type=submit]');
      if (btn0) { btn0.disabled = false; if (btn0.dataset.label) btn0.textContent = btn0.dataset.label; }
      window.SCDB.need('Signing in', function () { App.handleSignIn(e); });
      return;
    }
    if (!supabase) {
      e.target.dataset.signingIn = '0';
      alert('This page could not reach assets/js/db-setup.js, so it cannot ask for the database settings. Reload with Ctrl+Shift+R.');
      return;
    }
    const btn = e.target.querySelector('button[type=submit]');
    if (btn) { btn.disabled = true; btn.dataset.label = btn.textContent; btn.textContent = 'Signing in…'; }
    if (email && email.indexOf('@') === -1) {
      try {
        const { data: resolved, error: rerr } = await supabase.rpc('lookup_login_email', { p_identifier: email });
        if (!rerr && resolved) { email = String(resolved).toLowerCase(); }
        else if (rerr && window.SCBudget && /exceed_|restricted|paused/i.test(String(rerr.message || ''))) {
          /* ROUND 111 — the ID lookup failed because the project is restricted, not
             because the ID is wrong. Saying "no account found" here sent a school
             hunting for a typo while the real answer was on the billing page. */
          if (btn) { btn.disabled = false; btn.textContent = btn.dataset.label || 'Sign in'; }
          e.target.dataset.signingIn = '0';
          App.showAuthError(window.SCBudget.explainAuthError(rerr));
          return;
        }
        else {
          if (btn) { btn.disabled = false; btn.textContent = btn.dataset.label || 'Sign in'; }
          e.target.dataset.signingIn = '0';
          alert('No account found for ID "' + email.toUpperCase() + '".');
          return;
        }
      } catch(_) {}
    }
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      if (btn) { btn.disabled = false; btn.textContent = btn.dataset.label || 'Sign in'; }
      e.target.dataset.signingIn = '0';
      /* ==================================================================
         ROUND 111 — THE SCREENSHOT, ANSWERED.
         "Sign-in failed: Service for this project is restricted due to the
         following violations: exceed_egress_quota" was shown as one line in an
         alert: true, unactionable, and it made a billing state look like a
         password problem. Every auth error now goes through one translator
         (SCBudget.explainAuthError) and lands in a banner that stays on the page,
         can be copied, and names the three ways out — upgrade, spend cap off, or
         wait for the cycle date.
         ================================================================== */
      const friendly = (window.SCBudget && window.SCBudget.explainAuthError)
        ? window.SCBudget.explainAuthError(error)
        : ('Sign-in failed: ' + (error.message || 'Check your email and password.'));
      App.showAuthError(friendly);
      return;
    }
    try { await App.ensureProfileAfterLogin(data && data.user, email); } catch(e) {}
    App.logActivity('login', 'auth', email);
    location.href = 'dashboard.html';
  },

  /* One place that puts an auth problem in front of a human: a banner if the page has
     one (login.html does), otherwise the OS dialog as a last resort. */
  showAuthError(text) {
    const box = document.getElementById('auth-error');
    if (box) {
      box.style.display = 'block';
      const inner = document.getElementById('auth-error-text');
      if (inner) inner.textContent = text; else box.textContent = text;
      box.setAttribute('role', 'alert');
      try { box.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) { }
      const copy = document.getElementById('auth-error-copy');
      if (copy) copy.onclick = function () {
        try { navigator.clipboard.writeText(text); copy.textContent = 'Copied'; }
        catch (_) { copy.textContent = 'Copy failed'; }
      };
      return;
    }
    alert(text);
  },

  async ensureProfileAfterLogin(user, email) {
    const supabase = window.sb || this.sb || null;
    if (!supabase || !user) return;
    try {
      const { data: existing } = await supabase.from('profiles').select('id,role,status').eq('id', user.id).maybeSingle();
      if (!existing) {
        await supabase.from('profiles').insert({ id: user.id, email: email || user.email, full_name: user.user_metadata?.full_name || '', role: user.user_metadata?.role || 'student', status: 'active' });
      }
    } catch(e) {}
  },

  async handleSignUp(e) {
    e.preventDefault();
    const fd = new FormData(e.target);
    let supabase = window.sb || this.sb || null;
    if (!supabase && window.SCDB) {
      window.SCDB.need('Creating an account', function () { App.handleSignUp(e); });
      return;
    }
    if (!supabase) { alert('This page could not reach assets/js/db-setup.js, so it cannot ask for the database settings. Reload with Ctrl+Shift+R.'); return; }
    const btn = e.target.querySelector('button[type=submit]');
    if (btn) { btn.disabled = true; btn.dataset.label = btn.textContent; btn.textContent = 'Submitting…'; }
    /* V12.7: robust scenario-aware capture — new vs returning after disaster recovery.
       - Students: admission_no (required for returning, optional for new)
       - Staff: staff_no (required for returning, optional for new)
       - Parents: children_admission_nos optional, email is the bridge
       - All: account_scenario new/returning stored in user_metadata for audit
       - Help text exactly: "if your school recovered from Drive, enter your admission number — your old results, fees and ID photo will re-link automatically."
    */
    const roleUp = String(fd.get('role')||'').toLowerCase();
    const scenario = String(fd.get('account_scenario')||'new').toLowerCase();
    const admNo = String(fd.get('admission_no')||'').trim();
    const stfNo = String(fd.get('staff_no')||'').trim();
    const childrenNos = String(fd.get('children_admission_nos')||'').trim();
    // Validation for returning scenario
    if(scenario==='returning'){
      if(roleUp==='student' && !admNo){
        alert('Returning student: please enter your Admission No — if your school recovered from Drive, enter your admission number — your old results, fees and ID photo will re-link automatically.');
        if (btn) { btn.disabled = false; btn.textContent = btn.dataset.label || 'Request access'; }
        return;
      }
      if(['staff','teacher','admin','super_admin','principal','proprietor','head_teacher','bursar'].includes(roleUp) && !stfNo){
        // staff_no optional if email matches, but warn
        console.warn('Returning staff without staff_no — will try email bridge');
      }
    }
    const { data, error } = await supabase.auth.signUp({
      email: (fd.get('email') || '').trim(),
      password: fd.get('password') || '',
      options: { data: { full_name: fd.get('full_name'), phone: fd.get('phone'), role: fd.get('role'), admission_no: admNo, staff_no: stfNo, account_scenario: scenario, children_admission_nos: childrenNos } }
    });
    /* V12.6-12.7: best-effort — if the profile row already exists (email confirmation
       flow), update the linking columns directly so the trigger fires even before
       the auth hook creates the profile. Also store scenario for admin audit. */
    try{
      if(data && data.user && data.user.id){
        const patch={};
        if(roleUp==='student' && admNo) patch.admission_no=admNo;
        if(['staff','teacher','admin','super_admin','principal','proprietor','head_teacher','bursar'].includes(roleUp) && stfNo) patch.staff_no=stfNo;
        // Also try to store scenario in profiles if column exists (future-proof)
        if(Object.keys(patch).length){
          const upd = await supabase.from('profiles').update(patch).eq('id', data.user.id);
          if(upd.error) console.warn('Profile patch failed', upd.error.message);
        }
        // If parent returning with children nos, store in module_records for admin reference (non-critical)
        if(roleUp==='parent' && childrenNos){
          try{
            await supabase.from('module_records').insert({module:'parent_returning_hint', title:'Parent returning: '+ (fd.get('full_name')||'')+' — children '+childrenNos, body:'Email: '+(fd.get('email')||'')+' — Children admission nos: '+childrenNos+' — Scenario: '+scenario, status:'pending', data:{email:fd.get('email'), children_admission_nos:childrenNos, scenario, parent_name:fd.get('full_name')}});
          }catch(_){}
        }
      }
    }catch(_){ }
    if (btn) { btn.disabled = false; btn.textContent = btn.dataset.label || 'Request access'; }
    if (error) { alert('Request failed: ' + (error.message || 'Could not create request.')); return; }
    alert('✅ Request sent! Check your email to confirm, then wait for admin approval.');
    if (e.target.reset) e.target.reset();
    App.switchAuthTab('signin');
  },

  switchAuthTab(tab) {
    const s = document.getElementById('signin-form');
    const u = document.getElementById('signup-form');
    const ts = document.getElementById('tab-signin');
    const tu = document.getElementById('tab-signup');
    if (!s || !u) return;
    if (tab === 'signup') {
      s.style.display = 'none'; u.style.display = 'block';
      if (tu) tu.className = 'btn btn-primary'; if (ts) ts.className = 'btn btn-outline';
    } else {
      s.style.display = 'block'; u.style.display = 'none';
      if (ts) ts.className = 'btn btn-primary'; if (tu) tu.className = 'btn btn-outline';
    }
  },

  /* V12.82 — one request, not two. This used to ask the auth service who the
     user was (a network round trip) before every single activity row. The id is
     already known once the page has signed in; a logged activity must never
     cost the database an extra call under load. */
  logActivity(action, entity, entityId, details) {
    const supabase = window.sb || this.sb || null;
    if (!supabase) return;
    try {
      const p = window.SC_PROFILE || {};
      const uid = p.id || (window.App && App.currentUser && App.currentUser.id) || null;
      supabase.from('activity_log').insert({
        actor_id: uid,
        actor_email: p.email || entityId,
        action, entity, entity_id: String(entityId || ''),
        details: details || null
      }).then(() => {}, () => {});
    } catch (_) {}
  },

  bindUI() {
    document.addEventListener('click', e => {
      const a = e.target.closest('[data-app-action]');
      if (a) {
        const fn = a.dataset.appAction;
        if (App[fn]) App[fn](a);
      }
    });
  },

  toggleDarkMode() {
    const cur = document.body.dataset.theme || 'light';
    document.body.dataset.theme = cur === 'dark' ? 'light' : 'dark';
    localStorage.setItem('sc-theme', document.body.dataset.theme);
  },

  /* V12.83 — the honest waiting room. Shown only when the portal genuinely
     cannot learn who the visitor is; it retries by itself and offers a way
     out. No learner is ever impersonated while it is up. */
  showReconnectPanel() {
    if (document.getElementById('sc-reconnect')) return;
    const tries = Number(sessionStorage.getItem('sc-role-tries') || 0) + 1;
    try { sessionStorage.setItem('sc-role-tries', String(tries)); } catch(_){}
    const host = document.createElement('div');
    host.id = 'sc-reconnect';
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483100;background:#f8fafc;display:flex;align-items:center;justify-content:center;padding:24px';
    host.innerHTML = '<div style="max-width:460px;text-align:center;background:#fff;padding:38px 30px;border-radius:18px;box-shadow:0 20px 50px rgba(15,23,42,.16)">' +
      '<div style="font-size:2.6rem">📶</div>' +
      '<h2 style="margin:8px 0 10px;color:#0f172a">Still connecting to the school</h2>' +
      '<p style="color:#475569;line-height:1.6">The portal has not been able to confirm who you are yet — the connection dropped before the school server answered. Nothing has been changed and nothing is lost.</p>' +
      '<p style="color:#94a3b8;font-size:.85rem;margin-top:6px">Attempt ' + tries + ' of 3 — retrying automatically…</p>' +
      '<div style="margin-top:18px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap">' +
      '<button class="btn btn-primary" id="sc-reconnect-now">Try again now</button>' +
      '<a class="btn btn-outline" href="login.html">Sign in again</a></div></div>';
    document.body.appendChild(host);
    const again = () => { try { sessionStorage.removeItem('sc-role-tries'); } catch(_){} location.reload(); };
    const btn = document.getElementById('sc-reconnect-now');
    if (btn) btn.addEventListener('click', again);
    if (tries <= 3) setTimeout(again, 6000);
  },

  signOut() {
    const supabase = window.sb || this.sb || null;
    /* V12.83 — a sign-out is a DEVICE event, not a tab event: tell the other
       tabs (they leave too), and drop the cached PAGES so the next person at
       this phone cannot read the previous session's screens offline. */
    try { if (window.SCNet && SCNet.signedOut) SCNet.signedOut(); } catch(_){}
    try { localStorage.removeItem('sc-cached-profile'); localStorage.removeItem('sc-last-role'); } catch(_){}
    if (!supabase) { location.href = 'login.html'; return; }
    // V6.0: record the sign-out in the login audit trail before the session ends.
    try { if (window.SecurityGuard) SecurityGuard.audit('logout'); } catch(_){}
    supabase.auth.signOut().then(() => { location.href = 'login.html'; });
  },

  toggleSidebar() {
    const el = document.getElementById('app-sidebar');
    if (el) el.classList.toggle('open');
  },

  switchCampus(name) {
    localStorage.setItem('sc-campus', name);
    location.reload();
  },

  async loadPageData() {
    const path = location.pathname.split('/').pop().replace('.html','') || 'dashboard';
    if (path === 'dashboard' && App.loadDashboard) App.loadDashboard();
    if (path === 'voting' && typeof VotingUI !== 'undefined') VotingUI.renderPollList();
    if (path === 'notifications' && typeof Notifications !== 'undefined') Notifications.loadDropdownItems();
    if (typeof CRUD !== 'undefined' && CRUD.def && CRUD.def(path)) { try { CRUD.renderList(path); } catch (e) {} }
    if (App['load_' + path]) App['load_' + path]();
  },

  /* V9.4 (#1/#8): CURRENT-TERM SCHOOL FEES — bold on parent/student dashboards.
     Uses the sc_student_fee_state RPC (bill from the class fee structure,
     paid this term, arrears from previous terms with the full breakdown).
     Renders into #dash-fees; parents get one panel per linked child with a
     🧾 receipt-history + print link. */
  async loadDashFees() {
    /* V9.5 ROOT-CAUSE FIX: the fee card exists in BOTH the parent and student
       dashboard sections → duplicate id="dash-fees". getElementById returned
       the FIRST (the parent's, display:none for a student), so the loader
       filled an invisible div while the student stared at "Loading fee
       summary…" forever. Now every container is filled. */
    const boxes = [...document.querySelectorAll('[id="dash-fees"],[id="dash-fees-student"]')];
    const box = boxes[0];
    const paint = (html) => boxes.forEach(b => { b.innerHTML = html; });
    if (!box || !window.sb) return;
    try {
      for (let i = 0; i < 25 && !(window.SC_PROFILE && SC_PROFILE.role); i++) await new Promise(r => setTimeout(r, 200));
      const role = String((window.SC_PROFILE || {}).role || '').toLowerCase();
      let studs = [];
      if (role === 'student') {
        const r = await sb.from('students').select('id,full_name').eq('user_id', SC_PROFILE.id);
        studs = r.data || [];
      } else if (role === 'parent') {
        const l = await sb.from('parent_child').select('student_id').eq('parent_id', SC_PROFILE.id);
        const ids = (l.data || []).map(x => x.student_id);
        if (ids.length) { const st = await sb.from('students').select('id,full_name').in('id', ids); studs = st.data || []; }
      } else {
        /* V12.60 — the school-wide view for admins was missing entirely: the
           loader returned early for every staff role, so bursars saw nothing
           here while the Fees page showed real numbers. The widget now shows
           the SAME engine's aggregates (sc_fee_overview) so both pages agree. */
        const ovr = await sb.rpc('sc_fee_overview', { p_class: null, p_term: null, p_session: null });
        if (ovr.error || !ovr.data) {
          paint('<p style="color:var(--gray-500);font-size:.85rem">School-wide fee summary needs the V12.60 database pack (database/complete-schema.sql).</p>');
          return;
        }
        const o = ovr.data || {};
        if (o.ok === false) { paint('<p style="color:var(--gray-500);font-size:.85rem">' + esc(o.error || 'Fee summary unavailable.') + '</p>'); return; }
        const cur = o.currency || '₦';
        const money = (n) => cur + Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
        const rate = Number(o.collection_rate || 0);
        const bd = Array.isArray(o.breakdown) ? o.breakdown : [];
        const zero = Number(o.students || 0) === 0;
        paint(
          (zero ? '<p style="color:var(--gray-500);font-size:.85rem">No active students yet — the school-wide figures appear here as soon as students are enrolled.</p>' : '') +
          '<div style="display:flex;gap:18px;flex-wrap:wrap;margin-bottom:10px">' +
            '<div><div style="font-size:1.5rem;font-weight:900;color:#0f172a">' + money(o.net_bill) + '</div>' +
              '<div style="font-size:.7rem;text-transform:uppercase;letter-spacing:.06em;color:var(--gray-500)">Net bill · ' + esc(o.term || '') + ' ' + esc(o.session || '') + '</div></div>' +
            '<div><div style="font-size:1.5rem;font-weight:900;color:#15803d">' + money(o.collected) + '</div>' +
              '<div style="font-size:.7rem;text-transform:uppercase;letter-spacing:.06em;color:var(--gray-500)">Paid</div></div>' +
            '<div><div style="font-size:1.5rem;font-weight:900;color:' + (Number(o.outstanding || 0) > 0 ? '#b91c1c' : '#15803d') + '">' + money(o.outstanding) + '</div>' +
              '<div style="font-size:.7rem;text-transform:uppercase;letter-spacing:.06em;color:var(--gray-500)">Outstanding (incl. arrears)</div></div>' +
          '</div>' +
          '<div style="height:10px;border-radius:999px;background:#e2e8f0;overflow:hidden;margin-bottom:6px" title="' + rate + '% of the net bill collected">' +
            '<div style="height:100%;width:' + Math.max(0, Math.min(100, rate)) + '%;background:' + (rate >= 100 ? '#15803d' : '#16a34a') + '"></div></div>' +
          '<div style="font-size:.78rem;color:var(--gray-500);margin-bottom:10px">' + rate + '% collected · ' +
            Number(o.fully_paid || 0) + ' fully paid · ' + Number(o.debtors || 0) + ' owing · ' + Number(o.partial || 0) + ' part-paid of ' + Number(o.students || 0) + ' students</div>' +
          /* concise, exact breakdown — every row reconciles with the Fees page */
          (bd.length ? '<table style="width:100%;font-size:.82rem;border-collapse:collapse;margin-bottom:8px">' +
            bd.map(x => '<tr><td style="padding:2px 4px;color:#334155">' + esc(x.item) + '</td>' +
              '<td style="padding:2px 4px;text-align:right;font-weight:700;color:' + (Number(x.amount) < 0 ? '#15803d' : '#0f172a') + '">' +
              (Number(x.amount) < 0 ? '−' : '') + money(Math.abs(Number(x.amount) || 0)) + '</td></tr>').join('') +
            '<tr><td style="padding:4px;border-top:1px solid #cbd5e1"><b>Outstanding</b></td>' +
            '<td style="padding:4px;border-top:1px solid #cbd5e1;text-align:right"><b style="color:#b91c1c">' + money(o.outstanding) + '</b></td></tr>' +
            '</table>' : '') +
          '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
            '<a class="btn btn-sm btn-primary" href="fees.html">Open Fees &amp; Payments</a>' +
            '<a class="btn btn-sm btn-outline" href="fees.html#fee-statement">🖨️ Paid vs outstanding statement</a>' +
            '<button class="btn btn-sm btn-outline" onclick="App.loadDashFees()">🔄 Refresh</button>' +
          '</div>' +
          '<p style="font-size:.74rem;color:var(--gray-500);margin:8px 0 0">Identical figures to the Fees page — both read the same server-side fee engine.</p>');
        return;
      }
      if (!studs.length) { paint('<p style="color:var(--gray-500);font-size:.85rem">No linked student record yet — fees appear here once the admin links the account.</p>'); return; }
      const money = (cur, n) => cur + Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
      let h = '';
      for (const s of studs) {
        const r = await sb.rpc('sc_student_fee_state', { p_student: s.id });
        /* ================================================================
           V12.68 — STOP LYING ABOUT THE REASON.
           This branch used to print "run database/complete-schema.sql" for
           ANY error, which sent the school chasing a file that had been
           superseded four releases earlier. The fee engine is in the complete
           schema; the only thing that can genuinely be missing now is a stale
           PostgREST catalogue. So: name the real cause, keep the technical
           detail visible for support, and gain a retry that re-reads the cache
           before giving up.
           ================================================================ */
        if (r.error) {
          const msg = String(r.error.message || r.error || '');
          const missing = /could not find|does not exist|schema cache|PGRST202|PGRST204|404/i.test(msg);
          h += '<div class="notice notice-warning" style="font-size:.84rem;margin-top:8px">'
            + '<b>⚠️ ' + (missing
                ? 'The fee engine is not visible to the API yet.'
                : 'The fee summary could not be loaded.') + '</b><br>'
            + (missing
                ? 'The database has the fee engine; the API has not noticed it yet. This is a '
                  + '<b>cache</b> problem, not a missing update — do <b>not</b> run any other SQL. '
                  + 'Press <b>Retry</b>. If it persists, wait one minute: Supabase reloads the API '
                  + 'catalogue automatically.'
                : 'Your payment history is safe. Press <b>Retry</b>.')
            + '<div style="margin-top:6px;font-size:.74rem;color:var(--gray-500)">'
            + 'Technical detail: <code>' + esc(msg.slice(0, 220)) + '</code></div>'
            + '<div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap">'
            + '<button class="btn btn-sm btn-primary" onclick="App.loadDashFees()">🔄 Retry</button>'
            + '<a class="btn btn-sm btn-outline" href="fees.html">🧾 Payment history</a>'
            + '</div></div>';
          break;
        }
        const f = r.data || {};
        if (f.ok === false) continue;
        const cur = f.currency || '₦';
        /* V12.67 — arrears are unpaid PRIOR INVOICES. Absent an invoice there is
           nothing owed, so `has_arrears` (server-side) is authoritative and the
           figure is rendered as blank rather than ₦0. */
        /* V12.69 — three separate debts, and ONE total. The opening balance is
           no longer invisible: it is read from the ledger and printed on its
           own tile, so a learner who owes from before the platform is never
           shown as settled. */
        const opening = (f.has_opening === false) ? 0 : Number(f.opening_arrears || 0);
        const owingNow = Number(f.balance || 0);          /* this term alone */
        const arrears = (f.has_arrears === false) ? 0 : Number(f.arrears || 0);
        const totalDue = Number(f.total_due != null ? f.total_due : (owingNow + arrears + opening));
        h += '<div style="border:2px solid ' + (totalDue > 0 ? '#fca5a5' : '#86efac') + ';border-radius:14px;padding:14px;margin-bottom:12px;background:' + (totalDue > 0 ? '#fef2f2' : '#f0fdf4') + '">' +
          '<div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;align-items:baseline">' +
          '<b style="font-size:1.02rem">' + esc(s.full_name) + (f.class ? ' · ' + esc(f.class) : '') + '</b>' +
          '<span style="font-size:.8rem;color:var(--gray-500)">' + esc(f.term || '') + (f.session ? ' · ' + esc(f.session) : '') + (f.override ? ' · <span style="color:#7c3aed;font-weight:800" title="The bursar set a personal total for this student — it replaces the class fee structure figure.">✏️ personal total</span>' : '') + '</span></div>' +
          '<div style="display:flex;gap:18px;flex-wrap:wrap;margin-top:8px">' +
          '<div><div style="font-size:1.5rem;font-weight:900;color:#0f172a">' + money(cur, f.bill) + '</div><div style="font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;color:var(--gray-500)">Total fees this term</div></div>' +
          '<div><div style="font-size:1.5rem;font-weight:900;color:#15803d">' + money(cur, f.paid) + '</div><div style="font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;color:var(--gray-500)">Paid</div></div>' +
          (opening > 0 ? '<div><div style="font-size:1.5rem;font-weight:900;color:#b45309">' + money(cur, opening) + '</div><div style="font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;color:#b45309">Opening balance (before School&nbsp;Connect)</div></div>' : '') +
          '<div><div style="font-size:1.5rem;font-weight:900;color:' + ((owingNow + arrears + opening) > 0 ? '#b91c1c' : '#15803d') + '">' + money(cur, owingNow + arrears + opening) + '</div><div style="font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;color:var(--gray-500)">Balance outstanding</div></div>' +
          (Number(f.aid || 0) > 0 ? '<div><div style="font-size:1.5rem;font-weight:900;color:#7c3aed">−' + money(cur, f.aid) + '</div><div style="font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;color:#7c3aed">🎓 Scholarship / aid</div></div>' : '') +
          (arrears > 0 ? '<div><div style="font-size:1.5rem;font-weight:900;color:#b91c1c">' + money(cur, arrears) + '</div><div style="font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;color:var(--gray-500)">Previous terms owing</div></div>' : '') +
          (totalDue > 0 ? '<div><div style="font-size:1.5rem;font-weight:900;color:#b91c1c">' + money(cur, totalDue) + '</div><div style="font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;color:#b91c1c">TOTAL OUTSTANDING</div></div>' : '<div style="align-self:center;font-weight:800;color:#15803d">✅ Fully paid</div>') +
          '</div>';
        /* ============================================================
           V12.62 (item 1) — the card must be COMPLETE and must reconcile
           line by line with the Fees page, without the family having to
           navigate anywhere. Same engine (sc_student_fee_state →
           sc_fee_ledger_for), same figures, four labelled lines that add
           up, plus the actual receipts underneath.
           ============================================================ */
        const br = f.breakdown || [];
        const ar = f.arrears_rows || [];
        const paidPct = Number(f.paid_percent || 0);

        /* ================================================================
           V12.68 (B9) — PROVENANCE ON THE CARD.
           Round 9 reported "Total fees this term" showing ₦0. A card that
           prints a number without its source cannot be trusted or challenged,
           so every card now states, in words, how the figure was arrived at:
             • where the term came from (calendar / flag / fallback),
             • which price list matched (exact term, "Current Term", another
               term of the session, the latest one, or the invoice),
             • and, when there is no bill at all, WHICH of the three reasons
               applies — because "no fee structure exists anywhere", "this
               class has none for this term" and "this class has none at all"
               need three different actions from the bursar.
           Nothing about the money changes here; this is the same engine.
           ================================================================ */
        const mStatus = String(f.match_status || '');
        const mBy = String(f.matched_by || '');
        const rBy = String(f.resolved_by || '');
        const rungText = {
          invoice: 'from the invoice raised for this term',
          exact_term: 'from the class fee structure published for this exact term',
          current_term_label: 'from the class fee structure saved as “Current Term”',
          session_other_term: 'from another term of the same session — no structure names this term',
          latest_structure: 'from the most recent class fee structure — nothing matches this term',
          override: 'from a personal total set by the bursar'
        }[mBy] || '';
        if (f.bill_known === false) {
          const unknownWhy = {
            no_structures_at_all: ['⚠️ No class fee structure exists on this platform yet.',
              'Open 💳 Class Fee Structure and enter the fees for each class once. Every dashboard then fills itself in — no student record needs editing.'],
            no_structure_this_term: ['⚠️ This class has a fee structure, but none for ' + (f.term || 'this term') + '.',
              'Publish the fee for ' + (f.term || 'this term') + (f.session ? ' · ' + f.session : '') + ' on the 💳 Class Fee Structure page. The bill is unknown — not zero.'],
            no_structure: ['⚠️ No fee structure has ever been published for this learner’s class.',
              'Check the spelling of the class on the student record against the 💳 Class Fee Structure page, then publish it.']
          }[mStatus] || ['⚠️ The bill for this term has not been published yet.',
            'Open the 💳 Class Fee Structure page and publish the fee for this class.'];
          h += '<div style="margin-top:10px;border-left:4px solid #f59e0b;background:#fffbeb;padding:9px 12px;border-radius:8px;font-size:.83rem">'
            + '<b>' + unknownWhy[0] + '</b><br>' + unknownWhy[1]
            + '<div style="margin-top:5px;color:#78350f;font-size:.78rem">'
            + 'The figures below are your payment record — they are <b>not</b> a statement that nothing is owed.'
            + (rBy ? ' Term resolved by: <code>' + esc(rBy) + '</code>.' : '') + '</div></div>';
        } else if (rungText) {
          /* a bill exists — say where it came from, and warn when the rung is a fallback */
          const soft = (mBy === 'session_other_term' || mBy === 'latest_structure');
          h += '<div style="margin-top:10px;border-left:4px solid ' + (soft ? '#f59e0b' : '#16a34a') + ';'
            + 'background:' + (soft ? '#fffbeb' : '#f0fdf4') + ';padding:7px 11px;border-radius:8px;font-size:.79rem;color:#334155">'
            + (soft ? '⚠️ ' : '✅ ') + 'This bill is ' + esc(rungText) + '.'
            + (soft ? ' <b>Publish the fee for ' + esc(f.term || 'this term') + ' so the amount is exact.</b>' : '')
            + (f.term ? ' <span style="color:var(--gray-500)">Term: ' + esc(f.term) + (f.session ? ' · ' + esc(f.session) : '')
              + (rBy && rBy !== 'is_current' ? ' (' + esc(rBy) + ')' : '') + '</span>' : '')
            + '</div>';
        }
        h += '<div style="margin-top:10px;border:1px solid var(--gray-300);border-radius:10px;overflow:hidden">' +
             '<div style="background:var(--gray-100);padding:6px 10px;font-size:.8rem;font-weight:800;color:var(--gray-700)">How this balance is calculated</div>' +
             '<table style="width:100%;font-size:.84rem;border-collapse:collapse">' +
               (opening > 0
                 ? '<tr><td style="padding:4px 10px;color:#b45309">Opening balance — owed before School Connect' +
                     (f.opening_source === 'invoice' ? ' <span style="font-size:.7rem;color:var(--gray-500)">(recorded as an invoice)</span>' : '') +
                     '</td><td style="padding:4px 10px;text-align:right;color:#b45309;font-weight:700">+' + money(cur, opening) + '</td></tr>' : '') +
               '<tr><td style="padding:4px 10px">Total fees this term</td>' +
                   '<td style="padding:4px 10px;text-align:right;font-weight:700">' + money(cur, f.bill) + '</td></tr>' +
               (Number(f.aid || 0) > 0
                 ? '<tr><td style="padding:4px 10px;color:#7c3aed">Less scholarship / aid</td><td style="padding:4px 10px;text-align:right;color:#7c3aed;font-weight:700">−' + money(cur, f.aid) + '</td></tr>' : '') +
               (arrears > 0
                 ? '<tr><td style="padding:4px 10px;color:#b91c1c">Add arrears from earlier terms</td><td style="padding:4px 10px;text-align:right;color:#b91c1c;font-weight:700">+' + money(cur, arrears) + '</td></tr>' : '') +
               '<tr><td style="padding:4px 10px;color:#15803d">Less total paid so far</td>' +
                   '<td style="padding:4px 10px;text-align:right;color:#15803d;font-weight:700">−' + money(cur, f.paid) + '</td></tr>' +
               '<tr style="border-top:2px solid var(--gray-300)"><td style="padding:6px 10px"><b>' +
                   (f.bill_known === false ? 'BILL NOT YET PUBLISHED'
                     : (totalDue > 0 ? 'BALANCE STILL OWED' : 'FULLY SETTLED')) + '</b></td>' +
                   '<td style="padding:6px 10px;text-align:right"><b style="font-size:1.05rem;color:' + (totalDue > 0 ? '#b91c1c' : '#15803d') + '">' +
                   money(cur, totalDue) + '</b></td></tr>' +
             '</table>' +
             /* progress bar: how much of the whole obligation is settled */
             '<div style="padding:8px 10px;border-top:1px solid var(--gray-200)">' +
               '<div style="height:8px;border-radius:999px;background:#e2e8f0;overflow:hidden">' +
                 '<div style="height:100%;width:' + Math.max(0, Math.min(100, paidPct)) + '%;background:' + (totalDue > 0 ? '#f59e0b' : '#16a34a') + '"></div></div>' +
               '<div style="font-size:.74rem;color:var(--gray-500);margin-top:4px">' + paidPct + '% settled · ' +
                 Number(f.receipts || 0) + ' receipt(s)' + (f.last_payment ? ' · last payment ' + esc(String(f.last_payment).slice(0, 10)) : '') + '</div>' +
             '</div>' +
           '</div>';

        /* this term's bill, itemised */
        if (br.length) h += '<details style="margin-top:8px"' + (br.length > 4 ? '' : ' open') + '>' +
          '<summary style="cursor:pointer;font-size:.82rem;font-weight:700;color:var(--gray-600)">📋 What the ' + money(cur, f.bill) + ' is made of</summary>' +
          '<table style="width:100%;font-size:.82rem;margin-top:6px">' +
          br.map(b => '<tr><td style="padding:2px 6px">' + esc(b.item) + '</td><td style="padding:2px 6px;text-align:right"><b>' + money(cur, b.amount) + '</b></td></tr>').join('') +
          '<tr><td style="padding:4px 6px;border-top:1px solid var(--gray-300)"><b>Total</b></td><td style="padding:4px 6px;text-align:right;border-top:1px solid var(--gray-300)"><b>' + money(cur, f.bill) + '</b></td></tr>' +
          '</table></details>';

        /* which earlier terms are still owing */
        if (ar.length) h += '<details style="margin-top:6px"><summary style="cursor:pointer;font-size:.82rem;font-weight:700;color:#b91c1c">🧮 Which earlier terms are still owing</summary>' +
          '<table style="width:100%;font-size:.82rem;margin-top:6px"><thead><tr><th style="text-align:left;padding:2px 6px">Term</th><th style="padding:2px 6px">Billed</th><th style="padding:2px 6px">Paid</th><th style="padding:2px 6px">Owing</th></tr></thead><tbody>' +
          ar.map(a => '<tr><td style="padding:2px 6px">' + esc(a.term || '—') + ' ' + esc(a.session || '') +
            (a.opening ? ' <span style="font-size:.7rem;color:#7c3aed">(before School Connect)</span>' : '') + '</td>' +
            '<td style="padding:2px 6px;text-align:right">' + money(cur, a.bill) + '</td>' +
            '<td style="padding:2px 6px;text-align:right">' + money(cur, a.paid) + '</td>' +
            '<td style="padding:2px 6px;text-align:right"><b style="color:#b91c1c">' + money(cur, a.owing) + '</b></td></tr>').join('') +
          '</tbody></table></details>';

        /* the actual receipts — the family can see the history right here */
        try {
          const pr = await sb.from('fee_payments')
            .select('amount_paid,method,reference,term,session,payment_date,created_at')
            .eq('student_id', s.id).order('created_at', { ascending: false }).limit(50);
          const pays = pr.data || [];
          if (pays.length) {
            h += '<details style="margin-top:6px"><summary style="cursor:pointer;font-size:.82rem;font-weight:700;color:var(--gray-600)">🧾 Payment history — ' + pays.length + ' receipt(s)</summary>' +
              '<div class="table-wrap" style="margin-top:6px"><table style="font-size:.8rem"><thead><tr><th>Date</th><th>Amount</th><th>Method</th><th>Term</th><th>Reference</th></tr></thead><tbody>' +
              pays.map(p => '<tr><td>' + esc(String(p.payment_date || p.created_at || '').slice(0, 10)) + '</td>' +
                '<td style="text-align:right"><b style="color:#15803d">' + money(cur, p.amount_paid) + '</b></td>' +
                '<td>' + esc(p.method || '—') + '</td>' +
                '<td>' + esc((p.term || '') + (p.session ? ' · ' + p.session : '')) + '</td>' +
                '<td>' + esc(p.reference || '—') + '</td></tr>').join('') +
              '</tbody></table></div></details>';
          } else {
            h += '<p style="font-size:.8rem;color:var(--gray-500);margin:8px 0 0">No payment has been recorded yet.</p>';
          }
        } catch (_) { /* the totals above are authoritative even if history fails */ }

        h += '<div style="font-size:.74rem;color:var(--gray-500);margin-top:8px">Every figure above is the same one the Fees page prints — both read one server-side engine.</div>';
        h += '<div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><a class="btn btn-sm btn-outline" href="fees.html#fee-truth-card">🧾 Full fee statement</a><a class="btn btn-sm btn-outline" href="fees.html">🧾 Receipts &amp; e-receipts</a>' + (role === 'parent' ? '<a class="btn btn-sm btn-outline" href="payments_online.html">💳 Pay online</a>' : '') + '<button class="btn btn-sm btn-outline" onclick="App.loadDashFees()">🔄 Refresh</button></div></div>';
      }
      /* V12.68 — an EMPTY card is itself a finding. If every learner was skipped
         (engine returned ok=false, or a record had no id) the old fallback blamed
         "no fee structure" and told the school to run a superseded SQL file.
         Say what is actually true and give the next step. */
      paint(h || ('<div style="color:var(--gray-600);font-size:.85rem">'
        + '<p><b>No fee figures were returned for ' + studs.length + ' linked learner(s).</b></p>'
        + '<p style="font-size:.8rem">The bill comes from the class fee structure. Check that the '
        + 'learner’s <b>class</b> on their student record matches a class on the '
        + '<a href="school-fees.html">💰 Class Fee Structure</a> page — a typo in the class '
        + 'is the usual cause — then press Refresh.</p>'
        + '<p style="font-size:.74rem;color:var(--gray-500)">Every fee figure is computed by '
        + 'database/complete-schema.sql; no other SQL file is needed.</p>'
        + '<button class="btn btn-sm btn-outline" onclick="App.loadDashFees()">🔄 Refresh</button></div>'));
    } catch (e) {
      /* V12.68 — an unexpected exception must never hide what it was. A bursar
         can copy this line to support; a developer gets the real cause. */
      console.error('[dash-fees]', e);
      paint('<div style="font-size:.85rem;color:var(--gray-600)">'
        + '<b>⚠️ The fee summary could not be built.</b><br>'
        + '<span style="font-size:.78rem">Your payment records are safe. Try again; if it repeats, send this line to support.</span>'
        + '<div style="margin-top:5px;font-size:.74rem;color:var(--gray-500)">'
        + '<code>' + esc(String(e && e.message || e).slice(0, 200)) + '</code></div>'
        + '<button class="btn btn-sm btn-outline" style="margin-top:8px" onclick="App.loadDashFees()">🔄 Retry</button></div>');
    }
  },
  /* V10 (#3): MY PAY & BENEFITS — every staff member sees their own payslips,
     loans/advances (with balance) and bonuses on the dashboard, newest first.
     Reads rely on the narrow self-read RLS policies (v7.5 + v10) — staff can
     only ever see their OWN rows; admins see the note instead. */
  async loadDashMyPay() {
    const box = document.getElementById('dash-my-pay');
    if (!box || !window.sb) return;
    try {
      for (let i = 0; i < 25 && !(window.SC_PROFILE && SC_PROFILE.role); i++) await new Promise(r => setTimeout(r, 200));
      const role = String((window.SC_PROFILE || {}).role || '').toLowerCase();
      if (!['staff','teacher','principal','head_teacher','bursar'].includes(role) && !App.isAdminRole(role)) { box.innerHTML=''; return; }
      /* V10.1 (#1/#2): one RPC returns everything — payslip breakdown, loans
         with AUTO-COMPUTED balances (manual + payroll repayments summed by
         the database), approved bonuses — displayed BOLD like the student
         fee card. */
      const r = await sb.rpc('sc_staff_pay_state');
      if (r.error) {
        if (/could not find|does not exist|schema cache/i.test(r.error.message||'')) { box.innerHTML = '<p style="color:var(--gray-500);font-size:.85rem">💤 Pay summary needs a one-time database update — admin: run <code>database/complete-schema.sql</code>.</p>'; return; }
        box.innerHTML=''; return;
      }
      const f = r.data || {};
      if (f.ok === false) { box.innerHTML = '<p style="color:var(--gray-500);font-size:.85rem">' + (App.isAdminRole(role) && /No staff record/i.test(f.error||'') ? 'Admins: each staff member sees their own payslips, loans and bonuses here.' : esc(f.error || 'Not available.')) + '</p>'; return; }
      const cur = f.currency || '₦';
      const money = n => cur + Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
      const latest = (f.payslips || [])[0];
      let h = '<div style="display:flex;gap:18px;flex-wrap:wrap;margin-bottom:8px">';
      if (latest) h += '<div><div style="font-size:1.5rem;font-weight:900;color:#0f172a">' + money(latest.net) + '</div><div style="font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;color:var(--gray-500)">Latest net pay · ' + esc((latest.month||'') + ' ' + (latest.year||'')) + '</div></div>';
      if (Number(f.loan_balance||0) > 0) h += '<div><div style="font-size:1.5rem;font-weight:900;color:#b91c1c">' + money(f.loan_balance) + '</div><div style="font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;color:#b91c1c">Loan balance outstanding</div></div>';
      if (Number(f.approved_bonus_due||0) > 0) h += '<div><div style="font-size:1.5rem;font-weight:900;color:#15803d">' + money(f.approved_bonus_due) + '</div><div style="font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;color:#15803d">🎁 Approved bonus awaiting payroll</div></div>';
      if (Number(f.monthly_loan_due||0) > 0) h += '<div><div style="font-size:1.5rem;font-weight:900;color:#b45309">' + money(f.monthly_loan_due) + '</div><div style="font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;color:#b45309">Monthly loan repayment</div></div>';
      h += '</div>';
      /* salary breakdown — like the fee breakdown */
      if (latest) {
        const items = [['Basic', latest.basic], ['Allowances', latest.allowances], ['Bonus', latest.bonus], ['Overtime', latest.overtime], ['Tax (PAYE)', -latest.tax], ['Pension', -latest.pension], ['Loan repayment', -latest.loan_deduction], ['Other deductions', -latest.other_deductions]].filter(x => Number(x[1]) !== 0);
        if (items.length) h += '<details style="margin:2px 0 8px"><summary style="cursor:pointer;font-size:.82rem;font-weight:700;color:var(--gray-600)">📋 Salary breakdown (' + esc((latest.month||'')+' '+(latest.year||'')) + ' · ' + esc(latest.status||'') + ')</summary><table style="width:100%;font-size:.82rem;margin-top:6px">' + items.map(x => '<tr><td style="padding:2px 6px">' + esc(x[0]) + '</td><td style="padding:2px 6px;text-align:right"><b style="color:' + (x[1] < 0 ? '#b91c1c' : '#0f172a') + '">' + (x[1] < 0 ? '−' + money(-x[1]) : money(x[1])) + '</b></td></tr>').join('') + '<tr><td style="padding:4px 6px;border-top:1px solid var(--gray-300)"><b>Net pay</b></td><td style="padding:4px 6px;text-align:right;border-top:1px solid var(--gray-300)"><b>' + money(latest.net) + '</b></td></tr></table></details>';
      }
      const loans = f.loans || [];
      if (loans.length) h += '<details style="margin:2px 0 8px"><summary style="cursor:pointer;font-size:.82rem;font-weight:700;color:var(--gray-600)">🏦 Loans & advances — auto-computed balances</summary><table style="width:100%;font-size:.82rem;margin-top:6px">' + loans.map(l => '<tr><td style="padding:2px 6px">' + esc(l.type||'loan') + ' <small style="color:var(--gray-500)">' + esc(l.status||'') + '</small></td><td style="padding:2px 6px;text-align:right">borrowed <b>' + money(l.principal) + '</b> · repaid ' + money(l.repaid) + ' · balance <b style="color:' + (Number(l.balance)>0?'#b91c1c':'#15803d') + '">' + money(l.balance) + '</b></td></tr>').join('') + '</table></details>';
      const bons = f.bonuses || [];
      if (bons.length) h += '<details style="margin:2px 0 8px"><summary style="cursor:pointer;font-size:.82rem;font-weight:700;color:var(--gray-600)">🎁 Bonuses & awards</summary><table style="width:100%;font-size:.82rem;margin-top:6px">' + bons.map(b => '<tr><td style="padding:2px 6px">' + esc(b.reason||b.type||'Bonus') + '</td><td style="padding:2px 6px;text-align:right"><b>' + money(b.amount) + '</b> · ' + esc(b.status||'') + '</td></tr>').join('') + '</table></details>';
      if ((f.payslips||[]).length > 1) h += '<details><summary style="cursor:pointer;font-size:.82rem;font-weight:700;color:var(--gray-600)">🧾 Previous payslips</summary><table style="width:100%;font-size:.82rem;margin-top:6px">' + f.payslips.slice(1).map(p => '<tr><td style="padding:2px 6px">' + esc((p.month||'')+' '+(p.year||'')) + '</td><td style="padding:2px 6px;text-align:right"><b>' + money(p.net) + '</b> · ' + esc(p.status||'') + '</td></tr>').join('') + '</table></details>';
      box.innerHTML = h || '<p style="color:var(--gray-500);font-size:.85rem">No payslips, loans or bonuses recorded yet — entries appear here the moment the bursar saves them.</p>';
    } catch (e) { box.innerHTML = ''; }
  },
  /* V10.1 (#3): SCHOOL SHOP — active school products on parent/student
     dashboards so families can see and purchase (uniforms, books…). */
  async loadDashProducts() {
    /* V10.2 (#1): the card exists in BOTH the parent and student sections →
       duplicate id. getElementById filled only the FIRST (hidden) one — the
       V9.5 lesson applied again: paint EVERY container. */
    const boxes = [...document.querySelectorAll('[id="dash-products"],[id="dash-products-student"]')];
    const box = boxes[0];
    const paint = (html) => boxes.forEach(b => { b.innerHTML = html; });
    if (!box || !window.sb) return;
    try {
      const r = await sb.from('school_products').select('*').eq('active', true).order('created_at', { ascending: false }).limit(8);
      if (r.error) { paint('<p style="color:var(--gray-500);font-size:.85rem">Could not load products. <button class="btn btn-sm btn-outline" onclick="App.loadDashProducts()">🔄 Retry</button></p>'); return; }
      if (!(r.data||[]).length) { paint('<p style="color:var(--gray-500);font-size:.85rem">No products on sale right now — new items appear here when the school lists them on the School Products page.</p>'); return; }
      const cur = (window.SCHOOL && SCHOOL.currency) || '₦';
      paint('<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px">' +
        r.data.map(p => '<div style="border:1px solid var(--gray-200);border-radius:12px;padding:10px;text-align:center">' +
          (p.image_url ? '<img src="' + esc(p.image_url) + '" style="width:100%;height:70px;object-fit:cover;border-radius:8px" onerror="this.style.display=\'none\'">' : '<div style="font-size:1.6rem">🛍️</div>') +
          '<div style="font-weight:800;font-size:.85rem;margin-top:4px">' + esc(p.name||'') + '</div>' +
          (p.category ? '<div style="font-size:.72rem;color:var(--gray-500)">' + esc(p.category) + '</div>' : '') +
          '<div style="font-weight:900;color:var(--primary);margin-top:2px">' + cur + Number(p.price||0).toLocaleString() + '</div></div>').join('') +
        '</div><p style="font-size:.78rem;color:var(--gray-500);margin:8px 0 0">💳 To purchase: contact the school office/bursar' + ((window.SCHOOL&&SCHOOL.phone)?' (📞 '+esc(SCHOOL.phone)+')':'') + ' or pay via <a href="payments_online.html">Online Payments</a> quoting the product name.</p>');
    } catch (e) { paint('<p style="color:var(--gray-500);font-size:.85rem">Could not load products. <button class="btn btn-sm btn-outline" onclick="App.loadDashProducts()">🔄 Retry</button></p>'); }
  },
  /* V9.2: upcoming exam papers for MY classes (student = own class, parent =
     children's classes, staff/admin = whole school preview). Renders into any
     #dash-exam-tt container on the page; silently skips when absent. */
  async loadDashExamTT() {
    /* V9.5: same duplicate-id fix as loadDashFees (parent + student sections). */
    const boxes = [...document.querySelectorAll('[id="dash-exam-tt"],[id="dash-exam-tt-student"]')];
    const box = boxes[0];
    const paint = (html) => boxes.forEach(b => { b.innerHTML = html; });
    if (!box || !window.sb) return;
    try {
      for (let i = 0; i < 25 && !(window.SC_PROFILE && SC_PROFILE.role); i++) await new Promise(r => setTimeout(r, 200));
      const role = String((window.SC_PROFILE || {}).role || '').toLowerCase();
      let classes = [];
      if (role === 'student') {
        const r = await sb.from('students').select('class').eq('user_id', SC_PROFILE.id);
        classes = [...new Set((r.data || []).map(x => x.class).filter(Boolean))];
      } else if (role === 'parent') {
        const l = await sb.from('parent_child').select('student_id').eq('parent_id', SC_PROFILE.id);
        const ids = (l.data || []).map(x => x.student_id);
        if (ids.length) { const st = await sb.from('students').select('class').in('id', ids); classes = [...new Set((st.data || []).map(x => x.class).filter(Boolean))]; }
      }
      let q = sb.from('exam_timetable').select('*').gte('exam_date', scDay(new Date())).order('exam_date').order('start_time').limit(60);
      if (classes.length) q = q.in('class', classes);
      const r = await q;
      if (r.error) { paint('<p style="color:var(--gray-500);font-size:.85rem">💤 The exam timetable appears here after a one-time database update (admin: run database/complete-schema.sql or complete-schema.sql).</p>'); return; }
      const rows = r.data || [];
      if (!rows.length) { paint('<p style="color:var(--gray-500);font-size:.85rem">📭 No upcoming exam papers scheduled' + (classes.length ? ' for ' + classes.join(', ') : '') + ' yet — new papers appear here the moment the school publishes them. <a href="exam-timetable.html">Open the Exam Timetable →</a></p>'); return; }
      let h = '<div class="table-wrap"><table><thead><tr><th>Date</th><th>Time</th>' + (classes.length === 1 ? '' : '<th>Class</th>') + '<th>Subject</th><th>Venue</th></tr></thead><tbody>';
      rows.slice(0, 10).forEach(x => {
        const dt = new Date(x.exam_date + 'T12:00:00');
        const dLabel = (x.day_no != null && x.day_no !== '') ? ('Day ' + x.day_no) : dt.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
        h += '<tr><td><b>' + dLabel + '</b></td><td>' + esc(x.start_time) + '–' + esc(x.end_time) + '</td>' + (classes.length === 1 ? '' : '<td>' + esc(x.class) + '</td>') + '<td><b>' + esc(x.subject) + '</b>' + (x.paper ? '<br><small>' + esc(x.paper) + '</small>' : '') + '</td><td>' + esc(x.venue || '—') + '</td></tr>';
      });
      h += '</tbody></table></div><p style="font-size:.78rem;color:var(--gray-500);margin:6px 0 0">' + rows.length + ' upcoming paper(s) · <a href="exam-timetable.html">full exam timetable →</a></p>';
      paint(h);
    } catch (e) { paint('<p style="color:var(--gray-500);font-size:.85rem">Could not load. <button class="btn btn-sm btn-outline" onclick="App.loadDashExamTT()">🔄 Retry</button></p>'); }
  },
  /* V12.78: WHAT DO I SIT, AND WHEN? A prep exam a teacher sets for a class is
     a sitting with a date, a time and a venue, so the learner has to be able to
     find it without being handed a code in class. The database answers this
     question (sc_my_prep_exams) — a student gets their own class, a parent gets
     their children's classes, staff get the whole school — and it never returns
     a question, only the door. Fills every #dash-prep-exams container. */
  /* ==================================================================
     V12.79 (round 24, item 5) — THE DOOR OPENS BY ITSELF.
     ------------------------------------------------------------------
     A prep exam becomes sittable at a fixed date and time, and the rule the
     school asked for is strict: the "Sit now" button must appear INSIDE that
     window and nowhere else — a learner sitting at home must not have to know
     to refresh the dashboard at 09:00.

     So an upcoming row no longer prints a frozen sentence. It carries the
     moment it opens (worked out from the server's own seconds_to_start, not
     from the device clock alone) and a one-second countdown. When that
     countdown reaches zero the list asks the SERVER again — only the server may
     decide that a paper is open — and the row becomes a real "Sit now" button.
     Nothing is opened early: the countdown only triggers a re-read.
     ================================================================== */
  prepLeft(ms) {
    let s = Math.max(0, Math.round(Number(ms || 0) / 1000));
    const d = Math.floor(s / 86400); s -= d * 86400;
    const h = Math.floor(s / 3600);  s -= h * 3600;
    const m = Math.floor(s / 60);    s -= m * 60;
    if (d) return d + 'd ' + h + 'h';
    if (h) return h + 'h ' + m + 'm';
    if (m) return m + 'm ' + String(s).padStart(2, '0') + 's';
    return s + 's';
  },
  /* the moment a row opens, as a wall-clock instant on this device */
  prepOpensAt(row) {
    const secs = Number(row && row.seconds_to_start);
    if (!isFinite(secs)) return 0;
    if (secs <= 0) return 0;
    return Date.now() + Math.round(secs * 1000);
  },
  armingPrep: 0,
  armPrepOpeners(reload) {
    try { if (this._prepTick) { clearInterval(this._prepTick); this._prepTick = null; } } catch (_) {}
    if (!document.querySelector('[data-opens-at]')) return;
    const tick = () => {
      let flip = false;
      document.querySelectorAll('[data-opens-at]').forEach(n => {
        const at = Number(n.getAttribute('data-opens-at') || 0);
        if (!at) return;
        const left = at - Date.now();
        if (left <= 0) { flip = true; return; }
        const span = n.querySelector('.prep-countdown');
        if (span) span.textContent = '· opens in ' + this.prepLeft(left);
      });
      if (flip) {
        try { clearInterval(this._prepTick); this._prepTick = null; } catch (_) {}
        try { (typeof reload === 'function' ? reload : () => this.loadDashPrepExams())(); } catch (e) {}
      }
    };
    this._prepTick = setInterval(tick, 1000);
    tick();
  },
  /* the two cells that a "when" column needs, shared by every list that shows a
     prep sitting, so the dashboard and the timetable cannot drift */
  prepWhenCell(row) {
    const at = this.prepOpensAt(row);
    const open = String(row && row.status) === 'open';
    if (open) return '';
    /* ROUND 103 (audit 3) — A PAPER THAT OPENS IN HALF A SECOND MUST NOT SAY "UPCOMING"
       FOR EVER.
       The server rounds `seconds_to_start` to whole seconds. A sitting 400 ms away is
       therefore sent as 0 while its status is still `upcoming`, prepOpensAt() then returns
       0 (no timer), no [data-opens-at] is painted, armPrepOpeners() finds nothing to arm
       and returns — and the row sat on "opens 09:00" until the learner reloaded the page
       by hand. A paper with no usable countdown now carries a one-second re-ask, so the
       same tick that watches every other row watches this one too. */
    if (!at) return '<span data-opens-at="' + (Date.now() + 1000) + '" style="font-size:.78rem;color:var(--gray-500)">opens ' +
      esc(row && row.start_local || '') + ' <span class="prep-countdown">· checking…</span></span>';
    return '<span data-opens-at="' + at + '" style="font-size:.78rem;color:var(--gray-500)">opens ' +
      esc(row.start_local || '') + ' <span class="prep-countdown">· opens in ' + this.prepLeft(at - Date.now()) + '</span></span>';
  },

  /* ==================================================================
     V12.85 (round 30, item 1) — THE TUTOR'S OWN PREP TIMETABLE, ON THE
     TUTOR'S OWN SCREEN, CLASS BY CLASS, WITH THE ERRORS NAMED.
     ------------------------------------------------------------------
     The school asked for one thing: a teacher must be able to look at his
     homepage and see, for every class he has set a prep exam for, the date, the
     time and the length — so that a wrong duration or a wrong hour is caught by
     him before forty learners sit a paper that closes early. He must also be
     able to see OTHER tutors' sittings, to spot two papers in one class at the
     same time.

     The database already answers this honestly (sc_prep_teacher_timetable):
     one call, scope 'mine' or 'all', with an `issues` array per paper. It was
     simply never shown to the tutor — it lived on the Exam Timetable page only.
     Nothing here invents a figure: every cell comes from that one call.
     ================================================================== */
  prepTTScope: 'mine',
  prepTTIssueLabel(t) {
    return {
      closes_before_it_opens: 'closes before it opens',
      closing_time_vs_length: 'closing time disagrees with the paper length',
      under_10_minutes: 'shorter than 10 minutes',
      over_3_hours: 'longer than 3 hours',
      open_all_day: 'window longer than 8 hours',
      outside_school_hours: 'starts outside school hours',
      no_class: 'no class set',
      not_on_timetable: 'not on the Exam Timetable yet — run “Reschedule prep exams”',
      clashes_with_another_paper: 'overlaps another paper in the same class'
    }[String(t)] || String(t || '').replace(/_/g, ' ');
  },
  async loadDashPrepTimetable(scope) {
    const box = document.getElementById('dash-prep-timetable');
    if (!box || !window.sb) return;
    if (scope) this.prepTTScope = scope;
    const mine = this.prepTTScope !== 'all';
    const btnMine = document.getElementById('prep-tt-mine'), btnAll = document.getElementById('prep-tt-all');
    if (btnMine) btnMine.className = 'btn btn-sm ' + (mine ? 'btn-primary' : 'btn-outline');
    if (btnAll) btnAll.className = 'btn btn-sm ' + (mine ? 'btn-outline' : 'btn-primary');
    box.innerHTML = '<span class="pulse">Loading your prep timetable…</span>';
    try {
      const r = await sb.rpc('sc_prep_teacher_timetable', { p_scope: mine ? 'mine' : 'all', p_class: '' });
      if (r.error) {
        box.innerHTML = '<p style="color:var(--gray-500);font-size:.85rem">Prep timetables appear after the database update (admin: run database/complete-schema.sql). '
          + '<button class="btn btn-sm btn-outline" onclick="App.loadDashPrepTimetable(null)">🔄 Retry</button></p>';
        return;
      }
      const rows = Array.isArray(r.data) ? r.data : [];
      if (!rows.length) {
        box.innerHTML = '<p style="color:var(--gray-500);font-size:.85rem">'
          + (mine ? 'You have not set a prep exam yet. ' : 'No tutor has set a prep exam yet. ')
          + 'Create one in the <a href="cbt.html">CBT Manager</a> — pick the assessment type <b>Prep exam</b>, a class, a start time and a length — and it appears here with its time and any timing problem named.</p>';
        return;
      }
      const statusBadge = (s) => s === 'open'
        ? '<span class="badge" style="background:#dcfce7;color:#166534">🟢 open</span>'
        : s === 'closed' ? '<span class="badge" style="background:#f3f4f6;color:#4b5563">🔒 closed</span>'
          : '<span class="badge" style="background:#dbeafe;color:#1e40af">🕒 upcoming</span>';
      const byClass = {};
      rows.forEach(x => { const k = String(x.class || '(no class)'); (byClass[k] = byClass[k] || []).push(x); });
      const classes = Object.keys(byClass).sort();
      let h = '<p style="font-size:.8rem;color:var(--gray-600);margin:0 0 8px">'
        + (mine ? '👀 Showing <b>your</b> prep sittings' : "👀 Showing <b>every tutor's</b> prep sittings")
        + ' · ' + rows.length + ' paper(s) · ' + classes.length + ' class(es) · times are school time'
        + ' · <span style="color:#b45309">amber rows need a look</span>.</p>';
      classes.forEach(cls => {
        h += '<h4 style="margin:12px 0 6px">🏫 ' + esc(cls) + ' <small style="color:var(--gray-500);font-weight:500">· ' + byClass[cls].length + ' paper(s)</small></h4>';
        h += '<div class="table-wrap"><table><thead><tr><th>Date</th><th>Start – End</th><th>Length</th><th>Paper</th>'
          + (mine ? '' : '<th>Tutor</th>') + '<th>Venue</th><th>Status</th><th>Timing check</th><th></th></tr></thead><tbody>';
        byClass[cls].forEach(x => {
          const issues = Array.isArray(x.issues) ? x.issues : [];
          const warn = issues.length > 0;
          h += '<tr' + (warn ? ' style="background:#fffbeb"' : '') + '>'
            + '<td><b>' + esc(x.exam_date || '—') + '</b></td>'
            + '<td>' + (x.start_time ? '<b>' + esc(x.start_time) + '</b>–' + esc(x.end_time || '') : '<span style="color:#b91c1c">no time set</span>') + '</td>'
            + '<td>' + (Number(x.duration_min || 0) || '—') + ' min</td>'
            + '<td><b>' + esc(x.title || x.subject || 'Prep exam') + '</b><br><small>' + esc(x.subject || '') + (x.code ? ' · code ' + esc(x.code) : '') + '</small></td>'
            + (mine ? '' : '<td>' + esc(x.teacher_name || '—') + (x.mine ? ' <small style="color:#7c3aed">(you)</small>' : '') + '</td>')
            + '<td>' + esc(x.venue || '—') + '</td>'
            + '<td>' + statusBadge(x.status) + '</td>'
            + '<td>' + (warn
              ? issues.map(t => '<div style="color:#b45309;font-size:.78rem">⚠ ' + esc(this.prepTTIssueLabel(t)) + '</div>').join('')
              : '<span style="color:#15803d;font-size:.78rem">✅ consistent</span>') + '</td>'
            + '<td>' + (x.code ? '<a class="btn btn-sm btn-outline" href="cbt.html" title="Open the CBT Manager to correct it">Fix</a>' : '') + '</td>'
            + '</tr>';
        });
        h += '</tbody></table></div>';
      });
      h += '<p style="font-size:.78rem;color:var(--gray-500);margin:8px 0 0">Every row is one call to the database '
        + '(<code>sc_prep_teacher_timetable</code>), so this card cannot disagree with the Exam Timetable page. '
        + 'A paper that opens on the learner\'s phone at a different time than it is shown here will say so under “Timing check”.</p>';
      box.innerHTML = h;
    } catch (e) {
      box.innerHTML = '<p style="color:var(--gray-500);font-size:.85rem">Could not load the prep timetable. '
        + '<button class="btn btn-sm btn-outline" onclick="App.loadDashPrepTimetable(null)">🔄 Retry</button></p>';
    }
  },
  async loadDashPrepExams() {
    const boxes = [...document.querySelectorAll('[id="dash-prep-exams"],[id="dash-prep-exams-student"]')];
    const paint = (html) => boxes.forEach(b => { b.innerHTML = html; });
    if (!boxes.length || !window.sb) return;
    const badge = (st) => st === 'open'
      ? '<span class="badge" style="background:#dcfce7;color:#166534">🟢 Open now</span>'
      : st === 'closed'
        ? '<span class="badge" style="background:#f3f4f6;color:#4b5563">🔒 Closed</span>'
        : '<span class="badge" style="background:#dbeafe;color:#1e40af">🕒 Upcoming</span>';
    try {
      for (let i = 0; i < 25 && !(window.SC_PROFILE && SC_PROFILE.role); i++) await new Promise(r => setTimeout(r, 200));
      const r = await sb.rpc('sc_my_prep_exams');
      if (r.error) { paint('<p style="color:var(--gray-500);font-size:.85rem">💤 Prep exams appear here after a one-time database update (admin: run database/complete-schema.sql).</p>'); return; }
      const rows = (r.data || []);
      if (!rows.length) { paint('<p style="color:var(--gray-500);font-size:.85rem">📭 No prep exam has been set for your class yet. When a teacher creates one, it appears here with its date, time and venue — you do not need to be given a code. <a href="exam-timetable.html#prep-exams">Open the Exam Timetable →</a></p>'); return; }
      let h = '<div class="table-wrap"><table><thead><tr><th>When</th><th>Subject</th><th>Venue</th><th>Status</th><th>My last score</th><th></th></tr></thead><tbody>';
      rows.forEach(x => {
        const code = String(x.code || '');
        const sit = (x.status === 'open' && code)
          ? '<a class="btn btn-sm btn-primary" href="cbt-exam.html?code=' + encodeURIComponent(code) + '">Sit now →</a>'
          : (x.status === 'upcoming' ? this.prepWhenCell(x) : '');
        const last = (x.attempts_used ? (Number(x.last_percent).toFixed(0) + '%') : '—') + ' <small>(' + Number(x.attempts_used || 0) + '/' + Number(x.attempt_limit || 1) + ')</small>';
        h += '<tr><td><b>' + esc(x.start_local || '') + '</b>' + (x.end_time ? '<br><small>' + esc(x.start_time || '') + '–' + esc(x.end_time) + ' · ' + Number(x.duration_min || 0) + ' min</small>' : '')
          + (x.for_student ? '<br><small>👤 ' + esc(x.for_student) + '</small>' : '') + '</td>'
          + '<td><b>' + esc(x.title || x.subject || '') + '</b><br><small>' + esc(x.subject || '') + (x.class ? ' · ' + esc(x.class) : '') + '</small></td>'
          + '<td>' + esc(x.venue || '—') + '</td><td>' + badge(x.status) + '</td><td>' + last + '</td><td>' + sit + '</td></tr>';
      });
      h += '</tbody></table></div><p style="font-size:.78rem;color:var(--gray-500);margin:6px 0 0">'
        + rows.length + ' prep exam(s) for you · dates and times are school time · <a href="exam-timetable.html#prep-exams">full exam timetable →</a></p>';
      paint(h);
      /* the list re-reads itself the moment the first sitting opens */
      this.armPrepOpeners(() => this.loadDashPrepExams());
    } catch (e) { paint('<p style="color:var(--gray-500);font-size:.85rem">Could not load. <button class="btn btn-sm btn-outline" onclick="App.loadDashPrepExams()">🔄 Retry</button></p>'); }
  },
  async loadDashboard() {
    const supabase = window.sb || this.sb || null;
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    const safeCount = async (table) => {
      if (!supabase) return 0;
      try {
        const r = await supabase.from(table).select('id', { count: 'exact', head: true });
        return r && !r.error ? (r.count || 0) : 0;
      } catch (_) { return 0; }
    };
    const safeRows = async (table, select='*', limit=5) => {
      if (!supabase) return [];
      try {
        const r = await supabase.from(table).select(select).order('created_at',{ascending:false}).limit(limit);
        return r && !r.error ? (r.data || []) : [];
      } catch (_) { return []; }
    };
    /* V10.7 (#4): module_records fetch that filters by module ON THE SERVER,
       so a busy school can never push community records out of the window. */
    const safeModuleRows = async (modules, limit=5) => {
      if (!supabase) return [];
      try {
        const r = await supabase.from('module_records').select('*').in('module', modules).order('created_at',{ascending:false}).limit(limit);
        return r && !r.error ? (r.data || []) : [];
      } catch (_) { return []; }
    };
    try {
      const [studentCount, staffCount, feeRows, announcements, openPolls, events, broadcasts, surveys, lostFound, ptaMeetings, meals, attendanceCount, cbtCount, resultCount, parentCount, complaintCount, hostelRows, announcementCount] = await Promise.all([
        safeCount('students'), safeCount('staff'),
        safeRows('fee_payments', 'student_id,amount_paid,balance,fee_total,term,session,created_at', 500),
        safeRows('announcements', '*', 5),
        safeRows('polls', '*', 5).then(x=>(x||[]).filter(p=>String(p.status||'open')==='open')),
        safeRows('events', '*', 5),
        /* V10.7 (#4) ROOT CAUSE of "Lost & Found never shows on the dashboard":
           these used to fetch the 5 NEWEST module_records of ANY module and
           filter afterwards — the moment five newer records of other modules
           existed, the filter returned nothing (same fetch-then-filter bug as
           the V10.6 notifications fix). Each module now gets its own
           server-side filtered query, so its 5 newest rows always arrive. */
        safeModuleRows(['broadcast'], 5),
        safeModuleRows(['surveys'], 5),
        safeModuleRows(['lost_found'], 5),
        safeModuleRows(['parent_meeting'], 5),
        safeModuleRows(['cafeteria','menu'], 5),
        safeCount('attendance'), safeCount('cbt_exams'), safeCount('results'),
        safeCount('parent_child'), safeCount('complaints'),
        safeRows('hostel_allocations', '*', 4),
        safeCount('announcements')
      ]);
      /* V12.61 — "FEES PAID" MUST MATCH "FEES OUTSTANDING".
         The old tile summed the first 500 fee_payments rows, so on a busy
         school it silently saturated and disagreed with the fee engine. Both
         tiles now read the SAME server-side aggregate (sc_fee_overview):
         collected → Fees Paid, outstanding → Fees Outstanding. The row-sum is
         only a last-resort fallback when the RPC is not installed. */
      /* V12.62 (item 2) — ONE call, ONE aggregate object. These two tiles used
         to make two independent rpc() round-trips; if the second failed or the
         data moved in between, "paid" and "outstanding" could disagree, and a
         bursar reading both tiles sees exactly the "both went up" symptom.
         Now a single snapshot feeds both, so they are arithmetically linked:
             outstanding = net_bill + arrears − collected
         and both come from the same engine as the Fees page. */
      let feesPaid = null, feesOwed = null, feeSrc = null, ovSnap = null;
      try {
        const ov = await supabase.rpc('sc_fee_overview', { p_class: null, p_term: null, p_session: null });
        if (!ov.error && ov.data && ov.data.ok !== false) { ovSnap = ov.data; feeSrc = 'engine'; }
      } catch (_) {}
      if (ovSnap) {
        feesPaid = Number(ovSnap.collected || 0);
        feesOwed = Number(ovSnap.outstanding || 0);
      } else {
        /* Consistent fallback — BOTH figures from the same per-student pass, so
           they can never contradict each other even without the engine. */
        const per = new Map();
        (feeRows || []).forEach(r => {
          if (!r || !r.student_id) return;
          const t = Date.parse(r.created_at || '') || 0;
          const prev = per.get(r.student_id) || { t: -1, paid: 0, bal: 0 };
          per.set(r.student_id, {
            t: Math.max(prev.t, t),
            paid: prev.paid + (Number(r.amount_paid) || 0),
            bal: t >= prev.t
              ? (r.balance != null ? (Number(r.balance) || 0)
                                   : Math.max(0, (Number(r.fee_total) || 0) - (Number(r.amount_paid) || 0)))
              : prev.bal
          });
        });
        feesPaid = 0; feesOwed = 0;
        per.forEach(v => { feesPaid += v.paid; feesOwed += v.bal; });
        feeSrc = 'rows';
      }
      set('stat-students', studentCount);
      set('stat-staff', staffCount);
      set('stat-fees', feesPaid.toLocaleString());
      try {
        const tile = document.getElementById('stat-fees');
        if (tile) tile.title = feeSrc === 'engine'
          ? 'Total collected this term, from the same fee engine as the Fees page. Rises as money comes in.'
          : 'Sum of recent receipts (fee engine not installed).';
      } catch (_) {}
      /* V7.8: the Notices tile showed the length of a 5-row PREVIEW list (max
         "5" forever). Real total count now. */
      set('stat-announcements', announcementCount);
      /* V12.60 — OUTSTANDING IS A STUDENT-LEVEL NUMBER, NOT A SUM OF SNAPSHOTS.
         fee_payments.balance is "what was left after THAT row" (a running
         snapshot). Adding the snapshots together makes money owed grow every
         time a payment is recorded — the exact "paying fees increases
         outstanding" bug. The authoritative figure is the school-wide bill
         minus collections, computed server-side. */
      set('stat-outstanding', feesOwed.toLocaleString());
      /* make it visible WHY these two numbers move in opposite directions */
      try {
        const t2 = document.getElementById('stat-outstanding');
        if (t2) t2.title = feeSrc === 'engine'
          ? 'Net bill + arrears − collected, from the same fee engine as the Fees page. Every payment lowers this.'
          : 'Estimated from recent receipts (fee engine not installed).';
        if (ovSnap) {
          const note = document.getElementById('fee-reconcile-note');
          if (note) {
            const cur = ovSnap.currency || '₦';
            const m = n => cur + Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
            note.innerHTML = 'Bill ' + m(ovSnap.net_bill) + ' + arrears ' + m(ovSnap.arrears) +
              ' − collected ' + m(ovSnap.collected) + ' = <b>outstanding ' + m(ovSnap.outstanding) + '</b>' +
              ' · ' + Number(ovSnap.collection_rate || 0) + '% collected · ' +
              Number(ovSnap.fully_paid || 0) + ' fully paid, ' + Number(ovSnap.debtors || 0) + ' owing of ' + Number(ovSnap.students || 0);
            note.style.display = '';
          }
        }
      } catch (_) {}
      set('ov-staff-count', staffCount);
      set('ov-attendance', attendanceCount);
      set('ov-cbt-open', cbtCount);
      set('ov-results', resultCount);
      set('ov-parent-fees', feeRows.length);
      set('ov-parents', parentCount);
      set('ov-complaints', complaintCount);
      /* V7.8 #2 FIX: eight overview tiles (Payroll Rows, Inventory Items,
         Applications, Messages, Assignments, Behaviour Rows, Support Plans,
         Library Items) were declared in dashboard.html but NEVER populated —
         they sat on "—" forever even with data present. Loaded in a second
         non-blocking wave so the primary tiles stay as fast as before. */
      (async () => {
        const safeCountGeneric = async (module) => {
          if (!supabase) return 0;
          try { const r = await supabase.from('module_records').select('id', { count: 'exact', head: true }).eq('module', module);
            return r && !r.error ? (r.count || 0) : 0; } catch (_) { return 0; }
        };
        try {
          const [payrollCount, inventoryCount, admissionsCount, linkCount, msgCount, msgGeneric, assignmentCount, behaviourCount, supportCount, libraryCount] = await Promise.all([
            safeCount('payroll'), safeCount('inventory'), safeCount('admissions'), safeCount('admission_links'),
            safeCount('messages'), safeCountGeneric('messages'),
            safeCount('assignments'), safeCount('behaviour_points'), safeCount('support_plans'), safeCount('library')
          ]);
          set('ov-payroll', payrollCount);
          set('ov-inventory', inventoryCount);
          set('ov-applications', admissionsCount + linkCount);
          set('ov-messages', Math.max(msgCount, msgGeneric));
          set('ov-assignments', assignmentCount);
          set('ov-behaviour', behaviourCount);
          set('ov-support', supportCount);
          set('ov-library', libraryCount);
          /* Staff-portal tiles (visible to teachers AND to admins in Oversight
             Mode) were also never populated — same "—" bug. */
          const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
          const myName = String((window.SC_PROFILE || {}).full_name || '').toLowerCase();
          const [classRows, openCbt, attToday] = await Promise.all([
            supabase ? supabase.from('classes').select('name,class_teacher').limit(300).then(r => r.data || [], () => []) : [],
            supabase ? supabase.from('cbt_exams').select('id', { count: 'exact', head: true }).eq('is_open', true).then(r => (r.error ? 0 : (r.count || 0)), () => 0) : 0,
            supabase ? supabase.from('attendance').select('id', { count: 'exact', head: true }).eq('date', today).then(r => r.count || 0, () => 0) : 0
          ]);
          const mine = App.isAdminRole(App.currentRole)
            ? classRows.length
            : classRows.filter(c => myName && String(c.class_teacher || '').toLowerCase() === myName).length;
          set('stat-my-classes', mine);
          set('stat-open-cbt', openCbt);
          set('stat-attendance-today', attToday);
          /* V8.1 #3: "My Week" — the signed-in teacher's PERSONAL timetable on
             the dashboard (admins in oversight mode see the whole school's
             teacher list note instead). Reads the published timetable rows
             where teacher = my name, plus the saved day structure for breaks. */
          try {
            const box = document.getElementById('dash-my-timetable');
            if (box && supabase) {
              const cpTT = await supabase.from('academic_periods').select('term,session').eq('is_current', true).maybeSingle().then(r => r.data || {}, () => ({}));
              /* ROUND 110 (item 16) — a teacher's week reads five fields, not every column of 4,000 periods */
              let tq = supabase.from('timetable').select('id,day,period,subject,class,teacher,room,term,session').limit(4000);
              if (cpTT.term) tq = tq.eq('term', cpTT.term);
              if (cpTT.session) tq = tq.eq('session', cpTT.session);
              const all = (await tq).data || [];
              const meName2 = String((window.SC_PROFILE || {}).full_name || '').trim().toLowerCase();
              const mineTT = all.filter(r => String(r.teacher || '').trim().toLowerCase() === meName2);
              if (!meName2 || (!mineTT.length && App.isAdminRole(App.currentRole))) {
                box.innerHTML = '<p style="color:var(--gray-500);font-size:.9rem">' + (App.isAdminRole(App.currentRole) ? 'Admins: every teacher sees their own week here. Build timetables in <a href="timetable-generator.html">Auto-Timetable</a> — personal teacher grids are printed there too.' : 'No published periods carry your name yet. Once the admin generates the timetable with you as a subject teacher, your week appears here automatically.') + '</p>';
              } else if (!mineTT.length) {
                box.innerHTML = '<p style="color:var(--gray-500);font-size:.9rem">No published periods carry your name yet. Once the admin generates the timetable with you as a subject teacher, your week appears here automatically.</p>';
              } else {
                let slots = [];
                try { const cfg = await supabase.from('timetable_config').select('*').eq('class', 'ALL').order('position'); slots = (cfg.data || []).filter(x => x.label !== '__daycounts__' && Number(x.period_no) !== 0); } catch (_) {}
                if (!slots.length) slots = [...new Set(mineTT.map(r => Number(r.period)))].sort((a, b) => a - b).map(pp => ({ period_no: pp, label: 'Period ' + pp, is_break: false }));
                const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
                let h = '<div class="table-wrap"><table><thead><tr><th>Day</th>' + slots.map(s => '<th>' + (s.is_break ? '<i>' + esc(s.label) + '</i>' : esc(s.label)) + '</th>').join('') + '</tr></thead><tbody>';
                days.forEach(d => { h += '<tr><td><b>' + d.slice(0, 3) + '</b></td>' + slots.map(s => { if (s.is_break) return '<td style="background:var(--gray-100)"></td>'; const x = mineTT.find(y => y.day === d && Number(y.period) === Number(s.period_no)); return '<td>' + (x ? '<b>' + esc(x.class) + '</b><br><small>' + esc(x.subject) + '</small>' : '<span style="color:#16a34a;font-size:.8rem">free</span>') + '</td>'; }).join('') + '</tr>'; });
                h += '</tbody></table></div><p style="font-size:.8rem;color:var(--gray-500);margin:6px 0 0">' + mineTT.length + ' teaching period(s) this week · green = free.</p>';
                box.innerHTML = h;
              }
            }
          } catch (e) { console.warn('[dashboard] my-week timetable failed:', e); }
          /* V9.2 (issue 7): upcoming EXAM TIMETABLE on parent/student dashboards.
             Fills #dash-exam-tt with the linked child(ren)'s / own class's next
             papers; the container only exists in the parent/student sections. */
          try { App.loadDashExamTT(); } catch (e) {}
          try { App.loadDashPrepExams(); } catch (e) {}
          try { App.loadDashFees(); } catch (e) {}
          try { App.loadDashMyPay(); } catch (e) {}
          /* V12.85 (round 30, item 1): the tutor's own prep timetable, class by
             class, with every timing problem named — and a one-click switch to
             every tutor's sittings. The container is staff-only, so this call is
             a no-op for learners and parents. */
          try { App.loadDashPrepTimetable(null); } catch (e) {}
          try { App.loadDashProducts(); } catch (e) {}
          /* V7.8 #3 EDUCATOR DIGEST: "Action needed today" strip — pending
             account approvals, unresolved complaints, pending leave requests,
             open helpdesk tickets, today's birthdays and unapplied promotion
             drafts, each a one-click jump. Admin-tier only; hidden when all
             clear. Every count fails soft on older databases. */
          if (App.isAdminRole(App.currentRole)) {
            const cnt = async (table, build) => { try { let q = supabase.from(table).select('id', { count: 'exact', head: true }); q = build(q); const r = await q; return r.error ? 0 : (r.count || 0); } catch (_) { return 0; } };
            const mmdd = new Date().toISOString().slice(5, 10);
            const [pendAcc, openComp, pendLeave, openTickets, promoDrafts, bdayRows] = await Promise.all([
              cnt('profiles', q => q.eq('status', 'pending')),
              cnt('complaints', q => q.in('status', ['open', 'in_progress', 'new'])),
              cnt('leave_requests', q => q.eq('status', 'pending')),
              cnt('helpdesk_tickets', q => q.in('status', ['open', 'in_progress'])),
              cnt('promotions', q => q.in('status', ['draft', 'approved'])),
              supabase ? supabase.from('birthdays').select('date').limit(500).then(r => (r.data || []).filter(b => String(b.date || '').slice(5, 10) === mmdd).length, () => 0) : 0 /* V12.0: column is `date`, not date_of_birth (42703 zeroed the widget) */
            ]);
            const items = [];
            if (pendAcc) items.push('<a class="btn btn-sm btn-outline" href="approvals.html" style="border-color:#f59e0b">👤 ' + pendAcc + ' account approval' + (pendAcc > 1 ? 's' : '') + ' waiting</a>');
            if (openComp) items.push('<a class="btn btn-sm btn-outline" href="complaints.html" style="border-color:#f59e0b">📣 ' + openComp + ' open complaint' + (openComp > 1 ? 's' : '') + '</a>');
            if (pendLeave) items.push('<a class="btn btn-sm btn-outline" href="leave.html" style="border-color:#f59e0b">🗓 ' + pendLeave + ' leave request' + (pendLeave > 1 ? 's' : '') + ' pending</a>');
            if (openTickets) items.push('<a class="btn btn-sm btn-outline" href="helpdesk.html" style="border-color:#f59e0b">🛠 ' + openTickets + ' helpdesk ticket' + (openTickets > 1 ? 's' : '') + ' open</a>');
            if (promoDrafts) items.push('<a class="btn btn-sm btn-outline" href="promotion.html" style="border-color:#f59e0b">🎓 ' + promoDrafts + ' promotion draft' + (promoDrafts > 1 ? 's' : '') + ' not applied</a>');
            if (bdayRows) items.push('<a class="btn btn-sm btn-outline" href="birthdays.html" style="border-color:#f59e0b">🎂 ' + bdayRows + ' birthday' + (bdayRows > 1 ? 's' : '') + ' today</a>');
            const box = document.getElementById('dash-actions'), body = document.getElementById('dash-actions-body');
            if (box && body && items.length) { body.innerHTML = items.join(''); box.style.display = 'block'; }
          }
        } catch (e) { console.warn('[dashboard] overview tile counts failed:', e); }
      })();

      const annHTML = announcements.length
        ? announcements.map(a => '<div style="padding:10px 0;border-bottom:1px solid var(--gray-200)"><a href="announcements.html"><strong>'+esc(a.title)+'</strong></a><div style="font-size:0.82rem;color:var(--gray-500)">'+(a.created_at ? fmtDMYT(a.created_at) : '')+'</div><div style="font-size:.86rem;color:var(--gray-600)">'+esc(a.body||'').slice(0,120)+'</div></div>').join('')
        : '<p style="color:var(--gray-500)">No announcements yet.</p>';
      document.querySelectorAll('#dash-announcements,.dash-announcements').forEach(el => el.innerHTML = annHTML);
      const pollHTML = openPolls.length
        ? openPolls.map(p => '<div style="padding:10px 0;border-bottom:1px solid var(--gray-200)"><a href="voting.html?poll='+p.id+'"><strong>'+esc(p.title)+'</strong></a><span class="badge badge-success" style="margin-left:8px">open</span><div style="font-size:.86rem;color:var(--gray-600)">'+esc(p.description||'Cast your vote now').slice(0,120)+'</div></div>').join('')
        : '<p style="color:var(--gray-500)">No active polls.</p>';
      document.querySelectorAll('#dash-polls,.dash-polls').forEach(el => el.innerHTML = pollHTML);
      App.injectDashboardLiveFeed(announcements, openPolls, {events, broadcasts, surveys, lostFound, ptaMeetings, meals, hostel: hostelRows});
      App.injectPaymentHistory();

      const ctx = document.getElementById('dash-chart');
      if (ctx && window.Chart) {
        new Chart(ctx, {
          type: 'doughnut',
          data: {
            labels: ['Students', 'Staff', 'Classes'],
            datasets: [{ data: [studentCount, staffCount, 0], backgroundColor: ['#4f46e5','#06b6d4','#d4af37'] }]
          },
          options: { responsive: true, plugins: { legend: { position: 'bottom' } } }
        });
      }
    } catch (e) { console.warn('Dashboard load failed:', e.message); }
  },

  injectDashboardLiveFeed(announcements, openPolls, extra) {
    try {
      extra = extra || {};
      const esc2 = (s) => esc(String(s == null ? '' : s));
      const when = (r) => r.ref_date ? fmtDMY(r.ref_date) : (r.date ? fmtDMY(r.date) : (r.created_at ? fmtDMY(r.created_at) : ''));
      const item = (icon, title, sub, href, badge) =>
        '<div style="display:flex;gap:10px;align-items:flex-start;padding:9px 0;border-bottom:1px solid var(--gray-200)">' +
        '<span style="font-size:1.15rem;line-height:1">' + icon + '</span>' +
        '<div style="flex:1;min-width:0"><a href="' + esc2(href || '#') + '" style="font-weight:700;color:var(--dark);text-decoration:none">' + esc2(title) + '</a>' +
        (badge ? ' <span class="badge badge-success" style="font-size:.66rem">' + esc2(badge) + '</span>' : '') +
        '<div style="font-size:.8rem;color:var(--gray-500)">' + esc2(sub || '') + '</div></div></div>';

      const sections = [];
      if ((openPolls || []).length) {
        sections.push({ title: '🗳️ Voting & Polls — cast your vote', html: openPolls.map(p =>
          item('🗳️', p.title, (p.description || 'Voting is open — tap to vote') + (p.closes_at ? ' · closes ' + fmtDMY(p.closes_at) : ''), 'voting.html?poll=' + p.id, (p.status||'open'))).join('') +
          '<div style="margin-top:8px"><a class="btn btn-sm btn-primary" href="voting.html">Open Voting Booth →</a></div>' });
      }
      const map = [
        ['events',        '🎭 Upcoming Events',        'events.html',          (r)=>[r.title, (r.venue?r.venue+' · ':'')+when(r)]],
        ['broadcasts',    '📨 Result Broadcasts',      'broadcast.html',       (r)=>[r.title, (r.body||'').slice(0,90)]],
        ['surveys',       '📋 Surveys & Forms',        'surveys.html',         (r)=>[r.title, (r.body||'Please respond').slice(0,90)]],
        ['lostFound',     '🔍 Lost & Found',           'lost_found.html',      (r)=>[r.title, ((r.data&&r.data.kind)||'')+' · '+((r.data&&r.data.location)||'')+' · '+when(r)]],
        ['ptaMeetings',   '👥 PTA Meetings',           'parent_meeting.html',  (r)=>[r.title, ((r.data&&r.data.venue)||'')+' · '+when(r)+' '+((r.data&&r.data.time)||'')]],
        ['meals',         '🍽️ Cafeteria & Meals',      'cafeteria.html',       (r)=>[r.title, ((r.data&&r.data.category)||'')+(r.amount?' · '+((window.SCHOOL&&SCHOOL.currency)||'₦')+Number(r.amount).toLocaleString():'')]],
        ['hostel',        '🛏️ Hostel Notices',         'hostel.html',          (r)=>[(r.block?('Block '+r.block+' · Room '+(r.room||'')):r.title||'Hostel update'), (r.status||'')+' · '+when(r)]]
      ];
      map.forEach(([key, title, href, fmt]) => {
        const rows = extra[key] || [];
        if (rows.length) sections.push({ title, html: rows.slice(0,4).map(r => { const [t, sub] = fmt(r); return item(title.split(' ')[0], t || '(untitled)', sub, href); }).join('') });
      });

      if (!sections.length) return;
      const feedHTML = '<div class="card" style="margin-top:16px"><h3 style="margin-top:0">📡 Live School Feed</h3>' +
        sections.map(s => '<div style="margin-bottom:10px"><div style="font-weight:800;font-size:.82rem;letter-spacing:.04em;color:var(--primary);text-transform:uppercase;margin:8px 0 2px">' + s.title + '</div>' + s.html + '</div>').join('') + '</div>';

      let placed = false;
      document.querySelectorAll('.dash-live,#dash-live').forEach(el => { el.innerHTML = feedHTML; placed = true; });
      if (!placed) {
        document.querySelectorAll('#dash-announcements,.dash-announcements').forEach(el => {
          const card = el.closest('.card');
          if (card && !card.parentElement.querySelector('.sc-live-feed')) {
            const w = document.createElement('div'); w.className = 'sc-live-feed'; w.innerHTML = feedHTML;
            card.parentElement.appendChild(w); placed = true;
          }
        });
      }
      if (!placed) {
        const content = document.querySelector('.app-content');
        if (content) { const w = document.createElement('div'); w.className = 'sc-live-feed'; w.innerHTML = feedHTML; content.appendChild(w); }
      }
    } catch (e) { console.warn('Live feed injection failed:', e.message); }
  },

  async injectPaymentHistory() {
    try {
      const supabase = window.sb || this.sb || null; if (!supabase) return;
      const box = document.getElementById('dash-payments'); if (!box) return;
      const role = String(App.currentRole || (window.SC_PROFILE && SC_PROFILE.role) || '').toLowerCase();
      let q = supabase.from('fee_payments').select('*').order('created_at', { ascending: false }).limit(8);
      const { data } = await q;
      let rows = data || [];
      if (role === 'parent' && window.SC_PROFILE && SC_PROFILE.id) {
        const { data: links } = await supabase.from('parent_child').select('student_id').eq('parent_id', SC_PROFILE.id);
        const ids = (links || []).map(l => l.student_id);
        rows = rows.filter(r => ids.includes(r.student_id));
      }
      box.innerHTML = rows.length ? rows.map(r => '<div style="display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px solid var(--gray-200)"><span>' + esc(r.student_name || '') + '</span><b>' + ((window.SCHOOL && SCHOOL.currency) || '₦') + Number(r.amount_paid || 0).toLocaleString() + '</b><span style="color:var(--gray-500)">' + fmtDMY(r.created_at) + '</span></div>').join('') : '<p style="color:var(--gray-500)">No payments recorded yet.</p>';
    } catch (e) {}
  },

  async load_gallery() {
    try {
      const supabase = window.sb || this.sb || null; if (!supabase) return;
      let grid = document.getElementById('gallery-grid');
      if (!grid) {
        const tableWrap = document.querySelector('#gallery-table') && document.querySelector('#gallery-table').closest('.table-wrap');
        const host = (tableWrap && tableWrap.parentElement) || document.querySelector('.app-content');
        if (!host) return;
        grid = document.createElement('div'); grid.id = 'gallery-grid';
        grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:14px;margin:14px 0';
        host.insertBefore(grid, tableWrap || host.firstChild);
      }
      const { data } = await supabase.from('gallery').select('id,album,media_url,media_type,caption,uploaded_by,created_at').order('created_at', { ascending: false }).limit(120);
      const rows = data || [];
      if (!rows.length) { grid.innerHTML = '<p style="color:var(--gray-500);grid-column:1/-1">No photos or videos yet. Click "+ Add new" and paste an image/video/YouTube/Drive link.</p>'; return; }
      const md = (window.Super && Super.media) || null;
      grid.innerHTML = rows.map(g => {
        const url = g.media_url || ''; const kind = md ? md.kind(url) : 'link';
        let inner;
        if (kind === 'youtube' && md) { const id = md.ytId(url); inner = '<img src="https://img.youtube.com/vi/' + id + '/mqdefault.jpg" style="width:100%;height:140px;object-fit:cover" loading="lazy"><span style="position:absolute;top:50%;left:50%;transform:translate(-50%,-60%);font-size:2rem;color:#fff;text-shadow:0 2px 6px #000">▶</span>'; }
        else if (kind === 'video') inner = '<video src="' + esc(url) + '" style="width:100%;height:140px;object-fit:cover" muted preload="metadata"></video><span style="position:absolute;top:50%;left:50%;transform:translate(-50%,-60%);font-size:2rem;color:#fff;text-shadow:0 2px 6px #000">▶</span>';
        else if (kind === 'drive' && md) inner = '<img src="https://drive.google.com/thumbnail?id=' + md.driveId(url) + '&sz=w600" referrerpolicy="no-referrer" style="width:100%;height:140px;object-fit:cover" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement(\'div\'),{textContent:\'🖼️ Drive media\',style:\'height:140px;display:flex;align-items:center;justify-content:center;background:#f1f5f9\'}))">';
        else if (kind === 'image') inner = '<img src="' + esc(url) + '" style="width:100%;height:140px;object-fit:cover" loading="lazy">';
        else inner = '<div style="height:140px;display:flex;align-items:center;justify-content:center;background:#f1f5f9;font-size:2rem">🔗</div>';
        return '<div onclick="App.galleryView(\'' + esc(url).replace(/'/g, "\\'") + '\',\'' + (g.media_type || kind) + '\',\'' + esc(g.caption || '').replace(/'/g, "\\'") + '\')" style="position:relative;cursor:pointer;border:1px solid var(--gray-200);border-radius:14px;overflow:hidden;background:#fff;box-shadow:0 4px 12px rgba(15,23,42,.06)">' + inner +
          '<div style="padding:8px 10px"><div style="font-weight:700;font-size:.82rem;color:var(--dark);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(g.caption || g.album || 'Untitled') + '</div><div style="font-size:.7rem;color:var(--gray-500)">' + esc(g.album || '') + ' · ' + fmtDMY(g.created_at) + '</div></div></div>';
      }).join('');
    } catch (e) { console.warn('Gallery grid failed:', e.message); }
  },

  galleryView(url, type, caption) {
    const md = (window.Super && Super.media) || null;
    const kind = md ? md.kind(url) : (type || 'image');
    let body;
    if (kind === 'youtube' && md) body = '<iframe width="100%" height="420" src="https://www.youtube.com/embed/' + md.ytId(url) + '" frameborder="0" allowfullscreen style="border-radius:12px"></iframe>';
    else if (kind === 'video') body = '<video src="' + esc(url) + '" controls autoplay style="width:100%;max-height:70vh;border-radius:12px"></video>';
    else if (kind === 'drive' && md) body = '<iframe src="https://drive.google.com/file/d/' + md.driveId(url) + '/preview" width="100%" height="420" allow="autoplay" style="border-radius:12px;border:0"></iframe>';
    else body = '<img src="' + esc(url) + '" style="width:100%;max-height:70vh;object-fit:contain;border-radius:12px">';
    openModal(caption || 'Gallery preview', body + '<p style="margin-top:8px"><a href="' + esc(url) + '" target="_blank" rel="noopener">Open original ↗</a></p>');
  },

  /* ENTERPRISE V10: global dropdown de-duplication. */
  dedupeSelectOptions(sel) {
    if (!sel || sel.dataset.scDedupeRunning === '1') return;
    sel.dataset.scDedupeRunning = '1';
    try {
      const seen = new Set();
      const scan = (root) => Array.from(root.children || []).forEach(o => {
        if (o.tagName === 'OPTGROUP') { scan(o); return; }
        if (o.tagName !== 'OPTION') return;
        if (!o.value && /^—|loading/i.test((o.textContent || '').trim())) return;
        const label = (o.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const value = String(o.value || '').trim().toLowerCase();
        const key = label || value;
        if (!key) return;
        if (seen.has(key)) o.remove(); else seen.add(key);
      });
      scan(sel);
    } finally { sel.dataset.scDedupeRunning = '0'; }
  },
  dedupeAllSelects() {
    try { document.querySelectorAll('select').forEach(sel => App.dedupeSelectOptions(sel)); } catch (_) {}
  },
  installSelectDedupe() {
    if (this._dedupeObserver || typeof MutationObserver === 'undefined') return;
    let t = null;
    this._dedupeObserver = new MutationObserver(() => {
      clearTimeout(t); t = setTimeout(() => App.dedupeAllSelects(), 30);
    });
    try { this._dedupeObserver.observe(document.documentElement || document.body, { childList:true, subtree:true }); } catch (_) {}
  },

  openAddModal(type) {
    if (typeof CRUD !== 'undefined' && CRUD.def && CRUD.def(type)) { CRUD.openForm(type); return; }
    if (typeof openModal === 'function') openModal('Add ' + type, '<p>This module is view-only or has a dedicated page.</p>');
  }
};

/* Verified deletion helper: Supabase can return no error with zero affected rows
   under RLS. Every custom page can use this to avoid false “Deleted” messages
   and stale session-cache resurrection. */
window.SCDelete={async byId(client,table,id){if(!client)return{ok:false,error:'Database not configured'};const{data,error}=await client.from(table).delete().eq('id',id).select('id');if(error)return{ok:false,error:error.message||String(error)};if(!data||!data.length)return{ok:false,error:'No row was deleted. It may already be removed or your role lacks permission.'};try{Object.keys(sessionStorage).filter(k=>k.startsWith('sc-table-cache:')).forEach(k=>sessionStorage.removeItem(k));}catch(_){}const v=await client.from(table).select('id').eq('id',id).maybeSingle();return v.data?{ok:false,error:'Delete verification failed; the row still exists.'}:{ok:true,deleted:data.length};}};

/* ----- Modal helpers -----
   V12.71 (round-15 item 3) — openModal() USED TO FAIL SILENTLY.
   It began `const b = document.getElementById('modal-backdrop'); if (!b) return;`
   so on a page that had no modal markup every call did nothing at all: the
   school pressed a button, the database was updated, and NOTHING appeared on
   screen — no dialog, no error, no clue. Five pages were in that state
   (profile, payment-history, midterm-reports, checkin-staff, cbt-multi), and
   midterm-reports' "Publish all classes" summary was among the casualties.
   Those pages now carry the markup, and this function no longer depends on
   them: if the container is missing it BUILDS one, so a future page cannot
   reintroduce the same silent failure. */
function scEnsureModal(){
  let b = document.getElementById('modal-backdrop');
  if (b) return b;
  b = document.createElement('div');
  b.id = 'modal-backdrop';
  b.className = 'modal-backdrop';
  b.setAttribute('onclick', 'if(event.target===this)closeModal()');
  b.innerHTML = '<div class="modal" onclick="event.stopPropagation()">'
    + '<div class="modal-header"><h2 id="modal-title">Modal</h2>'
    + '<button class="modal-close" onclick="closeModal()">\u00d7</button></div>'
    + '<div id="modal-body" class="modal-body"></div>'
    + '<div id="modal-footer" class="modal-footer"></div></div>';
  document.body.appendChild(b);
  return b;
}
function openModal(title, body, footer) {
  const b = scEnsureModal();
  if (!b) return;
  const set = (id, fn) => { const el = document.getElementById(id); if (el) fn(el); };
  set('modal-title', el => el.textContent = title);
  set('modal-body', el => el.innerHTML = body);
  set('modal-footer', el => el.innerHTML = footer || '<button class="btn btn-outline" onclick="closeModal()">Close</button>');
  b.classList.add('show');
  try { if (window.App) App.dedupeAllSelects(); } catch (_) {}
}

function closeModal() {
  const b = document.getElementById('modal-backdrop');
  if (b) b.classList.remove('show');
}

function toast(msg, type='info', ms=3500) {
  const c = document.getElementById('toast-container');
  if (!c) {
    // Fallback: use console
    if (type === 'danger' || type === 'warning') console.warn('[toast]', msg);
    return;
  }
  const t = document.createElement('div');
  t.className = 'toast toast-' + (type || 'info');
  t.innerHTML = '<div class="toast-msg">' + esc(msg) + '</div>';
  c.appendChild(t);
  setTimeout(() => { t.style.animation = 'slideOut 0.3s ease forwards'; setTimeout(() => t.remove(), 300); }, ms);
}

function handleSignIn(e){ return App.handleSignIn(e); }
function handleSignUp(e){ return App.handleSignUp(e); }

// Load the portable archive engine on every operational page so any CSV/data
// export has a single re-import path without uploading source files to Supabase.
/* V12.60 — DUPLICATE-LOAD GUARD FIX.
   These engines are declared with top-level `const`, which does NOT create a
   window property, so `if (window.X) return` never fired and any page that
   also had <script src="assets/js/data-portability.js"> loaded the file TWICE.
   The second evaluation throws "Identifier 'X' has already been declared"
   and, on pages that do not wrap in try/catch, that aborted the rest of the
   inline bootstrap (which is why some pages rendered nothing). The guard now
   checks the lexical global first and tags the DOM as a backstop. */
/* V12.60 — single-load helper for the background engines.
   The old one-shot `if (window.X) return` guard could not see a top-level
   `const X` (const does not create a window property), and it also ran while
   the parser had NOT yet reached the page's own <script src="…"> tag, so the
   file got injected AND parsed → "Identifier 'X' has already been declared".
   The decision is now taken after parsing, when the document is complete. */
function scLoadOnce(globalName, src){
  function decide(){
    try { if (window[globalName]) return; } catch (_) {}
    try { if (typeof eval(globalName) !== 'undefined') return; } catch (_) {}   /* const/let global */
    if (document.querySelector('script[data-sc-once="' + src + '"]')) return;
    if (document.querySelector('script[src$="' + src + '"]')) return;           /* page owns it */
    const s = document.createElement('script'); s.src = src; s.defer = true;
    s.setAttribute('data-sc-once', src);
    document.head.appendChild(s);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', decide, { once: true });
  else setTimeout(decide, 0);
}
scLoadOnce('DataPortability', 'assets/js/data-portability.js');
// V5.9: Google Drive auto-sync engine — loaded everywhere so a due scheduled backup
// can run in the background no matter which page an admin opens.
scLoadOnce('DriveSync', 'assets/js/drive-sync.js');
// V6.0: runtime security layer (idle auto-lock, login audit, emergency lockdown, password meter).
scLoadOnce('SecurityGuard', 'assets/js/security-guard.js');
// V6.8: demo sample-data engine (auto-fills showcase pages on demo deployments).
scLoadOnce('DemoSampleData', 'assets/js/demo-sample-data.js');
scLoadOnce('ReportCommentBands', 'assets/js/v57-enhancements.js');
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', App.init);
else App.init();


/* --------------------------------------------------------------------
   SUPABASE FREE-TIER KEEP-ALIVE (Layer 1 — site-visit heartbeat)
   Supabase pauses free projects after ~7 days without DB activity.
   Every visitor automatically triggers ONE real database write per
   24 hours via the sc_keep_alive() RPC (installed by
   database/complete-schema.sql or database/keep-alive.sql).
   Zero setup, zero cost, fully automated for the client.
   Layers 2-4 (GitHub Actions, UptimeRobot/edge ping, pg_cron) are
   documented in SUPABASE_FREE_TIER_PROTECTION.md.
   -------------------------------------------------------------------- */
(function(){
  try{
    if(!window.sb) return;                            // Supabase not configured yet
    var KEY='sc-keepalive-at';
    var last=+(localStorage.getItem(KEY)||0);
    if(Date.now()-last < 24*60*60*1000) return;       // at most once per day per device
    window.sb.rpc('sc_keep_alive',{src:'site-visit'}).then(function(r){
      if(!r.error){ localStorage.setItem(KEY,String(Date.now()));
        console.log('[School Connect] Supabase keep-alive heartbeat ok.'); }
      else console.warn('[School Connect] keep-alive RPC missing — run database/complete-schema.sql:',r.error.message);
    }).catch(function(){});
  }catch(_){/* never break the page for a heartbeat */}
})();

/* ====================================================================
   V9.8 ROOT-CAUSE FIX (leadership read-only + missing admin Score buttons
   + dozens of silently-dead integrations):
   `const App = {...}` at the top level of a CLASSIC script creates a
   script-scope binding — it does NOT create window.App. Every guard of the
   form `window.App && App.something(...)` therefore evaluated FALSE forever:
   • crud.js's leadership write branch returned false → principal/
     head_teacher/bursar were read-only everywhere (user's issue 2);
   • assignments' Score-button injector's admin clause never fired
     (user's issue 3);
   • App.logActivity audit calls, oversight fallbacks and other
     `window.App`-guarded paths silently skipped platform-wide.
   One line makes every guard truthful: */
window.App = App;

/* ====================================================================
   V10.2 (#2): PASSWORD VISIBILITY TOGGLE — every password field on every
   page (login, signup, change-password, settings keys…) gets a 👁 button
   to show/hide what was typed. Injected automatically, works for fields
   added later too (MutationObserver).
   ==================================================================== */
(function(){
  function enhance(inp){
    try{
      if(inp.dataset.scEye)return; inp.dataset.scEye='1';
      const wrap=document.createElement('div');
      wrap.style.cssText='position:relative;display:block';
      inp.parentNode.insertBefore(wrap,inp); wrap.appendChild(inp);
      const btn=document.createElement('button');
      btn.type='button'; btn.tabIndex=-1; btn.setAttribute('aria-label','Show/hide password');
      btn.textContent='👁';
      btn.style.cssText='position:absolute;right:10px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;font-size:1rem;opacity:.55;padding:2px 4px;line-height:1';
      btn.onmouseenter=()=>btn.style.opacity='1'; btn.onmouseleave=()=>btn.style.opacity='.55';
      btn.onclick=()=>{const show=inp.type==='password'; inp.type=show?'text':'password'; btn.textContent=show?'🙈':'👁'; inp.focus();};
      inp.style.paddingRight='34px';
      wrap.appendChild(btn);
    }catch(_){}
  }
  function scan(){document.querySelectorAll('input[type="password"]').forEach(enhance);}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',scan);else scan();
  try{new MutationObserver(()=>scan()).observe(document.documentElement,{childList:true,subtree:true});}catch(_){}
})();

console.log('%c[School Connect v15] app.js loaded — RBAC, family-safe nav, fixed notifications.', 'color:#10b981;font-weight:bold');
