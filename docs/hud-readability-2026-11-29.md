# HUD-001: resource readability and selection panel covering the map

Status: local implementation, visual acceptance and release gates pending. Do not publish yet.

## Player report

The supplied iPad photograph shows a detached combat-stat strip above the footer, an underused middle area beside the selected name, and hard-to-read resources. This also affects the limited battlefield space on phones. The photograph alone does not establish who introduced the issue or whether all apparent blur comes from the page.

## Source findings and change

- `campaign.css` explicitly fixed `#unit-intel` above the footer on phones and whenever commands were collapsed, and moved the minimap/tools up by its measured height. Removed those floating-panel rules.
- `git blame 6019b3b -L 35,43 -- public/campaign.css` attributes those rules to commit `13a32b31`, author metadata `Claude`, dated 2026-11-11. They already exist on the accepted main; this evidence does not attribute the issue to the recent Antigravity/P5 edits.
- `screen-fit.css`, the last production stylesheet, now keeps stats and counters in the selection section. Collapsed landscape/tablet uses the space beside the name; portrait places stats below the name and above the three existing shortcuts. Long contents scroll inside the footer; the detail dialog remains available.
- Removed the now-unused `--ui-h` ResizeObserver. `--hud-bottom` remains measured by the existing footer observer. Selection no longer adds a second floating band over the battlefield.
- Target card previously started at 22 px, within the 62 px desktop header. It now starts below the header. Resource numbers use high-contrast tabular system-font text on a solid background. This is a source-level overlap correction, not proof that every blur visible in the photograph has been explained.
- Scope is DOM/CSS only; no simulation, commands, saves, network or game balance changed. No assets, SDKs, collection or new store-compliance dependencies introduced.

CSS dimensions (implementation choices, **not measured device results**): collapsed unit footer 100 px in landscape/tablet/desktop, 176 px on portrait phones; short-landscape expanded unit footer 164 px. Mixed selections retain their type chips and focus control. Existing army/fleet/idle-worker shortcuts retain their 88 px minimum widths. These layouts require visual acceptance before release.

## Validation

- `git diff --check`: passed before final documentation.
- `node --check public/unit-intel.js`: completed successfully in the first validation command; repeat with final source pending.
- Initial `npm run build`: failed because this separate worktree lacks `esbuild`. Retry with `NODE_PATH` pointing to the existing `frontier-android-playtest/node_modules`: PASS (esbuild 0.28.2, Worker and public game assets generated). No changes made to that dependency directory.
- `node check-unit-intel.cjs`: PASS 7 checks (values, counters, read-only data and both languages; not layout geometry).
- `node check-resource-layout.cjs`: PASS 5 checks (resource map distribution, not HUD geometry).
- `node check-locales.cjs`: PASS 5 checks.
- Both changed CSS files parse with esbuild 0.28.2, zero warnings.
- `node check-browser-syntax.cjs`: PASS syntax for 118 browser JavaScript files.
- Supported IAB preview: connection refused/timeouts at local ports 18868/18869. No actual post-change screenshots or geometry measurements obtained.
- Automatic approval rejected binding an unrelated Chrome window because it contained Gmail; no mail was read and that path was stopped.
- Phone 360x780 / 393x852 / 852x393, iPad 1180x820, desktop 1280x720: Chinese/English, expanded/collapsed, single/mixed/worker/fleet selections, shortcuts, detail dialog, minimap interaction and safe areas all **unverified**.
- No frame-time or real-device performance measurement obtained. No per-frame instrumentation added; the change removes one UI ResizeObserver. This does not establish a measured performance improvement.
- Full `check-all`, artifact and release-check gates not run. No merge, push or deployment performed.

Working copy: `frontier-p5-review`, branch `codex/hud-selection-readability`, based on local `github/main` 6019b3b. Fetch failed (DNS), so latest remote state could not be confirmed. The dirty P5 review worktree and original Android/P5 branch were left untouched.
