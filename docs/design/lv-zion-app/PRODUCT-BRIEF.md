# LV Zion App Section 1A product brief

Status: Current LV Zion is the selected Section 1A direction, approved by Anthony on August 28, 2026. Production UI remains unchanged.

## Product foundation

LV Zion App is a calm service utility for members and future administrators. The first release direction must make account readiness, module access, and the next useful service action understandable without requiring a member to know the underlying platform.

The product keeps the existing Vercel and Supabase foundation. The visible product name is LV Zion App. The design family is calm service utility: warm paper surfaces, slate text, restrained terracotta action color, evergreen status color, clear rules, useful whitespace, and one coherent neutral icon family.

## First success

### Member

Member first success is: understand the account state and module access, then reach the next useful service action. The home surface therefore explains whether the account is ready, names each module state, puts the next duty or current attention item in reach, and never implies access that the server has not granted.

### Administrator

Administrator start is: enter one platform-wide responsibility area and see account, access, and module work without touching later lifecycle implementation. Administrator entry is visible only as a future contract and remains server-authority-gated. Section 1A does not implement administrator workflows or grant authority from the client.

## Module contract

| Module or area | Section 1A contract |
| --- | --- |
| Worship | Available in the fictional fixture and reached through a clear service action. |
| Study Rooms | Read-only schedule. No booking or manage action is implied. |
| Preaching | Visible as Coming soon. No route or content is implied. |
| Administrator | Future server-authority-gated entry. No client-only permission inference. |

All schedule content is fictional September 2026 data. Fixtures use Jordan Sample, Casey Sample, or Avery Sample only. No real names, real records, credentials, profile photos, contact data, or production exports may appear in source, screenshots, HTML evidence, tests, or review payloads.

## State contracts

- Loading preserves the page landmark, module names, and reading order while announcing that the next useful content is loading.
- Empty preserves account and module context, then explains that no duty or current attention item is assigned. It does not look like a broken page.
- Recoverable error preserves the last safe layout and visible status, names the problem in plain language, and offers a retry. A refresh never clears in-progress member work.
- Success confirms the action in nearby text and leaves the next useful action available. Color never carries the state by itself.

## Platform priorities

| Surface | Priority |
| --- | --- |
| Phone | Primary member surface. One clear reading path, 44px preferred controls, visible module state, and a reachable next action without horizontal scrolling. |
| Desktop | Persistent landmarks for frequent use. Use a rail, directory, or workspace only when it improves orientation and keeps the member action visible. |
| Installable PWA | Preserve the existing app identity, offline-safe shell, and responsive reflow. Do not add a runtime font download or a new external asset dependency. |

## Accessibility and privacy

- Target WCAG 2.2 AA with semantic landmarks, readable contrast, visible keyboard focus, logical tab order, labels on icon controls, 200% zoom and reflow, and text alternatives for every status.
- Prefer 44px touch targets on phone. Never require drag, hover, color, or an unexplained icon to complete a task.
- Respect prefers-reduced-motion. Motion is limited to functional state feedback.
- Use production Instrument Sans when implementation begins. Public Sans appears only as the Stitch working stand-in in the Section 1A evidence and is not a production dependency.
- Use the existing Lucide package in production. No new component library, photo, illustration, template, motion package, or external asset is adopted.

## Protected behavior

Authentication, module grants, schedule authority, audit records, and real member data remain governed by the existing server contracts. New accounts start with no module access. The Firebase Worship Duty app remains the temporary schedule authority during transition. No production route, database, auth policy, Firebase deployment, Vercel deployment, or release decision is part of Section 1A.

## Direction choice

The three direction contracts are recorded in [DESIGN.md](../../DESIGN.md) and in each direction's `direction.json`. Current LV Zion is selected. Service Ledger and Open Index are rejected alternatives, and all three remain genuinely distinct records.

Anthony's exact direction feedback was: "I acutally dont really like any of those designs. I like how it currently is designed". He selected Current LV Zion on August 28, 2026. The selected evidence preserves the existing member-home hierarchy and design language without changing production UI.
