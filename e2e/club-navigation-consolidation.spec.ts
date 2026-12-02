import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";

const club = {
  id: "qa-nav-club", slug: "qa-nav-club", name: "Club Navigation QA",
  ownerId: "qa-nav-owner", ownerName: "Club Owner", accentColor: "#4CAF50",
  memberCount: 3, tournamentCount: 0, isPublic: false, foundedAt: "2026-01-01T00:00:00Z",
  joinPolicy: "invite", description: "Isolated navigation acceptance fixture.",
};
const basePath = `/clubs/${club.id}/home`;

async function fixture(page: Page, role: "owner" | "member", theme: "light" | "dark") {
  await page.addInitScript(({ theme }) => {
    class FixtureEventSource extends EventTarget { close() {} }
    Object.assign(window, { EventSource: FixtureEventSource });
    localStorage.setItem("theme", theme);
    localStorage.setItem("otb-pwa-install-dismissed", "1");
  }, { theme });
  const userId = role === "owner" ? club.ownerId : "qa-nav-member";
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown = [];
    const user = { id: userId, displayName: role === "owner" ? "Club Owner" : "Club Member", email: "qa@example.test", isGuest: false, isPro: false, isStaff: false, chesscomUsername: null, avatarUrl: null, createdAt: club.foundedAt };
    if (path === "/api/auth/me" || path === "/api/auth/refresh") body = { user };
    else if (path === `/api/clubs/${club.id}`) body = club;
    else if (path === "/api/clubs/mine") body = [club];
    else if (path === `/api/clubs/${club.id}/members`) body = [
      { clubId: club.id, userId: club.ownerId, role: "owner", displayName: "Club Owner", joinedAt: club.foundedAt, tournamentsPlayed: 0 },
      { clubId: club.id, userId: "qa-nav-member", role: "member", displayName: "Club Member", joinedAt: club.foundedAt, tournamentsPlayed: 0 },
    ];
    else if (path.endsWith("/join-code")) body = { code: "OTB-TEST" };
    else if (path.endsWith("/albums")) body = { albums: [{
      id: "qa-album", clubId: club.id, title: "Club Memories", description: null, eventDate: null,
      coverImageUrl: null, createdByName: "Club Owner", createdAt: club.foundedAt, updatedAt: club.foundedAt,
      photos: [{ id: "qa-photo", albumId: "qa-album", url: "/brand/otb-retro-app-icon-512.png", caption: "Club Night", altText: "Club night photo", width: 512, height: 512, sortOrder: 0, likeCount: 0, likedByViewer: false, comments: [] }],
    }] };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
}

function mobile(page: Page) { return (page.viewportSize()?.width ?? 1280) < 1024; }
async function navigation(page: Page) {
  if (!mobile(page)) return page.getByRole("complementary", { name: "Club dashboard sidebar" });
  if (!await page.getByRole("dialog", { name: club.name, exact: true }).isVisible()) {
    await page.getByRole("button", { name: "Open club navigation", exact: true }).click();
  }
  return page.getByRole("dialog", { name: club.name, exact: true });
}
async function select(page: Page, name: string) {
  await (await navigation(page)).getByRole("button", { name, exact: true }).click();
  if (mobile(page)) await expect(page.getByRole("dialog", { name: club.name, exact: true })).toHaveCount(0);
}
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

for (const theme of ["light", "dark"] as const) {
  test(`owner five-destination layout, Album history and controls in ${theme}`, async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => {
      // The managed preview may close its development-only HMR socket during a full reload.
      // Ignore only this exact, trace-confirmed Vite error; all application errors still fail QA.
      if (error.message === "WebSocket closed without opened." && error.stack?.includes("/@vite/client:")) return;
      errors.push(error.message);
    });
    await fixture(page, "owner", theme);
    await page.goto(basePath);
    await expect(page.getByRole("heading", { name: club.name, exact: true }).first()).toBeVisible();
    const root = await navigation(page);
    const primary = root.getByRole("navigation", { name: "Club dashboard navigation" });
    const expected = ["Overview", "Feed", "Events", "League", "Members"];
    for (const name of expected) await expect(primary.getByRole("button", { name, exact: true })).toBeVisible();
    if (!mobile(page)) await expect(primary.getByRole("button")).toHaveCount(5);
    await expect(root.getByRole("button", { name: "Home", exact: true })).toHaveCount(0);
    await expect(root.getByRole("button", { name: "Album", exact: true })).toHaveCount(0);
    await expect(root.getByRole("button", { name: "Settings", exact: true })).toBeVisible();
    if (!mobile(page)) {
      await root.hover();
      await expect(root).toHaveCSS("width", "264px");
      await root.getByRole("button", { name: "Feed", exact: true }).hover();
      await expect(page.getByRole("tooltip")).toHaveCount(0);
      const top = await primary.boundingBox();
      expect(top?.y).toBeLessThan(130);
    }
    await mkdir("docs/qa/club-navigation", { recursive: true });
    await page.screenshot({ path: `docs/qa/club-navigation/${testInfo.project.name}-${theme}-owner-navigation.png` });
    await select(page, "Feed");
    await expect(page.getByRole("link", { name: "Posts", exact: true })).toHaveAttribute("aria-current", "page");
    await page.getByRole("link", { name: "Albums", exact: true }).click();
    await expect(page).toHaveURL(/tab=album/);
    await expect(page.getByRole("link", { name: "Albums", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("button", { name: "Open Club Memories album", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Create album", exact: true })).toBeVisible();
    const albumRoot = await navigation(page);
    await expect(albumRoot.getByRole("button", { name: "Feed", exact: true })).toHaveAttribute("aria-current", "page");
    if (mobile(page)) {
      await albumRoot.getByRole("button", { name: "Close club navigation", exact: true }).click();
      await expect(page.getByRole("dialog", { name: club.name, exact: true })).toHaveCount(0);
    } else await page.mouse.move(700, 500);
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await page.screenshot({ path: `docs/qa/club-navigation/${testInfo.project.name}-${theme}-albums.png` });
    await noOverflow(page);
    await page.reload();
    await expect(page.getByRole("link", { name: "Albums", exact: true })).toHaveAttribute("aria-current", "page");
    await page.goBack();
    await expect(page.getByRole("link", { name: "Posts", exact: true })).toHaveAttribute("aria-current", "page");
    await page.goForward();
    await expect(page.getByRole("link", { name: "Albums", exact: true })).toHaveAttribute("aria-current", "page");
    await page.getByRole("link", { name: "Posts", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/tab=feed/);
    await expect(page.getByRole("link", { name: "Posts", exact: true })).toBeFocused();
    for (const [name, tab] of [["Events", "events"], ["League", "leagues"], ["Members", "members"], ["Settings", "settings"]]) {
      await select(page, name);
      await expect(page).toHaveURL(new RegExp(`tab=${tab}`));
    }
    await expect(page.getByRole("heading", { name: "Club Settings", exact: true })).toBeVisible();
    await page.goto(`${basePath}?tab=home`);
    await expect((await navigation(page)).getByRole("button", { name: "Overview", exact: true })).toHaveAttribute("aria-current", "page");
    expect(errors).toEqual([]);
  });

  test(`member Home and Album access without owner permissions in ${theme}`, async ({ page }) => {
    await fixture(page, "member", theme);
    await page.goto(`${basePath}?tab=home`);
    await expect(page.getByRole("heading", { name: club.name, exact: true }).first()).toBeVisible();
    const root = await navigation(page);
    await expect(root.getByRole("button", { name: "Home", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(root.getByRole("button", { name: "Overview", exact: true })).toHaveCount(0);
    await expect(root.getByRole("button", { name: "Settings", exact: true })).toHaveCount(0);
    await expect(root.getByRole("button", { name: "Album", exact: true })).toHaveCount(0);
    await select(page, "Feed");
    await page.getByRole("link", { name: "Albums", exact: true }).click();
    await expect(page.getByRole("button", { name: "Open Club Memories album", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Create album", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Open Club Memories album", exact: true }).click();
    await expect(page.getByRole("button", { name: "Close photo viewer", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await noOverflow(page);
    await page.goto(`${basePath}?tab=settings`);
    await expect(page.getByRole("heading", { name: club.name, exact: true }).first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Club Settings", exact: true })).toHaveCount(0);
    await expect((await navigation(page)).getByRole("button", { name: "Home", exact: true })).toHaveAttribute("aria-current", "page");
  });
}
