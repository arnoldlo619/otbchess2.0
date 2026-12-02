// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ClubDashboardSidebar, type ClubDashboardSidebarItem } from "../client/src/components/club/ClubDashboardSidebar";

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

vi.stubGlobal("ResizeObserver", TestResizeObserver);

const TestIcon = ({ size }: { size?: number }) => <span data-icon-size={size}>Icon</span>;

const items: ClubDashboardSidebarItem[] = [
  { id: "overview", label: "Overview", icon: TestIcon, group: "workspace" },
  { id: "feed", label: "Feed", icon: TestIcon, group: "workspace" },
  { id: "events", label: "Events", icon: TestIcon, badge: 12, group: "workspace" },
  { id: "settings", label: "Settings", icon: TestIcon, group: "manage" },
];

function renderSidebar(overrides: Partial<React.ComponentProps<typeof ClubDashboardSidebar>> = {}) {
  const props: React.ComponentProps<typeof ClubDashboardSidebar> = {
    accent: "#4CAF50",
    background: "#07140c",
    borderColor: "#183420",
    items,
    activeId: "feed",
    collapsed: true,
    temporarilyExpanded: false,
    onPointerExpandedChange: vi.fn(),
    onFocusExpandedChange: vi.fn(),
    onSelect: vi.fn(),
    onBackToClubs: vi.fn(),
    ...overrides,
  };
  return { ...render(<ClubDashboardSidebar {...props} />), props };
}

describe("ClubDashboardSidebar", () => {
  afterEach(() => cleanup());

  it("renders a centered 72px compact rail with semantic state, safe badges, and the OTB fallback mark", () => {
    renderSidebar();

    const sidebar = screen.getByRole("complementary", { name: "Club dashboard sidebar" });
    expect(sidebar.style.width).toBe("72px");
    expect(screen.getByRole("button", { name: "Feed" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("button", { name: "Feed" }).style.width).toBe("52px");
    expect(screen.getByLabelText("12 upcoming").textContent).toBe("9+");
    expect(screen.getByRole("img", { name: "OTB!!" }).getAttribute("src")).toBe("/brand/otb-retro-app-icon-512.png");
    expect(screen.getByRole("button", { name: "Back to all clubs" })).toBeTruthy();
  });

  it("uses the OTB thumbnail as the permanent header mark while retaining the contextual Club return action", () => {
    renderSidebar({ brandActionLabel: "Back to Club dashboard" });

    expect(screen.getByRole("img", { name: "OTB!!" }).getAttribute("src")).toBe("/brand/otb-retro-app-icon-512.png");
    expect(screen.getByRole("button", { name: "Back to Club dashboard" })).toBeTruthy();
  });

  it("crossfades the shared dashboard wordmark only when the rail expands", () => {
    const { rerender, props } = renderSidebar({
      compactBrandLogo: "/brand/otb-animated-nav-thumbnail.webp",
      expandedBrandLogo: "/brand/otb-retro-cream-green-rail-wordmark.webp",
    });
    const brandButton = screen.getByRole("button", { name: "Back to all clubs" });

    expect(brandButton.getAttribute("data-club-sidebar-brand-state")).toBe("compact");
    expect(brandButton.style.width).toBe("64px");
    expect(brandButton.querySelectorAll("img")[0].getAttribute("src")).toBe("/brand/otb-animated-nav-thumbnail.webp");

    rerender(<ClubDashboardSidebar {...props} temporarilyExpanded />);
    expect(brandButton.getAttribute("data-club-sidebar-brand-state")).toBe("expanded");
    expect(brandButton.style.width).toBe("80px");
    expect(brandButton.querySelectorAll("img")[1].getAttribute("src")).toBe("/brand/otb-retro-cream-green-rail-wordmark.webp");
  });

  it("keeps Settings in the footer so the branded header is the single Club-return action", () => {
    renderSidebar({ temporarilyExpanded: true });

    const footer = screen.getByRole("contentinfo", { name: "Club dashboard footer navigation" });
    expect(footer.contains(screen.getByRole("button", { name: "Settings" }))).toBe(true);
    expect(screen.queryByRole("button", { name: "Back to Club" })).toBeNull();
  });

  it("requests temporary expansion for both pointer and keyboard users", () => {
    const onPointerExpandedChange = vi.fn();
    const onFocusExpandedChange = vi.fn();
    renderSidebar({ onPointerExpandedChange, onFocusExpandedChange });

    const sidebar = screen.getByRole("complementary", { name: "Club dashboard sidebar" });
    fireEvent.mouseEnter(sidebar);
    fireEvent.mouseLeave(sidebar);
    fireEvent.focus(screen.getByRole("button", { name: "Feed" }));

    expect(onPointerExpandedChange).toHaveBeenNthCalledWith(1, true);
    expect(onPointerExpandedChange).toHaveBeenNthCalledWith(2, false);
    expect(onFocusExpandedChange).toHaveBeenCalledWith(true);
  });

  it("uses an opaque expanded surface above the Club header layer", () => {
    renderSidebar({
      temporarilyExpanded: true,
      background: "rgba(1, 2, 3, 0.5)",
      expandedBackground: "rgb(4, 5, 6)",
    });

    const sidebar = screen.getByRole("complementary", { name: "Club dashboard sidebar" });
    expect(sidebar.getAttribute("data-club-sidebar-expanded")).toBe("true");
    expect(sidebar.style.backgroundColor).toBe("rgb(4, 5, 6)");
    expect(sidebar.className).toContain("z-[60]");
    expect(sidebar.className).toContain("isolate");
  });

  it("keeps active and hover feedback visible with focus and reduced-motion safeguards", () => {
    renderSidebar();

    const overview = screen.getByRole("button", { name: "Overview" });
    fireEvent.pointerEnter(overview, { pointerType: "mouse" });

    expect(overview.style.background).toContain("color-mix");
    expect(overview.querySelector("span[aria-hidden='true']")?.getAttribute("style")).toContain("scale(1.04)");

    fireEvent.pointerLeave(overview, { pointerType: "mouse" });
    expect(overview.style.background).toBe("transparent");
    expect(overview.className).toContain("focus-visible:ring-2");
    expect(overview.className).toContain("motion-reduce:transition-none");
  });

  it("opts into logo-aligned navigation without changing rail, row, label, or wordmark sizing", () => {
    const { rerender, props } = renderSidebar({
      minimalNavigation: true,
      expandedBrandLogo: "/brand/otb-retro-cream-green-rail-wordmark.webp",
    });

    const nav = screen.getByRole("navigation", { name: "Club dashboard navigation" });
    const sidebar = screen.getByRole("complementary", { name: "Club dashboard sidebar" });
    const feed = screen.getByRole("button", { name: "Feed" });
    const label = screen.getByText("Feed");
    expect(nav.className).toContain("justify-start");
    expect(nav.className).toContain("pt-3");
    expect(nav.className).not.toContain("justify-center");
    expect(sidebar.style.width).toBe("72px");
    expect(feed.style.height).toBe("52px");
    expect(feed.style.width).toBe("52px");
    expect(label.className).toContain("text-base");
    expect(label.style.opacity).toBe("0");

    act(() => feed.focus());
    expect(screen.getByRole("tooltip").textContent).toContain("Feed");
    rerender(<ClubDashboardSidebar {...props} temporarilyExpanded />);
    expect(sidebar.style.width).toBe("264px");
    expect(nav.className).toContain("justify-start");
    expect(screen.getByRole("button", { name: "Feed" })).toBe(feed);
    expect(document.activeElement).toBe(feed);
    expect(feed.style.height).toBe("52px");
    expect(label.style.opacity).toBe("1");
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(screen.getByRole("button", { name: "Back to all clubs" }).style.width).toBe("80px");
    expect(screen.getByRole("contentinfo").contains(screen.getByRole("button", { name: "Settings" }))).toBe(true);
    expect(feed.className).toContain("focus-visible:ring-2");
    expect(feed.className).toContain("motion-reduce:transition-none");
  });

  it("preserves centered navigation and layered feedback when minimal navigation is omitted", () => {
    renderSidebar({ collapsed: false });

    const nav = screen.getByRole("navigation", { name: "Club dashboard navigation" });
    const feed = screen.getByRole("button", { name: "Feed" });
    const overview = screen.getByRole("button", { name: "Overview" });
    expect(nav.className).toContain("justify-center");
    expect(nav.className).toContain("py-5");
    expect(feed.style.background).toContain("14%");
    expect(feed.style.border).toContain("52%");
    expect(feed.style.boxShadow).toContain("inset");
    expect(feed.querySelector("span[aria-hidden='true']")?.getAttribute("style")).toContain("17%");
    expect(feed.querySelector("[data-club-sidebar-indicator]")).toBeNull();

    fireEvent.pointerEnter(overview, { pointerType: "mouse" });
    expect(overview.style.background).toContain("11%");
    expect(overview.style.border).toContain("34%");
    expect(overview.style.boxShadow).toContain("inset");
    expect(overview.querySelector("span[aria-hidden='true']")?.getAttribute("style")).toContain("scale(1.04)");
    expect(overview.getAttribute("data-slot")).toBe("tooltip-trigger");
  });

  it("makes minimal hover quieter than the single selected-row indicator without nested icon tiles", () => {
    renderSidebar({ minimalNavigation: true });

    const feed = screen.getByRole("button", { name: "Feed" });
    const overview = screen.getByRole("button", { name: "Overview" });
    const selectedBackground = feed.style.background;
    expect(selectedBackground).toContain("12%");
    expect(feed.querySelectorAll("[data-club-sidebar-indicator]")).toHaveLength(1);
    expect(feed.getAttribute("aria-current")).toBe("page");

    fireEvent.pointerEnter(overview, { pointerType: "mouse" });
    expect(overview.style.background).toContain("5%");
    expect(overview.style.background).not.toBe(selectedBackground);
    expect(overview.querySelector("[data-club-sidebar-indicator]")).toBeNull();
    expect(overview.getAttribute("aria-current")).toBeNull();
    for (const button of [feed, overview]) {
      const icon = button.querySelector<HTMLSpanElement>("span[aria-hidden='true']");
      expect(button.style.border).toBe("1px solid transparent");
      expect(button.style.boxShadow).toBe("none");
      expect(icon?.style.background).toBe("transparent");
      expect(icon?.style.borderStyle).toBe("none");
      expect(icon?.style.transform).toBe("none");
    }

    fireEvent.pointerEnter(feed, { pointerType: "mouse" });
    expect(feed.style.background).toBe(selectedBackground);
    expect(feed.querySelectorAll("[data-club-sidebar-indicator]")).toHaveLength(1);
    fireEvent.pointerLeave(feed, { pointerType: "mouse" });
    expect(feed.style.background).toBe(selectedBackground);
  });

  it("uses the same quiet minimal treatment for the preserved footer action", () => {
    const onClick = vi.fn();
    renderSidebar({
      minimalNavigation: true,
      collapsed: false,
      footerAction: { label: "Account", icon: TestIcon, onClick },
    });

    const account = screen.getByRole("button", { name: "Account" });
    fireEvent.pointerEnter(account, { pointerType: "mouse" });
    expect(account.style.background).toContain("5%");
    expect(account.style.border).toBe("1px solid transparent");
    expect(account.style.boxShadow).toBe("none");
    const icon = account.querySelector<HTMLSpanElement>("span[aria-hidden='true']");
    expect(icon?.style.background).toBe("transparent");
    expect(icon?.style.borderStyle).toBe("none");
    expect(icon?.style.transform).toBe("none");
    fireEvent.click(account);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it.each([
    { collapsed: false, temporarilyExpanded: false },
    { collapsed: true, temporarilyExpanded: true },
  ])("suppresses expanded minimal tooltips for navigation, brand, and footer: %j", (expansion) => {
    renderSidebar({
      minimalNavigation: true,
      ...expansion,
      footerAction: { label: "Account", icon: TestIcon, onClick: vi.fn() },
    });

    for (const name of ["Feed", "Settings", "Back to all clubs", "Account"]) {
      const button = screen.getByRole("button", { name });
      fireEvent.pointerEnter(button, { pointerType: "mouse" });
      fireEvent.focus(button);
      expect(screen.queryByRole("tooltip")).toBeNull();
      expect(document.querySelector("[data-slot='tooltip-content']")).toBeNull();
    }
  });

  it.each([false, true])("retains real collapsed tooltip behavior with minimalNavigation=%s", async (minimalNavigation) => {
    renderSidebar({ minimalNavigation });

    const feed = screen.getByRole("button", { name: "Feed" });
    expect(feed.getAttribute("data-slot")).toBe("tooltip-trigger");
    fireEvent.focus(feed);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.textContent).toContain("Feed");
    expect(tooltip.textContent).toContain("Read club posts and updates.");
  });

  it("still obeys showTooltips=false in the collapsed minimal rail", () => {
    const { container } = renderSidebar({ minimalNavigation: true, showTooltips: false });

    expect(container.querySelector("[data-slot='tooltip-trigger']")).toBeNull();
    fireEvent.focus(screen.getByRole("button", { name: "Feed" }));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("preserves tab and branded navigation actions without redundant manual disclosure controls", () => {
    const onSelect = vi.fn();
    const onBackToClubs = vi.fn();
    renderSidebar({ temporarilyExpanded: true, onSelect, onBackToClubs });

    fireEvent.click(screen.getByRole("button", { name: "Events" }));
    fireEvent.click(screen.getByRole("button", { name: "Back to all clubs" }));

    expect(onSelect).toHaveBeenCalledWith("events");
    expect(onBackToClubs).toHaveBeenCalledTimes(1);
  });

  it("keeps compact mode defaulted and routes the brand mark to the Club index", () => {
    const dashboard = readFileSync(resolve(process.cwd(), "client/src/pages/ClubDashboard.tsx"), "utf8");

    expect(dashboard).toContain("collapsed");
    expect(dashboard).not.toContain("toggleSidebar");
    expect(dashboard).not.toContain("club-sidebar-collapsed");
    expect(dashboard).not.toContain("brandImageSrc={club.avatarUrl}");
    expect(dashboard).toContain('brandActionLabel="Back to all clubs"');
    expect(dashboard).toContain('onBackToClubs={() => navigate("/clubs")}');
  });
});
