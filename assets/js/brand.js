/* ============================================================================
   brand.js — ROUND 97 (items 23, 29)

   THE FAULT
   ---------
   On the God of Seed Academy portal the login card said
   "School Connect Demo School" under the logo, and the install banner said
   "Install School Connect". Both are the VENDOR's words on a school's front
   door: a parent installing the app gets an icon labelled with somebody else's
   product, and a head teacher sees another school's name on her own login page.

   WHY IT HAPPENED
   ---------------
   The school's name lived in the PAGE as literal text, and the deployment's
   config.js — which is the only file that actually knows whose site this is —
   was never asked. Whenever a deployment is assembled by hand (a page copied
   over an older tree, a rebranded build mixed with an un-rebranded one), the
   literal text wins and the site lies about its own name.

   WHAT THIS FILE DOES
   -------------------
   One small, dependency-free file, loaded right after config.js, that makes the
   name a RUNTIME fact instead of a string in the HTML:

     · every element carrying data-brand="name|short|motto|address|phone|email"
       is filled from window.SCHOOL;
     · #school-name (the login card) and #school-logo alt text are filled too;
     · the <title> and the og:/twitter: metadata are corrected when they still
       carry another school's name;
     · the install prompt says "Install <the school>" instead of "Install
       School Connect".

   It never invents a name: with no window.SCHOOL it changes nothing at all, so
   the product pages (schoolconnect / schoolconnectdemo) keep their own branding
   and a broken config cannot rename anything.
   ========================================================================== */
(function () {
  'use strict';

  /* names that belong to somebody else and must never appear on a school's page */
  var FOREIGN = ['School Connect Demo School', 'School Connect Demonstration College',
    'God of Seed Academy', 'GOD OF SEED ACADEMY', 'Gosa Academy'];

  function school() {
    var s = window.SCHOOL;
    if (!s || !s.name) return null;
    return s;
  }

  function val(kind, s) {
    switch (kind) {
      case 'name': return s.name || '';
      case 'short': return s.shortName || s.name || '';
      case 'motto': return s.motto || '';
      case 'address': return s.address || '';
      case 'phone': return s.phone || '';
      case 'email': return s.email || '';
      default: return '';
    }
  }

  /* ======================================================================
     THE PALETTE (round 102, colour pass)

     "The colour is [not] the same as the colour on the login page."

     It was not, and the reason was that the colour lived in the HTML: the front
     door carried the wizard's default theme while login.html and dashboard.html
     carried the deployment's own. Two pages of the same school, two palettes.

     From here the palette is a runtime fact too — `SCHOOL.primary` / `SCHOOL.accent`
     in assets/js/config.js, which is the file this deployment owns. The build reads
     the school's existing palette out of its own login page and writes it into
     config.js (tools/sync-v5-repos.py, `harmonise_palette`), so nothing changes
     colour on the day this ships: every page simply agrees with the one that was
     already right, and a future theme change is one line in config.js.

     No hex is invented here: a value is used only if it is a valid hex colour, and a
     page whose deployment has no palette is left exactly as it is.
     ====================================================================== */
  function hexOf(v) {
    var t = String(v || '').trim();
    return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(t) ? t : '';
  }
  function shade(h, k) {
    h = hexOf(h); if (!h) return '';
    if (h.length === 4) h = '#' + h[1] + h[1] + h[2] + h[2] + h[3] + h[3];
    var n = parseInt(h.slice(1), 16);
    var r = Math.min(255, Math.max(0, Math.round(((n >> 16) & 255) * k)));
    var g = Math.min(255, Math.max(0, Math.round(((n >> 8) & 255) * k)));
    var b = Math.min(255, Math.max(0, Math.round((n & 255) * k)));
    return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
  }
  function applyPalette() {
    var s = school();
    if (!s) return false;
    /* a page that must keep its own painted colours (a print sheet, a branded
       notice) says so: <html data-palette="own"> */
    try {
      if (String(document.documentElement.getAttribute('data-palette') || '').toLowerCase() === 'own') return false;
    } catch (_) { }
    var primary = hexOf(s.primary);
    if (!primary) return false;
    var accent = hexOf(s.accent) || primary;
    var st = document.documentElement.style;
    var grad = 'linear-gradient(135deg,' + primary + ' 0%,' + accent + ' 100%)';
    st.setProperty('--primary', primary);
    st.setProperty('--sc-primary', primary);
    st.setProperty('--primary-dark', shade(primary, 0.72));
    st.setProperty('--primary-light', shade(primary, 1.35));
    st.setProperty('--accent', accent);
    st.setProperty('--sc-accent', accent);
    st.setProperty('--gradient', grad);
    st.setProperty('--gradient-dark', grad);
    try {
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', primary);
    } catch (_) { }
    return true;
  }

  function textNodes() {
    var nodes = [];
    try { nodes = document.querySelectorAll('[data-brand]'); } catch (_) { return []; }
    return Array.prototype.slice.call(nodes || []);
  }

  function paint() {
    var s = school();
    if (!s) return false;

    /* 0. the colours, before the words — a page must not repaint in two steps */
    try { applyPalette(); } catch (_) { }

    /* 1. elements that said which field they want */
    textNodes().forEach(function (el) {
      var kind = String(el.getAttribute('data-brand') || '').toLowerCase();
      var v = val(kind, s);
      if (!v) return;
      if (el.tagName === 'IMG') { if (kind === 'name') el.setAttribute('alt', v); return; }
      if (el.getAttribute('data-brand-mode') === 'html') el.innerHTML = v;
      else el.textContent = v;
    });

    /* 2. the login card, whether or not it was tagged */
    var heading = document.getElementById('school-name');
    if (heading && s.name) heading.textContent = s.name;

    /* 3. the logo's alt text */
    try {
      var logo = document.querySelector('.login-card img, #school-logo, header img[alt]');
      if (logo && s.name) logo.setAttribute('alt', s.name);
    } catch (_) {}

    /* 4. the browser tab and the link previews */
    try {
      var title = String(document.title || '');
      var changed = title;
      FOREIGN.forEach(function (old) { if (old !== s.name) changed = changed.split(old).join(s.name); });
      if (changed !== title) document.title = changed;
      var metas = document.querySelectorAll('meta[content]');
      for (var i = 0; i < metas.length; i++) {
        var m = metas[i];
        var key = (m.getAttribute('property') || m.getAttribute('name') || '').toLowerCase();
        if (key.indexOf('og:') !== 0 && key.indexOf('twitter:') !== 0 && key !== 'description' && key !== 'keywords' && key !== 'apple-mobile-web-app-title') continue;
        var c = String(m.getAttribute('content') || ''), out = c;
        FOREIGN.forEach(function (old) { if (old !== s.name) out = out.split(old).join(s.name); });
        if (out !== c) m.setAttribute('content', out);
      }
    } catch (_) {}

    /* 5. THE INSTALL BANNER — the one place the school's own name must appear,
          because it is the label on the icon that ends up on a parent's phone. */
    try {
      var short = s.shortName || s.name;
      var titles = document.querySelectorAll('.pwa-install-title, [data-pwa-title], #pwa-install-title');
      for (var j = 0; j < titles.length; j++) {
        var t = String(titles[j].textContent || '');
        if (/Install\s+School\s+Connect/i.test(t)) {
          titles[j].textContent = t.replace(/Install\s+School\s+Connect/i, 'Install ' + short);
        }
      }
    } catch (_) {}

    /* 6. tell the rest of the page — pwa-install.js listens for this so a banner
          built AFTER this file ran still carries the right name */
    try {
      window.dispatchEvent(new CustomEvent('sc-brand-painted', { detail: { name: s.name, short: s.shortName || s.name } }));
    } catch (_) {}

    return true;
  }

  /* a late SCHOOL (config.js deferred, a saved connection applied) still wins */
  function boot() {
    paint();
    try {
      window.addEventListener('DOMContentLoaded', paint);
      window.addEventListener('load', paint);
      document.addEventListener('sc-school-ready', paint);
      /* two later passes catch a banner or a modal built a moment afterwards */
      setTimeout(paint, 400);
      setTimeout(paint, 1600);
    } catch (_) {}
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.SCBrand = { paint: paint, palette: applyPalette, foreignNames: FOREIGN.slice(), school: school };
})();
