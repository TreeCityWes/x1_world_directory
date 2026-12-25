"use client";

import { useEffect, useRef } from "react";
import { useIsPresent } from "framer-motion";

/** Keep keyboard play inside the visible modal and restore the previous focus. */
export function useDialogFocus() {
  const ref = useRef<HTMLDivElement>(null);
  const present = useIsPresent();
  useEffect(() => {
    const root = ref.current;
    if (!root || !present) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusable = () => [...root.querySelectorAll<HTMLElement>(
      'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), summary, [tabindex="0"]',
    )].filter((el) => el.getClientRects().length > 0);
    const focusFirst = () => (focusable()[0] ?? root).focus({ preventScroll: true });
    const initial = root.querySelector<HTMLElement>("[data-dialog-autofocus]");
    if (initial) initial.focus({ preventScroll: true });
    else focusFirst();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const items = focusable();
      const first = items[0];
      const last = items[items.length - 1];
      if (!first) { e.preventDefault(); root.focus(); return; }
      if (e.shiftKey && (document.activeElement === first || document.activeElement === root)) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first.focus();
      }
    };
    const onFocus = (e: FocusEvent) => {
      if (e.target instanceof Node && !root.contains(e.target)) focusFirst();
    };
    root.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocus);
    return () => {
      root.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocus);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [present]);
  return ref;
}
