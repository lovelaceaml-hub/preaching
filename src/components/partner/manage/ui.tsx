"use client";

import { useCallback, useEffect, useId, useRef, type ReactNode } from "react";
import { AlertIcon, CheckIcon, XIcon } from "./icons";

export const buttonPrimary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-[#a84f35] px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#843a25] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#843a25] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";
export const buttonSecondary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-[#dedfdc] bg-white px-4 py-2.5 text-sm font-bold text-[#444c57] transition hover:border-[#c9856b] hover:bg-[#fff9f6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";
export const fieldClass = "min-h-11 w-full rounded-2xl border border-[#d9dad7] bg-white px-3.5 py-2.5 text-sm text-[#2c3440] outline-none placeholder:text-[#5f6872] focus:border-[#c9856b] focus:ring-2 focus:ring-[#c9856b]/20";

export function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    active: "border-emerald-200 bg-emerald-50 text-emerald-800",
    accepted: "border-emerald-200 bg-emerald-50 text-emerald-800",
    pending: "border-amber-200 bg-amber-50 text-amber-800",
    setting_up: "border-[#bcd8d1] bg-[#e5eee9] text-[#27665d]",
    expired: "border-slate-200 bg-slate-100 text-slate-700",
    inactive: "border-slate-200 bg-slate-100 text-slate-700",
    revoked: "border-rose-200 bg-rose-50 text-rose-800",
  };
  return <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-bold capitalize ${map[status] ?? map.inactive}`}>{status.replaceAll("_", " ")}</span>;
}

export function ScopeCue({ children }: { children: ReactNode }) {
  return (
    <div className="inline-flex items-center gap-2 rounded-full border border-[#e5d4cc] bg-[#fff5f0] px-3 py-1.5 text-xs font-bold text-[#744331]">
      <span className="h-2 w-2 rounded-full bg-[#c9856b]" />
      {children}
    </div>
  );
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="rounded-[20px] border border-dashed border-[#d7d8d5] bg-[#fbfbfa] px-5 py-10 text-center">
      <h3 className="text-base font-bold text-[#2c3440]">{title}</h3>
      <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[#5d6671]">{body}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Feedback({ kind, children, onDismiss }: { kind: "success" | "error"; children: ReactNode; onDismiss?: () => void }) {
  return (
    <div role={kind === "error" ? "alert" : "status"} className={`flex items-start gap-3 rounded-2xl border px-4 py-3 text-sm font-semibold ${kind === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-rose-200 bg-rose-50 text-rose-900"}`}>
      {kind === "success" ? <CheckIcon className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />}
      <div className="flex-1">{children}</div>
      {onDismiss && <button type="button" onClick={onDismiss} className="rounded-lg p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current" aria-label="Dismiss message"><XIcon className="h-4 w-4" /></button>}
    </div>
  );
}

export function Modal({ open, title, description, onClose, children, busy = false }: { open: boolean; title: string; description?: string; onClose: () => void; children: ReactNode; busy?: boolean }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const openedRef = useRef(false);
  const titleId = useId();
  const descriptionId = useId();
  const restoreFocus = useCallback(() => {
    if (!openedRef.current) return;
    openedRef.current = false;
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener?.isConnected) window.requestAnimationFrame(() => opener.focus());
  }, []);
  const setDialogRef = useCallback((dialog: HTMLDialogElement | null) => {
    dialogRef.current = dialog;
    if (!dialog) restoreFocus();
  }, [restoreFocus]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const inerted: Array<{ element: HTMLElement; wasInert: boolean }> = [];
    if (open && !dialog.open) {
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
      openedRef.current = true;
      const backgroundNodes = dialog.parentElement ? Array.from(dialog.parentElement.children) : Array.from(document.body.children);
      for (const child of backgroundNodes) {
        if (child === dialog) continue;
        const element = child as HTMLElement & { inert?: boolean };
        inerted.push({ element, wasInert: Boolean(element.inert) });
        element.inert = true;
      }
      // React's autoFocus prop focuses the field itself imperatively on
      // mount; it never sets a literal [autofocus] DOM attribute, so that
      // selector always misses. Left unscoped, this query's next fallback
      // (button, input, select, textarea in DOM order) always landed on this
      // dialog's own "Close dialog" button instead, since it is rendered
      // before the caller's content. Excluding it here lets the first real
      // field or action in the dialog body take focus, matching every
      // caller's actual autoFocus intent. A title-only dialog has no such
      // descendant, so fall back to the close control, then to the dialog
      // itself (tabIndex -1 below makes it a valid programmatic target),
      // so focus always lands inside the dialog rather than nowhere.
      const focusTarget = dialog.querySelector<HTMLElement>(
        "button:not([data-modal-close]), input, select, textarea",
      ) ?? dialog.querySelector<HTMLElement>("[data-modal-close]") ?? dialog;
      window.requestAnimationFrame(() => focusTarget.focus());
    }
    if (!open && dialog.open) {
      dialog.close();
      restoreFocus();
    }
    return () => {
      for (const { element, wasInert } of inerted) element.inert = wasInert;
      if (!dialogRef.current) restoreFocus();
    };
  }, [open, restoreFocus]);

  const requestClose = () => {
    if (!busy) onClose();
  };

  return (
    <dialog
      ref={setDialogRef}
      tabIndex={-1}
      aria-busy={busy || undefined}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => { event.preventDefault(); requestClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) requestClose(); }}
      className="m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-[24px] border border-[#e4e4e1] bg-white p-0 text-[#2c3440] shadow-2xl backdrop:bg-[#17202e]/45"
    >
      <div className="flex items-start justify-between gap-4 border-b border-[#eeeeeb] px-5 py-5 sm:px-6">
        <div>
          <h2 id={titleId} className="text-xl font-bold tracking-[-0.02em]">{title}</h2>
          {description && <p id={descriptionId} className="mt-1 text-sm leading-6 text-[#707680]">{description}</p>}
        </div>
        <button type="button" data-modal-close disabled={busy} onClick={requestClose} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#f2f3f1] text-[#58606c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f5844] disabled:cursor-not-allowed disabled:opacity-50" aria-label={busy ? "Saving, close unavailable" : "Close dialog"}><XIcon className="h-5 w-5" /></button>
      </div>
      <div className="px-5 py-5 sm:px-6">{children}</div>
    </dialog>
  );
}

export function LoadingWorkspace() {
  return (
    <div aria-label="Loading organization" className="animate-pulse space-y-5">
      <div className="h-28 rounded-[24px] bg-[#f0f0ed]" />
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="h-28 rounded-[20px] bg-[#f0f0ed]" />
        <div className="h-28 rounded-[20px] bg-[#f0f0ed]" />
        <div className="h-28 rounded-[20px] bg-[#f0f0ed]" />
      </div>
      <div className="h-80 rounded-[20px] bg-[#f0f0ed]" />
      <span className="sr-only">Loading organization data</span>
    </div>
  );
}
