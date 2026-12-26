# AUDIT — V14.4, round 90

**"The workspace is saying updating and this will prevent us from downloading the relevant
file." — answered with numbers, not with a promise.**

The pane does not carry a workspace because something is *stuck*. It carries it because it
uploads everything it can see, every turn. It was uploading **38.8 MB after every reply**, so
the download buttons sat dead under "Updating…" until it finished — and on a school
connection it did not finish.

This round removes **11.3 MB (29%) of that upload without removing one deliverable**, proves
the removal is reversible byte-for-byte, and leaves the tree at a size the pane can hand over.

---

## 1. The measurement (before)

Read from the platform's own bookkeeping, `/tmp/arena-workspace/changes.json`:

| | |
|---|---|
| files the pane uploads | **960** |
| bytes the pane uploads | **40,643,536** (38.8 MB) |
| `omittedPaths` | `[]` — nothing stuck, nothing refused |
| `deletionPaths` | `[]` — nothing waiting to be deleted |
| every `mtimeNs` | matches a real file on disk |

So there was no stuck file to hunt, no lock, no omitted path. `tidy.py` said LIGHT. The pane
was simply being asked for 38.8 MB. Of that:

| what | size | needed every turn? |
|---|---|---|
| `repos/schoolconnect/assets/templates/pages/` — 66 copies of pages that also sit in the root | **4.53 MB** | no — the build copies them |
| `work/sysroot/` — unpacked Chromium shared libraries | **9.7 MB** on disk, **3.08 MB** packed | no — only a browser suite needs it |
| the three deployment ZIPs (`.cache/builds`, served by the door) | 8.7 MB | **not in the paned tree at all** |
| the product itself — 815 files of pages, JS, SQL | ~23 MB | **yes, all of it** |

The last row is the part that must never be cut: it is what the school reads and downloads.

---

## 2. The change

**`work/templates.py` — `status | restore | drop`.** The 66 files under
`assets/templates/pages/` are byte-identical copies of pages in the root; the builders copy
them in when they need them. `drop` records a manifest (`work/templates-manifest.json`) and
removes **only files whose bytes equal their root page**. A template that has drifted is
**kept** — dropping can never lose content, it can only lose a duplicate. The 9 templates that
are their own file (no root page: `cbt-engine.js`, `ecosystem-products.html`,
`hmg_digital_products.html`, `school_fees.html`, `school_products.html`,
`status_manager.html`, `index.html`, `login.html`, `sw.js` — 0.28 MB) are never touched.

**`work/sysroot.py` — `status | restore | pack | drop`.** The unpacked Chromium libraries
(9.7 MB) live as `work/sysroot.tgz` (**3,078,319 B**), and `work/chromium-env.sh` unpacks them
at the moment a browser suite is about to run, before it builds `LD_LIBRARY_PATH`. Nothing else
reads that directory.

**Both are restored by the gate before it runs and dropped when it ends**, next to the branded
mirrors that already worked that way:

- `work/run-all-tests.sh` — `templates.py restore` + `sysroot.py restore` at the prologue,
  `templates.py drop` + `sysroot.py drop` in the exit cleanup (and `export SC_KEEP_TEMPLATES=1`
  for the run).
- `work/mkzips.py` — restores before zipping, drops at the end, **but only outside a gate run**
  (`SC_KEEP_TEMPLATES`).
- `work/mkpatch.py` — restores before it builds the 47-file patch.
- `tools/verification/t123` — see §3; it builds three times and now puts the tree back the way
  it found it.

---

## 3. What this cost the first two attempts, and the fix

Honest record — the gate caught it every time, which is the point of the gate.

| attempt | what the gate said | why |
|---|---|---|
| gate #66 | 4 suites FAIL | `t123` builds the three deployments **three times inside its own run**. `mkzips` dropped the page templates at the end of the first build, so `t137`, `t85` and `audit-v5.py` (all of which read `assets/templates/pages/…`) died on `ENOENT` a minute later. |
| gate #67 | same 4 suites FAIL | fixed in `mkzips` (`SC_KEEP_TEMPLATES`) — but `t123` still dropped them at its own exit, because it tested the *wrong path*: it asked whether `/home/user/assets/templates/pages/report-cards.html` existed while the workspace root is `/home/user`. It always "found them absent" and tidied up after itself. |
| gate #68 | **ALL SUITES PASS** | `t123` now checks `/home/user/repos/schoolconnect/...`, keeps the templates during its builds, and drops them at the end **only if it had to restore them**. Its 40 MB weight guard also learned to measure the tree **as it is handed over**: it counts out the 66 restorable copies and the unpacked sysroot, and still counts `work/sysroot.tgz` (2.9 MB) and every drifted copy inside the budget. |

**Gate #69 (the final one, run after the documents were edited)
`ALL SUITES PASS` — 181 suites, 0 failed.** Gate #68 was the same green on the code alone. `t123 — WORKSPACE WEIGHT OK, 43
passed, 0 failed`, with the synced tree measured at **32.0 MB** mid-run (templates and sysroot
present, mirrors dropped) and **27.5 MB** as handed over.

---

## 4. The proof that nothing was lost

1. **Byte-exact restore.** `work/templates.py restore` reproduced all 66 files;
   `assets/templates/pages/report-cards.html` came back as md5 `59571cad7270ef96…` — the same
   md5 as the copy already sealed inside `schoolconnect-v13.0.zip` (`59571cad7270ef96…`).
2. **The gate ran from the lightweight state.** Gate #68 started with the templates dropped
   and the sysroot packed, restored what it needed, and still passed all 181 suites — so the
   restore path is exercised on every future run, not just once.
3. **The deliverables are whole and the door serves them.** The builds were re-cut with the
   round-90 test change inside them (md5 verified *inside* the ZIP:
   `tools/verification/t123-…mjs` = `30366c02ee07f7b9…` on disk and in the archive), and
   `http://localhost:8787/md5` serves the new hashes:

| build | bytes | files | md5 |
|---|---|---|---|
| `schoolconnect-v13.0.zip` | 8,706,874 | 815 | `4c4c7903555eedc1eea2c10180841557` |
| `gosaportal-v13.0.zip` | 8,631,841 | 808 | `1d7df21f06cd77ea9bc1ea18bbe8629c` |
| `schoolconnectdemo-v13.0.zip` | 8,631,936 | 808 | `1f7d7b723e0bd214cfd082cc02fd23ee` |
| `UPGRADE-v13.5-patch.zip` | 1,098,443 | 47 | `31fe38b543cb4ee7772e7ace36335948` |

   `CHECKSUMS.md` and `DOWNLOAD-NOW.md` carry exactly these figures.

4. **Nothing in the product changed.** Every page, script and SQL file is byte-identical to
   round 89; the only shipped file that moved is the test that measures the workspace
   (`t123`). Schema unchanged: 998,564 B, md5 `4177099c4f7349ad6246bb171843949e`.

---

## 5. The result (after)

| | before | after |
|---|---|---|
| files the pane uploads | 960 | **838** |
| bytes the pane uploads | 40,643,536 (38.8 MB) | **≈ 28.8 M** (27.5 MB after the drops) |
| on disk under `/home/user` | 64 MB | **52 MB** |
| the three builds | in `.cache/builds`, served by the door | unchanged in place, served by the door |
| the patch | in the workspace | still in the workspace — the pane shows it, as before |
| what the school downloads | the builds + the patch | **the same files, same door, same checksums** |

Rule for every turn from now on: the turn must **end light** — `work/templates.py drop` and
`work/sysroot.py drop` are part of handing over, exactly like `work/mirrors.py drop`. The gate
does it by itself; a turn that runs a browser suite by hand does it before it replies.

If the pane ever shows "Updating…" again, the number to read is not a guess: `/md5` on the
door says what the builds are, and `python3 work/tidy.py --check` says what the pane is being
asked to carry.
