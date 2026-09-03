import Link from "next/link";
import { ChevronRightIcon } from "./icons";
import type { ManagementSnapshot } from "./types";

export function OverviewPanel({
  snapshot,
  basePath = "/manage",
  preview = false,
}: {
  snapshot: ManagementSnapshot;
  basePath?: string;
  preview?: boolean;
}) {
  const activeAccounts = snapshot.members.filter((member) => member.status === "active").length;
  const accountCount = preview ? 3 : activeAccounts;
  const moduleDescription = preview
    ? "Active and coming-soon module states."
    : "Module status is available from each protected surface.";

  return (
    <section className="admin-overview" aria-labelledby="administrator-overview-title">
      <p className="admin-overview-eyebrow">{preview ? "Administrator · Bounded preview" : "Administrator"}</p>
      <h1 id="administrator-overview-title" className="admin-overview-title">See account access and module work together.</h1>
      <p className="admin-overview-lede">
        {preview
          ? "This area uses fictional counts and no member names. It is a read-only product preview of the responsibility boundary."
          : "Review account access and module work inside your protected responsibility area."}
      </p>

      <div className="admin-work-areas" aria-label="Administrator work areas">
        <article className="admin-work-tile">
          <h3>Account access</h3>
          <p>{preview ? "Fictional accounts needing access context." : "Accounts needing access context."}</p>
          <strong>{accountCount}</strong>
        </article>
        <article className="admin-work-tile module">
          <h3>Module work</h3>
          <p>{moduleDescription}</p>
          <strong>{preview ? "2" : "View"}</strong>
        </article>
      </div>

      <article className="admin-overview-action">
        <h2>Start with account access</h2>
        <p>{preview ? "Review the bounded account-access summary before looking at module readiness." : "Review the account-access summary before looking at module readiness."}</p>
        <div className="action-row">
          <Link href={`${basePath}?tab=accounts`} className="primary">
            Review account access <ChevronRightIcon className="size-4" aria-hidden="true" />
          </Link>
          <Link href={preview ? "/" : "/me"} className="secondary">
            {preview ? "Leave preview" : "View account"}
          </Link>
        </div>
      </article>
    </section>
  );
}
