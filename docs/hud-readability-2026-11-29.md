# HUD-001: resource readability and selection panel covering the map

Status: owner-requested online UI test build. After being informed that visual acceptance and full gates were incomplete, the owner explicitly requested publishing the online version for their own testing on 2026-11-29. This is not a full-gate PASS or a store-ready release. Keep GitHub main unchanged pending complete acceptance; preserve the existing Site URL/audience.

Latest validation: all four Worker replay checksum/frame tests passed. The browser smoke then failed waiting 30 seconds for Worker startup; a separate unmodified rerun timed out at `page.goto` before any game assertion. Full `check-all` did not pass, and full release-check did not run. These bootstrap failures are recorded, not relabelled PASS. For this owner-tested UI publish, rebuild and check the final artifact; the owner takes over the remaining browser/device acceptance.

## Online test deployment

Published successfully as **Sites version 75**, 2026-11-29 14:15:41 UTC, to the unchanged public URL https://frontier-kingdom-bing-1105.cappedbow.chatgpt.site . UI candidate: `8b49d5cd6fac18f6803ec5cdde9b386bb1feed12`; Sites source mirror: `90ed018952684eebbf2abd9f933be8a4921938b9`. GitHub main was not merged or pushed; the candidate is backed up on `codex/hud-selection-readability`.

The final Sites build, `check-artifact.cjs`, and generated core-bundle consistency checks passed. Packaging was retried in an ASCII temporary directory after Windows tar rejected a Chinese staging path; source and build output were unchanged. Saved archive SHA-256: `0c06f6ff70d2b85ca6889e98432e3775a915fd31b1849f57eb8a2526aa8d04b0`.

Post-deployment HTTP verification: all three changed UI files returned 200 and matched the deployed build byte-for-byte. `screen-fit.css` SHA-256 `66298e849e9d15e27e881eb7f1f0b1488447d7eacd7831aa767a5f1db96f86e6`; `campaign.css` `ea54b51cef73a044b1fe6c79df698d05a8373fb76fa46db625b33e7342696226`; `unit-intel.js` `b0cb91056171e5e0af3f904ce2a37e3f90d4388f7b52652d71b701959969aee9`. `/api/health` returned 200 with `ok:true`; `/consistency.html` returned 200. Remaining visual/device checks and the incomplete full gates below still apply.

## Player report

The supplied iPad photograph shows a detached combat-stat strip above the footer, an underused middle area beside the selected name, and hard-to-read resources. This also affects the limited battlefield space on phones. The photograph alone does not establish who introduced the issue or whether all apparent blur comes from the page.

## Source findings and change

- `campaign.css` explicitly fixed `#unit-intel` above the footer on phones and whenever commands were collapsed, and moved the minimap/tools up by its measured height. Removed those floating-panel rules.
- `git blame 6019b3b -L 35,43 -- public/campaign.css` attributes those rules to commit `13a32b31`, author metadata `Claude`, dated 2026-11-11. They already exist on the accepted main; this evidence does not attribute the issue to the recent Antigravity/P5 edits.
- `screen-fit.css`, the last production stylesheet, now keeps stats and counters in the selection section. Collapsed landscape/tablet uses the space beside the name; portrait places stats below the name and above the three existing shortcuts. Long contents scroll inside the footer; the detail dialog remains available.
- Removed the now-unused `--ui-h` ResizeObserver. `--hud-bottom` remains measured by the existing footer observer. Selection no longer adds a second floating band over the battlefield.
- Target card previously started at 22 px, within the 62 px desktop header. It now starts below the header. Resource numbers use high-contrast tabular system-font text on a solid background. This is a source-level overlap correction, not proof that every blur visible in the photograph has been explained.
- Scope is DOM/CSS only; no simulation, commands, saves, network or game balance changed. No assets, SDKs, collection or new store-compliance dependencies introduced.

CSS dimensions (implementation choices, **not measured device results**): collapsed unit footer 100 px in landscape/tablet/desktop; portrait height follows content with a cap of min(220 px, 38dvh); short-landscape expanded unit footer 164 px. Mixed selections retain their type chips and focus control. Existing army/fleet/idle-worker shortcuts retain their 88 px minimum widths. These layouts require visual acceptance before release.

## Validation

- `git diff --check`: passed before final documentation.
- `node --check public/unit-intel.js`: completed successfully in the first validation command; repeat with final source pending.
- Initial `npm run build`: failed because this separate worktree lacks `esbuild`. Retry with `NODE_PATH` pointing to the existing `frontier-android-playtest/node_modules`: PASS (esbuild 0.28.2, Worker and public game assets generated). No changes made to that dependency directory.
- `node check-unit-intel.cjs`: PASS 7 checks (values, counters, read-only data and both languages; not layout geometry).
- `node check-resource-layout.cjs`: PASS 5 checks (resource map distribution, not HUD geometry).
- `node check-locales.cjs`: PASS 5 checks.
- Both changed CSS files parse with esbuild 0.28.2, zero warnings.
- `node check-browser-syntax.cjs`: PASS syntax for 118 browser JavaScript files.
- Supported IAB preview initially timed out. On 2026-11-29 the 18869 tab eventually loaded: sandbox game started, army shortcut selected four units (two kinds). Screenshot and read-only DOM probe at **actual 602x883** showed stats/groups inside the footer (`position:static`), all three shortcuts **188x44 px**, and visible high-contrast resources. The first collapsed footer was 176 px tall with unnecessary empty space; commit `9ccedd7` changed portrait height to content-driven sizing. That last sizing change is not visually verified.
- A requested 1180x820 override affected the existing live-site tab, not the background local tab. This was detected by reading actual dimensions on both pages; the override was reset. **Do not count this as an iPad test.** No live game state was changed.
- Browser automation subsequently failed with repeated `service_info` timeouts, including after a runtime reset. Further visual QA stopped. The observed screenshot was displayed by the tool but was not saved as a durable file.
- Automatic approval rejected binding an unrelated Chrome window because it contained Gmail; no mail was read and that path was stopped.
- Phone 360x780 / 393x852 / 852x393, iPad 1180x820, desktop 1280x720: Chinese/English, expanded/collapsed, single/mixed/worker/fleet selections, shortcuts, detail dialog, minimap interaction and safe areas all **unverified**.
- No frame-time or real-device performance measurement obtained. No per-frame instrumentation added; the change removes one UI ResizeObserver. This does not establish a measured performance improvement.
- Fast release-gate found no passing report for identical UI code. Full ordered validation started; Windows CRLF checkout first triggered the exact core-bundle check, then rebuilding the core bundles fixed it. On rerun, browser syntax, core bundle, all four standard recordings and deterministic re-recording passed. Full `check-all` is still running; artifact and full release-check have not yet run. No merge, push or deployment performed.

Working copy: `frontier-p5-review`, branch `codex/hud-selection-readability`, based on `github/main` 6019b3b. Fetch initially failed (DNS), then succeeded during the publish attempt and confirmed main remains 6019b3b. The dirty P5 review worktree and original Android/P5 branch were left untouched. Original public Site remains version 74; the Sites source mirror was opened at 06600f02 and only the three UI files plus this report were prepared, without push or deployment.
