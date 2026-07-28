# Preaching Partner — Launch User Journeys

Last updated: July 28, 2026

## Administrator builds the pilot organization

- **Start:** No authoritative roster is imported.
- **Journey:** Create/edit Male Young Adults groups, appoint/edit group and unit leaders, and enroll Anthony plus a backup administrator.
- **Success:** Every appointment and placement is explicit, scoped, historical, and recoverable without exposing another age group.
- **Failure handling:** Archive previews active people, leaders, and invitations inside the dialog; empty children cascade transactionally. Stale or conflicting changes fail visibly, and archived parents are restored before children.

## Leader invites a person

- **Start:** The leader has an active canonical group or unit appointment.
- **Journey:** Choose the recipient title/name and fixed role/placement, optionally create a missing group/unit in place, create a 72-hour one-use link, then manually share or copy it.
- **Recipient:** Open the link, review title and placement, accept, and create/confirm a personal six-digit PIN. Face ID/fingerprint is offered afterward.
- **Success:** The member never selects a different scope and receives no full session before PIN setup.
- **Recovery:** The leader can revoke or resend a pending link. A forgotten PIN uses a separate 15-minute recovery link that revokes old sessions and passkeys.

## Member confirms weekly availability

- **Start:** The saved template pre-fills Monday–Thursday, 4–8 PM.
- **Journey:** Adjust every half-hour, choose whether to save the result as the default, and explicitly confirm the displayed week.
- **Success:** The week changes from unanswered to confirmed. The saved default alone never counts.
- **Delegation:** An authorized leader may answer for a nonresponder with method/reason; the member’s later self-response replaces it while preserving history.

## Leaders prepare and publish

- **Start:** Members have confirmed availability.
- **Journey:** Generate private suggestions, inspect gaps/warnings, approve/edit/reject/lock, apply selected teams, review all days, and publish with the current revision.
- **Success:** Each assignment has two partners (or a justified three-person exception), at least one shared hour, no overlap, and an approved location.
- **Concurrency:** If another leader changes the week, a stale action is rejected and the user refreshes.
- **Authority:** Unit leaders prepare but cannot publish. Group leaders and global schedulers publish.

## Partner chooses or changes a place

- **Start:** A published assignment is visible to its partners.
- **Journey:** Save favorite regions/places, select a location, or request a genuinely new place for leader approval.
- **Change:** Either assigned partner can change the location with a reason. A capacity warning requires a deliberate override reason.
- **Success:** History records the actor and old/new place, both partners’ confirmations reset, and action-needed notices are queued.

## Each partner confirms twice

- **Publication:** After the Sabbath publication, each partner personally confirms the current assignment version.
- **Day-of:** On the actual date in `America/Los_Angeles`, each partner confirms again.
- **Success:** Both independent states show confirmed.
- **Missing response:** The assignment remains active; the partner and leaders see action needed.
- **Revision:** A changed location or schedule resets the relevant current state and requires reconfirmation.

## Member chooses optional texting

- **Start:** No phone is required or stored.
- **Journey:** Enter a phone, receive a Twilio Verify code, confirm ownership, consent, and choose reminder categories.
- **Success:** The number is encrypted and hidden; only the sending service decrypts it transiently.
- **Control:** The member can replace/delete the number, disable categories, opt out, or reply STOP. HELP returns assistance instructions.
- **Operations:** Failed/duplicate webhooks and deliveries are tracked without revealing the number.

## Member browses safely

- **Journey:** View active names/groups and all published Male Young Adults schedules.
- **Success:** Private drafts, units, roles, availability, phones, and other age groups are absent from both the screen and API payload.
- **Cross-group teams:** Group labels explain the pairing without revealing unit membership.

## Controlled rollout and cutover

- **Start:** Legacy root remains public.
- **Journey:** Back up Supabase, rehearse migration in an isolated preview, pass real-device/Twilio tests, train leaders, and invite one group at a time.
- **Go-live:** Complete one Monday–Thursday cycle without a serious privacy/security defect.
- **Cutover:** Make Partner Scheduling the root only after the gate. Preserve legacy rows as private/read-only history; never infer identities from typed names.
