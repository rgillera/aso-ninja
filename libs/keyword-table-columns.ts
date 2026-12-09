const KEY = "keyword-table-columns";

// null means "never customized" — callers fall back to computed defaults in
// that case, rather than treating an empty array as "hide everything".
export function getVisibleColumns(): Set<string> | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? new Set<string>(JSON.parse(raw) as string[]) : null;
  } catch {
    return null;
  }
}

export function saveVisibleColumns(cols: Set<string>): void {
  try { localStorage.setItem(KEY, JSON.stringify([...cols])); } catch {}
}

// Every column key the table knew of when the selection was last restored,
// so a column added later can be shown once by default instead of staying
// hidden behind an older saved selection. null = never recorded.
const SEEN_KEY = "keyword-table-columns-seen";

export function getSeenColumns(): Set<string> | null {
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    return raw ? new Set<string>(JSON.parse(raw) as string[]) : null;
  } catch {
    return null;
  }
}

export function saveSeenColumns(keys: string[]): void {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(keys)); } catch {}
}

// One-time removal of the Beatable column from selections saved while it was
// visible by default. Set once done, so a later opt-in sticks.
const BEATABLE_HIDDEN_KEY = "keyword-table-columns-beatable-hidden";

export function hasHiddenBeatableOnce(): boolean {
  try { return localStorage.getItem(BEATABLE_HIDDEN_KEY) === "1"; } catch { return true; }
}

export function markHiddenBeatableOnce(): void {
  try { localStorage.setItem(BEATABLE_HIDDEN_KEY, "1"); } catch {}
}
