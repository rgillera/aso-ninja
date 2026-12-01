// Open/closed state of the sidebar's collapsible nav sections, stored in the
// sidebarSections cookie as "keyword:1,asa:0,market:0". Plain module (no
// "use client") so the server layout can parse it.
export type SidebarSection = "keyword" | "asa" | "market";
export type SidebarSections = Partial<Record<SidebarSection, boolean>>;

export function parseSidebarSections(raw: string | undefined): SidebarSections {
  const out: SidebarSections = {};
  for (const part of raw?.split(",") ?? []) {
    const [key, val] = part.split(":");
    if (key === "keyword" || key === "asa" || key === "market") out[key] = val === "1";
  }
  return out;
}
