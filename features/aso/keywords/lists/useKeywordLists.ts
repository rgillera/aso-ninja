"use client";

import { useEffect, useState } from "react";
import { normalizeTerm } from "@/libs/keyword-term";
import { KEYWORD_LIST_COLORS, type KeywordList, type KeywordListColor } from "./types";

type AppLike = {
  id?: string | null;
  bundle_id?: string | null;
  store?: string | null;
  country?: string | null;
} | null | undefined;

// Which list was open last, per app, so a refresh lands on the same view.
const activeKey = (appKey: string) => `keyword-list-active:${appKey}`;

type Loaded = { appKey: string; lists: KeywordList[]; activeId: string | null };

// State + persistence for Keyword Research's keyword lists. Every change is
// applied locally first, then saved; a failed save reports through onError
// and reloads from the server. enabled: false (below Pro) loads nothing.
export function useKeywordLists(app: AppLike, workspaceId: string | null | undefined, onError: (message: string) => void, enabled = true) {
  const appKey = app?.id ?? (app?.bundle_id ? `${app.bundle_id}:${app.store}:${app.country}` : "");
  const appRef: Record<string, string> = app?.id
    ? { appId: app.id }
    : { workspaceId: workspaceId ?? "", bundleId: app?.bundle_id ?? "", store: app?.store ?? "ios", country: app?.country ?? "us" };
  const query = new URLSearchParams(appRef).toString();

  // Tagged with the app it was loaded for, so switching apps shows nothing
  // until that app's lists arrive (no reset needed).
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    if (!appKey || !enabled) return;
    let cancelled = false;
    fetch(`/api/keywords/lists?${query}`)
      .then((r) => r.json())
      .then((data: { lists?: KeywordList[] }) => {
        if (cancelled) return;
        const lists = data.lists ?? [];
        let saved: string | null = null;
        try { saved = localStorage.getItem(activeKey(appKey)); } catch {}
        setLoaded({ appKey, lists, activeId: saved && lists.some((l) => l.id === saved) ? saved : null });
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [appKey, query, reloadTick, enabled]);

  const current = enabled && loaded?.appKey === appKey ? loaded : null;
  const lists = current?.lists ?? [];
  const activeList = lists.find((l) => l.id === current?.activeId) ?? null;

  function update(fn: (prev: Loaded) => Loaded) {
    setLoaded((prev) => (prev && prev.appKey === appKey ? fn(prev) : prev));
  }

  function setLists(fn: (prev: KeywordList[]) => KeywordList[]) {
    update((prev) => ({ ...prev, lists: fn(prev.lists) }));
  }

  function setActiveListId(id: string | null) {
    update((prev) => ({ ...prev, activeId: id }));
    try {
      if (id) localStorage.setItem(activeKey(appKey), id);
      else localStorage.removeItem(activeKey(appKey));
    } catch {}
  }

  async function send(method: "POST" | "PATCH" | "DELETE", body: object): Promise<Record<string, unknown> | null> {
    const res = await fetch("/api/keywords/lists", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    if (!res || !res.ok) {
      onError((data as { error?: string }).error ?? "Couldn't save the keyword list.");
      setReloadTick((n) => n + 1);
      return null;
    }
    return data;
  }

  function nextColor(): KeywordListColor {
    const used = new Set(lists.map((l) => l.color));
    return KEYWORD_LIST_COLORS.find((c) => !used.has(c)) ?? KEYWORD_LIST_COLORS[lists.length % KEYWORD_LIST_COLORS.length];
  }

  // Resolves to the new list (already opened), or null when it failed.
  async function createList(name: string, color: KeywordListColor, terms: string[] = []): Promise<KeywordList | null> {
    const data = await send("POST", { app: appRef, name, color, terms });
    const list = data?.list as KeywordList | undefined;
    if (!list) return null;
    // An app with no lists yet may not have loaded state to update.
    setLoaded((prev) => {
      const base = prev && prev.appKey === appKey ? prev : { appKey, lists: [], activeId: null };
      return { ...base, lists: [...base.lists, list], activeId: list.id };
    });
    try { localStorage.setItem(activeKey(appKey), list.id); } catch {}
    return list;
  }

  async function updateList(id: string, patch: { name?: string; color?: KeywordListColor }) {
    setLists((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
    await send("PATCH", { listId: id, ...patch });
  }

  async function deleteList(id: string) {
    setLists((prev) => prev.filter((l) => l.id !== id));
    if (activeList?.id === id) setActiveListId(null);
    await send("DELETE", { listId: id });
  }

  async function addTerms(id: string, terms: string[]) {
    const add = terms.map(normalizeTerm).filter(Boolean);
    if (!add.length) return;
    setLists((prev) => prev.map((l) => (l.id === id ? { ...l, terms: [...new Set([...l.terms, ...add])] } : l)));
    await send("PATCH", { listId: id, addTerms: add });
  }

  async function removeTerms(id: string, terms: string[]) {
    const drop = new Set(terms.map(normalizeTerm));
    if (!drop.size) return;
    setLists((prev) => prev.map((l) => (l.id === id ? { ...l, terms: l.terms.filter((t) => !drop.has(t)) } : l)));
    await send("PATCH", { listId: id, removeTerms: [...drop] });
  }

  // The DB trigger does the same when a keyword is untracked; this keeps the
  // counts right without a reload.
  function forgetTerms(terms: string[]) {
    const drop = new Set(terms.map(normalizeTerm));
    setLists((prev) => prev.map((l) => ({ ...l, terms: l.terms.filter((t) => !drop.has(t)) })));
  }

  return {
    lists,
    activeList,
    setActiveListId,
    nextColor,
    createList,
    updateList,
    deleteList,
    addTerms,
    removeTerms,
    forgetTerms,
  };
}

export type KeywordListsState = ReturnType<typeof useKeywordLists>;
