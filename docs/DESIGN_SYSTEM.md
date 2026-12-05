# PropIT design system

PropIT uses a forest-and-ivory palette, an editorial display face and a map-first discovery layout. Manrope supports compact headings. DM Sans is used for body text and controls. Display headlines can use the editorial serif. Financial values, counts and measurements use tabular numerals.

## Foundations

| Purpose | Light | Dark |
| --- | --- | --- |
| Canvas | `#f8f7f3` | `#111815` |
| Raised surface | `#ffffff` | `#19231e` |
| Text | `#18221d` | `#f4f5ef` |
| Secondary text | `#52615a` | `#bdd0c4` |
| Forest action | `#143d32` | `#a5d6b9` |
| Selection surface | `#dce8df` | `#293d33` |
| Focus | `#34785c` | `#a5d6b9` |
| Gold accent text | `#7b5e2f` | `#d1b67c` |

Tokens live in [`src/app/tokens.css`](../src/app/tokens.css). Tailwind utilities and component styles use the same semantic palette. Theme selection follows the browser appearance on the public site and in the Command Center. The component preview also lets you switch appearance. The vector basemap has its own contrast-checked palettes.

Use the shared content width and fluid gutters for aligned pages. Keep primary touch targets at 44 px. Give interactive controls visible focus and readable names. Use text to communicate status even when color is present. Keep numerical values aligned and always show units. Core token text pairs measured at least 5.22:1 in both themes. The checked boundary and focus pairs exceed 3:1. WCAG 2.2 AA is the accessibility target for complete journeys. [W3C contrast requirements](https://www.w3.org/TR/WCAG22/#contrast-minimum)

## Working components

- `Button` and `IconButton` provide shared action variants and disabled states. `IconButton` requires an accessible label.
- `StatusBadge` provides semantic feedback for operations. `QualityBadge` describes the scope of the data. Sample inventory is labeled in the global banner and the redesigned property cards omit live verification badges in preview and demo.
- `Feedback` presents empty and error feedback with an optional real action. Use skeletons with a loading label for asynchronous content.
- `DeveloperCard` is shared by the homepage and directory. Its project count is calculated from the current catalogue. Property cards keep details, comparison, shortlist and map actions accessible as separate controls.
- The header links to Buy, Rent, Projects, Localities, Developers and Insights. The command search remains visible at phone widths. The mobile disclosure supports Escape and returns focus to its trigger.
- `/design-system` in preview mode shows both themes, sample status semantics, focusable controls, a working modal and feedback states. Production and demo return 404 for this internal route.

Newer controls should extend existing patterns. The current component preview exercises a subset of the brief. Full component and layout coverage, browser and assistive-technology checks across all routes, and partner workspace layouts remain part of milestone acceptance.
