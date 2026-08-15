-- LV Zion Study Rooms migration 040
-- Section 4: the priority override engine. Adds override requests, permanent
-- decisions, non-equivalent replacement offers, restoration holds, one
-- administrator appeal per decided request, append-only priority
-- reclassifications, administrator-only misuse suspensions, and the in-app
-- notification records with their per-channel delivery outcomes.
--
-- Everything here is additive. Migrations 026 and 039 are never edited.
-- Free-text operational reasons live only on the request row. The server reads
-- them, and so does any Room Coordinator or administrator working the override
-- queue, because nobody can weigh a request without them. They never enter an
-- audit payload, a notification body, a push payload, a URL, or any projection
-- shown to another member.

BEGIN;

-- The classification a request was decided under must survive the request. Two
-- columns keep both: priority_level is the server's original derivation and is
-- immutable, effective_priority_level carries a coordinator's correction.
CREATE TABLE IF NOT EXISTS rooms_override_requests (
  id TEXT PRIMARY KEY,
  requester_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  submitted_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  on_behalf_of BOOLEAN NOT NULL DEFAULT FALSE,
  target_reservation_id TEXT NOT NULL
    REFERENCES rooms_reservations(id) ON DELETE CASCADE,
  target_reservation_version INTEGER NOT NULL CHECK (target_reservation_version > 0),
  target_priority_level SMALLINT NOT NULL
    CHECK (target_priority_level BETWEEN 1 AND 4),
  booking_date DATE NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  resource_type TEXT NOT NULL
    CHECK (resource_type IN ('room', 'whiteboard', 'tv')),
  preferred_unit_id TEXT
    CHECK (preferred_unit_id IS NULL
           OR char_length(trim(preferred_unit_id)) BETWEEN 1 AND 120),
  purpose TEXT NOT NULL CHECK (
    purpose IN ('contact', 'new-member', 'group', 'study-member', 'meeting', 'other')
  ),
  purpose_details TEXT
    CHECK (purpose_details IS NULL OR char_length(trim(purpose_details)) <= 240),
  priority_level SMALLINT NOT NULL CHECK (priority_level BETWEEN 1 AND 4),
  corrected_purpose TEXT CHECK (
    corrected_purpose IS NULL
    OR corrected_purpose IN ('contact', 'new-member', 'group', 'study-member', 'meeting', 'other')
  ),
  effective_priority_level SMALLINT NOT NULL
    CHECK (effective_priority_level BETWEEN 1 AND 4),
  -- Server-only free text. Kept out of every audit payload and notification.
  operational_reason TEXT NOT NULL
    CHECK (char_length(trim(operational_reason)) BETWEEN 10 AND 500),
  slot_reason TEXT NOT NULL
    CHECK (char_length(trim(slot_reason)) BETWEEN 10 AND 500),
  alternatives_checked BOOLEAN NOT NULL CHECK (alternatives_checked),
  exceptional_need BOOLEAN NOT NULL DEFAULT FALSE,
  exceptional_justification TEXT
    CHECK (exceptional_justification IS NULL
           OR char_length(trim(exceptional_justification)) BETWEEN 10 AND 500),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'awaiting_owner', 'approved', 'declined', 'withdrawn')
  ),
  decided_at TIMESTAMPTZ,
  decided_by_user_id TEXT REFERENCES partner_profiles(id),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (ends_at > starts_at),
  CHECK (booking_date = (starts_at AT TIME ZONE 'America/Los_Angeles')::DATE),
  CHECK (booking_date = (ends_at AT TIME ZONE 'America/Los_Angeles')::DATE),
  CHECK (on_behalf_of = (submitted_by_user_id <> requester_user_id)),
  CHECK (
    (status IN ('pending', 'awaiting_owner') AND decided_at IS NULL AND decided_by_user_id IS NULL)
    OR (status = 'withdrawn' AND decided_at IS NOT NULL)
    OR (status IN ('approved', 'declined')
        AND decided_at IS NOT NULL AND decided_by_user_id IS NOT NULL)
  ),
  CHECK (NOT exceptional_need OR exceptional_justification IS NOT NULL)
);

-- One live request per member per contested reservation.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_rooms_override_live_request
  ON rooms_override_requests(target_reservation_id, requester_user_id)
  WHERE status IN ('pending', 'awaiting_owner');
-- The competing-request comparison reads exactly this shape: everything still
-- live for the same date, resource type, and overlapping window.
CREATE INDEX IF NOT EXISTS idx_rooms_override_requests_capacity
  ON rooms_override_requests(booking_date, resource_type, starts_at, ends_at)
  WHERE status IN ('pending', 'awaiting_owner');
-- The coordinator queue reads exactly this order: everything still live, the
-- strongest claim first, oldest first inside a tie. The partial predicate
-- already restricts the rows, so leading on `status` would only get in the way
-- of the ORDER BY this index exists to serve.
CREATE INDEX IF NOT EXISTS idx_rooms_override_requests_queue
  ON rooms_override_requests(effective_priority_level, submitted_at, id)
  WHERE status IN ('pending', 'awaiting_owner');
CREATE INDEX IF NOT EXISTS idx_rooms_override_requests_requester
  ON rooms_override_requests(requester_user_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_rooms_override_requests_submitter
  ON rooms_override_requests(submitted_by_user_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_rooms_override_requests_target
  ON rooms_override_requests(target_reservation_id, status);
CREATE INDEX IF NOT EXISTS idx_rooms_override_requests_decider
  ON rooms_override_requests(decided_by_user_id, decided_at DESC)
  WHERE decided_by_user_id IS NOT NULL;

-- A request may never be rewritten or erased. Before it is decided, only the
-- status machine, the decision stamp, and the reclassification columns move;
-- once it reaches a terminal status the whole row is frozen.
--
-- Deliberate boundary: these guards protect one row each. Nothing here tries to
-- enforce that a decision, an offer, or a hold has its companion rows, because
-- the application writes every companion inside the same transaction and a
-- cross-table trigger would only be able to see half-built state.
CREATE OR REPLACE FUNCTION rooms_override_request_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Study Rooms override requests are permanent';
  END IF;
  IF OLD.status IN ('approved', 'declined', 'withdrawn') THEN
    RAISE EXCEPTION 'Study Rooms override request is already decided';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.requester_user_id IS DISTINCT FROM OLD.requester_user_id
     OR NEW.submitted_by_user_id IS DISTINCT FROM OLD.submitted_by_user_id
     OR NEW.on_behalf_of IS DISTINCT FROM OLD.on_behalf_of
     OR NEW.target_reservation_id IS DISTINCT FROM OLD.target_reservation_id
     OR NEW.target_reservation_version IS DISTINCT FROM OLD.target_reservation_version
     OR NEW.target_priority_level IS DISTINCT FROM OLD.target_priority_level
     OR NEW.booking_date IS DISTINCT FROM OLD.booking_date
     OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
     OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
     OR NEW.resource_type IS DISTINCT FROM OLD.resource_type
     OR NEW.preferred_unit_id IS DISTINCT FROM OLD.preferred_unit_id
     OR NEW.purpose IS DISTINCT FROM OLD.purpose
     OR NEW.purpose_details IS DISTINCT FROM OLD.purpose_details
     OR NEW.priority_level IS DISTINCT FROM OLD.priority_level
     OR NEW.operational_reason IS DISTINCT FROM OLD.operational_reason
     OR NEW.slot_reason IS DISTINCT FROM OLD.slot_reason
     OR NEW.alternatives_checked IS DISTINCT FROM OLD.alternatives_checked
     OR NEW.exceptional_need IS DISTINCT FROM OLD.exceptional_need
     OR NEW.exceptional_justification IS DISTINCT FROM OLD.exceptional_justification
     OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Study Rooms override request evidence is immutable';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'pending'
         AND NEW.status IN ('awaiting_owner', 'approved', 'declined', 'withdrawn'))
    OR (OLD.status = 'awaiting_owner'
         AND NEW.status IN ('pending', 'approved', 'declined', 'withdrawn'))
  ) THEN
    RAISE EXCEPTION 'Study Rooms override request status transition is not allowed';
  END IF;
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_rooms_override_request_guard ON rooms_override_requests;
CREATE TRIGGER trg_rooms_override_request_guard
BEFORE UPDATE OR DELETE ON rooms_override_requests
FOR EACH ROW EXECUTE FUNCTION rooms_override_request_guard();

-- Every coordinator decision, including a declined one and a replacement offer
-- that was never accepted. Append-only: this is the permanent evidence.
CREATE TABLE IF NOT EXISTS rooms_override_decisions (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL
    REFERENCES rooms_override_requests(id) ON DELETE CASCADE,
  decided_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  outcome TEXT NOT NULL CHECK (outcome IN ('approved', 'declined', 'offered')),
  resolution TEXT CHECK (
    resolution IS NULL
    OR resolution IN ('equivalent_move', 'shortening', 'cancellation', 'replacement_offer')
  ),
  target_reservation_id TEXT NOT NULL
    REFERENCES rooms_reservations(id) ON DELETE CASCADE,
  target_version_before INTEGER NOT NULL CHECK (target_version_before > 0),
  displaced_user_id TEXT REFERENCES partner_profiles(id),
  displaced_original_starts_at TIMESTAMPTZ,
  displaced_original_ends_at TIMESTAMPTZ,
  displaced_original_unit_id TEXT,
  created_reservation_id TEXT
    REFERENCES rooms_reservations(id) ON DELETE SET NULL,
  requester_priority_level SMALLINT NOT NULL
    CHECK (requester_priority_level BETWEEN 1 AND 4),
  target_priority_level SMALLINT NOT NULL
    CHECK (target_priority_level BETWEEN 1 AND 4),
  equal_priority BOOLEAN NOT NULL DEFAULT FALSE,
  exceptional_need BOOLEAN NOT NULL DEFAULT FALSE,
  exceptional_justification TEXT
    CHECK (exceptional_justification IS NULL
           OR char_length(trim(exceptional_justification)) BETWEEN 10 AND 500),
  last_minute BOOLEAN NOT NULL DEFAULT FALSE,
  -- Ids, priorities, and submission times of every live competing request that
  -- was weighed. No free text ever enters this column.
  comparison_json JSONB NOT NULL,
  decision_note TEXT
    CHECK (decision_note IS NULL OR char_length(trim(decision_note)) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (outcome <> 'declined' OR resolution IS NULL),
  CHECK (outcome = 'declined' OR resolution IS NOT NULL),
  -- An 'offered' decision is the replacement-offer path and nothing else, and a
  -- replacement resolution is never recorded as an outright approval until the
  -- owner has accepted it (that acceptance writes its own 'approved' row).
  CHECK (outcome <> 'offered' OR resolution = 'replacement_offer'),
  CHECK (outcome <> 'approved' OR resolution IS NOT NULL),
  CHECK (NOT equal_priority OR (exceptional_need AND exceptional_justification IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_rooms_override_decisions_request
  ON rooms_override_decisions(request_id, created_at);
CREATE INDEX IF NOT EXISTS idx_rooms_override_decisions_decider
  ON rooms_override_decisions(decided_by_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rooms_override_decisions_displaced
  ON rooms_override_decisions(displaced_user_id, created_at DESC)
  WHERE displaced_user_id IS NOT NULL;
-- Cancelling a reservation an override created must find its decision, so the
-- displaced member can be offered the slot back.
CREATE INDEX IF NOT EXISTS idx_rooms_override_decisions_created_reservation
  ON rooms_override_decisions(created_reservation_id)
  WHERE created_reservation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rooms_override_decisions_target
  ON rooms_override_decisions(target_reservation_id, created_at DESC);

-- A non-equivalent replacement the displaced owner may accept or refuse.
-- Refusal or silence never vetoes an audited shortening or cancellation; it
-- only ends this offer, and the coordinator decides again.
CREATE TABLE IF NOT EXISTS rooms_override_replacement_offers (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL
    REFERENCES rooms_override_requests(id) ON DELETE CASCADE,
  decision_id TEXT NOT NULL
    REFERENCES rooms_override_decisions(id) ON DELETE CASCADE,
  displaced_reservation_id TEXT NOT NULL
    REFERENCES rooms_reservations(id) ON DELETE CASCADE,
  displaced_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  offered_unit_id TEXT NOT NULL,
  offered_resource_type TEXT NOT NULL
    CHECK (offered_resource_type IN ('room', 'whiteboard', 'tv')),
  offered_starts_at TIMESTAMPTZ NOT NULL,
  offered_ends_at TIMESTAMPTZ NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'accepted', 'refused', 'superseded')),
  responded_at TIMESTAMPTZ,
  responded_by_user_id TEXT REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (offered_ends_at > offered_starts_at),
  CHECK (state = 'pending' OR responded_at IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_rooms_override_pending_offer
  ON rooms_override_replacement_offers(request_id)
  WHERE state = 'pending';
CREATE INDEX IF NOT EXISTS idx_rooms_override_offers_displaced
  ON rooms_override_replacement_offers(displaced_user_id, state, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rooms_override_offers_decision
  ON rooms_override_replacement_offers(decision_id);
CREATE INDEX IF NOT EXISTS idx_rooms_override_offers_reservation
  ON rooms_override_replacement_offers(displaced_reservation_id, state);
CREATE INDEX IF NOT EXISTS idx_rooms_override_offers_responder
  ON rooms_override_replacement_offers(responded_by_user_id)
  WHERE responded_by_user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION rooms_override_offer_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Study Rooms replacement offers are permanent';
  END IF;
  IF OLD.state <> 'pending' THEN
    RAISE EXCEPTION 'Study Rooms replacement offer is already resolved';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.decision_id IS DISTINCT FROM OLD.decision_id
     OR NEW.displaced_reservation_id IS DISTINCT FROM OLD.displaced_reservation_id
     OR NEW.displaced_user_id IS DISTINCT FROM OLD.displaced_user_id
     OR NEW.offered_unit_id IS DISTINCT FROM OLD.offered_unit_id
     OR NEW.offered_resource_type IS DISTINCT FROM OLD.offered_resource_type
     OR NEW.offered_starts_at IS DISTINCT FROM OLD.offered_starts_at
     OR NEW.offered_ends_at IS DISTINCT FROM OLD.offered_ends_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Study Rooms replacement offer terms are immutable';
  END IF;
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_rooms_override_offer_guard
  ON rooms_override_replacement_offers;
CREATE TRIGGER trg_rooms_override_offer_guard
BEFORE UPDATE OR DELETE ON rooms_override_replacement_offers
FOR EACH ROW EXECUTE FUNCTION rooms_override_offer_guard();

-- When the winning requester cancels, the displaced member is owed the slot
-- back for 15 minutes or until the slot starts, whichever comes first. The hold
-- is persisted so Section 6's waitlist can honor its precedence.
CREATE TABLE IF NOT EXISTS rooms_restoration_holds (
  id TEXT PRIMARY KEY,
  request_id TEXT REFERENCES rooms_override_requests(id) ON DELETE SET NULL,
  decision_id TEXT REFERENCES rooms_override_decisions(id) ON DELETE SET NULL,
  source_reservation_id TEXT NOT NULL
    REFERENCES rooms_reservations(id) ON DELETE CASCADE,
  displaced_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  booking_date DATE NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  resource_type TEXT NOT NULL
    CHECK (resource_type IN ('room', 'whiteboard', 'tv')),
  resource_unit_id TEXT,
  purpose TEXT NOT NULL CHECK (
    purpose IN ('contact', 'new-member', 'group', 'study-member', 'meeting', 'other')
  ),
  purpose_details TEXT
    CHECK (purpose_details IS NULL OR char_length(trim(purpose_details)) <= 240),
  expires_at TIMESTAMPTZ NOT NULL,
  state TEXT NOT NULL DEFAULT 'open'
    CHECK (state IN ('open', 'claimed', 'expired', 'released')),
  claimed_reservation_id TEXT
    REFERENCES rooms_reservations(id) ON DELETE SET NULL,
  claimed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (ends_at > starts_at),
  CHECK (booking_date = (starts_at AT TIME ZONE 'America/Los_Angeles')::DATE),
  CHECK (state <> 'claimed' OR (claimed_reservation_id IS NOT NULL AND claimed_at IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_rooms_restoration_open_hold
  ON rooms_restoration_holds(source_reservation_id)
  WHERE state = 'open';
CREATE INDEX IF NOT EXISTS idx_rooms_restoration_holds_member
  ON rooms_restoration_holds(displaced_user_id, state, expires_at);
CREATE INDEX IF NOT EXISTS idx_rooms_restoration_holds_window
  ON rooms_restoration_holds(booking_date, resource_type, starts_at, ends_at)
  WHERE state = 'open';
CREATE INDEX IF NOT EXISTS idx_rooms_restoration_holds_claimed
  ON rooms_restoration_holds(claimed_reservation_id)
  WHERE claimed_reservation_id IS NOT NULL;

CREATE OR REPLACE FUNCTION rooms_restoration_hold_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Study Rooms restoration holds are permanent';
  END IF;
  IF OLD.state <> 'open' THEN
    RAISE EXCEPTION 'Study Rooms restoration hold is already resolved';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.decision_id IS DISTINCT FROM OLD.decision_id
     OR NEW.source_reservation_id IS DISTINCT FROM OLD.source_reservation_id
     OR NEW.displaced_user_id IS DISTINCT FROM OLD.displaced_user_id
     OR NEW.booking_date IS DISTINCT FROM OLD.booking_date
     OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
     OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
     OR NEW.resource_type IS DISTINCT FROM OLD.resource_type
     OR NEW.resource_unit_id IS DISTINCT FROM OLD.resource_unit_id
     OR NEW.purpose IS DISTINCT FROM OLD.purpose
     OR NEW.purpose_details IS DISTINCT FROM OLD.purpose_details
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Study Rooms restoration hold terms are immutable';
  END IF;
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_rooms_restoration_hold_guard ON rooms_restoration_holds;
CREATE TRIGGER trg_rooms_restoration_hold_guard
BEFORE UPDATE OR DELETE ON rooms_restoration_holds
FOR EACH ROW EXECUTE FUNCTION rooms_restoration_hold_guard();

-- Exactly one administrator appeal per decided request, and it must carry new
-- information. A reversal only lands when it is conflict-safe; otherwise the
-- original decision stands and the attempt is recorded.
CREATE TABLE IF NOT EXISTS rooms_override_appeals (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL
    REFERENCES rooms_override_requests(id) ON DELETE CASCADE,
  decision_id TEXT NOT NULL
    REFERENCES rooms_override_decisions(id) ON DELETE CASCADE,
  appellant_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  new_information TEXT NOT NULL
    CHECK (char_length(trim(new_information)) BETWEEN 10 AND 500),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'upheld', 'reversed', 'reversal_blocked')),
  decided_by_user_id TEXT REFERENCES partner_profiles(id),
  decided_at TIMESTAMPTZ,
  decision_note TEXT
    CHECK (decision_note IS NULL OR char_length(trim(decision_note)) BETWEEN 1 AND 500),
  blocked_code TEXT
    CHECK (blocked_code IS NULL OR char_length(trim(blocked_code)) BETWEEN 2 AND 80),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (request_id),
  CHECK (
    (status = 'pending' AND decided_at IS NULL AND decided_by_user_id IS NULL)
    OR (status <> 'pending' AND decided_at IS NOT NULL AND decided_by_user_id IS NOT NULL)
  ),
  CHECK (status <> 'reversal_blocked' OR blocked_code IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_rooms_override_appeals_status
  ON rooms_override_appeals(status, created_at);
CREATE INDEX IF NOT EXISTS idx_rooms_override_appeals_appellant
  ON rooms_override_appeals(appellant_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rooms_override_appeals_decider
  ON rooms_override_appeals(decided_by_user_id, decided_at DESC)
  WHERE decided_by_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rooms_override_appeals_decision
  ON rooms_override_appeals(decision_id);

CREATE OR REPLACE FUNCTION rooms_override_appeal_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Study Rooms override appeals are permanent';
  END IF;
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'Study Rooms override appeal is already decided';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.decision_id IS DISTINCT FROM OLD.decision_id
     OR NEW.appellant_user_id IS DISTINCT FROM OLD.appellant_user_id
     OR NEW.new_information IS DISTINCT FROM OLD.new_information
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Study Rooms override appeal evidence is immutable';
  END IF;
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_rooms_override_appeal_guard ON rooms_override_appeals;
CREATE TRIGGER trg_rooms_override_appeal_guard
BEFORE UPDATE OR DELETE ON rooms_override_appeals
FOR EACH ROW EXECUTE FUNCTION rooms_override_appeal_guard();

-- A corrected priority never erases the original one. Both classifications stay
-- readable forever, with the coordinator's written reason.
CREATE TABLE IF NOT EXISTS rooms_priority_reclassifications (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL
    REFERENCES rooms_override_requests(id) ON DELETE CASCADE,
  original_purpose TEXT NOT NULL,
  original_priority_level SMALLINT NOT NULL
    CHECK (original_priority_level BETWEEN 1 AND 4),
  corrected_purpose TEXT NOT NULL,
  corrected_priority_level SMALLINT NOT NULL
    CHECK (corrected_priority_level BETWEEN 1 AND 4),
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) BETWEEN 10 AND 500),
  corrected_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (original_priority_level <> corrected_priority_level
         OR original_purpose <> corrected_purpose)
);

CREATE INDEX IF NOT EXISTS idx_rooms_priority_reclassifications_request
  ON rooms_priority_reclassifications(request_id, created_at);
CREATE INDEX IF NOT EXISTS idx_rooms_priority_reclassifications_actor
  ON rooms_priority_reclassifications(corrected_by_user_id, created_at DESC);

-- Administrators only, and only override-request privileges. Ordinary booking
-- is never touched by a suspension.
CREATE TABLE IF NOT EXISTS rooms_override_suspensions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) BETWEEN 10 AND 500),
  starts_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ends_at TIMESTAMPTZ NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  lifted_at TIMESTAMPTZ,
  lifted_by_user_id TEXT REFERENCES partner_profiles(id),
  lifting_reason TEXT
    CHECK (lifting_reason IS NULL OR char_length(trim(lifting_reason)) BETWEEN 1 AND 500),
  -- A suspension that simply ran its course is closed by stamping this column,
  -- so "currently suspended" is one indexable predicate instead of a lifted_at
  -- test that silently disagrees with the ends_at window. Without it, one
  -- expired-but-never-lifted row would free the member while permanently
  -- blocking any future suspension.
  expired_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (ends_at > starts_at),
  CHECK (lifted_at IS NULL OR lifted_by_user_id IS NOT NULL),
  CHECK (lifted_at IS NULL OR expired_at IS NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_rooms_override_active_suspension
  ON rooms_override_suspensions(user_id)
  WHERE lifted_at IS NULL AND expired_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_rooms_override_suspensions_window
  ON rooms_override_suspensions(user_id, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_rooms_override_suspensions_sweep
  ON rooms_override_suspensions(ends_at)
  WHERE lifted_at IS NULL AND expired_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_rooms_override_suspensions_creator
  ON rooms_override_suspensions(created_by_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rooms_override_suspensions_lifter
  ON rooms_override_suspensions(lifted_by_user_id)
  WHERE lifted_by_user_id IS NOT NULL;

-- In-app notification records. body_json carries only privacy-safe fields: the
-- priority category, an abbreviated requester name, dates and times. Private
-- operational reasons are never copied here.
CREATE TABLE IF NOT EXISTS rooms_notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  kind TEXT NOT NULL CHECK (
    kind IN (
      'override_submitted', 'override_approved', 'override_declined',
      'override_displaced', 'override_moved', 'override_shortened',
      'replacement_offered', 'priority_reclassified',
      'restoration_offered', 'appeal_decided'
    )
  ),
  request_id TEXT REFERENCES rooms_override_requests(id) ON DELETE CASCADE,
  decision_id TEXT REFERENCES rooms_override_decisions(id) ON DELETE CASCADE,
  reservation_id TEXT REFERENCES rooms_reservations(id) ON DELETE CASCADE,
  restoration_hold_id TEXT REFERENCES rooms_restoration_holds(id) ON DELETE CASCADE,
  priority_category TEXT
    CHECK (priority_category IS NULL OR char_length(trim(priority_category)) BETWEEN 1 AND 80),
  requester_public_name TEXT
    CHECK (requester_public_name IS NULL
           OR char_length(trim(requester_public_name)) BETWEEN 1 AND 120),
  last_minute BOOLEAN NOT NULL DEFAULT FALSE,
  body_json JSONB NOT NULL DEFAULT '{}'::JSONB,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_rooms_notifications_user
  ON rooms_notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rooms_notifications_request
  ON rooms_notifications(request_id, created_at DESC)
  WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rooms_notifications_last_minute
  ON rooms_notifications(last_minute, created_at DESC)
  WHERE last_minute;
CREATE INDEX IF NOT EXISTS idx_rooms_notifications_hold
  ON rooms_notifications(restoration_hold_id)
  WHERE restoration_hold_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rooms_notifications_decision
  ON rooms_notifications(decision_id)
  WHERE decision_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rooms_notifications_reservation
  ON rooms_notifications(reservation_id)
  WHERE reservation_id IS NOT NULL;

-- Per-channel outcome. A failed or still-queued push never blocks an override;
-- it surfaces here so the coordinator console can flag it prominently.
CREATE TABLE IF NOT EXISTS rooms_notification_deliveries (
  id TEXT PRIMARY KEY,
  notification_id TEXT NOT NULL
    REFERENCES rooms_notifications(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('in_app', 'push')),
  outcome TEXT NOT NULL
    CHECK (outcome IN ('recorded', 'queued', 'sent', 'failed', 'unavailable')),
  failure_code TEXT
    CHECK (failure_code IS NULL OR char_length(trim(failure_code)) BETWEEN 2 AND 80),
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (notification_id, channel)
);

CREATE INDEX IF NOT EXISTS idx_rooms_notification_deliveries_outcome
  ON rooms_notification_deliveries(outcome, attempted_at DESC);

CREATE OR REPLACE FUNCTION rooms_reject_priority_history_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Study Rooms priority history is append-only';
END;
$$;

DROP TRIGGER IF EXISTS trg_rooms_override_decisions_append_only
  ON rooms_override_decisions;
CREATE TRIGGER trg_rooms_override_decisions_append_only
BEFORE UPDATE OR DELETE ON rooms_override_decisions
FOR EACH ROW EXECUTE FUNCTION rooms_reject_priority_history_mutation();

DROP TRIGGER IF EXISTS trg_rooms_priority_reclassifications_append_only
  ON rooms_priority_reclassifications;
CREATE TRIGGER trg_rooms_priority_reclassifications_append_only
BEFORE UPDATE OR DELETE ON rooms_priority_reclassifications
FOR EACH ROW EXECUTE FUNCTION rooms_reject_priority_history_mutation();

-- Row-level guards never see a TRUNCATE, which would otherwise erase permanent
-- override evidence in one statement. These statement-level triggers close that
-- door on every table this migration adds that is meant to be permanent.
CREATE OR REPLACE FUNCTION rooms_reject_priority_truncate()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Study Rooms priority evidence cannot be truncated';
END;
$$;

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'rooms_override_requests',
    'rooms_override_decisions',
    'rooms_override_replacement_offers',
    'rooms_restoration_holds',
    'rooms_override_appeals',
    'rooms_priority_reclassifications',
    'rooms_override_suspensions',
    'rooms_notifications'
  ]
  LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_%s_no_truncate ON public.%I',
      table_name, table_name
    );
    EXECUTE format(
      'CREATE TRIGGER trg_%s_no_truncate BEFORE TRUNCATE ON public.%I '
      || 'FOR EACH STATEMENT EXECUTE FUNCTION rooms_reject_priority_truncate()',
      table_name, table_name
    );
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.rooms_override_request_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rooms_override_offer_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rooms_restoration_hold_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rooms_override_appeal_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rooms_reject_priority_history_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rooms_reject_priority_truncate() FROM PUBLIC;

-- Migration 026's loop ran before these tables existed, so repeat the explicit
-- server-only boundary for every table added here.
DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOR table_name IN
    SELECT tablename
      FROM pg_tables
     WHERE schemaname = 'public'
       AND tablename IN (
         'rooms_override_requests',
         'rooms_override_decisions',
         'rooms_override_replacement_offers',
         'rooms_restoration_holds',
         'rooms_override_appeals',
         'rooms_priority_reclassifications',
         'rooms_override_suspensions',
         'rooms_notifications',
         'rooms_notification_deliveries'
       )
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', table_name);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', table_name);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', table_name);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.rooms_override_request_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.rooms_override_offer_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.rooms_restoration_hold_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.rooms_override_appeal_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.rooms_reject_priority_history_mutation() FROM anon;
    REVOKE ALL ON FUNCTION public.rooms_reject_priority_truncate() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.rooms_override_request_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.rooms_override_offer_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.rooms_restoration_hold_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.rooms_override_appeal_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.rooms_reject_priority_history_mutation() FROM authenticated;
    REVOKE ALL ON FUNCTION public.rooms_reject_priority_truncate() FROM authenticated;
  END IF;
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1040, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
