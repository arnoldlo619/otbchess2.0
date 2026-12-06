# Quickstart and shared registration — browser acceptance audit

**Final correction run, 6 December 2026: 28/28 passed in 5.8 minutes — 14 distinct scenarios repeated under both configured Chromium projects. A–D pass within the controlled fixture environment.** Desktop Create now has a 44 px minimum; Join retains inline actionable errors and telemetry without duplicate toasts covering Retry. The final harness requires no visible toast within 500 ms and real Retry clicks, without pointer relocation, dismissal waits or forced clicks. See [passing log](./quickstart-browser-fixed.log) and the [final integration QA report](../quickstart-registration-qa.md).

**The remainder below preserves the initial 13 pass / 1 fail audit as historical evidence.** Its two findings have been corrected and all scenarios rerun successfully. The original desktop/retry screenshots are before-fix evidence only. The three required screenshots now contain final-run captures and were visually inspected. Current timing JSON contains the final runner's three samples (4,123.18 / 4,192.94 / 4,961.90 ms); the older table below belongs to the initial run. Mean of the final set: 4,426.01 ms; median: 4,192.94 ms. These remain automated fixture measurements, not first-time-human or production-latency claims. Product copy remains Quick setup.

## Acceptance outcomes

| Area | Result | What was actually checked |
|---|---|---|
| A — Host setup | Pass for tested creation/data flows; desktop action issue under D | Fresh default Quickstart; custom 15+10 / 7 rounds / 24 players and venue; refresh/resume and same-mode preservation; old Large Event draft restore followed by explicit Quickstart reset to Swiss / 5 / 16 with name and venue retained and elimination/cutoff cleared. Full create payload and returned director state inspected. Lost creation acknowledgment replayed the same frozen ID/config/invite. Director route opened. Invites resolved in separate empty participant contexts. |
| B — Invite parity | Pass | Typed `AB-CD_E7`, clipboard paste with whitespace, pasted official URL, direct URL and actual jsQR decoding of a simulated camera stream all resolved `private-quickstart-fixture`. Older `OLD2024`, demo, invalid actionable error, resolver connection retry and clean-context camera-denied manual fallback passed. |
| C — Door registration | Data flows pass; recovery UX caveat | Rated and manual registration through both direct and manual-code entry; no-account option before lookup; provider 503 preserves details and retries; canonical saved Registered receipt matches refreshed director roster IDs/status; interrupted precommit request and dropped postcommit acknowledgment; exact payload/key replay after reload even when full/closed; double-click lock; distinct same-name manual entries. Last-seat UI fixture race accepts one and rejects the other; fresh full/closed rejection. Large Event and Quads Checked in / View my board smoke passed. Global error-toast obstruction described below remains. |
| D — Mobile, themes and timing | Fail overall | Participant 390 / 487 / 1440 CSS px × light/dark all passed actual touchscreen taps, install-eligible first-paint suppression, validation reachability, focused-field reachability, zero horizontal overflow, 500 px keyboard simulation, and a real CDP override yielding 34 px computed bottom safe-area padding. Desktop host Create action is only 40 px (required by harness: at least 44). Three controlled mobile timing samples collected; no first-time-host speed claim. |

## Open product findings

### Desktop host primary action is below 44 px

At 1440×1000 the Quickstart **Create tournament** button measures 40 px high. `TournamentWizard.tsx` desktop bottom action uses `padding: "10px 22px"` without a minimum height. The dedicated regression keeps `height >= 44` and fails. The control is otherwise unoccluded. Add a 44 px minimum and rerun the dedicated D test; QA made no production edit.

[Desktop evidence](./desktop-host-40px.png) and `D-desktop-host-primary-action-remains-a-44px-unobstructed-touch-target.json` preserve the measured geometry.

### Error notification can cover the retry action

At 390 px, provider failure produces a global Sonner error toast over **Retry lookup**, and an interrupted registration produces **Connection interrupted** over **Retry registration**. Actual Playwright click attempts were intercepted by `[data-sonner-toast]` for the 90-second test timeout. The pointer left by the preceding click hovers over the new toast and pauses its normal dismissal. Both contextual inline errors already exist. Consider suppressing redundant global notifications on Join or moving them away from actions.

The subsequent data-flow tests move the pointer away, wait for normal toast dismissal, and then click the real retry button; they do not force clicks through overlays. Thus the successful retry/data-integrity checks do not negate this observed usability defect. [Retry obstruction screenshot](./retry-toast-obstruction.png).

## Timing: Quick setup, not a human speed claim

Three fresh host sessions were timed from immediately before the actual Quickstart mode click to the event heading becoming visible in a newly created, independent participant context. A Node monotonic `performance.now()` clock was used. Automated typing, assertions and the first sample’s screenshot are included, as is second-context startup. Local Vite preview, installed Chromium 156.0.8078.73, reduced motion, no network throttling, and a controlled 15 ms delay on intercepted API requests were used.

| Sample | Emulated CSS viewport | Elapsed |
|---|---|---:|
| 1 | 390×844 | 4,519.65 ms |
| 2 | 487×844 | 4,412.51 ms |
| 3 | 390×844 | 4,109.12 ms |

These are fixture-assisted automated measurements, not production latency or first-time-human measurements. Keep the label **Quick setup**. Exact values and method are in [timing-samples.json](./timing-samples.json).

## Isolation and limitations

All `/api/**` requests were intercepted by `PrivateInMemoryFixtureApi`, including auth, provider lookup, registration, director state and discarded telemetry. Unhandled writes fail with 501 and are asserted absent. Host authentication is synthetic; participant contexts have no host registry/director session seed. Service workers are blocked. No production auth, database, notification, checkout or provider write was performed. A synthetic EventSource only enables UI subscription behavior; refreshed roster checks use actual intercepted GETs.

The last-seat race and idempotent authority are **controlled UI fixture semantics**, not proof of database transaction isolation or server persistence. Separate server-agent route/transaction tests are needed for those guarantees. No physical phone, real iOS/Android browser, OS keyboard, camera hardware, real network disruption, production database or first-time human was tested. Keyboard behavior is simulated by a 500 px layout/visualViewport resize while focused; bottom safe area is a Chromium CDP override. QR uses generated invite imagery in an animated canvas-capture stream and the real `jsQR` decoder. Clipboard coverage dispatches actual DOM paste events, not a physical clipboard gesture.

Lichess/FIDE/unrated policy combinations, missing-account 404 UX, storage-disabled behavior, physical board navigation, real server SSE delivery, native installation, and desktop host creation after its failed size gate were not separately browser-verified here. Large Event and Quads smoke checks stop on canonical confirmation and next-action availability.

## Reproduction and checks

```sh
npx playwright test e2e/quickstart-registration-audit.spec.ts --project=mobile-chromium
npx eslint e2e/quickstart-registration-audit.spec.ts
```

The project name selects the single installed Chromium runner. The harness itself creates all three required viewport sizes and both themes, so running the second project would duplicate the same matrix. Final full run: **13 pass / 1 fail, 2.9 minutes**. Focused ESLint: clean. A standalone strict QA TypeScript check, including this otherwise-tsconfig-excluded E2E file with ES2022 target, passed. Parent owns production typecheck, focused regressions, build, managed restart and checkpoint. Initial fixture/selector calibration failures are not represented as product failures; their logs remain outside the repository.

## Screenshots

| Required view | Evidence |
|---|---|
| Quickstart | [390 px light Quickstart](./quickstart-mobile-light.png) |
| Mobile no-account | [Light](./mobile-no-account-light.png) · [Dark](./mobile-no-account-dark.png) |
| Successful confirmation | [Registered / Waiting for pairings](./registration-success-mobile-light.png) |

All screenshots were inspected. Repo copies are losslessly optimized PNGs well under 1 MB each; originals remain outside the repo under `/home/ubuntu/quickstart-browser-originals/`. JSON files store request captures, canonical fixture states and measured geometry; they are supporting evidence, not production records.
