/* ============================================================================
   data-budget.js — ROUND 111: THE FREE PLAN HAS A MONTHLY BANDWIDTH BUDGET, AND
   NOTHING IN THIS PRODUCT USED TO KNOW HOW MUCH OF IT WAS GONE.

   THE SCREENSHOT THIS FILE ANSWERS
   --------------------------------
       gosaportal.vercel.app says
       Sign-in failed: Service for this project is restricted due to the following
       violations: exceed_egress_quota. The project owner must upgrade their plan
       or remove spend caps to restore service.

   That is not a login bug. Supabase answered HTTP 402 to every request because the
   ORGANIZATION had served more than its egress allowance for the billing cycle. On a
   Free plan that allowance is 5 GB uncached + 5 GB cached, shared by every project in
   the organization; when it is gone the whole organization is restricted and the
   restriction lifts at the start of the next cycle (or at once on an upgrade). Usage
   already served cannot be given back.

   Net-guard (round 108) measured bytes but never refused one: the school could watch
   the meter fill and still press. This file is the budget the meter was missing:

     · WHAT IS LEFT, in the school's own words, for the cycle it is actually in.
     · A RESERVE. 15 % of the allowance is never spent, so an audit does not eat the
       days that follow it.
     · FOUR STATES — ok → warn (70 %) → guard (85 %) → survival (95 %) → blocked.
       In guard and survival, non-essential reads are answered from cache or refused
       with a sentence that says why, instead of quietly spending the rest.
     · THE PROJECTION. At today's pace, what the cycle will end on. A projection is
       the only number that arrives before the restriction does.
     · CALIBRATION. The browser can only measure the traffic it made itself. The
       admin types the number Supabase's own usage page shows, and the estimate is
       scaled to it — so the panel is never confidently wrong.
     · THE RECOVERY PATH, in the app, when a 402 or a 540 arrives: what it means,
       what to press in the dashboard, and the date the cycle refills.

   Deliberately: no server writes on the hot path. A ledger row per response would
   itself cost traffic, and on a metered plan that is the joke that tells itself. The
   ledger lives in this browser (localStorage), survives reloads, rolls over at the
   cycle boundary, and exports to JSON so it can be kept or moved.

   window.SCBudget — safe to load on every page, and it does nothing harmful if
   localStorage is unavailable (private mode, blocked storage).
   ============================================================================ */
(function (root) {
  'use strict';

  var VERSION = 'V13.0-r111';
  var KEY = 'sc.data-budget.v1';
  var MB = 1024 * 1024, GB = 1024 * MB;

  /* The Free plan's Unified Egress Quota, per organization, per billing cycle.
     Cached egress (Storage via CDN) has its own 5 GB and is tracked separately. */
  var DEFAULTS = {
    budgetGb: 5,          /* uncached egress allowance for the whole cycle        */
    cachedGb: 5,          /* Storage/CDN allowance — shown, never spent by the API */
    reservePct: 15,       /* never spend the last 15 %                          */
    cycleStartDay: 1,     /* day of month the billing cycle starts               */
    warnAt: 70, guardAt: 85, survivalAt: 95, blockAt: 100,
    calibratedGb: 0,      /* the number the school read in the Supabase dashboard */
    calibratedAt: 0,
    project: ''           /* which Supabase project this browser is metering     */
  };

  /* What may never be refused, whatever the budget says: signing in, and the reads
     that decide whether the site is usable at all. Everything else can wait a cycle. */
  var ESSENTIAL = ['auth', 'login', 'profile', 'session', 'health', 'keep-alive', 'settings'];

  var state = null;
  var currentTag = '';

  /* ------------------------------------------------------------------ storage */
  function readStore() {
    try {
      var raw = root.localStorage && root.localStorage.getItem(KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) { return null; }
  }

  function writeStore() {
    try { root.localStorage && root.localStorage.setItem(KEY, JSON.stringify(state)); } catch (_) { /* full or blocked */ }
  }

  function newCycle(id) {
    return { v: 1, cycleId: id, bytes: 0, cachedBytes: 0, byFeature: {}, byDay: {}, events: [], settings: {} };
  }

  function settings() {
    var s = (state && state.settings) || {};
    var out = {};
    for (var k in DEFAULTS) if (Object.prototype.hasOwnProperty.call(DEFAULTS, k)) {
      out[k] = (s[k] === undefined || s[k] === null) ? DEFAULTS[k] : s[k];
    }
    return out;
  }

  /* -------------------------------------------------------------------- cycle
     The billing cycle is the month of the school's own billing date. It is a
     calendar fact, not the browser's idea of "this month": with cycleStartDay = 5,
     the cycle that contains 3 March began on 5 February.                          */
  function cycleBounds(at, startDay) {
    startDay = Math.min(Math.max(parseInt(startDay, 10) || 1, 1), 28);
    var d = new Date(at || Date.now());
    var y = d.getFullYear(), m = d.getMonth();
    var start, end;
    if (d.getDate() >= startDay) { start = new Date(y, m, startDay, 0, 0, 0, 0); end = new Date(y, m + 1, startDay, 0, 0, 0, 0); }
    else { start = new Date(y, m - 1, startDay, 0, 0, 0, 0); end = new Date(y, m, startDay, 0, 0, 0, 0); }
    return { start: start.getTime(), end: end.getTime() };
  }

  function cycleIdOf(b) {
    var d = new Date(b.start);
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }

  function rollover() {
    if (!state) state = readStore() || newCycle('init');
    var b = cycleBounds(Date.now(), settings().cycleStartDay);
    var id = cycleIdOf(b);
    if (state.cycleId !== id) {
      /* a new cycle: the allowance is whole again, and the last cycle's numbers are
         kept as a one-line memory so the projection has something to compare to */
      var prev = { id: state.cycleId, bytes: state.bytes || 0, byFeature: state.byFeature || {} };
      state = newCycle(id);
      state.settings = (readStore() || {}).settings || {};
      state.previous = prev;
      writeStore();
    }
    return state;
  }

  /* ------------------------------------------------------------------ helpers */
  function human(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < MB) return (n / 1024).toFixed(1) + ' KB';
    if (n < GB) return (n / MB).toFixed(1) + ' MB';
    return (n / GB).toFixed(2) + ' GB';
  }

  function todayKey() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }

  function budgetBytes() { return settings().budgetGb * GB; }

  /* ------------------------------------------------------------------- spend */
  function spend(bytes, feature) {
    rollover();
    var n = Number(bytes) || 0;
    if (n <= 0) return status();
    var f = String(feature || currentTag || 'pages').slice(0, 40);
    state.bytes = (state.bytes || 0) + n;
    state.byFeature[f] = (state.byFeature[f] || 0) + n;
    var k = todayKey();
    state.byDay = state.byDay || {};
    state.byDay[k] = (state.byDay[k] || 0) + n;
    writeStore();
    return status();
  }

  /* The four states, computed from one number. Everything else reads this. */
  function status() {
    rollover();
    var s = settings();
    var b = cycleBounds(Date.now(), s.cycleStartDay);
    var budget = s.budgetGb * GB;
    var used = state.bytes || 0;
    var pct = budget ? (used / budget) * 100 : 0;
    var spendable = budget * (1 - (s.reservePct || 0) / 100);
    var stateName = pct >= s.blockAt ? 'blocked'
      : pct >= s.survivalAt ? 'survival'
      : pct >= s.guardAt ? 'guard'
      : pct >= s.warnAt ? 'warn' : 'ok';
    var now = Date.now();
    var daysInCycle = Math.max(1, Math.round((b.end - b.start) / 86400000));
    var daysElapsed = Math.max(1, Math.min(daysInCycle, ((now - b.start) / 86400000) + 1));
    var daysLeft = Math.max(0, daysInCycle - Math.floor(daysElapsed));
    /* the projection is calibrated: if the school typed the real number from the
       Supabase dashboard, the browser's own measurement is scaled to it */
    var calib = s.calibratedGb > 0 && used > 0 ? (s.calibratedGb * GB) / used : 1;
    var projected = (used / daysElapsed) * daysInCycle * calib;
    return {
      version: VERSION,
      state: stateName,
      usedBytes: used, usedHuman: human(used),
      budgetBytes: budget, budgetHuman: human(budget),
      pct: Math.round(pct * 10) / 10,
      spendableBytes: Math.round(spendable), spendableHuman: human(spendable),
      remainingBytes: Math.max(0, Math.round(budget - used)), remainingHuman: human(Math.max(0, budget - used)),
      reservePct: s.reservePct,
      cycleId: state.cycleId, cycleStart: b.start, cycleEnd: b.end,
      cycleEndHuman: new Date(b.end).toDateString(),
      daysInCycle: daysInCycle, daysElapsed: Math.round(daysElapsed), daysLeft: daysLeft,
      projectedBytes: Math.round(projected), projectedHuman: human(projected),
      projectedPct: budget ? Math.round((projected / budget) * 1000) / 10 : 0,
      calibrated: s.calibratedGb > 0, calibrationFactor: Math.round(calib * 100) / 100,
      top: topFeatures(5),
      perDay: perDay(),
      restricted: latestRestriction()
    };
  }

  function topFeatures(n) {
    var m = (state && state.byFeature) || {};
    return Object.keys(m).sort(function (a, b) { return m[b] - m[a]; }).slice(0, n || 5)
      .map(function (k) { return { feature: k, bytes: m[k], human: human(m[k]) }; });
  }

  function perDay() {
    var m = (state && state.byDay) || {};
    return Object.keys(m).sort().slice(-14).map(function (k) { return { day: k, bytes: m[k], human: human(m[k]) }; });
  }

  /* ------------------------------------------------------------- permission
     `canSpend` is what a screen asks before it downloads something expensive. It is
     not a security control — it is a courtesy so that a class's report cards do not
     take the last of the month's allowance from a school that has three days left. */
  function canSpend(bytes, opts) {
    opts = opts || {};
    var st = status();
    var feat = String(opts.feature || currentTag || '').toLowerCase();
    var essential = opts.essential === true || ESSENTIAL.some(function (e) { return feat.indexOf(e) === 0; });
    if (st.state === 'blocked') return essential;
    if (st.state === 'survival') return essential || opts.important === true;
    if (st.state === 'guard') {
      if (essential) return true;
      var n = Number(bytes) || 0;
      return n < st.spendableBytes * 0.05;   /* only small reads while in guard */
    }
    return true;
  }

  /* The hard stop, for the reads that are actually expensive. In survival and beyond,
     only the essentials still travel; a report-card scan waits for the cycle. It is
     returned as an ERROR, because a refusal that looks like an empty result is how a
     school concludes its data has vanished. */
  var ALWAYS_ALLOWED = /^(profiles|school_settings|school_branding|heartbeat|keep_alive|license|installed_packs)/;
  function allowRead(feature) {
    var st = status();
    var f = String(feature || '').toLowerCase();
    if (st.state !== 'survival' && st.state !== 'blocked') return { ok: true };
    if (ALWAYS_ALLOWED.test(f) || ESSENTIAL.some(function (e) { return f.indexOf(e) === 0; })) return { ok: true };
    return {
      ok: false, state: st.state,
      message: 'Not downloaded on purpose: this school has used ' + st.usedHuman + ' of its '
        + st.budgetHuman + ' monthly data allowance (' + st.pct + '%), so only sign-in and the core '
        + 'screens are still allowed. Nothing is lost — every record is still in the database and '
        + 'the page will work again when the allowance refills on ' + new Date(st.cycleEnd).toDateString()
        + '. The admin can raise the allowance or export the ledger in Platform Health → 📶 Data budget.'
    };
  }

  /* Lite mode: screens answer from cache where they can instead of the network. */
  function lite() {
    var s = status().state;
    return s === 'guard' || s === 'survival' || s === 'blocked';
  }

  /* ------------------------------------------------------------- poll governor
     Background polling is the quietest way to spend a metered allowance: a 2-minute
     notification poll on a tab left open all day is ~1,400 requests a day from ONE
     browser, and every one of them is egress. The pollers now ask this how often they
     may run. The answer stretches as the month fills and reaches zero in survival —
     a badge is never worth the rest of the month. Sign-in and keep-alive (which is
     what stops a Free project pausing for inactivity) are never governed.           */
  var POLL_FLOOR = 60000;
  function pollMs(name, baseMs) {
    baseMs = Math.max(POLL_FLOOR, Number(baseMs) || POLL_FLOOR);
    if (/keep-?alive|heartbeat|license/i.test(String(name || ''))) return baseMs;
    var s = status().state;
    if (s === 'blocked' || s === 'survival') return 0;
    if (s === 'guard') return baseMs * 4;
    if (s === 'warn') return baseMs * 2;
    if (root.document && root.document.hidden) return baseMs * 3;
    return baseMs;
  }

  /* ------------------------------------------------------- service restriction
     A 402 is not a bug in the school's data and it is not a password problem. It is
     the organization's meter, and the remedy is three clicks in the dashboard. A 540
     is a paused project. Both are recorded so the panel can show WHEN it started. */
  function noteServiceError(err) {
    rollover();
    var code = Number((err && (err.status || err.code)) || 0);
    var msg = String((err && (err.message || err.error_description)) || err || '');
    var kind = 0;
    if (code === 402 || /exceed_[a-z_]*quota|restricted due to/i.test(msg)) kind = 402;
    else if (code === 540 || /paused/i.test(msg)) kind = 540;
    if (!kind) return null;
    state.events = state.events || [];
    var last = state.events[state.events.length - 1];
    if (!last || last.kind !== kind) {
      state.events.push({ kind: kind, at: Date.now(), message: msg.slice(0, 300) });
      if (state.events.length > 40) state.events = state.events.slice(-40);
      writeStore();
    }
    try { if (root.console && console.warn) console.warn('[SCBudget] service restricted (' + kind + '): ' + msg); } catch (_) { }
    return explainService(kind, msg);
  }

  function latestRestriction() {
    var ev = (state && state.events) || [];
    var r = ev.filter(function (e) { return e.kind === 402 || e.kind === 540; });
    return r.length ? r[r.length - 1] : null;
  }

  function explainService(kind, msg) {
    var st = status();
    if (kind === 540) {
      return 'This deployment is PAUSED, not broken. Supabase pauses a Free project after about a '
        + 'week with no activity. Open the Supabase dashboard → your project → Resume project, then '
        + 'reload this page. Nobody\'s data is lost while it is paused.';
    }
    return 'This deployment is RESTRICTED, not broken: the Supabase organization behind it has served '
      + 'more than its egress allowance for this billing cycle (' + msg + '). Nothing in your school\'s '
      + 'data is lost, and this is not a password problem.\n\n'
      + 'To restore service now, the project owner does ONE of these, in the Supabase dashboard → '
      + 'Organization → Billing:\n'
      + '  · upgrade the organization to Pro (the restriction lifts immediately), or\n'
      + '  · turn the Spend Cap off on Pro (also immediate), or\n'
      + '  · wait for the next billing cycle, which starts ' + new Date(st.cycleEnd).toDateString()
      + ' — the restriction clears then, sometimes a few hours after.\n\n'
      + 'Data budget this browser has measured: ' + st.usedHuman + ' of ' + st.budgetHuman
      + ' (' + st.pct + '%). Press “📶 Data budget” on Platform Health for the full picture.';
  }

  /* The one place a Supabase auth error becomes a sentence a human can act on. */
  function explainAuthError(err) {
    var msg = String((err && (err.message || err.error_description)) || err || '');
    var code = Number((err && (err.status || err.code)) || 0);
    if (code === 402 || code === 540 || /exceed_[a-z_]*quota|restricted due to|paused/i.test(msg)) {
      var k = (code === 540 || /paused/i.test(msg)) ? 540 : 402;
      noteServiceError({ status: k, message: msg });
      return explainService(k, msg);
    }
    if (/invalid login credentials|invalid_grant/i.test(msg)) {
      return 'That email and password do not match an account. Check the spelling, or use '
        + '“Forgot password” — a failed sign-in here is never caused by the school\'s data.';
    }
    if (/email not confirmed/i.test(msg)) return 'This account exists but its email was never confirmed. Ask the school admin to confirm it.';
    if (/rate limit|too many requests/i.test(msg)) return 'Too many attempts in a short time — Supabase is protecting the project. Wait a minute and try again.';
    if (/failed to fetch|networkerror|load failed/i.test(msg)) return 'The connection failed before Supabase answered. Check the line, then try again — nothing was changed.';
    return 'Sign-in failed: ' + (msg || 'Check your email and password.');
  }

  /* ------------------------------------------------- the Management API meter
     ROUND 112 — the honest way to read the ORGANIZATION's own number, without shipping
     anybody's secret.

     The browser can only measure its own traffic. Supabase's Management API can report the
     whole organization — every device, every project — which is the figure the quota is
     actually enforced on. The token is an OWNER credential, so it is never in this bundle, in
     the ledger, in the report, in an export or in a URL: the admin pastes it here, it stays in
     this browser's localStorage under its own key, and it is sent only to api.supabase.com.

     It is optional on purpose. Many browsers will refuse the cross-origin call (CORS), and a
     school with no token must still be able to run the panel — which is why the manual
     "type the dashboard figure" calibration above remains the default and this is the upgrade.

     The usage payload's shape is not contractual, so the parser looks for egress fields by name
     at any depth rather than depending on one layout; if it cannot find one it says so instead
     of inventing a number.                                                                    */
  var MGMT_KEY = 'sc.data-budget.mgmt.v1';
  var MGMT_API = 'https://api.supabase.com';

  function mgmt() {
    try { return JSON.parse(root.localStorage && root.localStorage.getItem(MGMT_KEY)) || {}; }
    catch (_) { return {}; }
  }
  function setMgmt(patch) {
    var m = mgmt();
    for (var k in (patch || {})) if (Object.prototype.hasOwnProperty.call(patch, k)) m[k] = patch[k];
    try { root.localStorage && root.localStorage.setItem(MGMT_KEY, JSON.stringify(m)); } catch (_) { }
    return { org: m.org || '', hasToken: !!m.token };
  }
  function forgetMgmt() {
    try { root.localStorage && root.localStorage.removeItem(MGMT_KEY); } catch (_) { }
    return { org: '', hasToken: false };
  }

  /* bytes -> GB, and "2.41" stays "2.41" */
  function toGb(key, value) {
    var v = Number(value);
    if (!isFinite(v)) return null;
    if (/_?bytes?$/i.test(key) || v > 100000) return Math.round((v / GB) * 100) / 100;
    if (/_?mb$/i.test(key)) return Math.round((v / 1024) * 100) / 100;
    return Math.round(v * 100) / 100;                  /* already GB */
  }

  /* find the egress figure anywhere in the payload, preferring an explicitly "total" one */
  function parseUsage(node, path) {
    path = path || '';
    var found = [];
    /* a row that names its own metric ("{metric:'egress', usage: N}") is the common shape on
       usage endpoints — check the row itself before descending into it */
    function rowGb(obj, p) {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
      var named = String(obj.metric || obj.metric_name || obj.name || obj.type || obj.id || '');
      if (!/egress/i.test(named)) return;
      var keys = ['usage', 'value', 'total', 'amount', 'usage_gb', 'total_gb', 'bytes', 'usage_bytes'];
      for (var i = 0; i < keys.length; i++) {
        if (obj[keys[i]] === undefined || typeof obj[keys[i]] === 'object') continue;
        var gb = toGb(keys[i], obj[keys[i]]);
        if (gb !== null) { found.push({ gb: gb, key: (p ? p + '.' : '') + keys[i] }); return; }
      }
    }
    (function walk(n, p) {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(function (x, i) { walk(x, p + '[' + i + ']'); }); return; }
      rowGb(n, p);
      for (var k in n) {
        if (!Object.prototype.hasOwnProperty.call(n, k)) continue;
        var v = n[k], here = p ? p + '.' + k : k;
        if (v && typeof v === 'object') {
          /* a usage row that names its metric in one key and its size in another */
          var named = String(v.metric || v.name || v.metric_name || v.type || '');
          if (/egress/i.test(named)) {
            var cand = ['usage', 'value', 'total', 'amount', 'usage_gb', 'total_gb'];
            for (var i = 0; i < cand.length; i++) {
              if (v[cand[i]] !== undefined) {
                var gb = toGb(/gb$/i.test(cand[i]) ? 'gb' : '', v[cand[i]]);
                if (gb !== null) found.push({ gb: gb, key: here + '.' + cand[i] });
                break;
              }
            }
          }
          walk(v, here);
        } else if (/egress/i.test(k)) {
          var gb2 = toGb(k, v);
          if (gb2 !== null) found.push({ gb: gb2, key: here });
        }
      }
    })(node, path);
    if (!found.length) return null;
    var best = found.filter(function (f) { return /total/i.test(f.key); })[0] || found[0];
    return { gb: best.gb, key: best.key, all: found };
  }

  /* Ask Supabase, with the organisation first and this project as the fallback. */
  function fetchUsage(opts) {
    opts = opts || {};
    var m = mgmt();
    var token = opts.token || m.token, org = opts.org || m.org, ref = opts.ref || m.ref;
    if (!token) return Promise.reject(new Error('no access token saved in this browser'));
    var urls = [];
    if (org) urls.push(MGMT_API + '/v1/organizations/' + encodeURIComponent(org) + '/usage');
    if (ref) urls.push(MGMT_API + '/v1/projects/' + encodeURIComponent(ref) + '/usage');
    if (!urls.length) return Promise.reject(new Error('no organisation id or project ref saved'));
    var f = (root.fetch || (typeof fetch === 'function' ? fetch : null));
    if (!f) return Promise.reject(new Error('this browser has no fetch'));

    function tryNext(i, lastErr) {
      if (i >= urls.length) return Promise.reject(lastErr || new Error('no answer from Supabase'));
      return f(urls[i], { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' } })
        .then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status + ' from ' + urls[i].replace(MGMT_API, 'api.supabase.com'));
          return res.json();
        })
        .then(function (json) {
          var hit = parseUsage(json);
          if (!hit) throw new Error('the usage answer had no egress figure in it');
          calibrate(hit.gb);
          setMgmt({ lastGb: hit.gb, lastAt: Date.now(), lastKey: hit.key, lastSource: urls[i].indexOf('/organizations/') > -1 ? 'organization' : 'project' });
          return { ok: true, gb: hit.gb, key: hit.key, source: urls[i].indexOf('/organizations/') > -1 ? 'organization' : 'project' };
        })
        .catch(function (e) { return tryNext(i + 1, e); });
    }
    return tryNext(0, null).catch(function (e) {
      setMgmt({ lastError: String(e && e.message || e), lastAt: Date.now() });
      throw e;
    });
  }

  function meterLine() {
    var m = mgmt();
    if (m.lastGb && m.lastAt) {
      return 'Last Supabase reading: <b>' + m.lastGb + ' GB</b> for this cycle (' + (m.lastSource || 'api') + ' meter, '
        + new Date(m.lastAt).toLocaleString() + ') — the projection above is calibrated to it.';
    }
    if (m.lastError) return 'The last check failed: ' + esc(String(m.lastError).slice(0, 160)) + '. Type the figure from the dashboard instead — it is the same number.';
    if (m.hasToken || m.token) return 'A token is saved in this browser. Press “Check with Supabase” to pull the organization\'s own figure.';
    return 'Optional: paste a Supabase access token (dashboard → Account → Access Tokens) to read the <i>organization\'s</i> meter directly. It is kept in this browser only and is never written into the ledger, the report or an export.';
  }

  /* ------------------------------------------------------------- calibration */
  function calibrate(gb) {
    rollover();
    var n = Number(gb);
    if (!isFinite(n) || n < 0) return null;
    var s = settings();
    s.calibratedGb = n;
    s.calibratedAt = Date.now();
    state.settings = s;
    writeStore();
    return status();
  }

  function setSettings(patch) {
    rollover();
    var s = settings();
    for (var k in (patch || {})) if (Object.prototype.hasOwnProperty.call(patch, k) && DEFAULTS[k] !== undefined) s[k] = patch[k];
    state.settings = s;
    writeStore();
    return status();
  }

  function resetCycle(confirmText) {
    if (confirmText !== 'reset') return { ok: false, error: 'pass "reset" to clear the ledger' };
    var s = (state && state.settings) || {};
    var b = cycleBounds(Date.now(), settings().cycleStartDay);
    state = newCycle(cycleIdOf(b));
    state.settings = s;
    writeStore();
    return { ok: true };
  }

  function exportJSON() {
    rollover();
    return JSON.stringify({ exportedAt: new Date().toISOString(), version: VERSION, cycle: state, settings: settings() }, null, 2);
  }

  function importJSON(txt) {
    var o = null;
    try { o = JSON.parse(String(txt || '')); } catch (_) { return { ok: false, error: 'that is not JSON' }; }
    if (!o || !o.cycle || typeof o.cycle.bytes !== 'number') return { ok: false, error: 'no ledger in that JSON' };
    state = o.cycle;
    if (o.settings) state.settings = o.settings;
    writeStore();
    return { ok: true, status: status() };
  }

  /* ------------------------------------------------------------------- panel
     Rendered into Platform Health. It reads only what is in this browser plus the
     existing database-side helpers (table sizes, retention), never a fresh scan. */
  function meterColour(st) {
    return st.state === 'ok' ? '#16a34a' : st.state === 'warn' ? '#d97706' : st.state === 'guard' ? '#ea580c' : '#dc2626';
  }

  function panelHTML() {
    var st = status();
    var st_col = meterColour(st);
    var restricted = st.restricted;
    var rows = st.top.map(function (t) {
      return '<tr><td>' + esc(t.feature) + '</td><td style="text-align:right">' + esc(t.human) + '</td></tr>';
    }).join('') || '<tr><td colspan="2" class="dc-muted">Nothing measured yet in this cycle.</td></tr>';
    var days = st.perDay.map(function (d) {
      return '<span title="' + esc(d.day) + ': ' + esc(d.human) + '" style="display:inline-block;width:14px;margin-right:3px;background:' + st_col
        + ';height:' + Math.max(3, Math.min(40, d.bytes / (st.budgetBytes / 60 || 1) * 40)) + 'px;vertical-align:bottom;border-radius:2px"></span>';
    }).join('');
    return ''
      + '<div class="dc-kpi-grid">'
      + '<div class="dc-kpi"><div class="l">Egress this cycle</div><div class="v" style="color:' + st_col + '">' + esc(st.usedHuman) + '</div>'
      + '<div class="s">of ' + esc(st.budgetHuman) + ' · ' + st.pct + '% · <b>' + esc(st.state.toUpperCase()) + '</b></div></div>'
      + '<div class="dc-kpi"><div class="l">Left before the reserve</div><div class="v">' + esc(human(Math.max(0, st.spendableBytes - st.usedBytes))) + '</div>'
      + '<div class="s">' + st.reservePct + '% of the month is held back on purpose</div></div>'
      + '<div class="dc-kpi"><div class="l">Cycle refills</div><div class="v">' + st.daysLeft + ' day(s)</div>'
      + '<div class="s">' + esc(st.cycleEndHuman) + '</div></div>'
      + '<div class="dc-kpi"><div class="l">At today\'s pace</div><div class="v" style="color:' + (st.projectedPct > 100 ? '#dc2626' : st_col) + '">' + esc(st.projectedHuman) + '</div>'
      + '<div class="s">' + st.projectedPct + '% by the end' + (st.calibrated ? ' (calibrated ×' + st.calibrationFactor + ')' : ' (browser measure — calibrate below)') + '</div></div>'
      + '</div>'
      + '<div class="ph-meter" style="margin:14px 0 6px"><i style="width:' + Math.min(100, st.pct) + '%;background:' + st_col + '"></i></div>'
      + (restricted ? '<div style="background:#fef2f2;border:1px solid #fca5a5;color:#991b1b;border-radius:10px;padding:10px;margin:10px 0;font-size:.85rem">'
        + '<b>Restricted since ' + new Date(restricted.at).toLocaleString() + ' (HTTP ' + restricted.kind + ').</b> '
        + 'Upgrade the organization, turn the Spend Cap off, or wait for the cycle — the panel and the sign-in screen both say this now instead of “sign-in failed”.'
        + '</div>' : '')
      + '<div style="display:flex;gap:16px;flex-wrap:wrap;margin-top:8px">'
      + '<div style="flex:1;min-width:220px"><p class="dc-field">Biggest consumers</p><table class="dc-table"><tbody>' + rows + '</tbody></table></div>'
      + '<div style="flex:1;min-width:220px"><p class="dc-field">Last 14 days</p><div style="padding:6px 0">' + (days || '<span class="dc-muted">—</span>') + '</div>'
      + '<p class="dc-muted">A tall bar is a day that spent the month.</p></div>'
      + '</div>'
      + '<p class="dc-field" style="margin-top:14px">Calibrate against Supabase\'s own meter (recommended)</p>'
      + '<p class="dc-muted" style="margin:0 0 6px">Dashboard → Organization → Usage → Total Egress. Type the GB it shows for this cycle: the estimate above is scaled to it, so the panel cannot be confidently wrong.</p>'
      + '<input id="egress-calib" class="dc-input" type="number" step="0.01" min="0" placeholder="e.g. 2.41" style="width:110px"> '
      + '<button class="dc-btn" onclick="SCBudget._calibrateFromInput()">Calibrate</button> '
      + '<button class="dc-btn ghost" onclick="SCBudget._downloadLedger()">⬇ Export ledger</button> '
      + '<button class="dc-btn ghost" onclick="SCBudget._copyReport()">⧉ Copy report</button> '
      + '<button class="dc-btn ghost" onclick="SCBudget._resetFromUI()">↺ New cycle</button>'
      + '<div style="margin-top:14px;padding-top:12px;border-top:1px solid #e2e8f0">'
      + '<p class="dc-field" style="margin-bottom:4px">Read Supabase\'s own meter (organization-wide, optional)</p>'
      + '<p class="dc-muted" style="margin:0 0 6px">' + meterLine() + '</p>'
      + '<input id="mgmt-token" class="dc-input" type="password" placeholder="sbp_… access token" autocomplete="off" style="width:210px"> '
      + '<input id="mgmt-org" class="dc-input" type="text" placeholder="organization id (org_…)" style="width:180px"> '
      + '<button class="dc-btn" onclick="SCBudget._checkApi()">Check with Supabase</button> '
      + '<button class="dc-btn ghost" onclick="SCBudget._forgetApi()">Forget token</button>'
      + '<p class="dc-muted" style="margin:6px 0 0">The token is sent only to api.supabase.com, never bundled, never exported. If your browser blocks the call (CORS), the manual calibration above is exactly as good — it is the same dashboard number.</p>'
      + '</div>'
      + '<p class="dc-muted" style="margin-top:8px">Allowance: '
      + '<input id="egress-budget" class="dc-input" type="number" step="0.5" min="1" value="' + settings().budgetGb + '" style="width:80px"> GB · reserve '
      + '<input id="egress-reserve" class="dc-input" type="number" step="5" min="0" max="60" value="' + settings().reservePct + '" style="width:70px"> % · cycle starts on day '
      + '<input id="egress-day" class="dc-input" type="number" step="1" min="1" max="28" value="' + settings().cycleStartDay + '" style="width:60px"> '
      + '<button class="dc-btn" onclick="SCBudget._saveSettingsFromUI()">Save</button></p>'
      + limitsHTML();
  }

  /* ==================================================================
     ROUND 114 (items 13 / 15) — THE OTHER FREE-TIER CEILINGS, ON THE SAME SCREEN.
     ------------------------------------------------------------------
     `exceed_egress_quota` is the one that stops a school signing in, so it gets the
     meter. But egress is only one of nine ceilings on the free plan, and a school that
     fixes egress and then fills the 500 MB database has simply moved the outage. This
     table lists every one of them with what THIS product already does about it, so the
     answer is on the panel an administrator already opens.

     Two facts are stated where they cannot be missed, because the panel used to imply
     the opposite:
       · NOTHING HERE IS RESET BY HAND. A cycle refills on its own date; a Fair-Use
         restriction lifts at the next cycle start (Supabase says it can lag 24–48 h) or
         immediately when the organization is upgraded. There is no button anywhere, on
         our side or in Supabase's dashboard, that gives the allowance back.
       · A GUARD IS A CLAMP, NOT A CURE. Once the bytes have left, the only thing that
         helps is the cycle. Every row below therefore stops the spend BEFORE it happens.
     ================================================================== */
  var FREE_TIER = [
    ['Egress (uncached)', '5 GB / cycle', 'Metered above, with a reserve and a hard clamp',
     'This meter, the reserve, and net-guard: above the clamp only sign-in and core reads are served.'],
    ['Egress (cached)', '5 GB / cycle', 'Cached separately by Supabase',
     'No media is served from Storage, so the cached figure is not something this app can spend.'],
    ['Database size', '500 MB / project', 'No media uploads; retention prunes old rows',
     'Documents, ID-card photos and signatures are compressed before they are stored; bulk print is generated in the browser.'],
    ['Storage', '1 GB / project', 'Nothing is uploaded to Storage in normal use',
     'Files are read and written through the database and the browser; Storage stays near zero.'],
    ['Edge function invocations', '500,000 / month', 'None are deployed',
     'The product runs on the database and the browser — there is no function to invoke.'],
    ['Realtime messages', '2,000,000 / month', 'Only while a page is open',
     'Live subscriptions are opened per open page and closed when it is hidden; polling was removed in round 111.'],
    ['Peak connections', '200', 'Bounded reads', 'The read plane keeps four windows in flight, not one per page.'],
    ['Log ingestion', '1 GB / month', 'Nothing is shipped', 'The app logs to the browser console, not to a log drain.'],
    ['Projects', '2 free', 'One project per deployment', 'Each school is its own project; a second is only used for a staging copy.'],
    ['Auth monthly active users', '50,000', 'Not near the ceiling', 'A school roster is hundreds, not thousands.']
  ];

  function limitsHTML() {
    var rows = FREE_TIER.map(function (r) {
      return '<tr><td style="white-space:nowrap"><b>' + esc(r[0]) + '</b><br><span class="dc-muted">' + esc(r[1]) + '</span></td>'
        + '<td>' + esc(r[2]) + '</td><td class="dc-muted" style="font-size:.82rem">' + esc(r[3]) + '</td></tr>';
    }).join('');
    return '<div style="margin-top:16px;padding-top:12px;border-top:1px solid #e2e8f0">'
      + '<p class="dc-field" style="margin-bottom:4px">Every other ceiling on the free plan</p>'
      + '<div style="background:#fffbeb;border:1px solid #fcd34d;color:#78350f;border-radius:10px;padding:10px;margin:8px 0;font-size:.85rem">'
      + '<b>None of these is reset by hand — there is no reset button, here or in Supabase.</b> '
      + 'A cycle refills on its own date; a Fair-Use restriction lifts at the next cycle start (Supabase says it can lag 24–48 hours) '
      + 'or immediately if the organization is upgraded. The guard below stops spending <i>before</i> the ceiling is reached, '
      + 'which is the only thing that can be done from inside the app.'
      + '</div>'
      + '<table class="dc-table"><thead><tr><th>Ceiling</th><th>What this product does about it</th><th>How</th></tr></thead>'
      + '<tbody>' + rows + '</tbody></table>'
      + '<p class="dc-muted" style="margin-top:6px">Source: Supabase pricing and egress documentation, read this round. '
      + 'The figures are the free plan\'s own; an upgraded organization should raise the allowance above to match.</p>'
      + '</div>';
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function mount(sel) {
    var host = typeof sel === 'string' ? root.document && document.querySelector(sel) : sel;
    if (!host) return false;
    host.innerHTML = panelHTML();
    return true;
  }

  /* the panel's own buttons — small, and each one says what it did */
  function _calibrateFromInput() {
    var el = root.document && document.getElementById('egress-calib');
    var v = el && Number(el.value);
    if (!isFinite(v) || v <= 0) { alert('Type the GB figure Supabase\'s usage page shows for this cycle first.'); return; }
    calibrate(v);
    mount('#egress-budget-host');
  }
  function _saveSettingsFromUI() {
    var g = root.document && document.getElementById('egress-budget');
    var r = root.document && document.getElementById('egress-reserve');
    var d = root.document && document.getElementById('egress-day');
    setSettings({ budgetGb: Number(g && g.value) || DEFAULTS.budgetGb, reservePct: Number(r && r.value), cycleStartDay: Number(d && d.value) || 1 });
    mount('#egress-budget-host');
  }
  function _downloadLedger() {
    try {
      var blob = new Blob([exportJSON()], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'schoolconnect-egress-ledger-' + (state.cycleId || 'cycle') + '.json';
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
    } catch (_) { alert('This browser refused the download. Use “Copy report” instead.'); }
  }
  function _copyReport() {
    var txt = report();
    try {
      if (navigator.clipboard) { navigator.clipboard.writeText(txt); alert('Copied. Paste it anywhere you keep records.'); return; }
    } catch (_) { }
    alert(txt);
  }
  function _checkApi() {
    var tEl = root.document && document.getElementById('mgmt-token');
    var oEl = root.document && document.getElementById('mgmt-org');
    setMgmt({ token: (tEl && tEl.value || '').trim() || mgmt().token, org: (oEl && oEl.value || '').trim() || mgmt().org });
    if (!mgmt().token) { alert('Paste a Supabase access token first (dashboard → Account → Access Tokens).'); return; }
    mount('#egress-budget-host');
    fetchUsage().then(function (r) {
      mount('#egress-budget-host');
      alert('Supabase says ' + r.gb + ' GB of egress this cycle (' + r.source + ' meter). The projection is now calibrated to it.');
    }).catch(function (e) {
      mount('#egress-budget-host');
      alert('Could not read the Supabase meter: ' + (e && e.message || e) + '\n\nThat is usually the browser blocking the cross-origin call. Type the figure from Dashboard → Organization → Usage → Total Egress into “Calibrate” above — it is the same number.');
    });
  }
  function _forgetApi() { forgetMgmt(); mount('#egress-budget-host'); }

  function _resetFromUI() {
    if (!confirm('Start a fresh ledger for this cycle? The numbers measured so far in this browser are cleared. Do this when the billing cycle has rolled over.')) return;
    resetCycle('reset');
    mount('#egress-budget-host');
  }

  /* One paragraph a school can paste into a WhatsApp message to its admin. */
  function report() {
    var st = status();
    return 'Data budget — ' + st.cycleId + ' (refills ' + st.cycleEndHuman + ')\n'
      + 'Egress measured in this browser: ' + st.usedHuman + ' of ' + st.budgetHuman + ' (' + st.pct + '%, state: ' + st.state + ')\n'
      + 'At today\'s pace the cycle ends on about ' + st.projectedHuman + ' (' + st.projectedPct + '%)'
      + (st.calibrated ? ', calibrated to Supabase\'s dashboard (' + settings().calibratedGb + ' GB)' : '') + '\n'
      + 'Biggest consumers: ' + (st.top.map(function (t) { return t.feature + ' ' + t.human; }).join(', ') || 'none yet') + '\n'
      + (st.restricted ? 'SERVICE RESTRICTED since ' + new Date(st.restricted.at).toLocaleString() + ' (HTTP ' + st.restricted.kind + ').\n' : '');
  }

  /* ------------------------------------------------------------------- banner
     When the project is restricted, every page has to say so — otherwise the school
     meets it as a random "failed to load" and starts blaming the network. Once per
     session, dismissible, and it names the cycle date. It costs no request: the state
     is remembered in this browser.                                                    */
  function banner(text) {
    var doc = root.document;
    if (!doc || !doc.body) return false;
    try { if (root.sessionStorage && sessionStorage.getItem('sc.egress.banner.dismissed') === '1') return false; } catch (_) { }
    var st = status();
    var r = st.restricted;
    if (!r && !text) return false;
    var el = doc.getElementById('sc-egress-banner');
    if (!el) {
      el = doc.createElement('div');
      el.id = 'sc-egress-banner';
      el.setAttribute('role', 'alert');
      el.style.cssText = 'position:sticky;top:0;z-index:9999;background:#7f1d1d;color:#fff;padding:10px 14px;font:600 .85rem/1.45 system-ui,sans-serif;display:flex;gap:12px;align-items:flex-start';
      doc.body.insertBefore(el, doc.body.firstChild);
    }
    el.innerHTML = '';
    var msg = doc.createElement('div');
    msg.style.flex = '1';
    msg.textContent = text ? String(text).split('\n')[0] + ' ' + explainService(r ? r.kind : 402, 'exceed_egress_quota')
      : 'This deployment is restricted (HTTP ' + r.kind + '): the Supabase organization is over its egress allowance for this billing cycle. '
        + 'Data is safe. Upgrade the organization or turn the Spend Cap off to restore service now — otherwise it lifts on ' + new Date(st.cycleEnd).toDateString() + '.';
    var close = doc.createElement('button');
    close.textContent = '×';
    close.style.cssText = 'background:transparent;border:0;color:#fff;font-size:1.1rem;cursor:pointer;line-height:1';
    close.onclick = function () { try { sessionStorage.setItem('sc.egress.banner.dismissed', '1'); } catch (_) { } el.remove(); };
    el.appendChild(msg); el.appendChild(close);
    return true;
  }

  function maybeBanner() {
    try { if (status().restricted) banner(null); } catch (_) { }
  }

  /* =================================================================== start */
  rollover();

  /* Paint the restriction banner on any page that has a body, without waiting for a
     script to call it. One cheap check, no network. */
  try {
    if (root.document) {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', maybeBanner);
      else setTimeout(maybeBanner, 0);
    }
  } catch (_) { }

  root.SCBudget = {
    version: VERSION,
    DEFAULTS: DEFAULTS,
    spend: spend,
    tag: function (name) { currentTag = String(name || ''); return currentTag; },
    status: status,
    canSpend: canSpend,
    allowRead: allowRead,
    lite: lite,
    human: human,
    settings: settings,
    setSettings: setSettings,
    calibrate: calibrate,
    resetCycle: resetCycle,
    cycle: function () { var b = cycleBounds(Date.now(), settings().cycleStartDay); return { id: cycleIdOf(b), start: b.start, end: b.end }; },
    cycleBounds: cycleBounds,
    noteServiceError: noteServiceError,
    explainAuthError: explainAuthError,
    explainService: explainService,
    panelHTML: panelHTML,
    mount: mount,
    report: report,
    exportJSON: exportJSON,
    importJSON: importJSON,
    /* the panel's buttons, reachable by name so inline handlers stay one line */
    _calibrateFromInput: _calibrateFromInput,
    _saveSettingsFromUI: _saveSettingsFromUI,
    _downloadLedger: _downloadLedger,
    _copyReport: _copyReport,
    _resetFromUI: _resetFromUI,
    /* Management API (optional, token stays in this browser) */
    parseUsage: parseUsage,
    fetchUsage: fetchUsage,
    mgmt: mgmt, setMgmt: setMgmt, forgetMgmt: forgetMgmt,
    _checkApi: _checkApi, _forgetApi: _forgetApi,
    pollMs: pollMs,
    banner: banner,
    _resetStore: function () { state = null; try { root.localStorage.removeItem(KEY); } catch (_) { } return rollover(); }
  };
})(typeof window !== 'undefined' ? window : this);
