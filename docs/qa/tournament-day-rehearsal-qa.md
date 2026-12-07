# Tournament-day integration rehearsal

**Tested:** December 7, 2026 UTC (December 6 Pacific). Final browser run: `td-dec07-i`.

**Starting revision:** `4ca79d4507445378b149ffce4109ab8fdbd4460f`. Its ancestry already contained Large Event `a18e6a5f` and Quickstart/check-in `734ccc7b`. GitHub `arnoldlo619/otbchess2.0` default branch `main` matched that revision when checked. No integration merge, GitHub push or public deployment was needed. The managed checkpoint delivered with this report contains the tested changes below.

**Preview:** https://3000-ibd355kuh7f8jmwvo01y0-f795af34.us3.manus.computer

## Scenario results

| Scenario | Status | Observed result |
|---|---|---|
| 1. Door → correct board | **PASS** | Large → Quickstart produced reviewed Swiss / 5 rounds / 16 capacity / 10+5. A saved custom invite slug containing both `-` and `_` resolved identically through typing, pasted code, pasted URL, direct link and simulated QR payload. Rated and permitted manual registrations persisted once each despite a deliberately lost committed ACK. Returning receipt/reload worked; both players' exact opponent, color and board agreed with saved director state. |
| 2. Five-round Swiss → top-eight cut | **PASS** | Reload after round 3 remained Swiss. Real round-5 UI results, withdrawal and explicit tied-cut ruling produced the exact eight reviewed IDs in published seed order. Background/offline return delivered the last qualifier's match; the first eligible player below the cut saw published finish #9, the actual ruling and a working View bracket link, without re-registration. |
| 3. Draw → correct official champion | **PASS** | Favorites produced semifinals 1–4 / 2–3. A separate drawn QF survived director/both-player refresh; ruling replay retained the draw and exactly one advancement-history entry. All acknowledged QF results survived refresh after the hydration fix. Drawn final and bronze were resolved independently. Champion `qa-p2`, runner-up `qa-p1`, bronze `qa-p4` agreed across official saved state, director, participant completion, anonymous results, report cross-table, real Club Feed payload/rendered podium and captured native SSE. `qa-p1`, not champion `qa-p2`, led cumulative points. Lost completion ACK + retry + repeated finalization left one official result, one Club card and one captured SSE completion announcement. |
| 4. 100-player saved ACK / correct-board latency | **PASS** | Nine measured samples per metric: three foreground, three after simulated background/resume, three after short offline/reconnect. Every participant assignment matched the committed round/opponent/color/board. No stale participant state remained after the tested reconnects. |
| Same-handle identity boundary | **PASS after fix** | Chess.com and Lichess players with the same username no longer share the first matching board: canonical player ID selects the intended Lichess player, Black, board 2. Explicit unknown ID and ambiguous legacy identity fail closed. |
| Existing Swiss + Quads compatibility | **PASS** | An earlier-run persisted private Swiss event was opened and reloaded read-only, with correct assignment and zero writes. Normal Quads registration, receipt reload, persisted roster identity and canonical player-ID route also passed. |
| Physical-device / push-provider delivery | **UNVERIFIED** | See verification boundaries below; these are not covered by the browser pass verdicts. |

The final serial Playwright run passed **6/6 tests** in 2.8 minutes, using one configured runner whose harness creates independent director and mobile participant contexts. The four requested scenarios are separate tests; the other two cover identity collision and compatibility.

## Reproduced High failures and narrow fixes

1. **Valid long tournament title blocked anonymous creation.** The wizard derived a guest display name from the entire title, exceeding the guest endpoint's 30-character maximum. Only the derived guest display name is truncated; the full tournament title is preserved. Added four boundary regressions and repeated the original creation/registration/round-one scenario successfully.
2. **Same username across providers could deliver another player's board.** Username-first lookup selected the first roster entry, ignoring the canonical ACK player ID. Added a shared identity resolver/query builder and preserved ID/provider through registration receipts, Join/rejoin, player board/status, clock links, personal standings and completion. Canonical IDs are authoritative; legacy handles must resolve uniquely. Before/after real saved-state browser evidence is retained.
3. **Published tied-cut status could misstate a player's finish and omit the ruling.** A player excluded by the reviewed order still saw raw Swiss `#8 · Top 8 advance`. Publication now freezes the full reviewed eligible order and actual comparison/ruling explanation. Shared participant/public status uses the published qualification rank, separately from raw Swiss rank; legacy publications do not invent unknown outside ranks. Seven focused regressions and the original exact-cut browser rerun passed.
4. **Refresh could erase an acknowledged result and block advancement.** The real SQL trace confirmed QF board 4 as `1-0` at revision 6. After normal director refresh, a cached pending `*` replaced it in a revision-7 ruling write. Hydration compared client `savedAt` against coarse SQL `updatedAt`, discarding server content while adopting its revision. The shared director cache now persists ACK revision/content immediately, uses explicit pending-save metadata instead of clock ordering, rejects stale late GETs and preserves pending edits' original CAS base. A 409 cannot silently authorize the next queued overwrite. Eleven additional persistence regressions cover confirmed/legacy/equal-revision hydration, delayed GETs/ACKs and pending/conflict safety. The exact draw/refresh/ruling sequence now passes and explicitly asserts no saved result was lost.

No product changes were made for harness mistakes. The unsupported `/clubs/:id/feed` test URL was replaced with the actual `/clubs/:id/home` route followed by its Feed button. Allowed historical timing setup now unmounts the director, saves the synthetic history through normal revisioned persistence, clears only that rehearsal event's old local cache, and verifies loaded rounds rather than merely roster size. Participant state is not reset during reconnect checks.

## Measured waiting time

Final run only; milliseconds, median of **3 samples per condition per metric** (9 per metric total).

| Condition | n per metric | Result click → saved ACK | Publication click → verified correct board | Board-delivery observed range |
|---|---:|---:|---:|---:|
| Foreground | 3 | 326.11 ms | 2,843.51 ms | 758.69–5,302.28 ms |
| Simulated background/resume | 3 | 321.46 ms | 829.02 ms | 599.05–2,448.82 ms |
| Short offline/reconnect | 3 | 319.90 ms | 914.09 ms | 700.59–2,275.80 ms |

**Method:** Chromium 156; director 1440×1000, participant touch emulation 390×844. Unthrottled sandbox browser → local Express with real configured remote TiDB/MySQL writes and native EventSource, not a fake API/SSE fixture. The 100-player fields use synthetic saved players/history, with each measured result and round publication performed through the normal director UI.

Result timing ends at the successful result-state PUT acknowledgment; a separate authoritative GET verifies it. Publication timing conservatively includes authoritative GET/poll verification before checking the participant's correct round, opponent, color and board. It is not pure SSE transport latency. Each condition mixes initial Start and round-2/3 generation; initial start is slower. Background is a simulated visibility event, not real OS suspension. A 1.2-second browser-offline interval occurs before publication; the participant reconnects after the committed state is verified. Director result samples are taken after its simulated outage/resume, so they do not include that pre-click outage duration. No physical cellular/Wi-Fi or concurrent-director load benchmark was performed.

**p95 is intentionally not reported:** three samples per condition do not support a useful tail estimate. These are observed rehearsals, not a production SLA. Foreground publication still reached 5.30 seconds in one sample; no speculative optimization was added.

## Verification and data boundaries

- Director and participants use separate Playwright browser contexts, cookies and local storage. Returning participants retain their context; invite-entry variants use fresh contexts.
- Real authenticated Express lifecycle routes, revisioned SQL persistence, provider-backed rated lookup and native SSE were exercised. There are no blanket API mocks or fake EventSource objects. Deliberate transport interception is limited to dropping an already-committed registration/completion acknowledgment, then retrying through the UI.
- At 487 CSS pixels, an actual emulated touchscreen tap hit an unoccluded Continue target of at least 44px and reached review with install eligibility simulated by iPhone user agent. At 390px, the ELO input was focused and viewport height reduced to 500px to simulate keyboard space, then restored. This is not native iOS keyboard/install verification.
- Typed entry is real keyboard input; paste uses dispatched clipboard events. QR testing follows the payload URL directly, not camera scanning or optical decoding. Chromium is not Safari/WebKit; service workers were blocked in these isolated contexts.
- The captured announcement is a real native SSE completion event carrying the official placement IDs. There were no push subscriptions or real recipients. Web Push provider acceptance, notification display and exactly-once provider delivery are **unverified**; the server claim represents an at-most-once attempt, not proof of delivery.
- The normal anonymous `/tournament/:id/results` route and report cross-table were verified. Public discovery/live-listing routes require publication; test events were not published to enable them. Native print dialog/fresh-device print is unverified.
- The rehearsal created real private synthetic events/players/accounts and private linked Clubs in the configured database. Existing customer events, Clubs and members were not edited. Synthetic account emails use `example.invalid`; no real recipient was targeted. Earlier rehearsal records remain private for reproducibility.
- Eight final-run event IDs were checked against the real public-listing endpoint and all returned 404. Private here means undiscoverable/not publicly listed; normal invite and event-ID results access remains the application's existing behavior, not a new access-control claim.
- Raw browser traces, cookies and passwords are excluded from delivered/checkpointed evidence. Only sanitized JSON and screenshots are retained.

## Tests and quality gates

- Final focused integration/persistence set: **252/252 tests across 22 suites passed**.
- Additional targeted hydration validation: 66 tests across 9 suites passed (overlaps the final set; not added to its count).
- Final real-persistence browser run: **6/6 passed**; original reproductions repeated after fixes.
- TypeScript, strict rehearsal E2E types, production build, scoped/harness ESLint and `git diff --check`: passed. Full project lint: **0 errors / 212 established warnings**.
- An earlier broad Vitest run had 7,851 passes, 30 failures and 2 skips. All 30 exact failures were independently reproduced in a detached worktree at starting revision `4ca79d45`; comparison contains no new failures. Those unrelated baseline issues were not repaired. The full suite was not rerun after the final hydration change; the final 252-test affected set above was.
- Managed restart/HTTP health verification is recorded in the delivered checkpoint summary.

## Key files changed

Production: `TournamentWizard.tsx`; new `lib/participantIdentity.ts`; `lib/registrationStore.ts`; `lib/largeEvent.ts`; `lib/directorState.ts`; and participant-facing `Join.tsx`, `PlayerView.tsx`, `Tournament.tsx`, `TournamentCompleteScreen.tsx`, `ChessClock.tsx`.

Regression coverage: wizard creation, canonical Join, registration receipts, find-my-board, participant identity, qualification status, Large Event UI integration and director-state persistence. Real transport/browser harness: `e2e/tournament-day-rehearsal.spec.ts`. No dependencies, schema migrations, server route changes, publishing or unrelated historical TODO work.

## Evidence index

Paths below are relative to this report's directory.

- [Scenario 1 saved setup/registration/assignments](tournament-day-rehearsal/scenario-1.json)
- [Identity collision before](tournament-day-rehearsal/identity-boundary-before.json) / [after](tournament-day-rehearsal/identity-boundary.json)
- [Cut status before](tournament-day-rehearsal/scenario-2-before.json) / [published exact-cut result](tournament-day-rehearsal/scenario-2.json)
- [Refresh rollback: acknowledged revisions before fix](tournament-day-rehearsal/director-refresh-before.json)
- [Official champion, replay, Club card and SSE proof after fix](tournament-day-rehearsal/scenario-3.json)
- [Nine actual timing samples per metric](tournament-day-rehearsal/scenario-4.json) / [computed medians](tournament-day-rehearsal/latency-summary.json)
- [Existing Swiss / Quads smoke](tournament-day-rehearsal/compatibility-smoke.json)
- [Public-listing privacy checks](tournament-day-rehearsal/privacy-checks.json)
- [Exact full-suite baseline comparison](tournament-day-rehearsal/baseline-failure-comparison.json)
- [Final browser run](tournament-day-rehearsal/final-browser.log) / [final verification summary](tournament-day-rehearsal/verification-summary.json)
- [390px correct assignment](tournament-day-rehearsal/01-manual-player-correct-board-390.png), [excluded-player status](tournament-day-rehearsal/02-outside-cut-status.png), [private Club podium](tournament-day-rehearsal/03-private-club-official-podium.webp), [100-player board after reconnect](tournament-day-rehearsal/04-100-player-live-board-after-reconnect.png)

## Separate readiness verdicts

**Quickstart/check-in: PASS for the rehearsed web integration.** Creation, invite-policy parity, permitted rated/manual registration, returning receipt, committed-response retry and correct-board handoff passed on real persistence. No reproduced Critical/High blocker remains in these tested flows. Physical phone QR/keyboard/install behavior still needs a short on-device sign-off.

**Large Event: PASS for the rehearsed web integration.** Swiss phase/cut identity, actual ruling, draw/advancement history, refresh durability, official champion consistency and idempotent completion passed, including 100-player reconnect delivery. No reproduced Critical/High blocker remains in these tested flows. Real push-provider delivery and production-load/tail-latency behavior are not certified by this rehearsal; cross-device concurrent-edit conflicts intentionally fail safely rather than silently overwrite results.

**Recommended next step:** review the tested preview, then perform one real-phone QR/check-in/keyboard run and one real push-subscription completion check before public tournament-day sign-off. No additional feature work was generated.
