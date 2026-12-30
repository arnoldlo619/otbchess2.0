# Landing navigation typography

The homepage hero subtitle reads "For the Chess Clubs." Keep its existing H2 semantics, responsive typography, spacing and entrance animation. Page title, description and keyword metadata remain unchanged.

The landing page's main header and footer links use a consistent responsive type scale: 16px on mobile and tablet, and 18px at viewport widths of 1024px and above. The header uses its existing mobile drawer below 768px.

Keep footer category labels, brand text, copyright and attribution at their existing sizes. Preserve existing link labels, destinations, layout, colors, hover behavior, logo assets and animations. This change is landing-only; shared application headers and unrelated pages retain their existing typography.

## Chess.com integration background

The "Play Online, Improve OTB" section uses the existing lightweight, first-party chess loop rather than depending on YouTube embedding. Only reveal the video after actual playback starts; retain a local still image if media loading or autoplay fails. Load and play the decorative loop only while visible, pause it offscreen or in a hidden document, and use the still image for reduced motion. Fill the section responsively without changing its text, theme overlays, lookup controls or profile flow.

## Tournament setup presentation

Refine, rather than redesign, the existing wizard. Align the desktop context label, Quickstart step navigation, form content and footer actions to one centered 48rem content rail with consistent responsive gutters. Retain restrained card padding and shadow, labels close to fields, readable typography, visible focus, 44px action targets, mobile navigation scrolling and accessible sticky actions.

Quickstart guides hosts through Name & cover, Date & venue, Competition, Clock, Ratings, then Review & create. There is no collapsed Edit settings section or shortcut to create before reviewing selections. Continue advances one screen, Back preserves choices, and earlier steps remain accessible from the persistent header. Show the current step and focus its heading after navigation; respect reduced motion. Keep the date, venue, description and club link together. Creation requires an explicit final button activation, not Enter in a field or a swipe.

Preserve the existing hero/sidebar design, all modes, fields and defaults, draft recovery, validation, immutable creation attempts, acknowledgments and share/advance behavior. Existing unfinished Quickstart drafts retain their choices and enter the guided flow; frozen attempts restore directly to confirmed/pending sharing. Large Event, Quads, Schedule and Multi-Tournament Brackets retain their existing flows. No backend, schema, dependency or post-creation tournament workflow changes.

References: [Carbon forms](https://www.carbondesignsystem.com/building-blocks/core/patterns/forms) recommends consistent key alignments, grouped controls and restrained contained-form spacing. [USWDS step indicator](https://designsystem.digital.gov/components/step-indicator/) distinguishes navigable controls from progress and calls for explicit headings. The navigable header and sticky primary action remain separate.

## Club event creation

Club owners and directors can create Club Meetups or Club Tournaments. Remove Puzzle Relay from creation and active gameplay, including rejecting new relay creation and relay start/attempt requests server-side. Preserve existing event records, historical type metadata and stored sessions; no data deletion or schema migration is requested. Member permissions and unrelated club pages remain unchanged.

The event-type chooser shows both supported options fully, stacked on mobile and side by side on desktop, without a hidden horizontal carousel. Follow the Eventbrite event-builder reference's clear setup navigation, grouped essential details and persistent primary action while retaining ChessOTB's existing branding, typography and light/dark themes.

Club Meetup creation guides owners through Event details (title, optional description and cropped cover), Date & place (local date/time, venue/address and existing one-time/weekly/biweekly/monthly cadence), then Review & publish. Back and earlier-step navigation preserve choices. Show readable labels, inline validation, accessible keyboard focus, 44px controls and mobile-safe sticky actions. Only the final explicit Publish action creates events. Keep the canonical server-confirmed creation, recurrence generation, feed callback and redirect to the created event, with an honest retryable failure state. Club Tournament continues into the existing tournament setup unchanged.

Design reference: [Eventbrite creating an event](https://mobbin.com/flows/864b8936-698a-4f41-a935-629c6de23ac5?tab=screens), including [the grouped event builder and preview](https://mobbin.com/screens/809bf39f-8305-4ecb-b2ae-be967286b051). Borrow interaction hierarchy, not Eventbrite branding or unsupported ticket/payment features. No new dependencies, payments, schema changes, production test writes or unrelated cleanup.

## Demo league landing

Users entering `/league-demo` first see Standings with Bracket Display selected. Preserve the existing bracket design, Standings Table toggle, other demo tabs and all live-league landing behavior.

## Tournament roster CSV import

The director's existing CSV importer accepts `name,username` with optional `elo`, via file upload or paste. Preserve comma/tab formats, optional/reordered headers, quoted fields and existing username-based upserts. Validate supplied ratings as whole numbers in 100–3500. For a new player without ELO, use the existing Chess.com lookup and selected Rapid/Blitz rating policy; disclose the established 1200 fallback for accounts with no ratings. For an existing player with omitted ELO, retain their current rating. Keep supplied names and explicit ratings.

Only explicit import adds or updates players through existing director callbacks. Block duplicate clicks and conflicting controls during bounded-concurrency lookups. Keep failed/invalid rows readable and retryable without re-importing successful rows or inventing ratings on lookup failure. Preserve tournament results, round pairings, registration/late-entry policies and server-save behavior. No dependencies, schema changes, real test-data writes or unrelated UI redesign.
