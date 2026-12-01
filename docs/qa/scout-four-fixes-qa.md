# Matchup Prep Scout: four-fix QA handoff

**Result:** All scoped acceptance checks pass in the working preview. No unrelated TODOs, dependencies, schema migrations, or production records were changed.

## Build and environment

- Tested December 1, 2026 UTC; repository baseline `5855928a` plus this patch.
- Managed project: `J6FsDoRMH9x5xbUvpyzxyf`, `/home/ubuntu/otb-chess`.
- Preview: https://3000-ibd355kuh7f8jmwvo01y0-f795af34.us3.manus.computer
- Chromium desktop 1280×720 and phone viewport 390×844, light and dark appearance.
- Final managed server restart succeeded; `/prep` returned HTTP 200.
- `pnpm check`: pass, zero TypeScript errors.
- `pnpm build`: pass.
- `pnpm lint`: pass, zero errors / 223 established warnings.
- `git diff --check`: pass.
- Focused Vitest: **183 passed across 17 suites**.
- Browser acceptance matrix: **16 passed**. Explicit default/hover/keyboard-focus/selected contrast verification was then repeated after restart: **2 passed**.
- The unrelated full historical test suite was not rerun; these results are not a claim that all legacy tests pass.

## Root causes and fixes

| Issue | Root cause | Scoped correction |
|---|---|---|
| Submitted report mismatch | Pathname-only routing missed query-only format/provider changes. Response application and loading/error completion could retain or apply the wrong request. | Observe query changes; normalize request/cache identity; abort and guard superseded requests; validate report identity and eligible format split before rendering. Keep requested scope visible during loading and errors. Ignore explorer-only query changes for report fetching. |
| Supporting analysis 400 / reset | The API validated legacy `{gameId, provider}` instead of the client's `{subject}` contract. Return context was incomplete; Wouter's pre-decoded search was parsed a second time, corrupting `+` separators in All-formats report keys. | Bounded discriminated subject validation; server-verified legal UCI paths; raw-query parsing once; URL-backed branch, selected ply, playing color, manual orientation and safe return URL; exact report-scope recovery; explorer scroll restoration. Failure UI retains legal position, Copy FEN, retry and return. |
| Generic/repeated brief | A combined tendency/evidence presentation obscured actors and conditional denominators, while preparation cards repeated sparse paths. | Legally replay forecast paths; derive exact triggering position, actor and numerator/denominator; prefer supported early replies/first moves; qualify sparse evidence; put one contextual practice action immediately under the player summary; retain only distinct extra tasks. |
| Low-contrast moves | Pastel-yellow foreground was reused on pale light-mode chip backgrounds. | Use forest-green `#234f31` for light-mode SAN for both actors; preserve pastel fills/borders/arrows, ownership labels and separate dark-mode tokens. Check rendered interaction states and phone geometry. |

Branding, the compact “43% as White · 63% as Black” treatment, desktop board-left/candidates-right layout and explorer-local Playing White/Black controls remain intact. The phone explorer header now wraps as a full-width title/subtitle with the ownership legend below, rather than squeezing into a narrow text column.

## Acceptance results

| Acceptance check | Result / evidence |
|---|---|
| All → Rapid → Blitz → All without reload | **PASS.** Controlled fixtures and actual Chess.com UI; each single-format response contains only its requested eligible format. |
| Rapid switching / out-of-order completions | **PASS.** Delayed controlled responses and deferred runtime requests; only the latest submitted scope renders. |
| Direct links, reload, Back/Forward, provider changes | **PASS.** Runtime and desktop/phone browser coverage; normalized provider/player/format and resolved content agree. |
| Requested-format loading and no stale report | **PASS.** Rapid-specific loading appears and prior All report disappears. |
| Zero eligible games / provider failure | **PASS.** Controlled zero-game success and timeout responses show the requested Rapid/Blitz outcome, not the prior report. |
| Playing White: e4 d5 → supporting analysis | **PASS.** Complete FEN matches; White to move. |
| Playing Black: opponent d4 → supporting analysis | **PASS.** Complete FEN matches; Black to move. |
| In-app return / browser Back | **PASS.** Same report, branch, selected ply, playing color, independent manual orientation; explorer in viewport. |
| Copied/refreshed analysis link | **PASS.** Refresh and a fresh tab recover via identifiers; isolated Express-route tests cover expired-bridge rebuild and scope validation. |
| Genuine analysis failure | **PASS.** Exact legal FEN preview, functioning clipboard Copy FEN, retry and position-preserving return verified. |
| Exact counts and playable lead | **PASS.** Synthetic fixture yields d5 9/9 after e4 and White d4 14/14; tests validate different report counts and sparse/deeper ranking. Lead practice opens exact e4 d5 position, White to move. |
| Mobile priority and compact identity | **PASS.** Lead and practice action appear below player summary and before metadata; percentages remain compact. |
| Move legibility / ownership / phone fit | **PASS.** Both actor types, default/hover/keyboard-focus and selected move buttons measured; no document overflow or clipped SAN/percentage/sample count in the checked phone candidate. |

### Exact selected positions

After `1.e4 d5`, with the player White:

```text
rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2
```

After opponent `1.d4`, with the player Black:

```text
rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1
```

Full six-field FEN equality is asserted, not just piece placement. A separate Lichess fixture exercises a complete e4/d5/exd5 branch while selecting the earlier e4/d5 ply, then restores both the branch and a manually flipped orientation.

## Rendered move-text contrast

Ratios below are the minimum observed across user-candidate and opponent-tendency notation for each state. Desktop and phone produced the same results. Measurement uses computed foreground/background colors, alpha-composited through the actual rendered ancestor surfaces; interaction transitions settle before measurement. Keyboard-focus checks explicitly assert `:focus-visible`. Selected sequence buttons include both ownership colors and the current-ply selection.

| Appearance | Default | Hover | Keyboard focus | Selected sequence |
|---|---:|---:|---:|---:|
| Light | 8.87:1 | 8.46:1 | 8.87:1 | 8.46:1 |
| Dark | 10.25:1 | 8.64:1 | 10.25:1 | 12.46:1 |

Every measured normal-size move text exceeds the **4.5:1** target. The light-mode minimum is **8.46:1**; the dark-mode minimum is **8.64:1**. Individual measurements are saved in `scout-four-fixes/desktop-chromium-contrast.json` and `scout-four-fixes/mobile-chromium-contrast.json`.

## Live provider checks and limits

Actual unmocked scouting UI was exercised at both viewports:

| Provider/profile | Submitted format | Actual eligible sample | Average rating |
|---|---|---|---:|
| Chess.com / humblelowkey | All formats | 30 Blitz games | 1340 |
| Chess.com / humblelowkey | Rapid | 30 Rapid games | 1588 |
| Chess.com / humblelowkey | Blitz | 30 Blitz games | 1340 |
| Chess.com / humblelowkey | All formats again | 30 Blitz games | 1340 |
| Lichess / DrNykterstein | Blitz | 30 Blitz games | 3135 in live API integration |

The first live Rapid request timed out with HTTP 504; retry and the final desktop/phone flows succeeded with HTTP 200. Provider availability can still vary. All-formats legitimately returning only the latest Blitz games is not treated as an error. A trial Lichess profile `jobavabot` returned 404, so the successful live check uses `DrNykterstein`.

**Verification boundary:** Anonymous live requests expose the free report. Pro explorer/analysis browser flows use clearly synthetic reports through controlled API responses and the real server resolver code; isolated route tests exercise the real Express validation/recovery path with mocked upstream data. An authenticated live-Pro provider-to-analysis flow was not exercised. External Lichess iframe rendering is stubbed in controlled round-trip tests; this is not a verification of the external site's availability or engine output. Copied-link recovery revalidates against current server-fetched recent evidence, so a historic branch no longer present in that evidence safely reports unavailable instead of trusting browser-supplied FEN. No fixture was installed as real profile data.

## Screenshots

These revised lead/explorer screenshots use the synthetic exact-count Pro fixture. Sticky topbar visibility is suppressed only during element screenshot capture so it does not obscure tall stitched screenshots; application styling is unchanged by that capture option.

- Desktop: [Light lead](/home/ubuntu/otb-chess/docs/qa/scout-four-fixes/desktop-chromium-light-lead.png) · [Light explorer](/home/ubuntu/otb-chess/docs/qa/scout-four-fixes/desktop-chromium-light-explorer.png) · [Dark lead](/home/ubuntu/otb-chess/docs/qa/scout-four-fixes/desktop-chromium-dark-lead.png) · [Dark explorer](/home/ubuntu/otb-chess/docs/qa/scout-four-fixes/desktop-chromium-dark-explorer.png).
- Phone: [Light lead](/home/ubuntu/otb-chess/docs/qa/scout-four-fixes/mobile-chromium-light-lead.png) · [Light explorer](/home/ubuntu/otb-chess/docs/qa/scout-four-fixes/mobile-chromium-light-explorer.png) · [Dark lead](/home/ubuntu/otb-chess/docs/qa/scout-four-fixes/mobile-chromium-dark-lead.png) · [Dark explorer](/home/ubuntu/otb-chess/docs/qa/scout-four-fixes/mobile-chromium-dark-explorer.png).
- Unmocked integrations: [Desktop Chess.com](/home/ubuntu/otb-chess/docs/qa/scout-four-fixes/desktop-chromium-live-chesscom.png) · [Phone Chess.com](/home/ubuntu/otb-chess/docs/qa/scout-four-fixes/mobile-chromium-live-chesscom.png) · [Desktop Lichess](/home/ubuntu/otb-chess/docs/qa/scout-four-fixes/desktop-chromium-live-lichess.png) · [Phone Lichess](/home/ubuntu/otb-chess/docs/qa/scout-four-fixes/mobile-chromium-live-lichess.png).

## Key files

- Report lifecycle and identity: `client/src/pages/MatchupPrep.tsx`, `shared/scoutRequest.ts`.
- Lead and report hierarchy: `shared/scoutLeadInsight.ts`, `client/src/components/prep/V3ScoutReportTab.tsx`.
- Explorer state/notation: `client/src/components/prep/ForecastWalkthrough.tsx`, `client/src/lib/prepExplorerState.ts`.
- Analysis launch/destination: `client/src/lib/analyzeAction.ts`, `client/src/pages/PrepAnalysis.tsx`.
- Trusted routing/validation: `shared/prepTypes.ts`, `shared/prepAnalysisRouting.ts`, `server/prep/analysisResolver.ts`, analysis-only changes in `server/prepRoutes.ts`.
- Regression tests: request runtime/identity, legal lead/count tests, explorer/analysis issue-2 tests, controlled browser spec and opt-in live-provider spec. Existing controls/tier/source-contract assertions were aligned to the corrected behavior.

## Reproduce the browser checks

```bash
cd /home/ubuntu/otb-chess
pnpm exec playwright test e2e/scout-four-fixes.spec.ts --workers=2
SCOUT_LIVE_QA=1 pnpm exec playwright test e2e/scout-live-integration.spec.ts --workers=2
```

Live-provider tests are opt-in to avoid introducing provider-network flakiness into normal CI. Results, exact contrast data and live response summaries are archived beside the screenshots.

**Recommended next step:** Review the saved preview checkpoint, then perform one authenticated live-Pro smoke test before publishing. Publishing was not performed as part of this task.
