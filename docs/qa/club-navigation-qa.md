# Club navigation consolidation — QA record

Date: December 1, 2026 (PST). Project: `otb-chess` (`J6FsDoRMH9x5xbUvpyzxyf`). Baseline checkpoint: `e72f0729`.

## Scope and delivered behavior

The live owner/director Club dashboard now has five primary destinations: **Overview, Feed, Events, League, Members**. Settings remains a footer action. Regular members retain Home and cannot access owner/director Overview or Settings.

Albums remains the existing `?tab=album` destination, now nested under Feed through accessible **Posts / Albums** links. Feed is the selected primary parent on both views. Album management, uploads, photo viewer, likes, comments, and existing role permissions remain unchanged. Links preserve modified clicks/new-tab navigation, copied URLs, reloads, and browser Back/Forward. Legacy owner Home links resolve to Overview; member Home links remain Home. Unsupported and unauthorized query destinations use role-safe fallbacks.

The live rail uses an opt-in minimal style: top-aligned navigation, quieter hover, one selected indicator, readable 16px labels, and no nested icon tiles. Existing branding, compact/expanded dimensions, crossfade, reduced-motion behavior, and keyboard access remain intact. Visual tooltip wrappers are disabled on this auto-expanding live Club rail: hover/focus already reveals the labels, and this prevents delayed Radix tooltip content from appearing after collapse. Shared sidebar tooltip support and default League/demo styling remain available and unchanged.

The mobile drawer uses the same filtered destinations and Feed parent selection, preserving Manage, Join Club QR, profile, and All Clubs controls. The light-mode Posts/Albums links have an opaque pale-green backing for reliable contrast over variable Club backgrounds. Feed/Album share a transition key to avoid duplicate links and keyboard focus loss during swaps.

## Changed production files

- `client/src/pages/ClubDashboard.tsx`: role/query-backed navigation, filtered desktop/mobile destinations, Feed child navigation, shared transition key, minimal rail opt-in and no redundant live tooltip wrappers.
- `client/src/lib/clubDashboardNavigation.ts`: typed destination policy, parent selection, safe query resolution, and URL builder.
- `client/src/components/club/ClubFeedNavigation.tsx`: accessible real-link Posts/Albums navigation.
- `client/src/components/club/ClubAlbumTab.tsx`: optional header-navigation slot; existing Album behavior retained.
- `client/src/components/club/ClubDashboardSidebar.tsx`: opt-in minimal navigation styling, with default sibling behavior preserved.

## Verification

| Check | Result |
| --- | --- |
| Focused Vitest suites | **246 passed across 12 suites** on final code |
| Browser navigation/permissions | **24 distinct desktop/mobile checks passed across scoped runs** |
| Final affected desktop owner rerun | **2/2 passed**, light and dark |
| TypeScript | Passed, zero errors |
| Production build | Passed |
| Full ESLint | Passed, zero errors / 222 existing warnings |
| Changed-file ESLint | Passed, zero errors / 65 existing warnings in the earlier scoped run |
| E2E spec ESLint | Passed |
| Managed preview restart | Clean startup; no TypeScript/LSP errors |
| Preview HTTP health | 200 |
| Diff integrity | `git diff --check` passed |

The combined Playwright run covered eight new navigation scenarios and sixteen existing permissions scenarios. It finished with 22 passing checks and two desktop owner screenshot assertions exposing a delayed tooltip. After the final live rail tooltip correction, both affected desktop owner scenarios passed. The other 22 passing cases were not redundantly rerun. No navigation or permission assertion was weakened.

Coverage includes owner/director/member boundaries, Settings deep links, member Home, account switching, director demotion, roster failure, unauthorized Manage redirects, private RSVP recovery boundaries, Posts/Albums selection, active Feed parent, reload, Back/Forward, keyboard Enter/focus, Album viewer access, and mobile overflow checks.

Only the exact development-only Vite reload error `WebSocket closed without opened.` is excluded from the new owner spec when its stack contains `/@vite/client:`; its origin was confirmed in the trace. Application page errors still fail that acceptance test.

## Evidence

Logs are saved outside the repository in `/home/ubuntu/club-nav-qa/`:

- `focused-tests-final.log`
- `browser-tests.log` (combined 22-pass/two-tooltip-failure run)
- `browser-desktop-final.log` (final two passing desktop owner cases)
- `typecheck-final.log`, `build-final.log`, `lint-final.log`
- `changed-file-lint.log`, `browser-lint.log`

Screenshots are saved in `docs/qa/club-navigation/`:

- `desktop-chromium-light-owner-navigation.png`
- `desktop-chromium-dark-owner-navigation.png`
- `desktop-chromium-light-albums.png`
- `desktop-chromium-dark-albums.png`
- `mobile-chromium-light-owner-navigation.png`
- `mobile-chromium-dark-owner-navigation.png`
- `mobile-chromium-light-albums.png`
- `mobile-chromium-dark-albums.png`

Visual inspection confirmed the five destinations and footer Settings, clear mobile grouping, Feed selection while viewing Albums, and readable new child navigation in light/dark modes. Existing light-mode Album header/background contrast issues remain outside this sidebar consolidation scope.

## Limits and release notes

Browser checks use controlled API/auth fixtures and a stubbed EventSource at 1280×720 desktop and 390×844 mobile. They validate rendered UI and role transitions, not authenticated production sessions or real backend writes. Existing API permission tests use isolated fixtures. No production records or sessions were created or modified.

No dependencies, server/schema changes, migrations, League/demo redesign, publishing, or unrelated historical TODO work were included. The unrelated full legacy test suite was not rerun. Generated Playwright failure artifacts were removed and baseline tracked test metadata restored.

Recommended next step: review the saved preview as a real Club owner and member, then publish through the project UI when satisfied.
