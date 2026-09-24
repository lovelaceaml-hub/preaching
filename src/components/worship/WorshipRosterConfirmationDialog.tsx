"use client";

import { LoaderCircle, UserCheck, UsersRound } from "lucide-react";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import styles from "@/components/worship/design/worship-directions.module.css";
import { type WorshipDepartmentWorkspace } from "@/components/worship/worship-timeline-shared";

export function RosterConfirmationDialog({
  workspace,
  busy,
  error,
  onConfirm,
  onReview,
  onDismiss,
}: {
  workspace: WorshipDepartmentWorkspace;
  busy: boolean;
  error: string;
  onConfirm: () => void;
  onReview: () => void;
  onDismiss: () => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const dismissRef = useRef(onDismiss);
  useEffect(() => {
    dismissRef.current = onDismiss;
  }, [onDismiss]);
  useEffect(() => {
    const pageRoot =
      document.querySelector<HTMLElement>("[data-worship-timeline-root]") ??
      document.querySelector<HTMLElement>("[data-worship-admin-root]");
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    pageRoot?.setAttribute("inert", "");
    confirmRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        dismissRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const controls = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (!controls.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      pageRoot?.removeAttribute("inert");
      previousFocus?.focus();
    };
  }, []);

  if (typeof document === "undefined") return null;

  const themeRoot = document.getElementsByClassName(styles.fixedCanvas)[0];
  const themeClassName = themeRoot instanceof HTMLElement ? themeRoot.className : "";

  return createPortal(
    <div
      className={themeClassName}
      style={{ display: "contents" }}
      data-worship-dialog-theme-wrapper=""
    >
      <div className={styles.dialogBackdrop}>
        <section
          ref={dialogRef}
          className={styles.rosterDialog}
          role="dialog"
          aria-modal="true"
          aria-labelledby="worship-roster-dialog-title"
        >
          <div className={styles.dialogIcon}>
            <UsersRound aria-hidden="true" />
          </div>
          <p>Required before assigning</p>
          <h2 id="worship-roster-dialog-title">
            Confirm the {workspace.department.name} roster
          </h2>
          <p>
            {workspace.roster.filter((entry) => entry.active).length} active members
            · revision {workspace.rosterConfirmation.currentRevision}. Confirm that
            members, unavailability, and accommodations are current.
          </p>
          <div className={styles.dialogRoster}>
            {workspace.roster.slice(0, 3).map((entry) => (
              <span key={entry.id}>{entry.displayName}</span>
            ))}
            <span>
              {workspace.roster.length > 3
                ? `+ ${workspace.roster.length - 3} more`
                : "Roster reviewed"}
            </span>
          </div>
          {error ? <p role="alert" className={styles.inlineError}>{error}</p> : null}
          <div className={styles.dialogActions}>
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={busy}
              onClick={onReview}
            >
              Review roster details
            </button>
            <button
              ref={confirmRef}
              type="button"
              className={styles.primaryButton}
              disabled={busy}
              onClick={onConfirm}
            >
              {busy ? (
                <LoaderCircle className={styles.spinner} aria-hidden="true" />
              ) : (
                <UserCheck aria-hidden="true" />
              )}
              Roster is current
            </button>
          </div>
        </section>
      </div>
    </div>,
    document.body,
  );
}
