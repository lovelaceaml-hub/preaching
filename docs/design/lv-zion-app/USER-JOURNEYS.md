# LV Zion App Section 1A user journeys

Status: selected Current LV Zion journey contract, approved by Anthony on August 28, 2026. These journeys use fictional September 2026 data only. Production UI remains unchanged.

## Member first success

Fixture: Jordan Sample, Casey Sample, or Avery Sample. The names are fictional and must not be replaced with real member data in design evidence.

1. The member opens the LV Zion App home surface on a phone, desktop browser, or installed PWA.
2. The page identifies the account state in plain language. A ready account says access is managed by an administrator.
3. The member scans the module access list: Worship is Available, Study Rooms is a Read-only schedule, and Preaching is Coming soon.
4. The member sees the next useful service action. Depending on the direction, it is a duty card, a current-attention panel, or a next-for-you workspace.
5. The member chooses a labeled action such as View my duty, Open Worship, or Review duty.
6. The result confirms the action in nearby text and leaves a useful return or calendar action available.

Success means the member can explain account readiness, module access, and the next action without seeing a server detail or a promise of access. Current LV Zion keeps the existing account context, service statement, and module card hierarchy on both phone and desktop.

## Direction decision

Anthony selected Current LV Zion on August 28, 2026 after rejecting Service Ledger and Open Index as alternatives. His exact feedback was: "I acutally dont really like any of those designs. I like how it currently is designed". The selected direction records the current repository design language and member-home hierarchy. Production UI remains unchanged.

## Member alternate states

### Loading

Keep the page title, account landmark, and module labels present. Announce that the next duty or current attention is loading. Do not present a fabricated duty, a stale success message, or a blank shell that changes the reading order when data arrives.

### Empty

Show the account state and all module states, then explain that no duty is assigned or no current attention item exists. Offer the next safe action, such as checking the read-only schedule or returning to modules. Do not imply that an empty state is an error.

### Recoverable error

Retain the last safe account and module context. State that the service information could not be refreshed, provide a Retry action with a 44px target, and do not clear a member's in-progress work. The error message must not disclose credentials, identifiers, or raw backend details.

### Success

Confirm the member action in text, keep the relevant module name visible, and expose the next useful action. A green or terracotta color may reinforce the state but never carries the meaning by itself.

## Administrator start

Fixture: the administrator entry is a role-free fictional state until server authority is confirmed. The member names above never appear in an administrator design fixture.

1. An authorized administrator chooses the visible Administrator entry from the member home surface.
2. The server confirms platform-wide responsibility before the area opens. A client-only role flag is not sufficient.
3. The landing area shows one responsibility zone for account access and module work. It does not expose later lifecycle implementation in Section 1A.
4. The administrator can understand which accounts, grants, and module states require later work, without changing a real record from a design direction.
5. If authority is absent or expires, the surface explains the restriction and returns to the member-safe home state.

Administrator start success means the authorized person reaches one bounded responsibility area and understands its scope. Section 1A does not implement grants, account lifecycle, support mode, deletion, or migration controls.

## Shared boundaries

- Worship is the only fictional active service action in these directions.
- Study Rooms is read-only schedule content. No booking, edit, or management behavior is implied.
- Preaching is Coming soon and does not expose a route, content, or action.
- Account access is managed by the administrator. Registration and authentication remain existing server contracts.
- The Firebase Worship Duty app remains the temporary schedule authority during transition. No direction changes that authority.
- No design direction may display real names, real schedules, contact details, photos, credentials, raw production records, or unredacted exports.

## Surface priorities

On phone, the next useful member action comes before secondary explanation and all actions remain reachable without horizontal scrolling. On desktop, a rail, directory, or responsibility area may add orientation but cannot bury the next action. In the installable PWA, the shell, identity, labels, and safe offline or recoverable-error state remain recognizable while network data is unavailable.

## Accessibility contract

The journeys target WCAG 2.2 AA. Every action has a text label or accessible name, keyboard focus is visible, reading order is logical, status changes are announced without relying on color, the interface reflows at 200% text size, and reduced motion is respected. Touch controls target 44px where practical. No journey requires drag, hover, emoji, or an icon-only interpretation.
