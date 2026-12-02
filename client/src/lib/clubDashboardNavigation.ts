export type ClubWorkspaceTab = "overview" | "home" | "feed" | "album" | "events" | "leagues" | "members" | "settings" | "battles";

const WORKSPACE_TABS = new Set<ClubWorkspaceTab>([
  "overview", "home", "feed", "album", "events", "leagues", "members", "settings",
]);

/** Albums remain a real destination, but are reached through Feed rather than the rail. */
export function getClubNavigationItems<T extends { id: string; ownerOnly?: boolean }>(items: readonly T[], canManage: boolean): T[] {
  return items.filter((item) =>
    item.id !== "album" &&
    !(canManage && item.id === "home") &&
    (!item.ownerOnly || canManage),
  );
}

export function getClubPrimaryTab(tab: ClubWorkspaceTab, canManage: boolean): ClubWorkspaceTab {
  if (tab === "album") return "feed";
  if (tab === "home" && canManage) return "overview";
  return tab;
}

/** Owner Home links use the single owner landing page; member Home and role boundaries remain intact. */
export function resolveClubWorkspaceTab(requested: string | null, canManage: boolean): ClubWorkspaceTab {
  const fallback = canManage ? "overview" : "home";
  if (!requested || !WORKSPACE_TABS.has(requested as ClubWorkspaceTab)) return fallback;
  if (!canManage && (requested === "overview" || requested === "settings")) return "home";
  if (canManage && requested === "home") return "overview";
  return requested as ClubWorkspaceTab;
}

export function clubWorkspaceTabUrl(tab: ClubWorkspaceTab, pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.set("tab", tab);
  return `${pathname}?${params.toString()}`;
}
