# Landing navigation typography

The homepage hero subtitle reads "For the Chess Clubs." Keep its existing H2 semantics, responsive typography, spacing and entrance animation. Page title, description and keyword metadata remain unchanged.

The landing page's main header and footer links use a consistent responsive type scale: 16px on mobile and tablet, and 18px at viewport widths of 1024px and above. The header uses its existing mobile drawer below 768px.

Keep footer category labels, brand text, copyright and attribution at their existing sizes. Preserve existing link labels, destinations, layout, colors, hover behavior, logo assets and animations. This change is landing-only; shared application headers and unrelated pages retain their existing typography.

## Chess.com integration background

The "Play Online, Improve OTB" section uses the existing lightweight, first-party chess loop rather than depending on YouTube embedding. Only reveal the video after actual playback starts; retain a local still image if media loading or autoplay fails. Load and play the decorative loop only while visible, pause it offscreen or in a hidden document, and use the still image for reduced motion. Fill the section responsively without changing its text, theme overlays, lookup controls or profile flow.

## Tournament setup presentation

Refine, rather than redesign, the existing wizard. Align the desktop context label, Quickstart settings navigation, form content and footer actions to one centered 48rem content rail with consistent responsive gutters. Reduce excessive card padding and shadow, keep labels close to their fields, and preserve readable typography, visible focus, 44px action targets, mobile category scrolling and accessible sticky actions.

Preserve the existing hero/sidebar, modes, Quickstart one-screen setup and optional categories, all fields and defaults, draft recovery, validation, creation acknowledgments and share/advance behavior. No backend, schema or tournament workflow changes.

References: [Carbon forms](https://www.carbondesignsystem.com/building-blocks/core/patterns/forms) recommends consistent key alignments, grouped controls and restrained contained-form spacing. [USWDS step indicator](https://designsystem.digital.gov/components/step-indicator/) distinguishes navigable controls from progress and calls for explicit headings; keep the existing optional category navigation rather than introducing a new stepper.
