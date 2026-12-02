// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ClubFeedNavigation } from "../client/src/components/club/ClubFeedNavigation";
import { clubWorkspaceTabUrl, getClubNavigationItems, getClubPrimaryTab, resolveClubWorkspaceTab } from "../client/src/lib/clubDashboardNavigation";

const items = [
  { id: "overview", ownerOnly: true }, { id: "home" }, { id: "feed" }, { id: "album" },
  { id: "events", badge: 3 }, { id: "leagues" }, { id: "members" }, { id: "settings", ownerOnly: true },
];
afterEach(cleanup);

describe("consolidated Club navigation policy", () => {
  it("gives owners/directors five primary destinations and footer Settings", () => {
    expect(getClubNavigationItems(items, true).map((item) => item.id)).toEqual(["overview", "feed", "events", "leagues", "members", "settings"]);
  });
  it("preserves member Home without exposing management destinations", () => {
    expect(getClubNavigationItems(items, false).map((item) => item.id)).toEqual(["home", "feed", "events", "leagues", "members"]);
  });
  it("preserves original item metadata and does not mutate the registry", () => {
    expect(getClubNavigationItems(items, true).find((item) => item.id === "events")).toBe(items[4]);
    expect(items.map((item) => item.id)).toContain("album");
  });
  it.each([true, false])("keeps Feed selected for an Album child (canManage=%s)", (canManage) => {
    expect(getClubPrimaryTab("album", canManage)).toBe("feed");
  });
  it("maps owner Home links to Overview without changing member Home", () => {
    expect(getClubPrimaryTab("home", true)).toBe("overview");
    expect(getClubPrimaryTab("home", false)).toBe("home");
    expect(resolveClubWorkspaceTab("home", true)).toBe("overview");
    expect(resolveClubWorkspaceTab("home", false)).toBe("home");
  });
  it.each(["overview", "settings"])("rejects member management deep links: %s", (tab) => {
    expect(resolveClubWorkspaceTab(tab, false)).toBe("home");
    expect(resolveClubWorkspaceTab(tab, true)).toBe(tab);
  });
  it.each(["feed", "album", "events", "leagues", "members"])("preserves the %s destination for both roles", (tab) => {
    expect(resolveClubWorkspaceTab(tab, false)).toBe(tab);
    expect(resolveClubWorkspaceTab(tab, true)).toBe(tab);
  });
  it.each([null, "unknown", "<script>"])("uses role-aware defaults for %s", (tab) => {
    expect(resolveClubWorkspaceTab(tab, true)).toBe("overview");
    expect(resolveClubWorkspaceTab(tab, false)).toBe("home");
  });
  it("updates only the tab parameter, preserving other encoded URL state", () => {
    const url = clubWorkspaceTabUrl("album", "/clubs/test/home", "?tab=feed&return=%2Fleague%2Fone%3Fx%3D1&view=grid");
    const params = new URL(url, "https://example.test").searchParams;
    expect(params.getAll("tab")).toEqual(["album"]);
    expect(params.get("return")).toBe("/league/one?x=1");
    expect(params.get("view")).toBe("grid");
  });
});

describe("Feed child navigation", () => {
  it.each([true, false])("renders readable real links in dark=%s with one current section", (isDark) => {
    render(<ClubFeedNavigation activeTab="album" onSelect={vi.fn()} pathname="/clubs/test/home" isDark={isDark} />);
    expect(screen.getByRole("navigation", { name: "Feed sections" })).toBeTruthy();
    const posts = screen.getByRole("link", { name: "Posts" });
    const albums = screen.getByRole("link", { name: "Albums" });
    expect(posts.getAttribute("href")).toBe("/clubs/test/home?tab=feed");
    expect(albums.getAttribute("href")).toBe("/clubs/test/home?tab=album");
    expect(albums.getAttribute("aria-current")).toBe("page");
    expect(posts.hasAttribute("aria-current")).toBe(false);
    expect(albums.className).toContain("min-h-12");
    expect(albums.className).toContain("text-base");
    expect(albums.className).toContain("focus-visible:ring-2");
    expect(albums.className).toContain("motion-reduce:transition-none");
  });
  it("navigates normal clicks in-app without hijacking modified clicks", () => {
    const onSelect = vi.fn();
    render(<ClubFeedNavigation activeTab="feed" onSelect={onSelect} pathname="/clubs/test/home" isDark />);
    const albums = screen.getByRole("link", { name: "Albums" });
    fireEvent.click(albums);
    expect(onSelect).toHaveBeenCalledWith("album");
    onSelect.mockClear();
    fireEvent.click(albums, { ctrlKey: true });
    fireEvent.click(albums, { metaKey: true });
    fireEvent.click(albums, { shiftKey: true });
    expect(onSelect).not.toHaveBeenCalled();
  });
  it("wires the same filtered items and parent selection into desktop and mobile without weakening Album permissions", () => {
    const source = readFileSync(resolve(process.cwd(), "client/src/pages/ClubDashboard.tsx"), "utf8");
    expect(source).toContain("getClubNavigationItems(clubTabs, isOwnerOrDirector)");
    expect(source).toContain("activeId={primaryTab}");
    expect(source).toContain('navigationItems.filter((clubTab) => clubTab.group === "workspace")');
    expect(source).toContain('navigationItems.filter((clubTab) => clubTab.group === "manage")');
    expect(source).toContain("headerNavigation={feedNavigation}");
    expect(source).toContain("canManage={Boolean(isOwnerOrDirector)}");
    expect(source).toContain("canUpload={isActiveClubMember}");
    expect(source).toContain("canInteract={Boolean(isActiveClubMember && user && !user.isGuest)}");
    expect(source).toContain('if (tab === "settings" || tab === "overview") setActiveTab("home")');
    expect(source).toContain("if (loading || !workspaceReady) return;");
    expect(source).toContain("resolveClubWorkspaceTab(params.get(\"tab\"), isOwnerOrDirector)");
    expect(source).toContain("location, search]");
  });
});
