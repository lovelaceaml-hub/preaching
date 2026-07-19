# Preaching Partner Scheduling — Product Brief

## Product

- **Name:** LV Preaching — Preaching Partner Scheduling
- **Audience:** Members, unit leaders, group leaders, and the app admin across church age groups such as Male Adult, Female Adult, and Female Young Adult.
- **Problem it solves:** The current app collects free-text sign-ups but cannot maintain the church's age-group → group → unit structure, place invitees automatically, persist intentional preaching pairs, or collect weekday confirmations.
- **First successful moment:** The Saturday meeting has succeeded when a leader can see everyone in the age group, pair two available members—normally inside the same group but across groups when needed—choose the day/time/location, publish the coming week, and later see whether both partners are still going.

## Main tasks

1. App admin manages any number of age groups, groups, and units, and appoints or replaces group leaders without code changes.
2. Group and unit leaders send scoped invitations; accepting an invite automatically joins the correct age group, group, optional unit, and role.
3. Leaders plan the next Monday–Thursday week on Saturday, including time, partner, and location.
4. Members see all groups inside their own age group, post availability, and confirm during the week that they are still available and going with their partner.

## Constraints

- **Devices / context of use:** Mobile-first for invitation acceptance, member availability, and weekday confirmation; detailed phone/tablet/desktop planning workspace for Saturday. Prime Time remains Monday–Thursday, 4–8 PM, in 30-minute increments unless leadership changes it.
- **Accessibility needs:** WCAG 2.2 AA, keyboard completion, visible focus, text status labels, 44px preferred phone targets, and a non-drag pairing method.
- **Brand or content constraints:** Professional and minimal; no cross/church imagery, no emoji, and one Lucide icon family. Preserve English/Spanish support and the calm visual intent in the archived July 11 redesign.
- **Privacy / permissions considerations:** Age group is the visibility boundary. Members see all groups in their own age group but never another age group. Group leaders manage roster placement only inside their assigned group while scheduling across their age group. Unit leaders manage invitations/membership only inside their unit. The app admin sees all.

## Confirmed organization rules

- Each age group may contain any number of groups; Female Young Adults currently has three, but no fixed count is encoded.
- Each group may contain any number of smaller units.
- The app admin is the only role that manually appoints group leaders.
- All other placement flows through invitations that carry age group, group, unit, and role.
- Same-group preaching pairs are preferred, not required. Cross-group pairing is allowed inside the same age group.
- A member sees the assigned partner's simple weekday response state, but not private notes or every member's response history.

## Risks and exclusions

- **Likely confusion or failure points:** Using “group” for both an age group and its subdivision; an invite carrying the wrong scope; archived groups with active members; two leaders scheduling the same member; unknown availability mistaken for available; or a changed confirmation being overlooked.
- **Out of scope for the first release:** Preaching counter, casting lots, automatic matching, SMS, analytics, and new location discovery. These can follow after the invite–plan–publish–confirm journey is proven.
- **What must not change:** Existing sign-up/location history, Monday–Thursday date rules, 4–8 PM schedule, private GitHub/Supabase/Vercel ownership, or production data until a reviewed migration and rollback plan exists.
