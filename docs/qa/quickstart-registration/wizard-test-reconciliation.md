# Wizard test compatibility update

Only four assigned test files were edited in `/home/ubuntu/otb-chess`:

- `tests/large-event-setup-audit.test.tsx`
- `client/src/__tests__/tournamentWizardSegmentedOnboarding.test.ts`
- `client/src/__tests__/tournamentWizardVisualEdits.test.ts`
- `client/src/__tests__/tournamentWizardFormatCards.test.ts`

`client/src/__tests__/tournamentWizardPaymentToggle.test.ts` was reviewed and left byte-for-byte unchanged. No production edits, browser operations, commits, checkpoints, publishing, database access, or secrets access were performed by this test task.

## Changes

The Large Event audit now mocks `loginAsGuest` and a complete canonical POST acknowledgement containing config, state and revision, including Swiss qualification state. Creation selects the exact approved **Create tournament** CTA and awaits server-confirmed readiness before checking saved config. The Quickstart branch uses its single setup screen and progressive settings, while Large Event and Quads retain their seven focused questions. All original qualification count, planned cut, dropdown selected state, capacity clamp, legacy mirror repair, progress, format-switch cleanup, and local Join bootstrap assertions remain. Additional checks cover explicit entryMode, guest-call arguments/count, default capacity/clock, and full nested qualification config in the signed-in payload.

Source-contract assertions now distinguish the active Quickstart setup, retained Large/Quads segmented flow, explicit mode restoration, separate Schedule path, confirmed sharing, effective numeric clock validation and active preview/share typography. Quickstart copy asserts **Quick setup** and the approved review-clock/invite text, not the obsolete copy or an unsupported timing claim. Format selection tests target explicit mode identity/defaults instead of the removed Quickstart alias. The unrelated baseline supporting-text assertion remains unchanged.

## Final validation

Command:

```sh
pnpm exec vitest run tests/large-event-setup-audit.test.tsx client/src/__tests__/tournamentWizardSegmentedOnboarding.test.ts client/src/__tests__/tournamentWizardVisualEdits.test.ts client/src/__tests__/tournamentWizardFormatCards.test.ts client/src/__tests__/tournamentWizardPaymentToggle.test.ts tests/quickstart-wizard-creation.test.tsx --reporter=json --outputFile=/home/ubuntu/quickstart-qa/wizard-assigned-results.json
```

| Suite | Pass | Fail |
|---|---:|---:|
| large-event-setup-audit | 17 | 0 |
| tournamentWizardSegmentedOnboarding | 10 | 0 |
| tournamentWizardVisualEdits | 4 | 0 |
| tournamentWizardFormatCards | 5 | 1 pre-existing |
| tournamentWizardPaymentToggle | 0 | 1 pre-existing |
| quickstart-wizard-creation (unchanged) | 23 | 0 |
| **Total** | **59** | **2 pre-existing** |

The five assigned suites alone have **36 passing / 2 pre-existing failing** tests. There are no remaining newly introduced failures in this run. The combined test command exits 1 because baseline failures were deliberately retained.

Scoped ESLint across all five assigned files: **exit 0, no ESLint warnings or errors**. The package manager emits its existing warning about ignored legacy `pnpm` configuration fields. `pnpm exec tsc --noEmit`: **exit 0** for the shared workspace at validation time. Scoped `git diff --check`: **exit 0**.

## Independently reproduced baseline failures

Created an isolated directory `/home/ubuntu/quickstart-qa/wizard-baseline-pLsPtz` containing source and the four source-assertion suites extracted using `git show a18e6a5f:<path>`. Ran Vitest **from that directory** so `process.cwd()` resolves the extracted baseline source, with the repository's Vitest config and node_modules. Result: **19 passing / 2 failing**. The same two failures occur in the updated workspace:

1. `Tournament Wizard format-card appearance > uses legible supporting-text tokens in both dark and light Wizard appearances`
   - Baseline location: `client/src/__tests__/tournamentWizardFormatCards.test.ts:54:26`.
   - Current location: `client/src/__tests__/tournamentWizardFormatCards.test.ts:61:26` (earlier approved mode-selection assertions added seven lines).
   - Exact failed expectation: `expect(wizardSource).toContain('text-white/78 text-sm leading-relaxed max-w-xs')`.
   - The expected string is absent from source at `a18e6a5f` and current source. This baseline test case is unchanged.

2. `Tournament Wizard payment-method toggle layout > uses contained flex switch geometry instead of an unanchored absolute thumb`
   - Baseline and current location: `client/src/__tests__/tournamentWizardPaymentToggle.test.ts:11:26`.
   - Exact failed expectation: `expect(wizardSource).toContain('data-payment-method-toggle={method.toLowerCase().replace(/\\s+/g, "-")}')`.
   - The payment toggle source is absent already at `a18e6a5f`. No superseding payment-toggle contract was approved in this build, so this test was left unchanged.
   - Baseline and current test SHA-256 both equal `bd8dd45e1d24b1652d7a0786c28cc2299867d51665ed7047ffcf93eee93f85df`.

## Evidence

- Final test results: `/home/ubuntu/quickstart-qa/wizard-assigned-results.json`
- Final test log: `/home/ubuntu/quickstart-qa/wizard-assigned-tests.log`
- Baseline results: `/home/ubuntu/quickstart-qa/wizard-baseline-results.json`
- Baseline log: `/home/ubuntu/quickstart-qa/wizard-baseline.log`
- ESLint log: `/home/ubuntu/quickstart-qa/wizard-assigned-eslint.log`
- Typecheck log: `/home/ubuntu/quickstart-qa/wizard-assigned-typecheck.log`

No claim is made here about a full integration rerun, production build, real-device behavior, browser validation, live creation, or independent participant sessions. Parent-owned UI/server work remains outside this test task.
