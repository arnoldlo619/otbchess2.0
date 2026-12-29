# Existing application architecture

The application retains its React 19 / TypeScript / Vite frontend, Wouter routing, Express REST backend and existing Drizzle/MySQL persistence. Existing dependencies and framework configuration remain unchanged.

## Tournament setup presentation

`client/src/components/TournamentWizard.tsx` owns the existing full-screen setup dialog, desktop contextual hero, responsive header, scrollable form and pinned action footer. Its existing state and domain helpers continue to handle mode selection, defaults, drafts, validation, creation and confirmed sharing.

Quickstart uses six guided setup screens followed by the existing server-confirmed share screen. It reuses SegmentedOnboardingStep controls for name/cover, date/venue, competition, clock, ratings and review. A persistent ordered header permits backward navigation without skipping unfinished selections. Step-local validation and focus management guide progression; only final explicit creation invokes the unchanged identity-freezing and acknowledgment path. Drafts record a Quickstart flow version so older one-screen drafts retain their settings without misinterpreting their progress index, while frozen attempts always reopen sharing.

The right panel retains a centered 48rem content rail for the context header, step navigation, form and desktop actions, with 20px mobile / 48px tablet / 64px desktop / 80px wide-desktop outer gutters. Segmented field cards retain their current rounded style, readable inputs and brand colors, with 20px mobile / 24px larger-screen padding and a quieter shadow. Related labels stay adjacent to their input rather than becoming separate spaced sections.

The existing green/cream palette, Clash Display heading typography, theme variants, sidebar proportions, mobile navigation scrolling, keyboard interaction and reduced-motion behavior remain in place. Other mode flows, routing, APIs, persistence infrastructure and dependencies are unchanged.
