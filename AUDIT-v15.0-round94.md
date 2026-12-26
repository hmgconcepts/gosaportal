# AUDIT — round 94 · “I cannot log in to GoSA Portal”

The screenshot: `gosaportal.vercel.app/login.html`, an alert box, and one sentence.

> **Database not configured. Please edit `assets/js/config.js` with your Supabase URL and
> anon key.**

The email and password were typed, the button was pressed, and the page answered with a
file name. That is the whole bug: **the school was told to edit a file on a web server it
does not have.** No URL, no key, no editor, no way in.

---

## 1. Why it happened — and it is not the school’s fault

`assets/js/config.js` in this repository is the **builder’s** configuration. It carries the
generator’s version number and deliberately has **no** `SUPABASE_URL` / `SUPABASE_ANON_KEY`
globals — a client’s values belong to that client, and the synchroniser that produces a
school’s own tree is written to **preserve** whatever `config.js` the school already has.

So the file a deployed school runs is only as good as the last `config.js` that was zipped.

The previous GoSA build shipped placeholders. On such a site `window.sb` is `null` at boot,
and `App.handleSignIn` did this:

```js
if (!window.sb) { alert('Database not configured. Please edit assets/js/config.js …'); return; }
```

Nothing was saved, nothing was retried, and the person on the phone had no action to take.
Worse, the message appeared **after** the password was typed, as a modal on a phone — twice
unreadable in the same sitting.

**Confirmed against the live site** (`curl https://gosaportal.vercel.app/assets/js/config.js`,
the morning of this round): the deployed file is 1,435 bytes and begins

```
// School Connect — Builder Tool Config (THIS REPO / generator)
const BUILDER_VERSION = '8.0.0';
```

There is no `SUPABASE_URL` and no `SUPABASE_ANON_KEY` in it at all. The deployment is not
carrying a *wrong* key; it is carrying **the builder's own file**. That is why nothing could
log in, and why no amount of retyping the password could ever have worked.

**Two faults, both fixed:**

| Fault | Fix |
|---|---|
| the alert names a file, not an action | the page now asks for the two values **in the browser** and tests them |
| a branded build inherits the *previous* build’s `config.js` | `work/mkzips.py` now writes each brand its own project URL and public anon key on **every** build |

---

## 2. The GoSA build now carries its own database

`work/mk-mirror-config.py` has held the authoritative values for the school’s project
(`auptmhagbksebetbxknv`) since round 40, but it was a script somebody had to remember to run.
It is now a step inside `mkzips.py`, immediately after the synchroniser and before the zip is
written. The shipped `gosaportal-v13.0.zip` therefore contains:

```
const SUPABASE_URL = "https://auptmhagbksebetbxknv.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9…"   // public anon key
```

Read straight out of the archive after the build, not out of the source tree. The anon key is
public by design (it is in the HTML of every Supabase app); the **service-role key is refused
by name** — see §4.

Checked live from this machine, with that key, at the moment of this round:

* `…/auth/v1/health` → **200** — the project is up and the key is accepted.
* `…/rest/v1/school_settings` → `42501 permission denied for function is_school_leader`.

That second line is **by design and is not a fault**: `complete-schema.sql` deliberately
`revoke execute … from anon` and `grant … to authenticated` (line 2944-2945), so an
anonymous browser cannot read school data. It is recorded here so nobody “fixes” it later
by widening a grant. **No database object was touched this round** — schema md5
`4177099c4f7349ad6246bb171843949e`, 998,564 B.

---

## 3. The fix: the site can be connected from the browser

New file `assets/js/db-setup.js` (16.3 KB, `window.SCDB`), loaded by **119 of the 133 root
pages** immediately after `assets/js/config.js`. It has no dependency on the admin bundle, so
a public page can use it on its own.

* **Before a password is typed** the sign-in form shows a banner: *this site is not
  connected to its database yet — one step, and it takes a minute.* Not an alert, not after
  the fact.
* **The button asks for two things and tests them** against the project before keeping
  anything: `state()` / `apply()` / `test(url, key)`.
* **Every refusal is in words the school can act on** — no HTTP codes:

| What happened | What the page says |
|---|---|
| 401 / 403 | the anon key does not belong to that project — copy it again from Settings → API |
| 404 | there is no project at that address — check the URL |
| 5xx | the project exists but is paused — open it in the dashboard and unpause it |
| 12 s timeout | the address did not answer — check the spelling or the network |
| `service_role` in the key | **refused by name**: that key must never reach a browser |
| placeholder left in place | named as a placeholder, not as a failure |

* **A good pair is saved and the blocked sign-in runs itself.** `SCDB.need(action, after)`
  hands the action back to `App.handleSignIn`, which retries the same submit — the school
  does not retype the password.
* **Nothing is saved on a refusal.** The pair lives in `localStorage['sc-db-config']`, so no
  redeploy is needed; a correctly configured site builds its client from `config.js` and
  never sees the banner.

`app.js` was changed in two places only: `handleSignIn` and `handleSignUp` now route the
db-less path through `SCDB.need(...)`. The old alert survives one case — `db-setup.js` itself
missing from the installation — because a page that cannot load its helper must still say
something.

---

## 4. What proves it

`tools/verification/t148-connect-the-database.mjs` — **24 passed, 0 failed** — with a fake
`fetch` so the whole conversation can be held against a known project:

* no native dialog on load, and none on submit (a real `alert` is treated as a failure);
* the panel opens titled **🔌 Connect this site to its database**;
* malformed URL, wrong anon key, unreachable host and a `service_role` key are each refused
  **in words**, and **nothing is saved**;
* a good pair is saved, the client is built, and the sign-in that was blocked runs again;
* the banner is gone on the next load; a configured site never shows it;
* 0 page errors throughout.

The seeds of that suite were driven end-to-end on the real page, and the previous
deployment’s exact state (placeholder config, `window.sb === null`) is one of its cases.

### Regressions, all green after the change

| Suite | Result |
|---|---|
| `t148` connect the database | **24 / 0** |
| `t147` every page, every safe button | **2 / 0** |
| `t146` every mark, every reason | **21 / 0** |
| `t145` stale token & returning band | **20 / 0** |
| `t144` press every report-card button | **24 pressed · 0 threw · 0 silent · 0 never finished** |
| `t143` the 133 pages | **2 / 0** |
| `t141` the three sheets | **25 / 0** |
| `t140` click every repair | **55 / 0** |
| `t139` round 90 | **48 / 0** |
| `t137` round 88 UI / backup | **53 / 0** |
| `t136` one template, every mark | **37 / 0** |
| `t128` print readiness | **60 / 0** |
| `t125` button wiring | **15 / 0** |
| `t122` attendance column | **27 / 0** |
| `t121` sheets and audits | **32 / 0** |
| `t113` role probe | **41 / 0** |
| `t80` results processing | **41 / 0** |

---

## 5. What to do on the phone, in order

1. **Best:** download **`gosaportal-v13.0.zip`** from this round and redeploy it. Its
   `config.js` already carries the school’s project — sign-in works with no extra step.
2. **If you would rather not redeploy:** open `login.html` from this round’s patch, press
   **🔌 Connect this site to its database**, paste the project URL and the **anon public**
   key, press **Test & connect**. The banner disappears and the sign-in you started
   finishes by itself.
3. **Never** paste the `service_role` key into a web page. The panel refuses it and says why.

---

## 6. What was not done, deliberately

* **No schema change.** The `is_school_leader` grants stay as written.
* **No edit to `assets/js/config.js` in this repository.** That file belongs to the builder;
  changing it here would not reach a deployed site and would break the generator.
* **No new alert anywhere.** The only surviving `alert` is the one for a missing helper —
  and it names the patch, not a file to edit.

---

## 7. “It is connected to my GitHub repo” — the follow-up

That answer changes the shape of the fix, and it also exposed a second way the same symptom
can appear. Two things were done.

**a. A drop-in file.** `fix-config/assets/js/config.js` (3,920 B) is the exact file the GoSA
build ships, with the school's project and public anon key. Replacing `assets/js/config.js`
in the repo and pushing is the whole repair; `fix-config/README.md` has the git commands, the
30-second console check, and what each outcome means.

**b. The client is now built when the library *arrives*, not only when it is already there.**
`Generator.generateConfigJS` and `work/mk-mirror-config.py` both used to build the Supabase
client once, at parse time, and only `if (window.supabase)` — so a page whose script order
puts `config.js` before the library (or a slow phone connection) left `window.sb === null`
on a **correctly keyed** site and produced the same “database not configured” dead end. The
init is now `SC__initSupabase()`, retried at `DOMContentLoaded`, at `load` and 1.5 s later,
and exposed as `window.SC__initSupabase()` so the connection panel can re-trigger it.

*Proved:* `config.js` loaded first, the Supabase library injected afterwards in a real
browser — `window.sb` **false → true**, `supabaseUrl` correct, **0 page errors**.

### Re-verified after the change

| Suite | Result |
|---|---|
| `t148` connect the database | **24 / 0** |
| `t143` the 133 pages | **2 / 0** |

`UPGRADE-v13.5-patch.zip` re-cut to **286 files**, md5 `d990d22fdb900b1c460482a8863daeae`;
the three ZIPs re-cut, and their new sizes and MD5s are in `CHECKSUMS.md`.

---

## 8. The screenshot came back — what the live deployment actually contains

The same alert, after the fix was cut. So the deployment was measured instead of argued
with. Four requests against `gosaportal.vercel.app`:

| Request | Answer | Meaning |
|---|---|---|
| `assets/js/config.js` | 200, 1,435 B, **no** `SUPABASE_URL` | the builder's file, as diagnosed |
| `assets/js/db-setup.js` | **404** | the deployed `login.html` already asks for it — the page is half-updated |
| `assets/js/app.js` | 200, 193,454 B, **0** occurrences of `SCDB` | the **pre-round-94** file, i.e. the version that hard-codes this alert |
| `assets/vendor/supabase-js-2.58.0.js` | 200, 136,992 B | the library is present |

The repo is a **partial copy**: new pages, old `app.js`, no `db-setup.js`, no keys. Three
holes, one symptom — and the lesson this project keeps re-learning: a page that names a file
is not fixed until that file is there.

Because the deployment is assembled by hand, the config file was made to survive all three
failures instead of one:

* **keys present** → this is the actual repair; `window.sb` is built and `handleSignIn` no
  longer reaches the alert branch at all;
* **library loaded late** → the client builds on `DOMContentLoaded` / `load` / +1.5 s;
* **library file missing (404)** → `SC__ensureLib()` fetches `assets/vendor/supabase-js-2.58.0.js`,
  then the public jsDelivr copy, and builds the client from that.

*Proved* in a real browser, three page orders, **0 page errors**:

```
PASS  A: library first     sb=https://auptmhagbksebetbxknv.supabase.co
PASS  B: config first      sb=https://auptmhagbksebetbxknv.supabase.co
PASS  C: vendor missing    sb=https://auptmhagbksebetbxknv.supabase.co
```

`fix-config/` carries the two files the repo needs (`assets/js/config.js`,
`assets/js/db-setup.js`) and a README with the console check. The archives were re-cut with
the same config: `gosaportal-v13.0.zip` md5 `4b95839ac58d5bbe5db8b5bc3ee0e0d5`,
`UPGRADE-v13.5-patch.zip` md5 `11fa9b9093900f1f741e3f234a0663ab`,
`t148` **24/0** and `t143` **2/0** re-run afterwards.
