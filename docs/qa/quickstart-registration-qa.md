# Quickstart and shared participant registration — final QA

**6 December 2026 · current build based on Large Event checkpoint `a18e6a5f`.** Implementation and scoped verification complete. No publishing, schema migrations, dependency additions, production fixture writes or unrelated historical TODO work.

## Completed implementation

- **Quickstart:** one setup screen with event name, effective clock and editable Swiss / 5 rounds / 16 players defaults; supported details under Edit settings. Explicit entry mode is persisted independently of pairing format. Same-mode and older draft restoration remain; explicit Large → Quick clears elimination/cutoff/capacity inheritance while retaining shared details.
- **Canonical creation:** persist the frozen event ID, invite/director codes and reviewed full configuration before auth/network work. Await existing guest authentication, serialize taps, reuse identity after refresh/lost response and show sharing only after canonical acknowledgment. Preserve the private local director code when the server redacts it. Invite shows name, QR, exact code, Copy link and director route.
- **Shared entry:** lossless invite parser for typed, pasted bare code, pasted official/current-origin URL, direct link and QR. Preserve hyphens, underscores, case and the full segment. Keep demo/older invites, actionable unknown/network errors and camera-denied manual fallback.
- **Shared registration:** one resolved-event policy/form/review/confirmation flow for Chess.com/Lichess/manual/unrated eligibility. No-account method is visible before lookup when permitted. Provider missing-account and temporary failure are distinct; entered details survive retry. Event-scoped durable key/player/payload is saved before POST; replay recovers the original registration before current full/closed checks. No optimistic roster before server acknowledgment. Manual identity is key-derived, not name-derived; online identities are provider-aware.
- **Server authority:** bounded full-config create/resolve, idempotent owner-checked creation, state-PK locking and consistent state → registry lock order, atomic last-seat enforcement, immutable original registration/history, canonical roster/state writes and legacy table merge. Removal supports old and hashed identity keys without resurrecting deleted registrations. Start closes registration transactionally and preserves participants committed before a stale host start snapshot.
- **Mobile:** suppress install prompts throughout Join before success; reachable actions/fields/validation with viewport/safe-area support; visible check and selected semantics. Fixed browser-found desktop Create sizing and redundant API-error toasts over Retry while preserving telemetry and notifications on other routes.

## Acceptance A–D

| Area | Result | Evidence |
|---|---|---|
| A — Host setup | **Pass, controlled browser** | Fresh/default/custom, same-mode resume, older Large → Quick cleanup, reviewed config/director state, dropped create ACK and same-identity replay, usable invite in a separate empty participant context. |
| B — Invite parity | **Pass, controlled browser** | `AB-CD_E7` typed/pasted bare with whitespace/pasted URL/direct URL/real jsQR over simulated camera stream → same event ID. Older/demo/unknown/network retry/camera denial covered. |
| C — Door registration | **Pass, controlled browser + isolated HTTP tests** | Rated/manual via direct and manual-code routes; provider failure, interruption, lost ACK, reload/retry/double tap, same-name people, last seat/full/closed behavior; confirmation compared to refreshed director roster. Large/Quads confirmation and next-action smoke retained. |
| D — Mobile/timing | **Pass, emulation** | 390 / 487 / 1440 CSS px in light/dark; actual taps, install-eligible suppression, focused fields/validation, no overflow, keyboard/34 px safe-area simulations; desktop Create ≥44 px. Timing reported below without a human speed claim. |

Browser correction run: **28/28 passes, 5.8 minutes**, representing **14 distinct scenarios repeated under both configured Chromium projects**. The harness creates the same viewport/theme matrix itself; the second project is repeat coverage, not additional distinct scenarios. The initial 13 pass / 1 fail run discovered the sizing defect; its separate Retry obstruction was also fixed. Final assertions require immediately unobstructed real Retry clicks, without waiting for toast expiry or forcing through overlays.

See [browser detail/history](./quickstart-registration/README.md) and [passing run log](./quickstart-registration/quickstart-browser-fixed.log).

## Automated regression and build gates

| Check | Final result |
|---|---|
| Affected Vitest manifest | **888 passed / 2 pre-existing failed**, 890 tests across 59 suites; 57 suites fully pass. No newly introduced failures. |
| New canonical create/register actual Express HTTP suite | **15/15 pass**, including mode retention independent of format, lost ACK, duplicate identity, capacity, rollback, removal, legacy roster and start-vs-registration serialization. Included in the manifest total. |
| TypeScript | Pass, 0 errors. |
| Production build | Pass. Existing bundle-size warnings remain. |
| Full project ESLint | 0 errors / 212 warnings. |
| Focused E2E/notifier ESLint | Pass. |
| Standalone strict E2E TypeScript, ES2022 | Pass. |
| Git diff integrity | Pass. |
| Managed restart / route health | Restart succeeded; HTTP health verified before checkpoint. |

The two retained failures are source-string assertions in `tournamentWizardFormatCards.test.ts` (absent legacy supporting-text class string) and `tournamentWizardPaymentToggle.test.ts` (absent legacy payment-toggle attribute). Both failures were independently reproduced from source at `a18e6a5f` in an isolated baseline directory. The failing test cases were not weakened or repaired through unrelated production edits. Full unrelated baseline tests were intentionally not run. See [reconciliation evidence](./quickstart-registration/wizard-test-reconciliation.md) and the [59-suite manifest](./quickstart-registration/affected-test-manifest.txt).

Detailed execution logs and JSON results remain outside the repository in `/home/ubuntu/quickstart-qa/` (`final-regressions`, `types-final`, `lint-final`, `e2e-lint-final`, `e2e-types-final`, `build-final`).

## Timing and environment

Final retained **n=3** samples: **4,123.18 ms (390×844)**, **4,192.94 ms (487×844)**, **4,961.90 ms (390×844)**. Mean **4,426.01 ms**, median **4,192.94 ms**. The repeated runner executes another three samples but overwrites the same deterministic evidence filename; only the final three are reported as retained measurements.

Installed desktop Chromium **156.0.8078.73**, local Vite preview, reduced motion, no network throttling, 15 ms fixture API delay. Node monotonic `performance.now()` starts immediately before the actual Quickstart mode click and ends when the event heading is visible in a newly created independent participant context. Includes automated typing/assertions/context startup; first sample also includes a screenshot. These are automated fixture timings, **not** first-time-host, real-device or production-latency measurements. Copy remains **Quick setup**, not “under 30 seconds.” [Exact samples](./quickstart-registration/timing-samples.json).

## Evidence and verification boundaries

Required final-run screenshots, visually inspected and each under 1 MB:

- [Quickstart, mobile light](./quickstart-registration/quickstart-mobile-light.png)
- [Mobile no-account entry](./quickstart-registration/mobile-no-account-light.png)
- [Saved Registered confirmation](./quickstart-registration/registration-success-mobile-light.png)

**Independent sessions:** fresh browser contexts for host and participant, with no host registry/director cache in the participant context. Auth/provider/API/SSE semantics were controlled fixtures, not live production services. Unhandled browser API writes fail and are asserted absent.

**Simulation:** camera uses canvas-capture video and real jsQR decoding; camera denial uses a rejected media request. Keyboard uses focused layout/visualViewport resizing to 500 px. Bottom safe area uses CDP with computed 34 px padding. Clipboard uses DOM paste events. Last-seat UI checks use an in-memory authority. Separate actual Express HTTP tests use a serialized, rollback-capable memory Drizzle implementation, not a real SQL database.

**Still unverified:** physical iOS/Android devices, native OS keyboard/camera/install, live MySQL transaction isolation, real provider outages/network loss, production authentication/persistence/SSE and first-time-human setup timing. Lichess/FIDE/unrated, provider 404 and storage-disabled behavior have focused unit/JSDOM coverage but no separate browser pass. Large/Quads browser smoke stops at confirmation/next-action availability. A participant committed just before start is retained in the canonical roster, but the server does not regenerate a host's already-submitted pairing snapshot to promise that participant an immediate board assignment.

**Recommended next step:** use two physical devices with a private staging event to verify native keyboard/camera and live database registration/start behavior before publishing. The completed Large Event implementation remains preserved from `a18e6a5f`; its separate [QA report](./large-event-audit-qa.md) is unchanged.
