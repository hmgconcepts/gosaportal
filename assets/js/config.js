/**
 * God of Seed Academy — School Connect Configuration
 * School Management Platform Configuration
 * ============================================================
 * SETUP: Replace YOUR_SUPABASE_URL and YOUR_SUPABASE_ANON_KEY with this
 * school's own project credentials. Then run database/complete-schema.sql once
 * in the Supabase SQL editor — it is the self-contained fresh-install schema.
 * ============================================================
 */
window.SC = window.SC || {};
window.SCHOOL = {
  name: "God of Seed Academy",
  shortName: "GoSA",
  motto: "Excellence in Learning and Character",
  address: "63B, Ishaga Abosule Street, Agbado Crossing, Ogun State",
  phone: "2348088667076",
  email: "godofseedacademy@gmail.com",
  siteUrl: "https://godofseedacademy.pages.dev/",
  campuses: [],
  hmgLink: 'https://hmgconcepts.pages.dev/',
  socials: {},
  logoExt: "png",
  primary: "#0f766e",
  accent: "#f59e0b",
  currency: '\u20a6',
  admissionAcronym: "GSA",
  license: { model: 'lifetime', plan: '', cycle: '', startedOn: '', expiresOn: '', graceDays: 14 },
  licenseRegistryUrl: '',
  licenseSalt: '',
  demo: { enabled: false, note: "" }
};
window.SC.THEMES = window.SC.THEMES || [];
window.SC.MODULES = window.SC.MODULES || [];
window.SC.esc = function (s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
};
window.SC.jsStr = function (s) { return JSON.stringify(String(s == null ? '' : s)); };
window.SC.slugify = function (s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
};

// Supabase client initialization
/* This deployment's own project. Replace both values with the school's real
   Supabase URL and anon key before going live; the anon key is public by design
   and is protected by RLS, never by secrecy. */
const SUPABASE_URL = "https://auptmhagbksebetbxknv.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF1cHRtaGFnYmtzZWJldGJ4a252Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMwNzk2NzIsImV4cCI6MjA5ODY1NTY3Mn0.jqVpNZlpITEM8bmw8r2ja-pt7hQuIhIYTau8uD0Clxc";

// Always expose a safe global so offline/demo pages never throw ReferenceError.
window.sb = null;
var sb = null;

if (SUPABASE_URL && SUPABASE_URL !== 'YOUR_SUPABASE_URL' && !SUPABASE_URL.includes('YOUR_')
    && window.supabase && SUPABASE_ANON_KEY && !SUPABASE_ANON_KEY.includes('YOUR_')) {
  window.sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY,
    { auth: { persistSession: true, autoRefreshToken: true } });
  sb = window.sb;
  try { if (window.SCNet && SCNet.attach) SCNet.attach(sb); } catch (_) {}
  console.log('[School Connect] Connected to Supabase at', SUPABASE_URL);
} else {
  console.warn("[School Connect] Supabase not configured. Edit assets/js/config.js with this school's credentials.");
}

console.log('[School Platform] Config loaded — God of Seed Academy');
