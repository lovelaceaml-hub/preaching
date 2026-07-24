"use client";

import { useState } from "react";
import { partnerSchedulingClient } from "./partner-client";
import type { LocationSummary, PartnerAssignment } from "./types";
import { Icon, primaryButton, secondaryButton } from "./ui";

export function AssignmentLocationEditor({
  assignment,
  locations,
  onSaved,
  onCancel,
}: {
  assignment: PartnerAssignment;
  locations: LocationSummary[];
  onSaved: () => Promise<void> | void;
  onCancel: () => void;
}) {
  const [locationId, setLocationId] = useState(String(assignment.locationId ?? locations[0]?.id ?? ""));
  const [reason, setReason] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [capacityWarning, setCapacityWarning] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await partnerSchedulingClient.changeAssignmentLocation(assignment.id, {
        version: assignment.version,
        locationId: Number(locationId),
        reason,
        ...(capacityWarning ? { capacityOverrideReason: overrideReason } : {}),
      });
      await onSaved();
    } catch (value) {
      const issue = value as Error & { code?: string };
      if (issue.code === "capacity_warning") {
        setCapacityWarning(issue.message);
      } else {
        setError(issue.message || "The location could not be changed.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="mt-3 w-full rounded-2xl border border-[#dfc8bf] bg-[#fff8f4] p-4">
      <p className="text-sm font-bold">Change location now</p>
      <p className="mt-1 text-xs leading-5 text-[#716b63]">{assignment.status === "draft" ? "The choice stays private until publication. A capacity override, if needed, is recorded with your reason." : "Both partners’ confirmations reset, and both partners and leaders are alerted."}</p>
      {error && <p role="alert" className="mt-3 rounded-xl bg-[#fff0ec] p-3 text-sm font-semibold text-[#8d402f]">{error}</p>}
      {capacityWarning && <p role="alert" className="mt-3 flex gap-2 rounded-xl bg-[#fff7df] p-3 text-sm leading-5 text-[#76560c]"><Icon name="warning" className="mt-0.5 size-4 shrink-0" />{capacityWarning}</p>}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-semibold">New location<select required value={locationId} onChange={(event) => { setLocationId(event.target.value); setCapacityWarning(""); setOverrideReason(""); }} className="mt-2 min-h-11 w-full rounded-xl border border-[#cfc7bd] bg-white px-3"><option value="">Choose a place</option>{locations.map((location) => <option key={location.id} value={location.id}>{location.label}</option>)}</select></label>
        <label className="text-sm font-semibold">Reason<input required minLength={2} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Example: closer for both partners" className="mt-2 min-h-11 w-full rounded-xl border border-[#cfc7bd] bg-white px-3" /></label>
        {capacityWarning && <label className="text-sm font-semibold sm:col-span-2">Capacity override reason<input required minLength={2} maxLength={500} value={overrideReason} onChange={(event) => setOverrideReason(event.target.value)} placeholder="Explain why this is still a deliberate choice" className="mt-2 min-h-11 w-full rounded-xl border border-[#d6bd79] bg-white px-3" /></label>}
      </div>
      <div className="mt-4 flex flex-wrap gap-2"><button type="submit" disabled={busy || !locationId || reason.trim().length < 2 || (Boolean(capacityWarning) && overrideReason.trim().length < 2)} className={primaryButton}>{busy ? "Saving…" : capacityWarning ? "Confirm override and change" : "Change location"}</button><button type="button" disabled={busy} onClick={onCancel} className={secondaryButton}>Cancel</button></div>
    </form>
  );
}
