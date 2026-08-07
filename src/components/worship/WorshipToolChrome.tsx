"use client";

import { ArrowLeft, CheckCircle2, type LucideIcon } from "lucide-react";

import styles from "@/components/worship/design/worship-directions.module.css";

/**
 * The header and the feedback line every Worship tool panel wears.
 *
 * Both lived privately inside `WorshipCoordinatorTools.tsx` until the New Song
 * planner became a second panel that needed them. There is one definition
 * rather than two copies on purpose — Section 3 shipped a defect caused by
 * exactly that shape, where `AppShell` kept its own copy of the public-paths
 * list and a new page fell out of it.
 */
export function ToolHeader({
  icon: Icon,
  eyebrow,
  title,
  body,
  onClose,
}: {
  icon: LucideIcon;
  eyebrow: string;
  title: string;
  body: string;
  onClose: () => void;
}) {
  return (
    <header className={styles.toolHeader}>
      <button type="button" onClick={onClose}>
        <ArrowLeft aria-hidden="true" />
        Services
      </button>
      <div>
        <p>{eyebrow}</p>
        <h2>{title}</h2>
        <span>{body}</span>
      </div>
      <Icon aria-hidden="true" />
    </header>
  );
}

export function Feedback({
  message,
  error,
}: {
  message: string;
  error: string;
}) {
  if (!message && !error) return null;
  return (
    <p
      role={error ? "alert" : "status"}
      className={error ? styles.toolError : styles.toolSuccess}
    >
      {error ? null : <CheckCircle2 aria-hidden="true" />}
      {error || message}
    </p>
  );
}
