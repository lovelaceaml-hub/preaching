"use client";

import { useEffect } from "react";

import { partnerFetch } from "@/lib/partner/client-http";

export function WorshipUsageOpen({ disabled = false }: { disabled?: boolean }) {
  useEffect(() => {
    if (disabled) return;
    void partnerFetch("/api/worship/usage/open", {
      method: "POST",
      body: JSON.stringify({}),
    }).catch(() => {
      // Usage is anonymous operational evidence and never blocks Worship Duty.
    });
  }, [disabled]);
  return null;
}
