# Asset Sources

Last reviewed: August 9, 2026 (design record refreshed)

> **Historical/design record:** The asset inventory supports the approved visual
> directions. For live routes, release status, and authentication use
> [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md).

No external imagery is planned. The interface uses original layouts and text, one open-source icon family, and one open-source typeface.

The two required Companion suggestion rounds, exact candidate links, license
links, performance notes, responsive behavior, and finalists are recorded in
[`DESIGN-CANDIDATES.json`](DESIGN-CANDIDATES.json). Worship’s separate
all-category relevance decision is recorded in
[`WORSHIP-DESIGN-CANDIDATES.json`](WORSHIP-DESIGN-CANDIDATES.json);
`npm run design:worship:contract` validates it before Worship references can be
frozen.

| Asset | Source URL | Creator | License / terms checked | Download date | In-app use | Attribution required / supplied |
| --- | --- | --- | --- | --- | --- | --- |
| Lucide icons (planned) | https://lucide.dev/license | Lucide contributors | ISC license; recheck before implementation | Not downloaded | Single UI icon family | Preserve license notice as required |
| Instrument Sans variable font | https://github.com/Instrument/instrument-sans | Instrument Sans Project Authors; designed by Rodrigo Fuenzalida and Jordan Egstad | SIL Open Font License 1.1; checked July 28, 2026 | Loaded and self-hosted by `next/font` at build time | Partner scheduling experience only | Preserve the OFL and copyright notice with any redistributed font source; no in-app credit required |
| July 11 preaching UI prototype | Internal `Preaching app UI redesign.zip` | Anthony's prior app-design work | Project-owned internal reference | July 11, 2026 | Visual direction and interaction reference only; never shipped as production code | Not applicable |
| Companion Path direction gallery | Original project work at `/companion-directions` | Anthony and OpenAI Codex | Project-owned | July 29, 2026 | Phone/desktop decision record; no external images | Not applicable |
| Companion Path clickable approval model | Original project work at `/companion-directions/companion-path` | Anthony and OpenAI Codex | Project-owned | July 29, 2026 | Approved journey, important states, and fidelity references; no external images | Not applicable |
| Worship Duty direction gallery | Original project work at `/worship-directions` | Anthony and OpenAI Codex | Project-owned | July 29, 2026 | Command Board, Service Timeline, and Department Desk comparison; no external images | Not applicable |
| Worship Duty clickable approval models | Original project work under `/worship-directions/*` | Anthony and OpenAI Codex | Project-owned | July 29, 2026 | Fictional phone/desktop coordinator and member journeys plus important states | Not applicable |
| Service Timeline approved direction | Original project work at `/worship-directions/service-timeline` | Anthony and OpenAI Codex | Project-owned | July 29, 2026 | Frozen Worship phone/desktop direction and state references | Not applicable |
| Study Rooms direction gallery | Original project work at `/rooms-directions` | Anthony and OpenAI Codex | Project-owned | July 31, 2026 | Open Span, Quiet Ledger, and Service-Day Chapters comparison with fictional data | Not applicable |
| Study Rooms clickable direction models | Original project work under `/rooms-directions/*` | Anthony and OpenAI Codex | Project-owned | July 31, 2026 | Phone/desktop member, coordinator, and state review before approval | Not applicable |

## Notes

- The archived prototype uses Unicode symbols; production should replace them with accessible Lucide icons plus visible text where the icon is not universally understood.
- `next/font` avoids a runtime request to Google Fonts; the generated font files are served with the app.
- Worship Duty deliberately uses no external illustration, photography, video,
  icon set, font, template, or motion package beyond the existing Instrument
  Sans and Lucide system. Its direction-specific character comes from
  composition and material rules.

## LV Zion App Section 1A asset decision

Reviewed: August 28, 2026. No new photography, illustration, template, motion package, or external component was adopted for the three LV Zion directions. Current LV Zion is selected, while Service Ledger and Open Index remain rejected alternatives.

| Asset or source | Decision | License or source note | Runtime note |
| --- | --- | --- | --- |
| Existing Lucide package | Retained for production; not a new candidate | Current official license checked August 28, 2026 at [lucide.dev/license](https://lucide.dev/license). Lucide is ISC, with listed Feather-derived icons under MIT. | Use the existing package only. No new icon dependency is added. |
| Public Sans | Stitch-only working stand-in | Used by the approved Stitch design system for screen generation. It is not adopted into production. | Production remains Instrument Sans. No runtime font download. |
| Photography | Not adopted | No real-person photo is needed for a fictional member or administrator direction. | No image request or image storage. |
| Illustration | Not adopted | Neutral service hierarchy and text carry the direction. Church or cross imagery is outside the Section 1A boundary. | No illustration asset. |
| Templates and components | Not adopted | Existing product primitives are sufficient; no new external component performs a needed job. | No new component bundle. |
| Motion package | Not adopted | Only functional state feedback is needed and it must respect reduced motion. | No motion runtime dependency. |

The six local HTML and PNG files under `docs/design/lv-zion-app` are design evidence, not production assets. The Service Ledger and Open Index packages preserve their Stitch screen IDs as rejected alternatives. Current LV Zion is a local repository-derived package that uses the existing design tokens and member-home structure. Generated evidence was audited for forbidden religious imagery and remote identity assets. The local HTML exports use neutral service symbols and fictional text initials, and all six PNGs were re-rendered from the corrected local exports. Production UI remains unchanged.
