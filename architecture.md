# Existing application architecture

The application retains its React 19 / TypeScript / Vite frontend, Wouter routing, Express REST backend and existing Drizzle/MySQL persistence. Existing dependencies and framework configuration remain unchanged.

## Tournament setup presentation

`client/src/components/TournamentWizard.tsx` owns the existing full-screen setup dialog, desktop contextual hero, responsive header, scrollable form and pinned action footer. Its existing state and domain helpers continue to handle mode selection, defaults, drafts, validation, creation and confirmed sharing.

Quickstart uses six guided setup screens followed by the existing server-confirmed share screen. It reuses SegmentedOnboardingStep controls for name/cover, date/venue, competition, clock, ratings and review. A persistent ordered header permits backward navigation without skipping unfinished selections. Step-local validation and focus management guide progression; only final explicit creation invokes the unchanged identity-freezing and acknowledgment path. Drafts record a Quickstart flow version so older one-screen drafts retain their settings without misinterpreting their progress index, while frozen attempts always reopen sharing.

The right panel retains a centered 48rem content rail for the context header, step navigation, form and desktop actions, with 20px mobile / 48px tablet / 64px desktop / 80px wide-desktop outer gutters. Segmented field cards retain their current rounded style, readable inputs and brand colors, with 20px mobile / 24px larger-screen padding and a quieter shadow. Related labels stay adjacent to their input rather than becoming separate spaced sections.

The existing green/cream palette, Clash Display heading typography, theme variants, sidebar proportions, mobile navigation scrolling, keyboard interaction and reduced-motion behavior remain in place. Other mode flows, routing, APIs, persistence infrastructure and dependencies are unchanged.

## Club event creation

Extract the event-type chooser from ClubDashboard's obsolete relay-only details form into a small ClubEventTypePicker. A shared ClubEventSetupLayout provides a full-viewport accessible setup surface, brand header, desktop progress rail/mobile progress navigation, constrained content width and persistent actions. Reuse the existing ThemeContext, Lucide icon family, Tailwind utilities and useAccessibleOverlay rather than adding UI dependencies.

ClubMeetupWizard owns three local guided steps and reuses existing createPersistedClubEvent/createPersistedRecurringEvents, cover cropper and completion callback. Step validation checks title and valid ordered same-day local date/times before review; empty end time remains optional. Navigation does not submit; only an explicitly activated final Publish button starts persistence. Preserve the existing weekly default and supported recurrence horizons, make recurrence visible on review, and keep errors in context with retry available. No new ticketing or payment behavior.

Puzzle Relay is retired at new-event creation and gameplay mutation API boundaries and removed from meetup-page active session rendering. Legacy type parsing, stored event/session schema and read access remain for non-destructive compatibility; existing events are not converted to another mode or deleted. Changes are limited to event setup and this retirement.

## Demo league landing

`LeagueDemo.tsx` initializes its local `activeTab` to `standings` and `standingsView` to `bracket`, rendering the existing LeagueBracket immediately on entry. Existing tab handlers and live LeagueDashboard initialization remain unchanged; no routing, storage or API changes are needed.

## Tournament roster CSV import

`rosterCsv.ts` uses the already-installed Papa Parse for standard CSV/TSV quoting, header mapping, strict supplied-rating validation and normalized username deduplication. Missing ELO is represented explicitly, not rejected or silently converted to zero. `AddPlayerModal` resolves missing new-player ratings through existing playerLookup helpers with bounded concurrency, preserves omitted existing ratings, and submits through unchanged onAdd/onBulkUpsert callbacks. An import busy guard prevents repeat activation/closing or source changes; successful rows are removed from both source and preview while failed rows remain for retry. Existing director state owns all roster and tournament persistence.
