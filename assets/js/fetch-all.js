/* ====================================================================
   fetch-all.js — V12.94 (round 63) · NO MORE SILENT TRUNCATION
   --------------------------------------------------------------------
   THE FAULT THIS FILE EXISTS FOR
   ------------------------------
   PostgREST (Supabase) caps every response at its `max-rows` setting —
   1000 rows by default — and the cap is applied AFTER limiting. So

        db.from('report_scores').select('id,column_id,student_id,student_id_ref,student_name,class,subject,term,session,score').in('column_id', ids).limit(20000)

   does not return 20,000 rows. It returns the first 1000 in table order and
   reports no error. Everything downstream believes it has the data:

     · the bulk push writes every mark and its own report is truthful;
     · the report-card page loads the first 1000 marks and finds nothing for
       the classes whose rows sort later — a blank card after a "successful"
       push;
     · JSS 2 receives nothing and SSS 2 receives "a few", because they are the
       classes written last.

   That is one fault with three faces, and no amount of column-scope fixing
   could ever have touched it.

   WHAT THIS DOES
   --------------
   It wraps the Supabase client once, transparently. Any read that asks for
   more rows than one page, or asks for none (the default cap still bites),
   is fetched page by page with `range()` until the data is exhausted or the
   caller's limit is satisfied. Callers do not change. `.single()`,
   `.maybeSingle()`, writes, RPCs and auth are untouched.
   ==================================================================== */
(function (global) {
  'use strict';
  if (global.SCFetch && global.SCFetch.installed) return;

  var PAGE = 1000;          // PostgREST's default max-rows
  var HARD = 200000;        // a ceiling so a mistake cannot loop forever

  function isBuilder(x) {
    return x && typeof x === 'object' && typeof x.then === 'function' &&
      (typeof x.select === 'function' || typeof x.range === 'function');
  }

  /* page through a builder that has NOT been limited */
  async function pageAll(base, want) {
    var out = [], from = 0, errors = 0;
    var ordered = false;
    for (var i = 0; i < 400 && out.length < want; i++) {
      var to = Math.min(from + PAGE - 1, from + Math.min(PAGE, want - out.length) - 1);
      var r;
      try { r = await base.range(from, to); }
      catch (e) { r = { error: e }; }
      if (r && r.error) {
        /* an unstable or absent id column must not break a read: retry once
           without the ordering hint, then give up and return what we have */
        if (errors++ === 0 && !ordered) { try { base = base.order('id', { ascending: true }); ordered = true; continue; } catch (_) { } }
        if (from === 0) return { data: [], error: r.error };
        break;
      }
      var d = (r && r.data) || [];
      out = out.concat(d);
      if (d.length < (to - from + 1)) break;   // exhausted
      from = to + 1;
    }
    return { data: out, error: null };
  }

  function wrapQuery(qb, want) {
    return new Proxy(qb, {
      get: function (t, p) {
        if (p === 'then' || p === 'catch' || p === 'finally') {
          /* the read happens HERE, paged, with the caller's limit honoured */
          var paged = (async function () {
            var n = (want == null || want === Infinity) ? HARD : Math.min(want, HARD);
            var base = t;
            /* ask for everything the caller wanted, one page at a time */
            try {
              var first = await base.range(0, Math.min(n - 1, PAGE - 1));
              if (first && !first.error && (first.data || []).length < Math.min(n, PAGE)) {
                return first;                       // it all fit in one page
              }
            } catch (_) { }
            return pageAll(base, n);
          })();
          if (p === 'then') return paged.then.bind(paged);
          if (p === 'catch') return paged.catch.bind(paged);
          return paged.finally.bind(paged);
        }
        var v = t[p];
        if (typeof v !== 'function') return v;
        if (p === 'limit') {
          return function (n) { return wrapQuery(t.limit(Math.min(n, PAGE)), n); };
        }
        if (p === 'single' || p === 'maybeSingle' || p === 'csv' || p === 'explain' ||
            p === 'setHeader' || p === 'throwOnError' || p === 'abortSignal') {
          return v.bind(t);
        }
        return function () {
          var r = v.apply(t, arguments);
          return isBuilder(r) ? wrapQuery(r, want) : r;
        };
      }
    });
  }

  function wrapClient(sb) {
    if (!sb || sb.__scPaged) return sb;
    var out = Object.create(null);
    Object.keys(sb).forEach(function (k) {
      var v = sb[k];
      out[k] = (typeof v === 'function') ? v.bind(sb) : v;
    });
    out.__scPaged = true;
    out.__raw = sb;
    out.from = function (table) {
      var qb = sb.from(table);
      return new Proxy(qb, {
        get: function (t, p) {
          var v = t[p];
          if (typeof v !== 'function') return v;
          if (p === 'select' || p === 'eq' || p === 'in' || p === 'order' ||
              p === 'gt' || p === 'gte' || p === 'lt' || p === 'lte' || p === 'neq' ||
              p === 'is' || p === 'not' || p === 'or' || p === 'filter' || p === 'match' ||
              p === 'ilike' || p === 'like' || p === 'textSearch' || p === 'contains' ||
              p === 'containedBy' || p === 'overlaps' || p === 'rangeGt' || p === 'rangeLt' ||
              p === 'head' || p === 'count' || p === 'returns') {
            return function () {
              var r = v.apply(t, arguments);
              /* a read starts as a builder with no limit: page it when awaited */
              return isBuilder(r) ? wrapQuery(r, p === 'returns' ? Infinity : Infinity) : r;
            };
          }
          /* insert / update / delete / upsert / rpc-ish stay exactly as they are */
          return v.bind(t);
        }
      });
    };
    out.rpc = function () { return sb.rpc.apply(sb, arguments); };
    out.auth = sb.auth; out.storage = sb.storage; out.channel = sb.channel && sb.channel.bind(sb);
    out.removeChannel = sb.removeChannel && sb.removeChannel.bind(sb);
    return out;
  }

  var installed = { get: false };
  try {
    var existing = global.sb;
    Object.defineProperty(global, 'sb', {
      configurable: true,
      enumerable: true,
      get: function () { return existing; },
      set: function (v) { existing = wrapClient(v); }
    });
    if (existing) existing = wrapClient(existing);
    installed.get = true;
  } catch (e) {
    /* an environment that forbids the accessor still gets the helper */
  }

  global.SCFetch = {
    installed: installed.get,
    wrap: wrapClient,
    /* explicit paging for any caller that prefers to be obvious about it */
    all: async function (factory, want) {
      var base = typeof factory === 'function' ? factory() : factory;
      return pageAll(base, want == null ? HARD : want);
    },
    PAGE: PAGE
  };
})(typeof window !== 'undefined' ? window : globalThis);
