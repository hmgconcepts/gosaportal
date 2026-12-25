/* ============================================================================
   School Connect — CONNECT THIS SITE TO ITS DATABASE (from the browser)

   THE BUG THIS FILE EXISTS FOR
   ----------------------------------------------------------------------------
   A deployed school site shows, on sign-in:

       "Database not configured. Please edit assets/js/config.js with your
        Supabase URL and anon key."

   That is true and useless. It names a file the person reading it cannot edit
   (the file lives in the deployment, not in their phone), it arrives as a
   browser alert that cannot be read again, and there is no way forward from it:
   the site is dead until somebody redeploys. The school in the screenshot is on
   a phone, signed in to nothing, with a password typed and nowhere to go.

   What this file does
   ----------------------------------------------------------------------------
   1. It reads ONE saved configuration per site (localStorage), so a URL and a
      public anon key can be entered once, in the browser, and every page of that
      deployment works from then on — no redeploy, no file editing.
   2. It TESTS the pair before saving it, against the project's own REST endpoint,
      and turns each failure into a sentence that says what to do: a malformed
      URL, an unreachable host, a project that does not exist, a key that is not
      this project's, a paused project.
   3. It replaces the alert with a panel that carries the password field's answer
      (the two credentials) and a button that connects and then RETRIES whatever
      the person was doing — signing in.
   4. It keeps `assets/js/config.js` as the first source of truth: a site that is
      correctly configured never sees any of this.

   Nothing secret is stored: the anon (public) key is the same key every browser
   of a school already receives in config.js, and it is protected by RLS. The
   service-role key must never be pasted here and this file refuses it.
   ============================================================================ */
(function () {
  'use strict';

  var KEY = 'sc-db-config';
  var PLACEHOLDER = /YOUR_|your[-_]supabase|example\.supabase|xxxx|changeme|anon[-_]?key[-_]?here/i;
  var SCDB = {};

  function norm(u) { return String(u == null ? '' : u).trim().replace(/\/+$/, ''); }
  function saved() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (o && norm(o.url) && String(o.key || '').trim()) return { url: norm(o.url), key: String(o.key).trim(), at: o.at || '' };
    } catch (_) { }
    return null;
  }
  function configuredUrl() { return norm(window.SUPABASE_URL || ''); }
  function configuredKey() { return String(window.SUPABASE_ANON_KEY || '').trim(); }
  function placeholder(v) { return !v || PLACEHOLDER.test(String(v)); }
  function validUrl(u) {
    u = norm(u);
    if (!/^https?:\/\/[^\s/]+/i.test(u)) return false;
    try { new URL(u); } catch (_) { return false; }
    return true;
  }
  function validKey(k) {
    k = String(k || '').trim();
    if (placeholder(k)) return false;
    /* a service-role key is a JWT with "role":"service_role" in it — refuse it */
    try {
      var payload = k.split('.')[1];
      if (payload) {
        var json = JSON.parse(decodeURIComponent(escape(atob(payload.replace(/-/g, '+').replace(/_/g, '/')))));
        if (json && json.role && String(json.role) !== 'anon') return 'role:' + json.role;
      }
    } catch (_) { }
    return k.length > 20;
  }

  /* what the page knows right now */
  SCDB.state = function () {
    var s = saved();
    var url = s ? s.url : configuredUrl();
    var key = s ? s.key : configuredKey();
    var hasSdk = !!(window.supabase && typeof window.supabase.createClient === 'function');
    var live = !!(window.sb && typeof window.sb.from === 'function');
    var problem = '';
    if (live) problem = '';
    else if (!hasSdk) problem = 'sdk';
    else if (placeholder(url) || placeholder(key)) problem = 'placeholder';
    else if (!validUrl(url)) problem = 'bad-url';
    else problem = 'not-built';
    return { live: live, hasSdk: hasSdk, url: url, key: key, source: s ? 'this browser' : (placeholder(url) ? 'none' : 'config.js'), problem: problem };
  };

  /* build the client from the saved configuration, if the page has not already */
  SCDB.apply = function () {
    var st = SCDB.state();
    if (st.live || !st.hasSdk) return st.live;
    /* the saved pair wins; but a config.js that carries real values and did not manage
       to build its client (the vendor file loaded late, a page loaded out of order, a
       template that forgot the boot line) is built here rather than reported as broken */
    var s = saved();
    if (!s) {
      var cu = configuredUrl(), ck = configuredKey();
      if (validUrl(cu) && validKey(ck) === true) s = { url: cu, key: ck, at: '' };
      else return false;
    }
    try {
      window.sb = window.supabase.createClient(s.url, s.key, { auth: { persistSession: true, autoRefreshToken: true } });
      try { window.SUPABASE_URL = s.url; window.SUPABASE_ANON_KEY = s.key; } catch (_) { }
      try { if (window.SCNet && SCNet.attach) SCNet.attach(window.sb); } catch (_) { }
      try { document.dispatchEvent(new CustomEvent('sc-db-ready', { detail: { url: s.url, source: 'browser' } })); } catch (_) { }
      return true;
    } catch (e) {
      try { console.warn('[SCDB] could not build the client:', e); } catch (_) { }
      return false;
    }
  };

  /* the test: ask the project itself whether this URL + key is a real pair */
  SCDB.test = async function (url, key) {
    url = norm(url); key = String(key || '').trim();
    if (!validUrl(url)) return { ok: false, why: 'That is not a project URL. It looks like https://yourproject.supabase.co — copy it from Supabase → Project Settings → API → Project URL.' };
    var vk = validKey(key);
    if (vk === 'role:service_role') return { ok: false, why: 'That is the service_role key. It bypasses every rule in your database and must never be put in a web page. Use the anon public key (Supabase → Project Settings → API → Project API keys → anon public).' };
    if (!vk) return { ok: false, why: 'That does not look like a public anon key. The anon key is a long string of letters, digits and dots — copy the whole line.', needKey: true };
    var ctrl = ('AbortController' in window) ? new AbortController() : null;
    var timer = setTimeout(function () { try { ctrl && ctrl.abort(); } catch (_) { } }, 12000);
    try {
      var r = await fetch(url + '/rest/v1/', {
        method: 'GET',
        headers: { apikey: key, Authorization: 'Bearer ' + key, Accept: 'application/json' },
        signal: ctrl ? ctrl.signal : undefined,
        cache: 'no-store'
      });
      clearTimeout(timer);
      if (r.status === 401 || r.status === 403) return { ok: false, why: 'The address answered, but that key is not accepted by this project. Copy the anon public key again from Supabase → Project Settings → API (they are different keys for every project).', needKey: true };
      if (r.status === 404) return { ok: false, why: 'There is no Supabase project at that address. Check the Project URL — it is the address you see when Supabase sends you the link to your project, not the Vercel address of this site.' };
      if (r.status >= 500) return { ok: false, why: 'The project answered with a server error (' + r.status + '). A free Supabase project that has been idle is paused: open supabase.com → your project → Restore, then try again.' };
      if (!r.ok) return { ok: false, why: 'The project answered ' + r.status + '. Check the URL and the anon key once more.' };
      return { ok: true };
    } catch (e) {
      clearTimeout(timer);
      var m = String((e && e.message) || e);
      if (/abort/i.test(m)) return { ok: false, why: 'The address did not answer within 12 seconds. That is usually a wrong URL, a paused project, or this device being offline.' };
      return { ok: false, why: 'This browser could not reach that address (' + m + '). Check the Project URL, and that the device has internet.' };
    }
  };

  SCDB.save = function (url, key) {
    var rec = { url: norm(url), key: String(key || '').trim(), at: new Date().toISOString() };
    try { localStorage.setItem(KEY, JSON.stringify(rec)); } catch (_) { }
    return rec;
  };
  SCDB.forget = function () { try { localStorage.removeItem(KEY); } catch (_) { } };

  /* ---------------------------------------------------------------- panel -- */
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }

  function shell() {
    var b = document.getElementById('modal-backdrop');
    if (!b) {
      b = document.createElement('div');
      b.id = 'modal-backdrop';
      b.className = 'modal-backdrop';
      b.onclick = function (ev) { if (ev.target === b) close(); };
      b.innerHTML = '<div class="modal" style="max-width:640px"><div class="modal-header"><h3 id="modal-title"></h3>'
        + '<button class="modal-close" type="button" onclick="SCDB.close()">×</button></div>'
        + '<div class="modal-body" id="modal-body"></div><div class="modal-footer" id="modal-footer"></div></div>';
      document.body.appendChild(b);
      var st = document.createElement('style');
      st.textContent = '.modal-backdrop{position:fixed;inset:0;background:rgba(15,23,42,.55);display:none;align-items:flex-start;justify-content:center;z-index:9999;padding:24px;overflow:auto}'
        + '.modal-backdrop.show{display:flex}.modal-backdrop .modal{background:#fff;border-radius:16px;width:100%;box-shadow:0 24px 70px rgba(15,23,42,.35);margin:auto}'
        + '.modal-backdrop .modal-header{display:flex;align-items:center;justify-content:space-between;padding:14px 18px;border-bottom:1px solid #e2e8f0}'
        + '.modal-backdrop .modal-header h3{margin:0;font-size:1.02rem}.modal-backdrop .modal-close{border:0;background:transparent;font-size:1.5rem;line-height:1;cursor:pointer;color:#64748b}'
        + '.modal-backdrop .modal-body{padding:16px 18px}.modal-backdrop .modal-footer{display:flex;gap:8px;justify-content:flex-end;padding:12px 18px;border-top:1px solid #e2e8f0;flex-wrap:wrap}'
        + '#scdb-url,#scdb-key{width:100%;padding:10px 12px;border:1px solid #cbd5e1;border-radius:10px;font:13px ui-monospace,SFMono-Regular,Menlo,monospace}';
      document.head.appendChild(st);
    }
    return b;
  }
  function open(title, body, footer) {
    var b = shell();
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-body').innerHTML = body;
    document.getElementById('modal-footer').innerHTML = footer || '';
    b.classList.add('show');
    b.style.display = 'flex';
  }
  SCDB.close = function () {
    var b = document.getElementById('modal-backdrop');
    if (b) { b.classList.remove('show'); b.style.display = 'none'; }
  };

  /* need(action, after) — call this instead of alerting.
     If the site is configured it simply runs `after`. If it is not, it explains,
     asks for the two values, tests them, saves them, and then runs `after`. */
  SCDB.need = function (action, after) {
    var st = SCDB.state();
    if (SCDB.apply() || st.live) { try { after && after(); } catch (_) { } return true; }
    if (!st.hasSdk) {
      open('⚠ This page could not load its database library',
        '<div style="background:#fef2f6;border:1px solid #fecaca;border-radius:10px;padding:12px;color:#7f1d1d"><b>assets/vendor/supabase-js-2.58.0.js did not load.</b>'
        + '<p style="font-size:.86rem;margin:6px 0 0">This is a file on the site itself, not a setting: reload the page with a full refresh (Ctrl+Shift+R / pull down to refresh). '
        + 'If it persists, the deployment is missing that file — re-apply the current ZIP.</p></div>',
        '<button class="btn btn-outline" onclick="SCDB.close()">Close</button><button class="btn btn-primary" onclick="location.reload(true)">↻ Reload</button>');
      return false;
    }
    var s = saved();
    var url = s ? s.url : (placeholder(configuredUrl()) ? '' : configuredUrl());
    var key = s ? s.key : (placeholder(configuredKey()) ? '' : configuredKey());
    open('🔌 Connect this site to its database',
      '<div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:12px;color:#1e3a8a">'
      + '<b>' + esc(action || 'This page') + ' needs the school database, and this deployment has not been given one.</b>'
      + '<p style="font-size:.86rem;margin:6px 0 0">You do not need to edit a file or redeploy: paste the two values below once, in this browser, and every page of this site uses them.</p></div>'
      + '<div style="margin-top:12px"><label style="font-size:.84rem;font-weight:700;display:block;margin-bottom:4px">Project URL</label>'
      + '<input id="scdb-url" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://abcdefghijkl.supabase.co" value="' + esc(url) + '"></div>'
      + '<div style="margin-top:10px"><label style="font-size:.84rem;font-weight:700;display:block;margin-bottom:4px">anon public key</label>'
      + '<textarea id="scdb-key" rows="3" autocomplete="off" spellcheck="false" placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9…">' + esc(key) + '</textarea>'
      + '<div style="font-size:.78rem;color:#64748b;margin-top:4px">Supabase → Project Settings → API: the <b>Project URL</b> and the <b>anon public</b> key. Never paste the service_role key.</div></div>'
      + '<div id="scdb-msg" style="margin-top:10px;font-size:.85rem"></div>'
      + '<details style="margin-top:12px"><summary style="cursor:pointer;font-size:.83rem;color:#475569">Where do I find these? (and what if I am a parent or a student?)</summary>'
      + '<div style="font-size:.82rem;color:#475569;margin-top:6px">The two values are the school\\u2019s own Supabase project. The administrator of this site has them; a parent or a student does not, and should not. '
      + 'If you are signing in as a parent or student, send this screen to the school: they paste the two values once and everyone can sign in again.</div></details>',
      '<button class="btn btn-outline" onclick="SCDB.close()">Cancel</button>'
      + '<button class="btn btn-primary" id="scdb-go" onclick="SCDB.connectFromPanel(' + JSON.stringify(String(after ? '1' : '0')) + ')">🔌 Test and connect</button>');
    SCDB._after = after || null;
    SCDB._afterIsFn = !!after;
    if (!after) SCDB._afterIsFn = false;
    return false;
  };

  /* the panel's button: test, save, build the client, then retry the action */
  SCDB.connectFromPanel = async function (hasAfter) {
    var urlEl = document.getElementById('scdb-url'), keyEl = document.getElementById('scdb-key'), msg = document.getElementById('scdb-msg'), btn = document.getElementById('scdb-go');
    if (!urlEl || !keyEl) return;
    var url = norm(urlEl.value), key = keyEl.value.trim();
    if (msg) msg.innerHTML = '<span style="color:#1e3a8a">Testing ' + esc(url || '(no URL)') + ' …</span>';
    if (btn) { btn.disabled = true; btn.textContent = 'Testing…'; }
    var r = await SCDB.test(url, key);
    if (btn) { btn.disabled = false; btn.textContent = '🔌 Test and connect'; }
    if (!r.ok) {
      if (msg) msg.innerHTML = '<div style="background:#fffbeb;border:1px solid #fcd34d;border-radius:10px;padding:10px;color:#78350f"><b>' + esc(r.why) + '</b></div>';
      return false;
    }
    SCDB.save(url, key);
    var built = SCDB.apply();
    if (msg) msg.innerHTML = '<div style="background:#f0fdf4;border:1px solid #86efac;border-radius:10px;padding:10px;color:#166534"><b>Connected.</b> '
      + (built ? 'This browser will keep using it on every page of this site.' : 'Saved — reload the page if the next screen still says it is not connected.') + '</div>';
    var cb = SCDB._after;
    setTimeout(function () {
      SCDB.close();
      try { if (typeof cb === 'function') cb(); } catch (e) { try { console.warn(e); } catch (_) { } }
    }, 700);
    return true;
  };

  /* one helper the rest of the app can call: is this deployment usable? */
  SCDB.ready = function () { return !!(SCDB.apply() || (window.sb && window.sb.from)); };

  window.SCDB = SCDB;

  /* --------------------------------------------------------------------------
     A BANNER, SO NOBODY TYPES A PASSWORD INTO A DEAD FORM AGAIN.
     ----------------------------------------------------------
     In the screenshot the school typed a password, pressed Sign in, and only then
     learned the site had no database. The sign-in form now says so before anything
     is typed, with one button that fixes it. It is a banner, not a dialog: it never
     stands between a person and the page.
     -------------------------------------------------------------------------- */
  function banner() {
    try {
      if (SCDB.ready()) return;
      if (document.getElementById('scdb-banner')) return;
      var form = document.getElementById('signin-form') || document.getElementById('login-form')
        || document.querySelector('form[onsubmit*="handleSignIn"]');
      if (!form || !form.parentNode) return;
      var d = document.createElement('div');
      d.id = 'scdb-banner';
      d.style.cssText = 'margin:0 0 14px;padding:12px 14px;border-radius:12px;background:#fffbeb;border:1px solid #fcd34d;color:#78350f;font-size:.87rem;line-height:1.45';
      d.innerHTML = '<b>This site is not connected to its database yet.</b>'
        + '<div style="margin-top:4px">Sign-in cannot work until the school\u2019s Supabase URL and anon key are given to this browser. '
        + 'It takes one paste and no redeploy.</div>'
        + '<div style="margin-top:8px"><button type="button" class="btn btn-primary btn-sm" onclick="SCDB.need(\'Signing in\')">🔌 Connect the database</button></div>';
      form.parentNode.insertBefore(d, form);
    } catch (_) { }
  }

  /* apply immediately: this file is loaded right after config.js, so a saved
     configuration is in place before any page script asks for the database */
  try { SCDB.apply(); } catch (_) { }
  function boot() { try { SCDB.apply(); } catch (_) { } banner(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
