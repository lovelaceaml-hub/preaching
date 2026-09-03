"use client";

import { CircleAlert } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";

import styles from "@/components/worship/design/worship-directions.module.css";

/**
 * Section 8B: a reusable confirmation dialog for cancel, rollback, and the
 * two authority actions.
 *
 * The focus behavior mirrors RosterConfirmationDialog in WorshipTimelineApp
 * exactly: store the previously focused element, focus the primary button,
 * trap Tab inside the dialog, dismiss on Escape, and restore focus on close.
 * `RosterConfirmationDialog` itself is untouched.
 *
 * This dialog additionally renders through a portal to `document.body` and
 * marks the WorshipAdminPanel root `inert` while open, found by the stable
 * `data-worship-admin-root` attribute WorshipAdminPanel carries on its own
 * root element. The portal is what makes this safe: if the dialog were a
 * descendant of that root, marking the root `inert` would also inert the
 * dialog sitting inside it. No shared shell (AppFrame, AppShell) is touched.
 *
 * A portal to `document.body` also escapes the theme: the CSS custom
 * properties (`--ink`, `--surface`, `--line`, `--accent`, `--accent-ink`,
 * `--muted`) and the `.fixedCanvas` descendant rules (44px control height,
 * the focus-visible outline color) all live on classes carried by the one
 * `.fixedCanvas` wrapper WorshipTimelineApp renders, and a portaled node is
 * a sibling of that wrapper in the real DOM, not a descendant of it. Rather
 * than guess which of `.prototype`, `.theme_service_timeline`,
 * `.signedInTheme`, and `.chromeOffsetCanvas` apply for a given render (that
 * depends on props this component never sees), the exact class list is read
 * off the live `.fixedCanvas` element and cloned onto a wrapper around the
 * portaled content. That wrapper is `display: contents` so it contributes
 * only class-based CSS (descendant selectors, inherited custom properties)
 * and nothing to layout or paint -- the backdrop below it still positions
 * and sizes itself exactly as before.
 */
export function WorshipConfirmDialog({
  kicker,
  title,
  description,
  facts,
  confirmLabel,
  cancelLabel = "Not now",
  busy = false,
  error,
  destructive = false,
  onConfirm,
  onDismiss,
  children,
}: {
  kicker: string;
  title: string;
  description?: ReactNode;
  /** Evidence rows shown exactly as they will be submitted. */
  facts?: Array<{ label: string; value: string; title?: string }>;
  confirmLabel: string;
  cancelLabel?: string;
  busy?: boolean;
  error?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onDismiss: () => void;
  children?: ReactNode;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const onDismissRef = useRef(onDismiss);
  const titleId = useId();
  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    const backgroundRoot =
      document.querySelector<HTMLElement>("[data-worship-admin-root]") ??
      document.querySelector<HTMLElement>("[data-worship-timeline-root]");
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    backgroundRoot?.setAttribute("inert", "");
    confirmRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onDismissRef.current();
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
      backgroundRoot?.removeAttribute("inert");
      previousFocus?.focus();
    };
  }, []);

  if (typeof document === "undefined") return null;

  // The single `.fixedCanvas`-classed element WorshipTimelineApp renders as
  // its own root, carrying whichever theme classes this render actually
  // used. Cloned verbatim rather than reconstructed, so a class this
  // component does not know about (a future theme, a flag it has no prop
  // for) still reaches the portaled content.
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
          role="alertdialog"
          aria-modal="true"
          aria-labelledby={titleId}
        >
          <div className={styles.dialogIcon}>
            <CircleAlert aria-hidden="true" />
          </div>
          <p>{kicker}</p>
          <h2 id={titleId}>{title}</h2>
          {description ? <p>{description}</p> : null}
          {facts?.length ? (
            <div className={styles.reviewLedger}>
              {facts.map((fact) => (
                <span key={fact.label} title={fact.title}>
                  {fact.label}: {fact.value}
                </span>
              ))}
            </div>
          ) : null}
          {children}
          {error ? (
            <p role="alert" className={styles.inlineError}>
              {error}
            </p>
          ) : null}
          <div className={styles.dialogActions}>
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={busy}
              onClick={onDismiss}
            >
              {cancelLabel}
            </button>
            <button
              ref={confirmRef}
              type="button"
              className={destructive ? styles.dangerButton : styles.primaryButton}
              disabled={busy}
              onClick={onConfirm}
            >
              {confirmLabel}
            </button>
          </div>
        </section>
      </div>
    </div>,
    document.body,
  );
}
