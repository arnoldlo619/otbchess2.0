# Large Event implementation and QA — December 6, 2026

Baseline: `e7a37ce8d203b0dbb572a3d2849b14a8c094711f`. This checkpoint isolates the Large Event build before the subsequent Quickstart/shared registration work. No publishing or production fixture writes were performed.

## Completed scope

Large Event setup uses an authoritative Swiss qualification count and preserves the entered event identity, capacity, and reviewed cut. Publication requires an explicit preview of exact qualifying IDs and all-criteria tie resolution. Published brackets use balanced stable slots and parent relationships; recorded draws are retained separately from audited advancement rulings. Revisioned saves are serialized and publication/completion wait for server confirmation. Corrections, withdrawals, legacy ambiguity, reconnect hydration, official placements, public views, reports, print, club results and notification retries are covered.

Browser testing identified and fixed two concrete integration issues: published total-round preservation during knockout advancement, and print stage labeling counting the consolation match as part of the championship stage. Final and third-place matches now remain separate in the label calculation and official podium.

## Acceptance status

| Check | Result | Evidence/conditions |
|---|---|---|
| Five Swiss rounds → Top 8, reload in round 3, correction, withdrawal, exact seeds | PASS | Complete host UI lifecycle and independent participant contexts |
| Draw retained until explicit advancement ruling; no invented byes | PASS | Engine/runtime and host/participant browser checks |
| Upset final, independently resolved consolation, exact official podium | PASS | Home, Report, fresh anonymous Print, participant completion |
| Completion retry after dropped acknowledgment | PASS | Controlled browser fixture plus isolated Express route/idempotency tests |
| 8/31/64/100 players, mobile/desktop, both themes | PASS | 16 qualification matrix scenarios; actual button geometry and hit testing |
| Qualification overlay, participant outside-cut, pending draw, official podium | PASS | Screenshots in `large-event-audit/` |
| Existing standard Swiss/history safeguards | PASS | Included affected regression suites |
| Production auth/database/SSE/push transport and physical printer | NOT VERIFIED | See isolation limits below |

The full browser run initially produced 24 passes and four failures caused by one final-print label defect. After fixing that defect, all four affected scenarios were rerun and passed (`browser-printfix.log`). Thus all **28 distinct scenarios pass across the scoped runs**; this is not a claim of a subsequent full 28-case rerun.

Final automated gate: **609 tests passed across 34 suites**, TypeScript passed, production build passed, project ESLint **0 errors / 222 established warnings**. Commands: `pnpm exec vitest run $(cat /home/ubuntu/large-event-qa/final-test-manifest.txt)`, `pnpm check`, `pnpm lint`, `pnpm build`. Browser commands: `pnpm exec playwright test e2e/large-event-audit.spec.ts --reporter=list`, followed by `--grep 'independent drawn final'` after the narrow print fix.

## Controlled timing

Chromium 156.0.8078.73, Linux sandbox, local Vite development server, one Playwright worker, reduced motion, no throttling, 100 synthetic players, artificial 15ms per intercepted API request. Independent host and participant browser contexts. Each metric has n=3 per viewport. Acknowledgment is click → local pressed UI, excluding persistence. Publication is Publish → participant assignment visible without refresh, using synthetic EventSource followed by the application's actual fetch. These are fixture automation timings, not production latency.

| Viewport | Metric | Samples (ms) | Median (ms) |
|---|---|---|---:|
| 390×844 | Host acknowledgment | 270.389, 210.977, 215.895 | 215.895 |
| 390×844 | Publication → participant | 489.712, 495.617, 444.929 | 489.712 |
| 1440×1000 | Host acknowledgment | 253.631, 238.253, 192.022 | 238.253 |
| 1440×1000 | Publication → participant | 463.341, 467.596, 490.120 | 467.596 |

## Evidence

- `large-event-audit/mobile-chromium-dark-cutoff-confirmation-100-players-top64.png`
- `large-event-audit/mobile-chromium-dark-unresolved-draw-final-participant.png`
- `large-event-audit/mobile-chromium-light-eliminated-player-outside-top8.png`
- `large-event-audit/mobile-chromium-dark-final-podium-drawn-final-upset-consolation.png`
- Full-run log and source fingerprint manifest: `large-event-audit/browser-final.log`, `large-event-audit/browser-final-source-fingerprints.json` (pre-print-fix fingerprint explicitly retained as historical evidence).
- Final affected rerun: `large-event-audit/browser-printfix.log`.

## Isolation and residual risks

Browser scenarios intercept `/api/**` with a revisioned in-memory fixture, not a production database. Separate contexts prove client-session isolation, including fresh public Print without host registry/state. Synthetic SSE prompts real client fetches but does not verify live SSE transport. Isolated Express tests exercise actual route/auth/revision/retry logic with mocked persistence and captured feed/push calls, not real recipients. Durable at-most-once notification claims avoid duplicate attempts; a process crash after claiming may still miss delivery, so exactly-once provider delivery is not claimed. Real-device keyboards, native print dialogs, deployed authentication, live database concurrency and actual push delivery remain unverified.
