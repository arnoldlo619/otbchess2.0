# Existing application architecture

The application retains its React 19 / TypeScript / Vite frontend, Wouter routing, Express REST backend and existing Drizzle/MySQL persistence. Existing dependencies and framework configuration remain unchanged.

## Tournament setup presentation

`client/src/components/TournamentWizard.tsx` owns the existing full-screen setup dialog, desktop contextual hero, responsive header, scrollable form and pinned action footer. Its existing state and domain helpers continue to handle mode selection, defaults, drafts, validation, creation and confirmed sharing.

This refinement changes presentation only. The right panel uses a centered 48rem content rail for the context header, settings categories, form and desktop actions, with 20px mobile / 48px tablet / 64px desktop / 80px wide-desktop outer gutters. Segmented field cards retain their current rounded style, readable inputs and brand colors, with 20px mobile / 24px larger-screen padding and a quieter shadow. Related labels stay adjacent to their input rather than becoming separate spaced sections.

The existing green/cream palette, Clash Display heading typography, theme variants, sidebar proportions, category scrolling, keyboard interaction and reduced-motion behavior remain in place. No new wizard steps, routing, APIs, persistence mechanisms or dependencies are introduced.
