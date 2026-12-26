# AUDIT — round 97 · “The dialog is endless, and nothing stays fixed”

Twenty-nine items, and behind most of them one sentence: *“the progress report dialog
box seems endless.”* That sentence is not twenty different bugs. It is one bug with twenty
faces, plus three separate faults that could be fixed outright.

---

## 1. Why every long button looked frozen at once

Every long operation on the report-card page — merge the pairs, tidy the template, the
publish gate, whole-school readiness, audit the sheets, recover the marks, print readiness,
where the marks are — is a **chain of database requests** wrapped in a progress dialog.

Nothing in the app ever put a deadline on a request. On a school connection, a request is
not slow and it is not refused: the carrier drops it silently, the promise stays pending, and
**no code of ours ever runs again.** The clock ticked, the bar sat still, and the only way
out was to close the tab. That is what “endless” means, and it explains why pressing a
different button produced the same symptom.

Three things were true at once:

| | Before | Now |
|---|---|---|
| a request that never answers | waited for ever | cut off — 30 s online, 12 s offline, reported as `SCTimeout` |
| a repair run | 180 s **per pass**, up to 7 passes, plus two full diagnoses = 15+ minutes | 45 s per pass, **150 s for the whole run**, and what it cannot reach is *named* |
| the first read, before any stage line | unbounded — the dialog sat on nothing at all | budgeted; if the school cannot be read, the run **says so and stops** |

### 1a. One deadline for every request (`assets/js/net-resilience.js`)

`installFetchGuard()` wraps `window.fetch` once per page. It never overrides a caller's own
signal, it lowers the deadline to 12 s when the browser reports itself offline (that is a lost
connection, not a slow database), and it converts an abort into a normal rejection named
`SCTimeout` so the stage that was waiting can say *“the database did not answer within 30 s”*
instead of spinning. A deployment on a genuinely slow link can raise it with
`window.SC_FETCH_TIMEOUT_MS`.

### 1b. A repair run that always finishes (`assets/js/repair-console.js`)

* **45 s per pass.** A pass that needs longer is a pass that will be re-run anyway — every
  pass is idempotent by contract.
* **150 s for the whole run**, diagnosis included. Passes the budget cannot reach are
  reported, by name, as *“not attempted — the run reached its 150s budget; press again to
  continue from here.”*
* **The first read is budgeted too.** If `diagnose()` cannot read the columns and marks, the
  run returns at once with one honest fault — *“The database could not be read: … nothing was
  changed”* — instead of a dialog with no stage line in it.
* **The closing proof is budgeted as well.** If the repairs ran but the second count cannot
  be read, the report says exactly that, and the passes already done will report “nothing to
  change” on the next press.
* **Both budgets are adjustable** (`SCFix.budgets(passMs, runMs)`, or
  `window.SC_FIX_PASS_BUDGET_MS`) for a school that knows its own network.

Also fixed while in there: the per-pass allowance was computed as
`Math.max(5000, Math.min(pass, remaining))`, which handed a **5 s floor to every pass** and
would have quietly rebuilt the fifteen-minute dialog. It is now
`Math.min(pass, Math.max(2000, remaining))`.

### 1c. The dialog itself

The step **in hand** now carries its own clock — *“waiting on the database · 32s”* — refreshed
four times a second, next to the run clock. A 45 s pass therefore reads as a working step, not
as a frozen first line.

---

## 2. The school's own name on its own front door (item 23)

The GoSA login card said **“School Connect Demo School”** and the install banner said
**“Install School Connect”**.

The cause: the name lived in the **page** as literal text, and `config.js` — the only file
that actually knows whose site this is — was never asked. Any hand-assembled deployment
(a page copied over an older tree, a rebranded build mixed with an un-rebranded one) shows
the wrong school, which is exactly what the GoSA deployment is doing.

New `assets/js/brand.js` (loaded right after `config.js` on **119 pages**) makes the name a
runtime fact: it fills `data-brand="name|short|motto|address|phone|email"`, the login card
(`#school-name`), the logo's alt text, `<title>`, the `og:`/`twitter:` metadata, and the
install banner — from `window.SCHOOL`. With no school config it changes **nothing**, so the
product pages keep their own branding and a broken config cannot rename a site.

`login.html`'s heading is now `<h1 id="school-name" data-brand="name">School Connect</h1>`,
and the two install-banner writers no longer hard-code the vendor name.

*Proved by* `t149`: on a page whose HTML says “School Connect Demo School”, with a GoSA
config, the card, the tab and the banner all end up saying **God of Seed Academy** /
**Install GoSA** — and on a page with no school config, nothing is touched.

---

## 3. Item 17 — the two attendance columns, answered

> *“What is the difference between ‘The class's own Attendance column (recommended)’ and
> ‘Attendance · max 5 · whole school’? Will they duplicate?”*

Both attendance panels now carry the same explanation, built from the headings that actually
exist in the school:

* **the card prints ONE attendance figure per subject — never two;**
* **the class's own column** is the heading the class already has — the push writes into it
  and creates nothing;
* **a school-wide column** is one heading every class writes into; each class's marks stay
  their own rows, so no learner is counted twice and no class overwrites another;
* **neither choice adds a second attendance heading** — if a duplicate exists, 🧽 Tidy the
  template and the 🧹 repair merge it, and no mark is deleted to do it;
* when the school *does* hold both kinds, the panel says how many of each and asks the admin to
  pick one, so a term is never split across two headings.

---

## 4. The sweep (items 3 and 16): everything, parsed

* **133 pages, 392 inline script blocks** — 0 syntax errors (the four “failures” are JSON-LD
  `application/ld+json` blocks, which are data, not code).
* **72 files in `assets/js`** — 0 syntax errors.
* `brand.js` added to `tools/sync-v5-repos.py`'s runtime list and to the patch, so a branded
  build cannot reference a file it does not carry — the fault this project has now fixed four
  times.

---

## 5. What this round does **not** claim

Being exact matters more than being flattering. These items are **not** closed by the work
above, and the next round has to take them one at a time:

* **12 — generating the card, broadsheet and scoresheet.** These build correctly in the
  harness (`t144`: *📄 report card · 📊 broadsheet · 🗂 scoresheet … every button answered*).
  What the school sees may be the same dropped connection, but I have no proof of that on the
  real database yet, so it stays open.
* **13 — “Show their columns here”** appearing again after a second build: the round-90
  re-filing is in place, but the *reappearance* has not been reproduced against real data.
* **15 / 21 — Build these cards now** re-running into the same faults: needs the real data to
  reproduce the loop.
* **11 — “The repair console is not loaded — reload the page.”** The message is gone from this
  build (`t145` asserts it) and every tool the page needs is in the patch, but the school's
  installation is a **partial copy** (`assets/js/db-setup.js` answered 404 on the live site
  this week), so this can only be closed by deploying the whole archive — see §6.
* **Item 9's “every function”** — enhanced where the endless-dialog cause touched it; the
  remaining per-button niceties are listed in the next round's opening.

---

## 6. What the school should deploy

The live site is a partial copy of the tree: new pages, an old `app.js`, `db-setup.js`
missing, a `config.js` with no keys. Anything short of the whole archive leaves one of those
holes open. `gosaportal-v13.0.zip` (821 files) replaces all of it consistently.

---

## 7. Proof, this round

| Suite | Result |
|---|---|
| `t149` timeouts, budgets and the school's name | **18 / 0** |
| `t144` every button, measured | **24 pressed · 0 threw · 0 silent · 0 never finished · 0 no report** |
| `t146` every mark, every reason | **21 / 0** |
| `t145` stale token & returning band | **20 / 0** |
| `t143` every page opens | **2 / 0** (133 pages) |
| `t140` click every repair | **55 / 0** |
| `t139` round 90 one-column repair | **48 / 0** |
| `t148` connect the database | **24 / 0** |
| `t125` button wiring | **15 / 0** |
| `t122` attendance chosen column | **27 / 0** |

**No database object was touched.** `database/complete-schema.sql` is unchanged from round 86
(md5 `4177099c4f7349ad6246bb171843949e`, 998,564 B).

---

## 8. Round 98 — “the upgrade file contained school connect files, not GoSA's”

Correct, and it was a design fault of mine, not a packaging accident.

**One archive was shared by three deployments.** `mkpatch.py` cut it from
`repos/schoolconnect` — the engineering tree — so the GoSA upgrade carried the generator's
pages: the generator's titles, the generator's words, and no GoSA configuration. A single
archive can only ever be branded for one of the three sites, and it was branded for none of
them properly.

**Now there are three,** and each is cut from its own tree, rebuilt from source at the moment
the patch is made (the same pipeline that builds the ZIPs, so a branded patch cannot be a
generator patch with a different filename):

| Archive | Files | Branding proved inside it |
|---|---|---|
| `UPGRADE-gosaportal-v13.5-patch.zip` | 290 | `login.html` title and body say **God of Seed Academy**; it carries `assets/js/config.js` with `https://auptmhagbksebetbxknv.supabase.co` and the public anon key |
| `UPGRADE-schoolconnect-v13.5-patch.zip` | 289 | the product tree; **no** `assets/js/config.js` |
| `UPGRADE-schoolconnectdemo-v13.5-patch.zip` | 289 | `login.html` says **School Connect Demonstration College** |

### Two rules that came out of it, now enforced in code

1. **A patch carries `assets/js/config.js` only when that deployment's own copy already holds a
   real project URL and anon key** — and never otherwise. Overwriting a client's config with
   the generator's copy is exactly the fault round 94 exists to repair.
2. **A patch carries only files that deployment has.** `tools/`, and any page only the
   generator ships, stay in the generator's patch; the branded patches do not inherit them.

Both rules are applied twice: once when the list is assembled and again after the closure step
(which pulls in every file a shipped page *names* — including `config.js`, because every page
names it). Forgetting the second pass is what shipped the generator's config the first time.

Each archive is proved against **its own** base ZIP before publication:

```
proof: applied over gosaportal-v13.0.zip          — every reference resolves
proof: applied over schoolconnect-v13.0.zip       — every reference resolves
proof: applied over schoolconnectdemo-v13.0.zip   — every reference resolves
```

The three full ZIPs were re-checked the same way: every one contains `assets/js/brand.js`, the
fetch deadline in `net-resilience.js`, the repair budgets in `repair-console.js` and the
attendance explanation — each with its own name on the login page.
