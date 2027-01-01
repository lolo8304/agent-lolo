---
description: Style responsive React interfaces with Tailwind CSS using consistent tokens, compact layouts and accessible interaction states.
triggers: tailwind, tailwindcss, tailwind css, utility css
---
# Style with Tailwind CSS

Inspect the installed Tailwind version, CSS entry point, theme and component conventions first. Use configuration and syntax supported by that version; do not mix setup instructions from different major versions. Preserve the existing design system.

## Consistent styling

- Reuse theme tokens for spacing, typography, colors, borders and radii. Prefer the existing scale over accumulating arbitrary pixel values. Extract repeated meaningful components before inventing a large class abstraction.
- Keep complete class names statically discoverable. Map variants to complete class strings rather than interpolating partial utility names. Use the project's existing class-composition helper if present.
- Design compact groups with grid/flex and gap. Use padding for component interiors and gap for siblings instead of stacking unrelated margins. Keep one clear owner for spacing between sections.
- Use a restrained type scale and surface hierarchy. Favor alignment, whitespace and subtle dividers over a card around every element. Reserve strong color for primary actions and meaningful status.
- Include hover, focus-visible, disabled, invalid and selected states as applicable. Pair status colors with text or icons. Preserve contrast and focus visibility in every supported theme.

## Responsive behavior

Build for narrow screens and add layout changes when content needs them. Use min-w-0 in shrinking flex/grid children, allow meaningful wrapping and constrain long text without hiding essential content. Avoid fixed heights that clip enlarged text or translated labels.

Prefer tabs and horizontal comparison tables for related views and repeated structured data, following the compact UI/UX skill. Keep table semantics, explicit columns and deliberate overflow on small screens. Do not make the whole page horizontally scroll to accommodate one table.

Use reduced-motion preferences for nonessential animation. Use the project's actual icon set and font resources rather than adding dependencies for decoration.

Check the rendered result at narrow and wide widths, with realistic long and empty content. Verify keyboard focus and overflow behavior. Run the existing build to catch unavailable utilities and invalid configuration; report visual checks that could not be performed.
