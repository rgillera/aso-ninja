import { useCallback, useRef } from "react";

// For a loader that both an effect and a button can call (so an effect
// cleanup flag can't cover it). Each call takes a ticket; only the most
// recent ticket's response may write state, so switching apps while a slow
// request is in flight never shows the previous app's data. Take the ticket
// before any early return: a call that loads nothing still invalidates the
// one before it.
//
//   const nextRequest = useLatestRequest();
//   const load = useCallback(() => {
//     const isLatest = nextRequest();
//     if (!appId) return;
//     fetch(...).then((d) => { if (isLatest()) setData(d); });
//   }, [appId, nextRequest]);
export function useLatestRequest() {
  const latest = useRef(0);
  return useCallback(() => {
    const id = ++latest.current;
    return () => id === latest.current;
  }, []);
}
