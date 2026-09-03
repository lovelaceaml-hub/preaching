"use client";

import { AlertTriangle, CheckCircle2, LoaderCircle, WifiOff } from "lucide-react";
import type { MemberHomeState } from "@/lib/lv-zion-member-home";

const STATUS_COPY: Record<Exclude<MemberHomeState, "ready">, {
  title: string;
  message: string;
  action?: string;
}> = {
  "account-only": {
    title: "Your account is ready.",
    message: "No private module has been added yet. The cards below explain the next step without creating an access request.",
  },
  loading: {
    title: "Loading your service information.",
    message: "Your account context and module names stay visible while the next useful content loads.",
  },
  empty: {
    title: "No duty is assigned yet.",
    message: "Your account and module access are ready to review. A duty or current attention item will appear when one is assigned.",
  },
  error: {
    title: "Your safe view is still here.",
    message: "The latest service information could not be refreshed. Try again when your connection is ready.",
    action: "Retry",
  },
  success: {
    title: "Your latest action is confirmed.",
    message: "The result is shown here, and your next useful home action remains available.",
  },
  offline: {
    title: "You are offline.",
    message: "Your safe shell remains available. No new data will be accepted while the network is unavailable.",
    action: "Retry when online",
  },
};

function StatusIcon({ state }: { state: Exclude<MemberHomeState, "ready"> }) {
  const className = `mt-0.5 size-5 shrink-0 ${state === "success" ? "text-[#347e72]" : "text-[#7f3929]"} ${state === "loading" ? "animate-spin" : ""}`;
  if (state === "loading") return <LoaderCircle className={className} aria-hidden="true" />;
  if (state === "offline") return <WifiOff className={className} aria-hidden="true" />;
  if (state === "error") return <AlertTriangle className={className} aria-hidden="true" />;
  if (state === "success") return <CheckCircle2 className={className} aria-hidden="true" />;
  return <AlertTriangle className={className} aria-hidden="true" />;
}

export function LvZionHomeStatus({ state }: { state: MemberHomeState }) {
  if (state === "ready") return null;
  const copy = STATUS_COPY[state];
  const isError = state === "error" || state === "offline";
  return (
    <div
      className="mt-5 flex flex-col gap-3 rounded-2xl border border-[#ddd6ca] bg-[#faf8f4] px-4 py-3 text-base leading-6 text-[#5f6661] sm:flex-row sm:items-center sm:justify-between"
      data-home-status={state}
      role={isError ? "alert" : "status"}
      aria-live={isError ? undefined : "polite"}
    >
      <div className="flex items-start gap-3">
        <StatusIcon state={state} />
        <div>
          <p className="font-semibold text-[#27343d]">{copy.title}</p>
          <p>{copy.message}</p>
        </div>
      </div>
      {copy.action ? (
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl border border-[#bdb4a8] bg-white px-4 text-sm font-semibold text-[#27343d] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929]"
        >
          {copy.action}
        </button>
      ) : null}
    </div>
  );
}
