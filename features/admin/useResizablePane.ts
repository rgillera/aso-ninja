"use client";

import { useEffect, useState } from "react";

// Width of a right-hand split pane, dragged by its left edge and remembered
// per viewer in localStorage. Admin only; Keyword Research has its own copy in
// InspectorSplit. The pane's CSS should also cap the width so the content
// beside it keeps its minimum when the window shrinks.

const DEFAULT_WIDTH = 600;
const MIN_WIDTH = 380;
const MAX_WIDTH = 900;

const clampWidth = (w: number) => Math.round(Math.min(Math.max(w, MIN_WIDTH), MAX_WIDTH));

export function useResizablePane(storageKey: string) {
  const [width, setWidth] = useState(DEFAULT_WIDTH);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null")?.width;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (typeof saved === "number") setWidth(clampWidth(saved));
    } catch {}
  }, [storageKey]);

  // For the handle's onPointerDown; the handle must be a direct child of the
  // pane. Pointer capture keeps the drag going when the cursor runs over the
  // content or off the window. Starts from the rendered width, which the
  // pane's CSS may have capped.
  function startResize(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startWidth = handle.parentElement?.getBoundingClientRect().width ?? width;
    let next = startWidth;
    function onMove(ev: PointerEvent) {
      next = clampWidth(startWidth + (startX - ev.clientX));
      setWidth(next);
    }
    function onUp() {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      try {
        localStorage.setItem(storageKey, JSON.stringify({ width: next }));
      } catch {}
    }
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  }

  return { width, startResize };
}
