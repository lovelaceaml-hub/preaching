# Asset Sources

No external imagery is planned. The interface uses original layouts and text, one open-source icon family, and one open-source typeface.

| Asset | Source URL | Creator | License / terms checked | Download date | In-app use | Attribution required / supplied |
| --- | --- | --- | --- | --- | --- | --- |
| Lucide icons (planned) | https://lucide.dev/license | Lucide contributors | ISC license; recheck before implementation | Not downloaded | Single UI icon family | Preserve license notice as required |
| Instrument Sans variable font | https://github.com/Instrument/instrument-sans | Instrument Sans Project Authors; designed by Rodrigo Fuenzalida and Jordan Egstad | SIL Open Font License 1.1; checked July 28, 2026 | Loaded and self-hosted by `next/font` at build time | Partner scheduling experience only | Preserve the OFL and copyright notice with any redistributed font source; no in-app credit required |
| July 11 preaching UI prototype | Internal `Preaching app UI redesign.zip` | Anthony's prior app-design work | Project-owned internal reference | July 11, 2026 | Visual direction and interaction reference only; never shipped as production code | Not applicable |

## Notes

- The archived prototype uses Unicode symbols; production should replace them with accessible Lucide icons plus visible text where the icon is not universally understood.
- `next/font` avoids a runtime request to Google Fonts; the generated font files are served with the app.
