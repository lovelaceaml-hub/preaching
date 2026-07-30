"use client";

import { useEffect, useState } from "react";

import WorshipJoinClient from "@/components/worship/WorshipJoinClient";

export default function WorshipJoinHashClient() {
  const [token, setToken] = useState<string | null>(null);

  useEffect(() => {
    const invitationToken = window.location.hash.slice(1);
    const validToken = /^[A-Za-z0-9_-]{40,80}$/.test(invitationToken)
      ? invitationToken
      : "";
    window.history.replaceState(null, "", "/worship/join");
    const timer = window.setTimeout(() => setToken(validToken), 0);
    return () => window.clearTimeout(timer);
  }, []);

  if (token === null) {
    return (
      <p className="mx-auto mt-20 max-w-md text-center text-sm text-[#716b63]">
        Checking your Worship invitation…
      </p>
    );
  }
  if (!token) {
    return (
      <div className="mx-auto max-w-lg py-16 text-center">
        <h1 className="text-2xl font-semibold">Invitation unavailable</h1>
        <p className="mt-3 text-sm text-[#716b63]">
          Ask your department coordinator for a new link.
        </p>
      </div>
    );
  }
  return <WorshipJoinClient token={token} />;
}
