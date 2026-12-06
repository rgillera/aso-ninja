import { useEffect } from "react";

// Escape closes a history panel shown as a modal. Off when there's no
// onClose: the same panels render inline in the side pane, where Escape
// isn't theirs to handle.
export function useCloseOnEscape(onClose: (() => void) | undefined) {
  useEffect(() => {
    if (!onClose) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose!();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
}
