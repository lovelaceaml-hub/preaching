# LV Zion Shared App: Implementation and Release Handoff

Last updated: November 13, 2026 (maintenance note below). Release status as of September 3, 2026 (production release 1 shipped, migrations 043 through 049 applied; Section 7 Firebase ingestion receiver and Section 8 Firebase sender both live; Section 8B authoring shipped dark behind its flag; support mode on in production; the independent review that Sections 4A through 9A carried as pending was waived by the owner for release purposes)

## Maintenance since release 1 (September 24 to November 13, 2026)

No migration or flag change happened in this period. The only app change
deployed to production is pull request 12 (Next.js 16.4.5 and the review
fixes), released on November 13 with Anthony's OK. Changes merged to `main`:

- September 24: four tidy splits of large Partner and Worship service files
  (pull requests 4 to 7), and the Vitest suite made to pass on the Mac and in
  temporary-folder checkouts (pull request 8, no app code).
- October 6: the cloud session policy at `.claude/rules/anthony-policy.md`
  (pull request 9) and the GitHub Actions workflow
  `.github/workflows/tests.yml` for migration checks and unit tests (pull
  request 10).
- November 3 and 4: a whole-repository review, written up in
  [reviews/2026-11-03-review.md](reviews/2026-11-03-review.md), with its fixes
  in pull request 12, released November 13. About 23 browser tests already
  fail on `main` for test reasons, not app reasons; the review lists them
  under "Browser tests on the Mac".

## Current planning gate: August 30, 2026

The read-only planning and review sweep is complete. It used 21 named Luna Max
lanes for research, design, and code review, plus two Terra challenges. No
source, migration, test, configuration, Git, deployment, Firebase, Vercel,
feature flag, or production data changed during the sweep. Section 4A account
services, including authentication, Administrator, password, and outbox work,
are committed at `6f4a9b3`; Section 4A UI and integration remain incomplete.
Luna xhigh is active on the remaining implementation and verification under
one executor. After correction 12, the shared foundation earned Root Sol PASS
and a fresh Terra PASS. Checkpoint commit
`6f4a9b3b2a5439b49752ffc60d09d0f8e8422b56` was pushed and remote-verified on
`codex/lv-zion-app`. Section 4A account services are committed; Section 4A UI
work remains in progress and not complete. No future
behavior described by the planning records is live.

The accepted planning blockers remain explicit gates in the active plan:
account lifecycle and the irreversible delete boundary in Section 4A;
duplicate-account transfer completeness, identity carriers, source freeze, and
lock order in Section 4B; default-deny support mode in Sections 5A and 5B;
metadata-only Firebase inventory in Section 6B; authenticated ingestion and
source authority in Sections 7 and 8; Vercel authoring and parity in Section
8B; cumulative readiness in Section 9A; release and stability in Sections 9B
and 9C; and deferred redirect and cutover in Section 10.

## Release 1, September 3, 2026: production now runs the branch work

Production `main` moved from `4cf27b1` to `a5689e2` (Vercel deployment `dpl_5Cy1ynYnp6cz1j7f5RhxUteF2fHj`, live at https://lvzion.vercel.app) under the August 30 owner authorization and Anthony's September 3 direction. Migrations 043 through 049 were applied to the live database through the Management API executor after a fresh nightly backup receipt (a fresh 1:11 PM backup, receipt verified offsite and unconsumed), taking the schema from 1042 to 1049. What members and administrators can use now: the Administrator accounts area (audit view, canonical invitations, account lifecycle), Rooms fail-closed repairs and lobby TV states, the password policy, the Worship administrator tools unchanged, and support mode live since 2:20 PM on September 3 (`LV_ZION_SUPPORT_MODE_ENABLED=true`, Section 9C step 1), and the Worship authoring and account-transfer features present but dark behind their flags (`LV_ZION_WORSHIP_AUTHORING_ENABLED`, `LV_ZION_ACCOUNT_TRANSFER_ENABLED`, not configured). The Firebase ingestion receiver is live but the Firebase sender remains undeployed (Section 8 stays `BRANCH ONLY`), so Firebase remains the schedule authority. Independent reviews were waived by the owner for release purposes; controller reviews and the Build log record every unit. Rollback: `vercel rollback https://lv-preaching-8yspznj6q-lvzion.vercel.app`; additive schema stays.


## Historical log

Older session logs and historical release notes were archived to [docs/archive/HANDOFF-archive.md](archive/HANDOFF-archive.md).
