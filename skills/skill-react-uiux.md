---
description: Design and refine compact React pages with concise copy, tabs, horizontal data tables and deep links that preserve browser Back and Forward behavior.
triggers: uiux, ui ux, ui design, ux design, compact ui, less spacing, tabs, deep links, browser back
---
# Design compact, navigable React UI

For a design-only review with no source or framework API to inspect, give concise prose corrections. Avoid illustrative code fragments with undefined types, invented APIs or unverified syntax; provide implementation code when the task supplies enough context to make it valid.

Use this skill when creating or improving React page layouts, navigation and interaction design. Follow the product's existing visual language and component library. Default to useful density, clear hierarchy and concise copy; preserve explicit user requirements and accessibility.

## Required navigation decisions

When proposing page/tab navigation, explicitly explain both history operations: push for deliberate page/tab changes, replace for transient typing or canonicalization. The router must derive the selected view from the URL on initial entry, reload, Back and Forward; do not stop at saying links should exist. Preserve unrelated query parameters. These decisions belong in a design review as well as an implementation.

## Compact visual hierarchy

- Put the page title, necessary context and primary action in a compact header. Show useful content promptly; avoid oversized hero sections in working applications.
- Use restrained section gaps, aligned edges and consistent spacing. As a starting point on a 4px scale, try 8–12px within related groups, 16–24px between sections and 16–24px page padding; adjust for content and existing tokens.
- Prefer a small type scale, subtle borders and one clear accent. Avoid nested cards, repeated section headings, decorative badges and large empty containers.
- Remove descriptions that repeat headings or explain obvious controls. Use short, concrete action labels. Show supporting instructions only when they affect a decision or prevent a likely mistake.
- Omit redundant visible labels only when context is unambiguous. Keep programmatically associated form labels and accessible names; placeholders do not replace labels. Give unfamiliar icon actions visible text or a discoverable explanation.
- Compact spacing must preserve readable text, adequate hit areas, visible focus and comfortable keyboard/touch use. Do not compress the UI by making essential text or controls tiny.

## Prefer tabs and horizontal tables

- Use more tabs for related peer views so users can switch context without growing one long vertical page. Give tabs concise labels and a clear selected state. Avoid excessive or deeply nested tab groups; keep information that must be compared visible together.
- Use horizontal data tables for repeated structured records and comparisons: one record per row, attributes in columns, aligned headers and numeric values, and concise row actions. Avoid a tall stack of cards repeating the same labels.
- Put search, filters, counts and view actions into a compact toolbar when they fit. Use pagination or appropriate virtualization for large collections rather than rendering an unbounded vertical list.
- On narrow screens, keep tabs discoverable and give wide tables their own horizontal overflow region. Preserve table headers and access to important columns/actions. Choose a compact alternative only when it makes the actual task easier.
- Use route links styled as tabs for page navigation. For panels within a page, use accessible tab semantics, keyboard navigation and focus behavior, preferably through the existing accessible component library.

## Deep links and browser history on every page

- Every page and meaningful nested view must have a stable URL that opens directly and survives reload. Encode selected tabs, resource IDs and navigable filters, sort and pagination in route segments or query parameters as appropriate.
- Treat the URL as the source of truth for navigable state. Parse and validate it on initial load and on history changes; handle missing, invalid and obsolete values with a predictable default or a useful not-found state.
- Use the framework router and real links for navigation. Preserve link copying, opening in a new tab and modifier-click behavior. Do not substitute click-only divs or local state changes for navigation.
- Push history entries for meaningful page/tab/view changes so browser Back returns to the previous view and Forward restores it. Use replacement for canonicalization or transient edits such as each keystroke in a search field; commit deliberate searches according to the product's navigation behavior.
- Preserve relevant query parameters when changing tabs or filters. Reset dependent state such as page number only when the change warrants it. Avoid URL/state synchronization effects that loop or create duplicate history entries.
- Support direct requests to nested routes through the existing server/framework routing or SPA fallback. Keep secrets and sensitive form values out of URLs; temporary field edits, hover and focus need not become URL state.
- Restore appropriate focus and scroll on navigation using router conventions. When a detail dialog represents a navigable resource, provide a direct URL and ensure closing it works both after in-app navigation and direct entry without blindly calling Back into another site.

## Verify the actual experience

Inspect realistic populated, empty, loading and error states at desktop and mobile widths. Check long labels, table overflow, keyboard navigation, focus and primary actions. Verify each new page/tab URL by direct entry and reload, then navigate through multiple views and use Back and Forward to confirm the URL and rendered state agree. Verify nested-link serving and query-state restoration. Use existing interaction tests for behavior that can regress; do not claim browser verification if it was unavailable.

## Keep navigation advice internally consistent

Choose the existing router as the sole owner of navigable state. Derive the selected tab from its current location/search parameters and navigate through its real links/API. Do not add a local tab-state effect that calls history.replaceState: it competes with the router and can leave Back/Forward showing stale panels. Avoid mixing path, hash and query routing strategies without an actual framework requirement.

Use stable, validated tab identifiers. Push a history entry when a user deliberately changes a page/tab; replace only transient edits or canonical defaults. A standalone replaceState call does not subscribe to Back/Forward. If no router exists and native history is deliberately used, implement both URL initialization and popstate synchronization with listener cleanup; do not present a write-only history effect as a complete solution.

In a review without framework information, explain these invariants instead of inventing hooks or navigate signatures. Distinguish suggested verification from checks actually performed. Confirm the same selected view after direct entry, reload, Back and Forward, and preserve unrelated query parameters.

Concise copy does not mean removing labels wholesale. Retain associated form labels (visible unless equivalent context truly makes them redundant) and accessible names for every control. Unfamiliar icon actions also need a discoverable explanation. Do not reduce this requirement to labels only for unfamiliar icons. Wide tables need horizontal scrolling so all columns and actions remain reachable; do not hide their overflow.
