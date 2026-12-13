/* ============================================================================
   subject-scope.js — WHO STUDIES WHAT (V12.94 round 61)

   THE FAULTS THIS FILE EXISTS FOR
   1. A JSS 1 broadsheet printed students from other classes. Every column the
      admin designs is school-wide now, so report_scores fetched *by column* drags
      in the rows of every class. A mark is only this class's business if the
      LEARNER is in this class. `gateToRoster()` is that rule.
   2. Junior classes were shown senior subjects and vice versa, and an SSS student
      was shown subjects from departments he does not read. The Subjects page already
      records `level` and `department`; nothing used them.
   3. A learner who should sit a subject but missed the paper vanished from the
      sheet entirely, instead of appearing with no mark.

   THE MODEL (Nigerian senior secondary practice, and the same shape everywhere):
      · Junior (JSS) classes take the JUNIOR subjects.
      · Senior (SSS) classes take the SENIOR GENERAL subjects plus the subjects of
        their own DEPARTMENT (Science / Arts / Commercial).
      · `levels`/`departments` left blank on the Subjects page mean "everyone", so an
        install that never filled them behaves exactly as before.

   Pure functions, no DOM, no network — proven in tools/verification/t99.
   ========================================================================== */
(function (root) {
  'use strict';
  var norm = function (s) { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); };
  var key = function (s) { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, ''); };

  /* JSS / SSS / (blank when the class name says neither) */
  function levelOf(className) {
    var c = norm(className);
    if (/(^|\s)(jss|js|junior|basic\s*[1-9]?)(\s|$)/.test(c)) return 'JSS';
    if (/(^|\s)(sss|ss|senior|high)(\s|$)/.test(c)) return 'SSS';
    return '';
  }
  function levelOfSubject(level) {
    var l = norm(level);
    if (!l) return '';
    if (/(jss|junior|basic)/.test(l)) return 'JSS';
    if (/(sss|senior|high)/.test(l)) return 'SSS';
    return '';
  }
  var GENERAL = ['', 'general', 'all', 'common', 'core', 'none'];

  /* What ONE learner offers. */
  function offerings(subjects, ctx) {
    ctx = ctx || {};
    var lvl = levelOf(ctx.className || ctx.class);
    var dept = norm(ctx.department);
    var out = [];
    (subjects || []).forEach(function (s) {
      var name = String((s && s.name) || '').trim();
      if (!name) return;
      var sl = levelOfSubject(s && s.level);
      if (lvl && sl && sl !== lvl) return;                       /* wrong level */
      var sd = norm(s && s.department);
      var general = GENERAL.indexOf(sd) !== -1;
      if (!general && lvl === 'SSS') {
        if (!dept || sd !== dept) return;                         /* another department */
      }
      if (!general && lvl === 'JSS') return;                      /* junior: department is irrelevant */
      out.push(name);
    });
    return out;
  }

  /* What the CLASS as a whole can be shown: general + every department present. */
  function forClass(subjects, ctx, departments) {
    ctx = ctx || {};
    var lvl = levelOf(ctx.className || ctx.class);
    var depts = (departments || []).filter(Boolean);
    if (!depts.length) depts = [''];
    var seen = {}, out = [];
    depts.forEach(function (d) {
      offerings(subjects, { className: cx(), department: d }).forEach(function (n) {
        var k = key(n);
        if (!seen[k]) { seen[k] = 1; out.push(n); }
      });
    });
    function cx() { return ctx.className || ctx.class; }
    return out.sort();
  }

  function offered(name, list) {
    if (!list || !list.length) return true;                       /* unknown = allow */
    var k = key(name);
    return list.some(function (x) { return key(x) === k; });
  }

  /* THE CLASS GATE — a row belongs to this sheet only if its learner does. */
  function gateToRoster(rows, roster, ctx) {
    ctx = ctx || {};
    var ids = {}, refs = {}, names = {};
    (roster || []).forEach(function (s) {
      if (s.id) ids[String(s.id)] = 1;
      var r = norm(s.admission_no); if (r) refs[r] = 1;
      var n = norm(s.full_name); if (n) names[n] = 1;
    });
    var empty = !(Object.keys(ids).length || Object.keys(refs).length || Object.keys(names).length);
    if (empty) return (rows || []).slice();                       /* no roster = cannot judge */
    return (rows || []).filter(function (r) {
      if (r.student_id && ids[String(r.student_id)]) return true;
      var ref = norm(r.student_id_ref || r.admission_no); if (ref && refs[ref]) return true;
      var nm = norm(r.student_name || r.full_name); if (nm && names[nm]) return true;
      return false;
    });
  }

  /* Columns the system created for itself: machine names like
     "assignment.BSVRWT(5)" or "CBT/Online Exam.7USMVG(10)". The school asked that
     these be found and removed, keeping only what an admin designed. */
  function machineMade(col) {
    if (!col) return false;
    var name = String(col.name || '');
    if (/\.[A-Za-z0-9]{4,}\s*\(\s*\d+(\.\d+)?\s*\)\s*$/.test(name)) return true;  /* X.CODE(10) */
    if (/\b(code|auto)\b/i.test(String(col.source || '')) && /\(\s*\d+\s*\)/.test(name)) return true;
    return false;
  }
  function purgePlan(columns, opts) {
    opts = opts || {};
    var keepAdmins = opts.keepAdminNames || [];
    var victims = (columns || []).filter(function (c) {
      if (!machineMade(c)) return false;
      return !keepAdmins.some(function (n) { return norm(n) === norm(c.name); });
    });
    return {
      delete: victims,
      count: victims.length,
      headings: victims.map(function (c) { return c.name; })
    };
  }

  var api = { levelOf: levelOf, levelOfSubject: levelOfSubject, offerings: offerings, forClass: forClass,
              offered: offered, gateToRoster: gateToRoster, machineMade: machineMade, purgePlan: purgePlan, norm: norm, key: key };
  root.SCSubjects = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
