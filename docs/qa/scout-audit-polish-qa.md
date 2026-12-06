# Scout audit polish — verification handoff

Verified December 5, 2026 (PST), in `/home/ubuntu/otb-chess`. Tested build: baseline checkpoint `0ac2c3fb` plus the three scoped production changes below; the delivered checkpoint is identified in the handoff. No unrelated historical TODO work was performed.

## Acceptance outcomes

| Requested fix | Result | Evidence |
|---|---|---|
| Close filters immediately on Run scout | **PASS** | Pointer, Enter and Space capture the selected immutable request and close the controlled dropdown. Fresh Rapid/Blitz loading labels remain visible before gated responses finish. Cached Rapid also closes. Each activation produces one request. Radio options stay open until submission. |
| Label the metric Score % and identify W–D–L | **PASS** | Combined opponent record and original half-draw formula/whole-number rounding retained. `14–2–14` displays `50%`; `24–2–4` displays `83%`. Empty records retain `Unavailable`. Main report, shared image-export source and actual generated print HTML agree. Compact pure-win White/Black summary remains unchanged. |
| Mobile report username wrapping | **PASS** | Avatar/name stack below `sm`, giving the name full available width without shrinking the existing heading font. `humblelowkey` fits on one line at 390px. It and `chessclubplayer1234567890` remain fully visible at 320/390/430px in both themes, without ellipsis, clipping or document overflow. Desktop retains 48px Clash Display typography and the side-by-side avatar/name layout. |

The controlled dropdown uses Radix's existing close-focus restoration. The application subsequently may hand focus to visible `main-content` after actual route navigation; this established accessibility behavior is preserved. An initial browser assertion incorrectly required focus to remain on the trigger even after the existing route manager's 450ms handoff. The corrected tests require immediate trigger focus and then either the trigger or visible main content—not a closed menu, hidden element or body. No focus-stealing workaround was introduced.

## Verification

- **93 focused tests across 10 suites passed**, covering score/export rendering, dropdown controls, immutable identity and request counts, format switching, lead practice, tiered views, and explorer/analysis restoration.
- **28 distinct desktop/mobile browser checks passed across scoped runs:** 14 existing format/practice/explorer regressions, 10 new audit checks, and four print/live-provider checks.
- Live anonymous Chess.com verification through the normal `/prep` UI: `humblelowkey` Rapid → Blitz → Rapid returned HTTP 200 with 30 eligible games per selected format and exactly one request per activation. Final Rapid explicitly returned `_cached: true`; both fresh formats returned `_cached: false`. No Escape key was used.
- Live final Rapid screenshot shows `53% · 16–0–14 (W–D–L)` and the preserved `47% as White · 62% as Black` summary. Deterministic records, rather than changing live data, prove draw scoring and rounding.
- Actual Print / Save PDF popup generated the expected `83% · 24–2–4 (W–D–L)` HTML. Only the operating-system print dialog and automatic popup close were suppressed for inspection. PNG/PDF download encoding and physical printing were not tested.
- TypeScript, production build, scoped lint and full project lint passed. Full lint: zero errors / 222 existing warnings. Diff integrity and clean managed restart passed.

## Changed production files

- `client/src/pages/MatchupPrep.tsx` — controlled filter state, capture then close before existing submission path; no extra fetch path.
- `client/src/components/prep/V3ScoutReportTab.tsx` — Score % / W–D–L labeling and responsive identity layout.
- `client/src/components/prep/PrepExportCard.tsx` — matching combined score/record and retained compact color summary.

Associated runtime/browser regressions were added or updated; no dependencies, backend/schema changes, migrations or publishing were included. Controlled Pro reports were synthetic browser fixtures only; live provider checks were anonymous, not authenticated Pro account tests. Normal live scouting may populate the existing derived report cache.

## Requested screenshots

- [390px completed live report](scout-audit-polish/live-completed-report-390.png) — 390×1400, immediately after normal Run scout flow; filters closed.
- [Updated score and record close-up](scout-audit-polish/score-record-closeup.png) — 330×82.

Logs and extra light/dark fixture screenshots: `/home/ubuntu/scout-audit-qa/`.

## Tested source fingerprint

SHA-256:

```text
88566b1cdcd295d6a105ecd2a1da0d9d09d486a5a7530bfd04e890d83897ae2b  MatchupPrep.tsx
240f9caf4ac5e214b08489a6f0bb1f5d392faaafcca32dd4adb4bcc1f1c4fc01  V3ScoutReportTab.tsx
b4d51dcc59204c9142330cff2cb5c0e2bc916fc9b3106b1efeee9a27043bc4ff  PrepExportCard.tsx
```

Recommended next step: review the delivered checkpoint on your account before publishing.
