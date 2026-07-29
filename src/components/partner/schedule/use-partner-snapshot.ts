"use client";

import { useCallback, useEffect, useState } from "react";
import { partnerSchedulingClient } from "./partner-client";
import type { PartnerSnapshot } from "./types";

export function usePartnerSnapshot() {
  const [data, setData] = useState<PartnerSnapshot | null>(
    () => partnerSchedulingClient.cachedSnapshot(),
  );
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(data === null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await partnerSchedulingClient.loadSnapshot());
    } catch {
      setError("The schedule could not be loaded. Your saved information has not changed.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    partnerSchedulingClient.loadSnapshot()
      .then((snapshot) => {
        if (active) setData(snapshot);
      })
      .catch(() => {
        if (active) setError("The schedule could not be loaded. Your saved information has not changed.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return { data, error, loading, reload: load, setData };
}
